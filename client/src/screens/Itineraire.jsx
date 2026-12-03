import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Header, Icon, LineBadge, LiveDot } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { distance, fmtFare, fmtMin } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';
import { StopSelect } from './FavoriteEditor.jsx';

export default function Itineraire() {
  const { network, location, favorites, saveFavorites } = useApp();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const nearest = useMemo(() => (location ? [...network.stops].sort((a, b) => distance(location, a) - distance(location, b))[0].id : ''), [location, network]);
  const from = params.get('from') || nearest;
  const to = params.get('to') || '';
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!from || !to || from === to) return setResult(null);
    let alive = true;
    const load = () => api.itinerary(from, to).then((r) => alive && (setResult(r), setError(''))).catch((e) => alive && setError(e.message));
    load();
    const t = setInterval(load, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [from, to]);

  const set = (patch) => setParams({ from, to, ...patch });
  const name = (id) => network.stopsById.get(id)?.name;
  const isFav = favorites.some((f) => f.from === from && f.to === to);

  return (
    <div className="screen">
      <Header title="Itinéraire" back />
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 4 }}>
          <div className="card col" style={{ gap: 10 }}>
            <StopSelect id="it-from" label="Départ" value={from} onChange={(v) => set({ from: v })} />
            <button className="btn sm ghost" style={{ alignSelf: 'center' }} onClick={() => set({ from: to, to: from })}>⇅ Inverser</button>
            <StopSelect id="it-to" label="Arrivée" value={to} onChange={(v) => set({ to: v })} />
          </div>

          {error && <div className="banner warn">{error}</div>}
          {result && result.options.length === 0 && <div className="card empty">Aucun trajet trouvé entre ces deux arrêts, même avec des correspondances.</div>}

          {result?.options.map((o, i) => {
            const nb = o.nextBus;
            const first = o.legs[0];
            return (
              <div key={i} className="card col" style={{ gap: 12 }}>
                <div className="row">
                  <div className="row grow" style={{ gap: 6 }}>
                    {o.legs.map((l, k) => (
                      <span key={k} className="row" style={{ gap: 6 }}>
                        {k > 0 && <Icon name="walk" size={16} color="#5E6166" />}
                        <LineBadge id={l.lineId} size="md" />
                      </span>
                    ))}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="big" style={{ fontSize: 20 }}>{fmtMin(o.rideSec)}</div>
                    <div className="small">{fmtFare(o.fare)}</div>
                  </div>
                </div>
                {o.legs.map((l, k) => (
                  <div key={k} className="small" style={{ fontSize: 13 }}>
                    {k > 0 && <strong>Correspondance à {name(l.from)} · </strong>}
                    {l.walkM ? `À pied ${l.walkM} m jusqu'à l'arrêt · ` : ''}
                    Ligne {l.lineId} vers {l.direction} : de <strong style={{ color: 'var(--ink)' }}>{name(l.from)}</strong> à <strong style={{ color: 'var(--ink)' }}>{name(l.to)}</strong> ({l.stops} arrêts)
                  </div>
                ))}
                {o.walkEndM && <div className="small" style={{ fontSize: 13 }}>Puis {o.walkEndM} m à pied jusqu'à l'arrivée</div>}
                <div className="row" style={{ padding: 10, borderRadius: 12, background: 'var(--accent-soft)' }}>
                  <LiveDot live={nb && !nb.estimated} />
                  <span className="grow" style={{ fontSize: 14 }}>
                    {nb ? <>Prochain {first.lineId} dans <strong>{fmtMin(nb.etaSec)}</strong> {nb.estimated ? '(estimé)' : `(en direct, ${nb.riders} passager${nb.riders > 1 ? 's' : ''})`}</> : 'Aucun bus repéré pour le moment'}
                  </span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <Link to={`/carte?line=${first.lineId}&stop=${first.from}`} className="btn ghost grow">Sur la carte</Link>
                  <button className="btn grow" onClick={() => navigate(`/trajet?line=${first.lineId}&dir=${first.dir}&dest=${first.to}`)}>Je monte</button>
                </div>
              </div>
            );
          })}

          {result?.options.length > 0 && !isFav && (
            <button className="btn ghost" onClick={() => saveFavorites([...favorites, { id: `f${Date.now()}`, label: `${name(from)} → ${name(to)}`.slice(0, 30), from, to }])}>
              ☆ Ajouter ce trajet aux favoris
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
