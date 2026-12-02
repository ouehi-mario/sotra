// Import des lignes de bus SOTRA depuis OpenStreetMap.
//
//   npm run import-osm            (utilise les fichiers déjà téléchargés s'il y en a)
//   npm run import-osm -- --refresh   (retélécharge tout depuis OpenStreetMap)
//
// Produit server/src/data/network.json : arrêts, lignes, tracés réels, durées et fréquences.
// Données © les contributeurs d'OpenStreetMap, licence ODbL (https://www.openstreetmap.org/copyright).
// Le fichier produit est une base de données dérivée : elle reste sous ODbL et doit citer OpenStreetMap.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(here, '..', 'data', 'osm');
const OUT = path.join(here, '..', 'src', 'data', 'network.json');
const REFRESH = process.argv.includes('--refresh');

const BBOX = '5.19,-4.24,5.52,-3.72'; // sud, ouest, nord, est : Grand Abidjan
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const DEFAULT_HEADWAY_MIN = 20; // quand OpenStreetMap ne donne pas la fréquence
const DWELL_SEC = 40; // doit correspondre à DWELL_SEC du serveur
const NETWORK_LABELS = { monbus: 'monbus', Wibus: 'Wibus', 'monbus / Navette': 'Navette', Express: 'Express' };

// ---------------------------------------------------------------------------
// Téléchargement (avec cache et nouvelles tentatives : les serveurs Overpass sont souvent saturés)
// ---------------------------------------------------------------------------
async function overpass(name, query) {
  const file = path.join(CACHE_DIR, `${name}.json`);
  if (!REFRESH && fs.existsSync(file)) {
    console.log(`· ${name} : fichier en cache`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = MIRRORS[attempt % MIRRORS.length];
    try {
      process.stdout.write(`· ${name} : téléchargement (${new URL(url).host})… `);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'gbebus-import/1.0' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(240_000)
      });
      const text = await res.text();
      if (!res.ok || !text.startsWith('{')) throw new Error(`réponse ${res.status}`);
      const data = JSON.parse(text);
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(file, text);
      console.log(`ok (${data.elements.length} éléments)`);
      return data;
    } catch (e) {
      console.log(`échec : ${e.message}`);
      await new Promise((r) => setTimeout(r, 15_000 * (attempt + 1)));
    }
  }
  throw new Error(`Impossible de télécharger ${name} : les serveurs OpenStreetMap ne répondent pas, réessaie plus tard.`);
}

// ---------------------------------------------------------------------------
// Géométrie
// ---------------------------------------------------------------------------
const rad = (d) => (d * Math.PI) / 180;
function dist(a, b) {
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}
const same = (a, b) => a.lat === b.lat && a.lng === b.lng;
const pt = (g) => ({ lat: g.lat, lng: g.lon });

/** Met bout à bout les tronçons de route d'un trajet, en les retournant si besoin. */
function stitch(ways) {
  const segs = ways.filter((w) => w.length >= 2);
  if (!segs.length) return [];
  let line = [...segs[0]];
  if (segs[1] && (same(line[0], segs[1][0]) || same(line[0], segs[1][segs[1].length - 1]))) line.reverse();
  const used = new Uint8Array(segs.length);
  used[0] = 1;
  const gaps = []; // trous de plus de 100 m (en mètres)
  const connects = (seg, end) => same(seg[0], end) || same(seg[seg.length - 1], end);
  for (let n = 1; n < segs.length; n++) {
    const end = line[line.length - 1];
    // le tronçon suivant dans l'ordre de la relation, sinon un autre qui se raccorde (membres mal rangés)
    let k = used.indexOf(0);
    if (!connects(segs[k], end)) {
      const other = segs.findIndex((s, i) => !used[i] && connects(s, end));
      if (other >= 0) k = other;
    }
    used[k] = 1;
    const seg = segs[k];
    if (same(seg[0], end)) line.push(...seg.slice(1));
    else if (same(seg[seg.length - 1], end)) line.push(...[...seg].reverse().slice(1));
    else {
      // vrai trou dans les données (tronçon manquant) : on saute au bout le plus proche
      const fwd = dist(end, seg[0]), back = dist(end, seg[seg.length - 1]);
      if (Math.min(fwd, back) > 100) gaps.push(Math.round(Math.min(fwd, back)));
      line.push(...(fwd <= back ? seg : [...seg].reverse()));
    }
  }
  return { line, gaps };
}

/** Simplifie une polyligne (Douglas-Peucker, tolérance en mètres). */
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const kx = Math.cos(rad(pts[0].lat)) * 111320, ky = 110540;
  const xy = pts.map((p) => [p.lng * kx, p.lat * ky]);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0, idx = -1;
    const [ax, ay] = xy[a], [bx, by] = xy[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / len2));
      const d = Math.hypot(xy[i][0] - (ax + t * dx), xy[i][1] - (ay + t * dy));
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function cumul(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return cum;
}

/** Position (m depuis le début) d'un point sur la polyligne, sans revenir en arrière avant `minProg`. */
function projectForward(pts, cum, p, minProg) {
  const kx = Math.cos(rad(p.lat)) * 111320, ky = 110540;
  let best = { progress: minProg, offset: Infinity };
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] < minProg) continue;
    const ax = pts[i - 1].lng * kx, ay = pts[i - 1].lat * ky, bx = pts[i].lng * kx, by = pts[i].lat * ky;
    const px = p.lng * kx, py = p.lat * ky, dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const off = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    const prog = cum[i - 1] + t * (cum[i] - cum[i - 1]);
    // le premier passage assez proche gagne (une ligne peut repasser au même endroit au retour d'une boucle)
    if (prog >= minProg && off < best.offset - 1) best = { progress: prog, offset: off };
    if (best.offset < 25 && cum[i - 1] > best.progress + 3000) break;
  }
  return best;
}

/** Le point est-il dans la zone (règle pair-impair sur tous les bords, sans recoller les anneaux) ? */
function inside(edges, p) {
  let c = false;
  for (const [a, b] of edges) {
    if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) c = !c;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Programme principal
// ---------------------------------------------------------------------------
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const routesQ = `[out:json][timeout:200];rel["type"="route"]["route"="bus"]["operator"="SOTRA"](${BBOX});out geom;`;
const nodesQ = `[out:json][timeout:200];rel["type"="route"]["route"="bus"]["operator"="SOTRA"](${BBOX});node(r);out body;`;
const platformsQ = `[out:json][timeout:200];rel["type"="route"]["route"="bus"]["operator"="SOTRA"](${BBOX});way(r)["public_transport"="platform"];out tags center;`;
const adminQ = `[out:json][timeout:200];rel["boundary"="administrative"]["admin_level"~"^(7|8|9)$"](${BBOX});out geom;`;

const routes = (await overpass('routes', routesQ)).elements.filter((e) => e.type === 'relation');
const nodes = new Map((await overpass('nodes', nodesQ)).elements.map((n) => [n.id, n]));
const platformWays = new Map((await overpass('platforms', platformsQ)).elements.map((w) => [w.id, w]));
const admins = (await overpass('admin', adminQ)).elements.filter((e) => e.type === 'relation');

// Zones : communes (niveau 8, sinon 7) et quartiers (niveau 9)
const zones = admins.map((r) => ({
  level: Number(r.tags.admin_level),
  name: String(r.tags.name || '').replace(/^Commune de /, '').replace(/^Sous Préfecture de /, '').replace(/^Le Plateau$/, 'Plateau'),
  edges: r.members
    .filter((m) => m.type === 'way' && m.geometry)
    .flatMap((m) => m.geometry.slice(1).map((g, i) => [pt(m.geometry[i]), pt(g)]))
}));
const zoneOf = (p, level) => zones.find((z) => z.level === level && inside(z.edges, p))?.name || null;

// Arrêts et lignes
const stops = new Map(); // id -> arrêt
const warnings = [];
const directionsByLine = new Map(); // clé réseau|ref -> [direction…]

for (const rel of routes) {
  const t = rel.tags;
  // 1. Suite des arrêts : un « stop » (sur la route) et/ou un « platform » (le trottoir) par arrêt
  const entries = [];
  for (const m of rel.members) {
    const role = m.role || '';
    if (!/^(stop|platform)/.test(role)) continue;
    const isStop = role.startsWith('stop');
    const node = m.type === 'node' ? nodes.get(m.ref) : null;
    const loc = m.type === 'node' ? { lat: m.lat, lng: m.lon } : platformWays.get(m.ref)?.center ? pt(platformWays.get(m.ref).center) : null;
    const name = (m.type === 'node' ? node?.tags?.name : platformWays.get(m.ref)?.tags?.name) || null;
    if (!loc) continue;
    const last = entries[entries.length - 1];
    if (last && (isStop ? !last.stop : !last.platform) && dist(last.loc, loc) < 60) {
      if (isStop) { last.stop = `${m.type[0]}${m.ref}`; last.loc = loc; } else last.platform = `${m.type[0]}${m.ref}`;
      last.name = last.name || name;
    } else {
      entries.push({ [isStop ? 'stop' : 'platform']: `${m.type[0]}${m.ref}`, loc, name });
    }
  }
  // 2. Tracé réel
  const ways = rel.members.filter((m) => m.type === 'way' && !/^(stop|platform)/.test(m.role || '') && m.geometry).map((m) => m.geometry.map(pt));
  const { line: raw, gaps } = stitch(ways);
  if (!raw || raw.length < 2 || entries.length < 2) {
    warnings.push(`ligne ${t.ref} (${t.name}) ignorée : tracé ou arrêts manquants`);
    continue;
  }
  if (gaps.length) warnings.push(`ligne ${t.ref} « ${t.from} → ${t.to} » : tracé incomplet dans OpenStreetMap (${gaps.length} trou(s) : ${gaps.join(', ')} m), relié en ligne droite`);
  const shape = simplify(raw, 6).map((p) => ({ lat: +p.lat.toFixed(5), lng: +p.lng.toFixed(5) }));
  const cum = cumul(shape);

  // 3. Position de chaque arrêt le long du tracé
  const stopIds = [];
  const stopProgress = [];
  let prog = 0;
  for (const e of entries) {
    const id = e.stop || e.platform;
    if (!stops.has(id)) stops.set(id, { id, name: e.name, lat: +e.loc.lat.toFixed(6), lng: +e.loc.lng.toFixed(6) });
    else if (!stops.get(id).name && e.name) stops.get(id).name = e.name;
    const p = projectForward(shape, cum, e.loc, prog);
    if (p.offset > 200) warnings.push(`ligne ${t.ref} : l'arrêt « ${e.name || id} » est à ${Math.round(p.offset)} m du tracé`);
    if (stopIds[stopIds.length - 1] === id) continue;
    prog = p.progress;
    stopIds.push(id);
    stopProgress.push(Math.round(prog));
  }
  const length = cum[cum.length - 1];
  const durationMin = Number(t.duration) || null;
  const interval = /^(\d\d):(\d\d)$/.exec(t.interval || '');
  directionsByLine.set(`${t.network}|${t.ref}`, [
    ...(directionsByLine.get(`${t.network}|${t.ref}`) || []),
    {
      osmId: rel.id, ref: t.ref, network: t.network, from: t.from, to: t.to,
      stopIds, stopProgress, shape: shape.map((p) => [p.lat, p.lng]), length: Math.round(length),
      durationMin, headwayMin: interval ? Number(interval[1]) * 60 + Number(interval[2]) : null,
      hours: t.opening_hours || null
    }
  ]);
}

// Arrêts sans nom : on prend le nom d'un arrêt nommé tout proche, sinon « Arrêt » + rue inconnue
const named = [...stops.values()].filter((s) => s.name);
for (const s of stops.values()) {
  if (s.name) continue;
  const near = named.map((n) => [n, dist(n, s)]).sort((a, b) => a[1] - b[1])[0];
  s.name = near && near[1] < 120 ? near[0].name : 'Arrêt sans nom';
  if (s.name === 'Arrêt sans nom') warnings.push(`arrêt ${s.id} sans nom`);
}
for (const s of stops.values()) {
  s.commune = zoneOf(s, 8) || zoneOf(s, 7) || 'Abidjan';
  const q = zoneOf(s, 9);
  if (q && norm(q) !== norm(s.commune)) s.quartier = q;
}

// Stations : arrêts de même nom à moins de 300 m (les deux côtés de la route)
const byName = new Map();
for (const s of stops.values()) byName.set(norm(s.name), [...(byName.get(norm(s.name)) || []), s]);
for (const group of byName.values()) {
  for (const s of group) {
    if (s.station) continue;
    s.station = s.id;
    const queue = [s];
    while (queue.length) {
      const a = queue.pop();
      for (const b of group) if (!b.station && dist(a, b) < 300) { b.station = s.id; queue.push(b); }
    }
  }
}

// Lignes : on garde les deux trajets principaux (aller / retour) de chaque numéro
const PALETTE = ['#E8590C', '#1D4ED8', '#0F7B53', '#7C3AED', '#C2185B', '#00838F', '#8D6E00', '#B42318', '#3F51B5', '#2E7D32', '#AD1457', '#5D4037', '#0277BD', '#6A1B9A', '#D84315', '#00695C'];
const lines = [];
const refs = new Map();
for (const dirs of directionsByLine.values()) refs.set(dirs[0].ref, (refs.get(dirs[0].ref) || 0) + 1);
const ordered = [...directionsByLine.values()].sort((a, b) => a[0].ref.localeCompare(b[0].ref, 'fr', { numeric: true }));
let dropped = 0;
for (const dirs of ordered) {
  const sorted = [...dirs].sort((a, b) => b.stopIds.length - a.stopIds.length);
  const d0 = sorted[0];
  const end0 = stops.get(d0.stopIds[d0.stopIds.length - 1]), start0 = stops.get(d0.stopIds[0]);
  const d1 = sorted.slice(1)
    .map((d) => ({ d, score: dist(stops.get(d.stopIds[0]), end0) + dist(stops.get(d.stopIds[d.stopIds.length - 1]), start0) }))
    .sort((a, b) => a.score - b.score)[0]?.d;
  dropped += dirs.length - (d1 ? 2 : 1);
  const { ref, network } = d0;
  const id = refs.get(ref) > 1 ? `${ref}-${NETWORK_LABELS[network] || network}` : ref;
  const directions = [d0, d1].filter(Boolean).map((d, dir) => {
    // vitesse moyenne pour que le trajet complet dure « duration » (arrêts compris)
    const moving = d.durationMin ? d.durationMin * 60 - (d.stopIds.length - 2) * DWELL_SEC : null;
    const speedKmh = moving && moving > 60 ? Math.max(8, Math.min(35, (d.length / moving) * 3.6)) : null;
    return {
      dir, label: stops.get(d.stopIds[d.stopIds.length - 1]).name, from: d.from, to: d.to,
      stopIds: d.stopIds, stopProgress: d.stopProgress, shape: d.shape, length: d.length,
      durationMin: d.durationMin, speedKmh: speedKmh && +speedKmh.toFixed(1), osmId: d.osmId
    };
  });
  const headway = dirs.map((d) => d.headwayMin).find(Boolean);
  lines.push({
    id, ref, network: NETWORK_LABELS[network] || network,
    name: `${d0.from} ↔ ${d0.to}`,
    color: PALETTE[lines.length % PALETTE.length],
    fare: null,
    headwayMin: headway || DEFAULT_HEADWAY_MIN,
    headwayKnown: Boolean(headway),
    hours: dirs.map((d) => d.hours).find(Boolean) || null,
    directions
  });
}

const used = new Set(lines.flatMap((l) => l.directions.flatMap((d) => d.stopIds)));
const out = {
  generatedAt: new Date().toISOString(),
  attribution: '© les contributeurs d’OpenStreetMap (ODbL)',
  license: 'ODbL-1.0 — https://www.openstreetmap.org/copyright',
  stops: [...stops.values()].filter((s) => used.has(s.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
  lines
};
fs.writeFileSync(OUT, JSON.stringify(out));

console.log(`\n${lines.length} lignes, ${lines.reduce((n, l) => n + l.directions.length, 0)} sens, ${out.stops.length} arrêts, ${new Set(out.stops.map((s) => s.station)).size} stations`);
console.log(`${lines.filter((l) => l.headwayKnown).length} lignes avec une fréquence connue, les autres : un bus toutes les ${DEFAULT_HEADWAY_MIN} min (estimation)`);
if (dropped) console.log(`${dropped} variante(s) de trajet non retenue(s) (on garde l'aller et le retour principaux)`);
// Rapport complet : les problèmes à corriger directement dans OpenStreetMap (tracés incomplets, arrêts loin de la route…)
const REPORT = path.join(CACHE_DIR, 'rapport-import.txt');
fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.writeFileSync(REPORT, [`Import du ${out.generatedAt}`, '', ...warnings.map((w) => `- ${w}`), ''].join('\n'));
console.log(`${warnings.length} avertissement(s), détail dans ${path.relative(process.cwd(), REPORT)}`);
for (const w of warnings.slice(0, 5)) console.log(`  - ${w}`);
if (warnings.length > 5) console.log(`  … et ${warnings.length - 5} autres`);
console.log(`\nÉcrit : ${path.relative(process.cwd(), OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} Ko)`);
