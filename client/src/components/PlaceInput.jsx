import { useEffect, useMemo, useRef, useState } from 'react';
import { distance } from '../lib/geo.js';
import { refName, searchPlaces } from '../lib/places.js';
import { useApp } from '../lib/store.jsx';
import { Icon } from './ui.jsx';

/**
 * Champ « départ » ou « arrivée » : on tape librement (fautes tolérées), ✕ pour effacer.
 * Propose les communes, quartiers et arrêts, les plus desservis en premier.
 * value : identifiant d'arrêt ou « place:Nom » ; stopsOnly : seulement des arrêts (position de démo).
 */
export default function PlaceInput({ value, onChange, label, id, placeholder, stopsOnly = false, myPosition = false, icon, hint }) {
  const { network, location } = useApp();
  const [text, setText] = useState(() => refName(network, value));
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false); // l'utilisateur a modifié le texte depuis le dernier choix
  const inputRef = useRef(null);
  // valeurs à jour pour le délai de onBlur (sinon il voit l'état d'avant le choix et vide le champ)
  const typedRef = useRef(false);
  const valueRef = useRef(value);
  typedRef.current = typed;
  valueRef.current = value;

  // valeur changée de l'extérieur (inversion, lien, position) : on affiche son nom
  useEffect(() => { if (!typed) setText(refName(network, value)); }, [value, network]); // eslint-disable-line react-hooks/exhaustive-deps

  const nearest = useMemo(() => {
    if (!myPosition || !location) return null;
    return network.stations.reduce((best, s) => (!best || distance(location, s) < distance(location, best) ? s : best), null);
  }, [myPosition, location, network]);

  const results = useMemo(() => {
    if (!typed) return [];
    const list = searchPlaces(network.search, text, stopsOnly ? 12 : 8);
    return stopsOnly ? list.filter((e) => e.kind === 'stop').slice(0, 8) : list;
  }, [typed, text, network, stopsOnly]);

  const pick = (ref) => {
    typedRef.current = false;
    valueRef.current = ref;
    setTyped(false);
    setText(refName(network, ref));
    setOpen(false);
    onChange(ref);
    inputRef.current?.blur();
  };
  const clear = () => {
    setText('');
    setTyped(true);
    setOpen(true);
    onChange('');
    inputRef.current?.focus();
  };

  return (
    <div className="field placeinput" style={{ position: 'relative' }}>
      {label && <label htmlFor={id}>{label}</label>}
      <div className="inputwrap">
        {icon && <span className="lead" aria-hidden>{icon}</span>}
        <input
          ref={inputRef}
          id={id}
          className="input"
          autoComplete="off"
          enterKeyHint="search"
          value={text}
          placeholder={placeholder || "Commune, quartier ou arrêt…"}
          onFocus={(e) => { setOpen(true); e.target.select(); }}
          onBlur={() => setTimeout(() => {
            setOpen(false);
            // rien choisi : on revient au nom de la valeur actuelle
            if (typedRef.current) { setTyped(false); setText(refName(network, valueRef.current)); }
          }, 150)}
          onChange={(e) => {
            setText(e.target.value);
            setTyped(true);
            setOpen(true);
            // champ vidé au clavier : plus de départ / d'arrivée, les anciens résultats disparaissent
            if (!e.target.value.trim() && value) onChange('');
          }}
          onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { e.preventDefault(); pick(results[0].ref); } }}
        />
        {text && (
          <button type="button" className="clearbtn" aria-label={`Effacer ${label || 'le champ'}`} onMouseDown={(e) => e.preventDefault()} onClick={clear}>
            <Icon name="close" size={16} />
          </button>
        )}
      </div>
      {hint && <span className="small" style={{ fontWeight: 400 }}>{hint}</span>}
      {open && (results.length > 0 || (nearest && !typed)) && (
        <div className="results" style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 30, marginTop: 4 }}>
          {nearest && !typed && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(nearest.id)}>
              <Icon name="locate" size={18} /> <span className="grow">Ma position <span className="small">· arrêt {nearest.name}</span></span>
            </button>
          )}
          {results.map((e) => (
            <button key={e.ref} type="button" onMouseDown={(ev) => ev.preventDefault()} onClick={() => pick(e.ref)}>
              <Icon name={e.kind === 'stop' ? 'pin' : 'map'} size={18} />
              <span className="grow">{e.name} <span className="small">· {e.sub}</span></span>
            </button>
          ))}
        </div>
      )}
      {open && typed && text.trim().length >= 2 && results.length === 0 && <span className="small" style={{ fontWeight: 400 }}>Aucun lieu trouvé. Essaie le nom d'une commune ou d'un arrêt proche.</span>}
    </div>
  );
}
