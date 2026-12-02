import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon, LineBadge, LiveDot } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { distance, fmtDist, fmtMin } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';
import FavoriteEditor from './FavoriteEditor.jsx';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
}

/** Prochain bus et durée pour chaque favori, mis à jour toutes les 20 s. */
function useFavoriteTimes(favorites) {
  const [times, setTimes] = useState({});
  const key = favorites.map((f) => `${f.from}>${f.to}`).join('|');
  useEffect(() => {
    let alive = true;
    const load = () =>
      Promise.all(favorites.map((f) => api.itinerary(f.from, f.to).then((r) => [f.id, r.options[0] || null]).catch(() => [f.id, null])))
        .then((pairs) => alive && setTimes(Object.fromEntries(pairs)));
    load();
    const t = setInterval(load, 20_000);
    return () => { alive = false; clearInterval(t); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return times;
}

export default function Accueil() {
  const { user, favorites, network, location, reports, watched, notifications, trip } = useApp();
  const navigate = useNavigate();
  const times = useFavoriteTimes(favorites);
  const [editing, setEditing] = useState(null); // null | 'new' | favori
  const [lastSeen] = useState(() => Number(localStorage.getItem('gb_notif_seen') || 0));
  const unread = notifications.some((n) => n.at > lastSeen);

  const nearby = useMemo(() => {
    if (!location) return [];
    const seen = new Set();
    return network.stops
      .map((s) => ({ ...s, d: distance(location, s) }))
      .sort((a, b) => a.d - b.d)
      .filter((s) => !seen.has(s.station) && seen.add(s.station))
      .slice(0, 3)
      .map((s) => {
        const station = new Set(network.stops.filter((x) => x.station === s.station).map((x) => x.id));
        return { ...s, lines: network.lines.filter((l) => l.stops.some((id) => station.has(id))) };
      });
  }, [location, network]);

  const disruption = reports
    .filter((r) => ['bouchon', 'panne', 'inonde'].includes(r.type))
    .map((r) => {
      const lineId = [...watched.lines].find((id) => network.linesById.get(id)?.stops.some((s) => distance(network.stopsById.get(s), r) < 400));
      return lineId ? { ...r, lineId } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.createdAt - a.createdAt)[0];

  const [main, ...others] = favorites;
  const stopName = (id) => network.stopsById.get(id)?.name || id;

  return (
    <div className="screen">
      <div className="scroll">
        <div className="pad" style={{ gap: 16 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div>
              <div className="small" style={{ fontSize: 14 }}>{greeting()}{user?.name && user.name !== 'Passager' ? ` ${user.name}` : ''}</div>
              <h1 style={{ fontSize: 26, marginTop: 2 }}>On va où ?</h1>
            </div>
            <Link to="/notifications" className="iconbtn round" aria-label="Notifications" style={{ position: 'relative', color: 'var(--ink)' }}>
              <Icon name="bell" size={20} />
              {unread && <span style={{ position: 'absolute', top: 9, right: 10, width: 9, height: 9, borderRadius: 5, background: 'var(--accent)', border: '2px solid #fff' }} />}
            </Link>
          </div>

          {trip && (
            <Link to="/trajet" className="banner info" style={{ fontWeight: 600 }}>
              <LiveDot /> Trajet en cours dans le {trip.lineId} : touche pour voir
            </Link>
          )}

          <Link to="/chat" className="row" style={{ height: 54, padding: '0 8px 0 16px', borderRadius: 27, background: '#fff', border: '1px solid var(--line2)', color: 'var(--muted)', fontSize: 15 }}>
            <Icon name="chat" size={20} />
            <span className="grow">Demande à l'assistant…</span>
            <span className="roundbtn" style={{ width: 38, height: 38 }}><Icon name="mic" size={18} color="#fff" /></span>
          </Link>

          <section className="col" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 className="h2">Mes favoris</h2>
              <button className="btn sm" style={{ background: 'transparent', color: 'var(--accent-text)' }} onClick={() => setEditing('new')}>+ Ajouter</button>
            </div>

            {!main && <div className="card empty">Ajoute ton trajet habituel pour voir le prochain bus en un coup d'œil.</div>}

            {main && (
              <div className="card dark col" style={{ gap: 12, padding: 16 }}>
                <div className="row" style={{ gap: 10 }}>
                  <Icon name="home" size={20} color="#fff" />
                  <div className="grow" style={{ fontWeight: 600, fontSize: 16 }}>{main.label || 'Favori'}</div>
                  <button className="iconbtn" style={{ width: 32, height: 32, color: '#C9C6BF' }} aria-label="Modifier ce favori" onClick={() => setEditing(main)}><Icon name="star" size={16} /></button>
                </div>
                <div className="small light">{stopName(main.from)} → {stopName(main.to)}</div>
                <FavTime opt={times[main.id]} dark onGo={() => navigate(`/itineraire?from=${main.from}&to=${main.to}`)} />
              </div>
            )}

            {others.length > 0 && (
              <div className="grid2">
                {others.map((f) => {
                  const o = times[f.id];
                  const nb = o?.nextBus;
                  return (
                    <div key={f.id} className="card col" style={{ gap: 8, cursor: 'pointer' }} onClick={() => navigate(`/itineraire?from=${f.from}&to=${f.to}`)}>
                      <div className="row" style={{ gap: 6 }}>
                        <div className="grow" style={{ fontWeight: 600, fontSize: 14 }}>{f.label || stopName(f.to)}</div>
                        <button className="iconbtn" style={{ width: 28, height: 28 }} aria-label="Modifier ce favori" onClick={(e) => { e.stopPropagation(); setEditing(f); }}><Icon name="star" size={14} /></button>
                      </div>
                      <div className="row" style={{ gap: 8 }}>
                        {o && <LineBadge id={o.legs[0].lineId} size="sm" />}
                        <span style={{ font: "700 18px 'Space Grotesk', sans-serif" }}>{nb ? fmtMin(nb.etaSec) : '—'}</span>
                      </div>
                      <div className="small" style={nb && !nb.estimated ? { color: 'var(--green)', fontWeight: 600 } : undefined}>
                        {!o ? 'Pas de ligne directe' : nb ? (nb.estimated ? 'Estimé · horaires' : 'En direct') : 'Aucun bus repéré'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {disruption && (
            <Link to="/carte" className="banner warn">
              <Icon name="alert" size={20} color="#7A5300" />
              <div className="grow"><strong>Ligne {disruption.lineId} perturbée</strong> : {disruption.label.toLowerCase()}{disruption.stopName ? ` vers ${disruption.stopName}` : ''}.</div>
            </Link>
          )}

          <section className="col" style={{ gap: 8 }}>
            <h2 className="h2">Arrêts près de toi</h2>
            {nearby.map((s) => (
              <Link key={s.id} to={`/carte?stop=${s.id}`} className="card row" style={{ padding: '12px 14px', color: 'var(--ink)' }}>
                <div className="grow">
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{s.name}</div>
                  <div className="small">à {fmtDist(s.d)} · {Math.max(1, Math.round(s.d / 80))} min à pied</div>
                </div>
                {s.lines.slice(0, 5).map((l) => <LineBadge key={l.id} line={l} size="sm" />)}
                {s.lines.length > 5 && <span className="small">+{s.lines.length - 5}</span>}
              </Link>
            ))}
          </section>
        </div>
      </div>
      {editing && <FavoriteEditor fav={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function FavTime({ opt, dark, onGo }) {
  if (!opt) return <div className="small light">Recherche du prochain bus…</div>;
  const nb = opt.nextBus;
  return (
    <div className="row">
      <LineBadge id={opt.legs[0].lineId} size="md" />
      <div className="grow">
        <div className="big">{nb ? fmtMin(nb.etaSec) : '—'}</div>
        <div className={`small ${dark ? 'light' : ''}`} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {nb ? <><LiveDot live={!nb.estimated} />{nb.estimated ? 'Estimé' : 'En direct'} · puis {fmtMin(opt.rideSec)}</> : 'Aucun bus repéré'}
        </div>
      </div>
      <button className="btn sm" style={{ background: '#fff', color: 'var(--ink)', height: 40 }} onClick={onGo}>Y aller</button>
    </div>
  );
}
