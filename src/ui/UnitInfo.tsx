import { useState } from 'preact/hooks';
import { UNIT_STATS, cargoCapacity, cargoUsed, hitsOf, isCrippled, rankOf, unitDisplayName, type PlayerView, type Unit } from '../engine';
import { ordersText } from './actions';
import { UNIT_GLYPH } from './colors';
import { cargoLoad, cargoSummary, healthText } from './labels';
import { blur } from './blur';
import { Chevrons } from './Chevrons';
import { GROUND_HINTS, GROUND_NAMES, groundAt } from './ground';

export function HealthBar({ u }: { u: Unit }) {
  const hits = hitsOf(u);
  const pct = ((hits - u.damage) / hits) * 100;
  return (
    <div class="health" title={healthText(u)}>
      <div class="health-bar"><div class={`health-fill${isCrippled(u) ? ' crippled' : ''}`} style={{ width: `${pct}%` }} /></div>
      <span>{healthText(u)}</span>
      {isCrippled(u) && <span class="crippled-tag">Crippled</span>}
    </div>
  );
}

/** A labelled bar like the health bar: moves are blue, fuel is gold (red when the unit must think of going home). */
export function StatBar({ label, value, max, kind, low }: { label: string; value: number; max: number; kind: 'moves' | 'fuel'; low?: boolean }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  const text = `${label} ${value}/${max}`;
  return (
    <div class="health" title={text}>
      <div class="health-bar"><div class={`health-fill ${kind}${low ? ' low' : ''}`} style={{ width: `${pct}%` }} /></div>
      <span>{text}</span>
    </div>
  );
}

function whereText(view: PlayerView, u: Unit): string {
  const t = view.terrain[u.y * view.width + u.x];
  const ground = groundAt(view, u.x, u.y);
  let kind = ground ? GROUND_NAMES[ground] : 'Land';
  if (t === 'water') kind = 'Ocean';
  else if (t === 'city') {
    const c = view.knownCities.find((x) => x.x === u.x && x.y === u.y);
    kind = `City: ${c?.name ?? 'unknown'}`;
  }
  return `${u.x},${u.y} (${kind})`;
}

interface Props {
  view: PlayerView;
  unit: Unit;
  onRename: (name: string) => void;
  /** Opens the Orders menu at the given viewport point. */
  onOrders: (at: { x: number; y: number }) => void;
  onClose: () => void;
}

export function UnitInfo({ view, unit, onRename, onOrders, onClose }: Props) {
  const st = UNIT_STATS[unit.type];
  const [name, setName] = useState(unit.name ?? '');
  const cargo = view.myUnits.filter((c) => c.carriedBy === unit.id);
  return (
    <div
      class="card unit-info" role="dialog" aria-label="Unit information"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <h2><span class="glyph">{UNIT_GLYPH[unit.type]}</span> {unitDisplayName(unit)}<Chevrons rank={rankOf(unit.wins, unit.type)} /></h2>
      <form class="rename" onSubmit={(e) => { e.preventDefault(); onRename(name); }}>
        <input
          value={name} maxLength={24} placeholder={st.name} aria-label="Unit name"
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
        />
        <button type="submit" onClick={blur}>Rename</button>
      </form>
      <p>{whereText(view, unit)}</p>
      {groundAt(view, unit.x, unit.y) && groundAt(view, unit.x, unit.y) !== 'clear' && view.rules.advancedUnits && <p class="muted">{GROUND_HINTS[groundAt(view, unit.x, unit.y)!]}</p>}
      {unit.type !== 'airbase' && <p>Orders: {ordersText(view, unit)}</p>}
      <HealthBar u={unit} />
      <p class="muted">
        {st.name}: move {st.move}, attack {st.attack}, defense {st.defense}, hits {st.hits}
        {st.range !== null ? `, range ${st.range}` : ''}
      </p>
      {UNIT_STATS[unit.type].carries.length > 0 && (
        <p>{cargoLoad(cargoUsed(cargo), cargoCapacity(unit), unit.type)}{cargo.length > 0 && ` (${cargoSummary(cargo)})`}</p>
      )}
      <div class="picker-actions">
        <button onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          blur(e);
          onOrders({ x: r.left, y: r.bottom });
        }}>Orders</button>
        <button class="primary" onClick={(e) => { blur(e); onClose(); }}>OK</button>
      </div>
    </div>
  );
}
