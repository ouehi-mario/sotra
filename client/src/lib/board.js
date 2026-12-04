// « Je suis dans ce bus » : seulement si on est vraiment près du bus.
import { distance } from './geo.js';

/**
 * Peut-on dire qu'on est dans ce bus ?
 * - bus en direct (partagé par des passagers) : à moins de 200 m de lui ;
 * - bus estimé d'après les horaires (position approximative) : à moins de 200 m de lui,
 *   ou à l'arrêt (moins de 200 m) quand il y arrive dans 3 min ou moins ;
 * - la marge grandit avec l'imprécision du GPS (jusqu'à 500 m) ;
 * - position de démo : toujours permis (pour essayer l'app sans se déplacer).
 * @returns {{ ok: boolean, why?: string }}
 */
export function canBoard(location, { bus, stop, etaSec } = {}) {
  if (!location) return { ok: false, why: 'Position inconnue : active la localisation' };
  if (location.source === 'demo') return { ok: true };
  const margin = boardMargin(location);
  if (bus && Number.isFinite(bus.lat) && distance(location, bus) <= margin) return { ok: true };
  const atStop = stop && distance(location, stop) <= margin;
  if (atStop && (!bus || bus.estimated) && etaSec != null && etaSec <= 180) return { ok: true };
  return { ok: false, why: atStop ? 'Le bus n\'est pas encore à ton arrêt' : 'Tu n\'es pas près de ce bus' };
}

/** Distance acceptée (m) : 200 m, plus l'imprécision du GPS, au plus 500 m. */
export const boardMargin = (location) => Math.min(500, 200 + Math.max(0, (location?.accuracy || 0) - 50));

/** Suis-je à cet arrêt (ou en mode démo) ? */
export const atPlace = (location, point) => Boolean(location && point && (location.source === 'demo' || distance(location, point) <= boardMargin(location)));
