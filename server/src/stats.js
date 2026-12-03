// Indicateurs pour le propriétaire (page /admin) : compteurs par jour, gardés dans db.json.
// Les faux passagers (simulateur « sim-… », agents IA « agent-… ») sont comptés à part.
import { allUsers, save, statsDay, statsDays } from './store.js';

export const isBot = (id) => /^(sim|agent)-/.test(String(id || ''));
/** Jour au format AAAA-MM-JJ (Abidjan est à l'heure UTC toute l'année). */
export const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

function bump(d, k, n = 1) {
  d[k] = (d[k] || 0) + n;
}

/** Compte un évènement du jour (trips, reports, votes…), à part pour les robots. */
export function track(field, userId, n = 1) {
  bump(statsDay(dayKey()), isBot(userId) ? `${field}Bots` : field, n);
  save();
}

export function trackLine(lineId, userId) {
  if (isBot(userId)) return;
  const d = statsDay(dayKey());
  d.lines ??= {};
  bump(d.lines, lineId);
  save();
}

/** Visiteur unique du jour (identifiant anonyme de l'app). La liste n'est gardée que pour aujourd'hui. */
export function trackVisit(uid) {
  if (!uid || isBot(uid)) return;
  const key = dayKey();
  const d = statsDay(key);
  d.seen ??= [];
  if (d.seen.includes(uid)) return;
  d.seen.push(uid);
  d.visitors = d.seen.length;
  for (const [k, old] of Object.entries(statsDays())) if (k !== key) delete old.seen;
  save();
}

export function trackPeak(n) {
  const d = statsDay(dayKey());
  if (n > (d.peak || 0)) {
    d.peak = n;
    save();
  }
}

// Dernières questions posées au chat (en mémoire seulement, sans identifiant)
const recent = [];
export function trackChat({ userId, question, source, ms }) {
  track('chat', userId);
  track(`chat_${source}`, userId);
  if (isBot(userId)) return;
  track('chatMs', userId, ms);
  recent.unshift({ at: Date.now(), q: String(question || '').slice(0, 140), source, sec: Math.round(ms / 100) / 10 });
  recent.length = Math.min(recent.length, 30);
}

const sum = (list, f) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);

/** Tout ce que montre la page du propriétaire. */
export function summary({ sockets, riders, reports, startedAt, chatEnabled }) {
  const users = allUsers();
  const real = users.filter((u) => !isBot(u.id));
  const days = statsDays();
  const today = days[dayKey()] || {};

  const history = [];
  for (let i = 13; i >= 0; i--) {
    const k = dayKey(Date.now() - i * 86_400_000);
    const d = days[k] || {};
    history.push({
      day: k,
      visitors: d.visitors || 0,
      newUsers: real.filter((u) => u.createdAt && dayKey(u.createdAt) === k).length,
      chat: d.chat || 0,
      trips: d.trips || 0,
      reports: d.reports || 0,
      peak: d.peak || 0
    });
  }

  const lineCount = {};
  for (const h of history.slice(-7)) for (const [id, n] of Object.entries(days[h.day]?.lines || {})) lineCount[id] = (lineCount[id] || 0) + n;
  const topLines = Object.entries(lineCount).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([lineId, trips]) => ({ lineId, trips }));

  const byType = {};
  for (const r of reports) bump(byType, r.label);
  const realChat = today.chat || 0;

  return {
    generatedAt: Date.now(),
    now: {
      connected: sockets.filter((uid) => !isBot(uid)).length,
      connectedBots: sockets.filter(isBot).length,
      sharing: riders.filter((r) => !isBot(r.userId)).length,
      sharingBots: riders.filter((r) => isBot(r.userId)).length,
      reports: reports.length,
      reportsByType: byType
    },
    today: {
      visitors: today.visitors || 0,
      newUsers: history.at(-1).newUsers,
      peak: today.peak || 0,
      chat: realChat,
      chatAI: today.chat_openrouter || 0,
      chatLocal: today.chat_local || 0,
      chatAvgSec: realChat ? Math.round((today.chatMs || 0) / realChat / 100) / 10 : null,
      trips: today.trips || 0,
      reports: today.reports || 0,
      votes: today.votes || 0,
      bots: { chat: today.chatBots || 0, trips: today.tripsBots || 0, reports: today.reportsBots || 0 }
    },
    totals: {
      users: real.length,
      bots: users.length - real.length,
      trips: sum(real, (u) => u.trips),
      shareHours: Math.round(sum(real, (u) => u.shareSeconds) / 360) / 10,
      reports: sum(real, (u) => u.reports),
      points: sum(real, (u) => u.points),
      redeemed: sum(real, (u) => u.redeemed?.length)
    },
    history,
    topLines,
    recentQuestions: recent,
    server: {
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576),
      node: process.version,
      chatAI: chatEnabled
    }
  };
}
