import { Icon } from './ui.jsx';

/**
 * Suivre le bus d'arrêt en arrêt : les arrêts déjà passés sont grisés, le bus est placé
 * entre deux arrêts (ou à l'arrêt). Les arrêts sont ceux d'une ligne dans un sens : { id, prog }.
 * @param {{ network, stops: {id:string, prog:number}[], busProg: number|null, color: string,
 *   label?: (s) => string|null, right?: (s) => any, below?: (s) => any, strong?: (s) => boolean, busText?: string }} p
 */
export default function BusTrack({ network, stops, busProg, color, label, right, below, strong, busText = 'Le bus' }) {
  const name = (id) => network.stopsById.get(id)?.name || id;
  const rows = [];
  let placed = busProg == null;
  stops.forEach((s, k) => {
    if (s.gap) { rows.push({ gap: s.gap }); return; }
    const at = !placed && Math.abs(s.prog - busProg) <= 30;
    if (!placed && !at && s.prog > busProg) {
      rows.push({ bus: true, text: k === 0 ? `${busText} arrive vers ${name(s.id)}` : `${busText} roule vers ${name(s.id)}` });
      placed = true;
    }
    rows.push({ s, passed: busProg != null && s.prog < busProg - 30 });
    if (at) { rows.push({ bus: true, text: `${busText} est à ${name(s.id)}`, at: true }); placed = true; }
  });

  return (
    <div className="tl bustrack">
      {rows.map((r, i) => {
        const last = i === rows.length - 1;
        if (r.gap) {
          return (
            <div key={`gap${i}`} className="tl-item" style={{ minHeight: 28 }}>
              <div className="tl-rail"><div className="rail" style={{ flex: 1, borderLeft: `3px dotted ${color}`, background: 'transparent', width: 0 }} /></div>
              <div className="small grow" style={{ paddingBottom: 6 }}>⋯ {r.gap} arrêt{r.gap > 1 ? 's' : ''}</div>
            </div>
          );
        }
        if (r.bus) {
          return (
            <div key={`bus${i}`} className="tl-item busnow" aria-live="polite">
              <div className="tl-rail">
                <div className="busdot" style={{ background: color }}><Icon name="bus" size={14} color="#fff" /></div>
                <div className="rail" style={{ flex: 1, background: last ? 'transparent' : color }} />
              </div>
              <div className="grow busnowtext">{r.text}</div>
            </div>
          );
        }
        const s = r.s;
        const big = strong?.(s);
        return (
          <div key={s.id} className={`tl-item${r.passed ? ' passed' : ''}`} style={{ minHeight: 40 }}>
            <div className="tl-rail">
              <div className="node" style={{ width: 14, height: 14, marginTop: 3, borderColor: big ? 'var(--blue)' : color, background: r.passed ? color : undefined }} />
              <div className="rail" style={{ flex: 1, background: last ? 'transparent' : color }} />
            </div>
            <div className="col grow" style={{ gap: 4, paddingBottom: 8 }}>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', fontWeight: big ? 700 : 500 }}>
                <span>{name(s.id)}{label?.(s) ? <span className="small" style={{ fontWeight: 500 }}> · {label(s)}</span> : null}</span>
                <span className="small" style={{ fontWeight: 500, fontSize: 13 }}>{r.passed ? 'passé' : right?.(s)}</span>
              </div>
              {below?.(s)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
