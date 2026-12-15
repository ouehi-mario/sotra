// Suivi GPS des passagers : chaque position est projetée sur le tracé de la ligne, puis on en déduit
// le sens, l'arrêt actuel, le prochain arrêt et les temps d'arrivée. Fonctions pures (testables) :
// l'état d'un passager est un simple objet { lineId, dir, dirChosen, history, ... }.
import { DWELL_SEC } from './data/network.js';
import { distance, project } from './geo.js';
import { allGeometries, geom, linesById, stopsById } from './network.js';

export const OFF_ROUTE_M = 200; // au-delà, la position n'est plus sur le tracé
export const OFF_ROUTE_ASK_MS = 2 * 60_000; // hors du tracé depuis 2 min : « Tu es toujours dans le 81 ? »
export const FAR_M = 300; // « Tu sembles loin de la ligne 81. Tu es sûr du numéro ? »
export const WALK_END_MS = 3 * 60_000; // hors du tracé à vitesse de marche pendant 3 min : trajet terminé
export const HISTORY_MS = 3 * 60_000; // vitesse lissée sur les 3 dernières minutes
const DIR_MIN_M = 60; // déplacement minimal pour décider du sens
const AT_STOP_M = 40; // « à l'arrêt » à moins de 40 m de sa position sur le tracé

/** Les sens de la ligne qui ont un tracé. */
const dirsOf = (lineId) => (linesById.get(lineId)?.directions || []).map((d) => d.dir).filter((d) => geom(lineId, d));

/** Ajoute une position GPS à l'historique du passager (projetée sur chaque sens de la ligne). */
export function trackPoint(r, { lat, lng }, now = Date.now()) {
  const proj = {};
  for (const d of dirsOf(r.lineId)) proj[d] = project(geom(r.lineId, d).poly, { lat, lng });
  r.history = (r.history || []).filter((h) => now - h.t <= HISTORY_MS);
  r.history.push({ t: now, lat, lng, proj });
  if (r.history.length > 90) r.history.shift();
  // sens : détecté d'après la progression, vérifié avec l'ordre des arrêts
  const det = detectDir(r);
  const before = { dir: r.dir, sure: r.dirSure || r.dirChosen != null }; // sens donné ou déjà sûr
  // un sens déjà sûr le reste tant que rien ne le contredit : hors du tracé (déviation, itinéraire modifié)
  // ou sans assez de positions sur le tracé, il n'y a simplement plus de quoi le vérifier
  r.dirSure = det.sure || (Boolean(r.dirSure) && det.dir == null);
  let dirChanged = false;
  if (det.dir != null && (r.dir == null || (det.sure && det.dir !== r.dir))) {
    dirChanged = before.dir != null && before.sure; // une simple devinette qui se précise n'est pas une correction
    r.dir = det.dir;
  }
  if (r.dir == null) r.dir = det.guess ?? dirsOf(r.lineId)[0] ?? 0;
  const cur = proj[r.dir] || { progress: 0, offset: Infinity };
  Object.assign(r, { lat, lng, progress: cur.progress, offset: cur.offset, t: now });
  // hors du tracé : depuis quand ?
  if (cur.offset > OFF_ROUTE_M) r.offRouteSince = r.offRouteSince || now;
  else r.offRouteSince = null;
  return { dirChanged };
}

/**
 * Sens du trajet : celui où la distance parcourue depuis le terminus augmente (de façon régulière),
 * sur le tracé, et où l'on passe les arrêts dans l'ordre. Incertain tant qu'on a peu bougé.
 * @returns {{ dir: number|null, sure: boolean, guess: number|null }}
 */
export function detectDir(r) {
  const h = (r.history || []);
  const dirs = dirsOf(r.lineId);
  if (dirs.length === 1) return { dir: dirs[0], sure: true, guess: dirs[0] };
  const scores = [];
  for (const d of dirs) {
    const pts = h.filter((x) => x.proj[d] && x.proj[d].offset <= OFF_ROUTE_M);
    if (pts.length < 2) { scores.push({ d, net: 0, mono: 0, offset: Infinity, onRoute: pts.length }); continue; }
    const net = pts[pts.length - 1].proj[d].progress - pts[0].proj[d].progress;
    let up = 0, moves = 0;
    for (let i = 1; i < pts.length; i++) {
      const delta = pts[i].proj[d].progress - pts[i - 1].proj[d].progress;
      if (Math.abs(delta) < 5) continue; // immobile (feu rouge, arrêt)
      moves += 1;
      if (delta > 0) up += 1;
    }
    // vérification avec l'ordre des arrêts : l'index du prochain arrêt ne recule pas
    const g = geom(r.lineId, d);
    const nextIdx = (p) => g.stopProgress.findIndex((sp) => sp > p);
    const stopsOk = nextIdx(pts[pts.length - 1].proj[d].progress) >= nextIdx(pts[0].proj[d].progress) || nextIdx(pts[pts.length - 1].proj[d].progress) === -1;
    const offset = pts.reduce((s, x) => s + x.proj[d].offset, 0) / pts.length;
    scores.push({ d, net, mono: moves ? up / moves : 0, offset, stopsOk, onRoute: pts.length });
  }
  const good = scores.filter((s) => s.net >= DIR_MIN_M && s.mono >= 0.6 && s.stopsOk);
  // devinette : sur le tracé le plus proche, sinon celui où l'on avance le plus
  const guess = [...scores].sort((a, b) => (b.net > 0) - (a.net > 0) || a.offset - b.offset)[0]?.d ?? null;
  if (good.length === 1) return { dir: good[0].d, sure: true, guess };
  if (good.length > 1) {
    // deux sens sur des rues différentes : le plus proche du GPS, s'il l'est nettement
    good.sort((a, b) => a.offset - b.offset);
    if (good[1].offset - good[0].offset > 40) return { dir: good[0].d, sure: true, guess };
  }
  return { dir: null, sure: false, guess };
}

/** Vitesse lissée (m/s) sur l'historique, le long du sens actuel ; null si inconnue. */
export function smoothedSpeed(r) {
  const pts = (r.history || []).filter((x) => x.proj[r.dir] && x.proj[r.dir].offset <= OFF_ROUTE_M);
  if (pts.length < 2) return null;
  const a = pts[0], b = pts[pts.length - 1];
  const dt = (b.t - a.t) / 1000;
  if (dt < 20) return null;
  const v = (b.proj[r.dir].progress - a.proj[r.dir].progress) / dt;
  return v > 0.5 ? Math.min(20, v) : null;
}

/**
 * Où en est le passager : arrêt actuel (ou dernier passé), prochain arrêt, temps d'arrivée aux arrêts suivants.
 * Vitesse réelle lissée si connue, sinon vitesse moyenne de la ligne (durée du trajet dans les données).
 */
export function riderStatus(r, now = Date.now(), { factor = 1, count = 5 } = {}) {
  const g = geom(r.lineId, r.dir);
  if (!g || r.progress == null) return null;
  const p = r.progress;
  let atIdx = -1, lastIdx = -1;
  g.stopProgress.forEach((sp, i) => {
    if (Math.abs(sp - p) <= AT_STOP_M) atIdx = i;
    if (sp <= p + AT_STOP_M) lastIdx = i;
  });
  const nextIdx = g.stopProgress.findIndex((sp) => sp > p + AT_STOP_M);
  const measured = smoothedSpeed(r);
  const speed = measured || g.speed * factor;
  const etas = [];
  if (nextIdx >= 0) {
    for (let i = nextIdx; i < g.stopIds.length && etas.length < count; i++) {
      const dwell = (i - nextIdx) * DWELL_SEC;
      etas.push({ stopId: g.stopIds[i], name: stopsById.get(g.stopIds[i])?.name, etaSec: Math.round((g.stopProgress[i] - p) / speed + dwell) });
    }
  }
  const off = r.offRouteSince ? now - r.offRouteSince : 0;
  // vitesse au sol (sans le tracé) sur la dernière minute : marche ou bus ?
  const recent = (r.history || []).filter((x) => now - x.t <= 60_000);
  let ground = null;
  if (recent.length >= 2 && recent[recent.length - 1].t - recent[0].t >= 20_000) {
    let m = 0;
    for (let i = 1; i < recent.length; i++) m += distance(recent[i - 1], recent[i]);
    ground = m / ((recent[recent.length - 1].t - recent[0].t) / 1000);
  }
  const lastSp = g.stopProgress[g.stopProgress.length - 1];
  // terminus atteint : sens connu ET on y est arrivé en roulant (pas juste parti du terminus de l'autre sens)
  const arrived = Boolean(r.dirSure || r.dirChosen != null)
    && p >= lastSp - AT_STOP_M
    && (r.history || []).some((x) => x.proj[r.dir] && x.proj[r.dir].progress < lastSp - AT_STOP_M - 60);
  return {
    lineId: r.lineId,
    dir: r.dir,
    dirSure: Boolean(r.dirSure || r.dirChosen != null),
    progress: Math.round(p),
    offset: Math.round(r.offset),
    onRoute: r.offset <= OFF_ROUTE_M,
    currentStop: atIdx >= 0 ? g.stopIds[atIdx] : null,
    lastStop: lastIdx >= 0 ? g.stopIds[lastIdx] : null,
    nextStop: nextIdx >= 0 ? g.stopIds[nextIdx] : null,
    speed: Math.round(speed * 10) / 10,
    speedMeasured: Boolean(measured),
    etas,
    // bus dévié (le passager l'a confirmé) : plus de « loin de la ligne », ni de « toujours dans le bus ? »
    // tant qu'il roule ; on ne redemande que s'il semble marcher (descendu pendant la déviation)
    detour: Boolean(r.detour),
    askStillIn: r.detour ? off >= OFF_ROUTE_ASK_MS && ground != null && ground < 2.5 : off >= OFF_ROUTE_ASK_MS,
    far: !r.detour && r.offset > FAR_M,
    atTerminus: arrived,
    walkingOff: off >= WALK_END_MS && ground != null && ground < 2.5,
    // sens inconnu (le passager ne l'a pas donné) et toujours incertain après 1 min de trajet
    askDir: r.dirChosen == null && !r.dirSure && (r.history?.length || 0) >= 2 && now - r.history[0].t >= 60_000
  };
}

/**
 * Plusieurs passagers sur la même ligne, dans le même sens, à moins de 150 m = un seul bus.
 * @param {{ progress: number }[]} members triés ou non
 */
export const SAME_BUS_M = 150;
export function clusterByProgress(members) {
  const sorted = [...members].sort((a, b) => a.progress - b.progress);
  const out = [];
  for (const m of sorted) {
    const last = out[out.length - 1];
    if (last && m.progress - last[last.length - 1].progress < SAME_BUS_M) last.push(m);
    else out.push([m]);
  }
  return out;
}

/**
 * Détection de la ligne (sans que le passager la donne) : après 2 à 3 min à vitesse de bus,
 * on compare la trace GPS aux tracés des lignes proches. Renvoie les lignes qui collent, la meilleure d'abord.
 * @param {{ lat: number, lng: number, t: number }[]} trace
 */
export function detectLine(trace, { minSpanMs = 120_000 } = {}) {
  const pts = (trace || []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  if (pts.length < 4) return { candidates: [], reason: 'trace trop courte' };
  const span = pts[pts.length - 1].t - pts[0].t;
  if (span < minSpanMs) return { candidates: [], reason: 'moins de 2 min' };
  let path = 0;
  for (let i = 1; i < pts.length; i++) path += distance(pts[i - 1], pts[i]);
  const avg = path / (span / 1000);
  if (avg < 2 || avg > 25) return { candidates: [], reason: 'pas une vitesse de bus' }; // 7 à 90 km/h
  const last = pts[pts.length - 1];
  const cands = [];
  for (const g of allGeometries()) {
    if (linesById.get(g.lineId)?.suspended) continue;
    if (project(g.poly, last).offset > 120) continue; // tri rapide : tracés proches seulement
    const proj = pts.map((p) => project(g.poly, p));
    const near = proj.filter((x) => x.offset <= 60).length / proj.length;
    if (near < 0.85) continue;
    const net = proj[proj.length - 1].progress - proj[0].progress;
    let up = 0, moves = 0;
    for (let i = 1; i < proj.length; i++) {
      const delta = proj[i].progress - proj[i - 1].progress;
      if (Math.abs(delta) < 5) continue;
      moves += 1;
      if (delta > 0) up += 1;
    }
    if (net < 300 || (moves && up / moves < 0.7)) continue;
    const meanOffset = proj.reduce((s, x) => s + x.offset, 0) / proj.length;
    cands.push({ lineId: g.lineId, dir: g.dir, meanOffset: Math.round(meanOffset), near: Math.round(near * 100) / 100 });
  }
  cands.sort((a, b) => a.meanOffset - b.meanOffset);
  return { candidates: cands.slice(0, 3), reason: cands.length ? null : 'aucune ligne ne correspond' };
}
