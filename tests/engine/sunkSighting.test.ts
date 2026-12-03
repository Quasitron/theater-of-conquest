import { describe, it, expect } from 'vitest';
import { attackUnit } from '../../src/engine/attack';
import { updateFog } from '../../src/engine/fog';
import { getPlayerView } from '../../src/engine/view';
import { findPath, pathMapFromState } from '../../src/engine/path';
import type { GameState } from '../../src/engine/types';
import { addUnit, makeGame } from '../helpers';

/** Open water between the two cities, far enough from both that neither sees the fight. */
function sea(players = 2): GameState {
  const s = makeGame(['*..........*', '............', '*...........'], { players, starts: players === 3 ? [0, 2, 1] : [0, 1], rules: { stacking: true, advancedUnits: true } });
  for (const c of s.cities) c.production = null;
  for (const f of s.fog) f.explored.fill(1);
  return s;
}

const at = (s: GameState, pid: number, x: number, y: number) => getPlayerView(s, pid).enemies.filter((e) => e.x === x && e.y === y);

describe('a destroyed unit leaves no sighting behind', () => {
  it('a bomber that sinks a submarine it cannot otherwise see clears the marker, and the square is free', () => {
    const s = sea();
    const sub = addUnit(s, 'submarine', 1, 6, 1);
    const bomber = addUnit(s, 'bomber', 0, 5, 1);
    attackUnit(s, { next: () => 0 }, bomber, sub, []);
    updateFog(s, 0);
    expect(s.units.some((u) => u.id === sub.id)).toBe(false);
    expect(at(s, 0, 6, 1)).toEqual([]);
    expect(findPath(pathMapFromState(s, 0), { type: 'destroyer', x: 4, y: 1 }, { x: 7, y: 1 })).not.toBeNull();
    expect(pathMapFromState(s, 0).enemy.size).toBe(0);
  });

  it('a submarine that attacks and is lost leaves no marker with the defender or the defender\'s teammate', () => {
    const s = sea(3);
    s.players[0].team = 1;
    s.players[2].team = 1;
    const ship = addUnit(s, 'battleship', 0, 5, 1);
    const sub = addUnit(s, 'submarine', 1, 6, 1);
    s.fog[2].lastSeen[sub.id] = { unitId: sub.id, type: 'submarine', owner: 1, x: 6, y: 1, turnSeen: s.turn };
    attackUnit(s, { next: () => 0.999 }, sub, ship, []);
    expect(s.units.some((u) => u.id === sub.id)).toBe(false);
    expect(at(s, 0, 6, 1)).toEqual([]);
    expect(at(s, 2, 6, 1)).toEqual([]);
  });

  it('a unit of the stack that the blast hurts is now sighted by the attacker', () => {
    const s = sea();
    const first = addUnit(s, 'submarine', 1, 6, 1);
    const second = addUnit(s, 'submarine', 1, 6, 1);
    const bomber = addUnit(s, 'bomber', 0, 5, 1);
    // Every hit lands until the defender is gone; the splash then hurts the other submarine.
    attackUnit(s, { next: () => (s.units.some((u) => u.id === first.id) ? 0 : 0.1) }, bomber, first, []);
    updateFog(s, 0);
    expect(s.units.find((u) => u.id === second.id)?.damage).toBe(1);
    expect(Object.keys(s.fog[0].lastSeen)).toEqual([String(second.id)]);
  });
});
