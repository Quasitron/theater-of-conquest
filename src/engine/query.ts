import type { City, DestroyReason, GameEvent, GameState, PlayerId, Unit, UnitType } from './types';
import { UNIT_STATS, cargoCapacity, cargoUsed, hostHasRoom } from './units';
import { areFriendly, teammatesOf } from './relations';
import { recordDestroyed } from './stats';

export function unitById(s: GameState, id: number): Unit | undefined {
  return s.units.find((u) => u.id === id);
}

export function cityAt(s: GameState, x: number, y: number): City | undefined {
  return s.cities.find((c) => c.x === x && c.y === y);
}

export function unitsAt(s: GameState, x: number, y: number): Unit[] {
  return s.units.filter((u) => u.x === x && u.y === y);
}

export function topLevelUnitsAt(s: GameState, x: number, y: number): Unit[] {
  return unitsAt(s, x, y).filter((u) => u.carriedBy === null);
}

/** Stacking rule: the most units of one player that may share a square outside a city: 4 on land, 3 at sea, none in the air. */
export const STACK_LIMIT_LAND = 4;
export const STACK_LIMIT_SEA = 3;
export const stackLimitOf = (domain: 'land' | 'sea' | 'air'): number => (domain === 'land' ? STACK_LIMIT_LAND : domain === 'sea' ? STACK_LIMIT_SEA : 0);

/** How many of these units take a place in a stack: an Airbase is part of the ground, so it takes none. */
export const stackCountOf = (units: readonly Pick<Unit, 'type'>[]): number => units.filter((u) => u.type !== 'airbase').length;

/**
 * Stacking rule: whether `u` may end a move on p, a square outside a city that already holds units, by joining them. All
 * of them must be land or sea units of the mover or of a friend (no aircraft on either side) and there must be a free
 * place: the limit is for the whole square, whoever the units belong to.
 */
export function canJoinStack(s: GameState, u: Unit, p: { x: number; y: number }): boolean {
  if (!s.rules.stacking || UNIT_STATS[u.type].domain === 'air') return false;
  const here = topLevelUnitsAt(s, p.x, p.y).filter((o) => o !== u);
  return here.length > 0 && stackCountOf(here) < stackLimitOf(UNIT_STATS[u.type].domain) && here.every((o) => areFriendly(s, o.owner, u.owner) && UNIT_STATS[o.type].domain !== 'air');
}

export function cargoOf(s: GameState, carrier: Unit): Unit[] {
  return s.units.filter((u) => u.carriedBy === carrier.id);
}

/** Free cargo space aboard a carrier (Armor takes two). */
export function cargoRoom(s: GameState, carrier: Unit): number {
  return cargoCapacity(carrier) - cargoUsed(cargoOf(s, carrier));
}

/** Whether `host` carries units of `type` and has room for one more. */
export function hasRoomFor(s: GameState, host: Unit, type: UnitType): boolean {
  return hostHasRoom(host, cargoOf(s, host), type);
}

/** Aircraft refuel on a carrier or in a friendly city. */
export function isAtRefuelPoint(s: GameState, u: Unit): boolean {
  if (u.carriedBy !== null) return true;
  const c = cityAt(s, u.x, u.y);
  return !!c && areFriendly(s, c.owner, u.owner);
}

/** The Airbase an aircraft is parked at, if it is at one. */
export function airbaseUnder(s: GameState, u: Unit): Unit | undefined {
  return u.carriedBy === null ? undefined : s.units.find((h) => h.id === u.carriedBy && h.type === 'airbase');
}

export function spawnUnit(s: GameState, type: UnitType, owner: PlayerId, x: number, y: number): Unit {
  const st = UNIT_STATS[type];
  const u: Unit = {
    id: s.nextUnitId++, type, owner, x, y,
    damage: 0, movesLeft: st.move, fuel: st.range, carriedBy: null, movedThisTurn: false,
    orders: null, unloadNextTurn: false, name: null, blockedTurns: 0,
  };
  s.units.push(u);
  return u;
}

/** Removes a unit (and its cargo first). Safe to call on an already-removed unit. */
export function destroyUnit(
  s: GameState, u: Unit, reason: DestroyReason, events: GameEvent[], killer?: PlayerId | null,
): void {
  if (!s.units.includes(u)) return;
  for (const c of cargoOf(s, u)) destroyUnit(s, c, 'cargoLost', events, killer);
  recordDestroyed(s, u.owner, u.type, reason, killer);
  s.units = s.units.filter((x) => x !== u);
  // Whoever destroyed it knows it is gone, so their side's sighting of it goes too. Sight alone cannot always clear it:
  // a Bomber that sinks a submarine cannot see submarines, and would be left with a ghost it could not move through.
  if (killer !== undefined && killer !== null) for (const p of [killer, ...teammatesOf(s, killer)]) delete s.fog[p].lastSeen[u.id];
  events.push({ type: 'unitDestroyed', unitId: u.id, owner: u.owner, unitType: u.type, reason });
}

/** Destroys cargo beyond the carrier's (damage-reduced) capacity, newest units first. */
export function trimCargo(s: GameState, carrier: Unit, events: GameEvent[]): void {
  const cargo = cargoOf(s, carrier).sort((a, b) => b.id - a.id);
  let excess = cargoUsed(cargo) - cargoCapacity(carrier);
  for (const c of cargo) {
    if (excess <= 0) break;
    destroyUnit(s, c, 'cargoLost', events);
    excess -= UNIT_STATS[c.type].slots;
  }
}
