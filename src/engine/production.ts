import type { City, GameEvent, GameState, NewUnitOrder, PlayerId, Unit, UnitType } from './types';
import { NEW_UNIT_ORDERS, UNIT_STATS } from './units';
import { validateOrders } from './orders';
import { isCoastal } from './map';
import { spawnUnit } from './query';
import { applyRoute, dropStaleRoute } from './routes';

export function buildTime(city: City, type: UnitType): number {
  const st = UNIT_STATS[type];
  const base = city.lastBuilt === type ? st.buildRepeat : st.build;
  // War-torn cities (house rule; the count is only ever set when it is on) build slower.
  const slowed = Math.ceil(base * (1 + WAR_TORN_SLOWDOWN * (city.warTorn ?? 0)));
  // A capital (house rule; the flag is only ever set when it is on) then takes a quarter off, always at least 1 turn.
  return city.capital ? Math.max(1, Math.min(slowed - 1, Math.ceil(slowed * (1 - CAPITAL_SPEEDUP)))) : slowed;
}

/** A capital builds this much faster than the same city would otherwise (but never saves less than 1 turn). */
export const CAPITAL_SPEEDUP = 0.25;

/** A war-torn city takes this much longer to build per capture it has suffered (so +25% each, up to 4 captures). */
export const WAR_TORN_SLOWDOWN = 0.25;
export const WAR_TORN_MAX = 4;
/** A war-torn city recovers one step after this many of its owner's turns. */
export const WAR_TORN_RECOVERY_TURNS = 10;

/** How fast a war-torn city builds, as a percent of full speed (3 captures: build times are 75% longer, so 57%). */
export function warTornSpeedPercent(warTorn: number): number {
  return Math.round(100 / (1 + WAR_TORN_SLOWDOWN * warTorn));
}

/** Owner turns until a war-torn city builds at full speed again. */
export function warTornTurnsLeft(city: Pick<City, 'warTorn' | 'warTornClock'>): number {
  return Math.max(0, (city.warTorn ?? 0) * WAR_TORN_RECOVERY_TURNS - (city.warTornClock ?? 0));
}

export function setProduction(s: GameState, city: City, type: UnitType | null): string | null {
  if (type !== null && UNIT_STATS[type].domain === 'sea' && !isCoastal(s, city.x, city.y)) {
    return 'inland cities cannot build ships';
  }
  if (city.production === type) return null;
  if (type === null || type === city.nextProduction) delete city.nextProduction;
  city.production = type;
  city.progress = 0;
  return null;
}

/** Sets (or with null, clears) what the city switches to once its current unit completes. */
export function setNextProduction(s: GameState, city: City, type: UnitType | null): string | null {
  if (type === null) {
    delete city.nextProduction;
    return null;
  }
  if (city.production === null) return 'the city is not building anything';
  if (UNIT_STATS[type].domain === 'sea' && !isCoastal(s, city.x, city.y)) return 'inland cities cannot build ships';
  if (type === city.production) delete city.nextProduction;
  else city.nextProduction = type;
  return null;
}

/** Sets (or with null, clears) the orders the city gives each unit it builds. */
export function setNewUnitOrders(city: City, player: PlayerId, orders: NewUnitOrder | null): string | null {
  if (orders === null) delete city.newUnitOrders;
  else if (!NEW_UNIT_ORDERS.includes(orders)) return 'unknown orders';
  else city.newUnitOrders = { kind: orders, by: player };
  return null;
}

/** A newly built unit gets the city's orders when its type can follow them. A route for its type always comes first. */
function applyNewUnitOrders(s: GameState, city: City, u: Unit): void {
  const set = city.newUnitOrders;
  if (!set || u.orders !== null) return;
  if (set.by !== city.owner) { delete city.newUnitOrders; return; }
  if (city.routes?.some((r) => r.types.includes(u.type))) return; // even when the way is shut just now
  if (validateOrders(s, u, { kind: set.kind }) === null) u.orders = { kind: set.kind };
}

export function advanceProduction(s: GameState, pid: PlayerId, events: GameEvent[]): void {
  for (const city of s.cities) {
    if (city.owner !== pid) continue;
    dropStaleRoute(s, city);
    if (city.damage) city.damage -= 1;
    if (city.warTorn) {
      city.warTornClock = (city.warTornClock ?? 0) + 1;
      if (city.warTornClock >= WAR_TORN_RECOVERY_TURNS) {
        city.warTorn -= 1;
        city.warTornClock = 0;
      }
    }
    if (city.production === null) continue;
    city.progress += 1;
    if (city.progress >= buildTime(city, city.production)) {
      const u = spawnUnit(s, city.production, pid, city.x, city.y);
      city.progress = 0;
      city.lastBuilt = city.production;
      if (city.nextProduction) {
        city.production = city.nextProduction;
        delete city.nextProduction;
      }
      applyRoute(s, city, u);
      applyNewUnitOrders(s, city, u);
      events.push({ type: 'unitProduced', unitId: u.id, cityId: city.id, unitType: u.type });
    }
  }
}
