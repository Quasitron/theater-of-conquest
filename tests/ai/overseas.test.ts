import { describe, it, expect } from 'vitest';
import { getPlayerView } from '../../src/engine';
import type { GameState } from '../../src/engine';
import { newMemo, nextAction, wantedProduction } from '../../src/ai/basic';
import { tuningFor, type Difficulty } from '../../src/ai/difficulty';
import { addUnit, makeGame } from '../helpers';

/** Player 1 plays on a fully explored map; its cities build already. */
function game(rows: string[], owners: (number | null)[]): GameState {
  const s = makeGame(rows, { starts: [0, 1] });
  s.currentPlayer = 1;
  s.turn = 30;
  s.cities.forEach((c, i) => {
    c.owner = owners[i];
    c.production = owners[i] === null ? null : 'army';
    s.fog[1].knownCityOwner[c.id] = owners[i];
  });
  s.fog[1].explored.fill(1);
  return s;
}

/** The command given to unit `id` this turn, ignoring production and other units. */
function orderFor(s: GameState, id: number, level: Difficulty) {
  const v = getPlayerView(s, 1);
  const memo = newMemo(level);
  for (const c of v.myCities) memo.tries.set(`c${c.id}`, 99);
  for (const u of v.myUnits) if (u.id !== id) memo.tries.set(`u${u.id}`, 99);
  return nextAction(v, memo);
}

describe('spare warships', () => {
  const sea = () => game(['*' + '.'.repeat(38) + '*', '.'.repeat(40)], [1, 0]);

  it('are taken off patrol even though the patrol has already used their moves (Normal)', () => {
    const s = sea();
    const patrol = { movesLeft: 0, orders: { kind: 'patrol' as const, a: { x: 2, y: 1 }, b: { x: 6, y: 1 }, toB: true } };
    addUnit(s, 'destroyer', 1, 2, 1, patrol);
    const sub = addUnit(s, 'submarine', 1, 3, 1, patrol);
    expect(orderFor(s, sub.id, 'normal')).toMatchObject({ unitId: sub.id, orders: { kind: 'goto' } });
  });

  it('go after an enemy warship by its coast before the coast itself (Hard)', () => {
    const s = sea();
    const ships = [2, 3, 4, 5].map((x) => addUnit(s, 'battleship', 1, x, 1));
    const e = addUnit(s, 'cruiser', 0, 28, 0);
    s.fog[1].lastSeen[e.id] = { unitId: e.id, type: 'cruiser', owner: 0, x: 28, y: 0, turnSeen: s.turn - 4 };
    const cmd = orderFor(s, ships[3].id, 'hard') as { orders: { kind: string; target: { x: number } } };
    expect(cmd.orders.kind).toBe('goto');
    expect(Math.abs(cmd.orders.target.x - 28)).toBeLessThanOrEqual(1);
  });

  it('keep one of a small fleet at home and send others to the enemy coast (Normal)', () => {
    const s = sea();
    const ships = [2, 3, 4].map((x) => addUnit(s, 'destroyer', 1, x, 1));
    const home = orderFor(s, ships[0].id, 'normal');
    expect(home).toMatchObject({ orders: { kind: 'patrol' } });
    const sortie = orderFor(s, ships[1].id, 'normal') as { orders: { kind: string; target: { x: number } } };
    expect(sortie.orders.kind).toBe('goto');
    expect(sortie.orders.target.x).toBeGreaterThanOrEqual(37);
  });

  it('gather by the port until a task force is together (Hard)', () => {
    const s = sea();
    const ships = [1, 1, 2].map((x, i) => addUnit(s, 'destroyer', 1, x, i === 1 ? 0 : 1)); // one guard, two spare: not yet a force
    expect(orderFor(s, ships[2].id, 'hard')).toMatchObject({ orders: { kind: 'sentry' } });
    ships.push(addUnit(s, 'destroyer', 1, 3, 1));
    const sortie = orderFor(s, ships[2].id, 'hard') as { orders: { kind: string; target: { x: number } } };
    expect(sortie.orders.kind).toBe('goto');
    expect(sortie.orders.target.x).toBeGreaterThanOrEqual(37);
  });

  it('go looking when no enemy coast is known', () => {
    const s = game(['*' + '.'.repeat(38) + '*', '.'.repeat(40)], [1, null]);
    s.fog[1].explored.fill(0);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 12; x++) s.fog[1].explored[y * 40 + x] = 1;
    const ships = [2, 3, 4].map((x) => addUnit(s, 'destroyer', 1, x, 1));
    expect(orderFor(s, ships[2].id, 'hard')).toMatchObject({ orders: { kind: 'hunt' } });
    expect(orderFor(s, ships[2].id, 'normal')).toMatchObject({ orders: { kind: 'explore' } });
  });
});

describe('the war overseas', () => {
  // Our port at (0,0) faces the enemy city at (9,0) across a bay; the only way there on foot runs far round the bottom.
  const loop = () => {
    const wide = [
      '*' + '.'.repeat(8) + '*' + '#'.repeat(4),
      '#'.repeat(1) + '.'.repeat(8) + '#'.repeat(5),
      ...Array.from({ length: 30 }, () => '#' + '.'.repeat(8) + '#'.repeat(5)),
      '#'.repeat(8) + '#*#*#*',
    ];
    return game(wide, [1, 0, 1, 1, 1]);
  };

  it('sends an army with a long walk to wait for a ship, and leaves Easy marching', () => {
    const s = loop();
    const a = addUnit(s, 'army', 1, 0, 0);
    expect(orderFor(s, a.id, 'normal')).toMatchObject({ orders: { kind: 'pickup' } });
    expect(orderFor(s, a.id, 'easy')).not.toMatchObject({ orders: { kind: 'pickup' } });
  });

  it('waits for armies with a move left before a transport sails', () => {
    const s = loop();
    const t = addUnit(s, 'transport', 1, 0, 0);
    const armies = [0, 1, 2].map(() => addUnit(s, 'army', 1, 0, 0, { orders: { kind: 'pickup' }, movesLeft: 0 }));
    expect(orderFor(s, t.id, 'normal')).toBeNull();
    for (const a of armies) a.movesLeft = 1;
    expect(orderFor(s, t.id, 'normal')).toMatchObject({ unitId: t.id, orders: { kind: 'goto' } });
  });

  it('sends an empty transport to fetch armies waiting in another port', () => {
    const s = game(['*..........*...*', '#..........#....'], [1, 1, 0]);
    const t = addUnit(s, 'transport', 1, 0, 0);
    for (let i = 0; i < 3; i++) addUnit(s, 'army', 1, 11, 0, { orders: { kind: 'pickup' } });
    expect(orderFor(s, t.id, 'normal')).toMatchObject({ unitId: t.id, orders: { kind: 'goto', target: { x: 11, y: 0 } } });
  });

  it('does not hold a transport for ever for a warship too far away, or while a long queue waits (Hard)', () => {
    const s = game(['*' + '.'.repeat(58) + '*'], [1, 0]);
    const t = addUnit(s, 'transport', 1, 0, 0);
    for (let i = 0; i < 3; i++) addUnit(s, 'army', 1, 0, 0, { orders: { kind: 'pickup' } });
    const warship = addUnit(s, 'battleship', 1, 45, 0, { orders: { kind: 'patrol', a: { x: 45, y: 0 }, b: { x: 50, y: 0 }, toB: true } });
    expect(orderFor(s, t.id, 'hard')).toMatchObject({ unitId: t.id }); // 45 squares off: not coming
    warship.x = 20;
    expect(orderFor(s, t.id, 'hard')).toBeNull(); // near enough to wait for
    for (let i = 0; i < 9; i++) addUnit(s, 'army', 1, 0, 0, { orders: { kind: 'pickup' } });
    expect(orderFor(s, t.id, 'hard')).toMatchObject({ unitId: t.id }); // two loads waiting: go
  });

  it('stops surplus armies exploring', () => {
    const s = loop();
    const armies = Array.from({ length: 6 }, (_, i) => addUnit(s, 'army', 1, 0, 2 + i, { orders: { kind: 'explore' } }));
    const v = getPlayerView(s, 1);
    const memo = newMemo('normal');
    for (const c of v.myCities) memo.tries.set(`c${c.id}`, 99);
    expect(nextAction(v, memo)).toMatchObject({ type: 'setOrders', unitId: armies[4].id });
  });

  it('puts armies that are waiting for a ship back to work when a city is within an easy walk', () => {
    const s = game(['*########*', '##########'], [1, null]);
    const a = addUnit(s, 'army', 1, 0, 0, { orders: { kind: 'pickup' } });
    expect(orderFor(s, a.id, 'normal')).toMatchObject({ unitId: a.id, orders: { kind: 'goto' } });
  });

  it('lets any number of armies explore when there is nothing to march on', () => {
    const s = game(['*' + '#'.repeat(38) + '*', '#'.repeat(40)], [1, null]);
    s.fog[1].explored.fill(0);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 12; x++) s.fog[1].explored[y * 40 + x] = 1;
    for (let i = 0; i < 6; i++) addUnit(s, 'army', 1, 2 + i, 0, { orders: { kind: 'explore' } });
    const idle = addUnit(s, 'army', 1, 8, 1);
    const waiting = addUnit(s, 'army', 1, 0, 0, { orders: { kind: 'pickup' } });
    expect(orderFor(s, idle.id, 'normal')).toMatchObject({ orders: { kind: 'explore' } });
    expect(orderFor(s, waiting.id, 'normal')).toMatchObject({ orders: { kind: 'explore' } });
  });

  /** Two ports on a long coast (x 0 and 3), with an enemy city far off across the water. */
  const coast = () => game(['*##*' + '#'.repeat(8) + '..........*', '.'.repeat(23)], [1, 1, 0]);
  const pile = (s: GameState, n: number) =>
    Array.from({ length: n }, () => addUnit(s, 'army', 1, 0, 0, { orders: { kind: 'pickup' } }));

  it('sends a spare army to a port with room when the nearest is full', () => {
    const s = coast();
    pile(s, 12);
    const a = addUnit(s, 'army', 1, 1, 0);
    expect(orderFor(s, a.id, 'normal')).toMatchObject({ orders: { kind: 'goto', target: { x: 3, y: 0 } } });
  });

  it('moves armies on from an overfull port', () => {
    const s = coast();
    const armies = pile(s, 20);
    expect(orderFor(s, armies[0].id, 'normal')).toMatchObject({ unitId: armies[0].id, orders: { kind: 'goto', target: { x: 3, y: 0 } } });
  });

  it('builds no more armies while a great surplus waits', () => {
    const s = coast();
    const want = () => {
      const v = getPlayerView(s, 1);
      return wantedProduction(v, v.myCities[1], null, tuningFor('normal'));
    };
    pile(s, 5);
    s.cities[1].production = 'army';
    const before = want();
    pile(s, 40);
    expect(before).not.toBeNull();
    expect(['transport', 'destroyer', 'cruiser', 'battleship', 'submarine', null]).toContain(want());
  });

  it('turns the spare shipyards to warships while a great surplus waits (Hard)', () => {
    const s = coast();
    pile(s, 45);
    const v = getPlayerView(s, 1);
    expect(['transport', 'destroyer', 'cruiser', 'battleship', 'submarine']).toContain(wantedProduction(v, v.myCities[1], null, tuningFor('hard')));
  });

  it('fetches from a port that can fill the ship before a nearer one that cannot', () => {
    const s = game(['*..........*...*...*', '#..........#...#....'], [1, 1, 1, 0]);
    const t = addUnit(s, 'transport', 1, 1, 0);
    for (let i = 0; i < 3; i++) addUnit(s, 'army', 1, 11, 0, { orders: { kind: 'pickup' } });
    for (let i = 0; i < 8; i++) addUnit(s, 'army', 1, 15, 0, { orders: { kind: 'pickup' } });
    expect(orderFor(s, t.id, 'normal')).toMatchObject({ unitId: t.id, orders: { target: { x: 15, y: 0 } } });
  });

  /** Open water between our port (0,2) and an enemy city (29,2), with an enemy cruiser sighted at (x,y). */
  const strait = (x: number, y: number) => {
    const s = game(['.'.repeat(30), '.'.repeat(30), '*' + '.'.repeat(28) + '*', '.'.repeat(30), '.'.repeat(30)], [1, 0]);
    const e = addUnit(s, 'cruiser', 0, x, y);
    s.fog[1].lastSeen[e.id] = { unitId: e.id, type: 'cruiser', owner: 0, x, y, turnSeen: s.turn };
    return s;
  };
  const loaded = (s: GameState, x: number, y: number, patch = {}) => {
    const t = addUnit(s, 'transport', 1, x, y, patch);
    addUnit(s, 'army', 1, x, y, { carriedBy: t.id });
    return t;
  };

  it('backs a transport away from a warship it is close to (Hard)', () => {
    const s = strait(12, 2);
    const t = loaded(s, 10, 2);
    const cmd = orderFor(s, t.id, 'hard') as { orders: { kind: string; target: { x: number; y: number } } };
    expect(cmd.orders.kind).toBe('goto');
    expect(Math.max(Math.abs(cmd.orders.target.x - 12), Math.abs(cmd.orders.target.y - 2))).toBeGreaterThan(2);
  });

  it('drops a long order when a warship is about, so it chooses again next turn (Hard)', () => {
    const s = strait(14, 2);
    const t = loaded(s, 8, 2, { movesLeft: 0, orders: { kind: 'goto', target: { x: 28, y: 2 } } });
    expect(orderFor(s, t.id, 'hard')).toMatchObject({ unitId: t.id, orders: null });
    expect(orderFor(s, t.id, 'normal')).toBeNull();
    s.units.find((u) => u.id === t.id)!.x = 1; // far from the warship: sail on
    expect(orderFor(s, t.id, 'hard')).toBeNull();
  });

  it('wakes the armies of a transport that arrives at an enemy city with no moves left', () => {
    const s = strait(14, 4);
    const t = loaded(s, 28, 1, { movesLeft: 0 });
    s.units.find((u) => u.carriedBy === t.id)!.orders = { kind: 'sentry' };
    expect(orderFor(s, t.id, 'normal')).toMatchObject({ type: 'unload', transportId: t.id });
  });

  it('hunts an invader near its cities (Hard)', () => {
    const s = game(['*########*', '##########'], [1, 0]);
    const a = addUnit(s, 'army', 1, 1, 0);
    const e = addUnit(s, 'army', 0, 4, 1);
    s.fog[1].lastSeen[e.id] = { unitId: e.id, type: 'army', owner: 0, x: 4, y: 1, turnSeen: s.turn };
    expect(orderFor(s, a.id, 'hard')).toMatchObject({ orders: { kind: 'hunt' } });
  });
});
