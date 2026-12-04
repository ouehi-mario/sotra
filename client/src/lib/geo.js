const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

export function distance(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function makePolyline(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distance(pts[i - 1], pts[i]));
  return { pts, cum, length: cum[cum.length - 1] };
}

export function pointAt(poly, d) {
  const { pts, cum } = poly;
  if (d <= 0) return { lat: pts[0].lat, lng: pts[0].lng };
  for (let i = 1; i < pts.length; i++) {
    if (d <= cum[i]) {
      const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      return { lat: pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * t, lng: pts[i - 1].lng + (pts[i].lng - pts[i - 1].lng) * t };
    }
  }
  const last = pts[pts.length - 1];
  return { lat: last.lat, lng: last.lng };
}

export function project(poly, p) {
  const { pts, cum } = poly;
  let best = { progress: 0, offset: Infinity };
  const kx = Math.cos(rad(p.lat)) * 111320;
  const ky = 110540;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1].lng * kx, ay = pts[i - 1].lat * ky;
    const bx = pts[i].lng * kx, by = pts[i].lat * ky;
    const px = p.lng * kx, py = p.lat * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const off = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    if (off < best.offset) best = { progress: cum[i - 1] + t * (cum[i] - cum[i - 1]), offset: off };
  }
  return best;
}

export const minutes = (sec) => (sec == null ? null : Math.max(1, Math.round(sec / 60)));
export const fmtMin = (sec) => (sec == null ? '—' : sec < 60 ? '< 1 min' : `${minutes(sec)} min`);
export const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
export const ago = (ts) => {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;
};
export const clock = (ts) => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');

export const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
/** Prix d'un trajet : les tarifs SOTRA ne sont pas dans OpenStreetMap, ils se règlent dans server/src/data/tarifs.json. */
export const fmtFare = (f) => (f ? `${f} F` : ''); // prix inconnu : on n'affiche rien
