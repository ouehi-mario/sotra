// « Partir à » : heures de départ dans le futur (demain 6 h, ce soir 18 h 30…). Abidjan = UTC+0.
import { norm } from './network.js';

const DAY = 24 * 3600_000;
const LATER_MS = 10 * 60_000; // moins de 10 min dans le futur : c'est « maintenant »

/** « 6 h 12 » */
export function hhmm(t) {
  const d = new Date(t);
  return `${d.getUTCHours()} h ${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** « demain à 6 h 12 », « à 18 h 30 » */
export function whenLabel(t, now = Date.now()) {
  const day = (x) => Math.floor(x / DAY);
  const diff = day(t) - day(now);
  return `${diff === 1 ? 'demain ' : diff > 1 ? `dans ${diff} jours ` : ''}à ${hhmm(t)}`;
}

/** Un départ assez loin dans le futur pour parler d'horaires prévus plutôt que de bus en direct. */
export const isLater = (at, now = Date.now()) => Number.isFinite(at) && at - now > LATER_MS;

/**
 * Cherche une heure de départ dans une phrase : « demain 6h », « je pars à 6h30 », « ce soir 18 h ».
 * @returns {null | { at: number, rest: string }} rest : la phrase sans l'heure (pour que « 30 » ne soit pas pris pour une ligne)
 */
export function parseWhen(text, now = Date.now()) {
  const t = ` ${norm(text)} `;
  const m = /\s(?:a|vers|pour|des|avant)?\s*(\d{1,2})\s*(?:h|heures?)\s*(\d{2})?(?:\s*min)?(?=\s)/.exec(t);
  const tomorrow = /\sdemain\s/.test(t);
  const evening = /\s(ce soir|soir)\s/.test(t);
  const morning = /\s(matin)\s/.test(t);
  if (!m && !tomorrow) return null;
  let h = m ? Number(m[1]) : 6; // « demain » sans heure : le premier bus du matin
  const min = m?.[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  if (evening && h < 12) h += 12;
  if (morning && h === 12) h = 0;
  const today = Math.floor(now / DAY) * DAY;
  let at = today + h * 3600_000 + min * 60_000 + (tomorrow ? DAY : 0);
  if (!tomorrow && at < now - 30 * 60_000) at += DAY; // « à 6 h » alors qu'il est 20 h : demain matin
  // la phrase sans l'heure ni « demain »
  let rest = t;
  if (m) rest = rest.replace(m[0], ' ');
  rest = rest.replace(/\s(demain|ce soir|matin)\s/g, ' ').replace(/\s+/g, ' ').trim();
  return { at, rest };
}
