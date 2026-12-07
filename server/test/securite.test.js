// Sécurité : identité signée (pas d'accès au compte d'un autre avec son seul identifiant) et points
// protégés contre la triche (faux comptes à la chaîne, double échange, plafond par jour).
// Un vrai serveur local est lancé sur une base temporaire : rien ne touche la production.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

const PORT = 3900 + (process.pid % 90);
const URL = `http://127.0.0.1:${PORT}`;
const SECRET = crypto.randomBytes(24).toString('hex');
const DB = path.join(os.tmpdir(), `gbebus-test-secu-${process.pid}.json`);
const sign = (id) => `${id}.${crypto.createHmac('sha256', SECRET).update('uid:' + id).digest('base64url')}`;
const DAY = 24 * 3600_000;
const old = Date.now() - 3 * DAY;
const seedUser = (id, extra) => ({ id, name: 'Passager', commune: 'Yopougon', points: 0, trips: 0, reports: 0, helped: 0, shareSeconds: 0, trust: 1, favorites: [], redeemed: [], createdAt: Date.now(), claimed: true, ...extra });
// comptes établis (créés il y a 3 jours, avec des trajets) : impossibles à fabriquer par l'API
fs.writeFileSync(DB, JSON.stringify({
  users: {
    'riche-etabli-01': seedUser('riche-etabli-01', { points: 5000, trips: 4, createdAt: old }),
    'votant-etabli-01': seedUser('votant-etabli-01', { trips: 2, createdAt: old }),
    'ancien-compte-01': { ...seedUser('ancien-compte-01', { points: 42 }), claimed: undefined } // d'avant les jetons
  },
  reports: []
}));

let srv;
before(async () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  srv = spawn(process.execPath, ['src/index.js'], {
    cwd: dir,
    env: { ...process.env, PORT: String(PORT), DB_FILE: DB, TOKEN_SECRET: SECRET, OPENROUTER_API_KEY: '', ADMIN_CODE: '', KEEP_AWAKE: '0', RENDER_EXTERNAL_URL: '', ACCOUNTS_PER_HOUR: '5', REPORTS_PER_10MIN: '3', NODE_ENV: 'production', RENDER: '', PUBLIC_URL: 'https://gbebus.example', ALLOWED_ORIGINS: '' },
    stdio: 'ignore'
  });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${URL}/api/health`)).ok) return; } catch { /* pas encore prêt */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('serveur de test pas démarré');
});
after(() => { srv?.kill(); fs.rmSync(DB, { force: true }); });

async function call(method, p, { body, token, ip, origin, proto } = {}) {
  const res = await fetch(URL + p, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ip ? { 'X-Forwarded-For': ip } : {}), ...(origin ? { Origin: origin } : {}), ...(proto ? { 'X-Forwarded-Proto': proto } : {}) },
    redirect: 'manual',
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
}
const session = async (id, opts) => (await call('POST', '/api/session', { body: { id }, ...opts })).data.token;
const me = async (id, token) => (await call('GET', `/api/users/${id}`, { token })).data;
const pt = { lat: 5.3005, lng: -4.0125 }; // Treichville

test('jeton : un nouvel appareil en reçoit un, un identifiant déjà pris n\'en reçoit pas d\'autre', async () => {
  const t = await session('alice-device-01');
  assert.ok(t && t.startsWith('alice-device-01.'));
  const again = await call('POST', '/api/session', { body: { id: 'alice-device-01' } });
  assert.equal(again.status, 409, 'un autre appareil ne peut pas réclamer cet identifiant');
  const withToken = await call('POST', '/api/session', { body: { id: 'alice-device-01' }, token: t });
  assert.equal(withToken.status, 200, 'le bon appareil retrouve sa session');
  // compte d'avant les jetons : réclamé une seule fois, avec ses points
  const legacy = await call('POST', '/api/session', { body: { id: 'ancien-compte-01' } });
  assert.equal(legacy.status, 200);
  assert.equal(legacy.data.user.points, 42);
  assert.equal((await call('POST', '/api/session', { body: { id: 'ancien-compte-01' } })).status, 409);
});

test('IDOR : l\'identifiant d\'un autre ne suffit plus pour lire ou modifier son compte', async () => {
  const a = await session('idor-alice-01');
  const b = await session('idor-bob-001');
  assert.equal((await call('GET', '/api/users/idor-bob-001')).status, 401, 'sans jeton');
  assert.equal((await call('GET', '/api/users/idor-bob-001', { token: a })).status, 403, 'avec le jeton d\'un autre');
  assert.equal((await call('GET', '/api/users/idor-bob-001', { token: 'idor-bob-001.faux' })).status, 401, 'jeton forgé');
  assert.equal((await call('PUT', '/api/users/idor-bob-001/favorites', { token: a, body: { favorites: [] } })).status, 403);
  assert.equal((await call('POST', '/api/users', { token: a, body: { id: 'idor-bob-001', name: 'Pirate' } })).status, 403);
  assert.equal((await me('idor-bob-001', b)).name, 'Passager', 'le nom de Bob n\'a pas changé');
  assert.equal((await call('POST', '/api/rewards/redeem', { body: { userId: 'riche-etabli-01', rewardId: 'ticket', requestId: 'vol-de-points-1' } })).status, 401, 'échanger les points d\'un autre');
  // signaler au nom d'un autre : le signalement est compté pour l'auteur du jeton
  const r = await call('POST', '/api/reports', { token: a, body: { userId: 'idor-bob-001', type: 'bouchon', ...pt } });
  assert.equal(r.status, 200);
  assert.equal((await me('idor-bob-001', b)).reports, 0);
  assert.equal((await me('idor-alice-01', a)).reports, 1);
});

test('faux comptes à la chaîne : limités par réseau, et leurs confirmations ne rapportent rien', async () => {
  const ip = '203.0.113.7';
  let created = 0, refused = 0;
  for (let i = 0; i < 8; i++) {
    const out = await call('POST', '/api/session', { body: { id: `sybil-${i}-xxxxxx` }, ip });
    if (out.status === 200) created += 1; else if (out.status === 429) refused += 1;
  }
  assert.equal(created, 5);
  assert.equal(refused, 3);

  const author = await session('auteur-signal-01');
  const rep = await call('POST', '/api/reports', { token: author, body: { type: 'controleur', lat: 5.3205, lng: -4.0172 } });
  assert.equal(rep.data.earned, 10);
  const id = rep.data.report.id;
  for (let i = 0; i < 4; i++) {
    const t = await session(`faux-votant-${i}-x`);
    await call('POST', `/api/reports/${id}/vote`, { token: t, body: { still: true } });
  }
  assert.equal((await me('auteur-signal-01', author)).points, 10, 'des comptes neufs ne font pas gagner de points');
  await call('POST', `/api/reports/${id}/vote`, { token: sign('votant-etabli-01'), body: { still: true } });
  assert.equal((await me('auteur-signal-01', author)).points, 12, 'un compte établi, si');
});

test('échange de points : compte établi, une seule fois par demande, un par jour, code imprévisible', async () => {
  const fresh = await session('neuf-echange-01');
  assert.equal((await call('POST', '/api/rewards/redeem', { token: fresh, body: { rewardId: 'ticket', requestId: 'demande-neuf-01' } })).status, 403);

  const rich = sign('riche-etabli-01');
  assert.equal((await call('POST', '/api/rewards/redeem', { token: rich, body: { rewardId: 'ticket' } })).status, 400, 'requestId obligatoire');
  assert.equal((await call('POST', '/api/rewards/redeem', { token: rich, body: { rewardId: 'ticket', cost: 1, requestId: 'demande-riche-01' } })).status, 200);
  // la même demande envoyée deux fois (double clic, réseau qui renvoie) : servie une seule fois
  const twice = await Promise.all([1, 2].map(() => call('POST', '/api/rewards/redeem', { token: rich, body: { rewardId: 'ticket', requestId: 'demande-riche-01' } })));
  assert.ok(twice.every((x) => x.status === 200 && x.data.already));
  assert.equal((await me('riche-etabli-01', rich)).points, 5000 - 600, 'prix du serveur (le « cost » envoyé est ignoré), débité une fois');
  assert.equal((await call('POST', '/api/rewards/redeem', { token: rich, body: { rewardId: 'ticket', requestId: 'demande-riche-02' } })).status, 429, 'un échange par jour');
  assert.match(twice[0].data.code, /^GB-[A-Z0-9]{8}$/);
});

test('trajet partagé : impossible sans jeton valide, l\'identité ne vient jamais du message', async () => {
  const ask = (auth) => new Promise((resolve, reject) => {
    const s = io(URL, { transports: ['websocket'], auth, reconnection: false });
    s.on('connect_error', reject);
    s.on('connect', () => s.emit('trip:start', { userId: 'riche-etabli-01', lineId: '770', dir: 1 }, (out) => { s.close(); resolve(out); }));
  });
  assert.equal((await ask({})).session, true);
  assert.equal((await ask({ token: 'riche-etabli-01.faux' })).session, true);
  assert.equal((await ask({ uid: 'riche-etabli-01' })).session, true, 'l\'ancien « uid » ne suffit plus');
  const ok = await ask({ token: await session('passager-ws-01') });
  assert.equal(ok.error, undefined);
});

test('plafond de points par jour', async () => {
  process.env.DB_FILE = path.join(os.tmpdir(), `gbebus-test-secu-unit-${process.pid}.json`);
  const { addPoints, DAILY_POINTS_MAX } = await import('../src/store.js');
  const u = { points: 0 };
  const t0 = Date.UTC(2026, 11, 7, 10);
  for (let i = 0; i < 100; i++) addPoints(u, 10, t0);
  assert.equal(u.points, DAILY_POINTS_MAX);
  assert.equal(addPoints(u, 10, t0 + DAY), 10, 'le lendemain, on regagne');
  u.points = 1000;
  assert.equal(addPoints(u, -600, t0 + DAY), -600, 'un échange n\'est pas plafonné');
});

test('en-têtes de sécurité, sans X-Powered-By', async () => {
  for (const p of ['/', '/api/network', '/sw.js']) {
    const { headers: h } = await call('GET', p);
    const csp = h.get('content-security-policy') || '';
    assert.match(csp, /default-src 'self'/, p);
    assert.match(csp, /script-src 'self';/, `${p} : aucun script en ligne ni d'un autre site`);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    assert.equal(h.get('x-frame-options'), 'DENY');
    assert.equal(h.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(h.get('permissions-policy').startsWith('geolocation=(self), microphone=(), camera=()'));
    assert.equal(h.get('x-powered-by'), null);
  }
});

test('HTTPS : http renvoyé vers https, HSTS et wss en https', async () => {
  const http = await call('GET', '/lignes?x=1', { proto: 'http' });
  assert.equal(http.status, 308);
  assert.equal(http.headers.get('location'), `https://127.0.0.1:${PORT}/lignes?x=1`);
  const https = await call('GET', '/', { proto: 'https' });
  assert.match(https.headers.get('strict-transport-security'), /max-age=31536000/);
  assert.match(https.headers.get('content-security-policy'), new RegExp(`connect-src 'self' wss://127.0.0.1:${PORT}`));
  assert.equal((await call('GET', '/')).headers.get('strict-transport-security'), null, 'pas de HSTS en http local');
});

test('CORS : seule l\x27adresse de GbêBus, jamais « * »', async () => {
  const ok = await call('GET', '/api/rewards', { origin: 'https://gbebus.example' });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://gbebus.example');
  const evil = await call('GET', '/api/rewards', { origin: 'https://pirate.example' });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  // en ligne, une page d'un autre site (même en local) ne peut rien modifier
  const t = await session('cors-victime-01');
  assert.equal((await call('POST', '/api/users', { token: t, origin: 'https://pirate.example', body: { name: 'Pirate' } })).status, 403);
  assert.equal((await call('POST', '/api/users', { token: t, origin: 'http://localhost:5173', body: { name: 'Pirate' } })).status, 403);
  assert.equal((await call('POST', '/api/users', { token: t, origin: 'https://gbebus.example', body: { name: 'Awa' } })).status, 200);
  // temps réel : une page d'un autre site ne peut pas se brancher
  const connect = (origin) => new Promise((resolve) => {
    const s = io(URL, { transports: ['websocket'], reconnection: false, extraHeaders: { Origin: origin } });
    s.on('connect', () => { s.close(); resolve(true); });
    s.on('connect_error', () => { s.close(); resolve(false); });
  });
  assert.equal(await connect('https://pirate.example'), false);
  assert.equal(await connect('https://gbebus.example'), true);
});

test('faux signalements en masse : limités par réseau, même avec plusieurs comptes', async () => {
  const ip = '198.51.100.9';
  const codes = [];
  for (let i = 0; i < 5; i++) {
    const t = await session(`masse-${i}-xxxxxxx`);
    codes.push((await call('POST', '/api/reports', { token: t, ip, body: { type: 'panne', lat: 5.30 + i * 0.01, lng: -4.0 } })).status);
  }
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  const t = await session('masse-hors-zone-01');
  assert.equal((await call('POST', '/api/reports', { token: t, body: { type: 'panne', lat: 48.85, lng: 2.35 } })).status, 400, 'Paris : refusé');
});
