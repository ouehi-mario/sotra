import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';

const PROMISES = [
  { icon: 'bus', tint: '#FDF1E9', color: '#B23F06', title: 'Uniquement pendant le trajet', text: 'Le partage démarre quand tu montes et s\'arrête quand tu descends.' },
  { icon: 'shield', tint: '#D6EFE3', color: '#0F7B53', title: 'Anonyme', text: 'Les autres voient un bus, jamais toi. On ne garde pas l\'historique de tes trajets.' },
  { icon: 'stopcircle', tint: '#E3EEFF', color: '#1D4ED8', title: 'Tu arrêtes quand tu veux', text: 'Un clic suffit, et tu peux tout désactiver dans ton profil.' }
];

export default function Permission() {
  const { finishOnboarding } = useApp();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const allow = () => {
    setBusy(true);
    const done = (ok) => {
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
      finishOnboarding(ok);
      navigate('/', { replace: true });
    };
    if (!('geolocation' in navigator)) return done(false);
    navigator.geolocation.getCurrentPosition(() => done(true), () => done(false), { timeout: 15000 });
  };

  return (
    <div className="onb">
      <button className="iconbtn" aria-label="Retour" style={{ marginLeft: -10 }} onClick={() => navigate('/bienvenue')}><Icon name="back" /></button>
      <div style={{ width: 72, height: 72, borderRadius: 22, background: 'var(--blue-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="pin" size={34} color="#1D4ED8" />
      </div>
      <div className="col" style={{ gap: 10 }}>
        <h1 style={{ font: "700 30px/1.15 'Space Grotesk', sans-serif" }}>Ta position, seulement dans le bus</h1>
        <p style={{ fontSize: 16, lineHeight: 1.5, color: 'var(--muted2)' }}>C'est grâce aux passagers que tout le monde voit les bus. Voici notre promesse :</p>
      </div>
      <div className="col" style={{ gap: 12 }}>
        {PROMISES.map((p) => (
          <div className="promise" key={p.title}>
            <span className="ic" style={{ background: p.tint }}><Icon name={p.icon} size={20} color={p.color} /></span>
            <div>
              <div style={{ fontWeight: 600, fontSize: 15 }}>{p.title}</div>
              <div className="small" style={{ fontSize: 13, lineHeight: 1.4, marginTop: 2 }}>{p.text}</div>
            </div>
          </div>
        ))}
      </div>
      <div style={{ flex: 1 }} />
      <div className="col" style={{ gap: 10 }}>
        <div className="dots" style={{ paddingBottom: 6 }}><span /><span /><span /><span className="on" /></div>
        <button className="btn lg block" onClick={allow} disabled={busy}>{busy ? 'Un instant…' : 'Autoriser la localisation'}</button>
        <button className="btn block" style={{ background: 'transparent', color: 'var(--muted)' }} onClick={() => { finishOnboarding(false); navigate('/', { replace: true }); }}>
          Plus tard (mode démo)
        </button>
      </div>
    </div>
  );
}
