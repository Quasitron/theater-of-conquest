import type { JSX } from 'preact';
import { memo } from 'preact/compat';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { GameSession, SessionCommand } from '../app/session';
import { landOnSquare, unloadAndLand } from '../app/unloadAndLand';
import {
  UNIT_STATS, DIRS, normalize, isCrippled, patrolTarget, step,aircraftCanReach, pathArrivalTurn, cargoCapacity, cargoUsed, hostHasRoom, isVehicle, chebyshev, findPath, pathMapFromView, unitDisplayName,
  type Dir, type MapLike, type Orders, type PlayerView, type Pos, type Unit, type UnitType,
} from '../engine';
import type { SaveStore } from '../storage';
import { airbaseUnder, availableActions, escortable, friendlyCities, loadCandidates, planeOnGround, routeDestinations } from './actions';
import { FerryDialog, emptyFerryDraft, type FerryDraft } from './FerryDialog';
import { autoFit, centerOn, clampCamera, exploredBox, keepInViewWrap, pan, type Camera } from './camera';
import { CityScreen } from './CityScreen';
import { installAudioUnlock, play, playAll } from '../audio/engine';
import { produceSound, SOUND_GAP_MS, soundsForEvents } from '../audio/fromEvents';
import { SettingsDialog } from './SettingsDialog';
import { PlacedDialog } from './LeaderLine';
import { ManualDialog } from './ManualDialog';
import { WhatsNewButton, WhatsNewDialogHost, useWhatsNew } from './WhatsNewButton';
import { UnitList } from './UnitList';
import { GroupDialog } from './GroupDialog';
import { eligibleFor, filterGroup, GROUP_ORDERS, loadGroupFilter, saveGroupFilter, unitsInBox, type GroupBox, type GroupFilter, type GroupOrderId } from './group';
import { Reports, type ReportTab } from './Reports';
import { battlesAgainstMe, newEliminations, recentSightings, sentryLines } from './reportLines';
import { EliminationNotice } from './EliminationNotice';
import { NewsNotice } from './NewsNotice';
import { cityThreatened } from '../engine/orders';
import { stackCountOf, stackLimitOf } from '../engine/query';
import { spyHeadlines, type NewsItem } from './spyNews';
import { unitsHeadingLeft } from './unitIcons';
import { builtThisTurn, nextReadyAfter, readyUnits, reportQueue, threatOf, type NearHint, type ProductionReportItem } from './cycle';
import { describeEvent } from './describe';
import { downloadSave } from './exportFile';
import { keyToAction, type ActionId } from './keys';
import { pathLabel, pluralUnit } from './labels';
import { cityScreenPoint } from './placement';
import { EXPLOSION_TAIL_MS } from './explosions';
import { approachSquare, attackLabel, landersFor, landingDirs,bombLabel, bombardLabel, cityAttackChance, cityBombChance, cityBombardChance, strikeIsSurprise, strikeLabel, unitAttackChance, sharesSquare, viewRelief, visibleGarrison } from './plans';
import { ProductionReport } from './ProductionReport';
import { MapCanvas, type ActiveFx } from './MapCanvas';
import { getCombatMode, getReplayCap, getReplayPace, getReportAfter, type ReplayPace } from './combatMode';
import { FAST_FORWARD_MAX_TURNS, getSkipOpening, turnWasQuiet } from './fastForward';
import { fightsFromEvents, placeNote, replayFights, stepDuration, FIGHT_MS, BURST_END, SHOT_SHARE, type Fight } from './fights';
import { OrdersMenu } from './OrdersMenu';
import { drawMinimap } from './render';
import { SidePanel, type Selection } from './SidePanel';
import { Flag } from './Flag';
import { StatusLine } from './StatusLine';
import { dirTo, foesAt, stepTargets } from './targets';
import { UnitInfo } from './UnitInfo';
import { UnitPicker } from './UnitPicker';
import { blur } from './blur';

interface Props {
  session: GameSession;
  store: SaveStore;
  onQuit: () => void;
}

type TargetMode = null | 'moveTo' | 'patrol' | 'escort' | 'ferryPickup' | 'ferryDrop' | 'unloadTo';

// Rough size of the context menu, used to keep it on screen.
const MENU_W = 220;
const MENU_H = 400;
// How long a newly given Move To / Patrol route stays on screen before the cycle moves on.
const ROUTE_PAUSE_MS = 700;
/** After an attack, how long the battle stays on screen before the cycle moves on to the next unit. */
const BATTLE_PAUSE_MS = 1000;
/** A submarine's torpedo salvo (the sub slips away at once) holds longer and plays slower, so it can be followed. */
const STRIKE_SLIP_MS = 750;
/** After a step that uses up a unit's last move, how long it stays selected so the ground around it can be seen. */
const STEP_PAUSE_MS = 500;
/** How long a newly sighted enemy is shown at turn start before the battle replay, production reports and unit cycle begin. */
const SIGHT_HOLD_MS = 1800;
/** The replay zooms in to at least this tile size so each fight is easy to see. */
const REPLAY_TILE = 36;
/** Each replayed fight opens at no closer than this tile size, so you can see where on the map it is. */
const WIDE_TILE = 10;
/** How long that wide view is held before zooming in, and the longest a fight's own animation runs. */
const WIDE_MS = 550;
const REPLAY_FX_MS = 1250;

/** Group mode: waiting for a box, choosing the order for the units it caught, or waiting for a Move To square. */
type GroupState = null | { step: 'box' } | { step: 'order'; ids: number[] } | { step: 'target'; ids: number[] };

interface LogLine { turn: number; text: string }

/** The event log; memoised on `lines`, which only changes with the game view. */
const GameLog = memo(function GameLog({ lines }: { lines: LogLine[] }) {
  const items: JSX.Element[] = [];
  let lastTurn: number | null = null;
  lines.forEach((l, i) => {
    if (l.turn !== lastTurn) items.push(<li class="turn-divider" key={`t${l.turn}-${i}`}>Turn {l.turn}</li>);
    lastTurn = l.turn;
    items.push(<li key={`l${i}`}>{l.text}</li>);
  });
  return <ul class="log">{items}</ul>;
});

/** Path, reachability and label from `u` to `to` (fuel-aware for aircraft). */
/** Where a ferry or air route picks up: your city or an ally's, or (a negative number) one of your Airbases. */
function pickupPlace(view: PlayerView, pickup: number | undefined): { x: number; y: number; name: string } | undefined {
  if (pickup === undefined) return undefined;
  if (pickup >= 0) return friendlyCities(view).find((c) => c.id === pickup);
  const base = view.myUnits.find((u) => u.id === -pickup - 1);
  return base ? { x: base.x, y: base.y, name: `Airbase ${base.x},${base.y}` } : undefined;
}

function planPath(view: PlayerView, u: Unit, to: Pos, extraSteps = 0): { path: Pos[] | null; ok: boolean; label: string } {
  const map = pathMapFromView(view);
  const path = findPath(map, u, to);
  // extraSteps: moves past the end of the path (a spy's last step into the city it is walking to).
  const arrival = path ? pathArrivalTurn(map, u, path, extraSteps, view.turn) : null;
  const fuel = u.fuel;
  // Aircraft keep a unit of fuel in hand unless they end at a refuel point.
  const reach = fuel === null || !path || aircraftCanReach(map, path.length, fuel, to);
  const fuelLeft = fuel === null || !path ? null : reach ? fuel - path.length : -1;
  return {
    path,
    ok: path !== null && (fuelLeft === null || fuelLeft >= 0),
    label: pathLabel(view.turn, arrival, fuelLeft),
  };
}

const exploredCount = (v: PlayerView) => v.terrain.reduce((n, t) => (t === null ? n : n + 1), 0);
const samePos = (a: Pos | null, b: Pos | null) => a?.x === b?.x && a?.y === b?.y;

export function GameScreen({ session, onQuit }: Props) {
  const [tick, setTick] = useState(0);
  useEffect(() => session.subscribe(() => setTick((t) => t + 1)), [session]);

  const [revealed, setRevealed] = useState(false);
  // One view per session change, so the memos below hold between blink ticks and hovers.
  const view = useMemo(
    () => (revealed ? session.revealedView() : session.view()),
    [session, revealed, tick, session.phase],
  );
  const colors = session.seats.map((s) => s.color);
  const names = view.players.map((p) => p.name);
  const [cam, setCamRaw] = useState<Camera>({ x: 0, y: 0, tile: 28 });
  const [selection, setSelectionRaw] = useState<Selection>(null);
  const [held, setHeld] = useState<Set<number>>(new Set());
  const [skipped, setSkipped] = useState<number[]>([]);
  const [target, setTarget] = useState<TargetMode>(null);
  const [group, setGroup] = useState<GroupState>(null);
  const [groupFilter, setGroupFilter] = useState<GroupFilter>(loadGroupFilter);
  const [groupBox, setGroupBox] = useState<GroupBox | null>(null);
  /** True from pressing End Turn until the computer players have finished moving (the work runs just after a paint). */
  const [endingTurn, setEndingTurn] = useState(false);
  // Fast-forward (the quiet opening, or Wait): End Turn is pressed for you until something happens. `turns` counts them.
  const [ff, setFf] = useState<{ turns: number } | null>(null);
  const ffRef = useRef<{ turns: number } | null>(null);
  const ffTimer = useRef<number | undefined>(undefined);
  const [prodMap, setProdMap] = useState(false);
  const [routesMap, setRoutesMap] = useState(false);
  const [unitsOpen, setUnitsOpen] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [quitAsk, setQuitAsk] = useState(false);
  const whatsNew = useWhatsNew();
  // Fights playing out on the map, and the turn-start replay of what the other players did (null when none).
  const [fx, setFx] = useState<ActiveFx[]>([]);
  const [replay, setReplay] = useState<{ steps: Fight[]; more: number; index: number; run?: number; held?: boolean } | null>(null);
  const fxTimer = useRef<number | undefined>(undefined);
  const [replayPaused, setReplayPaused] = useState(false);
  // The last replay step whose fight has started playing (-1 before any); later steps' units still stand as they were.
  const [playedStep, setPlayedStep] = useState(-1);
  const [reportTab, setReportTab] = useState<ReportTab | null>(null);
  // Players knocked out since your last turn, announced once at the start of the turn.
  const [eliminated, setEliminated] = useState<number[]>([]);
  // Front pages about spies (sabotage, a spy found, a revolt), shown one after another once nothing else is open.
  const [news, setNews] = useState<NewsItem[]>([]);
  // A square flashing on the map after a report line's Show button.
  const [flash, setFlash] = useState<Pos | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);
  // Enemy units discovered at the start of the turn, flashing for a moment, and the ones in sight at the end of the last turn.
  const [newSightings, setNewSightings] = useState<Pos[]>([]);
  const sightingTimer = useRef<number | undefined>(undefined);
  // Enemies discovered at this turn start, waiting to be shown; and the timer of the pause that shows them.
  const pendingSights = useRef<Pos[]>([]);
  const sightHold = useRef<number | undefined>(undefined);
  const lastSeenEnemies = useRef<{ owner: number; type: string; x: number; y: number }[]>([]);
  const [hover, setHover] = useState<Pos | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [picker, setPicker] = useState<null | 'load' | 'unload' | 'ferry'>(null);
  /** A ferry route being set up on the map: the pickup city once chosen, the route being changed (if any), and the wait-until-full choice. */
  const [ferryPlan, setFerryPlan] = useState<null | { edit?: number; pickup?: number; note?: string }>(null);
  /** The Ferry Route dialog's unsaved changes, kept while the player picks squares on the map, and the error a failed Save shows. */
  const [ferryDraft, setFerryDraft] = useState<FerryDraft>(emptyFerryDraft());
  const [ferryError, setFerryError] = useState<string | null>(null);
  // A loaded transport sent onto a land square: which unit to put ashore there.
  const [landAt, setLandAt] = useState<null | { transportId: number; dir: Dir }>(null);
  /** An Unload waiting for the player to click the square the units should land on. */
  const [unloadTo, setUnloadTo] = useState<null | { transportId: number; ids: number[] | null }>(null);
  const [infoId, setInfoId] = useState<number | null>(null);
  // The square whose hover preview is frozen after an order was given there, until the pointer leaves it.
  const [frozen, setFrozen] = useState<Pos | null>(null);
  // A far city click that found no way there: shown as a red "no known path" preview on that square.
  const [noPath, setNoPath] = useState<Pos | null>(null);
  // Auto-fit state per seat, and the explored-square count at the last fit check.
  const fits = useRef(new Map<number, { auto: boolean; ceiling: number | null }>());
  const exploredAt = useRef(new Map<number, number>());
  const fitOf = (me: number) => {
    let f = fits.current.get(me);
    if (!f) fits.current.set(me, f = { auto: true, ceiling: null });
    return f;
  };
  const [message, setMessage] = useState<string | null>(null);
  // Errors from commands issued inside a dialog; the top bar is hidden behind it, so they show there.
  const [dialogError, setDialogError] = useState<string | null>(null);
  // Bumped when the map is resized, so dialog anchors and leader lines are recomputed.
  const [, setResizes] = useState(0);
  // The city screen (by city id) and the turn-start production reports still to be acknowledged.
  const [cityOpen, setCityOpen] = useState<number | null>(null);
  /** The city dialog opens on its Production list (a prompt to choose) instead of the city's info (a plain click). */
  const [cityProduction, setCityProduction] = useState(false);
  /** The Airbase (unit id) whose route screen is open. */
  const [baseOpen, setBaseOpen] = useState<number | null>(null);
  const [reports, setReports] = useState<ProductionReportItem[]>([]);
  const [reportIdx, setReportIdx] = useState(0);
  // Set when Prod. was pressed on a production report: closing the production dialog then moves on to the next report.
  const reportProd = useRef(false);
  /** The city screen was opened by a capture: closing it returns the map to the next ready unit. */
  const capturedOpen = useRef(false);

  // Show a one-off load notice (e.g. an older save) when the game opens.
  useEffect(() => {
    if (session.notice) setMessage(session.notice);
  }, [session]);

  const viewport = () => {
    const el = document.querySelector('canvas.map') as HTMLCanvasElement | null;
    return { w: el?.clientWidth ?? 800, h: el?.clientHeight ?? 600 };
  };
  // The camera as last set, ahead of the next render, so chained camera moves compose.
  const camNow = useRef(cam);
  camNow.current = cam;
  const setCam = (c: Camera, v: PlayerView = view) => {
    const { w, h } = viewport();
    const next = clampCamera(c, v.width, v.height, w, h, v.wrap);
    camNow.current = next;
    setCamRaw(next);
  };
  const focus = (p: Pos) => {
    const { w, h } = viewport();
    setCam(centerOn(camNow.current, p.x, p.y, w, h));
  };
  /** Pans the least needed to keep `p` inside the viewport, the short way round on wrapping maps. */
  const keepVisible = (p: Pos, v: PlayerView = view) => {
    const { w, h } = viewport();
    setCam(keepInViewWrap(camNow.current, p, w, h, v.width, v.wrap), v);
  };
  /** Fits the explored area (never zooming in past an earlier fit) when auto-fit is on, then keeps `at` in view. */
  const applyAutoFit = (v: PlayerView, at: Pos | null) => {
    const f = fitOf(v.me);
    if (!f.auto) return;
    const box = exploredBox(v.terrain, v.width, v.height, v.wrap);
    if (!box) return;
    const { w, h } = viewport();
    const r = autoFit(box, w, h, f.ceiling);
    f.ceiling = r.ceiling;
    setCam(r.cam, v);
    if (at) keepVisible(at, v);
  };
  // A pending "move on after showing the route" timer; the callback reads the latest render through a ref.
  const advanceTimer = useRef<number | undefined>(undefined);
  const advanceNow = useRef<() => void>(() => {});
  const cancelAdvance = () => {
    window.clearTimeout(advanceTimer.current);
    advanceTimer.current = undefined;
  };
  useEffect(() => cancelAdvance, []);

  const setSelection = (s: Selection) => {
    // Any change of selection (by the player or the cycle) replaces a pending move-on.
    cancelAdvance();
    // The info dialog belongs to one unit: any change of selection drops it.
    if (!(s && selection && s.kind === selection.kind && s.id === selection.id)) setInfoId(null);
    setSelectionRaw(s);
  };

  const selectedUnit = selection?.kind === 'unit' ? view.myUnits.find((u) => u.id === selection.id) ?? null : null;
  const selectedPos: Pos | null =
    selectedUnit ?? (selection?.kind === 'city' ? view.knownCities.find((c) => c.id === selection.id) ?? null
      : selection?.kind === 'ally' ? view.allyUnits.find((a) => a.id === selection.id) ?? null : null);
  const playing = session.phase === 'playing';
  const openCityObj = playing && cityOpen !== null ? view.myCities.find((c) => c.id === cityOpen) ?? null : null;
  const report = playing && !openCityObj ? reports[reportIdx] ?? null : null;
  const reportCity = report ? view.myCities.find((c) => c.id === report.cityId) ?? null : null;
  const openBaseObj = playing && baseOpen !== null ? view.myUnits.find((u) => u.id === baseOpen && u.type === 'airbase') ?? null : null;
  const dialogOpen = openCityObj !== null || openBaseObj !== null || reportCity !== null || unitsOpen || reportTab !== null || soundOpen || manualOpen || quitAsk || replay !== null;
  // The next spy story shows once nothing else is open, with the newspaper sound.
  const newsShown = news.length > 0 && eliminated.length === 0 && !dialogOpen;
  const newsKey = newsShown ? `:` : '';
  useEffect(() => { if (newsKey) play('news'); }, [newsKey]);
  // A dialog error belongs to one dialog: clear it whenever a dialog opens, changes or closes.
  const dialogKey = `${openCityObj?.id ?? ''}:${openBaseObj?.id ?? ''}:${report?.unitId ?? ''}`;
  useEffect(() => setDialogError(null), [dialogKey]);

  // Re-fit (auto-fit on) or re-clamp (off) the camera when the map canvas changes size, once per frame.
  const onResize = useRef<() => void>(() => {});
  onResize.current = () => {
    if (session.phase !== 'playing') return;
    const v = session.view();
    const f = fitOf(v.me);
    if (f.auto) {
      f.ceiling = null;
      const sel = selection?.kind === 'unit' ? v.myUnits.find((u) => u.id === selection.id) ?? null : null;
      applyAutoFit(v, sel);
    } else setCam(camNow.current, v);
    setResizes((n) => n + 1);
  };
  useEffect(() => {
    const el = document.querySelector('canvas.map');
    if (!el || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) { first = false; return; } // the initial report is not a resize
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; onResize.current(); });
    });
    ro.observe(el);
    return () => { ro.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  /** Screen position of a city's center, for the leader line; null when it is off the visible map. */
  const anchorFor = (c: Pos | null) => {
    const el = document.querySelector('canvas.map');
    if (!c || !el) return null;
    const r = el.getBoundingClientRect();
    return cityScreenPoint(cam, c, view.width, view.wrap, { left: r.left, top: r.top, w: r.width, h: r.height });
  };
  // The info dialog belongs to one unit: it closes when the selection moves elsewhere.
  const info = infoId !== null && infoId === selectedUnit?.id;
  // Choosing where to unload: the free squares the units can land on are lit up instead of the usual move dots.
  const landing = useMemo(() => {
    if (target !== 'unloadTo' || !unloadTo || !selectedUnit || !playing) return undefined;
    const first = unloadTo.ids?.[0] ?? view.myUnits.find((u) => u.carriedBy === selectedUnit.id)?.id;
    if (first === undefined) return undefined;
    return landingDirs(view, selectedUnit, first).map((d) => step(view as unknown as MapLike, selectedUnit.x, selectedUnit.y, d)).filter((p): p is Pos => p !== null);
  }, [target, unloadTo, selectedUnit, view, playing]);
  const targets = useMemo(
    () => (selectedUnit && playing && target !== 'unloadTo' ? stepTargets(view, selectedUnit) : []),
    [selectedUnit, view, playing, target],
  );

  // Attack hover: a crosshair and the odds instead of the path preview.
  const attack = useMemo(() => {
    if (!selectedUnit || !hover || !playing) return null;
    if (!targets.some((t) => t.attack && t.x === hover.x && t.y === hover.y)) return null;
    const city = view.knownCities.find((c) => c.x === hover.x && c.y === hover.y && c.owner !== view.me);
    if (city && selectedUnit.type === 'bomber') {
      return { at: hover, label: bombLabel(cityBombChance(view, selectedUnit, visibleGarrison(view, city, city.owner))) };
    }
    if (city && UNIT_STATS[selectedUnit.type].domain === 'sea') {
      return { at: hover, label: bombardLabel(cityBombardChance(view, selectedUnit, city.damage, visibleGarrison(view, city, city.owner))) };
    }
    if (city) return { at: hover, label: attackLabel(cityAttackChance(view, selectedUnit, city.owner, city.damage, visibleGarrison(view, city, city.owner))) };
    // A unit: odds against the first enemy seen on the square (the one that defends), its damage assumed none.
    // With the stacking rule the best defender of a stack takes the fight: the one the attacker is least likely to beat.
    const ground = viewRelief(view, hover.x, hover.y);
    const foes = foesAt(view, hover);
    const foe = view.rules.stacking && foes.length > 1
      ? foes.reduce((best, e) => (unitAttackChance(selectedUnit, e.type, e.rank ?? 0, view.rules, ground) < unitAttackChance(selectedUnit, best.type, best.rank ?? 0, view.rules, ground) ? e : best))
      : foes[0];
    // Submarine strike: "Strike" when the enemy cannot see the sub (a surprise), the ordinary odds when an escort or city next to it can.
    const surprise = !!foe && strikeIsSurprise(view, selectedUnit, foe);
    const odds = foe ? unitAttackChance(selectedUnit, foe.type, foe.rank ?? 0, { ...view.rules, submarineStrike: surprise }, viewRelief(view, hover.x, hover.y)) : null;
    return { at: hover, label: surprise && odds !== null ? strikeLabel(odds) : attackLabel(odds, true, foes.length) };
  }, [selectedUnit, hover, targets, view, playing]);

  // Path preview under the pointer; held back right after an order was given on that square.
  const preview = useMemo(() => {
    if (!selectedUnit || selectedUnit.type === 'airbase' || !hover || !playing || attack || target === 'unloadTo') return null;
    if (hover.x === selectedUnit.x && hover.y === selectedUnit.y) return null;
    if (samePos(frozen, hover)) return null;
    if (samePos(noPath, hover)) return { path: null, ok: false, label: 'no known path' };
    // A spy can walk into a player's city: say so instead of reporting that nothing leads there.
    const hostile = selectedUnit.type === 'spy' ? view.knownCities.find((c) => c.x === hover.x && c.y === hover.y && c.owner !== null && c.owner !== view.me && !view.allies.includes(c.owner)) : undefined;
    if (hostile) {
      const approach = approachSquare(view, selectedUnit, hover);
      if (approach === null) return dirTo(view, selectedUnit, hover) !== null ? { path: [{ x: hover.x, y: hover.y }], ok: true, label: 'infiltrate' } : { path: null, ok: false, label: 'no known path' };
      const r = planPath(view, selectedUnit, approach, 1); // the step into the city comes after reaching the approach square
      // The drawn line runs on into the city itself, as it does for other units' paths.
      return { ...r, path: r.path ? [...r.path, { x: hover.x, y: hover.y }] : r.path, label: r.ok ? `infiltrate · ${r.label}` : r.label };
    }
    // A loaded transport next to open land: a click offers to put a unit ashore there.
    if (landersFor(view, selectedUnit, hover).length > 0 && dirTo(view, selectedUnit, hover) !== null) {
      return { path: [{ x: hover.x, y: hover.y }], ok: true, label: 'land here' };
    }
    const plan = planPath(view, selectedUnit, hover);
    // Stacking rule: a square that already holds the most units (yours and your allies') cannot be joined.
    if (!plan.path && view.rules.stacking && UNIT_STATS[selectedUnit.type].domain !== 'air') {
      const here = stackCountOf([
        ...view.myUnits.filter((u) => u.carriedBy === null && u.x === hover.x && u.y === hover.y),
        ...view.allyUnits.filter((a) => a.x === hover.x && a.y === hover.y),
      ]);
      if (here >= stackLimitOf(UNIT_STATS[selectedUnit.type].domain) && view.terrain[hover.y * view.width + hover.x] !== 'city') return { ...plan, label: `stack full (${here})` };
    }
    return plan;
  }, [selectedUnit?.id, hover, view, frozen, noPath, attack]);

  // The committed route of the selected unit's go-to or patrol, from where it stands to its current target.
  const route = useMemo(() => {
    const o = selectedUnit?.orders;
    if (!selectedUnit || !playing || !o || (o.kind !== 'goto' && o.kind !== 'patrol')) return null;
    const to = o.kind === 'goto' ? o.target : patrolTarget(o);
    const r = planPath(view, selectedUnit, to);
    return r.path && r.path.length > 0 ? r : null;
  }, [selectedUnit, view, playing]);

  // The Routes view: one arrow per city route, from the city to its destination city.
  const cityRoutes = useMemo(() => {
    if (!routesMap) return undefined;
    const sources = [...view.myCities, ...view.myUnits.filter((u) => u.type === 'airbase').map((u) => ({ id: -u.id - 1, x: u.x, y: u.y, routes: u.routes }))];
    return sources.flatMap((c) => (c.routes ?? []).flatMap((r) => {
      const dest = routeDestinations(view, c.id).find((d) => d.id === r.destId);
      return dest ? [{ from: { x: c.x, y: c.y }, to: { x: dest.x, y: dest.y }, types: r.types }] : [];
    }));
  }, [routesMap, view]);

  // The Routes view also shows the ferry routes (greyed out while none of their carriers is running them).
  const ferryRoutes = useMemo(() => {
    const shown = routesMap
      ? view.ferryRoutes.map((r) => ({
        from: { x: r.pickup.x, y: r.pickup.y }, to: { ...r.drop },
        paused: !view.myUnits.some((u) => u.ferry === r.id && u.orders?.kind === 'goto'),
        air: r.air,
      }))
      : [];
    // While a new route is being designated, a draft line follows the pointer from the pickup city.
    const pickup = target === 'ferryDrop' ? pickupPlace(view, ferryPlan?.pickup) : undefined;
    if (pickup && hover && !(hover.x === pickup.x && hover.y === pickup.y)) shown.push({ from: { x: pickup.x, y: pickup.y }, to: { ...hover }, paused: false, air: selectedUnit?.type === 'airCargo' });
    return shown.length > 0 ? shown : undefined;
  }, [routesMap, view, target, ferryPlan, hover]);

  // While choosing a patrol destination, the player's other patrols, so covered stretches are visible.
  const [patrolLegs, setPatrolLegs] = useState<Pos[] | null>(null);
  useEffect(() => { setPatrolLegs(target === 'patrol' ? [] : null); }, [target]);
  const patrols = useMemo(() => {
    if (target !== 'patrol') return undefined;
    const segs = (stops: Pos[]): [Pos, Pos][] => stops.slice(1).map((p, i) => [stops[i], p]);
    const others = view.myUnits.flatMap((u): [Pos, Pos][] => {
      const o = u.orders;
      if (o?.kind !== 'patrol' || u.id === selectedUnit?.id) return [];
      return o.loop ? segs([o.a, ...o.loop, o.a]) : [[o.a, o.b]];
    });
    // The circuit being drawn, with a segment following the pointer.
    const draft = selectedUnit && patrolLegs ? segs([{ x: selectedUnit.x, y: selectedUnit.y }, ...patrolLegs, ...(hover ? [hover] : [])]) : [];
    return [...others, ...draft];
  }, [target, view, selectedUnit?.id, patrolLegs, hover]);

  /** The unit cycle for the current state of the game (not the last render). */
  const readyNow = (h: ReadonlySet<number> = held, s: readonly number[] = skipped): Unit[] => {
    const v = session.view();
    return readyUnits(v.myUnits, builtThisTurn(session.log(v.me), v.turn), h, s, threatOf(v));
  };
  // The next unit is the closest one to where you were last working, so a local fight is finished before moving on.
  const lastUnitPos = useRef<Pos | null>(null);
  if (selectedUnit) lastUnitPos.current = { x: selectedUnit.x, y: selectedUnit.y };
  const nearHint = (): NearHint | undefined =>
    lastUnitPos.current ? { from: lastUnitPos.current, width: view.width, wrap: view.wrap, skipped } : undefined;
  // Depends on view (rebuilt per session change), held and skipped only, so hover and zoom reuse it.
  const ready = useMemo(
    () => readyUnits(view.myUnits, builtThisTurn(session.log(view.me), view.turn), held, skipped, threatOf(view)),
    [view, held, skipped],
  );

  const selectUnit = (u: Pos & { id: number }) => {
    setSelection({ kind: 'unit', id: u.id });
    focus(u);
  };
  /** The unit of `fresh` to go to once `id` is dealt with: the closest to where you were working, never `id` itself. */
  const nextAfter = (id: number, _before: readonly Unit[], fresh: readonly Unit[]): Unit | null => {
    const n = nextReadyAfter(fresh, id, nearHint());
    return n && n.id !== id ? n : null;
  };
  /** Runs `fn` now, or after BATTLE_PAUSE_MS if the last command was an attack by this player, so its result can be seen. */
  const afterBattle = (fn: () => void) => {
    if (!session.lastEvents.some((e) => e.type === 'combat' && e.attackerOwner === view.me)) return fn();
    cancelAdvance();
    // A submarine's salvo is over in a flash, so it stays on screen longer.
    const struck = session.lastEvents.some((e) => e.type === 'combat' && e.attackerOwner === view.me && e.strike);
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = undefined;
      fn();
    }, struck ? (getCombatMode() === 'animated' ? FIGHT_MS : 0) + STRIKE_SLIP_MS + 800 : BATTLE_PAUSE_MS);
  };
  /**
   * After a step by hand: an attack waits BATTLE_PAUSE_MS (see afterBattle); a step that used the unit's last move waits
   * STEP_PAUSE_MS, so what it has just uncovered can be seen before the next unit is selected. Selecting anything else
   * in the meantime replaces the wait.
   */
  const afterStep = (id: number, fn: () => void) => {
    if (session.lastEvents.some((e) => e.type === 'combat' && e.attackerOwner === view.me)) return afterBattle(fn);
    if (readyNow().some((u) => u.id === id)) return fn();
    cancelAdvance();
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = undefined;
      fn();
    }, STEP_PAUSE_MS);
  };
  /**
   * A crippled unit without orders that sits in one of our cities goes under repair by itself instead of waiting to be
   * asked: `only` limits this to one unit (the one just moved), otherwise every such unit gets it (start of the turn).
   */
  const autoRepair = (only?: number) => {
    const v = session.view();
    for (const u of v.myUnits) {
      if (only !== undefined && u.id !== only) continue;
      if (u.orders !== null || u.carriedBy !== null || !isCrippled(u)) continue;
      if (!v.myCities.some((c) => c.x === u.x && c.y === u.y)) continue;
      if (cityThreatened(session.state, session.state.units.find((x) => x.id === u.id) ?? u)) continue; // stay awake: the city may fall
      session.act({ type: 'setOrders', unitId: u.id, orders: { kind: 'repair' } });
    }
  };
  /** After a command on `id`: stay if it is still ready, otherwise move on to the next ready unit. */
  const settle = (id: number, pre: readonly Unit[]) => {
    autoRepair(id);
    const fresh = readyNow();
    if (fresh.some((u) => u.id === id)) return;
    // A spy that has just slipped into an enemy city shows that city (what it builds, who is inside) instead of the
    // next unit; Next carries on from there.
    const v = session.view();
    const spy = v.myUnits.find((u) => u.id === id && u.type === 'spy');
    const target = spy
      ? v.knownCities.find((c) => c.x === spy.x && c.y === spy.y && c.owner !== null && c.owner !== v.me && !v.allies.includes(c.owner))
      : undefined;
    if (target) {
      setSelection({ kind: 'city', id: target.id });
      play('produce-spy'); // the spy's theme, as when one is built
      return;
    }
    const next = nextAfter(id, pre, fresh) ?? fresh[0];
    if (next) selectUnit(next);
    else setSelection(null);
  };

  // Sounds for the viewer's new log entries. A loaded save, or a different viewer in hotseat, is synced silently.
  const soundSeen = useRef<{ me: number; count: number } | null>(null);
  // When the sounds just played for a batch should have finished, so a production sound can wait for them.
  const soundsEnd = useRef(0);
  // Spy stories waiting for the start of my turn.
  const pendingNews = useRef<NewsItem[]>([]);
  // The stories already printed this turn.
  const newsPrinted = useRef<{ turn: number; keys: Set<string> }>({ turn: -1, keys: new Set() });
  // True from the start of my turn until the turn proper begins (the battle replay is still playing).
  const holdNews = useRef(false);
  /** Puts the waiting stories on screen (my turn only, not while held), each at most once a turn. */
  const flushNews = () => {
    if (holdNews.current || view.currentPlayer !== view.me || pendingNews.current.length === 0) return;
    const batch = pendingNews.current;
    pendingNews.current = [];
    if (newsPrinted.current.turn !== view.turn) newsPrinted.current = { turn: view.turn, keys: new Set() };
    const printed = newsPrinted.current.keys;
    const fresh = batch.filter((s) => {
      const key = `${s.headline}|${s.subhead}|${s.text}`;
      if (printed.has(key)) return false;
      printed.add(key);
      return true;
    });
    if (fresh.length > 0) setNews((q) => [...q, ...fresh]);
  };
  useEffect(installAudioUnlock, []);
  useEffect(() => {
    const log = session.log(view.me);
    const seen = soundSeen.current;
    if (seen && seen.me === view.me && log.length > seen.count) {
      let sounds = soundsForEvents(log.slice(seen.count).map((l) => l.event), view.me, { promoteLater: getCombatMode() === 'animated' });
      // The turn ping is only for a quiet turn start: a production screen or the Combat report opening says it already.
      if (sounds.includes('turn') && (
        battlesAgainstMe(log, view.me, names, lookup).length > 0
        || reportQueue(log, view.turn, view.me, view.myCities).some((r) => view.myUnits.some((u) => u.id === r.unitId))
      )) sounds = sounds.filter((x) => x !== 'turn');
      // Enemy units that came into sight since the end of my last turn flash with the alert sound.
      if (log.slice(seen.count).some((l) => l.event.type === 'turnStarted' && l.event.player === view.me)) {
        const fresh = view.enemies.filter((e) => e.visibleNow && !lastSeenEnemies.current.some(
          (p) => p.owner === e.owner && p.type === e.type && chebyshev(view as unknown as MapLike, p, e) <= 4));
        // They are shown (camera, flash, alert sound) as the turn begins, before the replay and any production report.
        if (fresh.length > 0) pendingSights.current = fresh.map((e) => ({ x: e.x, y: e.y }));
      }
      if (log.slice(seen.count).some((l) => l.event.type === 'turnStarted' && l.event.player === view.me)) holdNews.current = true;
      const stories = spyHeadlines(log.slice(seen.count).map((l) => l.event), view.me, lookup.city);
      pendingNews.current.push(...stories);
      playAll(sounds);
      if (sounds.length > 0) soundsEnd.current = Date.now() + (sounds.length - 1) * SOUND_GAP_MS + 1300;
    }
    // The papers come out at the start of my turn (or right away when it is my turn and something happens), not
    // while the other players move or the battle replay runs. The same story is never printed twice in a batch.
    // At the start of my turn they wait for the turn proper (after the battle replay and production reports): startCycle.
    if (view.currentPlayer !== view.me) holdNews.current = false;
    flushNews();
    soundSeen.current = { me: view.me, count: log.length };
    lastSeenEnemies.current = view.enemies.filter((e) => e.visibleNow);
  }, [view]);

  // Each unit's production report opens with that unit type's sound.
  useEffect(() => {
    if (!report) return;
    const type = report.unitType;
    const wait = soundsEnd.current - Date.now();
    if (wait <= 0) { play(produceSound(type)); return; }
    const timer = window.setTimeout(() => play(produceSound(type)), wait);
    return () => window.clearTimeout(timer);
  }, [report?.unitId]);

  // New turn for the viewing player: reset held/skipped and pick the first ready unit.
  const turnKey = `${view.turn}:${view.currentPlayer}:${session.phase}`;
  useEffect(() => {
    cancelAdvance();
    window.clearTimeout(sightHold.current);
    setSelection(null);
    setTarget(null);
    setGroup(null);
    setGroupBox(null);
    setMenu(null);
    setPicker(null);
    setInfoId(null);
    setFrozen(null);
    setNoPath(null);
    setCityOpen(null);
    setBaseOpen(null);
    reportProd.current = false;
    setUnitsOpen(false);
    setReportTab(null);
    setEliminated([]);
    setReports([]);
    setReportIdx(0);
    // Fast-forwarding: another human's hand-off screen is passed over at once (nothing is shown to anyone), and the
    // fast-forward ends when the game does.
    if (ffRef.current && session.phase === 'handoff') {
      ffTimer.current = window.setTimeout(() => session.confirmHandoff(), 80);
      return;
    }
    if (ffRef.current && session.phase !== 'playing') stopFf();
    if (session.phase !== 'playing') return;
    if (ffRef.current) {
      // A quiet turn (nothing produced, nobody in sight, no fight, nothing needing orders) is passed straight on; anything
      // else ends the fast-forward and the turn begins as usual.
      const v = session.view();
      const quiet = turnWasQuiet(session.log(v.me), v.me, new Set(v.myUnits.map((u) => u.id)), new Set(v.allyUnits.map((u) => u.id)))
        && pendingSights.current.length === 0 && readyNow(new Set(), []).length === 0 && ffRef.current.turns < FAST_FORWARD_MAX_TURNS;
      if (quiet) {
        const next = { turns: ffRef.current.turns + 1 };
        ffRef.current = next;
        setFf(next);
        ffTimer.current = window.setTimeout(endTurnFast, 120);
        return;
      }
      stopFf();
    }
    const aside = asideThisTurn();
    setHeld(new Set(aside.held));
    setSkipped(aside.skipped);
    exploredAt.current.set(view.me, exploredCount(view));
    // Newly sighted enemies come first (they are often the ones that then attack), then the replay of what the other
    // players did since the last turn (animated mode), then the turn proper.
    const afterSights = () => {
      const rp = getCombatMode() === 'animated' ? replayFights(session.log(view.me), view.me, names, lookup, getReplayCap(), (p) => p !== null && p !== view.me && view.players[view.me].team !== undefined && view.players[p]?.team === view.players[view.me].team) : null;
      if (rp && rp.steps.length > 0) {
        setReplayPaused(false);
        setPlayedStep(-1);
        setReplay({ ...rp, index: 0 });
      }
      else beginTurn();
    };
    const sights = pendingSights.current;
    pendingSights.current = [];
    if (sights.length === 0) return afterSights();
    // The view moves to the first one and it flashes with the alert.
    focus(sights[0]);
    play('alert');
    setNewSightings(sights);
    window.clearTimeout(sightingTimer.current);
    sightingTimer.current = window.setTimeout(() => setNewSightings([]), 2200);
    sightHold.current = window.setTimeout(afterSights, SIGHT_HOLD_MS);
  }, [turnKey]);

  /** The units put aside this turn that a loaded save remembered (nothing for any other turn). */
  function asideThisTurn(): { held: number[]; skipped: number[] } {
    const rs = session.readyState;
    return rs && rs.turn === view.turn && rs.player === view.me ? { held: rs.held, skipped: rs.skipped } : { held: [], skipped: [] };
  }
  // Kept on the session so a save carries it. After the turn effect above, which reads what a loaded save remembered first.
  useEffect(() => {
    if (session.phase === 'playing') session.readyState = { turn: view.turn, player: view.me, held: [...held], skipped: [...skipped] };
  }, [held, skipped]);

  /** The start of the turn proper: production reports come first; the unit cycle starts after the last one. */
  const beginTurn = () => {
    const queue = reportQueue(session.log(view.me), view.turn, view.me, view.myCities)
      .filter((r) => view.myUnits.some((u) => u.id === r.unitId));
    if (queue.length > 0) {
      applyAutoFit(view, null);
      setReports(queue);
    } else startCycle();
  };

  // The turn-start replay. Each fight starts with a wide view and a ring on the spot (so you can see where it is),
  // then zooms in and plays with its sounds; the result ring stays on the square until the replay moves on. It moves
  // on by itself at the chosen pace (important fights are held longer), or when you tap Next; Pause holds it.
  // (The batch sounds skip battles at turn start, and the sound of a captured city is already in that batch.)
  const finishReplay = () => {
    const rp = replay;
    window.clearTimeout(fxTimer.current);
    setFx([]);
    setFlash(null);
    setReplay(null);
    setReplayPaused(false);
    setPlayedStep(-1);
    if (replayCam.current) setCam(replayCam.current); // back to the view from before the replay
    replayCam.current = null;
    // The Combat report opens once the turn proper has begun (after any production reports), if wanted.
    if (rp && (rp.more > 0 || getReportAfter())) openCombatAfter.current = true;
    beginTurn();
  };
  // `auto` is the replay moving on by itself: once the player has stepped back it then stops at the last battle
  // (waiting for Done) instead of carrying on to the turn.
  const advanceReplay = (auto = false) => {
    if (!replay) return;
    if (replay.index + 1 < replay.steps.length) setReplay({ ...replay, index: replay.index + 1 });
    else if (!(auto && replay.held)) finishReplay();
  };
  /** Back to the previous battle, or (to = same) the current one again; either plays from its start. */
  const stepReplay = (back: boolean) => {
    if (!replay || (back && replay.index === 0)) return;
    window.clearTimeout(fxTimer.current);
    setFx([]);
    setReplayPaused(false);
    setReplay({ ...replay, index: replay.index - (back ? 1 : 0), run: (replay.run ?? 0) + 1, held: replay.held || back });
  };
  const replayCam = useRef<Camera | null>(null);
  const stepStart = useRef(0);
  const openCombatAfter = useRef(false);
  const finishRef = useRef(finishReplay);
  finishRef.current = finishReplay;
  const advanceRef = useRef(advanceReplay);
  advanceRef.current = advanceReplay;
  const wideMsFor = (pace: ReplayPace) => (pace === 'fast' ? WIDE_MS / 2 : WIDE_MS);
  useEffect(() => {
    if (!replay) return;
    const step = replay.steps[replay.index];
    const pace = getReplayPace();
    const total = stepDuration(pace, step, view.me);
    const wideMs = wideMsFor(pace);
    const fxMs = Math.min(total ?? REPLAY_FX_MS, REPLAY_FX_MS);
    const { w, h } = viewport();
    replayCam.current ??= camNow.current;
    const base = replayCam.current;
    // 1. A wide view with a ring on the spot (never closer than the player's own zoom, never wider than WIDE_TILE).
    setCam(centerOn({ ...camNow.current, tile: Math.min(base.tile, WIDE_TILE) }, step.at.x, step.at.y, w, h));
    setFlash(step.at);
    stepStart.current = performance.now();
    // 2. Zoom in and play the fight with its sounds.
    const zoom = window.setTimeout(() => {
      setCam(centerOn({ ...camNow.current, tile: Math.max(base.tile, REPLAY_TILE) }, step.at.x, step.at.y, w, h));
      runFx([step], fxMs);
      setPlayedStep(replay.index);
      play('shot');
    }, wideMs);
    const boom = window.setTimeout(() => { if (step.destroyed || step.captured) play('explosion'); }, wideMs + fxMs * SHOT_SHARE);
    // A promotion earned in this fight is announced once the result has landed.
    const promo = window.setTimeout(() => { if (step.promoted) play(step.promotedRank === 3 ? 'promote-elite' : 'promote'); }, wideMs + fxMs * BURST_END + 250);
    return () => { window.clearTimeout(zoom); window.clearTimeout(boom); window.clearTimeout(promo); };
  }, [replay?.index, replay?.run, replay !== null]);
  useEffect(() => {
    if (!replay || replayPaused) return;
    const pace = getReplayPace();
    const total = stepDuration(pace, replay.steps[replay.index], view.me);
    if (total === null) return; // manual: waits for Next
    const due = stepStart.current + wideMsFor(pace) + total + 150;
    const timer = window.setTimeout(() => advanceRef.current(true), Math.max(400, due - performance.now()));
    return () => window.clearTimeout(timer);
  }, [replay?.index, replay?.run, replay !== null, replayPaused]);
  /** Selects the first ready unit of a fresh turn (built-this-turn first), else looks at a city. */
  const startCycle = () => {
    holdNews.current = false;
    flushNews();
    autoRepair();
    const aside = asideThisTurn();
    const first = readyNow(new Set(aside.held), aside.skipped)[0];
    if (first) {
      if (fitOf(view.me).auto) {
        setSelection({ kind: 'unit', id: first.id });
        applyAutoFit(view, first);
      } else selectUnit(first);
    } else if (fitOf(view.me).auto) applyAutoFit(view, null);
    else if (view.myCities[0]) focus(view.myCities[0]);
    // Reports mode: if anything attacked you since your last turn, the Combat report opens on its own.
    const wantCombat = getCombatMode() === 'reports' || openCombatAfter.current;
    openCombatAfter.current = false;
    if (wantCombat && battlesAgainstMe(session.log(view.me), view.me, names, lookup).length > 0) setReportTab('combat');
    // Anyone knocked out while the others played is announced, so nobody has to find it in the Status report.
    const out = newEliminations(session.log(view.me), view.me);
    if (out.length > 0 && !view.over) {
      setEliminated(out);
      play('news');
    }
    // A player's very first turn (one city, no units): its production screen opens so the default can be changed,
    // as in the original. Last, so the city screen's focus wins over the camera moves above.
    if (view.turn === 1 && view.myUnits.length === 0 && view.myCities.length === 1) openCity(view.myCities[0].id, true);
  };
  const nextReport = () => {
    if (reportIdx + 1 < reports.length) {
      setReportIdx(reportIdx + 1);
      return;
    }
    setReports([]);
    setReportIdx(0);
    startCycle();
  };
  // Each report centers the map on its city.
  useEffect(() => {
    if (reportCity) focus(reportCity);
  }, [reportCity?.id, report?.unitId]);
  const openCity = (id: number, production = false) => {
    // Fresh from the session: a just-captured city is not in this render's view yet.
    const city = session.view().myCities.find((c) => c.id === id);
    if (!city) return;
    setMessage(null);
    setDialogError(null);
    setInfoId(null);
    setMenu(null);
    setPicker(null);
    setTarget(null);
    focus(city);
    setCityProduction(production);
    setCityOpen(id);
  };

  const act = (cmd: SessionCommand, fromDialog = false): boolean => {
    const err = session.act(cmd);
    if (err) {
      if (fromDialog) setDialogError(err);
      else setMessage(err);
      const stuck = /(\d+) cannot end its turn/.exec(err);
      if (stuck) {
        const id = Number(stuck[1]);
        setSelection({ kind: 'unit', id });
        const unit = view.myUnits.find((u) => u.id === id);
        if (unit) focus(unit);
      }
      return false;
    }
    setMessage(null);
    setDialogError(null);
    if (cmd.type !== 'endTurn' && cmd.type !== 'resign') {
      startGlide(cmd);
      afterOwnAct();
      showOwnFights();
    }
    return true;
  };

  /**
   * After an order that sent a unit off (explore, go-to, patrol, go home...): it glides along the squares it went through, so
   * you can see where it went before the next unit comes up. Single manual steps are not animated.
   */
  const [glide, setGlide] = useState<{ unitId: number; type: UnitType; points: Pos[]; start: number; duration: number } | null>(null);
  const glideEnd = useRef(0);
  const glideTimer = useRef<number | undefined>(undefined);
  const startGlide = (cmd: SessionCommand) => {
    if (cmd.type === 'endTurn' || cmd.type === 'resign') return;
    const id = (cmd as { unitId?: number }).unitId;
    if (id === undefined) return;
    // A submarine's salvo: after the fight has played, the sub is seen slipping away to its new square.
    const slip = session.lastEvents.some((e) => e.type === 'combat' && e.attackerOwner === view.me && e.attackerId === id && e.strike);
    if (cmd.type === 'move' && !slip) return;
    const steps: { from: Pos; to: Pos }[] = [];
    for (const e of session.lastEvents) if (e.type === 'unitMoved' && e.unitId === id) steps.push({ from: e.from, to: e.to });
    if (steps.length === 0) return;
    const unit = session.view().myUnits.find((u) => u.id === id) ?? view.myUnits.find((u) => u.id === id);
    if (!unit) return;
    const duration = slip ? STRIKE_SLIP_MS : Math.max(260, Math.min(650, steps.length * 110));
    // The slip waits for the fight to finish playing (the sub is hidden meanwhile: the fight draws it).
    const delay = slip && getCombatMode() === 'animated' ? FIGHT_MS : 0;
    const start = performance.now() + delay;
    setGlide({ unitId: id, type: unit.type, points: [steps[0].from, ...steps.map((s) => s.to)], start, duration });
    glideEnd.current = start + duration;
    window.clearTimeout(glideTimer.current);
    glideTimer.current = window.setTimeout(() => setGlide(null), delay + duration + 40);
  };

  /** Starts the fight effects for ights and clears them when the run is over. */
  const runFx = (fights: Fight[], duration: number) => {
    const start = performance.now();
    setFx(fights.map((fight) => ({ fight, start, duration })));
    window.clearTimeout(fxTimer.current);
    fxTimer.current = window.setTimeout(() => setFx([]), duration + EXPLOSION_TAIL_MS + 60); // the explosion lingers after the fight
  };
  /** Animated mode: the fights of the player's own last command play out on the map. */
  const showOwnFights = () => {
    if (getCombatMode() !== 'animated') return;
    const mine = fightsFromEvents(session.lastEvents, (e) => describeEvent(e, view.me, names, lookup))
      .filter((f) => f.attackerOwner === view.me);
    if (mine.length > 0) runFx(mine, FIGHT_MS);
  };

  /**
   * Housekeeping after one of the viewer's commands went through: recover from a selected unit that is gone
   * (a lost attack, a sunk transport), and re-fit the map when new squares were explored.
   */
  const afterOwnAct = () => {
    const ev = session.lastEvents.find((e) => e.type === 'cityCaptured' && e.by === view.me);
    const captured = ev && ev.type === 'cityCaptured' ? ev : null;
    // Last, so that the city screen's focus wins over any selection or auto-fit camera move.
    const finish = () => { if (captured) { capturedOpen.current = true; openCity(captured.cityId, true); } };
    if (session.phase !== 'playing') return finish();
    const v = session.view();
    if (v.me !== view.me) return finish();
    let selId = selection?.kind === 'unit' ? selection.id : null;
    if (selId !== null && !v.myUnits.some((u) => u.id === selId)) {
      // The selected unit is gone. A capturing army is consumed as the garrison: recover without moving the
      // camera or showing combat text. Otherwise keep the combat result in the top bar (the log has it too).
      if (!captured) {
        const combat = session.lastEvents.find((e) => e.type === 'combat');
        const text = combat ? describeEvent(combat, v.me, names, lookup) : null;
        if (text) setMessage(text);
      }
      const lostId = selId;
      const moveOn = () => {
        const next = nextReadyAfter(readyNow(), lostId, nearHint());
        if (next) {
          if (captured) setSelection({ kind: 'unit', id: next.id });
          else selectUnit(next);
        } else setSelection(null);
        refit(next ? next.id : null);
        finish();
      };
      // A lost attack stays on screen for a moment so the outcome can be seen, then the cycle moves on.
      if (captured) moveOn();
      else afterBattle(moveOn);
      return;
    }
    refit(selId);
    finish();
    function refit(id: number | null) {
      const n = exploredCount(v);
      if (n > (exploredAt.current.get(v.me) ?? 0)) {
        exploredAt.current.set(v.me, n);
        applyAutoFit(v, id !== null ? v.myUnits.find((u) => u.id === id) ?? null : null);
      }
    }
  };

  /** Issues an order command for `u`, then moves the cycle on if `u` is no longer ready. */
  const order = (u: Unit, cmd: SessionCommand) => {
    const pre = ready;
    // A unit that is gone has already been replaced in the selection by `act`.
    const moved = session.view().myUnits.find((x) => x.id === u.id);
    if (!act(cmd) || !session.view().myUnits.some((x) => x.id === u.id)) return;
    // A unit that has just gone somewhere glides there first (see startGlide); the next unit comes up after that.
    const wait = glideEnd.current - performance.now();
    const now = session.view().myUnits.find((x) => x.id === u.id);
    if (wait > 20 && now && moved && (now.x !== moved.x || now.y !== moved.y)) {
      keepVisible(now);
      cancelAdvance();
      advanceTimer.current = window.setTimeout(() => {
        advanceTimer.current = undefined;
        settle(u.id, pre);
      }, wait + 60);
    } else settle(u.id, pre);
  };
  const setOrders = (u: Unit, orders: Orders | null) => order(u, { type: 'setOrders', unitId: u.id, orders });

  /** Unloads `ids` (null = everything aboard) from `carrier`, landing on the square in `dir` when one was chosen, and says what happened. */
  const finishUnload = (carrier: Unit, ids: number[] | null, dir?: Dir) => {
    const aboard = view.myUnits.filter((c) => c.carriedBy === carrier.id);
    const count = ids === null ? aboard.length : ids.length;
    const r = unloadAndLand(session, carrier.id, ids, dir);
    // Same refresh as act(), also after a partial run (orders cleared, unload done, a later move failed).
    afterOwnAct();
    if (typeof r === 'string') {
      setMessage(r);
      return;
    }
    const cargoType = aboard.find((c) => ids === null || ids.includes(c.id))?.type ?? 'army';
    if (UNIT_STATS[carrier.type].carries.includes('army')) {
      const kind = pluralUnit(cargoType, r.landed);
      if (r.landed === 0) {
        // Say why nothing got out: a unit that has used its move this turn cannot step out until the next one.
        const spent = aboard.some((c) => (ids === null || ids.includes(c.id)) && c.movesLeft <= 0);
        setMessage(`${unitDisplayName(carrier)} landed nothing: ${spent ? 'the units aboard have no moves left this turn (they can get out next turn)' : 'there is no free square beside it to put them on'}.`);
        return;
      }
      setMessage(`${unitDisplayName(carrier)} landed ${r.landed} ${kind}${r.aboard > 0 ? `; ${r.aboard} still aboard` : ''}.`);
    } else {
      // Aircraft do not land anywhere: a carrier's cargo is just woken.
      setMessage(`${unitDisplayName(carrier)} unloaded ${count} ${pluralUnit(cargoType, count)}.`);
    }
  };

  /**
   * Save and Close in the Ferry Route dialog: the changes to existing routes first, then the carrier's own route. Returns
   * the error of the first command the game refuses (the dialog stays open to show it), or null.
   */
  const saveFerry = (u: Unit): string | null => {
    const d = ferryDraft;
    const cmds: SessionCommand[] = [];
    for (const r of view.ferryRoutes) {
      const sq = d.squares[r.id];
      const wait = d.wait[r.id] ?? r.waitFull;
      if (!sq && wait === r.waitFull) continue;
      cmds.push({ type: 'editFerry', routeId: r.id, pickup: sq?.pickup ?? r.pickup.id, drop: sq?.drop ?? r.drop, waitFull: wait });
    }
    const own: SessionCommand[] = [];
    if (d.assign === 'new' && d.fresh) own.push({ type: 'setFerry', unitId: u.id, ferry: { pickup: d.fresh.pickup, drop: d.fresh.drop, ...(d.fresh.waitFull ? { waitFull: true } : {}) } });
    else if (d.assign === null) { if (u.ferry !== undefined) own.push({ type: 'setFerry', unitId: u.id, ferry: null }); }
    else if (typeof d.assign === 'number' && d.assign !== u.ferry) own.push({ type: 'setFerry', unitId: u.id, ferry: { routeId: d.assign } });
    // Other carriers taken off their routes (after the route edits, which need a carrier on the route to check against).
    for (const id of d.removed) cmds.push({ type: 'setFerry', unitId: id, ferry: null });
    // This carrier's own assignment goes last, so a route it joins still exists.
    cmds.push(...own);
    const pre = ready;
    for (const cmd of cmds) {
      const err = session.act(cmd);
      if (err) return err;
    }
    if (cmds.length > 0) {
      setMessage(null);
      afterOwnAct();
      showOwnFights();
      if (session.view().myUnits.some((x) => x.id === u.id)) settle(u.id, pre);
    }
    return null;
  };

  /**
   * Go-to or patrol given by a click: the unit (having made any moves it could) stays selected with its route
   * showing for ROUTE_PAUSE_MS, then the cycle moves on to the next ready unit, as in the original game.
   */
  const giveRoute = (u: Unit, orders: Orders, at: Pos) => {
    if (!act({ type: 'setOrders', unitId: u.id, orders })) return;
    setFrozen(at);
    setNoPath(null);
    const still = session.view().myUnits.find((x) => x.id === u.id);
    if (still) keepVisible(still);
    cancelAdvance();
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = undefined;
      advanceNow.current();
    }, ROUTE_PAUSE_MS);
  };
  // Runs when the route pause ends; reads this render's state. Stays put while a dialog or target mode is open,
  // or when nothing else is ready (the top bar then shows the end-of-turn prompt).
  advanceNow.current = () => {
    if (!playing || target || picker || cityOpen !== null || reports.length > 0 || infoId !== null) return;
    if (selection?.kind !== 'unit') return;
    const now = readyNow();
    // A unit that arrived with moves to spare is still ready: stay with it instead of skipping to the next one.
    if (now.some((u) => u.id === selection.id)) return;
    const next = nextReadyAfter(now, selection.id, nearHint());
    if (next && next.id !== selection.id) selectUnit(next);
    else if (now.length === 0) setSelection(null);
  };

  const cancelGroup = () => {
    setGroup(null);
    setGroupBox(null);
  };
  const toggleGroup = () => {
    if (group) return cancelGroup();
    if (!playing) return;
    setTarget(null);
    setMenu(null);
    setMessage(null);
    setGroup({ step: 'box' });
  };
  /** A box was released (in Group mode, or by Shift+drag): the units inside it become the group. */
  const onBoxDone = (box: GroupBox) => {
    if (!playing || dialogOpen || group?.step === 'order' || group?.step === 'target') return setGroupBox(null);
    const caught = unitsInBox(view, box);
    if (caught.length === 0) {
      setGroupBox(null);
      setMessage('No units of yours in that box.' + (group ? ' Drag again, or press Esc.' : ''));
      return;
    }
    setTarget(null);
    setMenu(null);
    setMessage(null);
    setGroupBox(box); // stays drawn while the order is chosen
    setGroup({ step: 'order', ids: caught.map((u) => u.id) });
  };
  const pickGroupOrder = (id: GroupOrderId) => {
    if (group?.step !== 'order') return;
    const ids = filterGroup(view, group.ids, groupFilter); // units left out by the dialog's checkboxes get nothing
    if (id === 'moveTo') setGroup({ step: 'target', ids });
    else applyGroup(id, ids);
  };
  const changeGroupFilter = (f: GroupFilter) => {
    setGroupFilter(f);
    saveGroupFilter(f);
  };
  /** Gives one order to every unit of the group it is available for, then reports how many took it. */
  const applyGroup = (id: GroupOrderId, ids: number[], at?: Pos) => {
    const eligible = eligibleFor(session.view(), ids, id);
    const pre = ready;
    let nextHeld = held;
    let done = 0;
    for (const u of eligible) {
      if (id === 'hold') {
        if (nextHeld === held) nextHeld = new Set(held);
        nextHeld.add(u.id);
        done++;
        continue;
      }
      if (id === 'escort') {
        // Each warship takes the nearest transport that has no escort yet.
        const v = session.view();
        const tr = escortable(v, u).sort((a, b) => chebyshev(v as unknown as MapLike, u, a) - chebyshev(v as unknown as MapLike, u, b) || a.id - b.id)[0];
        if (tr && act({ type: 'setOrders', unitId: u.id, orders: { kind: 'escort', transportId: tr.id } })) done++;
        continue;
      }
      const cmd: SessionCommand =
        id === 'goHome' ? { type: 'goHome', unitId: u.id }
        : id === 'repair' ? { type: 'goHome', unitId: u.id, repair: true }
        : { type: 'setOrders', unitId: u.id, orders: id === 'sentry' ? { kind: 'sentry' } : id === 'pickup' ? { kind: 'pickup' } : id === 'explore' ? { kind: 'explore' } : id === 'hunt' ? { kind: 'hunt' } : id === 'moveTo' ? { kind: 'goto', target: at! } : null };
      if (act(cmd)) done++;
    }
    cancelGroup();
    if (nextHeld !== held) setHeld(nextHeld);
    // The selected unit may no longer need orders: move the cycle on.
    const selId = selection?.kind === 'unit' && ids.includes(selection.id) ? selection.id : null;
    if (selId !== null) {
      const fresh = readyNow(nextHeld);
      if (!fresh.some((u) => u.id === selId)) {
        const next = nextAfter(selId, pre, fresh) ?? fresh[0];
        if (next) selectUnit(next);
        else setSelection(null);
      }
    }
    const label = GROUP_ORDERS.find((o) => o.id === id)!.label;
    setMessage(`${label} given to ${done} of ${ids.length} ${ids.length === 1 ? 'unit' : 'units'}.`);
  };

  /** A transport with cargo told to move onto open land asks which unit to put ashore there; true when it asked. */
  const offerLanding = (dir: Dir): boolean => {
    if (!selectedUnit) return false;
    const p = step(view as unknown as MapLike, selectedUnit.x, selectedUnit.y, dir);
    if (!p || landersFor(view, selectedUnit, p).length === 0) return false;
    setLandAt({ transportId: selectedUnit.id, dir });
    return true;
  };

  const moveSelected = (dir: number) => {
    if (!selectedUnit) return;
    if (offerLanding(dir as Dir)) return;
    if (act({ type: 'move', unitId: selectedUnit.id, dir: dir as Dir })) {
      const still = session.view().myUnits.find((u) => u.id === selectedUnit.id);
      if (still) {
        // A step that explored new ground has already re-fitted the map (when auto-fit is on).
        if (fitOf(view.me).auto) keepVisible(still);
        else focus(still);
        // Out of moves: move on to the next unit that needs orders, or deselect when none is left (the map
        // stays put) so only End Turn flashes.
        afterStep(still.id, () => settle(still.id, ready));
      }
    }
  };

  /** The Fit button and Z: turns auto-fit back on, forgets the old zoom ceiling and fits now. */
  const requestFit = () => {
    const v = session.view();
    const f = fitOf(v.me);
    f.auto = true;
    f.ceiling = null;
    exploredAt.current.set(v.me, exploredCount(v));
    applyAutoFit(v, selectedUnit ? v.myUnits.find((u) => u.id === selectedUnit.id) ?? null : null);
  };

  /**
   * Ends the turn. The computer players then move in one go, which can take a while on a busy map, so the screen first
   * shows that work is under way (and the End Turn button stops flashing), then the moves run.
   */
  const endTurn = () => {
    if (endingTurn) return;
    setEndingTurn(true);
    // Ending turn 1 starts the fast-forward through the quiet opening (when that is switched on in New Game).
    const opening = view.turn === 1 && getSkipOpening();
    window.setTimeout(() => {
      try {
        if (act({ type: 'endTurn' }) && opening) startFf();
      } finally { setEndingTurn(false); }
    }, 50);
  };
  function startFf() {
    ffRef.current = { turns: 0 };
    setFf(ffRef.current);
  }
  function stopFf() {
    window.clearTimeout(ffTimer.current);
    ffRef.current = null;
    setFf(null);
  }
  /** One End Turn of a fast-forward; a refusal (a unit that cannot end its turn) ends it. */
  function endTurnFast() {
    setEndingTurn(true);
    window.setTimeout(() => {
      try { if (!act({ type: 'endTurn' })) stopFf(); } finally { setEndingTurn(false); }
    }, 30);
  }
  /** Wait: fast-forward until something happens, for when nothing needs orders. */
  const waitForSomething = () => {
    if (endingTurn || ffRef.current) return;
    startFf();
    endTurnFast();
  };
  // Escape stops a fast-forward.
  useEffect(() => {
    if (!ff) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') stopFf(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ff !== null]);

  const doAction = (id: ActionId) => {
    if (!playing) return;
    if (id !== 'info') setInfoId(null);
    if (id === 'endTurn') {
      endTurn();
      return;
    }
    // An aircraft that flew over another unit and stopped on its square must move on before anything else is done: End Turn
    // would refuse it, so Next, Standby and Sentry are held back until it has left.
    if (selectedUnit && (id === 'next' || id === 'skip' || id === 'hold' || id === 'sentry' || id === 'pickup') && sharesSquare(view, selectedUnit)) {
      setMessage(`${UNIT_STATS[selectedUnit.type].name} ${selectedUnit.id} is on an occupied square: move it before moving on.`);
      return;
    }
    // Space and Tab on a unit that has orders just move on, leaving its orders alone.
    if (id === 'next' || ((id === 'skip' || id === 'hold') && selectedUnit?.orders)) {
      const next = nextReadyAfter(ready, selectedUnit?.id ?? null, nearHint());
      if (next) selectUnit(next);
      return;
    }
    if (id === 'fit') {
      requestFit();
      return;
    }
    if (id === 'center') {
      if (selectedPos) focus(selectedPos);
      return;
    }
    const u = selectedUnit;
    if (!u) return;
    if (!availableActions(view, u)[id]) {
      setMessage('That is not available for this unit.');
      return;
    }
    switch (id) {
      case 'skip': {
        const next = [...skipped.filter((x) => x !== u.id), u.id];
        const other = nextAfter(u.id, ready, readyNow(held, next));
        setSkipped(next);
        if (other) selectUnit(other);
        else setSelection(null); // the last ready unit: Standby puts it aside and deselects it
        return;
      }
      case 'hold': {
        const nextHeld = new Set(held).add(u.id);
        const other = nextAfter(u.id, ready, readyNow(nextHeld, skipped));
        setHeld(nextHeld);
        if (other) selectUnit(other);
        else setSelection(null);
        return;
      }
      case 'sentry': return setOrders(u, { kind: 'sentry' });
      case 'pickup': return setOrders(u, { kind: 'pickup' });
      case 'explore': return setOrders(u, { kind: 'explore' });
      case 'hunt': return setOrders(u, { kind: 'hunt' });
      case 'repair': return order(u, { type: 'goHome', unitId: u.id, repair: true });
      case 'clearOrders': return setOrders(u, null);
      case 'airbase':
        if (window.confirm('Turn this unit into an Airbase? It cannot move again or change back.')) order(u, { type: 'buildAirbase', unitId: u.id });
        return;
      case 'sabotage': return order(u, { type: 'sabotage', unitId: u.id });
      case 'hurt': return order(u, { type: 'hurtGarrison', unitId: u.id });
      case 'incite':
        if (window.confirm('Try to incite a revolt? It succeeds only about one time in four, and a failed attempt costs you the spy.')) order(u, { type: 'incite', unitId: u.id });
        return;
      case 'goHome': return order(u, { type: 'goHome', unitId: u.id });
      case 'disband':
        if (window.confirm('Disband this unit?')) order(u, { type: 'disband', unitId: u.id });
        return;
      case 'info':
        setInfoId(u.id);
        return;
      case 'moveTo':
      case 'patrol':
      case 'escort':
        setTarget(id);
        setMessage(null);
        return;
      case 'ferry':
        setFerryDraft(emptyFerryDraft());
        setFerryError(null);
        setPicker('ferry');
        return;
      case 'resumeFerry': return order(u, { type: 'resumeFerry', unitId: u.id });
      case 'resumePatrol': return u.lastPatrol ? setOrders(u, u.lastPatrol) : undefined;
      case 'load':
      case 'unload':
        setPicker(id);
        return;
    }
  };

  /**
   * Why the next patrol waypoint `p` cannot be added, or null. Aircraft must start at a base and keep enough fuel to
   * fly every leg and get back to it; other units need a known way to it.
   */
  const patrolWaypointProblem = (u: Unit, start: Pos, legs: readonly Pos[], p: Pos): string | null => {
    const g = view as unknown as MapLike;
    const prev = legs.length > 0 ? legs[legs.length - 1] : start;
    if (UNIT_STATS[u.type].domain === 'air') {
      const atBase = u.carriedBy !== null || view.knownCities.some((c) => c.x === start.x && c.y === start.y && (c.owner === view.me || (c.owner !== null && view.allies.includes(c.owner))));
      if (!atBase) return 'An aircraft patrol must start in a city or on a carrier.';
      const stops = [start, ...legs, p, start];
      let total = 0;
      for (let i = 1; i < stops.length; i++) total += chebyshev(g, stops[i - 1], stops[i]);
      const fuel = u.fuel ?? 0;
      return total > fuel ? `Out of range: that waypoint needs ${total} fuel to fly the route and get back (it has ${fuel}).` : null;
    }
    return findPath(pathMapFromView(view), { type: u.type, x: prev.x, y: prev.y }, p) === null ? 'No known way to that square.' : null;
  };

  /** Closes the circuit being drawn: the unit sails the corners in order, then back to where it started, and round again. */
  const finishCircuit = () => {
    if (!selectedUnit || !patrolLegs || patrolLegs.length === 0) return;
    const legs = patrolLegs;
    const last = legs[legs.length - 1];
    setTarget(null);
    giveRoute(selectedUnit, { kind: 'patrol', a: { x: selectedUnit.x, y: selectedUnit.y }, b: last, toB: true, loop: legs, leg: 0 }, last);
  };

  const onSquare = (p: Pos) => {
    if (!playing || dialogOpen) return;
    const explored = view.terrain[p.y * view.width + p.x] !== null;
    if (group) {
      // Group mode swallows clicks: only the Move To square is meaningful.
      if (group.step !== 'target') return;
      if (!explored) {
        setMessage('That square has not been explored.');
        return;
      }
      applyGroup('moveTo', group.ids, p);
      return;
    }
    if (target && selectedUnit) {
      if (!explored) {
        setMessage('That square has not been explored.');
        return;
      }
      const mode = target;
      const air = selectedUnit.type === 'airCargo';
      const ownBase = air ? view.myUnits.find((u) => u.type === 'airbase' && u.x === p.x && u.y === p.y) : undefined;
      if (mode === 'ferryPickup') {
        const city = friendlyCities(view).find((c) => c.x === p.x && c.y === p.y);
        // An air route may also pick up at an Airbase, written as a negative number.
        const pickup = city ? city.id : ownBase ? -ownBase.id - 1 : undefined;
        if (pickup === undefined) {
          setMessage(air ? 'Click your city or Airbase, or an ally\'s city, for the pickup (Esc cancels).' : 'Click your city or an ally\'s for the pickup (Esc cancels).');
          return;
        }
        setFerryPlan((plan) => ({ ...(plan ?? {}), pickup, note: undefined }));
        setTarget('ferryDrop');
        setMessage(null);
        return;
      }
      if (mode === 'ferryDrop') {
        const plan = ferryPlan;
        if (!plan || plan.pickup === undefined) return setTarget(null);
        // The squares go into the dialog's draft; nothing changes in the game until Save and Close.
        // The ship sails to the drop square, so it must be water (or a city of yours); cargo goes ashore from there.
        const ground = view.terrain[p.y * view.width + p.x];
        const friendlyCity = view.knownCities.some((c) => c.x === p.x && c.y === p.y && (c.owner === view.me || (c.owner !== null && view.allies.includes(c.owner))));
        const dropGround = air || UNIT_STATS[selectedUnit.type].domain === 'land' ? 'land' : 'water';
        if (ground !== dropGround && !friendlyCity && !ownBase) {
          setFerryPlan({ ...plan, note: air ? 'The drop square must be land, a friendly city or an Airbase.' : 'The drop square must be a ' + (dropGround === 'land' ? 'land tile' : 'sea tile') + ' (or a friendly city).' + (dropGround === 'land' ? '' : ' Pick the water beside the coast where the cargo should land.') });
          return;
        }
        const squares = { pickup: plan.pickup, drop: { x: p.x, y: p.y } };
        setFerryDraft((d) => plan.edit !== undefined
          ? { ...d, squares: { ...d.squares, [plan.edit!]: squares } }
          : { ...d, assign: 'new', fresh: { ...squares, waitFull: d.fresh?.waitFull ?? false } });
        setTarget(null);
        setFerryPlan(null);
        setPicker('ferry');
        return;
      }
      if (mode === 'unloadTo') {
        const job = unloadTo;
        const ship = job ? view.myUnits.find((u) => u.id === job.transportId) : undefined;
        if (!job || !ship) return setTarget(null);
        const dir = DIRS.findIndex(([dx, dy]) => {
          const q = normalize(view as unknown as MapLike, ship.x + dx, ship.y + dy);
          return q !== null && q.x === p.x && q.y === p.y;
        }) as Dir;
        const first = job.ids?.[0] ?? view.myUnits.find((u) => u.carriedBy === ship.id)?.id;
        if (dir < 0 || first === undefined || !landingDirs(view, ship, first).includes(dir)) {
          setMessage('The units cannot land there. Click one of the green squares (Esc cancels).');
          return;
        }
        setTarget(null);
        setUnloadTo(null);
        finishUnload(ship, job.ids, dir);
        return;
      }
      if (mode === 'escort') {
        // The click must land on one of your transports (at sea or in a city); anything else keeps waiting.
        // With several transports on the square, the first one that has no escort yet is taken.
        const here = view.myUnits.filter((t) => t.type === 'transport' && t.carriedBy === null && t.x === p.x && t.y === p.y);
        const free = escortable(view, selectedUnit);
        const tr = here.find((t) => free.some((f) => f.id === t.id));
        if (!tr) {
          setMessage(here.length > 0 ? 'That transport already has an escort. Click another one (Esc cancels).' : 'Click one of your transports to escort (Esc cancels).');
          return;
        }
        setTarget(null);
        const unit = selectedUnit;
        const info = `${unitDisplayName(unit)} escorts ${unitDisplayName(tr)}.`;
        setOrders(unit, { kind: 'escort', transportId: tr.id });
        if (session.view().myUnits.find((x) => x.id === unit.id)?.orders?.kind === 'escort') setMessage(info);
        return;
      }
      if (mode === 'patrol') {
        // Every click is a waypoint; the start (the city, carrier or square the unit stands on) or Done closes the route.
        const legs = patrolLegs ?? [];
        const start: Pos = { x: selectedUnit.x, y: selectedUnit.y };
        if (p.x === start.x && p.y === start.y) {
          if (legs.length === 0) setMessage('Click a waypoint first; the patrol returns to its start by itself.');
          else finishCircuit();
          return;
        }
        const last = legs[legs.length - 1];
        if (last && last.x === p.x && last.y === p.y) return;
        const check = patrolWaypointProblem(selectedUnit, start, legs, p);
        if (check) {
          setMessage(check);
          return;
        }
        setMessage(null);
        setPatrolLegs([...legs, { x: p.x, y: p.y }]);
        return;
      }
      setTarget(null);
      giveRoute(selectedUnit, { kind: 'goto', target: p }, p);
      return;
    }
    if (selectedUnit) {
      const landDir = dirTo(view, selectedUnit, p);
      if (landDir !== null && offerLanding(landDir)) return;
    }
    // An Airbase never moves, so with one selected a click elsewhere selects, as with nothing selected.
    const orderer = selectedUnit && selectedUnit.type !== 'airbase' ? selectedUnit : null;
    if (selectedUnit && targets.some((t) => t.x === p.x && t.y === p.y)) {
      const dir = dirTo(view, selectedUnit, p);
      if (dir !== null) return moveSelected(dir);
    }
    // Your own city opens its screen when nothing is selected, or when the selected unit stands in it.
    const own = view.myCities.find((c) => c.x === p.x && c.y === p.y);
    if (own && (!orderer || (orderer.x === own.x && orderer.y === own.y))) {
      // With nothing selected the city is selected too, so the side panel shows its picture, strength and garrison.
      if (!orderer) setSelection({ kind: 'city', id: own.id });
      return openCity(own.id);
    }
    const city = view.knownCities.find((c) => c.x === p.x && c.y === p.y);
    // Units of ours inside an ally's city, or a spy inside an enemy's: clicking the square selects them one by one, then the city itself.
    if (city && city.owner !== view.me) {
      const inside = view.myUnits.filter((u) => u.x === p.x && u.y === p.y && u.carriedBy === null).sort((a, b) => a.id - b.id);
      const at = selectedUnit ? inside.findIndex((u) => u.id === selectedUnit.id) : -1;
      if (inside.length > 0 && (!orderer || at >= 0)) {
        if (at + 1 < inside.length) return setSelection({ kind: 'unit', id: inside[at + 1].id });
        return setSelection({ kind: 'city', id: city.id });
      }
    }
    if (city && !orderer) return setSelection({ kind: 'city', id: city.id });
    if (city && orderer) {
      // A city click with a unit selected is an order: go into an own city, or move up to a hostile one.
      if (city.owner === view.me || (city.owner !== null && view.allies.includes(city.owner))) return giveRoute(orderer, { kind: 'goto', target: p }, p);
      if (dirTo(view, orderer, p) !== null) {
        setMessage('That unit cannot attack this city now.');
        return;
      }
      const approach = approachSquare(view, orderer, p);
      if (approach === null) {
        setNoPath(p);
        return;
      }
      return giveRoute(orderer, { kind: 'goto', target: approach }, p);
    }
    // Stacking rule: clicking a square with several of your units selects them one after another.
    const stack = view.myUnits.filter((u) => u.x === p.x && u.y === p.y && u.carriedBy === null).sort((a, b) => a.id - b.id);
    const stackAt = selectedUnit ? stack.findIndex((u) => u.id === selectedUnit.id) : -1;
    const unit = stackAt >= 0 && stack.length > 1 ? stack[(stackAt + 1) % stack.length] : stack[0];
    // A host with room for the selected unit (a carrier for a fighter, a transport for an army) is a boarding
    // order, not a selection. Press Esc first to select the host itself.
    if (unit && orderer && stackAt < 0 && explored && stack.some((h) => h.id !== orderer.id && h.type !== 'airCargo'
      && hostHasRoom(h, view.myUnits.filter((c) => c.carriedBy === h.id), orderer.type))) {
      return giveRoute(orderer, { kind: 'goto', target: p }, p);
    }
    // Stacking rule: with a unit selected that is not part of this stack, a click on the square is an order to join it
    // (when there is room; a full stack just selects as before).
    if (unit && orderer && stackAt < 0 && explored && view.rules.stacking
      && UNIT_STATS[orderer.type].domain !== 'air' && view.terrain[p.y * view.width + p.x] !== 'city'
      && !stack.some((u) => UNIT_STATS[u.type].domain === 'air')) {
      const limit = stackLimitOf(UNIT_STATS[orderer.type].domain);
      const total = stackCountOf([...stack, ...view.allyUnits.filter((a) => a.x === p.x && a.y === p.y)]);
      if (total < limit) return giveRoute(orderer, { kind: 'goto', target: p }, p);
    }
    if (unit) return setSelection({ kind: 'unit', id: unit.id });
    // An ally's unit here: show what it is. With a unit selected the click stays an order if that unit can go there.
    const ally = view.allyUnits.find((a) => a.x === p.x && a.y === p.y);
    if (ally && !(orderer && explored && planPath(view, orderer, p).path !== null)) return setSelection({ kind: 'ally', id: ally.id });
    // An enemy unit seen here: say what it is (with nothing selected the panel shows it; otherwise the click is still an order).
    const foe = view.enemies.filter((e) => e.x === p.x && e.y === p.y)
      .sort((a, b) => Number(b.visibleNow) - Number(a.visibleNow) || b.turnSeen - a.turnSeen)[0];
    if (foe && !orderer) return setSelection({ kind: 'enemy', id: foe.markerId });
    if (foe) setMessage(`${UNIT_STATS[foe.type].name} of ${view.players[foe.owner].name}${foe.visibleNow ? '' : ' (last seen)'}`);
    if (orderer && explored) return giveRoute(orderer, { kind: 'goto', target: p }, p);
    setSelection(null);
  };

  /** Double-click on one of your units outside a city opens its info dialog. */
  const onDouble = (p: Pos) => {
    if (!playing || target || group || dialogOpen) return;
    if (view.knownCities.some((c) => c.x === p.x && c.y === p.y)) return;
    const unit = view.myUnits.find((u) => u.x === p.x && u.y === p.y && u.carriedBy === null);
    if (!unit) return;
    setSelection({ kind: 'unit', id: unit.id });
    setInfoId(unit.id); // after the selection change, which clears it
  };

  const onContext = (_p: Pos, client: { x: number; y: number }) => {
    if (!playing || dialogOpen) return;
    if (group) return cancelGroup();
    if (target) {
      setTarget(null);
      return;
    }
    if (!selectedUnit) return;
    setMenu({
      x: Math.max(0, Math.min(client.x, window.innerWidth - MENU_W)),
      y: Math.max(0, Math.min(client.y, window.innerHeight - MENU_H)),
    });
  };

  const onHover = (p: Pos | null) => {
    setHover((prev) => (prev?.x === p?.x && prev?.y === p?.y ? prev : p));
    // The preview held back after an order resumes once the pointer reaches another square.
    if (frozen && !samePos(frozen, p)) setFrozen(null);
    if (noPath && !samePos(noPath, p)) setNoPath(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (replay) {
        // During the replay only these keys do anything: Space and Enter go to the next fight, Esc ends the replay.
        if (e.key === 'Escape') {
          e.preventDefault();
          finishReplay();
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          advanceReplay();
        }
        return;
      }
      if (dialogOpen) return; // the city screen and the reports take their own keys
      const tag = (e.target as HTMLElement).tagName;
      // Keys typed into form controls or focused buttons keep their native behavior.
      if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(tag)) return;
      const a = keyToAction(e.key, e.code);
      if (!a) return;
      if (a.kind === 'escape') {
        e.preventDefault();
        if (group) cancelGroup();
        else if (menu) setMenu(null);
        else if (info) setInfoId(null);
        else if (picker) setPicker(null);
        else if (landAt) setLandAt(null);
        else if (target === 'ferryPickup' || target === 'ferryDrop') { setTarget(null); setFerryPlan(null); setPicker('ferry'); }
        else if (target) setTarget(null);
        else setSelection(null);
        return;
      }
      if (picker || landAt || info) return; // the picker and the info dialog are modal
      if (a.kind === 'arrow' && selectedUnit && playing) {
        e.preventDefault();
        moveSelected(a.dir);
        return;
      }
      if (a.kind === 'arrow') {
        e.preventDefault();
        return setCam(pan(cam, -a.dx * cam.tile, -a.dy * cam.tile));
      }
      if (!playing) return;
      if (a.kind === 'move') {
        if (selectedUnit) {
          e.preventDefault();
          moveSelected(a.dir);
        }
      } else if (a.kind === 'action') {
        // Space and Tab would otherwise scroll or move focus.
        e.preventDefault();
        // An action key dismisses an open menu and cancels target mode before acting.
        setMenu(null);
        setTarget(null);
        cancelGroup();
        doAction(a.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Minimap, with the selected unit or city blinking on it so you can tell where in the world it is. The blink has its own
  // timer: only the minimap is redrawn, not the whole screen.
  const minimapMarker = playing ? selectedPos : null;
  useEffect(() => {
    const c = document.querySelector('canvas.minimap') as HTMLCanvasElement | null;
    if (!c) return;
    const { w, h } = viewport();
    const ping = replay ? replay.steps[replay.index].at : null;
    const draw = (on: boolean) => drawMinimap(c.getContext('2d')!, view, colors, c.width, c.height, cam, w, h, ping, on ? minimapMarker : null);
    draw(true);
    if (!minimapMarker) return;
    let on = true;
    const id = window.setInterval(() => { on = !on; draw(on); }, 400);
    return () => window.clearInterval(id);
  }, [view, cam.x, cam.y, cam.tile, replay?.index, replay !== null, minimapMarker?.x, minimapMarker?.y]);

  const lookup = {
    unit: (id: number) => session.unitInfo(view.me, id),
    city: (id: number) =>
      view.myCities.find((c) => c.id === id)?.name ?? view.knownCities.find((c) => c.id === id)?.name,
  };
  // Rebuilt only when the view changes, so the log component below skips blink-free re-renders.
  const logLines = useMemo(
    () => session.log(view.me)
      .map((entry) => ({ turn: entry.turn, text: describeEvent(entry.event, view.me, names, lookup) }))
      .filter((l): l is LogLine => l.text !== null)
      .slice(-40)
      .reverse(),
    [view],
  );

  // Reports: battles others started since your last turn (from the log), and recent enemy sightings (from fog).
  const battles = useMemo(() => battlesAgainstMe(session.log(view.me), view.me, names, lookup, view.allies), [view]);
  const sightings = useMemo(() => recentSightings(view, names), [view]);
  const sentries = useMemo(() => sentryLines(view), [view]);
  // Which way each of your units last moved, so a ship or aircraft picture can face the way it is going.
  const headingLeft = useMemo(() => unitsHeadingLeft(session.log(view.me), view.width, view.wrap, view.me), [view]);
  /** Centers the map on a square from a report and flashes it for a few seconds. */
  const pendingFights = replay ? replay.steps.slice(replay.index + (playedStep >= replay.index ? 1 : 0)) : undefined;
  const showAt = (p: Pos, fight?: Fight) => {
    // The reports dialog sits mid-screen, so put the square in the left third instead of dead centre.
    const { w, h } = viewport();
    // A battle is zoomed in on and played out again (never zooming out), with its sounds.
    const tile = fight ? Math.max(camNow.current.tile, REPLAY_TILE) : camNow.current.tile;
    setCam(centerOn({ ...camNow.current, tile }, p.x + (w / tile) * 0.2, p.y, w, h));
    if (fight) {
      runFx([fight], REPLAY_FX_MS);
      play('shot');
      window.setTimeout(() => { if (fight.destroyed || fight.captured) play('explosion'); }, REPLAY_FX_MS * SHOT_SHARE);
    }
    setFlash(p);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 3000);
  };
  // Stable handlers so the memoised side panel is not re-rendered by hover or camera changes.
  const openBase = (id: number) => {
    setMessage(null);
    setDialogError(null);
    setInfoId(null);
    setMenu(null);
    setPicker(null);
    setTarget(null);
    setBaseOpen(id);
  };
  const latest = useRef({ doAction, act, openCity, openBase, select: (id: number) => setSelection({ kind: 'unit', id }) });
  latest.current = { doAction, act, openCity, openBase, select: (id: number) => setSelection({ kind: 'unit', id }) };
  const stable = useMemo(() => ({
    onAction: (id: ActionId) => latest.current.doAction(id),
    onSelectUnit: (id: number) => latest.current.select(id),
    onSelectEnemy: (id: number) => setSelection({ kind: 'enemy', id }),
    onSelectAlly: (id: number) => setSelection({ kind: 'ally', id }),
    onOpenCity: (id: number) => latest.current.openCity(id),
    onBaseRoutes: (id: number) => latest.current.openBase(id),
    onProduction: (cityId: number, unitType: UnitType | null) => { latest.current.act({ type: 'setProduction', cityId, unitType }); },
  }), []);
  const groupHint = !playing || !group ? null
    : group.step === 'box' ? message ?? 'Group: drag a box over your units (Esc cancels).'
    : group.step === 'target' ? `Move To for ${group.ids.length} ${group.ids.length === 1 ? 'unit' : 'units'}: click a square (Esc cancels).`
    : `${group.ids.length} ${group.ids.length === 1 ? 'unit' : 'units'} in the box.`;
  const nothingLeft =view.myUnits.length === 0 && view.myCities.length === 0;
  const allMoved = playing && ready.length === 0 && !nothingLeft;
  const endTurnBlinks = playing && ready.length === 0;
  const current = view.players[view.currentPlayer];

  const pickerUnit = picker && selectedUnit ? selectedUnit : null;
  const cargo = pickerUnit ? view.myUnits.filter((c) => c.carriedBy === pickerUnit.id).sort((a, b) => a.id - b.id) : [];

  /** Saves under the game's own name when it has one (and `keepName`), otherwise asks for a name first. */
  const save = (keepName: boolean) => {
    const name = keepName ? session.name : window.prompt('Save name?', session.name === 'autosave' ? 'My game' : session.name);
    if (!name) return;
    session.saveAs(name)
      .then(() => setMessage(`Saved as "${name}".`))
      .catch((e) => setMessage(`Save failed: ${(e as Error).message}`));
  };

  /** Saves (under the game's own name, or one asked for now), then leaves; a cancelled name or a failed save stays in the game. */
  const saveThenQuit = () => {
    const name = session.name !== 'autosave' ? session.name : window.prompt('Save name?', 'My game');
    if (!name) return;
    session.saveAs(name).then(onQuit).catch((e) => { setQuitAsk(false); setMessage(`Save failed: ${(e as Error).message}`); });
  };

  return (
    <div class={dialogOpen ? 'game modal' : 'game'}>
      <header class="topbar">
        <span title={view.wrap ? 'This map wraps east-west' : 'This map does not wrap'}>Turn {view.turn}</span>
        <span><span class="swatch" style={{ background: colors[view.currentPlayer] }} /> <Flag name={current.name} /> {current.name}</span>
        <OrdersMenu view={view} unit={playing ? selectedUnit : null} at={null} onAction={doAction} onClose={() => {}} />
        <button onClick={(e) => { blur(e); save(session.name !== 'autosave'); }}>Save</button>
        <button onClick={(e) => { blur(e); save(false); }}>Save As…</button>
        <button onClick={(e) => { blur(e); downloadSave(session.toSave()); session.markSaved(); }}>Export</button>
        <button onClick={(e) => { blur(e); setManualOpen(true); }}>Manual</button>
        <WhatsNewButton news={whatsNew} />
        <button onClick={(e) => { blur(e); setSoundOpen(true); }}>Settings</button>
        <button
          title="Give up this game: all your units are lost and your cities go neutral"
          disabled={!playing}
          onClick={(e) => { blur(e); if (window.confirm('Resign? All your units are lost and your cities become neutral. This cannot be undone.')) act({ type: 'resign' }); }}
        >Resign</button>
        <button onClick={(e) => { blur(e); if (session.unsaved) setQuitAsk(true); else onQuit(); }}>Quit</button>
        <span class="topbar-right">
          {target === 'patrol' && <button class="primary" disabled={!patrolLegs || patrolLegs.length === 0} onClick={(e) => { blur(e); finishCircuit(); }}>Done: return to start</button>}
          {target === 'patrol' && <span class="message" role="status">{!patrolLegs || patrolLegs.length === 0 ? 'Patrol: click the first waypoint (Esc cancels).' : `Patrol: ${patrolLegs.length} waypoint${patrolLegs.length === 1 ? '' : 's'}. Click the next one, or the start (or Done) to finish. It returns to the start and repeats (Esc cancels).`}{selectedUnit?.fuel != null ? ` Fuel ${selectedUnit.fuel}.` : ''}</span>}
          {!target && playing && selectedUnit && selectedUnit.orders === null && selectedUnit.lastPatrol && (() => {
            // An interrupted patrol: say why (from the log) and offer to carry on, right here instead of in the side panel.
            const log = session.log(view.me);
            let why = 'interrupted';
            for (let i = log.length - 1; i >= 0 && i >= log.length - 200; i--) {
              const e = log[i].event;
              if (e.type === 'ordersEnded' && e.unitId === selectedUnit.id) {
                why = e.reason === 'enemySighted' ? 'enemy sighted' : e.reason === 'blocked' ? 'path blocked' : e.reason === 'returning' ? 'low on fuel' : 'interrupted';
                break;
              }
            }
            return (
              <>
                <span class="message" role="status">{unitDisplayName(selectedUnit)}: patrol stopped ({why}).</span>
                <button class="primary blink" onClick={(e) => { blur(e); doAction('resumePatrol'); }}>Resume Patrol (K)</button>
              </>
            );
          })()}
          {target && target !== 'patrol' && <span class="message" role="status">{(target === 'escort' || target === 'unloadTo') && message ? message : target === 'unloadTo' ? 'Unload: click one of the green squares to land on (Esc cancels).' : target === 'escort' ? 'Escort: click one of your transports (Esc cancels).' : target === 'ferryPickup' ? (selectedUnit?.type === 'airCargo' ? 'Air route: click the pickup city or Airbase (Esc cancels).' : 'Ferry route: click the pickup city (Esc cancels).') : target === 'ferryDrop' ? (selectedUnit?.type === 'airCargo' ? 'Air route: click the drop square (Esc cancels).' : 'Ferry route: click the drop square (Esc cancels).') : `${target === 'moveTo' ? 'Move to' : 'Patrol to'}: click a square (Esc cancels).`}</span>}
          {!target && groupHint && <span class="message" role="status">{groupHint}</span>}
          {!target && !groupHint && message && <span class="message" role="status">{message}</span>}
          {!target && !groupHint && !message && playing && nothingLeft && <span class="message" role="status">You have no cities or units left.</span>}
          {!target && !groupHint && !message && allMoved && <span class="message" role="status">All units have moved. Press Enter or click End Turn.</span>}
          {session.saveError && <span class="error" role="alert">{session.saveError}</span>}
          {ff && <span class="message working" role="status"><span class="spinner" aria-hidden="true" /> Advancing to the next event… turn {view.turn} <button onClick={(e) => { blur(e); stopFf(); }}>Stop (Esc)</button></span>}
          {endingTurn && !ff && <span class="message working" role="status"><span class="spinner" aria-hidden="true" /> Computer players are moving…</span>}
          {playing && !ff && !endingTurn && ready.length === 0 && (
            <button title="End turns for you until something happens: a unit is produced, an enemy comes into sight, a fight, or a unit needs orders" onClick={(e) => { blur(e); waitForSomething(); }}>Advance Time</button>
          )}
          <button class={endTurnBlinks && !endingTurn ? 'primary blink' : 'primary'} onClick={(e) => { blur(e); play('click'); endTurn(); }} disabled={!playing || endingTurn}>End Turn</button>
        </span>
      </header>
      <div class={target === 'ferryPickup' || target === 'ferryDrop' ? 'mapcol ferry-pick' : 'mapcol'}>
        {(target === 'ferryPickup' || target === 'ferryDrop') && (() => {
          const pickupCity = pickupPlace(view, ferryPlan?.pickup);
          const air = selectedUnit?.type === 'airCargo';
          const what = air ? 'an air route' : 'a ferry route';
          return (
            <div class={air ? 'ferry-banner air-route' : 'ferry-banner'} role="status">
              <span>
                {air ? '\u{1FA82}' : '⚓'} <strong>{ferryPlan?.edit !== undefined ? `Changing ${what}` : `Setting up ${what}`}</strong> (not a move order)
                {' — '}
                {target === 'ferryPickup'
                  ? air ? 'Step 1 of 2: click the PICKUP city or Airbase, where the plane loads.' : 'Step 1 of 2: click the PICKUP city, where the ship loads.'
                  : `${pickupCity ? `Pickup: ${pickupCity.name}. ` : ''}${ferryPlan?.edit !== undefined || !pickupCity ? 'Step 2 of 2: ' : ''}${air ? 'Click the DROP: a city or Airbase to fly troops and Armor there, or open LAND to parachute troops.' : 'Click a SEA square for the drop, where the ship stops and puts the cargo ashore.'}`}
                {ferryPlan?.note && <strong class="error" role="alert"> {ferryPlan.note}</strong>}
              </span>
              <button onClick={(e) => { blur(e); setTarget(null); setFerryPlan(null); setPicker('ferry'); }}>Back to the dialog (Esc)</button>
            </div>
          );
        })()}
        <StatusLine
          unit={playing ? selectedUnit : null} onFit={requestFit} onCenter={() => { if (selectedPos) focus(selectedPos); }} prodMap={prodMap} onToggleProdMap={() => setProdMap(!prodMap)}
          routesMap={routesMap} onToggleRoutes={() => setRoutesMap(!routesMap)}
          onUnits={() => { setTarget(null); setMenu(null); setUnitsOpen(true); }}
          onReports={() => { setTarget(null); setMenu(null); setReportTab(battles.length > 0 ? 'combat' : 'status'); }}
          battleCount={battles.length}
          groupActive={group !== null} onGroup={toggleGroup}
          canDeselect={selection !== null} onDeselect={() => { setTarget(null); setSelection(null); }}
        />
        <MapCanvas
          view={view} cam={cam} setCam={setCamRaw} selected={selectedPos} targets={targets} colors={colors}
          onSquare={onSquare} onDouble={onDouble} onHover={onHover} onContext={onContext}
          activeId={playing ? selectedUnit?.id ?? null : null} blinkActive={playing}
          path={preview?.path ?? null} pathOk={preview?.ok ?? true} pathLabel={preview?.label ?? null} pathTarget={preview ? hover : null}
          route={route?.path ?? null} routeLabel={route?.label ?? null} patrols={patrols} productionMap={prodMap} flash={flash} sightings={newSightings} fx={fx} glide={glide} pending={pendingFights} headingLeft={headingLeft} cityRoutes={cityRoutes} ferryRoutes={ferryRoutes} attack={attack} landing={landing}
          onZoom={() => { fitOf(view.me).auto = false; }}
          boxMode={playing && group?.step === 'box'} groupBox={groupBox} onBox={setGroupBox} onBoxDone={onBoxDone}
        />
        {replay && (
          <div class="replay-bar" role="status">
            <span class="replay-text">
              {replay.steps[replay.index].text}
              {(() => {
                const near = placeNote(replay.steps[replay.index].at, view.knownCities, (a, b) => chebyshev(view as unknown as MapLike, a, b));
                const at = replay.steps[replay.index].at;
                return <span class="muted"> {near ? `${near}, ` : ''}at {at.x},{at.y}</span>;
              })()}
            </span>
            <span class="muted">{replay.index + 1} of {replay.steps.length + replay.more}</span>
            <button disabled={replay.index === 0} title="The previous battle" onClick={(e) => { blur(e); stepReplay(true); }}>Back</button>
            <button title="Play this battle again" onClick={(e) => { blur(e); stepReplay(false); }}>Replay</button>
            {getReplayPace() !== 'manual' && (
              <button onClick={(e) => { blur(e); setReplayPaused(!replayPaused); }}>{replayPaused ? 'Resume' : 'Pause'}</button>
            )}
            <button class="primary" onClick={(e) => { blur(e); advanceReplay(); }}>{replay.index + 1 < replay.steps.length ? 'Next' : 'Done'}</button>
            <button onClick={(e) => { blur(e); finishReplay(); }}>Skip</button>
          </div>
        )}
      </div>
      <div class="side">
        <canvas class="minimap" width={200} height={140} onClick={(e) => {
          const r = (e.target as HTMLCanvasElement).getBoundingClientRect();
          const x = Math.floor(((e.clientX - r.left) / r.width) * view.width);
          const y = Math.floor(((e.clientY - r.top) / r.height) * view.height);
          focus({ x, y });
        }} />
        <SidePanel
          view={view}
          myColor={colors[view.me]}
          enemyColor={selection?.kind === 'enemy' ? colors[view.enemies.find((e) => e.markerId === selection.id)?.owner ?? view.me] : colors[view.me]}
          allyColor={selection?.kind === 'ally' ? colors[view.allyUnits.find((a) => a.id === selection.id)?.owner ?? view.me] : colors[view.me]}
          selection={selection}
          onSelectUnit={stable.onSelectUnit}
          onSelectEnemy={stable.onSelectEnemy}
          onSelectAlly={stable.onSelectAlly}
          onProduction={stable.onProduction}
          onAction={stable.onAction}
          onOpenCity={stable.onOpenCity}
          onBaseRoutes={stable.onBaseRoutes}
          readyCount={ready.length}
        />
        <GameLog lines={logLines} />
      </div>
      {info && selectedUnit && playing && (
        <div class="overlay">
          <UnitInfo
            key={selectedUnit.id} view={view} unit={selectedUnit}
            onRename={(name) => { act({ type: 'renameUnit', unitId: selectedUnit.id, name: name.trim() === '' ? null : name.trim() }); }}
            onOrders={(at) => setMenu({
              x: Math.max(0, Math.min(at.x, window.innerWidth - MENU_W)),
              y: Math.max(0, Math.min(at.y, window.innerHeight - MENU_H)),
            })}
            onClose={() => setInfoId(null)}
          />
        </div>
      )}
      {menu && selectedUnit && (
        <OrdersMenu view={view} unit={selectedUnit} at={menu} onAction={doAction} onClose={() => setMenu(null)} />
      )}
      {playing && group?.step === 'order' && !dialogOpen && (
        <GroupDialog view={view} unitIds={group.ids} onPick={pickGroupOrder} onCancel={cancelGroup} filter={groupFilter} onFilter={changeGroupFilter} />
      )}
      {pickerUnit && picker === 'load' && (
        <div class="overlay">
          <UnitPicker
            title={`Load onto ${UNIT_STATS[pickerUnit.type].name} #${pickerUnit.id}`}
            units={loadCandidates(view, pickerUnit)}
            room={Math.max(0, cargoCapacity(pickerUnit) - cargoUsed(cargo))}
            onCancel={() => setPicker(null)}
            onConfirm={(ids) => {
              if (ids.length === 0) return;
              setPicker(null);
              act({ type: 'load', transportId: pickerUnit.id, unitIds: ids });
            }}
          />
        </div>
      )}
      {pickerUnit && picker === 'ferry' && (
        <div class="overlay">
          <FerryDialog
            view={view}
            unit={pickerUnit}
            draft={ferryDraft}
            error={ferryError}
            onDraft={setFerryDraft}
            onCancel={() => { setPicker(null); setFerryDraft(emptyFerryDraft()); setFerryError(null); }}
            onSave={() => {
              const err = saveFerry(pickerUnit);
              if (err) setFerryError(err);
              else { setPicker(null); setFerryDraft(emptyFerryDraft()); setFerryError(null); }
            }}
            onPickSquares={(routeId) => {
              setPicker(null);
              // Starting from where the carrier stands: a friendly city, or (Air Transport) the Airbase it is parked at.
              const city = friendlyCities(view).find((c) => c.x === pickerUnit.x && c.y === pickerUnit.y);
              const base = pickerUnit.type === 'airCargo' ? airbaseUnder(view, pickerUnit) : undefined;
              const here = routeId !== null ? undefined : city ? city.id : base ? -base.id - 1 : undefined;
              setFerryPlan({ ...(routeId !== null ? { edit: routeId } : {}), ...(here !== undefined ? { pickup: here } : {}) });
              setTarget(here !== undefined ? 'ferryDrop' : 'ferryPickup');
              setMessage(null);
            }}
          />
        </div>
      )}
      {landAt && (() => {
        const ship = view.myUnits.find((u) => u.id === landAt.transportId);
        const at = ship ? step(view as unknown as MapLike, ship.x, ship.y, landAt.dir) : null;
        const landers = ship && at ? landersFor(view, ship, at) : [];
        if (!ship || landers.length === 0) return null;
        return (
          <div class="overlay">
            <UnitPicker
              title={`Land from ${unitDisplayName(ship)} on this square`}
              units={landers}
              single
              onCancel={() => setLandAt(null)}
              onConfirm={(ids) => {
                if (ids.length === 0) return;
                setLandAt(null);
                const err = landOnSquare(session, ship.id, ids[0], landAt.dir);
                afterOwnAct();
                setMessage(err ?? `${unitDisplayName(landers.find((u) => u.id === ids[0])!)} landed.`);
              }}
            />
          </div>
        );
      })()}
      {pickerUnit && picker === 'unload' && (
        <div class="overlay">
          <UnitPicker
            title={`Unload from ${UNIT_STATS[pickerUnit.type].name} #${pickerUnit.id}`}
            units={pickerUnit.type === 'airCargo' && !planeOnGround(view, pickerUnit) ? cargo.filter((c) => !isVehicle(c.type)) : cargo}
            onCancel={() => setPicker(null)}
            onConfirm={(ids) => {
              if (ids.length === 0) return;
              setPicker(null);
              const all = ids.length === cargo.length ? null : ids;
              // Several free squares to land on (at sea, from an APC or an airdrop): the player clicks the one they want.
              const inCity = view.myCities.some((c) => c.x === pickerUnit.x && c.y === pickerUnit.y);
              if (!inCity && UNIT_STATS[pickerUnit.type].carries.includes('army') && landingDirs(view, pickerUnit, ids[0]).length > 1) {
                setUnloadTo({ transportId: pickerUnit.id, ids: all });
                setTarget('unloadTo');
                setMessage(null);
                return;
              }
              finishUnload(pickerUnit, all);
            }}
          />
        </div>
      )}
      {openBaseObj && (
        <CityScreen
          key={`base${openBaseObj.id}`} view={view} airbase anchor={anchorFor(openBaseObj)} color={colors[view.me]} error={dialogError}
          city={{ id: -openBaseObj.id - 1, name: `Airbase ${openBaseObj.x},${openBaseObj.y}`, x: openBaseObj.x, y: openBaseObj.y, owner: view.me, production: null, progress: 0, lastBuilt: null, ...(openBaseObj.routes ? { routes: openBaseObj.routes } : {}) }}
          onPick={() => {}}
          onRename={() => {}}
          onSetRoutes={(routes) => act({ type: 'setRoutes', cityId: -openBaseObj.id - 1, routes }, true)}
          onClose={() => setBaseOpen(null)}
        />
      )}
      {openCityObj && (
        <CityScreen
          key={openCityObj.id} view={view} city={openCityObj} anchor={anchorFor(openCityObj)} color={colors[view.me]} error={dialogError} startOnProduction={cityProduction}
          onPick={(unitType) => { act({ type: 'setProduction', cityId: openCityObj.id, unitType }, true); }}
          onSetNext={(unitType) => { act({ type: 'setNextProduction', cityId: openCityObj.id, unitType }, true); }}
          onRename={(name) => { act({ type: 'renameCity', cityId: openCityObj.id, name }, true); }}
          onSetRoutes={(routes) => act({ type: 'setRoutes', cityId: openCityObj.id, routes }, true)}
          onSelectUnit={(id) => { const u = view.myUnits.find((x) => x.id === id); if (u) selectUnit(u); }}
          onClose={() => {
            setCityOpen(null);
            const afterCapture = capturedOpen.current;
            capturedOpen.current = false;
            if (reportProd.current) {
              reportProd.current = false;
              nextReport();
            } else if (afterCapture && selection?.kind === 'unit') {
              // After a capture the next ready unit was selected behind the city screen: bring the map back to it.
              const next = session.view().myUnits.find((u) => u.id === selection.id);
              if (next) focus(next);
            }
          }}
        />
      )}
      {reportTab !== null && (
        <Reports
          view={view} colors={colors} tab={reportTab} battles={battles} sightings={sightings} sentries={sentries}
          onSelectUnit={(id) => {
            const u = view.myUnits.find((x) => x.id === id);
            setReportTab(null);
            if (u) selectUnit(u);
          }}
          onShow={(p) => { if (session.phase === 'over') setRevealed(true); showAt(p); }}
          onClose={() => setReportTab(null)}
        />
      )}
      {newsShown && (
        <NewsNotice key={news[0].headline + news.length} item={news[0]} turn={view.turn} more={news.length - 1} onOk={() => setNews((q) => q.slice(1))} />
      )}
      {eliminated.length > 0 && <EliminationNotice view={view} colors={colors} ids={eliminated} onOk={() => setEliminated([])} />}
      {quitAsk && (
        <PlacedDialog anchor={null} label="Save before quitting?" onKey={(e) => { if (e.key === 'Escape') { setQuitAsk(false); return true; } return false; }}>
          <h2>Save before quitting?</h2>
          <p>You have made moves since this game was last saved.</p>
          <div class="picker-actions">
            <button class="primary" onClick={(e) => { blur(e); saveThenQuit(); }}>Save and quit</button>
            <button onClick={(e) => { blur(e); onQuit(); }}>Quit without saving</button>
            <button onClick={(e) => { blur(e); setQuitAsk(false); }}>Cancel</button>
          </div>
        </PlacedDialog>
      )}
      {soundOpen && <SettingsDialog onClose={() => setSoundOpen(false)} />}
      {manualOpen && <ManualDialog onClose={() => setManualOpen(false)} />}
      <WhatsNewDialogHost news={whatsNew} />
      {unitsOpen && (
        <UnitList
          view={view}
          onSelect={(id) => {
            const u = view.myUnits.find((x) => x.id === id);
            setUnitsOpen(false);
            if (u) selectUnit(u);
          }}
          onClose={() => setUnitsOpen(false)}
        />
      )}
      {report && reportCity && (
        <ProductionReport
          key={report.unitId} view={view} report={report} anchor={anchorFor(reportCity)} error={dialogError}
          onRename={(name) => { act({ type: 'renameUnit', unitId: report.unitId, name: name.trim() === '' ? null : name.trim() }, true); }}
          onProd={() => { reportProd.current = true; openCity(reportCity.id, true); }}
          onOk={nextReport}
        />
      )}
      {session.phase === 'handoff' && (
        <div class="overlay handoff">
          <div class="card">
            <h2>Pass to {session.seats[view.currentPlayer].name}</h2>
            <button class="primary" onClick={(e) => { blur(e); session.confirmHandoff(); }}>I'm ready</button>
          </div>
        </div>
      )}
      {session.phase === 'over' && !revealed && reportTab === null && view.winner !== null && (() => {
        // The winner is a player, or a whole team (those still alive on it). A human win shows the Victory card, a computer win the Defeated one.
        const team = view.players[view.winner].team;
        const winners = view.players.filter((p) => !p.eliminated && (p.id === view.winner || (team !== undefined && p.team === team)));
        const human = winners.some((p) => session.seats[p.id].kind === 'human');
        return (
        <div class="overlay victory">
          <img
            src={human ? '/art/victory.webp' : '/art/defeat.webp'}
            alt={human ? 'Victory' : 'Defeated'}
          />
          <div class="victory-bar">
            <h2>{winners.map((p) => names[p.id]).join(' and ')} {winners.length === 1 ? 'wins' : 'win'}!</h2>
            <button class="primary" onClick={onQuit}>New game</button>
            <button onClick={() => setReportTab('status')}>Stats</button>
            <button onClick={() => setRevealed(true)}>View map</button>
          </div>
        </div>
        );
      })()}
      {session.phase === 'over' && !revealed && reportTab === null && view.winner === null && (
        <div class="overlay">
          <div class="card">
            <h2>Game over: no survivors</h2>
            <button class="primary" onClick={onQuit}>New game</button>
            <button onClick={() => setReportTab('status')}>Stats</button>
            <button onClick={() => setRevealed(true)}>View map</button>
          </div>
        </div>
      )}
    </div>
  );
}




