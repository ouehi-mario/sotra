import 'dotenv/config';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import { Server } from 'socket.io';
import { answer } from './chat.js';
import { geom, linesById, nearestStops, publicNetwork, resolveRef, stopsById } from './network.js';
import { planTrip } from './plan.js';
import { detectLine } from './live.js';
import {
  arrivals, cleanReports, computeVehicles, confirmStillIn, setRiderDir, createReport, endTrip, lineStatus, liveRiders, publicReports,
  pauseTrip, REPORT_TYPES, setWatchers, startTrip, updateTripPosition, voteReport
} from './realtime.js';
import { addPoints, getUser, isEstablished, publicUser, REWARDS, save, signToken, verifyToken } from './store.js';
import { isBot, summary, trackChat, trackPeak, trackVisit } from './stats.js';

const PORT = Number(process.env.PORT || 3001);
const STARTED_AT = Date.now();
const app = express();
// Derrière un hébergeur (Render, Railway, Cloudflare…), req.ip doit être l'adresse du client et non celle du proxy
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
app.use(cors());
app.use(compression()); // le réseau (tracés de 112 lignes) pèse ~700 Ko, ~150 Ko compressé
app.use(express.json({ limit: '50kb' }));

// --- Identité de l'appareil ------------------------------------------------------
// Jeton signé (Authorization: Bearer …) remis par POST /api/session. L'identifiant seul ne suffit pas :
// sans le jeton, impossible de lire ou modifier le profil d'un autre, d'échanger ses points ou de signaler en son nom.
const bearer = (req) => (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
function auth(req, res, next) {
  const uid = verifyToken(bearer(req));
  if (!uid) return res.status(401).json({ error: 'Session expirée, relance l\'app', session: true });
  req.uid = uid;
  next();
}
const sameUser = (req, res, next) => (req.params.id === req.uid ? next() : res.status(403).json({ error: 'Accès refusé' }));

/** Limite simple : au plus max actions par fenêtre de ms, par clé (adresse IP, appareil…). */
function limiter(max, ms) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, l] of hits) if (!l.some((t) => now - t < ms)) hits.delete(k); }, 5 * 60_000).unref();
  return (key, now = Date.now()) => {
    const l = (hits.get(key) || []).filter((t) => now - t < ms);
    if (l.length >= max) return false;
    l.push(now);
    hits.set(key, l);
    return true;
  };
}
// les outils locaux (simulateur, agents, trace) créent beaucoup d'appareils : pas de limite en local direct
const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.get('x-forwarded-for');
const newAccounts = limiter(Number(process.env.ACCOUNTS_PER_HOUR || 10), 3600_000);

const num = (v) => (v === undefined || v === '' ? NaN : Number(v));
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

// --- Réseau -----------------------------------------------------------------
app.get('/api/health', (_req, res) => res.json({ ok: true, chat: Boolean(process.env.OPENROUTER_API_KEY) }));
app.get('/api/network', (_req, res) => res.json({ ...publicNetwork(), reportTypes: REPORT_TYPES }));

app.get('/api/stops/nearby', (req, res) => {
  const lat = num(req.query.lat), lng = num(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return bad(res, 'lat et lng requis');
  res.json(nearestStops(lat, lng, Math.min(10, Number(req.query.n) || 3)));
});

app.get('/api/stops/:id/arrivals', (req, res) => {
  if (!stopsById.has(req.params.id)) return bad(res, 'Arrêt inconnu', 404);
  // ?line=18 : seulement cette ligne ; ?each=1 : le prochain bus de chaque ligne (toutes les lignes) ;
  // sinon les 10 prochains bus, toutes lignes
  const line = req.query.line ? String(req.query.line) : null;
  const all = arrivals(req.params.id).filter((a) => !line || a.lineId === line).sort((a, b) => a.etaSec - b.etaSec);
  if (req.query.each) {
    const seen = new Set();
    return res.json(all.filter((a) => !seen.has(a.lineId) && seen.add(a.lineId)));
  }
  res.json(all.slice(0, 10));
});

app.get('/api/lines/:id/status', (req, res) => {
  const dir = Number(req.query.dir) === 1 ? 1 : 0;
  if (!linesById.has(req.params.id)) return bad(res, 'Ligne inconnue', 404);
  res.json(lineStatus(req.params.id, dir));
});

app.get('/api/itinerary', (req, res) => {
  // un arrêt (identifiant) ou un lieu (« place:Yopougon ») de chaque côté : même calcul que l'assistant
  // ?at= (millisecondes) : partir plus tard, avec les horaires prévus
  const at = Number(req.query.at);
  const plan = planTrip(String(req.query.from || ''), String(req.query.to || ''), undefined, { at: Number.isFinite(at) ? at : undefined });
  if (!plan) return bad(res, 'Départ et arrivée requis');
  res.json(plan);
});

app.get('/api/vehicles', (_req, res) => res.json(computeVehicles()));

const liveOnly = (vs) => vs.filter((v) => !v.estimated);
/** Bus estimés : [ligne, sens, position en m, vitesse en m/s, identifiant] + l'heure du calcul. */
const compactEstimated = (vs) => ({
  t: Date.now(),
  list: vs.filter((v) => v.estimated).map((v) => [v.lineId, v.dir, v.progress, Math.round(v.speed * 100) / 100, v.id])
});

// --- Détection de la ligne : « Tu es dans le 81 ? » ---------------------------
// La trace GPS des 2-3 dernières minutes (envoyée par l'app, jamais gardée) comparée aux tracés.
app.post('/api/detect-line', (req, res) => {
  const trace = Array.isArray(req.body?.trace) ? req.body.trace.slice(-120).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng), t: Number(p.t) })) : [];
  res.json(detectLine(trace));
});

// --- Signalements -----------------------------------------------------------
app.get('/api/reports', (_req, res) => res.json(publicReports()));

app.post('/api/reports', auth, (req, res) => {
  const b = req.body || {};
  const out = createReport({ userId: req.uid, type: b.type, lat: num(b.lat), lng: num(b.lng), lineId: b.lineId, dir: b.dir, detail: b.detail });
  if (out.error) return bad(res, out.error);
  io.emit('reports', publicReports());
  res.json(out);
});

app.post('/api/reports/:id/vote', auth, (req, res) => {
  const out = voteReport({ userId: req.uid, reportId: req.params.id, still: Boolean(req.body?.still) });
  if (out.error) return bad(res, out.error);
  io.emit('reports', publicReports());
  res.json(out);
});

// --- Utilisateurs, points, récompenses ---------------------------------------
// Premier lancement : l'appareil reçoit son jeton. Un identifiant déjà réclamé n'en reçoit pas d'autre
// (l'app en tire alors un nouveau) ; un compte d'avant les jetons est réclamé une fois, par le premier qui le présente.
app.post('/api/session', (req, res) => {
  const id = String(req.body?.id || '');
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(id)) return bad(res, 'Identifiant invalide');
  const known = verifyToken(bearer(req));
  if (known === id) return res.json({ token: bearer(req), user: publicUser(getUser(id, false)) });
  let u = getUser(id, false);
  if (u?.claimed) return bad(res, 'Identifiant déjà utilisé', 409);
  if (!u) {
    if (!isLocal(req) && !newAccounts(req.ip)) return bad(res, 'Trop de nouveaux comptes depuis ce réseau, réessaie plus tard', 429);
    u = getUser(id);
  }
  u.claimed = true;
  save();
  res.json({ token: signToken(id), user: publicUser(u) });
});

app.post('/api/users', auth, (req, res) => {
  if (req.body?.id && req.body.id !== req.uid) return bad(res, 'Accès refusé', 403);
  const u = getUser(req.uid, false);
  if (typeof req.body.name === 'string' && req.body.name.trim()) u.name = req.body.name.trim().slice(0, 30);
  if (typeof req.body.commune === 'string' && req.body.commune.trim()) u.commune = req.body.commune.trim().slice(0, 40);
  save();
  res.json(publicUser(u));
});

app.get('/api/users/:id', auth, sameUser, (req, res) => {
  const u = getUser(req.params.id, false); // une simple lecture ne crée pas de compte
  if (!u) return bad(res, 'Utilisateur inconnu', 404);
  res.json(publicUser(u));
});

app.put('/api/users/:id/favorites', auth, sameUser, (req, res) => {
  const u = getUser(req.uid, false);
  if (!u) return bad(res, 'Identifiant invalide');
  const list = Array.isArray(req.body?.favorites) ? req.body.favorites : [];
  u.favorites = list
    .filter((f) => f && typeof f.from === 'string' && typeof f.to === 'string' && resolveRef(f.from) && resolveRef(f.to) && f.from !== f.to)
    .slice(0, 10)
    .map((f) => ({ id: String(f.id || `${f.from}-${f.to}`).slice(0, 60), label: String(f.label || '').slice(0, 30), from: f.from, to: f.to }));
  save();
  res.json(publicUser(u));
});

app.get('/api/rewards', (_req, res) => res.json(REWARDS));

// Échange : le prix vient du serveur, le solde est revérifié, une même demande (requestId) n'est jamais
// servie deux fois, au plus REDEEM_PER_DAY échanges par jour, et seulement pour un compte établi.
const REDEEM_PER_DAY = 1;
app.post('/api/rewards/redeem', auth, (req, res) => {
  const u = getUser(req.uid, false);
  const r = REWARDS.find((x) => x.id === req.body?.rewardId);
  if (!u || !r) return bad(res, 'Demande invalide');
  const requestId = typeof req.body?.requestId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(req.body.requestId) ? req.body.requestId : null;
  if (!requestId) return bad(res, 'Demande invalide');
  const prev = u.redeemed.find((x) => x.requestId === requestId);
  if (prev) return res.json({ ok: true, code: prev.code, user: publicUser(u), already: true });
  if (!isEstablished(u)) return bad(res, 'Les échanges sont ouverts 24 h après ton premier trajet partagé', 403);
  const now = Date.now();
  if (u.redeemed.filter((x) => now - x.at < 24 * 3600_000).length >= REDEEM_PER_DAY) return bad(res, 'Un échange par jour au plus, réessaie demain', 429);
  if (u.points < r.cost) return bad(res, 'Pas assez de points');
  addPoints(u, -r.cost);
  const code = `GB-${crypto.randomBytes(6).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`;
  u.redeemed.push({ rewardId: r.id, code, at: now, requestId, cost: r.cost });
  console.log(`[échange] compte ${u.id.slice(0, 6)}… · ${r.id} · -${r.cost} pts`);
  save();
  // À brancher sur un vrai fournisseur (opérateur mobile, partenaire)
  res.json({ ok: true, code, user: publicUser(u) });
});

// --- Chat --------------------------------------------------------------------
const chatHits = new Map();
// Vide les adresses inactives depuis plus d'une minute (sinon la liste grossit sans fin)
setInterval(() => {
  const now = Date.now();
  for (const [ip, hits] of chatHits) if (!hits.some((t) => now - t < 60_000)) chatHits.delete(ip);
}, 5 * 60_000).unref();
app.post('/api/chat', async (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  const hits = (chatHits.get(ip) || []).filter((t) => now - t < 60_000);
  if (hits.length >= 20) return bad(res, 'Trop de messages, réessaie dans une minute', 429);
  hits.push(now);
  chatHits.set(ip, hits);
  const loc = req.body?.location;
  const location = loc && Number.isFinite(Number(loc.lat)) ? {
    lat: Number(loc.lat),
    lng: Number(loc.lng),
    source: loc.source === 'demo' ? 'demo' : 'gps',
    accuracy: Number.isFinite(Number(loc.accuracy)) ? Math.round(Number(loc.accuracy)) : null,
    demoName: typeof loc.demoName === 'string' ? loc.demoName.slice(0, 60) : null
  } : null;
  const t0 = Date.now();
  const msgs = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const question = [...msgs].reverse().find((m) => m?.role === 'user')?.content;
  const chatUid = verifyToken(bearer(req));
  const done = (out) => trackChat({ userId: chatUid, question, source: out.source, ms: Date.now() - t0 });

  if (!req.body?.stream) {
    const out = await answer(msgs, location, { fast: Boolean(req.body?.fast) });
    done(out);
    return res.json(out);
  }
  // En flux (SSE) : le texte s'affiche au fur et à mesure ; la carte du trajet n'arrive qu'à la fin,
  // avec le texte définitif (remplacé si le modèle s'est écarté du trajet calculé).
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const send = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.flush?.(); // la compression garde sinon le texte en mémoire
  };
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort()); // l'utilisateur a quitté : on arrête le modèle
  const out = await answer(msgs, location, { onDelta: (t) => send('delta', { t }), signal: ctrl.signal, fast: Boolean(req.body?.fast) });
  done(out);
  if (!res.writableEnded) {
    send('done', out);
    res.end();
  }
});

// --- Propriétaire : indicateurs (code secret ADMIN_CODE, jamais demandé aux passagers) ---------
const adminFails = new Map(); // ip -> [heures des essais ratés]
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
app.get('/api/admin/stats', (req, res) => {
  const code = process.env.ADMIN_CODE;
  if (!code) return bad(res, 'Page propriétaire désactivée : ajoute ADMIN_CODE dans la configuration du serveur.', 503);
  const now = Date.now();
  const fails = (adminFails.get(req.ip) || []).filter((t) => now - t < 15 * 60_000);
  if (fails.length >= 10) return bad(res, 'Trop d\'essais, réessaie dans 15 minutes', 429);
  if (!crypto.timingSafeEqual(digest(req.get('x-admin-code') || ''), digest(code))) {
    adminFails.set(req.ip, [...fails, now]);
    return bad(res, 'Code incorrect', 401);
  }
  adminFails.delete(req.ip);
  res.set('Cache-Control', 'no-store');
  res.json(summary({
    sockets: [...socketUsers.values()],
    riders: liveRiders(),
    reports: publicReports(),
    startedAt: STARTED_AT,
    chatEnabled: Boolean(process.env.OPENROUTER_API_KEY)
  }));
});

// --- App web (après « npm run build ») ---------------------------------------
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/(api|socket\.io)).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// --- Réveil : sur Render, le serveur s'endort après 15 min sans visite et met ~1 min à repartir.
// Il se visite lui-même toutes les 10 min (Render donne son adresse publique dans RENDER_EXTERNAL_URL).
const selfUrl = process.env.KEEP_AWAKE_URL || process.env.RENDER_EXTERNAL_URL;
if (selfUrl && process.env.KEEP_AWAKE !== '0') {
  setInterval(() => {
    fetch(`${selfUrl.replace(/\/$/, '')}/api/health`).catch(() => {});
  }, 10 * 60_000).unref();
}

// --- Temps réel ----------------------------------------------------------------
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// identifiant anonyme de l'app de chaque connexion (pour compter les personnes connectées)
const socketUsers = new Map();
io.on('connection', (socket) => {
  setWatchers(io.engine.clientsCount);
  // regarder les bus : sans compte ; partager un trajet : jeton signé obligatoire (identité jamais prise du message)
  const uid = verifyToken(socket.handshake.auth?.token);
  socketUsers.set(socket.id, uid);
  trackVisit(uid);
  trackPeak([...socketUsers.values()].filter((u) => !isBot(u)).length);
  const vs = computeVehicles();
  socket.emit('vehicles', liveOnly(vs));
  socket.emit('estimated', compactEstimated(vs));
  socket.emit('reports', publicReports());

  socket.on('trip:start', (data, ack) => {
    const out = uid ? startTrip(socket.id, { lineId: data?.lineId, dir: data?.dir, userId: uid }) : { error: 'Session expirée, relance l\'app', session: true };
    if (typeof ack === 'function') ack(out);
  });

  socket.on('trip:pos', (data, ack) => {
    const out = updateTripPosition(socket.id, { lat: Number(data?.lat), lng: Number(data?.lng) });
    if (typeof ack === 'function') ack(out);
  });

  // « Oui, je suis toujours dans le bus » (après « Tu es toujours dans le 81 ? »)
  socket.on('trip:still', (_data, ack) => {
    const out = confirmStillIn(socket.id);
    if (typeof ack === 'function') ack(out || { ok: false });
  });

  socket.on('trip:dir', (data, ack) => {
    const out = setRiderDir(socket.id, data?.dir);
    if (typeof ack === 'function') ack(out);
  });

  socket.on('trip:end', (_data, ack) => {
    const out = endTrip(socket.id);
    if (typeof ack === 'function') ack(out || { durationSec: 0, earned: 0 });
  });

  socket.on('disconnect', () => {
    socketUsers.delete(socket.id);
    pauseTrip(socket.id);
    setWatchers(io.engine.clientsCount);
  });
});

// Bus en direct toutes les 2 s ; bus estimés (des centaines) en format compact toutes les 15 s :
// l'app les fait avancer elle-même entre deux envois, pour économiser les données mobiles.
let tick = 0;
setInterval(() => {
  const vs = computeVehicles();
  io.emit('vehicles', liveOnly(vs));
  if (tick++ % 8 === 0) io.emit('estimated', compactEstimated(vs));
}, 2000);
setInterval(() => {
  const before = publicReports().length;
  cleanReports();
  if (publicReports().length !== before) io.emit('reports', publicReports());
}, 30_000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`GbêBus serveur prêt sur http://localhost:${PORT}`);
  console.log(process.env.OPENROUTER_API_KEY ? 'Chat : OpenRouter activé' : 'Chat : pas de clé OpenRouter, réponses simples sans IA');
});

export { geom };
