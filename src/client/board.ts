// The battle board: a scrollable, zoomable hex map with a side panel (players, turn preview, reports).
// Hovering over a unit (tapping, on a touch screen) shows an info box with its details and what will
// happen to it this turn (#34). Clicking one of your units selects it: a small orders strip gives its
// move, facing and attack controls, and the map marks where it can go and whom it can attack.
import { parse, neighbors, distance, arcOf, toPixel, facingToward, FACING_ANGLES, FACING_ARROWS, FACING_NAMES } from '../shared/hex.js';
import { TERRAIN, stepCost, fordsRiver, edgeKey, ROAD_STEP_COST, RIVER_CROSSING_COST, CLIMB_COST, RIVER_ATTACK, BRIDGE_ATTACK, hasRoad, hasRiver, terrainAt as mapTerrain, terrainTypeAt, elevationAt as mapElevation, onMap, neighboursOn, featuresIn, townTerrain } from '../shared/terrain.js';
import type {
  AttackEvent, MoraleEvent, Facing, GameEvent, HexKey, PlayerId, PlayerOrders, PlayerView, Terrain, UnitId, VisibleUnit,
} from '../shared/types.js';
import type { AttackOption, TurnPreview, Threat } from '../shared/engine.js';
import type { Army, Deployment, Placement } from '../shared/setup.js';
import { SCENARIOS, CENTRE, directionName, holdFlagPoints, flagStageStarts, boxedIn, fordBound } from '../shared/setup.js';
import { CARDS, cardName, FOG_MAX_RANGE } from '../shared/events.js';
import { FIRE_DEFENCE_OFFSET, MIN_HITS, HIT_DIVISOR, SUPPORT_MAX, MAIN_BODY_RANGE, RALLY_RANGE } from '../shared/engine.js';
/** How support adds up (#73), for the threat totals (#168). */
const SUPPORT_NOTE = `+1 support for each other attacker, up to +${SUPPORT_MAX}`;
import type { Datasheet, CardEvent } from '../shared/types.js';
import { esc, openDialog } from './util.js';
import { elevationColor, terrainIcon, legendIcon, ELEVATION_COLORS } from './terrain-art.js';

type OwnUnit = Extract<VisibleUnit, { own: true }>;
type EnemyUnit = Extract<VisibleUnit, { own: false }>;
/** A unit's planned order: a move path and, optionally, the facing to end with. */
interface Plan { path: HexKey[]; facing?: Facing; target?: UnitId; hold?: true }

/** The Undo steps of a turn whose card is being played or changed (#229), handed to the board that follows. */
let carriedHistory: Record<string, Plan>[] | null = null;

/**
 * #262: "Show on map" buttons (the arrivals in the review): close the dialog they're in and show the unit on the
 * board mounted last. One listener for the page, as the review is a dialog outside the board.
 */
let showUnitOnMap: ((id: string) => void) | null = null;
let showWired = false;
function wireShowUnit(): void {
  if (showWired) return;
  showWired = true;
  document.addEventListener('click', (ev) => {
    const b = (ev.target as Element | null)?.closest?.<HTMLElement>('[data-show-unit]');
    const id = b?.dataset.showUnit;
    if (!b || !id) return;
    b.closest('dialog')?.close();
    setTimeout(() => { document.getElementById('mapwrap')?.scrollIntoView({ block: 'nearest' }); showUnitOnMap?.(id); }, 0);
  });
}

export const SIDE_COLORS = ['#2b6cb0', '#c53030', '#2f855a', '#b7791f'];
export const SIDE_NAMES = ['Blue', 'Red', 'Green', 'Gold'];

export interface BoardPlayer { id: PlayerId; name: string; side: number; army?: string }

export interface BoardContext {
  gameName: string;
  /** The card the player has played this turn (#192), named in the events line for the whole turn. */
  played?: CardEvent;
  /** Units the card played this turn brought (#258), named in the review. */
  arrivals?: GameEvent[];
  /**
   * The player's own hand (#204), hidden from the others: each card's id. With `onPlayCard`, the player can play
   * one first (#285; or changes the one played later in the turn); it acts on the whole turn, and orders are kept.
   */
  hand?: string[];
  /** A held-back turn (#218): no card is drawn or played; the events line says so. */
  heldBack?: boolean;
  /** The index in `hand` of the card played this turn, if any. */
  playedIndex?: number;
  /** For each card in `hand`, a warning when playing it now would do nothing (#204, #209), or empty. */
  handHints?: string[];
  /** Play the card at `index` (or none), or with `discard`, discard it instead (#242). */
  onPlayCard?: (index: number | null, orders: PlayerOrders, discard?: boolean) => void;
  /** Orders to start with (#204): those given before a card was played or changed. */
  initialOrders?: PlayerOrders;
  /** Orders a card change dropped (playtest 12): the orders as they were before it, so the first Undo restores them all. */
  droppedFrom?: PlayerOrders;
  /** A message for the line over the map when the board opens (#212), kept until the next one. */
  message?: string;
  round: number;
  turnLimit: number;
  players: BoardPlayer[];
  /** Whose turn it is (null when the game is over). */
  current: PlayerId | null;
  /** The player giving (or who just gave) orders, or null when just looking. */
  me: PlayerId | null;
  view: PlayerView;
  /** 'orders': the viewer is giving orders. 'review': read-only. */
  /** 'orders': giving orders. 'deploy': turn 0, picking an army and placing units. 'review': read-only. */
  mode: 'orders' | 'review' | 'deploy';
  /** Turn 0 (deploy mode): the era's armies, the player's starting zone and the point limit. */
  deploy?: { armies: Army[]; taken: Record<string, string>; zone: HexKey[]; pointLimit: number;
    /** The other players' starting zones (#185), drawn faintly so the player sees where everyone starts. */
    others?: { player: PlayerId; hexes: HexKey[] }[]; onFinish: (d: Deployment, summaryHtml: string) => Promise<void> };
  /** Report sections, shown in the reports dialog and drawn on the map. */
  reports: { title: string; events: GameEvent[] }[];
  /**
   * Threats (#104): where the enemies could strike on their next turn, from the position the given orders
   * would leave (or the board as it stands), and the most hits one could do to a unit standing in a hex.
   */
  threats?: (orders: PlayerOrders | null) => {
    byHex: Record<HexKey, Threat[]>;
    hits: (t: Threat, unitId: UnitId, hex: HexKey, facing: Facing) => number;
    /** The most hits all the threats could do together (#114), and the unit's strength after this turn. */
    together: (list: Threat[], unitId: UnitId, hex: HexKey, facing: Facing) => { hits: number; strength: number };
    /** The fewest hits that would break the unit's morale if it stood in a hex (#196), with its morale and what changes it; null if hits would only destroy it. */
    breakAt?: (unitId: UnitId, hex: HexKey) => { hits: number; morale: number; tally: string[] } | null;
    /** Enemies who move twice before the viewer's next turn (a Hold back, playtest 12): the threats count one move. */
    twice?: PlayerId[];
    /** The players who move before the viewer's next turn (before the battle ends, in the last round), when known (#262). */
    movers?: PlayerId[];
    /** The viewer's units isolated from their main body where the orders leave them (#237), each with why. */
    isolated?: Record<UnitId, string>;
    /** The viewer's main body (#261): their army's centre weighted by unit points, where the orders leave it. */
    mainBody?: HexKey;
  };
  /** A notice above the board (HTML). */
  notice?: { kind: 'ok' | 'warn'; html: string };
  /** Opening a link (#44): a dialog with whose turn it is and the reports, with a button to start. */
  /** The play button's label; empty for a player out of the battle watching (#247), who has no button. */
  intro?: { title: string; text: string; play: string };
  /** #285: the cards just drawn (HTML), said at the top of the hand until a card is played or discarded. */
  drawNote?: string;
  /** Main buttons the page adds to the header (#40), each pressed through `afterRender` wiring by id. */
  actions?: { id: string; label: string }[];
  /** End turn (#44): the page shows the link and sharing options, with this summary of what the turn does. */
  onEndTurn?: (orders: PlayerOrders, summaryHtml: string) => Promise<void>;
  /** Whether the first-game coach (#144) starts on, unless the player has turned it on or off. */
  coach?: boolean;
  /** Concede the battle (#143), once the player has confirmed. */
  onConcede?: (summaryHtml: string) => Promise<void>;
  /** Exactly what ending the turn with these orders would do (orders mode). */
  preview?: (orders: PlayerOrders) => TurnPreview;
  /** The enemies a unit could attack from a hex, each with its tally sheet. */
  attackOptions?: (unitId: UnitId, hex: HexKey, facing: Facing, supporters: Record<UnitId, number>) => AttackOption[];
  /** Called after each render so the page can wire up its own buttons (intro play button, actions). */
  afterRender?: (root: HTMLElement) => void;
  /**
   * Keep the zoom and the part of the map in view from the screen before (#75): pressing Play, or ending a
   * turn, shouldn't move the map under the player's finger.
   */
  keepView?: boolean;
  /** Hexes to open the map on (#75), when not the viewer's own units: the starting zone of the player about to deploy. */
  focus?: HexKey[];
  /** Start a new game with the same settings and players (#78), offered once the battle is over. */
  onRematch?: () => void;
  /** Open the result box when the board opens (#78): a finished game's link, or the turn that ended it. */
  showResult?: boolean;
}

/** The first-game coach (#144): on or off as the player last set it, remembered by the browser. */
const COACH_KEY = 'battlelines:coach';
const coachSetting = (): boolean | null => { try { const v = localStorage.getItem(COACH_KEY); return v === 'on' ? true : v === 'off' ? false : null; } catch { return null; } };

/** Where the map's top was on the screen after the last render (#213), so a screen that continues it can keep it there. */
let screenMapTop: number | null = null;

/** Whether the threat display is on (#104): it stays on from screen to screen until turned off. */
let threatsOn = false;
/** Whose threats the overlay shows (#237): every enemy (null), or one player's, to judge a truce. */
let threatsFrom: string | null = null;
/** Whether the whole army's reach is shown (#220), kept from screen to screen in a turn. */
let reachAllOn = false;

/** The zoom and the map point at the centre of the view (in map units from hex 0,0), for `keepView` (#75). */
type SavedView = { game: string; zoom: number; x: number; y: number };
let lastView: SavedView | null = null;
/** Each player's own view of each game (#170), kept by the browser, so their next turn opens where they left it. */
const VIEW_KEY = 'battlelines:view:';
const storedView = (key: string): SavedView | null => { try { const v = JSON.parse(localStorage.getItem(VIEW_KEY + key) ?? 'null'); return v && Number.isFinite(v.zoom) && Number.isFinite(v.x) && Number.isFinite(v.y) ? v : null; } catch { return null; } };

const SIZE = 24;                 // hex radius in map units (before zoom)
const MARGIN = 14;
const ZOOMS = [0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.5, 2];
const FOCUS_ZOOM = 1.25;         // minimum zoom when jumping to a unit
// Opening a game (#75): fit the map to the screen unless its hexes would get too small to tap or click.
const MIN_OPEN_ZOOM = { touch: 0.65, mouse: 0.65 }; // #207: 65% reads well on a phone
const MAX_OPEN_ZOOM = 1.5;

/** How rivers stop a move (#154), said when a river cuts a selected unit's reach or a click is across one. */
const RIVER_HOW = `a unit must stop at the bank, and fords it as the first step of its next move (+${RIVER_CROSSING_COST} movement); or it crosses by a bridge without stopping.`;
const RIVER_NOTE = `a river is in the way: ${RIVER_HOW}`;

/** Tips for a first battle (#128), one in each of the first rounds; the rules' "How to fight" has them all. */
const TIPS = [
  'Select a unit to see what it can attack: red marks beat the defence; grey ones do not, so close combat would only scratch it for 1 hit and fire would do nothing; and a crosshair marks each hex it could attack from. Nothing is final until you end your turn.',
  'Don\'t stop next to an enemy you haven\'t hurt: it attacks first on its turn. Turn on ⚠ Threats to see where the enemy can strike next.',
  'Gang up and go round: each extra unit attacking the same enemy adds +1 (up to +2), and hitting its flank adds +1, its rear +2.',
];

/**
 * An attack that doesn't beat the defence, marked grey: close combat does only the minimum hit (#126), and
 * fire does nothing (#148).
 */
const weakWhy = (o: { ranged: boolean; hits: number }) => (o.ranged && !o.hits
  ? 'but do no damage: fire must beat the defence to hurt'
  : `but only for the minimum ${o.hits} hit${o.hits === 1 ? '' : 's'}`);
/** An attack that doesn't beat the defence: close combat does only the minimum hit (#126), fire nothing (#148); its mark is grey. */
const weak = (o: { attack: number; defence: number }) => o.attack - o.defence < MIN_HITS;

/** The part of a boundless map drawn (#145), in offset columns and rows, kept per game so it only grows. */
interface Area { c0: number; r0: number; c1: number; r1: number }
const drawnAreas = new Map<string, Area>();
/** The focus last chosen in each game (#145), kept from screen to screen. */
const lastFocus = new Map<string, string>();
/** Hexes drawn beyond the outermost unit, objective or starting zone. */
const AREA_MARGIN = 8;

/** The best attack a unit could make on an enemy this turn, and from where (#113). */
type Reach = { option: AttackOption; hex: HexKey; facing: Facing | undefined; steps: number };

let headerWatched = false; // #247: one observer for the page's header
export function mountBoard(app: HTMLElement, ctx: BoardContext): void {
  document.querySelectorAll('dialog.bl-dialog').forEach((d) => d.remove()); // a new screen closes any dialog (#44)
  if (!ctx.keepView) { threatsOn = false; threatsFrom = null; reachAllOn = false; } // #171: a new turn starts with the Threats shading off
  let orders: Record<UnitId, Plan> = structuredClone((ctx.initialOrders ?? {}) as Record<UnitId, Plan>);
  let selected: UnitId | null = null;
  /** The unit whose info box stays open after a click or tap (#34). */
  let pinned: UnitId | null = null;
  /** A hex whose terrain box a long press opened (#65); the next tap closes it. */
  let pinnedHex: HexKey | null = null;
  /** The hex of a unit just selected by clicking it: no info box there until the mouse leaves it (#41). */
  let hoverBlock: HexKey | null = null;
  let showReplay = true;
  let dirty = false;
  let busy = false;
  let zoom = 1;
  const view = ctx.view;
  /** What Fit map frames (#145): a player's id, 'objectives' or 'all'; at first the player whose turn it is. */
  let focusOn: string = lastFocus.get(ctx.gameName) ?? ctx.me ?? ctx.current ?? 'all';

  // ---------------------------------------------------------------- helpers

  const terrainAt = (hex: HexKey): Terrain => mapTerrain(view.map, hex);
  const hasRoadOn = (a: HexKey, b: HexKey) => hasRoad(view.map, a, b);
  const hasRiverOn = (a: HexKey, b: HexKey) => hasRiver(view.map, a, b);
  const elevationAt = (hex: HexKey): number => mapElevation(view.map, hex);
  const player = (id: PlayerId) => ctx.players.find((p) => p.id === id);
  /** Out of the battle (#190): "(out)" after a knocked-out player's name, "(conceded)" after one who gave up. */
  const outMark = (id: PlayerId) => ((view.conceded ?? []).includes(id) ? ' (conceded)' : view.eliminated.includes(id) ? ' (out)' : '');
  /** The players in this round's order (#191). */
  const inOrder = () => (view.order?.length ? view.order.map((id) => player(id)).filter((p): p is BoardPlayer => !!p) : ctx.players);
  const colorOf = (ownerId: PlayerId) => SIDE_COLORS[player(ownerId)?.side ?? 0];
  const sideOf = (ownerId: PlayerId) => SIDE_NAMES[player(ownerId)?.side ?? 0];
  // ---- turn 0: the army being picked and the units being placed
  let army: Army | null = null;
  let placements: Placement[] = [];
  /** Whether the units now placed came from "Deploy for me", for its label (#79). */
  let autoPlaced = false;
  let placing: string | null = null; // unit type to place with the next click in the zone
  const zone = new Set(ctx.deploy?.zone ?? []);
  const spent = () => placements.reduce((n, pl) => n + (view.datasheets[pl.type]?.points ?? 0), 0);
  const middle = view.map.kind === 'world' ? CENTRE : `${Math.floor(view.map.cols / 2)},${Math.floor(view.map.rows / 2)}`;
  /** Units being placed, shown like the player's own units. */
  function pendingUnits(): OwnUnit[] {
    const counts: Record<string, number> = {};
    return placements.map((pl, i) => {
      const ds = view.datasheets[pl.type];
      counts[pl.type] = (counts[pl.type] || 0) + 1;
      return { ...ds, id: `new${i}`, owner: ctx.me ?? '', type: pl.type, name: `${ds.name} ${counts[pl.type]}`, hex: pl.hex,
        facing: pl.facing ?? facingToward(pl.hex, middle), strength: ds.strength, own: true as const };
    });
  }
  const units = (): VisibleUnit[] => (ctx.mode === 'deploy' ? [...view.units, ...pendingUnits()] : view.units);
  const myUnits = (): OwnUnit[] => units().filter((u): u is OwnUnit => u.own);
  const others = (): EnemyUnit[] => units().filter((u): u is EnemyUnit => !u.own);
  /** #285: a turn with cards starts with one to play or discard; the units take orders only once that is done. */
  const cardDue = () => ctx.mode === 'orders' && !!ctx.onPlayCard && ctx.playedIndex === undefined && (ctx.hand ?? []).length > 0;
  const canOrder = () => ctx.mode === 'orders' && myUnits().length > 0 && !cardDue();
  const ownUnit = (id: UnitId | null) => (id ? myUnits().find((u) => u.id === id) : undefined);
  const dsName = (type: string) => view.datasheets[type]?.name ?? type;
  const pathOf = (id: UnitId): HexKey[] => orders[id]?.path ?? [];
  /** The hex the selected unit would move to for the attack an enemy's box describes (#248), marked on the map. */
  let attackPick: HexKey | null = null;
  const hasOrders = (id: UnitId) => pathOf(id).length > 0 || orders[id]?.facing !== undefined || orders[id]?.target !== undefined;
  /** The orders as the rules engine takes them. */
  const toOrders = (): PlayerOrders => Object.fromEntries(Object.entries(orders)
    .filter(([id]) => hasOrders(id))
    .map(([id, o]) => [id, { path: o.path, ...(o.facing !== undefined ? { facing: o.facing } : {}), ...(o.target ? { target: o.target } : {}), ...(o.target && o.hold ? { hold: true as const } : {}) }]));
  let pv: TurnPreview | null = null; // what ending the turn now would do
  let pvFor = ''; // the orders pv was worked out for: a message written before the redraw mustn't read an old preview
  /** The preview for the orders as they stand now (#268: it knows which way a moved unit will face), worked out if stale. */
  function livePreview(): TurnPreview | null {
    const key = JSON.stringify(toOrders());
    if (pv && pvFor === key) return pv;
    if (ctx.mode !== 'orders' || !ctx.preview) return null;
    try { pv = ctx.preview(toOrders()); pvFor = key; } catch { return null; }
    return pv;
  }
  /** Threats (#104), worked out once per set of orders while the display is on. */
  let th: ReturnType<NonNullable<BoardContext['threats']>> | null = null;
  /** Threats worked out on demand (#151, #153), overlay on or off, once per set of orders. */
  let tdCache: { key: string; value: ReturnType<NonNullable<BoardContext['threats']>> } | null = null;
  function threatData(): ReturnType<NonNullable<BoardContext['threats']>> | null {
    if (!ctx.threats || view.finished) return null;
    const key = ctx.mode === 'orders' ? JSON.stringify(toOrders()) : '-';
    if (tdCache?.key !== key) tdCache = { key, value: ctx.threats(ctx.mode === 'orders' ? toOrders() : null) };
    return tdCache.value;
  }
  /** How dangerous each hex the selected unit can move to is (#153), worked out once per unit and orders. */
  let dangerCache: { key: string; value: Map<HexKey, 'safe' | 'risky' | 'deadly'> } | null = null;
  /** Where the selected unit could attack from (#113), worked out once per unit and set of orders. */
  let reachCache: { key: string; value: { best: Map<UnitId, Reach>; from: Map<HexKey, AttackOption[]>; all: Map<UnitId, Reach[]> } } | null = null;
  const pvAttacks = (): AttackEvent[] => (pv?.events ?? []).filter((e): e is AttackEvent => e.type === 'attack');
  // Undo (#74): every change to the orders saves the orders before it. Playing or changing a card mid-turn keeps
  // the orders, so it keeps their Undo steps too (#229).
  const history: Record<UnitId, Plan>[] = ctx.initialOrders && carriedHistory ? carriedHistory : [];
  carriedHistory = null;
  // Playtest 12: the card change that dropped orders is itself an Undo step, back to every order as it was.
  if (ctx.droppedFrom) history.push(structuredClone(ctx.droppedFrom) as Record<UnitId, Plan>);
  /** The unit whose move the last Undo step re-planned (#118): re-planning it again joins that step. */
  let replanning: UnitId | null = null;
  const saveForUndo = () => { replanning = null; redoSteps.length = 0; history.push(JSON.parse(JSON.stringify(orders))); if (history.length > 200) history.shift(); };
  /** Steps Undo took back (#229), for Redo: an Undo that took back the wrong thing is one tap from undone. */
  const redoSteps: Record<UnitId, Plan>[] = [];
  // Moving or turning a unit clears its attack order (#39): pick the target again from the new position.
  // Several re-plans of one unit's move in a row are one Undo step (#118), back to before the first.
  /**
   * Attacks ordered with a move of their own (#113): the unit's orders before that click, so cancelling the
   * attack takes the move back too (#162). Forgotten once the unit is given any other order.
   */
  const attackMoves = new Map<UnitId, { target: UnitId; before: Plan | undefined; choices?: Reach[]; at?: number }>();
  const setPath = (id: UnitId, path: HexKey[]) => {
    if (replanning !== id || !history.length) saveForUndo();
    replanning = id;
    attackMoves.delete(id);
    orders[id] = { ...orders[id], path, target: undefined };
    dirty = true;
  };
  /** Touch screens have no hover: their help text says "tap" rather than "click" (#75). */
  const touch = window.matchMedia?.('(hover: none)').matches ?? false;
  const tapOrClick = touch ? 'Tap' : 'Click';
  const reportEvents = () => ctx.reports.flatMap((r) => r.events);

  /** Where a unit will end up and which way it will face, if its orders are carried out. */
  /** Where one of your units ends the turn by the preview (#263: an attack that advances moves it on), or its planned end. */
  function endOf(u: OwnUnit): { hex: HexKey; facing: Facing } {
    const p = plannedEnd(u);
    // Playtest 18: a move message is written before the redraw works the preview out again; with orders changed since,
    // the old preview would put the unit where it was, so use where its orders now leave it.
    const live = livePreview();
    return { hex: live?.endHex[u.id] ?? p.hex, facing: live?.endFacing[u.id] ?? p.facing };
  }
  function plannedEnd(u: OwnUnit): { hex: HexKey; facing: Facing; auto: boolean } {
    const path = pathOf(u.id);
    const hex = path.length ? path[path.length - 1] : u.hex;
    const ordered = orders[u.id]?.facing;
    if (ordered !== undefined) return { hex, facing: ordered, auto: false };
    // #268: a unit that moves faces the way it went, or its best stance where an enemy could attack it; the preview knows which.
    const live = path.length ? livePreview() : null;
    if (path.length) return { hex, facing: live?.endFacing[u.id] ?? facingToward(path.length > 1 ? path[path.length - 2] : u.hex, hex), auto: true };
    return { hex, facing: u.facing, auto: true };
  }

  /**
   * Where a unit is drawn and clicked (#117): one of the player's units with a move order shows where it will
   * end (where the rules say it will stop), facing its planned facing, with a phantom where it started; every
   * other unit, where it stands.
   */
  function shownHex(u: VisibleUnit): HexKey {
    if (!u.own || ctx.mode !== 'orders' || !pathOf(u.id).length) return u.hex;
    return pv?.endHex[u.id] ?? plannedEnd(u).hex;
  }
  function shownFacing(u: VisibleUnit): Facing {
    if (!u.own || ctx.mode !== 'orders') return u.facing;
    return pv?.endFacing[u.id] ?? plannedEnd(u).facing;
  }
  /** The unit shown on a hex (#117), if any. */
  const unitAt = (hex: HexKey): VisibleUnit | undefined => units().find((u) => shownHex(u) === hex);

  // ---- the drawn area (#145): a boundless map is drawn where the battle is, and the area only grows.
  /** Every hex the battle involves: units (and where they will end), objectives, the starting zone, the reports' moves. */
  function interest(): HexKey[] {
    const hexes = [...units().flatMap((u) => [u.hex, shownHex(u)]), ...view.objectives, ...zone, ...(ctx.focus ?? []),
      ...reportEvents().flatMap((e) => (e.type === 'move' ? e.path : []))];
    return hexes.length ? hexes : [middle];
  }
  function areaFor(): Area {
    if (view.map.kind !== 'world') return { c0: 0, r0: 0, c1: view.map.cols - 1, r1: view.map.rows - 1 };
    const known = drawnAreas.get(ctx.gameName);
    let c0 = known?.c0 ?? Infinity, r0 = known?.r0 ?? Infinity, c1 = known?.c1 ?? -Infinity, r1 = known?.r1 ?? -Infinity;
    for (const h of interest()) {
      const { col, row } = parse(h);
      c0 = Math.min(c0, col - AREA_MARGIN); c1 = Math.max(c1, col + AREA_MARGIN);
      r0 = Math.min(r0, row - AREA_MARGIN); r1 = Math.max(r1, row + AREA_MARGIN);
    }
    const a = { c0, r0, c1, r1 };
    drawnAreas.set(ctx.gameName, a);
    return a;
  }
  let area = areaFor();
  /** A boundless map also fills the view at the current zoom, so zooming out never shows a blank margin. */
  function fillView(a: Area, wrap: HTMLElement, z = zoom): Area {
    if (view.map.kind !== 'world' || !wrap.clientWidth) return a;
    const cols = Math.ceil((wrap.clientWidth / z - MARGIN * 2) / (Math.sqrt(3) * SIZE)) + 1;
    const rows = Math.ceil((wrap.clientHeight / z - MARGIN * 2 - SIZE * 2) / (1.5 * SIZE)) + 2;
    const out = { ...a };
    const growC = cols - (a.c1 - a.c0 + 1);
    if (growC > 0) { out.c0 -= Math.ceil(growC / 2); out.c1 += Math.floor(growC / 2); }
    const growR = rows - (a.r1 - a.r0 + 1);
    if (growR > 0) { out.r0 -= Math.ceil(growR / 2); out.r1 += Math.floor(growR / 2); }
    drawnAreas.set(ctx.gameName, out);
    return out;
  }
  const areaHexes = () => { const out: HexKey[] = []; for (let r = area.r0; r <= area.r1; r++) for (let c = area.c0; c <= area.c1; c++) out.push(`${c},${r}`); return out; };
  const inArea = (hex: HexKey) => { const { col, row } = parse(hex); return col >= area.c0 && col <= area.c1 && row >= area.r0 && row <= area.r1; };
  let features: { key: string; value: { roads: string[]; rivers: string[] } } | null = null;
  function areaFeatures() {
    const k = `${area.c0},${area.r0},${area.c1},${area.r1}`;
    if (features?.key !== k) features = { key: k, value: featuresIn(view.map, areaHexes()) };
    return features.value;
  }

  function baseSize() {
    return {
      w: Math.sqrt(3) * SIZE * (area.c1 - area.c0 + 1.5) + MARGIN * 2,
      h: 1.5 * SIZE * (area.r1 - area.r0) + 2 * SIZE + MARGIN * 2,
    };
  }
  /** A hex's centre on the drawn map: offset from the drawn area's first row and column. */
  const px = (hex: HexKey) => { const p = toPixel(hex, SIZE); return { x: p.x - Math.sqrt(3) * SIZE * area.c0 + MARGIN + SIZE, y: p.y - 1.5 * SIZE * area.r0 + MARGIN + SIZE }; };
  const polyline = (hexes: HexKey[]) => hexes.map((h) => { const p = px(h); return `${p.x.toFixed(1)},${p.y.toFixed(1)}`; }).join(' ');

  function hexPoints(cx: number, cy: number, r = SIZE): string {
    const pts: string[] = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 30);
      pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
    }
    return pts.join(' ');
  }

  // Cheapest paths from the end of a unit's current planned path, within its remaining movement.
  /**
   * Where a unit can go from the end of its planned path: `routes` holds every hex it can reach (for
   * tracing a route back), `stops` the ones where it may end its move (#26: a route may pass through a
   * friendly unit's hex without stopping there).
   */
  function reachable(unit: OwnUnit): { routes: Map<HexKey, { cost: number; prev: HexKey }>; stops: Set<HexKey> } {
    // From where the unit started the turn, with its whole move (#39): clicking a hex re-plans the move.
    const start = unit.hex;
    const budget = unit.move;
    // Enemies block the way. Friendly units can be passed through, but a move can't end on one
    // that is staying put, or where another friendly unit plans to end its move (#23). A friendly
    // unit that is moving away frees its current hex, so a column can still follow its leader.
    const blocked = new Set(units().filter((u) => !u.own).map((u) => u.hex));
    const noStop = new Set(myUnits().filter((u) => u.id !== unit.id && !pathOf(u.id).length).map((u) => u.hex));
    for (const u of myUnits()) {
      if (u.id !== unit.id && pathOf(u.id).length) noStop.add(plannedEnd(u).hex);
    }
    // Engaging (#33): a unit that enters an enemy's front hexes stops there, so a route can't go on
    // from one (except from where the unit starts, which it may leave, drawing free attacks).
    const engaged = new Set(others().flatMap((e) => neighboursOn(view.map, e.hex).filter((h) => arcOf(e.hex, e.facing, h) === 'front')));
    const best = new Map<HexKey, { cost: number; prev: HexKey }>([[start, { cost: 0, prev: start }]]);
    const queue = [start];
    while (queue.length) {
      queue.sort((a, b) => best.get(a)!.cost - best.get(b)!.cost);
      const h = queue.shift()!;
      if (engaged.has(h) && h !== start) continue;
      for (const n of neighboursOn(view.map, h)) {
        const t = terrainAt(n);
        if (t.impassable || blocked.has(n)) continue;
        if (Math.abs(elevationAt(n) - elevationAt(h)) > unit.climb) continue; // too steep for this unit
        // The first step of a move is always allowed; later steps need the movement, and can't ford a river.
        const first = h === start;
        if (!first && fordsRiver(view.map, h, n)) continue;
        const sc = stepCost(view.map, h, n, view.weather); // the weather (#176): no ford in the rain
        if (sc === Infinity) continue;
        const c = best.get(h)!.cost + sc;
        if (!first && c > budget) continue;
        if (!best.has(n) || c < best.get(n)!.cost) { best.set(n, { cost: c, prev: h }); queue.push(n); }
      }
    }
    best.delete(start);
    const stops = new Set([...best.keys()].filter((h) => !noStop.has(h)));
    return { routes: best, stops };
  }

  // ---------------------------------------------------------------- actions

  function onHexClick(hex: HexKey): void {
    const unit = ownUnit(selected);
    // Any ordinary tap or click closes a box opened by a click or a long press (#43).
    const wasPinned = pinned;
    pinned = null;
    pinnedHex = null;
    say(''); // a new click replaces the last message (#74)
    const routeTo = (u: OwnUnit, to: HexKey, routes: Map<HexKey, { cost: number; prev: HexKey }>) => setPath(u.id, routeSteps(routes, to));
    if (unit && canOrder()) {
      // Another of your units, where it is shown (#117): a click always selects it. A unit ordered to move is
      // shown where it will end, so the hex it leaves is empty, with a phantom, and can be clicked to move in.
      const standing = myUnits().find((u) => shownHex(u) === hex && u.id !== unit.id);
      if (standing) {
        selected = standing.id;
        const why = noTargetNote(standing); // #135
        // #205: the click didn't move the unit that was selected; say so, rather than quietly switching.
        say(`${standing.name} is there, so ${unit.name} doesn't move there: ${standing.name} is selected now. ${why}`.trim(), true);
        pinned = hovered = null;
        hoverBlock = hex;
        return render();
      }
      // (#39) Click a highlighted hex to move there by the cheapest route; its starting hex to stay put;
      // its planned position does nothing (press and drag there to turn it).
      // #262: a tap on the faded circle it starts from, taken for the unit itself, cancelled its move unseen ("0 units with
      // orders" in the review, on a phone): say so, and keep the message up.
      if (hex === unit.hex && pathOf(unit.id).length) { replanning = null; setPath(unit.id, []); /* its own Undo step, so Undo gives the move back */ say(`⚠ ${unit.name}'s move is cancelled: it will stay where it is (you ${tapOrClick.toLowerCase() === 'tap' ? 'tapped' : 'clicked'} the hex it starts from). Undo gives the move back.${dangerNote(unit)}`, true); return render(); } // #99: its phantom; #154: is staying safe?
      // A hex another of your units is leaving (#117): say so when the selected unit moves in.
      const leaving = myUnits().find((u) => u.hex === hex && u.id !== unit.id && pathOf(u.id).length);
      if (hex === plannedEnd(unit).hex) { // #200: say what its order is; #207: and put it down, so a tap deselects
        const n = pathOf(unit.id).length;
        selected = null;
        say(n ? `${unit.name} put down: it will move ${plural(n, 'hex', 'hexes')} to here.` : `${unit.name} put down: it stays where it is.`);
        return render();
      }
      const { routes, stops } = reachable(unit);
      // #262: a click on a friend's starting hex moves the selected unit in only when the friend really leaves it and
      // the selected unit really gets there, as the rules work the turn out. Otherwise the click selects the friend.
      if (leaving && stops.has(hex) && ctx.preview) {
        const trial = ctx.preview({ ...toOrders(), [unit.id]: { path: routeSteps(routes, hex) } });
        if (trial.endHex[leaving.id] === hex || trial.endHex[unit.id] !== hex) {
          selected = leaving.id;
          say(`${leaving.name} starts there and doesn't get away in time, so ${unit.name} can't move in: ${leaving.name} is selected now.`, true);
          pinned = hovered = null;
          hoverBlock = hex;
          return render();
        }
      }
      if (stops.has(hex)) {
        const prev = orders[unit.id]?.target;
        routeTo(unit, hex, routes);
        // Playtest 12: say which way it will end facing (#268: the way it moved, or its best stance near an enemy).
        const endFace = plannedEnd(unit).facing;
        const faces = ` It ends facing ${FACING_NAMES[endFace]} ${FACING_ARROWS[endFace]} (⟲ ⟳ or a drag on it turns it).`;
        const kept = faces + disengageNote(unit) + keepTarget(unit, prev) + dangerNote(unit) + isolationNote(unit) + coachMove(unit);
        blockTerrainBox(hex);
        // A detour (#95): say why the route is longer than the hex is far.
        const steps = pathOf(unit.id).length;
        const d = distance(unit.hex, hex);
        // #262: more hexes than its move: say it's by road (a road step costs ½), so the count isn't taken for a mistake.
        const cost = routes.get(hex)?.cost ?? steps;
        const road = steps > unit.move && cost < steps ? `, by road (a step along a road costs ½, so ${plural(steps, 'hex', 'hexes')} use ${String(cost).replace('.5', '½')} of its ${unit.move} movement)` : '';
        if (leaving) say(`${unit.name} will move into the hex ${leaving.name} is leaving.${kept}`);
        else if (steps > d) say(`${unit.name} will move ${plural(steps, 'hex', 'hexes')}${road} to reach a hex ${d} away: it goes round, as the direct way is blocked or slower (a river it must stop at, a cliff, steep or slow ground, or an enemy).${kept}`);
        else say(`${unit.name} will move ${plural(steps, 'hex', 'hexes')}${road}.${kept}`); // confirm the order (#97)
        return render();
      }
      // Not a place it can go (#74): keep the unit selected and say why, rather than dropping the selection.
      if (!unitAt(hex)) {
        say(`⚠ ${unit.name} can't go there: ${unreachableWhy(unit, hex, routes)}`, true); // #229: stays up, so it's seen
        return render();
      }
    }
    if (ctx.mode === 'deploy' && placing && zone.has(hex) && !terrainAt(hex).impassable && !units().some((u) => u.hex === hex)) {
      if (spent() + (view.datasheets[placing]?.points ?? 0) <= (ctx.deploy?.pointLimit ?? 0)) {
        placements.push({ type: placing, hex });
        autoPlaced = false;
        dirty = true;
        // #185: a river through the zone; say when a unit goes on the far side of it from the zone's middle.
        // #247: say where it went, so a click that lands on the next hex is seen at once (playtest 14).
        deployNote = `${view.datasheets[placing]?.name} placed on ${terrainAt(hex).name.toLowerCase()}. ${tapOrClick} it to take it off again.`;
        if (boxed().has(hex)) deployNote = `${view.datasheets[placing]?.name} is boxed in: a river or a cliff stands between that hex and the objectives, so its first move ends at the bank.`;
        else if (acrossRiver(hex)) deployNote = `${view.datasheets[placing]?.name} is across a river from the middle of your starting zone: it must stop at the bank to cross it on its first move.`;
        if (spent() + (view.datasheets[placing]?.points ?? 0) > (ctx.deploy?.pointLimit ?? 0)) placing = null; // can't afford another
        blockTerrainBox(hex); // #232: no terrain box left over the zone after placing; it comes back on the next hex
        pinned = null;
        return render();
      }
    }
    const here = unitAt(hex);
    if (ctx.mode === 'deploy' && placing && !here) { // #165: a placement that can't be made says why
      const cost = view.datasheets[placing]?.points ?? 0;
      // #263: through deployNote, as render() replaces any other message during deployment with the placing hint.
      deployNote = (!zone.has(hex) ? `Units can only be placed in your starting zone: the dashed hexes in your colour.`
        : terrainAt(hex).impassable ? `No unit can be placed in a lake.`
          : `Not enough points left for another ${view.datasheets[placing]?.name ?? 'unit'} (${cost} points).`);
      return render();
    }
    if (ctx.mode === 'deploy' && here?.id.startsWith('new')) { // a unit placed this turn: take it off the map
      placements.splice(Number(here.id.slice(3)), 1);
      autoPlaced = false;
      selected = pinned = hovered = null;
      return render();
    }
    if (unit && canOrder() && here && !here.own && targetOptions(unit).some((o) => o.target.id === here.id)) {
      const cancel = orders[unit.id]?.target === here.id; // click again to cancel, and say so (#74)
      // #240: an attack that came with its own move: a second tap tries the next place to attack from, through the
      // choices, and only then asks to cancel.
      const moved = attackMoves.get(unit.id);
      if (cancel && moved?.target === here.id && moved.choices && moved.choices.length > 1 && (moved.at ?? 0) + 1 < moved.choices.length) {
        const at = (moved.at ?? 0) + 1;
        moveToAttack(unit, here, moved.choices[at], null, moved.choices, at);
        blockTerrainBox(hex);
        return render();
      }
      // Playtest 12: a tap on the target to look at it, after ordering the attack, cancelled it unseen. The first
      // tap on a target already attacked asks; a second within a few seconds cancels.
      if (cancel && !(cancelAsk && cancelAsk.unit === unit.id && cancelAsk.target === here.id && Date.now() - cancelAsk.at < 6000)) {
        cancelAsk = { unit: unit.id, target: here.id, at: Date.now() };
        blockTerrainBox(hex);
        say(`${unit.name} is already ordered to attack ${sideOf(here.owner)} ${here.name}. ${tapOrClick} it again to cancel the attack.`, true);
        return render();
      }
      cancelAsk = null;
      const option = targetOptions(unit).find((o) => o.target.id === here.id)!;
      const auto = attackMoves.get(unit.id);
      if (cancel && auto?.target === here.id) {
        // #162: the attack came with its own move; cancelling takes both back.
        saveForUndo();
        if (auto.before) orders[unit.id] = auto.before; else delete orders[unit.id];
        attackMoves.delete(unit.id);
        dirty = true;
        blockTerrainBox(hex);
        say(`⚠ Attack cancelled: ${unit.name} will not attack ${sideOf(here.owner)} ${here.name}, and goes back to its orders before (${pathOf(unit.id).length ? `moving ${plural(pathOf(unit.id).length, 'hex', 'hexes')}` : 'staying where it is'}). ${tapOrClick} the enemy again to attack it, or Undo.`, true); // #229: stays up until the next message
        return render();
      }
      // #262: the orders before this attack was chosen, for cancelling it; and every other place in reach from where the
      // unit starts the turn to attack from (a flank, say), for a second click, as for an attack that came with a move.
      const before = !cancel && orders[unit.id] ? JSON.parse(JSON.stringify(orders[unit.id])) as Plan : undefined;
      const reachList = cancel ? [] : attackReach(unit).all.get(here.id) ?? [];
      setTarget(unit.id, cancel ? null : here.id);
      let more = '';
      if (!cancel) {
        const here0: Reach = { option, hex: pv?.endHex[unit.id] ?? plannedEnd(unit).hex, facing: orders[unit.id]?.facing, steps: pathOf(unit.id).length };
        const choices = attackChoices(unit, here, reachList, [here0]);
        attackMoves.set(unit.id, { target: here.id, before, choices, at: 0 });
        if (choices.length > 1) more = ` ${tapOrClick} ${here.name} again for another place to attack from (${attackKind(choices[1].option)}).`;
      }
      blockTerrainBox(hex);
      if (cancel) { say(`⚠ Attack cancelled: ${unit.name} will not attack ${sideOf(here.owner)} ${here.name}. ${tapOrClick} it again to attack it, or Undo.`, true); return render(); } // #229
      say(cancel ? ''
        : !weak(option) ? `${unit.name} will attack ${sideOf(here.owner)} ${here.name}: ${plural(option.hits, 'hit')}, ${tallyShort(option)}.${moraleNow(here.id)}${overkillNote(unit, here)}${joins(option)}${more}${coachAttack(unit, option)}`
          : `${unit.name} will ${option.ranged ? 'fire at' : 'attack'} ${sideOf(here.owner)} ${here.name}, ${weakWhy(option)}: ${tallyShort(option)}.${joins(option)}${more}${coachAttack(unit, option)}`);
      return render();
    }
    if (unit && canOrder() && here && !here.own) { // an enemy it can reach only by moving (#113)
      const r = safestReach(unit, here);
      if (r) { moveToAttack(unit, here, r.reach, r.danger, r.choices); blockTerrainBox(hex); return render(); }
    }
    if (here && !here.own && ctx.mode !== 'deploy') { // an enemy: show its info box, keep the selection
      pinned = wasPinned === here.id ? null : here.id;
      if (unit && canOrder()) say(cantAttackWhy(unit, here)); // #165: and say why the selected unit can't attack it
      return render();
    }
    // #258, #263: deploying, a click on an empty hex with no unit type chosen places nothing; say why.
    if (ctx.mode === 'deploy' && !here && !placing && !wasPinned) {
      deployNote = (zone.has(hex) ? `Nothing to place yet: choose a unit with its Place button first (or 🎲 Deploy for me), then ${tapOrClick.toLowerCase()} hexes in your starting zone.`
        : 'Units can only be placed in your starting zone: the dashed hexes in your colour.'); // render() says it
      return render();
    }
    // #239: a click on an empty hex with no unit selected gives no order; say so, so a click that missed is seen.
    if (!here && !unit && !wasPinned && canOrder() && ctx.mode === 'orders') {
      selected = pinned = hovered = hoverBlock = null;
      say('No unit is selected, so that click gives no order: click one of your units first, then where it goes.');
      return render();
    }
    if (cardDue() && here?.own) { // #285: no orders before the card
      selected = null;
      pinned = here.id; // its info box, as a look
      say(`⚠ Play an event card first: press Play event card in the header. Your units take orders once you have played or discarded one.`, true);
      return render();
    }
    selected = here && here.own && here.id !== selected ? here.id : null;
    const picked = ownUnit(selected);
    const why = picked ? noTargetNote(picked) : ''; // #135
    // #172: the selected unit's own threats, which its info box doesn't show while it's selected.
    const danger = picked && canOrder() ? dangerNote(picked) : '';
    const at = picked && (pathOf(picked.id).length || endOf(picked).hex !== picked.hex) ? ' where its orders leave it' : ' where it stands';
    // #183: a unit standing in an enemy's front draws a free attack if it moves away; say so when it's picked up.
    const fronts = picked && canOrder() ? others().filter((e) => distance(e.hex, picked.hex) === 1 && arcOf(e.hex, e.facing, picked.hex) === 'front') : [];
    const engaged = fronts.length ? `${picked!.name} stands in ${fronts.map((e) => `${sideOf(e.owner)} ${e.name}`).join(' and ')}'s front: moving away draws a free attack. ` : '';
    if (why || danger || engaged) say(`${engaged}${why}${why && danger ? ' ' : ''}${danger ? `${picked!.name}${at}:${danger}` : ''}`);
    // Selecting a unit doesn't open its info box (#41): it shows only once the mouse leaves the unit's
    // starting hex and comes back over it.
    pinned = null;
    hovered = null;
    hoverBlock = selected ? hex : null;
    render();
  }

  /**
   * After a move or turn (#134): keep the unit's attack order if it can still attack that target from where
   * it will now end, facing the way it will face; otherwise drop it. Returns what to tell the player.
   */
  function keepTarget(u: OwnUnit, prev: UnitId | undefined): string {
    if (!prev) return '';
    const end = plannedEnd(u);
    const enemy = others().find((e) => e.id === prev);
    const name = enemy ? `${sideOf(enemy.owner)} ${enemy.name}` : 'its target';
    if ((ctx.attackOptions?.(u.id, end.hex, end.facing, {}) ?? []).some((o) => o.target.id === prev)) {
      orders[u.id] = { ...orders[u.id], target: prev };
      return ` It keeps its attack on ${name}: to cancel only the attack, ${tapOrClick.toLowerCase()} ${enemy ? enemy.name : 'the target'} twice.`; // #247
    }
    return ` Its attack on ${name} is dropped: out of reach from there.`;
  }

  /**
   * When a unit can't attack anyone this turn, even after moving (#135): say so, and why. Empty otherwise.
   */
  function noTargetNote(u: OwnUnit): string {
    const river = riverNote(u);
    if (!canOrder() || targetOptions(u).length || attackReach(u).best.size) return river;
    if (fogged(u)) return `${u.name} can't attack any enemy this turn: Fog cuts its fire range to ${u.range}, so it can't fire, and no enemy is in reach for close combat.` + (river ? ` ${river}` : '');
    return (u.range > 1
      ? `${u.name} can't attack any enemy this turn: none is in reach, in range and in sight from anywhere it can move to.`
      : `${u.name} can't attack any enemy this turn: it fights only in close combat, so it must end its move next to one, and none is in reach.`) + (river ? ` ${river}` : '');
  }

  /**
   * Leaving an enemy's front hexes (#183): the free attacks a move draws, and what they would do, said as the
   * move is ordered rather than only in the End turn box.
   */
  function disengageNote(u: OwnUnit, plan?: Plan): string {
    if (!ctx.preview || !(plan ? plan.path?.length : pathOf(u.id).length)) return '';
    // #231: for an attack not yet ordered (the hover preview), the orders as they would be with it.
    const events = ctx.preview(plan ? { ...toOrders(), [u.id]: plan } as PlayerOrders : toOrders()).events;
    const free = events.filter((e): e is AttackEvent => e.type === 'attack' && !!e.free && e.target === u.id);
    if (!free.length) return '';
    const hits = free.reduce((n, e) => n + e.hits, 0);
    const lost = events.some((e) => (e.type === 'destroyed' && e.unit === u.id) || (e.type === 'morale' && e.unit === u.id && !e.held));
    const who = free.map((e) => `${sideOf(e.attackerOwner)} ${view.names[e.attacker] ?? 'an enemy'}`).join(' and ');
    return ` Warning: it leaves ${who}'s front, which ${free.length === 1 ? 'gets a free attack' : 'get free attacks'} as it goes: ${plural(hits, 'hit')}${lost ? `, and ${u.name} would be lost` : ''}. Move it by another way, or stay, to avoid ${free.length === 1 ? 'it' : 'them'}.`;
  }

  let deployNote = '';
  /** The starting zone's boxed-in hexes (#236), worked out once. */
  let boxedCache: Set<HexKey> | null = null;
  const boxed = () => (boxedCache ??= new Set([...boxedIn(view.map, [...zone]), ...fordBound(view.map, [...zone], view.objectives)]));
  /** Whether a zone hex is cut off from the zone's middle by a river (#185): no way to it inside the zone without fording. */
  function acrossRiver(hex: HexKey): boolean {
    const hexes = [...zone];
    if (!hexes.length) return false;
    const mid = hexes.reduce((best, h) => (Math.max(...hexes.map((x) => distance(x, h))) < Math.max(...hexes.map((x) => distance(x, best))) ? h : best), hexes[0]);
    const seen = new Set([mid]);
    const queue = [mid];
    while (queue.length) {
      const h = queue.pop()!;
      for (const n of neighbors(h)) if (zone.has(n) && !seen.has(n) && !hasRiver(view.map, h, n) && !terrainAt(n).impassable) { seen.add(n); queue.push(n); }
    }
    return !seen.has(hex);
  }

  /** Whether Fog has taken away a unit's fire this turn (#180): a range of 2 or more on its datasheet, 1 now. */
  const fogged = (u: OwnUnit) => view.weather === 'fog' && u.range <= 1 && (view.datasheets[u.type]?.range ?? 0) > 1;

  /** #172: an attack on an enemy the player's other attacks already destroy adds nothing; say so as it's ordered. */
  function overkillNote(u: OwnUnit, enemy: EnemyUnit): string {
    // #262: worked out again without this attack, as its support (+1 to each other attacker) may be what lets the
    // others destroy the target: only when they still do, with the same flags and points, does it add nothing.
    if (!ctx.preview) return '';
    const o = toOrders();
    if (o[u.id]?.target !== enemy.id) return '';
    const { target: _t, hold: _h, ...rest } = o[u.id];
    const withIt = ctx.preview(o);
    const without = ctx.preview({ ...o, [u.id]: rest });
    const gone = (p: TurnPreview) => p.events.some((e) => (e.type === 'destroyed' && e.unit === enemy.id) || (e.type === 'morale' && !e.held && e.unit === enemy.id));
    const mine = (p: TurnPreview) => p.events.reduce((n, e) => n + (e.type === 'score' && e.player === ctx.me ? e.points : 0), 0);
    if (!gone(without) || JSON.stringify(without.holders) !== JSON.stringify(withIt.holders) || mine(without) < mine(withIt)) return '';
    const others = without.events.filter((e): e is AttackEvent => e.type === 'attack' && !e.free && e.target === enemy.id && e.attackerOwner === ctx.me);
    if (!others.length) return '';
    const hits = others.reduce((n, e) => n + e.hits, 0);
    const how = hits >= enemy.strength ? `${plural(hits, 'hit')} against strength ${enemy.strength}, without this one's support` : 'its morale breaks, even without this one\'s support';
    return ` Your other ${others.length === 1 ? 'attack already destroys' : 'attacks already destroy'} it (${how}): this one adds nothing, so another target may be better.`;
  }

  /** Why a unit can't attack a given enemy this turn, even after moving (#165), in a sentence. */
  function cantAttackWhy(u: OwnUnit, e: EnemyUnit): string {
    const { stops } = reachable(u);
    const places = [u.hex, ...stops];
    const who = `${u.name} can't attack ${sideOf(e.owner)} ${e.name} this turn`;
    if (u.range > 1) {
      if (!places.some((h) => distance(h, e.hex) <= u.range)) return `${who}: it is out of range (${u.range}) from anywhere ${u.name} can move to.`;
      return `${who}: from every hex in range that ${u.name} can reach, the enemy is out of sight or the shot is blocked (woods, hills or villages in the way, or a cliff).`;
    }
    const next = places.filter((h) => distance(h, e.hex) === 1);
    if (!next.length) return fogged(u) ? `${who}: Fog cuts its fire range to ${u.range}, so it can't fire, and it can't reach a hex next to it for close combat.` : `${who}: it fights only in close combat, and can't reach a hex next to it.`;
    if (next.every((h) => Math.abs(elevationAt(h) - elevationAt(e.hex)) > u.climb)) return `${who}: the ground between is too steep for it (a cliff).`;
    return `${who}: no hex next to it that ${u.name} can reach lets it attack.`;
  }

  /** When a river cuts short a selected unit's reach (#154): say how rivers work, once a turn. */
  let riverSaid = false;
  function riverNote(u: OwnUnit): string {
    if (!canOrder() || riverSaid) return '';
    const { routes } = reachable(u);
    const cut = [u.hex, ...routes.keys()].some((h) => neighbors(h).some((n) => onMap(view.map, n) && !routes.has(n) && n !== u.hex && fordsRiver(view.map, h, n)));
    if (!cut) return '';
    riverSaid = true;
    // Worded for a unit with or without orders (#180): the river limits where it can go.
    return view.weather === 'rain' ? `A river limits where ${u.name} can go: it is in flood (Rain) and can't be forded while the rain lasts; a bridge still crosses it.` : `A river limits where ${u.name} can go: ${RIVER_HOW}`;
  }

  /**
   * What could strike a unit where its orders leave it (#136), worked out as the Threats overlay does, and
   * whether together they could destroy it. Empty when nothing can.
   */
  /**
   * The range of what the threats could do (#235): from the strongest enemy alone to all of them together. What the
   * enemy does is up to them, so the warnings give the range rather than the worst case alone.
   */
  function hitRange(t: ReturnType<NonNullable<BoardContext['threats']>>, list: Threat[], unitId: UnitId, hex: HexKey, facing: Facing): { low: number; high: number; strength: number; alone: number } {
    const singles = list.map((x) => t.hits(x, unitId, hex, facing));
    const all = list.length > 1 ? t.together(list, unitId, hex, facing) : { hits: singles[0] ?? 0, strength: ownUnit(unitId)?.strength ?? 0 };
    const low = Math.max(0, ...singles);
    return { low, high: Math.max(low, all.hits), strength: all.strength, alone: singles.filter((h) => h >= all.strength).length };
  }
  /** A hit range in words (#235): "1–4 hits", "2 hits". */
  const rangeText = (r: { low: number; high: number }) => (r.low === r.high ? plural(r.high, 'hit') : `${r.low}–${r.high} hits`);

  /** #248: a move that leaves a unit isolated from its main body, said when it's ordered rather than when it breaks. */
  function isolationNote(u: OwnUnit): string {
    const why = threatData()?.isolated?.[u.id];
    // #263: how the main body is chosen, where isolation is shown.
    return why ? ` ⚠ There it would be ${why}, so it breaks more easily. The main body is the cross on the map: the average position of your units, each counted by its points, so it follows your dearest units most. Keep it within ${MAIN_BODY_RANGE} hexes of the cross.` : '';
  }
  function dangerNote(u: OwnUnit): string {
    const t = threatData();
    if (!t) return '';
    // #263: where its orders leave it, by the preview: after an attack that advances, the hex it advances into.
    const hex = endOf(u).hex;
    const list = t.byHex[hex] ?? [];
    if (!list.length) return ` No enemy can strike it there ${untilNext()}.`;
    const facing = endOf(u).facing;
    // #235: a range, from one enemy to all of them, and a destroy warning only when one alone could do it.
    const r = hitRange(t, list, u.id, hex, facing);
    if (!r.high) return ` In reach of ${plural(list.length, 'enemy', 'enemies')} ${untilNext()}, but for 0 hits: none can hurt it there.`; // #262
    const worst = r.alone ? (list.length === 1 ? ', enough to destroy it' : `, and ${r.alone === 1 ? 'one of them' : `any of ${r.alone}`} alone could destroy it`) : r.high >= r.strength ? `; it would take ${list.length > 1 ? 'several of them together' : 'that enemy'} to destroy it` : '';
    return ` In reach of ${plural(list.length, 'enemy', 'enemies')} ${untilNext()}: ${rangeText(r)}, depending on how many attack it (strength ${r.strength})${worst}.`;
  }
  /**
   * How easily the threats to a hex could destroy a unit (#169): one enemy alone, or only if several (or all)
   * of them attack it together. Saying which keeps the really deadly hexes from looking like every other one.
   */
  function destroyWhen(t: ReturnType<NonNullable<BoardContext['threats']>>, list: Threat[], unitId: UnitId, hex: HexKey, facing: Facing, all: { hits: number; strength: number }): string {
    if (all.hits < all.strength) return '';
    const alone = list.filter((x) => t.hits(x, unitId, hex, facing) >= all.strength);
    if (alone.length) return `, and ${alone.length === 1 ? `${sideOf(alone[0].owner)} ${alone[0].name} alone could destroy it` : `any one of the ${alone.length} alone could destroy it`}`;
    // The fewest of them that could do it together, strongest first.
    const ranked = [...list].sort((a, b) => t.hits(b, unitId, hex, facing) - t.hits(a, unitId, hex, facing));
    for (let n = 2; n <= ranked.length; n++) {
      if (t.together(ranked.slice(0, n), unitId, hex, facing).hits >= all.strength) {
        // Playtest 12: one that can't hurt it alone still counts, by its support: say so, or the line reads as wrong.
        const helper = ranked.slice(0, n).some((x) => t.hits(x, unitId, hex, facing) === 0) ? ' (one that can\'t hurt it alone still adds its support)' : '';
        return n === list.length ? `, enough to destroy it only if ${n === 2 ? 'both' : `all ${n}`} attack it${helper}` : `, enough to destroy it if ${n} of them attack it together${helper}`;
      }
    }
    return ', enough to destroy it';
  }

  // ---- the first-game coach (#144): a tip at the moment a common mistake is being made, once a turn each.
  let coachOn = coachSetting() ?? !!ctx.coach;
  const coachSaid = new Set<string>();
  const tip = (kind: string, text: string) => { if (!coachOn || coachSaid.has(kind)) return ''; coachSaid.add(kind); return ` Coach: ${text}`; };
  /** After a move order: a unit about to be ganged up on, or left next to an enemy it isn't attacking. */
  function coachMove(u: OwnUnit): string {
    if (!coachOn) return '';
    const end = plannedEnd(u);
    const t = threatData();
    const list = t?.byHex[end.hex] ?? [];
    if (t && list.length > 1 && t.together(list, u.id, end.hex, end.facing).hits >= u.strength) {
      return tip('gang', 'several enemies could gang up on it there. Keep your units close together, where they can strike back together, or stop out of reach.');
    }
    if (!orders[u.id]?.target && others().some((e) => distance(e.hex, end.hex) === 1)) {
      return tip('adjacent', 'a unit that stops next to an enemy without attacking it will be attacked first, on the enemy\'s turn. Attack it, or stop out of reach.');
    }
    return '';
  }
  /** After an attack order: a flank or rear attack in reach, or a friend that could join in for support. */
  function coachAttack(u: OwnUnit, o: AttackOption): string {
    if (!coachOn) return '';
    if (o.arc === 'front' && (attackReach(u).all.get(o.target.id) ?? []).some((r) => r.option.arc !== 'front')) {
      return tip('flank', 'attacking an enemy\'s side (+1) or rear (+2) hits harder than its front. The crosshairs show where your unit could attack from.');
    }
    const supported = o.tally.some((l) => l.label.startsWith('support'));
    if (!supported && myUnits().some((m) => m.id !== u.id && !orders[m.id]?.target && attackReach(m).best.has(o.target.id))) {
      return tip('support', 'each of your other units attacking the same enemy this turn adds +1 (up to +2). Gang up on one enemy at a time.');
    }
    return '';
  }

  /**
   * For each hex a unit can move to (#153): safe (no enemy can strike it there before your next turn), risky (some can),
   * or deadly (together they could destroy it), as the Threats overlay works it out.
   */
  function moveDanger(u: OwnUnit): Map<HexKey, 'safe' | 'risky' | 'deadly'> | null {
    const t = threatData();
    if (!t) return null;
    const key = `${u.id}|${tdCache?.key}`;
    if (dangerCache?.key === key) return dangerCache.value;
    const { routes, stops } = reachable(u);
    const value = new Map<HexKey, 'safe' | 'risky' | 'deadly'>();
    for (const hex of stops) {
      const list = t.byHex[hex] ?? [];
      if (!list.length) { value.set(hex, 'safe'); continue; }
      const facing = facingToward(routes.get(hex)!.prev, hex);
      // #235: red only where one enemy alone could destroy it; where several would have to join in, amber.
      value.set(hex, list.some((x) => t.hits(x, u.id, hex, facing) >= u.strength) ? 'deadly' : 'risky');
    }
    dangerCache = { key, value };
    return value;
  }

  /** The steps of the cheapest route to a hex, from `reachable`'s routes. */
  function routeSteps(routes: Map<HexKey, { cost: number; prev: HexKey }>, to: HexKey): HexKey[] {
    const steps: HexKey[] = [];
    for (let h = to; routes.has(h); h = routes.get(h)!.prev) steps.unshift(h);
    return steps;
  }

  /**
   * Move a unit to the best hex for attacking an enemy it can't reach from its planned position (#113),
   * turn it to face the enemy if it must, and order the attack: one change, so one Undo takes it back.
   */
  /**
   * The hex to attack an enemy from (#133): among those giving the most hits, or one fewer, the one the
   * fewest enemies could strike next turn (as the Threats overlay works it out, not counting the target if
   * the attack destroys it), then the most hits, then the shortest move.
   */
  function safestReach(unit: OwnUnit, enemy: EnemyUnit): { reach: Reach; danger: number | null; choices: Reach[] } | null {
    const list = attackReach(unit).all.get(enemy.id);
    if (!list?.length) return null;
    const top = Math.max(...list.map((r) => r.option.hits));
    // #161: a unit already ordered to move attacks from where it is going, turning if it must, when that
    // does as well as anywhere (or nearly); a click doesn't throw away a move the player chose.
    const planned = pathOf(unit.id).length ? plannedEnd(unit).hex : null;
    const there = planned ? list.find((r) => r.hex === planned && r.option.hits >= Math.max(1, top - 1) && (top < enemy.strength || r.option.hits >= enemy.strength)) : undefined;
    if (there) return { reach: there, danger: null, choices: attackChoices(unit, enemy, list, [there]) };
    // Never trade down to an attack that does nothing when one that hurts exists (#161), nor give up a kill (#225).
    const kills = top >= enemy.strength;
    const near = list.filter((r) => r.option.hits >= top - 1 && (top === 0 || r.option.hits > 0) && (!kills || r.option.hits >= enemy.strength));
    const t = threatData();
    const byHex = t?.byHex;
    const threats = (r: Reach) => (byHex?.[r.hex] ?? []).filter((x) => !(x.unit === enemy.id && r.option.hits >= enemy.strength));
    const danger = (r: Reach) => threats(r).length;
    // #262: as the move dots rate a hex: safe (0), risky (1), or deadly (2) where one enemy alone could destroy it.
    const { routes } = reachable(unit);
    const level = (r: Reach): number => {
      const list = threats(r);
      if (!t || !list.length) return 0;
      const facing = r.facing ?? (r.hex === unit.hex ? orders[unit.id]?.facing ?? unit.facing : facingToward(routes.get(r.hex)?.prev ?? unit.hex, r.hex));
      return list.some((x) => t.hits(x, unit.id, r.hex, facing) >= unit.strength) ? 2 : 1;
    };
    // #208: a unit that can fire fires when that does as well (or nearly): it doesn't close in by default.
    const fireFirst = (r: Reach) => (unit.range > 1 && r.option.ranged ? 0 : 1);
    // #240: off objectives (a flag planted by surprise can break a deal), and not off the unit's own flag.
    const flagCost = (r: Reach) => (r.hex === unit.hex ? 0 : (leavesOwnFlag(unit) ? 2 : 0) + (view.objectives.includes(r.hex) ? 1 : 0));
    // #262: the safest first (safe, risky, deadly, then the fewest enemies in reach), among the attacks that do best;
    // playtest 17 picked a hex 14 enemies could reach, as firing came before safety.
    near.sort((a, b) => level(a) - level(b) || danger(a) - danger(b) || fireFirst(a) - fireFirst(b) || flagCost(a) - flagCost(b) || b.option.hits - a.option.hits || a.steps - b.steps || (a.facing === undefined ? 0 : 1) - (b.facing === undefined ? 0 : 1));
    return { reach: near[0], danger: byHex ? danger(near[0]) : null, choices: attackChoices(unit, enemy, list, near) };
  }

  /** Whether a unit stands on an objective flying its own side's flag (Hold the Field), and would leave it (#240). */
  function leavesOwnFlag(unit: OwnUnit): boolean {
    const i = view.objectives.indexOf(unit.hex);
    return view.scenario === 'hold' && i >= 0 && view.objectiveHolders[i] === ctx.me;
  }

  /**
   * The hexes a second tap on the same enemy steps through (#240): the chosen one first, then the others that hurt
   * it, so a flank or rear attack, or close combat instead of fire (or fire instead of close combat), is a tap away.
   * Each hex once, best first.
   */
  function attackChoices(unit: OwnUnit, enemy: EnemyUnit, list: Reach[], first: Reach[]): Reach[] {
    const out: Reach[] = [];
    const add = (r: Reach | undefined) => { if (r && !out.some((x) => x.hex === r.hex)) out.push(r); };
    first.forEach(add);
    const hurts = list.filter((r) => !weak(r.option)).sort((a, b) => b.option.hits - a.option.hits || a.steps - b.steps);
    // The best of each kind not yet offered: fire, close combat, flank, rear.
    add(hurts.find((r) => r.option.ranged));
    add(hurts.find((r) => !r.option.ranged));
    add(hurts.find((r) => r.option.arc === 'flank'));
    add(hurts.find((r) => r.option.arc === 'rear'));
    hurts.forEach(add);
    void enemy;
    return out.slice(0, 6);
  }

  /** How an attack strikes, in words (#240): from the front, flank or rear, fire or close combat. */
  function attackKind(o: AttackOption): string {
    return `${o.ranged ? 'fire' : 'close combat'}, ${o.arc === 'front' ? 'at its front' : `in its ${o.arc}`}`;
  }

  /** Where a move to attack would leave the unit, as regards the objectives (#240). */
  function attackWhereNote(unit: OwnUnit, hex: HexKey): string {
    if (hex === unit.hex) return '';
    const notes: string[] = [];
    if (leavesOwnFlag(unit)) notes.push(`it leaves ${objectiveName(unit.hex)}, where your flag stands unguarded`);
    if (view.objectives.includes(hex)) {
      const i = view.objectives.indexOf(hex);
      const holder = view.objectiveHolders[i];
      notes.push(view.scenario === 'hold' ? `it ends its move on ${objectiveName(hex)}${holder === ctx.me ? '' : `, planting your flag there${holder ? ` in place of ${player(holder)?.name ?? 'the enemy'}'s` : ''}`}` : `it ends its move on ${objectiveName(hex)}`);
    }
    return notes.length ? ` ⚠ ${notes.join('; ').replace(/^./, (c) => c.toUpperCase())}.` : '';
  }

  function moveToAttack(unit: OwnUnit, enemy: EnemyUnit, r: Reach, danger: number | null = null, choices: Reach[] = [], at = 0): void {
    saveForUndo();
    const prev = attackMoves.get(unit.id);
    const wasEnd = pathOf(unit.id).length ? plannedEnd(unit).hex : null;
    // #240: a later choice of hex keeps the orders from before the first, for cancelling.
    const before = prev && prev.target === enemy.id && at > 0 ? prev.before : orders[unit.id] ? JSON.parse(JSON.stringify(orders[unit.id])) : undefined;
    attackMoves.set(unit.id, { target: enemy.id, before, choices, at });
    const path = r.hex === unit.hex ? [] : routeSteps(reachable(unit).routes, r.hex);
    // #258: a unit attacking from an objective holds it by default rather than advancing off it.
    orders[unit.id] = { path, ...(r.facing !== undefined ? { facing: r.facing } : {}), target: enemy.id, ...(view.objectives.includes(r.hex) ? { hold: true as const } : {}) };
    dirty = true;
    const o = r.option;
    const how = o.ranged ? 'fire at' : 'attack';
    const where = path.length ? `move ${plural(path.length, 'hex', 'hexes')}${r.facing !== undefined ? ', turn' : ''} and ${how}` : r.facing !== undefined ? `turn and ${how}` : how;
    // #161: moving it off the hex it was ordered to is never quiet.
    const moved = wasEnd && wasEnd !== r.hex && at === 0 ? ` It no longer goes where you sent it, as it can't attack ${enemy.name} from there: Undo puts it back.` : '';
    const none = o.hits === 0 ? ' This attack does no damage.' : '';
    // #208: a unit that can fire, closing in instead, says why: its fire couldn't hurt this enemy from any hex it can reach.
    const charge = unit.range > 1 && !o.ranged ? ` ${unit.name} closes in for close combat: its fire couldn't hurt ${enemy.name} from anywhere it can reach this turn.` : '';
    const leaves = disengageNote(unit) + attackWhereNote(unit, r.hex); // #231: a free attack as it leaves an enemy's side, said with the order
    // #240: what kind of attack, and a second tap for another hex.
    const other = choices.length > 1 ? ` (${attackKind(o)}; place ${at + 1} of ${choices.length}: ${tapOrClick.toLowerCase()} ${enemy.name} again for ${at + 1 < choices.length ? `another, ${attackKind(choices[at + 1].option)}` : 'the choice of cancelling the attack'})` : ` (${attackKind(o)})`;
    say(!weak(o) ? `${unit.name} will ${where} ${sideOf(enemy.owner)} ${enemy.name}${other}: ${plural(o.hits, 'hit')}, ${tallyShort(o)}.${moraleNow(enemy.id)}${overkillNote(unit, enemy)}${leaves}${moved}${at > 0 ? '' : path.length && wasEnd === r.hex ? ' It attacks from where you sent it.' : path.length ? ` ${danger === null ? 'The best place to attack from' : danger ? `The safest good place to attack from, though ${plural(danger, 'enemy', 'enemies')} could strike it there ${untilNext()}` : `The safest good place to attack from: no enemy can strike it there ${untilNext()}`}; move it elsewhere to change it.` : ''}${at > 0 ? '' : charge}${coachAttack(unit, o)}`
      : `${unit.name} will ${where} ${sideOf(enemy.owner)} ${enemy.name}${other}, ${weakWhy(o)} from anywhere it can reach: ${tallyShort(o)}.${none}${leaves}${moved}${charge}${danger ? ` ⚠ ${plural(danger, 'enemy', 'enemies')} could strike it there ${untilNext()}.` : ''}${coachAttack(unit, o)}`, !!charge);
  }

  /** A tap or click that gave an order (#97): no terrain box on that hex until the pointer leaves it. */
  function blockTerrainBox(hex: HexKey): void {
    hoverBlock = hex;
    clearTimeout(hexTimer);
    hoveredHex = null;
  }

  /** Joining an attack (#94): its support raises the other attacks on the target too, so say so. */
  function joins(o: AttackOption): string {
    const others = pvAttacks().filter((e) => !e.free && e.target === o.target.id).length;
    return others ? ` ${others === 1 ? 'The other attack on it gets' : `The other ${others} attacks on it get`} +1 support too: see the End turn box for the totals.` : '';
  }

  /** Why a unit can't end its move on a hex (#74), in a few words. */
  function unreachableWhy(u: OwnUnit, hex: HexKey, routes: Map<HexKey, { cost: number; prev: HexKey }>): string {
    if (terrainAt(hex).impassable) return 'no unit can enter a lake.';
    if (routes.has(hex)) return 'another of your units is there, or will end its move there.';
    if (distance(u.hex, hex) > u.move) return `too far: it moves ${u.move} a turn, and that hex is ${distance(u.hex, hex)} away, so about ${Math.ceil(distance(u.hex, hex) / u.move)} turns over open ground.`;
    // Across a river (#154): name it, and say how to cross.
    // A river crossing from a hex it can reach, toward the hex clicked (roughly on the way).
    const onTheWay = (h: HexKey, n: HexKey) => distance(u.hex, n) + distance(n, hex) <= distance(u.hex, hex) + 1;
    if ([u.hex, ...routes.keys()].some((h) => neighbors(h).some((n) => onMap(view.map, n) && !routes.has(n) && fordsRiver(view.map, h, n) && onTheWay(h, n)))) {
      return view.weather === 'rain' ? 'a river is in the way, in flood (Rain): it can\'t be forded while the rain lasts; cross by a bridge.' : RIVER_NOTE;
    }
    // Movement first (#180): the cheapest way in from a hex it can reach, if the ground itself isn't too steep.
    const enemyHexes = new Set(others().map((e) => e.hex));
    const ins = [u.hex, ...routes.keys()].filter((h) => distance(h, hex) === 1 && !enemyHexes.has(h));
    const climbable = ins.filter((h) => Math.abs(elevationAt(hex) - elevationAt(h)) <= u.climb);
    if (ins.length && !climbable.length) return `too steep: every way in is a climb of more than ${u.climb === 1 ? '1 level' : `${u.climb} levels`} (a cliff).`;
    const costs = climbable.map((h) => (h === u.hex ? 0 : routes.get(h)!.cost) + stepCost(view.map, h, hex, view.weather)).filter(Number.isFinite);
    if (costs.length) { const need = Math.min(...costs); if (need > u.move) return `too far over this ground: it would need ${need} movement, and it has ${u.move}${Number.isInteger(need) ? '' : ' (a step along a road costs ½)'}.`; }
    if (others().some((e) => distance(e.hex, hex) === 1 || [...routes.keys()].some((h) => distance(h, e.hex) === 1))) return 'the way is blocked by an enemy: a unit that comes next to one must stop there.';
    return 'the way is blocked: steep ground, or an enemy it must stop next to.';
  }

  /** A short message over the map (#74): what a click did, or why it did nothing. Sticky messages stay until replaced. */
  let msgTimer = 0;
  /** A tap on a target already attacked (playtest 12): asked first, cancelled on a second tap. */
  let cancelAsk: { unit: UnitId; target: UnitId; at: number } | null = null;
  let msgSticky = false;
  /**
   * #279: no message box over the map (it got in the way). A message that only confirms an order is dropped, as the
   * map shows the order; one that matters (a refused, cancelled or dropped order: those that stay up, or start ⚠)
   * shows in the header's notice row.
   */
  function say(text: string, sticky = false, brief = false): void {
    const box = document.getElementById('mapmsg');
    if (!box) return;
    if (text && !sticky && !text.startsWith('⚠')) text = '';
    clearTimeout(msgTimer);
    msgSticky = sticky;
    box.textContent = text;
    box.hidden = !text;
    // Long enough to read on a phone (#182), where a message is folded to three lines.
    // A note about the view (#218) goes sooner: on a phone it sits over the map.
    if (text && !sticky) msgTimer = window.setTimeout(() => { box.hidden = true; }, brief ? 3000 : smallScreen() ? 8000 : 5000);
  }

  /** Turn the selected unit one hexside (#195): +1 clockwise, −1 anticlockwise; its attack is kept if it still can be. */
  function turnSelected(dir: 1 | -1): void {
    const u = ownUnit(selected);
    if (!u || !canOrder()) return;
    saveForUndo();
    const prev = orders[u.id]?.target;
    // #239: from the facing shown on the map (the preview's, which differs from the plan when a move is cut short).
    const facing = ((shownFacing(u) - dir + 6) % 6) as Facing;
    orders[u.id] = { ...orders[u.id], path: pathOf(u.id), facing, target: undefined };
    attackMoves.delete(u.id);
    const note = keepTarget(u, prev);
    dirty = true;
    say(`${u.name} will face ${FACING_NAMES[facing]} ${FACING_ARROWS[facing]}.${note}`, note.includes('dropped'));
    render();
  }

  /**
   * Face the nearest enemy (playtest 12): one tap instead of several drags. From where the unit will end its move,
   * the nearest enemy unit by hexes (ties by id), as the enemy would come at it from there.
   */
  function faceEnemy(): void {
    const u = ownUnit(selected);
    if (!u || !canOrder()) return;
    const end = plannedEnd(u).hex;
    const foe = [...others()].sort((a, b) => distance(end, shownHex(a)) - distance(end, shownHex(b)) || a.id.localeCompare(b.id))[0];
    if (!foe) return;
    const facing = facingToward(end, shownHex(foe));
    if (facing === plannedEnd(u).facing) { say(`${u.name} already faces ${sideOf(foe.owner)} ${foe.name}, the nearest enemy.`); return; }
    saveForUndo();
    const prev = orders[u.id]?.target;
    orders[u.id] = { ...orders[u.id], path: pathOf(u.id), facing, target: undefined };
    attackMoves.delete(u.id);
    const note = keepTarget(u, prev);
    dirty = true;
    say(`${u.name} will face ${FACING_NAMES[facing]} ${FACING_ARROWS[facing]}, toward ${sideOf(foe.owner)} ${foe.name}, the nearest enemy.${note}${dangerNote(u)}`, note.includes('dropped'));
    render();
  }

  /**
   * Advance or hold after combat (#235): an attacker that would advance into the hex its target leaves (destroyed,
   * broken or pushed back) can be ordered to hold its own hex instead.
   */
  function toggleHold(): void {
    const u = ownUnit(selected);
    const o = u ? orders[u.id] : undefined;
    if (!u || !o?.target || !canOrder()) return;
    saveForUndo();
    orders[u.id] = o.hold ? { path: o.path, ...(o.facing !== undefined ? { facing: o.facing } : {}), target: o.target } : { ...o, hold: true };
    dirty = true;
    say(orders[u.id].hold ? `${u.name} will hold its hex after the attack: it won't advance into the hex its target leaves.` : `${u.name} will advance after the attack if its target leaves its hex (and it's the strongest attacker next to it).`);
    render();
  }

  /** What the next Undo takes back (#218), for its button: the unit(s) whose orders it changes. */
  function undoWhat(): string {
    const before = history[history.length - 1];
    if (!before) return '';
    const ids = [...new Set([...Object.keys(before), ...Object.keys(orders)])]
      .filter((id) => JSON.stringify(before[id] ?? {}) !== JSON.stringify(orders[id] ?? {}));
    return ids.length === 1 ? ownUnit(ids[0])?.name ?? '' : ids.length ? plural(ids.length, 'unit') : '';
  }
  /** Undo the last change to the orders (#74). */
  function undo(): void {
    const before = history.pop();
    if (!before) return;
    // Say what was undone (#118), and select the unit it changed so the player can see it.
    const after = orders;
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((id) => JSON.stringify(before[id] ?? {}) !== JSON.stringify(after[id] ?? {}));
    redoSteps.push(after);
    orders = before;
    replanning = null;
    attackMoves.clear();
    dirty = true;
    const what = (id: UnitId) => {
      const b = before[id] ?? { path: [] }; const a = after[id] ?? { path: [] };
      const parts: string[] = [];
      if (JSON.stringify(b.path ?? []) !== JSON.stringify(a.path ?? [])) parts.push('move');
      if (b.facing !== a.facing) parts.push('turn');
      if (b.target !== a.target) { const t = others().find((e) => e.id === (a.target ?? b.target)); parts.push(`attack${t ? ` on ${sideOf(t.owner)} ${t.name}` : ''}`); }
      return `${ownUnit(id)?.name ?? 'a unit'}'s ${andList(parts.length ? parts : ['orders'])}`;
    };
    if (changed.length === 1) { selected = changed[0]; pinned = null; }
    // #258, #263: Undo goes back step by step, as far as the start of the turn: say how far it can go.
    const more = history.length ? ` Undo again for the change before (${plural(history.length, 'more step')}).` : ' That was the first change this turn.';
    say(`${changed.length === 0 ? 'Undone.' : changed.length === 1 ? `Undone: ${what(changed[0])}.` : `Undone: the orders of ${plural(changed.length, 'unit')} (${andList(changed.map((id) => ownUnit(id)?.name ?? id))}).`}${more} Redo (↷) puts it back.`);
    render();
  }

  /** Redo (#229): put back what the last Undo took back. */
  function redo(): void {
    const next = redoSteps.pop();
    if (!next) return;
    history.push(orders);
    const changed = [...new Set([...Object.keys(next), ...Object.keys(orders)])]
      .filter((id) => JSON.stringify(next[id] ?? {}) !== JSON.stringify(orders[id] ?? {}));
    orders = next;
    replanning = null;
    attackMoves.clear();
    dirty = true;
    if (changed.length === 1) { selected = changed[0]; pinned = null; }
    say(changed.length === 1 ? `Redone: ${ownUnit(changed[0])?.name ?? 'a unit'}'s orders are back.` : 'Redone.');
    render();
  }

  /**
   * Concede (#143): confirm first, then the concession goes to the next player like any turn's link.
   */
  function askConcede(): void {
    const eliminated = new Set(view.eliminated);
    const rest = ctx.players.filter((p) => p.id !== ctx.me && !eliminated.has(p.id));
    const what = rest.length === 1
      ? `Your army leaves the field and the battle ends. You can't win: a player who concedes doesn't keep their points.`
      : 'Your army leaves the field and the battle goes on without you. You can\'t win: a player who concedes doesn\'t keep their points.';
    const dlg = openDialog('Concede the battle?', `<p>${what}</p><p class="small">Nothing is sent yet: the concession is final once you send the link, as with any turn.</p>
      <p class="cta"><button data-concede-yes>Concede</button> <button class="secondary" data-dialog-close>Keep fighting</button></p>`);
    dlg.querySelector('[data-concede-yes]')!.addEventListener('click', async () => {
      dlg.close();
      busy = true;
      try { await ctx.onConcede!(`<p><b>You concede.</b> ${what}</p>`); } finally { busy = false; }
    });
  }

  /** Clear every order this turn (#74); Undo brings them back. */
  function clearOrders(): void {
    if (!Object.keys(toOrders()).length) return;
    saveForUndo();
    orders = {};
    dirty = true;
    // #258, #263: Clear all takes back orders only: the card played stays played.
    say(`All orders cleared.${ctx.played ? ` Your card (${cardName(ctx.played.card, view.era)}) stays played: change it with Your cards.` : ''} Undo brings the orders back.`, !!ctx.played);
    render();
  }

  /** Select a unit and zoom the map to it (its info box shows on hover, #41). */
  showUnitOnMap = (id) => { if (units().some((u) => u.id === id)) focusUnit(id); };
  wireShowUnit();
  function focusUnit(id: UnitId): void {
    selected = id;
    pinned = null;
    const u = ownUnit(id);
    const why = u ? noTargetNote(u) : ''; // #135
    say(why);
    const found = units().find((u) => u.id === id);
    const hex = found ? shownHex(found) : undefined;
    // On a phone, no further in than the tappable size (#156): a bigger jump lost the player's bearings.
    const enough = smallScreen() ? MIN_OPEN_ZOOM.touch : FOCUS_ZOOM;
    // #263: a unit ordered to attack is framed with its target, zooming out as far as needed to show both.
    const t = u && orders[u.id]?.target ? units().find((x) => x.id === orders[u.id]!.target) : undefined;
    const both = hex && t ? boxOf([hex, shownHex(t)]) : null;
    const wrapEl = document.getElementById('mapwrap');
    const fits = both && wrapEl ? Math.min(wrapEl.clientWidth / (both.x1 - both.x0), viewH(wrapEl) / (both.y1 - both.y0)) : Infinity;
    const want = Math.max(ZOOMS[0], Math.min(Math.max(zoom, enough), fits));
    if (hex && Math.abs(zoom - want) > 1e-6) setZoom(want);
    render();
    if (both && wrapEl) wrapEl.scrollTo({ left: both.cx * zoom - wrapEl.clientWidth / 2, top: both.cy * zoom - viewH(wrapEl) / 2, behavior: 'smooth' });
    else if (hex) centerOn(hex, true);
    pulse(hex);
  }

  /** Zoom, keeping a point of the map where it is on the screen: `anchor` (map units), or the centre of the view. */
  function setZoom(z: number, anchor?: { x: number; y: number }): void {
    const wrap = document.getElementById('mapwrap');
    if (!wrap) { zoom = z; return; }
    const ax = anchor?.x ?? (wrap.scrollLeft + wrap.clientWidth / 2) / zoom;
    const ay = anchor?.y ?? (wrap.scrollTop + viewH(wrap) / 2) / zoom;
    const sx = ax * zoom - wrap.scrollLeft; // where the point is in the view
    const sy = ay * zoom - wrap.scrollTop;
    zoom = z;
    renderMap();
    wrap.scrollLeft = ax * zoom - sx;
    wrap.scrollTop = ay * zoom - sy;
    rememberView();
  }

  /** Note the zoom and the centre of the view, so the next screen of this game can keep them (#75). */
  function rememberView(): void {
    const wrap = document.getElementById('mapwrap');
    if (!wrap) return;
    const w = toWorld((wrap.scrollLeft + wrap.clientWidth / 2) / zoom, (wrap.scrollTop + viewH(wrap) / 2) / zoom);
    lastView = { game: ctx.gameName, zoom, ...w };
    // #170: the player's own view, for the next time they open this game (not while gliding: only where it settles).
    if (ctx.me && !glideOn) {
      clearTimeout(saveViewTimer);
      const v = lastView;
      saveViewTimer = window.setTimeout(() => { try { localStorage.setItem(VIEW_KEY + viewKey(), JSON.stringify(v)); } catch { /* not remembered */ } }, 300);
    }
  }
  let saveViewTimer = 0;
  // The turn-start screen (no `me` yet) opens on the view of the player whose turn it is.
  const viewKey = () => `${ctx.gameName}|${ctx.me ?? ctx.current}`;
  /** Map units on the drawing, to and from map units from hex 0,0 (the drawn area moves as it grows, #145). */
  const toWorld = (x: number, y: number) => ({ x: x + Math.sqrt(3) * SIZE * area.c0 - MARGIN - SIZE, y: y + 1.5 * SIZE * area.r0 - MARGIN - SIZE });
  const toDrawn = (x: number, y: number) => ({ x: x - Math.sqrt(3) * SIZE * area.c0 + MARGIN + SIZE, y: y - 1.5 * SIZE * area.r0 + MARGIN + SIZE });

  function zoomStep(dir: 1 | -1): void {
    const i = ZOOMS.findIndex((z) => z >= zoom - 1e-6);
    // With a unit selected, zoom about it (#100), so it stays where it is on the screen.
    const sel = units().find((u) => u.id === selected);
    setZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i === -1 ? ZOOMS.length - 1 : i) + dir))], sel ? px(sel.hex) : undefined);
  }

  /** The zooms Fit map can give: the whole map, and on a phone the tappable fit to the map's height (#120). */
  // ---- the focus (#145): Fit map frames one player's units, the objectives, or the whole battle.
  /** The hexes the focus takes in: a player's units (where they will end), the objectives, or everything. */
  function focusHexes(f = focusOn): HexKey[] {
    if (f === 'objectives') return view.objectives.length ? view.objectives : [middle];
    if (f === 'all') return interest();
    const theirs = units().filter((u) => u.owner === f).map((u) => shownHex(u));
    if (theirs.length) return theirs;
    return f === ctx.me && zone.size ? [...zone] : [middle];
  }
  /** The box round some hexes on the drawn map, with a hex to spare on each side. */
  function boxOf(hexes: HexKey[]) {
    const pts = hexes.map((h) => px(h));
    const pad = SIZE * 2;
    const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
    const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad;
    return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }
  /** The zooms Fit map can give: framing the focus, and on a phone the nearest zoom big enough to tap (#120). */
  function fitZooms(): { both: number; tappable: number | null } {
    const wrap = document.getElementById('mapwrap');
    if (!wrap) return { both: zoom, tappable: null };
    const b = boxOf(focusHexes());
    // On a phone, never further in than 100% (#207): framing a few units had jumped to 200%.
    const both = Math.min(wrap.clientWidth / (b.x1 - b.x0), viewH(wrap) / (b.y1 - b.y0), smallScreen() ? 1 : 2);
    return { both, tappable: smallScreen() && both < MIN_OPEN_ZOOM.touch ? MIN_OPEN_ZOOM.touch : null };
  }
  /**
   * Glide to a zoom and a centre (#145): the view eases across rather than jumping, so the player keeps
   * their bearings. While it moves only the drawing's size changes; it is drawn again at the end.
   */
  let gliding = 0;
  let glideOn = false;
  function glideTo(z1: number, cx: number, cy: number): void {
    const wrap = document.getElementById('mapwrap');
    if (!wrap?.querySelector('svg')) return;
    // A point given on the drawing moves when the drawn area grows to the west or north: follow it.
    let origin = area;
    const follow = () => { cx += Math.sqrt(3) * SIZE * (origin.c0 - area.c0); cy += 1.5 * SIZE * (origin.r0 - area.r0); origin = area; };
    // Zooming out, draw the wider area first, so the edges never show blank on the way.
    if (z1 < zoom && view.map.kind === 'world') { drawnAreas.set(ctx.gameName, fillView(areaFor(), wrap, z1)); renderMap(); follow(); }
    const svg = wrap.querySelector('svg')!;
    const z0 = zoom;
    const x0 = (wrap.scrollLeft + wrap.clientWidth / 2) / zoom;
    const y0 = (wrap.scrollTop + viewH(wrap) / 2) / zoom;
    const { w, h } = baseSize();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const start = performance.now();
    const run = ++gliding;
    glideOn = true;
    const DURATION = reduce ? 0 : 600;
    const step = (now: number) => {
      if (run !== gliding) return; // a newer glide took over
      const t = DURATION ? Math.min(1, (now - start) / DURATION) : 1;
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; // ease in and out
      const z = z0 + (z1 - z0) * e;
      const x = x0 + (cx - x0) * e;
      const y = y0 + (cy - y0) * e;
      if (t < 1) {
        svg.setAttribute('width', (w * z).toFixed(0));
        svg.setAttribute('height', (h * z).toFixed(0));
        wrap.scrollLeft = x * z - wrap.clientWidth / 2;
        wrap.scrollTop = y * z - viewH(wrap) / 2;
        requestAnimationFrame(step);
        return;
      }
      zoom = z1;
      glideOn = false;
      renderMap();
      follow();
      wrap.scrollLeft = cx * zoom - wrap.clientWidth / 2;
      wrap.scrollTop = cy * zoom - viewH(wrap) / 2;
      rememberView();
    };
    requestAnimationFrame(step);
  }
  /**
   * Frame the focus chosen in Show (#145). #281: Fit map (the whole battle) shows all of it, even where the hexes are
   * then too small to tap (a tap zooms in first, #120); a player's units or the objectives frame at a tappable size.
   */
  function zoomToFit(): void {
    const { both, tappable } = fitZooms();
    const b = boxOf(focusHexes());
    glideTo(focusOn === 'all' || tappable === null ? both : tappable, b.cx, b.cy);
  }
  function focusOptions(): string {
    const opts = [...ctx.players.map((p) => [p.id, p.id === ctx.me ? `Your units` : `${p.name}'s units`] as const),
      ...(view.objectives.length ? [['objectives', 'Objectives'] as const] : []), ['all', 'Fit map'] as const]; // #281: Fit map is the whole battle
    return opts.map(([v, label]) => `<option value="${esc(v)}"${v === focusOn ? ' selected' : ''}>${esc(label)}</option>`).join('');
  }
  /** A touch screen, or a narrow one: hexes must stay big enough to tap (#120). */
  /**
   * The height of the part of the map box on screen (#163): while deploying, the box can run below the
   * bottom of the window, and framing or centring on its full height would put things off screen.
   */
  function viewH(wrap: HTMLElement): number {
    const top = Math.max(0, wrap.getBoundingClientRect().top);
    return Math.max(120, Math.min(wrap.clientHeight, window.innerHeight - top - 4));
  }
  const smallScreen = () => touch || (document.getElementById('mapwrap')?.clientWidth ?? 1000) < 600;
  /** A short, wide screen: a phone held sideways (#263). Matches the media query in style.css. */
  const shortScreen = () => window.matchMedia?.('(max-height: 500px) and (min-width: 601px)').matches ?? false;

  function centerOn(hex: HexKey, smooth: boolean): void {
    const wrap = document.getElementById('mapwrap');
    if (!wrap) return;
    const p = px(hex);
    const viewW = wrap.clientWidth;
    wrap.scrollTo({ left: p.x * zoom - viewW / 2, top: p.y * zoom - viewH(wrap) / 2, behavior: smooth ? 'smooth' : 'auto' });
  }

  function pulse(hex: HexKey | undefined): void {
    if (!hex) return;
    const svg = document.querySelector('#mapwrap svg');
    if (!svg) return;
    const p = px(hex);
    svg.insertAdjacentHTML('beforeend', `<circle class="pulse" cx="${p.x}" cy="${p.y}" r="${SIZE}"/>`);
    setTimeout(() => svg.querySelector('.pulse')?.remove(), 1600);
  }

  async function endTurn(): Promise<void> {
    if (!ctx.onEndTurn || busy) return;
    if (needCard()) return; // #204
    // The page opens the review-and-send page (#44, #283); going back from it comes straight back here.
    await ctx.onEndTurn(toOrders(), previewHtml());
  }

  // ---------------------------------------------------------------- map

  /** A small triangle on the edge of a counter pointing the way the unit faces. */
  function facingWedge(hex: HexKey, facing: Facing, color: string, cls = 'facing'): string {
    const p = px(hex);
    const a = (FACING_ANGLES[facing] * Math.PI) / 180;
    const r = SIZE * 0.6;
    const at = (dist: number, side: number) =>
      `${(p.x + Math.cos(a) * dist - Math.sin(a) * side).toFixed(1)},${(p.y + Math.sin(a) * dist + Math.cos(a) * side).toFixed(1)}`;
    return `<polygon class="${cls}" points="${at(r + 8, 0)} ${at(r - 2, -6)} ${at(r - 2, 6)}" fill="${color}"/>`;
  }

  function renderMap(): void {
    const wrap = document.getElementById('mapwrap')!;
    // The drawn area grows to take in anything that has moved out toward its edge; the view is shifted to match,
    // so nothing on screen jumps.
    const before = area;
    area = fillView(areaFor(), wrap);
    const dx = Math.sqrt(3) * SIZE * (before.c0 - area.c0);
    const dy = 1.5 * SIZE * (before.r0 - area.r0);
    const { w, h } = baseSize();
    const out: string[] = [];
    out.push(`<svg viewBox="0 0 ${w.toFixed(0)} ${h.toFixed(0)}" width="${(w * zoom).toFixed(0)}" height="${(h * zoom).toFixed(0)}" xmlns="http://www.w3.org/2000/svg">`);
    out.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke"/></marker></defs>`);
    // Terrain icons at every zoom (#64); zoomed out, a little larger in the hex so they stay readable.
    const iconScale = zoom >= 0.65 ? 0.6 : 0.75;
    for (let r = area.r0; r <= area.r1; r++) {
      for (let c = area.c0; c <= area.c1; c++) {
        const hex = `${c},${r}`;
        const p = px(hex);
        // #53: the colour shows the elevation (lakes stay blue); an icon shows the terrain.
        const e = elevationAt(hex);
        const type = terrainTypeAt(view.map, hex);
        out.push(`<polygon class="hex" data-hex="${hex}" points="${hexPoints(p.x, p.y)}" fill="${type === 'water' ? TERRAIN.water.color : elevationColor(e)}"/>`);
        out.push(terrainIcon(type, p.x, p.y + SIZE * 0.1, iconScale));
        // Zoomed in (#185), each hex says its height, small, near its top, as well as by its colour.
        if (zoom >= 1.4 && type !== 'water') out.push(`<text class="elev" x="${p.x.toFixed(1)}" y="${(p.y - SIZE * 0.55).toFixed(1)}">${e}</text>`);
      }
    }
    // Cliffs: edges where the ground drops 2 or more levels (too steep for most units).
    for (let r = area.r0; r <= area.r1; r++) {
      for (let c = area.c0; c <= area.c1; c++) {
        const hex = `${c},${r}`;
        const p = px(hex);
        neighbors(hex).forEach((n, dir) => {
          if (dir !== 0 && dir !== 4 && dir !== 5) return; // each shared edge once: E, SW, SE
          if (!onMap(view.map, n) || !inArea(n) || Math.abs(elevationAt(n) - elevationAt(hex)) < 2) return;
          const a = FACING_ANGLES[dir];
          const end = (deg: number) => `${(p.x + SIZE * Math.cos((deg * Math.PI) / 180)).toFixed(1)},${(p.y + SIZE * Math.sin((deg * Math.PI) / 180)).toFixed(1)}`;
          out.push(`<polyline class="cliff" points="${end(a - 30)} ${end(a + 30)}"/>`);
        });
      }
    }
    // Rivers run along hex edges; roads join hex centres; a road crossing a river is a bridge.
    const edgeEnds = (k: string) => {
      const [a, b] = k.split('|');
      const dir = neighbors(a).indexOf(b);
      const p = px(a);
      const ang = FACING_ANGLES[dir];
      const end = (deg: number) => `${(p.x + SIZE * Math.cos((deg * Math.PI) / 180)).toFixed(1)},${(p.y + SIZE * Math.sin((deg * Math.PI) / 180)).toFixed(1)}`;
      return `${end(ang - 30)} ${end(ang + 30)}`;
    };
    const feats = areaFeatures();
    const rivers = new Set(feats.rivers);
    for (const k of feats.rivers) out.push(`<polyline class="river" points="${edgeEnds(k)}"/>`);
    for (const k of feats.roads) {
      const [a, b] = k.split('|');
      if (rivers.has(k)) {
        const pa = px(a);
        const pb = px(b);
        const at = (f: number) => `${(pa.x + (pb.x - pa.x) * f).toFixed(1)},${(pa.y + (pb.y - pa.y) * f).toFixed(1)}`;
        out.push(`<polyline class="bridge" points="${at(0.3)} ${at(0.7)}"/>`);
      }
    }
    // #274: a road stops at the edge of a town's hex (the hexside it comes in by), not over the town's icon.
    const town = townTerrain(view.map);
    for (const k of feats.roads) {
      const [a, b] = k.split('|');
      const ta = terrainTypeAt(view.map, a) === town ? 0.5 : 0;
      const tb = terrainTypeAt(view.map, b) === town ? 0.5 : 1;
      if (tb - ta <= 0) continue; // two towns side by side: the road is all inside them
      const pa = px(a);
      const pb = px(b);
      const at = (f: number) => `${(pa.x + (pb.x - pa.x) * f).toFixed(1)},${(pa.y + (pb.y - pa.y) * f).toFixed(1)}`;
      out.push(`<polyline class="road" points="${at(ta)} ${at(tb)}"/>`);
    }
    view.objectives.forEach((hex, i) => {
      const p = px(hex);
      const owner = view.objectiveOwners[i];
      // A flag (Capture the Flags, #37) is drawn in its owner's colour, with a pennant.
      out.push(owner
        ? `<g class="flag"><circle class="objective" cx="${p.x}" cy="${p.y}" r="${SIZE * 0.8}" style="stroke:${colorOf(owner)}"/>`
          + `<path d="M${p.x - SIZE * 0.55},${p.y - SIZE * 0.85} l0,-${SIZE * 0.5} l${SIZE * 0.45},${SIZE * 0.17} l-${SIZE * 0.45},${SIZE * 0.17}" fill="${colorOf(owner)}" stroke="${colorOf(owner)}" stroke-width="1.5"/></g>`
        : `<circle class="objective" cx="${p.x}" cy="${p.y}" r="${SIZE * 0.8}"/>`);
      // Its name on the map (#172), so "the north-west objective" in the text can be found on the map.
      if (view.objectives.length > 1 && !owner) out.push(`<text class="obj-name" x="${p.x}" y="${(p.y + SIZE * 1.35).toFixed(1)}">${esc(objectiveName(hex).replace(/^the /, '').replace(/ objective/, ''))}</text>`);
      // Who holds it (#76): a ring in the holder's colour; red dashes when contested.
      const holder = view.objectiveHolders[i];
      if (holder) out.push(`<circle class="obj-held" cx="${p.x}" cy="${p.y}" r="${SIZE * 0.92}" style="stroke:${colorOf(holder)};fill:${colorOf(holder)}"/>`);
      // Hold the Field (#127): the flag planted there, as a pennant in its owner's colour.
      if (holder && view.scenario === 'hold') out.push(`<path class="claim-flag" d="M${p.x + SIZE * 0.35},${p.y - SIZE * 0.2} l0,-${SIZE * 0.75} l${SIZE * 0.5},${SIZE * 0.19} l-${SIZE * 0.5},${SIZE * 0.19}" fill="${colorOf(holder)}" stroke="${colorOf(holder)}" stroke-width="1.5"/>`);
      else if (view.objectiveContested[i]) out.push(`<circle class="obj-contested" cx="${p.x}" cy="${p.y}" r="${SIZE * 0.92}"/>`);
    });
    const sel = ownUnit(selected);
    if (sel && canOrder()) {
      const danger = moveDanger(sel);
      const foes = new Set(others().map((e) => shownHex(e)));
      for (const hex of reachable(sel).stops) {
        const p = px(hex);
        const d = danger?.get(hex);
        out.push(`<polygon class="reach" points="${hexPoints(p.x, p.y)}"/>`);
        // #232: a move hex next to an enemy has a red bar on the side it shares with it, so contact is plain to see.
        for (const n of neighbors(hex)) {
          if (!foes.has(n)) continue;
          const q = px(n);
          const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
          const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
          const ux = -(q.y - p.y) / len * SIZE * 0.42, uy = (q.x - p.x) / len * SIZE * 0.42;
          const ix = (p.x - mx) * 0.12, iy = (p.y - my) * 0.12; // just inside the move hex
          out.push(`<line class="contact" x1="${(mx + ix - ux).toFixed(1)}" y1="${(my + iy - uy).toFixed(1)}" x2="${(mx + ix + ux).toFixed(1)}" y2="${(my + iy + uy).toFixed(1)}"/>`);
        }
        // How safe each move hex is (#153): a dot, green, amber or red, low in the hex.
        if (d) out.push(`<circle class="danger-dot ${d}" cx="${p.x}" cy="${(p.y + SIZE * 0.6).toFixed(1)}" r="${(SIZE * 0.22).toFixed(1)}"><title>${d === 'safe' ? `No enemy can strike here ${untilNext()}` : d === 'risky' ? `Enemies could strike here ${untilNext()}` : `One enemy alone could destroy it here ${untilNext()}`}</title></circle>`);
      }
      const now = targetOptions(sel);
      for (const o of now) {
        const p = px(o.target.hex);
        // An attack that doesn't beat the defence (close combat: the minimum hit, #126; fire: none, #148) is marked grey (#73).
        out.push(`<polygon class="target-mark${orders[sel.id]?.target === o.target.id ? ' on' : ''}${weak(o) ? ' none' : ''}" points="${hexPoints(p.x, p.y, SIZE * 0.86)}"/>`);
      }
      // Enemies it could attack after moving (#113): a thinner mark, and a crosshair on each hex it could attack from.
      const { best, from } = attackReach(sel);
      for (const [id, r] of best) {
        if (now.some((o) => o.target.id === id)) continue;
        const p = px(r.option.target.hex);
        out.push(`<polygon class="target-mark far${weak(r.option) ? ' none' : ''}" points="${hexPoints(p.x, p.y, SIZE * 0.86)}"/>`);
      }
      for (const [hex, list] of from) {
        if (hex === plannedEnd(sel).hex) continue;
        const hits = Math.max(...list.map((o) => o.hits));
        const p = px(hex);
        // #240: front, flank or rear, the best this hex offers, so a flank attack is found at a glance.
        const bestArc = (l: AttackOption[]) => l.some((o) => o.arc === 'rear') ? 'rear' : l.some((o) => o.arc === 'flank') ? 'flank' : 'front';
        const arc = bestArc(list);
        // #247: a hex next to two enemies said "rear" for one of them, and was taken for the other. Each crosshair
        // carries its arc against each enemy; pointing at an enemy shows only its own (aimAt), and a hex that reaches
        // several names the enemy its label is for.
        const targets = [...new Set(list.map((o) => o.target.id))];
        const arcs = targets.map((t) => `${t}:${bestArc(list.filter((o) => o.target.id === t))}`).join(' ');
        const forWhom = targets.length > 1 ? list.find((o) => o.arc === arc)?.target : undefined;
        const label = forWhom ? `${arc}: ${forWhom.name}` : arc;
        out.push(`<g class="attack-from${hits >= 3 ? ' strong' : ''} ${arc}" data-arcs="${esc(arcs)}" data-label="${esc(label)}"><title>Attack from here: ${esc(label)}${arc === 'front' ? '' : ` (+${arc === 'rear' ? 2 : 1})`}</title><circle cx="${p.x}" cy="${p.y}" r="${SIZE * 0.32}"/><path d="M${p.x - SIZE * 0.45},${p.y}h${SIZE * 0.9}M${p.x},${p.y - SIZE * 0.45}v${SIZE * 0.9}"/><text class="arc-label" x="${p.x}" y="${(p.y - SIZE * 0.52).toFixed(1)}">${esc(label)}</text></g>`);
      }
    }
    if (showReplay) {
      for (const e of reportEvents()) {
        if (e.type === 'move' && e.path.length > 1) {
          // Not to be taken for a river (#124): the mover's colour, dashed, on a pale halo, ending in an arrow.
          out.push(`<polyline class="path trail-halo" points="${polyline(e.path)}"/><polyline class="path trail" points="${polyline(e.path)}" stroke="${colorOf(e.owner)}" marker-end="url(#arrow)"/>`);
        } else if (e.type === 'attack' && e.attackerHex) {
          out.push(`<polyline class="path" points="${polyline([e.attackerHex, e.targetHex])}" stroke="${e.hits ? '#d33' : '#555'}" stroke-dasharray="2 3" marker-end="url(#arrow)"/>`);
        }
      }
    }
    for (const u of myUnits()) {
      const path = pathOf(u.id);
      if (path.length) {
        out.push(`<polyline class="path${u.id === selected ? ' active' : ''}" points="${polyline([u.hex, ...path])}" stroke="#fff" stroke-dasharray="6 4"/>`);
      }
      // A phantom where a unit ordered to move starts (#117): the unit itself is drawn where it will end.
      if (path.length) {
        const p = px(u.hex);
        out.push(`<g class="planned phantom"><circle cx="${p.x}" cy="${p.y}" r="${SIZE * 0.6}" stroke="${colorOf(u.owner)}"/>${facingWedge(u.hex, u.facing, colorOf(u.owner), 'facing planned-facing')}</g>`);
      }
    }
    // The attacks this turn would make, with their hits.
    for (const e of pvAttacks()) {
      const a = px(e.attackerHex);
      const t = px(e.targetHex);
      const mx = (a.x + t.x) / 2;
      const my = (a.y + t.y) / 2;
      out.push(`<g class="preview-attack${e.attacker === selected || e.target === selected ? ' active' : ''}">`
        + `<polyline class="path" points="${polyline([e.attackerHex, e.targetHex])}" stroke="${e.hits ? '#b3261e' : '#666'}"${e.ranged ? ' stroke-dasharray="7 4"' : ''} marker-end="url(#arrow)"/>`
        + `<circle cx="${mx}" cy="${my}" r="8" fill="${e.hits ? '#b3261e' : '#666'}"/><text x="${mx}" y="${my}">${e.hits}</text>`
        // #240: an attacker ordered to hold its hex after the attack is marked so, by its end of the line.
        + (e.attackerOwner === ctx.me && orders[e.attacker]?.hold ? `<text class="hold-mark" x="${(a.x * 0.75 + t.x * 0.25).toFixed(1)}" y="${(a.y * 0.75 + t.y * 0.25 - 10).toFixed(1)}"><title>Then: hold. It keeps its hex after the attack.</title>hold</text>` : '')
        + '</g>');
    }
    if (reachAllOn && canOrder()) {
      // The whole army's reach (#220): every hex one of your units could move to this turn, outlined in your colour.
      const all = new Set<HexKey>();
      for (const u of myUnits()) for (const h of reachable(u).stops) all.add(h);
      const col = colorOf(ctx.me ?? '');
      for (const hex of all) {
        if (!inArea(hex)) continue;
        const p = px(hex);
        out.push(`<polygon class="reach-all" style="stroke:${col}" points="${hexPoints(p.x, p.y, SIZE * 0.8)}"/>`);
      }
    }
    if (th) {
      // Threats (#104): shaded by how many enemy units could strike there next turn.
      for (const [hex, list] of Object.entries(th.byHex)) {
        if (!inArea(hex)) continue;
        const p = px(hex);
        // Three distinct levels (#116): shaded, then a dashed and a solid red border inside the hex.
        const lvl = Math.min(list.length, 3);
        out.push(`<polygon class="threat t${lvl}" points="${hexPoints(p.x, p.y)}"/>`);
        out.push(`<polygon class="threat-edge t${lvl}" points="${hexPoints(p.x, p.y, SIZE * 0.84)}"/>`); // every level outlined (#187)
      }
    }
    if (ctx.mode === 'deploy') {
      // The other players' zones (#185), faint, in their colours.
      for (const z of ctx.deploy?.others ?? []) for (const hex of z.hexes) { const p = px(hex); out.push(`<polygon class="zone other" style="fill:${colorOf(z.player)};stroke:${colorOf(z.player)}" points="${hexPoints(p.x, p.y, SIZE * 0.9)}"/>`); }
      // In the player's own colour, dashed, so it can't be taken for a river (#166).
      const zc = ctx.me ? colorOf(ctx.me) : '#555';
      for (const hex of zone) { const p = px(hex); out.push(`<polygon class="zone${placing ? ' active' : ''}" style="fill:${zc};stroke:${zc}" points="${hexPoints(p.x, p.y, SIZE * 0.9)}"/>`); }
      // #236: zone hexes a river or a cliff boxes in, marked so a player can keep fast units out of them.
      for (const hex of boxed()) { const p = px(hex); out.push(`<text class="boxed-mark" x="${p.x}" y="${(p.y - SIZE * 0.45).toFixed(1)}"><title>Boxed in: a river or a cliff stands between this hex and the objectives (the first move ends at the bank)</title>≋</text>`); }
    }
    // #261: the main body, the army's centre weighted by points, marked with a cross in the viewer's colour.
    const body = ctx.mode === 'orders' ? threatData()?.mainBody : undefined;
    if (body) {
      const p = px(body);
      const r = SIZE * 0.95; // longer than a counter is wide, so it shows round a unit standing there
      out.push(`<g class="main-body" style="stroke:${ctx.me ? colorOf(ctx.me) : "#1f3b57"}"><title>Your main body: the centre of your army, weighted by unit points. A unit more than ${MAIN_BODY_RANGE} hexes from it is isolated, and its morale suffers.</title><path d="M${(p.x - r).toFixed(1)},${p.y.toFixed(1)}h${(2 * r).toFixed(1)}M${p.x.toFixed(1)},${(p.y - r).toFixed(1)}v${(2 * r).toFixed(1)}"/></g>`);
    }
    // Units of the same type on a side are numbered on the counter (#194), as in their names ("Rifles 2").
    const sameType = (u: VisibleUnit) => units().filter((x) => x.owner === u.owner && x.type === u.type).length > 1;
    for (const u of units()) {
      const at = shownHex(u);
      const p = px(at);
      const num = sameType(u) ? / (\d+)$/.exec(u.name)?.[1] : undefined;
      out.push(`<g class="unit${u.id === selected ? ' is-selected' : ''}${at !== u.hex ? ' moving' : ''}" data-unit="${esc(u.id)}" data-hex="${at}">${facingWedge(at, shownFacing(u), colorOf(u.owner))}<circle class="body" cx="${p.x}" cy="${p.y}" r="${SIZE * 0.6}" fill="${colorOf(u.owner)}"/>`
        + `<text x="${p.x}" y="${p.y - 1}">${esc(u.code)}</text>`
        + `<circle cx="${p.x + SIZE * 0.5}" cy="${p.y - SIZE * 0.45}" r="7" fill="#fffdf8" stroke="${colorOf(u.owner)}"/>`
        + `<text class="str" x="${p.x + SIZE * 0.5}" y="${p.y - SIZE * 0.45}">${u.strength}</text>`
        + (num ? `<text class="num" x="${p.x - SIZE * 0.5}" y="${p.y + SIZE * 0.5}">${esc(num)}</text>` : '') + '</g>');
    }
    // #237: own units isolated from their main body (morale suffers), ringed in amber where their orders leave them.
    const iso = ctx.mode === 'orders' ? threatData()?.isolated : undefined;
    if (iso) for (const u of myUnits()) {
      if (!iso[u.id]) continue;
      const p = px(shownHex(u));
      out.push(`<circle class="isolated-ring" cx="${p.x}" cy="${p.y}" r="${(SIZE * 0.78).toFixed(1)}"><title>${esc(u.name)} is ${esc(iso[u.id])}: the cross marks the main body</title></circle>`);
    }
    // Objective rings on top of the units (#194), so a unit standing on an objective is plain to see.
    view.objectives.forEach((hex) => {
      if (!units().some((u) => shownHex(u) === hex)) return;
      const p = px(hex);
      out.push(`<circle class="objective over" cx="${p.x}" cy="${p.y}" r="${SIZE * 0.8}"/>`);
    });
    // #231: the attacks ordered on each enemy, added up on the map as they're given: the hits, or ✕ when they destroy it.
    if (canOrder() && pv) {
      const byTarget = new Map<UnitId, number>();
      for (const e of pvAttacks()) if (!e.free && e.attackerOwner === ctx.me) byTarget.set(e.target, (byTarget.get(e.target) ?? 0) + e.hits);
      for (const [id, hits] of byTarget) {
        const t = units().find((u) => u.id === id);
        if (!t) continue;
        const p = px(shownHex(t));
        const dead = hits >= t.strength;
        const label = dead ? '✕' : `−${hits}`;
        out.push(`<g class="hit-badge${dead ? ' kill' : ''}"><rect x="${(p.x - SIZE * 0.55).toFixed(1)}" y="${(p.y + SIZE * 0.42).toFixed(1)}" width="${(SIZE * 1.1).toFixed(1)}" height="${(SIZE * 0.5).toFixed(1)}" rx="4"/>`
          + `<text x="${p.x}" y="${(p.y + SIZE * 0.68).toFixed(1)}">${label}</text><title>${dead ? `Your attacks destroy it (${plural(hits, 'hit')} on strength ${t.strength})` : `Your attacks: ${plural(hits, 'hit')} on strength ${t.strength}`}</title></g>`);
      }
    }
    // The selected unit's planned position is a handle (#39): press and drag left or right to turn it.
    const handleUnit = ownUnit(selected);
    if (handleUnit && canOrder()) {
      const h = shownHex(handleUnit);
      const p = px(h);
      out.push(`<polygon class="turn-handle" data-hex="${h}" points="${hexPoints(p.x, p.y)}"><title>Drag left or right to turn</title></polygon>`
        + `<text class="turn-hint" x="${p.x}" y="${p.y + SIZE * 1.05}">⟲ drag ⟳</text>`);
    }
    out.push('</svg>');
    wrap.innerHTML = out.join('');
    if (dx || dy) { wrap.scrollLeft += dx * zoom; wrap.scrollTop += dy * zoom; }
  }

  // ---------------------------------------------------------------- side panel

  function unitDesc(id: UnitId | null, owner: PlayerId, type?: string | null): string {
    const own = myUnits().find((u) => u.id === id);
    if (own) return own.name;
    const other = others().find((u) => u.id === id);
    if (other) return `${sideOf(owner)} ${other.name}`;
    const name = id ? view.names[id] : undefined; // a destroyed unit keeps its numbered name (#81)
    if (name) return owner === ctx.me ? name : `${sideOf(owner)} ${name}`;
    return `${owner === ctx.me ? 'your' : sideOf(owner)} ${type ? dsName(type) : 'unit'}`;
  }

  /** Why points were scored, by scenario (#37). */
  /**
   * An objective's name by where it lies on the map (#119): "the west objective", "the middle objective",
   * "the north-east objective"; numbered if two would share a name.
   */
  function objectiveName(hex: HexKey): string {
    // By its direction from the centre of the battle (#145); the one at the centre is the middle objective.
    const names = view.objectives.map((h) => {
      if (distance(h, middle) <= 1) return 'middle';
      const a = toPixel(h, 1); const c = toPixel(middle, 1);
      return directionName((Math.atan2(a.y - c.y, a.x - c.x) * 180) / Math.PI);
    });
    const i = view.objectives.indexOf(hex);
    if (i < 0) return 'an objective';
    const same = names.filter((n) => n === names[i]).length > 1 ? ` ${names.slice(0, i + 1).filter((n) => n === names[i]).length}` : '';
    return view.scenario === 'hill' ? 'the hill' : `the ${names[i]} objective${same}`;
  }
  /** A list of names: "a", "a and b", "a, b and c". */
  const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

  function scoreWhy(e: Extract<GameEvent, { type: 'score' }>): string {
    if (e.reason === 'kill') {
      // Which unit earned it (#197), and what it was worth beside the scorer's army (#270): the bigger the share, the more it scores.
      const lost = unitDesc(e.unit ?? null, e.unitOwner ?? '', e.unitType);
      const worth = e.unitType ? view.datasheets[e.unitType]?.points : undefined;
      const armies = worth !== undefined && e.byArmy !== undefined ? ` (${worth} points, against ${sideOf(e.player)}'s ${e.byArmy} on the field)` : '';
      if (!e.by) return `for ${lost}${armies}`;
      const by = view.names[e.by] ?? 'a unit';
      return `for ${lost}, brought down by ${by}${armies}`;
    }
    const i = e.hex ? view.objectives.indexOf(e.hex) : -1;
    const owner = i >= 0 ? view.objectiveOwners[i] : null;
    // No hex coordinates in the text (#42): name the objective instead.
    const what = e.hex ? objectiveName(e.hex) : 'an objective';
    if (e.reason === 'flag') return `for holding ${player(owner ?? '')?.name ?? 'an enemy'}'s flag`;
    if (e.reason === 'final') return view.scenario === 'hold' ? `for the flag on ${what} when the battle ended` : `for holding ${what} when the battle ended`;
    return `for holding ${what}`;
  }

  /** A card's text for the reports (#215): as written for its own player, or "Jordan's units…" for anyone else. */
  function cardTextFor(card: string, owner: PlayerId): string {
    const text = CARDS[card]?.text ?? '';
    if (owner === ctx.me) return text;
    const who = player(owner)?.name ?? 'their';
    return text.replace(/\bYour\b/g, `${who}'s`).replace(/\byour\b/g, `${who}'s`).replace(/\bIf you are\b/g, `If ${who} is`).replace(/\bjoins you\b/g, `joins ${who}`).replace(/\bYou\b/g, who);
  }

  /** A played card's note in words (#235): Weary troops names the player it lands on; others read as they are. */
  function cardNote(e: CardEvent): string {
    if (!e.note) return '';
    if (e.card === 'weary' && e.note.endsWith('|weary')) return `${player(e.note.split('|')[0])?.name ?? 'the next player'}'s units move 1 hex less on their next turn`;
    return e.effect ? supplyNote(e) : `nothing happens: ${e.note}`;
  }
  /**
   * #262: Supply's note is worked out when the card is played, which can be before a free attack later in the turn
   * damages a unit: say that it describes the army at that moment, so the review doesn't contradict itself.
   */
  function supplyNote(e: CardEvent): string {
    const note = e.note ?? '';
    if (e.card !== 'supply' || !note.startsWith('no unit is damaged')) return note;
    const name = player(e.player)?.name;
    const whose = e.player === ctx.me ? 'your' : name ? `${name}'s` : 'their';
    return `when the card was played, none of ${whose} units was damaged, so the army dug in${note.slice(note.indexOf(':'))}`;
  }

  /** What Hold back did (#191, #202), named for everyone: whose turn moved, and the order for this round (#217). */
  function holdNote(e: CardEvent): string {
    const who = player(e.player)?.name ?? 'they';
    if (!e.effect) return `nothing changes: ${who} moves last already.`;
    const order = (e.note ?? '').split('|')[1]?.split(',').map((i) => ctx.players[Number(i)]?.name ?? '?') ?? [];
    return `${who}'s turn comes at the end of this round, so for this round the order is ${andList(order)}; from now on ${who} moves last in every round, until someone else holds back.`;
  }

  /**
   * #276: an attack's headline, "Blue Line Infantry 2 attacked Red Light Dragoons 2 for 1 hit", shown in bold before
   * the working-out. #241: a free attack says what it is.
   */
  function attackHead(e: AttackEvent): string {
    const tu = ctx.mode === 'orders' ? view.units.find((u) => u.id === e.target) : undefined;
    const on = tu && view.objectives.includes(tu.hex) ? ` (on ${objectiveName(tu.hex)})` : ''; // #194
    const target = unitDesc(e.target, e.targetOwner, e.targetType) + on;
    const arc = e.arc === 'front' ? '' : ` in the ${e.arc}`;
    const who = unitDesc(e.attacker, e.attackerOwner, e.attackerType);
    if (e.free) return `${who} made a free attack on ${target}${arc} as it disengaged, for ${plural(e.hits, 'hit')}`;
    return `${who} ${e.ranged ? 'fired at' : 'attacked'} ${target}${arc} for ${plural(e.hits, 'hit')}`;
  }

  /** #276: a report line as HTML: attacks with their headline in bold, units lost in bold. */
  function describeHtml(e: GameEvent): string {
    if (e.type === 'attack') return `<b>${esc(attackHead(e))}:</b> ${esc(tallyShort(e))}${e.free ? '. A unit leaving an enemy\'s front draws a free attack' : ''}.`;
    const text = describe(e);
    return e.type === 'destroyed' || (e.type === 'morale' && !e.held) ? `<b>${esc(text)}</b>` : esc(text);
  }

  function describe(e: GameEvent): string {
    switch (e.type) {
      case 'deploy': return `${player(e.player)?.name ?? 'Someone'} deployed the ${player(e.player)?.army ?? e.army}: ${plural(e.units, 'unit')}, ${e.points} points.`;
      case 'move': {
        return `${unitDesc(e.unit, e.owner, e.unitType)} moved ${plural(e.path.length - 1, 'hex', 'hexes')}.`;
      }
      case 'halt': return e.reason ? `${unitDesc(e.unit, e.owner)} halted: ${e.reason}.` : ''; // links from before #71 may hold a halt with no reason
      case 'turn': return `${unitDesc(e.unit, e.owner, e.unitType)} turned to face ${FACING_NAMES[e.facing]}.`;
      case 'clash': return 'Opposing units collided.';
      case 'attack': {
        // #276: who attacked whom and the hits first (bold in the reports), then the working-out.
        return `${attackHead(e)}: ${tallyShort(e)}${e.free ? '. A unit leaving an enemy\'s front draws a free attack' : ''}.`;
      }
      case 'destroyed': return `${unitDesc(e.unit, e.owner, e.unitType)} destroyed.`;
      case 'morale': { // its modifiers in the line itself (#168), not only in the tally it opens
        const mods = e.tally.slice(1).map((l) => `${l.label} ${l.value < 0 ? '−' : '+'}${Math.abs(l.value)}`);
        const m = mods.length ? `morale ${e.morale} (${e.tally[0]?.value ?? e.morale} ${mods.join(', ')})` : `morale ${e.morale}`;
        return e.held
          ? `${unitDesc(e.unit, e.owner, e.unitType)} held: ${m} against ${plural(e.losses, 'loss', 'losses')}.`
          : `${unitDesc(e.unit, e.owner, e.unitType)} broke and disbanded: ${m} against ${plural(e.losses, 'loss', 'losses')}.`;
      }
      case 'score': return `${player(e.player)?.name ?? 'Someone'} scored ${e.points} ${scoreWhy(e)}.`;
      case 'concede': return `${player(e.player)?.name ?? 'A player'} conceded: their army left the field.`;
      case 'draw': { // the hand (#199), open to all (#275)
        const who = player(e.player)?.name ?? 'Someone';
        return e.cards?.length ? `${who} drew ${e.cards.map((c) => cardName(c, view.era)).join(', ')}.` : `${who} drew ${e.count === 1 ? 'a card' : `${e.count} cards`}.`;
      }
      case 'card': { // random events (#176), played from the hand (#199)
        const who = player(e.player)?.name ?? 'Someone';
        if (e.discard) return e.card ? `${e.player === ctx.me ? 'You' : who} discarded ${cardName(e.card, view.era)}, for a new unit.` : `${who} discarded a card for a new unit.`; // #242
        if (e.card === 'last') return `${who} played ${cardName(e.card, view.era)}: ${e.note?.startsWith('already last') ? `${who} moves last already, so it has no effect` : holdNote(e)}`; // #202, #249
        // #235: Weary troops lands on the next player.
        if (e.card === 'weary' && e.effect && e.note?.endsWith('|weary')) return `${who} played ${cardName(e.card, view.era)}: ${player(e.note.split('|')[0])?.name ?? 'the next player'}'s units move 1 hex less on their next turn.`;
        if (e.note && e.effect) return `${who} played ${cardName(e.card, view.era)}: ${supplyNote(e)}.`;
        return `${who} played ${cardName(e.card, view.era)}${e.note ? `, but nothing happens: ${e.note}` : `: ${cardTextFor(e.card, e.player)}`}`;
      }
      case 'idle': return `${player(e.player)?.name ?? 'The player'} gave no orders: all their units stayed where they were.`; // #205
      case 'out': { // #190, #191
        const who = player(e.player)?.name ?? 'A player';
        return `${who} is out of the battle: no units left. ${who} keeps ${plural(e.points, 'point')} and can still win on points, but moves no more, and their flags no longer score.`;
      }
      case 'reinforce': return `${unitDesc(e.unit, e.owner, e.unitType)} arrived as reinforcements.`;
      case 'advance': return `${unitDesc(e.unit, e.owner, e.unitType)} advanced into the hex its enemy left.`; // #173
      case 'pushback': return `${unitDesc(e.unit, e.owner, e.unitType)} was pushed back a hex, having lost ${e.lost} of its ${e.of} strength in the attacks.`;
      case 'claim': return `${unitDesc(e.unit, e.owner, e.unitType)} planted ${e.owner === ctx.me ? 'your' : `${player(e.owner)?.name ?? 'its side'}'s`} flag on ${objectiveName(e.hex)}${e.from ? `, replacing ${player(e.from)?.name ?? 'the enemy'}'s` : ''}.`;
      case 'gameover': return `Game over. ${e.reason}`;
      default: return (e as { type: string }).type;
    }
  }

  function orderText(u: OwnUnit): string {
    const path = pathOf(u.id);
    const end = plannedEnd(u);
    // Facing spelled out (#132): an arrow alone read as the direction of the move.
    const face = `${FACING_NAMES[end.facing]} ${FACING_ARROWS[end.facing]}`;
    if (path.length) return `move ${plural(path.length, 'hex', 'hexes')}${path.length > u.move ? ' (by road)' : ''}, ending facing ${face}`; // #262
    // #229: no orders reads as no orders, not as an order to hold that a tap might have given.
    return orders[u.id]?.facing !== undefined && end.facing !== u.facing ? `turn to face ${face}` : 'none yet: it stays where it is';
  }
  const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

  /** What a unit is for (#76), in a line, from its datasheet: no new data, just its strengths read out. */
  function roleOf(ds: Datasheet): string {
    if (!ds.range) return 'Fast, close combat only: race for objectives and charge the enemy\'s flanks and rear, where attacks are stronger.';
    if (ds.rally && ds.climb >= 2) return 'Elite light infantry: crosses steep ground, fires well and steadies nearby units\' morale.';
    if (ds.rally) return 'Elite: tough and steady, and steadies the morale of nearby units.';
    if (ds.strength >= 6) return 'Heavy hitter: strong fire at long range, and hard to wear down.';
    if (ds.climb >= 2) return 'Skirmishers: quick over rough and steep ground, best firing from cover; too fragile to stand in the open.';
    if (ds.move >= 6) return 'Fast and lightly armed: scout ahead and grab objectives.';
    if (ds.strength <= 3) return 'Cheap militia: numbers to hold ground, but brittle.';
    return 'Line infantry: the backbone of the army, to hold ground and trade fire.';
  }
  /** "Fire 3 at up to 2 hexes", or close combat only (#76). */
  const fireText = (ds: Datasheet) => (ds.range ? `${ds.fire} at up to ${plural(ds.range, 'hex', 'hexes')}` : 'close combat only');

  /** How to win this battle (#76), as a short paragraph. */
  function howToWinHtml(): string {
    const sc = SCENARIOS[view.scenario];
    if (!sc) return '';
    const holds = !view.objectives.length ? '' : view.scenario === 'hold'
      ? ''
      : ' You <b>hold</b> an objective when one of your units stands on it with no enemy next to it.';
    const end = view.scenario === 'hill' ? '' : ` The battle ends after round ${ctx.turnLimit}. ${view.events ? 'Nobody is knocked out: a player with no units left still draws cards, and a discard or Reinforcements brings new units.' : 'Nobody is knocked out: with no event cards, a player with no units left gets the cheapest unit of their army at the start of their turn.'} The most points wins; a player who concedes can't win.`;
    return `<p><b>${esc(sc.name)}:</b> ${esc(sc.description)}${holds}${end}</p>`;
  }
  function openHowToWin(): void {
    openDialog('How to win', `${howToWinHtml()}
      <p class="small"><b>Winning fights:</b> attacks hit harder on an enemy's flank (+1) or rear (+2), from higher ground (+1 a level, up to +2), and with other units attacking the same enemy (+1 each, up to +2). Cover and higher ground protect. Every attack's tally shows these before you end your turn.</p>
      ${view.objectives.length ? '<p class="small">On the map, an objective is ringed in the colour of the player who holds it; red dashes mean it is contested (a unit is on it, but an enemy is next to it, so nobody holds it).</p>' : ''}
      <p class="small"><a href="rules.html#9-scenarios-scoring-and-the-end-of-the-battle" target="_blank" rel="noopener">The rules on scoring</a></p>
      <div class="row dlg-buttons"><button class="secondary" data-dialog-close>Close</button></div>`);
  }
  /** When threats land (#214): before the player's next turn, or in the last round, before the battle ends. */
  const untilNext = () => (finalRound() ? 'before the battle ends' : 'before your next turn');
  /** The last round has begun (#78). */
  const finalRound = () => !view.finished && ctx.round > 0 && ctx.round >= ctx.turnLimit;
  const nameOf = (id: PlayerId) => esc(player(id)?.name ?? '');
  const winnersText = (ids: PlayerId[]) => (ids.length ? `${ids.map(nameOf).join(' and ')} ${ids.length > 1 ? 'share the victory' : 'wins'}.` : 'Nobody wins.');

  /** The result of the battle (#78): who won and why, each player's points, units left and losses, and a rematch. */
  function openResult(): void {
    const winners = view.result?.winners ?? [];
    const left = (id: PlayerId) => view.units.filter((u) => u.owner === id).length;
    // Winners first, then by points.
    const rank = (id: PlayerId) => (winners.includes(id) ? 1e6 : 0) + (view.scores[id] ?? 0);
    // #241: places numbered, a tie sharing its place.
    const place = (id: PlayerId) => 1 + ctx.players.filter((q) => rank(q.id) > rank(id)).length;
    const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;
    const rows = [...ctx.players].sort((a, b) => rank(b.id) - rank(a.id)).map((p) => `<tr${winners.includes(p.id) ? ' class="winner"' : ''}>
      <td>${ordinal(place(p.id))}</td><td><span class="swatch" style="background:${SIDE_COLORS[p.side]}"></span> ${esc(p.name)}${winners.includes(p.id) ? ' 🏆' : ''}<div class="small">${esc(p.army ?? '')}${(view.conceded ?? []).includes(p.id) ? ' · conceded' : view.eliminated.includes(p.id) ? ' · out of the battle (points kept)' : ''}</div></td>
      <td><b>${view.scores[p.id] ?? 0}</b></td><td>${left(p.id)}</td><td>${view.losses[p.id]?.units ?? 0}${view.losses[p.id]?.units ? ` <span class="small">(worth ${view.losses[p.id]?.points ?? 0} army points)</span>` : ''}</td></tr>`).join('');
    const dlg = openDialog('The battle is over', `<p class="result-line"><b>${winnersText(winners)}</b> ${esc(view.result?.reason ?? '')}</p>
      <table class="roster result"><tr><th>Place</th><th>Player</th><th>Score</th><th>Units left</th><th>Units lost</th></tr>${rows}</table>
      <p class="small">Units lost counts every unit destroyed or broken, reinforcements included.</p>${unscoredFlags() ? `<p class="small">${esc(unscoredFlags())}</p>` : ''}
      <p class="small">${esc(SCENARIOS[view.scenario]?.name ?? '')} · ended in round ${ctx.round} of ${ctx.turnLimit}.</p>
      <div class="row dlg-buttons">${ctx.reports.some((r) => r.events.length) ? '<button class="secondary" data-last-turns>The last turns</button>' : ''}
        ${ctx.onRematch ? '<button data-rematch>Rematch</button>' : ''}<button class="secondary" data-dialog-close>Close</button></div>`);
    dlg.querySelector('[data-last-turns]')?.addEventListener('click', () => { dlg.close(); openReports(); });
    dlg.querySelector('[data-rematch]')?.addEventListener('click', () => { dlg.close(); ctx.onRematch?.(); });
  }

  /** The threats if `u` were ordered to `hex` instead (#239), and the facing that move leaves it: cached per orders. */
  let whatIfCache: { key: string; value: { th: ReturnType<NonNullable<BoardContext['threats']>>; facing: Facing } | null } | null = null;
  function whatIf(u: OwnUnit, hex: HexKey): { th: ReturnType<NonNullable<BoardContext['threats']>>; facing: Facing } | null {
    if (!ctx.threats || ctx.mode !== 'orders') return null;
    const orders = toOrders();
    const key = `${u.id}|${hex}|${JSON.stringify(orders)}`;
    if (whatIfCache?.key === key) return whatIfCache.value;
    let value: { th: ReturnType<NonNullable<BoardContext['threats']>>; facing: Facing } | null = null;
    if (hex === u.hex) {
      const { path: _p, facing: _f, ...rest } = orders[u.id] ?? { path: [] };
      value = { th: ctx.threats({ ...orders, [u.id]: { ...rest, path: [] } }), facing: u.facing };
    } else {
      const { routes, stops } = reachable(u);
      if (stops.has(hex)) {
        const path: HexKey[] = [];
        for (let h: HexKey | undefined = hex; h && h !== u.hex; h = routes.get(h)?.prev) path.unshift(h);
        const { facing: _f, ...rest } = orders[u.id] ?? { path: [] };
        value = { th: ctx.threats({ ...orders, [u.id]: { ...rest, path } }), facing: facingToward(routes.get(hex)!.prev, hex) };
      }
    }
    whatIfCache = { key, value };
    return value;
  }

  /**
   * The threats to a hex (#104), for the info boxes: which enemy units could strike there next turn and how,
   * and, for one of your units, the most hits each could do to it there.
   */
  function threatLine(hex: HexKey, mine?: OwnUnit): string {
    // For one of your units the threats always show (#151); for a bare hex, only with the overlay on.
    // #239: for a hex the unit could move to, the threats as they would be with it there, facing the way the move
    // leaves it (its old place no longer blocking anyone's path), so the box agrees with the review after the move.
    const moved = mine && canOrder() && plannedEnd(mine).hex !== hex && endOf(mine).hex !== hex ? whatIf(mine, hex) : null;
    const th = moved ? onlyFrom(moved.th) : mine && canOrder() ? onlyFrom(threatData()) : threatsOn ? onlyFrom(threatData()) : null;
    const list = th?.byHex[hex];
    if (!th || !list?.length) return '';
    const facing = moved ? moved.facing : mine ? (endOf(mine).hex === hex ? endOf(mine).facing : plannedEnd(mine).hex === hex ? plannedEnd(mine).facing : mine.facing) : 0;
    // Strongest first (playtest 12), so a long list cut short keeps the ones that matter.
    const order = mine ? [...list].sort((a, b) => th!.hits(b, mine.id, hex, facing as Facing) - th!.hits(a, mine.id, hex, facing as Facing)) : list;
    const parts = order.map((t) => {
      const how = t.close && t.fire ? 'close combat or fire' : t.close ? 'close combat' : 'fire';
      const hits = mine ? th!.hits(t, mine.id, hex, facing as Facing) : null;
      return `${esc(sideOf(t.owner))} ${esc(t.name)} (${how}${hits === null ? '' : hits ? `, up to ${plural(hits, 'hit')}` : ', in reach, but for 0 hits'})`;
    });
    // Together (#114): each with support from the others; enough to destroy the unit?
    let all = '';
    if (mine && list.length > 1) {
      const t = th.together(list, mine.id, hex, facing as Facing);
      // #168: the total is more than the lines add up to, because each gets support from the others: say so.
      // #235: a range, as what the enemy does is up to them: the strongest alone, up to all of them together.
      const r = hitRange(th, list, mine.id, hex, facing as Facing);
      all = t.hits ? ` <b>${rangeText(r)}</b> (strength ${t.strength}), from the strongest alone to all of them together (each attacker gets ${SUPPORT_NOTE})${t.hits >= t.strength ? esc(destroyWhen(th, list, mine.id, hex, facing as Facing, t)) : ''}.` : ' Together they still can\'t hurt it.';
    }
    // Morale (#196): the hits that would break it, when the threats could do that many but not destroy it.
    let morale = '';
    if (mine && th.breakAt) {
      const most = list.length > 1 ? th.together(list, mine.id, hex, facing as Facing).hits : th.hits(list[0], mine.id, hex, facing as Facing);
      const b = th.breakAt(mine.id, hex);
      if (b && most >= b.hits && most < mine.strength) morale = ` <b class="warn">Morale: ${plural(b.hits, 'hit')} would break it</b> (morale ${b.morale}${b.tally.length ? `: ${esc(b.tally.join(', '))}` : ''}).`;
    }
    // #218: the total first, as it's the answer; each enemy alone after it.
    if (all && mine && list.length > 1) {
      const whose0 = plannedEnd(mine).hex !== hex ? `, if ${esc(mine.name)} stands here` : '';
      const cards0 = view.events ? ' <span class="small">(With the cards in force, not counting any card an enemy may play.)</span>' : '';
      // Playtest 12: 13 attackers made a box too long to read; the strongest few, then how many more.
      const shown = parts.length > 5 ? `${parts.slice(0, 4).join('; ')}; and ${parts.length - 4} more` : parts.join('; ');
      return `<b>Threats ${untilNext()}${whose0}:</b>${all}${morale} Each alone: ${shown}.${cards0}`;
    }
    // Hit counts on a hex are for the selected unit standing there (#115): say so.
    const whose = mine && plannedEnd(mine).hex !== hex ? `, if ${esc(mine.name)} stands here` : '';
    // #184: the next player's event card (more movement, a new unit, weather) can't be foreseen.
    const cards = view.events ? ' <span class="small">(With the cards in force, not counting any card an enemy may play.)</span>' : '';
    return `<b>Threats ${untilNext()}${whose}:</b> ${parts.length > 5 ? `${parts.slice(0, 4).join("; ")}; and ${parts.length - 4} more` : parts.join("; ")}.${all}${morale}${cards}`;
  }

  /** Who holds an objective hex (#76), for the info boxes; empty if the hex isn't an objective. */
  function objectiveLine(hex: HexKey): string {
    const i = view.objectives.indexOf(hex);
    if (i < 0) return '';
    const holder = view.objectiveHolders[i];
    if (view.scenario === 'hold') { // flags (#127)
      const name = esc(objectiveName(hex).replace(/^the /, '').replace(/^./, (c) => c.toUpperCase()));
      // #239: an out player's flag stands but scores nothing.
      if (holder && view.eliminated.includes(holder)) return `<b>${name}:</b> ${esc(player(holder)?.name ?? '')}'s flag. ${esc(player(holder)?.name ?? '')} is out of the battle, so it scores nothing; an enemy unit ending its move here replaces it.`;
      return holder ? `<b>${name}:</b> ${esc(player(holder)?.name ?? '')}'s flag. It scores ${flagWorth()} for them while it stands; an enemy unit ending its move here replaces it.`
        : `<b>${name}:</b> no flag yet. End a unit's move here to plant yours. Each flag scores ${flagWorth()}.`;
    }
    const what = view.objectiveOwners[i] ? `${esc(player(view.objectiveOwners[i]!)?.name ?? '')}'s flag` : esc(objectiveName(hex).replace(/^the /, '').replace(/^./, (c) => c.toUpperCase()));
    if (holder) return `<b>${what}:</b> held by ${esc(player(holder)?.name ?? '')}.`;
    if (view.objectiveContested[i]) return `<b>${what}:</b> contested: a unit stands on it, but an enemy is next to it, so nobody holds it.`;
    return `<b>${what}:</b> nobody holds it. Stand a unit on it with no enemy next to it to hold it.`;
  }

  /** A combat tally sheet: every modifier on each side, the totals, and the result. */
  function tallyHtml(t: Pick<AttackEvent, 'tally' | 'attack' | 'defence' | 'hits' | 'ranged'>): string {
    const lines = (side: 'attack' | 'defence') => t.tally.filter((l) => l.side === side)
      .map((l) => `<tr><td>${esc(l.label)}</td><td>${l.value < 0 ? '−' : '+'}${Math.abs(l.value)}</td></tr>`).join('');
    return `<table class="tally">
      <tr class="head"><th colspan="2">Attack</th></tr>${lines('attack')}<tr class="total"><td>Attack</td><td>${t.attack}</td></tr>
      <tr class="head"><th colspan="2">Defence</th></tr>${lines('defence')}<tr class="total"><td>Defence</td><td>${t.defence}</td></tr>
      <tr class="result"><td>Hits ((${t.attack} − ${t.defence}) ÷ ${HIT_DIVISOR}, rounded up${t.attack - t.defence < MIN_HITS ? (t.ranged ? ', none: fire must beat the defence' : `, at least ${MIN_HITS} in close combat`) : ''})</td><td>${t.hits}</td></tr>
    </table>`;
  }

  /**
   * A tally in a line (#93): "attack 6 (strength 4, flank +1, support +1) vs defence 2 (defence 2)", so the
   * reports and messages say why, not just how much. Labels lose unit names and details in brackets.
   */
  function tallyShort(t: Pick<AttackEvent, 'tally' | 'attack' | 'defence'>): string {
    const side = (which: 'attack' | 'defence') => t.tally.filter((l) => l.side === which).map((l, i) => {
      // #231: a damaged unit still attacking at full strength says so, or "strength 2" reads wrong for a unit on 1.
      // #241: "not worn down yet" beside 4 for a unit on 3 of 4 read as a bug; say why it counts its full strength.
      const label = / full strength \(lost /.test(l.label) ? `full strength (it has lost only ${l.label.match(/lost (\d+)/)?.[1] ?? 'a little'}, too little to wear it down)`
        : l.label.replace(/ \(.*\)$/, '').replace(/^.*? (full strength|strength|fire|defence against fire|defence)$/, '$1');
      return i === 0 ? `${label} ${l.value}` : `${label} ${l.value < 0 ? '−' : '+'}${Math.abs(l.value)}`;
    }).join(', ');
    return `attack ${t.attack} (${side('attack')}) vs defence ${t.defence} (${side('defence')})`;
  }

  /**
   * How the hits follow from the attack and the defence (#248: Sam worked the rule out from the log): half the margin,
   * rounded up; at least 1 in close combat, none from fire that doesn't beat the defence.
   */
  function hitMath(t: { attack: number; defence: number; ranged?: boolean }): string {
    const m = t.attack - t.defence;
    if (m > 0) return `${t.attack} − ${t.defence} = ${m}, ${HIT_DIVISOR === 2 ? 'halved' : `÷ ${HIT_DIVISOR}`} and rounded up: ${plural(Math.ceil(m / HIT_DIVISOR), 'hit')}`;
    return t.ranged ? 'fire that doesn\'t beat the defence does no hits' : `the attack doesn't beat the defence, so it does the minimum ${plural(MIN_HITS, 'hit')} of close combat`;
  }

  /** The enemies one of your units could attack or fire at from where it will stop, facing its end facing. */
  function targetOptions(u: OwnUnit): AttackOption[] {
    const hex = pv?.endHex[u.id] ?? plannedEnd(u).hex;
    const facing = pv?.endFacing[u.id] ?? plannedEnd(u).facing;
    // Support (#73): the player's other units already attacking each enemy this turn.
    const supporters: Record<UnitId, number> = {};
    for (const e of pvAttacks()) if (!e.free && e.attacker !== u.id) supporters[e.target] = (supporters[e.target] ?? 0) + 1;
    return ctx.attackOptions?.(u.id, hex, facing, supporters) ?? [];
  }
  /**
   * Where a unit could attack from this turn (#113): for each enemy, the best attack from any hex the unit
   * can end its move on, or its starting hex, turning to face the enemy if it must (turning is free).
   * Best means most hits, then the shortest move, then no turn. `from` gives, for each hex it can move to,
   * the attacks that would do damage from there (the best for each enemy). Worked out once per unit and set of orders.
   */
  function attackReach(u: OwnUnit): { best: Map<UnitId, Reach>; from: Map<HexKey, AttackOption[]>; all: Map<UnitId, Reach[]> } {
    const key = `${u.id}|${JSON.stringify(orders)}`;
    if (reachCache?.key === key) return reachCache.value;
    const supporters: Record<UnitId, number> = {};
    for (const e of pvAttacks()) if (!e.free && e.attacker !== u.id) supporters[e.target] = (supporters[e.target] ?? 0) + 1;
    const { routes, stops } = reachable(u);
    const best = new Map<UnitId, Reach>();
    const from = new Map<HexKey, AttackOption[]>();
    // Every hex each enemy could be attacked from (the best there), for choosing a safe one on a click (#133).
    const all = new Map<UnitId, Reach[]>();
    const better = (a: Reach, b: Reach | undefined) => !b || a.option.hits > b.option.hits
      || (a.option.hits === b.option.hits && (a.steps < b.steps || (a.steps === b.steps && a.facing === undefined && b.facing !== undefined)));
    const reach = Math.max(1, u.range);
    const enemies = others();
    const places: [HexKey, Facing, number][] = [[u.hex, orders[u.id]?.facing ?? u.facing, 0],
      ...[...stops].map((h): [HexKey, Facing, number] => [h, facingToward(routes.get(h)!.prev, h), routeSteps(routes, h).length])];
    for (const [hex, auto, steps] of places) {
      // Its own facing after the move, and each facing toward an enemy in range.
      const facings = new Set<Facing>([auto, ...enemies.filter((e) => distance(hex, e.hex) <= reach).map((e) => facingToward(hex, e.hex))]);
      for (const f of facings) {
        for (const option of ctx.attackOptions?.(u.id, hex, f, supporters) ?? []) {
          const r: Reach = { option, hex, facing: f === auto ? (hex === u.hex ? orders[u.id]?.facing : undefined) : f, steps };
          if (better(r, best.get(option.target.id))) best.set(option.target.id, r);
          const list = all.get(option.target.id) ?? [];
          const k = list.findIndex((x) => x.hex === hex);
          if (k < 0) list.push(r); else if (better(r, list[k])) list[k] = r;
          all.set(option.target.id, list);
          if (hex !== u.hex && !weak(option)) { // a crosshair where the attack beats the defence
            const list = from.get(hex) ?? [];
            const i = list.findIndex((o) => o.target.id === option.target.id);
            if (i < 0) list.push(option); else if (option.hits > list[i].hits) list[i] = option;
            from.set(hex, list);
          }
        }
      }
    }
    reachCache = { key, value: { best, from, all } };
    return reachCache.value;
  }

  /** Order a unit to attack an enemy, or (null) not to attack. Attacks are optional (#31). */
  function setTarget(unitId: UnitId, enemyId: UnitId | null): void {
    saveForUndo();
    const path = pathOf(unitId);
    const end = path.length ? path[path.length - 1] : units().find((u) => u.id === unitId)?.hex;
    // #258: a unit attacking from an objective holds it by default rather than advancing off it.
    orders[unitId] = { ...orders[unitId], path, target: enemyId ?? undefined, ...(enemyId && end && view.objectives.includes(end) ? { hold: true as const } : {}) };
    dirty = true;
  }

  /** A morale tally sheet: the unit's morale and every modifier, against its losses. */
  function moraleHtml(m: MoraleEvent): string {
    return `<table class="tally">
      <tr class="head"><th colspan="2">Morale</th></tr>${m.tally.map((l) => `<tr><td>${esc(l.label)}</td><td>${l.value < 0 ? '−' : '+'}${Math.abs(l.value)}</td></tr>`).join('')}
      <tr class="total"><td>Morale</td><td>${m.morale}</td></tr>
      <tr class="total"><td>Losses (strength lost)</td><td>${m.losses}</td></tr>
      <tr class="result"><td>${m.held ? `Holds (${m.morale} beats ${m.losses})` : `Breaks and disbands (${m.morale} does not beat ${m.losses})`}</td><td>${m.held ? '✓' : '✗'}</td></tr>
    </table>`;
  }
  const pvMorale = (id: UnitId): MoraleEvent | undefined =>
    (pv?.events ?? []).find((e): e is MoraleEvent => e.type === 'morale' && e.unit === id);

  /**
   * #262: the morale check an attack's target makes after the turn's attacks (plain text), from a preview of the
   * given orders: "1 hit" on a damaged unit read as little, when its morale then broke and scored 20.
   */
  function moraleAfter(targetId: UnitId, events: GameEvent[]): string {
    if (events.some((e) => e.type === 'destroyed' && e.unit === targetId)) return '';
    const m = events.find((e): e is MoraleEvent => e.type === 'morale' && e.unit === targetId);
    if (!m) return '';
    const pts = events.reduce((n, e) => n + (e.type === 'score' && e.reason === 'kill' && e.unit === targetId && e.player === ctx.me ? e.points : 0), 0);
    // Playtest 18: name the unit, so "breaks" isn't read as the attacker's.
    const who = units().find((u) => u.id === targetId);
    const name = who ? `${sideOf(who.owner)} ${who.name}` : 'The target';
    return m.held ? ` ${name} then checks morale and holds (${m.morale} beats ${m.losses}).`
      : ` ${name} then checks morale and breaks (${m.morale} does not beat ${m.losses}): it disbands${pts ? `, and you score ${pts}` : ''}.`;
  }
  /** The same for the orders as they stand now (the preview on screen may be from before the last order). */
  const moraleNow = (targetId: UnitId): string => (ctx.preview ? moraleAfter(targetId, ctx.preview(toOrders()).events) : '');

  /** What the attacks on one unit add up to this turn. */
  function outcomeOn(targetId: UnitId): string {
    const on = pvAttacks().filter((e) => e.target === targetId);
    if (!on.length) return '';
    const total = on.reduce((n, e) => n + e.hits, 0);
    const target = units().find((u) => u.id === targetId);
    const after = Math.max(0, (target?.strength ?? 0) - total);
    const m = pvMorale(targetId);
    const mods = m ? m.tally.slice(1).map((l) => `${esc(l.label)} ${l.value < 0 ? '−' : '+'}${Math.abs(l.value)}`).join(', ') : '';
    const why = mods ? `; morale ${m!.tally[0]?.value}, ${mods}` : ''; // #168: the modifiers, in the line
    const morale = m ? (m.held ? ` It checks morale and holds (${m.morale} beats ${m.losses}${why}).` : ` It checks morale and <b>disbands</b> (${m.morale} does not beat ${m.losses}${why}).`) : '';
    return `${plural(on.length, 'attack')} on ${esc(unitDesc(targetId, target?.owner ?? '', target?.type))}: ${plural(total, 'hit')}, strength ${target?.strength} → ${after}${after === 0 ? ' — <b>destroyed</b>' : ''}.${morale}`;
  }


  function strengthBar(strength: number, max: number, color: string): string {
    const pct = Math.max(0, Math.min(100, (strength / max) * 100));
    return `<span class="bar"><span style="width:${pct}%;background:${color}"></span></span>`;
  }

  /**
   * The info box for a hex's terrain features (#65): what its terrain, roads, rivers, bridges and cliffs
   * do in battle, and its elevation; plain open ground gets a box too, for its elevation (#96).
   */
  function terrainHtml(hex: HexKey): string {
    const type = terrainTypeAt(view.map, hex);
    const t = TERRAIN[type];
    const around = neighboursOn(view.map, hex);
    const road = around.some((n) => hasRoadOn(hex, n));
    const bridges = around.filter((n) => hasRiverOn(hex, n) && hasRoadOn(hex, n)).length;
    const fords = around.filter((n) => hasRiverOn(hex, n) && !hasRoadOn(hex, n)).length;
    const drop = Math.max(0, ...around.map((n) => Math.abs(elevationAt(n) - elevationAt(hex))));
    const lines: string[] = [];
    const half = ROAD_STEP_COST === 0.5 ? '½' : String(ROAD_STEP_COST);
    const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);
    if (type === 'water') lines.push('Impassable: no unit can enter a lake. It doesn\'t block sight.');
    else if (type !== 'open') {
      lines.push(`<b>Movement:</b> entering costs ${t.cost}${t.cost === 1 ? ', the same as open ground' : ` (open ground costs 1)`}.`);
      if (t.defense) lines.push(`<b>Cover +${t.defense}:</b> a unit here adds ${t.defense} to its defence against close combat and fire.`);
      lines.push(t.blocksSight ? '<b>Blocks sight:</b> units can\'t fire through this hex (they can fire into or out of it).' : 'Doesn\'t block sight.');
    }
    if (road) lines.push(`<b>Road:</b> a step along the road costs ${half}, whatever the terrain.`);
    if (bridges) lines.push(`<b>Bridge:</b> crossing the river by the road is a road step: no stop and no extra cost. Close combat across a bridge ${signed(BRIDGE_ATTACK)}.`);
    if (fords) lines.push(`<b>River</b> on ${fords === 1 ? 'one side' : `${fords} sides`}: a unit must stop at the bank and ford only as the first step of its next move (+${RIVER_CROSSING_COST} movement). Close combat across a river ${signed(RIVER_ATTACK)}; fire isn't affected.`);
    const obj = objectiveLine(hex);
    if (obj) lines.unshift(obj);
    const sel = ownUnit(selected);
    const fromHere = sel && canOrder() && hex !== plannedEnd(sel).hex ? attackReach(sel).from.get(hex) : undefined;
    if (fromHere?.length) lines.unshift(`<b>From here ${esc(sel!.name)} could ${fromHere.every((o) => o.ranged) ? 'fire at' : 'attack'}:</b> ${fromHere.sort((a, b) => b.hits - a.hits).map((o) => `${esc(sideOf(o.target.owner))} ${esc(o.target.name)} (${plural(o.hits, 'hit')})`).join(', ')}.`);
    // What moving here costs (#158), for the selected unit.
    if (sel && canOrder() && hex !== plannedEnd(sel).hex) {
      const { routes, stops } = reachable(sel);
      if (stops.has(hex)) { const cost = routes.get(hex)!.cost; lines.unshift(`<b>Moving ${esc(sel.name)} here</b> costs ${cost} of its ${sel.move} movement${cost > sel.move ? ' (more than it has: a first step is always allowed)' : ''}.`); }
      else if (type !== 'water') lines.unshift(`<b>${esc(sel.name)} can't reach this hex this turn</b>: ${esc(unreachableWhy(sel, hex, routes))}`); // #206: in words
    }
    const danger = threatLine(hex, ownUnit(selected));
    if (danger) lines.unshift(danger);
    // #206: a hex the selected unit could stand in safely says so, rather than leaving the threats line out.
    else if (sel && canOrder() && threatData() && type !== 'water') lines.unshift(`<b>Safe here:</b> no enemy could strike ${esc(sel.name)} here ${untilNext()}.`);
    if (drop >= 2) lines.push(`<b>Cliff</b> on ${around.filter((n) => Math.abs(elevationAt(n) - elevationAt(hex)) >= 2).length === 1 ? 'one side' : 'several sides'}: a step of ${drop} levels up or down, ${drop >= 3 ? 'too steep for any unit' : 'too steep for units that climb only 1 (light troops climb 2)'}.`);
    // Every hex has a box (#96), if only to give its elevation.
    const e = elevationAt(hex);
    // Named for its terrain (#89); a road, bridge, river or cliff on its edges is listed underneath.
    const edges = [road && 'road', bridges && 'bridge', fords && 'river', drop >= 2 && 'cliff'].filter(Boolean);
    const name = type === 'open' ? 'Open ground' : t.name;
    // The gist first (#97): cost, cover and height in a line; the details after it.
    const gist = type === 'water' ? 'Lake: impassable' : `${t.cost >= 3 ? 'slow' : t.cost === 2 ? 'rough' : 'easy'} going (costs ${t.cost}), ${t.defense ? `cover +${t.defense}` : 'no cover'}, elevation ${e}`;
    return `<div class="info-head"><span class="terrain-icon">${legendIcon(type, 26)}</span><div><b>${esc(name)}</b>${edges.length ? `<div class="small">with ${edges.join(', ')}</div>` : ''}</div></div>
      <div class="info-gist">${esc(gist.charAt(0).toUpperCase() + gist.slice(1))}</div>
      ${lines.map((x) => `<div class="info-line small">${x}</div>`).join('')}
      ${type === 'water' ? '' : `<div class="small">Elevation ${e}: climbing costs +${CLIMB_COST} a level; attacking from higher ground +1 a level, up to +2.</div>`}`;
  }

  /**
   * A unit's values in brief (#193): with the event cards in force, each changed value shown with its datasheet
   * value, and the cards named.
   */
  function statsLine(unit: VisibleUnit, ds: Datasheet): string {
    const m = view.modified?.[unit.id];
    const x = { ...ds, ...(m ?? {}) };
    // #253: the fire line changes with the range or the fire (Steady aim changes both).
    const v = (k: 'move' | 'range' | 'defence' | 'morale', text: (d: Datasheet) => string | number) =>
      (x[k] !== ds[k] || (k === 'range' && x.fire !== ds.fire) ? `<b>${text(x)}</b> <span class="mod">(${text(ds)} on its datasheet)</span>` : `<b>${text(ds)}</b>`);
    const cards = m ? view.active.filter((a) => (a.owner === unit.owner && CARDS[a.card]?.scope === 'army') || a.card === 'fog').map((a) => cardName(a.card, view.era)) : [];
    // #241: movement points, not hexes: a road step costs less, so it can go further along a road.
    return `Movement ${v('move', (d) => d.move)} · climbs <b>${ds.climb}</b> ${ds.climb === 1 ? 'level' : 'levels'} a step · defence ${v('defence', (d) => d.defence)} (${x.defence + FIRE_DEFENCE_OFFSET} against fire) · fire ${v('range', (d) => fireText(d))} · morale ${v('morale', (d) => d.morale)}${ds.rally ? ` (rallies nearby units +${ds.rally})` : ''}${cards.length ? `<div class="small mod">With ${esc(andList([...new Set(cards)]))} in force.</div>` : ''}`;
  }

  /** The info box for a unit: its datasheet in brief, where it stands, and what happens to it this turn. */
  function infoHtml(unit: VisibleUnit): string {
    const ds = view.datasheets[unit.type];
    const color = colorOf(unit.owner);
    // A unit with a move order is described where it will end (#132), as it is drawn there (#117).
    const at = shownHex(unit);
    const facing = shownFacing(unit);
    const t = terrainAt(at);
    const title = unit.own ? unit.name : `${sideOf(unit.owner)} ${unit.name}`;
    const turn: string[] = [];
    if (pv) {
      if (unit.own) {
        turn.push(`Orders: ${orderText(unit)}`);
        const made = pvAttacks().find((e) => e.attacker === unit.id && !e.free);
        if (made) turn.push(`${made.ranged ? 'Fires at' : 'Attacks'} ${esc(unitDesc(made.target, made.targetOwner, made.targetType))}: ${made.attack} vs ${made.defence} → <b>${plural(made.hits, 'hit')}</b>`);
      }
      const on = outcomeOn(unit.id);
      if (on) turn.push(on);
      if (unit.own && unit.id === selected && canOrder()) turn.push(...orderNotes(unit));
    } else if (ctx.mode === 'deploy' && unit.own) turn.push(`${ds.points} points${unit.id.startsWith('new') ? ` · ${tapOrClick.toLowerCase()} it to take it off the map` : ''}`);
    return `<div class="info-head"><span class="counter mini" style="background:${color};border-color:${color};color:#fff">${esc(ds.code)}</span>
        <div><b>${esc(title)}</b><div class="small">${esc(ds.name)}${unit.own ? '' : ` · ${esc(player(unit.owner)?.name ?? '')}`}</div></div></div>
      <div class="info-role small">${esc(roleOf(ds))}</div>
      <div class="info-str">Strength <b>${unit.strength}/${ds.strength}</b> ${strengthBar(unit.strength, ds.strength, color)}</div>
      <div class="info-plain">${statsLine(unit, ds)}</div>
      <div class="small">${at !== unit.hex ? '<b>Will end on:</b> ' : ''}${t.name}${t.defense ? ` (cover ${t.defense})` : ''} · elevation ${elevationAt(at)} · facing ${FACING_NAMES[facing]} ${FACING_ARROWS[facing]}</div>
      ${at !== unit.hex ? `<div class="small">Now on: ${terrainAt(unit.hex).name} · elevation ${elevationAt(unit.hex)} · facing ${FACING_NAMES[unit.facing]}</div>` : ''}
      ${objectiveLine(at) ? `<div class="small">${objectiveLine(at)}</div>` : ''}
      ${unit.own && canOrder() && threatData() ? `<div class="small">${threatLine(endOf(unit).hex, unit) || '<b>Threats:</b> no enemy can strike where it will stand.'}</div>` : ''}
      ${!unit.own ? attackPreviewLine(unit) : ''}
      ${turn.length ? `<div class="info-turn">${turn.map((x) => `<div>${x}</div>`).join('')}</div>` : ''}`;
  }

  /** An enemy's box while one of your units is selected (#184): what that unit's attack on it would do. */
  /**
   * Where an enemy stands (#194): on an objective, and whose flag is there, so the player knows which unit they
   * would bring down. Bringing it down doesn't move a flag: a unit has to end its move there.
   */
  function standsLine(enemy: VisibleUnit): string {
    const i = view.objectives.indexOf(enemy.hex);
    if (i < 0) {
      const near = view.objectives.find((h) => distance(h, enemy.hex) === 1);
      return near ? `<div class="small">${esc(enemy.name)} stands next to ${esc(objectiveName(near))}, not on it.</div>` : '';
    }
    const flag = view.scenario === 'hold' ? view.objectiveHolders[i] : null;
    // #202: bringing it down by close combat lets your strongest attacker next to it advance onto the objective and
    // plant your flag (#173); fire alone moves nobody, so the flag stays until a unit of yours ends its move there.
    return `<div class="small"><b>${esc(enemy.name)} stands on ${esc(objectiveName(enemy.hex))}</b>${flag ? `, where ${esc(flag === ctx.me ? 'your' : `${player(flag)?.name ?? 'its side'}'s`)} flag is. If you bring it down, your strongest attacker next to it advances onto the objective and plants your flag; if only fire brings it down, nobody advances and the flag stays until a unit of yours ends its move there` : ''}.</div>`;
  }

  function attackPreviewLine(enemy: VisibleUnit): string {
    const sel = ownUnit(selected);
    if (!sel || !canOrder()) return '';
    const now = targetOptions(sel).find((o) => o.target.id === enemy.id);
    // #225: what a click will order, so the preview and the order agree.
    const later = now ? null : (safestReach(sel, enemy as EnemyUnit)?.reach ?? attackReach(sel).best.get(enemy.id));
    const o = now ?? later?.option;
    if (!o) return `<div class="small"><b>${esc(sel.name)}:</b> can't attack it this turn.</div>`;
    const how = o.ranged ? 'fire at it' : 'attack it';
    if (later && later.hex !== sel.hex) attackPick = later.hex;
    // #231: moving to attack can draw free attacks as it leaves an enemy's side: say so before the order, not after.
    const leaves = later && later.hex !== sel.hex
      ? disengageNote(sel, { path: routeSteps(reachable(sel).routes, later.hex), ...(later.facing !== undefined ? { facing: later.facing } : {}), target: enemy.id }) : '';
    // #240: with attacks already ordered on it, what they would all do together, worked out by the rules engine
    // (each attacker adds support to the others), as the phone's hold shows.
    let together = '';
    let morale = '';
    const already = pvAttacks().filter((e) => !e.free && e.target === enemy.id && e.attacker !== sel.id);
    if (ctx.preview && orders[sel.id]?.target !== enemy.id) {
      const plan: Plan = later
        ? { path: later.hex === sel.hex ? [] : routeSteps(reachable(sel).routes, later.hex), ...(later.facing !== undefined ? { facing: later.facing } : {}), target: enemy.id }
        : { ...orders[sel.id], path: pathOf(sel.id), target: enemy.id };
      const events = ctx.preview({ ...toOrders(), [sel.id]: plan } as PlayerOrders).events;
      morale = esc(moraleAfter(enemy.id, events)).replace('breaks', '<b>breaks</b>'); // #262: the morale check that follows
      if (already.length) {
        const total = events.filter((e): e is AttackEvent => e.type === 'attack' && !e.free && e.target === enemy.id).reduce((n, e) => n + e.hits, 0);
        const before = already.reduce((n, e) => n + e.hits, 0);
        together = ` <b>With the ${plural(already.length, 'attack')} already ordered on it: ${plural(total, 'hit')} in all</b> (${before} now), strength ${enemy.strength} → ${Math.max(0, enemy.strength - total)}${total >= enemy.strength ? ': destroyed' : ''}.`;
      }
    }
    return `${standsLine(enemy)}<div class="small"><b>If ${esc(sel.name)} ${later ? `moves to attack (${plural(later.steps, 'hex', 'hexes')}, to the hex ringed on the map${later.option.arc !== 'front' ? `, on its ${later.option.arc}` : ''})` : 'attacks'}:</b> it would ${how} for <b>${plural(o.hits, 'hit')}</b>${o.hits >= enemy.strength ? ', enough to destroy it' : ''} (${esc(tallyShort(o))}: ${esc(hitMath(o))}).${together}${morale}${leaves ? ` <span class="warn">${esc(leaves.trim())}</span>` : ''} ${tapOrClick} it to order.</div>`;
  }

  /** Notes for the selected unit's info box (#39): its planned attack, warnings, and how to give orders. */
  function orderNotes(own: OwnUnit): string[] {
    const ds = view.datasheets[own.type];
    const endHex = pv?.endHex[own.id] ?? own.hex;
    const opts = targetOptions(own);
    const ordered = orders[own.id]?.target;
    const lost = ordered && !opts.some((o) => o.target.id === ordered) ? units().find((u) => u.id === ordered) : undefined;
    // An adjacent enemy facing the unit stops it firing (#32).
    const pinners = ds.range ? others().filter((e) => neighbors(endHex).includes(e.hex) && arcOf(e.hex, e.facing, endHex) === 'front') : [];
    const freeOn = pvAttacks().filter((e) => e.free && e.target === own.id);
    const notes: string[] = [];
    if (freeOn.length) notes.push(`<span class="warn">Leaving its position draws a free attack from ${freeOn.map((e) => esc(unitDesc(e.attacker, e.attackerOwner, e.attackerType))).join(' and ')}.</span>`);
    if (lost) notes.push(`<span class="warn">${esc(sideOf(lost.owner))} ${esc(lost.name)} is out of reach from there: no attack.</span>`);
    if (pinners.length) notes.push(`Can't fire: ${pinners.map((e) => `${esc(sideOf(e.owner))} ${esc(e.name)}`).join(' and ')} ${pinners.length > 1 ? 'face' : 'faces'} it.`);
    const act = tapOrClick.toLowerCase();
    notes.push(`<span class="how">${tapOrClick} a highlighted hex to move${pathOf(own.id).length ? ' (or its own hex to stay)' : ''} · drag sideways on it to turn${opts.length ? ` · ${act} a red-marked enemy to attack (again to cancel)` : ''}</span>`);
    return notes;
  }

  /** The side panel (#44): only the army and unit picker, during deployment. */
  function renderSide(): string {
    return ctx.mode === 'deploy' ? renderDeploy() : '';
  }

  /** What a flag scores at the end of a turn this round, and when that rises (#242, #255). */
  function flagWorth(): string {
    const n = holdFlagPoints(ctx.round, ctx.turnLimit);
    const next = flagStageStarts(ctx.turnLimit)[n];
    return next ? `${n} this round, ${n + 1} from round ${next}` : `${n} a turn from here`;
  }

  /** Hold the Field (#216): a player's planted flags beside their score, each scoring at the end of its army's turn. */
  function flagsOf(id: PlayerId): string {
    if (view.scenario !== 'hold') return '';
    const n = view.objectives.filter((_, i) => view.objectiveHolders[i] === id).length;
    return n ? ` <span class="flag-count" title="${n} flag${n === 1 ? '' : 's'} planted: each scores ${flagWorth()}">⚑${n}</span>` : '';
  }

  /** The slim bar above the map (#44): game, round, scenario, players and scores, and the main buttons. */
  function renderGameBar(): string {
    const eliminated = new Set(view.eliminated);
    const sc = SCENARIOS[view.scenario];
    // #172: say when the last round is coming, in the bar itself.
    const last = ctx.round >= ctx.turnLimit ? ' (the last)' : ctx.round === ctx.turnLimit - 1 ? ' (next is the last)' : '';
    const round = view.finished ? 'Final position' : ctx.round === 0 ? 'Turn 0: deployment' : `Round ${ctx.round} of ${ctx.turnLimit}${last}`;
    const majors = [
      ...(ctx.intro?.play ? [`<button data-play data-major>${esc(ctx.intro.play)}</button>`] : []),
      // Playtest 18: a player with no units still ends their turn (to pass), as in a battle with no event cards.
      // #285: the card comes first: until one is played or discarded, the header's button opens the hand.
      ...(ctx.mode === 'orders' ? [cardDue() ? '<button data-action="play-card" data-major title="Play or discard one of your event cards: your units take orders once you have">🂠 Play event card</button>' : '<button data-action="end-turn" data-major>End turn</button>'] : []),
      ...(ctx.actions ?? []).map((a) => `<button data-action-id="${esc(a.id)}" data-major>${esc(a.label)}</button>`),
      ...(view.finished ? ['<button class="secondary" data-result data-major>Result</button>'] : []), // #78
    ];
    return `<b>${esc(ctx.gameName)}</b> <span class="sep">·</span> ${round}
      ${sc ? `<span class="sep">·</span> <button class="link scenario-name" data-howto title="${esc(sc.description)}">${esc(sc.name)} ⓘ</button>` : ''}
      <span class="sep">·</span> ${ctx.players.length > 2 ? '<span class="small" title="Every round, players move in this order (a Hold back card moves a player to the end)">Turn order:</span> ' : ''}${inOrder().map((p, i) => `<span class="pl${p.id === ctx.current ? ' to-move' : ''}${eliminated.has(p.id) ? ' out' : ''}" title="${esc(p.army ?? '')}${eliminated.has(p.id) ? ' · out of the battle' : ''}">${ctx.players.length > 2 ? `${i + 1}. ` : ''}<span class="swatch" style="background:${SIDE_COLORS[p.side]}"></span>${esc(p.name)}${p.id === ctx.me ? ' (you)' : ''}${setup ? '' : ` ${view.scores[p.id] ?? 0}`}${setup ? '' : flagsOf(p.id)}${esc(outMark(p.id))}${p.id === ctx.current ? ' ◀' : ''}</span>`).join(' ')}
      ${majors.join('')}`;
  }

  /** The reports (#44), in a dialog: what has happened, with the arrows on the map. */
  function openReports(): void {
    const body = `${reportsHtml()}
      ${ctx.reports.length ? `<label class="small replay-toggle"><input type="checkbox" data-replay ${showReplay ? 'checked' : ''}> Show these moves on the map</label>` : ''}
      <div class="row dlg-buttons"><button class="secondary" data-dialog-close>Close</button></div>`;
    const dlg = openDialog('Reports', body);
    dlg.querySelector<HTMLInputElement>('[data-replay]')?.addEventListener('change', (ev) => { showReplay = (ev.target as HTMLInputElement).checked; renderMap(); });
  }

  /** Whose turn it is and how to win (#44, #76), with a tip in the first rounds (#128): the top of the turn-start page. */
  function introHtml(intro: NonNullable<BoardContext['intro']>): string {
    // A tip for newcomers in each of the first rounds (#128), from the rules' "How to fight".
    const tip = !view.finished && ctx.round >= 1 && ctx.round <= TIPS.length
      ? `<p class="tip small"><b>Tip:</b> ${TIPS[ctx.round - 1]} <a href="rules.html#how-to-fight" target="_blank" rel="noopener">How to fight</a></p>` : '';
    return `${finalRound() ? `<p class="final-round"><b>Final round!</b> The battle ends when round ${ctx.turnLimit} does.</p>` : ''}${ctx.round <= 1 ? `<div class="howto">${howToWinHtml()}</div>` : `<details class="howto"><summary>How to win</summary>${howToWinHtml()}</details>`}<p>${esc(intro.text)}</p>${tip}`;
  }

  /**
   * What has happened (#44): each turn's events, attacks and morale checks opening their tally (#155). A turn with no
   * orders still gets a line (#121), so an empty report never reads as still loading.
   */
  function reportsHtml(): string {
    const reports = ctx.reports;
    return `${reports.length ? reports.map((r) => {
        // Attacks and morale checks open their tally (#155), as in the End turn box.
        const items = r.events.map((e) => {
          const text = describe(e);
          if (!text) return '';
          if (e.type === 'morale') return `<li><details><summary>${describeHtml(e)}</summary>${moraleHtml(e)}</details></li>`;
          if (e.type === 'attack') return `<li><details><summary>${describeHtml(e)}</summary>${tallyHtml(e)}</details></li>`;
          return `<li>${describeHtml(e)}</li>`;
        }).filter(Boolean);
        return `<h3>${esc(r.title)}</h3>${items.length ? `<ol class="log">${items.join('')}</ol>` : '<p class="small">No orders: no unit moved, turned or attacked.</p>'}`; }).join('')
        : `<p class="small">${ctx.round > 1 ? 'Nothing: no other player has moved since your last turn.' : 'No turns have been played yet.'}</p>`}`;
  }

  /**
   * #272: what a unit is, for the info box over a Place button: a line on what it's good for, worked out from its
   * numbers beside the rest of its army, then its stats.
   */
  function unitBrief(type: string): string {
    const u = army?.units[type];
    if (!u) return '';
    const all = Object.values(army!.units);
    const most = (k: keyof Datasheet) => all.filter((x) => x[k] === Math.max(...all.map((y) => y[k] as number))).length < all.length && u[k] === Math.max(...all.map((y) => y[k] as number));
    const traits: string[] = [];
    traits.push(u.range > 1 ? `fires up to ${u.range} hexes` : 'fights only in close combat');
    if (most('move')) traits.push('the fastest of your army');
    if (most('strength')) traits.push('the strongest in close combat');
    if (u.range > 1 && most('range')) traits.push('the longest reach');
    if (most('defence')) traits.push('the hardest to hurt');
    if (most('morale')) traits.push('the steadiest');
    if (u.climb > 1) traits.push(`climbs ${u.climb} levels a step`);
    if (u.rally) traits.push(`rallies friends within ${RALLY_RANGE} hexes (+${u.rally} morale)`);
    const line = traits.join('; ');
    const stat = (k: string, v: string | number, why: string) => `<tr><td>${k}</td><td><b>${v}</b></td><td class="small">${why}</td></tr>`;
    return `<div class="info-head"><span class="counter mini">${esc(u.code)}</span><b>${esc(u.name)}</b><span class="small">${u.points} points</span></div>
      <div class="small">${esc(line.charAt(0).toUpperCase() + line.slice(1))}.</div>
      <table class="brief">${stat('Move', u.move, 'hexes a turn on open ground')}${stat('Strength', u.strength, 'its attack in close combat, and the hits it can take')}${stat('Defence', u.defence, `${u.defence + FIRE_DEFENCE_OFFSET} against fire, plus cover`)}${u.range > 1 ? stat('Fire', u.fire, `up to ${u.range} hexes`) : stat('Fire', '–', 'close combat only')}${stat('Morale', u.morale, 'how well it holds when badly hurt')}</table>`;
  }
  // One box for the page, kept from screen to screen (each screen draws the board afresh).
  const chipInfo = document.querySelector<HTMLDivElement>('.chip-info') ?? document.body.appendChild(Object.assign(document.createElement('div'), { className: 'infobox chip-info' }));
  chipInfo.hidden = true;
  function showChipInfo(chip: HTMLElement | null): void {
    const html = chip?.dataset.type ? unitBrief(chip.dataset.type) : '';
    if (!chip || !html) { chipInfo.hidden = true; return; }
    chipInfo.innerHTML = html;
    chipInfo.hidden = false;
    const r = chip.getBoundingClientRect();
    const w = chipInfo.offsetWidth;
    const h = chipInfo.offsetHeight;
    const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
    // #280: never under the pinned header; below the button when it fits, else above it, else as high as it can go.
    const head = (document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0) + 6;
    const below = r.bottom + 6 + h <= innerHeight;
    const above = r.top - h - 6 >= head;
    const top = below ? r.bottom + 6 : above ? r.top - h - 6 : Math.max(head, Math.min(r.bottom + 6, innerHeight - h - 8));
    chipInfo.style.left = `${left + scrollX}px`;
    chipInfo.style.top = `${top + scrollY}px`;
  }

  /**
   * Deploying (#101): the army's units as a row of buttons right by the map, so choosing the next unit to
   * place doesn't mean scrolling down to the list on a phone. The list below keeps the full stats.
   */
  function renderPlacebar(): string {
    if (ctx.mode !== 'deploy' || !army) return '';
    const d = ctx.deploy!;
    const used = spent();
    return `<span class="small">Place:</span>${Object.entries(army.units).map(([type, u]) => {
      const n = placements.filter((pl) => pl.type === type).length;
      // #272: not disabled but marked so, so a hover still shows what the unit is.
      return `<button class="chip${placing === type ? ' on' : ''}${used + u.points <= d.pointLimit ? '' : ' off'}" data-action="place" data-type="${esc(type)}" ${used + u.points <= d.pointLimit ? '' : 'aria-disabled="true"'}>`
        + `<b>${esc(u.code)}</b> ${esc(u.name)} <span class="small">${u.points}</span><span class="small count">${n ? `×${n}` : ''}</span></button>`;
      // Nothing here changes width as units are placed (#129): the count has a fixed slot and the points left
      // a line of their own, so the bar never re-wraps and pushes the map down under the player's finger.
    }).join('')}<span class="small left">${smallScreen() ? (placing ? `<b>Placing ${esc(view.datasheets[placing].name)}:</b> tap your starting zone. ` : '<b>Pick a unit</b>, then tap your starting zone. ') : ''}${d.pointLimit - used} points left</span>`;
  }

  /** Turn 0: pick an army, then choose units and place them in the starting zone. */
  function renderDeploy(): string {
    const d = ctx.deploy!;
    if (!army) {
      return `<div class="card deploy"><h3>Choose your army</h3>
        ${d.armies.map((a) => `<div class="army"><div><b>${esc(a.name)}</b><div class="small">${esc(a.description)}</div>
          <div class="small">${Object.values(a.units).map((u) => `${esc(u.name)} (${u.points})`).join(' · ')}</div></div>
          ${d.taken[a.id] ? `<span class="small">Taken by ${esc(d.taken[a.id])}</span>` : `<button data-action="army" data-army="${esc(a.id)}">Choose</button>`}</div>`).join('')}</div>`;
    }
    const used = spent();
    const rows = Object.entries(army.units).map(([type, u]) => {
      const affordable = used + u.points <= d.pointLimit;
      const n = placements.filter((pl) => pl.type === type).length;
      return `<tr class="${placing === type ? 'sel' : ''}"><td><span class="counter mini">${esc(u.code)}</span></td><td>${esc(u.name)}<div class="small">${u.points} points</div></td>
        <td>${u.move}</td><td>${u.climb}</td><td>${u.strength}</td><td>${u.defence}</td><td>${u.range ? `${u.fire}<span class="small">, ${u.range} hex${u.range === 1 ? '' : 'es'}</span>` : '<span class="small">close only</span>'}</td><td>${u.morale}${u.rally ? '★' : ''}</td>
        <td><button class="small-btn${placing === type ? '' : ' secondary'}" data-action="place" data-type="${esc(type)}" ${affordable ? '' : 'disabled'} title="${placing === type ? 'Placing: click hexes in your zone' : 'Place this unit'}">${placing === type ? 'Placing' : 'Place'}${n ? ` · ${n}` : ''}</button></td></tr>
        <tr class="role-row${placing === type ? ' sel' : ''}"><td></td><td colspan="8" class="small">${esc(roleOf(u))}</td></tr>`;
    }).join('');
    return `<div class="card deploy"><h3>${esc(army.name)} <button class="link" data-action="army-change">change army</button></h3>
      <div class="points"><span class="bar"><span style="width:${Math.min(100, (used / d.pointLimit) * 100)}%"></span></span>
        <b>${used}</b> of ${d.pointLimit} points · ${plural(placements.length, 'unit')}</div>
      <div class="tablewrap"><table class="unittable roster">
        <thead><tr><th></th><th>Unit</th><th>Move</th><th title="Levels of height it can climb in one step">Climb</th><th title="Its attack, and the hits it can take">Strength</th><th title="How hard it is to hurt, before cover (one less against fire)">Defence</th><th title="Ranged fire and how far it reaches">Fire</th><th title="Steadiness when badly damaged (★ also steadies nearby units)">Morale</th><th></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <p class="small">Move: movement points a turn (a clear hex costs 1; rough ground, rivers and climbing cost more) · Climb: levels of height a step · Strength: its attack, and the hits it can take · Defence: how hard it is to hurt, before cover (one less against fire) · Fire: ranged attack, and how far · Morale: steadiness when badly damaged; ★ also steadies nearby units.</p>
      <p class="small">${placing ? `${tapOrClick} a highlighted hex in your starting zone to place a ${esc(view.datasheets[placing].name)}. ${tapOrClick} a placed unit to remove it.` : `Press Place, then ${tapOrClick.toLowerCase()} hexes in your starting zone (highlighted on the map).`}</p>
      <div class="row"><button data-action="finish-deploy" data-major ${placements.length && !busy ? '' : 'disabled'}>${busy ? 'Finishing…' : 'Finish deployment'}</button>
        <button class="secondary" data-action="auto-deploy" data-major title="${placements.length && !autoPlaced ? `Replace the units you have placed with a random set of ${esc(army.name)} units (it asks first)` : `Draw a random set of ${esc(army.name)} units (mostly cheaper ones) and place them in your zone; press again for another`}">🎲 Deploy for me</button></div></div>`;
  }

  /** Weight for drawing a unit type: cheap units far more often than expensive ones (#35). */
  const drawWeight = (points: number) => 1 / (points * points);

  /**
   * "Deploy army for me" (#35): with the player's chosen army, draw a random mix of its units up to the
   * point limit (weighted towards cheap units) and place them in the starting zone, front hexes (nearest
   * the centre) first. Only a suggestion: the player can change it, or press again for another.
   */
  function autoDeploy(confirmed = false): void {
    const d = ctx.deploy!;
    if (!army) return;
    // #263: units the player placed by hand are only replaced once they say so: the button is easy to tap by mistake.
    if (placements.length && !autoPlaced && !confirmed) {
      const dlg = openDialog('Replace your units?', `<p>Deploy for me takes off the ${plural(placements.length, 'unit')} you have placed and places a random set of ${esc(army.name)} units instead.</p>
        <p class="cta"><button data-replace-yes>Replace them</button> <button class="secondary" data-dialog-close>Keep my units</button></p>`);
      dlg.querySelector('[data-replace-yes]')!.addEventListener('click', () => { dlg.close(); autoDeploy(true); });
      return;
    }
    const types = Object.keys(army.units);
    const hexes = [...zone].filter((h) => !terrainAt(h).impassable && !view.units.some((u) => u.hex === h))
      .map((h) => ({ h, k: distance(h, middle) + Math.random() * 2.5 })).sort((a, b) => a.k - b.k).map((x) => x.h);
    const picks: string[] = [];
    let cost = 0;
    while (picks.length < hexes.length) {
      const ok = types.filter((t) => cost + army!.units[t].points <= d.pointLimit);
      if (!ok.length) break;
      const weights = ok.map((t) => drawWeight(army!.units[t].points));
      let r = Math.random() * weights.reduce((a, w) => a + w, 0);
      let i = 0;
      while (i < ok.length - 1 && (r -= weights[i]) >= 0) i++;
      const t = ok[i];
      picks.push(t);
      cost += army.units[t].points;
    }
    placements = picks.map((type, i) => ({ type, hex: hexes[i] }));
    autoPlaced = true;
    placing = null;
    selected = pinned = hovered = null;
    dirty = true;
    render();
    if (placements.length) centerOn(placements[Math.floor(placements.length / 2)].hex, true);
  }

  /** Everything ending the turn now would do, for the end-turn dialog (#44). */
  function previewHtml(): string {
    const moving = myUnits().filter((u) => hasOrders(u.id)).length;
    // #218: the card played this turn, named in the review.
    const card = ctx.played ? `<p class="small"><b>Your card:</b> ${esc(cardName(ctx.played.card, view.era))}${(ctx.played.card === 'last' && !ctx.played.discard) || !cardNote(ctx.played) ? '' : ` (${esc(cardNote(ctx.played))})`}.</p>`
      : '';
    // #231: attacks that do more than destroying a target needs: one of them could go elsewhere.
    const spent = new Map<UnitId, AttackEvent[]>();
    for (const e of pvAttacks()) if (!e.free && e.attackerOwner === ctx.me) spent.set(e.target, [...(spent.get(e.target) ?? []), e]);
    // #239: an attack is spare only if the whole turn, worked out again without it, still destroys the target, plants
    // the same flags and scores the same: dropping an attack also takes its support from the others, and can change
    // which unit advances.
    const gone = (p: TurnPreview, id: UnitId) => p.events.some((e) => (e.type === 'destroyed' && e.unit === id) || (e.type === 'morale' && !e.held && e.unit === id));
    const mine = (p: TurnPreview) => p.events.reduce((n, e) => n + (e.type === 'score' && e.player === ctx.me ? e.points : 0), 0);
    const over = pv && ctx.preview ? [...spent].map(([id, list]) => {
      const t = units().find((u) => u.id === id);
      if (!t || list.length < 2 || !gone(pv!, id)) return '';
      const spare = list.filter((e) => {
        const o = toOrders();
        if (!o[e.attacker]) return false;
        const { target: _t, hold: _h, ...rest } = o[e.attacker];
        const without = ctx.preview!({ ...o, [e.attacker]: rest });
        return gone(without, id) && JSON.stringify(without.holders) === JSON.stringify(pv!.holders) && mine(without) >= mine(pv!);
      });
      if (!spare.length) return '';
      const names = spare.map((e) => view.names[e.attacker] ?? 'one attack');
      // #263: said plainly: which attack could go elsewhere, and that only one of several can.
      const who = esc(`${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`);
      return spare.length === 1
        ? `${esc(sideOf(t.owner))} ${esc(t.name)} is destroyed even without ${esc(names[0])}'s attack, so ${esc(names[0])} could attack another enemy instead`
        : `${esc(sideOf(t.owner))} ${esc(t.name)} is destroyed even if one of ${who} attacks another enemy instead (one of them only: not ${spare.length === 2 ? 'both' : 'all'})`;
    }).filter(Boolean) : [];
    const overkill = over.length ? `<p class="small">More attacks than needed: ${over.join('; ')}. The flags and points stay the same.</p>` : '';
    // #247: orders a card change dropped, still not given again, are listed here too: on a phone the message over
    // the map was missed (playtest 14), and the turn went with a unit doing nothing.
    const dropped = Object.entries(ctx.droppedFrom ?? {}).flatMap(([id, was]) => {
      const now = orders[id];
      const parts: string[] = [];
      if (was.path?.length && !now?.path?.length) parts.push('its move');
      if (was.target && !now?.target) { const t = others().find((e) => e.id === was.target); parts.push(`its attack${t ? ` on ${sideOf(t.owner)} ${t.name}` : ''}`); }
      const u = ownUnit(id);
      return u && parts.length ? [`${u.name} (${andList(parts)})`] : [];
    });
    const droppedHtml = dropped.length ? `<p class="small warn">⚠ Dropped when you changed the card, and not given again: ${esc(andList(dropped))}. ${dropped.length === 1 ? 'That unit does' : 'Those units do'} nothing about it this turn.</p>` : '';
    // #248: the dangers first (they were read after Copy link), then what each unit was ordered to do, then the results.
    return atRiskHtml() + `<p class="small">${plural(moving, 'unit')} with orders, ${myUnits().length - moving} staying put (no orders).</p>` + arrivalsHtml() + droppedHtml + cancelledHtml() + ordersListHtml() + card + renderPreview() + overkill;
  }

  /**
   * What each unit was ordered to do (#248), so a move that didn't take shows before the turn is sent: where it
   * ends, which way, onto which objective, whom it attacks, and whether it would be isolated there.
   */
  function ordersListHtml(): string {
    const iso = threatData()?.isolated ?? {};
    const rows = myUnits().filter((u) => hasOrders(u.id)).map((u) => {
      const o = orders[u.id];
      const path = pathOf(u.id);
      const planned = path.length ? path[path.length - 1] : u.hex;
      const end = pv?.endHex[u.id] ?? planned;
      const parts: string[] = [];
      if (path.length) {
        if (end === u.hex) parts.push('<span class="warn">stays where it is: its move can\'t be made</span>');
        else {
          const a = toPixel(end, 1); const b = toPixel(u.hex, 1);
          const onto = view.objectives.includes(end) ? ` onto ${esc(objectiveName(end))}` : '';
          parts.push(`moves ${plural(path.includes(end) ? path.indexOf(end) + 1 : distance(u.hex, end), 'hex', 'hexes')} ${directionName((Math.atan2(a.y - b.y, a.x - b.x) * 180) / Math.PI)}${onto}${end !== planned ? ' <span class="warn">(stops early)</span>' : ''}`);
        }
      }
      if (o?.target) {
        const t = units().find((x) => x.id === o.target);
        const made = pvAttacks().find((e) => e.attacker === u.id && !e.free);
        // #262: an attack that won't happen (a card took its range, its move stops short) isn't listed as made.
        if (!pv || made) parts.push(`${made?.ranged ? 'fires at' : 'attacks'} ${esc(t ? `${sideOf(t.owner)} ${t.name}` : 'an enemy')}${o.hold ? ', then holds its hex' : ''}`);
        else parts.push(`<span class="warn">won't attack ${esc(t ? `${sideOf(t.owner)} ${t.name}` : 'its target')}: ${esc(noAttackWhy(u))}</span>`);
      } else if (o?.facing !== undefined || path.length) {
        const f = pv?.endFacing[u.id] ?? o?.facing;
        if (f !== undefined) parts.push(`${path.length ? 'ends ' : ''}facing ${FACING_NAMES[f]} ${FACING_ARROWS[f]}`);
      }
      const lonely = iso[u.id] ? `<div class="warn">⚠ It would be ${esc(iso[u.id])}: it breaks more easily.</div>` : '';
      return `<li>${esc(u.name)}: ${parts.join(', ')}.${lonely}</li>`;
    });
    return rows.length ? `<ul class="small orders-list">${rows.join('')}</ul>` : '';
  }

  /** #262: why a unit ordered to attack makes no attack in the preview, in a few words. */
  function noAttackWhy(u: OwnUnit): string {
    if (pv?.events.some((e) => e.type === 'destroyed' && e.unit === u.id)) return 'it is destroyed first';
    if (fogged(u)) return `${cardName('fog', view.era)} limits its fire to ${plural(FOG_MAX_RANGE, 'hex', 'hexes')}, and the target is out of reach`;
    const path = pathOf(u.id);
    if (path.length && pv?.endHex[u.id] !== path[path.length - 1]) return 'its move stops short, out of reach of the target';
    return 'the target is out of reach from where it stands';
  }

  /** #262: the attacks ordered that won't be made because of the cards in force (Fog), said as cancelled by the card. */
  function cancelledHtml(): string {
    if (!pv) return '';
    const lost = myUnits().filter((u) => orders[u.id]?.target && fogged(u) && !pvAttacks().some((e) => e.attacker === u.id && !e.free));
    if (!lost.length) return '';
    const names = lost.map((u) => { const t = units().find((x) => x.id === orders[u.id]!.target); return `${u.name}'s on ${t ? `${sideOf(t.owner)} ${t.name}` : 'its target'}`; });
    const mine = ctx.played?.card === 'fog' && !ctx.played.discard ? 'Your card' : 'The card in force';
    return `<p class="small warn">⚠ ${mine}, ${esc(cardName('fog', view.era))}, cancels ${lost.length === 1 ? 'this attack' : 'these attacks'} (fire reaches at most ${plural(FOG_MAX_RANGE, 'hex', 'hexes')}): ${esc(andList(names))}. Give ${lost.length === 1 ? 'that unit' : 'those units'} new orders, or ${lost.length === 1 ? 'it does' : 'they do'} nothing.</p>`;
  }

  /**
   * Every unit of the player's at risk before their next turn (#206), moving or staying put: where it will stand
   * when this turn is done (advances included), how many enemies could strike it there, and whether they could
   * destroy it. "Safe" when none can.
   */
  function atRiskHtml(): string {
    const th = threatData();
    if (!th || !pv || pv.events.some((e) => e.type === 'gameover')) return '';
    const gone = new Set(pv.events.filter((e) => e.type === 'destroyed' || (e.type === 'morale' && !e.held)).map((e) => (e as { unit: UnitId }).unit));
    const advanced = new Map(pv.events.filter((e): e is Extract<GameEvent, { type: 'advance' }> => e.type === 'advance').map((e) => [e.unit, e.to]));
    const reached = myUnits().filter((u) => !gone.has(u.id)).map((u) => {
      const hex = advanced.get(u.id) ?? pv!.endHex[u.id] ?? u.hex;
      const facing = pv!.endFacing[u.id] ?? u.facing;
      const list = th.byHex[hex] ?? [];
      if (!list.length) return null;
      // #235: the range, from the strongest enemy alone to all of them together; what they do is up to them.
      const r = hitRange(th, list, u.id, hex, facing);
      // #231: the hits that would break it (morale, isolation), said to its owner.
      const brk = r.high < r.strength && th.breakAt ? th.breakAt(u.id, hex) : null;
      return { u, n: list.length, list, ...r, brk: brk && brk.hits <= r.high ? brk : null };
    }).filter((r): r is NonNullable<typeof r> => !!r);
    // #262: units only harmless enemies reach are named as such ("in reach, but for 0 hits"), not left out under "Safe".
    const harmless = reached.filter((r) => r.high === 0);
    const rows = reached.filter((r) => r.high > 0);
    const harmlessNote = harmless.length ? ` In reach, but for 0 hits: ${esc(andList(harmless.map((r) => `${r.u.name} (${andList(r.list.map((t) => `${sideOf(t.owner)} ${t.name}`))})`)))}.` : '';
    // Playtest 12: a held-back enemy moves twice before your next turn, and the threats count one move of theirs.
    const twice = (th.twice ?? []).map((id) => player(id)?.name).filter(Boolean);
    const twiceNote = twice.length ? `<p class="small warn">⚠ ${esc(andList(twice as string[]))} ${twice.length === 1 ? 'moves' : 'move'} twice before your next turn (Hold back): these threats count one move, so ${twice.length === 1 ? 'that army' : 'those armies'} could reach further.</p>` : '';
    // #247: "Safe" over "moves twice" read as a contradiction: with a double move to come, say what is known.
    if (!rows.length) return twice.length
      ? `<p class="small warn"><b>Safe from one move of each enemy:</b> none can strike any of your units with one move.${harmlessNote} But ${esc(andList(twice as string[]))} ${twice.length === 1 ? 'moves' : 'move'} twice before your next turn (Hold back), and two moves could reach further: not counted here.</p>`
      : `<p class="small"><b>Safe:</b> ${safeWho(th.movers)}.${harmlessNote}</p>`;
    rows.sort((a, b) => b.alone - a.alone || b.low - a.low || b.high - a.high);
    const harmlessLine = harmlessNote ? `<p class="small">${harmlessNote.trim()}</p>` : '';
    // #235: toned down. Only a unit one enemy alone could destroy is marked; for the rest, the range of what could
    // happen, from the strongest enemy alone to all of those in reach together.
    const line = (r: (typeof rows)[number]) =>
      // #240: when all together could do far more than its strength, "only if several" read as safe; say it plainly.
      `<li${r.alone || r.high >= 2 * r.strength ? ' class="warn"' : ''}>${esc(r.u.name)} (strength ${r.strength}): ${plural(r.n, 'enemy', 'enemies')}, ${rangeText(r)}${r.alone ? `; <b>${r.n === 1 ? 'enough to destroy it' : `${r.alone === 1 ? 'one of them' : `any of ${r.alone}`} alone could destroy it`}</b>` : r.high >= 2 * r.strength ? `; <b>in real danger: together they could do ${r.high} hits, ${r.high >= 3 * r.strength ? 'several times' : 'twice'} what it can take: a few of them together could destroy it</b>` : r.high >= r.strength ? '; destroyed only if several attack it together' : ''}${r.brk
        ? `; ${plural(r.brk.hits, 'hit')} would break it, as its morale would fail (${esc([`morale ${r.brk.morale}`, ...r.brk.tally].join(', '))})` : ''}</li>`;
    // #263: the worst few in full (sorted worst first); the rest behind "and N more", so the list stays short.
    const SHOWN = 4;
    const more = rows.length > SHOWN + 1 ? rows.slice(SHOWN) : [];
    const shown = more.length ? rows.slice(0, SHOWN) : rows;
    return `<div class="small at-risk"><b>In enemy reach ${untilNext()}</b> (how many attack is up to them; the range runs from the strongest alone to all together):<ul>${shown.map(line).join('')}</ul>${more.length ? `<details class="more-risk"><summary>and ${more.length} more in reach${more.some((r) => r.alone) ? '' : ', none that one enemy alone could destroy'}</summary><ul>${more.map(line).join('')}</ul></details>` : ''}</div>${harmlessLine}${twiceNote}`;

  }

  /**
   * #262: "Safe" says whose moves it counts: with players still to move it is about their units, not a promise that
   * nobody moves; the cards they may play can't be foreseen.
   */
  function safeWho(movers: PlayerId[] | undefined): string {
    const names = (movers ?? []).filter((id) => id !== ctx.me).map((id) => player(id)?.name ?? 'a player');
    if (movers && !names.length) return finalRound() ? 'nobody moves after you before the battle ends' : `no enemy moves ${untilNext()}`;
    const cards = view.events ? ', with the cards in force (not counting a card they may yet play)' : '';
    if (!names.length) return `no enemy can strike any of your units ${untilNext()}${cards}`;
    return `${esc(andList(names))} ${names.length === 1 ? 'still moves' : 'still move'} ${untilNext()}, but no unit of theirs can strike any of yours${cards}`;
  }

  /**
   * When holding scores (#92, #255): objectives and flags score at the end of each player's own turn, so say
   * what this player will hold when their turn is over. Empty once the game is over and in scenarios that don't
   * score for holding.
   */
  function roundScoring(): string {
    if (!['hold', 'hill', 'flags'].includes(view.scenario) || !pv || !ctx.me || pv.events.some((e) => e.type === 'gameover')) return '';
    // Hold the Field (#127, #217): each army's flags score at the end of that army's turn.
    if (view.scenario === 'hold') {
      const mine = view.objectives.filter((_, i) => pv!.holders[i] === ctx.me).map((h) => objectiveName(h));
      const theirs = view.objectives.map((h, i) => [h, pv!.holders[i]] as const).filter(([, p]) => p && p !== ctx.me).map(([h, p]) => `${objectiveName(h)} (${player(p!)?.name ?? 'the enemy'})`);
      return `<p class="small round-scoring">Each flag scores ${flagWorth()} for its army at the end of that army's turn. When your turn ends your flag will be on ${esc(mine.length ? andList(mine) : 'no objective')}${theirs.length ? `; the enemy's on ${esc(andList(theirs))}` : ''}.</p>`;
    }
    const heldIdx = pv.holders.map((h, i) => (h === ctx.me && (view.scenario !== 'flags' || view.objectiveOwners[i] !== ctx.me) ? i : -1)).filter((i) => i >= 0);
    const mine = heldIdx.length;
    const names = andList(heldIdx.map((i) => (view.scenario === 'flags' ? `${player(view.objectiveOwners[i] ?? '')?.name ?? 'an enemy'}'s flag` : objectiveName(view.objectives[i]))));
    const what = mine ? names : view.scenario === 'flags' ? 'no enemy flag' : 'no objective';
    // #254: a unit on its own flag holds it, but only enemy flags score.
    const onOwn = view.scenario === 'flags' && pv.holders.some((h, i) => h === ctx.me && view.objectiveOwners[i] === ctx.me) ? ' (your own flag never scores for you)' : '';
    return `<p class="small round-scoring">Holding scores at the end of each player's own turn. When yours ends you'll hold ${esc(what)}${onOwn}${mine ? `, and score for ${mine === 1 ? 'it' : 'them'}` : ''}.</p>`;
  }

  /**
   * Hold the Field flags that don't score because their army is gone (#140), as a sentence; empty if none.
   * `gone` lists units lost this turn, for the End turn box; the result box passes none.
   */
  function unscoredFlags(gone: Set<UnitId> = new Set()): string {
    if (view.scenario !== 'hold') return '';
    const left = new Set(view.units.filter((u) => !gone.has(u.id)).map((u) => u.owner));
    const lines = view.objectives.map((hex, i) => [hex, (pv?.holders[i] ?? view.objectiveHolders[i])] as const)
      .filter(([, p]) => p && !left.has(p))
      .map(([hex, p]) => `${player(p!)?.name ?? 'A player'}'s flag on ${objectiveName(hex)}`);
    return lines.length ? `${andList(lines)} ${lines.length === 1 ? "doesn't" : "don't"} score: a player with no units left scores nothing for flags.` : '';
  }

  /** Objectives an enemy stands on that the player's units will contest when the turn ends (#119). */
  function contestLine(): string {
    if (!['hill', 'flags'].includes(view.scenario) || !pv || !ctx.me || pv.events.some((e) => e.type === 'gameover')) return ''; // no round end to come
    // Contesting (#119): an enemy unit stands on an objective, and one of yours will be next to it.
    const gone = new Set(pv.events.filter((x) => x.type === 'destroyed' || (x.type === 'morale' && !x.held)).map((x) => (x as { unit: UnitId }).unit));
    const mineEnd = Object.values(pv.endHex);
    const contested = view.objectives.map((hex, i) => {
      if (pv!.holders[i]) return '';
      const occupant = view.units.find((u) => !u.own && u.hex === hex && !gone.has(u.id));
      return occupant && mineEnd.some((h) => distance(h, hex) === 1) ? `${objectiveName(hex)} (${player(occupant.owner)?.name ?? 'the enemy'}'s unit stands on it)` : '';
    }).filter(Boolean);
    return contested.length ? `<p class="small round-scoring">You'll contest ${esc(andList(contested))}: nobody scores ${contested.length === 1 ? 'it' : 'them'} while one of your units stays next to ${contested.length === 1 ? 'it' : 'them'} and the enemy unit stays on ${contested.length === 1 ? 'it' : 'them'}.</p>` : '';
  }

  /** Everything ending the turn now would do, worked out by the rules engine. */
  function renderPreview(): string {
    const events = pv?.events ?? [];
    // Older links may hold a halt with no reason (#71): skip those. The note explains only stops caused by an enemy.
    const enemyHalt = events.some((e) => e.type === 'halt' && e.reason && !e.reason.startsWith('no room'));
    const items = events.map((e) => {
      if (e.type === 'attack') {
        const arc = e.arc === 'front' ? '' : ` (${e.arc})`;
        // #240: an attacker set to hold says so; Then: advance / hold is on the toolbar with the unit selected.
        const holds = !e.free && e.attackerOwner === ctx.me && orders[e.attacker]?.hold ? `<div class="small">Then it holds its hex: it won't advance into a hex its target leaves.</div>` : '';
        const tu = view.units.find((u) => u.id === e.target);
        const on = tu && view.objectives.includes(tu.hex) ? ` on ${objectiveName(tu.hex)}` : ''; // #194
        return `<li><details><summary><b>${esc(unitDesc(e.attacker, e.attackerOwner, e.attackerType))} ${e.free ? 'free attack on' : e.ranged ? 'fires at' : 'attacks'} ${esc(unitDesc(e.target, e.targetOwner, e.targetType))}${esc(on)}${arc}${e.free ? ' as it disengages' : ''} for ${plural(e.hits, 'hit')}</b><div class="small why">${esc(tallyShort(e))}: ${esc(hitMath(e))}</div>${holds}</summary>${tallyHtml(e)}</details></li>`;
      }
      if (e.type === 'claim') return `<li>${esc(describe(e).replace(' planted', ' will plant').replace(', replacing', ', replacing'))}</li>`;
      if (e.type === 'advance') { // #173; #196: and what could strike it there
        const u = e.owner === ctx.me ? ownUnit(e.unit) : undefined;
        const danger = u ? threatLine(e.to, u) : '';
        return `<li>${esc(unitDesc(e.unit, e.owner, e.unitType))} will advance into the hex its enemy leaves.${u ? `<div class="small${danger ? ' warn' : ''}">${danger || `No enemy can strike it there ${untilNext()}.`}</div><div class="small">To keep it where it is instead: back to your orders, select ${esc(u.name)} and set <b>Then: hold</b> on the toolbar.</div>` : ''}</li>`;
      }
      if (e.type === 'pushback') return `<li>${esc(unitDesc(e.unit, e.owner, e.unitType))} will be pushed back a hex (losing ${e.lost} of ${e.of} strength).</li>`;
      if (e.type === 'halt') return e.reason && `<li class="warn">${esc(unitDesc(e.unit, e.owner))} will stop early (${esc(e.reason)}).</li>`;
      if (e.type === 'destroyed') return `<li><b>${esc(unitDesc(e.unit, e.owner, e.unitType))} will be destroyed.</b></li>`;
      if (e.type === 'turn') return `<li>${esc(unitDesc(e.unit, e.owner, e.unitType))} will face ${FACING_NAMES[e.facing]} ${FACING_ARROWS[e.facing]}.</li>`; // #184
      if (e.type === 'morale') {
        return `<li><details><summary>${esc(unitDesc(e.unit, e.owner, e.unitType))} checks morale: ${e.morale} vs ${plural(e.losses, 'loss', 'losses')}, ${e.held ? 'holds' : '<b>disbands</b>'}</summary>${moraleHtml(e)}</details></li>`;
      }
      if (e.type === 'score') {
        // One line per player for holding (#119), with the total and the objectives named.
        const who = e.player === ctx.me ? 'You' : esc(player(e.player)?.name ?? 'Someone');
        if (e.reason !== 'hold' && e.reason !== 'final') return `<li>${who} will score ${e.points} ${esc(scoreWhy(e))}.</li>`;
        const held = events.filter((x): x is typeof e => x.type === 'score' && x.player === e.player && x.reason === e.reason);
        if (held[0] !== e) return '';
        const total = held.reduce((n, x) => n + x.points, 0);
        const names = andList(held.map((x) => (x.hex ? objectiveName(x.hex) : 'an objective')));
        return `<li>${who} will score ${total} for ${view.scenario === 'hold' ? `the ${held.length === 1 ? 'flag' : 'flags'} on ${esc(names)}` : `holding ${esc(names)}`}${e.reason === 'final' ? ' when the battle ends' : ''}.</li>`;
      }
      if (e.type === 'gameover') {
        const unscored = unscoredFlags(new Set(events.filter((x) => x.type === 'destroyed' || (x.type === 'morale' && !x.held)).map((x) => (x as { unit: UnitId }).unit)));
        // The last turn (#78): name the winner and the final score.
        const final: Record<PlayerId, number> = { ...view.scores };
        for (const x of events) if (x.type === 'score') final[x.player] = (final[x.player] ?? 0) + x.points;
        const score = ctx.players.map((p) => `${esc(p.name)} ${final[p.id] ?? 0}`).join(', ');
        return `<li class="gameover"><b>The battle will end: ${esc(e.reason)} ${winnersText(e.winners)}</b> Final score: ${score}.${unscored ? ` ${esc(unscored)}` : ''}</li>`;
      }
      // #241: a player this turn knocks out, said in the review.
      if (e.type === 'out') return `<li class="warn"><b>${esc(player(e.player)?.name ?? 'A player')} will be out of the battle:</b> no units left. They keep their ${plural(e.points, 'point')}, but move no more${view.scenario === 'hold' ? ', and their flags stop scoring' : ''}.</li>`;
      return '';
    }).filter(Boolean);
    return `<div class="preview"><h3>If you end your turn now</h3>
      ${items.length ? `<ul class="log" data-scroll="preview">${items.join('')}</ul>` : `<p class="small">No attacks${roundScoring() ? '' : ' and no points'} this turn.</p>`}
      ${roundScoring()}${contestLine()}${scoresAfterLine()}${finalIfIdleLine()}
      ${enemyHalt ? '<p class="small">Units stop early when they come next to an enemy or an enemy blocks their way.</p>' : ''}
      <p class="small">There are no dice: this is exactly what will happen. Open an attack or a morale check to see its tally.</p></div>`;
  }

  /** The scores once this turn is done (#172), when it scores anything: the bar above still shows the old ones. */
  function scoresAfterLine(): string {
    const scored = (pv?.events ?? []).filter((e): e is Extract<GameEvent, { type: 'score' }> => e.type === 'score');
    if (!scored.length || pv?.events.some((e) => e.type === 'gameover')) return '';
    const after: Record<PlayerId, number> = { ...view.scores };
    for (const e of scored) after[e.player] = (after[e.player] ?? 0) + e.points;
    return `<p class="small"><b>Score after this turn:</b> ${ctx.players.map((p) => `${esc(p.name)} ${after[p.id] ?? 0}${esc(outMark(p.id))}`).join(', ')}.</p>`;
  }

  /**
   * #258: units arriving this turn (a discard, Reinforcements), named so they aren't mistaken for idle ones; #262:
   * each with where it lands (and a button that shows it on the map) and how much danger it is in there.
   */
  function arrivalsHtml(): string {
    const come = [...(ctx.arrivals ?? []), ...(pv?.events ?? [])].filter((e): e is Extract<GameEvent, { type: 'reinforce' }> => e.type === 'reinforce' && e.owner === ctx.me);
    if (!come.length) return '';
    const newIds = new Set(come.map((e) => e.unit));
    const rows = come.map((e) => {
      const name = view.names[e.unit] ?? view.datasheets[e.unitType]?.name ?? 'A unit';
      // Where: the town, and how far and which way from the nearest of the player's other units.
      const near = myUnits().filter((u) => !newIds.has(u.id)).sort((a, b) => distance(a.hex, e.hex) - distance(b.hex, e.hex))[0];
      const a = toPixel(e.hex, 1);
      const from = near ? toPixel(pv?.endHex[near.id] ?? near.hex, 1) : null;
      const d = near ? distance(pv?.endHex[near.id] ?? near.hex, e.hex) : 0;
      const where = `the ${terrainAt(e.hex).name.toLowerCase()}${view.objectives.includes(e.hex) ? ` on ${objectiveName(e.hex)}` : ''}${near && from && d ? `, ${plural(d, 'hex', 'hexes')} ${directionName((Math.atan2(a.y - from.y, a.x - from.x) * 180) / Math.PI)} of ${near.name}` : ''}`;
      const show = ownUnit(e.unit) ? ` <button type="button" class="link small" data-show-unit="${esc(e.unit)}">Show on map</button>` : '';
      const end = advancedTo(e.unit) ?? pv?.endHex[e.unit] ?? e.hex;
      return `<li>${esc(name)}, in ${esc(where)}: ${end !== e.hex ? 'where its orders take it, ' : ''}${arrivalDanger(e.unit, end)}.${show}</li>`;
    });
    return `<div class="small arrivals"><b>Arriving this turn</b> (in the towns nearest your main body, the ✚ at the centre of your army):<ul>${rows.join('')}</ul></div>`;
  }

  const advancedTo = (id: UnitId): HexKey | undefined => (pv?.events ?? []).filter((e): e is Extract<GameEvent, { type: 'advance' }> => e.type === 'advance' && e.unit === id).at(-1)?.to;
  /** #262: an arriving unit's danger where it lands, worked out as the move dots and the review's at-risk list do. */
  function arrivalDanger(unitId: UnitId, hex: HexKey): string {
    const t = threatData();
    if (!t) return '';
    const list = t.byHex[hex] ?? [];
    if (!list.length) return `<b>safe</b>: no enemy can strike it there ${untilNext()}`;
    const r = hitRange(t, list, unitId, hex, ownUnit(unitId)?.facing ?? 0);
    const n = plural(list.length, 'enemy', 'enemies');
    if (!r.high) return `in reach of ${n}, but for 0 hits`;
    if (r.alone) return `<b class="warn">could be destroyed</b>: in reach of ${n}, and ${list.length === 1 ? 'it' : r.alone === 1 ? 'one of them' : `any of ${r.alone}`} alone could destroy it (${rangeText(r)}, strength ${r.strength})`;
    if (r.high >= r.strength) return `<b class="warn">could be destroyed</b> if several of the ${n} in reach attack it together (${rangeText(r)}, strength ${r.strength})`;
    return `<b>in enemy reach</b>: ${n}, ${rangeText(r)} (strength ${r.strength})`;
  }

  /** The final round (#172): the final score if nobody still to move changes anything. */
  function finalIfIdleLine(): string {
    const f = pv?.finalIfIdle;
    if (!f) return '';
    return `<p class="small"><b>Final score, if the players still to move give no orders:</b> ${ctx.players.map((p) => `${esc(p.name)} ${f[p.id] ?? 0}${esc(outMark(p.id))}`).join(', ')}${view.scenario === 'hold' ? " (the flags' end-of-battle points included)" : ''}.</p>`;
  }

  /** A few words for each lasting card, for the one-line banner (#181). */
  const SHORT: Record<string, string> = {
    rain: 'no fording, marsh slower', fog: `fire range at most ${FOG_MAX_RANGE}, but enemies can still close in`, fresh: "{who}'s units move +1",
    weary: "{who}'s units move −1", aim: "{who}'s fire +1, reaching +1 hex", digin: "{who}'s units defence +1", drums: "{who}'s units morale +2",
    charge: "{who}'s close combat +1", smoke: "{who}'s units defence against fire +1", marksmen: "{who}'s fire ignores 1 cover",
  };
  /**
   * Every army in the battle, unit by unit (#237): Sam learned the Rifles' range only by hovering one. Each player's
   * army is read from the unit types they field.
   */
  function armyTables(): string {
    const rows = ctx.players.map((p) => {
      const prefix = units().find((u) => u.owner === p.id)?.type.split('.')[0];
      if (!prefix) return '';
      const types = Object.entries(view.datasheets).filter(([id]) => id.startsWith(`${prefix}.`)).sort((a, b) => a[1].points - b[1].points);
      return `<h3 class="small"><span class="swatch" style="background:${SIDE_COLORS[p.side]}"></span> ${esc(p.name)}${p.army ? `: ${esc(p.army)}` : ''}</h3>
        <div class="tablewrap"><table class="unittable"><thead><tr><th>Unit</th><th>Points</th><th>Move</th><th>Strength</th><th>Defence</th><th>Fire</th><th>Range</th><th>Morale</th></tr></thead><tbody>${types.map(([, d]) =>
          `<tr><td>${esc(d.name)}</td><td>${d.points}</td><td>${d.move}</td><td>${d.strength}</td><td>${d.defence}</td><td>${d.fire || '–'}</td><td>${d.range || '–'}</td><td>${d.morale}${d.rally ? ' ★' : ''}</td></tr>`).join('')}</tbody></table></div>`;
    }).join('');
    return rows ? `<h3>The armies in this battle</h3>${rows}` : '';
  }

  /** The Threats button's label (#237): off, all, or one player's name. */
  function threatLabel(): string { return !threatsOn ? 'off' : threatsFrom ? (player(threatsFrom)?.name ?? 'one') : 'all'; }
  /** What the Threats button shows now and what the next press does (#263: the cycle said only where it was). */
  function threatTitle(): string {
    const foes = threatFoes();
    const next = !threatsOn ? 'every enemy' : threatsFrom === null && foes.length > 1 ? `${player(foes[0])?.name ?? 'one player'}'s units only`
      : threatsFrom !== null && foes.indexOf(threatsFrom) < foes.length - 1 ? `${player(foes[foes.indexOf(threatsFrom) + 1])?.name ?? 'the next player'}'s units only` : 'off';
    const now = !threatsOn ? 'Off' : threatsFrom ? `Showing where ${player(threatsFrom)?.name ?? 'one player'}'s units could strike` : 'Showing where every enemy could strike';
    return `${now} before your next turn. Press for ${next}${threatsOn ? '; ✕ turns them off' : ''}.`;
  }
  const threatFoes = () => inOrder().filter((p) => p.id !== ctx.me && units().some((u) => u.owner === p.id)).map((p) => p.id);
  /** The threats from the player chosen on the Threats button only (#237), or all of them. */
  function onlyFrom(t: ReturnType<NonNullable<BoardContext['threats']>> | null): ReturnType<NonNullable<BoardContext['threats']>> | null {
    if (!t || !threatsOn || !threatsFrom) return t;
    const byHex = Object.fromEntries(Object.entries(t.byHex).map(([h, l]) => [h, l.filter((x) => x.owner === threatsFrom)] as const).filter(([, l]) => l.length));
    return { ...t, byHex };
  }

  /** The event cards in force (#176): each card's name, whose it is, how long it has left, and what it does. */
  /**
   * The cards in force, for the line over the map. The line keeps one height (#230), so when it would overflow (a
   * phone, or more than one card) it names them briefly, each card's whose and what on hover, and Details lists them
   * in full (playtest 12: three cards ran off the edge).
   */
  function eventsInForce(compact = false): string {
    if (compact) {
      // The card this player has just played is named already, before this (playtest 12: on a phone the line ran over).
      const p = ctx.played;
      // #239: Weary troops is recorded under the player it lands on, so the one just played is matched by its target,
      // not by this player (whose own Weary troops from another player would otherwise be hidden).
      const owner = p?.card === 'weary' ? p.note?.split('|')[0] : ctx.me;
      const fresh = view.active.findIndex((a) => !!p && !p.discard && a.card === p.card && a.owner === owner && a.turns === (CARDS[a.card]?.turns ?? 0));
      const list = view.active.filter((_, i) => i !== fresh);
      if (!list.length) return '<button class="link small" data-in-force>details</button>';
      // On a phone, a count: the names are in details (#235: a card on another player made the line run over again).
      if (smallScreen()) return `<b>In force:</b> <button class="link small" data-in-force>${plural(view.active.length, 'card')}</button>`;
      return `<b>In force:</b> ${list.map((a) => `<span class="event-card ${esc(a.card)}" title="${esc(`${player(a.owner)?.name ?? ''}: ${CARDS[a.card]?.text ?? ''}`)}"><b>${esc(cardName(a.card, view.era))}</b> (${a.card === 'weary' ? 'on ' : ''}${esc(player(a.owner)?.name ?? '')})</span>`).join(', ')} <button class="link small" data-in-force>details</button>`;
    }
    return `<b>In force:</b> ${view.active.map((a) => {
      const c = CARDS[a.card];
      const whose = player(a.owner)?.name ?? '';
      // `turns` counts the owner's turns still to come, the one under way included when it's theirs.
      const theirs = a.owner === ctx.current;
      const left = theirs
        ? (a.turns === 1 ? `to the end of ${esc(whose)}'s turn` : finalRound() ? 'to the end of the battle' : `this turn and ${a.turns - 1 === 1 ? `${esc(whose)}'s next` : `${a.turns - 1} more of ${esc(whose)}'s turns`}`)
        : (a.turns === 1 ? `until the end of ${esc(whose)}'s next turn` : `for ${a.turns} more of ${esc(whose)}'s turns`);
      // One line (#181): the name and time left; the rule itself on hover (title) and in the reports.
      const rule = c?.scope === 'army' ? c.text.replace(/^Your units/, `${whose}'s units`) : c?.text ?? '';
      return `<span class="event-card ${esc(a.card)}" title="${esc(rule)}"><b>${esc(cardName(a.card, view.era))}</b> (${left})${SHORT[a.card] ? `: ${esc(SHORT[a.card].replace('{who}', whose))}` : ''}</span>`;
    }).join(' ')}`;
  }

  /**
   * The hands (#199, #204): the player's own cards, each with what it does and a button to play it (or change the card
   * played) until the turn ends, one first of all (#285); the other players' hands too, as every hand is open (#275).
   */
  function openHands(lead = ''): void {
    const mine = ctx.hand ?? [];
    // #277: not canOrder(): a player with no units must still play or discard a card (a discard or Reinforcements brings units).
    const canPlay = !!ctx.onPlayCard && ctx.mode === 'orders';
    const own = mine.length ? `<div class="hand-choice">${mine.map((c, i) => {
      const hint = ctx.handHints?.[i];
      const on = ctx.playedIndex === i;
      const gone = on && ctx.played?.discard;
      return `<div class="hand-slot"><button class="hand-card${on ? ' new' : ''}" ${canPlay && !on ? `data-play-card="${i}"` : 'disabled'}><b>${esc(cardName(c, view.era))}</b>${on ? ` <span class="small">(${gone ? 'discarded' : 'played'} this turn)</span>` : ''}
        <span class="small">${esc(CARDS[c]?.text ?? '')}</span>${hint && !gone ? `<span class="small warn">${esc(hint)}${/discard/i.test(hint) ? "" : " You can discard it instead for a new unit."}</span>` : ''}</button>${canPlay && !gone ? `<button class="link small" data-discard-card="${i}" title="The card leaves your hand, and the cheapest unit of your army arrives in the free town nearest your army. It counts as this turn's card.">Discard instead</button>` : ''}</div>`;
    }).join('')}</div>` : ctx.hand === undefined && ctx.me && view.handSizes?.[ctx.me]
      // #239: not this player's turn (after sending, say): their cards are kept, shown on their turn.
      ? `<p class="small">You hold ${plural(view.handSizes[ctx.me], 'card')}, kept for your next turn: they show when it starts.</p>`
      : '<p class="small">You hold no cards yet.</p>';
    const others = inOrder().filter((p) => p.id !== ctx.me).map((p) => `<li><span class="swatch" style="background:${SIDE_COLORS[p.side]}"></span> ${esc(p.name)}${esc(outMark(p.id))}: ${view.hands?.[p.id]?.length ? view.hands[p.id].map((c) => `<b title="${esc(CARDS[c]?.text ?? '')}">${esc(cardName(c, view.era))}</b>`).join(', ') : 'no cards yet'}</li>`).join('');
    const dlg = openDialog(ctx.me ? 'Your event cards' : 'Event cards', `${lead ? `<p class="warn">${esc(lead)}</p>` : ''}${ctx.drawNote && cardDue() ? `<div class="draw-note">${ctx.drawNote}</div>` : ''}${ctx.me ? `<p class="small">${canPlay ? (ctx.playedIndex === undefined
      ? `Play one card now, before you give your orders: it acts on all of this turn\'s moves and attacks, and the preview takes it into account; you can change it until you end the turn. Or discard one you don't want: the cheapest unit of your army arrives in the free town nearest your main body (the ✚ at the centre of your army, weighted by points): keep your army round a town to have new units close. You keep the others.`
      : 'You can change the card you play until you end your turn. Your orders stay as they are.') : 'Your cards. Every player can see every hand.'}</p>${own}` : ''}
      <p class="small"><b>The other players' hands:</b></p><ul class="hand">${others}</ul>
      <div class="row dlg-buttons"><button class="secondary" data-dialog-close>Close</button></div>`);
    dlg.querySelectorAll<HTMLElement>('[data-play-card]').forEach((btn) => btn.addEventListener('click', () => {
      dlg.close();
      carriedHistory = history.slice();
      ctx.onPlayCard?.(Number(btn.dataset.playCard), toOrders());
    }));
    dlg.querySelectorAll<HTMLElement>('[data-discard-card]').forEach((btn) => btn.addEventListener('click', () => {
      dlg.close();
      carriedHistory = history.slice();
      ctx.onPlayCard?.(Number(btn.dataset.discardCard), toOrders(), true);
    }));
  }

  /** Ask for a card before ending the turn (#204, #226): one must be played each turn. */
  function needCard(): boolean {
    if (!ctx.onPlayCard || ctx.playedIndex !== undefined || !(ctx.hand ?? []).length) return false;
    // #239: said in the dialog itself, where it is seen (on a phone the line over the map was behind it).
    openHands('Play or discard one of your event cards before you end your turn: a card played acts on the whole turn.');
    return true;
  }

  function renderBanner(): string {
    const parts: string[] = [];
    if (ctx.notice) parts.push(`<div class="banner ${ctx.notice.kind}">${ctx.notice.html}</div>`);
    if (view.finished) {
      const winners = (view.result?.winners || []).map((id) => player(id)?.name).join(' and ');
      parts.push(`<div class="banner ok">The battle is over. ${esc(view.result?.reason)} ${winners ? `Victory: ${esc(winners)}.` : ''}</div>`);
    } else if (ctx.me && ctx.round > 0 && !myUnits().length) parts.push('<div class="banner warn">Your army has been destroyed.</div>');
    if (finalRound()) parts.push(`<div class="banner warn"><b>Final round!</b> The battle ends when round ${ctx.turnLimit} does.</div>`); // #78
    // In a game with events, the line is always there (#181), so drawing a card doesn't push the map down. It names
    // the card played this turn (#192), and opens everyone's hand (#199).
    if (!view.finished && view.events && ctx.round > 0) {
      const p = ctx.played;
      const n = (ctx.hand ?? []).length;
      // The player's own cards (#204): a plain button, until a card is played, then the card and a way to change it.
      // #218: a held-back turn has no card; say so.
      const held = ctx.heldBack ? '<span class="event-card"><b>Held-back turn:</b> no card this turn.</span> ' : '';
      const compact = smallScreen() || view.active.length > 1 || (!!p && view.active.length > 0);
      const note = p && (p.card !== 'last' || p.discard) ? cardNote(p) : ''; // #246: a discarded Hold back says so
      const mine = held + (p ? `<span class="event-card played" title="${esc(`${CARDS[p.card]?.text ?? ''}${note ? ` (${note})` : ''}`)}"><b>${compact && smallScreen() ? '🂠' : 'Your card:'}</b> ${esc(cardName(p.card, view.era))}${note && !compact ? ` (${esc(note)})` : p.discard ? ' (discarded: +1 unit)' : ''}</span> ${ctx.onPlayCard ? '<button class="link small" data-hands>Change</button> ' : ''}`
        // #263: a card must be played or discarded every turn: said beside the button from the start of the turn.
        : ctx.onPlayCard && n ? `<span class="small card-due">Play a card first, then give orders.</span> ` : ''); // #285
      parts.push(`<div class="banner events">${mine}${view.active.length ? eventsInForce(compact) : '<b>In force:</b> no cards.'}${p || (ctx.onPlayCard && n) ? '' : ' <button class="link small" data-hands>Hands</button>'}</div>`); // #176
    }
    return parts.join('');
  }

  // ---------------------------------------------------------------- page

  /** Turn 0, deployment: leave out what only applies once the battle starts (#62, #63). */
  const setup = ctx.round === 0 && !view.finished;
  // No orders can be given on a finished game (#82) or once your turn is sent (#83): no order hints or unit
  // arrows. The screen before a turn starts (review with an intro) keeps them: orders are about to be given.
  const viewOnly = view.finished || (ctx.mode === 'review' && !ctx.intro);

  // #282: the start of a turn is a page of its own, not a dialog over the map: whose turn it is, how to win, the cards
  // and what has happened since. The header holds only the button to play the turn; the map comes with the turn.
  if (ctx.intro && ctx.mode === 'review' && !view.finished) {
    const intro = ctx.intro;
    screenMapTop = null; // the next screen has no map to keep in place: it opens where this player left it (#170)
    lastView = null;
    document.onkeydown = null; // the last screen's keys go with it
    const cards = view.events && ctx.round > 0
      ? `<p>${view.active.length ? eventsInForce() : '<b>In force:</b> no cards.'}</p>
        <p class="small"><b>Hands</b> (every hand is open):</p><ul class="hand">${inOrder().map((p) => `<li><span class="swatch" style="background:${SIDE_COLORS[p.side]}"></span> ${esc(p.name)}${esc(outMark(p.id))}: ${view.hands?.[p.id]?.length ? view.hands[p.id].map((c) => `<b title="${esc(CARDS[c]?.text ?? '')}">${esc(cardName(c, view.era))}</b>`).join(', ') : 'no cards yet'}</li>`).join('')}</ul>` : '';
    app.innerHTML = `<div class="gamebar">${renderGameBar()}</div>
      <section class="card turn-start"><h2>${esc(intro.title)}</h2>${introHtml(intro)}${reportsHtml()}${cards}</section>`;
    app.querySelector('[data-howto]')?.addEventListener('click', () => openHowToWin());
    window.scrollTo(0, 0);
    ctx.afterRender?.(app);
    return;
  }

  // #278: the notices and the events line (with the cards button) go in the header, which stays in view.
  const notices = document.getElementById('header-notices');
  // #279: and the warnings that used to sit in a box over the map.
  if (notices) notices.innerHTML = '<div id="banner"></div><div class="head-msg" id="mapmsg" role="status" hidden></div>';
  app.innerHTML = `
${notices ? '' : '<div id="banner"></div>'}
<div class="gamebar" id="gamebar"></div>
<div class="game${ctx.mode === 'deploy' ? '' : ' no-side'}">
  <div class="mapcol">
    <div class="maptools">
      ${ctx.reports.some((r) => r.events.length) ? '<button class="secondary small-btn" data-reports>Report</button>' : '' /* nothing to report yet (#63) */}
      <label class="focus-label small">Show: <select class="focus-pick small-btn" data-focus aria-label="What the map shows" title="Frame a player's units, the objectives, or fit the map to the whole battle">${focusOptions()}</select></label>
      ${ctx.mode === 'orders' ? `<button class="secondary small-btn" data-reach-all aria-pressed="${reachAllOn}" title="Outline every hex your units could move to this turn">Reach: ${reachAllOn ? 'on' : 'off'}</button>` : ''}${ctx.threats && !view.finished ? `<span class="threat-group"><button class="secondary small-btn threat-toggle" data-threats aria-pressed="${threatsOn}" title="${esc(threatTitle())}">⚠ Threats: ${esc(threatLabel())}</button><button class="secondary small-btn threat-off" data-threats-off title="Turn the threat outlines off" aria-label="Turn threats off" ${threatsOn ? '' : 'hidden'}>✕</button></span>` : ''}
      ${ctx.mode === 'orders' ? /* #195 */ `<span class="turn-btns"><button class="secondary small-btn" data-turn="left" title="Turn the selected unit one hexside anticlockwise" ${ownUnit(selected) ? '' : 'disabled'}>⟲</button><button class="secondary small-btn" data-turn="right" title="Turn the selected unit one hexside clockwise" ${ownUnit(selected) ? '' : 'disabled'}>⟳</button><button class="secondary small-btn" data-face-enemy title="Turn the selected unit to face the nearest enemy" ${ownUnit(selected) ? '' : 'disabled'}>⇥ Face</button><button class="secondary small-btn" data-deselect title="Put the unit down (deselect it): its orders stay. To clear them, Undo, or click its starting hex to keep it there" ${ownUnit(selected) ? '' : 'disabled'}>✕</button><button class="secondary small-btn" data-hold title="After its attack: advance into the hex the enemy leaves, or hold this one. Tap to switch." hidden>Then: <b>✓ advance</b> · hold</button></span>` : ''}${ctx.mode === 'orders' ? /* #74 */ '<span class="undo"><button class="secondary small-btn" data-undo title="Undo the last change to your orders">↶ Undo</button><button class="secondary small-btn" data-redo title="Redo: put back what Undo took back" hidden>↷</button></span>' : ''}<button class="secondary small-btn more-toggle" data-more aria-expanded="false" title="More controls">⋯</button><span class="extra">${ctx.mode === 'orders' ? '<button class="secondary small-btn" data-clear title="Clear all your orders this turn (a card you played stays played)">Clear all</button>' : ''}<button class="secondary small-btn" data-legend title="What the marks on the map mean">Key</button>${ctx.mode === 'orders' ? `<button class="secondary small-btn coach-toggle" data-coach aria-pressed="${coachOn}" title="Tips for a first battle, at the moment they matter">Coach: ${coachOn ? 'on' : 'off'}</button>` : ''}${ctx.onConcede ? '<button class="secondary small-btn concede" data-concede title="Give up the battle">Concede</button>' : ''}</span>
      ${!setup && !viewOnly ? /* no use during deployment (#62), once the battle is over (#82) or the turn is sent (#83) */ `<span class="cycle"><button class="secondary small-btn" data-cycle="-1" aria-label="Previous unit" title="Previous unit">◀</button><span class="small">your units</span><button class="secondary small-btn" data-cycle="1" aria-label="Next unit" title="Next unit">▶</button></span>` : ''}
      ${setup /* deployment has its own hint (#63) */ ? `<span class="small hint-inline hint-hover">Hover over a unit or terrain for details${ctx.mode === 'deploy' ? ' · press Place, then click a hex in your starting zone · click a placed unit to take it off' : ''}</span>
      <span class="small hint-inline hint-touch">Tap a unit for its details, hold on terrain for its effects${ctx.mode === 'deploy' ? ' · tap Place, then a hex in your starting zone · tap a placed unit to take it off' : ''}</span>`
    : viewOnly ? `<span class="small hint-inline hint-hover">Hover over a unit or terrain for details</span>
      <span class="small hint-inline hint-touch">Tap a unit for its details, hold on terrain for its effects</span>`
    : `<span class="small hint-inline hint-hover">Hover over a unit or terrain for details · click yours, then a hex to move it (its own hex to stay), drag on it to turn, an enemy to attack · Escape puts it down</span>
      <span class="small hint-inline hint-touch">Tap a unit for its details, hold on terrain for its effects · tap yours, then a hex to move it (its own hex to stay), drag on it to turn, an enemy to attack</span>`}
    </div>
    <div class="placebar" id="placebar" hidden></div>
    <div class="mapframe">
      <div class="mapwrap${view.weather && !view.finished ? ` weather-${view.weather}` : ''}" id="mapwrap"></div>
      <div class="infobox" id="infobox" hidden></div>
    </div>
    <div class="legend">${(Object.keys(TERRAIN) as (keyof typeof TERRAIN)[]).map((id) => `<span>${legendIcon(id)}${TERRAIN[id].name}</span>`).join('')}
      <span class="elev-scale">elevation ${ELEVATION_COLORS.slice(0, 5).map((col, i) => `<i style="background:${col}" title="elevation ${i}">${i}</i>`).join('')}</span>
      <span><i class="line-key road-key"></i>road</span><span><i class="line-key river-key"></i>river</span><span><i class="line-key bridge-key"></i>bridge</span>
      ${view.scenario === 'hold' ? '<span>◌ objective; flag and ring: whose flag is on it</span>' : `<span>◌ objective${view.objectiveOwners.some(Boolean) ? ' (flag: its owner\'s colour)' : ''}; ring: held, in the holder's colour; red dashes: contested</span>`}<span><i class="cliff-key"></i>cliff (2+ levels)</span>${setup ? '' : `<span>faded dashed circle = where a unit ordered to move starts (it is drawn where it will end)</span><span><svg class="key-svg" viewBox="-10 -10 20 20" width="16" height="16"><g class="attack-from strong"><circle r="5"/><path d="M-8,0h16M0,-8v16"/></g></svg>a hex your selected unit could attack from, labelled front, flank or rear: the best side of the enemy it strikes from there</span><span><b style="color:#1f3b57">hold</b> on an attack line: the attacker holds its hex after the attack (Then: hold)</span><span><svg class="key-svg" viewBox="-30 -8 60 16" width="44" height="12"><circle class="danger-dot safe" cx="-18" r="5"/><circle class="danger-dot risky" cx="0" r="5"/><circle class="danger-dot deadly" cx="18" r="5"/></svg>a move hex: safe, in enemy reach, or where one enemy alone could destroy it, before your next turn</span><span><svg class="key-svg" viewBox="-10 -8 20 16" width="16" height="12"><line class="contact" x1="0" y1="-6" x2="0" y2="6"/></svg>red bar: from that move hex it would touch an enemy</span><span><svg class="key-svg" viewBox="-14 -8 28 16" width="26" height="14"><g class="hit-badge"><rect x="-12" y="-7" width="24" height="14" rx="4"/><text x="0" y="0">−2</text></g></svg><svg class="key-svg" viewBox="-14 -8 28 16" width="26" height="14"><g class="hit-badge kill"><rect x="-12" y="-7" width="24" height="14" rx="4"/><text x="0" y="0">✕</text></g></svg>your attacks ordered on an enemy: the hits, or ✕ when they destroy it</span><span>Reach: on, a dashed outline in your colour: every hex your units could move to</span><span><svg class="key-svg" viewBox="-10 -10 20 20" width="16" height="16"><circle class="isolated-ring" r="7"/></svg>amber dashed ring: your unit is isolated from its main body (its morale suffers)</span><span><svg class="key-svg" viewBox="-10 -10 20 20" width="16" height="16"><path d="M-6,0h12M0,-6v12" stroke="#1f3b57" stroke-width="3"/></svg>cross: your main body, the centre of your army weighted by unit points; more than ${MAIN_BODY_RANGE} hexes from it, a unit is isolated</span>`}${setup ? '<span>dashed hexes in a player\'s colour, lightly shaded: their starting zone (the shading is not high ground)</span>' : ''}<span><b style="color:#1f5f99">≋</b> in a starting zone: boxed in by a river or a cliff (its first move ends at the bank)</span>${ctx.threats ? `<span>with ⚠ Threats on, enemies that could strike a hex: ${[1, 2, 3].map((n) => `<svg class="key-svg" viewBox="-11 -11 22 22" width="18" height="18"><polygon class="threat t${n}" points="${hexPoints(0, 0, 10)}"/><polygon class="threat-edge t${n}" points="${hexPoints(0, 0, 7.5)}"/></svg>${n === 3 ? '3+' : n}`).join(' ')}</span>` : ''}</div>
  </div>
  <aside class="side" id="side"></aside>
</div>`;
  const wrap = document.getElementById('mapwrap')!;
  const side = document.getElementById('side')!;
  const gamebar = document.getElementById('gamebar')!;
  const infobox = document.getElementById('infobox')!;
  const placebar = document.getElementById('placebar')!;
  const frame = app.querySelector<HTMLElement>('.mapframe')!;

  // The info box (#34): follows the pointer over a unit; a clicked or tapped unit's box stays put.
  let hovered: UnitId | null = null;
  let pointer: { x: number; y: number } | null = null;
  // Terrain (#65): a hex without a unit shows its features' box after the pointer rests on it briefly
  // (so sweeping across the map doesn't flicker), or at once after a long press on a touch screen.
  let hoveredHex: HexKey | null = null;
  let hexTimer = 0;
  function showInfo(): void {
    const id = hovered ?? pinned;
    const unit = id ? units().find((u) => u.id === id) : undefined;
    const terrainHex = !unit ? hoveredHex ?? pinnedHex : null;
    attackPick = null;
    const html = unit ? infoHtml(unit) : terrainHex ? terrainHtml(terrainHex) : '';
    markAttackPick();
    if (!html) { infobox.hidden = true; return; }
    infobox.innerHTML = html;
    infobox.hidden = false;
    const f = frame.getBoundingClientRect();
    // Narrow screens (#75): the box spans the map, at the top or bottom, whichever is away from the hex it describes.
    if (f.width < 600) {
      const poly = wrap.querySelector(`polygon.hex[data-hex="${unit ? shownHex(unit) : terrainHex}"]`)?.getBoundingClientRect();
      const lower = poly ? (poly.top + poly.bottom) / 2 - f.top > f.height / 2 : true;
      infobox.classList.add('docked');
      infobox.style.left = '6px';
      infobox.style.top = lower ? '6px' : `${Math.max(6, f.height - infobox.offsetHeight - 6)}px`;
      return;
    }
    infobox.classList.remove('docked');
    let x: number; let y: number;
    const following = (hovered || (!unit && hoveredHex)) && pointer;
    // Clear the hex under the pointer (#75), so the box doesn't cover what it describes.
    const off = Math.max(18, SIZE * zoom + 6);
    // #248: with a unit selected, the next click is on the map near the pointer: keep the box in the far corner.
    if (following && ownUnit(selected)) {
      const px0 = pointer!.x - f.left; const py0 = pointer!.y - f.top;
      const w = infobox.offsetWidth; const h = infobox.offsetHeight;
      infobox.style.left = `${px0 < f.width / 2 ? Math.max(6, f.width - w - 6) : 6}px`;
      infobox.style.top = `${py0 < f.height / 2 ? Math.max(6, f.height - h - 6) : 6}px`;
      return;
    }
    if (following) { x = pointer!.x - f.left + off; y = pointer!.y - f.top + off; }
    else {
      const poly = wrap.querySelector(`polygon.hex[data-hex="${unit ? shownHex(unit) : terrainHex}"]`)?.getBoundingClientRect();
      x = poly ? poly.right - f.left + 6 : 10; y = poly ? poly.top - f.top : 10;
    }
    const w = infobox.offsetWidth; const h = infobox.offsetHeight;
    if (x + w > f.width - 6) x = Math.max(6, (following ? pointer!.x - f.left - off : x - 60) - w);
    if (y + h > f.height - 6) y = Math.max(6, f.height - h - 6);
    infobox.style.left = `${x}px`;
    infobox.style.top = `${y}px`;
  }
  /** Ring the hex an enemy's box says the selected unit would attack it from (#248). */
  function markAttackPick(): void {
    const svg = wrap.querySelector('svg');
    svg?.querySelector('.attack-pick')?.remove();
    if (!svg || !attackPick) return;
    const p = px(attackPick);
    svg.insertAdjacentHTML('beforeend', `<circle class="attack-pick" cx="${p.x}" cy="${p.y}" r="${(SIZE * 0.82).toFixed(1)}"/>`);
  }
  wrap.addEventListener('mousemove', (ev) => {
    // Touch screens (#137): the mouse events a tap makes don't open boxes; a long press does (#43).
    // Nor does dragging the map (#156).
    if (touch || drag?.moved) return;
    const hex = hexOf(ev);
    if (hoverBlock && hex !== hoverBlock) hoverBlock = null;
    const id = hex && hex !== hoverBlock ? unitAt(hex)?.id ?? null : null;
    pointer = { x: ev.clientX, y: ev.clientY };
    // Terrain only where no unit stands, and not on a hex just given an order (#97): its box would cover the confirmation.
    const bare = hex && hex !== hoverBlock && !unitAt(hex) ? hex : null;
    if (bare !== hoveredHex) {
      clearTimeout(hexTimer);
      if (hoveredHex) { hoveredHex = null; if (!id) showInfo(); }
      if (bare) hexTimer = window.setTimeout(() => { hoveredHex = bare; if (!hovered) showInfo(); }, 350);
    }
    if (id !== hovered || id || hoveredHex) { hovered = id; showInfo(); }
    aimAt(id);
  });
  wrap.addEventListener('mouseleave', () => { hovered = null; hoveredHex = null; clearTimeout(hexTimer); showInfo(); aimAt(null); });
  /** #247: pointing at an enemy, only the crosshairs for attacking it show, each labelled with its arc against it. */
  function aimAt(id: UnitId | null): void {
    const marks = [...wrap.querySelectorAll<SVGGElement>('g.attack-from')];
    const arcsOf = (g: SVGGElement) => new Map((g.dataset.arcs ?? '').split(' ').map((x) => x.split(':') as [string, string]));
    // Only an enemy the selected unit can reach by moving; pointing at anything else leaves every crosshair up.
    const aiming = !!id && marks.some((g) => arcsOf(g).has(id));
    for (const g of marks) {
      const arc = aiming ? arcsOf(g).get(id!) : undefined;
      g.classList.toggle('off', aiming && !arc);
      const text = g.querySelector('text');
      if (text) text.textContent = aiming && arc ? arc : g.dataset.label ?? '';
      for (const a of ['front', 'flank', 'rear']) g.classList.toggle(a, (aiming && arc ? arc : g.dataset.label?.split(':')[0]) === a);
    }
  }

  // Turning (#39): press on the selected unit's planned position and drag left or right; every
  // ROTATE_STEP pixels turns it one hexside (right = clockwise). Works with a mouse or a finger.
  const ROTATE_STEP = 28;
  let rotating: { x: number; from: Facing; unit: UnitId; moved: boolean; saved?: boolean; target?: UnitId } | null = null;
  let swallowClick = false;
  wrap.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const sel = ownUnit(selected);
    const hex = hexOf(ev);
    if (sel && canOrder() && hex && hex === plannedEnd(sel).hex) {
      rotating = { x: ev.clientX, from: plannedEnd(sel).facing, unit: sel.id, moved: false };
      try { wrap.setPointerCapture(ev.pointerId); } catch { /* a pointer the browser no longer tracks */ }
      ev.preventDefault();
    }
  });
  wrap.addEventListener('pointermove', (ev) => {
    if (!rotating) return;
    const steps = Math.round((ev.clientX - rotating.x) / ROTATE_STEP);
    if (!rotating.moved && Math.abs(ev.clientX - rotating.x) > 6) rotating.moved = true;
    const facing = (((rotating.from - steps) % 6) + 6) % 6 as Facing;
    if (rotating.moved && facing !== plannedEnd(ownUnit(rotating.unit)!).facing) {
      if (!rotating.saved) { saveForUndo(); rotating.saved = true; rotating.target = orders[rotating.unit]?.target; }
      orders[rotating.unit] = { ...orders[rotating.unit], path: pathOf(rotating.unit), facing, target: undefined };
      const note = keepTarget(ownUnit(rotating.unit)!, rotating.target); // #134
      // #184: confirm the new facing as it turns.
      say(`${ownUnit(rotating.unit)!.name} will face ${FACING_NAMES[facing]} ${FACING_ARROWS[facing]}.${rotating.target ? note : ''}`, note.includes('dropped')); // #195: a dropped attack stays said
      dirty = true;
      pinned = null;
      render();
    }
  });
  // On touch screens, a touch that starts on the handle must not scroll the map (SVG elements don't
  // reliably honour touch-action), so stop the browser's own handling of it.
  wrap.addEventListener('touchstart', (ev) => {
    if ((ev.target as Element).closest('.turn-handle')) ev.preventDefault();
  }, { passive: false });
  const endRotate = () => { if (rotating?.moved) swallowClick = true; rotating = null; };
  wrap.addEventListener('pointerup', endRotate);
  wrap.addEventListener('pointercancel', endRotate);

  // Long press (#43): on a touch screen, pressing and holding on a unit shows its info box (there is
  // no hover). It only shows the box: the tap that ends it does nothing else. Moving cancels it.
  const LONG_PRESS_MS = 500;
  let press: { timer: number; x: number; y: number } | null = null;
  const cancelPress = () => { if (press) { clearTimeout(press.timer); press = null; } };
  wrap.addEventListener('pointerdown', (ev) => {
    cancelPress();
    if (ev.pointerType !== 'touch') return;
    const hex = hexOf(ev);
    const unit = hex ? unitAt(hex) : undefined;
    if (!unit && !(hex && terrainHtml(hex))) return; // a unit, or a hex (every hex has a box since #96)
    press = { x: ev.clientX, y: ev.clientY, timer: window.setTimeout(() => {
      press = null;
      if (rotating?.moved) return;
      rotating = null;
      hovered = null;
      pinned = unit?.id ?? null;
      pinnedHex = unit ? null : hex ?? null;
      swallowClick = true;
      showInfo();
    }, LONG_PRESS_MS) };
  });
  wrap.addEventListener('pointermove', (ev) => { if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 10) cancelPress(); });
  wrap.addEventListener('pointerup', () => {
    if (press) { cancelPress(); return; }
    // A long press already fired: the click that may follow is swallowed; clear the flag if none comes.
    if (swallowClick) setTimeout(() => { swallowClick = false; }, 400);
  });
  wrap.addEventListener('pointercancel', cancelPress);
  // #281: with no + and − buttons, Ctrl + wheel (and a trackpad pinch, which sends the same) zooms the map a step,
  // about the selected unit as the buttons did; the plain wheel still scrolls it.
  let wheelAt = 0;
  wrap.addEventListener('wheel', (ev) => {
    if (!ev.ctrlKey) return;
    ev.preventDefault();
    if (Date.now() - wheelAt < 120 || !ev.deltaY) return; // one step per flick, not one per event
    wheelAt = Date.now();
    zoomStep(ev.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  // Pinch to zoom (#263): two fingers on the map zoom it about the point between them (the page itself keeps its
  // size: the map box takes the gesture, style.css). While the fingers move only the drawing's size changes, as in
  // glideTo; the map is drawn again at the new zoom when they lift.
  let pinch: { d: number; ax: number; ay: number; z: number } | null = null;
  const span = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const midOf = (t: TouchList) => { const r = wrap.getBoundingClientRect(); return { x: (t[0].clientX + t[1].clientX) / 2 - r.left, y: (t[0].clientY + t[1].clientY) / 2 - r.top }; };
  wrap.addEventListener('touchstart', (ev) => {
    if (ev.touches.length !== 2) return;
    const m = midOf(ev.touches);
    pinch = { d: Math.max(1, span(ev.touches)), ax: (m.x + wrap.scrollLeft) / zoom, ay: (m.y + wrap.scrollTop) / zoom, z: zoom };
    cancelPress();
  }, { passive: true });
  wrap.addEventListener('touchmove', (ev) => {
    if (!pinch || ev.touches.length !== 2) return;
    ev.preventDefault();
    const z = Math.min(ZOOMS[ZOOMS.length - 1], Math.max(ZOOMS[0], zoom * span(ev.touches) / pinch.d));
    const svg = wrap.querySelector('svg');
    if (!svg) return;
    const { w, h } = baseSize();
    svg.setAttribute('width', (w * z).toFixed(0));
    svg.setAttribute('height', (h * z).toFixed(0));
    const m = midOf(ev.touches);
    wrap.scrollLeft = pinch.ax * z - m.x;
    wrap.scrollTop = pinch.ay * z - m.y;
    pinch.z = z;
  }, { passive: false });
  const endPinch = (ev: TouchEvent) => {
    if (!pinch || ev.touches.length >= 2) return;
    const z = pinch.z;
    pinch = null;
    swallowClick = true; // the lifted fingers are not a tap
    setTimeout(() => { swallowClick = false; }, 400);
    if (Math.abs(z - zoom) < 1e-3) return;
    const origin = area;
    let { scrollLeft: sl, scrollTop: st } = wrap;
    zoom = z;
    renderMap();
    // The drawn area may have grown to the west or north (#145): follow it.
    sl += Math.sqrt(3) * SIZE * (origin.c0 - area.c0) * zoom;
    st += 1.5 * SIZE * (origin.r0 - area.r0) * zoom;
    wrap.scrollLeft = sl;
    wrap.scrollTop = st;
    rememberView();
  };
  wrap.addEventListener('touchend', endPinch);
  wrap.addEventListener('touchcancel', endPinch);
  /**
   * The hex under a pointer (#220): the element's own hex, or else the hex drawn at that point, so a tap on a mark
   * drawn over a hex (a safety dot, a badge) or near its edge still counts.
   */
  function hexOf(ev: MouseEvent | PointerEvent): HexKey | undefined {
    const own = (ev.target as Element | null)?.closest<SVGElement>('[data-hex]')?.dataset.hex;
    if (own) return own as HexKey;
    if (!(ev.target as Element | null)?.closest('.mapwrap svg')) return undefined;
    const under = document.elementsFromPoint(ev.clientX, ev.clientY).find((el) => el.matches('polygon.hex'));
    return (under as SVGElement | undefined)?.dataset.hex as HexKey | undefined;
  }
  /**
   * The hex a pointer is in by geometry (#262): of a hex and its neighbours, the one whose middle is nearest. Unlike the
   * element under the pointer, it can't be swayed by a counter's badge or wedge, or by a neighbour's outline drawn
   * over the edge.
   */
  function hexNearest(ev: MouseEvent, hex: HexKey): HexKey {
    let best = hex;
    let bestD = Infinity;
    for (const h of [hex, ...neighbors(hex)]) {
      const r = wrap.querySelector(`polygon.hex[data-hex="${h}"]`)?.getBoundingClientRect();
      if (!r) continue;
      const d = Math.hypot(ev.clientX - (r.left + r.right) / 2, ev.clientY - (r.top + r.bottom) / 2);
      if (d < bestD) { bestD = d; best = h; }
    }
    return best;
  }
  wrap.addEventListener('contextmenu', (ev) => { if ((ev.target as Element).closest('[data-hex]')) ev.preventDefault(); });

  // Click on the map (ignoring the end of a mouse drag; touch screens scroll natively).
  let drag: { x: number; y: number; left: number; top: number; moved: boolean } | null = null;
  wrap.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'mouse' || ev.button !== 0 || rotating) return;
    drag = { x: ev.clientX, y: ev.clientY, left: wrap.scrollLeft, top: wrap.scrollTop, moved: false };
  });
  wrap.addEventListener('pointermove', (ev) => {
    if (!drag || rotating) return;
    const dx = ev.clientX - drag.x;
    const dy = ev.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 6) { drag.moved = true; wrap.classList.add('dragging'); }
    if (drag.moved) { wrap.scrollLeft = drag.left - dx; wrap.scrollTop = drag.top - dy; }
  });
  const endDrag = () => { wrap.classList.remove('dragging'); setTimeout(() => { drag = null; }, 0); };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointerleave', endDrag);
  wrap.addEventListener('click', (ev) => {
    if (swallowClick) { swallowClick = false; return; }
    if (drag?.moved) return;
    let hex = hexOf(ev);
    // #262: deploying, a click takes a placed unit off only on its own hex: a click near the edge of the next hex counts
    // for the hex it is in by geometry, not for a counter or an outline drawn over the edge.
    if (ctx.mode === 'deploy' && hex) hex = hexNearest(ev, hex);
    // Too small to tap (#120): the first tap zooms in around that point, so it can't hit the wrong hex.
    // Any small screen (#178), not only a touch one.
    if (hex && smallScreen() && zoom < MIN_OPEN_ZOOM.touch - 0.01) {
      const r = wrap.getBoundingClientRect();
      // A unit's counter is big enough to hit (#198): a tap on one selects it as well as zooming in.
      const onUnit = (ev.target as Element).closest('.unit') && unitAt(hex);
      setZoom(MIN_OPEN_ZOOM.touch, { x: (ev.clientX - r.left + wrap.scrollLeft) / zoom, y: (ev.clientY - r.top + wrap.scrollTop) / zoom });
      if (onUnit) { onHexClick(hex); return; }
      say('Zoomed in so the hexes are big enough to tap: tap again to choose.');
      return;
    }
    if (hex) {
      // A hex partly off the edge of the map box (#182): bring it into view as well as acting on the tap.
      const cell = (ev.target as Element).closest<SVGGraphicsElement>('[data-hex]')?.getBoundingClientRect();
      const box = wrap.getBoundingClientRect();
      // Only when its middle is off the box (#198): nudging the map for a hex that is mostly in view felt like the map moving by itself.
      const mid = cell && { x: (cell.left + cell.right) / 2, y: (cell.top + cell.bottom) / 2 };
      if (cell && mid && (mid.x < box.left || mid.x > box.right || mid.y < box.top || mid.y > box.bottom)) {
        const dx = cell.left < box.left ? cell.left - box.left - 8 : cell.right > box.right ? cell.right - box.right + 8 : 0;
        const dy = cell.top < box.top ? cell.top - box.top - 8 : cell.bottom > box.bottom ? cell.bottom - box.bottom + 8 : 0;
        if (dx || dy) wrap.scrollBy({ left: dx, top: dy, behavior: 'smooth' });
      }
      onHexClick(hex);
    }
  });

  // The focus picker (#145): frame another player's units, the objectives or the whole battle, gliding there.
  // #281: with no Fit map button, picking the entry already chosen must frame it again: the choice is cleared as the
  // list opens (so any pick is a change) and put back if nothing is picked.
  const focusPick = app.querySelector<HTMLSelectElement>('[data-focus]');
  focusPick?.addEventListener('pointerdown', () => { if (focusPick.value) focusPick.value = ''; });
  focusPick?.addEventListener('blur', () => { if (!focusPick.value) focusPick.value = focusOn; });
  focusPick?.addEventListener('keydown', () => { if (!focusPick.value) focusPick.value = focusOn; });
  focusPick?.addEventListener('change', (ev) => {
    focusOn = (ev.target as HTMLSelectElement).value;
    lastFocus.set(ctx.gameName, focusOn);
    say('');
    zoomToFit();
  });
  // Everyone's hand (#199), from the events line.
  document.getElementById('banner')?.addEventListener('click', (ev) => {
    if ((ev.target as Element).closest('[data-hands]')) openHands();
    // The cards in force in full (playtest 12), when the line names them briefly.
    if ((ev.target as Element).closest('[data-in-force]')) {
      const played = ctx.played ? `<p><b>Your card:</b> ${esc(cardName(ctx.played.card, view.era))}${(ctx.played.card !== 'last' || ctx.played.discard) && cardNote(ctx.played) ? ` (${esc(cardNote(ctx.played))})` : ''}</p>` : '';
      openDialog('Cards in force', `${played}<div class="in-force-list">${eventsInForce().replace('<b>In force:</b> ', '')}</div><div class="row dlg-buttons"><button class="secondary" data-dialog-close>Close</button></div>`);
    }
  });
  app.querySelector('.maptools')!.addEventListener('click', (ev) => {
    if ((ev.target as Element).closest('[data-reports]')) return openReports();
    if ((ev.target as Element).closest('[data-undo]')) return undo();
    if ((ev.target as Element).closest('[data-redo]')) return redo();
    if ((ev.target as Element).closest('[data-face-enemy]')) return faceEnemy();
    if ((ev.target as Element).closest('[data-hold]')) return toggleHold();
    // #220: the key to the map, in reach on a phone, where the one under the map is off the screen.
    if ((ev.target as Element).closest('[data-legend]')) {
      openDialog('Key to the map', `<div class="legend in-dialog">${app.querySelector('.legend')?.innerHTML ?? ''}</div>${armyTables()}<div class="row dlg-buttons"><button class="secondary" data-dialog-close>Close</button></div>`);
      return;
    }
    const ra = (ev.target as Element).closest<HTMLButtonElement>('[data-reach-all]');
    if (ra) { reachAllOn = !reachAllOn; ra.setAttribute('aria-pressed', String(reachAllOn)); ra.textContent = `Reach: ${reachAllOn ? 'on' : 'off'}`; say(reachAllOn ? 'Outlined: every hex one of your units could move to this turn. Rivers, hills and enemies shape it.' : ''); return render(); }
    const tt = (ev.target as Element).closest<HTMLButtonElement>('[data-threats], [data-threats-off]');
    if (tt) {
      // #237: off, then every enemy, then each enemy player in turn, then off again. #263: ✕ beside it turns them off at
      // once, and the button's title says what the next press shows.
      const foes = threatFoes();
      if (tt.matches('[data-threats-off]')) { threatsOn = false; threatsFrom = null; }
      else if (!threatsOn) { threatsOn = true; threatsFrom = null; }
      else if (threatsFrom === null && foes.length > 1) threatsFrom = foes[0];
      else if (threatsFrom !== null && foes.indexOf(threatsFrom) < foes.length - 1) threatsFrom = foes[foes.indexOf(threatsFrom) + 1];
      else { threatsOn = false; threatsFrom = null; }
      const btn = app.querySelector<HTMLButtonElement>('[data-threats]')!;
      btn.setAttribute('aria-pressed', String(threatsOn)); btn.textContent = `⚠ Threats: ${threatLabel()}`; btn.title = threatTitle();
      const off = app.querySelector<HTMLButtonElement>('[data-threats-off]');
      if (off) off.hidden = !threatsOn;
      const then = btn.title.replace(/^[^.]*\. /, '');
      say(!threatsOn ? '' : threatsFrom ? `Outlined: where ${player(threatsFrom)?.name ?? 'that player'}'s units alone could strike before your next turn. ${then}` : `Outlined: where enemy units could strike before your next turn, dotted for one, dashed for two, solid for three or more. Rest on (or press and hold) a hex for which units and how hard. ${then}`);
      return render();
    }
    if ((ev.target as Element).closest('[data-clear]')) return clearOrders();
    if ((ev.target as Element).closest('[data-concede]')) return askConcede();
    const more = (ev.target as Element).closest<HTMLElement>('[data-more]');
    if (more) { const open = more.getAttribute('aria-expanded') !== 'true'; more.setAttribute('aria-expanded', String(open)); app.querySelector('.maptools')!.classList.toggle('show-extra', open); return; } // #207
    const turnBtn = (ev.target as Element).closest<HTMLElement>('[data-turn]');
    if (turnBtn) return turnSelected(turnBtn.dataset.turn === 'right' ? 1 : -1);
    // #241: a plain way to deselect, on a phone as on a desktop.
    if ((ev.target as Element).closest('[data-deselect]')) { // #258: ✕ only puts the unit down; say its orders stay
      const was = ownUnit(selected);
      selected = pinned = hovered = null;
      say(was && hasOrders(was.id) ? `${was.name} put down: its orders stay. To clear them, Undo, or select it and click its starting hex (it stays there).` : '');
      return render();
    }
    const cb = (ev.target as Element).closest<HTMLButtonElement>('[data-coach]');
    if (cb) {
      coachOn = !coachOn;
      try { localStorage.setItem(COACH_KEY, coachOn ? 'on' : 'off'); } catch { /* not remembered */ }
      cb.setAttribute('aria-pressed', String(coachOn));
      cb.textContent = `Coach: ${coachOn ? 'on' : 'off'}`;
      // #172: say what the coach is, either way.
      say(coachOn ? 'Coach on: a tip when a move or attack could go better (being ganged up on, a flank to hit, a friend to support), at most once a turn for each.'
        : 'Coach off: no more tips when a move or attack could go better. Press Coach to turn them back on.');
      return;
    }
    const cycle = (ev.target as Element).closest<HTMLElement>('[data-cycle]')?.dataset.cycle;
    if (cycle) {
      const mine = myUnits();
      if (!mine.length) return;
      const at = mine.findIndex((u) => u.id === selected);
      return focusUnit(mine[(at + Number(cycle) + mine.length) % mine.length].id);
    }
  });

  const onPanelClick = (ev: Event) => {
    const target = ev.target as Element;
    const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
    if (action === 'end-turn') return void endTurn();
    if (action === 'play-card') return openHands();
    if (target.closest('[data-howto]')) return openHowToWin();
    if (target.closest('[data-result]')) return openResult();
    if (action === 'auto-deploy' && !busy) return autoDeploy();
    if (action === 'army') {
      army = ctx.deploy!.armies.find((a) => a.id === target.closest<HTMLElement>('[data-army]')!.dataset.army) ?? null;
      placements = [];
      placing = null;
      render();
      // #271: the map was hidden while choosing: frame the starting zone now it shows, from the top of the page.
      window.scrollTo(0, 0);
      openingView();
      // #263: on a phone held sideways, the unit buttons and the map then fill the screen together.
      if (shortScreen()) window.scrollBy(0, app.querySelector('.mapcol')?.getBoundingClientRect().top ?? 0);
      return;
    }
    if (action === 'army-change') {
      const change = () => { army = null; placements = []; placing = null; selected = null; render(); window.scrollTo(0, 0); };
      if (!placements.length) return change();
      // Placed units would be lost (#86): ask first.
      const dlg = openDialog('Change army?', `<p>The ${plural(placements.length, 'unit')} you've placed will be removed, and you'll choose an army again.</p>
        <div class="row dlg-buttons"><button data-change>Change army</button><button class="secondary" data-dialog-close>Keep my units</button></div>`);
      dlg.querySelector('[data-change]')!.addEventListener('click', () => { dlg.close(); change(); });
      return;
    }
    if (action === 'place') {
      const chip = target.closest<HTMLElement>('[data-type]')!;
      const type = chip.dataset.type!;
      if (chip.getAttribute('aria-disabled') === 'true') { // #272: too dear for the points left: say so, and show what it is
        say(`Not enough points left for ${view.datasheets[type]?.name ?? 'that unit'}: take a unit off to make room.`);
        if (touch) showChipInfo(chip);
        return;
      }
      placing = type; // clicking the active button keeps it active (#138)
      return render();
    }
    if (action === 'finish-deploy' && army && placements.length && !busy) {
      // The page opens the review-and-send page (#44, #283); going back from it comes straight back here.
      const pts = spent();
      const counts = Object.entries(army.units).map(([type, u]) => [u.name, placements.filter((pl) => pl.type === type).length] as const).filter(([, n]) => n);
      return void ctx.deploy!.onFinish({ army: army.id, units: placements },
        `<p>You deploy the <b>${esc(army.name)}</b>: ${plural(placements.length, 'unit')}, ${pts} of ${ctx.deploy!.pointLimit} points (${counts.map(([n, k]) => `${esc(n)} ×${k}`).join(', ')}).</p>`);
    }
  };
  side.addEventListener('click', onPanelClick);
  placebar.addEventListener('click', onPanelClick);
  // #272: hovering over a Place button shows what the unit is; on a touch screen, tapping it does (see renderPlacebar's caller).
  placebar.addEventListener('pointerover', (ev) => { if (ev.pointerType === 'mouse') showChipInfo((ev.target as Element).closest<HTMLElement>('.chip[data-type]')); });
  placebar.addEventListener('pointerout', (ev) => { if (ev.pointerType === 'mouse' && !(ev.relatedTarget as Element | null)?.closest?.('.chip[data-type]')) showChipInfo(null); });
  placebar.addEventListener('focusin', (ev) => showChipInfo((ev.target as Element).closest<HTMLElement>('.chip[data-type]')));
  placebar.addEventListener('focusout', () => showChipInfo(null));
  if (!chipInfo.dataset.wired) { // once for the page, not once per screen
    chipInfo.dataset.wired = '1';
    document.addEventListener('pointerdown', (ev) => { if (!(ev.target as Element).closest?.('.placebar, .chip-info')) chipInfo.hidden = true; });
  }
  gamebar.addEventListener('click', onPanelClick);
  side.addEventListener('change', (ev) => {
    const input = ev.target as HTMLInputElement;
    if (input.dataset.action === 'replay') { showReplay = input.checked; renderMap(); }
  });
  // Leaving a turn under way (#205): the browser asks before the page goes; a link in the header asks here first.
  const unsent = () => ctx.mode === 'orders' && (dirty || Object.keys(toOrders()).length > 0 || ctx.playedIndex !== undefined);
  window.onbeforeunload = (e) => { if (unsent()) e.preventDefault(); };
  const header = document.querySelector<HTMLElement>('header.top');
  // #247: the map toolbar sticks just below the header, so a scrolled page never puts the header over its buttons.
  if (header && !headerWatched) {
    headerWatched = true;
    new ResizeObserver(() => document.documentElement.style.setProperty('--head-h', `${header.offsetHeight}px`)).observe(header);
  }
  if (header) header.onclick = (ev) => {
    const a = (ev.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (!a || a.target === '_blank' || !unsent()) return;
    ev.preventDefault();
    const dlg = openDialog('Leave this turn?', `<p>Your orders for this turn aren't sent yet. If you leave now, they are lost: you'd start the turn again from the link.</p>
      <div class="row dlg-buttons"><button data-leave>Leave</button><button class="secondary" data-dialog-close>Stay</button></div>`);
    dlg.querySelector('[data-leave]')!.addEventListener('click', () => { dirty = false; window.onbeforeunload = null; dlg.close(); location.href = a.href; });
  };
  // A click off the map (#98) puts the selected unit down: anywhere that isn't the map, a control or a panel.
  // One handler per board, replacing the last one (the page element outlives each board).
  app.onclick = (ev) => {
    if (!selected || ctx.mode !== 'orders') return;
    // The path as the click started: a click on the map redraws it, so the target may no longer be inside it.
    // A tap that just misses the map (its frame, the bars above it, #156) doesn't count as off the map.
    const on = ev.composedPath().some((el) => el instanceof Element && el.matches('.mapwrap, .mapframe, .maptools, .gamebar, .placebar, button, a, input, select, textarea, label, details, summary, dialog, .side, .infobox'));
    if (on) return;
    selected = pinned = null;
    render();
  };
  // Escape (#74) puts the selected unit down, unless a dialog is open (Escape closes that instead).
  document.onkeydown = (ev) => {
    if (ev.key !== 'Escape' || document.querySelector('dialog[open]') || document.body.classList.contains('sending') || !selected) return; // #283: not under the send page
    const u = ownUnit(selected);
    selected = pinned = null;
    render();
    // #165: putting a unit down never quietly changes its orders; say so.
    if (u && canOrder()) say(`${u.name} put down. ${orders[u.id]?.path?.length || orders[u.id]?.target ? 'Its orders stand' : 'It has no orders yet'}.`);
  };


  /**
   * Never drop an attack without a word (#195): a unit with an attack order whose attack the preview no longer
   * makes, since the last change to the orders, is named in the message line, with the reason.
   */
  let attacking = new Set<UnitId>();
  function lostAttacks(): void {
    if (!pv) return;
    const now = new Set(pvAttacks().filter((e) => !e.free).map((e) => e.attacker));
    const lost = myUnits().filter((u) => attacking.has(u.id) && !now.has(u.id) && orders[u.id]?.target);
    attacking = now;
    if (!lost.length) return;
    const why = (u: OwnUnit) => {
      const t = orders[u.id]!.target!;
      const name = unitDesc(t, others().find((e) => e.id === t)?.owner ?? '', undefined);
      if (pv!.events.some((e) => (e.type === 'destroyed' && e.unit === t) || (e.type === 'morale' && !e.held && e.unit === t))) return `${u.name} won't attack ${name}: your other attacks bring it down first`;
      if (pv!.events.some((e) => e.type === 'pushback' && e.unit === t)) return `${u.name} won't attack ${name}: your other attacks push it back out of reach first`;
      return `${u.name} can no longer attack ${name} from where it will stand: another order took its place or its way`;
    };
    const box = document.getElementById('mapmsg');
    const before = box && !box.hidden ? box.textContent ?? '' : '';
    say(`${before ? `${before} ` : ''}⚠ ${lost.map(why).join('. ')}. Undo puts it back.`, true);
  }

  let drawn = false; // #263: the first drawing has no place to keep: the bars above the map were still empty
  function render(): void {
    // Nothing here may move the page: remember every scroll position and put it back.
    const winX = window.scrollX;
    const winY = window.scrollY;
    const sideTop = side.scrollTop;
    const scrolls = new Map([...side.querySelectorAll<HTMLElement>('[data-scroll]')].map((el) => [el.dataset.scroll!, el.scrollTop]));
    // #271: choosing an army is a page of its own; the placement map shows once an army is chosen.
    app.querySelector('.game')?.classList.toggle('choosing', ctx.mode === 'deploy' && !army);

    pv = ctx.mode === 'orders' && ctx.preview ? ctx.preview(toOrders()) : null;
    pvFor = pv ? JSON.stringify(toOrders()) : '';
    lostAttacks();
    th = threatsOn ? onlyFrom(threatData()) : null;
    // #213: whatever changes height above the map (banners, the events line, the bar), the map stays where it was on
    // the screen, so a click lands where it was aimed.
    const mapTop = drawn ? document.getElementById('mapwrap')?.getBoundingClientRect().top : undefined;
    document.getElementById('banner')!.innerHTML = renderBanner();
    renderMap();
    side.innerHTML = renderSide();
    placebar.innerHTML = renderPlacebar();
    placebar.hidden = !placebar.innerHTML;
    // #272: on a touch screen, the unit picked to place shows what it is until the next tap elsewhere.
    showChipInfo(touch && placing ? placebar.querySelector<HTMLElement>('.chip.on') : null);
    side.hidden = !side.innerHTML;
    gamebar.innerHTML = renderGameBar();
    side.querySelectorAll<HTMLElement>('[data-scroll]').forEach((el) => { el.scrollTop = scrolls.get(el.dataset.scroll!) ?? 0; });
    side.scrollTop = sideTop;
    if (pinned && !units().some((u) => u.id === pinned)) pinned = null;
    app.querySelectorAll<HTMLButtonElement>('[data-turn], [data-face-enemy]').forEach((b) => { b.disabled = !ownUnit(selected) || !canOrder(); });
    app.querySelectorAll<HTMLButtonElement>('[data-deselect]').forEach((b) => { b.disabled = !ownUnit(selected); });
    const holdBtn = app.querySelector<HTMLButtonElement>('[data-hold]');
    if (holdBtn) { const o = ownUnit(selected) ? orders[selected!] : undefined; holdBtn.hidden = !o?.target || !canOrder(); holdBtn.innerHTML = o?.hold ? 'Then: advance · <b>✓ hold</b>' : 'Then: <b>✓ advance</b> · hold'; /* #254: show which is on */ holdBtn.setAttribute('aria-pressed', String(!!o?.hold)); }
    const undoBtn = app.querySelector<HTMLButtonElement>('[data-undo]');
    if (undoBtn) {
      // Say what it takes back (#218): the unit whose orders it changes.
      const w = undoWhat();
      undoBtn.disabled = !history.length;
      const redoBtn = app.querySelector<HTMLButtonElement>('[data-redo]');
      if (redoBtn) redoBtn.hidden = !redoSteps.length;
      // The label keeps one width (playtest 12: a longer one wrapped the toolbar and moved the map); the unit is named
      // in the title, and in the message once undone (#118).
      undoBtn.textContent = '↶ Undo';
      undoBtn.title = w ? `Undo the last change: ${w}'s orders. Press again for the change before (${plural(history.length, 'step')} in all)` : 'Nothing to undo';
    }
    const clearBtn = app.querySelector<HTMLButtonElement>('[data-clear]');
    if (clearBtn) clearBtn.disabled = !Object.keys(toOrders()).length;
    showInfo();
    if (ctx.mode === 'deploy') {
      // Deploying on a phone (#75): the Place buttons are below the map, so say over it what's being placed.
      const left = (ctx.deploy?.pointLimit ?? 0) - spent();
      // On a phone the hint is in the place bar (#156), not over the map where it hid hexes.
      // A one-off note (a unit placed across a river, #185) comes first, once.
      const note = deployNote; deployNote = '';
      if (note) say(note);
      else say(placing && !smallScreen() ? `Placing ${view.datasheets[placing].name} (${view.datasheets[placing].points} points): ${tapOrClick.toLowerCase()} hexes in your starting zone. ${left} points left.` : '', true);
    }
    // Put the page back where it was, less any shift of the map (#213), so the map stays put on the screen.
    if (window.scrollX !== winX || window.scrollY !== winY) window.scrollTo(winX, winY);
    const mapTopNow = document.getElementById('mapwrap')?.getBoundingClientRect().top;
    if (mapTop !== undefined && mapTopNow !== undefined && Math.abs(mapTopNow - mapTop) > 0.5) window.scrollBy(0, mapTopNow - mapTop);
    screenMapTop = document.getElementById('mapwrap')?.getBoundingClientRect().top ?? null;
    drawn = true;
    ctx.afterRender?.(app);
  }

  const mapTopBefore = ctx.keepView ? screenMapTop : null;
  render();
  // A screen that continues the last one (#213: a card played or changed, Back to orders) keeps the map where it was.
  const mapTopAfter = document.getElementById('mapwrap')?.getBoundingClientRect().top;
  if (mapTopBefore !== null && mapTopAfter !== undefined && Math.abs(mapTopAfter - mapTopBefore) > 0.5) {
    let dy = mapTopAfter - mapTopBefore;
    // #263: but never so far that the events line, with the Your cards button, goes up under the header (starting a
    // turn adds that line above the map): the map moves down instead.
    const line = document.getElementById('banner');
    const headH = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
    const room = line && line.offsetHeight ? line.getBoundingClientRect().top - headH : Infinity;
    if (room >= 0 && dy > room) dy = room;
    window.scrollBy(0, dy);
    screenMapTop = mapTopAfter - dy;
  }
  // #263: a phone held sideways: the controls and the map fill the screen, the bars above them a scroll up away.
  if (shortScreen() && !(ctx.mode === 'deploy' && !army)) { // choosing an army: the armies come first
    const top = app.querySelector('.mapcol')?.getBoundingClientRect().top ?? 0;
    if (Math.abs(top) > 0.5) { window.scrollBy(0, top); screenMapTop = document.getElementById('mapwrap')?.getBoundingClientRect().top ?? null; }
  }
  if (ctx.message) say(ctx.message, true);
  else if (ctx.showResult && view.finished) openResult(); // the battle is over: who won (#78)
  openingView();
  wrap.addEventListener('scroll', () => rememberView(), { passive: true });
  /**
   * Where the map opens (#75): the screen before's view, when this screen continues it (keepView); otherwise
   * fitted to the screen, unless hexes would get too small to tap, and centred on the forces of the player
   * whose turn it is (their starting zone while deploying), or the middle of the map.
   */
  function openingView(): void {
    const mine = myUnits().length ? myUnits() : view.units.filter((u) => u.owner === ctx.current);
    // With the objectives (#200), so a player sees what they are fighting for as the map opens.
    const own = mine.length ? mine.map((u) => u.hex) : ctx.mode === 'deploy' && zone.size ? [...zone] : ctx.focus?.length ? ctx.focus : [middle];
    const focus = [...own, ...view.objectives];
    // The middle of the player's own group (map units): the average position of its hexes (#207: not the objectives).
    const pts = own.map((hx) => px(hx));
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const centre = () => { wrap.scrollLeft = cx * zoom - wrap.clientWidth / 2; wrap.scrollTop = cy * zoom - viewH(wrap) / 2; };
    // The screen before's view (keepView); or, opening a game again, where this player last left it (#170).
    // #282: the turn-start page has no map, so the turn opens where the player left it.
    const kept = ctx.keepView && lastView?.game === ctx.gameName ? lastView
      : (!ctx.keepView || !lastView) && (ctx.me ?? ctx.current) && ctx.round > 0 && !view.finished ? storedView(viewKey()) : null;
    if (kept) {
      setZoom(kept.zoom);
      const d = toDrawn(kept.x, kept.y);
      wrap.scrollLeft = d.x * zoom - wrap.clientWidth / 2;
      wrap.scrollTop = d.y * zoom - viewH(wrap) / 2;
      // The map may be narrower here (deploying has a side panel): if the group has left the view, bring it back.
      const vx = cx * zoom - wrap.scrollLeft;
      const vy = cy * zoom - wrap.scrollTop;
      if (vx < 0 || vy < 0 || vx > wrap.clientWidth || vy > viewH(wrap)) centre();
      rememberView();
      return;
    }
    // Framing the focus (#145): at first the forces of the player whose turn it is, or their starting zone.
    const least = touch || frame.clientWidth < 600 ? MIN_OPEN_ZOOM.touch : MIN_OPEN_ZOOM.mouse;
    const fitOf = (x: ReturnType<typeof boxOf>) => Math.min(wrap.clientWidth / (x.x1 - x.x0), viewH(wrap) / (x.y1 - x.y0));
    let b = boxOf(focusOn === ctx.current || focusOn === ctx.me ? focus : focusHexes());
    // The objectives only when they fit with the player's own forces (#200, #207): otherwise, their forces first.
    if (fitOf(b) < least && (focusOn === ctx.current || focusOn === ctx.me)) b = boxOf(own);
    const fit = fitOf(b);
    setZoom(Math.min(smallScreen() ? 1 : MAX_OPEN_ZOOM, Math.max(least, fit))); // #207: a phone opens no further in than 100%
    wrap.scrollLeft = b.cx * zoom - wrap.clientWidth / 2;
    wrap.scrollTop = b.cy * zoom - viewH(wrap) / 2;
    rememberView();
  }
}
