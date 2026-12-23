import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtFare, norm } from '../lib/geo.js';
import { Icon, LineBadge, LiveDot } from '../components/ui.jsx';
import { useApp } from '../lib/store.jsx';

export default function Lignes() {
  const { network, vehicles, favLines } = useApp();
  const [query, setQuery] = useState('');
  const q = norm(query);
  const sorted = network.lines
    .filter((l) => !q || norm(`${l.id} ${(l.oldIds || []).join(' ')} ${l.name} ${l.network}`).includes(q) || l.stops.some((id) => norm(network.stopsById.get(id)?.name).includes(q)))
    .sort((a, b) => Number(Boolean(a.suspended)) - Number(Boolean(b.suspended)) || Number(favLines.includes(b.id)) - Number(favLines.includes(a.id)));
  return (
    <div className="screen">
      <header className="pagehead" style={{ padding: '16px 16px 8px' }}>
        <h1>Lignes</h1>
        <Link to="/itineraire" className="btn sm ghost" style={{ marginLeft: 'auto' }}><Icon name="search" size={16} /> Itinéraire</Link>
      </header>
      <div className="scroll">
        <div className="pad" style={{ paddingTop: 6, gap: 10 }}>
          <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Chercher parmi les ${network.lines.length} lignes (numéro, quartier, arrêt…)`} aria-label="Chercher une ligne" />
          {sorted.length === 0 && <div className="card empty">Aucune ligne ne correspond.</div>}
          {sorted.map((l) => {
            const vs = vehicles.filter((v) => v.lineId === l.id);
            const live = vs.filter((v) => !v.estimated).length;
            return (
              <Link key={l.id} to={`/lignes/${l.id}`} className="card row" style={{ color: 'var(--ink)' }}>
                <LineBadge line={l} size="lg" />
                <div className="grow">
                  <div style={{ fontWeight: 600, fontSize: 16 }}>{l.name} {favLines.includes(l.id) && <span style={{ color: 'var(--accent)' }}>★</span>}</div>
                  <div className="small" style={{ fontSize: 12 }}>{l.network}{l.oldIds?.length ? ` · ex-${l.oldIds.join(', ')}` : ''}{l.estimated ? ' · tracé estimé' : ''}{l.suspended &&<strong style={{ color: 'var(--danger)' }}> · Suspendue</strong>}</div>
                  <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                    <LiveDot live={live > 0} />
                    {live > 0 ? `${live} bus en direct` : `${vs.length} bus estimés`} · {l.directions[0].stopIds.length} arrêts{l.fare ? ` · ${fmtFare(l.fare)}` : ''}
                  </div>
                </div>
                <Icon name="back" size={18} style={{ transform: 'rotate(180deg)' }} />
              </Link>
            );
          })}
          <p className="small" style={{ textAlign: 'center', marginTop: 8, lineHeight: 1.5 }}>Lignes SOTRA : {network.attribution}. Horaires estimés quand la fréquence réelle n'est pas connue.</p>
        </div>
      </div>
    </div>
  );
}
