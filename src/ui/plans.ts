import {
  CITY_COMBAT, CITY_STRENGTH_HITS, DIRS, armorBlockedBy, isVehicle, movesLikeArmor, attackRating, STRIKE_CHANCE, isStrikeTarget, fightRatings, garrisonBonus, hitsOf, UNIT_STATS, chebyshev, combatExpectedDamage, combatWinChance, findPath, normalize, pathMapFromView,
  type Dir, type MapLike, type PlayerId, type PlayerView, type Pos, type Relief, type Unit, type UnitType,
} from '../engine';
import { stackCountOf, stackLimitOf } from '../engine/query';

/** The known ground on a square, 'clear' when the map has no terrain or the square is unexplored. */
export function viewRelief(view: PlayerView, x: number, y: number): Relief {
  return view.relief?.[y * view.width + x] ?? 'clear';
}

/**
 * Whether an aircraft of yours is out in the open on a square that another unit also holds (it flew over it and stopped).
 * The engine refuses End Turn while that is so, so the player has to move it on first.
 */
export function sharesSquare(view: PlayerView, u: Unit): boolean {
  if (UNIT_STATS[u.type].domain !== 'air' || u.carriedBy !== null) return false;
  if (view.myCities.some((c) => c.x === u.x && c.y === u.y)) return false;
  if (view.knownCities.some((c) => c.x === u.x && c.y === u.y)) return false;
  return view.myUnits.some((o) => o.id !== u.id && o.carriedBy === null && o.x === u.x && o.y === u.y)
    || view.allyUnits.some((o) => o.x === u.x && o.y === u.y);
}

/** Geometry only: normalize and chebyshev never read terrain. */
const geo = (v: PlayerView): MapLike => v as unknown as MapLike;
const DIR_IDS: Dir[] = [0, 1, 2, 3, 4, 5, 6, 7];

/**
 * Where each army aboard `transport` would land: armies in id order, each on the first direction (N, NE, ...)
 * with a free explored land square or an own city. Armies with no such square are left out.
 */
export function landingPlan(
  view: PlayerView, transport: Unit, armyIds: readonly number[], only?: Dir,
): { unitId: number; dir: Dir }[] {
  const wanted = new Set(armyIds);
  const armies = view.myUnits
    .filter((u) => UNIT_STATS[u.type].domain === 'land' && u.carriedBy === transport.id && u.movesLeft > 0 && wanted.has(u.id))
    .sort((a, b) => a.id - b.id);
  // From an Air Transport in flight only troops get out: vehicles need a city or an Airbase.
  const inFlight = transport.type === 'airCargo' && transport.carriedBy === null;
  const taken = new Set<number>();
  // Stacking rule: armies pile onto one square (up to the land limit, counting what is already there) before the next is used.
  const stacking = view.rules.stacking;
  const planned = new Map<number, number>();
  const plan: { unitId: number; dir: Dir }[] = [];
  for (const army of armies) {
    for (const dir of only === undefined ? DIR_IDS : [only]) {
      const [dx, dy] = DIRS[dir];
      const p = normalize(geo(view), transport.x + dx, transport.y + dy);
      if (!p) continue;
      const i = p.y * view.width + p.x;
      const ownCity = view.myCities.some((c) => c.x === p.x && c.y === p.y);
      if (!ownCity) {
        if (view.terrain[i] !== 'land') continue;
        if (inFlight && isVehicle(army.type)) continue;
        if (movesLikeArmor(army.type) && view.rules.advancedUnits && armorBlockedBy(viewRelief(view, p.x, p.y))) continue;
        if (view.enemies.some((e) => e.turnSeen === view.turn && e.x === p.x && e.y === p.y)) continue;
        if (stacking) {
          const mine = view.myUnits.filter((u) => u.carriedBy === null && u.x === p.x && u.y === p.y);
          const allies = view.allyUnits.filter((u) => u.x === p.x && u.y === p.y);
          const there = stackCountOf([...mine, ...allies]);
          if ([...mine, ...allies].some((u) => UNIT_STATS[u.type].domain === 'air')) continue;
          if (there + (planned.get(i) ?? 0) >= stackLimitOf('land')) continue;
          planned.set(i, (planned.get(i) ?? 0) + 1);
        } else {
          if (taken.has(i)) continue;
          if (view.myUnits.some((u) => u.carriedBy === null && u.x === p.x && u.y === p.y)) continue;
          taken.add(i);
        }
      }
      plan.push({ unitId: army.id, dir });
      break;
    }
  }
  return plan;
}

/** The directions an army aboard `transport` could be put ashore in right now (what landingPlan would accept for one army). */
export function landingDirs(view: PlayerView, transport: Unit, armyId: number): Dir[] {
  return DIR_IDS.filter((d) => landingPlan(view, transport, [armyId], d).length > 0);
}

/**
 * The armies (and other land units with moves left) aboard `transport` that could step ashore on the adjacent square `p`,
 * or none when that square is not known open land (a city, an unexplored square, a unit of yours or a seen enemy on it).
 */
export function landersFor(view: PlayerView, transport: Unit, p: Pos): Unit[] {
  if (UNIT_STATS[transport.type].domain !== 'sea') return [];
  if (view.terrain[p.y * view.width + p.x] !== 'land') return [];
  if (view.knownCities.some((c) => c.x === p.x && c.y === p.y)) return [];
  if (view.myUnits.some((u) => u.carriedBy === null && u.x === p.x && u.y === p.y)) return [];
  if (view.allyUnits.some((u) => u.x === p.x && u.y === p.y)) return [];
  if (view.enemies.some((e) => e.turnSeen === view.turn && e.x === p.x && e.y === p.y)) return [];
  return view.myUnits
    .filter((u) => u.carriedBy === transport.id && UNIT_STATS[u.type].domain === 'land' && u.movesLeft > 0)
    .sort((a, b) => a.id - b.id);
}

/** The square next to `city` that `u` reaches soonest (ties: earlier direction); null if adjacent or unreachable. */
export function approachSquare(view: PlayerView, u: Unit, city: Pos): Pos | null {
  if (chebyshev(geo(view), u, city) <= 1) return null;
  const map = pathMapFromView(view);
  let best: Pos | null = null;
  let bestLen = Infinity;
  for (const dir of DIR_IDS) {
    const [dx, dy] = DIRS[dir];
    const sq = normalize(geo(view), city.x + dx, city.y + dy);
    if (!sq) continue;
    const path = findPath(map, u, sq);
    if (path !== null && path.length < bestLen) {
      best = sq;
      bestLen = path.length;
    }
  }
  return best;
}

/** Land units of `owner` that you can see in the city square at `at` (the garrison that would add to its defence). */
export function visibleGarrison(view: PlayerView, at: Pos, owner: PlayerId | null): number {
  if (owner === null) return 0;
  const land = (t: UnitType) => UNIT_STATS[t].domain === 'land';
  if (owner === view.me) return view.myUnits.filter((m) => m.x === at.x && m.y === at.y && land(m.type)).length;
  return view.enemies.filter((e) => e.visibleNow && e.owner === owner && e.x === at.x && e.y === at.y && land(e.type)).length;
}

/** Chance that `u` takes a city in one assault, from the unit's own current damage. */
export function cityAttackChance(view: PlayerView, u: Unit, cityOwner: PlayerId | null, cityDamage = 0, garrison = 0): number {
  const st = UNIT_STATS[u.type];
  const defense = (view.rules.easierNeutralCities && cityOwner === null ? 1 : CITY_COMBAT.defense)
    + (view.rules.garrisonsDefend && cityOwner !== null ? garrisonBonus(garrison) : 0);
  const strength = view.rules.cityStrength && cityOwner !== null;
  return combatWinChance(
    { attack: attackRating(view.rules, u, st.attack), shot: st.shot, hits: hitsOf(u), damage: u.damage },
    { defense, shot: CITY_COMBAT.shot, hits: strength ? CITY_STRENGTH_HITS : CITY_COMBAT.hits, damage: strength ? cityDamage : 0 },
  );
}

/** Chance that a bombarding ship `u` survives a volley on a city (and wears it down), the city at half defence. */
export function cityBombardChance(view: PlayerView, u: Unit, cityDamage = 0, garrison = 0): number {
  const st = UNIT_STATS[u.type];
  const defense = (CITY_COMBAT.defense + (view.rules.garrisonsDefend ? garrisonBonus(garrison) : 0)) / 2;
  return combatWinChance(
    { attack: attackRating(view.rules, u, st.attack), shot: st.shot, hits: hitsOf(u), damage: u.damage },
    { defense, shot: CITY_COMBAT.shot, hits: CITY_STRENGTH_HITS - 1, damage: cityDamage },
  );
}

/**
 * Chance that `u` beats a unit of `type`. The enemy's damage is not known to the player, so it is assumed to have
 * none; ships bombarding land units fight at half the defence, as in the engine.
 */
export function unitAttackChance(
  u: Unit, type: UnitType, foeRank = 0, rules: { advancedUnits: boolean; submarineStrike?: boolean; armorNoRiverCover?: boolean } = { advancedUnits: false }, ground: Relief = 'clear',
): number {
  const a = UNIT_STATS[u.type];
  const d = UNIT_STATS[type];
  const bombard = a.domain === 'sea' && d.domain === 'land';
  const rating = fightRatings(rules, u.type, type, ground);
  const fight = combatWinChance(
    { attack: attackRating(rules, u, rating.attack), shot: a.shot, hits: hitsOf(u), damage: u.damage },
    { defense: bombard ? rating.defense / 2 : rating.defense, shot: d.shot, hits: d.hits + (foeRank === 3 ? 1 : 0), damage: 0 },
  );
  // Submarine strike: the salvo lands first, so the sub comes through (sinking or striking and slipping away) that often.
  // (Assumes the enemy cannot see the sub; an escort next to it spoils the surprise.)
  return rules.submarineStrike && isStrikeTarget(u.type, type) ? STRIKE_CHANCE + (1 - STRIKE_CHANCE) * fight : fight;
}

/** The damage (hits) `u` is expected to take attacking a unit of `type`; same assumptions as unitAttackChance. */
export function unitAttackDamage(
  u: Unit, type: UnitType, foeRank = 0, rules: { advancedUnits: boolean; submarineStrike?: boolean; armorNoRiverCover?: boolean } = { advancedUnits: false }, ground: Relief = 'clear',
): number {
  const a = UNIT_STATS[u.type];
  const d = UNIT_STATS[type];
  const bombard = a.domain === 'sea' && d.domain === 'land';
  const rating = fightRatings(rules, u.type, type, ground);
  return combatExpectedDamage(
    { attack: attackRating(rules, u, rating.attack), shot: a.shot, hits: hitsOf(u), damage: u.damage },
    { defense: bombard ? rating.defense / 2 : rating.defense, shot: d.shot, hits: d.hits + (foeRank === 3 ? 1 : 0), damage: 0 },
  );
}

/** Chance that a Bomber u beats the city it bombs (a win costs the city its production or a unit; the city is never taken). */
export function cityBombChance(view: PlayerView, u: Unit, garrison = 0): number {
  const st = UNIT_STATS[u.type];
  const defense = CITY_COMBAT.defense + (view.rules.garrisonsDefend ? garrisonBonus(garrison) : 0);
  return combatWinChance(
    { attack: attackRating(view.rules, u, st.attack), shot: st.shot, hits: st.hits, damage: u.damage },
    { defense, shot: CITY_COMBAT.shot, hits: CITY_COMBAT.hits, damage: 0 },
  );
}

/** "Bomb (60%)": a bomber attacking a city. */
export function bombLabel(chance: number): string {
  return `Bomb (${Math.round(chance * 100)}%)`;
}

/** "Bombard (95%)": a ship firing on a city. */
export function bombardLabel(chance: number): string {
  return `Bombard (${Math.round(chance * 100)}%)`;
}

/**
 * Submarine strike rule: would u attacking foe come as a surprise? Only if the foe's side (it or a teammate) cannot see the sub: no
 * Destroyer, Cruiser or submarine next to it, and no city in sight of it. This follows the engine's sighting rule, as far as the
 * player knows what is there.
 */
export function strikeIsSurprise(view: PlayerView, u: Unit, foe: { type: UnitType; owner: PlayerId }): boolean {
  if (!view.rules.submarineStrike || !isStrikeTarget(u.type, foe.type)) return false;
  // A sub in a city is out of sight, whatever stands nearby.
  if (view.knownCities.some((c) => c.x === u.x && c.y === u.y)) return true;
  const geometry = geo(view);
  const team = view.players.find((p) => p.id === foe.owner)?.team;
  const onFoeSide = (owner: PlayerId | null) => owner === foe.owner || (team !== undefined && view.players.find((p) => p.id === owner)?.team === team);
  if (view.enemies.some((e) => e.visibleNow && onFoeSide(e.owner) && UNIT_STATS[e.type].seesSubs && chebyshev(geometry, u, e) <= 1)) return false;
  // Cities see two squares in the Advanced rules, one otherwise.
  const citySight = view.rules.advancedUnits ? 2 : 1;
  return !view.knownCities.some((c) => onFoeSide(c.owner) && chebyshev(geometry, u, c) <= citySight);
}

/** "Strike (~97%)": a submarine's torpedo attack from the dark. */
export function strikeLabel(chance: number): string {
  return `Strike (~${Math.round(chance * 100)}%)`;
}

/** "Attack (62%)", or "Attack (~62%)" when the odds are an estimate (the defender's damage is unknown). */
export function attackLabel(chance: number | null, estimate = false, stack = 1): string {
  const base = chance === null ? 'Attack' : `Attack (${estimate ? '~' : ''}${Math.round(chance * 100)}%)`;
  return stack > 1 ? `${base} · stack of ${stack}` : base;
}
