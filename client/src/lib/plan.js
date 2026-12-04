// « Mon trajet » : l'itinéraire choisi, gardé avec ses arrêts et ses alertes, pour ne pas le rechercher.
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { hhmm, whenLabel } from './when.js';

const KEEP_MS = 12 * 3600_000; // un trajet choisi reste 12 h (ou 3 h après l'heure de départ prévue)

/** Heure d'arrivée prévue : passage du bus + durée du trajet (+ marche à la fin). */
export const arrivalAt = (o) => (o.nextBus ? (o.nextBus.atTime || Date.now() + o.nextBus.etaSec * 1000) + (o.rideSec + (o.walkEndM || 0) / 1.2) * 1000 : null);
/** « demain vers 6 h 46 », « vers 8 h 10 » */
export const around = (t) => whenLabel(t).replace(/(^|\s)à /, '$1vers ');

const legKey = (o) => o.legs.map((l) => `${l.lineId}:${l.dir}:${l.from}:${l.to}`).join(',');
export const samePlan = (p, o) => Boolean(p && o && legKey(p) === legKey(o));

/** Ce qu'on garde d'un trajet choisi dans les résultats de l'itinéraire. */
export function makePlan(result, o) {
  return {
    from: result.from, to: result.to, fromName: result.fromName, toName: result.toName, at: result.at || null,
    legs: o.legs, rideSec: o.rideSec, walkEndM: o.walkEndM || null, fare: o.fare || null, nextBus: o.nextBus || null,
    savedAt: Date.now()
  };
}

export function planExpired(p, now = Date.now()) {
  if (!p?.legs?.length) return true;
  return now - p.savedAt > KEEP_MS && !(p.at && now < p.at + 3 * 3600_000);
}

/** Lien de la carte sur ce trajet : chaque bus « ligne:sens:arrêt où monter:arrêt où descendre ». */
export function tripPath(o) {
  const first = o.legs[0];
  const trajet = o.legs.map((l) => `${l.lineId}:${l.dir}:${l.from}:${l.to}`).join(',');
  return `/carte?line=${encodeURIComponent(first.lineId)}&stop=${encodeURIComponent(first.from)}&trajet=${encodeURIComponent(trajet)}`;
}

/** Les arrêts d'un bus du trajet, de la montée à la descente (comprises). */
export function legStops(network, l) {
  const ids = network.geoms.get(`${l.lineId}:${l.dir}`)?.stopIds || [];
  const i = ids.indexOf(l.from);
  const j = ids.indexOf(l.to, i + 1);
  return i >= 0 && j > i ? ids.slice(i, j + 1) : [l.from, l.to];
}

/** L'arrêt juste avant la descente (pour le réveil). */
export function prevStopOf(network, l) {
  const ids = legStops(network, l);
  return ids.length > 1 ? ids[ids.length - 2] : null;
}

/** Partage WhatsApp : « Je prends le 43 à …, j'arrive vers 8 h 10 » + le lien vers ce trajet sur la carte. */
export function shareTrip(network, o, toName, later) {
  const name = (id) => network.stopsById.get(id)?.name || id;
  const first = o.legs[0], arr = arrivalAt(o);
  const lines = o.legs.map((l) => l.lineId).join(' puis le ');
  const text = `Je prends le ${lines} à ${name(first.from)} pour ${toName}${arr ? `, j'arrive ${later ? around(arr) : `vers ${hhmm(arr)}`}` : ''}. Suis mon bus en direct sur GbêBus : ${window.location.origin}${tripPath(o)}`;
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

/** Prochain bus d'une ligne (dans un sens) à un arrêt, mis à jour toutes les 10 s. */
export function useNextBus(stopId, lineId, dir, enabled = true) {
  const [bus, setBus] = useState(undefined); // undefined = on cherche, null = aucun
  useEffect(() => {
    if (!enabled || !stopId || !lineId) return undefined;
    let alive = true;
    const load = () => api.arrivals(stopId, lineId)
      .then((arr) => alive && setBus(arr.find((a) => a.dir === dir) || null))
      .catch(() => {});
    load();
    const t = setInterval(load, 10_000);
    return () => { alive = false; clearInterval(t); };
  }, [stopId, lineId, dir, enabled]);
  return bus;
}
