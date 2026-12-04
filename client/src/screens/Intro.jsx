import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';

// Premier lancement : trois écrans courts, puis la demande de localisation
const SLIDES = [
  {
    title: 'Trouve ton bus en 2 secondes',
    text: "Dis où tu vas : GbêBus te donne la ligne, l'arrêt où monter et dans combien de minutes le bus arrive.",
    art: 'bus'
  },
  {
    title: 'Partage ton trajet, aide les autres',
    text: "Dans le bus, touche « Je monte » : les autres passagers voient le bus arriver en vrai. C'est anonyme et ça s'arrête quand tu descends.",
    art: 'people'
  },
  {
    title: 'Gagne des points',
    text: '+2 points par minute partagée, +10 par trajet et par signalement utile. Échange-les contre du crédit téléphone, un pass data ou un ticket de bus.',
    art: 'gift'
  }
];

function Art({ kind }) {
  if (kind === 'bus') {
    return (
      <svg width="260" height="260" viewBox="0 0 300 300" role="img" aria-label="Des bus sur une carte, suivis en direct par les passagers">
        <circle cx="150" cy="150" r="140" fill="#FDF1E9" />
        <path d="M40 200 Q 110 140 150 160 T 270 110" stroke="#fff" strokeWidth="18" fill="none" strokeLinecap="round" />
        <path d="M40 200 Q 110 140 150 160 T 270 110" stroke="#E8590C" strokeWidth="4" fill="none" strokeDasharray="2 10" strokeLinecap="round" />
        <rect x="112" y="118" width="76" height="60" rx="12" fill="#E8590C" />
        <rect x="122" y="128" width="56" height="20" rx="4" fill="#fff" opacity="0.9" />
        <circle cx="128" cy="178" r="7" fill="#17181A" />
        <circle cx="172" cy="178" r="7" fill="#17181A" />
        {[[80, 96, '#1D4ED8'], [226, 214, '#1D4ED8'], [232, 70, '#0F7B53']].map(([x, y, c]) => (
          <g key={x}><circle cx={x} cy={y} r="18" fill="#fff" /><circle cx={x} cy={y} r="7" fill={c} /></g>
        ))}
        <path d="M95 104 L 118 122 M 212 206 L 186 180 M 220 80 L 186 120" stroke="#1D4ED8" strokeWidth="2" strokeDasharray="3 4" />
      </svg>
    );
  }
  const [bg, color] = kind === 'people' ? ['#D6EFE3', '#0F7B53'] : ['#FDECC8', '#B23F06'];
  return (
    <div style={{ width: 220, height: 220, borderRadius: 110, background: bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }} aria-hidden>
      <Icon name={kind} size={96} color={color} stroke={1.6} />
    </div>
  );
}

export default function Intro() {
  const { finishOnboarding } = useApp();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const slide = SLIDES[step];
  const last = step === SLIDES.length - 1;

  return (
    <div className="onb">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="row" style={{ gap: 8, font: "700 18px 'Space Grotesk', sans-serif" }}>
          <span style={{ width: 32, height: 32, borderRadius: 9, background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="bus" size={18} color="#fff" />
          </span>
          GbêBus
        </div>
        <button className="btn ghost sm" style={{ border: 'none', background: 'transparent', color: 'var(--muted)' }} onClick={() => finishOnboarding(false)}>Passer</button>
      </div>

      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 220 }}>
        <Art kind={slide.art} />
      </div>

      <div className="col" style={{ gap: 14 }}>
        <h1 style={{ font: "700 30px/1.15 'Space Grotesk', sans-serif" }}>{slide.title}</h1>
        <p style={{ fontSize: 16, lineHeight: 1.5, color: 'var(--muted2)', minHeight: 72 }}>{slide.text}</p>
        <div className="dots" style={{ padding: '6px 0 2px' }} aria-label={`Étape ${step + 1} sur ${SLIDES.length + 1}`}>
          {[...SLIDES, null].map((_, i) => <span key={i} className={i === step ? 'on' : ''} />)}
        </div>
        <div className="row" style={{ gap: 10 }}>
          {step > 0 && <button className="btn lg ghost" onClick={() => setStep(step - 1)}>Retour</button>}
          <button className="btn lg grow" onClick={() => (last ? navigate('/permission') : setStep(step + 1))}>Suivant</button>
        </div>
      </div>
    </div>
  );
}
