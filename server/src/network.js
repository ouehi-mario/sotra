import { ATTRIBUTION, DEFAULT_HOURS, DEFAULT_SPEED_KMH, DWELL_SEC, GENERATED_AT, LINES, STOPS } from './data/network.js';
import { distance, makePolyline, project } from './geo.js';

export const stopsById = new Map(STOPS.map((s) => [s.id, s]));
export const linesById = new Map(LINES.map((l) => [l.id, l]));

export const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// ---------------------------------------------------------------------------
// Stations : les arrêts de même nom de part et d'autre de la route
// ---------------------------------------------------------------------------
export const stationOf = (stopId) => stopsById.get(stopId)?.station || stopId;
const stationStops = new Map();
for (const s of STOPS) stationStops.set(stationOf(s.id), [...(stationStops.get(stationOf(s.id)) || []), s.id]);
export const stopsOfStation = (stopId) => stationStops.get(stationOf(stopId)) || [stopId];

// ---------------------------------------------------------------------------
// Géométrie de chaque ligne dans chaque sens : tracé réel + position de chaque arrêt
// ---------------------------------------------------------------------------
export const speedMs = (factor = 1) => ((DEFAULT_SPEED_KMH * 1000) / 3600) * factor;

// Tronçons sans arrêt connu dans un sens (données OSM incomplètes : ex. 770 vers Akéikoi, 8 km
// sans arrêt entre Treichville et Adjamé) : on reprend les arrêts de l'autre sens de la même ligne
// qui sont sur le tracé (de l'autre côté de la route, à 40 m au plus).
const GAP_M = 1500;
for (const line of LINES) {
  if (line.directions.length < 2) continue;
  for (const d of line.directions) {
    const other = line.directions.find((o) => o.dir !== d.dir);
    if (!other || !d.shape?.length) continue;
    const poly = makePolyline(d.shape.map(([lat, lng]) => ({ lat, lng })));
    const prog = d.stopProgress;
    const have = new Set(d.stopIds.map(stationOf));
    const add = [];
    for (const id of other.stopIds) {
      const st = stationOf(id);
      if (have.has(st) || !stopsById.has(id)) continue;
      const p = project(poly, stopsById.get(id));
      if (p.offset > 40) continue;
      const k = prog.findIndex((x) => x > p.progress);
      if (k <= 0 || prog[k] - prog[k - 1] < GAP_M) continue; // seulement dans un long trou
      if (p.progress - prog[k - 1] < 150 || prog[k] - p.progress < 150) continue;
      have.add(st);
      add.push({ id, prog: Math.round(p.progress) });
    }
    if (!add.length) continue;
    const merged = [...d.stopIds.map((id, i) => ({ id, prog: prog[i] })), ...add].sort((a, b) => a.prog - b.prog);
    d.stopIds = merged.map((x) => x.id);
    d.stopProgress = merged.map((x) => x.prog);
  }
}

const geometry = new Map(); // `${lineId}:${dir}`
for (const line of LINES) {
  for (const d of line.directions) {
    const poly = makePolyline(d.shape.map(([lat, lng]) => ({ lat, lng })));
    geometry.set(`${line.id}:${d.dir}`, {
      lineId: line.id,
      dir: d.dir,
      stopIds: d.stopIds,
      poly,
      stopProgress: d.stopProgress,
      speed: d.speedKmh ? d.speedKmh / 3.6 : speedMs()
    });
  }
}

export function geom(lineId, dir) {
  return geometry.get(`${lineId}:${dir}`);
}

export function allGeometries() {
  return [...geometry.values()];
}

/** Temps de parcours (s) entre deux positions sur une ligne, arrêts compris. */
export function travelSec(g, fromProg, toProg, factor = 1) {
  if (toProg <= fromProg) return 0;
  const stopsBetween = g.stopProgress.filter((p) => p > fromProg + 1 && p < toProg - 1).length;
  return (toProg - fromProg) / (g.speed * factor) + stopsBetween * DWELL_SEC;
}

/** Nom de la direction : terminus. */
export function directionLabel(lineId, dir) {
  const g = geom(lineId, dir);
  return g ? stopsById.get(g.stopIds[g.stopIds.length - 1]).name : '';
}

/** Index d'un arrêt (ou d'un arrêt de la même station) dans un sens de ligne, à partir de `from`. */
export function indexInGeom(g, stopId, from = 0) {
  const st = stationOf(stopId);
  for (let i = from; i < g.stopIds.length; i++) if (stationOf(g.stopIds[i]) === st) return i;
  return -1;
}

// Lignes qui passent à chaque station
const stationIndex = new Map(); // station -> [{ g, i }]
for (const g of geometry.values()) {
  if (linesById.get(g.lineId)?.suspended) continue; // ligne suspendue : jamais proposée dans un trajet
  g.stopIds.forEach((id, i) => {
    const st = stationOf(id);
    stationIndex.set(st, [...(stationIndex.get(st) || []), { g, i }]);
  });
}

export function linesAtStop(stopId) {
  const ids = new Set((stationIndex.get(stationOf(stopId)) || []).map((x) => x.g.lineId));
  return LINES.filter((l) => ids.has(l.id));
}

export function nearestStops(lat, lng, n = 3) {
  const seen = new Set();
  return STOPS.map((s) => ({ s, d: distance({ lat, lng }, s) }))
    .sort((a, b) => a.d - b.d)
    .filter(({ s }) => !seen.has(stationOf(s.id)) && seen.add(stationOf(s.id)))
    .slice(0, n)
    .map(({ s, d }) => ({ ...s, distance: Math.round(d), lines: linesAtStop(s.id).map((l) => l.id) }));
}

// ---------------------------------------------------------------------------
// Lieux : communes et quartiers
// ---------------------------------------------------------------------------
const places = new Map(); // nom normalisé -> { name, kind, stops }
for (const s of STOPS) {
  for (const [kind, name] of [['commune', s.commune], ['quartier', s.quartier]]) {
    if (!name) continue;
    const k = norm(name);
    if (!places.has(k)) places.set(k, { name, kind, stops: [] });
    places.get(k).stops.push(s);
  }
}
// Quartiers connus de tous mais absents du découpage officiel (Riviera, Vridi, Niangon…) :
// un mot qui revient dans les noms d'arrêts ou de quartiers d'une même zone (moins de 3 km)
// devient un lieu. Les mots courants (pharmacie, carrefour…) sont éparpillés partout et écartés.
{
  const GENERIC = new Set('arret station terminus carrefour pharmacie marche mosquee eglise ecole college lycee mairie ancien grand petit nord ouest centre route village cite residence boulevard avenue entree sortie camp agence total shell texaco petro ivoire abidjan saint sainte notre dame hotel hopital clinique banque supermarche maquis pont gare rond point'.split(' '));
  const words = new Map(); // mot -> arrêts
  for (const s of STOPS) {
    for (const w of new Set(norm(`${s.name} ${s.quartier || ''}`).split(' '))) {
      if (w.length < 5 || /\d/.test(w) || GENERIC.has(w) || places.has(w)) continue;
      if (!words.has(w)) words.set(w, []);
      words.get(w).push(s);
    }
  }
  for (const [w, stops] of words) {
    if (new Set(stops.map((s) => s.station || s.id)).size < 2) continue;
    // centre = point médian ; on garde le mot si au moins 80 % des arrêts sont à moins de 3,5 km
    const mid = (k) => stops.map((s) => s[k]).sort((x, y) => x - y)[Math.floor(stops.length / 2)];
    const c = { lat: mid('lat'), lng: mid('lng') };
    const close = stops.filter((s) => distance(c, s) <= 3500);
    if (close.length < stops.length * 0.8 || new Set(close.map((s) => s.station || s.id)).size < 2) continue;
    // nom affiché : tel qu'il est écrit dans un nom d'arrêt (« Vridi », « Niangon »)
    const shown = stops.map((s) => `${s.name} ${s.quartier || ''}`.split(/[\s'’-]+/).find((x) => norm(x) === w)).find(Boolean) || w;
    places.set(w, { name: shown, kind: 'zone', stops: close });
  }
}
/** Arrêt principal d'un lieu : celui où passent le plus de lignes (une gare, un grand carrefour…). */
function hubOf(place) {
  return [...place.stops].sort((a, b) => linesAtStop(b.id).length - linesAtStop(a.id).length || /gare|terminus/i.test(b.name) - /gare|terminus/i.test(a.name))[0];
}

/** Un arrêt par station dans une commune ou un quartier. */
export function stationsInPlace(name) {
  const p = places.get(norm(name));
  if (!p) return [];
  const seen = new Set();
  return p.stops.filter((s) => !seen.has(stationOf(s.id)) && seen.add(stationOf(s.id)));
}

/**
 * Itinéraires entre deux arrêts, ou entre deux lieux (commune, quartier) :
 * pour un lieu, on essaie chacun de ses arrêts et on garde les meilleurs trajets.
 */
/** Nombre de trajets proposés (écran Itinéraire et assistant). */
const MAX_OPTIONS = 5;

export function placeItineraries(from, to, factor = () => 1) {
  const froms = from.place ? stationsInPlace(from.place) : [from];
  const tos = to.place ? stationsInPlace(to.place) : [to];
  const fromSet = new Set(froms.map((x) => stationOf(x.id)));
  const toSet = new Set(tos.map((x) => stationOf(x.id)));
  const all = [];

  // 1. Bus directs : de n'importe quel arrêt du départ à n'importe quel arrêt de l'arrivée (même résultat
  //    dans les deux sens, quelle que soit la taille des communes). Pour une commune ou un quartier, on monte
  //    et on descend à l'arrêt le mieux desservi de cette ligne dans le lieu (gare, grand carrefour), pas au
  //    premier arrêt après la limite de la commune. Pour un arrêt précis, c'est cet arrêt.
  for (const g of geometry.values()) {
    if (linesById.get(g.lineId)?.suspended) continue;
    const st = (k) => stationOf(g.stopIds[k]);
    const fi = [], ti = [];
    g.stopIds.forEach((id, k) => {
      if (fromSet.has(stationOf(id))) fi.push(k);
      if (toSet.has(stationOf(id))) ti.push(k);
    });
    if (!fi.length || !ti.length) continue;
    const reach = (k) => ti.some((m) => m > k && st(m) !== st(k));
    const boards = fi.filter(reach);
    if (!boards.length) continue;
    // à égalité de lignes : monter le plus tard possible, descendre le plus tôt possible (trajet le plus court)
    const best = (ks, later) => ks.reduce((x, k) => (x < 0 || servedAt(st(k)) > servedAt(st(x)) || (servedAt(st(k)) === servedAt(st(x)) && (later ? k > x : k < x)) ? k : x), -1);
    const bi = from.place ? best(boards, true) : boards[boards.length - 1];
    const after = ti.filter((m) => m > bi && st(m) !== st(bi));
    // entre deux lieux, descendre au moins 2 arrêts plus loin si la ligne le permet (pas juste de l'autre côté de la limite)
    const further = from.place && to.place ? after.filter((m) => m - bi >= 2) : [];
    const alights = further.length ? further : after;
    const aj = to.place ? best(alights, false) : alights[0];
    const l = leg(g, bi, aj, factor);
    all.push({ legs: [l], rideSec: l.rideSec, fare: linesById.get(g.lineId).fare });
  }

  // 2. Avec correspondance : chaque arrêt du départ vers chaque arrêt de l'arrivée (ou les arrêts principaux
  //    pour deux grandes communes), puis, si toujours rien, marche et deux correspondances.
  if (all.length < MAX_OPTIONS) {
    if (froms.length * tos.length > 400) all.push(...itineraries(from.id, to.id, factor));
    else for (const a of froms) for (const b of tos) all.push(...itineraries(a.id, b.id, factor, false));
  }
  if (!all.length) all.push(...itineraries(from.id, to.id, factor));
  // entre deux lieux voisins, « 1 arrêt » ne fait que franchir la limite : on garde les vrais trajets s'il y en a
  const hop = (o) => from.place && to.place && o.legs.length === 1 && o.legs[0].stops <= 1;
  return cleanOptions(all.some((o) => !hop(o)) ? all.filter((o) => !hop(o)) : all);
}

const servedCache = new Map();
/** Nombre de lignes qui passent à une station (une gare en a beaucoup, un petit arrêt une ou deux). */
function servedAt(st) {
  if (!servedCache.has(st)) servedCache.set(st, new Set((stationIndex.get(st) || []).map((x) => x.g.lineId)).size);
  return servedCache.get(st);
}

/**
 * Nettoie la liste des trajets :
 * - pas de correspondance pour un seul arrêt (on marche, ou on prend un autre trajet) ;
 * - les variantes qui montent et descendent aux mêmes arrêts sont regroupées (« 40, ou 206, 771… ») ;
 * - les trajets directs d'abord, puis les plus rapides.
 */
function cleanOptions(all) {
  const hasShortHop = (o) => o.legs.length > 1 && o.legs.some((l) => l.stops <= 1);
  const pool = all.some((o) => !hasShortHop(o)) ? all.filter((o) => !hasShortHop(o)) : all;
  // un bus direct avec une longue marche ne passe devant que s'il n'est pas beaucoup plus lent
  const fastest = Math.min(...pool.map((o) => o.rideSec));
  const longWalk = (o) => (o.legs[0].walkM || 0) > WALK_MAX_M || (o.walkEndM || 0) > WALK_MAX_M;
  const rank = (o) => (o.legs.length === 1 && longWalk(o) && o.rideSec > fastest + 600 ? 2 : o.legs.length);
  pool.sort((x, y) => rank(x) - rank(y) || x.rideSec - y.rideSec);
  const byPath = new Map();
  const out = [];
  for (const o of pool) {
    const path = o.legs.map((l) => `${stationOf(l.from)}>${stationOf(l.to)}`).join('|');
    const same = byPath.get(path);
    if (same) {
      // même montée, même descente : une seule carte, avec les autres lignes possibles
      o.legs.forEach((l, i) => {
        const keep = same.legs[i];
        if (l.lineId !== keep.lineId && !(keep.alt || []).includes(l.lineId)) keep.alt = [...(keep.alt || []), l.lineId];
      });
      continue;
    }
    const copy = { ...o, legs: o.legs.map((l) => ({ ...l })) };
    byPath.set(path, copy);
    out.push(copy);
  }
  // une seule carte par suite de lignes (la plus rapide)
  const seen = new Set();
  return out.filter((o) => {
    const k = o.legs.map((l) => `${l.lineId}:${l.dir}`).join('>');
    return !seen.has(k) && seen.add(k);
  }).slice(0, MAX_OPTIONS);
}

export function linesInCommune(commune) {
  const p = places.get(norm(commune));
  if (!p) return [];
  const ids = new Set(p.stops.flatMap((s) => linesAtStop(s.id).map((l) => l.id)));
  return LINES.filter((l) => ids.has(l.id));
}

export function findCommunesInText(text) {
  const t = prepare(text);
  return [...places.values()].filter((p) => t.includes(` ${norm(p.name)} `)).map((p) => p.name);
}

// Mots trop courants pour désigner un arrêt à eux seuls
const COMMON_WORDS = new Set(('gare arret terminus carrefour pharmacie cite rond point ecole eglise mosquee marche ' +
  'route rue boulevard bd avenue grand petit ancien nouveau nouvelle centre lycee college hopital clinique station ' +
  'total shell petro ivoire mairie sous prefecture village quartier zone residence immeuble cash center express ' +
  'saint sainte les des pour dans avec abidjan plateau cocody yopougon abobo adjame koumassi marcory treichville ' +
  'attecoube port bouet bingerville anyama songon').split(' '));

// Noms d'arrêts à reconnaître dans le texte (un par station)
const stopNames = [];
{
  const seen = new Set();
  for (const s of STOPS) {
    const k = `${stationOf(s.id)}|${norm(s.name)}`;
    // un nom d'un seul mot courant (« Arrêt », « Gare ») se confondrait avec une phrase ordinaire
    if (seen.has(k) || norm(s.name).length < 3 || COMMON_WORDS.has(norm(s.name))) continue;
    seen.add(k);
    stopNames.push({ key: norm(s.name), stop: s });
    // « Terminus CHU de Treichville » se reconnaît aussi comme « CHU de Treichville »
    const short = norm(s.name).replace(/^(terminus|arret|station|carrefour|rond point|ancien terminus)\s+/, '');
    if (short !== norm(s.name) && short.split(' ').length >= 2 && !seen.has(`${stationOf(s.id)}|${short}`)) {
      seen.add(`${stationOf(s.id)}|${short}`);
      stopNames.push({ key: short, stop: s });
    }
  }
  stopNames.sort((a, b) => b.key.length - a.key.length);
}

// Mots distinctifs des noms d'arrêts (« siporex » pour « SIB Siporex ») : un mot présent dans peu de stations
const keywords = new Map(); // mot -> [arrêts, un par station]
for (const { key, stop } of stopNames) {
  for (const w of new Set(key.split(' '))) {
    if (w.length < 5 || COMMON_WORDS.has(w) || /^\d+$/.test(w)) continue;
    const list = keywords.get(w) || [];
    if (!list.some((s) => stationOf(s.id) === stationOf(stop.id))) list.push(stop);
    keywords.set(w, list);
  }
}
for (const [w, list] of keywords) if (list.length > 3) keywords.delete(w);

/**
 * Arrêts cités dans un texte, dans l'ordre où ils apparaissent.
 * Reconnaît les noms d'arrêts, puis les communes et quartiers (remplacés par leur arrêt principal).
 */
export function findStopsInText(text) {
  return findStopsWithIndex(text).map((f) => f.stop);
}

/** Comme findStopsInText, avec la position de chaque arrêt dans prepare(text). */
export function findStopsWithIndex(text) {
  const t = prepare(text);
  const taken = []; // [début, fin] déjà reconnus
  const found = [];
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  const add = (key, stop) => {
    let from = 0;
    for (;;) {
      const i = t.indexOf(` ${key} `, from);
      if (i < 0) return;
      // le mot seul, sans les espaces autour : deux lieux qui se suivent (« yop plato ») sont tous deux reconnus
      if (free(i + 1, i + 1 + key.length)) {
        taken.push([i + 1, i + 1 + key.length]);
        found.push({ stop, index: i });
        return;
      }
      from = i + 1;
    }
  };
  for (const { key, stop } of stopNames) add(key, stop); // les plus longs d'abord
  for (const p of [...places.values()].sort((a, b) => b.name.length - a.name.length)) add(norm(p.name), { ...hubOf(p), place: p.name });
  for (const [w, list] of keywords) {
    if (t.includes(` ${w} `)) add(w, [...list].sort((a, b) => linesAtStop(b.id).length - linesAtStop(a.id).length)[0]);
  }
  found.sort((a, b) => a.index - b.index);
  const out = [];
  for (const f of found) if (!out.some((o) => stationOf(o.stop.id) === stationOf(f.stop.id))) out.push(f);
  return out;
}

// ---------------------------------------------------------------------------
// Fautes de frappe : « trecheville » -> « treichville », « bus770 » -> « bus 770 »
// ---------------------------------------------------------------------------
// mots fréquents des questions, à ne jamais « corriger » en nom d'arrêt
const CHAT_WORDS = new Set(('proche proches arret arrets ligne lignes aller allez quand combien depuis passe passent bonjour bonsoir merci ' +
  'maintenant quelle quelles quels prochain prochains prochaine temps minute minutes controleur controleurs controle plein bouchon ' +
  'trajet itineraire direction toujours encore partir arrive arriver descendre monter attendre attend comment pourquoi ' +
  'combien autour cote moins plusieurs entre apres avant matin soir demain faire maman grand marche place route ecole').split(' '));

const vocab = new Map(); // mot des noms d'arrêts, communes et quartiers -> nombre d'apparitions
for (const s of STOPS) for (const w of norm(`${s.name} ${s.commune} ${s.quartier || ''}`).split(' ')) if (w.length >= 5) vocab.set(w, (vocab.get(w) || 0) + 1);

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // deux lettres inversées (« admje » pour « adjme ») comptent pour une seule faute
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

const communeWords = [...new Set(STOPS.flatMap((x) => norm(x.commune || '').split(' ')).filter((x) => x.length >= 5))];
function fixWord(w) {
  if (w.length < 5 || vocab.has(w) || CHAT_WORDS.has(w) || /\d/.test(w)) return w;
  const max = w.length >= 8 ? 2 : 1;
  let best = null, bestD = max + 1;
  for (const [v, n] of vocab) {
    const d = editDistance(w, v, max);
    if (d < bestD || (d === bestD && best && n > vocab.get(best))) { best = v; bestD = d; }
  }
  if (bestD <= max) return best;
  // les noms de communes, très connus, sont souvent mal tapés (« admje », « yopougn ») : 2 fautes permises
  for (const c of communeWords) if (editDistance(w, c, 2) <= 2) return c;
  // ou les mêmes consonnes dans le désordre (« admje » → adjame)
  const skel = (x) => x.replace(/[aeiouy]/g, '').split('').sort().join('');
  for (const c of communeWords) if (c[0] === w[0] && skel(c) === skel(w) && Math.abs(c.length - w.length) <= 2) return c;
  return w;
}

// Surnoms et abréviations que tout Abidjan comprend
const NICKNAMES = {
  yop: 'yopougon', yopou: 'yopougon', yopp: 'yopougon', koum: 'koumassi', treich: 'treichville', treichi: 'treichville',
  marco: 'marcory', adjam: 'adjame', plato: 'plateau', coco: 'cocody', cocodi: 'cocody', bingue: 'bingerville',
  bingers: 'bingerville', attiecoube: 'attecoube', attcoube: 'attecoube', portbouet: 'port bouet'
};

// Mots de liaison écrits comme on parle ou en SMS : indispensables pour savoir d'où l'on part et où l'on va
const WORD_FIX = {
  depui: 'depuis', depuit: 'depuis', depus: 'depuis', dpuis: 'depuis', dpui: 'depuis', dpuit: 'depuis', dps: 'depuis',
  o: 'au', pr: 'pour', pou: 'pour', vr: 'vers', vrs: 'vers', jusk: 'jusqu', jusqua: 'jusqu a', jusquau: 'jusqu au',
  ale: 'aller', alle: 'aller', aler: 'aller', alr: 'aller', vai: 'vais', jvais: 'je vais', jvai: 'je vais',
  jsuis: 'je suis', jsui: 'je suis', chui: 'je suis', chuis: 'je suis', kitte: 'quitte', kite: 'quitte', ds: 'dans'
};

let lastPrepared = ['', ''];
/** Texte normalisé, chiffres décollés des lettres et fautes de frappe corrigées (entouré d'espaces). */
export function prepare(text) {
  if (lastPrepared[0] === text) return lastPrepared[1];
  const words = norm(text).replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z]{3,})/g, '$1 $2').split(' ');
  const out = ` ${words.map((w) => WORD_FIX[w] || NICKNAMES[w] || fixWord(w)).join(' ')} `;
  lastPrepared = [text, out];
  return out;
}

export function findLinesInText(text) {
  const t = prepare(text);
  // « le 81 », « ligne 611 », « 81 » : le numéro affiché sur le bus
  return LINES.filter((l) => t.includes(` ${norm(l.ref)} `));
}

// ---------------------------------------------------------------------------
// Horaires : service de jour, un bus toutes les headwayMin minutes
// ---------------------------------------------------------------------------
const dayMin = (now) => {
  const d = new Date(now); // Abidjan = UTC+0
  return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
};
export function serviceHours(line) {
  const m = /(\d\d):(\d\d)-(\d\d):(\d\d)/.exec(line.hours || '');
  return m ? [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])] : DEFAULT_HOURS;
}
export function inService(line, now = Date.now()) {
  const [a, b] = serviceHours(line);
  const t = dayMin(now);
  return t >= a && t < b;
}
/** Prochaine ouverture du service (timestamp). */
export function nextServiceStart(line, now = Date.now()) {
  const [a] = serviceHours(line);
  const t = dayMin(now);
  return now + ((a - t + 24 * 60) % (24 * 60)) * 60_000;
}

// ---------------------------------------------------------------------------
// Itinéraires
// ---------------------------------------------------------------------------
const sumFares = (...fares) => (fares.every((f) => Number.isFinite(f)) ? fares.reduce((a, b) => a + b, 0) : null);

function leg(g, i, j, factor) {
  const line = linesById.get(g.lineId);
  const sec = Math.round(travelSec(g, g.stopProgress[i], g.stopProgress[j], factor(line.id)));
  return { lineId: line.id, dir: g.dir, direction: directionLabel(line.id, g.dir), from: g.stopIds[i], to: g.stopIds[j], stops: j - i, rideSec: sec };
}

// Stations proches à pied (correspondance en marchant)
const WALK_MS = 1.2; // m/s, environ 4 km/h
const WALK_MAX_M = 400;
const TRANSFER_SEC = 5 * 60;
const nearStations = new Map(); // station -> [{ st, m }]
const stationPos = new Map(); // station -> { lat, lng }
{
  const pos = [];
  const seenSt = new Set();
  for (const s of STOPS) if (!seenSt.has(stationOf(s.id))) seenSt.add(stationOf(s.id)) && pos.push({ st: stationOf(s.id), lat: s.lat, lng: s.lng });
  for (const p of pos) stationPos.set(p.st, p);
  pos.sort((a, b) => a.lat - b.lat);
  for (let a = 0; a < pos.length; a++) {
    for (let b = a + 1; b < pos.length && pos[b].lat - pos[a].lat < 0.004; b++) {
      const m = distance(pos[a], pos[b]);
      if (m > WALK_MAX_M) continue;
      for (const [x, y] of [[pos[a], pos[b]], [pos[b], pos[a]]]) {
        if (!nearStations.has(x.st)) nearStations.set(x.st, []);
        nearStations.get(x.st).push({ st: y.st, m: Math.round(m) });
      }
    }
  }
}

/**
 * Un seul bus, quitte à marcher jusqu'à ~1,2 km : depuis une station proche du départ,
 * ou jusqu'à l'arrivée depuis une station proche. Le meilleur par ligne et par sens.
 */
const DIRECT_WALK_M = 1200;
function walkToDirect(fromSt, toSt, factor) {
  const a = stopsById.get(fromSt), b = stopsById.get(toSt);
  const bestBy = new Map();
  const keep = (o) => {
    const k = `${o.legs[0].lineId}:${o.legs[0].dir}`;
    if (!bestBy.has(k) || bestBy.get(k).rideSec > o.rideSec) bestBy.set(k, o);
  };
  for (const [st, s] of stationPos) {
    if (st === fromSt || st === toSt) continue;
    // à pied jusqu'à un arrêt d'où un bus va directement à l'arrivée
    const mA = distance(a, s);
    if (mA <= DIRECT_WALK_M) {
      for (const { g, i } of stationIndex.get(st) || []) {
        const j = g.stopIds.findIndex((id, x) => x > i && stationOf(id) === toSt);
        if (j < 0) continue;
        const l = { ...leg(g, i, j, factor), walkM: Math.round(mA) };
        keep({ legs: [l], rideSec: Math.round(l.rideSec + mA / WALK_MS + 60), fare: linesById.get(g.lineId).fare });
      }
    }
  }
  // un bus direct qui passe près de l'arrivée, puis à pied
  for (const { g, i } of stationIndex.get(fromSt) || []) {
    for (let k = i + 1; k < g.stopIds.length; k++) {
      const st = stationOf(g.stopIds[k]);
      const mB = distance(stopsById.get(st), b);
      if (st === toSt || mB > DIRECT_WALK_M) continue;
      const l = leg(g, i, k, factor);
      keep({ legs: [l], rideSec: Math.round(l.rideSec + mB / WALK_MS + 60), fare: linesById.get(g.lineId).fare, walkEndM: Math.round(mB) });
    }
  }
  return [...bestBy.values()].sort((x, y) => x.rideSec - y.rideSec).slice(0, 3);
}

/**
 * Recherche par tours (un tour = un bus de plus), avec marche entre arrêts proches.
 * Renvoie le meilleur trajet trouvé à chaque nombre de bus (au plus 3 bus).
 */
function roundSearch(fromSt, toSt, factor, maxLegs = 3) {
  const best = new Map([[fromSt, 0]]);
  let marked = new Map([[fromSt, { t: 0, legs: [], walkM: 0 }]]);
  const walk = (labels) => {
    for (const [st, lab] of [...labels]) {
      if (lab.walkM) continue; // pas deux marches de suite
      for (const nb of nearStations.get(st) || []) {
        const t = lab.t + nb.m / WALK_MS + 60; // une marche coûte un peu plus que le temps de marche
        if (t < (best.get(nb.st) ?? Infinity)) {
          best.set(nb.st, t);
          labels.set(nb.st, { t, legs: lab.legs, walkM: nb.m });
        }
      }
    }
  };
  walk(marked);
  const results = [];
  for (let r = 0; r < maxLegs && marked.size; r++) {
    const next = new Map();
    for (const [st, lab] of marked) {
      const t0 = lab.t + (lab.legs.length ? TRANSFER_SEC : 0);
      for (const { g, i } of stationIndex.get(st) || []) {
        if (lab.legs.some((l) => l.lineId === g.lineId)) continue;
        const f = factor(g.lineId);
        for (let k = i + 1; k < g.stopIds.length; k++) {
          const st2 = stationOf(g.stopIds[k]);
          const t = t0 + travelSec(g, g.stopProgress[i], g.stopProgress[k], f);
          if (t >= (best.get(st2) ?? Infinity)) continue;
          best.set(st2, t);
          const l = leg(g, i, k, factor);
          if (lab.walkM) l.walkM = lab.walkM; // marche avant de prendre ce bus
          next.set(st2, { t, legs: [...lab.legs, l], walkM: 0 });
        }
      }
    }
    walk(next);
    const end = next.get(toSt);
    if (end) {
      results.push({
        legs: end.legs,
        rideSec: Math.round(end.t),
        fare: sumFares(...end.legs.map((l) => linesById.get(l.lineId).fare)),
        ...(end.walkM ? { walkEndM: end.walkM } : {})
      });
    }
    marked = next;
  }
  return results;
}

/**
 * Itinéraires de from à to : directs, puis avec une correspondance.
 * from et to sont des arrêts ; tous les arrêts de la même station comptent.
 * factor(lineId) permet de ralentir une ligne (bouchons signalés).
 */
export function itineraries(fromId, toId, factor = () => 1, deep = true) {
  const fromSt = stationOf(fromId), toSt = stationOf(toId);
  if (fromSt === toSt) return [];
  const options = [];
  const starts = stationIndex.get(fromSt) || [];
  for (const { g, i } of starts) {
    const j = indexInGeom(g, toId, i + 1);
    if (j > i) {
      const l = leg(g, i, j, factor);
      options.push({ legs: [l], rideSec: l.rideSec, fare: linesById.get(g.lineId).fare });
    }
  }
  if (options.length === 0) {
    const TRANSFER_SEC = 5 * 60;
    for (const { g, i } of starts) {
      for (let k = i + 1; k < g.stopIds.length; k++) {
        for (const { g: g2, i: p } of stationIndex.get(stationOf(g.stopIds[k])) || []) {
          if (g2.lineId === g.lineId) continue;
          const q = indexInGeom(g2, toId, p + 1);
          if (q < 0) continue;
          const a = leg(g, i, k, factor), b = leg(g2, p, q, factor);
          options.push({
            legs: [a, b],
            rideSec: a.rideSec + b.rideSec + TRANSFER_SEC,
            fare: sumFares(linesById.get(g.lineId).fare, linesById.get(g2.lineId).fare),
            transfer: g.stopIds[k]
          });
        }
      }
    }
  }
  // Pas de bus direct ici : un bus direct en marchant un peu plus (jusqu'à ~1,2 km), au départ ou à l'arrivée
  if (options.length && options.every((o) => o.legs.length > 1)) {
    const best = Math.min(...options.map((o) => o.rideSec));
    options.push(...walkToDirect(fromSt, toSt, factor).filter((o) => o.rideSec <= best * 1.3 + 600));
  }
  // Rien de direct ni avec une correspondance sur place : on autorise quelques minutes de
  // marche entre arrêts proches et jusqu'à deux correspondances.
  if (options.length === 0 && deep) options.push(...roundSearch(fromSt, toSt, factor));
  options.sort((a, b) => a.rideSec - b.rideSec);
  // une seule option par suite de lignes (la plus rapide)
  const seen = new Set();
  const uniq = options.filter((o) => {
    const k = o.legs.map((l) => `${l.lineId}:${l.dir}`).join('>');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const top = uniq.slice(0, MAX_OPTIONS);
  // un bus sans correspondance (même avec un peu de marche) garde toujours une place
  const direct = uniq.find((o) => o.legs.length === 1);
  if (direct && !top.includes(direct) && top.length === MAX_OPTIONS) top[MAX_OPTIONS - 1] = direct;
  return top;
}

// ---------------------------------------------------------------------------
// Données publiques du réseau, envoyées à l'app
// ---------------------------------------------------------------------------
const OPERATORS = { monbus: 'SOTRA', express: 'SOTRA Express', navette: 'SOTRA Navette', wibus: 'SOTRA Wibus', urbain: 'SOTRA Urbain+', 'marche bus': 'SOTRA Marché bus' };
/** Nom de l'opérateur tel que les passagers le disent. */
export const operatorName = (network) => OPERATORS[norm(network)] || network || 'SOTRA';

/** Lieu (commune, quartier connu) ou arrêt désigné par « place:Nom » ou par l'identifiant d'un arrêt. */
export function resolveRef(ref) {
  const r = String(ref || '');
  if (r.startsWith('place:')) {
    const p = places.get(norm(r.slice(6)));
    if (!p) return null;
    const hub = hubOf(p);
    return { ...hub, place: p.name, ref: `place:${p.name}` };
  }
  const st = stopsById.get(r);
  return st ? { ...st, ref: st.id } : null;
}
/** Référence d'un arrêt ou d'un lieu trouvé dans un texte (findStopsInText). */
export const refOf = (s) => (s.place ? `place:${s.place}` : s.id);

let cachedPublic = null;
export function publicNetwork() {
  if (cachedPublic) return cachedPublic;
  const hub = [...STOPS].sort((a, b) => linesAtStop(b.id).length - linesAtStop(a.id).length)[0];
  cachedPublic = {
    attribution: ATTRIBUTION,
    generatedAt: GENERATED_AT,
    defaultStop: hub?.id,
    stops: STOPS.map(({ id, name, commune, quartier, lat, lng, station }) => ({ id, name, commune, quartier, lat, lng, station })),
    places: [...places.values()].map((p) => ({ name: p.name, kind: p.kind, hub: hubOf(p).id, lines: linesInCommune(p.name).length })),
    lines: LINES.map((l) => ({
      id: l.id,
      ref: l.ref,
      network: operatorName(l.network),
      name: l.name,
      color: l.color,
      fare: l.fare,
      suspended: l.suspended,
      estimated: l.estimated || undefined, // tracé estimé : ligne absente d'OpenStreetMap
      oldIds: l.oldIds.length ? l.oldIds : undefined, // ancien numéro (renumérotation SOTRA 2024)
      headwayMin: l.headwayMin,
      headwayKnown: l.headwayKnown,
      stops: l.stops,
      directions: l.directions.map((d) => ({
        dir: d.dir,
        label: directionLabel(l.id, d.dir),
        stopIds: d.stopIds,
        stopProgress: d.stopProgress,
        shape: d.shape,
        length: d.length,
        speedKmh: Math.round(((geom(l.id, d.dir)?.speed || speedMs()) * 3.6) * 10) / 10 // vitesse moyenne (bus estimé quand le GPS manque)
      }))
    }))
  };
  return cachedPublic;
}
