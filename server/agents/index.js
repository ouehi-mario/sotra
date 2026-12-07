// Agents IA : des passagers virtuels qui utilisent GbêBus comme de vrais Abidjanais.
// Chaque agent a un profil (personas.json) : métier, lieux habituels, façon d'écrire.
// Il attend à son arrêt, pose des questions au chat (écrites par un modèle d'IA dans son style),
// monte dans le bus et partage sa position, signale ce qu'il voit (parfois à tort, pour tester
// la confiance), confirme ou dément les signalements des autres. À la fin, chaque agent note
// les réponses du chat et un rapport est écrit dans server/data/agents/.
//
// Lancer (le serveur doit tourner) : npm run agents
// Options : npm run agents -- --agents 4 --minutes 10 --questions 12 --speed 2 --no-ia
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { session } from '../scripts/session.js';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { geom, indexInGeom, linesInCommune, stationOf, stationsInPlace, stopsById } from '../src/network.js';
import { distance, pointAt } from '../src/geo.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  return process.env[`AGENTS_${name.toUpperCase()}`] ?? def;
};
const URL = process.env.SERVER_URL || 'http://localhost:3001';
const { personas: PERSONAS } = JSON.parse(fs.readFileSync(path.join(DIR, 'personas.json'), 'utf8'));
const COUNT = Math.max(1, Number(arg('agents', PERSONAS.length)));
const MINUTES = Math.max(1, Number(arg('minutes', 20)));
const MAX_QUESTIONS = Math.max(0, Number(arg('questions', 16))); // le quota gratuit d'OpenRouter est limité
const SPEED = Math.max(0.5, Number(arg('speed', 2))); // accélération des trajets
const USE_LLM = !process.argv.includes('--no-ia') && process.env.AGENTS_LLM !== '0' && Boolean(process.env.OPENROUTER_API_KEY);
const MODELS = (process.env.OPENROUTER_MODEL || 'google/gemma-4-31b-it:free').split(',').map((m) => m.trim()).filter(Boolean).slice(0, 3);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const clock = () => new Date().toLocaleTimeString('fr-FR');
const stopName = (id) => stopsById.get(id)?.name || id;
let stopping = false;
/** Attente interrompue dès que la simulation s'arrête. */
async function nap(ms) {
  const end = Date.now() + ms;
  while (!stopping && Date.now() < end) await sleep(Math.min(1000, end - Date.now()));
}
/** File d'attente : au plus un appel tous les `gap` ms (le chat accepte 20 messages par minute et par adresse). */
function throttle(gap) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + gap;
    if (at > now) await sleep(at - now);
  };
}
const chatSlot = throttle(5000);
const llmSlot = throttle(4000);

const stats = { trips: 0, km: 0, questions: 0, reports: 0, fakeReports: 0, votes: 0, noRoute: [], errors: [], llmFailures: 0 };
const fakeReports = new Map(); // id -> auteur ; les autres agents « savent » si c'est vrai, comme sur le terrain

async function api(method, p, body, token) {
  const res = await fetch(URL + p, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function llm(prompt, maxTokens = 1200) {
  if (!USE_LLM) return null;
  await llmSlot();
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(40_000),
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, 'Content-Type': 'application/json', 'X-Title': 'GbeBus agents' },
      body: JSON.stringify({ models: MODELS, messages: [{ role: 'user', content: prompt }], temperature: 0.9, max_tokens: maxTokens })
    });
    const data = await res.json().catch(() => ({}));
    const text = data?.choices?.[0]?.message?.content;
    if (!res.ok || !text) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return text;
  } catch (e) {
    stats.llmFailures += 1;
    console.warn(`[IA] modèle indisponible : ${e.message}`);
    return null;
  }
}
const jsonArray = (text) => {
  const m = text?.match(/\[[\s\S]*\]/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
};

class Agent {
  constructor(p, n) {
    this.p = p;
    this.id = `agent-${p.id}${n ? `-${n + 1}` : ''}`;
    this.name = n ? `${p.name}${n + 1}` : p.name;
    this.routine = p.routine.filter((place) => stationsInPlace(place).length);
    if (this.routine.length < 2) throw new Error(`${p.name} : il faut au moins 2 lieux connus dans « routine »`);
    this.step = Math.floor(Math.random() * this.routine.length);
    this.here = pick(stationsInPlace(this.routine[this.step]));
    this.questions = [];
    this.exchanges = [];
    this.events = [];
  }

  say(msg) {
    console.log(`[${clock()}] ${this.name.padEnd(9)} ${msg}`);
    this.events.push(`${clock()} ${msg}`);
  }

  /** Le modèle écrit d'avance les questions de l'agent, dans son style. */
  async prepareQuestions() {
    const lines = [...new Set(this.routine.flatMap((pl) => linesInCommune(pl).map((l) => l.ref || l.id)))].slice(0, 8);
    const text = await llm([
      `Tu joues ${this.p.name}, ${this.p.age} ans, ${this.p.job}, à Abidjan.`,
      `Ta façon d'écrire : ${this.p.style}.`,
      "Tu utilises GbêBus, une appli pour les bus SOTRA d'Abidjan, avec un assistant à qui on écrit dans un chat.",
      `Tes lieux habituels : ${this.routine.join(', ')}. Des lignes de bus qui y passent : ${lines.join(', ')}.`,
      "Écris 8 messages différents que tu enverrais à l'assistant depuis ton téléphone, exactement comme tu écris :",
      "quel bus prendre entre tes lieux, l'arrêt le plus proche, où est tel bus, s'il y a un contrôleur, si le bus est plein,",
      'si une ligne passe à tel endroit, les horaires… Une seule question par message, sans te présenter.',
      'Réponds uniquement par un tableau JSON de 8 chaînes.'
    ].join('\n'));
    const list = jsonArray(text);
    if (Array.isArray(list)) this.questions = list.filter((q) => typeof q === 'string' && q.trim()).map((q) => q.trim().slice(0, 200));
  }

  nextQuestion(dest) {
    if (this.questions.length) return this.questions.shift();
    return pick([
      `Quel bus pour aller à ${dest} ?`,
      'Arrêt le plus proche',
      `Lignes à ${dest}`,
      'Il y a un contrôleur ?',
      `je suis à ${this.here.name}, comment aller à ${dest}`
    ]);
  }

  async ask(q) {
    if (stats.questions >= MAX_QUESTIONS) return;
    stats.questions += 1;
    await chatSlot();
    const last = this.exchanges.at(-1);
    const messages = [...(last ? [{ role: 'user', content: last.q }, { role: 'assistant', content: last.reply }] : []), { role: 'user', content: q }];
    const t0 = Date.now();
    this.say(`demande au chat : « ${q} »`);
    try {
      const r = await api('POST', '/api/chat', {
        messages,
        location: { lat: this.here.lat, lng: this.here.lng, source: 'gps', accuracy: 20 },
        userId: this.id
      }, this.token);
      const ex = { q, reply: r.reply, card: r.card?.type || null, source: r.source, sec: Math.round((Date.now() - t0) / 100) / 10, where: this.here.name };
      this.exchanges.push(ex);
      this.say(`  réponse (${ex.source}, ${ex.sec} s) : « ${String(r.reply).replace(/\s+/g, ' ').slice(0, 140)}… »`);
    } catch (e) {
      this.exchanges.push({ q, reply: `ERREUR : ${e.message}`, card: null, source: 'erreur', sec: null, where: this.here.name });
      this.say(`  pas de réponse : ${e.message}`);
    }
  }

  async run() {
    ({ id: this.id, token: this.token } = await session(URL, this.id)); // jeton signé, comme l'app
    await api('POST', '/api/users', { name: this.name, commune: this.routine[0] }, this.token).catch(() => {});
    if (USE_LLM) await this.prepareQuestions();
    while (!stopping) {
      this.step = (this.step + 1) % this.routine.length;
      try {
        await this.trip(this.routine[this.step]);
      } catch (e) {
        stats.errors.push(`${this.name} : ${e.message}`);
        this.say(`problème : ${e.message}`);
      }
      await nap(rand(20, 60) * 1000);
    }
  }

  async trip(dest) {
    const to = pick(stationsInPlace(dest).filter((s) => stationOf(s.id) !== stationOf(this.here.id)));
    if (!to) return;
    this.say(`attend à ${this.here.name}, va à ${dest} (${to.name})`);
    if (Math.random() < this.p.chatty) await this.ask(this.nextQuestion(dest));
    await this.vote();
    if (stopping) return;

    const it = await api('GET', `/api/itinerary?from=${encodeURIComponent(this.here.id)}&to=${encodeURIComponent(to.id)}`);
    const best = it.options[0];
    if (!best) {
      stats.noRoute.push(`${this.here.name} → ${to.name}`);
      this.say(`aucun bus trouvé pour ${to.name} : prend un gbaka`);
      this.here = to;
      return;
    }
    const first = best.legs[0];
    const eta = best.nextBus?.etaSec ?? 600;
    this.say(`prend le ${first.lineId} (${best.legs.length > 1 ? 'avec correspondance' : 'direct'}), bus dans ${Math.round(eta / 60)} min ${best.nextBus?.estimated === false ? '(en direct)' : '(estimé)'}`);
    // l'attente est raccourcie, et l'agent repose parfois une question sur son bus
    if (eta > 240 && Math.random() < this.p.chatty / 2) await this.ask(pick([`Le ${first.lineId} est où ?`, `le ${first.lineId} arrive quand`]));
    await nap(Math.min(eta * 1000, 90_000) / SPEED);
    for (const leg of best.legs) {
      if (stopping) return;
      await this.ride(leg);
    }
    stats.trips += 1;
  }

  async ride(leg) {
    const g = geom(leg.lineId, leg.dir);
    const i = indexInGeom(g, leg.from);
    const j = i < 0 ? -1 : indexInGeom(g, leg.to, i + 1);
    if (j < 0) throw new Error(`arrêts introuvables sur la ligne ${leg.lineId}`);
    let prog = g.stopProgress[i];
    const start = prog;
    const end = g.stopProgress[j];
    const s = io(URL, { transports: ['websocket'], reconnection: false, auth: { token: this.token } });
    try {
      await new Promise((ok, ko) => {
        s.once('connect', ok);
        s.once('connect_error', ko);
      });
      const started = await s.timeout(8000).emitWithAck('trip:start', { userId: this.id, lineId: leg.lineId, dir: leg.dir }, this.token);
      if (started?.error) throw new Error(started.error);
      this.say(`monte dans le ${leg.lineId} jusqu'à ${stopName(leg.to)} (${leg.stops} arrêts) et partage sa position`);

      const speed = rand(4.5, 7.5) * SPEED; // m/s
      let reportAt = Math.random() < this.p.reports.chance ? rand(start, end) : Infinity;
      let pause = 0;
      while (prog < end && !stopping) {
        if (pause > 0) pause -= 1;
        else {
          const before = prog;
          prog = Math.min(end, prog + speed * 3 * rand(0.6, 1.3));
          if (g.stopProgress.some((sp) => sp > before && sp < prog)) pause = Math.round(3 / SPEED); // arrêt du bus
        }
        const pt = pointAt(g.poly, prog);
        s.emit('trip:pos', { lat: pt.lat + rand(-1e-4, 1e-4), lng: pt.lng + rand(-1e-4, 1e-4) });
        if (prog >= reportAt) {
          reportAt = Infinity; // un seul signalement par trajet
          await this.report(pt, leg);
        }
        await sleep(3000);
      }
      const out = await s.timeout(8000).emitWithAck('trip:end', {}).catch(() => null);
      stats.km += (prog - start) / 1000;
      if (!stopping) this.here = stopsById.get(leg.to);
      this.say(`descend à ${stopName(leg.to)}${out?.earned ? ` (+${out.earned} points)` : ''}`);
    } finally {
      s.disconnect();
    }
  }

  async report(pt, leg) {
    const type = pick(this.p.reports.types);
    const honest = Math.random() < this.p.honesty;
    try {
      const r = await api('POST', '/api/reports', { userId: this.id, type, lat: pt.lat, lng: pt.lng, lineId: leg.lineId, dir: leg.dir }, this.token);
      stats.reports += 1;
      if (!honest && r.report?.id) {
        stats.fakeReports += 1;
        fakeReports.set(r.report.id, this.name);
      }
      this.say(`signale « ${type} »${honest ? '' : ' (FAUX, pour tester la confiance)'}`);
    } catch (e) {
      this.say(`signalement refusé : ${e.message}`);
    }
  }

  /** Confirme ou dément les signalements proches : un faux est le plus souvent démenti. */
  async vote() {
    if (Math.random() > this.p.votes) return;
    const list = await api('GET', '/api/reports').catch(() => []);
    const near = list.filter((r) => distance(r, this.here) < 2000);
    for (const r of near.slice(0, 2)) {
      const still = fakeReports.has(r.id) ? Math.random() < 0.15 : Math.random() < 0.8;
      const out = await api('POST', `/api/reports/${r.id}/vote`, { userId: this.id, still }, this.token).catch(() => null);
      if (out && !out.already) {
        stats.votes += 1;
        this.say(`${still ? 'confirme' : 'dément'} « ${r.label} »${r.stopName ? ` à ${r.stopName}` : ''}`);
      }
    }
  }

  /** L'agent relit ses échanges avec le chat et note chaque réponse. */
  async judge() {
    if (!this.exchanges.length) return;
    if (!USE_LLM) {
      for (const ex of this.exchanges) ex.verdict = ex.source === 'erreur' ? { note: 1, probleme: 'pas de réponse' } : null;
      return;
    }
    const text = await llm([
      `Tu es ${this.p.name}, ${this.p.age} ans, ${this.p.job}, à Abidjan. Tu as posé ces questions à l'assistant de l'appli de bus GbêBus.`,
      "Pour chaque échange, dis honnêtement si la réponse t'aide vraiment à prendre ton bus.",
      'note : 1 (inutile ou fausse) à 5 (parfaite). probleme : ce qui manque ou gêne, en une phrase, ou "" si rien.',
      'Réponds uniquement par un tableau JSON : [{"note": 4, "probleme": "..."}], un objet par échange, dans l\'ordre.',
      '',
      ...this.exchanges.map((ex, k) => `${k + 1}. Question (depuis ${ex.where}) : ${ex.q}\nRéponse : ${ex.reply}${ex.card ? ` [+ carte « ${ex.card} » avec boutons]` : ''}`)
    ].join('\n'), 1500);
    const list = jsonArray(text) || [];
    this.exchanges.forEach((ex, k) => {
      const v = list[k];
      ex.verdict = v && Number.isFinite(Number(v.note)) ? { note: Math.max(1, Math.min(5, Math.round(Number(v.note)))), probleme: String(v.probleme || '') } : null;
    });
  }
}

function writeReport(agents, startedAt, stillFake) {
  const all = agents.flatMap((a) => a.exchanges.map((ex) => ({ ...ex, agent: a.name })));
  const noted = all.filter((ex) => ex.verdict);
  const avg = noted.length ? (noted.reduce((s, ex) => s + ex.verdict.note, 0) / noted.length).toFixed(1).replace('.', ',') : '–';
  const bySource = all.reduce((m, ex) => ({ ...m, [ex.source]: (m[ex.source] || 0) + 1 }), {});
  const timed = all.filter((ex) => ex.sec != null);
  const bad = noted.filter((ex) => ex.verdict.note <= 2);
  const quote = (s) => String(s).replace(/\s+/g, ' ').trim();
  const md = [
    `# Rapport des agents GbêBus du ${new Date(startedAt).toLocaleString('fr-FR')}`,
    '',
    `${agents.length} agents pendant ${Math.round((Date.now() - startedAt) / 60000)} min, trajets accélérés ${SPEED}×, ${USE_LLM ? `questions et notes écrites par l'IA (${MODELS[0]})` : 'sans IA (questions types, pas de notes)'}.`,
    '',
    '## En bref',
    '',
    `- Trajets terminés : ${stats.trips} (${stats.km.toFixed(1).replace('.', ',')} km de position partagée)`,
    `- Questions au chat : ${all.length} (${Object.entries(bySource).map(([k, v]) => `${v} ${k}`).join(', ') || 'aucune'}), réponse en ${timed.length ? (timed.reduce((s, ex) => s + ex.sec, 0) / timed.length).toFixed(1).replace('.', ',') : '–'} s en moyenne`,
    `- Note moyenne donnée par les agents : ${avg} / 5 (${noted.length} réponses notées, ${bad.length} jugées mauvaises)`,
    `- Signalements : ${stats.reports}, dont ${stats.fakeReports} faux ; votes : ${stats.votes}`,
    `- Faux signalements encore visibles à la fin : ${stillFake} sur ${stats.fakeReports}`,
    `- Trajets sans bus trouvé : ${stats.noRoute.length}${stats.noRoute.length ? ` (${[...new Set(stats.noRoute)].join(' ; ')})` : ''}`,
    ...(stats.errors.length ? [`- Erreurs : ${stats.errors.length} (${[...new Set(stats.errors)].slice(0, 5).join(' ; ')})`] : []),
    ...(stats.llmFailures ? [`- Appels à l'IA des agents échoués : ${stats.llmFailures} (quota gratuit d'OpenRouter ?)`] : []),
    '',
    '## Réponses à améliorer',
    '',
    ...(bad.length ? bad.map((ex) => `- **${ex.agent}** : « ${quote(ex.q)} » → « ${quote(ex.reply).slice(0, 300)} »  \n  Note ${ex.verdict.note}/5 : ${ex.verdict.probleme || 'sans détail'}`) : ['Aucune réponse jugée mauvaise.']),
    '',
    '## Détail par agent',
    ...agents.flatMap((a) => [
      '',
      `### ${a.name}, ${a.p.age} ans, ${a.p.job}`,
      '',
      ...(a.exchanges.length
        ? a.exchanges.map((ex) => `- « ${quote(ex.q)} » (depuis ${ex.where})  \n  → « ${quote(ex.reply)} »${ex.card ? ` [carte ${ex.card}]` : ''} · ${ex.source}${ex.sec != null ? `, ${String(ex.sec).replace('.', ',')} s` : ''}${ex.verdict ? `  \n  Note ${ex.verdict.note}/5${ex.verdict.probleme ? ` : ${ex.verdict.probleme}` : ''}` : ''}`)
        : ['Aucune question posée.']),
      '',
      '<details><summary>Journal</summary>',
      '',
      ...a.events.map((e) => `    ${e}`),
      '',
      '</details>'
    ])
  ].join('\n');
  const outDir = path.join(DIR, '..', 'data', 'agents');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `rapport-${new Date(startedAt).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`);
  fs.writeFileSync(file, md);
  return file;
}

async function main() {
  try {
    await api('GET', '/api/health');
  } catch {
    console.error(`Le serveur ne répond pas sur ${URL} : lance d'abord « npm run dev ».`);
    process.exit(1);
  }
  const agents = Array.from({ length: COUNT }, (_, k) => new Agent(PERSONAS[k % PERSONAS.length], Math.floor(k / PERSONAS.length)));
  console.log(`${agents.length} agents pendant ${MINUTES} min (${USE_LLM ? 'avec IA' : 'sans IA'}, au plus ${MAX_QUESTIONS} questions au chat). Ctrl+C pour arrêter plus tôt.`);
  const startedAt = Date.now();

  let finished = false;
  const finish = async () => {
    if (finished) return;
    finished = true;
    stopping = true;
    console.log('\nFin de la simulation : les agents descendent du bus et notent le chat…');
    await Promise.race([Promise.allSettled(runs), sleep(20_000)]);
    for (const a of agents) await a.judge();
    const active = await api('GET', '/api/reports').catch(() => []);
    const stillFake = active.filter((r) => fakeReports.has(r.id)).length;
    const file = writeReport(agents, startedAt, stillFake);
    console.log(`Rapport : ${file}`);
    process.exit(0);
  };
  // départs étalés, comme de vrais passagers
  const runs = agents.map(async (a, k) => {
    await nap(k * 4000);
    if (!stopping) await a.run();
  });
  process.on('SIGINT', finish);
  process.on('SIGTERM', finish);
  setTimeout(finish, MINUTES * 60_000);
}

main();
