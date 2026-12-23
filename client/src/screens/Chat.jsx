import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon, LineBadge, LiveDot } from '../components/ui.jsx';
import { chatStream } from '../lib/api.js';
import { distance, fmtFare, fmtMin } from '../lib/geo.js';
import { altList, refName } from '../lib/places.js';
import { recentDestinations } from '../lib/recent.js';
import { useApp } from '../lib/store.jsx';

const WELCOME = {
  role: 'assistant',
  content: "Salut ! Je suis l'assistant GbêBus. Dis-moi où tu vas et je te trouve ton bus. Tu peux écrire ou parler, même en nouchi."
};
const TIMEOUT_MS = 15_000; // au-delà : message clair et bouton « Réessayer »

/** Affiche le **gras** des réponses du modèle (sans HTML brut) et retire les autres marques Markdown. */
function RichText({ text }) {
  const clean = String(text).replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*]\s+/gm, '• ');
  return clean.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part.replace(/(^|\s)\*(\S.*?\S|\S)\*(?=\s|$|[.,!?])/g, '$1$2')));
}

const SUGGESTIONS = ['Arrêt le plus proche', 'Quel bus pour aller de Yop au Plateau ?', 'Le 81 est où ?', 'Lignes à Cocody', 'Il y a un contrôleur ?'];

const VOICE_ERRORS = {
  'not-allowed': "Le micro est refusé. Autorise-le pour ce site (le cadenas à côté de l'adresse, puis « Micro »), puis réessaie. Tu peux aussi écrire ta question.",
  'service-not-allowed': "Le micro est refusé. Autorise-le pour ce site (le cadenas à côté de l'adresse, puis « Micro »), puis réessaie. Tu peux aussi écrire ta question.",
  'no-speech': "Je n'ai rien entendu. Touche le micro et parle tout de suite après.",
  'audio-capture': 'Aucun micro trouvé sur cet appareil. Écris ta question à la place.',
  network: "La dictée vocale a besoin d'internet. Vérifie ta connexion ou écris ta question."
};

function loadMessages() {
  try {
    const saved = JSON.parse(sessionStorage.getItem('gb_chat'));
    return Array.isArray(saved) && saved.length ? saved.filter((m) => !m.pending) : [WELCOME];
  } catch {
    return [WELCOME];
  }
}

export default function Chat() {
  const { location, user, network, settings, favorites } = useApp();
  const [messages, setMessages] = useState(loadMessages);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [undo, setUndo] = useState(null); // conversation effacée, récupérable 5 s
  const endRef = useRef(null);
  const recRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    sessionStorage.setItem('gb_chat', JSON.stringify(messages.filter((m) => !m.pending).slice(-30)));
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);
  useEffect(() => () => { abortRef.current?.abort(); recRef.current?.abort?.(); }, []);
  useEffect(() => {
    if (!undo) return undefined;
    const t = setTimeout(() => setUndo(null), 5000);
    return () => clearTimeout(t);
  }, [undo]);

  const say = (content) => setMessages((m) => [...m, { role: 'assistant', content }]);
  /** Modifie le dernier message (la réponse en cours). */
  const updateLast = (patch) => setMessages((m) => {
    const copy = [...m];
    copy[copy.length - 1] = { ...copy[copy.length - 1], ...patch };
    return copy;
  });

  // Réponses rapides selon le contexte (arrêt proche, favori, dernière destination) : calculées sans IA
  const quick = useMemo(() => {
    const out = [];
    const st = location && network.stations.reduce((b, x) => (!b || distance(location, x) < distance(location, b) ? x : b), null);
    if (st && distance(location, st) < 1500) out.push({ label: `Prochains bus à ${st.name}`, q: `Prochains bus à ${st.name}` });
    const fav = favorites[0];
    if (fav && refName(network, fav.from) && refName(network, fav.to)) out.push({ label: `★ ${fav.label || refName(network, fav.to)}`, q: `Quel bus de ${refName(network, fav.from)} à ${refName(network, fav.to)} ?` });
    const dest = recentDestinations(3).find((d) => d !== fav?.to && refName(network, d));
    if (dest && location) out.push({ label: `Aller à ${refName(network, dest)}`, q: `Quel bus pour aller à ${refName(network, dest)} ?` });
    out.push({ label: 'Il y a un contrôleur ?', q: 'Il y a un contrôleur ?' });
    return out.map((x) => ({ ...x, fast: true }));
  }, [location, network, favorites]);
  const chips = [...quick, ...SUGGESTIONS.filter((s) => !quick.some((x) => x.q === s) && s !== 'Il y a un contrôleur ?').map((s) => ({ label: s, q: s }))];

  const send = async (content, base = messages, { fast = false } = {}) => {
    const q = (content ?? text).trim();
    if (!q || busy) return;
    setText('');
    setUndo(null);
    const next = [...base, { role: 'user', content: q }];
    setMessages([...next, { role: 'assistant', content: '', pending: true }]);
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let started = false;
    const timer = setTimeout(() => { if (!started) ctrl.abort(); }, TIMEOUT_MS);
    try {
      let acc = '';
      const res = await chatStream({
        messages: next.filter((m) => m !== WELCOME && !m.error && m.content).map(({ role, content: c }) => ({ role, content: c })),
        // d'où vient la position : le chat le dit, pour qu'on sache si c'est la vraie
        location: location ? {
          lat: location.lat,
          lng: location.lng,
          source: location.source,
          accuracy: location.accuracy,
          demoName: location.source === 'demo' ? network.stopsById.get(settings.demoStop || network.defaultStop)?.name : undefined
        } : null,
        userId: user?.id,
        fast
      }, {
        signal: ctrl.signal,
        onDelta: (t) => { started = true; acc += t; updateLast({ content: acc }); }
      });
      // texte définitif (peut remplacer le flux s'il ne collait pas au trajet calculé) et carte du trajet
      updateLast({ content: res.reply, card: res.card, pending: false });
    } catch (e) {
      updateLast({
        pending: false,
        error: true,
        retry: q,
        content: ctrl.signal.aborted
          ? "Ça prend trop de temps : je n'ai pas de réponse après 15 secondes. Le réseau est peut-être lent."
          : `Oups, je n'arrive pas à répondre : ${e.message}`
      });
    } finally {
      clearTimeout(timer);
      setBusy(false);
    }
  };

  const retry = (i) => send(messages[i].retry, messages.slice(0, i - 1));

  const clear = () => {
    if (messages.length <= 1 || busy) return;
    setUndo(messages);
    setMessages([WELCOME]);
  };

  const SpeechRec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const toggleVoice = () => {
    if (!SpeechRec) return say("La dictée vocale n'est pas disponible sur ce navigateur. Essaie avec Chrome sur Android, ou écris ta question.");
    if (listening) return recRef.current?.stop();
    const rec = new SpeechRec();
    rec.lang = navigator.language?.toLowerCase().startsWith('en') ? 'en-US' : 'fr-FR';
    rec.interimResults = true; // le texte s'affiche pendant qu'on parle
    rec.onresult = (e) => {
      const r = e.results[e.results.length - 1];
      const said = Array.from(e.results).map((x) => x[0].transcript).join(' ');
      if (r.isFinal) send(said);
      else setText(said);
    };
    rec.onend = () => setListening(false);
    rec.onerror = (e) => {
      setListening(false);
      if (VOICE_ERRORS[e.error]) say(VOICE_ERRORS[e.error]);
    };
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  return (
    <div className="screen">
      <header className="row" style={{ padding: '12px 16px', background: 'var(--card)', borderBottom: '1px solid var(--line)', gap: 10 }}>
        <Link to="/trajets" className="iconbtn" aria-label="Retour" style={{ color: 'var(--ink)', marginLeft: -10 }}><Icon name="back" /></Link>
        <span style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="bus" size={22} color="#fff" />
        </span>
        <div className="grow">
          <div style={{ font: "700 19px 'Space Grotesk', sans-serif" }}>GbêBus</div>
          <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><LiveDot /> Assistant</div>
        </div>
        <button className="btn sm ghost" onClick={clear} disabled={busy || messages.length <= 1}>Effacer</button>
      </header>

      <div className="msgs" aria-live="polite">
        {messages.map((m, i) => (
          m.role === 'user'
            ? <div key={i} className="bubble me">{m.content}</div>
            : m.pending && !m.content
              ? (
                <div key={i} className="bubble bot searching" aria-label="Je cherche ton bus">
                  <span className="typing"><span /><span /><span /></span> Je cherche ton bus…
                </div>
              )
              : (
                <div key={i} className={`bubble bot ${m.card ? 'wide' : ''} ${m.error ? 'err' : ''}`}>
                  <div style={{ whiteSpace: 'pre-line' }}><RichText text={m.content} />{m.pending && <span className="caret" aria-hidden />}</div>
                  {m.card && <ChatCard card={m.card} />}
                  {m.error && (
                    <div className="row" style={{ gap: 8, marginTop: 8 }}>
                      <button className="btn sm grow" onClick={() => retry(i)} disabled={busy}>Réessayer</button>
                      <Link to="/itineraire" className="btn sm ghost grow">Chercher un itinéraire</Link>
                    </div>
                  )}
                </div>
              )
        ))}
        <div ref={endRef} />
      </div>

      {undo && (
        <div className="undobar" role="status">
          <span className="grow">Conversation effacée</span>
          <button className="btn sm" onClick={() => { setMessages(undo); setUndo(null); }}>Annuler</button>
        </div>
      )}
      {listening && (
        <div className="listenbar" role="status">
          <span className="pulse" aria-hidden /> <span className="grow">J'écoute… parle maintenant</span>
          <button className="btn sm ghost" onClick={() => recRef.current?.stop()}>Arrêter</button>
        </div>
      )}
      {!listening && !undo && (
        <div className="chips" style={{ padding: '0 16px 8px' }}>
          {chips.map((c) => <button key={c.label} className="chip" onClick={() => send(c.q, messages, { fast: c.fast })} disabled={busy}>{c.label}</button>)}
        </div>
      )}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label htmlFor="msg" className="sr">Ton message</label>
        <input id="msg" value={text} onChange={(e) => setText(e.target.value)} placeholder={listening ? "J'écoute…" : 'Écris ou parle (nouchi accepté)…'} autoComplete="off" />
        {busy
          ? <button type="button" className="roundbtn" aria-label="L'assistant répond…" disabled><span className="spin light" aria-hidden /></button>
          : text.trim() && !listening
            ? <button type="submit" className="roundbtn" aria-label="Envoyer"><Icon name="send" size={20} color="#fff" /></button>
            : <button type="button" className={`roundbtn ${listening ? 'listening' : ''}`} aria-label={listening ? 'Arrêter l\'écoute' : 'Message vocal'} aria-pressed={listening} onClick={toggleVoice}><Icon name="mic" size={22} color="#fff" /></button>}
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
            {nb && nb.stopsAway > 0 && !nb.scheduled && <div className="small">à {nb.stopsAway} arrêt{nb.stopsAway > 1 ? 's' : ''} de {name(first.from)}</div>}
            {nb && <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
              <LiveDot live={!nb.estimated} />
              {nb.estimated ? 'Estimé d\'après les horaires' : `En direct · vu par ${nb.riders} passager${nb.riders > 1 ? 's' : ''}`}
            </div>}
          </div>
        </div>
        <div className="small" style={{ fontSize: 13 }}>
          {best.legs.map((l, i) => (
            <span key={i}>{i > 0 && ' · correspondance · '}{l.walkM ? `${l.walkM} m à pied · ` : ''}Ligne {l.lineId}{l.alt?.length ? ` (ou ${altList(l.alt)})` : ''} : {name(l.from)} → {name(l.to)} ({l.stops} arrêt{l.stops > 1 ? 's' : ''})</span>
          ))}
          {best.walkEndM ? ` · puis ${best.walkEndM} m à pied` : ''}
          <br />Environ {fmtMin(best.rideSec)} de trajet{best.fare ? ` · ${fmtFare(best.fare)}` : ''}
          {nb?.occupancy && <> · {nb.occupancy === 'plein' ? 'bus signalé plein' : 'places libres signalées'}</>}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Link to={`/?line=${first.lineId}&stop=${first.from}`} className="btn sm grow">Voir sur la carte</Link>
          <Link to={`/itineraire?from=${encodeURIComponent(card.from)}&to=${encodeURIComponent(card.to)}`} className="btn sm ghost grow">Tous les trajets</Link>
        </div>
        {!already && !saved && (
          <button className="btn sm ghost" onClick={() => saveFavorites([...favorites, { id: `f${Date.now()}`, label: `${card.fromName || name(card.from)} → ${card.toName || name(card.to)}`.slice(0, 30), from: card.from, to: card.to }]).then(() => setSaved(true))}>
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
        <Link to={`/?line=${card.lineId}`} className="btn sm grow">Voir sur la carte</Link>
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
          <Link key={s.id} to={`/?stop=${s.id}`} className="col" style={{ color: 'var(--ink)', padding: '8px 0', gap: 6, borderTop: '1px solid var(--line)' }}>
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
          <span className="small" style={card.warn ? { color: 'var(--accent-text)' } : undefined}>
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
        <Link to={`/?stop=${card.stopId}`} className="btn sm">Voir sur la carte</Link>
      </div>
    );
  }
  return null;
}
