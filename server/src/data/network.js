// Réseau de bus SOTRA, importé d'OpenStreetMap par « npm run import-osm » (fichier network.json).
// Données © les contributeurs d'OpenStreetMap, licence ODbL : https://www.openstreetmap.org/copyright
// Les tarifs ne sont pas dans OpenStreetMap : ils se règlent dans tarifs.json.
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

const fareOf = (line) => {
  const v = tarifs.lignes?.[line.id] ?? tarifs.reseaux?.[line.network];
  return Number.isFinite(v) && v > 0 ? v : null;
};

export const STOPS = data.stops;
export const LINES = data.lines.map((l) => ({
  ...l,
  fare: fareOf(l),
  suspended: suspensionOf(l), // null si la ligne roule
  // tous les arrêts de la ligne, dans les deux sens (sans doublon)
  stops: [...new Set(l.directions.flatMap((d) => d.stopIds))]
}));
export const ATTRIBUTION = data.attribution;
export const GENERATED_AT = data.generatedAt;

export const DEFAULT_SPEED_KMH = 18; // vitesse moyenne d'un bus en ville, quand la durée du trajet est inconnue
export const DWELL_SEC = 40; // temps d'arrêt moyen à chaque arrêt (doit correspondre au script d'import)
export const DEFAULT_HOURS = [5 * 60, 22 * 60]; // service de 5 h à 22 h quand OpenStreetMap ne précise rien
