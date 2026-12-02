import { useMemo, useState } from 'react';
import { norm } from '../lib/geo.js';
import { useApp } from '../lib/store.jsx';

/** Choix d'un arrêt par recherche (près de 1 000 stations : une liste déroulante serait inutilisable). */
export function StopSelect({ value, onChange, label, id }) {
  const { network } = useApp();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const current = network.stopsById.get(value);
  const results = useMemo(() => {
    const q = norm(query);
    if (q.length < 2) return [];
    const words = q.split(/\s+/);
    return network.stations
      .filter((s) => { const t = norm(`${s.name} ${s.commune} ${s.quartier || ''}`); return words.every((w) => t.includes(w)); })
      .sort((a, b) => Number(!norm(a.name).startsWith(words[0])) - Number(!norm(b.name).startsWith(words[0])) || a.name.localeCompare(b.name, 'fr'))
      .slice(0, 8);
  }, [query, network]);

  const pick = (s) => {
    onChange(s.id);
    setQuery('');
    setOpen(false);
  };

  return (
    <div className="field" style={{ position: 'relative' }}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        autoComplete="off"
        value={open ? query : current ? `${current.name} · ${current.commune}` : ''}
        placeholder="Tape le nom d'un arrêt, d'un quartier…"
        onFocus={() => { setOpen(true); setQuery(''); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => setQuery(e.target.value)}
      />
      {open && results.length > 0 && (
        <div className="results" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20 }}>
          {results.map((s) => (
            <button key={s.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)}>
              {s.name} <span className="small">· {s.quartier ? `${s.quartier}, ` : ''}{s.commune}</span>
            </button>
          ))}
        </div>
      )}
      {open && norm(query).length >= 2 && results.length === 0 && <span className="small">Aucun arrêt trouvé.</span>}
    </div>
  );
}

export default function FavoriteEditor({ fav, onClose }) {
  const { favorites, saveFavorites } = useApp();
  const [label, setLabel] = useState(fav?.label || '');
  const [from, setFrom] = useState(fav?.from || '');
  const [to, setTo] = useState(fav?.to || '');
  const [error, setError] = useState('');

  const save = async () => {
    if (!from || !to || from === to) return setError('Choisis deux arrêts différents.');
    const item = { id: fav?.id || `f${Date.now()}`, label: label.trim() || 'Mon trajet', from, to };
    const list = fav ? favorites.map((f) => (f.id === fav.id ? item : f)) : [...favorites, item];
    try {
      await saveFavorites(list);
      onClose();
    } catch (e) {
      setError(e.message);
    }
  };

  const remove = async () => {
    await saveFavorites(favorites.filter((f) => f.id !== fav.id)).catch(() => {});
    onClose();
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={fav ? 'Modifier le favori' : 'Nouveau favori'} onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <h2 className="h2" style={{ fontSize: 20 }}>{fav ? 'Modifier le favori' : 'Nouveau favori'}</h2>
        <label className="field" htmlFor="fav-label">
          Nom
          <input id="fav-label" className="input" placeholder="Ex. : Maison → Travail" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={30} />
        </label>
        <StopSelect id="fav-from" label="Départ" value={from} onChange={setFrom} />
        <StopSelect id="fav-to" label="Arrivée" value={to} onChange={setTo} />
        {error && <div className="banner warn">{error}</div>}
        <button className="btn lg block" onClick={save}>Enregistrer</button>
        {fav && <button className="btn block ghost" onClick={remove}>Supprimer ce favori</button>}
      </div>
    </div>
  );
}
