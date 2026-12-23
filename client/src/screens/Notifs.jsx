import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Header, Icon, Toggle } from '../components/ui.jsx';
import { ago } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';

const KINDS = {
  bus: { icon: 'bus', tint: '#FDE3D3' },
  ctrl: { icon: 'badge', tint: '#DCE3EA' },
  perturb: { icon: 'alert', tint: '#FFF4D6' },
  wake: { icon: 'clock', tint: '#E3EEFF' },
  rappel: { icon: 'pin', tint: '#D6EFE3' }
};

const SETTINGS = [
  { key: 'bus', label: 'Mon bus arrive', hint: 'Pour tes trajets favoris' },
  { key: 'ctrl', label: 'Contrôleur sur mon trajet', hint: 'Signalé par les passagers' },
  { key: 'perturb', label: 'Ligne favorite perturbée', hint: 'Bouchon, panne, inondation' },
  { key: 'wake', label: 'Réveil à mon arrêt', hint: 'Vibration pendant le trajet' },
  { key: 'rappel', label: 'Rappel de partage', hint: 'Quand tu sembles être dans un bus' }
];

export default function Notifs() {
  const { notifications, setNotifications, settings, setSettings, notify } = useApp();
  const navigate = useNavigate();
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));

  useEffect(() => {
    localStorage.setItem('gb_notif_seen', String(Date.now()));
  }, []);

  const askPermission = async () => {
    if (!('Notification' in window)) return;
    setPerm(await Notification.requestPermission());
  };

  return (
    <div className="screen">
      <Header title="Notifications" back />
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 4 }}>
          {perm !== 'granted' && (
            <div className="banner info">
              <Icon name="bell" size={20} />
              <span className="grow">{perm === 'unsupported' ? 'Ce navigateur ne gère pas les notifications : les alertes s\'affichent dans l\'app.' : perm === 'denied' ? 'Notifications bloquées : autorise-les dans les réglages du navigateur.' : 'Autorise les notifications pour être prévenu même quand l\'app est en arrière-plan.'}</span>
              {perm === 'default' && <button className="btn sm" onClick={askPermission}>Autoriser</button>}
            </div>
          )}

          <section className="col" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="label">Récentes</div>
              {notifications.length > 0 && <button className="btn sm" style={{ background: 'transparent', color: 'var(--muted)', height: 28 }} onClick={() => { setNotifications([]); localStorage.setItem('gb_notifs', '[]'); }}>Tout effacer</button>}
            </div>
            {notifications.length === 0 && <div className="card empty">Aucune alerte pour le moment.</div>}
            {notifications.slice(0, 10).map((n) => {
              const k = KINDS[n.type] || KINDS.bus;
              // « Je monte » n'a de sens que si l'alerte est récente (20 min)
              const acts = (n.actions || []).filter((a) => !a.fresh || Date.now() - n.at < 20 * 60_000);
              return (
                <div key={n.id} className="card row" role={n.url ? 'link' : undefined} style={{ alignItems: 'flex-start', padding: '10px 14px', cursor: n.url ? 'pointer' : undefined }} onClick={() => n.url && navigate(n.url)}>
                  <span style={{ minWidth: 38, height: 38, borderRadius: 19, background: k.tint, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name={k.icon} size={18} color="#17181A" /></span>
                  <div className="grow">
                    <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{n.title}</span>
                      <span className="small">{ago(n.at)}</span>
                    </div>
                    <div style={{ fontSize: 13, color: 'var(--muted2)', lineHeight: 1.4, marginTop: 2 }}>{n.body}</div>
                    {acts.length > 0 && (
                      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                        {acts.map((a, i) => <button key={a.to} className={`btn sm ${i ? 'ghost' : ''}`} onClick={(e) => { e.stopPropagation(); navigate(a.to); }}>{a.label}</button>)}
                      </div>
                    )}
                    {!acts.length && n.url && <div className="small" style={{ marginTop: 4, fontWeight: 600, color: 'var(--accent-text)' }}>Voir ›</div>}
                  </div>
                </div>
              );
            })}
          </section>

          <section className="col" style={{ gap: 8 }}>
            <div className="label">Réglages</div>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              {SETTINGS.map((s, i) => (
                <div key={s.key} className="row" style={{ padding: '10px 14px', borderTop: i ? '1px solid var(--line)' : 'none' }}>
                  <div className="grow">
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{s.label}</div>
                    <div className="small">{s.hint}</div>
                  </div>
                  <Toggle on={settings.notif[s.key]} label={s.label} onChange={(v) => setSettings({ notif: { [s.key]: v } })} />
                </div>
              ))}
            </div>
            <div className="card row" style={{ justifyContent: 'space-between', padding: '12px 14px', flexWrap: 'wrap' }}>
              <div><div style={{ fontWeight: 600, fontSize: 14 }}>Prévenir quand le bus est à</div><div className="small">de ton arrêt</div></div>
              <div className="seg" style={{ gridTemplateColumns: 'repeat(3, auto)' }}>
                {[['1', '1 arrêt'], ['2', '2 arrêts'], ['5min', '5 min']].map(([v, l]) => (
                  <button key={v} className={settings.alertAt === v ? 'on' : ''} style={{ padding: '0 10px', height: 32 }} onClick={() => setSettings({ alertAt: v })}>{l}</button>
                ))}
              </div>
            </div>
            <button className="btn ghost" onClick={() => notify('bus', 'Test GbêBus', 'Les notifications fonctionnent sur ce téléphone.')}>Envoyer une notification de test</button>
          </section>
        </div>
      </div>
    </div>
  );
}
