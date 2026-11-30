import { describe, it, expect } from 'vitest';
import { buildTime } from '../../src/engine';
import {
  airbaseCounts, badgeMode, cargoLoad, cargoSummary, cityLabelVisible, cityStackTop, groundUnder, locationText, healthText, inProductionCount, pathLabel, pluralUnit, titleCase,
  statusLine, turnsToComplete, withArticle,
} from '../../src/ui/labels';
import { cargoAndPatrols, patrolsFrom } from '../../src/ui/labels';
import { addUnit, makeGame } from '../helpers';

describe('titleCase', () => {
  it('capitalizes the first letter of each word and leaves the rest alone', () => {
    expect(titleCase('land here')).toBe('Land Here');
    expect(titleCase('arrives turn 153 · fuel 4')).toBe('Arrives Turn 153 · Fuel 4');
    expect(titleCase('no known path')).toBe('No Known Path');
    expect(titleCase('Attack (62%)')).toBe('Attack (62%)');
    expect(titleCase('infiltrate · this turn')).toBe('Infiltrate · This Turn');
  });
});

describe('airbaseCounts', () => {
  it('counts the units sharing the square without the base, and the aircraft parked on it', () => {
    const unit = (id: number, type: string, carriedBy: number | null = null) => ({ id, type, x: 1, y: 0, carriedBy });
    const view = { myUnits: [unit(1, 'airbase'), unit(2, 'army'), unit(3, 'airCargo', 1), unit(4, 'fighter', 1), unit(5, 'army', 3)], allyUnits: [] } as unknown as Parameters<typeof airbaseCounts>[0];
    const c = airbaseCounts(view, 1, 0)!;
    expect([c.troops, c.planes.map((p) => p.id)]).toEqual([1, [3, 4]]);
    expect(airbaseCounts(view, 0, 0)).toBeNull();
    expect(cargoLoad(c.planes.length, 8, 'airbase')).toBe('Aircraft: 2/8');
  });
});

describe('locationText', () => {
  const view = (relief: unknown) => ({
    width: 4, relief, terrain: ['city', 'land', 'water', 'land'], knownCities: [{ x: 0, y: 0, name: 'Boston' }],
    myUnits: [{ id: 4, type: 'transport', owner: 0, x: 2, y: 0, name: null, carriedBy: null }],
  }) as unknown as Parameters<typeof locationText>[0];
  const at = (x: number, patch: object = {}) => ({ id: 9, type: 'army', x, y: 0, carriedBy: null, ...patch }) as unknown as Parameters<typeof locationText>[1];

  it('names the city, the ground or the sea, with the coordinates', () => {
    const v = view([null, 'mountain', null, 'forest']);
    expect(locationText(v, at(0))).toBe('Boston (0,0)');
    expect(locationText(v, at(1))).toBe('Mountains (1,0)');
    expect(locationText(v, at(2, { type: 'fighter' }))).toBe('Sea (2,0)');
    expect(locationText(view(undefined), at(1))).toBe('Land (1,0)');
  });

  it('says what a carried unit is aboard', () => {
    expect(locationText(view(undefined), at(2, { carriedBy: 4 }))).toMatch(/^Sea \(2,0\) aboard .*Transport$/);
  });
});

describe('groundUnder', () => {
  it('names the ground under a land unit, and nothing at sea, in a city or on a map without terrain', () => {
    const view = (relief: unknown, cities: { x: number; y: number }[] = [], terrain = ['land', 'land', 'land']) =>
      ({ width: 3, relief, terrain, knownCities: cities }) as unknown as Parameters<typeof groundUnder>[0];
    const army = { type: 'army' as const, x: 1, y: 0, carriedBy: null };
    const relief = ['clear', 'forest', 'mountain'];
    expect(groundUnder(view(relief), army)).toBe('Forest');
    expect(groundUnder(view(undefined), army)).toBeNull();
    expect(groundUnder(view(relief, [{ x: 1, y: 0 }]), army)).toBeNull();
    expect(groundUnder(view(relief), { ...army, type: 'destroyer' })).toBeNull();
    expect(groundUnder(view(relief), { ...army, carriedBy: 4 })).toBeNull();
    // A seen enemy has no carriedBy: one on open water (aboard a ship) gets no ground.
    expect(groundUnder(view(relief, [], ['land', 'water', 'land']), { type: 'army', x: 1, y: 0 })).toBeNull();
    expect(groundUnder(view(relief), { type: 'army', x: 1, y: 0 })).toBe('Forest');
  });
});

describe('pathLabel', () => {
  it('reports a missing path', () => {
    expect(pathLabel(5, null, null)).toBe('no known path');
    expect(pathLabel(5, null, 2)).toBe('no known path');
  });

  it('says this turn when the unit arrives now, otherwise the arrival turn', () => {
    expect(pathLabel(5, 5, null)).toBe('this turn');
    expect(pathLabel(5, 8, null)).toBe('arrives turn 8');
  });

  it('appends fuel left, or out of range when fuel is negative', () => {
    expect(pathLabel(5, 6, 3)).toBe('arrives turn 6 · fuel 3');
    expect(pathLabel(5, 5, 0)).toBe('this turn · fuel 0');
    expect(pathLabel(5, 7, -1)).toBe('arrives turn 7 · out of range');
  });
});

describe('healthText', () => {
  it('shows remaining hits over max hits', () => {
    const s = makeGame(['*##', '###', '##*']);
    const t = addUnit(s, 'transport', 0, 0, 1, { damage: 1 });
    expect(healthText(t)).toBe('Health 2/3');
    expect(healthText(addUnit(s, 'army', 0, 1, 1))).toBe('Health 1/1');
  });
});

describe('badgeMode', () => {
  it('uses dots on small tiles and numbers from 16px up', () => {
    expect(badgeMode(15)).toBe('dot');
    expect(badgeMode(16)).toBe('number');
    expect(badgeMode(28)).toBe('number');
  });
});

describe('cityStackTop', () => {
  it('returns the unit with the highest id, or null for an empty city', () => {
    const s = makeGame(['*##', '###', '##*']);
    const a = addUnit(s, 'army', 0, 0, 0);
    const b = addUnit(s, 'fighter', 0, 0, 0);
    expect(cityStackTop([a, b])?.id).toBe(b.id);
    expect(cityStackTop([])).toBeNull();
  });
});

describe('unit and city label helpers', () => {
  it('pluralizes unit types', () => {
    expect(pluralUnit('army', 3)).toBe('Armies');
    expect(pluralUnit('army', 1)).toBe('Army');
    expect(pluralUnit('fighter', 1)).toBe('Fighter');
    expect(pluralUnit('fighter', 2)).toBe('Fighters');
  });

  it('summarizes cargo in unit type order', () => {
    expect(cargoSummary([{ type: 'fighter' }, { type: 'army' }, { type: 'army' }])).toBe('2 Armies, 1 Fighter');
    expect(cargoSummary([{ type: 'army' }, { type: 'army' }, { type: 'army' }])).toBe('3 Armies');
    expect(cargoLoad(5, 6)).toBe('Cargo: 5/6 spaces used');
    expect(cargoLoad(0, 4)).toBe('Cargo: 0/4 spaces used');
  });

  it('adds an article', () => {
    expect(withArticle('Army')).toBe('an Army');
    expect(withArticle('Fighter')).toBe('a Fighter');
  });

  it('shows city labels from 20px tiles', () => {
    expect(cityLabelVisible(19)).toBe(false);
    expect(cityLabelVisible(20)).toBe(true);
  });

  it('counts turns to complete and units in production', () => {
    const s = makeGame(['*#*', '###']);
    const c = { ...s.cities[0], production: 'army' as const, progress: 2, lastBuilt: 'army' as const };
    expect(turnsToComplete(c, 'army')).toBe(3);
    expect(turnsToComplete(c, 'fighter')).toBe(buildTime(c, 'fighter'));
    expect(inProductionCount([c, { ...c, id: 9 }, { ...c, id: 10, production: 'fighter' }], 'army')).toBe(2);
  });

  it('writes the status line', () => {
    const s = makeGame(['*#*', '###']);
    const a = addUnit(s, 'army', 0, 1, 1, { id: 142 });
    expect(statusLine(a)).toBe('142nd Army \u00b7 Moves 1/1 \u00b7 Orders: None');
    const f = addUnit(s, 'fighter', 0, 1, 1, { id: 7, movesLeft: 3, fuel: 14, orders: { kind: 'sentry' } });
    expect(statusLine(f)).toBe('7th Fighter \u00b7 Moves 3/5 \u00b7 Orders: Sentry \u00b7 Fuel 14/20');
  });
});

describe('carrier patrol group', () => {
  it('lists fighters on a patrol tied to the carrier, but not ones aboard or tied elsewhere', () => {
    const s = makeGame(['*....*']);
    const c = addUnit(s, 'carrier', 0, 3, 0);
    const other = addUnit(s, 'carrier', 0, 4, 0);
    const patrol = (id: number) => ({ kind: 'patrol' as const, a: { x: 3, y: 0 }, b: { x: 5, y: 0 }, toB: true, carrier: { id, end: 'a' as const } });
    const away = addUnit(s, 'fighter', 0, 5, 0, { orders: patrol(c.id) });
    addUnit(s, 'fighter', 0, 3, 0, { orders: patrol(c.id), carriedBy: c.id });
    addUnit(s, 'fighter', 0, 5, 0, { orders: patrol(other.id) });
    addUnit(s, 'fighter', 0, 5, 0, { orders: { kind: 'sentry' } });
    expect(patrolsFrom(s.units, c).map((u) => u.id)).toEqual([away.id]);
  });

  it('counts fighters away on patrol in the load, and says how many are away only when some are', () => {
    expect(cargoAndPatrols(2, 8, 0)).toBe('Cargo: 2/8 spaces used');
    expect(cargoAndPatrols(4, 8, 2)).toBe('Cargo: 6/8 spaces used · 2 away');
  });
});
