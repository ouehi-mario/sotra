// Déviations : quand un passager confirme « le bus a changé d'itinéraire, je suis dedans »,
// on garde (sans identifiant) où le bus quitte son tracé, par où il passe et où il le rejoint.
// Le propriétaire les voit dans la page /admin (« le 770 dévie souvent à Treichville »).
import { directionLabel, linesById, nearestStops, stopsById } from './network.js';
import { isBot } from './stats.js';
import { detourStore, save } from './store.js';

export const DETOUR_KEEP_MS = 30 * 86_400_000; // 30 jours
const CELL = 0.0005; // ≈ 55 m : les positions sont arrondies à une grille, jamais gardées telles quelles
const MAX_CELLS = 600; // par ligne et par sens

const cellKey = (lat, lng) => `${(Math.round(lat / CELL) * CELL).toFixed(4)},${(Math.round(lng / CELL) * CELL).toFixed(4)}`;
const bump = (o, k) => { if (k) o[k] = (o[k] || 0) + 1; };

function prune(all, now) {
  for (const [k, e] of Object.entries(all)) {
    if (now - e.last > DETOUR_KEEP_MS) { delete all[k]; continue; }
    for (const [c, v] of Object.entries(e.cells)) if (now - v.last > DETOUR_KEEP_MS) delete e.cells[c];
  }
}

/**
 * À chaque position d'un passager en mode « itinéraire modifié ».
 * `off` : il est hors du tracé habituel. Le trajet compte une fois, chaque case de la grille
 * une fois par trajet (un passager ne peut pas gonfler un point à lui seul).
 */
export function recordDetour(r, { lat, lng, off }, now = Date.now()) {
  if (!r.detour || isBot(r.userId)) return;
  const all = detourStore();
  const log = r.detourLog;
  if (!off) {
    // retour sur le tracé : on note l'arrêt où le bus le rejoint
    if (log?.open) {
      log.open = false;
      const e = all[log.key];
      if (e) { bump(e.to, r.currentStop); save(); }
    }
    return;
  }
  const key = `${r.lineId}:${r.dir ?? '?'}`;
  if (!log || !log.open) {
    prune(all, now);
    const e = (all[key] ??= { lineId: r.lineId, dir: r.dir ?? null, trips: 0, first: now, last: now, from: {}, to: {}, cells: {} });
    if (!log) { e.trips += 1; r.detourLog = { cells: new Set(), open: true, key }; } else Object.assign(log, { open: true, key });
    bump(e.from, r.currentStop); // dernier arrêt de la ligne avant la sortie du tracé
  }
  const e = all[r.detourLog.key];
  if (!e) return;
  e.last = now;
  const c = cellKey(lat, lng);
  if (r.detourLog.cells.has(c)) return;
  r.detourLog.cells.add(c);
  if (!e.cells[c] && Object.keys(e.cells).length >= MAX_CELLS) return;
  const cell = (e.cells[c] ??= { n: 0, last: now, near: placeOf(lat, lng) });
  cell.n += 1;
  cell.last = now;
  save();
}

function placeOf(lat, lng) {
  const s = nearestStops(lat, lng, 1)[0];
  return s ? (s.quartier || s.commune || s.name || '') : '';
}

const top = (o) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]);
const stopName = (id) => stopsById.get(id)?.name || null;

/** Tracé habituel, allégé (au plus ~150 points) pour la carte de l'admin. */
function usualShape(lineId, dir) {
  const d = linesById.get(lineId)?.directions.find((x) => x.dir === dir);
  if (!d?.shape?.length) return [];
  const step = Math.max(1, Math.ceil(d.shape.length / 150));
  const out = d.shape.filter((_, i) => i % step === 0);
  if (out.at(-1) !== d.shape.at(-1)) out.push(d.shape.at(-1));
  return out.map(([la, ln]) => [Math.round(la * 1e5) / 1e5, Math.round(ln * 1e5) / 1e5]);
}

/** Ce que montre la page du propriétaire, déviations les plus récentes d'abord. */
export function detourSummary(now = Date.now()) {
  const all = detourStore();
  return Object.values(all)
    .filter((e) => now - e.last <= DETOUR_KEEP_MS)
    .sort((a, b) => b.last - a.last)
    .slice(0, 40)
    .map((e) => {
      const cells = Object.entries(e.cells).filter(([, v]) => now - v.last <= DETOUR_KEEP_MS);
      const places = {};
      for (const [, v] of cells) if (v.near) places[v.near] = (places[v.near] || 0) + v.n;
      return {
        lineId: e.lineId,
        dir: e.dir,
        toward: e.dir == null ? null : directionLabel(e.lineId, e.dir) || null,
        color: linesById.get(e.lineId)?.color || null,
        trips: e.trips,
        first: e.first,
        last: e.last,
        from: stopName(top(e.from)[0]?.[0]),
        to: stopName(top(e.to)[0]?.[0]),
        via: top(places).slice(0, 3).map(([p]) => p),
        points: cells.map(([k, v]) => [...k.split(',').map(Number), v.n]),
        usual: e.dir == null ? [] : usualShape(e.lineId, e.dir)
      };
    });
}
