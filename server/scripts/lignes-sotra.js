// Lignes de la liste officielle SOTRA (src/data/sotra-2024.json) absentes d'OpenStreetMap :
// on les ajoute avec un tracé ESTIMÉ, le plus court chemin entre leurs terminus sur les routes
// déjà parcourues par les autres lignes SOTRA (mêmes arrêts). Le vrai tracé arrivera avec
// OpenStreetMap (npm run import-osm) ou les déviations confirmées par les passagers.
//
//   npm run lignes-sotra
//
// Produit src/data/lignes-ajoutees.json, lu par src/data/network.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { distance, makePolyline, pointAt } from '../src/geo.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, '..', 'src', 'data');
const read = (f) => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'));
const net = read('network.json');
const sotra = read('sotra-2024.json');

/**
 * Terminus de chaque ligne à ajouter : arrêts existants qui correspondent aux noms de la liste
 * (choisis à la main ; quand une variante n'existe pas dans les données, on prend l'autre).
 */
const TERMINUS = {
  '66': ['n6819329285', 'n6937770653'], // Grand carrefour Marcory ↔ Anani
  '88': ['n6919312945', 'n6915696797'], // Cité Verte ↔ École de Police
  '98': ['n6948222239', 'n6474138999'], // M'Badon ↔ Gare Sud
  '405': ['n6937770653', 'n6474137984'], // Anani (variante) ↔ Forum Adjamé
  '406': ['n6931792550', 'n6474137984'], // Koumassi Sicogi (variante) ↔ Forum Adjamé
  '407': ['n6910703476', 'n6474137984'], // Yopougon Nouveau Quartier ↔ Forum Adjamé
  '408': ['n6474138993', 'n6474137984'], // Pharmacie la Mé (terminus de la 54) ↔ Forum Adjamé
  '412': ['n6907141798', 'n6474137984'], // Blockhauss ↔ Forum Adjamé
  '600': ['n6934872150', 'n6474137956'], // Koweït (variante) ↔ Gare Cité Administrative
  '601': ['n6907121506', 'n6474138999'], // Williamsville ↔ Gare Sud
  '618': ['n6937770653', 'n6934657653'], // Anani ↔ Marché Port-Bouët
  '623': ['n6906596964', 'n6909546905'], // Gare de Bassam ↔ Vridi Cité
  '632': ['n6954511640', 'n6952200477'], // Hôpital de Koumassi ↔ Akromiabla
  '633': ['n6954511640', 'n6952200477'], // même terminus que la 632 (trajet exact inconnu)
  '776': ['n6915722736', 'n6964502135'] // PK18 Agripac ↔ Pharmacie Palmeraie
};
/** Lignes de la liste qu'on ne peut pas ajouter, et pourquoi (affiché par le script). */
const NOT_ADDED = {
  '09': 'terminus Moossou (Grand-Bassam) hors des données',
  '65': 'terminus Eloka Palmafrique (Bingerville) hors des données',
  '730': 'terminus Moossou / Hôpital Bassam hors des données',
  '501': 'bateau-bus (lagune), pas de tracé routier',
  '502': 'bateau-bus (lagune), pas de tracé routier',
  '503': 'bateau-bus (lagune), pas de tracé routier'
};

const stops = new Map(net.stops.map((s) => [s.id, s]));
const TRANSFER_M = 150; // changement de trottoir / d'arrêt voisin

// --- Graphe : arrêts reliés dans le sens de circulation de chaque ligne existante ---------------
const edges = new Map(); // stopId -> [{ to, cost, g, i }]
const addEdge = (a, e) => edges.set(a, [...(edges.get(a) || []), e]);
for (const l of net.lines) {
  for (const d of l.directions) {
    const g = { poly: makePolyline(d.shape.map(([lat, lng]) => ({ lat, lng }))), d };
    for (let i = 0; i + 1 < d.stopIds.length; i++) {
      const cost = d.stopProgress[i + 1] - d.stopProgress[i];
      if (cost > 0) addEdge(d.stopIds[i], { to: d.stopIds[i + 1], cost, g, i });
    }
  }
}
const used = [...edges.keys()].concat([...edges.values()].flat().map((e) => e.to));
const nodes = [...new Set(used)];
for (const a of nodes) {
  for (const b of nodes) {
    if (a === b) continue;
    const m = distance(stops.get(a), stops.get(b));
    if (m < TRANSFER_M) addEdge(a, { to: b, cost: 150 + 2 * m, walk: true });
  }
}

function shortest(from, to) {
  const dist = new Map([[from, 0]]);
  const prev = new Map();
  const done = new Set();
  while (true) {
    let u = null;
    for (const [k, v] of dist) if (!done.has(k) && (u === null || v < dist.get(u))) u = k;
    if (u === null) return null;
    if (u === to) break;
    done.add(u);
    for (const e of edges.get(u) || []) {
      const nd = dist.get(u) + e.cost;
      if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, { from: u, e }); }
    }
  }
  const path = [];
  for (let k = to; k !== from; k = prev.get(k).from) path.unshift(prev.get(k).e);
  return path;
}

/** Une direction (arrêts, tracé, progression des arrêts) le long du plus court chemin. */
function direction(dir, a, b) {
  const p = shortest(a, b);
  if (!p) return null;
  const shape = [stops.get(a)];
  const stopIds = [a];
  const stopProgress = [0];
  let len = 0;
  const push = (q) => {
    const last = shape[shape.length - 1];
    const m = distance(last, q);
    if (m < 1) return;
    len += m;
    shape.push({ lat: q.lat, lng: q.lng });
  };
  for (const e of p) {
    if (e.walk) push(stops.get(e.to));
    else {
      const { poly, d } = e.g;
      const s0 = d.stopProgress[e.i];
      const s1 = d.stopProgress[e.i + 1];
      for (let k = 0; k < poly.pts.length; k++) if (poly.cum[k] > s0 && poly.cum[k] < s1) push(poly.pts[k]);
      push(pointAt(poly, s1));
    }
    if (e.walk && stopIds.length === 1 && p.length > 1) continue; // départ : on garde le terminus choisi
    if (stopIds[stopIds.length - 1] !== e.to) {
      stopIds.push(e.to);
      stopProgress.push(Math.round(len));
    }
  }
  // un arrêt et son voisin d'en face à moins de 150 m : on garde le premier
  const keep = stopIds.map((id, i) => i === 0 || i === stopIds.length - 1 || stopProgress[i] - stopProgress[i - 1] > 30);
  const r6 = (x) => Math.round(x * 1e6) / 1e6;
  const sIds = stopIds.filter((_, i) => keep[i]);
  return {
    dir,
    label: stops.get(b).name,
    from: stops.get(a).name,
    to: stops.get(b).name,
    stopIds: sIds,
    stopProgress: stopProgress.filter((_, i) => keep[i]),
    shape: shape.map((q) => [r6(q.lat), r6(q.lng)]),
    length: Math.round(len),
    durationMin: null,
    speedKmh: null,
    osmId: null
  };
}

const PALETTE = [...new Set(net.lines.map((l) => l.color))];
const NETWORK = { MONBUS: 'monbus', 'URBAIN +': 'Urbain+', EXPRESS: 'Express', 'MARCHE BUS': 'Marché bus', WIBUS: 'Wibus', NAVETTE: 'Navette', MONBATO: 'Monbato' };
const have = new Set(net.lines.map((l) => l.id));
const renamed = new Set(Object.values(sotra.renumerotees).filter((v) => /^\d/.test(v)));
const out = [];
const report = [];
for (const [id, info] of Object.entries(sotra.lignes)) {
  if (have.has(id) || renamed.has(id)) continue;
  if (!TERMINUS[id]) { report.push(`  ${id} : non ajoutée (${NOT_ADDED[id] || 'terminus non relié à un arrêt connu'})`); continue; }
  const [a, b] = TERMINUS[id];
  const d0 = direction(0, a, b);
  const d1 = direction(1, b, a);
  if (!d0 || !d1) { report.push(`  ${id} : non ajoutée (pas de chemin entre ${stops.get(a).name} et ${stops.get(b).name})`); continue; }
  out.push({
    id,
    ref: id,
    network: NETWORK[info.type] || info.type,
    name: `${d1.to} ↔ ${d0.to}`,
    color: PALETTE[(Number(id) * 7) % PALETTE.length],
    headwayMin: 20,
    headwayKnown: false,
    hours: null,
    estimated: true, // tracé estimé, pas encore dans OpenStreetMap
    source: sotra.source,
    directions: [d0, d1]
  });
  report.push(`  ${id} : ajoutée, ${d1.to} ↔ ${d0.to} (${(d0.length / 1000).toFixed(1)} km, ${d0.stopIds.length} arrêts)`);
}

fs.writeFileSync(path.join(dataDir, 'lignes-ajoutees.json'), `${JSON.stringify({
  _aide: 'Généré par « npm run lignes-sotra » : lignes de la liste SOTRA absentes d\'OpenStreetMap, avec un tracé estimé. Ne pas modifier à la main.',
  generatedAt: new Date().toISOString(),
  lines: out
})}\n`);
console.log(`${out.length} lignes ajoutées (tracé estimé) :`);
console.log(report.join('\n'));
