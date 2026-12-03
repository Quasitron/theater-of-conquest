import { describe, it, expect } from 'vitest';
import { relocate } from '../../src/engine/movement';
import { updateFog } from '../../src/engine/fog';
import { getPlayerView } from '../../src/engine/view';
import { addUnit, makeGame } from '../helpers';

const ROWS = ['*..................*', '....................', '*...................'];

describe('which way a unit is heading', () => {
  it('follows its last move to one side; straight up or down keeps it', () => {
    const s = makeGame(ROWS);
    const u = addUnit(s, 'destroyer', 0, 5, 1);
    expect(u.west).toBeUndefined();
    relocate(s, u, { x: 4, y: 1 }, []);
    expect(u.west).toBe(true);
    relocate(s, u, { x: 4, y: 2 }, []);
    expect(u.west).toBe(true);
    relocate(s, u, { x: 5, y: 2 }, []);
    expect(u.west).toBeUndefined();
  });

  it('on a wrapping map takes the shorter way across the seam', () => {
    const s = makeGame(ROWS, { wrap: true });
    const u = addUnit(s, 'destroyer', 0, 0, 1);
    relocate(s, u, { x: 19, y: 1 }, []);
    expect(u.west).toBe(true);
    relocate(s, u, { x: 0, y: 1 }, []);
    expect(u.west).toBeUndefined();
  });

  it('is seen by allies and by an enemy that sights the unit', () => {
    const s = makeGame(ROWS, { players: 3, starts: [0, 2, 1] });
    s.players[0].team = 1;
    s.players[2].team = 1;
    const mate = addUnit(s, 'transport', 2, 6, 1, { west: true });
    const foe = addUnit(s, 'destroyer', 1, 5, 1, { west: true });
    updateFog(s, 0);
    const v = getPlayerView(s, 0);
    expect(v.allyUnits.find((a) => a.id === mate.id)?.west).toBe(true);
    expect(v.enemies.find((e) => e.x === foe.x && e.y === foe.y)?.west).toBe(true);
  });
});
