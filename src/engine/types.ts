import type { HouseRules } from './rules';

export type UnitType =
  | 'army' | 'armor' | 'troopTransport' | 'fighter' | 'bomber' | 'airCargo' | 'transport' | 'destroyer'
  | 'submarine' | 'cruiser' | 'battleship' | 'carrier' | 'airbase' | 'spy';
export type Domain = 'land' | 'sea' | 'air';
export type Terrain = 'water' | 'land' | 'city';
/**
 * The kind of ground on a land square (the Advanced rules' terrain, Appendix III of the original manual). Clear is
 * ordinary land. Only land squares have one; water and cities are always read as clear.
 */
/** `desert` is open sand: it plays exactly like `clear` (nothing slows Armor, no defence bonus) and only looks different. */
export type Relief = 'clear' | 'rough' | 'river' | 'forest' | 'mountain' | 'desert';
export type PlayerId = number;
/** 0=N, 1=NE, 2=E, 3=SE, 4=S, 5=SW, 6=W, 7=NW */
export type Dir = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface Pos {
  x: number;
  y: number;
}

export interface Unit {
  id: number;
  type: UnitType;
  owner: PlayerId;
  x: number;
  y: number;
  damage: number;
  /** Combat wins (promotions rule): rank is derived from it (see rankOf). */
  wins?: number;
  movesLeft: number;
  /** Remaining range for aircraft; null for all other units. */
  fuel: number | null;
  /** Id of the transport/carrier holding this unit, or null. */
  carriedBy: number | null;
  movedThisTurn: boolean;
  orders: Orders | null;
  unloadNextTurn: boolean;
  /** The turn this unit was first seen on sentry at the end of its owner's turn (for the Sentry report); cleared when it wakes. */
  sentrySince?: number;
  /** Player-given name, or null to show the default ordinal name. */
  name: string | null;
  /** Consecutive turns an order has been blocked (used by explore/goto retry logic). */
  blockedTurns: number;
  /** Its last move to one side was westward, so its picture faces that way (absent: east). Moves straight up or down keep it. */
  west?: boolean;
  /** A spy whose revolt failed but got away: the id of the city where the manhunt is on (cleared when it moves). */
  hunted?: number;
  /** An Airbase's standing routes: units that arrive at it with no orders are sent on (see CityRoute). */
  routes?: CityRoute[];
  /** A carrier on a ferry route: the route's id. It stays when the orders end (paused), so the route can be resumed. */
  ferry?: number;
  /** A patrol that was interrupted (an enemy came near, the way was blocked, fuel ran low): kept so it can be resumed. */
  lastPatrol?: Extract<Orders, { kind: 'patrol' }>;
}

export type Orders =
  | { kind: 'sentry' }
  /** Waits (asleep, no prompts) for a carrier to take it along; wakes when an enemy comes near. A Sentry unit is a garrison and is never taken. */
  | { kind: 'pickup' }
  | {
      kind: 'goto';
      target: Pos;
      /** Set on units following a route: the destination city, or an Airbase written as -(unit id) - 1. Orders end if it is lost. */
      routeCity?: number;
      /** Turns a blocked path is waited out before the orders end (default 3). */
      wait?: number;
      /** What the unit does on arrival (default: wait for orders). */
      arrival?: 'sentry' | 'pickup' | 'repair' | 'explore';
      /** Ferry route leg: heading for the route's pickup city or its drop square (the target follows the route). */
      ferry?: 'pickup' | 'drop';
    }
  | {
      kind: 'patrol';
      a: Pos;
      b: Pos;
      toB: boolean;
      /** Aircraft patrols: the carrier that one end of the patrol is tied to; that end moves with it. */
      carrier?: { id: number; end: 'a' | 'b' };
      /**
       * A circuit instead of out-and-back (not for aircraft): the corners to sail to in order, after which the unit
       * returns to a and starts round again. b is the last corner; toB is unused.
       */
      loop?: Pos[];
      /** Which stop of a circuit it is heading for: an index into loop, then loop.length for a. */
      leg?: number;
    }
  | { kind: 'explore' }
  /** Heads for the nearest known enemy unit or (land units) enemy or neutral city, else the unexplored edge. */
  | { kind: 'hunt' }
  /** Sits in a friendly city until its damage is repaired, then wakes up. */
  | { kind: 'repair' }
  /** A warship that follows one of its own transports, staying beside it and fighting enemy ships that come next to it. */
  | { kind: 'escort'; transportId: number };

export type OrdersEndReason =
  | 'arrived' | 'blocked' | 'enemySighted' | 'lowFuel' | 'nothingToExplore' | 'nothingToHunt' | 'vehicleAboard' |'cityFound' | 'returning' | 'destinationLost' | 'dropHeld'
  | 'baseLost' | 'baseOutOfRange' | 'repaired' | 'cityLost' | 'escortLost' | 'crippled';

/** Orders a city can give each unit it builds. */
export type NewUnitOrder = 'sentry' | 'pickup' | 'explore' | 'hunt';

/**
 * A standing route of a city or Airbase: matching units that a city builds, or that arrive there, head for the
 * destination. `destId` is a city id, or (Airbase routes only) an Airbase written as -(unit id) - 1.
 */
export interface CityRoute {
  destId: number;
  /** Unit types that follow the route. */
  types: UnitType[];
  /** Turns a unit waits when its way is blocked before it asks for orders. */
  blockWait: number;
  /** 'wait' leaves the unit awaiting orders at the destination; 'sentry' puts it on sentry; 'pickup' has it wait for a carrier. */
  arrival: 'wait' | 'sentry' | 'pickup' | 'explore';
  /** The player who set the route; it lapses if the city changes hands. */
  by: PlayerId;
}

/**
 * A ferry route: a carrier loads at the pickup, goes to the drop square, unloads, and goes back. Shared by the carriers
 * on it. `pickup` is a city id, or (air routes only) an Airbase written as -(unit id) - 1. `air` marks an Air Transport route.
 */
export interface FerryRoute {
  /** An Air Transport route (absent for ships and APCs). */
  air?: true;
  id: number;
  /** Id of the pickup city. */
  pickup: number;
  drop: Pos;
  by: PlayerId;
  /** Wait at the pickup city until the carrier is full, instead of setting out with the first cargo. */
  waitFull?: boolean;
}

export interface City {
  id: number;
  name: string;
  x: number;
  y: number;
  owner: PlayerId | null;
  production: UnitType | null;
  progress: number;
  lastBuilt: UnitType | null;
  /** Switch to this when the current unit completes (then it is cleared); absent keeps building the same unit. */
  nextProduction?: UnitType;
  /** Hits taken in attacks (only with the city strength rule); heals one a turn. */
  damage?: number;
  /** Captures it has suffered lately (war-torn cities rule): each makes it build 25% slower; recovers over time. */
  warTorn?: number;
  /** Turns of its owner's time since it last recovered a step. */
  warTornClock?: number;
  /** A capital (capital cities rule; only ever set when it is on): builds faster, and stays a capital when captured. */
  capital?: boolean;
  /** The city's standing routes (each unit type is on at most one). Saves from before 0.9.65 had a single `route`. */
  routes?: CityRoute[];
  /** Orders given to each unit built here that no route takes; `by` set it, and it lapses if the city changes hands. */
  newUnitOrders?: { kind: NewUnitOrder; by: PlayerId };
}

export interface Player {
  id: PlayerId;
  name: string;
  kind: 'human' | 'ai';
  eliminated: boolean;
  /** Players with the same team number are allies; absent means the player stands alone. */
  team?: number;
}

export interface LastSeen {
  unitId: number;
  type: UnitType;
  owner: PlayerId;
  x: number;
  y: number;
  turnSeen: number;
  /** Its promotion rank when seen (only set when above 0). */
  rank?: number;
  /** It was heading west when seen. */
  west?: boolean;
}

export interface PlayerFog {
  /** 1 = explored, 0 = unexplored; indexed by y * width + x. */
  explored: number[];
  lastSeen: Record<number, LastSeen>;
  knownCityOwner: Record<number, PlayerId | null>;
  /** City strength rule: the hits each city had taken when last in sight of this player or a teammate. */
  knownCityDamage?: Record<number, number>;
}

/** One player's running totals of units destroyed, by unit type. */
export interface PlayerStats {
  /** Enemy units this player destroyed. */
  killed: Partial<Record<UnitType, number>>;
  /** This player's own units destroyed in combat, by cargo loss or by crashing. */
  lost: Partial<Record<UnitType, number>>;
}

export interface GameState {
  version: 3;
  rules: HouseRules;
  width: number;
  height: number;
  wrap: boolean;
  terrain: Terrain[];
  /** The ground on each land square, same indexing as `terrain`; absent on a map without terrain (all clear). */
  relief?: Relief[];
  cities: City[];
  units: Unit[];
  players: Player[];
  /** Indexed by PlayerId. */
  fog: PlayerFog[];
  currentPlayer: PlayerId;
  turn: number;
  nextUnitId: number;
  rngState: number;
  winner: PlayerId | null;
  over: boolean;
  /** Per player, indexed by PlayerId; absent in games saved before the status report existed. */
  stats?: PlayerStats[];
  /** The players' ferry routes (absent until one is made). */
  ferryRoutes?: FerryRoute[];
}

export type Command =
  | { type: 'move'; player: PlayerId; unitId: number; dir: Dir }
  | { type: 'setProduction'; player: PlayerId; cityId: number; unitType: UnitType | null }
  | { type: 'setNextProduction'; player: PlayerId; cityId: number; unitType: UnitType | null }
  | { type: 'setNewUnitOrders'; player: PlayerId; cityId: number; orders: NewUnitOrder | null }
  | { type: 'disband'; player: PlayerId; unitId: number }
  | { type: 'load'; player: PlayerId; transportId: number; unitIds: number[] }
  | { type: 'unload'; player: PlayerId; transportId: number; unitIds: number[] | null }
  | { type: 'setOrders'; player: PlayerId; unitId: number; orders: Orders | null }
  /** `repair`: a damaged unit goes to the nearest suitable own city (or is already in one) and repairs there. */
  | { type: 'goHome'; player: PlayerId; unitId: number; repair?: boolean }
  /** Replaces all of the city's routes with this one (or clears them with null). The only route command before 0.9.65. */
  | { type: 'setRoute'; player: PlayerId; cityId: number; route: Omit<CityRoute, 'by'> | null }
  /** Replaces all of the city's routes with this list (empty clears them). A negative cityId, -(unit id) - 1, is an Airbase. */
  | { type: 'setRoutes'; player: PlayerId; cityId: number; routes: Omit<CityRoute, 'by'>[] }
  /** Turns an Army or Armor into an Airbase where it stands (Advanced units rule); it cannot change back. */
  | { type: 'buildAirbase'; player: PlayerId; unitId: number }
  /** A Spy inside an enemy city wrecks its production (Advanced units rule); it may be caught doing it. */
  | { type: 'sabotage'; player: PlayerId; unitId: number }
  /** An Elite spy inside an enemy city tries to turn it against its owner (modest chance; a failed try costs the spy). */
  | { type: 'incite'; player: PlayerId; unitId: number }
  /** A spy inside an enemy city damages one of the units there by a hit (never destroying it). */
  | { type: 'hurtGarrison'; player: PlayerId; unitId: number }
  /** Puts a carrier on a ferry route (an existing one by id, or a new one) or takes it off (null); a carrier given a route starts at once. */
  | { type: 'setFerry'; player: PlayerId; unitId: number; ferry: { routeId: number } | { pickup: number; drop: Pos; waitFull?: boolean } | null }
  /** A carrier on a ferry route whose orders were interrupted carries on with the route. */
  | { type: 'resumeFerry'; player: PlayerId; unitId: number }
  /** Changes a ferry route for every carrier on it. */
  | { type: 'editFerry'; player: PlayerId; routeId: number; pickup: number; drop: Pos; waitFull?: boolean }
  | { type: 'renameCity'; player: PlayerId; cityId: number; name: string }
  | { type: 'renameUnit'; player: PlayerId; unitId: number; name: string | null }
  | { type: 'endTurn'; player: PlayerId }
  | { type: 'resign'; player: PlayerId };

export type DestroyReason =
  | 'combat' | 'cargoLost' | 'crashed' | 'cityCaptured'
  | 'garrison' | 'disbanded' | 'resigned' | 'caught';

export type CombatDefender =
  | { kind: 'unit'; unitId: number; owner: PlayerId; unitType: UnitType }
  | { kind: 'city'; cityId: number; owner: PlayerId | null };

export type GameEvent =
  | { type: 'unitMoved'; unitId: number; from: Pos; to: Pos }
  | {
      type: 'combat';
      attackerId: number;
      attackerOwner: PlayerId;
      attackerType: UnitType;
      /** The square the attacker fought from (before any move into the defender's square). */
      from?: Pos;
      defender: CombatDefender;
      x: number;
      y: number;
      attackerWon: boolean;
      /** A submarine's torpedo salvo (strike rule): it hit and the target survived, so the attacker slips away unharmed. */
      strike?: true;
      /** Promotion ranks of the two units before the fight (only set when above 0). */
      attackerRank?: number;
      defenderRank?: number;
      attackerDamage: number;
      defenderDamage: number;
    }
  | { type: 'unitDestroyed'; unitId: number; owner: PlayerId; unitType: UnitType; reason: DestroyReason }
  | { type: 'cityCaptured'; cityId: number; by: PlayerId; from: PlayerId | null }
  | { type: 'unitProduced'; unitId: number; cityId: number; unitType: UnitType }
  | { type: 'unitPromoted'; unitId: number; owner: PlayerId; unitType: UnitType; rank: number }
  /** Stacking rule: a bomber or ship that beat a stack's defender also hit this unit of the stack (killed: it was destroyed). */
  | { type: 'stackSplash'; unitId: number; owner: PlayerId; unitType: UnitType; x: number; y: number; killed: boolean }
  | { type: 'airbaseBuilt'; unitId: number; owner: PlayerId; x: number; y: number }
  /** A bomber's hit on a city: its production so far is lost, or one of the units in it is destroyed. */
  | { type: 'cityBombed'; cityId: number; by: PlayerId; owner: PlayerId; effect: 'production' | 'unit'; unitType?: UnitType }
  /** A spy's sabotage: the city loses the production it had built up. caught: the spy was discovered and shot. */
  | { type: 'citySabotaged'; cityId: number; by: PlayerId; owner: PlayerId; caught: boolean; /** What the city was building. */ production: UnitType }
  /** An Elite spy's attempt at a revolt; on success a cityCaptured event follows. */
  /** A spy hiding in a city was discovered at the start of its owner's turn and shot. */
  /** A spy damaged a unit in a city by a hit. */
  | { type: 'garrisonHurt'; cityId: number; by: PlayerId; owner: PlayerId; unitType: UnitType; caught: boolean }
  | { type: 'spyFound'; cityId: number; owner: PlayerId; by: PlayerId }
  | { type: 'cityIncited'; cityId: number; by: PlayerId; owner: PlayerId; success: boolean; /** A failed revolt: the spy got away (a manhunt is on). */ escaped?: boolean }
  | { type: 'cargoUnloaded'; transportId: number; owner: PlayerId; unitIds: number[] }
  | { type: 'ordersEnded'; unitId: number; owner: PlayerId; reason: OrdersEndReason }
  | { type: 'turnStarted'; player: PlayerId; turn: number }
  | { type: 'playerEliminated'; player: PlayerId }
  | { type: 'gameOver'; winner: PlayerId | null };

export type ApplyResult =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: string };
