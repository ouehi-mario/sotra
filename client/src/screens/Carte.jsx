import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { Icon, LineBadge, LiveDot, REPORT_ICONS, REPORT_TINTS } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { ago, distance, fmtMin, norm, pointAt } from '../lib/geo.js';
import { canBoard } from '../lib/board.js';
import { stopIndex, useApp } from '../lib/store.jsx';

const ABIDJAN = [5.335, -4.02];

const svg = (name, color = '#17181A', size = 18) => {
  const paths = {
    arrow: 'M12 19V5M5 12l7-7 7 7',
    people: 'M9 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 20a6 6 0 0 1 12 0M17 8a2.5 2.5 0 1 0 0 5M15 20h6a4 4 0 0 0-5-3.9',
    seat: 'M6 18V9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v9M4 18h16M9 13l2 2 4-4',
    jam: 'M5 17h14M7 17V9h10v8M9 9V6h6v3',
    alert: 'M12 3 2 20h20L12 3zM12 10v4M12 17h.01',
    water: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z',
    stopmoved: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 7v5M9.5 9.5h5',
    badge: 'M4 6h16v13H4zM4 10h16M9 12.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM13 14h4M13 17h3'
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Pastille minimaliste : seulement le numéro de ligne (les détails s'affichent en touchant le bus). */
function busIcon(v, arriving = false) {
  const cls = `busmk${v.estimated ? ' est' : ''}${arriving ? ' arriving' : ''}`;
  const html = v.estimated
    ? `<div class="${cls}" style="color:${v.color};border-color:${v.color}">${esc(v.lineId)}</div>`
    : `<div class="${cls}" style="background:${v.color}">${esc(v.lineId)}<span class="busmk-lv">En direct · ${v.riders} passager${v.riders > 1 ? 's' : ''}</span></div>`;
  return L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] });
}

/**
 * Bus qui glisse le long du tracé entre deux positions reçues (pas de saut) : on anime la distance
 * parcourue depuis le terminus, et le marqueur suit la rue. Un grand écart (autre bus, retour au terminus) : on saute.
 */
function SmoothBus({ v, icon, zIndexOffset, onClick }) {
  const { network } = useApp();
  const ref = useRef(null);
  const g = network.geoms.get(`${v.lineId}:${v.dir}`);
  const [start] = useState(() => [v.lat, v.lng]);
  const anim = useRef({ prog: v.progress, from: v.progress, to: v.progress, t0: 0 });
  useEffect(() => {
    const a = anim.current;
    if (!g || !Number.isFinite(v.progress)) { ref.current?.setLatLng([v.lat, v.lng]); return undefined; }
    a.from = Math.abs(v.progress - a.prog) > 1500 || v.progress < a.prog - 50 ? v.progress : a.prog;
    a.to = v.progress;
    a.t0 = performance.now();
    const ms = v.estimated ? 2000 : 2200; // un peu plus que l'intervalle d'envoi : le mouvement ne s'arrête pas
    let raf = 0;
    const step = (now) => {
      const k = Math.min(1, (now - a.t0) / ms);
      a.prog = a.from + (a.to - a.from) * k;
      const p = pointAt(g.poly, a.prog);
      ref.current?.setLatLng([p.lat, p.lng]);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [v.progress, g]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Marker ref={ref} position={start} icon={icon} zIndexOffset={zIndexOffset} eventHandlers={{ click: onClick }} />;
}

function reportIcon(r) {
  const ctrl = r.type === 'controleur';
  const bg = ctrl ? '#1F2A37' : REPORT_TINTS[r.type];
  const ic = svg(REPORT_ICONS[r.type], ctrl ? '#fff' : '#17181A', 16);
  const label = ctrl
    ? `<div class="lb"><b>Contrôleur${r.stopName ? ` · ${esc(r.stopName)}` : ''}</b><br>${esc(ago(r.createdAt))} · confirmé par ${r.confirms}</div>`
    : '';
  return L.divIcon({ className: '', html: `<div class="repmk"><div class="ic" style="background:${bg}">${ic}</div>${label}</div>`, iconAnchor: [17, 17] });
}

/** Arrêt choisi (depuis le chat, la recherche ou un clic) : épingle avec son nom. */
const stopIcon = (s) => L.divIcon({ className: '', html: `<div class="stopmk"><span class="pin"></span><span class="name">${esc(s.name)}</span></div>`, iconSize: [0, 0], iconAnchor: [0, 0] });

const meIcon = L.divIcon({ className: '', html: '<div class="memk"></div>', iconAnchor: [11, 11] });

/** Suit la zone visible de la carte, pour ne dessiner que ce qui est à l'écran. */
function TrackView({ onChange }) {
  const map = useMapEvents({ moveend: () => onChange(map), zoomend: () => onChange(map) });
  useEffect(() => { onChange(map); }, [map]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lng], target.zoom || Math.max(map.getZoom(), 14), { duration: 0.8 });
  }, [target, map]);
  return null;
}

/** Trajet partagé : la carte cadre seulement les morceaux de lignes du trajet. */
function FitPoints({ pts, bottom }) {
  const map = useMap();
  useEffect(() => {
    if (pts?.length) map.fitBounds(L.latLngBounds(pts.map((p) => [p.lat, p.lng])), { paddingTopLeft: [70, 190], paddingBottomRight: [70, bottom + 24], maxZoom: 16, animate: true });
  }, [pts, map]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

const legIcon = (text, color) => L.divIcon({ className: '', html: `<div class="legmk" style="--c:${color}"><span class="dot"></span><span class="name">${esc(text)}</span></div>`, iconSize: [0, 0], iconAnchor: [0, 0] });

/** Ligne choisie : la carte montre tout son tracé (en laissant la place du panneau du bas). */
function FitLine({ line, bottom, skip }) {
  const map = useMap();
  useEffect(() => {
    if (!line || skip) return;
    const pts = line.directions.flatMap((d) => d.shape);
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { paddingTopLeft: [24, 150], paddingBottomRight: [24, bottom + 24], maxZoom: 16, animate: true });
  }, [line, map]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export default function Carte() {
  const { network, vehicles, reports, location, favLines, watched, uid, busAlert, setBusAlert, setToast } = useApp();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [filter, setFilter] = useState(params.get('line') || 'all');
  useEffect(() => { const l = params.get('line'); if (l && network.linesById.has(l)) setFilter(l); }, [params, network]);
  const fitLine = network.linesById.get(filter) || null;

  // Trajet partagé (lien WhatsApp) : ?trajet=ligne:sens:montée:descente[,…]
  const shared = useMemo(() => {
    const raw = params.get('trajet');
    if (!raw) return null;
    const legs = raw.split(',').map((x) => {
      const [lineId, dir, from, to] = x.split(':');
      const g = network.geoms.get(`${lineId}:${dir}`);
      const i = g ? g.stopIds.indexOf(from) : -1;
      const j = g ? g.stopIds.indexOf(to, i + 1) : -1;
      if (i < 0 || j < 0) return null;
      const a = g.stopProgress[i], b = g.stopProgress[j];
      const pts = [pointAt(g.poly, a), ...g.poly.pts.filter((_, k) => g.poly.cum[k] > a && g.poly.cum[k] < b), pointAt(g.poly, b)];
      return { lineId, dir: Number(dir), from: network.stopsById.get(from), to: network.stopsById.get(to), pts, color: network.linesById.get(lineId)?.color || '#17181A' };
    });
    return legs.length && legs.every(Boolean) ? legs : null;
  }, [params, network]);
  const sharedPts = useMemo(() => shared?.flatMap((l) => l.pts) || null, [shared]);
  const [query, setQuery] = useState('');
  const [selectedBus, setSelectedBus] = useState(null);
  const [flyTarget, setFlyTarget] = useState(null);
  const [arrivals, setArrivals] = useState([]);
  const sheetRef = useRef(null);
  const [sheetH, setSheetH] = useState(180);
  const [view, setView] = useState({ zoom: 14, bounds: null });
  const onView = (map) => setView({ zoom: map.getZoom(), bounds: map.getBounds().pad(0.2) });
  const inView = (p) => !view.bounds || view.bounds.contains([p.lat, p.lng]);

  // Arrêt de référence : celui demandé, sinon le plus proche de moi
  const focusStop = useMemo(() => {
    const asked = params.get('stop');
    if (asked && network.stopsById.has(asked)) return network.stopsById.get(asked);
    if (!location) return null;
    return [...network.stops].sort((a, b) => distance(location, a) - distance(location, b))[0];
  }, [params, location, network]);

  useEffect(() => {
    const asked = params.get('stop');
    // avec une ligne, c'est son tracé complet qui est cadré (FitLine) ; l'épingle de l'arrêt reste visible
    if (asked && network.stopsById.has(asked) && !params.get('line')) {
      const s = network.stopsById.get(asked);
      setFlyTarget({ lat: s.lat, lng: s.lng, zoom: 15 });
    }
  }, [params, network]);

  useEffect(() => {
    if (!focusStop) return;
    let alive = true;
    const load = () => api.arrivals(focusStop.id).then((a) => alive && setArrivals(a)).catch(() => {});
    load();
    const t = setInterval(load, 8000);
    return () => { alive = false; clearInterval(t); };
  }, [focusStop]);

  useEffect(() => {
    if (!sheetRef.current) return;
    const ro = new ResizeObserver(() => setSheetH(sheetRef.current?.offsetHeight || 180));
    ro.observe(sheetRef.current);
    return () => ro.disconnect();
  }, []);

  const visibleLines = useMemo(() => {
    if (filter === 'all') return network.lines.filter((l) => !l.suspended);
    if (filter === 'fav') return network.lines.filter((l) => watched.lines.has(l.id) || favLines.includes(l.id));
    return network.lines.filter((l) => l.id === filter);
  }, [filter, network, watched, favLines]);
  const visibleIds = new Set(visibleLines.map((l) => l.id));

  // Toutes les lignes : bus estimés seulement en zoomant (ils sont des centaines), bus en direct toujours
  // Les bus qui arrivent à l'arrêt choisi sont toujours affichés (et mis en avant), où qu'ils soient
  const arrivingIds = new Set(arrivals.slice(0, 5).map((a) => a.vehicleId));
  const shownBuses = vehicles.filter((v) => arrivingIds.has(v.id) || (visibleIds.has(v.lineId) && inView(v) && (!v.estimated || filter !== 'all' || view.zoom >= 14)));
  // Arrêts : ceux des lignes choisies, ou tous en zoomant assez sur « Toutes les lignes »
  const shownStops = useMemo(() => {
    if (filter === 'all') return view.zoom >= 15 ? network.stations.filter(inView) : [];
    const ids = new Set(visibleLines.flatMap((l) => l.stops));
    return network.stops.filter((s) => ids.has(s.id) && inView(s));
  }, [filter, view, visibleLines, network]); // eslint-disable-line react-hooks/exhaustive-deps
  const top = arrivals.find((a) => visibleIds.has(a.lineId));
  const others = arrivals.filter((a) => a !== top && visibleIds.has(a.lineId)).slice(0, 4);

  // Contrôleur signalé plus loin sur le trajet du prochain bus
  const ctrlAhead = useMemo(() => {
    if (!top || !focusStop) return null;
    const g = network.geoms.get(`${top.lineId}:${top.dir}`);
    const after = new Set(g.stopIds.slice(stopIndex(network, g, focusStop.id) + 1).map((id) => network.stopsById.get(id)?.station || id));
    return reports.find((r) => r.type === 'controleur' && after.has(network.stopsById.get(r.stopId)?.station || r.stopId)) || null;
  }, [top, focusStop, reports, network]);

  const results = query.trim().length >= 2
    ? [
        ...network.lines.filter((l) => norm(`${l.id} ${l.name}`).includes(norm(query))).slice(0, 5).map((l) => ({ kind: 'line', l })),
        ...network.stations.filter((s) => norm(`${s.name} ${s.commune} ${s.quartier || ''}`).includes(norm(query))).slice(0, 6).map((s) => ({ kind: 'stop', s }))
      ]
    : [];

  // « 81 » : si c'est exactement le numéro d'une seule ligne, on l'ouvre sans autre geste
  const typeQuery = (v) => {
    const q = norm(v.trim());
    const exact = q && network.lines.find((l) => !l.suspended && norm(l.id) === q);
    if (exact && !network.lines.some((l) => l !== exact && norm(l.id).startsWith(q))) {
      setQuery('');
      setFilter(exact.id);
      return;
    }
    setQuery(v);
  };
  const pick = (r) => {
    setQuery('');
    if (r.kind === 'line') setFilter(r.l.id);
    else setParams({ stop: r.s.id });
  };

  const alertOn = Boolean(top && focusStop && busAlert && busAlert.lineId === top.lineId && busAlert.dir === top.dir && busAlert.stopId === focusStop.id);
  const vote = (id, still) => api.vote(id, { userId: uid, still }).catch(() => {});
  const bus = selectedBus && vehicles.find((v) => v.id === selectedBus);
  // « Je suis dans ce bus » : selon la distance entre moi et le bus (ou l'arrêt, s'il y arrive)
  const busBoard = bus ? canBoard(location, { bus }) : { ok: false };
  const topBoard = top && focusStop
    ? canBoard(location, { bus: vehicles.find((v) => v.id === top.vehicleId), stop: focusStop, etaSec: top.etaSec })
    : { ok: false };
  const dirLabel = (lineId, dir) => network.geoms.get(`${lineId}:${dir}`)?.label;

  return (
    <div className="screen">
      <div className="mapwrap">
        <MapContainer center={location ? [location.lat, location.lng] : ABIDJAN} zoom={14} zoomControl={false} attributionControl={false} preferCanvas>
          <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
          <TrackView onChange={onView} />
          <FlyTo target={flyTarget} />
          {/* ligne + arrêt (depuis un itinéraire) : tout le tracé, avec l'épingle de l'arrêt où monter */}
          <FitLine line={fitLine} bottom={sheetH} skip={Boolean(shared)} />
          {shared && <FitPoints pts={sharedPts} bottom={sheetH} />}
          {visibleLines.flatMap((l) => (filter === 'all' ? l.directions.slice(0, 1) : l.directions).map((d) => (
            <Polyline key={`${l.id}:${d.dir}`} positions={d.shape} pathOptions={filter === 'all' ? { color: l.color, weight: 3, opacity: 0.45 } : { color: l.color, weight: 5, opacity: 0.8 }} />
          )))}
          {shownStops.map((s) => (
            <CircleMarker key={s.id} center={[s.lat, s.lng]} radius={6} pathOptions={{ color: '#17181A', weight: 3, fillColor: '#fff', fillOpacity: 1 }} eventHandlers={{ click: () => setParams({ stop: s.id }) }}>
              <Tooltip direction="top" offset={[0, -6]}>{s.name}</Tooltip>
            </CircleMarker>
          ))}
          {shownBuses.map((v) => (
            <SmoothBus key={v.id} v={v} icon={busIcon(v, arrivingIds.has(v.id))} zIndexOffset={arrivingIds.has(v.id) ? 700 : v.estimated ? 0 : 500} onClick={() => setSelectedBus(v.id)} />
          ))}
          {reports.map((r) => (
            <Marker key={r.id} position={[r.lat, r.lng]} icon={reportIcon(r)} zIndexOffset={r.type === 'controleur' ? 800 : 300}>
              <Popup>
                <div style={{ fontWeight: 700 }}>{r.label}{r.stopName ? ` · ${r.stopName}` : ''}</div>
                <div style={{ fontSize: 12, margin: '2px 0 8px' }}>{ago(r.createdAt)} · confirmé par {r.confirms}{r.detail ? ` · « ${r.detail} »` : ''}</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn sm" style={{ background: '#0F7B53', height: 32 }} onClick={() => vote(r.id, true)}>Toujours là</button>
                  <button className="btn sm ghost" style={{ height: 32 }} onClick={() => vote(r.id, false)}>Fini</button>
                </div>
              </Popup>
            </Marker>
          ))}
          {/* trajet partagé : par-dessus tout le reste, avec où monter et où descendre */}
          {shared?.map((l, k) => <Polyline key={`sh${k}`} positions={l.pts.map((p) => [p.lat, p.lng])} pathOptions={{ color: '#fff', weight: 11, opacity: 0.9 }} />)}
          {shared?.map((l, k) => <Polyline key={`sl${k}`} positions={l.pts.map((p) => [p.lat, p.lng])} pathOptions={{ color: l.color, weight: 7, opacity: 1 }} />)}
          {shared?.map((l, k) => (
            <Marker key={`sm${k}`} position={[l.from.lat, l.from.lng]} zIndexOffset={950} icon={legIcon(`${k ? 'Change' : 'Monte'} ici · ${l.lineId}`, l.color)} />
          ))}
          {shared && <Marker position={[shared[shared.length - 1].to.lat, shared[shared.length - 1].to.lng]} zIndexOffset={950} icon={legIcon('Descends ici', '#17181A')} />}
          {location && <Marker position={[location.lat, location.lng]} icon={meIcon} zIndexOffset={1000} />}
          {focusStop && (
            <Marker position={[focusStop.lat, focusStop.lng]} icon={stopIcon(focusStop)} zIndexOffset={900} />
          )}
        </MapContainer>

        <div className="maptop">
          <label className="searchbar">
            <Icon name="search" size={20} color="#5E6166" />
            <span className="sr">Rechercher</span>
            <input value={query} onChange={(e) => typeQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { e.preventDefault(); pick(results[0]); } }} enterKeyHint="search" placeholder="Une ligne, un arrêt, une commune…" />
            {query && <button className="iconbtn" style={{ width: 32, height: 32 }} aria-label="Effacer" onClick={() => setQuery('')}><Icon name="close" size={16} /></button>}
          </label>
          {shared && !query && (
            <div className="card row sharedtrip" style={{ gap: 8, padding: '10px 12px' }}>
              <div className="row" style={{ gap: 4 }}>{shared.map((l, k) => <LineBadge key={k} id={l.lineId} size="sm" />)}</div>
              <div className="grow small" style={{ color: 'var(--ink)' }}>
                Trajet partagé : de <strong>{shared[0].from.name}</strong> à <strong>{shared[shared.length - 1].to.name}</strong>
              </div>
              <button className="iconbtn" style={{ width: 32, height: 32 }} aria-label="Fermer le trajet partagé" onClick={() => { const p = new URLSearchParams(params); p.delete('trajet'); setParams(p, { replace: true }); }}><Icon name="close" size={16} /></button>
            </div>
          )}
          {results.length > 0 && (
            <div className="results">
              {results.map((r) => r.kind === 'line'
                ? <button key={`l${r.l.id}`} onClick={() => pick(r)}><LineBadge line={r.l} size="sm" /> {r.l.name}</button>
                : <button key={`s${r.s.id}`} onClick={() => pick(r)}><Icon name="pin" size={18} /> {r.s.name} <span className="small">· {r.s.commune}</span></button>)}
            </div>
          )}
          <div className="chips mapchips">
            <button className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>Toutes les lignes</button>
            <button className={`chip ${filter === 'fav' ? 'on' : ''}`} onClick={() => setFilter('fav')}>Favoris</button>
            {/* les lignes suivies, et celle choisie ; les autres se trouvent avec la recherche */}
            {network.lines.filter((l) => l.id === filter || favLines.includes(l.id) || watched.lines.has(l.id)).map((l) => <button key={l.id} className={`chip ${filter === l.id ? 'on' : ''}`} onClick={() => setFilter(l.id)}>{l.id}</button>)}
          </div>
        </div>

        <div className="fabs" style={{ bottom: sheetH + 14 }}>
          <button className="fab" aria-label="Me localiser" onClick={() => location && setFlyTarget({ lat: location.lat, lng: location.lng, zoom: 15, t: Date.now() })}><Icon name="locate" /></button>
          <Link to="/signaler" className="fab yellow" aria-label="Signaler"><Icon name="alert" /></Link>
        </div>

        <section className="sheet" ref={sheetRef}>
          <div className="grab" />
          {bus ? (
            <>
              <div className="row">
                <LineBadge id={bus.lineId} size="lg" />
                <div className="grow">
                  <div style={{ fontWeight: 600, fontSize: 16 }}>Vers {dirLabel(bus.lineId, bus.dir)}</div>
                  <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <LiveDot live={!bus.estimated} />
                    {bus.estimated ? 'Position estimée d\'après les horaires' : `En direct · ${bus.riders} passager${bus.riders > 1 ? 's' : ''} partage${bus.riders > 1 ? 'nt' : ''}`}
                  </div>
                </div>
                <button className="iconbtn" aria-label="Fermer" onClick={() => setSelectedBus(null)}><Icon name="close" size={18} /></button>
              </div>
              <div className="small" style={{ fontSize: 13 }}>{bus.waiting ? <>Au terminus · <strong style={{ color: 'var(--ink)' }}>départ dans {fmtMin(Math.max(0, (bus.departAt - Date.now()) / 1000))}</strong> · </> : null}Prochain arrêt : <strong style={{ color: 'var(--ink)' }}>{bus.nextStopName || 'terminus'}</strong>{bus.occupancy && ` · ${bus.occupancy === 'plein' ? 'bus plein' : 'places libres'}`}</div>
              <div className="row" style={{ gap: 8 }}>
                <Link to={`/lignes/${bus.lineId}?dir=${bus.dir}`} className="btn ghost grow">Voir les arrêts</Link>
                {busBoard.ok
                  ? <button className="btn grow" onClick={() => navigate(`/trajet?line=${bus.lineId}&dir=${bus.dir}`)}>Je suis dans ce bus</button>
                  : <span className="small grow" style={{ textAlign: 'center' }}>{busBoard.why}</span>}
              </div>
            </>
          ) : top && focusStop ? (
            <>
              <div className="row">
                <LineBadge id={top.lineId} size="lg" />
                <div className="grow">
                  <div style={{ fontWeight: 600, fontSize: 16 }}>{focusStop.name} → {dirLabel(top.lineId, top.dir)}</div>
                  <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                    <LiveDot live={!top.estimated} />
                    {top.estimated ? 'Estimé d\'après les horaires' : `En direct · ${top.riders} passager${top.riders > 1 ? 's' : ''} à bord`}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  {top.atStop
                    ? <><div className="big" style={{ color: 'var(--accent-text)', fontSize: 20 }}>À l'arrêt</div><div className="small">{top.departSec > 60 ? `départ dans ${fmtMin(top.departSec)}` : 'il est là'}</div></>
                    : <><div className="big" style={{ color: 'var(--accent-text)' }}>{fmtMin(top.etaSec)}</div><div className="small">à ton arrêt</div></>}
                </div>
              </div>
              {ctrlAhead && (
                <div className="banner ctrl"><Icon name="badge" size={18} /><span className="grow"><strong>Contrôle en cours</strong> à {ctrlAhead.stopName} : prépare ton ticket</span></div>
              )}
              {others.length > 0 && (
                <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                  {others.map((a) => (
                    <span key={a.vehicleId} className="row small" style={{ gap: 6 }}><LineBadge id={a.lineId} size="sm" />{fmtMin(a.etaSec)}{a.estimated ? '*' : ''}</span>
                  ))}
                  <span className="small">* estimé</span>
                </div>
              )}
              <div className="row" style={{ gap: 8 }}>
                <Link to={`/lignes/${top.lineId}?dir=${top.dir}&stop=${focusStop.id}`} className="btn ghost grow">Voir les arrêts</Link>
                {topBoard.ok
                  ? <button className="btn grow" onClick={() => navigate(`/trajet?line=${top.lineId}&dir=${top.dir}`)}>Je suis dans ce bus</button>
                  : alertOn
                    ? <button className="btn grow ghost" onClick={() => setBusAlert(null)}>🔔 Alerte activée · annuler</button>
                    : <button className="btn grow" onClick={() => { setBusAlert({ lineId: top.lineId, dir: top.dir, stopId: focusStop.id, at: Date.now() }); setToast({ title: 'Alerte activée', body: `Je te préviens quand le ${top.lineId} arrive à ${focusStop.name}.` }); }}>Préviens-moi</button>}
              </div>
            </>
          ) : (
            <div className="small" style={{ padding: '6px 0 10px' }}>{focusStop ? `Aucun bus repéré vers ${focusStop.name} pour le moment.` : 'Touche un arrêt sur la carte pour voir les prochains bus.'}</div>
          )}
          {/* mention obligatoire (licence OpenStreetMap), en petit dans le panneau plutôt que sur la carte */}
          <a className="osm-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
        </section>
      </div>
    </div>
  );
}
