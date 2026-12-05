// Game lifecycle without a server: set up → turn 0 (each player deploys) → rounds of turns → game
// over. Every turn produces a new link (see link.ts) that the player sends to the next player.
// Nothing is hidden: every player sees the whole battlefield.
import { createSetupState, resolveDeployment, ERAS, MAP_SIZES, POINT_LIMITS, MIN_PLAYERS, maxPlayers, SCENARIOS, roundOptions, OBJECTIVE_OPTIONS, MAP_TRIES, type Deployment } from './setup.js';
import { resolvePlayerTurn, concede } from './engine.js';
import { drawEvent, playEvent, mustDraw, mustPlay, CARDS } from './events.js';
import { randomBattleName } from './names.js';
import { decodeFragment, encodeFragment, LinkError, LINK_VERSION, sha256, toB64u } from './link.js';
import type { CardPlay, Facing, GameEvent, GameResult, GameState, HexKey, PlayerOrders } from './types.js';

export const playerId = (index: number) => `p${index}`;
export const playerIndex = (id: string) => Number(id.slice(1));

// ---------------------------------------------------------------- compact state

/** The parts of the game state that change. The map and datasheets are rebuilt from the era, size and seed. */
export interface PackedState {
  /** Phase: 0 deploying, 1 battle. */
  ph: 0 | 1;
  t: number;
  c: number;
  /** Each player's army id ('' until they deploy). */
  a: string[];
  /** Per unit, in the order they were deployed: [type, owner index, column, row, facing, strength]. */
  u: [string, number, number, number, number, number][];
  s: number[];
  f: 0 | 1;
  w: GameResult | null;
  /** Hold the Field (#127): each objective's flag, as a player index, or -1 for none. Left out while there are none. */
  o?: number[];
  /**
   * Random events (#176): the players' key commitments, the code revealed last, the cards in force as
   * [card, owner index, turns left], whether the player to move has drawn, and (#199, #191, #204) each player's hand root and hidden hand
   * (where each card was drawn, as [round, place in the draw, code]),
   * whether the player to move has played a card, and the players held back this round. Left out for a game without events.
   */
  e?: { k: string[]; q: string[]; l: string; a: [string, number, number][]; d: 0 | 1; h: [number, number, string, number?][][]; p: 0 | 1; b: number[]; f?: number; /** #273: the cards played so far. */ u?: string[] };
  /** The turn order (#191), as player indices; left out while it is the seating order. */
  r?: number[];
  /** Players who conceded (#191), as indices; left out while none has. */
  x?: number[];
}

/**
 * One player-turn: orders given (or, on turn 0, the deployment) and what happened. `k`: the event code revealed
 * (#176); `c`: the card played (#199). A turn held back by Hold back (#191) has a card and no orders: the same
 * player's orders come in a later record of the same round.
 */
export interface TurnRecord { t: number; p: number; o?: PlayerOrders; d?: Deployment; x?: 1; k?: string; c?: CardPlay; e: GameEvent[] }

/** Everything in a link. */
export interface GameLink {
  v: number;
  /** Random game id, used to remember things about this game in the browser. */
  id: string;
  name: string;
  era: string;
  size: string;
  points: number;
  /** Map seed. (There are no dice.) */
  seed: number;
  /** Scenario id, number of rounds and, for scenarios that let you choose, number of objectives (#37). */
  sc: string;
  rounds: number;
  obj?: number;
  /** Which draw of the map to use (#141); 0 when left out. */
  mt?: number;
  /** Random events (#176): the deck; left out for none. */
  ev?: 'mild' | 'full';
  /** Player names, in turn order (shuffled when the game was set up). */
  players: string[];
  s: PackedState;
  /** The most recent player-turns (one round's worth), for reports and replay checks. */
  h: TurnRecord[];
}

// A hex travels as its column and row (#145: a boundless map has no index, and coordinates may be negative).
const hexPair = (hex: HexKey): [number, number] => { const [c, r] = hex.split(',').map(Number); return [c, r]; };

export function packState(state: GameState): PackedState {
  return {
    ph: state.phase === 'deploy' ? 0 : 1,
    t: state.turn,
    c: state.current,
    a: state.players.map((p) => state.armies[p.id] ?? ''),
    u: state.units.map((u) => [u.type, playerIndex(u.owner), ...hexPair(u.hex), u.facing, u.strength]),
    s: state.players.map((p) => state.scores[p.id]),
    f: state.finished ? 1 : 0,
    w: state.result,
    ...(state.claims.some(Boolean) ? { o: state.claims.map((c) => (c ? playerIndex(c) : -1)) } : {}),
    ...(state.events ? { e: { k: state.events.keys, q: state.events.roots ?? state.players.map(() => ''), l: state.events.last, a: state.events.active.map((a) => [a.card, playerIndex(a.owner), a.turns] as [string, number, number]), d: state.events.drawn ? 1 : 0,
      h: state.events.hands.map((h) => h.map((x) => (x.u ? [x.t, x.i, x.r, x.u] : [x.t, x.i, x.r]) as [number, number, string, number?])), p: state.events.played ? 1 : 0, b: state.events.deferred,
      ...(state.events.used?.length ? { u: state.events.used } : {}) } } : {}),
    ...(state.order ? { r: state.order } : {}),
    ...(state.conceded?.length ? { x: state.conceded.map(playerIndex) } : {}),
  };
}

type Setup = Pick<GameLink, 'era' | 'size' | 'points' | 'players' | 'seed' | 'sc' | 'rounds' | 'obj' | 'mt' | 'ev'>;

function baseState(g: Setup): GameState {
  if (!ERAS[g.era]) throw new LinkError(`This link uses an era this version doesn't have (${g.era}).`);
  if (!MAP_SIZES[g.size]) throw new LinkError(`This link uses a map size this version doesn't have (${g.size}).`);
  if (!SCENARIOS[g.sc]) throw new LinkError(`This link uses a scenario this version doesn't have (${g.sc}).`);
  if (g.mt !== undefined && !(Number.isInteger(g.mt) && g.mt >= 0 && g.mt < MAP_TRIES)) throw new LinkError('This link names a map this version can\'t draw.');
  return createSetupState(g.era, g.size, g.points, g.players.map((_, i) => ({ id: playerId(i), side: i })), g.seed,
    { scenario: g.sc, rounds: g.rounds, objectives: g.obj, mapTry: g.mt, events: g.ev ?? 'none' });
}

export function unpackState(g: Setup, packed: PackedState): GameState {
  const state = baseState(g);
  state.phase = packed.ph === 0 ? 'deploy' : 'battle';
  state.turn = packed.t;
  state.current = packed.c;
  state.players.forEach((p, i) => {
    state.armies[p.id] = packed.a[i] || null;
    state.scores[p.id] = packed.s[i];
  });
  const counts: Record<string, number> = {};
  state.units = packed.u.map(([type, owner, col, row, facing, strength], i) => {
    const ds = state.datasheets[type];
    if (!ds) throw new LinkError('The link names a unit this era doesn\'t have.');
    if (!Number.isInteger(col) || !Number.isInteger(row)) throw new LinkError('The link puts a unit somewhere that isn\'t a hex.');
    const k = `${owner}:${type}`;
    counts[k] = (counts[k] || 0) + 1;
    return { id: `u${i + 1}`, owner: playerId(owner), type, name: `${ds.name} ${counts[k]}`, hex: `${col},${row}`, facing: facing as Facing, strength };
  });
  state.finished = packed.f === 1;
  state.result = packed.w;
  if (state.events) {
    const e = packed.e;
    if (!e || !Array.isArray(e.k) || e.k.length !== state.players.length || typeof e.l !== 'string' || !Array.isArray(e.a)) throw new LinkError('The link\'s random events are damaged.');
    state.events.keys = e.k.map(String);
    state.events.last = e.l;
    state.events.active = e.a.map(([card, owner, turns]) => {
      if (!CARDS[card] || !(owner >= 0 && owner < state.players.length) || !Number.isInteger(turns)) throw new LinkError('The link names an event card this version doesn\'t have.');
      return { card, owner: playerId(owner), turns };
    });
    state.events.drawn = e.d === 1;
    const n = state.players.length;
    const isPlayer = (i: unknown) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < n;
    const isSlot = (x: unknown) => Array.isArray(x) && Number.isInteger(x[0]) && Number.isInteger(x[1]) && typeof x[2] === 'string';
    if (!Array.isArray(e.h) || e.h.length !== n || !e.h.every((h) => Array.isArray(h) && h.every(isSlot)) || !Array.isArray(e.b) || !e.b.every(isPlayer)
      || !Array.isArray(e.q) || e.q.length !== n) throw new LinkError('The link\'s event cards are damaged.');
    state.events.hands = e.h.map((h) => h.map(([t, i, r, u]) => ({ t, i, r, ...(typeof u === 'number' && u > 0 ? { u } : {}) })));
    state.events.used = Array.isArray(e.u) ? e.u.map(String).filter((c) => c in CARDS) : [];
    state.events.roots = e.q.map(String);
    state.events.played = e.p === 1;
    state.events.deferred = [...e.b];
  }
  if (packed.r) {
    const n = state.players.length;
    if (!Array.isArray(packed.r) || packed.r.length !== n || [...packed.r].sort((a, b) => a - b).some((x, i) => x !== i)) throw new LinkError('The link\'s turn order is damaged.');
    state.order = [...packed.r];
  }
  if (packed.x) state.conceded = packed.x.filter((i) => i >= 0 && i < state.players.length).map(playerId);
  if (packed.o) state.claims = state.objectives.map((_, i) => (packed.o![i] >= 0 && packed.o![i] < state.players.length ? playerId(packed.o![i]) : null));
  return state;
}

export const stateFingerprint = (state: GameState) => sha256(JSON.stringify(packState(state)));

// ---------------------------------------------------------------- links

export interface Game {
  link: GameLink;
  state: GameState;
}

/**
 * A readable label at the start of every link, showing what the link is waiting for, e.g.
 * "Deploy-Alice", "Round3-Bob" or "Final". It is only for people: links are read without it.
 */
export function linkLabel(link: GameLink): string {
  if (link.s.f) return 'Final';
  const name = (link.players[link.s.c] ?? '').normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').slice(0, 20) || `Player${link.s.c + 1}`;
  return link.s.ph === 0 ? `Deploy-${name}` : `Round${link.s.t}-${name}`;
}

/** The link fragment: "<label>/<compressed game>". */
export const encodeGame = async (g: GameLink) => `${linkLabel(g)}/${await encodeFragment(g)}`;

export async function readGame(hashOrUrl: string): Promise<Game> {
  const fragment = hashOrUrl.includes('#') ? hashOrUrl.slice(hashOrUrl.indexOf('#') + 1) : hashOrUrl;
  // Skip the readable label (base64url data never contains "/"). Links without a label still work.
  const link = await decodeFragment<GameLink>(fragment.slice(fragment.lastIndexOf('/') + 1));
  if (link?.v !== LINK_VERSION) throw new LinkError(`This link is from a different version of Battle Lines (v${link?.v ?? '?'}; this page plays v${LINK_VERSION}). ${
    typeof link?.v === 'number' && link.v > LINK_VERSION ? 'Reload the page to get the newest version, then open the link again.'
      : 'The game was started before the rules changed, so it can\'t be continued: start a new game from the home page.'}`);
  return { link, state: unpackState(link, link.s) };
}

export interface NewGame {
  gameName: string;
  era: string;
  size: string;
  points: number;
  /** Player names. The game shuffles them into a random turn order. */
  players: string[];
  /** Scenario id (default Hold the Field), number of rounds (default: the map size's) and objectives. */
  scenario?: string;
  /** Random events (#176): the deck (default mild), or none. */
  events?: 'none' | 'mild' | 'full';
  rounds?: number;
  objectives?: number;
}

/** Random permutation, from the browser's (or Node's) cryptographic random numbers. */
function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function createGame(g: NewGame): Game {
  if (!ERAS[g.era]) throw new LinkError('Choose an era.');
  if (!MAP_SIZES[g.size]) throw new LinkError('Choose a map size.');
  if (!POINT_LIMITS.includes(g.points)) throw new LinkError('Choose a point limit.');
  const scenario = SCENARIOS[g.scenario ?? 'hold'];
  if (!scenario) throw new LinkError('Choose a scenario.');
  const rounds = g.rounds ?? MAP_SIZES[g.size].turnLimit;
  if (!roundOptions(g.size).includes(rounds) && rounds !== MAP_SIZES[g.size].turnLimit) throw new LinkError('Choose the number of rounds.');
  if (g.objectives !== undefined && !OBJECTIVE_OPTIONS.includes(g.objectives)) throw new LinkError('Choose the number of objectives.');
  const names = g.players.map((n, i) => n.trim() || `Player ${i + 1}`);
  const most = maxPlayers(ERAS[g.era]);
  if (names.length < MIN_PLAYERS || names.length > most) throw new LinkError(`A game in this era is for ${MIN_PLAYERS}–${most} players: each needs an army of their own.`);
  const link: GameLink = {
    v: LINK_VERSION,
    id: toB64u(globalThis.crypto.getRandomValues(new Uint8Array(9))),
    name: g.gameName.trim() || randomBattleName(g.era), // #54, #55
    era: g.era,
    size: g.size,
    points: g.points,
    seed: globalThis.crypto.getRandomValues(new Uint32Array(1))[0],
    sc: scenario.id,
    rounds,
    ...(scenario.objectives === 'choose' && g.objectives !== undefined ? { obj: g.objectives } : {}),
    ...((g.events ?? 'mild') !== 'none' ? { ev: (g.events ?? 'mild') as 'mild' | 'full' } : {}),
    players: shuffle(names),
    s: { ph: 0, t: 0, c: 0, a: [], u: [], s: [], f: 0, w: null },
    h: [],
  };
  const state = baseState(link);
  link.mt = state.mapTry ?? 0; // the fair draw found (#141), so opening the link needn't search
  link.s = packState(state);
  return { link, state };
}

export interface EndedTurn extends Game {
  /** What happened during the turn just played. */
  events: GameEvent[];
}

/**
 * The turns kept in the link: back to the oldest of the players' latest turns, so each player's catch-up report and
 * replay check reach back to their own last turn (a round's worth, and more when a turn was held back, #191).
 */
function record(game: Game, entry: TurnRecord): TurnRecord[] {
  const h = [...game.link.h, entry];
  const latest = new Map<number, number>();
  h.forEach((r, i) => latest.set(r.p, i));
  const from = latest.size >= game.link.players.length ? Math.min(...latest.values()) + 1 : 0;
  return h.slice(Math.min(from, h.length - 1));
}

/** Turn 0: the current player's army and unit placements. Throws if they break the rules. */
export function deploy(game: Game, d: Deployment): EndedTurn {
  const before = game.state;
  const { state, events } = resolveDeployment(before, d);
  const h = record(game, { t: before.turn, p: before.current, d, e: events });
  return { link: { ...game.link, s: packState(state), h }, state, events };
}

/**
 * The current player's event card (#176), drawn into their hand with the code their browser reveals (#199):
 * the game as it stands once drawn, for choosing the card to play. The turn is ended from the game before the
 * draw, with the same code.
 */
export function drawCard(game: Game, code: string): EndedTurn {
  const { state, events } = drawEvent(game.state, code);
  return { link: game.link, state, events };
}

/** The game once the player has played a card from their hand (#199, #204), for giving orders (or, after Hold back, to send on). */
export function playCard(game: Game, card: CardPlay): EndedTurn {
  const { state, events } = playEvent(game.state, card);
  return { link: game.link, state, events };
}

/**
 * Resolve the current player's orders and produce the link for the next player. With events, `code` draws their
 * card and `card` is the one they play first (#199). If that card is Hold back (#191) and the player waits, the
 * link goes on with no orders, and their orders come at the end of the round.
 */
export function endTurn(game: Game, orders: PlayerOrders, code?: string, card?: CardPlay): EndedTurn {
  let before = game.state;
  const first: GameEvent[] = [];
  if (mustDraw(before)) {
    if (!code) throw new Error('This turn needs the player\'s key, to draw their event card.');
    const d = drawEvent(before, code);
    before = d.state;
    first.push(...d.events);
  }
  if (mustPlay(before)) { // one card every turn (#199, #226)
    if (!card) throw new Error('Play one of your event cards before you end your turn.');
    const d = playEvent(before, card);
    before = d.state;
    first.push(...d.events);
  }
  const t = game.state.turn;
  const p = game.state.current;
  const keys = { ...(code && game.state.events && mustDraw(game.state) ? { k: code } : {}), ...(card && first.some((e) => e.type === 'card') ? { c: card.x ? ({ j: card.j, x: 1 } as CardPlay) : card } : {}) };
  if (before.current !== p) {
    // Held back (#191): the round goes on, and this player's orders come at its end.
    const h = record(game, { t, p, ...keys, e: first });
    return { link: { ...game.link, s: packState(before), h }, state: before, events: first };
  }
  const { state, events: done } = resolvePlayerTurn(before, orders);
  const events = [...first, ...done];
  const h = record(game, { t, p, o: orders, ...keys, e: events });
  return { link: { ...game.link, s: packState(state), h }, state, events };
}

/** Concede (#143): the current player's army leaves the field; recorded like a turn, so it replays. */
export function concedeTurn(game: Game): EndedTurn {
  const before = game.state;
  const { state, events } = concede(before);
  const h = record(game, { t: before.turn, p: before.current, x: 1, e: events });
  return { link: { ...game.link, s: packState(state), h }, state, events };
}

/** The player-turns since `player` last moved (what they need to catch up on). */
export function turnsSince(link: GameLink, player: number): TurnRecord[] {
  const last = link.h.map((r) => r.p).lastIndexOf(player);
  return link.h.slice(last + 1);
}

export type Verification = 'verified' | 'mismatch' | 'unknown';

/**
 * Check the other players' turns since my last one by replaying them on the position I sent
 * (remembered by my browser). Same position + same orders must give the same position.
 */
export function verifyReplay(link: GameLink, mine: PackedState | null, player?: number): Verification {
  if (!mine) return 'unknown';
  let state = unpackState(link, mine);
  // The turns since the player's own last one (#211): a held-back player has two records in a round, so matching the
  // round and player alone could replay a record from before the position they sent.
  const entries = player === undefined ? link.h : turnsSince(link, player);
  let replayed = 0;
  try {
    for (const entry of entries) {
      if (entry.t !== state.turn || entry.p !== state.current) continue; // from before my last turn
      replayed++;
      if (state.finished) break;
      if (entry.d) state = resolveDeployment(state, entry.d).state;
      else if (entry.x) state = concede(state).state;
      else {
        if (entry.k) state = drawEvent(state, entry.k).state; // the event card, checked against the player's key (#176)
        if (entry.c) state = playEvent(state, entry.c).state; // the card played from the hand (#199)
        if (state.current === entry.p) state = resolvePlayerTurn(state, entry.o ?? {}).state; // unless held back (#191)
      }
    }
  } catch {
    return 'mismatch';
  }
  if (JSON.stringify(packState(state)) === JSON.stringify(link.s)) return 'verified';
  // #245: no turn in the link follows on from the position remembered (it is older than the link's history: the
  // player's last turn was sent without the page's Copy, Email or Share), so there is nothing to check it against.
  return replayed ? 'mismatch' : 'unknown';
}
