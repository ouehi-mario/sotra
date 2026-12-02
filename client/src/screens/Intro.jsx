import { Link } from 'react-router-dom';
import { Icon } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';

export default function Intro() {
  const { finishOnboarding } = useApp();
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
        <svg width="280" height="280" viewBox="0 0 300 300" role="img" aria-label="Des bus sur une carte, suivis en direct par les passagers">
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
      </div>

      <div className="col" style={{ gap: 14 }}>
        <h1 style={{ font: "700 32px/1.1 'Space Grotesk', sans-serif" }}>Sache où est ton bus. En vrai.</h1>
        <p style={{ fontSize: 16, lineHeight: 1.5, color: 'var(--muted2)' }}>
          Les passagers à bord partagent la position du bus. Toi, tu vois où il est et quand il arrive, sans attendre au soleil pour rien.
        </p>
        <div className="dots" style={{ padding: '6px 0 2px' }}><span className="on" /><span /></div>
        <Link to="/permission" className="btn lg block">Suivant</Link>
      </div>
    </div>
  );
}
