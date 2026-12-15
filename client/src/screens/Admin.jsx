// Page du propriétaire : indicateurs d'utilisation. Elle n'apparaît nulle part dans l'app :
// on y va en tapant /admin, et il faut le code ADMIN_CODE du serveur. Les passagers ne voient rien.
import { useCallback, useEffect, useState } from 'react';
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from 'react-leaflet';

const KEY = 'gb_admin_code';
const fmt = (n) => (n == null ? '–' : Number(n).toLocaleString('fr-FR'));
const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? `il y a ${s} s` : s < 3600 ? `il y a ${Math.round(s / 60)} min` : `il y a ${Math.round(s / 3600)} h`;
};
const uptime = (s) => (s < 3600 ? `${Math.round(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.floor(s / 86400)} j ${Math.floor((s % 86400) / 3600)} h`);

async function fetchStats(code) {
  const res = await fetch('/api/admin/stats', { headers: { 'x-admin-code': code }, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Erreur ${res.status}`), { status: res.status });
  return data;
}

export default function Admin() {
  const [code, setCode] = useState(() => sessionStorage.getItem(KEY) || localStorage.getItem(KEY) || '');
  const [input, setInput] = useState('');
  const [remember, setRemember] = useState(true);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'GbêBus · Propriétaire';
    let meta = document.querySelector('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    meta.content = 'noindex';
  }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
    setCode('');
    setStats(null);
  }, []);

  const load = useCallback(async () => {
    if (!code) return;
    try {
      setStats(await fetchStats(code));
      setError('');
    } catch (e) {
      setError(e.message);
      if (e.status === 401) logout();
    }
  }, [code, logout]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);

  const login = async (e) => {
    e.preventDefault();
    const c = input.trim();
    if (!c) return;
    try {
      const s = await fetchStats(c);
      (remember ? localStorage : sessionStorage).setItem(KEY, c);
      setCode(c);
      setStats(s);
      setError('');
      setInput('');
    } catch (err) {
      setError(err.message);
    }
  };

  if (!code || !stats) {
    return (
      <div className="admin">
        <form className="admin-login card col" onSubmit={login}>
          <div className="h2">Espace propriétaire</div>
          <div className="small">Indicateurs d'utilisation de GbêBus. Entre le code défini sur le serveur (ADMIN_CODE).</div>
          <label htmlFor="admin-code" className="sr">Code</label>
          <input id="admin-code" type="password" autoComplete="current-password" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Code propriétaire" autoFocus />
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Rester connecté sur cet appareil
          </label>
          {error && <div className="banner warn">{error}</div>}
          <button className="btn accent" type="submit">Entrer</button>
          <a className="small" href="/">Retour à l'app</a>
        </form>
      </div>
    );
  }

  const { now, today, totals, history, topLines, recentQuestions, server } = stats;
  const maxVisitors = Math.max(1, ...history.map((h) => h.visitors));
  const maxActivity = Math.max(1, ...history.map((h) => h.chat + h.trips + h.reports));

  return (
    <div className="admin">
      <header className="admin-head">
        <div>
          <div className="h2">GbêBus · Indicateurs</div>
          <div className="small">Mis à jour {ago(stats.generatedAt)} · actualisation toutes les 10 s</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm ghost" onClick={load}>Actualiser</button>
          <button className="btn sm ghost" onClick={logout}>Se déconnecter</button>
        </div>
      </header>
      {error && <div className="banner warn">{error}</div>}

      <section>
        <div className="label">En ce moment</div>
        <div className="kpis">
          <Kpi value={now.connected} label="Personnes connectées" hint={now.connectedBots ? `+ ${now.connectedBots} robots (simulateur, agents)` : 'app ouverte'} live />
          <Kpi value={now.sharing} label="Partagent leur bus" hint={now.sharingBots ? `+ ${now.sharingBots} robots` : 'position en direct'} />
          <Kpi value={now.reports} label="Signalements actifs" hint={Object.entries(now.reportsByType).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ') || 'aucun'} />
        </div>
      </section>

      <section>
        <div className="label">Aujourd'hui</div>
        <div className="kpis">
          <Kpi value={today.visitors} label="Visiteurs" hint={`pic : ${fmt(today.peak)} en même temps`} />
          <Kpi value={today.newUsers} label="Nouveaux inscrits" />
          <Kpi value={today.chat} label="Questions au chat" hint={today.chat ? `${today.chatAI} IA, ${today.chatLocal} sans IA · ${String(today.chatAvgSec).replace('.', ',')} s en moyenne` : null} />
          <Kpi value={today.trips} label="Trajets partagés" />
          <Kpi value={today.reports} label="Signalements" hint={`${fmt(today.votes)} votes`} />
        </div>
        {(today.bots.chat || today.bots.trips || today.bots.reports) > 0 && (
          <div className="small">Activité des robots aujourd'hui (non comptée ci-dessus) : {fmt(today.bots.chat)} questions, {fmt(today.bots.trips)} trajets, {fmt(today.bots.reports)} signalements.</div>
        )}
      </section>

      <section className="card col" style={{ gap: 10 }}>
        <div className="h2" style={{ fontSize: 15 }}>14 derniers jours</div>
        <div className="bars" role="img" aria-label="Visiteurs par jour sur 14 jours">
          {history.map((h) => (
            <div key={h.day} className="bar-col" title={`${h.day} : ${h.visitors} visiteurs, ${h.newUsers} nouveaux, pic ${h.peak}`}>
              <span className="bar-val">{h.visitors || ''}</span>
              <span className="bar" style={{ height: `${(h.visitors / maxVisitors) * 100}%` }} />
              <span className="bar-day">{h.day.slice(8)}</span>
            </div>
          ))}
        </div>
        <div className="small">Visiteurs uniques par jour.</div>
        <table className="admin-table">
          <thead><tr><th>Jour</th><th>Visiteurs</th><th>Nouveaux</th><th>Pic</th><th>Chat</th><th>Trajets</th><th>Signal.</th><th aria-label="Activité" /></tr></thead>
          <tbody>
            {[...history].reverse().map((h) => (
              <tr key={h.day}>
                <td>{new Date(`${h.day}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                <td>{fmt(h.visitors)}</td><td>{fmt(h.newUsers)}</td><td>{fmt(h.peak)}</td><td>{fmt(h.chat)}</td><td>{fmt(h.trips)}</td><td>{fmt(h.reports)}</td>
                <td style={{ width: '22%' }}><span className="minibar" style={{ width: `${((h.chat + h.trips + h.reports) / maxActivity) * 100}%` }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <div className="label">Depuis le début</div>
        <div className="kpis">
          <Kpi value={totals.users} label="Utilisateurs" hint={totals.bots ? `+ ${totals.bots} comptes robots` : null} />
          <Kpi value={totals.trips} label="Trajets" hint={`${String(totals.shareHours).replace('.', ',')} h de position partagée`} />
          <Kpi value={totals.reports} label="Signalements" />
          <Kpi value={totals.points} label="Points en circulation" hint={`${fmt(totals.redeemed)} récompenses échangées`} />
        </div>
      </section>

      <div className="admin-grid">
        <section className="card col" style={{ gap: 8 }}>
          <div className="h2" style={{ fontSize: 15 }}>Lignes les plus suivies (7 jours)</div>
          {topLines.length ? topLines.map((l) => (
            <div key={l.lineId} className="row" style={{ gap: 10 }}>
              <strong style={{ minWidth: 44 }}>{l.lineId}</strong>
              <span className="grow"><span className="minibar" style={{ width: `${(l.trips / topLines[0].trips) * 100}%` }} /></span>
              <span className="small">{fmt(l.trips)} trajets</span>
            </div>
          )) : <div className="small">Pas encore de trajet partagé.</div>}
        </section>

        <section className="card col" style={{ gap: 8 }}>
          <div className="h2" style={{ fontSize: 15 }}>Dernières questions au chat</div>
          <div className="small">Anonymes, gardées en mémoire jusqu'au redémarrage du serveur.</div>
          {recentQuestions.length ? recentQuestions.map((q, i) => (
            <div key={i} className="col" style={{ gap: 2, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
              <span style={{ fontSize: 14 }}>« {q.q} »</span>
              <span className="small">{ago(q.at)} · {q.source === 'openrouter' ? 'IA' : 'sans IA'} · {String(q.sec).replace('.', ',')} s</span>
            </div>
          )) : <div className="small">Aucune question depuis le démarrage.</div>}
        </section>
      </div>

      <Detours list={stats.detours || []} />

      <section className="small" style={{ paddingBottom: 24 }}>
        Serveur en marche depuis {uptime(server.uptimeSec)} · {server.memoryMb} Mo de mémoire · Node {server.node} · chat IA {server.chatAI ? 'activé' : 'désactivé (pas de clé)'}
      </section>
    </div>
  );
}

const dateFr = (t) => new Date(t).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Itinéraires modifiés que des passagers ont confirmés (« je suis dans le bus, suis-moi »). */
function Detours({ list }) {
  const [sel, setSel] = useState(0);
  const d = list[Math.min(sel, list.length - 1)];
  return (
    <section className="card col" style={{ gap: 10 }}>
      <div className="h2" style={{ fontSize: 15 }}>Déviations signalées (30 jours)</div>
      <div className="small">Quand un bus quitte son tracé et qu'un passager confirme « je suis dedans », son vrai chemin est enregistré : sans identifiant, positions arrondies à environ 50 m.</div>
      {!list.length ? <div className="small">Aucune déviation confirmée pour l'instant.</div> : (
        <div className="detours">
          <div className="col" style={{ gap: 6 }}>
            {list.map((x, i) => (
              <button key={`${x.lineId}:${x.dir}`} className={`detour-item${x === d ? ' on' : ''}`} onClick={() => setSel(i)}>
                <span className="row" style={{ gap: 8 }}>
                  <strong className="detour-line" style={{ background: x.color || 'var(--accent)' }}>{x.lineId}</strong>
                  <span className="grow">{x.toward ? `vers ${x.toward}` : 'sens inconnu'}</span>
                  <span className="small">{fmt(x.trips)} trajet{x.trips > 1 ? 's' : ''}</span>
                </span>
                <span className="small">
                  {x.from ? `Quitte le tracé après ${x.from}` : 'Quitte le tracé'}
                  {x.to ? ` · le rejoint à ${x.to}` : ''}
                  {x.via.length ? ` · passe par ${x.via.join(', ')}` : ''}
                </span>
                <span className="small">Dernière fois {dateFr(x.last)}{x.first !== x.last && x.trips > 1 ? ` · depuis le ${new Date(x.first).toLocaleDateString('fr-FR')}` : ''}</span>
              </button>
            ))}
          </div>
          <DetourMap d={d} />
        </div>
      )}
    </section>
  );
}

function FitTo({ d }) {
  const map = useMap();
  // recadre quand on choisit une autre déviation, pas à chaque actualisation (toutes les 10 s)
  const id = `${d.lineId}:${d.dir}`;
  useEffect(() => {
    const pts = d.points.map(([la, ln]) => [la, ln]);
    if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
    else if (d.usual.length) map.fitBounds(d.usual, { padding: [20, 20] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, map]);
  return null;
}

function DetourMap({ d }) {
  const max = Math.max(1, ...d.points.map((p) => p[2]));
  const color = d.color || '#E8590C';
  return (
    <div className="detour-map">
      <MapContainer center={[5.33, -4.03]} zoom={13} style={{ height: '100%', width: '100%' }} attributionControl={false}>
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={19} />
        {d.usual.length > 1 && <Polyline positions={d.usual} pathOptions={{ color: '#555', weight: 4, opacity: 0.55, dashArray: '6 8' }} />}
        {d.points.map(([la, ln, n]) => (
          <CircleMarker key={`${la},${ln}`} center={[la, ln]} radius={4 + 6 * (n / max)} pathOptions={{ color, fillColor: color, fillOpacity: 0.35 + 0.5 * (n / max), weight: 1 }}>
            <Tooltip>{n} trajet{n > 1 ? 's' : ''}</Tooltip>
          </CircleMarker>
        ))}
        <FitTo d={d} />
      </MapContainer>
      <div className="detour-legend small"><span style={{ borderTop: '3px dashed #555', width: 22, display: 'inline-block' }} /> tracé habituel <span className="detour-dot" style={{ background: color }} /> chemin réel (plus foncé = plus souvent)</div>
    </div>
  );
}

function Kpi({ value, label, hint, live }) {
  return (
    <div className="card kpi">
      <div className="kpi-val">{live && <span className="kpi-dot" aria-hidden />}{fmt(value)}</div>
      <div className="kpi-label">{label}</div>
      {hint && <div className="small">{hint}</div>}
    </div>
  );
}
