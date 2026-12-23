import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Header, Icon, LineBadge, REPORT_ICONS, REPORT_TINTS, Toggle } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { atPlace, canBoard } from '../lib/board.js';
import { ago, clock, distance, fmtMin } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';
import BusTrack from '../components/BusTrack.jsx';

export default function Trajet() {
  const { trip } = useApp();
  return trip ? <TripLive /> : <TripSetup />;
}

/** Avant de monter : choisir la ligne, le sens et l'arrêt de descente. */
function TripSetup() {
  const { network, location, startTrip, settings, vehicles } = useApp();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [lineId, setLineId] = useState(network.linesById.has(params.get('line')) ? params.get('line') : network.lines[0].id);
  const [dirState, setDir] = useState(Number(params.get('dir')) === 1 ? 1 : 0);
  const [lineText, setLineText] = useState(lineId);
  const typeLine = (v) => {
    setLineText(v);
    const k = v.trim().toUpperCase();
    const m = network.linesById.get(v.trim()) || network.lines.find((l) => l.id.toUpperCase() === k);
    if (m) setLineId(m.id);
  };
  const lineUnknown = lineText.trim() && !network.lines.some((l) => l.id.toUpperCase() === lineText.trim().toUpperCase());
  const line = network.linesById.get(lineId);
  const dir = line.directions[dirState] ? dirState : 0;
  const g = network.geoms.get(`${lineId}:${dir}`);
  const startIdx = useMemo(() => {
    if (!location) return 0;
    let best = 0;
    g.stopIds.forEach((id, i) => { if (distance(location, network.stopsById.get(id)) < distance(location, network.stopsById.get(g.stopIds[best]))) best = i; });
    return best;
  }, [g, location, network]);
  const options = g.stopIds.slice(startIdx + 1);
  const askedDest = params.get('dest');
  const askedOnLine = askedDest && options.find((id) => id === askedDest || network.stopsById.get(id)?.station === network.stopsById.get(askedDest)?.station);
  const [dest, setDest] = useState(askedOnLine || options[options.length - 1] || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const destValue = options.includes(dest) ? dest : options[options.length - 1];

  // Le bus est-il là ? Prochain passage de cette ligne à mon arrêt (mis à jour toutes les 10 s)
  const boardStop = network.stopsById.get(g.stopIds[startIdx]);
  const [eta, setEta] = useState(null);
  useEffect(() => {
    let alive = true;
    setEta(null);
    const load = () => api.arrivals(boardStop.id, lineId)
      .then((arr) => alive && setEta(arr.find((a) => a.lineId === lineId && a.dir === dir) || null))
      .catch(() => {});
    load();
    const t = setInterval(load, 10_000);
    return () => { alive = false; clearInterval(t); };
  }, [boardStop.id, lineId, dir]);
  const nearestBus = useMemo(() => (location
    ? vehicles.filter((v) => v.lineId === lineId && v.dir === dir).sort((a, b) => distance(location, a) - distance(location, b))[0]
    : null), [vehicles, location, lineId, dir]);
  const board = canBoard(location, { bus: nearestBus || (eta && vehicles.find((v) => v.id === eta.vehicleId)), stop: boardStop, etaSec: eta?.etaSec });
  // les bus estimés ne sont qu'une approximation : à l'arrêt, on peut dire que le bus est là quand même
  const [forced, setForced] = useState(false);
  useEffect(() => setForced(false), [lineId, dir]);
  const canForce = !board.ok && atPlace(location, boardStop);
  const ready = board.ok || forced;

  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await startTrip(lineId, dir, destValue);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen">
      <Header title="Je monte dans un bus" back={() => navigate(-1)} />
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 4 }}>
          <div className="card col" style={{ gap: 12 }}>
            <label className="field" htmlFor="trip-line">Ligne (le numéro affiché sur le bus)
              <input id="trip-line" className="input" list="trip-lines" autoComplete="off" placeholder="Ex. 81" value={lineText}
                onChange={(e) => typeLine(e.target.value)} onFocus={(e) => e.target.select()} />
              <datalist id="trip-lines">
                {network.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </datalist>
              {lineUnknown ? <span className="small" style={{ color: 'var(--danger)' }}>Ligne inconnue : choisis dans la liste</span> : <span className="small">{line.name}</span>}
            </label>
            <div className="field">Sens
              <div className="seg" style={{ gridTemplateColumns: `repeat(${line.directions.length}, 1fr)` }}>
                {line.directions.map((d) => <button key={d.dir} className={d.dir === dir ? 'on' : ''} onClick={() => setDir(d.dir)}>Vers {d.label}</button>)}
              </div>
              <span className="small">Pas sûr ? Ton GPS vérifie le sens pendant le trajet et le corrige tout seul.</span>
            </div>
            <label className="field" htmlFor="dest">Je descends à
              <select id="dest" className="input" value={destValue} onChange={(e) => setDest(e.target.value)}>
                {options.map((id) => <option key={id} value={id}>{network.stopsById.get(id).name}</option>)}
              </select>
            </label>
            <div className="small">Tu montes à : <strong style={{ color: 'var(--ink)' }}>{network.stopsById.get(g.stopIds[startIdx]).name}</strong> (l'arrêt le plus proche de toi)</div>
          </div>

          <div className="banner info">
            <Icon name="shield" size={20} />
            <span>Ta position est partagée <strong>seulement pendant ce trajet</strong>, de façon anonyme. Tu gagnes 2 points par minute.</span>
          </div>
          {settings.locMode === 'demo' && (
            <div className="banner warn"><Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} /><span>Mode démo : le bus avancera tout seul sur la ligne, sans GPS.</span></div>
          )}
          {error && <div className="banner warn">{error}</div>}
          <button className="btn lg block accent" onClick={go} disabled={busy || !destValue || !ready || Boolean(lineUnknown)}>
            {busy ? 'Démarrage…' : ready ? 'Je suis dans le bus, partager' : 'Le bus n\'est pas encore là'}
          </button>
          {!ready && (
            <div className="col" style={{ gap: 6, alignItems: 'center', textAlign: 'center' }}>
              <span className="small">
                {!location ? 'Position inconnue : active la localisation.'
                  : canForce ? <>Le {lineId} arrive à {boardStop.name} {eta ? <>dans <strong>{fmtMin(eta.etaSec)}</strong>{eta.estimated ? ' (estimé)' : ''}</> : 'bientôt'}. Le bouton s'active quand il est là.</>
                    : <>Tu n'es pas près de {boardStop.name} ni d'un bus {lineId}. Va à l'arrêt : le bouton s'active quand le bus arrive.</>}
              </span>
              {canForce && (
                <button className="btn sm ghost" onClick={() => setForced(true)}>Le {lineId} est là mais l'app ne le voit pas ?</button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Pendant le trajet. */
function TripLive() {
  const { trip, tripInfo, tripLive, stillIn, setTripDir, network, reports, endTrip, updateTrip, settings, setToast } = useApp();
  const navigate = useNavigate();
  const [ending, setEnding] = useState(false);
  const line = network.linesById.get(trip.lineId);
  const g = network.geoms.get(`${trip.lineId}:${trip.dir}`);
  const destName = network.stopsById.get(trip.destId)?.name;
  const remaining = tripInfo?.remaining || [];
  const ctrl = reports.find((r) => r.type === 'controleur' && remaining.some((s) => s.id === r.stopId));
  const [allStops, setAllStops] = useState(false);
  // Signalements sur la route : chacun rattaché à l'arrêt à venir le plus proche (à 300 m au plus).
  // « Bus plein / places libres » ne concernent que les bus de cette ligne.
  const reportsAt = useMemo(() => {
    const at = new Map();
    for (const r of reports) {
      if ((r.type === 'plein' || r.type === 'libre') && r.lineId !== line.id) continue;
      let best = null, bestD = 300;
      for (const s of remaining) {
        const st = network.stopsById.get(s.id);
        const d = r.stopId && network.stopsById.get(r.stopId)?.station === st.station ? 0 : distance(r, st);
        if (d < bestD) { best = s.id; bestD = d; }
      }
      if (best) at.set(best, [...(at.get(best) || []), r]);
    }
    return at;
  }, [reports, remaining, network, line.id]);
  const flagged = remaining.filter((s) => reportsAt.has(s.id)).length;
  // le dernier arrêt passé, pour voir le bus entre deux arrêts
  const lastPassed = tripInfo ? g.stopIds.map((id, i) => ({ id, i, prog: g.stopProgress[i] })).filter((s) => s.prog <= tripInfo.progress + 30).pop() : null;
  const speed = tripInfo && tripInfo.etaSec > 0 ? Math.max(1, ((g.stopProgress[tripInfo.destIdx] - tripInfo.progress) / tripInfo.etaSec)) : 5;

  const stop = async () => {
    setEnding(true);
    const out = await endTrip();
    setToast({ title: 'Merci pour ton aide !', body: out?.earned ? `Trajet terminé : +${out.earned} points bonus.` : 'Trajet terminé. Les trajets de plus de 2 minutes rapportent un bonus.' });
    navigate('/', { replace: true });
  };

  return (
    <div className="screen">
      <section style={{ background: 'var(--inverse)', color: '#fff', padding: '14px 20px 22px', borderRadius: '0 0 28px 28px', display: 'flex', flexDirection: 'column', gap: 16, flexShrink: 0 }}>
        <div className="row" style={{ gap: 10 }}>
          <Link to="/" className="iconbtn" aria-label="Réduire" style={{ color: '#fff', marginLeft: -10 }}><Icon name="down" /></Link>
          <div className="grow small light" style={{ fontSize: 13 }}>Trajet en cours</div>
          <div className="row" style={{ gap: 6, height: 30, padding: '0 10px', borderRadius: 15, background: '#1F3D31', color: '#7EE2B8', fontSize: 12, fontWeight: 600 }}>
            <span className="dot" style={{ background: '#34C38F' }} />Tu partages
          </div>
        </div>
        <div className="row">
          <LineBadge line={line} size="lg" />
          <div>
            <div style={{ fontWeight: 600, fontSize: 17 }}>Vers {g.label}</div>
            <div className="small light" style={{ fontSize: 13 }}>Descente à <strong style={{ color: '#fff' }}>{destName}</strong></div>
          </div>
        </div>
        <div className="row" style={{ alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <div className="huge">{tripInfo ? (tripInfo.arrived ? 'Arrivé' : fmtMin(tripInfo.etaSec)) : '…'}</div>
            <div className="small light" style={{ fontSize: 13, marginTop: 4 }}>
              {tripInfo && !tripInfo.arrived ? `Arrivée vers ${clock(Date.now() + tripInfo.etaSec * 1000)} · ${remaining.length} arrêt${remaining.length > 1 ? 's' : ''}` : 'Tu es à ton arrêt'}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="big" style={{ fontSize: 22 }}>{tripInfo?.riders ?? 1}</div>
            <div className="small light">passager{(tripInfo?.riders ?? 1) > 1 ? 's' : ''}<br />partage{(tripInfo?.riders ?? 1) > 1 ? 'nt' : ''}</div>
          </div>
        </div>
        <div className="progress"><div style={{ width: `${Math.round((tripInfo?.ratio || 0) * 100)}%` }} /></div>
      </section>

      <div className="scroll">
        <div className="pad">
          {tripLive?.askStillIn && (
            <div className="card col" role="alert" style={{ gap: 8, border: '2px solid var(--accent)' }}>
              <div style={{ fontWeight: 700, fontSize: 16 }}>Tu es toujours dans le {line.id} ?</div>
              <div className="small">Ta position est loin du trajet du {line.id} depuis plus de 2 minutes.</div>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn grow" onClick={stillIn}>Oui, toujours</button>
                <button className="btn ghost grow" onClick={stop}>Non, je suis descendu</button>
              </div>
            </div>
          )}
          {tripLive?.askDir && (
            <div className="card col" style={{ gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Ton {line.id} va vers où ?</div>
              <div className="small">Ton GPS ne permet pas encore de le savoir.</div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                {line.directions.map((d) => <button key={d.dir} className={`btn sm grow ${d.dir === trip.dir ? '' : 'ghost'}`} onClick={() => setTripDir(d.dir)}>Vers {d.label}</button>)}
              </div>
            </div>
          )}
          {tripInfo && !tripInfo.onRoute && !tripLive?.askStillIn && (
            <div className="banner warn"><Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} /><span>Tu sembles loin de la ligne {line.id}. Si tu es descendu, appuie sur « Je descends ».</span></div>
          )}
          {settings.notif.wake && (
            <div className="card row">
              <span style={{ minWidth: 40, height: 40, borderRadius: 20, background: 'var(--blue-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="clock" size={20} color="#1D4ED8" /></span>
              <div className="grow">
                <div style={{ fontWeight: 600, fontSize: 15 }}>Réveille-moi à mon arrêt</div>
                <div className="small">Vibration 1 arrêt avant {destName}</div>
              </div>
              <Toggle on={trip.wake} label="Réveille-moi à mon arrêt" onChange={(v) => updateTrip({ wake: v, woke: false })} />
            </div>
          )}

          <div className="col">
            <div className="label" style={{ paddingBottom: 8 }}>Prochains arrêts{flagged ? ` · ${flagged} avec signalement${flagged > 1 ? 's' : ''}` : ''}</div>
            {remaining.length === 0 && <div className="small">Tu es arrivé.</div>}
            {tripInfo && (
              <BusTrack
                network={network}
                color={line.color}
                busProg={tripInfo.progress}
                busText="Ton bus"
                allProgs={g.stopProgress}
                gapTime={(a, b) => fmtMin((b.prog - a.prog) / speed)}
                stops={[
                  ...(lastPassed ? [lastPassed] : []),
                  ...(allStops ? remaining : remaining.filter((x, k) => k < 6 || reportsAt.has(x.id) || x.id === trip.destId))
                ]}
                strong={(s) => s.id === trip.destId}
                label={(s) => (s.id === trip.destId ? 'tu descends' : null)}
                right={(s) => fmtMin((s.prog - tripInfo.progress) / speed)}
                below={(s) => (reportsAt.get(s.id) || []).map((r) => (
                  <span key={r.id} className="reppill" style={{ background: REPORT_TINTS[r.type] }}>
                    <Icon name={REPORT_ICONS[r.type]} size={14} /> {r.label}{r.detail ? ` · ${r.detail}` : ''} <span className="small">· {ago(r.createdAt)}{r.confirms ? ` · confirmé ${r.confirms}×` : ''}</span>
                  </span>
                ))}
              />
            )}
            {!allStops && remaining.length > 6 && (
              <button type="button" className="linkbtn" style={{ alignSelf: 'flex-start' }} onClick={() => setAllStops(true)}>
                Voir tous les arrêts ({remaining.length})
              </button>
            )}
          </div>

          {ctrl && (
            <div className="banner ctrl"><Icon name="badge" size={18} /><span><strong>Contrôle en cours</strong> à {ctrl.stopName} : prépare ton ticket</span></div>
          )}
        </div>
      </div>

      <div className="row" style={{ padding: '12px 20px calc(18px + env(safe-area-inset-bottom))', gap: 10 }}>
        <Link to="/signaler" className="fab yellow" aria-label="Signaler" style={{ width: 58, height: 58, borderRadius: 18, boxShadow: 'none' }}><Icon name="alert" size={24} /></Link>
        <button className="btn lg grow accent" style={{ height: 58, fontSize: 18 }} onClick={stop} disabled={ending}>Je descends</button>
      </div>
    </div>
  );
}
