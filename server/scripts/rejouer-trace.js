// Rejoue une trace GPS fictive comme un vrai passager, pour tester le suivi en direct en local.
// Le serveur doit tourner (npm run dev). Exemples :
//   npm run trace -- --ligne 770 --sens 1                 le long du 770 vers Akéikoi, sens détecté par le GPS
//   npm run trace -- --ligne 770 --sens 1 --passagers 2   deux passagers dans le même bus (un seul bus sur la carte)
//   npm run trace -- --ligne 770 --sens 1 --mauvais-sens  le passager annonce l'autre sens : il est corrigé
//   npm run trace -- --ligne 770 --sens 1 --hors-trace 20 après 20 positions, il s'éloigne du tracé
//   npm run trace -- --fichier ma-trace.json --ligne 770  rejoue un fichier [{ "lat": …, "lng": … }, …]
import fs from 'node:fs';
import { io } from 'socket.io-client';
import { session } from './session.js';
import { pointAt } from '../src/geo.js';
import { geom, linesById, stopsById } from '../src/network.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = args[i + 1];
  return v === undefined || v.startsWith('--') ? true : v;
};
const URL = process.env.SERVER_URL || 'http://localhost:3001';
const lineId = String(opt('ligne', '770'));
const dir = Number(opt('sens', 1));
const riders = Number(opt('passagers', 1));
const speed = Number(opt('vitesse', 6)); // m/s (6 ≈ 22 km/h)
const stepS = Number(opt('pas', 4)); // une position toutes les 4 s, comme l'app
const fromIdx = Number(opt('depuis', 0)); // index de l'arrêt de départ
const offAfter = opt('hors-trace', null);
const wrong = Boolean(opt('mauvais-sens', false));
const file = opt('fichier', null);

const line = linesById.get(lineId);
const g = geom(lineId, dir);
if (!line || !g) { console.error(`Ligne ${lineId} (sens ${dir}) inconnue`); process.exit(1); }
const name = (id) => (id ? stopsById.get(id)?.name || id : '—');

// la trace : un fichier, ou le tracé de la ligne parcouru à vitesse constante (bruit GPS ± 8 m)
const fromFile = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
const noise = () => (Math.random() - 0.5) * 16 / 111_000;
let progress = g.stopProgress[Math.min(fromIdx, g.stopIds.length - 1)];
let k = 0;
let offM = 0;
const nextPoint = () => {
  if (fromFile) return k < fromFile.length ? fromFile[k] : null;
  if (progress > g.poly.length) return null;
  const p = pointAt(g.poly, progress);
  progress += speed * stepS;
  // on s’écarte peu à peu, perpendiculairement à la rue (≈ 22 m par position, jusqu’à ≈ 650 m) :
  // un saut serait refusé comme trop rapide
  if (!offAfter || k < Number(offAfter)) return { lat: p.lat + noise(), lng: p.lng + noise() };
  offM = Math.min(650, offM + 22);
  const h = ((p.heading ?? 0) + 90) * Math.PI / 180; // à droite de la rue
  return {
    lat: p.lat + (offM * Math.cos(h)) / 111_000 + noise(),
    lng: p.lng + (offM * Math.sin(h)) / (111_000 * Math.cos(p.lat * Math.PI / 180)) + noise()
  };
};

const announced = wrong ? (line.directions.find((d) => d.dir !== dir)?.dir ?? dir) : null; // null = sens détecté
console.log(`Ligne ${lineId} vers ${name(g.stopIds[g.stopIds.length - 1])} · ${riders} passager(s) · sens annoncé : ${announced == null ? 'aucun (détection GPS)' : announced}`);

const sockets = [];
for (let p = 0; p < riders; p++) {
  const s = io(URL, { transports: ['websocket'], autoConnect: false });
  // jeton signé, comme l'app (le serveur refuse un trajet sans jeton)
  session(URL, `trace-${lineId}-${p}-passager`).then(({ token }) => { s.auth = { token }; s.connect(); })
    .catch(() => { console.error(`Pas de serveur sur ${URL} : lance d'abord « npm run dev »`); process.exit(1); });
  s.on('connect', () => s.emit('trip:start', { lineId, dir: announced }, (out) => out?.error && console.error(out.error)));
  s.on('connect_error', () => { console.error(`Pas de serveur sur ${URL} : lance d'abord « npm run dev »`); process.exit(1); });
  sockets.push(s);
}

setTimeout(() => {
  const t = setInterval(() => {
    const pt = nextPoint();
    k += 1;
    if (!pt) {
      console.log('Fin de la trace.');
      clearInterval(t);
      sockets.forEach((s) => s.emit('trip:end', {}, () => s.close()));
      setTimeout(() => process.exit(0), 500);
      return;
    }
    sockets.forEach((s, i) => {
      // les passagers d'un même bus sont à quelques mètres les uns des autres
      const q = { lat: pt.lat + i * 0.0001, lng: pt.lng };
      s.emit('trip:pos', q, (st) => {
        if (i || !st) return;
        if (st.rejected) { console.log(`#${String(k).padStart(3)} · position refusée (${st.rejected})`); return; }
        if (st.error) { console.log(`#${String(k).padStart(3)} · ${st.error}`); return; }
        const eta = st.etas?.[0];
        console.log([
          `#${String(k).padStart(3)}`,
          `sens ${st.dir}${st.dirSure ? ' (sûr)' : ' (incertain)'}${st.dirChanged ? ' ← corrigé' : ''}`,
          `écart ${st.offset} m`,
          `actuel : ${name(st.currentStop || st.lastStop)}`,
          `prochain : ${name(st.nextStop)}${eta ? ` dans ${Math.max(0, Math.round(eta.etaSec / 60))} min` : ''}`,
          `${st.speed} m/s${st.speedMeasured ? ' mesurée' : ' (moyenne)'}`,
          st.askStillIn ? '→ « Tu es toujours dans le bus ? »' : '',
          st.askDir ? '→ sens demandé' : '',
          st.far ? '→ « Tu sembles loin de la ligne »' : '',
          st.stopsDone != null ? `${st.stopsDone} arrêt(s) · +${st.earned} pts` : '',
          st.atTerminus ? '→ terminus : fin automatique' : ''
        ].filter(Boolean).join(' · '));
      });
    });
  }, stepS * 1000);
}, 800);
