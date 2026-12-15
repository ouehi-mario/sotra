// Stockage simple dans un fichier JSON (suffisant pour démarrer).
// Pour la production : passer à PostgreSQL + PostGIS.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRef } from './network.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const file = process.env.DB_FILE || path.join(dir, 'db.json');

const empty = { users: {}, reports: [] };
let db = empty;
try {
  db = { ...empty, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
} catch {
  db = structuredClone(empty);
}

let timer = null;
export function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(db, null, 2));
  }, 500);
}

export const LEVELS = [
  { min: 0, name: 'Passager' },
  { min: 300, name: 'Guide' },
  { min: 1000, name: 'Chef de ligne' },
  { min: 2000, name: 'Roi de la ligne' }
];

export const REWARDS = [
  { id: 'credit500', label: 'Crédit téléphone 500 F', cost: 1000 },
  { id: 'data1go', label: 'Pass data 1 Go', cost: 2000 },
  { id: 'ticket', label: 'Ticket de bus offert', cost: 600 }
];

const ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export function getUser(id, create = true) {
  if (!ID_RE.test(String(id || ''))) return null;
  if (!db.users[id] && create) {
    db.users[id] = {
      id,
      name: 'Passager',
      commune: 'Yopougon',
      points: 0,
      trips: 0,
      reports: 0,
      helped: 0,
      shareSeconds: 0,
      trust: 1,
      favorites: [],
      redeemed: [],
      createdAt: Date.now()
    };
    save();
  }
  return db.users[id] || null;
}

export const allUsers = () => Object.values(db.users);

/** Compteurs d'un jour pour les indicateurs du propriétaire. */
export function statsDay(key) {
  db.stats ??= { days: {} };
  return (db.stats.days[key] ??= {});
}
export const statsDays = () => db.stats?.days || {};

/** Déviations confirmées par les passagers, par ligne et sens (anonymes, voir detours.js). */
export const detourStore = () => (db.detours ??= {});

/** Plafond de points gagnés par jour et par compte (trajets, signalements, votes) : limite la triche par script. */
export const DAILY_POINTS_MAX = 300;

/**
 * Ajoute (ou retire) des points. Un gain est plafonné à DAILY_POINTS_MAX par jour ; un retrait (échange) ne l'est pas.
 * @returns {number} les points réellement ajoutés
 */
export function addPoints(user, n, now = Date.now()) {
  if (!user || !Number.isFinite(n)) return 0;
  let add = Math.round(n);
  if (add > 0) {
    const day = new Date(now).toISOString().slice(0, 10);
    if (user.earnedDay?.day !== day) user.earnedDay = { day, n: 0 };
    add = Math.min(add, DAILY_POINTS_MAX - user.earnedDay.n);
    if (add <= 0) return 0;
    user.earnedDay.n += add;
  }
  const before = user.points;
  user.points = Math.max(0, before + add);
  save();
  return user.points - before;
}

/**
 * Compte « établi » : créé depuis au moins 24 h et avec au moins un trajet partagé.
 * Seuls ces comptes font gagner des points aux autres et peuvent échanger les leurs
 * (sinon, des centaines de faux comptes créés à la chaîne suffiraient à fabriquer des points).
 */
export const ESTABLISHED_AGE_MS = 24 * 3600_000;
export function isEstablished(user, now = Date.now()) {
  return Boolean(user) && now - (user.createdAt || now) >= ESTABLISHED_AGE_MS && (user.trips || 0) >= 1;
}

// --- Jetons d'appareil ------------------------------------------------------------
// L'identifiant d'un appareil ne suffit pas : chaque action qui modifie des données exige un jeton signé
// (HMAC) remis par le serveur au premier lancement. Clé : TOKEN_SECRET, sinon une clé tirée au hasard
// et gardée dans la base (les comptes et la clé disparaissent ensemble si la base est effacée).
function tokenSecret() {
  if (process.env.TOKEN_SECRET) return process.env.TOKEN_SECRET;
  if (!db.secret) { db.secret = crypto.randomBytes(32).toString('base64url'); save(); }
  return db.secret;
}
const mac = (id) => crypto.createHmac('sha256', tokenSecret()).update('uid:' + id).digest('base64url');
export const signToken = (id) => `${id}.${mac(id)}`;
/** L'identifiant du jeton s'il est valide (et que le compte existe), sinon null. */
export function verifyToken(token) {
  const t = String(token || '');
  const i = t.lastIndexOf('.');
  if (i <= 0 || t.length > 200) return null;
  const id = t.slice(0, i);
  if (!ID_RE.test(id) || !db.users[id]) return null;
  const a = Buffer.from(t.slice(i + 1)), b = Buffer.from(mac(id));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
}

export function levelOf(points) {
  let idx = 0;
  LEVELS.forEach((l, i) => { if (points >= l.min) idx = i; });
  const next = LEVELS[idx + 1] || null;
  return { index: idx + 1, name: LEVELS[idx].name, next: next ? { name: next.name, missing: next.min - points, min: next.min } : null, min: LEVELS[idx].min };
}

export function publicUser(u) {
  const level = levelOf(u.points);
  const sameCommune = Object.values(db.users).filter((x) => x.commune === u.commune).sort((a, b) => b.points - a.points);
  return {
    id: u.id,
    name: u.name,
    commune: u.commune,
    points: u.points,
    trips: u.trips,
    reports: u.reports,
    helped: u.helped,
    // les favoris vers des arrêts ou des lieux qui n'existent plus (ancien réseau d'exemple) sont ignorés
    favorites: u.favorites.filter((f) => resolveRef(f.from) && resolveRef(f.to)),
    level,
    rank: sameCommune.findIndex((x) => x.id === u.id) + 1,
    badges: [
      { id: 'passager', label: 'Passager', got: true },
      { id: 'guide', label: 'Guide', got: u.points >= 300 },
      { id: 'chef', label: 'Chef de ligne', got: u.points >= 1000 },
      { id: 'roi', label: 'Roi de la ligne', got: u.points >= 2000 }
    ]
  };
}

export const reports = () => db.reports;
export function setReports(list) {
  db.reports = list;
  save();
}
