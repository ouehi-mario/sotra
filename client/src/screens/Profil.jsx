import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/ui.jsx';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.jsx';
import PlaceInput from '../components/PlaceInput.jsx';

const BADGE_STYLE = {
  passager: { bg: '#FDE3D3', icon: 'seat' },
  guide: { bg: '#D6EFE3', icon: 'pin' },
  chef: { bg: '#FDECC8', icon: 'lines' },
  roi: { bg: '#E6E1F5', icon: 'star' }
};

export default function Profil() {
  const { user, refreshUser, updateProfile, settings, setSettings, network, locStatus, setToast } = useApp();
  const [rewards, setRewards] = useState([]);
  const [editing, setEditing] = useState(false);
  const [howOpen, setHowOpen] = useState(false); // « Comment gagner des points »
  const [name, setName] = useState('');
  const [commune, setCommune] = useState('');
  // un échange à la fois ; la même demande (requestId) renvoyée après une coupure n'est jamais servie deux fois
  const redeeming = useRef(null);

  useEffect(() => { api.rewards().then(setRewards).catch(() => {}); refreshUser(); }, [refreshUser]);
  useEffect(() => { if (user) { setName(user.name); setCommune(user.commune); } }, [user]);

  if (!user) return <div className="empty">Chargement…</div>;
  const lvl = user.level;
  const pct = lvl.next ? Math.round(((user.points - lvl.min) / (lvl.next.min - lvl.min)) * 100) : 100;
  const initials = user.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const communes = [...new Set(network.stops.map((s) => s.commune))].sort();

  const redeem = async (r) => {
    if (redeeming.current) return;
    redeeming.current = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`.replace(/[^0-9]/g, '');
    try {
      const body = { rewardId: r.id, requestId: redeeming.current };
      const out = await api.redeem(body).catch((e) => (e instanceof TypeError ? api.redeem(body) : Promise.reject(e))); // réseau coupé : on renvoie la même demande
      setToast({ title: 'Récompense obtenue !', body: `${r.label} · code ${out.code} (démo : à brancher sur un vrai partenaire)` });
      refreshUser();
    } catch (e) {
      setToast({ title: 'Pas encore', body: e.message });
    } finally {
      redeeming.current = null;
    }
  };

  const saveProfile = async () => {
    await updateProfile({ name, commune }).catch(() => {});
    setEditing(false);
  };

  return (
    <div className="screen">
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 20 }}>
          <section className="card dark col" style={{ gap: 14, padding: 18, borderRadius: 22 }}>
            <div className="row">
              <div style={{ width: 52, height: 52, borderRadius: 26, background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', font: "700 20px 'Space Grotesk', sans-serif" }}>{initials || 'GB'}</div>
              <div className="grow">
                <div style={{ fontWeight: 600, fontSize: 17 }}>{user.name}</div>
                <div className="small light" style={{ fontSize: 13 }}>Niveau {lvl.index} · {lvl.name}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="big" style={{ fontSize: 26 }}>{user.points.toLocaleString('fr-FR')}</div>
                <div className="small light">points</div>
              </div>
            </div>
            <div className="col" style={{ gap: 6 }}>
              <div className="progress"><div style={{ width: `${Math.min(100, Math.max(3, pct))}%` }} /></div>
              <div className="small light">{lvl.next ? <>Encore {lvl.next.missing} points pour devenir <strong style={{ color: '#fff' }}>{lvl.next.name}</strong></> : 'Niveau maximum atteint, bravo !'}</div>
            </div>
          </section>

          <section className="card row">
            <span style={{ width: 40, height: 40, borderRadius: 20, background: 'var(--green-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Icon name="people" size={20} color="#0F7B53" /></span>
            <div style={{ fontSize: 14, lineHeight: 1.4 }}>
              {user.helped > 0
                ? <>Grâce à toi, <strong>{user.helped} personne{user.helped > 1 ? 's' : ''}</strong> {user.helped > 1 ? 'ont' : 'a'} pu savoir où était leur bus.</>
                : <>Partage ton prochain trajet en bus : chaque minute aide les autres passagers à voir le bus arriver.</>}
            </div>
          </section>

          <div className="grid3">
            <div className="card stat"><div className="big" style={{ fontSize: 22 }}>{user.trips}</div><div className="small">trajets partagés</div></div>
            <div className="card stat"><div className="big" style={{ fontSize: 22 }}>{user.reports}</div><div className="small">signalements</div></div>
            {/* pas de « 1er à Yopougon » avec 0 point : le rang ne compte qu'une fois qu'on a aidé */}
            {user.points > 0
              ? <div className="card stat"><div className="big" style={{ fontSize: 22 }}>{user.rank}<sup style={{ fontSize: 12 }}>{user.rank === 1 ? 'er' : 'e'}</sup></div><div className="small">à {user.commune}</div></div>
              : <div className="card stat"><div className="big" style={{ fontSize: 22 }}>—</div><div className="small">pas encore classé</div></div>}
          </div>

          <section className="col" style={{ gap: 10 }}>
            <h2 className="h2">Badges</h2>
            <div className="badges">
              {user.badges.map((b) => (
                <div key={b.id} style={{ opacity: b.got ? 1 : 0.4 }}>
                  <div className="circle" style={{ background: BADGE_STYLE[b.id].bg }}><Icon name={BADGE_STYLE[b.id].icon} size={24} color="#17181A" /></div>
                  {b.label}
                </div>
              ))}
            </div>
          </section>

          <section className="card col" style={{ gap: 10 }} id="recompenses">
            <button className="row" style={{ border: 'none', background: 'none', padding: 0, textAlign: 'left', color: 'var(--ink)' }} aria-expanded={howOpen} onClick={() => setHowOpen(!howOpen)}>
              <h2 className="h2 grow">Récompenses</h2>
              <span className="small" style={{ color: 'var(--accent-text)', fontWeight: 600 }}>Comment gagner des points ?</span>
              <Icon name="down" size={18} style={{ transform: howOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
            </button>
            {howOpen && (
              <div className="howpoints">
                <div><strong>+2</strong> par minute où tu partages la position de ton bus (touche « Je monte » dans un itinéraire ou sur la carte)</div>
                <div><strong>+10</strong> par trajet partagé d'au moins 2 minutes</div>
                <div><strong>+10</strong> par signalement (bus plein, bouchon, contrôleur…)</div>
                <div><strong>+2</strong> chaque fois qu'un autre passager confirme ton signalement</div>
                <div className="small">Touche une récompense quand tu as assez de points pour l'obtenir.</div>
              </div>
            )}
            {rewards.map((r) => (
              <div key={r.id} className="row">
                <Icon name="gift" size={18} />
                <div className="grow" style={{ fontSize: 14 }}>
                  {r.label}
                  {user.points < r.cost && <div className="small">encore {(r.cost - user.points).toLocaleString('fr-FR')} points</div>}
                </div>
                <button className="btn sm" style={user.points >= r.cost ? { background: 'var(--accent)' } : { background: 'var(--card)', color: 'var(--muted)', border: '1px solid var(--line2)' }} onClick={() => redeem(r)}>
                  {r.cost.toLocaleString('fr-FR')} pts
                </button>
              </div>
            ))}
          </section>

          <section className="col" style={{ gap: 8 }}>
            <h2 className="h2">Réglages</h2>
            <div className="card col" style={{ gap: 12 }}>
              {editing ? (
                <>
                  <label className="field" htmlFor="name">Ton prénom (visible dans le classement)
                    <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} />
                  </label>
                  <label className="field" htmlFor="commune">Ta commune
                    <select id="commune" className="input" value={commune} onChange={(e) => setCommune(e.target.value)}>
                      {communes.map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </label>
                  <button className="btn" onClick={saveProfile}>Enregistrer</button>
                </>
              ) : (
                <button className="row" style={{ border: 'none', background: 'none', padding: 0, textAlign: 'left' }} onClick={() => setEditing(true)}>
                  <Icon name="user" size={20} /><span className="grow" style={{ fontWeight: 600 }}>Modifier mon profil</span><span className="small">{user.commune}</span>
                </button>
              )}
              <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: 0 }} />
              <div className="field">Ma position
                <div className="seg" style={{ gridTemplateColumns: '1fr 1fr' }}>
                  <button className={settings.locMode === 'gps' ? 'on' : ''} onClick={() => setSettings({ locMode: 'gps' })}>GPS du téléphone</button>
                  <button className={settings.locMode === 'demo' ? 'on' : ''} onClick={() => setSettings({ locMode: 'demo' })}>Mode démo</button>
                </div>
                {locStatus === 'denied' && <span className="small" style={{ color: 'var(--danger)' }}>GPS refusé ou indisponible (le GPS demande une adresse https) : position de démo utilisée.</span>}
              </div>
              {(settings.locMode === 'demo' || locStatus === 'denied') && (
                <PlaceInput stopsOnly id="demo-stop" label="Position de démo : je suis à" value={settings.demoStop} onChange={(v) => v && setSettings({ demoStop: v })} />
              )}
              <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: 0 }} />
              <div className="field">Thème
                <div className="seg" style={{ gridTemplateColumns: '1fr 1fr 1fr' }} role="group" aria-label="Thème">
                  {[['auto', 'Automatique'], ['light', 'Clair'], ['dark', 'Sombre']].map(([v, label]) => (
                    <button key={v} className={(settings.theme || 'auto') === v ? 'on' : ''} aria-pressed={(settings.theme || 'auto') === v} onClick={() => setSettings({ theme: v })}>{label}</button>
                  ))}
                </div>
                <span className="small">Automatique : comme le réglage de ton téléphone.</span>
              </div>
              <hr style={{ border: 'none', borderTop: '1px solid var(--line)', margin: 0 }} />
              <Link to="/notifications" className="row" style={{ color: 'var(--ink)' }}><Icon name="bell" size={20} /><span className="grow" style={{ fontWeight: 600 }}>Notifications</span><Icon name="back" size={16} style={{ transform: 'rotate(180deg)' }} /></Link>
            </div>
            <p className="small" style={{ lineHeight: 1.5, padding: '0 4px' }}>
              Vie privée : ta position n'est envoyée que pendant un trajet partagé, sans ton nom. Les autres voient un bus, jamais une personne, et le serveur ne garde pas l'historique de tes trajets.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
