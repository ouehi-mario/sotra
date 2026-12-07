import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Header, LineBadge, LiveDot } from '../components/ui.jsx';
import { canBoard } from '../lib/board.js';
import { fmtFare, fmtMin } from '../lib/geo.js';
import { altList } from '../lib/places.js';
import { around, legStops, prevStopOf, shareTrip, tripPath, useNextBus } from '../lib/plan.js';
import { useApp } from '../lib/store.jsx';
import BusTrack from '../components/BusTrack.jsx';
import { whenLabel } from '../lib/when.js';

/**
 * « Mon trajet » : l'itinéraire choisi, gardé avec ses arrêts et ses alertes. Quand l'alerte « ton bus arrive »
 * sonne, on arrive ici : « Je monte » est déjà là, sans refaire la recherche.
 */
export default function MonTrajet() {
  const { network, plan, setPlan, busAlert, setBusAlert, wakeAlert, setWakeAlert, setToast } = useApp();
  const navigate = useNavigate();
  const name = (id) => network.stopsById.get(id)?.name || id;

  if (!plan) {
    return (
      <div className="screen">
        <Header title="Mon trajet" back />
        <div className="pad">
          <div className="card empty">
            Aucun trajet choisi pour le moment. Cherche un itinéraire, puis touche « Préviens-moi », « Réveil » ou « Je monte » : le trajet sera gardé ici, avec ses arrêts.
          </div>
          <Link to="/itineraire" className="btn block">Chercher un itinéraire</Link>
        </div>
      </div>
    );
  }

  const later = Boolean(plan.at && plan.at - Date.now() > 10 * 60_000);
  const last = plan.legs[plan.legs.length - 1];
  const wakeOn = wakeAlert?.stopId === last.to;
  const toggleWake = () => {
    if (wakeOn) return setWakeAlert(null);
    setWakeAlert({ stopId: last.to, prevStopId: prevStopOf(network, last), lineId: last.lineId, at: Date.now() });
    setToast({ title: 'Réveil activé', body: `Ton téléphone vibrera un arrêt avant ${name(last.to)}.` });
  };
  const finish = () => {
    // les alertes de ce trajet partent avec lui
    if (busAlert && plan.legs.some((l) => l.lineId === busAlert.lineId && l.from === busAlert.stopId)) setBusAlert(null);
    if (wakeOn) setWakeAlert(null);
    setPlan(null);
    navigate('/', { replace: true });
  };

  return (
    <div className="screen">
      <Header title="Mon trajet" back />
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 4, gap: 12 }}>
          <div>
            <div style={{ font: "700 20px 'Space Grotesk', sans-serif" }}>{plan.fromName} → {plan.toName}</div>
            <div className="small">
              {later ? `Départ ${whenLabel(plan.at)} · ` : ''}environ {fmtMin(plan.rideSec)} de bus{plan.fare ? ` · ${fmtFare(plan.fare)}` : ''}
            </div>
          </div>

          {plan.legs.map((l, k) => (
            <LegCard key={k} leg={l} k={k} total={plan.legs.length} later={later} planned={k === 0 ? plan.nextBus : null} />
          ))}
          {plan.walkEndM && <div className="small">Puis {plan.walkEndM} m à pied jusqu'à l'arrivée.</div>}

          <div className="row" style={{ gap: 8 }}>
            <button className={`btn grow ${wakeOn ? '' : 'ghost'}`} onClick={toggleWake}>
              {wakeOn ? '⏰ Réveil activé · annuler' : `⏰ Réveil avant ${name(last.to)}`}
            </button>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Link to={tripPath(plan)} className="btn ghost grow">Sur la carte</Link>
            <button className="btn ghost grow" onClick={() => shareTrip(network, plan, plan.toName, later)}>Partager</button>
          </div>
          <button className="btn sm ghost" style={{ alignSelf: 'center', color: 'var(--muted)' }} onClick={finish}>Terminer ce trajet</button>
        </div>
      </div>
    </div>
  );
}

/** Un bus du trajet : son prochain passage, « Je monte » ou « Préviens-moi », et ses arrêts. */
function LegCard({ leg: l, k, total, later, planned }) {
  const { network, location, vehicles, trip, busAlert, setBusAlert, setToast } = useApp();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const bus = useNextBus(l.from, l.lineId, l.dir, !later);
  const name = (id) => network.stopsById.get(id)?.name || id;
  const stops = legStops(network, l);
  const middle = stops.slice(1, -1);
  const inBus = trip && trip.lineId === l.lineId && trip.dir === l.dir;
  const board = !later && canBoard(location, { bus: bus && vehicles.find((v) => v.id === bus.vehicleId), stop: network.stopsById.get(l.from), etaSec: bus?.etaSec });
  const alertOn = busAlert && busAlert.lineId === l.lineId && busAlert.dir === l.dir && busAlert.stopId === l.from;
  const line = network.linesById.get(l.lineId);
  // où est le bus attendu : les arrêts entre lui et mon arrêt (les 5 derniers au plus)
  const veh = bus && vehicles.find((v) => v.id === bus.vehicleId);
  const g = network.geoms.get(`${l.lineId}:${l.dir}`);
  const approach = (() => {
    if (!veh || !g || inBus) return null;
    const fromIdx = g.stopIds.indexOf(l.from);
    if (fromIdx < 0) return null;
    const all = g.stopIds.map((id, i) => ({ id, i, prog: g.stopProgress[i] }));
    const behind = all.filter((s) => s.i <= fromIdx && s.prog >= veh.progress - 30);
    const prev = all.filter((s) => s.prog < veh.progress - 30).pop();
    const list = [...(prev ? [prev] : []), ...behind];
    const shown = list.length > 6 ? [...list.slice(0, 2), { gap: list.length - 5, id: 'gap', prog: list[2].prog }, ...list.slice(-3)] : list;
    return { busProg: veh.progress, stops: shown };
  })();
  const alertMe = () => {
    setBusAlert({ lineId: l.lineId, dir: l.dir, stopId: l.from, at: Date.now() });
    setToast({ title: 'Alerte activée', body: `Je te préviens quand le ${l.lineId} arrive à ${name(l.from)}.` });
  };

  return (
    <div className="card col" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8 }}>
        {total > 1 && <span className="tag">{k === 0 ? '1er bus' : `${k + 1}e bus`}</span>}
        <LineBadge id={l.lineId} size="md" />
        <div className="grow small" style={{ fontSize: 13 }}>vers {l.direction}{l.alt?.length ? ` · ou ${altList(l.alt)}` : ''}</div>
      </div>
      {l.walkM ? <div className="small">D'abord {l.walkM} m à pied jusqu'à {name(l.from)}.</div> : null}

      <div className="row" style={{ padding: 10, borderRadius: 12, background: 'var(--accent-soft)' }}>
        <LiveDot live={Boolean(bus && !bus.estimated)} />
        <span className="grow" style={{ fontSize: 14 }}>
          {later
            ? (planned?.atTime ? <>Le {l.lineId} passe à {name(l.from)} <strong>{around(planned.atTime)}</strong> (horaire prévu)</> : 'Horaires prévus : regarde à nouveau au moment de partir.')
            : bus === undefined ? 'Je cherche le prochain bus…'
              : bus ? <>Le {l.lineId} {bus.stopsAway && !bus.scheduled ? `est à ${bus.stopsAway} arrêt${bus.stopsAway > 1 ? 's' : ''}, il ` : ''}arrive à {name(l.from)} dans <strong>{fmtMin(bus.etaSec)}</strong> {bus.estimated ? '(estimé)' : '(en direct)'}</>
                : `Aucun ${l.lineId} repéré pour le moment.`}
        </span>
      </div>

      {!later && approach && (
        <div className="col" style={{ gap: 6 }}>
          <div className="label">Le {l.lineId} arrive</div>
          <BusTrack network={network} color={line?.color || 'var(--ink)'} busProg={approach.busProg} stops={approach.stops} allProgs={g.stopProgress}
            strong={(s) => s.id === l.from} label={(s) => (s.id === l.from ? 'tu montes ici' : null)}
            right={(s) => (s.id === l.from && bus ? (bus.atStop ? 'il est là' : fmtMin(bus.etaSec)) : null)} />
        </div>
      )}

      {!later && (inBus
        ? <Link to="/trajet" className="btn block">Tu es dans le {l.lineId} · voir le trajet</Link>
        : board.ok
          ? <button className="btn block" onClick={() => navigate(`/trajet?line=${l.lineId}&dir=${l.dir}&dest=${l.to}`)}>Je monte dans le {l.lineId}</button>
          : alertOn
            ? <button className="btn block ghost" onClick={() => setBusAlert(null)}>🔔 Alerte activée · annuler</button>
            : <button className="btn block" onClick={alertMe}>Préviens-moi quand le {l.lineId} arrive</button>)}

      {/* les arrêts : où monter, ceux qu'on passe, où descendre */}
      <ol className="stoplist" aria-label={`Arrêts du ${l.lineId}`}>
        <li className="on"><span className="dot" /> <strong>{name(l.from)}</strong> <span className="small">· monte ici</span></li>
        {middle.length > 0 && (open || middle.length <= 4
          ? middle.map((id) => <li key={id}><span className="dot" /> {name(id)}</li>)
          : <li><button type="button" className="linkbtn" onClick={() => setOpen(true)}>{middle.length} arrêts</button></li>)}
        <li className="on"><span className="dot" /> <strong>{name(l.to)}</strong> <span className="small">· {k < total - 1 ? 'change ici' : 'descends ici'}</span></li>
      </ol>
    </div>
  );
}
