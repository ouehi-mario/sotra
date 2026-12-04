import { useState } from 'react';
import PlaceInput from '../components/PlaceInput.jsx';
import { useApp } from '../lib/store.jsx';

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
        <PlaceInput id="fav-from" label="Départ" value={from} onChange={setFrom} myPosition />
        <PlaceInput id="fav-to" label="Arrivée" value={to} onChange={setTo} />
        {error && <div className="banner warn">{error}</div>}
        <button className="btn lg block" onClick={save}>Enregistrer</button>
        {fav && <button className="btn block ghost" onClick={remove}>Supprimer ce favori</button>}
      </div>
    </div>
  );
}
