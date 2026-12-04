// Stockage simple dans un fichier JSON (suffisant pour démarrer).
// Pour la production : passer à PostgreSQL + PostGIS.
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

export function addPoints(user, n) {
  if (!user) return;
  user.points = Math.max(0, Math.round(user.points + n));
  save();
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
