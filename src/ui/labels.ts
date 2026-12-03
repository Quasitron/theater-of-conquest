import { UNIT_STATS, UNIT_TYPES, buildTime, effectiveMove, hitsOf, isCoastal, unitDisplayName, type City, type PlayerView, type Unit, type UnitType } from '../engine';
import { describeOrders } from './actions';
import { GROUND_NAMES } from './ground';

/** "arrives turn 153 · fuel 4" as "Arrives Turn 153 · Fuel 4": the first letter of every word, for the labels on the map. */
export function titleCase(text: string): string {
  return text.replace(/(^|\s)(\p{L})/gu, (_, gap: string, c: string) => gap + c.toUpperCase());
}

/** The ground a land unit stands on for the status panel ("Forest"); null at sea, in a city, in the air or on a map without terrain. */
export function groundUnder(view: PlayerView, u: Pick<Unit, 'type' | 'x' | 'y'> & { carriedBy?: number | null }): string | null {
  if (!view.relief || (u.carriedBy ?? null) !== null || UNIT_STATS[u.type].domain !== 'land') return null;
  if (view.knownCities.some((c) => c.x === u.x && c.y === u.y)) return null;
  if (view.terrain[u.y * view.width + u.x] !== 'land') return null; // e.g. an enemy Army seen aboard a ship
  const r = view.relief[u.y * view.width + u.x];
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : null;
}

/**
 * Where a unit is, for its panel: the city's name or the kind of ground (or sea), then the square's coordinates, and the
 * carrier it is aboard, if any. "Reykjavik (41,3)", "Forest (40,2)", "Sea (38,2) aboard 1187th Transport".
 */
export function locationText(view: PlayerView, u: Pick<Unit, 'x' | 'y' | 'carriedBy'>): string {
  const i = u.y * view.width + u.x;
  const city = view.knownCities.find((c) => c.x === u.x && c.y === u.y);
  const relief = view.relief?.[i];
  const place = city ? city.name : view.terrain[i] === 'water' ? 'Sea' : relief ? GROUND_NAMES[relief] : 'Land';
  const host = u.carriedBy === null ? undefined : view.myUnits.find((h) => h.id === u.carriedBy);
  return `${place} (${u.x},${u.y})${host ? ` aboard ${unitDisplayName(host)}` : ''}`;
}

export function pathLabel(turn: number, arrival: number | null, fuelLeft: number | null): string {
  if (arrival === null) return 'no known path';
  let label = arrival === turn ? 'this turn' : `arrives turn ${arrival}`;
  if (fuelLeft !== null) label += fuelLeft < 0 ? ' · out of range' : ` · fuel ${fuelLeft}`;
  return label;
}

export function healthText(u: Unit): string {
  const hits = hitsOf(u); // an Elite unit has one more
  return `Health ${hits - u.damage}/${hits}`;
}

/** Tiles below 16px are too small for a number, so they get a dot. */
export function badgeMode(tile: number): 'number' | 'dot' {
  return tile < 16 ? 'dot' : 'number';
}

export function cityStackTop(units: readonly Unit[]): Unit | null {
  let top: Unit | null = null;
  for (const u of units) if (top === null || u.id > top.id) top = u;
  return top;
}

export function pluralUnit(type: UnitType, n: number): string {
  const name = UNIT_STATS[type].name;
  if (n === 1) return name;
  if (type === 'armor') return name;
  return type === 'army' ? 'Armies' : `${name}s`;
}

/** Cargo as "2 Armies, 1 Fighter", in unit type order. */
export function cargoSummary(cargo: readonly Pick<Unit, 'type'>[]): string {
  return UNIT_TYPES
    .map((t) => ({ t, n: cargo.filter((c) => c.type === t).length }))
    .filter((x) => x.n > 0)
    .map((x) => `${x.n} ${pluralUnit(x.t, x.n)}`)
    .join(', ');
}

/** A carrier's load as "Cargo: 5/6 spaces used" (capacity shrinks with damage; an Armor takes two spaces, so this is not a unit count). */
export function cargoLoad(used: number, capacity: number, host?: UnitType): string {
  // What stands on an Airbase are its aircraft, not cargo.
  if (host === 'airbase') return `Aircraft: ${used}/${capacity}`;
  return `Cargo: ${used}/${capacity} spaces used`;
}

/**
 * What to count on a square holding your Airbase: the land units sharing it (yours and your allies', not the base
 * itself) and the aircraft parked on it. Null when you have no Airbase there.
 */
export function airbaseCounts(view: PlayerView, x: number, y: number): { base: Unit; troops: number; planes: Unit[] } | null {
  const here = view.myUnits.filter((u) => u.carriedBy === null && u.x === x && u.y === y);
  const base = here.find((u) => u.type === 'airbase');
  if (!base) return null;
  const troops = here.length - 1 + view.allyUnits.filter((a) => a.x === x && a.y === y).length;
  return { base, troops, planes: view.myUnits.filter((c) => c.carriedBy === base.id).sort((a, b) => a.id - b.id) };
}

/** Aircraft out on a patrol tied to this carrier (not aboard it right now), by id. */
export function patrolsFrom(units: readonly Unit[], carrier: Pick<Unit, 'id'>): Unit[] {
  return units
    .filter((f) => f.orders?.kind === 'patrol' && f.orders.carrier?.id === carrier.id && f.carriedBy !== carrier.id)
    .sort((a, b) => a.id - b.id);
}

/**
 * A carrier's whole group: those aboard plus those away on its patrols, since a patrolling fighter still holds
 * its place. "Cargo: 6/8 spaces used · 2 away" means 4 aboard and 2 out on patrol.
 */
export function cargoAndPatrols(aboard: number, capacity: number, away: number, host?: UnitType): string {
  return cargoLoad(aboard + away, capacity, host) + (away > 0 ? ` · ${away} away` : '');
}

export function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}

/** City names need tiles of at least 20px to be legible. */
export function cityLabelVisible(tile: number): boolean {
  return tile >= 20;
}

export function turnsToComplete(city: City, type: UnitType): number {
  return city.production === type ? buildTime(city, type) - city.progress : buildTime(city, type);
}

export function inProductionCount(cities: readonly City[], type: UnitType): number {
  return cities.filter((c) => c.production === type).length;
}

export function statusLine(u: Unit): string {
  if (u.type === 'airbase') return unitDisplayName(u); // a place, like a city: no moves or orders
  const st = UNIT_STATS[u.type];
  let line = `${unitDisplayName(u)} \u00b7 Moves ${u.movesLeft}/${effectiveMove(u)} \u00b7 Orders: ${describeOrders(u.orders)}`;
  if (u.fuel !== null) line += ` \u00b7 Fuel ${u.fuel}/${st.range}`;
  return line;
}

/** One-line type stats, e.g. "Move 5, attack 2, defense 2, hits 1, range 20". */
/** The short stat lines shown on a unit's card (Move, Attack, Defense, Hits and, for aircraft, Range). */
export function cardLines(type: UnitType): string[] {
  const st = UNIT_STATS[type];
  return [`Move ${st.move}`, `Attack ${st.attack}`, `Defense ${st.defense}`, `Hits ${st.hits}`, ...(st.range !== null ? [`Range ${st.range}`] : [])];
}

export function statsText(type: UnitType): string {
  const st = UNIT_STATS[type];
  return `Move ${st.move}, attack ${st.attack}, defense ${st.defense}, hits ${st.hits}${st.range !== null ? `, range ${st.range}` : ''}`;
}

/** Whether a city touches the sea, judged from what the viewer has explored (unexplored squares count as land). */
export function cityIsCoastal(view: PlayerView, city: Pick<City, 'x' | 'y'>): boolean {
  return isCoastal(
    { width: view.width, height: view.height, wrap: view.wrap, terrain: view.terrain.map((t) => t ?? 'land') },
    city.x, city.y,
  );
}