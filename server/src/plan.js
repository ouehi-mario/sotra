// Calculateur d'itinéraire unique : l'écran Itinéraire et l'assistant l'appellent tous les deux,
// avec les mêmes données. Ils donnent donc toujours les mêmes trajets.
import { placeItineraries, resolveRef } from './network.js';
import { arrivals, computeVehicles, scheduledArrival, speedFactor } from './realtime.js';
import { isLater } from './when.js';

/**
 * Trajets entre deux arrêts ou lieux (identifiant d'arrêt ou « place:Nom »), avec le prochain bus.
 * @param {{ at?: number }} [opts] at : heure de départ voulue (plus tard : horaires prévus au lieu des bus en direct)
 * @returns {null | { from, to, fromName, toName, options, at }}
 */
export function planTrip(fromRef, toRef, vehicles = computeVehicles(), { at } = {}) {
  const from = typeof fromRef === 'string' ? resolveRef(fromRef) : fromRef;
  const to = typeof toRef === 'string' ? resolveRef(toRef) : toRef;
  if (!from || !to) return null;
  const later = isLater(at);
  // plus tard : pas de ralentissement dû aux bouchons signalés maintenant
  const options = placeItineraries(from, to, later ? () => 1 : speedFactor).map((o) => {
    const first = o.legs[0];
    const nextBus = later
      ? scheduledArrival(first.lineId, first.dir, first.from, at)
      : arrivals(first.from, vehicles).find((a) => a.lineId === first.lineId && a.dir === first.dir) || null;
    return { ...o, nextBus };
  });
  const ref = (x) => x.ref || (x.place ? `place:${x.place}` : x.id);
  return { from: ref(from), to: ref(to), fromName: from.place || from.name, toName: to.place || to.name, options, at: later ? at : null };
}
