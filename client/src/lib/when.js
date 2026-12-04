// Heures à Abidjan (UTC+0, sans heure d'été) : « 6 h 12 », « demain à 6 h ».
const DAY = 24 * 3600_000;

/** « 6 h 12 » */
export function hhmm(t) {
  const d = new Date(t);
  return `${d.getUTCHours()} h ${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** « demain à 6 h 00 », « à 18 h 30 » */
export function whenLabel(t, now = Date.now()) {
  const diff = Math.floor(t / DAY) - Math.floor(now / DAY);
  return `${diff === 1 ? 'demain ' : diff > 1 ? `dans ${diff} jours ` : ''}à ${hhmm(t)}`;
}

/** Prochaine fois qu'il sera hh:mm (aujourd'hui, sinon demain). */
export function nextTime(h, m = 0, now = Date.now()) {
  let t = Math.floor(now / DAY) * DAY + h * 3600_000 + m * 60_000;
  if (t <= now) t += DAY;
  return t;
}

/** Demain à hh:mm. */
export function tomorrowAt(h, m = 0, now = Date.now()) {
  return Math.floor(now / DAY) * DAY + DAY + h * 3600_000 + m * 60_000;
}
