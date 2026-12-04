import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import PlaceInput from '../components/PlaceInput.jsx';
import { Header, Icon, LineBadge, LiveDot, PositionNote } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { distance, fmtFare, fmtMin } from '../lib/geo.js';
import { refName } from '../lib/places.js';
import { useApp } from '../lib/store.jsx';

export default function Itineraire() {
  const { network, location, favorites, saveFavorites, busAlert, setBusAlert, setToast } = useApp();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const nearest = useMemo(() => (location ? network.stations.reduce((b, s) => (!b || distance(location, s) < distance(location, b) ? s : b), null)?.id : ''), [location, network]);
  // départ : celui demandé, sinon l'arrêt le plus proche (un champ vidé reste vide)
  const from = params.has('from') ? params.get('from') : nearest;
  const to = params.get('to') || '';
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [favLabel, setFavLabel] = useState('Maison → Travail');
  const [favSaved, setFavSaved] = useState(false);

  useEffect(() => {
    // départ ou arrivée changé : les anciens résultats disparaissent tout de suite
    setResult(null);
    setError('');
    setFavSaved(false);
    if (!from || !to || from === to) return undefined;
    let alive = true;
    setLoading(true);
    const load = () => api.itinerary(from, to)
      .then((r) => alive && (setResult(r), setError('')))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    load();
    const t = setInterval(load, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [from, to]);

  const set = (patch) => setParams({ from, to, ...patch }, { replace: true });
  const name = (id) => network.stopsById.get(id)?.name;
  const isFav = favorites.some((f) => f.from === from && f.to === to);
  const addFav = (label) => saveFavorites([...favorites, { id: `f${Date.now()}`, label: label.trim().slice(0, 30) || 'Mon trajet', from, to }]).then(() => setFavSaved(true)).catch(() => {});

  return (
    <div className="screen">
      <Header title="Itinéraire" back />
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 4 }}>
          <div className="card col" style={{ gap: 10 }}>
            <PlaceInput id="it-from" label="Je suis à" value={from} onChange={(v) => set({ from: v })} myPosition hint={from && from === nearest ? <PositionNote /> : null} />
            <button className="btn sm ghost" style={{ alignSelf: 'center' }} onClick={() => set({ from: to, to: from })} disabled={!from && !to}>⇅ Inverser</button>
            <PlaceInput id="it-to" label="Je vais à" value={to} onChange={(v) => set({ to: v })} />
          </div>

          {error && <div className="banner warn">{error}</div>}
          {loading && !result && <div className="card empty">Je cherche ton bus…</div>}
          {!from && !to && <div className="card empty">Choisis un départ et une arrivée : une commune, un quartier ou un arrêt.</div>}
          {result && result.options.length === 0 && <div className="card empty">Aucun trajet trouvé de {result.fromName} à {result.toName}, même avec des correspondances.</div>}

          {result?.options.map((o, i) => {
            const nb = o.nextBus;
            const first = o.legs[0];
            return (
              <div key={i} className="card col" style={{ gap: 12 }}>
                <div className="row">
                  <div className="row grow" style={{ gap: 6 }}>
                    {i === 0 && <span className="tag">Conseillé</span>}
                    {o.legs.map((l, k) => (
                      <span key={k} className="row" style={{ gap: 6 }}>
                        {k > 0 && <Icon name="walk" size={16} color="#5E6166" />}
                        <LineBadge id={l.lineId} size="md" />
                      </span>
                    ))}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="big" style={{ fontSize: 20 }}>{fmtMin(o.rideSec)}</div>
                    {o.fare ? <div className="small">{fmtFare(o.fare)}</div> : null}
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
                    {nb ? <>Le {first.lineId} {nb.stopsAway && !nb.scheduled ? `est à ${nb.stopsAway} arrêt${nb.stopsAway > 1 ? 's' : ''}, il ` : ''}arrive dans <strong>{fmtMin(nb.etaSec)}</strong> {nb.estimated ? '(estimé)' : `(en direct, ${nb.riders} passager${nb.riders > 1 ? 's' : ''})`}</> : 'Aucun bus repéré pour le moment'}
                  </span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <Link to={`/carte?line=${first.lineId}&stop=${first.from}`} className="btn ghost grow">Sur la carte</Link>
                  {!nb || nb.etaSec <= 120
                    ? <button className="btn grow" onClick={() => navigate(`/trajet?line=${first.lineId}&dir=${first.dir}&dest=${first.to}`)}>Je monte</button>
                    : busAlert?.lineId === first.lineId && busAlert.dir === first.dir && busAlert.stopId === first.from
                      ? <button className="btn grow ghost" onClick={() => setBusAlert(null)}>🔔 Alerte activée · annuler</button>
                      : <button className="btn grow" onClick={() => { setBusAlert({ lineId: first.lineId, dir: first.dir, stopId: first.from, at: Date.now() }); setToast({ title: 'Alerte activée', body: `Je te préviens quand le ${first.lineId} arrive à ${name(first.from)}.` }); }}>Préviens-moi</button>}
                </div>
              </div>
            );
          })}

          {/* première recherche : on propose d'en faire le trajet habituel */}
          {result?.options.length > 0 && !isFav && !favSaved && favorites.length === 0 && (
            <div className="card col" style={{ gap: 10, border: '2px solid var(--accent)' }}>
              <div style={{ fontWeight: 600 }}>C'est ton trajet de tous les jours ?</div>
              <div className="small">Enregistre-le : l'accueil t'affichera le prochain bus sans rien taper.</div>
              <label className="sr" htmlFor="fav-name">Nom du favori</label>
              <input id="fav-name" className="input" value={favLabel} maxLength={30} onChange={(e) => setFavLabel(e.target.value)} />
              <button className="btn" onClick={() => addFav(favLabel)}>☆ Enregistrer en favori</button>
            </div>
          )}
          {result?.options.length > 0 && !isFav && !favSaved && favorites.length > 0 && (
            <button className="btn ghost" onClick={() => addFav(`${refName(network, from)} → ${refName(network, to)}`)}>☆ Ajouter ce trajet aux favoris</button>
          )}
          {favSaved && <div className="banner info">Enregistré : ton prochain bus s'affiche sur l'accueil.</div>}
        </div>
      </div>
    </div>
  );
}
