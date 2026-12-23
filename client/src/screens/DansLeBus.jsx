import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import BusTrack from '../components/BusTrack.jsx';
import SmoothBus from '../components/SmoothBus.jsx';
import { Header, Icon, LineBadge } from '../components/ui.jsx';
import { distance, fmtMin, pointAt } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';

/**
 * « Je suis dans le bus » : le passager donne le numéro du bus où il est monté, tout le reste est automatique
 * (sens, arrêt actuel, prochains arrêts). Sa position fait avancer le bus sur la carte pour tout le monde.
 * Étape 1 : le numéro. Étapes 2-3 : le trajet en cours. Puis l'écran « Merci ! ».
 */
export default function DansLeBus() {
  const { trip } = useApp();
  const [ended, setEnded] = useState(null);
  if (ended) return <Merci end={ended} onAgain={() => setEnded(null)} />;
  if (trip) return <EnCours onEnd={setEnded} />;
  return <Choix />;
}

// ---------------------------------------------------------------------------------------------
// Étape 1 : « Tu es dans quel bus ? »
// ---------------------------------------------------------------------------------------------
function Choix() {
  const { network, location, locStatus, startTrip, settings, connected } = useApp();
  const [params] = useSearchParams();
  const [q, setQ] = useState(() => (params.get('ligne') || '').replace(/\D/g, ''));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(null);
  const [last, setLast] = useState(null);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const query = q.trim();
  const matches = useMemo(() => (query
    ? network.lines.filter((l) => l.id.startsWith(query) || l.oldIds?.some((o) => o.startsWith(query))) // « 205 » trouve la 732 (ancien numéro)
      .sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id, 'fr', { numeric: true }))
      .slice(0, 6)
    : []), [network, query]);
  const unknown = query && matches.length === 0;

  // les lignes qui passent aux arrêts les plus proches de moi
  const near = useMemo(() => {
    if (!location) return [];
    const seen = new Set();
    const stations = network.stops
      .map((s) => ({ s, d: distance(location, s) }))
      .filter((x) => x.d < 600)
      .sort((a, b) => a.d - b.d)
      .filter((x) => !seen.has(x.s.station) && seen.add(x.s.station))
      .slice(0, 3);
    const ids = new Set(stations.flatMap((x) => network.stops.filter((y) => y.station === x.s.station).map((y) => y.id)));
    return network.lines.filter((l) => !l.suspended && l.stops.some((id) => ids.has(id))).slice(0, 10);
  }, [location, network]);

  const go = async (line) => {
    setErr('');
    if (line.suspended) { setErr(`La ligne ${line.id} est suspendue en ce moment.`); return; }
    setLast(line);
    setBusy(line.id);
    // demande la localisation si elle n'a pas encore été donnée
    if (settings.locMode === 'gps' && 'geolocation' in navigator && locStatus !== 'ok') navigator.geolocation.getCurrentPosition(() => {}, () => {}, { enableHighAccuracy: true });
    try {
      await startTrip(line.id, null, null, { noWake: true, wakeBefore: 2, page: 'dans-le-bus' });
    } catch (e) {
      setErr(e.message || 'Le serveur ne répond pas.');
    } finally {
      setBusy(null);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    const exact = network.linesById.get(query);
    if (exact) go(exact);
    else if (matches.length === 1) go(matches[0]);
    else if (unknown) inputRef.current?.focus();
  };

  return (
    <div className="screen">
      <Header title="Je suis dans le bus" back />
      <div className="scroll">
        <div className="pad dlb" style={{ paddingTop: 4 }}>
          <h2 className="dlb-title">Tu es dans quel bus ?</h2>
          <form onSubmit={submit} className="col" style={{ gap: 8 }}>
            <label htmlFor="dlb-num" className="small">Le numéro affiché sur le bus</label>
            <input id="dlb-num" ref={inputRef} className="dlb-input" inputMode="numeric" pattern="[0-9]*" autoComplete="off" enterKeyHint="go"
              placeholder="81" value={q} maxLength={4} aria-describedby="dlb-help"
              onChange={(e) => { setQ(e.target.value.replace(/\D/g, '')); setErr(''); }} />
          </form>

          {unknown && <div className="banner warn" role="alert"><Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} /><span>Cette ligne n'existe pas. Vérifie le numéro sur le bus.</span></div>}

          {matches.length > 0 && (
            <div className="col" style={{ gap: 8 }} role="listbox" aria-label="Lignes trouvées">
              {matches.map((l) => (
                <button key={l.id} type="button" role="option" aria-selected={l.id === query} className={`dlb-line${l.id === query ? ' on' : ''}`} disabled={Boolean(busy)} onClick={() => go(l)}>
                  <LineBadge line={l} size="lg" />
                  <span className="grow">
                    <span className="dlb-line-name">{l.directions[0]?.label} ↔ {l.directions[1]?.label || l.directions[0]?.label}</span>
                  </span>
                  <span className="dlb-go" style={l.suspended ? { color: 'var(--danger)' } : undefined}>{l.suspended ? 'Suspendue' : busy === l.id ? '…' : 'C\'est parti ›'}</span>
                </button>
              ))}
            </div>
          )}

          {err && (
            <div className="banner warn" role="alert">
              <Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} />
              <span className="grow">{err}</span>
              {last && <button className="btn" onClick={() => go(last)}>Réessayer</button>}
            </div>
          )}
          {!connected && !err && <div className="banner warn"><Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} /><span>Hors ligne : on attend le réseau pour démarrer.</span></div>}

          {!query && (
            <section className="col" style={{ gap: 8 }}>
              <div className="label">Bus qui passent près de toi</div>
              {near.length ? (
                <div className="dlb-near">
                  {near.map((l) => (
                    <button key={l.id} type="button" className="dlb-chip" disabled={Boolean(busy)} onClick={() => { setQ(l.id); go(l); }} aria-label={`Ligne ${l.id}`}>
                      <LineBadge line={l} size="md" />
                    </button>
                  ))}
                </div>
              ) : (
                <div className="small">{location ? 'Aucun arrêt à moins de 600 m.' : 'Position en cours…'}</div>
              )}
            </section>
          )}

          <div id="dlb-help" className="banner info">
            <Icon name="shield" size={20} />
            <span>Ta position fait avancer le bus pour les autres. <strong>Personne ne voit ton nom.</strong></span>
          </div>
          {locStatus === 'denied' && (
            <div className="banner warn"><Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} /><span>Localisation refusée : autorise-la dans les réglages du navigateur. Sans elle, le bus avancera selon les horaires (« Estimé »).</span></div>
          )}
          {settings.locMode === 'demo' && <div className="small">Mode démo : le bus avancera tout seul sur la ligne.</div>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Étapes 2 et 3 : le trajet en cours
// ---------------------------------------------------------------------------------------------
function busIcon(color, lineId) {
  return L.divIcon({ className: '', html: `<div class="busmk dlb-bus" style="background:${color}">${String(lineId).replace(/[^0-9A-Za-z]/g, '')}</div>`, iconSize: [0, 0], iconAnchor: [0, 0] });
}

/** La carte suit le bus, sauf si on la déplace (bouton « Recentrer »). */
function Follow({ pos, follow, setFollow }) {
  const map = useMap();
  useMapEvents({ dragstart: () => setFollow(false) });
  useEffect(() => { if (follow && pos) map.panTo([pos.lat, pos.lng], { animate: true, duration: 0.6 }); }, [pos, follow, map]);
  return null;
}

function EnCours({ onEnd }) {
  const { network, trip, tripInfo, tripLive, location, locStatus, vehicles, endTrip, stillIn, setTripDir, setDetour, updateTrip, setToast, connected } = useApp();
  const navigate = useNavigate();
  const line = network.linesById.get(trip.lineId);
  const g = network.geoms.get(`${trip.lineId}:${trip.dir}`);
  const name = (id) => network.stopsById.get(id)?.name || id;
  const terminus = name(g.stopIds[g.stopIds.length - 1]);

  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 2000); return () => clearInterval(t); }, []);

  // GPS frais (moins de 30 s) ? Sinon le bus avance selon la vitesse moyenne de la ligne : « Estimé »
  const gpsFresh = Boolean(location && (location.source === 'demo' || (location.source === 'gps' && now - (location.t || 0) < 30_000)));
  const estimated = !gpsFresh || locStatus === 'denied' || locStatus === 'lost';
  const lastGood = useRef(null);
  const [, force] = useState(0);
  if (!estimated && tripInfo && tripInfo.onRoute) lastGood.current = { prog: tripInfo.progress, t: now, dir: trip.dir };
  if (lastGood.current && lastGood.current.dir !== trip.dir) lastGood.current = null;
  const progress = !estimated && tripInfo
    ? tripInfo.progress
    : lastGood.current
      ? Math.min(g.poly.length, lastGood.current.prog + (g.speed * (now - lastGood.current.t)) / 1000)
      : tripInfo?.progress ?? 0;
  const recaler = (i) => {
    lastGood.current = { prog: g.stopProgress[i], t: Date.now(), dir: trip.dir };
    force((n) => n + 1);
    setToast({ title: 'Position recalée', body: `Le bus est à ${name(g.stopIds[i])}.` });
  };

  // mon bus (passagers fusionnés) et le nombre de passagers qui le partagent
  const myBus = vehicles.find((v) => !v.estimated && v.lineId === trip.lineId && v.dir === trip.dir && Math.abs(v.progress - progress) < 200);
  const riders = myBus?.riders || 1;
  const dirSure = Boolean(tripLive?.dirSure) || !trip.auto;

  // arrêt actuel, temps d'arrivée (serveur en direct, sinon vitesse moyenne)
  const all = useMemo(() => g.stopIds.map((id, i) => ({ id, i, prog: g.stopProgress[i] })), [g]);
  const currentIdx = all.reduce((k, s) => (s.prog <= progress + 40 ? s.i : k), -1);
  // arrêt actuel : seulement quand le bus y est (sinon on montre « Ton bus roule vers … »)
  const atStopIdx = currentIdx >= 0 && Math.abs(all[currentIdx].prog - progress) <= 40 ? currentIdx : -1;
  const etaOf = useMemo(() => new Map((tripLive?.etas || []).map((e) => [e.stopId, e.etaSec])), [tripLive]);
  const speed = tripLive?.speed && !estimated ? tripLive.speed : g.speed;
  const eta = (s) => (!estimated && etaOf.has(s.id) ? etaOf.get(s.id) : (s.prog - progress) / speed + Math.max(0, s.i - currentIdx - 1) * 40);

  // « Préviens-moi avant mon arrêt » : choisir l'arrêt où on descend
  const [picking, setPicking] = useState(false);
  const destSet = Boolean(trip.wake && trip.wakeBefore === 2);
  const pickDest = (s) => {
    updateTrip({ destId: s.id, wake: true, woke: false, wakeBefore: 2 });
    setPicking(false);
    setToast({ title: 'Alerte activée', body: `Ton téléphone vibrera 2 arrêts avant ${name(s.id)}.` });
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  };

  // carte : suivre le bus
  const [follow, setFollow] = useState(true);
  const [busPos, setBusPos] = useState(null);
  const p0 = useMemo(() => pointAt(g.poly, progress), [g]); // eslint-disable-line react-hooks/exhaustive-deps
  const icon = useMemo(() => busIcon(line.color, line.id), [line]);

  // liste : l'arrêt actuel reste visible
  const listRef = useRef(null);
  useEffect(() => {
    listRef.current?.querySelector('.busnow')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [currentIdx, trip.dir]);

  // garder l'écran allumé pendant le trajet
  const [lockOk, setLockOk] = useState(null);
  useEffect(() => {
    let lock = null;
    let alive = true;
    const ask = async () => {
      try {
        if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
        lock = await navigator.wakeLock.request('screen');
        if (alive) setLockOk(true);
      } catch { if (alive) setLockOk(false); }
    };
    ask();
    const onVis = () => { if (document.visibilityState === 'visible') ask(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; document.removeEventListener('visibilitychange', onVis); lock?.release?.().catch(() => {}); };
  }, []);

  // fin du trajet (bouton, terminus, marche hors du tracé, plus de position depuis 5 min)
  const ending = useRef(false);
  const finish = async (reason) => {
    if (ending.current) return;
    ending.current = true;
    const out = await endTrip();
    onEnd({ ...out, reason, lineId: line.id });
  };
  // Fin automatique prudente : on ne ferme jamais un trajet sur une simple supposition.
  // - terminus : seulement d'après le vrai GPS (le bus « estimé » s'arrête au terminus mais ne ferme rien) ;
  // - marche hors du tracé (détour + bouchon y ressemble) : on demande d'abord, fin après 10 min sans réponse ;
  // - plus de position : le temps écran éteint ne compte pas ; on demande après 3 min, fin après 10 min.
  const ASK_MS = 3 * 60_000;
  const END_MS = 10 * 60_000;
  const walkSince = useRef(null);
  const staleMs = useRef(0);
  const lastTick = useRef(Date.now());
  const [askGps, setAskGps] = useState(false);
  useEffect(() => {
    if (tripLive?.atTerminus) finish('terminus');
    if (tripLive?.walkingOff) walkSince.current ??= Date.now();
    else walkSince.current = null;
  }, [tripLive]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const dt = Math.min(now - lastTick.current, 5000); // un réveil après une longue veille ne compte que pour un tick
    lastTick.current = now;
    const visible = document.visibilityState === 'visible';
    if (!estimated || locStatus === 'denied') staleMs.current = 0; // GPS revenu (ou refusé : le passager recale à la main)
    else if (visible) staleMs.current += dt;
    if (staleMs.current >= ASK_MS && !askGps) setAskGps(true);
    if (!estimated && askGps) setAskGps(false);
    if (staleMs.current >= END_MS) finish('gps');
    if (walkSince.current && visible && now - walkSince.current >= END_MS) finish('marche');
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  const stillHere = () => {
    staleMs.current = 0;
    walkSince.current = null;
    setAskGps(false);
    stillIn();
  };

  // « Tu sembles loin de la ligne » : « Oui » cache la question tant qu'on reste loin
  const [farOk, setFarOk] = useState(false);
  useEffect(() => { if (tripLive && !tripLive.far) setFarOk(false); }, [tripLive?.far]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeLine = async () => {
    ending.current = true;
    await endTrip();
    navigate('/dans-le-bus', { replace: true });
  };

  // Itinéraire modifié (la SOTRA change des tracés sans que l'app le sache) : le passager a confirmé qu'il est
  // dans ce bus ; hors du tracé, le bus est montré à sa vraie position, avec la route réellement suivie.
  const detourMode = Boolean(trip.detour) && Boolean(tripLive) && !tripLive.onRoute && !estimated && location?.source === 'gps';
  const trail = useRef([]);
  const [, setTrailN] = useState(0);
  useEffect(() => {
    if (!detourMode || !location) return;
    const last = trail.current[trail.current.length - 1];
    if (last && distance({ lat: last[0], lng: last[1] }, location) < 15) return;
    trail.current = [...trail.current, [location.lat, location.lng]].slice(-400);
    setTrailN(trail.current.length);
    setBusPos({ lat: location.lat, lng: location.lng });
  }, [detourMode, location]); // eslint-disable-line react-hooks/exhaustive-deps
  const confirmDetour = () => {
    setFarOk(true);
    setDetour();
    setToast({ title: 'On te suit', body: `Le ${line.id} a changé d'itinéraire : ta vraie route est affichée, et les autres passagers voient le bus là où il est.` });
  };

  const earned = tripLive?.earned || 0;
  const pending = tripLive?.pendingPoints || 0;

  return (
    <div className="screen dlb-ride">
      <header className="dlb-head">
        <button className="iconbtn" aria-label="Accueil (le trajet continue)" onClick={() => navigate('/')}><Icon name="back" color="#fff" /></button>
        <LineBadge line={line} size="lg" />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="dlb-dest">Vers {terminus}</div>
          <div className="dlb-live">
            {estimated
              ? <><span className="dot est" /> Estimé · GPS indisponible</>
              : !dirSure
                ? <><span className="dot" /> Sens en cours de détection…</>
                : <><span className="dot" /> En direct{detourMode ? ' · itinéraire modifié' : ` · ${riders} passager${riders > 1 ? 's' : ''} partage${riders > 1 ? 'nt' : ''} ce bus`}</>}
          </div>
        </div>
        <div className="dlb-points" aria-label={`${earned} points gagnés`}>+{earned}<span> pts</span></div>
      </header>

      {line.directions.length > 1 && (
        <div className="dlb-dirs" role="radiogroup" aria-label="Sens du bus">
          {line.directions.map((d) => (
            <button key={d.dir} role="radio" aria-checked={d.dir === trip.dir} className={d.dir === trip.dir ? "on" : ""}
              onClick={() => d.dir !== trip.dir && setTripDir(d.dir)}>Vers {d.label}</button>
          ))}
        </div>
      )}

      <div className="dlb-map">
        <MapContainer center={[p0.lat, p0.lng]} zoom={16} zoomControl={false} attributionControl={false} style={{ height: '100%', width: '100%' }}>
          <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
          <Polyline positions={g.shape} pathOptions={{ color: '#fff', weight: 10, opacity: 0.9 }} />
          <Polyline positions={g.shape} pathOptions={{ color: line.color, weight: 6 }} />
          {all.map((s) => {
            const st = network.stopsById.get(s.id);
            const passed = s.i < currentIdx;
            return <CircleMarker key={s.id} center={[st.lat, st.lng]} radius={s.id === trip.destId && destSet ? 8 : 5} pathOptions={{ color: passed ? '#9AA0A6' : '#17181A', weight: 3, fillColor: s.id === trip.destId && destSet ? '#1D4ED8' : '#fff', fillOpacity: 1 }} />;
          })}
          {trail.current.length > 1 && <Polyline positions={trail.current} pathOptions={{ color: line.color, weight: 5, dashArray: '2 9', opacity: 0.9 }} />}
          {detourMode
            ? <Marker position={[location.lat, location.lng]} icon={icon} zIndexOffset={900} />
            : <SmoothBus g={g} progress={progress} lat={p0.lat} lng={p0.lng} icon={icon} zIndexOffset={900} onMove={setBusPos} />}
          <Follow pos={busPos} follow={follow} setFollow={setFollow} />
        </MapContainer>
        {!follow && <button className="btn dlb-recenter" onClick={() => setFollow(true)}><Icon name="locate" size={18} color="#fff" /> Recentrer</button>}
        <a className="osm-credit dlb-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      </div>

      {/* questions et alertes : toujours visibles, hors de la liste qui défile */}
      <div className="dlb-ask">
        {tripLive?.far && !farOk && (
          <div className="card col" role="alert" style={{ gap: 10, border: '2px solid var(--accent)' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Tu es loin du tracé habituel du {line.id}.</div>
            <div className="small">Le bus a peut-être changé d'itinéraire, ou ce n'est pas le bon numéro.</div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn grow" onClick={confirmDetour}>Je suis dans le {line.id}, suis-moi</button>
              <button className="btn ghost grow" onClick={changeLine}>Changer de ligne</button>
            </div>
          </div>
        )}
        {tripLive?.askDir && (
          <div className="card col" style={{ gap: 10 }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Ton {line.id} va vers où ?</div>
            {line.directions.map((d) => (
              <button key={d.dir} className="btn lg block" onClick={() => setTripDir(d.dir)}>Vers {d.label}</button>
            ))}
          </div>
        )}
        {tripLive?.askStillIn && !tripLive?.far && (
          <div className="card col" role="alert" style={{ gap: 10, border: '2px solid var(--accent)' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Tu es toujours dans le {line.id} ?</div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn grow" onClick={stillHere}>Oui</button>
              <button className="btn ghost grow" onClick={() => finish('descendu')}>Non, je suis descendu</button>
            </div>
          </div>
        )}
        {askGps && !(tripLive?.askStillIn && !tripLive?.far) && (
          <div className="card col" role="alert" style={{ gap: 10, border: '2px solid var(--accent)' }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>On ne reçoit plus ta position. Tu es toujours dans le {line.id} ?</div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn grow" onClick={stillHere}>Oui</button>
              <button className="btn ghost grow" onClick={() => finish('descendu')}>Non, je suis descendu</button>
            </div>
          </div>
        )}
        {detourMode && (
          <div className="banner info">
            <Icon name="bus" size={18} />
            <span><strong>Itinéraire modifié :</strong> on te suit sur ta vraie route (pointillés). Les minutes d'arrivée sont approximatives jusqu'au retour sur le tracé.</span>
          </div>
        )}
        {estimated && (
          <div className="banner warn">
            <Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} />
            <span>{locStatus === 'denied' ? 'Localisation refusée' : 'GPS perdu'} : le bus avance selon les temps moyens. Touche « Je suis à cet arrêt » pour le recaler. Le direct revient avec le GPS.</span>
          </div>
        )}
        {!connected && <div className="banner warn"><Icon name="alert" size={18} style={{ color: 'var(--warn-icon)' }} /><span>Hors ligne : ta position sera envoyée au retour du réseau.</span></div>}
      </div>

      <div className="scroll dlb-list" ref={listRef}>
        <div className="pad" style={{ gap: 10, paddingTop: 10 }}>
          {picking
            ? <div className="banner info"><Icon name="bell" size={18} /><span className="grow"><strong>Touche l'arrêt où tu descends.</strong> Ton téléphone vibrera 2 arrêts avant.</span><button className="btn ghost" onClick={() => setPicking(false)}>Annuler</button></div>
            : <div className="small dlb-keep"><Icon name="bus" size={16} /> Garde GbêBus ouvert pour faire avancer le bus{lockOk === false ? ' (écran : pense à le garder allumé)' : ''}.</div>}

          <BusTrack
            network={network}
            color={line.color}
            busProg={progress}
            busText={estimated ? 'Bus estimé' : 'Ton bus'}
            stops={all}
            strong={(s) => s.i === atStopIdx || (destSet && s.id === trip.destId)}
            label={(s) => (destSet && s.id === trip.destId ? 'tu descends' : s.i === atStopIdx ? 'arrêt actuel' : null)}
            right={(s) => (s.i > currentIdx ? fmtMin(eta(s)) : null)}
            allProgs={g.stopProgress}
            gapTime={(a, b) => fmtMin((b.prog - a.prog) / speed)}
            below={(s) => (
              picking && s.i > currentIdx
                ? <button className="btn dlb-pick" onClick={() => pickDest(s)}>Je descends ici</button>
                : estimated && s.i >= currentIdx - 1 && s.i <= currentIdx + 3
                  ? <button className="btn ghost dlb-pick" onClick={() => recaler(s.i)}>Je suis à cet arrêt</button>
                  : null
            )}
          />
          {tripLive && pending > 0 && <div className="small" style={{ textAlign: 'center' }}>+{pending} points comptés après 3 arrêts parcourus</div>}
        </div>
      </div>

      <div className="dlb-actions">
        <div className="row" style={{ gap: 8 }}>
          <button className={`btn grow ${destSet ? '' : 'ghost'}`} onClick={() => setPicking((x) => !x)}>
            <Icon name="bell" size={18} /> {destSet ? `${name(trip.destId)} · changer` : 'Préviens-moi avant mon arrêt'}
          </button>
          <Link to="/signaler" className="btn ghost"><Icon name="alert" size={18} /> Signaler</Link>
        </div>
        <button className="btn lg block accent" onClick={() => finish('descendu')}>Je suis descendu</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Écran de fin
// ---------------------------------------------------------------------------------------------
const REASONS = {
  terminus: 'Terminus atteint.',
  marche: 'Tu sembles marcher loin de la ligne depuis 10 minutes, sans réponse : trajet terminé.',
  gps: 'Plus de position depuis 10 minutes, sans réponse : trajet terminé.',
  descendu: null
};

function Merci({ end, onAgain }) {
  const helped = end.helped || 0;
  const earned = end.earned || 0;
  return (
    <div className="screen">
      <div className="scroll">
        <div className="pad dlb-end">
          <div className="dlb-check" aria-hidden="true"><Icon name="check" size={44} color="#fff" /></div>
          <h1 className="dlb-title" style={{ textAlign: 'center' }}>Merci !</h1>
          <p className="dlb-thanks">
            {helped > 0 ? <>Tu as aidé <strong>{helped} passager{helped > 1 ? 's' : ''}</strong></> : <>Ton trajet aide les passagers du <strong>{end.lineId}</strong></>}
            {' · '}<strong>+{earned} point{earned > 1 ? 's' : ''}</strong>
          </p>
          {REASONS[end.reason] && <p className="small" style={{ textAlign: 'center' }}>{REASONS[end.reason]}</p>}
          {earned === 0 && <p className="small" style={{ textAlign: 'center' }}>Les points comptent à partir de 3 arrêts parcourus.</p>}
          <Link to="/" className="btn lg block">Retour à l'accueil</Link>
          <button className="btn lg block ghost" onClick={onAgain}>Je reprends un bus</button>
        </div>
      </div>
    </div>
  );
}
