import { describe, it, expect } from 'vitest';
import { getPlayerView } from '../../src/engine/view';
import { addUnit, makeGame } from '../helpers';

describe('what a player sees of an ally\'s unit', () => {
  it('lists the cargo of an allied transport, and nothing for an empty one', () => {
    const s = makeGame(['*..........*', '............', '*...........'], { players: 3, starts: [0, 2, 1] });
    s.players[0].team = 1;
    s.players[2].team = 1;
    const full = addUnit(s, 'transport', 2, 5, 1);
    const empty = addUnit(s, 'transport', 2, 6, 1);
    addUnit(s, 'army', 2, 5, 1, { carriedBy: full.id });
    const allies = getPlayerView(s, 0).allyUnits;
    expect(allies.find((a) => a.id === full.id)?.cargo).toEqual(['army']);
    expect(allies.find((a) => a.id === empty.id)?.cargo).toBeUndefined();
    expect(allies).toHaveLength(2);
  });
});
