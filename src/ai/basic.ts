import {
  CITY_STRENGTH_HITS, UNIT_STATS, armorBlockedBy, movesLikeArmor, attackRating, cargoUsed, chebyshev, combatWinChance, garrisonBonus, hitsOf, findFrontier, findPath, neighbors, normalize, pathMapFromView,
  type City, type MapLike, type PlayerId, type PlayerView, type Pos, type Unit, type UnitType,
} from '../engine';
import type { SessionCommand } from '../app/session';
import { cityIsCoastal } from '../ui/labels';
import { cityBombChance, cityBombardChance, landingPlan, unitAttackChance, unitAttackDamage, viewRelief, visibleGarrison } from '../ui/plans';
import { dirTo } from '../ui/targets';
import { leftIdle, tuningFor, type AiTuning, type Difficulty } from './difficulty';

/**
 * The basic computer opponent (stage 1). It sees only its own PlayerView and answers one command at a time:
 * the turn driver calls `nextAction` over and over, applying each command, until it returns null.
 *
 * What it does: cities build armies (the port city builds a transport once armies have run out of land); armies
 * explore, march on the nearest known foreign city and attack it; idle armies gather in the port; a transport with
 * enough armies waiting sails off exploring, heads for the nearest reachable foreign city, and lands its armies.
 * Sea power (stage 2): coastal cities also build a small fleet of warships. Warships attack enemy ships next to
 * them, hunt ones seen lately, go home to repair when hurt, and otherwise patrol toward the enemy.
 */
export interface AiMemo {
  /** Commands issued this turn per unit ('u<id>') or city ('c<id>'); a cap stops any loop. */
  tries: Map<string, number>;
  /** How this player plays (see difficulty.ts). */
  tuning: AiTuning;
}

export const newMemo = (difficulty?: Difficulty): AiMemo => ({ tries: new Map(), tuning: tuningFor(difficulty) });

const MAX_TRIES = 4;
/** After this turn the AI settles for smaller forces, so a stalled game still moves. */
const LATE_TURN = 60;

const geo = (v: PlayerView): MapLike => v as unknown as MapLike;

/** Whether a city or unit of this owner (null = neutral) is someone to fight: anyone but me and my allies. */
const isFoe = (v: PlayerView, owner: PlayerId | null): boolean => owner !== v.me && !(owner !== null && v.allies.includes(owner));

function bump(memo: AiMemo, key: string): boolean {
  const n = memo.tries.get(key) ?? 0;
  if (n >= MAX_TRIES) return false;
  memo.tries.set(key, n + 1);
  return true;
}

const at = (a: Pos, b: Pos) => a.x === b.x && a.y === b.y;

/** A body of water with fewer squares than this (all of them known) is a lake: ships built there would be stuck. */
const LAKE_SQUARES = 40;

/**
 * Whether the city touches a real sea: its water connects to at least LAKE_SQUARES squares, or to anything not yet
 * explored (given the benefit of the doubt). A city on a small lake does not build ships.
 */
export function cityOnSea(view: PlayerView, city: Pos): boolean {
  if (!cityIsCoastal(view, city)) return false;
  const w = view.width;
  const seen = new Set<number>();
  const queue: Pos[] = [];
  for (const n of neighbors(geo(view), city.x, city.y)) {
    const t = view.terrain[n.y * w + n.x];
    if (t === null) return true;
    if (t === 'water') { seen.add(n.y * w + n.x); queue.push(n); }
  }
  while (queue.length > 0) {
    const p = queue.pop()!;
    for (const n of neighbors(geo(view), p.x, p.y)) {
      const i = n.y * w + n.x;
      if (seen.has(i)) continue;
      const t = view.terrain[i];
      if (t === null) return true;
      if (t !== 'water') continue;
      seen.add(i);
      if (seen.size >= LAKE_SQUARES) return true;
      queue.push(n);
    }
  }
  // A small, fully known body of water: a lake, unless it is most of the water there is (a tiny map).
  const water = view.terrain.reduce((n, t) => n + (t === 'water' ? 1 : 0), 0);
  return seen.size * 2 >= water;
}

/** The own coastal city with the lowest id: where armies gather and transports sail from. */
export function portCity(view: PlayerView): City | null {
  const coastal = view.myCities.filter((c) => cityOnSea(view, c)).sort((a, b) => a.id - b.id);
  return coastal[0] ?? null;
}

function transportsOwnedOrBuilding(view: PlayerView): number {
  return view.myUnits.filter((u) => u.type === 'transport').length
    + view.myCities.filter((c) => c.production === 'transport').length;
}

/** Land units that march and take cities: Armies and (with the Advanced units rule) Armor. */
const isFoot = (t: UnitType): boolean => t === 'army' || t === 'armor';

/** Armies asleep in one of our cities with nothing left to do on foot: they are waiting for a ship. */
function idleArmies(view: PlayerView): number {
  return view.myUnits.filter(
    (u) => isFoot(u.type) && u.carriedBy === null && u.orders?.kind === 'pickup'
      && view.myCities.some((c) => at(c, u)),
  ).length;
}

const WARSHIPS: readonly UnitType[] = ['destroyer', 'cruiser', 'battleship'];
const isWarship = (t: UnitType | null): boolean => t !== null && WARSHIPS.includes(t);
/** An enemy ship seen within this many turns means the sea matters. */
const SEA_MEMORY = 10;

/** Warships and submarines: the whole fleet, for deciding how many more to build. */
const isFleet = (t: UnitType | null): boolean => isWarship(t) || t === 'submarine';

function warshipsOwnedOrBuilding(view: PlayerView): number {
  return view.myUnits.filter((u) => isFleet(u.type)).length
    + view.myCities.filter((c) => isFleet(c.production)).length;
}

/**
 * Whether the sea matters: armies have run out of land to conquer (some wait idle in a city, so the rest of the
 * war is across the water), or enemy ships were sighted lately. On a map where both sides share a continent
 * neither happens and no production is wasted on ships.
 */
function seaMatters(view: PlayerView): boolean {
  return idleArmies(view) >= 1
    || view.enemies.some((e) => UNIT_STATS[e.type].domain === 'sea' && e.turnSeen >= view.turn - SEA_MEMORY);
}

/** How many warships the fleet should hold: one more per couple of cities, up to a cap (none while the sea is quiet). */
function wantedWarships(view: PlayerView, t: AiTuning): number {
  if (view.turn < t.fleetFromTurn || !seaMatters(view)) return 0;
  return Math.min(t.maxWarships, 1 + Math.floor(view.myCities.length / t.citiesPerWarship));
}

/** Heavier ships as the empire grows. */
function warshipFor(view: PlayerView, t: AiTuning, ships: number, city: City): UnitType {
  // Hard: one ship in three hunts under water (counting the submarines owned or being built elsewhere).
  const subs = view.myUnits.filter((u) => u.type === 'submarine').length
    + view.myCities.filter((c) => c.id !== city.id && c.production === 'submarine').length;
  if (t.subs && subs < Math.floor((ships + 1) / 3)) return 'submarine';
  const n = view.myCities.length;
  return n >= 8 ? 'battleship' : n >= 4 ? 'cruiser' : 'destroyer';
}

/** Hard, with armies piling up: the fleet may grow to this many times its usual limit. */
const SURPLUS_FLEET = 2;

/** Hard: fighters the carrier sails with, the empire it needs first, and how far its fighters patrol from it. */
const CARRIER_AIR = 2;
const CARRIER_FROM_CITIES = 5;
const CARRIER_FROM_TURN = 20;
const CARRIER_PATROL_RANGE = 7;

/** Whether the port should be building (or keep building) the one carrier: the fleet has begun, and no carrier exists. */
function wantsCarrier(view: PlayerView, city: City): boolean {
  if (view.myCities.length < CARRIER_FROM_CITIES || view.turn < CARRIER_FROM_TURN) return false;
  if (warshipsOwnedOrBuilding(view) < 1) return false;
  const carriers = view.myUnits.filter((u) => u.type === 'carrier').length
    + view.myCities.filter((c) => c.id !== city.id && c.production === 'carrier').length;
  return carriers === 0;
}
/** Hard builds one scouting fighter from this turn on, while there is unexplored map. */
const SCOUT_FROM_TURN = 4;

/** Whether `city` is the one that should build the scouting fighter: none exists or is being built, and this is the first non-port city. */
function isScoutCity(view: PlayerView, city: City, port: City | null): boolean {
  if (view.turn < SCOUT_FROM_TURN || !view.terrain.some((x) => x === null)) return false;
  const fighters = view.myUnits.filter((u) => u.type === 'fighter').length
    + view.myCities.filter((c) => c.id !== city.id && c.production === 'fighter').length;
  if (fighters > 0) return false;
  const first = [...view.myCities].sort((a, b) => a.id - b.id).find((c) => c.id !== port?.id) ?? view.myCities[0];
  return first !== undefined && first.id === city.id;
}
/** Hard (Advanced units rule): Bombers are built from this turn on, one for each ten cities (and one at four cities). */
const BOMBER_FROM_TURN = 25;
const BOMBER_FROM_CITIES = 4;
const BOMBER_MAX = 3;

function wantedBombers(view: PlayerView): number {
  if (view.turn < BOMBER_FROM_TURN || view.myCities.length < BOMBER_FROM_CITIES) return 0;
  return Math.min(BOMBER_MAX, 1 + Math.floor(view.myCities.length / 10));
}

/** Whether `city` is the one that builds the Bombers: the second city by id that is not the port (the first builds the scout). */
function isBomberCity(view: PlayerView, city: City, port: City | null): boolean {
  const owned = view.myUnits.filter((u) => u.type === 'bomber').length
    + view.myCities.filter((c) => c.id !== city.id && c.production === 'bomber').length;
  if (owned >= wantedBombers(view)) return false;
  const eligible = view.myCities.filter((c) => c.id !== port?.id).sort((a, b) => a.id - b.id);
  return eligible[1]?.id === city.id;
}

/**
 * What a city should be building: armies, except that the port builds a transport once armies have run out of
 * land to conquer (some are idle in a city) and no transport exists or is on the way, and coastal cities build
 * warships until the fleet is as big as it should be (the port only once it has a transport).
 */
/** Whether a ship built in the city could sail to a port where some of these are waiting. */
function sharesWater(view: PlayerView, city: City, waiting: readonly Unit[]): boolean {
  const dist = reach(view, { type: 'transport', x: city.x, y: city.y } as Unit);
  return waiting.some((a) => dist.has(a.y * view.width + a.x) && view.myCities.some((c) => at(c, a)));
}

export function wantedProduction(view: PlayerView, city: City, port: City | null, t: AiTuning = tuningFor('normal')): UnitType | null {
  let wanted = 1 + Math.floor(view.myCities.length / 8);
  let builds = port !== null && city.id === port.id && idleArmies(view) >= 1;
  if (t.overseas) {
    // Enough transports to carry those waiting, built at the ports where they wait as well as the first port.
    const waiting = view.myUnits.filter((u) => isFoot(u.type) && u.carriedBy === null && u.orders?.kind === 'pickup');
    const loads = Math.ceil(cargoUsed(waiting) / UNIT_STATS.transport.capacity);
    wanted = Math.max(wanted, Math.min(loads, MAX_TRANSPORTS, Math.max(8, view.myCities.length)));
    builds = builds || (cityOnSea(view, city) && waiting.filter((a) => at(a, city)).length >= t.armiesToSail)
      // A long queue: other cities on the same water build transports to fetch it.
      || (cargoUsed(waiting) > BACKLOG * 2 && cityOnSea(view, city) && sharesWater(view, city, waiting));
  }
  if (builds) {
    const others = transportsOwnedOrBuilding(view) - (city.production === 'transport' ? 1 : 0);
    if (others < wanted) return 'transport';
  }
  if (t.carriers && port && city.id === port.id) {
    // The carrier takes the fighters waiting in its port when it sails, so the port builds them for it.
    const carrierHere = view.myUnits.some((u) => u.type === 'carrier' && at(u, city));
    const fightersHere = view.myUnits.filter((u) => u.type === 'fighter' && u.carriedBy === null && at(u, city)).length;
    if (carrierHere && fightersHere < CARRIER_AIR) return 'fighter';
    if (wantsCarrier(view, city)) return 'carrier';
  }
  if (t.scouts && isScoutCity(view, city, port)) return 'fighter';
  if (t.bombers && view.rules.advancedUnits && isBomberCity(view, city, port)) return 'bomber';
  if (cityOnSea(view, city)) {
    const ships = warshipsOwnedOrBuilding(view) - (isFleet(city.production) ? 1 : 0);
    const portReady = city.id !== port?.id || view.myUnits.some((u) => u.type === 'transport');
    if (portReady && ships < wantedWarships(view, t)) return warshipFor(view, t, ships, city);
  }
  // Far more armies wait for ships than could be shipped for a long while: build no more until the queue shrinks.
  if (t.overseas && armySurplus(view) && !threatened(view, city)) {
    // Hard: the spare shipyards build up the fleet that clears the way for those armies.
    if (!t.hunting || !cityOnSea(view, city) || wantedWarships(view, t) === 0) return null;
    const ships = warshipsOwnedOrBuilding(view) - (isFleet(city.production) ? 1 : 0);
    return ships < t.maxWarships * SURPLUS_FLEET ? warshipFor(view, t, ships, city) : null;
  }
  // Hard builds Armor in every third city when the Advanced units rule is on, to crack held cities.
  if (t.armor && view.rules.advancedUnits && city.id % 3 === 0) return 'armor';
  return 'army';
}

/** Squares of our cities and our teammates': units of either side of the team pass through them. */
function friendlyCitySquares(view: PlayerView): Set<number> {
  return new Set([...view.myCities, ...view.knownCities.filter((c) => c.owner !== null && !isFoe(view, c.owner))]
    .map((c) => c.y * view.width + c.x));
}

/**
 * Walking (or sailing) distances from `u` over the squares it can enter on what it knows: land and own cities for
 * armies, water and own cities for ships. Squares with an enemy seen this turn are walls.
 */
function reach(view: PlayerView, u: Unit): Map<number, number> {
  const domain = UNIT_STATS[u.type].domain;
  const w = view.width;
  const own = friendlyCitySquares(view);
  const foes = new Set(view.enemies.filter((e) => e.turnSeen === view.turn).map((e) => e.y * w + e.x));
  const ok = (i: number): boolean => {
    const t = view.terrain[i];
    if (t === null || foes.has(i)) return false;
    if (own.has(i)) return true;
    if (movesLikeArmor(u.type) && view.rules.advancedUnits && armorBlockedBy(view.relief?.[i] ?? 'clear')) return false;
    return domain === 'land' ? t === 'land' : domain === 'sea' ? t === 'water' : true;
  };
  const dist = new Map<number, number>([[u.y * w + u.x, 0]]);
  let level = [u.y * w + u.x];
  while (level.length > 0) {
    const next: number[] = [];
    for (const i of level) {
      const x = i % w;
      const y = (i - x) / w;
      for (const n of neighbors(geo(view), x, y)) {
        const j = n.y * w + n.x;
        if (dist.has(j) || !ok(j)) continue;
        dist.set(j, dist.get(i)! + 1);
        next.push(j);
      }
    }
    level = next;
  }
  return dist;
}

/** The square beside the nearest foreign city that `u` can get to (at least one step away), or null. */
function nearestApproach(view: PlayerView, u: Unit, playersOnly = false): Pos | null {
  const dist = reach(view, u);
  let best: { sq: Pos; d: number } | null = null;
  for (const c of view.knownCities) {
    if (!isFoe(view, c.owner) || (playersOnly && c.owner === null)) continue;
    for (const n of neighbors(geo(view), c.x, c.y)) {
      const d = dist.get(n.y * view.width + n.x);
      if (d !== undefined && d > 0 && (best === null || d < best.d)) best = { sq: n, d };
    }
  }
  return best ? best.sq : null;
}

/** Known cities that are not ours, nearest first. */
function foreignCities(view: PlayerView, from: Pos) {
  return view.knownCities
    .filter((c) => isFoe(view, c.owner))
    .sort((a, b) => chebyshev(geo(view), from, a) - chebyshev(geo(view), from, b) || a.id - b.id);
}

function nearestOwnCity(view: PlayerView, from: Pos, coastalOnly: boolean): City | null {
  return view.myCities
    .filter((c) => !coastalOnly || cityOnSea(view, c))
    .sort((a, b) => chebyshev(geo(view), from, a) - chebyshev(geo(view), from, b) || a.id - b.id)[0] ?? null;
}

const setOrders = (u: Unit, orders: Extract<SessionCommand, { type: 'setOrders' }>['orders']): SessionCommand =>
  ({ type: 'setOrders', unitId: u.id, orders });

/** Sends `u` to `target` by Go-to when a path exists, else null. */
function goTo(view: PlayerView, u: Unit, target: Pos): SessionCommand | null {
  if (at(u, target)) return null;
  const path = findPath(pathMapFromView(view), u, target);
  return path !== null && path.length > 0 ? setOrders(u, { kind: 'goto', target }) : null;
}

/** Armies within this many squares of a city count as part of an assault on it. */
const RALLY_RADIUS = 3;
/** Cities with a visible enemy land unit this close keep their garrison at home. */
const THREAT_RANGE = 4;
/** An enemy-held city this close to one of our cities is a threat (or a loss) and is dealt with first. */
const HOME_RANGE = 6;

const landArmies = (view: PlayerView): Unit[] =>
  view.myUnits.filter((a) => isFoot(a.type) && a.carriedBy === null);

/** Own armies on foot within `radius` of `p`. */
function armiesNear(view: PlayerView, p: Pos, radius: number): number {
  return landArmies(view).filter((a) => chebyshev(geo(view), a, p) <= radius).length;
}

/** Capital cities rule: a capital is guarded from farther off, and by one more army, than other cities. */
const CAPITAL_THREAT_RANGE = 6;
/** ...and an enemy capital is worth this many squares of walking more than another city when choosing what to march on. */
const CAPITAL_PULL = 5;

/** A neutral city counts as this many squares nearer than it is when an army picks what to march on. */
const NEUTRAL_PULL = 4;
/** While there is reachable unexplored ground, every this-many'th army (by id) explores instead of marching on a known city. */
const EXPLORER_EVERY = 3;

/** A visible enemy land unit close to the city: keep the garrison at home. */
function threatened(view: PlayerView, city: Pos & { capital?: boolean }): boolean {
  const range = city.capital ? CAPITAL_THREAT_RANGE : THREAT_RANGE;
  return view.enemies.some(
    (e) => e.visibleNow && UNIT_STATS[e.type].domain === 'land' && chebyshev(geo(view), city, e) <= range,
  );
}

/** Armies needed beside a held city before the assault: fewer when we have fewer, and later in a stalled game. */
function assaultSize(view: PlayerView, t: AiTuning): number {
  const cap = view.turn >= LATE_TURN ? t.lateAssaultArmies : t.assaultArmies;
  return Math.max(1, Math.min(cap, landArmies(view).length));
}

/**
 * Extra armies to mass before assaulting a held city when the city defence house rules are on: one for each hit it
 * still has to take beyond the first, and one for each land unit we can see inside (up to the +2 they can add). Never
 * more than the armies we have, so the wait ends.
 */
function extraForCityRules(view: PlayerView, city: { x: number; y: number; owner: PlayerId | null; damage: number }): number {
  let extra = 0;
  if (view.rules.cityStrength) extra += Math.max(0, CITY_STRENGTH_HITS - city.damage - 1);
  if (view.rules.garrisonsDefend) {
    const inside = view.enemies.filter((e) => e.visibleNow && e.owner === city.owner && e.x === city.x && e.y === city.y
      && UNIT_STATS[e.type].domain === 'land').length;
    extra += garrisonBonus(inside);
  }
  return Math.min(extra, Math.max(0, landArmies(view).length - 1));
}

/**
 * The foreign city this army marches on and the square beside it to head for: the nearest by walking distance,
 * but a city where our armies are already massing is preferred, and so is an enemy-held city near our own
 * (a city we lost, or one that threatens us).
 */
function armyTarget(view: PlayerView, u: Unit): { city: { id: number; x: number; y: number; owner: PlayerId | null }; sq: Pos } | null {
  const dist = reach(view, u);
  let best: { city: { id: number; x: number; y: number; owner: PlayerId | null }; sq: Pos; cost: number } | null = null;
  for (const c of view.knownCities) {
    if (!isFoe(view, c.owner)) continue;
    let sq: Pos | null = null;
    let d = Infinity;
    for (const n of neighbors(geo(view), c.x, c.y)) {
      const dn = dist.get(n.y * view.width + n.x);
      if (dn !== undefined && dn > 0 && dn < d) { d = dn; sq = n; }
    }
    if (!sq) continue;
    // A neutral city falls to one army, so it needs no massing: it is simply worth walking a little farther for. Held
    // cities draw armies to where others are already massing.
    let cost = c.owner === null
      ? d - NEUTRAL_PULL
      : d - 2 * (armiesNear(view, c, RALLY_RADIUS) - (chebyshev(geo(view), u, c) <= RALLY_RADIUS ? 1 : 0));
    if (c.owner !== null && view.knownCities.some((m) => m.owner !== null && !isFoe(view, m.owner) && chebyshev(geo(view), m, c) <= HOME_RANGE)) cost -= 4;
    if (c.capital) cost -= CAPITAL_PULL; // a prize: it builds faster, and holding it means more for whoever takes it
    if (best === null || cost < best.cost) best = { city: c, sq, cost };
  }
  return best;
}

/** A walk longer than this to the nearest foreign city (or a crowded one) makes an army look for a ship instead. */
const FAR_MARCH = 20;
/** This many armies already bound for one city are enough: the rest look elsewhere. */
const CROWD = 16;
/** At most this many armies wait in one port, and this many transports are wanted for those waiting. */
const PORT_QUEUE = 12;
const MAX_TRANSPORTS = 24;
/** Overseas war: from this many cities on, armies may be sent to wait for a ship. */
const OVERSEAS_FROM_CITIES = 4;
/** This many armies waiting for ships (or this many per city, when that is more) is a surplus: no more are built. */
const SURPLUS_ARMIES = 36;
const SURPLUS_PER_CITY = 6;

function armySurplus(view: PlayerView): boolean {
  return idleArmies(view) >= Math.max(SURPLUS_ARMIES, SURPLUS_PER_CITY * view.myCities.length);
}

/** Armies waiting for a ship in a city or on their way there, not counting `but`. */
const queueFor = (view: PlayerView, c: Pos, but: number): number => landArmies(view).filter((a) => a.id !== but
  && ((a.orders?.kind === 'pickup' && at(a, c)) || (a.orders?.kind === 'goto' && at(a.orders.target, c)))).length;

/**
 * The port with room for one more where an army with nothing else to do should wait for a ship: of the nearest few it
 * can walk to, the one with the least walk and sail to an enemy. Null when every port in reach is full.
 */
function waitingPort(view: PlayerView, u: Unit): City | null {
  const dist = reach(view, u);
  return view.myCities
    .map((c) => ({ c, d: dist.get(c.y * view.width + c.x) }))
    .filter((p): p is { c: City; d: number } => p.d !== undefined && queueFor(view, p.c, u.id) < PORT_QUEUE && cityOnSea(view, p.c))
    .sort((a, b) => a.d - b.d || a.c.id - b.c.id)
    .slice(0, 6)
    .map((p) => ({ c: p.c, cost: p.d + Math.min(seaDistance(view, p.c), NO_SEA_WAY) }))
    .sort((a, b) => a.cost - b.cost || a.c.id - b.c.id)[0]?.c ?? null;
}
/** What a port with no known sea way to an enemy counts as: worse than any that has one. */
const NO_SEA_WAY = 1000;

/** The other armies exploring, and how many may: the rest of the army has a war to fight. */
const explorers = (view: PlayerView, but: Unit): Unit[] =>
  landArmies(view).filter((a) => a.id !== but.id && a.orders?.kind === 'explore');
const exploreCap = (view: PlayerView): number => Math.max(4, Math.ceil(view.myCities.length / 4));

/** Sailing distance from a port to the nearest known foreign city (to the water beside it), or Infinity. */
function seaDistance(view: PlayerView, port: City): number {
  const dist = reach(view, { type: 'transport', x: port.x, y: port.y } as Unit);
  let best = Infinity;
  for (const c of view.knownCities) {
    if (c.owner === null || !isFoe(view, c.owner)) continue;
    for (const n of neighbors(geo(view), c.x, c.y)) {
      const d = dist.get(n.y * view.width + n.x);
      if (d !== undefined && d > 0 && d < best) best = d;
    }
  }
  return best;
}

/**
 * The port an army should go to and wait in for a ship, or null when it should march: the walk to the nearest foreign
 * city is long (or there is none, or plenty of armies are bound for it already), and from a port it can walk to, an
 * enemy player's city is nearer by sea.
 */
function embarkation(view: PlayerView, u: Unit, target: ReturnType<typeof armyTarget>, t: AiTuning): City | null {
  if (view.turn < t.fleetFromTurn || view.myCities.length < OVERSEAS_FROM_CITIES) return null;
  if (!view.knownCities.some((c) => c.owner !== null && isFoe(view, c.owner))) return null;
  const dist = reach(view, u);
  const march = target ? dist.get(target.sq.y * view.width + target.sq.x) ?? Infinity : Infinity;
  const crowded = target !== null && march > RALLY_RADIUS + 1 && landArmies(view).filter((a) => a.id !== u.id
    && chebyshev(geo(view), a.orders?.kind === 'goto' ? a.orders.target : a, target.city) <= RALLY_RADIUS).length >= CROWD;
  if (march <= FAR_MARCH && !crowded) return null;
  const limit = crowded ? Infinity : march;
  const ports = view.myCities
    .map((c) => ({ c, d: dist.get(c.y * view.width + c.x) }))
    .filter((p): p is { c: City; d: number } => p.d !== undefined && p.d <= limit && queueFor(view, p.c, u.id) < PORT_QUEUE && cityOnSea(view, p.c))
    .sort((a, b) => a.d - b.d || a.c.id - b.c.id)
    .slice(0, 4);
  for (const { c, d } of ports) {
    if (d + seaDistance(view, c) < limit) return c;
  }
  return null;
}

/** An enemy land unit seen lately close to one of the team's cities, and close enough to u to go after. */
const INVADER_REACH = 8;
function invaderNear(view: PlayerView, u: Unit): boolean {
  return view.enemies.some((e) => UNIT_STATS[e.type].domain === 'land' && e.turnSeen >= view.turn - HUNT_MEMORY
    && chebyshev(geo(view), u, e) <= INVADER_REACH
    && view.knownCities.some((c) => c.owner !== null && !isFoe(view, c.owner) && chebyshev(geo(view), c, e) <= HOME_RANGE));
}

function decideArmy(view: PlayerView, u: Unit, port: City | null, t: AiTuning): SessionCommand | null {
  // Just put ashore from a transport: step onto land beside it.
  if (u.carriedBy !== null) {
    const ship = view.myUnits.find((s) => s.id === u.carriedBy);
    const step = ship ? landingPlan(view, ship, [u.id])[0] : undefined;
    return step ? { type: 'move', unitId: u.id, dir: step.dir } : null;
  }
  // Enemy land units near our city: the last defenders stay (doing nothing, so they are looked at again next turn).
  const here = view.myCities.find((c) => at(c, u));
  if (here && threatened(view, here)) {
    const inside = landArmies(view).filter((a) => at(a, here)).map((a) => a.id).sort((a, b) => a - b);
    if (inside.indexOf(u.id) < t.garrison + (here.capital ? 1 : 0)) return null;
  }
  // A foreign city next door: attack it, a held one only once enough armies stand ready (a lone army has poor odds).
  const next = view.knownCities.find((c) => isFoe(view, c.owner) && chebyshev(geo(view), u, c) === 1);
  if (next) {
    if (next.owner !== null && armiesNear(view, next, RALLY_RADIUS) < assaultSize(view, t) + extraForCityRules(view, next)) return null;
    const dir = dirTo(view, u, next);
    if (dir !== null) return { type: 'move', unitId: u.id, dir };
  }
  // A visible enemy on land next door: attack it.
  const foe = view.enemies.find(
    (e) => e.visibleNow && chebyshev(geo(view), u, e) === 1 && view.terrain[e.y * view.width + e.x] === 'land',
  );
  if (foe) {
    const dir = dirTo(view, u, foe);
    if (dir !== null) return { type: 'move', unitId: u.id, dir };
  }
  // Hard: run down invaders near our cities or a teammate's.
  if (t.hunting && invaderNear(view, u)) return setOrders(u, { kind: 'hunt' });
  const mayExplore = !t.overseas || explorers(view, u).length < exploreCap(view);
  // Some armies keep uncovering the map, so the neutral cities behind the front are found and taken.
  if (mayExplore && u.id % EXPLORER_EVERY === 0 && findFrontier(pathMapFromView(view), u) !== null) return setOrders(u, { kind: 'explore' });
  const target = armyTarget(view, u);
  // A long walk (or none at all) with a shorter way by sea: wait in a port for a ship.
  if (t.overseas) {
    const ride = embarkation(view, u, target, t);
    if (ride) return at(u, ride) ? setOrders(u, { kind: 'pickup' }) : setOrders(u, { kind: 'goto', target: { x: ride.x, y: ride.y } });
  }
  // March on the nearest foreign city we can reach on foot.
  if (target) return setOrders(u, { kind: 'goto', target: target.sq });
  // Uncover more of the map. With nothing to march on and no ship to wait for, this is open to any number of armies.
  if (findFrontier(pathMapFromView(view), u) !== null) return setOrders(u, { kind: 'explore' });
  // Nothing to do: wait for a transport. With an overseas war, in a port with room (the one it stands in will do), so
  // that no single port collects every spare army.
  if (t.overseas) {
    if (here && cityOnSea(view, here) && queueFor(view, here, u.id) < PORT_QUEUE) return setOrders(u, { kind: 'pickup' });
    const ride = waitingPort(view, u);
    if (ride) return at(u, ride) ? setOrders(u, { kind: 'pickup' }) : setOrders(u, { kind: 'goto', target: { x: ride.x, y: ride.y } });
    if (here) return setOrders(u, { kind: 'pickup' });
  }
  // Otherwise (or with every port full, and the army in the field) in the port, or the nearest city.
  const home = (t.overseas ? null : port) ?? nearestOwnCity(view, u, false);
  if (home && !at(u, home)) {
    const go = goTo(view, u, home);
    if (go) return go;
  }
  return setOrders(u, { kind: 'pickup' });
}

/**
 * Armies left waiting for a ship go back to work once there is a city to take within an easy walk; those waiting
 * inland, where no ship can ever come, go exploring; and those beyond what one port should hold move on to a port with
 * room. Each city is looked at once a turn unless it yields an order.
 */
function wakeWaiting(view: PlayerView, memo: AiMemo): SessionCommand | null {
  for (const city of view.myCities) {
    if (memo.tries.has(`w${city.id}`) || threatened(view, city)) continue;
    const u = landArmies(view).find((a) => a.orders?.kind === 'pickup' && a.movesLeft > 0 && at(a, city)
      && (memo.tries.get(`u${a.id}`) ?? 0) < MAX_TRIES);
    if (u) {
      const target = armyTarget(view, u);
      const march = target ? reach(view, u).get(target.sq.y * view.width + target.sq.x) ?? Infinity : Infinity;
      if (target && march <= FAR_MARCH && !embarkation(view, u, target, memo.tuning)) {
        if (bump(memo, `u${u.id}`)) return setOrders(u, { kind: 'goto', target: target.sq });
      } else if (!cityOnSea(view, city) && findFrontier(pathMapFromView(view), u) !== null) {
        if (bump(memo, `u${u.id}`)) return setOrders(u, { kind: 'explore' });
      } else if (!cityOnSea(view, city) || queueFor(view, city, u.id) >= PORT_QUEUE) {
        const ride = waitingPort(view, u);
        if (ride && !at(ride, city) && bump(memo, `u${u.id}`)) return setOrders(u, { kind: 'goto', target: { x: ride.x, y: ride.y } });
      }
    }
    memo.tries.set(`w${city.id}`, 1);
  }
  return null;
}

/** How long a sighting of an enemy warship counts against a transport's route. */
const DANGER_MEMORY = 3;

/** A Hard transport with an enemy warship this near (as last seen) keeps no long order, so it looks again each turn. */
const WATCH_RADIUS = 8;
/** Enemy warships (and submarines) seen lately. */
const seaThreats = (view: PlayerView) => view.enemies.filter((e) => UNIT_STATS[e.type].domain === 'sea' && e.type !== 'transport' && e.turnSeen >= view.turn - DANGER_MEMORY);

/**
 * The square within this turn's moves that is farthest from the threats (a city of ours is safest of all), or null
 * when none is better than where the ship is.
 */
function retreatSquare(view: PlayerView, u: Unit): Pos | null {
  const threats = seaThreats(view);
  const w = view.width;
  const own = friendlyCitySquares(view);
  const taken = new Set(view.enemies.filter((e) => e.visibleNow).map((e) => e.y * w + e.x));
  // The nearest threat counts first; among equals, fewer threats that close is better.
  const safety = (p: Pos): number => {
    if (own.has(p.y * w + p.x)) return 100;
    const d = threats.map((e) => chebyshev(geo(view), p, e));
    const near = Math.min(...d);
    return near - d.filter((n) => n === near).length / (threats.length + 1);
  };
  let best: { p: Pos; s: number } | null = null;
  const seen = new Set([u.y * w + u.x]);
  let level: Pos[] = [u];
  for (let n = 0; n < u.movesLeft; n++) {
    const next: Pos[] = [];
    for (const from of level) {
      for (const p of neighbors(geo(view), from.x, from.y)) {
        const i = p.y * w + p.x;
        if (seen.has(i) || taken.has(i) || (view.terrain[i] !== 'water' && !own.has(i))) continue;
        seen.add(i);
        next.push(p);
        const s = safety(p);
        if (s > (best?.s ?? safety(u))) best = { p: { x: p.x, y: p.y }, s };
      }
    }
    level = next;
  }
  return best?.p ?? null;
}

/** Sea squares near enemy warships (and submarines) seen lately: a Hard transport will not sail into them. */
function dangerSquares(view: PlayerView): Set<number> {
  const out = new Set<number>();
  for (const e of seaThreats(view)) {
    // As far as that ship can come next turn and attack: a transport is too slow in the building to risk.
    const r = UNIT_STATS[e.type].move + 1;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const p = normalize(geo(view), e.x + dx, e.y + dy);
        if (p) out.add(p.y * view.width + p.x);
      }
    }
  }
  return out;
}

/**
 * The square two steps along the shortest sea path from `u` to `target` that keeps out of `danger` (or the target
 * itself when it is nearer), or null when there is no such path.
 */
function safeStep(view: PlayerView, u: Unit, target: Pos, danger: ReadonlySet<number>): Pos | null {
  const w = view.width;
  const own = new Set(view.myCities.map((c) => c.y * w + c.x));
  const start = u.y * w + u.x;
  const goal = target.y * w + target.x;
  if (start === goal) return null;
  const parent = new Map<number, number>([[start, -1]]);
  let level = [start];
  while (level.length > 0 && !parent.has(goal)) {
    const next: number[] = [];
    for (const i of level) {
      const x = i % w;
      const y = (i - x) / w;
      for (const n of neighbors(geo(view), x, y)) {
        const j = n.y * w + n.x;
        const terrain = view.terrain[j];
        if (parent.has(j) || terrain === null || danger.has(j)) continue;
        if (terrain !== 'water' && !own.has(j)) continue;
        parent.set(j, i);
        next.push(j);
      }
    }
    level = next;
  }
  if (!parent.has(goal)) return null;
  const path: number[] = [];
  for (let j = goal; j !== start; j = parent.get(j)!) path.push(j);
  path.reverse();
  const step = path[Math.min(path.length, 2) - 1];
  return { x: step % w, y: Math.floor(step / w) };
}

/**
 * Hard: the next leg toward the nearest foreign city that can be reached around the danger, as a Go-to command;
 * 'hold' when every approach is blocked, 'none' when nothing is known to be dangerous (so the usual way applies).
 */
function safeApproach(view: PlayerView, u: Unit): SessionCommand | 'hold' | 'none' {
  const danger = dangerSquares(view);
  if (danger.size === 0) return 'none';
  const dist = reach(view, u);
  const squares: { sq: Pos; d: number }[] = [];
  for (const c of view.knownCities) {
    if (!isFoe(view, c.owner)) continue;
    for (const n of neighbors(geo(view), c.x, c.y)) {
      const d = dist.get(n.y * view.width + n.x);
      if (d !== undefined && d > 0) squares.push({ sq: n, d });
    }
  }
  squares.sort((a, b) => a.d - b.d);
  // Already in danger: land only if that leaves a move to get out again afterwards, otherwise back away.
  if (danger.has(u.y * view.width + u.x)) {
    if (squares.length > 0 && squares[0].d < u.movesLeft) return setOrders(u, { kind: 'goto', target: squares[0].sq });
    const away = retreatSquare(view, u);
    return away ? setOrders(u, { kind: 'goto', target: away }) : 'hold';
  }
  for (const { sq } of squares.slice(0, 8)) {
    const step = safeStep(view, u, sq, danger);
    if (step) return setOrders(u, { kind: 'goto', target: step });
  }
  return squares.length > 0 ? 'hold' : 'none';
}
/** A queue of this many loads or more makes a port worth the longest detour (this many times farther). */
const FETCH_PULL = 5;
/** The port with armies waiting that this empty transport should fetch: reachable, not already served, nearest first. */
function fetchPort(view: PlayerView, u: Unit, t: AiTuning): City | null {
  const dist = reach(view, u);
  const need = view.turn >= LATE_TURN ? t.lateArmiesToSail : t.armiesToSail;
  const others = view.myUnits.filter((w) => w.type === 'transport' && w.id !== u.id && !view.myUnits.some((c) => c.carriedBy === w.id));
  const queue = (c: City) => cargoUsed(view.myUnits.filter((a) => isFoot(a.type) && a.carriedBy === null && a.orders?.kind === 'pickup' && at(a, c)));
  // Enough empty transports are there, or on the way, to take everyone waiting.
  const served = (c: City) => others.filter((w) => at(w, c) || (w.orders?.kind === 'goto' && at(w.orders.target, c))).length
    * UNIT_STATS.transport.capacity >= queue(c);
  return view.myCities
    .map((c) => ({ c, d: dist.get(c.y * view.width + c.x) }))
    .filter((p): p is { c: City; d: number } => p.d !== undefined && queue(p.c) >= need && !served(p.c))
    // A port that can fill the ship comes before a nearer one that cannot, and a long queue is worth a longer trip.
    .map((p) => ({ ...p, loads: queue(p.c) / UNIT_STATS.transport.capacity }))
    .sort((a, b) => Number(b.loads >= 1) - Number(a.loads >= 1)
      || a.d / Math.min(Math.max(a.loads, 1), FETCH_PULL) - b.d / Math.min(Math.max(b.loads, 1), FETCH_PULL) || a.c.id - b.c.id)[0]?.c ?? null;
}

function decideTransport(view: PlayerView, u: Unit, t: AiTuning): SessionCommand | null {
  const cargo = view.myUnits.filter((c) => c.carriedBy === u.id);
  const inCity = view.myCities.some((c) => at(c, u));
  if (inCity) {
    // Only those with a move left can board: ones that have just walked in are waited for until next turn.
    const waiting = cargoUsed(view.myUnits.filter((a) => isFoot(a.type) && a.carriedBy === null && at(a, u) && a.movesLeft > 0));
    const need = view.turn >= LATE_TURN ? t.lateArmiesToSail : t.armiesToSail;
    const ready = cargo.length === 0 && waiting >= need;
    if (!ready && t.overseas && cargo.length === 0 && waiting === 0) {
      const other = fetchPort(view, u, t);
      if (other && !at(other, u)) return goTo(view, u, other);
    }
    if (!ready || (t.escorts && !escortReady(view, u, t))) return null;
    if (t.avoidPatrols) {
      const safe = safeApproach(view, u);
      // No clear way out: it stays in port however many are waiting.
      if (safe === 'hold') return null;
      if (safe !== 'none') return safe;
    }
    // Make straight for an enemy when one is known to be reachable by sea.
    const war = t.overseas ? nearestApproach(view, u, true) : null;
    return war ? setOrders(u, { kind: 'goto', target: war }) : setOrders(u, { kind: 'explore' });
  }
  if (cargo.length > 0) {
    const nextToCity = view.knownCities.some((c) => isFoe(view, c.owner) && chebyshev(geo(view), u, c) <= 1);
    // Sleeping cargo next to a foreign city: wake it so the armies can step ashore.
    if (nextToCity && cargo.some((a) => a.orders !== null)) return { type: 'unload', transportId: u.id, unitIds: null };
    if (nextToCity) {
      // Wait for them to land. If none can now and a warship is close, get the rest away.
      if (!t.avoidPatrols || !dangerSquares(view).has(u.y * view.width + u.x)) return null;
      if (landingPlan(view, u, cargo.map((a) => a.id)).length > 0) return null;
      const away = retreatSquare(view, u);
      return away ? setOrders(u, { kind: 'goto', target: away }) : null;
    }
    if (t.avoidPatrols) {
      const safe = safeApproach(view, u);
      if (safe === 'hold') return null;
      if (safe !== 'none') return safe;
    }
    const approach = (t.overseas ? nearestApproach(view, u, true) : null) ?? nearestApproach(view, u);
    if (approach) return setOrders(u, { kind: 'goto', target: approach });
    if (findFrontier(pathMapFromView(view), u) !== null) return setOrders(u, { kind: 'explore' });
  }
  // Empty, or nowhere to go: return to a port.
  const home = (t.overseas ? fetchPort(view, u, t) : null) ?? nearestOwnCity(view, u, true);
  if (home && t.avoidPatrols) {
    const danger = dangerSquares(view);
    if (danger.has(u.y * view.width + u.x)) {
      const away = retreatSquare(view, u);
      return away ? setOrders(u, { kind: 'goto', target: away }) : null;
    }
    if (danger.size > 0) {
      const step = safeStep(view, u, home, danger);
      return step ? setOrders(u, { kind: 'goto', target: step }) : null;
    }
  }
  return home ? goTo(view, u, home) : null;
}

/**
 * Hard: an order carries a ship on at the start of the next turn before anything can be reconsidered, so a transport
 * with an enemy warship about drops what is left of it, and chooses afresh next turn. The command, or null.
 */
function transportAlert(view: PlayerView, memo: AiMemo): SessionCommand | null {
  const threats = seaThreats(view);
  if (threats.length === 0) return null;
  for (const u of view.myUnits) {
    if (u.type !== 'transport' || (u.orders?.kind !== 'goto' && u.orders?.kind !== 'explore') || u.ferry !== undefined) continue;
    if (memo.tries.has(`a${u.id}`) || !threats.some((e) => chebyshev(geo(view), u, e) <= WATCH_RADIUS)) continue;
    memo.tries.set(`a${u.id}`, 1);
    return { type: 'setOrders', unitId: u.id, orders: null };
  }
  return null;
}

/** Chance that our ship wins a fight against a ship of `type` (its damage is unknown, so assumed none). */
function winChance(view: PlayerView, u: Unit, type: UnitType, foeRank = 0): number {
  const a = UNIT_STATS[u.type];
  const d = UNIT_STATS[type];
  return combatWinChance(
    { attack: attackRating(view.rules, u, a.attack), shot: a.shot, hits: hitsOf(u), damage: u.damage },
    { defense: d.defense, shot: d.shot, hits: d.hits + (foeRank === 3 ? 1 : 0), damage: 0 },
  );
}

/** Enemy ships we know of (anything afloat that is not ours), most recently seen first. */
function enemyShips(view: PlayerView) {
  return view.enemies
    .filter((e) => UNIT_STATS[e.type].domain === 'sea')
    .sort((a, b) => b.turnSeen - a.turnSeen);
}

/** Enemy land units we know of that are not inside a city (a ship can only shell those on open ground), one per square. */
function shoreTargets(view: PlayerView) {
  const seen = new Set<number>();
  return view.enemies
    .filter((e) => UNIT_STATS[e.type].domain === 'land' && !view.knownCities.some((c) => at(c, e)))
    .sort((a, b) => b.turnSeen - a.turnSeen)
    .filter((e) => {
      const k = e.y * view.width + e.x;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

/** A ship will take at most this share of its hits, on average, from one shelling... */
const SHELL_MAX_COST = 0.15;
/** ...and will not shell once its health (after the expected damage) would fall to this share of its hits or less. */
const SHELL_MIN_HEALTH = 0.5;
/** An enemy warship within this many squares of the ship counts as a threat while it shells. */
const SHELL_THREAT = 4;

/**
 * Whether shelling this shore unit is worth it: the ship should win, and expect to come away nearly unhurt, so strong
 * defenders (Armor, Elite units) are left alone and a ship that is already hurt holds fire.
 */
function worthShelling(view: PlayerView, u: Unit, e: { type: UnitType; rank?: number; x: number; y: number }, t: AiTuning): boolean {
  // An enemy warship close by that we would not comfortably beat: do not get caught shelling the beach.
  if (enemyShips(view).some((s) => s.visibleNow && isWarship(s.type) && chebyshev(geo(view), u, s) <= SHELL_THREAT
    && winChance(view, u, s.type, s.rank ?? 0) < t.minShipWinChance)) return false;
  const ground = viewRelief(view, e.x, e.y);
  if (unitAttackChance(u, e.type, e.rank ?? 0, view.rules, ground) < t.minShipWinChance) return false;
  const hits = hitsOf(u);
  const cost = unitAttackDamage(u, e.type, e.rank ?? 0, view.rules, ground);
  return cost <= hits * SHELL_MAX_COST && u.damage + cost < hits * (1 - SHELL_MIN_HEALTH);
}

/** A friendly land unit this close to a city, or a Bomber or Fighter within air reach, can follow shelling with an attack. */
const FOLLOW_LAND = 6;
const FOLLOW_AIR = 10;

/**
 * Whether we or a teammate have something near enough to attack city once a ship has worn it down. Without one, shelling
 * it is wasted (the city heals), so ships turn to other work.
 */
function hasFollowUp(view: PlayerView, city: Pos): boolean {
  return [...view.myUnits, ...view.allyUnits].some((a) => {
    if (('carriedBy' in a) && a.carriedBy !== null) return false;
    const st = UNIT_STATS[a.type];
    const d = chebyshev(geo(view), a, city);
    if (st.domain === 'land') return st.attack > 0 && d <= FOLLOW_LAND;
    return st.domain === 'air' && st.attack > 0 && d <= FOLLOW_AIR;
  });
}

/** How long ago (in turns) an enemy sighting may be and still be worth sailing to. */
const HUNT_MEMORY = 2;
/** Farthest (in squares) a warship goes after a sighting. */
const HUNT_RANGE = 14;
/** A patrol runs out this far from where the ship starts it, at most. */
const PATROL_MIN = 4;
const PATROL_MAX = 8;

/** A water square a patrol can run out to, leaning toward the nearest enemy (or unowned) city; null if none. */
function patrolEnd(view: PlayerView, u: Unit): Pos | null {
  const dist = reach(view, u);
  const enemy = view.knownCities.filter((c) => c.owner !== null && isFoe(view, c.owner));
  const goals = enemy.length > 0 ? enemy : view.knownCities.filter((c) => isFoe(view, c.owner));
  let best: { sq: Pos; score: number } | null = null;
  for (const [i, d] of dist) {
    if (d < PATROL_MIN || d > PATROL_MAX) continue;
    const sq = { x: i % view.width, y: Math.floor(i / view.width) };
    if (view.myCities.some((c) => at(c, sq))) continue;
    const score = goals.length > 0 ? Math.min(...goals.map((g) => chebyshev(geo(view), sq, g))) : 0;
    if (best === null || score < best.score || (score === best.score && i < best.sq.y * view.width + best.sq.x)) {
      best = { sq, score };
    }
  }
  return best ? best.sq : null;
}

/** A warship counts as escorting a transport when it is within this many squares of it. */
const ESCORT_NEAR = 2;

/** Armies waiting beside a transport in a city, and how many it wants before it sails. */
function sailReady(view: PlayerView, tr: Unit, t: AiTuning): boolean {
  const waiting = cargoUsed(view.myUnits.filter((a) => isFoot(a.type) && a.carriedBy === null && at(a, tr)));
  const need = view.turn >= LATE_TURN ? t.lateArmiesToSail : t.armiesToSail;
  return !view.myUnits.some((c) => c.carriedBy === tr.id) && waiting >= need;
}

/** Transports that want an escort: loaded ones at sea, and ones in port whose armies are ready to sail. */
function escortWards(view: PlayerView, t: AiTuning): Unit[] {
  return view.myUnits.filter((tr) => {
    if ((tr.type !== 'transport' && tr.type !== 'carrier') || tr.carriedBy !== null) return false;
    if (view.myCities.some((c) => at(c, tr))) return tr.type === 'transport' && sailReady(view, tr, t);
    // An empty transport is worth guarding too once a warship is about.
    if (tr.type === 'transport' && seaThreats(view).some((e) => chebyshev(geo(view), tr, e) <= WATCH_RADIUS)) return true;
    return view.myUnits.some((c) => c.carriedBy === tr.id);
  });
}

/** With this much cargo waiting in its port (two loads), a transport no longer waits for an escort or a clear route. */
const BACKLOG = 2 * UNIT_STATS.transport.capacity;
const waitingCargo = (view: PlayerView, p: Pos): number =>
  cargoUsed(view.myUnits.filter((a) => isFoot(a.type) && a.carriedBy === null && at(a, p)));

/**
 * Whether a transport in port may sail: a healthy warship is beside it, or none is coming (none near enough to be sent
 * that can reach the port, and none being built close by), or too many are waiting for it to be held back.
 */
function escortReady(view: PlayerView, tr: Unit, t: AiTuning): boolean {
  const ships = view.myUnits.filter((w) => isWarship(w.type) && w.damage === 0 && w.carriedBy === null);
  if (ships.some((w) => chebyshev(geo(view), w, tr) <= ESCORT_NEAR)) return true;
  if (waitingCargo(view, tr) >= BACKLOG) return true;
  return !ships.some((w) => chebyshev(geo(view), w, tr) <= t.escortRange && reach(view, w).has(tr.y * view.width + tr.x))
    && !view.myCities.some((c) => isWarship(c.production) && chebyshev(geo(view), c, tr) <= t.escortRange);
}

/**
 * Hard: escort duty. A warship already beside a ward stays with it (null: leave its orders alone); a free one goes to
 * the nearest ward that has no warship near it: the square beside it at sea, or the port itself. 'none' means no duty.
 */
function escortOrders(view: PlayerView, u: Unit, t: AiTuning): SessionCommand | null | 'none' {
  const wards = escortWards(view, t);
  if (wards.some((tr) => chebyshev(geo(view), u, tr) <= ESCORT_NEAR)) return null;
  const others = view.myUnits.filter((w) => isWarship(w.type) && w.id !== u.id);
  const dist = reach(view, u);
  let goal: { sq: Pos; d: number } | null = null;
  for (const tr of wards) {
    if (chebyshev(geo(view), u, tr) > t.escortRange || others.some((w) => chebyshev(geo(view), w, tr) <= ESCORT_NEAR)) continue;
    const squares = view.myCities.some((c) => at(c, tr)) ? [{ x: tr.x, y: tr.y }] : neighbors(geo(view), tr.x, tr.y);
    for (const n of squares) {
      const d = dist.get(n.y * view.width + n.x);
      if (d !== undefined && d > 0 && (goal === null || d < goal.d)) goal = { sq: n, d };
    }
  }
  return goal ? setOrders(u, { kind: 'goto', target: goal.sq }) : 'none';
}
/** The oldest warships stay in home waters: one of a small fleet, two once it numbers five. */
const homeGuard = (fleet: number): number => (fleet >= 5 ? 2 : 1);
/** A ship this close to an enemy player's city is in enemy waters already. */
const ON_STATION = 6;
/** Ships this close together sail as one task force, and gather this close to the port. */
const FORCE_RADIUS = 8;
const RALLY_NEAR = 3;
/** Ships in enemy waters hunt enemy ships seen within this many turns. */
const HUNT_ORDER_MEMORY = 10;

/** Hard: enemy warships seen within this many turns, this near an enemy city or one of our transports, are hunted down. */
const CONTROL_MEMORY = 6;
const CONTROL_ZONE = 15;
/** The most ships a task force waits for, however many enemies it is to meet. */
const FORCE_MAX = 6;

/**
 * Sea control: the enemy warship in the way (near their coast or our transports) that this ship can get to soonest, as
 * the square beside it and the number of enemy ships thereabouts; null when none is known.
 */
function controlTarget(view: PlayerView, dist: Map<number, number>): { sq: Pos; foes: number } | null {
  const foeCities = view.knownCities.filter((c) => c.owner !== null && isFoe(view, c.owner));
  const lanes: Pos[] = [...foeCities, ...view.myUnits.filter((u) => u.type === 'transport')];
  const threats = view.enemies.filter((e) => UNIT_STATS[e.type].domain === 'sea' && e.type !== 'transport'
    && e.turnSeen >= view.turn - CONTROL_MEMORY && lanes.some((p) => chebyshev(geo(view), e, p) <= CONTROL_ZONE));
  let best: { sq: Pos; d: number; at: Pos } | null = null;
  for (const e of threats) {
    for (const n of neighbors(geo(view), e.x, e.y)) {
      const d = dist.get(n.y * view.width + n.x);
      if (d !== undefined && d > 0 && (best === null || d < best.d)) best = { sq: n, d, at: e };
    }
  }
  if (!best) return null;
  const at = best.at;
  return { sq: best.sq, foes: threats.filter((e) => chebyshev(geo(view), e, at) <= FORCE_RADIUS).length };
}

/**
 * Orders for a warship that is not needed at home: sail to the water by the nearest enemy player's city it can reach
 * (Hard gathers a task force by the port first), or go looking for one when none is known. 'none' means the ship keeps to its usual duties: it is home guard,
 * already in enemy waters (where Hard hunts), or no enemy coast can be reached. null: wait where it is.
 */
function sortieOrders(view: PlayerView, u: Unit, t: AiTuning): SessionCommand | null | 'none' {
  const fleet = view.myUnits.filter((w) => isFleet(w.type) && w.carriedBy === null).sort((a, b) => a.id - b.id);
  const guard = homeGuard(fleet.length);
  if (fleet.findIndex((w) => w.id === u.id) < guard) return 'none';
  const enemy = view.knownCities.filter((c) => c.owner !== null && isFoe(view, c.owner));
  const onStation = (w: Pos) => enemy.some((c) => chebyshev(geo(view), w, c) <= ON_STATION);
  const dist = reach(view, u);
  if (onStation(u)) {
    const prey = t.hunting && view.enemies.some((e) => UNIT_STATS[e.type].domain === 'sea' && e.turnSeen >= view.turn - HUNT_ORDER_MEMORY
      && neighbors(geo(view), e.x, e.y).some((n) => (dist.get(n.y * view.width + n.x) ?? 0) > 0));
    return prey && u.orders?.kind !== 'hunt' ? setOrders(u, { kind: 'hunt' }) : 'none';
  }
  // Hard clears the sea first: enemy warships in the way come before their coast.
  const control = t.hunting ? controlTarget(view, dist) : null;
  let goal: { sq: Pos; d: number } | null = control ? { sq: control.sq, d: 0 } : null;
  for (const [i, d] of control ? [] : dist) {
    if (d <= 0 || (goal !== null && d >= goal.d)) continue;
    const sq = { x: i % view.width, y: Math.floor(i / view.width) };
    if (view.terrain[i] === 'water' && enemy.some((c) => chebyshev(geo(view), sq, c) <= 2)) goal = { sq, d };
  }
  // No enemy coast found, or no known way to it: spare ships go and look.
  if (!goal) {
    if (findFrontier(pathMapFromView(view), u) === null) return 'none';
    return setOrders(u, { kind: t.hunting ? 'hunt' : 'explore' });
  }
  const together = fleet.slice(guard).filter((w) => w.damage === 0 && chebyshev(geo(view), u, w) <= FORCE_RADIUS).length;
  const port = portCity(view);
  // Enough to meet what is known to be there, as far as the fleet allows.
  const need = control ? Math.min(Math.max(t.taskForce, control.foes + 1), FORCE_MAX, fleet.length - guard) : t.taskForce;
  if (together < need && port && !onStation(port)) {
    // Gather by the port and wait there for company.
    if (chebyshev(geo(view), u, port) <= RALLY_NEAR) return u.orders?.kind === 'sentry' ? null : setOrders(u, { kind: 'sentry' });
    const home = nearestApproachTo(view, dist, port);
    if (home) return setOrders(u, { kind: 'goto', target: home });
  }
  return setOrders(u, { kind: 'goto', target: goal.sq });
}

/** The nearest reachable square beside p (at least a step away), or null. */
function nearestApproachTo(view: PlayerView, dist: Map<number, number>, p: Pos): Pos | null {
  return neighbors(geo(view), p.x, p.y)
    .map((n) => ({ n, d: dist.get(n.y * view.width + n.x) }))
    .filter((x): x is { n: Pos; d: number } => x.d !== undefined && x.d > 0)
    .sort((a, b) => a.d - b.d)[0]?.n ?? null;
}

function decideWarship(view: PlayerView, u: Unit, t: AiTuning): SessionCommand | null {
  const inCity = view.myCities.some((c) => at(c, u));
  const ships = enemyShips(view);

  // An enemy ship right beside us that we are likely to beat (or that is alone and easy): attack it.
  const adjacent = ships.find((e) => e.visibleNow && chebyshev(geo(view), u, e) === 1);
  if (adjacent && winChance(view, u, adjacent.type, adjacent.rank ?? 0) >= t.minShipWinChance) {
    const dir = dirTo(view, u, adjacent);
    if (dir !== null) return { type: 'move', unitId: u.id, dir };
  }

  // A bombarding ship beside enemy land units on the shore shells the one it is likeliest to beat (a bigger stack first).
  if (UNIT_STATS[u.type].bombard && u.movesLeft > 0) {
    const shore = shoreTargets(view).filter((e) => e.visibleNow && chebyshev(geo(view), u, e) === 1)
      .filter((e) => worthShelling(view, u, e, t))
      .map((e) => ({ e, p: unitAttackChance(u, e.type, e.rank ?? 0, view.rules, viewRelief(view, e.x, e.y)) }))
      .sort((a, b) => b.p - a.p)[0];
    const dir = shore ? dirTo(view, u, shore.e) : null;
    if (dir !== null) return { type: 'move', unitId: u.id, dir };
  }

  // City strength rule: a healthy bombarding ship beside an enemy player's city fires on it while that can still wear it down.
  if (view.rules.cityStrength && UNIT_STATS[u.type].bombard && u.damage === 0 && u.movesLeft > 0) {
    const city = view.knownCities.find((c) => c.owner !== null && isFoe(view, c.owner)
      && chebyshev(geo(view), u, c) === 1 && c.damage < CITY_STRENGTH_HITS - 1 && hasFollowUp(view, c));
    if (city && cityBombardChance(view, u, city.damage, 0) >= t.minShipWinChance) {
      const dir = dirTo(view, u, city);
      if (dir !== null) return { type: 'move', unitId: u.id, dir };
    }
  }

  // Hurt: repair in port (sleeping until it is fit again), going there first when it is at sea.
  if (u.damage > 0) {
    if (inCity) return setOrders(u, { kind: 'repair' });
    const home = nearestOwnCity(view, u, true);
    return home && goTo(view, u, home) ? { type: 'goHome', unitId: u.id, repair: true } : null;
  }

  // Hard: stay with (or go to) a loaded transport at sea.
  if (t.escorts && u.type !== 'submarine') {
    const duty = escortOrders(view, u, t);
    if (duty !== 'none') return duty;
  }

  // A ship was seen lately within reach: sail to the square beside it.
  const dist = reach(view, u);
  let target: { sq: Pos; d: number } | null = null;
  for (const e of ships) {
    if (e.turnSeen < view.turn - HUNT_MEMORY) continue;
    for (const n of neighbors(geo(view), e.x, e.y)) {
      const d = dist.get(n.y * view.width + n.x);
      if (d !== undefined && d > 0 && d <= HUNT_RANGE && (target === null || d < target.d)) target = { sq: n, d };
    }
  }
  if (target) return setOrders(u, { kind: 'goto', target: target.sq });

  // A bombarding ship sails to the water beside enemy land units seen on the shore lately, if it should win.
  if (UNIT_STATS[u.type].bombard) {
    let shoreGoal: { sq: Pos; d: number } | null = null;
    for (const e of shoreTargets(view)) {
      if (e.turnSeen < view.turn - HUNT_MEMORY) continue;
      if (!worthShelling(view, u, e, t)) continue;
      for (const n of neighbors(geo(view), e.x, e.y)) {
        const d = dist.get(n.y * view.width + n.x);
        if (d !== undefined && d > 0 && d <= HUNT_RANGE && (shoreGoal === null || d < shoreGoal.d)) shoreGoal = { sq: n, d };
      }
    }
    if (shoreGoal) return setOrders(u, { kind: 'goto', target: shoreGoal.sq });
  }

  // City strength rule: a bombarding ship with nothing else to do sails to the square beside the nearest enemy city it can still wear down.
  if (view.rules.cityStrength && UNIT_STATS[u.type].bombard) {
    let goal: { sq: Pos; d: number } | null = null;
    for (const c of view.knownCities) {
      if (c.owner === null || !isFoe(view, c.owner) || c.damage >= CITY_STRENGTH_HITS - 1 || !hasFollowUp(view, c)) continue;
      for (const n of neighbors(geo(view), c.x, c.y)) {
        const d = dist.get(n.y * view.width + n.x);
        if (d !== undefined && d > 0 && d <= HUNT_RANGE * 2 && (goal === null || d < goal.d)) goal = { sq: n, d };
      }
    }
    if (goal) return setOrders(u, { kind: 'goto', target: goal.sq });
  }

  // Spare ships carry the war to the enemy's coast.
  if (t.overseas) {
    const sortie = sortieOrders(view, u, t);
    if (sortie !== 'none') return sortie;
  }

  // Otherwise keep watch: patrol out to sea toward the enemy and back.
  const end = patrolEnd(view, u);
  if (end) return setOrders(u, { kind: 'patrol', a: { x: u.x, y: u.y }, b: end, toB: true });
  return null;
}

/**
 * Hard: a scouting fighter flies out, one step at a time (a Go-to may only name explored squares), toward the
 * unexplored square farthest from our cities that it still has the fuel to get home from, and goes home when there is
 * none it can reach or its fuel is getting low.
 */
function decideScout(view: PlayerView, u: Unit): SessionCommand | null {
  const fuel = u.fuel ?? 0;
  const w = view.width;
  const inCity = view.myCities.some((c) => at(c, u));
  const homeDist = (p: Pos) => Math.min(999, ...view.myCities.map((c) => chebyshev(geo(view), p, c)));
  if (!inCity && fuel <= homeDist(u) + 2) return view.myCities.length > 0 ? { type: 'goHome', unitId: u.id } : null;

  let best: { sq: Pos; far: number; d: number } | null = null;
  for (let i = 0; i < view.terrain.length; i++) {
    if (view.terrain[i] !== null) continue;
    const sq = { x: i % w, y: Math.floor(i / w) };
    const d = chebyshev(geo(view), u, sq);
    const far = homeDist(sq);
    if (d < 2 || d + far + 2 > fuel) continue;
    if (best === null || far > best.far || (far === best.far && d < best.d)) best = { sq, far, d };
  }
  if (best) {
    // The neighbouring square nearest the target that holds no visible enemy and no foreign city.
    const blocked = (n: Pos) => view.enemies.some((e) => e.visibleNow && at(e, n))
      || view.knownCities.some((c) => isFoe(view, c.owner) && at(c, n));
    let step: Pos | null = null;
    for (const n of neighbors(geo(view), u.x, u.y)) {
      if (blocked(n)) continue;
      if (step === null || chebyshev(geo(view), n, best.sq) < chebyshev(geo(view), step, best.sq)) step = n;
    }
    const dir = step ? dirTo(view, u, step) : null;
    if (dir !== null) return { type: 'move', unitId: u.id, dir };
  }
  if (inCity) return null;
  return view.myCities.length > 0 ? { type: 'goHome', unitId: u.id } : null;
}
/** The scouting fighter is the oldest free one; the others wait in port for the carrier. */
function isScout(view: PlayerView, u: Unit): boolean {
  return !view.myUnits.some((f) => f.type === 'fighter' && f.carriedBy === null && f.id < u.id);
}

/**
 * Hard: the carrier waits in port until its fighters are there (it takes them when it sails), repairs when hurt, and
 * otherwise patrols out toward the enemy and back like the other ships.
 */
function decideCarrier(view: PlayerView, u: Unit): SessionCommand | null {
  const inCity = view.myCities.some((c) => at(c, u));
  if (u.damage > 0) {
    if (inCity) return setOrders(u, { kind: 'repair' });
    const home = nearestOwnCity(view, u, true);
    return home && goTo(view, u, home) ? { type: 'goHome', unitId: u.id, repair: true } : null;
  }
  if (inCity) {
    const air = view.myUnits.filter((f) => f.type === 'fighter' && (f.carriedBy === u.id || (f.carriedBy === null && at(f, u)))).length;
    if (air < CARRIER_AIR) return null;
  }
  const end = patrolEnd(view, u);
  return end ? setOrders(u, { kind: 'patrol', a: { x: u.x, y: u.y }, b: end, toB: true }) : null;
}

/**
 * Hard: a fighter aboard a carrier at sea patrols out to the explored square (within range) nearest a known foreign
 * city, with its path tied to the carrier; a second fighter takes a different direction from the first.
 */
function decideCarrierFighter(view: PlayerView, u: Unit): SessionCommand | null {
  const carrier = view.myUnits.find((c) => c.id === u.carriedBy);
  if (!carrier || view.myCities.some((c) => at(c, carrier))) return null;
  const takenEnds = view.myUnits.flatMap((f) => {
    const o = f.id !== u.id && f.type === 'fighter' ? f.orders : null;
    return o?.kind === 'patrol' ? [o.carrier?.end === 'a' ? o.b : o.a] : [];
  });
  const goals = view.knownCities.filter((c) => isFoe(view, c.owner));
  const w = view.width;
  let best: { sq: Pos; score: number } | null = null;
  for (let i = 0; i < view.terrain.length; i++) {
    if (view.terrain[i] === null) continue;
    const sq = { x: i % w, y: Math.floor(i / w) };
    const d = chebyshev(geo(view), carrier, sq);
    if (d < 3 || d > CARRIER_PATROL_RANGE) continue;
    if (takenEnds.some((e) => chebyshev(geo(view), e, sq) <= 2)) continue;
    const score = goals.length > 0 ? Math.min(...goals.map((g) => chebyshev(geo(view), g, sq))) : -d;
    if (best === null || score < best.score) best = { sq, score };
  }
  return best ? setOrders(u, { kind: 'patrol', a: { x: carrier.x, y: carrier.y }, b: best.sq, toB: true }) : null;
}
/** Squares where a Bomber lands and refuels: the cities, and the Airbases that have room. */
function refuelPoints(view: PlayerView): Pos[] {
  const bases = view.myUnits.filter(
    (b) => b.type === 'airbase' && cargoUsed(view.myUnits.filter((c) => c.carriedBy === b.id)) < UNIT_STATS.airbase.capacity,
  );
  return [...view.myCities, ...bases];
}

/** A Bomber flies out only if it can reach the city and still get home with this many squares of fuel to spare. */
const SORTIE_MARGIN = 3;
/** ...and only against a city it beats at least this often (a lost bombing costs the Bomber). */
const MIN_BOMB_CHANCE = 0.45;

/**
 * Hard (Advanced units rule): a Bomber that is whole and has fuel flies to the square beside the nearest known foreign
 * city it can reach and still get home from, bombs it once, then goes back to refuel (and to repair when hurt).
 */
function decideBomber(view: PlayerView, u: Unit, memo: AiMemo): SessionCommand | null {
  const fuel = u.fuel ?? 0;
  const points = refuelPoints(view);
  const dist = (a: Pos, b: Pos) => chebyshev(geo(view), a, b);
  const homeDist = (p: Pos) => Math.min(999, ...points.map((c) => dist(p, c)));
  const here = points.some((c) => at(c, u));
  const goBack = (): SessionCommand | null => {
    if (here) return null;
    const home = [...points].sort((a, b) => dist(u, a) - dist(u, b))[0];
    if (!home) return null;
    return view.myCities.some((c) => at(c, home)) ? { type: 'goHome', unitId: u.id } : goTo(view, u, { x: home.x, y: home.y });
  };
  if (u.damage > 0) {
    if (view.myCities.some((c) => at(c, u))) return setOrders(u, { kind: 'repair' });
    return view.myCities.length > 0 ? { type: 'goHome', unitId: u.id, repair: true } : null;
  }
  if (!here && fuel <= homeDist(u) + 2) return goBack();

  const target = view.knownCities
    .filter((c) => c.owner !== null && isFoe(view, c.owner) && dist(u, c) + homeDist(c) + SORTIE_MARGIN <= fuel)
    .sort((a, b) => dist(u, a) - dist(u, b) || a.id - b.id)
    .find((c) => cityBombChance(view, u, visibleGarrison(view, c, c.owner)) >= MIN_BOMB_CHANCE);
  if (!target) return goBack();

  if (dist(u, target) === 1) {
    const key = `bomb${u.id}`;
    if ((memo.tries.get(key) ?? 0) > 0) return goBack();
    const dir = dirTo(view, u, target);
    if (dir === null) return goBack();
    memo.tries.set(key, 1);
    return { type: 'move', unitId: u.id, dir };
  }
  // Fly to the free square beside the city that is nearest the Bomber.
  const spot = neighbors(geo(view), target.x, target.y)
    .filter((n) => view.terrain[n.y * view.width + n.x] !== null
      && !view.enemies.some((e) => e.visibleNow && at(e, n))
      && !view.knownCities.some((c) => at(c, n) && isFoe(view, c.owner)))
    .sort((a, b) => dist(u, a) - dist(u, b))[0];
  return (spot ? goTo(view, u, spot) : null) ?? goBack();
}

/** Hard (Advanced units rule): there is a Bomber, the army is big enough to spare one soldier, and Airbases are few. */
const AIRBASE_FROM_TURN = 30;
function wantsAirbase(view: PlayerView): boolean {
  if (view.turn < AIRBASE_FROM_TURN || !view.myUnits.some((u) => u.type === 'bomber')) return false;
  const soldiers = view.myUnits.filter((u) => u.type === 'army' || u.type === 'armor').length;
  const bases = view.myUnits.filter((u) => u.type === 'airbase').length;
  return soldiers >= 4 && bases < Math.min(2, 1 + Math.floor(view.myCities.length / 12));
}

/** An Airbase must stand at least this far from every own city: remote ground, where it opens up new reach. */
const BASE_FROM_OWN = 6;
/** ...and at least this far from any foreign city, so the enemy's garrison cannot simply walk over and take it. */
const BASE_FROM_FOE = 5;
/** A Bomber flying out from a base can hit a city this close (range 24, out and back, with the sortie margin). */
const BASE_REACH = 10;
/** ...and bases keep this far apart. */
const BASE_APART = 8;
/** The soldier walks at most this many squares to the spot. */
const BASE_WALK = 16;

/**
 * How many foreign cities an Airbase on `sq` would newly bring within a Bomber's reach: those within BASE_REACH of it that
 * no own city or Airbase already covers. 0 when the square is no good (not open land, too near a city of either side or
 * another base), so a base is only ever built far out where it extends the Bombers' reach, never beside a city.
 */
function airbaseValue(view: PlayerView, sq: Pos): number {
  if (view.terrain[sq.y * view.width + sq.x] !== 'land') return 0;
  const d = (a: Pos, b: Pos) => chebyshev(geo(view), a, b);
  if (view.myCities.some((c) => d(sq, c) < BASE_FROM_OWN)) return 0;
  const foes = view.knownCities.filter((c) => isFoe(view, c.owner));
  if (foes.some((c) => d(sq, c) < BASE_FROM_FOE)) return 0;
  const bases = view.myUnits.filter((b) => b.type === 'airbase');
  if (bases.some((b) => d(sq, b) < BASE_APART)) return 0;
  if (view.allyUnits.some((b) => b.type === 'airbase' && d(sq, b) === 0)) return 0; // one Airbase to a square
  const covered = (c: Pos) => view.myCities.some((m) => d(c, m) <= BASE_REACH) || bases.some((b) => d(c, b) <= BASE_REACH);
  return foes.filter((c) => d(sq, c) <= BASE_REACH && !covered(c)).length;
}

/**
 * An idle soldier on a good square turns itself into an Airbase; otherwise the oldest idle soldier waiting in a city
 * walks to the reachable square that brings the most uncovered enemy cities into Bomber range (the nearest one on ties).
 */
function airbaseOrders(view: PlayerView, u: Unit): SessionCommand | null {
  if (!wantsAirbase(view) || u.carriedBy !== null) return null;
  if (airbaseValue(view, u) > 0) return { type: 'buildAirbase', unitId: u.id };
  const inCity = view.myCities.some((c) => at(c, u));
  const oldest = view.myUnits
    .filter((s) => (s.type === 'army' || s.type === 'armor') && s.carriedBy === null && s.orders === null && view.myCities.some((c) => at(c, s)))
    .sort((a, b) => a.id - b.id)[0];
  if (!inCity || oldest?.id !== u.id) return null;
  if (!view.knownCities.some((c) => isFoe(view, c.owner))) return null;
  const walk = reach(view, u);
  let best: { sq: Pos; value: number; steps: number } | null = null;
  for (const [i, steps] of walk) {
    if (steps < 2 || steps > BASE_WALK) continue;
    const sq = { x: i % view.width, y: Math.floor(i / view.width) };
    const value = airbaseValue(view, sq);
    if (value === 0) continue;
    if (best === null || value > best.value || (value === best.value && steps < best.steps)) best = { sq, value, steps };
  }
  return best ? goTo(view, u, best.sq) : null;
}
function decide(view: PlayerView, u: Unit, port: City | null, t: AiTuning, memo: AiMemo): SessionCommand | null {
  switch (u.type) {
    case 'army':
    case 'armor': {
      if (t.airbases && view.rules.advancedUnits) {
        const base = airbaseOrders(view, u);
        if (base) return base;
      }
      return decideArmy(view, u, port, t);
    }
    case 'bomber': return t.bombers && view.rules.advancedUnits ? decideBomber(view, u, memo) : null;
    case 'transport': return decideTransport(view, u, t);
    case 'destroyer':
    case 'cruiser':
    case 'battleship': return decideWarship(view, u, t);
    case 'fighter':
      if (u.carriedBy !== null) return t.carriers ? decideCarrierFighter(view, u) : null;
      return t.scouts && isScout(view, u) ? decideScout(view, u) : null;
    case 'carrier': return t.carriers ? decideCarrier(view, u) : null;
    case 'submarine': return decideWarship(view, u, t);
    default: return null; // carriers are not built yet
  }
}

/**
 * A transport that has reached a foreign city wakes its sleeping armies, even with no moves of its own left (when it
 * is no longer looked at itself): left aboard until next turn they would be sunk with it.
 */
function wakeArrived(view: PlayerView, memo: AiMemo): SessionCommand | null {
  for (const t of view.myUnits) {
    if (t.type !== 'transport' || t.ferry !== undefined || memo.tries.has(`l${t.id}`)) continue;
    if (!view.myUnits.some((c) => c.carriedBy === t.id && c.orders !== null && c.movesLeft > 0)) continue;
    if (!view.knownCities.some((c) => isFoe(view, c.owner) && chebyshev(geo(view), t, c) <= 1)) continue;
    memo.tries.set(`l${t.id}`, 1);
    return { type: 'unload', transportId: t.id, unitIds: null };
  }
  return null;
}

/** The next command for the player `view` belongs to, or null when its turn is done. */
export function nextAction(view: PlayerView, memo: AiMemo): SessionCommand | null {
  if (view.over) return null;
  const port = portCity(view);

  for (const city of view.myCities) {
    const want = wantedProduction(view, city, port, memo.tuning);
    // Never abandon a build that is well along; switch only early in one.
    const switchable = city.production === null || (city.production !== want && city.progress <= 2);
    if (switchable && city.production !== want && bump(memo, `c${city.id}`)) {
      return { type: 'setProduction', cityId: city.id, unitType: want };
    }
  }

  if (memo.tuning.overseas) {
    const wake = wakeArrived(view, memo);
    if (wake) return wake;
  }

  const ready = view.myUnits
    .filter((u) => u.movesLeft > 0 && u.orders === null)
    .sort((a, b) => a.id - b.id);
  for (const u of ready) {
    if ((memo.tries.get(`u${u.id}`) ?? 0) >= MAX_TRIES) continue;
    if (leftIdle(u.id, view.turn, memo.tuning.idlePercent)) continue; // not this turn (Easy)
    const cmd = decide(view, u, port, memo.tuning, memo);
    if (cmd && bump(memo, `u${u.id}`)) return cmd;
  }

  if (memo.tuning.overseas) {
    // Explorers beyond the cap are given something better to do.
    const exploring = view.myUnits.filter((u) => isFoot(u.type) && u.carriedBy === null && u.orders?.kind === 'explore').sort((a, b) => a.id - b.id);
    for (const u of exploring.slice(exploreCap(view))) {
      if (u.movesLeft <= 0 || (memo.tries.get(`u${u.id}`) ?? 0) >= MAX_TRIES) continue;
      const cmd = decideArmy(view, u, port, memo.tuning);
      if (cmd && !(cmd.type === 'setOrders' && cmd.orders?.kind === 'explore') && bump(memo, `u${u.id}`)) return cmd;
    }
    const wake = wakeWaiting(view, memo);
    if (wake) return wake;
    // Warships keeping watch are sent to sea war once they can be spared. A patrol has used up the ship's moves before
    // the computer gets to think, so those without moves are looked at too (once a turn); new orders start next turn.
    const watching = view.myUnits
      .filter((u) => isFleet(u.type) && u.damage === 0 && u.carriedBy === null
        && (u.orders?.kind === 'patrol' || u.orders?.kind === 'sentry'))
      .sort((a, b) => a.id - b.id);
    for (const u of watching) {
      if (memo.tries.has(`s${u.id}`) || (memo.tries.get(`u${u.id}`) ?? 0) >= MAX_TRIES) continue;
      memo.tries.set(`s${u.id}`, 1);
      if (memo.tuning.escorts && isWarship(u.type) && escortOrders(view, u, memo.tuning) !== 'none') continue; // escort duty comes first
      const cmd = sortieOrders(view, u, memo.tuning);
      if (cmd !== 'none' && cmd !== null && bump(memo, `u${u.id}`)) return cmd;
    }
  }

  // Hard: warships on patrol (or idling on sentry) are pulled onto escort duty when a loaded transport is at sea.
  if (memo.tuning.escorts) {
    const busy = view.myUnits
      .filter((u) => isWarship(u.type) && u.damage === 0 && u.carriedBy === null
        && (u.orders?.kind === 'patrol' || u.orders?.kind === 'sentry' || u.orders?.kind === 'explore' || u.orders?.kind === 'hunt'))
      .sort((a, b) => a.id - b.id);
    for (const u of busy) {
      if (memo.tries.has(`e${u.id}`) || (memo.tries.get(`u${u.id}`) ?? 0) >= MAX_TRIES) continue;
      memo.tries.set(`e${u.id}`, 1);
      const duty = escortOrders(view, u, memo.tuning);
      if (duty === null && u.orders?.kind === 'patrol' && bump(memo, `u${u.id}`)) return setOrders(u, { kind: 'sentry' });
      if (duty !== null && duty !== 'none' && bump(memo, `u${u.id}`)) return duty;
    }
  }
  // Hard: last of all, transports with a warship about let go of their long orders.
  if (memo.tuning.avoidPatrols) return transportAlert(view, memo);
  return null;
}
