import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon, LineBadge, REPORT_ICONS, REPORT_TINTS } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { ago, distance, fmtDist } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';

const TYPES = [
  { id: 'plein', label: 'Bus plein' },
  { id: 'libre', label: 'Places libres' },
  { id: 'bouchon', label: 'Bouchon' },
  { id: 'panne', label: 'Panne / accident' },
  { id: 'inonde', label: 'Route inondée' },
  { id: 'arret', label: 'Arrêt déplacé' },
  { id: 'controleur', label: 'Contrôleur' }
];

export default function Signaler() {
  const { uid, network, location, trip, reports, refreshUser, setToast } = useApp();
  const navigate = useNavigate();
  const [type, setType] = useState(null); // rien de choisi d'avance : pas de faux signalement par erreur
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [voted, setVoted] = useState({});

  // Pré-rempli : l'arrêt le plus proche (à moins de 400 m) et, en trajet, la ligne du trajet
  const here = useMemo(() => {
    if (!location) return null;
    const s = network.stations.reduce((b, x) => (!b || distance(location, x) < distance(location, b) ? x : b), null);
    if (!s || distance(location, s) > 400) return null;
    const ids = new Set(network.stops.filter((x) => x.station === s.id).map((x) => x.id));
    return { name: s.name, lines: network.lines.filter((l) => !l.suspended && l.stops.some((id) => ids.has(id))) };
  }, [location, network]);
  const [lineId, setLineId] = useState(trip?.lineId || null);
  const [dir, setDir] = useState(trip ? trip.dir : null);
  const line = lineId && network.linesById.get(lineId);
  const pickLine = (id) => {
    setLineId(id === lineId ? null : id);
    const l = network.linesById.get(id);
    // en trajet : le sens du trajet ; une ligne à un seul sens : ce sens ; sinon on demande
    setDir(trip && id === trip.lineId ? trip.dir : l?.directions.length === 1 ? l.directions[0].dir : null);
  };
  const typeLabel = TYPES.find((t) => t.id === type)?.label;

  const send = async () => {
    if (!type) return setError('Choisis ce qui se passe.');
    if (!location) return setError('Position inconnue : autorise la localisation ou utilise le mode démo dans ton profil.');
    setBusy(true);
    setError('');
    try {
      const out = await api.report({ userId: uid, type, lat: location.lat, lng: location.lng, ...(line && dir != null ? { lineId, dir } : {}), detail });
      refreshUser();
      setToast({ title: 'Merci !', body: out.earned ? `Signalement envoyé : +${out.earned} points.` : 'Signalement déjà connu : ta confirmation a été comptée.' });
      navigate(-1);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const vote = async (id, still) => {
    setVoted((v) => ({ ...v, [id]: still ? 'oui' : 'non' }));
    await api.vote(id, { userId: uid, still }).catch(() => {});
    refreshUser();
  };

  const near = location
    ? reports.map((r) => ({ ...r, d: distance(location, r) })).filter((r) => r.d < 3000).sort((a, b) => a.d - b.d).slice(0, 4)
    : [];

  return (
    <div className="screen" style={{ background: 'var(--scrim)' }}>
      <div style={{ padding: 12 }}>
        {trip ? (
          <Link to="/trajet" className="card row" style={{ color: 'var(--ink)', padding: '12px 14px' }}>
            <LineBadge id={trip.lineId} size="md" />
            <div className="grow"><div style={{ fontWeight: 600, fontSize: 14 }}>Tu partages ta position</div><div className="small">Touche pour revenir au trajet</div></div>
            <span className="btn sm ghost">Je descends</span>
          </Link>
        ) : <div style={{ height: 8 }} />}
      </div>

      <section className="sheet" style={{ position: 'relative', marginTop: 'auto', maxHeight: 'none', gap: 14, padding: '12px 18px calc(22px + env(safe-area-inset-bottom))' }}>
        <div className="grab" />
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h1 style={{ fontSize: 22 }}>Que se passe-t-il ?</h1>
          <button className="iconbtn" style={{ background: 'var(--surface-2)' }} aria-label="Fermer" onClick={() => navigate(-1)}><Icon name="close" size={20} /></button>
        </div>

        <div className="grid4" role="radiogroup" aria-label="Type de signalement">
          {TYPES.map((t) => (
            <button key={t.id} role="radio" aria-checked={type === t.id} className={`repbtn ${type === t.id ? 'on' : ''}`} onClick={() => setType(t.id)}>
              <span className="ic" style={{ background: REPORT_TINTS[t.id] }}><Icon name={REPORT_ICONS[t.id]} size={20} color="#17181A" /></span>
              {t.label}
            </button>
          ))}
        </div>

        {(trip || here?.lines.length > 0) && (
          <div className="col" style={{ gap: 8 }}>
            <div className="label">Quelle ligne ? (facultatif)</div>
            <div className="chips" style={{ flexWrap: 'wrap' }}>
              {(trip ? [network.linesById.get(trip.lineId), ...(here?.lines || []).filter((l) => l.id !== trip.lineId)] : here.lines).filter(Boolean).slice(0, 8).map((l) => (
                <button key={l.id} type="button" className={`chip ${lineId === l.id ? 'on' : ''}`} aria-pressed={lineId === l.id} onClick={() => pickLine(l.id)}>{l.id}</button>
              ))}
            </div>
            {line && line.directions.length > 1 && (
              <div className="seg" style={{ gridTemplateColumns: `repeat(${line.directions.length}, 1fr)` }}>
                {line.directions.map((d) => (
                  <button key={d.dir} type="button" className={dir === d.dir ? 'on' : ''} onClick={() => setDir(d.dir)}>Vers {d.label}</button>
                ))}
              </div>
            )}
          </div>
        )}

        <label className="field" htmlFor="detail">Un détail ? (facultatif)
          <input id="detail" className="input" value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={140} placeholder="Ex. : bouchon au carrefour Siporex" />
        </label>
        {error && <div className="banner warn">{error}</div>}
        <button className="btn lg block" onClick={send} disabled={busy || !type}>{busy ? 'Envoi…' : type ? `Envoyer « ${typeLabel} »${line && dir != null ? ` (ligne ${lineId})` : ''}${here ? ` à ${here.name}` : ''}` : 'Choisis ce qui se passe'}</button>

        {near.length > 0 && (
          <div className="col" style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
            <div className="label">Signalé près de toi</div>
            {near.map((r) => (
              <div key={r.id} className="row" style={{ gap: 10 }}>
                <span style={{ width: 36, height: 36, borderRadius: 18, flexShrink: 0, background: r.type === 'controleur' ? 'var(--slate)' : REPORT_TINTS[r.type], display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={REPORT_ICONS[r.type]} size={18} color={r.type === 'controleur' ? '#fff' : '#17181A'} />
                </span>
                <div className="grow">
                  <div style={{ fontSize: 14, fontWeight: 600 }}>{r.label}{r.stopName ? ` · ${r.stopName}` : ''}</div>
                  <div className="small">{ago(r.createdAt)} · à {fmtDist(r.d)} · confirmé par {r.confirms}</div>
                </div>
                {voted[r.id] ? <span className="small">Merci !</span> : (
                  <>
                    <button className="btn sm" style={{ background: 'var(--card)', color: 'var(--green)', border: '1px solid var(--green)', height: 36 }} onClick={() => vote(r.id, true)}>Toujours là</button>
                    <button className="btn sm ghost" style={{ height: 36, color: 'var(--muted)' }} onClick={() => vote(r.id, false)}>Fini</button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
