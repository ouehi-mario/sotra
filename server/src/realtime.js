import { LINES } from './data/network.js';
import { bearing as bearingDeg, distance, pointAt, project } from './geo.js';
import {
  allGeometries, geom, indexInGeom, inService, linesById, nearestStops, nextServiceStart, speedMs, stopsById, travelSec
} from './network.js';
import { clusterByProgress, OFF_ROUTE_M, riderStatus, SAME_BUS_M, smoothedSpeed, trackPoint } from './live.js';

/** Passagers d'un bus dévié : regroupés par distance réelle (le tracé ne sert plus), à moins de SAME_BUS_M. */
function clusterByDistance(list) {
  const out = [];
  for (const r of list) {
    const c = out.find((k) => distance(k[0], r) < SAME_BUS_M);
    if (c) c.push(r); else out.push([r]);
  }
  return out;
}
import { recordDetour } from './detours.js';
import { track, trackLine } from './stats.js';
import { addPoints, getUser, isEstablished, reports as storedReports, save, setReports } from './store.js';

// ---------------------------------------------------------------------------
// Paramètres
// ---------------------------------------------------------------------------
const RIDER_TIMEOUT_MS = 60_000; // un passager sans nouvelle position depuis 60 s est ignoré
const MAX_OFFSET_M = 400; // au-delà, le passager n'est pas sur la ligne
const POINTS_PER_MIN = 2;
const POINTS_TRIP = 10;
const MIN_STOPS_FOR_POINTS = 3; // points accordés seulement après 3 arrêts parcourus
// Itinéraire modifié confirmé : loin du tracé, la distance roulée à vitesse de bus compte en arrêts
const DETOUR_MIN_SPEED_MS = 2.5; // 9 km/h : en dessous, on ne compte pas (à pied, à l'arrêt)
// Abidjan et alentours : une position hors de cette zone n'est pas plausible
const AREA = { minLat: 4.9, maxLat: 5.8, minLng: -4.6, maxLng: -3.5 };
const MAX_SPEED_MS = 40; // 144 km/h : au-delà, saut GPS ignoré
const MIN_INTERVAL_MS = 1500; // au plus une position toutes les 1,5 s
const POINTS_REPORT = 10;
const POINTS_CONFIRMED = 2;

export const REPORT_TYPES = {
  plein: { label: 'Bus plein', ttlMin: 10 },
  libre: { label: 'Places libres', ttlMin: 10 },
  bouchon: { label: 'Embouteillage', ttlMin: 30 },
  panne: { label: 'Panne / accident', ttlMin: 45 },
  inonde: { label: 'Route inondée', ttlMin: 120 },
  arret: { label: 'Arrêt déplacé', ttlMin: 7 * 24 * 60 },
  controleur: { label: 'Contrôleur', ttlMin: 20 }
};

// ---------------------------------------------------------------------------
// État en mémoire
// ---------------------------------------------------------------------------
/**
 * socketId -> trajet en direct (« live_trip »), gardé en mémoire seulement :
 * { socketId, userId (identifiant anonyme de l'appareil), lineId, dir, dirChosen, status,
 *   lat, lng, progress (m depuis le terminus), offset, currentStop, startedAt, t (dernière position),
 *   history (positions des 3 dernières minutes), stopsDone, earned, helped }.
 * Les positions brutes disparaissent avec le trajet (fin, ou 2 min après une coupure).
 */
const riders = new Map();
const lastReportAt = new Map(); // userId -> timestamp
const REPORTS_PAID_PER_DAY = 5; // signalements récompensés par jour et par compte
const CONFIRMS_PAID_PER_REPORT = 5; // confirmations qui rapportent des points à l'auteur, par signalement
const inArea = (lat, lng) => lat >= AREA.minLat && lat <= AREA.maxLat && lng >= AREA.minLng && lng <= AREA.maxLng;
/** userId -> trajet interrompu par une coupure de connexion, en attente de reconnexion */
const paused = new Map();
// écran éteint ou réseau coupé dans le bus : le trajet (arrêts parcourus, points) attend 10 min la reconnexion
const RESUME_WINDOW_MS = 10 * 60_000;

// ---------------------------------------------------------------------------
// Passagers (trajets partagés)
// ---------------------------------------------------------------------------
export function startTrip(socketId, { userId, lineId, dir, detour }, now = Date.now()) {
  // sens : celui choisi par le passager, ou null = détecté d'après son GPS
  const chosen = dir === null || dir === undefined || dir === 'auto' || dir === '' ? null : Number(dir);
  if (!linesById.has(String(lineId)) || (chosen != null && !geom(String(lineId), chosen))) return { error: 'Cette ligne n\'existe pas. Vérifie le numéro sur le bus.' };
  if (linesById.get(String(lineId)).suspended) return { error: `La ligne ${lineId} est suspendue.` };
  const user = getUser(userId);
  if (!user) return { error: 'Utilisateur inconnu' };
  // un seul trajet actif par appareil : un autre onglet / une ancienne connexion le reprend
  let other = null;
  for (const [sid, x] of riders) if (x.userId === user.id && sid !== socketId) { other = x; riders.delete(sid); }
  // Reconnexion pendant un trajet : on reprend le même trajet (même heure de départ,
  // bonus compté une seule fois) au lieu d'en recommencer un.
  const p = paused.get(user.id);
  let resumed = null;
  if (p) {
    clearTimeout(p.timer);
    paused.delete(user.id);
    if (p.rider.lineId === String(lineId) && (chosen == null || p.rider.dir === chosen)) resumed = p.rider;
    else finishTrip(p.rider);
  }
  if (other) {
    if (!resumed && other.lineId === String(lineId)) resumed = other;
    else if (other !== resumed) finishTrip(other);
  }
  riders.set(socketId, {
    socketId,
    userId: user.id,
    lineId: String(lineId),
    dir: chosen ?? resumed?.dir ?? null,
    dirChosen: chosen,
    startedAt: resumed?.startedAt ?? now,
    lastCredit: resumed?.lastCredit ?? now,
    history: resumed?.history ?? [],
    offRouteSince: null,
    detour: Boolean(detour || resumed?.detour), // itinéraire modifié, confirmé par le passager
    detourLog: resumed?.detourLog, // déviation en cours d'enregistrement (detours.js)
    status: 'actif',
    stopSpan: resumed?.stopSpan ?? null, // { dir, first, max } : index des arrêts parcourus
    stopsDone: resumed?.stopsDone ?? 0,
    detourM: resumed?.detourM ?? 0, // mètres roulés hors du tracé pendant un itinéraire modifié
    detourBase: resumed?.detourBase ?? 0, // arrêts déjà comptés au début de cette déviation
    pending: resumed?.pending ?? 0, // points en attente des 3 premiers arrêts
    earned: resumed?.earned ?? 0,
    helped: resumed?.helped ?? 0
  });
  return { ok: true, resumed: Boolean(resumed), dir: chosen ?? resumed?.dir ?? null };
}

/**
 * Nouvelle position GPS d'un passager : projetée sur le tracé, sens détecté / vérifié,
 * arrêt actuel, prochain arrêt, temps d'arrivée, et « Tu es toujours dans le bus ? » s'il s'en éloigne.
 */
export function updateTripPosition(socketId, { lat, lng }, now = Date.now()) {
  const r = riders.get(socketId);
  if (!r) return null;
  // contrôles : coordonnées plausibles, pas plus d'une position toutes les 1,5 s, pas de saut impossible
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < AREA.minLat || lat > AREA.maxLat || lng < AREA.minLng || lng > AREA.maxLng) {
    return { error: 'Position hors d\'Abidjan', rejected: 'zone' };
  }
  const status = () => ({ ...riderStatus(r, now, { factor: speedFactor(r.lineId) }), ...tripTotals(r) });
  if (r.t && now - r.t < MIN_INTERVAL_MS) return { ...status(), rejected: 'frequence' };
  if (r.t && distance(r, { lat, lng }) / ((now - r.t) / 1000) > MAX_SPEED_MS) return { ...status(), rejected: 'vitesse' };

  const prev = r.t ? { lat: r.lat, lng: r.lng, t: r.t } : null;
  const { dirChanged } = trackPoint(r, { lat, lng }, now);
  const offset = r.offset;
  const onRoute = offset < MAX_OFFSET_M;
  recordDetour(r, { lat, lng, off: offset > OFF_ROUTE_M }, now);

  // arrêts parcourus depuis la montée (dans le sens actuel)
  const g = geom(r.lineId, r.dir);
  if (g && onRoute) {
    let idx = -1;
    g.stopProgress.forEach((sp, i) => { if (sp <= r.progress + 40) idx = i; });
    if (!r.stopSpan || r.stopSpan.dir !== r.dir) r.stopSpan = { dir: r.dir, first: idx, max: idx };
    r.stopSpan.max = Math.max(r.stopSpan.max, idx);
    r.currentStop = idx >= 0 ? g.stopIds[idx] : null;
  }
  // Itinéraire modifié confirmé et bus loin du tracé : les arrêts de la ligne ne se voient plus,
  // on compte la distance roulée à vitesse de bus, en arrêts de longueur moyenne pour cette ligne
  // (de retour sur le tracé, la position sur la ligne fait foi : elle compte déjà les arrêts sautés)
  const span = Math.max(0, r.stopSpan ? r.stopSpan.max - r.stopSpan.first : 0);
  if (onRoute) {
    r.detourM = 0;
    r.stopsDone = Math.max(r.stopsDone || 0, span);
  } else if (r.detour && prev && g?.stopProgress.length > 1) {
    const d = distance(prev, { lat, lng });
    if (!r.detourM) r.detourBase = r.stopsDone || 0;
    if (d / ((now - prev.t) / 1000) >= DETOUR_MIN_SPEED_MS) r.detourM = (r.detourM || 0) + d;
    const spacing = g.stopProgress[g.stopProgress.length - 1] / (g.stopProgress.length - 1);
    r.stopsDone = Math.max(r.stopsDone || 0, r.detourBase + Math.floor(r.detourM / spacing));
  }

  // Points : 2 par minute de partage, accordés seulement après 3 arrêts parcourus
  if (now - r.lastCredit >= 60_000) {
    const mins = Math.floor((now - r.lastCredit) / 60_000);
    if (onRoute || r.detour) {
      r.pending += mins * POINTS_PER_MIN;
      r.helpedPending = (r.helpedPending || 0) + mins * Math.max(1, Math.min(50, watchers - 1));
      r.sharePending = (r.sharePending || 0) + mins * 60;
    }
    r.lastCredit += mins * 60_000;
  }
  if (r.pending && r.stopsDone >= MIN_STOPS_FOR_POINTS) {
    const user = getUser(r.userId, false);
    if (user) {
      addPoints(user, r.pending);
      user.shareSeconds += r.sharePending || 0;
      user.helped += r.helpedPending || 0;
      save();
    }
    r.earned += r.pending;
    r.helped += r.helpedPending || 0;
    r.pending = 0;
    r.helpedPending = 0;
    r.sharePending = 0;
  }
  return { ...status(), dirChanged };
}

/** Ce que le trajet a rapporté jusqu'ici. */
const tripTotals = (r) => ({ stopsDone: r.stopsDone || 0, earned: r.earned || 0, pendingPoints: r.pending || 0, helped: r.helped || 0 });

/** « Oui, je suis toujours dans le bus » : on ne redemande pas avant 2 min. */
export function confirmStillIn(socketId, now = Date.now()) {
  const r = riders.get(socketId);
  if (!r) return null;
  if (r.offRouteSince) r.offRouteSince = now;
  return { ok: true };
}

/**
 * « Le bus a changé d'itinéraire, je suis bien dedans » : on le suit sur sa vraie route
 * (la SOTRA modifie des tracés sans que l'app le sache).
 */
export function setRiderDetour(socketId, on = true, now = Date.now()) {
  const r = riders.get(socketId);
  if (!r) return { error: 'Pas de trajet en cours' };
  r.detour = Boolean(on);
  if (r.offRouteSince) r.offRouteSince = now;
  return { ok: true };
}

/** Le passager donne le sens (quand le GPS hésitait). */
export function setRiderDir(socketId, dir) {
  const r = riders.get(socketId);
  if (!r || !geom(r.lineId, Number(dir))) return { error: 'Sens inconnu' };
  r.dir = Number(dir);
  r.dirChosen = Number(dir);
  // le choix du passager compte : la détection repart de maintenant (l'historique ne l'annule pas),
  // seul un vrai trajet dans l'autre sens pourra encore le corriger
  const last = r.history?.[r.history.length - 1];
  r.history = last ? [last] : [];
  r.dirSure = false;
  if (last?.proj[r.dir]) Object.assign(r, { progress: last.proj[r.dir].progress, offset: last.proj[r.dir].offset });
  return { ok: true };
}

/** État d'un passager (tests, débogage). */
export function riderState(socketId, now = Date.now()) {
  const r = riders.get(socketId);
  return r ? riderStatus(r, now, { factor: speedFactor(r.lineId) }) : null;
}

/** « Je descends » : fin immédiate du trajet. */
export function endTrip(socketId) {
  const r = riders.get(socketId);
  if (!r) return null;
  riders.delete(socketId);
  return finishTrip(r);
}

/** Connexion perdue : le trajet est mis de côté, et terminé s'il n'y a pas de reconnexion à temps. */
export function pauseTrip(socketId) {
  const r = riders.get(socketId);
  if (!r) return;
  riders.delete(socketId);
  const prev = paused.get(r.userId);
  if (prev) {
    clearTimeout(prev.timer);
    finishTrip(prev.rider);
  }
  const timer = setTimeout(() => {
    paused.delete(r.userId);
    finishTrip(r);
  }, RESUME_WINDOW_MS);
  timer.unref?.();
  paused.set(r.userId, { rider: r, timer });
}

function finishTrip(r) {
  const user = getUser(r.userId, false);
  const durationSec = Math.round((Date.now() - r.startedAt) / 1000);
  r.status = 'fini';
  let bonus = 0;
  // trajet compté (et bonus) seulement après au moins 3 arrêts parcourus
  if (user && (r.stopsDone || 0) >= MIN_STOPS_FOR_POINTS) {
    user.trips += 1;
    addPoints(user, POINTS_TRIP);
    track('trips', r.userId);
    trackLine(r.lineId, r.userId);
    bonus = POINTS_TRIP;
  }
  const out = { durationSec, earned: (r.earned || 0) + bonus, bonus, helped: r.helped || 0, stops: r.stopsDone || 0 };
  // vie privée : les positions brutes sont effacées à la fin du trajet
  r.history = [];
  delete r.lat;
  delete r.lng;
  return out;
}

/** Passagers qui partagent leur position en ce moment. */
export function liveRiders() {
  return [...riders.values()].map((r) => ({ userId: r.userId, lineId: r.lineId }));
}

export function riderCount() {
  return riders.size;
}

let watchers = 0;
export function setWatchers(n) {
  watchers = n;
}

// ---------------------------------------------------------------------------
// Signalements
// ---------------------------------------------------------------------------
function activeReports(now = Date.now()) {
  return storedReports().filter((r) => r.expiresAt > now);
}

export function cleanReports() {
  const now = Date.now();
  const list = storedReports();
  const keep = list.filter((r) => r.expiresAt > now);
  if (keep.length !== list.length) setReports(keep);
}

export function publicReports() {
  return activeReports().map(({ voters, userId, ...r }) => r);
}

/** Facteur de vitesse d'une ligne : ralentie s'il y a un bouchon signalé sur son tracé. */
export function speedFactor(lineId) {
  const jams = activeReports().filter((r) => r.type === 'bouchon');
  if (!jams.length) return 1;
  const g0 = geom(lineId, 0);
  const hit = jams.some((j) => project(g0.poly, j).offset < 300);
  return hit ? 0.5 : 1;
}

export function createReport({ userId, type, lat, lng, lineId, dir, detail }) {
  const now = Date.now();
  const user = getUser(userId);
  if (!user) return { error: 'Utilisateur inconnu' };
  if (!REPORT_TYPES[type]) return { error: 'Type de signalement inconnu' };
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { error: 'Position manquante' };
  if (!inArea(lat, lng)) return { error: 'Position hors d\'Abidjan' };
  if (now - (lastReportAt.get(user.id) || 0) < 30_000) return { error: 'Attends 30 secondes entre deux signalements' };

  // Même type déjà signalé à moins de 150 m : on le confirme au lieu d'en créer un autre
  const dup = activeReports().find((r) => r.type === type && distance(r, { lat, lng }) < 150);
  if (dup) return voteReport({ userId, reportId: dup.id, still: true });

  const report = {
    id: `r${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    type,
    label: REPORT_TYPES[type].label,
    lat,
    lng,
    detail: String(detail || '').slice(0, 140),
    createdAt: now,
    expiresAt: now + REPORT_TYPES[type].ttlMin * 60_000,
    confirms: 0,
    denies: 0,
    userId: user.id,
    voters: [user.id]
  };

  // Un contrôleur ou un arrêt déplacé est rattaché à l'arrêt le plus proche
  const [stop] = nearestStops(lat, lng, 1);
  if (stop && stop.distance < 400) {
    report.stopId = stop.id;
    report.stopName = stop.name;
    if (type === 'controleur') {
      report.lat = stop.lat;
      report.lng = stop.lng;
    }
  }
  if (lineId && linesById.has(String(lineId))) {
    report.lineId = String(lineId);
    report.dir = Number(dir) === 1 ? 1 : 0;
    report.progress = project(geom(report.lineId, report.dir).poly, { lat, lng }).progress;
  }

  setReports([...storedReports(), report]);
  lastReportAt.set(user.id, now);
  user.reports += 1;
  // points : seulement les premiers signalements du jour (au-delà, ils comptent mais ne rapportent rien)
  const day = new Date(now).toISOString().slice(0, 10);
  if (user.reportDay?.day !== day) user.reportDay = { day, n: 0 };
  user.reportDay.n += 1;
  const earned = user.reportDay.n <= REPORTS_PAID_PER_DAY ? addPoints(user, POINTS_REPORT, now) : 0;
  track('reports', user.id);
  return { ok: true, report: publicReport(report), earned };
}

const publicReport = ({ voters, userId, ...r }) => r;

/** « Toujours là » (still=true) ou « Fini » (still=false). */
export function voteReport({ userId, reportId, still }) {
  const user = getUser(userId);
  if (!user) return { error: 'Utilisateur inconnu' };
  const list = storedReports();
  const r = list.find((x) => x.id === reportId && x.expiresAt > Date.now());
  if (!r) return { error: 'Signalement expiré' };
  if (r.voters.includes(user.id)) return { ok: true, report: publicReport(r), already: true };
  r.voters.push(user.id);
  const ttl = REPORT_TYPES[r.type].ttlMin * 60_000;
  if (still) {
    r.confirms += 1;
    // prolonge la durée de vie, sans dépasser 2 fois la durée normale
    r.expiresAt = Math.min(Date.now() + ttl, r.createdAt + 2 * ttl, Math.max(r.expiresAt, Date.now() + ttl / 2));
    // l'auteur n'est récompensé que par des comptes établis (pas par des faux comptes créés à la chaîne),
    // et au plus CONFIRMS_PAID_PER_REPORT fois par signalement
    const author = getUser(r.userId, false);
    if (author && author.id !== user.id && isEstablished(user) && (r.paidConfirms || 0) < CONFIRMS_PAID_PER_REPORT) {
      r.paidConfirms = (r.paidConfirms || 0) + 1;
      addPoints(author, POINTS_CONFIRMED);
    }
  } else {
    r.denies += 1;
    if (r.denies >= 2 && r.denies > r.confirms) {
      r.expiresAt = Date.now(); // retiré
      const author = getUser(r.userId, false);
      if (author) author.trust = Math.max(0.2, author.trust - 0.1);
    }
  }
  if (isEstablished(user)) addPoints(user, 1);
  track('votes', user.id);
  setReports(list);
  return { ok: true, report: publicReport(r) };
}

// ---------------------------------------------------------------------------
// Bus : positions en direct + bus estimés
// ---------------------------------------------------------------------------
function measuredSpeed(members) {
  const speeds = members.map(smoothedSpeed).filter((v) => v != null);
  if (!speeds.length) return null;
  speeds.sort((a, b) => a - b);
  const s = speeds[Math.floor(speeds.length / 2)];
  return Math.max(1, Math.min(20, s));
}

function occupancyFor(lineId, dir, progress, now) {
  const recent = activeReports(now)
    .filter((r) => (r.type === 'plein' || r.type === 'libre') && r.lineId === lineId && r.dir === dir)
    .sort((a, b) => b.createdAt - a.createdAt);
  for (const r of recent) {
    const moved = ((now - r.createdAt) / 1000) * speedMs();
    if (Math.abs(progress - (r.progress + moved)) < 600) return r.type;
  }
  return null;
}

/** Heure du dernier départ prévu au terminus (estimation : un bus toutes les headwayMin minutes). */
function lastDeparture(line, dir, now) {
  const headway = line.headwayMin * 60_000;
  // décalage stable propre à chaque ligne (marche aussi avec des numéros comme « 81A »)
  let seed = 0;
  for (const ch of String(line.id)) seed = (seed * 31 + ch.charCodeAt(0)) % 1_000_003;
  const offset = (seed * 97_000 + (dir * headway) / 2) % headway;
  return Math.floor((now - offset) / headway) * headway + offset;
}

/** Calcule tous les bus visibles. */
export function computeVehicles(now = Date.now()) {
  const vehicles = [];
  for (const g of allGeometries()) {
    const line = linesById.get(g.lineId);
    if (line.suspended) continue; // ligne suspendue : aucun bus
    const factor = speedFactor(g.lineId);
    const onLine = [...riders.values()]
      // sens sûr (détecté) ou donné par le passager : pas de bus affiché dans le mauvais sens
      .filter((r) => r.lineId === g.lineId && r.dir === g.dir && (r.dirSure || r.dirChosen != null) && r.t && now - r.t < RIDER_TIMEOUT_MS);
    // bus dévié (confirmé par un passager) et hors du tracé : affiché là où il est vraiment, pas sur l'ancien tracé
    const detoured = onLine.filter((r) => r.detour && r.offset > OFF_ROUTE_M);
    const live = onLine.filter((r) => !detoured.includes(r) && r.offset < MAX_OFFSET_M);
    for (const c of clusterByDistance(detoured)) {
      const lat = c.reduce((s, r) => s + r.lat, 0) / c.length;
      const lng = c.reduce((s, r) => s + r.lng, 0) / c.length;
      const h = c[0].history || [];
      const a = h[h.length - 2], b = h[h.length - 1];
      const v = makeVehicle(g, line, {
        id: `live-${[...c.map((r) => r.socketId)].sort()[0]}`,
        progress: c.reduce((s, r) => s + r.progress, 0) / c.length,
        speed: measuredSpeed(c) ?? g.speed * factor,
        riders: c.length,
        estimated: false,
        updatedAt: Math.max(...c.map((r) => r.t))
      }, now);
      vehicles.push({ ...v, lat, lng, heading: a && b ? Math.round(bearingDeg(a, b)) : v.heading, detour: true });
    }

    // Regroupement des passagers proches (même ligne, même sens, moins de 150 m) = un même bus
    const clusters = clusterByProgress(live);
    for (const c of clusters) {
      const progress = c.reduce((s, r) => s + r.progress, 0) / c.length;
      const speed = measuredSpeed(c) ?? g.speed * factor;
      vehicles.push(makeVehicle(g, line, {
        id: `live-${[...c.map((r) => r.socketId)].sort()[0]}`,
        progress,
        speed,
        riders: c.length,
        estimated: false,
        updatedAt: Math.max(...c.map((r) => r.t))
      }, now));
    }

    // Bus estimés d'après les horaires, là où aucun passager ne partage
    const livePos = clusters.map((c) => c.reduce((s, r) => s + r.progress, 0) / c.length);
    if (inService(line, now)) {
      const headway = line.headwayMin * 60_000;
      const fullSec = travelSec(g, 0, g.poly.length, factor);
      const effSpeed = g.poly.length / fullSec;
      const base = lastDeparture(line, g.dir, now);
      for (let k = 0; k < 20; k++) {
        const dep = base - k * headway;
        const progress = ((now - dep) / 1000) * effSpeed;
        if (progress > g.poly.length) break;
        if (progress < 0) continue;
        if (livePos.some((lp) => Math.abs(lp - progress) < 1500)) continue; // déjà vu en direct
        vehicles.push(makeVehicle(g, line, { id: `est-${g.lineId}-${g.dir}-${dep}`, progress, speed: effSpeed, riders: 0, estimated: true, updatedAt: now }, now));
      }
    }
    // Le bus qui attend au terminus avant de repartir (il ne disparaît pas en arrivant) :
    // visible jusqu'à 10 min avant son départ, avec le même identifiant qu'une fois parti
    const nextDep = lastDeparture(line, g.dir, now) + line.headwayMin * 60_000;
    const waitMs = nextDep - now;
    if (waitMs > 0 && waitMs <= Math.min(line.headwayMin * 60_000, 10 * 60_000) && inService(line, nextDep) && !livePos.some((lp) => lp < 300)) {
      vehicles.push({
        ...makeVehicle(g, line, { id: `est-${g.lineId}-${g.dir}-${nextDep}`, progress: 0, speed: 0, riders: 0, estimated: true, updatedAt: now }, now),
        waiting: true,
        departAt: nextDep
      });
    }
  }
  return vehicles;
}

function makeVehicle(g, line, v, now) {
  const p = pointAt(g.poly, v.progress);
  const nextIdx = g.stopProgress.findIndex((sp) => sp > v.progress + 20);
  const next = nextIdx >= 0 ? g.stopIds[nextIdx] : null;
  return {
    id: v.id,
    lineId: line.id,
    color: line.color,
    dir: g.dir,
    lat: p.lat,
    lng: p.lng,
    heading: Math.round(p.heading),
    progress: Math.round(v.progress),
    speed: v.speed,
    riders: v.riders,
    estimated: v.estimated,
    occupancy: occupancyFor(line.id, g.dir, v.progress, now),
    nextStopId: next,
    nextStopName: next ? stopsById.get(next).name : null,
    updatedAt: v.updatedAt
  };
}

/** Prochains passages à un arrêt (toutes lignes). */
export function arrivals(stopId, vehicles = computeVehicles()) {
  const out = [];
  for (const line of LINES) {
    if (line.suspended) continue;
    for (const { dir } of line.directions) {
      const g = geom(line.id, dir);
      const idx = indexInGeom(g, stopId); // cet arrêt ou celui d'en face (même station)
      if (idx < 0 || idx === g.stopIds.length - 1) continue; // pas de départ au terminus d'arrivée
      const sp = g.stopProgress[idx];
      const factor = speedFactor(line.id);
      const before = out.length;
      for (const v of vehicles) {
        if (v.lineId !== line.id || v.dir !== dir || v.progress > sp + 60) continue;
        // à l'arrêt : de 20 m avant à 60 m après (il charge encore des passagers)
        const atStop = v.progress > sp - 20;
        // bus qui attend au terminus : il part à departAt
        const waitSec = v.waiting ? Math.max(0, (v.departAt - Date.now()) / 1000) : 0;
        const base = atStop ? 0 : travelSec(g, v.progress, sp, factor) + waitSec;
        const adj = v.estimated || !v.speed ? base : base * ((g.speed * factor) / v.speed);
        out.push({
          vehicleId: v.id,
          lineId: line.id,
          dir,
          color: line.color,
          estimated: v.estimated,
          riders: v.riders,
          occupancy: v.occupancy,
          stopsAway: atStop ? 0 : g.stopProgress.filter((p) => p > v.progress + 20 && p <= sp).length,
          etaSec: Math.round(adj),
          ...(atStop ? { atStop: true } : {}),
          ...(v.waiting ? { departSec: Math.round(waitSec) } : {})
        });
      }
      // Aucun bus en route vers cet arrêt : prochain départ prévu au terminus
      if (out.length === before) {
        const now = Date.now();
        const next = lastDeparture(line, dir, now) + line.headwayMin * 60_000;
        // hors service (la nuit) : premier départ du matin
        const dep = inService(line, now) && inService(line, next) ? next : nextServiceStart(line, inService(line, now) ? next : now);
        out.push({
          vehicleId: `sched-${line.id}-${dir}-${dep}`,
          lineId: line.id,
          dir,
          color: line.color,
          estimated: true,
          scheduled: true,
          riders: 0,
          occupancy: null,
          stopsAway: idx,
          etaSec: Math.round((dep - now) / 1000 + travelSec(g, 0, sp, factor))
        });
      }
    }
  }
  return out.sort((a, b) => a.etaSec - b.etaSec);
}

/**
 * Bus prévu à un arrêt pour un départ plus tard (« demain 6 h ») : le premier qui y passe à partir de at,
 * d'après la fréquence et les heures de service de la ligne. Ce n'est qu'une estimation.
 */
export function scheduledArrival(lineId, dir, stopId, at) {
  const line = linesById.get(lineId);
  const g = line && geom(lineId, dir);
  if (!g || line.suspended) return null;
  const idx = indexInGeom(g, stopId);
  if (idx < 0) return null;
  const travelMs = travelSec(g, 0, g.stopProgress[idx], 1) * 1000;
  let dep = lastDeparture(line, dir, at - travelMs) + line.headwayMin * 60_000;
  if (!inService(line, dep)) dep = nextServiceStart(line, dep);
  const time = Math.round(dep + travelMs);
  return {
    vehicleId: `plan-${lineId}-${dir}-${dep}`,
    lineId,
    dir,
    color: line.color,
    estimated: true,
    scheduled: true,
    riders: 0,
    occupancy: null,
    stopsAway: idx,
    atTime: time,
    etaSec: Math.round((time - Date.now()) / 1000)
  };
}

/** Détail d'une ligne dans un sens : arrêts, bus, temps d'attente. */
export function lineStatus(lineId, dir, vehicles = computeVehicles()) {
  const g = geom(lineId, dir);
  if (!g) return null;
  const vs = vehicles.filter((v) => v.lineId === lineId && v.dir === dir);
  const factor = speedFactor(lineId);
  const stops = g.stopIds.map((id, i) => {
    const sp = g.stopProgress[i];
    const coming = vs.filter((v) => v.progress <= sp - 20).sort((a, b) => b.progress - a.progress)[0];
    const etaSec = coming ? Math.round(travelSec(g, coming.progress, sp, factor)) : null;
    // un bus se trouve entre l'arrêt i et i+1
    const between = vs.filter((v) => v.progress >= sp - 20 && (i === g.stopIds.length - 1 || v.progress < g.stopProgress[i + 1] - 20));
    const s = stopsById.get(id);
    return { id, name: s.name, lat: s.lat, lng: s.lng, etaSec, buses: between.map((v) => ({ id: v.id, riders: v.riders, estimated: v.estimated, occupancy: v.occupancy })) };
  });
  return { lineId, dir, stops, vehicles: vs.length, live: vs.filter((v) => !v.estimated).length };
}
