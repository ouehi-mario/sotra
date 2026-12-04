import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import PlaceInput from '../components/PlaceInput.jsx';
import { Icon, LineBadge, LiveDot, PositionNote } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { distance, fmtDist, fmtMin } from '../lib/geo.js';
import { refName } from '../lib/places.js';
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
  const [openStop, setOpenStop] = useState(null); // arrêt dont on montre toutes les lignes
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
        return { ...s, lines: network.lines.filter((l) => !l.suspended && l.stops.some((id) => station.has(id))) };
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
  const stopName = (ref) => refName(network, ref) || ref;

  // Recherche d'itinéraire : départ = ma position (arrêt le plus proche) tant qu'on n'a rien choisi
  const nearestId = nearby[0]?.id || '';
  const [from, setFrom] = useState(null); // null = ma position
  const [to, setTo] = useState('');
  const fromRef = from ?? nearestId;
  const go = (dest = to, start = fromRef) => {
    if (start && dest && start !== dest) navigate(`/itineraire?from=${encodeURIComponent(start)}&to=${encodeURIComponent(dest)}`);
  };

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

          <form className="card col tripsearch" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); go(); }}>
            <PlaceInput id="home-from" label="Je suis à" value={fromRef} onChange={setFrom} myPosition placeholder="Ma position, un quartier, un arrêt…"
              hint={fromRef && fromRef === nearestId && from === null ? <PositionNote /> : null} />
            <PlaceInput id="home-to" label="Je vais à" value={to} onChange={(v) => { setTo(v); if (v) go(v); }} placeholder="Ex. : Plateau, Yop, Gare Nord…" />
            <button type="submit" className="btn block" disabled={!fromRef || !to}>
              <Icon name="search" size={18} /> Trouver mon bus
            </button>
          </form>

          <Link to="/chat" className="btn ghost block" style={{ gap: 8 }}>
            <Icon name="chat" size={18} /> Pose une question à l'assistant
          </Link>

          <section className="col" style={{ gap: 10 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 className="h2">Mes favoris</h2>
              <button className="btn sm" style={{ background: 'transparent', color: 'var(--accent-text)' }} onClick={() => setEditing('new')}>+ Ajouter</button>
            </div>

            {!main && <div className="card empty">Ajoute ton trajet habituel (Maison → Travail) pour voir le prochain bus en un coup d'œil.</div>}

            {main && (
              <div className="card dark col" style={{ gap: 12, padding: 16 }}>
                <div className="row" style={{ gap: 10 }}>
                  <Icon name="home" size={20} color="#fff" />
                  <div className="grow" style={{ fontWeight: 600, fontSize: 16 }}>{main.label || 'Favori'}</div>
                  <button className="iconbtn" style={{ width: 32, height: 32, color: '#C9C6BF' }} aria-label="Modifier ce favori" onClick={() => setEditing(main)}><Icon name="star" size={16} /></button>
                </div>
                <div className="small light">{stopName(main.from)} → {stopName(main.to)}</div>
                <FavTime opt={times[main.id]} dark onGo={() => navigate(`/itineraire?from=${encodeURIComponent(main.from)}&to=${encodeURIComponent(main.to)}`)} />
              </div>
            )}

            {others.length > 0 && (
              <div className="grid2">
                {others.map((f) => {
                  const o = times[f.id];
                  const nb = o?.nextBus;
                  return (
                    <div key={f.id} className="card col" style={{ gap: 8, cursor: 'pointer' }} onClick={() => navigate(`/itineraire?from=${encodeURIComponent(f.from)}&to=${encodeURIComponent(f.to)}`)}>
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
            {nearby.map((s) => {
              const all = openStop === s.id;
              return (
                <div key={s.id} className="card row" style={{ padding: '12px 14px', alignItems: 'center', flexWrap: all ? 'wrap' : 'nowrap' }}>
                  {/* l'arrêt : sur la carte avec tous ses bus */}
                  <Link to={`/carte?stop=${s.id}`} className="grow" style={{ color: 'var(--ink)', minWidth: 120 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{s.name}</div>
                    <div className="small">à {fmtDist(s.d)} · {Math.max(1, Math.round(s.d / 80))} min à pied</div>
                  </Link>
                  {/* un numéro : cette ligne sur la carte, avec son prochain bus à cet arrêt */}
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {(all ? s.lines : s.lines.slice(0, 5)).map((l) => (
                      <Link key={l.id} to={`/carte?line=${encodeURIComponent(l.id)}&stop=${s.id}`} className="badgelink" aria-label={`Ligne ${l.id} : prochain bus à ${s.name}`}>
                        <LineBadge line={l} size="sm" />
                      </Link>
                    ))}
                    {s.lines.length > 5 && (
                      <button type="button" className="morebtn" aria-expanded={all} onClick={() => setOpenStop(all ? null : s.id)}>
                        {all ? 'moins' : `+${s.lines.length - 5}`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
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
