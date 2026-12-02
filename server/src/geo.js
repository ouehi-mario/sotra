const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

/** Distance en mètres entre deux points {lat,lng}. */
export function distance(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Cap en degrés de a vers b (0 = nord). */
export function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Prépare une polyligne : points + distance cumulée.
 * @param {{lat:number,lng:number}[]} pts
 */
export function makePolyline(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distance(pts[i - 1], pts[i]));
  return { pts, cum, length: cum[cum.length - 1] };
}

/** Point situé à `d` mètres depuis le début de la polyligne. */
export function pointAt(poly, d) {
  const { pts, cum } = poly;
  if (d <= 0) return { ...pts[0], heading: bearing(pts[0], pts[1]) };
  for (let i = 1; i < pts.length; i++) {
    if (d <= cum[i]) {
      const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      return {
        lat: pts[i - 1].lat + (pts[i].lat - pts[i - 1].lat) * t,
        lng: pts[i - 1].lng + (pts[i].lng - pts[i - 1].lng) * t,
        heading: bearing(pts[i - 1], pts[i])
      };
    }
  }
  const n = pts.length;
  return { ...pts[n - 1], heading: bearing(pts[n - 2], pts[n - 1]) };
}

/**
 * Projette un point sur la polyligne.
 * Renvoie { progress (m depuis le début), offset (m de distance à la ligne) }.
 */
export function project(poly, p) {
  const { pts, cum } = poly;
  let best = { progress: 0, offset: Infinity };
  // Projection plane locale (suffisante à l'échelle d'une ville)
  const kx = Math.cos(rad(p.lat)) * 111320;
  const ky = 110540;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1].lng * kx, ay = pts[i - 1].lat * ky;
    const bx = pts[i].lng * kx, by = pts[i].lat * ky;
    const px = p.lng * kx, py = p.lat * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + t * dx, qy = ay + t * dy;
    const off = Math.hypot(px - qx, py - qy);
    if (off < best.offset) best = { progress: cum[i - 1] + t * (cum[i] - cum[i - 1]), offset: off };
  }
  return best;
}
