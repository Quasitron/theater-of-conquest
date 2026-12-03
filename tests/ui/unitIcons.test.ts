import { describe, it, expect } from 'vitest';
import { ICON_MIN_TILE, UNIT_ICONS, iconFlipped, iconSize } from '../../src/ui/unitIcons';

describe('unit icons', () => {
  it('knows which way each picture faces, and mirrors it only when the unit heads the other way', () => {
    expect(UNIT_ICONS.destroyer?.faces).toBe('right');
    expect(UNIT_ICONS.fighter?.faces).toBe('right');
    expect(UNIT_ICONS.army?.faces).toBe('right');
    expect(UNIT_ICONS.transport?.faces).toBe('right');
    expect([iconFlipped('destroyer', false), iconFlipped('destroyer', true)]).toEqual([false, true]);
    expect([iconFlipped('fighter', false), iconFlipped('fighter', true)]).toEqual([false, true]);
    const fighter = UNIT_ICONS.fighter!; // no picture faces left now, so try one that does
    UNIT_ICONS.fighter = { ...fighter, faces: 'left' };
    try {
      expect([iconFlipped('fighter', false), iconFlipped('fighter', true)]).toEqual([true, false]);
    } finally {
      UNIT_ICONS.fighter = fighter;
    }
    expect([iconFlipped('army', false), iconFlipped('army', true)]).toEqual([false, true]);
    expect([iconFlipped('submarine', false), iconFlipped('submarine', true)]).toEqual([false, true]);
    expect([iconFlipped('carrier', false), iconFlipped('carrier', true)]).toEqual([false, true]);
    expect([iconFlipped('cruiser', false), iconFlipped('cruiser', true)]).toEqual([false, true]);
  });

  it('draws the bigger ships bigger, so a destroyer, cruiser and battleship differ at a glance', () => {
    expect(iconSize('destroyer')).toBeLessThan(iconSize('cruiser'));
    expect(iconSize('cruiser')).toBeLessThan(iconSize('battleship'));
    expect(iconSize('battleship')).toBeLessThanOrEqual(1);
    expect(iconSize('submarine')).toBeLessThan(iconSize('cruiser')); // the smallest ship after the destroyer
    expect(iconSize('carrier')).toBe(1);
    for (const icon of Object.values(UNIT_ICONS)) expect(icon.size).toBeGreaterThan(0.5);
  });

  it('shows pictures only on squares of a reasonable size', () => {
    expect(ICON_MIN_TILE).toBeGreaterThan(20);
    expect(ICON_MIN_TILE).toBeLessThanOrEqual(36); // the fight replay zooms to 36 px
  });
});
