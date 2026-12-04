// Calculateur d'itinéraire unique : l'écran Itinéraire et l'assistant l'appellent tous les deux,
// avec les mêmes données. Ils donnent donc toujours les mêmes trajets.
import { placeItineraries, resolveRef } from './network.js';
import { arrivals, computeVehicles, speedFactor } from './realtime.js';

/**
 * Trajets entre deux arrêts ou lieux (identifiant d'arrêt ou « place:Nom »), avec le prochain bus.
 * @returns {null | { from, to, fromName, toName, options }}
 */
export function planTrip(fromRef, toRef, vehicles = computeVehicles()) {
  const from = typeof fromRef === 'string' ? resolveRef(fromRef) : fromRef;
  const to = typeof toRef === 'string' ? resolveRef(toRef) : toRef;
  if (!from || !to) return null;
  const options = placeItineraries(from, to, speedFactor).map((o) => {
    const first = o.legs[0];
    const nextBus = arrivals(first.from, vehicles).find((a) => a.lineId === first.lineId && a.dir === first.dir) || null;
    return { ...o, nextBus };
  });
  const ref = (x) => x.ref || (x.place ? `place:${x.place}` : x.id);
  return { from: ref(from), to: ref(to), fromName: from.place || from.name, toName: to.place || to.name, options };
}
