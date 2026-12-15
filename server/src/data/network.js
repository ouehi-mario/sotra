// Réseau de bus SOTRA, importé d'OpenStreetMap par « npm run import-osm » (fichier network.json).
// Données © les contributeurs d'OpenStreetMap, licence ODbL : https://www.openstreetmap.org/copyright
// Les tarifs ne sont pas dans OpenStreetMap : ils viennent de la liste officielle SOTRA (sotra-2024.json),
// et tarifs.json peut les remplacer.
import fs from 'node:fs';

const read = (name) => JSON.parse(fs.readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'));

const data = read('network.json');
let tarifs = { reseaux: {}, lignes: {} };
try {
  tarifs = { ...tarifs, ...read('tarifs.json') };
} catch { /* pas de fichier de tarifs : prix inconnus */ }

// Lignes suspendues (travaux, grève…) : lignes-modifs.json
let modifs = { suspendues: {} };
try {
  modifs = { ...modifs, ...read('lignes-modifs.json') };
} catch { /* pas de fichier : toutes les lignes roulent */ }
const suspensionOf = (line) => {
  const m = modifs.suspendues?.[line.id];
  return m ? { reason: m.raison || 'Ligne suspendue', since: m.depuis || null } : null;
};

// Liste officielle SOTRA (juillet 2024) : numéros, types, tarifs. sotra-2024.json
let sotra = { lignes: {}, renumerotees: {} };
try {
  sotra = { ...sotra, ...read('sotra-2024.json') };
} catch { /* pas de liste : données d'OpenStreetMap seules */ }
// Lignes de la liste absentes d'OpenStreetMap, tracé estimé (npm run lignes-sotra)
let added = [];
try {
  added = read('lignes-ajoutees.json').lines || [];
} catch { /* rien d'ajouté */ }

const TYPE_NETWORK = { MONBUS: 'monbus', 'URBAIN +': 'Urbain+', EXPRESS: 'Express', 'MARCHE BUS': 'Marché bus', WIBUS: 'Wibus', NAVETTE: 'Navette', MONBATO: 'Monbato' };
const official = (id) => sotra.lignes?.[id] || null;

/** Ancien numéro d'OpenStreetMap remplacé par celui de la liste 2024 (mêmes terminus). */
const renumber = (l) => {
  const to = sotra.renumerotees?.[l.id];
  return typeof to === 'string' && official(to) ? { ...l, id: to, ref: to, oldIds: [l.id] } : l;
};

const fareOf = (line) => {
  const v = tarifs.lignes?.[line.id] ?? official(line.id)?.tarif ?? tarifs.reseaux?.[line.network];
  return Number.isFinite(v) && v > 0 ? v : null;
};

export const STOPS = data.stops;
const osmLines = data.lines.map(renumber);
const osmIds = new Set(osmLines.map((l) => l.id));
export const LINES = [...osmLines, ...added.filter((l) => !osmIds.has(l.id))]
  .sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true }))
  .map((l) => {
    const o = official(l.id);
    const line = { ...l, network: o ? TYPE_NETWORK[o.type] || o.type : l.network };
    return {
      ...line,
      fare: fareOf(line),
      suspended: suspensionOf(line), // null si la ligne roule
      estimated: Boolean(l.estimated), // tracé estimé (ligne absente d'OpenStreetMap)
      official: Boolean(o), // dans la liste SOTRA 2024
      oldIds: l.oldIds || [],
      // tous les arrêts de la ligne, dans les deux sens (sans doublon)
      stops: [...new Set(l.directions.flatMap((d) => d.stopIds))]
    };
  });
export const ATTRIBUTION = data.attribution;
export const GENERATED_AT = data.generatedAt;

export const DEFAULT_SPEED_KMH = 18; // vitesse moyenne d'un bus en ville, quand la durée du trajet est inconnue
export const DWELL_SEC = 40; // temps d'arrêt moyen à chaque arrêt (doit correspondre au script d'import)
export const DEFAULT_HOURS = [5 * 60, 22 * 60]; // service de 5 h à 22 h quand OpenStreetMap ne précise rien
