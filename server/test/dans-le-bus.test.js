// « Je suis dans le bus » : mauvais numéro, contrôles, un trajet par appareil, points après 3 arrêts,
// GPS perdu puis rétabli, fin au terminus, marche hors du tracé, reprise après rechargement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.DB_FILE = path.join(os.tmpdir(), `gbebus-test-dlb-${process.pid}.json`);
const { distance, pointAt, project } = await import('../src/geo.js');
const { geom } = await import('../src/network.js');
const rt = await import('../src/realtime.js');
const { detourSummary } = await import('../src/detours.js');

const LINE = '770';
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const g = geom(LINE, 1);
const at = (m) => pointAt(g.poly, m);
/** Direction (cap en degrés) où l'on s'éloigne vraiment du tracé depuis p : à 600 m, plus de 350 m du tracé. */
export function awayBearing(p) {
  for (let b = 0; b < 360; b += 15) {
    const q = { lat: p.lat + (600 * Math.cos((b * Math.PI) / 180)) / 111_000, lng: p.lng + (600 * Math.sin((b * Math.PI) / 180)) / 111_000 };
    if (project(g.poly, q).offset > 350) return b;
  }
  throw new Error('pas de direction hors du tracé');
}
const step = (p, b, m) => ({ lat: p.lat + (m * Math.cos((b * Math.PI) / 180)) / 111_000, lng: p.lng + (m * Math.sin((b * Math.PI) / 180)) / 111_000 });
const liveOn = (now) => rt.computeVehicles(now).filter((v) => !v.estimated && v.lineId === LINE);

/** n positions toutes les 5 s à 6 m/s depuis start (m) ; renvoie le dernier statut et l'heure suivante. */
function ride(sid, start, n, t0, speed = 6) {
  let st = null;
  for (let k = 0; k < n; k++) st = rt.updateTripPosition(sid, at(start + k * speed * 5), t0 + k * 5000);
  return { st, t: t0 + n * 5000 };
}

test('mauvais numéro : message clair', () => {
  const out = rt.startTrip('dlb-0', { userId: 'test-dlb-user-00', lineId: '9999', dir: null });
  assert.match(out.error, /n'existe pas/);
});

test('contrôles : position hors d\'Abidjan, saut impossible, positions trop rapprochées', () => {
  rt.startTrip('dlb-1', { userId: 'test-dlb-user-01', lineId: LINE, dir: 1 });
  assert.equal(rt.updateTripPosition('dlb-1', { lat: 48.85, lng: 2.35 }, T0).rejected, 'zone');
  rt.updateTripPosition('dlb-1', at(1000), T0);
  assert.equal(rt.updateTripPosition('dlb-1', at(1006), T0 + 500).rejected, 'frequence');
  assert.equal(rt.updateTripPosition('dlb-1', at(6000), T0 + 5000).rejected, 'vitesse'); // 5 km en 5 s
  assert.equal(rt.updateTripPosition('dlb-1', at(1030), T0 + 5000).rejected, undefined);
  rt.endTrip('dlb-1');
});

test('un seul trajet actif par appareil', () => {
  rt.startTrip('dlb-2a', { userId: 'test-dlb-user-02', lineId: LINE, dir: 1 });
  ride('dlb-2a', g.stopProgress[3], 4, T0);
  const out = rt.startTrip('dlb-2b', { userId: 'test-dlb-user-02', lineId: LINE, dir: 1 }); // 2e onglet
  assert.ok(out.resumed, 'le même trajet continue');
  assert.equal(rt.updateTripPosition('dlb-2a', at(g.stopProgress[3] + 200), T0 + 30_000), null, 'l\'ancienne connexion ne compte plus');
  ride('dlb-2b', g.stopProgress[3] + 120, 3, T0 + 25_000);
  assert.equal(liveOn(T0 + 40_000).filter((v) => v.dir === 1).length, 1);
  rt.endTrip('dlb-2b');
});

test('points : rien avant 3 arrêts parcourus, puis 2 par minute + bonus de fin', () => {
  // 1 arrêt parcouru, 2 min : aucun point
  rt.startTrip('dlb-3', { userId: 'test-dlb-user-03', lineId: LINE, dir: 1 }, T0);
  const s1 = ride('dlb-3', g.stopProgress[1] + 20, 24, T0, 2);
  assert.equal(s1.st.earned, 0);
  assert.ok(s1.st.pendingPoints > 0, 'des points en attente');
  assert.equal(rt.endTrip('dlb-3').earned, 0, 'pas de points sous 3 arrêts');
  // 4 arrêts et plus : points de partage + bonus
  rt.startTrip('dlb-4', { userId: 'test-dlb-user-04', lineId: LINE, dir: 1 }, T0);
  const s2 = ride('dlb-4', g.stopProgress[1] + 20, 36, T0);
  assert.ok(s2.st.stopsDone >= 3, `arrêts parcourus : ${s2.st.stopsDone}`);
  assert.ok(s2.st.earned >= 4, `points du partage : ${s2.st.earned}`);
  const end = rt.endTrip('dlb-4');
  assert.equal(end.earned, s2.st.earned + 10, 'bonus de fin');
  assert.ok(end.stops >= 3);
});

test('GPS perdu puis rétabli : le bus disparaît (plus de position), puis revient au même endroit du tracé', () => {
  rt.startTrip('dlb-5', { userId: 'test-dlb-user-05', lineId: LINE, dir: 1 });
  const { t } = ride('dlb-5', g.stopProgress[2], 6, T0);
  assert.equal(liveOn(t).length, 1);
  assert.equal(liveOn(t + 70_000).length, 0, 'plus de position depuis 70 s');
  const back = t + 90_000;
  const st = rt.updateTripPosition('dlb-5', at(g.stopProgress[2] + 30 * 6 + 90 * 6), back);
  assert.equal(st.rejected, undefined);
  assert.equal(st.dir, 1);
  assert.equal(liveOn(back).length, 1, 'le bus revient');
  rt.endTrip('dlb-5');
});

test('fin au terminus', () => {
  rt.startTrip('dlb-6', { userId: 'test-dlb-user-06', lineId: LINE, dir: 1 });
  const last = g.stopProgress[g.stopProgress.length - 1];
  const { st } = ride('dlb-6', last - 120, 6, T0);
  assert.equal(st.atTerminus, true);
  assert.equal(st.nextStop, null);
  rt.endTrip('dlb-6');
});

test('départ au terminus, sens inconnu : pas de fin automatique', () => {
  // le départ du sens 1 est le terminus d'arrivée du sens 0 : on ne doit pas croire qu'on est arrivé
  rt.startTrip('dlb-6b', { userId: 'test-dlb-user-6b', lineId: LINE, dir: null });
  const { st } = ride('dlb-6b', g.stopProgress[0], 3, T0, 1);
  assert.equal(st.atTerminus, false);
  const { st: st2 } = ride('dlb-6b', g.stopProgress[0] + 20, 12, T0 + 20_000);
  assert.equal(st2.dir, 1);
  assert.equal(st2.atTerminus, false, 'toujours pas : on roule vers l\'autre terminus');
  rt.endTrip('dlb-6b');
});

test('le passager choisit le sens : le choix tient, sauf vrai trajet dans l\'autre sens', () => {
  rt.startTrip('dlb-dir', { userId: 'test-dlb-user-dir', lineId: LINE, dir: null });
  const start = g.stopProgress[2];
  const { st, t } = ride('dlb-dir', start, 8, T0);
  assert.equal(st.dir, 1);
  assert.equal(st.dirSure, true);
  assert.deepEqual(rt.setRiderDir('dlb-dir', 0), { ok: true });
  // juste après le choix : la position suivante ne l'annule pas
  const next = rt.updateTripPosition('dlb-dir', at(start + 8 * 30), t);
  assert.equal(next.dir, 0, 'le choix du passager est gardé');
  assert.equal(next.dirChanged, false);
  // mais s'il roule vraiment dans l'autre sens, le GPS corrige
  const { st: later } = ride('dlb-dir', start + 9 * 30, 10, t + 5000);
  assert.equal(later.dir, 1);
  rt.endTrip('dlb-dir');
});

test('bus dévié (itinéraire modifié par la SOTRA) : suivi sur sa vraie route, sans questions', () => {
  rt.startTrip('dlb-dev', { userId: 'test-dlb-user-dev', lineId: LINE, dir: 1 });
  const start = g.stopProgress[2];
  const { t } = ride('dlb-dev', start, 6, T0);
  const p0 = at(start + 6 * 30);
  const b = awayBearing(p0);
  // le bus quitte son tracé à vitesse de bus (8 m/s), jusqu'à environ 500 m
  const away = (k) => step(p0, b, Math.min(500, k * 40));
  let st = null;
  for (let k = 1; k <= 13; k++) st = rt.updateTripPosition('dlb-dev', away(k), t + k * 5000);
  assert.equal(st.far, true, 'avant confirmation : « Tu sembles loin de la ligne »');
  const t1 = t + 13 * 5000;
  assert.deepEqual(rt.setRiderDetour('dlb-dev', true, t1), { ok: true });
  // il roule encore 4 min sur sa nouvelle route (8 m/s), toujours loin du tracé
  let pos = away(13);
  for (let k = 1; k <= 48; k++) {
    // la nouvelle route serpente : on garde la direction qui reste loin du tracé
    const next = [0, 30, -30, 60, -60, 90, -90].map((d) => step(pos, (b + 90 + d + 360) % 360, 40)).find((q) => project(g.poly, q).offset > 350) || step(pos, b, 40);
    pos = next;
    st = rt.updateTripPosition('dlb-dev', pos, t1 + k * 5000);
  }
  const now = t1 + 48 * 5000;
  assert.equal(st.detour, true);
  assert.equal(st.far, false, 'plus de « loin de la ligne »');
  assert.equal(st.askStillIn, false, 'pas de « toujours dans le bus ? » tant qu\'il roule');
  assert.equal(st.walkingOff, false);
  assert.equal(st.dirSure, true, 'le sens déjà détecté reste sûr hors du tracé');
  assert.equal(st.askDir, false, 'pas de « Ton 770 va vers où ? »');
  const bus = liveOn(now).find((v) => v.detour);
  assert.ok(bus, 'le bus dévié est visible en direct');
  assert.ok(distance(bus, pos) < 30, `affiché à sa vraie position (écart ${Math.round(distance(bus, pos))} m), pas sur l'ancien tracé`);
  rt.endTrip('dlb-dev');

  // enregistrée pour la page admin, sans identifiant ni position exacte
  const d = detourSummary(now).find((x) => x.lineId === LINE && x.dir === 1);
  assert.ok(d, 'déviation enregistrée');
  assert.equal(d.trips, 1);
  assert.ok(d.from, 'arrêt où le bus quitte son tracé');
  assert.ok(d.points.length >= 10, `${d.points.length} cases parcourues`);
  assert.ok(d.points.every(([la, ln, n]) => Math.abs(la / 0.0005 - Math.round(la / 0.0005)) < 1e-6 && Math.abs(ln / 0.0005 - Math.round(ln / 0.0005)) < 1e-6 && n === 1), 'positions arrondies à la grille');
  assert.ok(d.usual.length > 10, 'tracé habituel pour la carte');
  assert.ok(!JSON.stringify(d).includes('test-dlb-user'), 'aucun identifiant de passager');
});

test('déviations : un trajet compté une fois, arrêt de retour sur le tracé, rien sans confirmation', () => {
  const before = detourSummary(T0 + 3_600_000).find((x) => x.lineId === LINE && x.dir === 0)?.trips || 0;
  const g0 = geom(LINE, 0);
  const at0 = (m) => pointAt(g0.poly, m);
  rt.startTrip('dlb-dv2', { userId: 'test-dlb-user-dv2', lineId: LINE, dir: 0, detour: true }, T0);
  const start = g0.stopProgress[3];
  let t = T0;
  for (let k = 0; k < 6; k++) rt.updateTripPosition('dlb-dv2', at0(start + k * 30), (t += 5000));
  const awayFrom = (p) => {
    for (let x = 0; x < 360; x += 15) if (project(g0.poly, step(p, x, 600)).offset > 350) return x;
    throw new Error('pas de direction hors du tracé');
  };
  // deux sorties du tracé pendant le même trajet, avec un retour entre les deux
  for (const m of [start + 150, start + 600]) {
    const p = at0(m);
    const bb = awayFrom(p);
    for (let k = 1; k <= 10; k++) assert.equal(rt.updateTripPosition('dlb-dv2', step(p, bb, Math.min(500, k * 40)), (t += 5000)).rejected, undefined);
    t += 60_000;
    assert.equal(rt.updateTripPosition('dlb-dv2', at0(m + 300), t).rejected, undefined);
    for (let k = 1; k <= 3; k++) rt.updateTripPosition('dlb-dv2', at0(m + 300 + k * 30), (t += 5000));
  }
  const p0 = at0(start + 150);
  const b = awayFrom(p0);
  rt.endTrip('dlb-dv2');
  // un passager qui n'a pas confirmé l'itinéraire modifié n'enregistre rien
  rt.startTrip('dlb-dv3', { userId: 'test-dlb-user-dv3', lineId: LINE, dir: 0 }, t);
  for (let k = 0; k < 4; k++) rt.updateTripPosition('dlb-dv3', at0(start + k * 30), (t += 5000));
  for (let k = 1; k <= 10; k++) rt.updateTripPosition('dlb-dv3', step(p0, b, Math.min(500, k * 40)), (t += 5000));
  rt.endTrip('dlb-dv3');

  const d = detourSummary(t).find((x) => x.lineId === LINE && x.dir === 0);
  assert.equal(d.trips, before + 1, 'un seul trajet malgré deux sorties');
  assert.ok(d.to, 'arrêt où le bus rejoint son tracé');
  assert.ok(d.points.every(([, , n]) => n === 1), 'une case n\'est comptée qu\'une fois par trajet');
  assert.ok(d.toward, 'direction affichée');
});

test('marche hors du tracé pendant 3 min : trajet terminé automatiquement', () => {
  rt.startTrip('dlb-7', { userId: 'test-dlb-user-07', lineId: LINE, dir: 1 });
  const { t } = ride('dlb-7', g.stopProgress[2], 4, T0);
  const p0 = at(g.stopProgress[2] + 20);
  let st;
  // descend et s'éloigne à pied (1,2 m/s) : ~250 m du tracé, puis continue à marcher
  const b = awayBearing(p0);
  // 1,2 m/s : environ 250 m du tracé en 3,5 min, puis 3 min de plus hors du tracé
  for (let k = 0; k < 90; k++) st = rt.updateTripPosition('dlb-7', step(p0, b, Math.min(500, 6 * (k + 1))), t + k * 5000);
  assert.ok(!st.onRoute);
  assert.equal(st.walkingOff, true);
  // en bus sur le tracé : jamais
  rt.endTrip('dlb-7');
});

test('reprise après rechargement : même trajet, mêmes points', () => {
  rt.startTrip('dlb-8', { userId: 'test-dlb-user-08', lineId: LINE, dir: null }, T0);
  const { st, t } = ride('dlb-8', g.stopProgress[1] + 20, 36, T0);
  assert.equal(st.dir, 1);
  rt.pauseTrip('dlb-8'); // page rechargée : la connexion se coupe
  const out = rt.startTrip('dlb-8b', { userId: 'test-dlb-user-08', lineId: LINE, dir: null }, t);
  assert.ok(out.resumed);
  assert.equal(out.dir, 1, 'sens gardé');
  const after = rt.updateTripPosition('dlb-8b', at(g.stopProgress[1] + 20 + 36 * 30), t + 5000);
  assert.ok(after.earned >= st.earned && st.earned > 0, 'points gardés (et ceux de la minute suivante)');
  assert.ok(after.stopsDone >= st.stopsDone);
  rt.endTrip('dlb-8b');
});

test('itinéraire modifié jusqu\'à la fin : arrêts et points comptés d\'après la distance roulée', () => {
  // 1 arrêt sur le tracé, puis le bus dévie (confirmé) ~550 m à côté du tracé pendant 4 arrêts
  const from = 8;
  const mid = g.stopProgress[from + 1];
  const end = g.stopProgress[from + 5];
  const run = (sid, userId, speedM, rejoin = false) => {
    rt.startTrip(sid, { userId, lineId: LINE, dir: 1 }, T0);
    let t = T0;
    for (let m = g.stopProgress[from] - 10; m <= mid; m += 35, t += 5000) rt.updateTripPosition(sid, at(m), t);
    rt.setRiderDetour(sid, true, t);
    const b = awayBearing(at(mid));
    let st;
    for (let m = mid; m <= end; m += speedM * 5, t += 5000) st = rt.updateTripPosition(sid, step(at(m), b, 550), t);
    assert.equal(st.onRoute, false);
    // retour sur le tracé pour un dernier arrêt
    if (rejoin) for (let m = end; m <= g.stopProgress[from + 6] + 10; m += 35, t += 5000) rt.updateTripPosition(sid, at(m), t);
    return rt.endTrip(sid);
  };
  // dévié puis revenu sur le tracé : les arrêts sautés ne comptent qu'une fois (1 + 4 + 1 = 6)
  const back = run('dlb-dev-3', 'test-dlb-user-dev3', 7, true);
  assert.ok(back.stops >= 5 && back.stops <= 7, `arrêts comptés après retour : ${back.stops}`);
  const bus = run('dlb-dev-1', 'test-dlb-user-dev1', 7); // ~25 km/h
  assert.ok(bus.stops >= 3, `arrêts comptés : ${bus.stops}`);
  assert.ok(bus.earned > 10, `points : ${bus.earned} (partage + bonus)`);
  // à pied (1,2 m/s) hors du tracé, même en disant « itinéraire modifié » : la distance ne compte pas
  const walk = run('dlb-dev-2', 'test-dlb-user-dev2', 1.2);
  assert.ok(walk.stops < 3, `à pied : ${walk.stops} arrêts`);
  assert.equal(walk.earned, 0);
});