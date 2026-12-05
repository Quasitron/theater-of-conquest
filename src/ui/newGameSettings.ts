import { MAX_PLAYERS, validateMapSize, type HouseRules } from '../engine';
import type { CityDensity, Climate, Landmass, WorldOptions } from '../mapgen';
import type { SeatConfig } from '../storage';
import { PLAYER_COLORS } from './colors';
import { DIFFICULTIES, type Difficulty } from '../ai/difficulty';

/** What the New Game form remembers between visits. The seed is deliberately not part of it: it is random each time. */
export interface NewGameSettings {
  world: WorldOptions;
  seats: SeatConfig[];
  rules: HouseRules;
}

export const NEW_GAME_KEY = 'conquest.newGame';

const OLD_ORANGE = '#f4a259';
const LANDMASS: readonly Landmass[] = ['islands', 'mixed', 'continents'];
const DENSITY: readonly CityDensity[] = ['low', 'normal', 'high'];
const CLIMATES: readonly Climate[] = ['temperate', 'arid', 'wet'];
const REGIONS: readonly WorldOptions['nameRegion'][] = [
  'world', 'europe', 'northAmerica', 'latinAmerica', 'asia', 'africaMiddleEast', 'oceania',
];
const STARTS: readonly WorldOptions['starts'][] = ['auto', 'separate', 'together'];
const KINDS: readonly SeatConfig['kind'][] = ['human', 'ai', 'idle'];

/** The seats a fresh form starts with: `n` of them, reusing the ones in `prev`. */
export const defaultSeats = (n: number, prev: SeatConfig[]): SeatConfig[] => {
  const seats = prev.slice(0, n);
  while (seats.length < n) {
    const i = seats.length;
    // Its usual colour, or the first one nobody has chosen.
    const color = [PLAYER_COLORS[i], ...PLAYER_COLORS].find((c) => !seats.some((s) => s.color === c)) ?? PLAYER_COLORS[i];
    seats.push({ name: `Player ${i + 1}`, kind: i === 0 ? 'human' : 'ai', color });
  }
  return seats;
};

/** The seats with seat `i` in `color`; a seat that had that colour takes seat `i`'s old one, so no two share. */
export const withSeatColor = (seats: SeatConfig[], i: number, color: string): SeatConfig[] =>
  seats.map((s, j) => (j === i ? { ...s, color } : s.color === color ? { ...s, color: seats[i].color } : s));

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function validSeat(v: unknown): v is SeatConfig {
  return isObj(v) && typeof v.name === 'string' && v.name.length <= 40
    && KINDS.includes(v.kind as SeatConfig['kind']) && typeof v.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.color)
    && (v.difficulty === undefined || DIFFICULTIES.includes(v.difficulty as Difficulty))
    && (v.team === undefined || (isInt(v.team) && v.team >= 1 && v.team <= MAX_PLAYERS));
}

/**
 * Reads stored settings, keeping each field that is valid and falling back to `fallback` for the rest, so an old,
 * hand-edited or half-written value can never break the form.
 */
export function parseNewGameSettings(raw: unknown, fallback: NewGameSettings): NewGameSettings {
  if (!isObj(raw)) return fallback;
  const w = isObj(raw.world) ? raw.world : {};
  const world: WorldOptions = { ...fallback.world };
  if (isInt(w.width) && isInt(w.height) && validateMapSize(w.width, w.height) === null) {
    world.width = w.width;
    world.height = w.height;
  }
  if (typeof w.wrap === 'boolean') world.wrap = w.wrap;
  if (isInt(w.waterPercent) && w.waterPercent >= 60 && w.waterPercent <= 85) world.waterPercent = w.waterPercent;
  if (LANDMASS.includes(w.landmass as Landmass)) world.landmass = w.landmass as Landmass;
  if (DENSITY.includes(w.cityDensity as CityDensity)) world.cityDensity = w.cityDensity as CityDensity;
  if (CLIMATES.includes(w.climate as Climate)) world.climate = w.climate as Climate;
  if (isInt(w.players) && w.players >= 2 && w.players <= MAX_PLAYERS) world.players = w.players;
  if (STARTS.includes(w.starts as WorldOptions['starts'])) world.starts = w.starts as WorldOptions['starts'];
  if (REGIONS.includes(w.nameRegion as WorldOptions['nameRegion'])) world.nameRegion = w.nameRegion as WorldOptions['nameRegion'];

  // Brown replaced Orange as the third colour (0.9.38): a form remembered from before still holds the old orange.
  const stored = (Array.isArray(raw.seats) ? raw.seats.filter(validSeat) : [])
    .map((s) => (s.color.toLowerCase() === OLD_ORANGE ? { ...s, color: PLAYER_COLORS[2] } : s));
  const seats = defaultSeats(world.players, stored.length > 0 ? stored : fallback.seats);
  // A game needs at least one human seat.
  if (!seats.some((s) => s.kind === 'human')) seats[0] = { ...seats[0], kind: 'human' };

  const rules: HouseRules = { ...fallback.rules };
  const r = isObj(raw.rules) ? raw.rules : {};
  for (const key of Object.keys(rules) as (keyof HouseRules)[]) {
    if (typeof r[key] === 'boolean') rules[key] = r[key] as boolean;
  }
  return { world, seats, rules };
}

/** The remembered settings, or `fallback` when there are none (or storage is blocked or unreadable). */
export function loadNewGameSettings(fallback: NewGameSettings): NewGameSettings {
  try {
    const raw = globalThis.localStorage?.getItem(NEW_GAME_KEY);
    if (raw) return parseNewGameSettings(JSON.parse(raw), fallback);
  } catch { /* storage blocked or unreadable: use the defaults */ }
  return fallback;
}

export function saveNewGameSettings(s: NewGameSettings): void {
  try {
    globalThis.localStorage?.setItem(NEW_GAME_KEY, JSON.stringify(s));
  } catch { /* storage blocked: the form simply starts from the defaults next time */ }
}
