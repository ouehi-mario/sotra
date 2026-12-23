import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Icon, LineBadge } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { distance, fmtFare, fmtMin } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';

export default function Ligne() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { network, location, reports, favLines, toggleFavLine, wakeAlert, trip, setPlan } = useApp();
  const line = network.linesById.get(id);
  const dir = Number(params.get('dir')) === 1 && line?.directions[1] ? 1 : 0;
  const [status, setStatus] = useState(null);
  // « Choisir ce trajet » : d'abord l'arrêt où on monte, puis celui où on descend
  const [pick, setPick] = useState(null); // null | 'from' | 'to'
  const [from, setFrom] = useState(null);
  useEffect(() => { setPick(null); setFrom(null); }, [id, dir]);

  useEffect(() => {
    if (!line) return;
    let alive = true;
    const load = () => api.lineStatus(id, dir).then((s) => alive && setStatus(s)).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [id, dir, line]);

  // Mon arrêt : celui demandé, sinon le plus proche de moi sur cette ligne
  const myStop = useMemo(() => {
    if (!line) return null;
    const asked = params.get('stop');
    const ids = line.directions[dir].stopIds;
    const askedStation = network.stopsById.get(asked)?.station;
    const match = asked && ids.find((sid) => sid === asked || network.stopsById.get(sid)?.station === askedStation);
    if (match) return match;
    if (!location) return null;
    return [...ids].sort((a, b) => distance(location, network.stopsById.get(a)) - distance(location, network.stopsById.get(b)))[0];
  }, [line, dir, params, location, network]);

  if (!line) return <div className="empty">Ligne introuvable. <Link to="/lignes">Retour</Link></div>;
  const stationOf = (sid) => network.stopsById.get(sid)?.station || sid;
  const ctrlAt = new Set(reports.filter((r) => r.type === 'controleur' && r.stopId).map((r) => stationOf(r.stopId)));
  const stops = status?.stops || line.directions[dir].stopIds.map((sid) => ({ id: sid, name: network.stopsById.get(sid).name, buses: [], etaSec: null }));
  const fav = favLines.includes(line.id);
  const ids = line.directions[dir].stopIds;
  const fromIdx = from ? ids.indexOf(from) : -1;
  const inThisBus = trip && trip.lineId === line.id;
  const choose = () => {
    // mon arrêt n'est proposé d'office que s'il est demandé ou tout près de moi
    const near = params.get('stop') || (location && distance(location, network.stopsById.get(myStop)) < 800);
    if (myStop && near && ids.indexOf(myStop) < ids.length - 1) { setFrom(myStop); setPick('to'); } else setPick('from');
  };
  const tapStop = (sid, i) => {
    if (pick === 'from') { if (i < ids.length - 1) { setFrom(sid); setPick('to'); } return; }
    if (pick !== 'to' || i <= fromIdx) return;
    // le trajet choisi devient « Mon trajet » : ses arrêts, son prochain bus, les alertes
    const g = network.geoms.get(`${line.id}:${dir}`);
    const meters = g?.stopProgress ? g.stopProgress[i] - g.stopProgress[fromIdx] : (i - fromIdx) * 500;
    const rideSec = Math.round(meters / 4.5 + (i - fromIdx) * 20);
    const name = (x) => network.stopsById.get(x)?.name || x;
    setPlan({
      from, to: sid, fromName: name(from), toName: name(sid), at: null,
      legs: [{ lineId: line.id, dir, direction: line.directions[dir].label, from, to: sid, stops: i - fromIdx, rideSec }],
      rideSec, walkEndM: null, fare: line.fare || null, nextBus: null, savedAt: Date.now()
    });
    navigate('/mon-trajet');
  };

  return (
    <div className="screen">
      <header style={{ background: 'var(--card)', borderBottom: '1px solid var(--line)', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 12, flexShrink: 0 }}>
        <div className="row">
          <button className="iconbtn" aria-label="Retour" style={{ marginLeft: -8 }} onClick={() => navigate(-1)}><Icon name="back" /></button>
          <LineBadge line={line} size="lg" />
          <div className="grow">
            <div style={{ font: "700 19px 'Space Grotesk', sans-serif" }}>{line.name}</div>
            <div className="small" style={{ marginTop: 2 }}>{line.directions[dir].stopIds.length} arrêts · {status ? `${status.vehicles} bus (${status.live} en direct)` : '…'}{line.fare ? ` · ${fmtFare(line.fare)}` : ''}{line.headwayKnown ? '' : ' · horaires estimés'}</div>
          </div>
          <button className="iconbtn" aria-label={fav ? 'Retirer des favoris' : 'Ajouter aux favoris'} aria-pressed={fav} onClick={() => toggleFavLine(line.id)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill={fav ? '#E8590C' : 'none'} stroke={fav ? '#E8590C' : 'currentColor'} strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3z" /></svg>
          </button>
        </div>
        {!line.suspended && !inThisBus && (
          <Link to={`/dans-le-bus?ligne=${encodeURIComponent(line.id)}`} className="dlb-inline"><Icon name="bus" size={16} /> Je suis déjà dans le {line.id} ›</Link>
        )}
        {line.oldIds?.length > 0 && <div className="small">Anciennement ligne {line.oldIds.join(', ')} (nouveau numéro SOTRA).</div>}
        {line.estimated && (
          <div className="banner"><Icon name="alert" size={18} /><span><strong>Tracé estimé.</strong> Cette ligne de la liste SOTRA n'a pas encore de tracé précis : arrêts et chemin sont déduits de ses terminus. Si tu es dedans, dis-le à l'app (« Je suis dans le {line.id} ») : ton trajet aidera à le corriger.</span></div>
        )}
        {line.suspended && (
          <div className="banner warn"><Icon name="alert" size={18} /><span><strong>Ligne suspendue</strong>{line.suspended.since ? ` depuis le ${new Date(`${line.suspended.since}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''} : {line.suspended.reason}. Elle n'est proposée dans aucun itinéraire.</span></div>
        )}
        <div className="seg" style={{ gridTemplateColumns: `repeat(${line.directions.length}, 1fr)` }}>
          {line.directions.map((d) => (
            <button key={d.dir} className={d.dir === dir ? 'on' : ''} onClick={() => setParams({ dir: String(d.dir), ...(params.get('stop') ? { stop: params.get('stop') } : {}) })}>
              Vers {d.label}
            </button>
          ))}
        </div>
      </header>

      <div className="scroll">
        <div className="tl" style={{ padding: '14px 20px' }}>
          {stops.map((s, i) => {
            const me = pick ? s.id === from : s.id === myStop;
            const color = me ? 'var(--blue)' : line.color;
            const can = pick === 'from' ? i < stops.length - 1 : pick === 'to' ? i > fromIdx : false;
            return (
              <div key={s.id} className={`tl-item${pick ? (can ? ' pickable' : ' dim') : ''}`} role={can ? 'button' : undefined} tabIndex={can ? 0 : undefined}
                onClick={can ? () => tapStop(s.id, i) : undefined} onKeyDown={can ? (e) => e.key === 'Enter' && tapStop(s.id, i) : undefined}>
                <div className="tl-rail">
                  <div className="rail" style={{ height: 8, background: i === 0 ? 'transparent' : line.color }} />
                  <div className="node" style={{ borderColor: color }} />
                  <div className="rail" style={{ flex: 1, background: i === stops.length - 1 ? 'transparent' : line.color }} />
                </div>
                <div className="tl-body">
                  <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
                    <div className="grow" style={{ fontSize: 15, fontWeight: me ? 700 : 500 }}>{s.name}</div>
                    <div className="small" style={{ fontSize: 13 }}>{s.etaSec != null ? fmtMin(s.etaSec) : i === stops.length - 1 ? 'terminus' : '—'}</div>
                  </div>
                  {me && <span className="pill" style={{ background: 'var(--blue-soft)', color: 'var(--blue-text)' }}>{pick ? 'Tu montes ici' : 'Ton arrêt'}</span>}
                  {pick === 'to' && can && <span className="pickhint">Descendre ici ›</span>}
                  {pick === 'from' && can && <span className="pickhint">Monter ici ›</span>}
                  {!pick && wakeAlert?.stopId === s.id && <span className="pill" style={{ background: 'var(--accent-soft)', color: 'var(--ink)' }}>⏰ Réveil activé</span>}
                  {ctrlAt.has(stationOf(s.id)) && <span className="pill" style={{ background: 'var(--slate)', color: '#fff' }}>Contrôle signalé</span>}
                  {s.buses.map((b) => (
                    <div key={b.id} className="busrow">
                      <LineBadge line={line} size="sm" />
                      <span className="grow">{b.estimated ? 'Position estimée' : `En direct · ${b.riders} passager${b.riders > 1 ? 's' : ''}`}{b.occupancy ? ` · ${b.occupancy === 'plein' ? 'plein' : 'places libres'}` : ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {pick ? (
        <div className="col" style={{ padding: '10px 16px 12px', gap: 8, borderTop: '1px solid var(--line)', background: 'var(--card)' }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{pick === 'from' ? 'Touche l\'arrêt où tu montes' : 'Touche l\'arrêt où tu descends'}</div>
          {pick === 'to' && (
            <div className="small">
              Tu montes à <strong style={{ color: 'var(--ink)' }}>{network.stopsById.get(from)?.name}</strong> ·{' '}
              <button type="button" className="linkbtn" onClick={() => setPick('from')}>changer</button>
            </div>
          )}
          <button className="btn ghost" onClick={() => { setPick(null); setFrom(null); }}>Annuler</button>
        </div>
      ) : (
        <div className="row" style={{ padding: '10px 16px 12px', gap: 10 }}>
          {inThisBus
            ? <Link to="/trajet" className="btn grow">Tu es dans le {line.id} · voir</Link>
            : <button className="btn grow" disabled={Boolean(line.suspended)} onClick={choose}>Choisir ce trajet</button>}
          <Link to="/signaler" className="btn ghost">Signaler</Link>
        </div>
      )}
    </div>
  );
}
