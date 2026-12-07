import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../lib/store.jsx';

// Icônes au trait (SVG)
const PATHS = {
  bus: 'M6 3h12a2 2 0 0 1 2 2v11H4V5a2 2 0 0 1 2-2zM4 11h16M7 16v3M17 16v3M8 13.5h.01M16 13.5h.01',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14',
  lines: 'M6 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 7v10M12 5h8M12 12h8M12 19h8',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0',
  home: 'M3 11 12 4l9 7M5 10v10h14V10',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5',
  mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3',
  send: 'M4 12 20 4l-6 16-3-7-7-1z',
  back: 'M15 5l-7 7 7 7',
  down: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M18 6 6 18',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3z',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  alert: 'M12 3 2 20h20L12 3zM12 10v4M12 17h.01',
  locate: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3',
  badge: 'M4 6h16v13H4zM4 10h16M9 12.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM13 14h4M13 17h3',
  people: 'M9 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 20a6 6 0 0 1 12 0M17 8a2.5 2.5 0 1 0 0 5M15 20h6a4 4 0 0 0-5-3.9',
  seat: 'M6 18V9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v9M4 18h16M9 13l2 2 4-4',
  jam: 'M5 17h14M7 17V9h10v8M9 9V6h6v3',
  water: 'M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z',
  stopmoved: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 7v5M9.5 9.5h5',
  shield: 'M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6l-8-3zM9 12l2 2 4-4',
  stopcircle: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9l6 6M15 9l-6 6',
  clock: 'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9v4l2 2M5 3 2 6M19 3l3 3',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  arrowup: 'M12 19V5M5 12l7-7 7 7',
  gift: 'M4 10h16v10H4zM3 7h18v3H3zM12 7v13M12 7c-2-4-6-3-6-1s4 1 6 1zm0 0c2-4 6-3 6-1s-4 1-6 1z',
  check: 'M5 12.5l4.5 4.5L19 7',
  walk: 'M13 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM10 21l2-6 3 3v3M9 12l2-4 3 1 2 3M11 8l-2 4-3 1'
};

export function Icon({ name, size = 22, color = 'currentColor', stroke = 2, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}>
      <path d={PATHS[name] || PATHS.bus} />
    </svg>
  );
}

export const REPORT_ICONS = { plein: 'people', libre: 'seat', bouchon: 'jam', panne: 'alert', inonde: 'water', arret: 'stopmoved', controleur: 'badge' };
export const REPORT_TINTS = { plein: '#FDE3D3', libre: '#D6EFE3', bouchon: '#FDECC8', panne: '#FBD9D9', inonde: '#D6E6F5', arret: '#E6E1F5', controleur: '#DCE3EA' };

export function LineBadge({ line, size = 'md', id }) {
  const { network } = useApp();
  const l = line || network?.linesById.get(id);
  if (!l) return null;
  return <span className={`badge badge-${size}`} style={{ background: l.color }}>{l.id}</span>;
}

export function Toggle({ on, onChange, label }) {
  return (
    <button type="button" className={`toggle ${on ? 'on' : ''}`} aria-pressed={on} aria-label={label} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

export function LiveDot({ live = true }) {
  return <span className={`dot ${live ? 'live' : 'est'}`} />;
}

export function BottomNav() {
  const items = [
    { to: '/', label: 'Carte', icon: 'map' },
    { to: '/trajets', label: 'Trajets', icon: 'home' },
    { to: '/lignes', label: 'Lignes', icon: 'lines' },
    { to: '/profil', label: 'Profil', icon: 'user' }
  ];
  return (
    <nav className="bottomnav" aria-label="Navigation principale">
      {items.map((i) => (
        <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
          <Icon name={i.icon} size={24} />
          {i.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function Header({ title, back, right }) {
  return (
    <header className="pagehead">
      {back && (
        <button className="iconbtn" aria-label="Retour" onClick={() => (typeof back === 'function' ? back() : window.history.back())}>
          <Icon name="back" />
        </button>
      )}
      <h1>{title}</h1>
      <div style={{ marginLeft: 'auto' }}>{right}</div>
    </header>
  );
}

export function Toast() {
  const { toast, setToast } = useApp();
  const navigate = useNavigate();
  const loc = useLocation();
  if (!toast) return null;
  const go = toast.to && loc.pathname + loc.search !== toast.to;
  const acts = toast.actions || [];
  const open = (to) => { setToast(null); navigate(to); };
  const act = (a) => { setToast(null); a.onClick?.(); if (a.to) navigate(a.to); };
  return (
    <div className="toast col" role="status" style={{ alignItems: 'stretch', gap: 8, cursor: go ? 'pointer' : undefined }} onClick={() => (go && !acts.length ? open(toast.to) : setToast(null))}>
      <div className="row" style={{ gap: 10 }}>
        <Icon name="bell" size={20} />
        <div className="grow">
          <strong>{toast.title}</strong>
          <div>{toast.body}</div>
        </div>
        {go && !acts.length && <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>Voir ›</span>}
      </div>
      {acts.length > 0 && (
        <div className="row" style={{ gap: 8 }}>
          {acts.map((a, i) => (
            <button key={a.label} className={`btn sm grow ${i ? 'ghost' : ''}`} style={i ? { background: 'rgba(255,255,255,.12)', color: '#fff', borderColor: 'rgba(255,255,255,.4)' } : { background: 'var(--accent)', color: '#fff' }} onClick={(e) => { e.stopPropagation(); act(a); }}>{a.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** D'où vient la position, en clair : démo, approximative ou GPS précis. */
export function PositionNote() {
  const { location, settings, network } = useApp();
  if (!location) return <>Position inconnue : autorise la localisation.</>;
  if (location.source === 'demo') {
    const s = network.stopsById.get(settings.demoStop || network.defaultStop);
    return <>Position de démo{s ? ` (${s.name})` : ''}, pas ta vraie position · <Link to="/profil" style={{ textDecoration: 'underline' }}>changer</Link></>;
  }
  if (location.accuracy > 100) return <>Position approximative (à {location.accuracy >= 1000 ? `${(location.accuracy / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(location.accuracy / 10) * 10} m`} près)</>;
  return <>D'après ton GPS</>;
}

/** Temps réel coupé : petite icône discrète, seulement si la coupure dure plus de 4 s. */
export function ReconnectDot() {
  const { connected } = useApp();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (connected) return setShow(false);
    const t = setTimeout(() => setShow(true), 4000);
    return () => clearTimeout(t);
  }, [connected]);
  if (!show) return null;
  return (
    <div className="reconnect" role="status" title="Reconnexion au temps réel…">
      <span className="spin" aria-hidden /> Reconnexion…
    </div>
  );
}
