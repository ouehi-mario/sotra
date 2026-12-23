import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import PlaceInput from '../components/PlaceInput.jsx';
import { Header, Icon, LineBadge, LiveDot, PositionNote } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { distance, fmtFare, fmtMin } from '../lib/geo.js';
import { canBoard } from '../lib/board.js';
import { altList, refName } from '../lib/places.js';
import { addRecent } from '../lib/recent.js';
import { nextTime, tomorrowAt, whenLabel } from '../lib/when.js';
import { around, makePlan, prevStopOf, samePlan, shareTrip } from '../lib/plan.js';
import { useApp } from '../lib/store.jsx';

export default function Itineraire() {
  const { network, location, vehicles, favorites, saveFavorites, busAlert, setBusAlert, wakeAlert, setWakeAlert, setToast, plan, setPlan } = useApp();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const nearest = useMemo(() => (location ? network.stations.reduce((b, s) => (!b || distance(location, s) < distance(location, b) ? s : b), null)?.id : ''), [location, network]);
  // départ : celui demandé, sinon l'arrêt le plus proche (un champ vidé reste vide)
  const from = params.has('from') ? params.get('from') : nearest;
  const to = params.get('to') || '';
  // « Partir à » : vide = maintenant ; sinon l'heure voulue (horaires prévus, pas de bus en direct)
  const at = Number(params.get('at')) > Date.now() ? Number(params.get('at')) : null;
  const [pickTime, setPickTime] = useState(false);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [favSaved, setFavSaved] = useState(false);

  useEffect(() => {
    // départ ou arrivée changé : les anciens résultats disparaissent tout de suite
    setResult(null);
    setError('');
    setFavSaved(false);
    if (!from || !to || from === to) return undefined;
    let alive = true;
    setLoading(true);
    const load = () => api.itinerary(from, to, at)
      .then((r) => { if (!alive) return; setResult(r); setError(''); if (r.options.length) addRecent(from, to); })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    load();
    const t = setInterval(load, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [from, to, at]);

  const set = (patch) => {
    const next = { from, to, ...(at ? { at: String(at) } : {}), ...patch };
    if (!next.at) delete next.at;
    setParams(next, { replace: true });
  };
  const later = Boolean(result?.at);
  const WHEN = [
    { label: 'Maintenant', at: '' },
    { label: 'Dans 1 h', at: String(Date.now() + 3600_000) },
    { label: 'Demain 6 h', at: String(tomorrowAt(6)) },
    { label: 'Demain 7 h', at: String(tomorrowAt(7)) }
  ];
  const whenOn = (w) => (w.at ? Boolean(at) && Math.abs(Number(w.at) - at) < 5 * 60_000 : !at);
  const otherTime = Boolean(at) && !WHEN.some((w) => w.at && whenOn(w));

  // Choisir un trajet (alerte, réveil, je monte) : il est gardé dans « Mon trajet », avec ses arrêts,
  // pour y revenir d'un geste quand le bus arrive (sans refaire la recherche).
  const keep = (o) => {
    if (samePlan(plan, o)) return false;
    setPlan(makePlan(result, o));
    return true;
  };
  const kept = " Retrouve ce trajet dans « Mon trajet » sur l'accueil.";

  // réveil : vibre à l'arrêt d'avant la descente (et au plus tard à 400 m de l'arrêt)
  const lastLeg = (o) => o.legs[o.legs.length - 1];
  const wakeOn = (o) => wakeAlert?.stopId === lastLeg(o).to;
  const toggleWake = (o) => {
    const l = lastLeg(o);
    if (wakeOn(o)) return setWakeAlert(null);
    setWakeAlert({ stopId: l.to, prevStopId: prevStopOf(network, l), lineId: l.lineId, at: Date.now() });
    const isNew = keep(o);
    setToast({ title: 'Réveil activé', body: `Ton téléphone vibrera un arrêt avant ${name(l.to)}.${isNew ? kept : ''}`, to: '/mon-trajet' });
  };
  const alertMe = (o) => {
    const first = o.legs[0];
    setBusAlert({ lineId: first.lineId, dir: first.dir, stopId: first.from, at: Date.now() });
    const isNew = keep(o);
    setToast({ title: 'Alerte activée', body: `Je te préviens quand le ${first.lineId} arrive à ${name(first.from)}.${isNew ? kept : ''}`, to: '/mon-trajet' });
  };
  const board = (o) => {
    const first = o.legs[0];
    keep(o);
    navigate(`/trajet?line=${first.lineId}&dir=${first.dir}&dest=${first.to}`);
  };

  // partage WhatsApp : « Je prends le 43, j'arrive vers 8 h 10 » + lien vers ce trajet sur la carte
  const share = (o) => shareTrip(network, o, refName(network, to), later);
  const name = (id) => network.stopsById.get(id)?.name;
  const isFav = favorites.some((f) => f.from === from && f.to === to);
  const addFav = (label) => saveFavorites([...favorites, { id: `f${Date.now()}`, label: label.trim().slice(0, 30) || 'Mon trajet', from, to }]).then(() => { setFavSaved(true); setToast({ title: 'Favori enregistré', body: `${label.trim() || 'Mon trajet'} : le prochain bus s'affiche sur l'accueil.` }); }).catch((e) => setError(e.message));

  return (
    <div className="screen">
      <Header title="Itinéraire" back />
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 4 }}>
          <div className="card col" style={{ gap: 10 }}>
            <PlaceInput id="it-from" label="Je suis à" value={from} onChange={(v) => set({ from: v })} myPosition hint={from && from === nearest ? <PositionNote /> : null} />
            <button className="btn sm ghost" style={{ alignSelf: 'center' }} onClick={() => set({ from: to, to: from })} disabled={!from && !to}>⇅ Inverser</button>
            <PlaceInput id="it-to" label="Je vais à" value={to} onChange={(v) => set({ to: v })} />
            <div className="label" style={{ marginTop: 2 }}>Partir</div>
            <div className="quickchips wrap" role="radiogroup" aria-label="Heure de départ">
              {WHEN.map((w) => (
                <button key={w.label} type="button" role="radio" aria-checked={whenOn(w)} className={`quickchip ${whenOn(w) ? 'on' : ''}`} onClick={() => { setPickTime(false); set({ at: w.at }); }}>{w.label}</button>
              ))}
              <button type="button" role="radio" aria-checked={otherTime} className={`quickchip ${otherTime ? 'on' : ''}`} onClick={() => setPickTime(true)}>
                {otherTime ? whenLabel(at) : 'Autre heure…'}
              </button>
            </div>
            {pickTime && (
              <label className="field" htmlFor="it-time">Heure de départ
                <input id="it-time" type="time" className="input" onChange={(e) => { const [h, m] = e.target.value.split(':').map(Number); if (Number.isFinite(h)) set({ at: String(nextTime(h, m || 0)) }); }} />
              </label>
            )}
          </div>
          {later && <div className="banner info">Départ {whenLabel(result.at)} : heures de passage prévues d'après la fréquence des lignes (estimées, pas en direct).</div>}

          {error && <div className="banner warn">{error}</div>}
          {loading && !result && <div className="card empty">Je cherche ton bus…</div>}
          {!from && !to && <div className="card empty">Choisis un départ et une arrivée : une commune, un quartier ou un arrêt.</div>}
          {result && result.options.length === 0 && <div className="card empty">Aucun trajet trouvé de {result.fromName} à {result.toName}, même avec des correspondances.</div>}

          {/* un seul geste : le favori prend le nom du trajet (modifiable ensuite depuis l'accueil) */}
          {result?.options.length > 0 && (isFav || favSaved) && <div className="small" style={{ color: 'var(--green)', fontWeight: 600 }}>★ Dans tes favoris : le prochain bus s'affiche sur l'accueil.</div>}
          {result?.options.length > 0 && !isFav && !favSaved && (
            <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => addFav(`${refName(network, from)} → ${refName(network, to)}`)}>
              ☆ Ajouter aux favoris
            </button>
          )}
          {result?.options.map((o, i) => {
            const nb = o.nextBus;
            const first = o.legs[0];
            return (
              <div key={i} className="card col" style={{ gap: 12 }}>
                <div className="row">
                  <div className="row grow" style={{ gap: 6 }}>
                    {samePlan(plan, o) ? <Link to="/mon-trajet" className="tag" style={{ background: 'var(--inverse)', color: '#fff' }}>✓ Mon trajet</Link> : i === 0 && <span className="tag">Conseillé</span>}
                    {o.legs.map((l, k) => (
                      <span key={k} className="row" style={{ gap: 6 }}>
                        {k > 0 && <Icon name="walk" size={16} style={{ color: 'var(--muted)' }} />}
                        <LineBadge id={l.lineId} size="md" />
                        {l.alt?.length > 0 && <span className="small">ou {l.alt.slice(0, 3).join(', ')}{l.alt.length > 3 ? '…' : ''}</span>}
                      </span>
                    ))}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="big" style={{ fontSize: 20 }}>{fmtMin(o.rideSec)}</div>
                    {o.fare ? <div className="small">{o.legs.length > 1 ? 'Total ' : ''}{fmtFare(o.fare)}</div> : null}
                  </div>
                </div>
                {o.legs.map((l, k) => (
                  <div key={k} className="small" style={{ fontSize: 13 }}>
                    {k > 0 && <strong>Correspondance à {name(l.from)} · </strong>}
                    {l.walkM ? `À pied ${l.walkM} m jusqu'à l'arrêt · ` : ''}
                    Ligne {l.lineId}{l.alt?.length ? <> (ou {altList(l.alt)})</> : ''} vers {l.direction} : de <strong style={{ color: 'var(--ink)' }}>{name(l.from)}</strong> à <strong style={{ color: 'var(--ink)' }}>{name(l.to)}</strong> ({l.stops} arrêt{l.stops > 1 ? 's' : ''}){network.linesById.get(l.lineId)?.fare ? <> · <strong style={{ color: 'var(--ink)' }}>{fmtFare(network.linesById.get(l.lineId).fare)}</strong></> : ''}
                  </div>
                ))}
                {o.walkEndM && <div className="small" style={{ fontSize: 13 }}>Puis {o.walkEndM} m à pied jusqu'à l'arrivée</div>}
                <div className="row" style={{ padding: 10, borderRadius: 12, background: 'var(--accent-soft)' }}>
                  <LiveDot live={nb && !nb.estimated} />
                  <span className="grow" style={{ fontSize: 14 }}>
                    {nb?.atTime ? <>Le {first.lineId} passe à {name(first.from)} <strong>{around(nb.atTime)}</strong> (horaire prévu)</> : nb ? <>Le {first.lineId} {nb.stopsAway && !nb.scheduled ? `est à ${nb.stopsAway} arrêt${nb.stopsAway > 1 ? 's' : ''}, il ` : ''}arrive dans <strong>{fmtMin(nb.etaSec)}</strong> {nb.estimated ? '(estimé)' : `(en direct, ${nb.riders} passager${nb.riders > 1 ? 's' : ''})`}</> : 'Aucun bus repéré pour le moment'}
                  </span>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <Link to={`/?line=${first.lineId}&stop=${first.from}`} className="btn ghost grow">Sur la carte</Link>
                  {later ? null : canBoard(location, { bus: nb && vehicles.find((v) => v.id === nb.vehicleId), stop: network.stopsById.get(first.from), etaSec: nb?.etaSec }).ok
                    ? <button className="btn grow" onClick={() => board(o)}>Je monte</button>
                    : busAlert?.lineId === first.lineId && busAlert.dir === first.dir && busAlert.stopId === first.from
                      ? <button className="btn grow ghost" onClick={() => setBusAlert(null)}>🔔 Alerte activée · annuler</button>
                      : <button className="btn grow" onClick={() => alertMe(o)}>Préviens-moi</button>}
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <button className={`btn sm grow ${wakeOn(o) ? '' : 'ghost'}`} onClick={() => toggleWake(o)}>
                    {wakeOn(o) ? '⏰ Réveil activé · annuler' : '⏰ Réveil avant mon arrêt'}
                  </button>
                  <button className="btn sm ghost" onClick={() => share(o)} aria-label="Partager ce trajet sur WhatsApp">Partager</button>
                </div>
                {!later && <Link to={`/dans-le-bus?ligne=${encodeURIComponent(first.lineId)}`} className="dlb-inline"><Icon name="bus" size={16} /> Je suis déjà dans le {first.lineId} ›</Link>}
              </div>
            );
          })}

        </div>
      </div>
    </div>
  );
}
