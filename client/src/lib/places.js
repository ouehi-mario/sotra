// Recherche d'un départ ou d'une arrivée : communes, quartiers connus et arrêts.
// Tolère les fautes (« yopugon » → Yopougon) et classe par popularité (nombre de lignes),
// pas par ordre alphabétique. Une valeur est l'identifiant d'un arrêt ou « place:Nom » pour un lieu.
import { norm } from './geo.js';

// Surnoms courants (les mêmes que ceux que comprend l'assistant)
const NICKNAMES = {
  yop: 'yopougon', yopou: 'yopougon', koum: 'koumassi', treich: 'treichville', marco: 'marcory', adjam: 'adjame',
  plato: 'plateau', coco: 'cocody', cocodi: 'cocody', bingue: 'bingerville', portbouet: 'port bouet'
};

/** Index de recherche, construit une fois au chargement du réseau. */
export function buildSearchIndex(n, stopsById) {
  const linesAtStation = new Map(); // station -> Set(lignes)
  for (const l of n.lines) {
    for (const id of l.stops) {
      const st = stopsById.get(id)?.station || id;
      if (!linesAtStation.has(st)) linesAtStation.set(st, new Set());
      linesAtStation.get(st).add(l.id);
    }
  }
  const entries = [];
  for (const p of n.places || []) {
    entries.push({
      ref: `place:${p.name}`, name: p.name, kind: p.kind,
      sub: p.kind === 'commune' ? `Commune · ${p.lines} lignes` : `Quartier · ${p.lines} lignes`,
      words: norm(p.name).split(' '),
      // les communes passent devant : c'est ce que les gens tapent le plus
      pop: p.lines + (p.kind === 'commune' ? 40 : p.kind === 'zone' ? 15 : 5)
    });
  }
  const seen = new Set();
  for (const s of n.stops) {
    const st = s.station || s.id;
    if (seen.has(st)) continue;
    seen.add(st);
    entries.push({
      ref: s.id, name: s.name, kind: 'stop',
      sub: [s.quartier, s.commune].filter(Boolean).join(', '),
      words: norm(`${s.name} ${s.quartier || ''} ${s.commune || ''}`).split(/[\s'’-]+/).filter(Boolean),
      nameWords: norm(s.name).split(/[\s'’-]+/),
      pop: linesAtStation.get(st)?.size || 0
    });
  }
  return { entries, linesAtStation };
}

function lev(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Qualité de la correspondance d'un mot tapé avec un mot du nom : 3 début exact, 2 contenu, 1 avec une faute, 0 rien. */
function wordScore(w, words) {
  let best = 0;
  for (const e of words) {
    if (e.startsWith(w)) return 3;
    if (w.length >= 3 && e.includes(w)) best = Math.max(best, 2);
    else if (w.length >= 4) {
      const max = w.length >= 7 ? 2 : 1;
      const d = Math.min(lev(w, e.slice(0, w.length)), lev(w, e.slice(0, w.length + 1)), lev(w, e.slice(0, Math.max(1, w.length - 1))));
      if (d <= max) best = Math.max(best, 1);
    }
  }
  return best;
}

export function searchPlaces(index, query, limit = 8) {
  const words = norm(query).split(/[\s'’-]+/).filter(Boolean).map((w) => NICKNAMES[w] || w);
  if (!words.length || words.join('').length < 2) return [];
  const out = [];
  for (const e of index.entries) {
    let score = 0;
    for (const w of words) {
      const s = wordScore(w, e.words);
      if (!s) { score = -1; break; }
      score += s;
    }
    if (score < 0) continue;
    const startsName = (e.nameWords || e.words)[0]?.startsWith(words[0]) ? 2 : 0;
    out.push({ e, rank: (score + startsName) * 1000 + e.pop });
  }
  return out.sort((a, b) => b.rank - a.rank).slice(0, limit).map((x) => x.e);
}

/** Nom affiché d'une valeur (arrêt ou lieu). */
/** « 209, 210, 40 et 26 autres » : les autres lignes du même trajet, en bref. */
export function altList(alt = [], n = 3) {
  return alt.length <= n ? alt.join(', ') : `${alt.slice(0, n).join(', ')} et ${alt.length - n} autre${alt.length - n > 1 ? 's' : ''}`;
}

export function refName(network, ref) {
  if (!ref) return '';
  if (ref.startsWith('place:')) return ref.slice(6);
  return network.stopsById.get(ref)?.name || '';
}

/** Arrêt représentant une valeur (pour la carte, la distance…). */
export function refStop(network, ref) {
  if (!ref) return null;
  if (ref.startsWith('place:')) {
    const p = network.places?.find((x) => x.name === ref.slice(6));
    return p ? network.stopsById.get(p.hub) : null;
  }
  return network.stopsById.get(ref) || null;
}
