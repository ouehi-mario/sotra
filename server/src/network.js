import { ATTRIBUTION, DEFAULT_HOURS, DEFAULT_SPEED_KMH, DWELL_SEC, GENERATED_AT, LINES, STOPS } from './data/network.js';
import { distance, makePolyline } from './geo.js';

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
export function placeItineraries(from, to, factor = () => 1) {
  const froms = from.place ? stationsInPlace(from.place) : [from];
  const tos = to.place ? stationsInPlace(to.place) : [to];
  if (froms.length * tos.length > 400) return itineraries(from.id, to.id, factor); // deux grandes communes : arrêts principaux
  const all = [];
  for (const a of froms) for (const b of tos) all.push(...itineraries(a.id, b.id, factor));
  all.sort((x, y) => x.legs.length - y.legs.length || x.rideSec - y.rideSec);
  const seen = new Set();
  return all.filter((o) => {
    const k = o.legs.map((l) => `${l.lineId}:${l.dir}`).join('>');
    return !seen.has(k) && seen.add(k);
  }).slice(0, 3);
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
  const t = prepare(text);
  const taken = []; // [début, fin] déjà reconnus
  const found = [];
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  const add = (key, stop) => {
    let from = 0;
    for (;;) {
      const i = t.indexOf(` ${key} `, from);
      if (i < 0) return;
      if (free(i, i + key.length + 2)) {
        taken.push([i, i + key.length + 2]);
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
  for (const f of found) if (!out.some((o) => stationOf(o.id) === stationOf(f.stop.id))) out.push(f.stop);
  return out;
}

// ---------------------------------------------------------------------------
// Fautes de frappe : « trecheville » -> « treichville », « bus770 » -> « bus 770 »
// ---------------------------------------------------------------------------
// mots fréquents des questions, à ne jamais « corriger » en nom d'arrêt
const CHAT_WORDS = new Set(('proche proches arret arrets ligne lignes aller allez quand combien depuis passe passent bonjour bonsoir merci ' +
  'maintenant quelle quelles quels prochain prochains prochaine temps minute minutes controleur controleurs controle plein bouchon ' +
  'trajet itineraire direction toujours encore partir arrive arriver descendre monter attendre attend comment pourquoi ' +
  'combien autour cote moins plusieurs entre apres avant matin soir demain').split(' '));

const vocab = new Map(); // mot des noms d'arrêts, communes et quartiers -> nombre d'apparitions
for (const s of STOPS) for (const w of norm(`${s.name} ${s.commune} ${s.quartier || ''}`).split(' ')) if (w.length >= 5) vocab.set(w, (vocab.get(w) || 0) + 1);

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function fixWord(w) {
  if (w.length < 5 || vocab.has(w) || CHAT_WORDS.has(w) || /\d/.test(w)) return w;
  const max = w.length >= 8 ? 2 : 1;
  let best = null, bestD = max + 1;
  for (const [v, n] of vocab) {
    const d = editDistance(w, v, max);
    if (d < bestD || (d === bestD && best && n > vocab.get(best))) { best = v; bestD = d; }
  }
  return bestD <= max ? best : w;
}

let lastPrepared = ['', ''];
/** Texte normalisé, chiffres décollés des lettres et fautes de frappe corrigées (entouré d'espaces). */
export function prepare(text) {
  if (lastPrepared[0] === text) return lastPrepared[1];
  const words = norm(text).replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z]{3,})/g, '$1 $2').split(' ');
  const out = ` ${words.map(fixWord).join(' ')} `;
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

/**
 * Itinéraires de from à to : directs, puis avec une correspondance.
 * from et to sont des arrêts ; tous les arrêts de la même station comptent.
 * factor(lineId) permet de ralentir une ligne (bouchons signalés).
 */
export function itineraries(fromId, toId, factor = () => 1) {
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
  options.sort((a, b) => a.rideSec - b.rideSec);
  // une seule option par suite de lignes (la plus rapide)
  const seen = new Set();
  return options.filter((o) => {
    const k = o.legs.map((l) => `${l.lineId}:${l.dir}`).join('>');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, 3);
}

// ---------------------------------------------------------------------------
// Données publiques du réseau, envoyées à l'app
// ---------------------------------------------------------------------------
let cachedPublic = null;
export function publicNetwork() {
  if (cachedPublic) return cachedPublic;
  const hub = [...STOPS].sort((a, b) => linesAtStop(b.id).length - linesAtStop(a.id).length)[0];
  cachedPublic = {
    attribution: ATTRIBUTION,
    generatedAt: GENERATED_AT,
    defaultStop: hub?.id,
    stops: STOPS.map(({ id, name, commune, quartier, lat, lng, station }) => ({ id, name, commune, quartier, lat, lng, station })),
    lines: LINES.map((l) => ({
      id: l.id,
      ref: l.ref,
      network: l.network,
      name: l.name,
      color: l.color,
      fare: l.fare,
      headwayMin: l.headwayMin,
      headwayKnown: l.headwayKnown,
      stops: l.stops,
      directions: l.directions.map((d) => ({
        dir: d.dir,
        label: directionLabel(l.id, d.dir),
        stopIds: d.stopIds,
        stopProgress: d.stopProgress,
        shape: d.shape,
        length: d.length
      }))
    }))
  };
  return cachedPublic;
}
