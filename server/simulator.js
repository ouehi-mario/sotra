// Simulateur : crée de faux passagers qui partagent leur position dans des bus,
// pour voir la carte bouger pendant les tests.
// Lancer : npm run simulate   (le serveur doit tourner)
import { io } from 'socket.io-client';
import { session } from './scripts/session.js';
import { geom } from './src/network.js';
import { pointAt } from './src/geo.js';
import { LINES } from './src/data/network.js';

const URL = process.env.SERVER_URL || 'http://localhost:3001';
const BUSES = Number(process.env.SIM_BUSES || 6);
const SPEED = 6; // m/s ≈ 22 km/h

function startBus(i) {
  // lignes réparties sur tout le réseau
  const line = LINES[Math.floor((i * LINES.length) / BUSES) % LINES.length];
  const dir = Math.min(i % 2, line.directions.length - 1);
  const g = geom(line.id, dir);
  let progress = Math.random() * g.poly.length * 0.5;
  const passengers = 1 + (i % 3);
  const sockets = [];
  for (let p = 0; p < passengers; p++) {
    const s = io(URL, { transports: ['websocket'], autoConnect: false });
    // jeton signé, comme l'app (le serveur refuse un trajet sans jeton)
    session(URL, `sim-${i}-${p}-passager`).then(({ token }) => { s.auth = { token }; s.connect(); }).catch((e) => console.error(e.message));
    s.on('connect', () => s.emit('trip:start', { lineId: line.id, dir }));
    sockets.push(s);
  }
  let pause = 0;
  setInterval(() => {
    if (pause > 0) pause -= 1;
    else {
      const before = progress;
      progress += SPEED * 3 * (0.7 + Math.random() * 0.6);
      // arrêt de 30 s à chaque arrêt franchi
      if (g.stopProgress.some((sp) => sp > before && sp <= progress)) pause = 10;
    }
    if (progress >= g.poly.length) progress = 0; // retour au départ
    sockets.forEach((s, k) => {
      const pt = pointAt(g.poly, progress + k * 15);
      s.emit('trip:pos', { lat: pt.lat + (Math.random() - 0.5) * 0.0002, lng: pt.lng + (Math.random() - 0.5) * 0.0002 });
    });
  }, 3000);
  console.log(`Bus simulé : ligne ${line.id} sens ${dir}, ${passengers} passager(s)`);
}

for (let i = 0; i < BUSES; i++) startBus(i);
