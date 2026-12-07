// Traces GPS rejouées le long des lignes du réseau : bus collé au tracé, sens détecté,
// arrêt actuel, temps d'arrivée, trace hors du tracé, mauvais sens, deux passagers dans le même bus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.DB_FILE = path.join(os.tmpdir(), `gbebus-test-gps-${process.pid}.json`); // ne touche pas à db.json
const { pointAt, project, distance } = await import('../src/geo.js');
const { geom } = await import('../src/network.js');
const { detectLine } = await import('../src/live.js');
const rt = await import('../src/realtime.js');

const LINE = '770';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0); // un lundi à 9 h (Abidjan = UTC)
const STEP_S = 5; // une position toutes les 5 s
const SPEED = 6; // m/s ≈ 22 km/h

// bruit GPS reproductible (± ~8 m)
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
const noisy = (p, m = 8) => ({ lat: p.lat + (rnd() * m) / 111_000, lng: p.lng + (rnd() * m) / 111_000 });

/** Rejoue une trace : n positions le long de (ligne, sens) à partir de start (m), décalées de side mètres. */
function replay(socketId, { dir, start, n, speed = SPEED, side = 0, t0 = T0 }) {
  const g = geom(LINE, dir);
  let out = null;
  for (let k = 0; k < n; k++) {
    const p = pointAt(g.poly, start + k * speed * STEP_S);
    const q = side ? { lat: p.lat + side / 111_000, lng: p.lng } : noisy(p);
    out = rt.updateTripPosition(socketId, q, t0 + k * STEP_S * 1000);
  }
  return out;
}

test('trace le long du 770 sans donner le sens : sens détecté, bus collé au tracé, arrêts et temps cohérents', () => {
  const sid = 'sock-gps-1';
  assert.ok(rt.startTrip(sid, { userId: 'test-gps-user-01', lineId: LINE, dir: null }).ok);
  const g = geom(LINE, 1);
  const start = g.stopProgress[2] + 50;
  const st = replay(sid, { dir: 1, start, n: 24 }); // 2 min
  assert.equal(st.dir, 1, 'sens détecté');
  assert.ok(st.dirSure, 'sens sûr');
  assert.ok(st.offset < 20, `collé au tracé (écart ${st.offset} m)`);
  const prog = start + 23 * SPEED * STEP_S;
  const expectedNext = g.stopIds[g.stopProgress.findIndex((sp) => sp > prog + 40)];
  assert.equal(st.nextStop, expectedNext, 'prochain arrêt');
  assert.ok(st.speedMeasured && Math.abs(st.speed - SPEED) < 1, `vitesse lissée ≈ 6 m/s (${st.speed})`);
  const e = st.etas[0];
  const ideal = (g.stopProgress[g.stopIds.indexOf(e.stopId)] - prog) / SPEED;
  assert.ok(Math.abs(e.etaSec - ideal) <= Math.max(20, ideal * 0.25), `temps d'arrivée ${e.etaSec}s ≈ ${Math.round(ideal)}s`);
  assert.ok(st.etas.every((x, i) => i === 0 || x.etaSec > st.etas[i - 1].etaSec), 'temps croissants');
  assert.equal(st.askStillIn, false);
  rt.endTrip(sid);
});

test('arrêté à un arrêt : c\'est l\'arrêt actuel', () => {
  const sid = 'sock-gps-2';
  rt.startTrip(sid, { userId: 'test-gps-user-02', lineId: LINE, dir: 1 });
  const g = geom(LINE, 1);
  const st = replay(sid, { dir: 1, start: g.stopProgress[4], n: 6, speed: 0 });
  assert.equal(st.currentStop, g.stopIds[4]);
  assert.equal(st.nextStop, g.stopIds[5]);
  rt.endTrip(sid);
});

test('mauvais sens choisi : corrigé d\'après la progression et l\'ordre des arrêts', () => {
  const sid = 'sock-gps-3';
  rt.startTrip(sid, { userId: 'test-gps-user-03', lineId: LINE, dir: 0 }); // il a choisi l'autre sens
  const g = geom(LINE, 1);
  let changed = false;
  for (let k = 0; k < 24; k++) {
    const out = rt.updateTripPosition(sid, noisy(pointAt(g.poly, g.stopProgress[1] + k * SPEED * STEP_S)), T0 + k * 5000);
    changed ||= out.dirChanged;
  }
  const st = rt.riderState(sid, T0 + 23 * 5000);
  assert.equal(st.dir, 1, 'sens corrigé');
  assert.ok(changed, 'le passager est prévenu du changement');
  rt.endTrip(sid);
});

test('hors du tracé plus de 2 min : « Tu es toujours dans le bus ? », puis plus rien après « Oui »', () => {
  const sid = 'sock-gps-4';
  rt.startTrip(sid, { userId: 'test-gps-user-04', lineId: LINE, dir: 1 });
  const g = geom(LINE, 1);
  replay(sid, { dir: 1, start: g.stopProgress[2], n: 6 }); // sur le tracé
  const t1 = T0 + 30_000;
  // il s'éloigne peu à peu du tracé (25 m toutes les 5 s, jusqu'à ~650 m) : un vrai déplacement, pas un saut
  const p0 = pointAt(g.poly, g.stopProgress[2] + 150);
  let bear = 0;
  for (let b = 0; b < 360; b += 15) { const q = { lat: p0.lat + (600 * Math.cos((b * Math.PI) / 180)) / 111_000, lng: p0.lng + (600 * Math.sin((b * Math.PI) / 180)) / 111_000 }; if (project(g.poly, q).offset > 350) { bear = b; break; } }
  const away = (k) => { const m = Math.min(650, 25 * (k + 1)); return { lat: p0.lat + (m * Math.cos((bear * Math.PI) / 180)) / 111_000, lng: p0.lng + (m * Math.sin((bear * Math.PI) / 180)) / 111_000 }; };
  let st;
  for (let k = 0; k <= 34; k++) st = rt.updateTripPosition(sid, away(k), t1 + k * 5000);
  assert.equal(st.onRoute, false);
  assert.ok(st.far, '« Tu sembles loin de la ligne »');
  assert.equal(st.askStillIn, true, 'question posée après 2 min');
  rt.confirmStillIn(sid, t1 + 34 * 5000);
  st = rt.riderState(sid, t1 + 35 * 5000);
  assert.equal(st.askStillIn, false, 'pas redemandé tout de suite');
  // court écart (< 2 min) : pas de question
  const sid2 = 'sock-gps-5';
  rt.startTrip(sid2, { userId: 'test-gps-user-05', lineId: LINE, dir: 1 });
  for (let k = 0; k < 14; k++) st = rt.updateTripPosition(sid2, away(k), T0 + k * 5000);
  assert.equal(st.askStillIn, false);
  rt.endTrip(sid);
  rt.endTrip(sid2);
});

test('deux passagers dans le même bus (à moins de 150 m) = un seul bus ; plus loin = deux bus', () => {
  const g = geom(LINE, 1);
  const base = g.stopProgress[3];
  const ride = (sid, user, offsetM) => {
    rt.startTrip(sid, { userId: user, lineId: LINE, dir: 1 });
    for (let k = 0; k < 8; k++) rt.updateTripPosition(sid, pointAt(g.poly, base + offsetM + k * 30), T0 + k * 5000);
  };
  ride('sock-a', 'test-gps-user-0a', 0);
  ride('sock-b', 'test-gps-user-0b', 60);
  let live = rt.computeVehicles(T0 + 7 * 5000).filter((v) => !v.estimated && v.lineId === LINE && v.dir === 1);
  assert.equal(live.length, 1, 'un seul bus');
  assert.equal(live[0].riders, 2, 'En direct · 2 passagers');
  const onShape = project(g.poly, live[0]);
  assert.ok(onShape.offset < 5, 'le bus est dessiné sur le tracé');
  ride('sock-c', 'test-gps-user-0c', 900);
  live = rt.computeVehicles(T0 + 7 * 5000).filter((v) => !v.estimated && v.lineId === LINE && v.dir === 1);
  assert.equal(live.length, 2, 'un autre bus 900 m plus loin');
  // les temps de passage utilisent le bus en direct en priorité
  const nextStop = g.stopIds[g.stopProgress.findIndex((sp) => sp > base + 600)];
  const vs = rt.computeVehicles(T0 + 7 * 5000);
  const arr = rt.arrivals(nextStop, vs).filter((a) => a.lineId === LINE && a.dir === 1);
  const mine = arr.find((a) => a.vehicleId === live.sort((x, y) => x.progress - y.progress)[0].id);
  assert.ok(mine && mine.estimated === false && mine.riders === 2, 'le bus en direct est dans les prochains passages');
  // pas de bus estimé en double à côté du bus en direct
  const near = vs.filter((v) => v.estimated && v.lineId === LINE && v.dir === 1 && Math.abs(v.progress - live[0].progress) < 1500);
  assert.equal(near.length, 0, 'le direct remplace l\'estimation');
  for (const s of ['sock-a', 'sock-b', 'sock-c']) rt.endTrip(s);
});

test('détection de la ligne : 3 min à vitesse de bus le long du 770 → « Tu es dans le 770 ? »', () => {
  const g = geom(LINE, 1);
  const trace = [];
  for (let k = 0; k < 36; k++) trace.push({ ...noisy(pointAt(g.poly, g.stopProgress[6] + k * SPEED * STEP_S)), t: T0 + k * 5000 });
  const { candidates } = detectLine(trace);
  assert.ok(candidates.some((c) => c.lineId === LINE && c.dir === 1), JSON.stringify(candidates));
  // à pied (1 m/s) : pas un bus
  const walk = trace.map((p, k) => ({ ...noisy(pointAt(g.poly, g.stopProgress[6] + k * 5)), t: p.t }));
  assert.equal(detectLine(walk).candidates.length, 0);
  // trop court (1 min)
  assert.equal(detectLine(trace.slice(0, 12)).candidates.length, 0);
  // loin de toute ligne
  const far = trace.map((p) => ({ ...p, lat: p.lat + 0.05 }));
  assert.ok(!detectLine(far).candidates.some((c) => c.lineId === LINE));
  assert.ok(distance(trace[0], trace[35]) > 300);
});
