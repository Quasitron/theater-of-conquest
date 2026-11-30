import { describe, it, expect } from 'vitest';
import { apply } from '../../src/engine/apply';
import { airbasePickup } from '../../src/engine/ferry';
import type { Command, GameState, Unit, UnitType } from '../../src/engine/types';
import { addUnit, makeGame } from '../helpers';

// Player 0's city at (0,1), player 1's far east; open land everywhere.
function game(stacking = true): GameState {
  const row = '#'.repeat(24);
  const s = makeGame([row, '*' + '#'.repeat(22) + '*', row, row], { starts: [0, 1], rules: { advancedUnits: true, stacking } });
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
const round = (s: GameState): GameState => run(run(s, { type: 'endTurn', player: 0 }), { type: 'endTurn', player: 1 });
const at = (s: GameState, u: Unit): Unit => s.units.find((x) => x.id === u.id)!;
const base = (s: GameState, x: number): Unit => addUnit(s, 'airbase', 0, x, 1, { movesLeft: 0, fuel: null });
const routes = (from: Unit, destId: number, types: UnitType[]): Command =>
  ({ type: 'setRoutes', player: 0, cityId: airbasePickup(from.id), routes: [{ destId, types, blockWait: 3, arrival: 'wait' }] });

describe('Airbase routes', () => {
  it('send a unit that walks in on to a city', () => {
    const s = game();
    const b = base(s, 5);
    const army = addUnit(s, 'army', 0, 6, 1);
    let r = run(s, routes(b, s.cities[0].id, ['army']));
    r = run(r, { type: 'move', player: 0, unitId: army.id, dir: 6 });
    expect(at(r, army).orders).toMatchObject({ kind: 'goto', routeCity: s.cities[0].id, target: { x: 0, y: 1 } });
    for (let i = 0; i < 6; i++) r = round(r);
    expect(at(r, army)).toMatchObject({ x: 0, y: 1, orders: null });
  });

  it('chain from Airbase to Airbase', () => {
    const s = game();
    const a = base(s, 3);
    const b = base(s, 5);
    const c = base(s, 7);
    const army = addUnit(s, 'army', 0, 2, 1);
    let r = run(s, routes(a, airbasePickup(b.id), ['army']));
    r = run(r, routes(b, airbasePickup(c.id), ['army']));
    r = run(r, { type: 'move', player: 0, unitId: army.id, dir: 2 });
    for (let i = 0; i < 6; i++) r = round(r);
    expect(at(r, army)).toMatchObject({ x: 7, y: 1, orders: null, carriedBy: null });
  });

  it('take the units an air route sets down on the base', () => {
    const s = game();
    const drop = base(s, 7);
    const army = addUnit(s, 'army', 0, 0, 1);
    const plane = addUnit(s, 'airCargo', 0, 0, 1);
    let r = run(s, routes(drop, s.cities[0].id, ['army']));
    r = run(r, { type: 'setFerry', player: 0, unitId: plane.id, ferry: { pickup: s.cities[0].id, drop: { x: 7, y: 1 } } });
    r = round(r);
    expect(at(r, army)).toMatchObject({ carriedBy: null, x: 7, y: 1, orders: { kind: 'goto', routeCity: s.cities[0].id } });
  });

  it('fly an aircraft on, even over a base on the way', () => {
    const s = game();
    const a = base(s, 3);
    const over = base(s, 5);
    const c = base(s, 9);
    const fighter = addUnit(s, 'fighter', 0, 2, 1);
    let r = run(s, routes(a, airbasePickup(c.id), ['fighter']));
    r = run(r, { type: 'move', player: 0, unitId: fighter.id, dir: 2 });
    expect(at(r, fighter).orders).toMatchObject({ kind: 'goto', routeCity: airbasePickup(c.id) });
    for (let i = 0; i < 3; i++) r = round(r);
    expect(at(r, fighter).carriedBy).toBe(c.id);
    expect(over.id).toBeGreaterThan(0);
  });

  it('keep a routed unit waiting beside a full Airbase until there is room', () => {
    const s = game();
    const a = base(s, 3);
    const b = base(s, 6);
    const sitters = [1, 2, 3, 4].map(() => addUnit(s, 'army', 0, 6, 1, { orders: { kind: 'sentry' } }));
    const army = addUnit(s, 'army', 0, 2, 1);
    let r = run(s, routes(a, airbasePickup(b.id), ['army']));
    r = run(r, { type: 'move', player: 0, unitId: army.id, dir: 2 });
    for (let i = 0; i < 6; i++) r = round(r);
    expect(at(r, army).orders).toMatchObject({ kind: 'goto' });
    expect(at(r, army).x).toBe(5);
    r.units = r.units.filter((u) => u.id !== sitters[0].id);
    r = round(r);
    expect(at(r, army)).toMatchObject({ x: 6, y: 1 });
  });

  it('end when the destination Airbase is destroyed', () => {
    const s = game();
    const a = base(s, 3);
    const b = base(s, 12);
    const army = addUnit(s, 'army', 0, 2, 1);
    let r = run(s, routes(a, airbasePickup(b.id), ['army']));
    r = run(r, { type: 'move', player: 0, unitId: army.id, dir: 2 });
    r.units = r.units.filter((u) => u.id !== b.id);
    r = round(r);
    expect(at(r, army).orders).toBeNull();
  });

  it('an Airbase itself takes no movement orders', () => {
    const s = game();
    const b = base(s, 5);
    expect(apply(s, { type: 'setOrders', player: 0, unitId: b.id, orders: { kind: 'goto', target: { x: 8, y: 1 } } })).toMatchObject({ ok: false, error: 'an airbase cannot move' });
  });

  it('refuse types that cannot arrive, and Airbases that are not ours', () => {
    const s = game(false);
    const a = base(s, 3);
    const b = base(s, 6);
    const foe = addUnit(s, 'airbase', 1, 12, 1);
    expect(apply(s, routes(a, airbasePickup(b.id), ['army']))).toMatchObject({ ok: false }); // no stacking: it cannot share the base
    expect(apply(s, routes(a, airbasePickup(b.id), ['fighter']))).toMatchObject({ ok: true });
    expect(apply(s, routes(a, airbasePickup(foe.id), ['fighter']))).toMatchObject({ ok: false });
    expect(apply(s, routes(a, airbasePickup(a.id), ['fighter']))).toMatchObject({ ok: false });
    expect(apply(s, { type: 'setRoutes', player: 0, cityId: s.cities[0].id, routes: [{ destId: airbasePickup(b.id), types: ['fighter'], blockWait: 3, arrival: 'wait' }] })).toMatchObject({ ok: false });
  });
});
