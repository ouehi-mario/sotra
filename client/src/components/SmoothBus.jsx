import { useEffect, useRef, useState } from 'react';
import { Marker } from 'react-leaflet';
import { pointAt } from '../lib/geo.js';

/**
 * Bus qui glisse le long du tracé entre deux positions (pas de saut) : on anime la distance parcourue
 * depuis le terminus, et le marqueur suit la rue. Un grand écart (autre bus, recalage) : on saute.
 * @param {{ g: { poly }, progress: number, lat: number, lng: number, icon, zIndexOffset?: number,
 *   onClick?: () => void, onMove?: (p: {lat:number,lng:number}) => void, ms?: number }} props
 */
export default function SmoothBus({ g, progress, lat, lng, icon, zIndexOffset, onClick, onMove, ms = 2200 }) {
  const ref = useRef(null);
  const [start] = useState(() => [lat, lng]);
  const anim = useRef({ prog: progress, from: progress, to: progress, t0: 0 });
  const moveRef = useRef(onMove);
  moveRef.current = onMove;
  useEffect(() => {
    const a = anim.current;
    if (!g || !Number.isFinite(progress)) { ref.current?.setLatLng([lat, lng]); return undefined; }
    a.from = Math.abs(progress - a.prog) > 1500 || progress < a.prog - 50 ? progress : a.prog;
    a.to = progress;
    a.t0 = performance.now();
    let raf = 0;
    const step = (now) => {
      const k = Math.min(1, (now - a.t0) / ms);
      a.prog = a.from + (a.to - a.from) * k;
      const p = pointAt(g.poly, a.prog);
      ref.current?.setLatLng([p.lat, p.lng]);
      // position communiquée en route aussi (toutes les 0,7 s) : une nouvelle position arrive souvent
      // avant la fin de l'animation, qui serait alors relancée sans jamais prévenir la carte
      if (k >= 1 || now - (a.told || 0) > 700) { a.told = now; moveRef.current?.(p); }
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [progress, g]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Marker ref={ref} position={start} icon={icon} zIndexOffset={zIndexOffset} eventHandlers={onClick ? { click: onClick } : undefined} />;
}
