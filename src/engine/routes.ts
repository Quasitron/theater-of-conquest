import type { City, CityRoute, GameState, Orders, PlayerId, Pos, Unit, UnitType } from './types';
import { UNIT_STATS, UNIT_TYPES } from './units';
import { aircraftCanReach, findPath, pathMapFromState, type PathMap } from './path';
import { validateOrders } from './orders';
import { areFriendly } from './relations';
import { ferryPickupPlace } from './ferry';

/** Where a route starts: a city, or an Airbase (its id written as -(unit id) - 1). */
export interface RouteSource {
  id: number;
  x: number;
  y: number;
}

/**
 * Which unit types could travel a route from one place to another, on the owner's known map. At an Airbase destination
 * only the aircraft it holds and (with Stackable units, so that they may share it) land units can arrive.
 */
export function routeUnitTypes(map: PathMap, from: Pos, to: Pos, toBase = false): Record<UnitType, boolean> {
  const out = {} as Record<UnitType, boolean>;
  // Whoever stands on an Airbase just now does not matter to a standing route.
  const open = toBase ? { ...map, own: new Map() } : map;
  for (const type of UNIT_TYPES) {
    const { domain, range, move } = UNIT_STATS[type];
    if (toBase && (move === 0 || domain === 'sea' || (domain === 'land' ? !map.stacking : !UNIT_STATS.airbase.carries.includes(type)))) {
      out[type] = false;
      continue;
    }
    const path = findPath(open, { type, x: from.x, y: from.y }, to);
    out[type] = path !== null && path.length > 0 && (range === null || (toBase ? path.length <= range : aircraftCanReach(map, path.length, range, to)));
  }
  return out;
}

/** Whether `destId` still stands as a destination for a route of `pid`: a friendly city, or an own Airbase. */
function destinationHolds(s: GameState, destId: number, pid: PlayerId): boolean {
  const dest = ferryPickupPlace(s, destId);
  return !!dest && (destId < 0 ? dest.owner === pid : areFriendly(s, dest.owner, pid));
}

/** Returns an error message, or null when `route` is a valid route from `from` (a city or Airbase) set by `pid`. */
export function validateRoute(s: GameState, pid: PlayerId, from: RouteSource, route: Omit<CityRoute, 'by'>): string | null {
  if (typeof route !== 'object' || route === null) return 'invalid route';
  const dest = ferryPickupPlace(s, route.destId);
  if (!dest) return 'no such destination city';
  if (route.destId < 0 && from.id >= 0) return 'a city route must end at a city';
  if (!destinationHolds(s, route.destId, pid)) return route.destId < 0 ? 'the destination Airbase must be your own' : 'the destination must be your city or an ally\'s';
  if (route.destId === from.id) return 'the destination must be a different city';
  if (!Array.isArray(route.types) || route.types.length === 0) return 'pick at least one unit type';
  if (new Set(route.types).size !== route.types.length || !route.types.every((t) => UNIT_TYPES.includes(t))) {
    return 'unknown unit type';
  }
  if (!Number.isInteger(route.blockWait) || route.blockWait < 1 || route.blockWait > 9) return 'invalid blocked wait';
  if (route.arrival !== 'wait' && route.arrival !== 'sentry' && route.arrival !== 'pickup' && route.arrival !== 'explore') return 'invalid arrival mode';
  const can = routeUnitTypes(pathMapFromState(s, pid), from, dest, route.destId < 0);
  const bad = route.types.find((t) => !can[t]);
  return bad ? `${UNIT_STATS[bad].name} cannot make that trip` : null;
}

/** Returns an error message, or null when `routes` is a valid set of routes from `from`: each valid, no unit type on two of them. */
export function validateRoutes(s: GameState, pid: PlayerId, from: RouteSource, routes: Omit<CityRoute, 'by'>[]): string | null {
  const seen = new Set<UnitType>();
  for (const route of routes) {
    const err = validateRoute(s, pid, from, route);
    if (err) return err;
    for (const t of route.types) {
      if (seen.has(t)) return `${UNIT_STATS[t].name} is on two routes`;
      seen.add(t);
    }
  }
  return null;
}

/** Gives a unit built at, or arriving at, a city or Airbase its route orders, when its type is on one and the way is open. */
export function applyRoute(s: GameState, source: City | Unit, u: Unit): void {
  const route = source.routes?.find((r) => r.types.includes(u.type));
  if (!route || !destinationHolds(s, route.destId, u.owner)) return;
  const dest = ferryPickupPlace(s, route.destId)!;
  const orders: Orders = {
    kind: 'goto',
    target: { x: dest.x, y: dest.y },
    routeCity: route.destId,
    wait: route.blockWait,
    ...(route.arrival === 'sentry' || route.arrival === 'pickup' || route.arrival === 'explore' ? { arrival: route.arrival } : {}),
  };
  if (validateOrders(s, u, orders) === null) u.orders = orders;
}

/**
 * A unit that has just stopped in an own city, or on or aboard an own Airbase, with no orders, takes the route there
 * when its type is on it. Called for units that arrive by their own orders, by hand or out of an air route. A unit that
 * arrives on sentry keeps it, and a carrier on a ferry route is left to its route.
 */
export function pickUpRoute(s: GameState, u: Unit): void {
  if (u.orders !== null || !s.units.includes(u)) return;
  const city = s.cities.find((c) => c.x === u.x && c.y === u.y);
  const source: City | Unit | undefined = city
    ? (u.carriedBy === null && city.owner === u.owner ? city : undefined)
    : u.ferry === undefined
      ? s.units.find((b) => b.type === 'airbase' && b !== u && b.owner === u.owner && b.x === u.x && b.y === u.y && (u.carriedBy === null || u.carriedBy === b.id))
      : undefined;
  if (!source?.routes) return;
  dropStaleRoute(s, source);
  applyRoute(s, source, u);
}

/** Drops the routes that no longer hold: the setter lost the place, or the destination is gone or no longer friendly. */
export function dropStaleRoute(s: GameState, source: City | Unit): void {
  if (!source.routes) return;
  const keep = source.routes.filter((route) => source.owner === route.by && destinationHolds(s, route.destId, route.by));
  if (keep.length === 0) delete source.routes;
  else if (keep.length !== source.routes.length) source.routes = keep;
}
