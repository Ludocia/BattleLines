// Data shapes shared by the rules engine, the server and the browser.

/** A hex is identified by the string "col,row" (odd-r offset coordinates). */
export type HexKey = string;
/** Hexside a unit faces: 0-5 = E, NE, NW, W, SW, SE (see hex.ts). */
export type Facing = 0 | 1 | 2 | 3 | 4 | 5;
export type PlayerId = string;
export type UnitId = string;

export type TerrainType = 'open' | 'light_forest' | 'dense_forest' | 'hills' | 'ruins' | 'village' | 'marsh' | 'water';

export interface Terrain {
  name: string;
  /** Movement points to enter. Ignored when impassable. */
  cost: number;
  impassable?: boolean;
  blocksSight: boolean;
  defense: number;
  color: string;
}

export interface Datasheet {
  name: string;
  /** Cost to deploy, against the game's point limit. */
  points: number;
  /** One or two letters drawn on the unit counter. */
  code: string;
  move: number;
  strength: number;
  /** Base defence in close combat, before cover; against fire it is one less (#73). */
  defence: number;
  /** The largest change in elevation the unit can make in one step (most units 1). */
  climb: number;
  /** Steadiness in a morale check: a badly damaged unit holds while its morale tally beats its losses. */
  morale: number;
  /** Morale added to each friendly unit within RALLY_RANGE hexes that checks morale (0 for most units). */
  rally: number;
  /** Firepower of a ranged attack (0 for units that cannot fire, such as cavalry). */
  fire: number;
  /** How many hexes the unit can fire (0: close combat only). */
  range: number;
}

/**
 * A battlefield. Games use a boundless WorldMap (#145), drawn from the seed at any hex; a GridMap is a
 * finite map with its terrain written out, used by the tests and kept for fixed maps.
 */
export type GameMap = GridMap | WorldMap;

/** The boundless battlefield (#145): no edges; every hex's terrain is worked out from these. */
export interface WorldMap {
  kind: 'world';
  seed: number;
  /** The era's terrain clusters: [type, clusters per 16×12 hexes, hexes per cluster]. */
  clusters: [TerrainType, number, number][];
  /** Terrain set by the setup: starting zones and objectives kept passable, objectives on clear ground (#107). */
  overrides: Record<HexKey, TerrainType>;
}

export interface GridMap {
  kind?: 'grid';
  cols: number;
  rows: number;
  /** Row-major: terrain[row * cols + col]. */
  terrain: TerrainType[];
  /** Row-major, like terrain: each hex's height, 0 and up. */
  elevation: number[];
  /** Road segments, each joining the centres of two adjacent hexes ("a|b", see edgeKey in terrain.ts). */
  roads: string[];
  /** River stretches, each running along the edge between two adjacent hexes ("a|b"). Where a road
   * segment crosses a river edge (the same key in both lists) there is a bridge. */
  rivers: string[];
}

export interface Unit {
  id: UnitId;
  owner: PlayerId;
  type: string;
  name: string;
  hex: HexKey;
  facing: Facing;
  strength: number;
}

export interface GameResult {
  winners: PlayerId[];
  reason: string;
}

export interface GameState {
  /** Era id (see setup.ts): decides the terrain, the armies and their units. */
  era: string;
  /** Map size id (see setup.ts). */
  size: string;
  /** Most points of units each player may deploy. */
  pointLimit: number;
  /** 'deploy': turn 0, players pick an army and place units in turn. 'battle': rounds 1 and up. */
  phase: 'deploy' | 'battle';
  /** The army each player picked (null until they deploy). */
  armies: Record<PlayerId, string | null>;
  /** Game seed, used to generate the map. (There are no dice: combat is decided by a tally of modifiers.) */
  seed: number;
  /** Round number. A round ends when every player has taken a turn. */
  turn: number;
  /** Index into players of the player whose turn it is. */
  current: number;
  turnLimit: number;
  map: GameMap;
  /** Which draw of the map the game uses (#141): the first clear and fair one. Travels in the link as `mt`. */
  mapTry?: number;
  /** Copied into each game so later datasheet changes don't affect running games. */
  datasheets: Record<string, Datasheet>;
  players: { id: PlayerId; side: number }[];
  units: Unit[];
  objectives: HexKey[];
  /** The scenario (see SCENARIOS in setup.ts): how points are scored and how the battle is won (#37). */
  scenario: string;
  /** For each objective, the player whose flag it is (Capture the Flags), or null. */
  objectiveOwners: (PlayerId | null)[];
  /**
   * Hold the Field (#127): for each objective, the player whose flag was planted there last, by a unit ending
   * its move on it (#131), or null if none has been. Scored when the battle ends (#108).
   */
  claims: (PlayerId | null)[];
  scores: Record<PlayerId, number>;
  finished: boolean;
  result: GameResult | null;
  /** Random events (#176), when the game has a deck; left out for a game without events. */
  events?: EventsState;
  /**
   * The order players move in each round (#191), as indices into players: the order they were seated in,
   * until a Hold back card moves a player to the end. Left out while it is the seating order.
   */
  order?: number[];
  /** Players who conceded (#143, #191): a player knocked out keeps their points, but one who conceded can't win. */
  conceded?: PlayerId[];
}

/** Random events (#176): the deck, the players' key commitments and codes, and the cards in force. */
export interface EventsState {
  deck: 'mild' | 'full';
  /** Each player's key commitment (see keys.ts), made when they deploy; '' until then. */
  keys: string[];
  /** The code revealed last, by anyone; a card is drawn from it and the drawing player's own code. */
  last: string;
  /** Cards in force. */
  active: ActiveEvent[];
  /** Whether the player whose turn it is has drawn their card. */
  drawn: boolean;
  /**
   * Each player's hand (#199): the first draw deals three cards, each later draw one while the hand holds
   * fewer than three (#217), and a player may play one card a turn. Hidden (#204): the link holds only where each card was drawn (its
   * round, its place in the draw, and the code it was drawn against); what it is, only its player can work out
   * until they play it.
   */
  hands: HandSlot[][];
  /** Each player's hand root (#204, see keys.ts), made when they deploy: binds every card they can draw. */
  roots?: string[];
  /** Whether the player whose turn it is has played their card (#199). */
  played: boolean;
  /** Players who played Hold back this round (#191): their turn comes at the end of the round, without another card. */
  deferred: number[];
  /** #273: every card played so far, in order (discards aren't seen, so aren't here): out of the deck for later draws. */
  used?: string[];
}

/** A card in a hand (#204): drawn in round `t`, the `i`th of that draw, against the code `r` (16 hex digits). */
export interface HandSlot { t: number; i: number; r: string; /** #273: how many played cards were out of the deck when it was drawn. */ u?: number }

/** What playing a hidden card reveals (#204): which card of the hand, what it is, and the proof that it was drawn. */
export interface CardPlay {
  j: number; card: string; s: string; path: string[];
  /**
   * A discard (#242): the card leaves the hand with no effect, in place of the turn's play. It stays hidden: the link
   * records only which card of the hand went, `{ j, x: 1 }`, with no card, secret or proof.
   */
  x?: 1;
}

export interface ActiveEvent {
  /** The card's id (see CARDS in events.ts). */
  card: string;
  /** The player who drew it: its duration counts their turns. */
  owner: PlayerId;
  /** Turns of the owner's it lasts, counting the one it was drawn in. */
  turns: number;
}

export interface UnitOrder {
  /** Hexes to move through, not including the unit's starting hex. */
  path: HexKey[];
  /** Facing at the end of the move. If omitted, a moving unit faces its last step; a unit that doesn't move keeps its facing. */
  facing?: Facing;
  /** Enemy unit to attack after moving. If omitted (or out of reach), the unit attacks the weakest adjacent enemy. */
  target?: UnitId;
  /** Hold its hex after combat (#235): it doesn't advance into the hex its target leaves. */
  hold?: true;
}
export type PlayerOrders = Record<UnitId, UnitOrder>;

// ---------------------------------------------------------------- events

export interface MoveEvent {
  type: 'move';
  unit: UnitId;
  owner: PlayerId;
  unitType: string;
  path: HexKey[];
  /** Facing when the move ended. */
  facing: Facing;
}
export interface HaltEvent {
  type: 'halt';
  unit: UnitId;
  owner: PlayerId;
  hex: HexKey;
  reason: string;
}
/** A unit changed facing without moving. */
export interface TurnEvent {
  type: 'turn';
  unit: UnitId;
  owner: PlayerId;
  unitType: string;
  hex: HexKey;
  facing: Facing;
}
export interface ClashEvent {
  type: 'clash';
  hex: HexKey;
  units: UnitId[];
}
export interface AttackEvent {
  type: 'attack';
  attacker: UnitId;
  attackerOwner: PlayerId;
  attackerType: string;
  attackerHex: HexKey;
  target: UnitId;
  targetOwner: PlayerId;
  targetType: string;
  targetHex: HexKey;
  /** True for a ranged attack (fire); false for close combat with an adjacent enemy. */
  ranged: boolean;
  /** True for a free attack on a unit leaving the attacker's front hexes (disengaging, #33). */
  free?: boolean;
  /** Which of the target's arcs the attack came from. */
  arc: 'front' | 'flank' | 'rear';
  /** Every modifier that decided the outcome. */
  tally: TallyLine[];
  attack: number;
  defence: number;
  /** attack − defence, never below 0. Each hit removes one strength point. */
  hits: number;
}

/** One line of a combat tally sheet. */
export interface TallyLine {
  side: 'attack' | 'defence';
  label: string;
  value: number;
}
export interface DestroyedEvent {
  type: 'destroyed';
  unit: UnitId;
  owner: PlayerId;
  unitType: string;
  hex: HexKey;
}
/**
 * A morale check: a unit that took hits this turn and is down to half its strength or less.
 * It holds if its morale tally beats its losses; otherwise it disbands and leaves the battle.
 */
export interface MoraleEvent {
  type: 'morale';
  unit: UnitId;
  owner: PlayerId;
  unitType: string;
  hex: HexKey;
  /** Every modifier on the unit's morale. */
  tally: { label: string; value: number }[];
  morale: number;
  /** Strength lost since the battle began. */
  losses: number;
  held: boolean;
}
export interface ScoreEvent {
  type: 'score';
  player: PlayerId;
  points: number;
  /** 'hold': an objective held; 'flag': an enemy flag held; 'kill': an enemy unit destroyed or broken;
   * 'final': an objective held when the battle ended (Decisive Ground), or flagged then (Hold the Field, #108). */
  reason: 'hold' | 'flag' | 'kill' | 'final';
  /** The objective, for 'hold', 'flag' and 'final'. */
  hex?: HexKey;
  /** The enemy unit, for 'kill'. */
  unit?: UnitId;
  unitOwner?: PlayerId;
  unitType?: string;
  /** For 'kill' (#270): the scorer's army's value on the field as the turn began. */
  byArmy?: number;
  /** For 'kill' (#197): the unit credited, the one that did the most to it, and its type. */
  by?: UnitId;
  byType?: string;
}
export interface GameOverEvent extends GameResult {
  type: 'gameover';
}
/** A player picked an army and placed their units (turn 0). */
export interface DeployEvent {
  type: 'deploy';
  player: PlayerId;
  army: string;
  units: number;
  points: number;
}
/** Hold the Field (#127): a unit ended its move on an objective (#131) and planted its side's flag there. */
export interface ClaimEvent {
  type: 'claim';
  unit: UnitId;
  owner: PlayerId;
  unitType: string;
  hex: HexKey;
  /** Whose flag it replaced, if any. */
  from: PlayerId | null;
}
/** A player conceded (#143): their army left the field. */
export interface ConcedeEvent {
  type: 'concede';
  player: PlayerId;
}
export type GameEvent = AdvanceEvent | PushbackEvent | CardEvent | ReinforceEvent | DeployEvent | MoveEvent | HaltEvent | TurnEvent | ClashEvent | AttackEvent | DestroyedEvent | MoraleEvent | ScoreEvent | ClaimEvent | ConcedeEvent | GameOverEvent | DrawEvent | OutEvent | IdleEvent;
/** A turn with no orders (#205), added to the reports by the page: every unit of the player stayed where it was. */
export interface IdleEvent { type: 'idle'; player: PlayerId }

/** After combat (#173): the strongest attacker next to a hex its target left moves into it. */
export interface AdvanceEvent { type: 'advance'; unit: UnitId; owner: PlayerId; unitType: string; from: HexKey; to: HexKey; /** Its facing before it advanced. */ fromFacing: Facing }
/** After combat (#173): a unit that lost more than PUSHBACK_SHARE of its strength in one turn's attacks falls back a hex. */
export interface PushbackEvent { type: 'pushback'; unit: UnitId; owner: PlayerId; unitType: string; from: HexKey; to: HexKey; lost: number; of: number }
/** Cards drawn into a player's hand at the start of their turn (#199). */
export interface DrawEvent { type: 'draw'; player: PlayerId; count: number; round: number }
/** A player's last unit is gone (#190, #191): they are out of the battle, and keep the points they have. */
export interface OutEvent { type: 'out'; player: PlayerId; points: number }
/** An event card played from a player's hand at the start of their turn (#176, #199). */
export interface CardEvent {
  type: 'card'; player: PlayerId; card: string; round: number; note?: string; /** The note says what it did, not why nothing happened. */ effect?: boolean;
  /** A card discarded unseen (#242): `card` is empty, and nothing happens. */
  discard?: true;
}
/** A unit that arrives with a Reinforcements card (#176). */
export interface ReinforceEvent { type: 'reinforce'; unit: UnitId; owner: PlayerId; unitType: string; hex: HexKey }

// ---------------------------------------------------------------- the board as shown to a player

export type VisibleUnit =
  | (Unit & Datasheet & { own: true })
  | { id: UnitId; owner: PlayerId; type: string; name: string; hex: HexKey; facing: Facing; strength: number; code: string; own: false };

export interface PlayerView {
  map: GameMap;
  objectives: HexKey[];
  objectiveOwners: (PlayerId | null)[];
  /** Who holds each objective now (a unit on it with no enemy next to it), or null (#76). */
  objectiveHolders: (PlayerId | null)[];
  /** Whether each objective is contested: a unit stands on it, but an enemy is next to it, so nobody holds it (#76). */
  objectiveContested: boolean[];
  /** Each player's losses so far (#78): units destroyed or disbanded, and their points. */
  losses: Record<PlayerId, { units: number; points: number }>;
  scenario: string;
  datasheets: Record<string, Datasheet>;
  units: VisibleUnit[];
  /** Every unit's numbered name, destroyed units included, so reports can name them (#81). */
  names: Record<UnitId, string>;
  scores: Record<PlayerId, number>;
  turn: number;
  turnLimit: number;
  finished: boolean;
  result: GameResult | null;
  eliminated: PlayerId[];
  /** Players who conceded: out, and can't win (#191). */
  conceded: PlayerId[];
  /** The order players move in this round (#191). */
  order: PlayerId[];
  /** How many event cards each player holds (#199); what they are is hidden (#204). */
  handSizes: Record<PlayerId, number>;
  /** Each unit's move, fire range, defence and morale with the event cards in force (#193), where they differ from its datasheet. */
  modified: Record<UnitId, Pick<Datasheet, 'move' | 'range' | 'defence' | 'morale' | 'fire'>>;
  /** Random events (#176): whether the game has them, the cards in force, and the weather they make; the era, for the cards' names. */
  era: string;
  events: boolean;
  active: ActiveEvent[];
  weather: Weather;
}

/** The weather a card makes (#176), which changes movement: none, rain or fog. */
export type Weather = 'rain' | 'fog' | null;
