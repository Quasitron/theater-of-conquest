import { useState } from 'preact/hooks';
import {
  CITY_STRENGTH_HITS, NEW_UNIT_ORDERS, UNIT_STATS, newUnitOrderFits, buildableTypes, buildTime, warTornSpeedPercent, warTornTurnsLeft, garrisonBonus, pathMapFromView, rankOf, routeUnitTypes, unitDisplayName,
  type City, type CityRoute, type NewUnitOrder, type PlayerView, type UnitType,
} from '../engine';
import { UNIT_GLYPH } from './colors';
import { cityIsCoastal, inProductionCount, statsText, turnsToComplete } from './labels';
import { PlacedDialog } from './LeaderLine';
import type { Pt } from './placement';
import { blur } from './blur';
import { ordersText, routeDestinations } from './actions';
import { Chevrons } from './Chevrons';
import { UnitCard } from './UnitCard';

interface Props {
  view: PlayerView;
  city: City;
  anchor: Pt | null;
  /** Your colour, for the frame round the city picture. */
  color?: string;
  /** The latest command error, if any (the top bar is hidden behind the dialog). */
  error?: string | null;
  onPick: (t: UnitType | null) => void;
  onRename: (name: string) => void;
  /** Sets (or with null, clears) what the city builds after the current unit completes. */
  onSetNext?: (t: UnitType | null) => void;
  /** Sets (or with null, clears) the orders each newly built unit gets. */
  onSetNewOrders?: (o: NewUnitOrder | null) => void;
  /** Replaces the city's routes with this list (empty clears them). Returns true when it was accepted. */
  onSetRoutes?: (routes: Omit<CityRoute, 'by'>[]) => boolean;
  /** Mouse-only: selects a unit listed in the City view; the screen then closes. */
  onSelectUnit?: (id: number) => void;
  onClose: () => void;
  /** Opens on the Production list (a prompt to choose) rather than the city's info. */
  startOnProduction?: boolean;
  /** `city` stands for an Airbase (its id -(unit id) - 1): only its routes are shown. */
  airbase?: boolean;
}


const NEW_ORDER_NAMES: Record<NewUnitOrder, string> = { sentry: 'Sentry', pickup: 'Wait for Pickup', explore: 'Explore', hunt: 'Hunt' };

export function routeSummary(view: PlayerView, route: CityRoute, from: number): string {
  const dest = routeDestinations(view, from).find((c) => c.id === route.destId);
  const types = route.types.map((t) => UNIT_STATS[t].name).join(', ');
  const on = route.arrival === 'explore' ? 'Explore' : route.arrival === 'sentry' ? 'Sentry' : route.arrival === 'pickup' ? 'Wait for Pickup' : 'Wait for orders';
  return `${types} → ${dest ? dest.name : 'a lost destination'} (${on})`;
}

export function CityScreen({ view, city, anchor, color, error, onPick, onRename, onSetNext, onSetNewOrders, onSetRoutes, onSelectUnit, onClose, startOnProduction = false, airbase = false }: Props) {
  const coastal = cityIsCoastal(view, city);
  const ROWS: (UnitType | null)[] = [null, ...buildableTypes(view.rules)];
  const usable = (t: UnitType | null) => t === null || coastal || UNIT_STATS[t].domain !== 'sea';
  // The highlight is a pending choice: OK and Enter apply it, Esc drops it.
  const [cursor, setCursor] = useState<UnitType | null>(city.production);
  const [hover, setHover] = useState<UnitType | null>(null);
  const [mode, setMode] = useState<'list' | 'city' | 'route'>(airbase ? 'route' : startOnProduction ? 'list' : 'city');
  const [name, setName] = useState(city.name);

  // Route form: unit types the route cannot serve are greyed out, per the chosen destination.
  // Your own cities come first, then your allies'.
  const mineFirst = (c: { owner: number | null }) => (c.owner === view.me ? 0 : 1);
  const others = routeDestinations(view, city.id).filter((c) => c.id !== city.id).sort((a, b) => mineFirst(a) - mineFirst(b) || a.name.localeCompare(b.name));
  // A city can have several routes, each unit type on at most one. The form edits one of them (or a new one).
  const routes = city.routes ?? [];
  const first = routes[0];
  const [editing, setEditing] = useState<number | null>(first ? 0 : null); // index in `routes`; null = a new route
  const [destId, setDestId] = useState<number | null>(first?.destId ?? others[0]?.id ?? null);
  const [routeTypes, setRouteTypes] = useState<UnitType[]>(first?.types ?? []);
  const [blockWait, setBlockWait] = useState(first?.blockWait ?? 3);
  const [arrival, setArrival] = useState<'wait' | 'sentry' | 'pickup' | 'explore'>(first?.arrival ?? 'wait');
  const dest = others.find((c) => c.id === destId) ?? null;
  const canGo = dest ? routeUnitTypes(pathMapFromView(view), city, dest, dest.id < 0) : null;
  const chosen = canGo ? routeTypes.filter((t) => canGo[t]) : [];
  const toggleType = (t: UnitType) =>
    setRouteTypes(routeTypes.includes(t) ? routeTypes.filter((x) => x !== t) : [...routeTypes, t]);
  /** Loads route `i` (or a blank new one) into the form. */
  const edit = (i: number | null) => {
    const r = i === null ? undefined : routes[i];
    setEditing(i);
    setDestId(r?.destId ?? others[0]?.id ?? null);
    setRouteTypes(r?.types ?? []);
    setBlockWait(r?.blockWait ?? 3);
    setArrival(r?.arrival ?? 'wait');
  };
  const plain = (r: CityRoute): Omit<CityRoute, 'by'> => ({ destId: r.destId, types: r.types, blockWait: r.blockWait, arrival: r.arrival });
  // The route the form describes replaces route `editing` (or is added); its types are taken from the other routes.
  const saveRoute = () => {
    if (destId === null || chosen.length === 0) return;
    const rest = routes
      .map((r, i) => (i === editing ? null : { ...plain(r), types: r.types.filter((t) => !chosen.includes(t)) }))
      .filter((r): r is Omit<CityRoute, 'by'> => r !== null && r.types.length > 0);
    const mine = { destId, types: chosen, blockWait, arrival };
    const next = editing !== null && editing < routes.length ? [...rest.slice(0, editing), mine, ...rest.slice(editing)] : [...rest, mine];
    if (onSetRoutes?.(next)) edit(null);
  };
  const removeRoute = (i: number) => {
    if (onSetRoutes?.(routes.filter((_, j) => j !== i).map(plain))) edit(null);
  };
  /** Where a type already goes on one of the city's other routes, for the checkbox hint. */
  const takenBy = (t: UnitType): string | null => {
    const r = routes.find((x, i) => i !== editing && x.types.includes(t));
    return r ? others.find((c) => c.id === r.destId)?.name ?? 'another destination' : null;
  };

  const commit = () => {
    if (cursor !== city.production) onPick(cursor);
    onClose();
  };
  const move = (delta: 1 | -1) => {
    let i = ROWS.indexOf(cursor);
    for (;;) {
      i += delta;
      if (i < 0 || i >= ROWS.length) return;
      if (usable(ROWS[i])) return setCursor(ROWS[i]);
    }
  };
  const onKey = (e: KeyboardEvent): boolean => {
    if (e.key === 'Escape') {
      onClose();
      return true;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (mode !== 'list' || tag === 'INPUT' || tag === 'SELECT') return false;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      move(e.key === 'ArrowUp' ? -1 : 1);
      return true;
    }
    if (e.key === 'Enter' && tag !== 'BUTTON') {
      commit();
      return true;
    }
    return false;
  };

  const shown = hover ?? cursor;
  const newOrders = city.newUnitOrders?.by === view.me ? city.newUnitOrders.kind : null;
  const here = view.myUnits.filter((u) => u.x === city.x && u.y === city.y && u.carriedBy === null);
  const progress = city.production
    ? { type: city.production, done: city.progress, total: buildTime(city, city.production) }
    : null;
  // How well the city would stand up to an attack (only the rules that are on).
  const landHere = here.filter((u) => UNIT_STATS[u.type].domain === 'land').length;
  const defence: string[] = [];
  if (view.rules.cityStrength) defence.push(`Strength ${CITY_STRENGTH_HITS - (city.damage ?? 0)}/${CITY_STRENGTH_HITS}`);
  if (view.rules.garrisonsDefend) {
    defence.push(`Garrison defence +${garrisonBonus(landHere)} (${landHere} land unit${landHere === 1 ? '' : 's'} inside)`);
  }
  if (city.capital) defence.push('Capital: builds 25% faster');
  const speed = city.warTorn ? warTornSpeedPercent(city.warTorn) : 100;
  const turnsLeft = warTornTurnsLeft(city);
  const defenceBlock = (defence.length > 0 || !!city.warTorn) && (
    <div class="city-defence">
      {defence.map((d) => <p key={d}>{d}</p>)}
      {city.warTorn ? (
        <div class="progress" title={`Builds at ${speed}% of full speed`}>
          <span>War-torn: builds at {speed}% of full speed. Full capacity in {turnsLeft} turn{turnsLeft === 1 ? '' : 's'}.</span>
          <div class="progress-bar"><div class="progress-fill" style={{ width: `${speed}%` }} /></div>
        </div>
      ) : null}
    </div>
  );
  const bar = progress && (
    <div class="progress" title={`${progress.done}/${progress.total}`}>
      <span>Producing: {UNIT_STATS[progress.type].name} {progress.done}/{progress.total}{city.nextProduction ? `, then ${UNIT_STATS[city.nextProduction].name}` : ''}</span>
      <div class="progress-bar"><div class="progress-fill" style={{ width: `${Math.min(100, (progress.done / progress.total) * 100)}%` }} /></div>
    </div>
  );

  return (
    <PlacedDialog anchor={anchor} label={airbase ? city.name : `City ${city.name}`} onKey={onKey} wide={mode === 'list'}>
      {mode === 'list' ? (
        <>
          <h2>{city.name} <span class="muted">Production</span></h2>
          <div class="prod-layout">
          <ul class="prod-list" role="listbox" aria-label="Production">
            <li class="prod-head" aria-hidden="true"><span /><span /><span class="num">Turns</span><span class="num">In production</span></li>
            {ROWS.map((t) => {
              const ok = usable(t);
              return (
                <li
                  key={t ?? 'none'} role="option" aria-selected={cursor === t} aria-disabled={!ok}
                  class={`prod-row${cursor === t ? ' selected' : ''}${ok ? '' : ' disabled'}${city.production === t ? ' current' : ''}`}
                  title={ok ? (t ? statsText(t) : undefined) : 'Needs a coastal city'}
                  onClick={() => { if (ok) setCursor(t); }}
                  onDblClick={() => { if (ok) { if (t !== city.production) onPick(t); onClose(); } }}
                  onMouseEnter={() => setHover(ok ? t : null)}
                  onMouseLeave={() => setHover(null)}
                >
                  <span class="glyph">{t ? UNIT_GLYPH[t] : '-'}</span>
                  <span>{t ? UNIT_STATS[t].name : 'No Production'}</span>
                  <span class="num">{t ? turnsToComplete(city, t) : ''}</span>
                  <span class="num">{t ? inProductionCount(view.myCities, t) : ''}</span>
                </li>
              );
            })}
          </ul>
          {shown && <UnitCard type={shown} />}
          </div>
          <p class="muted stats-line">{shown ? `${UNIT_STATS[shown].name}: ${statsText(shown)}` : 'Nothing will be built.'}</p>
          {bar}
          {onSetNext && cursor !== null && (
            <label class="next-production">Then build{' '}
              <select
                value={cursor !== city.production || city.nextProduction === cursor ? '' : city.nextProduction ?? ''} aria-label="Then build"
                onChange={(e) => {
                  const v = (e.target as HTMLSelectElement).value;
                  // A highlighted unit not yet chosen is switched to first, so "then" follows what will be built.
                  if (cursor !== city.production) onPick(cursor);
                  onSetNext(v === '' ? null : (v as UnitType));
                }}
              >
                <option value="">Keep building {UNIT_STATS[cursor].name}</option>
                {ROWS.filter((t): t is UnitType => t !== null && t !== cursor && usable(t)).map((t) => <option key={t} value={t}>{UNIT_STATS[t].name}</option>)}
              </select>
            </label>
          )}
          {onSetNewOrders && cursor !== null && (
            <label class="next-production">New units{' '}
              <select value={newOrders ?? ''} aria-label="Orders for new units" onChange={(e) => onSetNewOrders(((e.target as HTMLSelectElement).value || null) as NewUnitOrder | null)}>
                <option value="">No orders</option>
                {NEW_UNIT_ORDERS.filter((o) => o === newOrders || newUnitOrderFits(cursor, o)).map((o) => (
                  <option key={o} value={o}>{NEW_ORDER_NAMES[o]}{newUnitOrderFits(cursor, o) ? '' : ` (not for ${UNIT_STATS[cursor].name})`}</option>
                ))}
              </select>
            </label>
          )}
          {onSetNewOrders && cursor !== null && newOrders && routes.some((r) => r.types.includes(cursor)) && (
            <p class="muted">{UNIT_STATS[cursor].name} is on a route from here, so it follows the route instead.</p>
          )}
          {defenceBlock}
        </>
      ) : mode === 'city' ? (
        <>
          <div class="unit-pic" style={{ borderColor: color ?? '#888' }}><img src="/art/units/city.webp" alt="" /></div>
          <h2>{city.capital && <span class="capital-star" title="Capital">★ </span>}{city.name}</h2>
          <form class="rename" onSubmit={(e) => { e.preventDefault(); onRename(name); }}>
            <input value={name} maxLength={24} aria-label="City name" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            <button type="submit" onClick={blur}>Rename</button>
          </form>
          {defenceBlock}
          <h3>Units inside</h3>
          {here.length === 0
            ? <p class="muted">None.</p>
            : <ul class="plain-list">{here.map((u) => <li key={u.id}>
                {onSelectUnit
                  ? <button class="linklike" onClick={(e) => { blur(e); onSelectUnit(u.id); onClose(); }}>{unitDisplayName(u)}<Chevrons rank={rankOf(u.wins, u.type)} /></button>
                  : <>{unitDisplayName(u)}<Chevrons rank={rankOf(u.wins, u.type)} /></>}
                {' '}<span class="muted">{ordersText(view, u) === 'None' ? '· no orders' : `· ${ordersText(view, u)}`}</span>
              </li>)}</ul>}
          {bar ?? <p class="muted">Not building anything.</p>}
          {newOrders && <p class="muted">New units: {NEW_ORDER_NAMES[newOrders]}</p>}
          {routes.map((r) => <p class="muted" key={`${r.destId}-${r.types.join()}`}>Route: {routeSummary(view, r, city.id)}</p>)}
        </>
      ) : (
        <>
          <h2>{city.name} <span class="muted">Route</span></h2>
          <p class="muted">{airbase
            ? 'Units of the types below that arrive here with no orders head for the destination, including those an air route sets down. Several routes are possible, each unit type on one of them.'
            : 'New units built here that match the types below head for the destination. A city can have several routes, each unit type on one of them.'}</p>
          {routes.length > 0 && (
            <ul class="plain-list route-list">
              {routes.map((r, i) => (
                <li key={`${r.destId}-${r.types.join()}`}>
                  <span class={i === editing ? 'route-current' : ''}>{routeSummary(view, r, city.id)}</span>
                  {' '}<button class="linklike" onClick={(e) => { blur(e); edit(i); }}>Edit</button>
                  {' '}<button class="linklike" onClick={(e) => { blur(e); removeRoute(i); }}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <p><strong>{editing === null ? 'New route' : 'Editing route'}</strong>
            {editing !== null && <>{' '}<button class="linklike" onClick={(e) => { blur(e); edit(null); }}>Add another instead</button></>}
          </p>
          <label>Destination{' '}
            <select value={destId ?? ''} onChange={(e) => setDestId(Number((e.target as HTMLSelectElement).value))}>
              {others.map((c) => <option value={c.id}>{c.name}{c.owner === view.me ? '' : ' (ally)'}</option>)}
            </select>
          </label>
          <fieldset class="route-types">
            <legend>Unit types</legend>
            {buildableTypes(view.rules).map((t) => {
              const ok = canGo ? canGo[t] : false;
              const taken = takenBy(t);
              return (
                <label class={ok ? '' : 'disabled'} title={ok ? (taken ? `Now goes to ${taken}; ticking it moves it here` : undefined) : 'Cannot make this trip'}>
                  <input type="checkbox" disabled={!ok} checked={ok && routeTypes.includes(t)} onChange={() => toggleType(t)} />
                  {' '}{UNIT_STATS[t].name}{taken && ok ? ` (→ ${taken})` : ''}
                </label>
              );
            })}
          </fieldset>
          <label>If blocked, wait{' '}
            <select value={blockWait} onChange={(e) => setBlockWait(Number((e.target as HTMLSelectElement).value))}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option value={n}>{n} {n === 1 ? 'turn' : 'turns'}</option>)}
            </select>
          </label>
          <label>On arrival{' '}
            <select value={arrival} onChange={(e) => setArrival((e.target as HTMLSelectElement).value as 'wait' | 'sentry' | 'pickup' | 'explore')}>
              <option value="wait">Wait for orders</option>
              <option value="sentry">Sentry</option>
              <option value="pickup">Wait for Pickup</option>
              <option value="explore">Explore</option>
            </select>
          </label>
          {others.length === 0 && <p class="muted">{airbase ? 'You need a city or another Airbase to route to.' : 'You need another city to route to.'}</p>}
        </>
      )}
      {error && <p class="error" role="alert">{error}</p>}
      <div class="picker-actions">
        {mode === 'list' && <button onClick={(e) => { blur(e); setMode('city'); }}>City</button>}
        {mode === 'city' && <button onClick={(e) => { blur(e); setMode('list'); }}>Production…</button>}
        {mode === 'city' && onSetRoutes && <button onClick={(e) => { blur(e); setMode('route'); }}>Route…</button>}
        {mode === 'route' && <button onClick={(e) => { blur(e); if (airbase) onClose(); else setMode('city'); }}>{airbase ? 'Close' : 'Back'}</button>}
        {mode === 'route'
          ? (
            <>
              {routes.length > 0 && <button onClick={(e) => { blur(e); if (onSetRoutes?.([])) { edit(null); if (!airbase) setMode('city'); } }}>Clear All</button>}
              <button class="primary" disabled={chosen.length === 0} onClick={(e) => { blur(e); saveRoute(); }}>{editing === null ? 'Add Route' : 'Set Route'}</button>
            </>
          )
          : <button class="primary" onClick={(e) => { blur(e); commit(); }}>OK</button>}
      </div>
    </PlacedDialog>
  );
}
