import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { api, deviceId, ensureSession, onSession, sessionToken } from './api.js';
import { applyTheme } from './theme.js';
import { distance, fmtMin, makePolyline, pointAt, project } from './geo.js';
import { buildSearchIndex } from './places.js';
import { planExpired } from './plan.js';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

// ---------------------------------------------------------------------------
// Petites aides de stockage local
// ---------------------------------------------------------------------------
const load = (k, d) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : d;
  } catch {
    return d;
  }
};
const store = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch { /* stockage plein ou désactivé */ }
};

const DEFAULT_SETTINGS = {
  locMode: 'gps', // 'gps' ou 'demo'
  demoStop: '', // vide = arrêt par défaut du réseau (le plus desservi)
  alertAt: '2', // '1' arrêt, '2' arrêts, '5min'
  theme: 'auto', // 'auto' (comme le téléphone), 'light' ou 'dark'
  notif: { bus: true, ctrl: true, perturb: true, wake: true, rappel: false }
};

/** Position d'un arrêt (ou de l'arrêt d'en face, même station) dans un sens de ligne, à partir de `start`. */
export function stopIndex(network, g, stopId, start = 0) {
  const st = network.stopsById.get(stopId)?.station || stopId;
  for (let i = start; i < g.stopIds.length; i++) if ((network.stopsById.get(g.stopIds[i])?.station || g.stopIds[i]) === st) return i;
  return -1;
}

/** Lignes directes (ligne + sens) qui vont de `from` à `to`, avec la position des deux arrêts. */
export function directLegs(network, from, to) {
  const out = [];
  for (const g of network.geoms.values()) {
    const i = stopIndex(network, g, from);
    const j = i >= 0 ? stopIndex(network, g, to, i + 1) : -1;
    if (j > i) out.push({ lineId: g.lineId, dir: g.dir, i, j });
  }
  return out;
}

export function AppProvider({ children }) {
  // identité de l'appareil : identifiant anonyme + jeton signé par le serveur (voir api.js)
  const [uid, setUid] = useState(deviceId);
  const [token, setToken] = useState(sessionToken);
  const [network, setNetwork] = useState(null);
  const [netError, setNetError] = useState(null);
  const [liveVehicles, setLiveVehicles] = useState([]);
  const [estimated, setEstimated] = useState({ t: 0, list: [] });
  const [clockTick, setClockTick] = useState(0);
  const [reports, setReports] = useState([]);
  const [connected, setConnected] = useState(false);
  const [user, setUser] = useState(null);
  const [onboarded, setOnboarded] = useState(() => load('gb_onboarded', false));
  const [settings, setSettingsState] = useState(() => {
    const s = load('gb_settings', {});
    return { ...DEFAULT_SETTINGS, ...s, notif: { ...DEFAULT_SETTINGS.notif, ...(s.notif || {}) } };
  });
  const [favLines, setFavLines] = useState(() => load('gb_favlines', []));
  const [location, setLocation] = useState(null);
  const [locStatus, setLocStatus] = useState('idle'); // idle | ok | denied | demo
  const [trip, setTrip] = useState(() => {
    const t = load('gb_trip', null);
    return t && Date.now() - t.startedAt < 3 * 3600_000 ? t : null;
  });
  const [notifications, setNotifications] = useState(() => load('gb_notifs', []));
  const [toast, setToast] = useState(null);
  const socketRef = useRef(null);
  const tripRef = useRef(trip);
  tripRef.current = trip;

  // --- Réseau de lignes -------------------------------------------------------
  useEffect(() => {
    api.network()
      .then((n) => {
        const stopsById = new Map(n.stops.map((s) => [s.id, s]));
        // ancien numéro (renumérotation SOTRA 2024) -> même ligne : « 205 » ouvre la 732
        const linesById = new Map([...n.lines.flatMap((l) => (l.oldIds || []).map((o) => [o, l])), ...n.lines.map((l) => [l.id, l])]);
        const geoms = new Map();
        for (const l of n.lines) {
          for (const d of l.directions) {
            // tracé réel de la ligne (rues), position de chaque arrêt en mètres depuis le départ
            const poly = makePolyline(d.shape.map(([lat, lng]) => ({ lat, lng })));
            geoms.set(`${l.id}:${d.dir}`, { lineId: l.id, dir: d.dir, label: d.label, stopIds: d.stopIds, poly, stopProgress: d.stopProgress, shape: d.shape, speed: (d.speedKmh || 18) / 3.6 });
          }
        }
        // une seule entrée par station (les arrêts de même nom des deux côtés de la route)
        const stations = n.stops.filter((s) => s.station === s.id || !stopsById.has(s.station));
        setNetwork({ ...n, stopsById, linesById, geoms, stations, search: buildSearchIndex(n, stopsById) });
      })
      .catch((e) => setNetError(e.message));
  }, []);

  // --- Temps réel -----------------------------------------------------------------
  useEffect(() => {
    // sans jeton : on regarde les bus ; avec : on peut partager son trajet (le serveur ne croit que le jeton)
    const s = io({ transports: ['websocket', 'polling'], auth: { token } });
    socketRef.current = s;
    s.on('connect', () => {
      setConnected(true);
      const t = tripRef.current;
      if (t) s.emit('trip:start', { lineId: t.lineId, dir: t.dir, detour: Boolean(t.detour) }, (out) => { if (out?.session) ensureSession(true).catch(() => {}); });
    });
    s.on('disconnect', () => setConnected(false));
    s.on('vehicles', setLiveVehicles);
    s.on('estimated', setEstimated);
    s.on('reports', setReports);
    return () => s.disconnect();
  }, [token]);

  // Bus estimés : reçus toutes les 15 s en format compact, avancés ici le long du tracé toutes les 2 s
  useEffect(() => {
    const t = setInterval(() => setClockTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  const vehicles = useMemo(() => {
    if (!network) return liveVehicles;
    const dt = Math.max(0, (Date.now() - estimated.t) / 1000);
    const est = [];
    for (const [lineId, dir, progress, speed, id] of estimated.list) {
      const g = network.geoms.get(`${lineId}:${dir}`);
      const line = network.linesById.get(lineId);
      if (!g || !line) continue;
      const prog = progress + speed * dt;
      if (prog > g.poly.length) continue;
      const p = pointAt(g.poly, prog);
      const nextIdx = g.stopProgress.findIndex((sp) => sp > prog + 20);
      const next = nextIdx >= 0 ? g.stopIds[nextIdx] : null;
      est.push({
        id: id || `est-${lineId}-${dir}-${Math.round(progress)}`, lineId, dir, color: line.color, lat: p.lat, lng: p.lng, heading: 0,
        progress: prog, speed, riders: 0, estimated: true, occupancy: null,
        nextStopId: next, nextStopName: next ? network.stopsById.get(next)?.name : null
      });
    }
    return [...liveVehicles, ...est];
  }, [network, liveVehicles, estimated, clockTick]);

  // --- Utilisateur ----------------------------------------------------------------
  const refreshUser = useCallback(() => api.user(uid).then(setUser).catch(() => {}), [uid]);
  useEffect(() => onSession(({ id, token: tk, user: u }) => { setUid(id); setToken(tk); if (u) setUser(u); }), []);
  useEffect(() => {
    ensureSession().then(refreshUser).catch(() => {});
    const t = setInterval(refreshUser, 30_000);
    return () => clearInterval(t);
  }, [uid, refreshUser]);

  const saveFavorites = useCallback(async (list) => {
    const u = await api.favorites(uid, list);
    setUser(u);
    // le serveur écarte un favori invalide : on le dit au lieu de faire croire qu'il est enregistré
    if ((u.favorites?.length || 0) < Math.min(list.length, 10)) throw new Error("Ce favori n'a pas pu être enregistré. Choisis un départ et une arrivée dans la liste proposée.");
  }, [uid]);

  const updateProfile = useCallback(async (fields) => {
    const u = await api.saveUser(fields);
    setUser(u);
  }, []);

  // --- Réglages --------------------------------------------------------------------
  const setSettings = useCallback((patch) => {
    setSettingsState((s) => {
      const next = { ...s, ...patch, notif: { ...s.notif, ...(patch.notif || {}) } };
      store('gb_settings', next);
      if (patch.theme) applyTheme(next.theme);
      return next;
    });
  }, []);

  const toggleFavLine = useCallback((lineId) => {
    setFavLines((l) => {
      const next = l.includes(lineId) ? l.filter((x) => x !== lineId) : [...l, lineId];
      store('gb_favlines', next);
      return next;
    });
  }, []);

  const finishOnboarding = useCallback((allowGps) => {
    store('gb_onboarded', true);
    setOnboarded(true);
    setSettings({ locMode: allowGps ? 'gps' : 'demo' });
  }, [setSettings]);

  // --- Position ----------------------------------------------------------------------
  const tripDemo = trip && settings.locMode === 'demo';
  useEffect(() => {
    if (!onboarded || !network) return;
    const demo = () => {
      const s = network.stopsById.get(settings.demoStop) || network.stopsById.get(network.defaultStop) || network.stops[0];
      setLocation((l) => (tripDemo && l ? l : { lat: s.lat, lng: s.lng, source: 'demo' }));
    };
    if (settings.locMode !== 'gps' || !('geolocation' in navigator)) {
      setLocStatus('demo');
      demo();
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setLocStatus('ok');
        setLocation({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, speed: p.coords.speed, source: 'gps', t: Date.now() });
      },
      (err) => {
        // pendant un trajet, une coupure du GPS ne ramène pas à la position de démo
        if (tripRef.current && err?.code !== 1) { setLocStatus('lost'); return; }
        setLocStatus(err?.code === 1 ? 'denied' : 'lost');
        demo();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [onboarded, network, settings.locMode, settings.demoStop, tripDemo]);

  // --- Notifications -------------------------------------------------------------------
  const seen = useRef(new Set(load('gb_notif_keys', [])));
  const onboardedRef = useRef(onboarded);
  onboardedRef.current = onboarded;
  const notify = useCallback((type, title, body, key, url, actions) => {
    if (!onboardedRef.current) return;
    if (key) {
      if (seen.current.has(key)) return;
      seen.current.add(key);
      store('gb_notif_keys', [...seen.current].slice(-200));
    }
    const item = { id: `${Date.now()}${Math.random()}`, type, title, body, at: Date.now(), url, actions };
    setNotifications((list) => {
      const next = [item, ...list].slice(0, 30);
      store('gb_notifs', next);
      return next;
    });
    setToast({ title, body, to: url, actions });
    if ('vibrate' in navigator) navigator.vibrate?.(type === 'wake' ? [300, 150, 300, 150, 300] : 150);
    if ('Notification' in window && Notification.permission === 'granted') {
      navigator.serviceWorker?.getRegistration().then((reg) => {
        if (reg) reg.showNotification(title, { body, icon: '/icons/icon-192.png', tag: key || item.id, data: { url: url || '/', actions: Object.fromEntries((actions || []).slice(0, 2).map((a, i) => [`a${i}`, a.to])) }, actions: (actions || []).slice(0, 2).map((a, i) => ({ action: `a${i}`, title: a.label })), vibrate: type === 'wake' || type === 'bus' ? [300, 150, 300] : undefined });
        else {
          const n = new Notification(title, { body, icon: '/icons/icon-192.png' });
          if (url) n.onclick = () => { window.focus(); window.location.assign(url); };
        }
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.actions?.length ? 12_000 : 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const favorites = user?.favorites || [];

  // Arrêts et lignes qui comptent pour l'utilisateur
  const watched = useMemo(() => {
    if (!network) return { stops: new Set(), lines: new Set() };
    const stops = new Set();
    const lines = new Set(favLines);
    for (const f of favorites) {
      for (const leg of directLegs(network, f.from, f.to)) {
        lines.add(leg.lineId);
        const g = network.geoms.get(`${leg.lineId}:${leg.dir}`);
        g.stopIds.slice(leg.i, leg.j + 1).forEach((s) => stops.add(network.stopsById.get(s)?.station || s));
      }
    }
    if (trip) {
      const g = network.geoms.get(`${trip.lineId}:${trip.dir}`);
      g?.stopIds.forEach((s) => stops.add(network.stopsById.get(s)?.station || s));
      lines.add(trip.lineId);
    }
    return { stops, lines };
  }, [network, favorites, favLines, trip]);

  // Contrôleurs et perturbations
  useEffect(() => {
    if (!network) return;
    for (const r of reports) {
      if (Date.now() - r.createdAt > 15 * 60_000) continue;
      if (r.type === 'controleur' && settings.notif.ctrl && r.stopId && watched.stops.has(network.stopsById.get(r.stopId)?.station || r.stopId)) {
        notify('ctrl', 'Contrôleur sur ton trajet', `Contrôle signalé à ${r.stopName}. Prépare ton ticket.`, `ctrl:${r.id}`, `/?stop=${encodeURIComponent(r.stopId)}`);
      }
      if (['bouchon', 'panne', 'inonde'].includes(r.type) && settings.notif.perturb) {
        for (const lineId of watched.lines) {
          const line = network.linesById.get(lineId);
          const near = line?.stops.find((id) => distance(network.stopsById.get(id), r) < 400);
          if (near) {
            notify('perturb', 'Ta ligne favorite est perturbée', `${lineId} : ${r.label.toLowerCase()} près de ${network.stopsById.get(near).name}.`, `perturb:${r.id}:${lineId}`, `/lignes/${encodeURIComponent(lineId)}`, [{ label: 'Voir la ligne', to: `/lignes/${encodeURIComponent(lineId)}` }, { label: 'Autre itinéraire', to: '/itineraire' }]);
            break;
          }
        }
      }
    }
  }, [reports, network, watched, settings.notif.ctrl, settings.notif.perturb, notify]);

  // « Ton bus arrive » pour les trajets favoris (vérifié toutes les 20 s)
  useEffect(() => {
    if (!network || !settings.notif.bus || favorites.length === 0) return;
    const check = async () => {
      for (const f of favorites) {
        if (!network.stopsById.has(f.from)) continue;
        const legs = directLegs(network, f.from, f.to);
        if (!legs.length) continue;
        const arr = await api.arrivals(f.from).catch(() => []);
        const hit = arr.find((a) => legs.some((l) => l.lineId === a.lineId && l.dir === a.dir) &&
          (a.atStop || (settings.alertAt === '5min' ? a.etaSec <= 300 : !a.scheduled && a.stopsAway <= Number(settings.alertAt) && a.etaSec <= 600)));
        if (hit) {
          const stop = network.stopsById.get(f.from).name;
          notify('bus', hit.atStop ? `Le ${hit.lineId} est là !` : 'Ton bus arrive', hit.atStop ? `Il est à ${stop} en ce moment.` : `Le ${hit.lineId} est à ${hit.stopsAway} arrêt${hit.stopsAway > 1 ? 's' : ''} de ${stop}. Arrivée dans ${fmtMin(hit.etaSec)}.`, `bus:${hit.atStop ? 'here:' : ''}${hit.vehicleId}:${f.from}`, `/?line=${encodeURIComponent(hit.lineId)}&stop=${encodeURIComponent(f.from)}`, busActions(hit.lineId, hit.dir, f.from));
        }
      }
    };
    check();
    const t = setInterval(check, 20_000);
    return () => clearInterval(t);
  }, [network, favorites, settings.notif.bus, settings.alertAt, notify]);

  // « Mon trajet » : l'itinéraire choisi (avec ses arrêts), gardé 12 h pour ne pas le rechercher
  const [plan, setPlan] = useState(() => { const p = load('gb_plan', null); return planExpired(p) ? null : p; });
  useEffect(() => { store('gb_plan', plan); }, [plan]);
  const planRef = useRef(plan);
  planRef.current = plan;
  // une alerte sur un arrêt de « Mon trajet » mène à « Mon trajet » ; sinon à la carte
  const alertUrl = (lineId, stopId) => (planRef.current?.legs.some((l) => l.lineId === lineId && (l.from === stopId || l.to === stopId))
    ? '/mon-trajet'
    : `/?line=${encodeURIComponent(lineId)}&stop=${encodeURIComponent(stopId)}`);

  const busActions = (lineId, dir, stopId) => {
    const leg = planRef.current?.legs.find((l) => l.lineId === lineId && l.from === stopId);
    return [
      { label: `Je monte dans le ${lineId}`, to: `/trajet?line=${encodeURIComponent(lineId)}&dir=${dir}${leg ? `&dest=${encodeURIComponent(leg.to)}` : ''}`, fresh: true },
      leg ? { label: 'Mon trajet', to: '/mon-trajet' } : { label: 'Voir sur la carte', to: `/?line=${encodeURIComponent(lineId)}&stop=${encodeURIComponent(stopId)}` }
    ];
  };

  // « Préviens-moi quand il arrive » : une alerte unique pour un bus attendu à un arrêt
  const [busAlert, setBusAlert] = useState(() => load('gb_bus_alert', null)); // { lineId, dir, stopId, at }
  useEffect(() => { store('gb_bus_alert', busAlert); }, [busAlert]);
  useEffect(() => {
    if (!network || !busAlert) return undefined;
    if (Date.now() - busAlert.at > 2 * 3600_000) { setBusAlert(null); return undefined; } // oubliée après 2 h
    const check = async () => {
      const arr = await api.arrivals(busAlert.stopId).catch(() => []);
      const mine = arr.filter((a) => a.lineId === busAlert.lineId && a.dir === busAlert.dir);
      const stop = network.stopsById.get(busAlert.stopId)?.name || 'ton arrêt';
      const acts = busActions(busAlert.lineId, busAlert.dir, busAlert.stopId);
      const here = mine.find((a) => a.atStop || (!a.scheduled && a.etaSec <= 45));
      if (here) {
        notify('bus', `Le ${here.lineId} est là !`, `Il est à ${stop} en ce moment${here.departSec > 60 ? ` (départ dans ${fmtMin(here.departSec)})` : ''}. Monte, puis touche « Je monte ».`, `alert:here:${here.vehicleId}`, alertUrl(here.lineId, busAlert.stopId), acts);
        setBusAlert(null);
        return;
      }
      const near = mine.find((a) => a.etaSec <= 300 && !(a.scheduled && a.etaSec > 120));
      if (near && busAlert.warned !== near.vehicleId) {
        notify('bus', `Le ${near.lineId} arrive !`, `${near.scheduled ? `Départ prévu bientôt vers ${stop}` : `Il est ${near.stopsAway <= 1 ? 'tout près' : `à ${near.stopsAway} arrêts`} de ${stop}`} : arrivée dans ${fmtMin(near.etaSec)}. Je te préviens encore quand il est à l'arrêt.`, `alert:near:${near.vehicleId}`, alertUrl(near.lineId, busAlert.stopId), acts);
        setBusAlert({ ...busAlert, warned: near.vehicleId });
      }
    };
    check();
    const t = setInterval(check, 8_000);
    // retour dans l'app (téléphone déverrouillé) : on revérifie tout de suite
    const onShow = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
  }, [network, busAlert, notify]);

  // « Réveille-moi à cet arrêt » : sans partager son trajet, une alerte quand le GPS arrive près de l'arrêt
  const [wakeAlert, setWakeAlert] = useState(() => load('gb_wake_alert', null)); // { stopId, prevStopId, lineId, at, armed }
  useEffect(() => { store('gb_wake_alert', wakeAlert); }, [wakeAlert]);
  useEffect(() => {
    if (!network || !wakeAlert || !location) return;
    if (Date.now() - wakeAlert.at > 3 * 3600_000) { setWakeAlert(null); return; } // oubliée après 3 h
    const stop = network.stopsById.get(wakeAlert.stopId);
    if (!stop) { setWakeAlert(null); return; }
    const d = distance(location, stop);
    // armé seulement une fois loin de l'arrêt : pas de réveil immédiat si on le règle en étant déjà tout près
    if (!wakeAlert.armed) { if (d > 600) setWakeAlert({ ...wakeAlert, armed: true }); return; }
    // un arrêt avant (à 150 m de l'arrêt précédent), sinon au plus tard à 400 m de l'arrêt
    const prev = wakeAlert.prevStopId && network.stopsById.get(wakeAlert.prevStopId);
    if (d > 400 && !(prev && distance(location, prev) < 150)) return;
    notify('wake', 'Réveille-toi, ton arrêt arrive !', `Prochain arrêt : ${stop.name}. Prépare-toi à descendre.`, `wakealert:${wakeAlert.stopId}:${wakeAlert.at}`, alertUrl(wakeAlert.lineId, wakeAlert.stopId), [{ label: 'Voir où je suis', to: `/?stop=${encodeURIComponent(wakeAlert.stopId)}` }]);
    setWakeAlert(null);
  }, [network, wakeAlert, location, notify]);

  // « Tu es dans le 81 ? » : après 2 à 3 min à vitesse de bus (sans partager), la trace GPS est comparée
  // aux tracés des lignes proches par le serveur. La trace reste dans le téléphone (3 min au plus).
  const gpsTrace = useRef([]);
  const lastNudge = useRef(0);
  const refused = useRef(new Map()); // ligne -> refusée jusqu'à
  const lastDetect = useRef(0);
  useEffect(() => {
    if (!location || location.source !== 'gps' || trip) { if (trip) gpsTrace.current = []; return; }
    const now = Date.now();
    gpsTrace.current = [...gpsTrace.current.filter((p) => now - p.t <= 180_000), { lat: location.lat, lng: location.lng, t: now }];
    if (!network || !settings.notif.rappel || now - lastNudge.current < 30 * 60_000 || now - lastDetect.current < 30_000) return;
    const tr = gpsTrace.current;
    if (tr.length < 6 || now - tr[0].t < 120_000 || distance(tr[0], tr[tr.length - 1]) < 400) return;
    lastDetect.current = now;
    api.detectLine(tr).then(({ candidates }) => {
      const c = (candidates || []).find((x) => (refused.current.get(x.lineId) || 0) < Date.now());
      if (!c || tripRef.current) return;
      lastNudge.current = Date.now();
      const others = candidates.filter((x) => x.lineId !== c.lineId).map((x) => x.lineId);
      setToast({
        title: `Tu es dans le ${c.lineId} ?`,
        body: `On dirait que tu roules sur la ligne ${c.lineId}${others.length ? ` (ou ${others.join(', ')})` : ''}. Partage ton trajet pour aider les autres.`,
        actions: [
          { label: `Oui, le ${c.lineId}`, to: `/trajet?line=${encodeURIComponent(c.lineId)}&dir=${c.dir}&auto=1` },
          { label: 'Non', onClick: () => refused.current.set(c.lineId, Date.now() + 60 * 60_000) }
        ]
      });
    }).catch(() => {});
  }, [location, network, trip, settings.notif.rappel]);

  // --- Trajet partagé ---------------------------------------------------------------------
  const startTrip = useCallback((lineId, dir, destId, opts = {}) => new Promise((resolve, reject) => {
    const s = socketRef.current;
    if (!s?.connected) return reject(new Error('Pas de connexion au serveur. Vérifie ta connexion internet.'));
    const auto = dir == null; // sens détecté par le GPS
    const timer = setTimeout(() => reject(new Error('Le serveur ne répond pas.')), 10_000);
    s.emit('trip:start', { lineId, dir: auto ? null : dir }, (out) => {
      clearTimeout(timer);
      if (out?.session) { ensureSession(true).catch(() => {}); return reject(new Error('Connexion renouvelée : réessaie dans un instant.')); }
      if (out?.error) return reject(new Error(out.error));
      // en attendant le GPS : le sens dont le tracé passe le plus près de moi
      let d = auto ? out.dir : dir;
      if (d == null) {
        const line = network.linesById.get(lineId);
        const loc = locationRef.current;
        d = loc ? [...line.directions].sort((a, b) => project(network.geoms.get(`${lineId}:${a.dir}`).poly, loc).offset - project(network.geoms.get(`${lineId}:${b.dir}`).poly, loc).offset)[0].dir : line.directions[0].dir;
      }
      const g = network.geoms.get(`${lineId}:${d}`);
      const t = { lineId, dir: d, auto, destId: destId || g.stopIds[g.stopIds.length - 1], startedAt: Date.now(), woke: false, wake: !opts.noWake, ...opts };
      store('gb_trip', t);
      setTrip(t);
      resolve(t);
    });
  }), [network]);
  const locationRef = useRef(null);

  const endTrip = useCallback(() => new Promise((resolve) => {
    const s = socketRef.current;
    const done = (out) => {
      store('gb_trip', null);
      setTrip(null);
      refreshUser();
      resolve(out || { earned: 0 });
    };
    if (!s?.connected) return done();
    s.emit('trip:end', {}, done);
  }), [refreshUser]);

  const updateTrip = useCallback((patch) => {
    setTrip((t) => {
      if (!t) return t;
      const next = { ...t, ...patch };
      store('gb_trip', next);
      return next;
    });
  }, []);

  // Mode démo : le téléphone « avance » tout seul sur la ligne pendant le trajet
  useEffect(() => {
    if (!trip || settings.locMode !== 'demo' || !network) return;
    const g = network.geoms.get(`${trip.lineId}:${trip.dir}`);
    const startStop = network.stopsById.get(settings.demoStop) || network.stopsById.get(network.defaultStop);
    let progress = startStop ? project(g.poly, startStop).progress : 0;
    const tick = () => {
      progress = Math.min(g.poly.length, progress + 30);
      const p = pointAt(g.poly, progress);
      setLocation({ ...p, source: 'demo', t: Date.now() });
    };
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
  }, [trip?.lineId, trip?.dir, trip?.startedAt, settings.locMode, settings.demoStop, network]); // eslint-disable-line react-hooks/exhaustive-deps

  // Où en est le trajet, vu par le serveur : { dir, currentStop, nextStop, etas, askStillIn, askDir… }
  const [tripLive, setTripLive] = useState(null);
  useEffect(() => { if (!trip) setTripLive(null); }, [trip]);

  // Envoi de la position au serveur (toutes les 4 s maximum)
  const lastSent = useRef({ t: 0, at: null });
  locationRef.current = location;
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (!trip) return undefined;
    const t = setInterval(() => setBeat((n) => n + 1), 10_000); // au moins toutes les 10 s
    return () => clearInterval(t);
  }, [trip]);
  useEffect(() => {
    if (!trip || !location) return;
    const now = Date.now();
    const dt = now - lastSent.current.t;
    const moved = lastSent.current.at ? distance(lastSent.current.at, location) : Infinity;
    // GPS figé depuis plus de 30 s : rien à envoyer (le bus passe en « Estimé »)
    if (location.source === 'gps' && location.t && now - location.t > 30_000) return;
    if (!(dt >= 5000 || (moved >= 30 && dt >= 2000))) return;
    lastSent.current = { t: now, at: { lat: location.lat, lng: location.lng } };
    socketRef.current?.emit('trip:pos', { lat: location.lat, lng: location.lng }, (out) => {
      if (!out || out.error) return;
      setTripLive(out);
      // sens corrigé d'après le GPS : on suit le bon sens, et l'arrêt de descente aussi
      const t = tripRef.current;
      if (t && network && out.dir != null && out.dir !== t.dir && (out.dirChanged || (t.auto && out.dirSure))) {
        const g = network.geoms.get(`${t.lineId}:${out.dir}`);
        const st = network.stopsById.get(t.destId)?.station;
        const dest = g?.stopIds.find((id) => id === t.destId || network.stopsById.get(id)?.station === st) || g?.stopIds[g.stopIds.length - 1];
        const userDest = t.destId !== network.geoms.get(`${t.lineId}:${t.dir}`)?.stopIds.slice(-1)[0];
        updateTrip({ dir: out.dir, destId: userDest ? dest : g.stopIds[g.stopIds.length - 1] });
        if (out.dirChanged) setToast({ title: 'Sens corrigé', body: `D'après ton GPS, ton bus va vers ${network.stopsById.get(g.stopIds[g.stopIds.length - 1])?.name}.` });
      }
    });
  }, [trip, location, beat]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sens choisi pendant le trajet (quand le GPS hésite)
  const setTripDir = useCallback((dir) => {
    const t = tripRef.current;
    if (!t || !network) return;
    const g = network.geoms.get(`${t.lineId}:${dir}`);
    const st = network.stopsById.get(t.destId)?.station;
    const dest = g?.stopIds.find((id) => id === t.destId || network.stopsById.get(id)?.station === st) || g?.stopIds[g.stopIds.length - 1];
    updateTrip({ dir, destId: dest, auto: false }); // choisi par le passager
    setTripLive((x) => (x ? { ...x, dir, askDir: false } : x));
    socketRef.current?.emit('trip:dir', { dir });
  }, [network, updateTrip]);

  // « Le bus a changé d'itinéraire, je suis bien dedans » : suivi sur sa vraie route (gardé après reconnexion)
  const setDetour = useCallback(() => {
    updateTrip({ detour: true });
    setTripLive((x) => (x ? { ...x, detour: true, far: false, askStillIn: false } : x));
    socketRef.current?.emit('trip:detour', { on: true });
  }, [updateTrip]);

  // « Oui, je suis toujours dans le bus »
  const stillIn = useCallback(() => {
    setTripLive((x) => (x ? { ...x, askStillIn: false } : x));
    socketRef.current?.emit('trip:still', {});
  }, []);

  // Progression du trajet + réveil avant l'arrêt
  const tripInfo = useMemo(() => {
    if (!trip || !network || !location) return null;
    const g = network.geoms.get(`${trip.lineId}:${trip.dir}`);
    if (!g) return null;
    const { progress, offset } = project(g.poly, location);
    const destIdx = Math.max(stopIndex(network, g, trip.destId), 0);
    const destProg = g.stopProgress[destIdx];
    const remaining = g.stopIds
      .map((id, i) => ({ id, i, prog: g.stopProgress[i] }))
      .filter((s) => s.prog > progress + 30 && s.i <= destIdx);
    const myBus = vehicles
      .filter((v) => !v.estimated && v.lineId === trip.lineId && v.dir === trip.dir)
      .sort((a, b) => Math.abs(a.progress - progress) - Math.abs(b.progress - progress))[0];
    const speed = myBus?.speed && myBus.speed > 1 ? myBus.speed : 5;
    const leftM = Math.max(0, destProg - progress);
    const etaSec = leftM / speed + Math.max(0, remaining.length - 1) * 40;
    return {
      progress, offset, onRoute: offset < 400, destIdx, remaining, etaSec,
      ratio: g.poly.length ? Math.min(1, progress / Math.max(1, destProg)) : 0,
      riders: myBus ? myBus.riders : 1,
      arrived: leftM < 60
    };
  }, [trip, network, location, vehicles]);

  useEffect(() => {
    if (!trip || !tripInfo || trip.woke || !settings.notif.wake || !trip.wake) return;
    const before = trip.wakeBefore || 1;
    if (tripInfo.remaining.length <= before) {
      updateTrip({ woke: true });
      const name = network.stopsById.get(trip.destId)?.name;
      notify('wake', 'Réveille-toi, ton arrêt arrive !', before > 1 && tripInfo.remaining.length > 1 ? `Plus que ${tripInfo.remaining.length} arrêts avant ${name}. Prépare-toi à descendre.` : `Prochain arrêt : ${name}. Prépare-toi à descendre.`);
    }
  }, [trip, tripInfo, settings.notif.wake, network, notify, updateTrip]);

  const value = {
    uid, network, netError, vehicles, reports, connected, user, refreshUser, favorites, saveFavorites, updateProfile,
    onboarded, finishOnboarding, settings, setSettings, favLines, toggleFavLine,
    location, locStatus, trip, tripInfo, tripLive, stillIn, setTripDir, setDetour, startTrip, endTrip, updateTrip,
    notifications, notify, toast, setToast, setNotifications, watched, busAlert, setBusAlert, wakeAlert, setWakeAlert, plan, setPlan
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
