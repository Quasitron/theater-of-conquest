import { describe, it, expect } from 'vitest';
import { apply } from '../../src/engine/apply';
import type { Command, GameState, Unit } from '../../src/engine/types';
import { sentryToPickup } from '../../src/storage/migrations';
import { addUnit, makeGame } from '../helpers';

// Player 0's city at (0,1), player 1's far east; open land everywhere.
function game(): GameState {
  const row = '#'.repeat(24);
  const s = makeGame([row, '*' + '#'.repeat(22) + '*', row, row], { starts: [0, 1], rules: { advancedUnits: true } });
  for (const c of s.cities) c.production = null;
  s.fog[0].explored.fill(1);
  s.fog[1].explored.fill(1);
  addUnit(s, 'army', 1, 23, 3);
  return s;
}
function run(s: GameState, cmd: Command): GameState {
  const r = apply(s, cmd);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}
const refused = (s: GameState, cmd: Command): string => {
  const r = apply(s, cmd);
  return r.ok ? 'accepted' : r.error;
};
const round = (s: GameState): GameState => run(run(s, { type: 'endTurn', player: 0 }), { type: 'endTurn', player: 1 });
const at = (s: GameState, u: Unit): Unit => s.units.find((x) => x.id === u.id)!;
const wait = (s: GameState, u: Unit): GameState => run(s, { type: 'setOrders', player: 0, unitId: u.id, orders: { kind: 'pickup' } });

describe('Wait for Pickup', () => {
  it('is refused for units nothing ever comes to take', () => {
    const s = game();
    for (const type of ['airCargo', 'bomber', 'troopTransport'] as const) {
      const u = addUnit(s, type, 0, 0, 1);
      expect(refused(s, { type: 'setOrders', player: 0, unitId: u.id, orders: { kind: 'pickup' } })).toBe('nothing picks this unit up');
    }
    const fighter = addUnit(s, 'fighter', 0, 0, 1);
    expect(refused(s, { type: 'setOrders', player: 0, unitId: fighter.id, orders: { kind: 'pickup' } })).toBe('accepted');
  });

  it('is an order that sleeps without asking, and is refused aboard a carrier or for aircraft in the open', () => {
    let s = game();
    const army = addUnit(s, 'army', 0, 5, 1);
    s = wait(s, army);
    expect(at(s, army).orders).toEqual({ kind: 'pickup' });
    s = round(s);
    expect(at(s, army).orders).toEqual({ kind: 'pickup' }); // still waiting next turn
    const plane = addUnit(s, 'airCargo', 0, 0, 1);
    const aboard = addUnit(s, 'army', 0, 0, 1, { carriedBy: plane.id });
    expect(refused(s, { type: 'setOrders', player: 0, unitId: aboard.id, orders: { kind: 'pickup' } })).toMatch(/aboard/);
    const flying = addUnit(s, 'fighter', 0, 8, 2);
    expect(refused(s, { type: 'setOrders', player: 0, unitId: flying.id, orders: { kind: 'pickup' } })).toMatch(/city or on a carrier/);
  });

  it('wakes when an enemy comes next to it, as Sentry does', () => {
    let s = game();
    const army = addUnit(s, 'army', 0, 5, 1);
    s = wait(s, army);
    addUnit(s, 'army', 1, 6, 1);
    s = round(s);
    expect(at(s, army).orders).toBeNull();
  });

  it('is taken by a carrier leaving the city, which leaves Sentry (the garrison) behind', () => {
    let s = game();
    const plane = addUnit(s, 'airCargo', 0, 0, 1);
    const garrison = addUnit(s, 'army', 0, 0, 1, { orders: { kind: 'sentry' } });
    const waiting = addUnit(s, 'army', 0, 0, 1, { orders: { kind: 'pickup' } });
    s = run(s, { type: 'move', player: 0, unitId: plane.id, dir: 2 });
    expect(at(s, waiting).carriedBy).toBe(plane.id);
    expect(at(s, garrison).carriedBy).toBeNull();
  });

  it('is taken by an Air Transport from beside an Airbase, but Sentry is not', () => {
    let s = game();
    const base = addUnit(s, 'airbase', 0, 6, 1);
    const plane = addUnit(s, 'airCargo', 0, 6, 1, { carriedBy: base.id });
    const sentried = addUnit(s, 'army', 0, 6, 1, { orders: { kind: 'sentry' } });
    const waiting = addUnit(s, 'army', 0, 6, 1, { orders: { kind: 'pickup' } });
    s = run(s, { type: 'setFerry', player: 0, unitId: plane.id, ferry: { pickup: -base.id - 1, drop: { x: 0, y: 1 }, waitFull: false } });
    expect(at(s, waiting).carriedBy).toBe(plane.id);
    expect(at(s, sentried).carriedBy).toBeNull();
  });

  it('is what a Go-to or a route can put a unit on when it arrives', () => {
    let s = game();
    const army = addUnit(s, 'army', 0, 2, 1);
    s = run(s, { type: 'setOrders', player: 0, unitId: army.id, orders: { kind: 'goto', target: { x: 4, y: 1 }, arrival: 'pickup' } });
    for (let i = 0; i < 3; i++) s = round(s);
    expect(at(s, army)).toMatchObject({ x: 4, y: 1, orders: { kind: 'pickup' } });
    // Route to a second city of ours.
    s.cities[1].owner = 0;
    s.fog[0].explored.fill(1);
    const route = { destId: s.cities[1].id, types: ['army' as const], blockWait: 3, arrival: 'pickup' as const };
    expect(refused(s, { type: 'setRoutes', player: 0, cityId: s.cities[0].id, routes: [route] })).toBe('accepted');
  });
});

describe('Orders for new units', () => {
  const build = (s: GameState, type: 'army' | 'transport' | 'fighter', orders: 'sentry' | 'pickup' | 'explore' | 'hunt' | null): GameState => {
    const id = s.cities[0].id;
    s = run(s, { type: 'setProduction', player: 0, cityId: id, unitType: type });
    s = run(s, { type: 'setNewUnitOrders', player: 0, cityId: id, orders });
    s.cities[0].progress = 100;
    return round(s);
  };
  const built = (s: GameState, type: string): Unit => s.units.find((u) => u.owner === 0 && u.type === type)!;

  it('are given to each unit the city builds', () => {
    for (const kind of ['sentry', 'pickup'] as const) expect(built(build(game(), 'army', kind), 'army').orders).toEqual({ kind });
    expect(built(build(game(), 'army', null), 'army').orders).toBeNull();
  });

  it('are left out for a unit that cannot follow them', () => {
    expect(built(build(game(), 'fighter', 'explore'), 'fighter').orders).toBeNull();
  });

  it('give way to a route for that unit type', () => {
    let s = game();
    s.cities[1].owner = 0;
    const route = { destId: s.cities[1].id, types: ['army' as const], blockWait: 3, arrival: 'wait' as const };
    s = run(s, { type: 'setRoutes', player: 0, cityId: s.cities[0].id, routes: [route] });
    expect(built(build(s, 'army', 'sentry'), 'army').orders).toMatchObject({ kind: 'goto', routeCity: s.cities[1].id });
  });

  it('can only be set on your own city, and lapse when it changes hands', () => {
    let s = game();
    const id = s.cities[0].id;
    expect(refused(s, { type: 'setNewUnitOrders', player: 0, cityId: s.cities[1].id, orders: 'sentry' })).toBe('not your city');
    s = run(s, { type: 'setNewUnitOrders', player: 0, cityId: id, orders: 'sentry' });
    s.cities[0].newUnitOrders!.by = 1;
    s.cities[0].production = 'army';
    s.cities[0].progress = 100;
    s = round(s);
    expect(built(s, 'army').orders).toBeNull();
    expect(s.cities[0].newUnitOrders).toBeUndefined();
  });
});

describe('Older games', () => {
  it('turn sentried units in a city or beside an Airbase into Wait for Pickup, and Sentry-on-arrival routes too', () => {
    const s = game();
    const inCity = addUnit(s, 'army', 0, 0, 1, { orders: { kind: 'sentry' } });
    const away = addUnit(s, 'army', 0, 10, 1, { orders: { kind: 'sentry' } });
    const ship = addUnit(s, 'destroyer', 0, 0, 1, { orders: { kind: 'sentry' } });
    const base = addUnit(s, 'airbase', 0, 6, 1);
    const byBase = addUnit(s, 'army', 0, 7, 1, { orders: { kind: 'sentry' } });
    s.cities[0].routes = [{ destId: s.cities[1].id, types: ['army'], blockWait: 3, arrival: 'sentry', by: 0 }];
    base.routes = [{ destId: s.cities[0].id, types: ['army'], blockWait: 3, arrival: 'sentry', by: 0 }];
    sentryToPickup(s);
    expect(at(s, inCity).orders).toEqual({ kind: 'pickup' });
    expect(at(s, byBase).orders).toEqual({ kind: 'pickup' });
    expect(at(s, away).orders).toEqual({ kind: 'sentry' });
    expect(at(s, ship).orders).toEqual({ kind: 'sentry' });
    expect(s.cities[0].routes[0].arrival).toBe('pickup');
    expect(at(s, base).routes![0].arrival).toBe('pickup');
  });

  it('leave everything as it was when the game had the garrison rule on', () => {
    const s = game();
    (s.rules as unknown as Record<string, boolean>).sentriedStayAsGarrison = true;
    const inCity = addUnit(s, 'army', 0, 0, 1, { orders: { kind: 'sentry' } });
    s.cities[0].routes = [{ destId: s.cities[1].id, types: ['army'], blockWait: 3, arrival: 'sentry', by: 0 }];
    sentryToPickup(s);
    expect(at(s, inCity).orders).toEqual({ kind: 'sentry' });
    expect(s.cities[0].routes[0].arrival).toBe('sentry');
  });
});
