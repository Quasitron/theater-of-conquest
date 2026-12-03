import { ferryPickupPlace } from './ferry';
import type { City, GameState, PlayerId, PlayerStats, Relief, Terrain, Unit, UnitType } from './types';
import { emptyStats } from './stats';
import type { HouseRules } from './rules';
import { index } from './map';
import { canPlayerSeeUnit, visibleSquares } from './fog';
import { riverNetOf } from './rivers';
import { cityIntel } from './spy';
import { areFriendly, teammatesOf } from './relations';
import { rankOf } from './units';

export interface EnemyMarker {
  /** View-local id; not the engine's unit id. */
  markerId: number;
  type: UnitType;
  owner: PlayerId;
  x: number;
  y: number;
  turnSeen: number;
  visibleNow: boolean;
  /** Its promotion rank when last seen (only set when above 0). */
  rank?: number;
  /** It was heading west when last seen. */
  west?: boolean;
}

export interface PlayerView {
  me: PlayerId;
  turn: number;
  currentPlayer: PlayerId;
  winner: PlayerId | null;
  over: boolean;
  rules: HouseRules;
  width: number;
  height: number;
  wrap: boolean;
  /** null = unexplored. */
  terrain: (Terrain | null)[];
  /** The known ground on land squares (null = unexplored); absent on a map without terrain. */
  relief?: (Relief | null)[];
  /**
   * How the known rivers run (see RiverNet): flow and outlet per explored river square, null where unexplored. The
   * numbers come from the whole map, so a river is drawn the same width however much of it has been found.
   */
  riverNet?: { flow: (number | null)[]; down: (number | null)[]; up: (number | null)[] };
  /** Indices (y * width + x) of squares currently in sight, ascending. */
  visibleSquares: number[];
  players: { id: PlayerId; name: string; eliminated: boolean; team?: number }[];
  /** The other players on my team. Their cities and units are shared with me, and never enemies. */
  allies: PlayerId[];
  /** Units of my allies out in the open (those inside a city show with the city). */
  allyUnits: { id: number; type: UnitType; owner: PlayerId; x: number; y: number; rank?: number; west?: boolean; /** What it carries (only set when it carries something). */ cargo?: UnitType[] }[];
  myUnits: Unit[];
  myCities: City[];
  /** `damage` is the city's hits taken (city strength rule only; 0 otherwise). */
  knownCities: { id: number; name: string; x: number; y: number; owner: PlayerId | null; damage: number; /** A capital (capital cities rule): shown with a star. */ capital?: boolean; /** An own spy is in or beside this enemy city: what it is building and the turns left. */ intel?: { production: UnitType | null; turnsLeft: number | null; garrison: { type: UnitType; count: number }[] } }[];
  enemies: EnemyMarker[];
  /** This player's own kill and loss totals. */
  stats: PlayerStats;
  /** Other players still in the game that hold no city any more, with how many units they have left (just the count). */
  cityless: { id: PlayerId; name: string; units: number }[];
  /** My ferry routes, with the pickup city's name and position and how many of my carriers are on each. */
  ferryRoutes: { id: number; pickup: { id: number; name: string; x: number; y: number }; drop: { x: number; y: number }; waitFull: boolean; carriers: number; air: boolean }[];
}

function riverNetView(s: GameState, explored: ArrayLike<unknown>): Pick<PlayerView, 'riverNet'> {
  const net = riverNetOf(s);
  if (!net) return {};
  // The strongest stream feeding each square; `up` keeps it only where that square is still unexplored, so the river can run on to the edge of the known ground.
  const feeder = new Array<number>(net.flow.length).fill(-1);
  net.down.forEach((d, j) => {
    if (d >= 0 && (feeder[d] < 0 || net.flow[j] > net.flow[feeder[d]])) feeder[d] = j;
  });
  return {
    riverNet: {
      flow: net.flow.map((f, i) => (explored[i] ? f : null)),
      down: net.down.map((d, i) => (explored[i] ? d : null)),
      up: feeder.map((f, i) => (explored[i] && f >= 0 && !explored[f] ? f : null)),
    },
  };
}

/** What a spy beside an enemy city reads of its production. */
function spyReport(s: GameState, me: PlayerId, c: { id: number; x: number; y: number; owner: PlayerId | null }): { intel?: { production: UnitType | null; turnsLeft: number | null; garrison: { type: UnitType; count: number }[] } } {
  const intel = cityIntel(s, me, c);
  return intel ? { intel } : {};
}

export function getPlayerView(s: GameState, me: PlayerId): PlayerView {
  const fog = s.fog[me];
  return {
    me,
    turn: s.turn,
    currentPlayer: s.currentPlayer,
    winner: s.winner,
    over: s.over,
    rules: { ...s.rules },
    width: s.width,
    height: s.height,
    wrap: s.wrap,
    terrain: s.terrain.map((t, i) => (fog.explored[i] ? t : null)),
    ...(s.relief ? { relief: s.relief.map((r, i) => (fog.explored[i] ? r : null)) } : {}),
    ...riverNetView(s, fog.explored),
    visibleSquares: [...visibleSquares(s, me)].sort((a, b) => a - b),
    players: s.players.map((p) => ({ id: p.id, name: p.name, eliminated: p.eliminated, ...(p.team !== undefined ? { team: p.team } : {}) })),
    allies: teammatesOf(s, me),
    allyUnits: s.units
      .filter((u) => u.owner !== me && u.carriedBy === null && areFriendly(s, u.owner, me) && !s.cities.some((c) => c.x === u.x && c.y === u.y))
      .map((u) => {
        const cargo = s.units.filter((c) => c.carriedBy === u.id).map((c) => c.type);
        return { id: u.id, type: u.type, owner: u.owner, x: u.x, y: u.y, ...(rankOf(u.wins, u.type) > 0 ? { rank: rankOf(u.wins, u.type) } : {}), ...(u.west ? { west: true } : {}), ...(cargo.length > 0 ? { cargo } : {}) };
      }),
    myUnits: structuredClone(s.units.filter((u) => u.owner === me)),
    myCities: structuredClone(s.cities.filter((c) => c.owner === me)),
    knownCities: s.cities
      .filter((c) => fog.explored[index(s, c.x, c.y)])
      .map((c) => ({ id: c.id, name: c.name, x: c.x, y: c.y, owner: areFriendly(s, c.owner, me) ? c.owner : (fog.knownCityOwner[c.id] ?? null), damage: areFriendly(s, c.owner, me) ? c.damage ?? 0 : (fog.knownCityDamage?.[c.id] ?? 0), ...(c.capital ? { capital: true } : {}), ...spyReport(s, me, c) })),
    enemies: Object.values(fog.lastSeen)
      .sort((a, b) => a.y - b.y || a.x - b.x || a.turnSeen - b.turnSeen || a.type.localeCompare(b.type))
      .map((e, markerId) => {
        const u = s.units.find((x) => x.id === e.unitId);
        const visibleNow = !!u && u.x === e.x && u.y === e.y && canPlayerSeeUnit(s, me, u);
        return { markerId, type: e.type, owner: e.owner, x: e.x, y: e.y, turnSeen: e.turnSeen, visibleNow, ...(e.rank ? { rank: e.rank } : {}), ...(e.west ? { west: true } : {}) };
      }),
    stats: structuredClone(s.stats?.[me] ?? emptyStats()),
    cityless: s.players
      .filter((p) => p.id !== me && !p.eliminated && !s.cities.some((c) => c.owner === p.id))
      .map((p) => ({ id: p.id, name: p.name, units: s.units.filter((x) => x.owner === p.id).length })),
    ferryRoutes: (s.ferryRoutes ?? []).filter((r) => r.by === me).flatMap((r) => {
      const c = ferryPickupPlace(s, r.pickup);
      return c ? [{ id: r.id, pickup: { id: r.pickup, name: c.name, x: c.x, y: c.y }, drop: { ...r.drop }, waitFull: !!r.waitFull, carriers: s.units.filter((u) => u.ferry === r.id).length, air: !!r.air }] : [];
    }),
  };
}
