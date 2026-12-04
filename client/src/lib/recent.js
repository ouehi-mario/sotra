// Trajets cherchés récemment (sur ce téléphone seulement) : pour les refaire en un geste depuis l'accueil.
const KEY = 'gb_recent';
const MAX = 8;

export function recentTrips() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(list) ? list.filter((r) => r && r.from && r.to) : [];
  } catch {
    return [];
  }
}

export function addRecent(from, to) {
  if (!from || !to || from === to) return;
  const list = [{ from, to, at: Date.now() }, ...recentTrips().filter((r) => !(r.from === from && r.to === to))].slice(0, MAX);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* stockage plein : tant pis */ }
}

/** Les dernières destinations, sans doublon. */
export function recentDestinations(n = 3) {
  const seen = new Set();
  return recentTrips().map((r) => r.to).filter((to) => !seen.has(to) && seen.add(to)).slice(0, n);
}
