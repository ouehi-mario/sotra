import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon, LineBadge, LiveDot } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { fmtFare, fmtMin } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';

const WELCOME = {
  role: 'assistant',
  content: "Salut ! Je suis l'assistant GbêBus. Dis-moi où tu vas et je te trouve ton bus. Tu peux écrire ou parler, même en nouchi."
};
/** Affiche le **gras** des réponses du modèle (sans HTML brut) et retire les autres marques Markdown. */
function RichText({ text }) {
  const clean = String(text).replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*]\s+/gm, '• ');
  return clean.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part.replace(/(^|\s)\*(\S.*?\S|\S)\*(?=\s|$|[.,!?])/g, '$1$2')));
}

const SUGGESTIONS = ['Arrêt le plus proche', 'Quel bus pour aller de Siporex au Plateau ?', 'Le 81 est où ?', 'Lignes à Cocody', 'Il y a un contrôleur ?'];

export default function Chat() {
  const { location, user, network, settings } = useApp();
  const [messages, setMessages] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem('gb_chat')) || [WELCOME];
    } catch {
      return [WELCOME];
    }
  });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const endRef = useRef(null);
  const recRef = useRef(null);

  useEffect(() => {
    sessionStorage.setItem('gb_chat', JSON.stringify(messages.slice(-30)));
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  const send = async (content) => {
    const q = (content ?? text).trim();
    if (!q || busy) return;
    setText('');
    const next = [...messages, { role: 'user', content: q }];
    setMessages(next);
    setBusy(true);
    try {
      const res = await api.chat({
        messages: next.filter((m) => m !== WELCOME).map(({ role, content }) => ({ role, content })),
        // d'où vient la position : le chat le dit, pour qu'on sache si c'est la vraie
        location: location ? {
          lat: location.lat,
          lng: location.lng,
          source: location.source,
          accuracy: location.accuracy,
          demoName: location.source === 'demo' ? network.stopsById.get(settings.demoStop || network.defaultStop)?.name : undefined
        } : null,
        userId: user?.id
      });
      setMessages((m) => [...m, { role: 'assistant', content: res.reply, card: res.card }]);
    } catch (e) {
      setMessages((m) => [...m, { role: 'assistant', content: `Oups, je n'arrive pas à répondre : ${e.message}` }]);
    } finally {
      setBusy(false);
    }
  };

  const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const toggleVoice = () => {
    if (!SpeechRec) return setMessages((m) => [...m, { role: 'assistant', content: "La dictée vocale n'est pas disponible sur ce navigateur. Essaie avec Chrome sur Android." }]);
    if (listening) return recRef.current?.stop();
    const rec = new SpeechRec();
    rec.lang = 'fr-FR';
    rec.interimResults = false;
    rec.onresult = (e) => send(e.results[0][0].transcript);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  return (
    <div className="screen">
      <header className="row" style={{ padding: '12px 16px', background: '#fff', borderBottom: '1px solid var(--line)', gap: 10 }}>
        <Link to="/" className="iconbtn" aria-label="Retour" style={{ color: 'var(--ink)', marginLeft: -10 }}><Icon name="back" /></Link>
        <span style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="bus" size={22} color="#fff" />
        </span>
        <div className="grow">
          <div style={{ font: "700 19px 'Space Grotesk', sans-serif" }}>GbêBus</div>
          <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><LiveDot /> Assistant</div>
        </div>
        <button className="btn sm ghost" onClick={() => setMessages([WELCOME])}>Effacer</button>
      </header>

      <div className="msgs">
        {messages.map((m, i) => (
          m.role === 'user'
            ? <div key={i} className="bubble me">{m.content}</div>
            : (
              <div key={i} className={`bubble bot ${m.card ? 'wide' : ''}`}>
                <div style={{ whiteSpace: 'pre-line' }}><RichText text={m.content} /></div>
                {m.card && <ChatCard card={m.card} />}
              </div>
            )
        ))}
        {busy && <div className="bubble bot typing" aria-label="L'assistant écrit"><span /><span /><span /></div>}
        <div ref={endRef} />
      </div>

      <div className="chips" style={{ padding: '0 16px 8px' }}>
        {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => send(s)}>{s}</button>)}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label htmlFor="msg" className="sr">Ton message</label>
        <input id="msg" value={text} onChange={(e) => setText(e.target.value)} placeholder="Écris ou parle (nouchi accepté)…" autoComplete="off" />
        {text.trim()
          ? <button type="submit" className="roundbtn" aria-label="Envoyer" disabled={busy}><Icon name="send" size={20} color="#fff" /></button>
          : <button type="button" className={`roundbtn ${listening ? 'listening' : ''}`} aria-label="Message vocal" onClick={toggleVoice}><Icon name="mic" size={22} color="#fff" /></button>}
      </form>
    </div>
  );
}

function ChatCard({ card }) {
  const { network, favorites, saveFavorites } = useApp();
  const name = (id) => network.stopsById.get(id)?.name || id;
  const [saved, setSaved] = useState(false);

  if (card.type === 'itinerary') {
    const best = card.options[0];
    const nb = best.nextBus;
    const first = best.legs[0];
    const already = favorites.some((f) => f.from === card.from && f.to === card.to);
    return (
      <div className="col" style={{ gap: 10 }}>
        <div className="row" style={{ padding: 12, borderRadius: 14, background: 'var(--accent-soft)' }}>
          <LineBadge id={first.lineId} size="lg" />
          <div className="grow">
            <div style={{ fontWeight: 600, fontSize: 15 }}>{nb ? `Arrive dans ${fmtMin(nb.etaSec)}` : 'Aucun bus repéré'}</div>
            {nb && <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
              <LiveDot live={!nb.estimated} />
              {nb.estimated ? 'Estimé d\'après les horaires' : `En direct · vu par ${nb.riders} passager${nb.riders > 1 ? 's' : ''}`}
            </div>}
          </div>
        </div>
        <div className="small" style={{ fontSize: 13 }}>
          {best.legs.map((l, i) => (
            <span key={i}>{i > 0 && ' · correspondance · '}{l.walkM ? `${l.walkM} m à pied · ` : ''}Ligne {l.lineId} : {name(l.from)} → {name(l.to)} ({l.stops} arrêts)</span>
          ))}
          {best.walkEndM ? ` · puis ${best.walkEndM} m à pied` : ''}
          <br />Environ {fmtMin(best.rideSec)} de trajet · {fmtFare(best.fare)}
          {nb?.occupancy && <> · {nb.occupancy === 'plein' ? 'bus signalé plein' : 'places libres signalées'}</>}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Link to={`/carte?line=${first.lineId}`} className="btn sm grow">Voir sur la carte</Link>
          <Link to={`/lignes/${first.lineId}?dir=${first.dir}&stop=${first.from}`} className="btn sm ghost grow">Les arrêts</Link>
        </div>
        {!already && !saved && (
          <button className="btn sm ghost" onClick={() => saveFavorites([...favorites, { id: `f${Date.now()}`, label: `${name(card.from)} → ${name(card.to)}`.slice(0, 30), from: card.from, to: card.to }]).then(() => setSaved(true))}>
            ☆ Ajouter aux favoris (alerte quand le bus arrive)
          </button>
        )}
        {saved && <div className="small" style={{ color: 'var(--green)', fontWeight: 600 }}>Ajouté à tes favoris : je te préviens quand le bus arrive.</div>}
      </div>
    );
  }
  if (card.type === 'line') {
    return (
      <div className="row" style={{ gap: 8 }}>
        <Link to={`/carte?line=${card.lineId}`} className="btn sm grow">Voir sur la carte</Link>
        <Link to={`/lignes/${card.lineId}`} className="btn sm ghost grow">Les arrêts</Link>
      </div>
    );
  }
  if (card.type === 'commune') {
    return (
      <div className="col" style={{ gap: 6 }}>
        {card.lines.slice(0, 12).map((id) => (
          <Link key={id} to={`/lignes/${id}`} className="row" style={{ color: 'var(--ink)', padding: '6px 0' }}>
            <LineBadge id={id} size="md" /><span className="grow" style={{ fontWeight: 600 }}>{network.linesById.get(id)?.name}</span><Icon name="back" size={16} style={{ transform: 'rotate(180deg)' }} />
          </Link>
        ))}
      </div>
    );
  }
  if (card.type === 'nearby') {
    return (
      <div className="col" style={{ gap: 6 }}>
        {card.title && <span style={{ fontWeight: 600, fontSize: 14 }}>{card.title}</span>}
        {card.stops.map((s) => (
          // toucher l'arrêt l'ouvre sur la carte, avec les bus qui y arrivent
          <Link key={s.id} to={`/carte?stop=${s.id}`} className="col" style={{ color: 'var(--ink)', padding: '8px 0', gap: 6, borderTop: '1px solid var(--line)' }}>
            <span className="row" style={{ gap: 8 }}>
              <Icon name="pin" size={18} />
              <span className="grow" style={{ fontWeight: 600 }}>{s.name}</span>
              {s.distance != null && <span className="small">{s.distance < 1000 ? `${s.distance} m` : `${(s.distance / 1000).toFixed(1).replace('.', ',')} km`}{s.distance < 2000 ? ` · ${Math.max(1, Math.round(s.distance / 80))} min à pied` : ''}</span>}
            </span>
            {s.arrivals?.length > 0 && (
              <span className="row" style={{ gap: 10, flexWrap: 'wrap', paddingLeft: 26 }}>
                {s.arrivals.map((a) => (
                  <span key={a.vehicleId} className="row small" style={{ gap: 5 }}>
                    <LineBadge id={a.lineId} size="sm" />
                    <strong style={{ color: 'var(--ink)' }}>{fmtMin(a.etaSec)}</strong>
                    {!a.estimated && <LiveDot />}
                  </span>
                ))}
              </span>
            )}
          </Link>
        ))}
        {card.from ? (
          <span className="small" style={card.warn ? { color: '#9A3412' } : undefined}>
            Depuis {card.from}{card.warn ? ' : ' : '. '}
            {card.warn ? <Link to="/profil" style={{ color: 'inherit', textDecoration: 'underline' }}>changer de position</Link> : 'Touche un arrêt pour le voir sur la carte.'}
          </span>
        ) : <span className="small">Touche un arrêt pour le voir sur la carte.</span>}
      </div>
    );
  }
  if (card.type === 'stop') {
    return (
      <div className="col" style={{ gap: 6 }}>
        {card.arrivals.map((a) => (
          <div key={a.vehicleId} className="row"><LineBadge id={a.lineId} size="sm" /><span className="grow small">{a.estimated ? 'estimé' : 'en direct'}</span><strong>{fmtMin(a.etaSec)}</strong></div>
        ))}
        <Link to={`/carte?stop=${card.stopId}`} className="btn sm">Voir sur la carte</Link>
      </div>
    );
  }
  return null;
}
