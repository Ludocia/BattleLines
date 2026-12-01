// Random events (#176, #199): each player holds a hand of cards from the era's deck, open to everyone. At the
// start of each battle turn a player draws a card (three on their first turn) and plays one of their hand before
// giving orders, so they keep two. Every card has a scope (the player's army, or the whole battlefield) and a
// duration (instant, or a number of the player's turns). Once played, a card says exactly what it does, so the
// preview stays exact: the chance is only in the draw, and the draw can't be foreseen or chosen (see keys.ts).
import { ERAS, MAP_SIZES, CENTRE, startingZone } from './setup.js';
import { checkCode, drawNumber, isCommitment } from './keys.js';
import { distance, facingToward, neighbors } from './hex.js';
import { terrainAt, RAIN_MARSH_COST } from './terrain.js';
import type { ActiveEvent, CardEvent, Datasheet, EventsState, GameEvent, GameState, HexKey, PlayerId, ReinforceEvent, Weather } from './types.js';

export interface EventCard {
  id: string;
  /** Its name; some eras call it something else. */
  name: string;
  names?: Record<string, string>;
  scope: 'none' | 'army' | 'battlefield';
  /** Turns of the drawing player's it lasts, counting the one it is drawn in; 0 for an instant card. */
  turns: number;
  /** A weather card: only one is in force at a time, and a new one replaces it. */
  weather?: Weather;
  /** What it does, for the rules and the screen. */
  text: string;
}

/** The longest fire range in fog (#188): longer-ranged units are cut to this; line infantry still fire. */
export const FOG_MAX_RANGE = 2;

/**
 * The cards (#188): no Calm. Every card names something that happens, some small, some large. Effects on units
 * apply through `withEvents` (moves, ranges, defence, morale); weather through the step costs and ranges.
 */
export const CARDS: Record<string, EventCard> = {
  fresh: { id: 'fresh', name: 'Fresh orders', names: { ww2: 'Fuel arrives' }, scope: 'army', turns: 1,
    text: 'Your units move 1 hex further this turn.' },
  weary: { id: 'weary', name: 'Weary troops', names: { ww2: 'Fuel shortage' }, scope: 'army', turns: 1,
    text: 'Your units move 1 hex less this turn (at least 1).' },
  aim: { id: 'aim', name: 'Steady aim', scope: 'army', turns: 1,
    text: 'Your units that fire reach 1 hex further this turn.' },
  digin: { id: 'digin', name: 'Dig in', scope: 'army', turns: 2,
    text: 'Your units have +1 defence for this turn and until the end of your next one.' },
  drums: { id: 'drums', name: 'Rousing drums', names: { ww2: 'Good news from home' }, scope: 'army', turns: 2,
    text: 'Your units have +1 morale for this turn and until the end of your next one.' },
  supply: { id: 'supply', name: 'Supply wagons', names: { ww2: 'Supply trucks' }, scope: 'army', turns: 0,
    text: 'Your most damaged unit regains 1 strength (never above its full strength). If none is damaged, nothing happens.' },
  rain: { id: 'rain', name: 'Rain', scope: 'battlefield', turns: 2, weather: 'rain',
    text: `Rivers are in flood: no unit can ford one (bridges still cross). Marsh costs ${RAIN_MARSH_COST} more to enter. Replaces any weather in force.` },
  fog: { id: 'fog', name: 'Fog', scope: 'battlefield', turns: 2, weather: 'fog',
    text: `No unit can fire further than ${FOG_MAX_RANGE} hexes. Replaces any weather in force.` },
  reinforce: { id: 'reinforce', name: 'Reinforcements', scope: 'army', turns: 0,
    text: 'If you are in last place: the cheapest unit of your army joins you, next to your weakest unit. Otherwise nothing happens.' },
  last: { id: 'last', name: 'Hold back', scope: 'none', turns: 0,
    text: 'You wait: the others move first, and your turn comes at the end of this round. You move last in every round after, until another player plays Hold back.' },
};
/** The decks (#176, #188): how many of each card. The mild deck is the default; the full one has more weather and catch-up. */
export const DECKS: Record<EventsState['deck'], Record<string, number>> = {
  mild: { fresh: 2, weary: 2, aim: 2, digin: 2, drums: 2, supply: 2, rain: 1, fog: 1, reinforce: 2, last: 2 },
  full: { fresh: 2, weary: 1, aim: 2, digin: 1, drums: 1, supply: 2, rain: 2, fog: 2, reinforce: 3, last: 2 },
};
export const DECK_NAMES: Record<'none' | EventsState['deck'], string> = { none: 'No events', mild: 'Mild', full: 'Full' };

export const cardName = (id: string, era: string) => CARDS[id]?.names?.[era] ?? CARDS[id]?.name ?? id;

/** A deck as a list, one entry per card, in a fixed order. */
const deckList = (deck: EventsState['deck']) => Object.entries(DECKS[deck]).flatMap(([id, n]) => Array.from({ length: n }, () => id));

/** The events state a new game starts with. */
export const newEvents = (deck: EventsState['deck'], players: number): EventsState =>
  ({ deck, keys: Array.from({ length: players }, () => ''), last: '', active: [], drawn: false, hands: Array.from({ length: players }, () => []), played: false, deferred: [] });

/** The first draw deals this many cards (#199); each later one, a card. A player keeps HAND_SIZE between turns. */
export const FIRST_DRAW = 3;
export const HAND_SIZE = 2;

/** The weather in force, if any. */
export const weatherOf = (state: { events?: EventsState }): Weather =>
  (state.events?.active.map((a) => CARDS[a.card]?.weather).find(Boolean) ?? null);

/** A unit's datasheet with the cards in force applied (#176, #188): moves, fire ranges, defence and morale. */
export function withEvents(state: GameState, unit: { owner?: PlayerId }, ds: Datasheet): Datasheet {
  const active = state.events?.active;
  if (!active?.length) return ds;
  let { move, range, defence, morale } = ds;
  const mine = (a: ActiveEvent) => a.owner === unit.owner;
  for (const a of active) {
    if (a.card === 'fresh' && mine(a)) move += 1;
    if (a.card === 'weary' && mine(a)) move = Math.max(1, move - 1);
    if (a.card === 'aim' && mine(a) && range > 1) range += 1;
    if (a.card === 'digin' && mine(a)) defence += 1;
    if (a.card === 'drums' && mine(a)) morale += 1;
  }
  // Fog last: it caps whatever range the unit would otherwise have.
  if (active.some((a) => a.card === 'fog') && range > FOG_MAX_RANGE) range = FOG_MAX_RANGE;
  return move === ds.move && range === ds.range && defence === ds.defence && morale === ds.morale ? ds : { ...ds, move, range, defence, morale };
}

/** Whether the player whose turn it is must draw a card before giving orders (not on a held-back turn, #191). */
export const mustDraw = (state: GameState) => !!state.events && state.phase === 'battle' && !state.finished && !state.events.drawn
  && !state.events.deferred.includes(state.current);
/** Whether the player whose turn it is has drawn and must now play a card from their hand (#199). */
export const mustPlay = (state: GameState) => !!state.events && state.phase === 'battle' && !state.finished && state.events.drawn
  && !state.events.played && !state.events.deferred.includes(state.current);
/** The seating order, or the order Hold back cards have made (#191). */
export const turnOrder = (state: GameState) => state.order ?? state.players.map((_, i) => i);
const hasUnits = (state: GameState, p: number) => state.units.some((u) => u.owner === state.players[p].id && u.strength > 0);

/** Whether a player is in last place (#176): nobody still in the battle has fewer points, and someone has more. */
export function inLastPlace(state: GameState, player: PlayerId): boolean {
  const live = state.players.filter((p) => state.units.some((u) => u.owner === p.id && u.strength > 0)).map((p) => p.id);
  const mine = state.scores[player] ?? 0;
  return live.every((id) => (state.scores[id] ?? 0) >= mine) && live.some((id) => (state.scores[id] ?? 0) > mine);
}

/**
 * Draw the current player's card (#176, #199) into their hand, with the code their browser reveals for this
 * round: three cards on their first draw, one after that. Pure: the same state and code always give the same
 * cards. Throws if the code isn't the player's (it must fit the commitment they made when they deployed).
 */
export function drawEvent(prev: GameState, code: string): { state: GameState; events: GameEvent[] } {
  if (!mustDraw(prev)) throw new Error('No card to draw now.');
  const state = structuredClone(prev);
  const ev = state.events!;
  const p = state.current;
  const commitment = ev.keys[p];
  if (!isCommitment(commitment) || !checkCode(commitment, state.turn, code)) throw new Error('That key isn\'t this player\'s.');
  const previous = ev.last || ev.keys.join('');
  const deck = deckList(ev.deck);
  const hand = ev.hands[p];
  const cards = Array.from({ length: hand.length ? 1 : FIRST_DRAW }, (_, i) => deck[drawNumber(previous, code, state.turn, p, i) % deck.length]);
  hand.push(...cards);
  ev.last = code;
  ev.drawn = true;
  ev.played = false;
  return { state, events: [{ type: 'draw', player: state.players[p].id, cards, round: state.turn }] };
}

/**
 * Play a card from the current player's hand (#199): what it does happens now, or lasts its turns. Hold back
 * (#191) ends the player's part of the round for now: the next player moves, and their turn comes at the end.
 */
export function playEvent(prev: GameState, card: string): { state: GameState; events: GameEvent[] } {
  if (!mustPlay(prev)) throw new Error('No card to play now.');
  const state = structuredClone(prev);
  const ev = state.events!;
  const p = state.current;
  const me = state.players[p].id;
  const at = ev.hands[p].indexOf(card);
  if (at < 0) throw new Error('That card isn\'t in this player\'s hand.');
  ev.hands[p].splice(at, 1);
  ev.played = true;
  const events: GameEvent[] = [];
  const played: CardEvent = { type: 'card', player: me, card, round: state.turn };
  events.push(played);
  const c = CARDS[card];
  if (c.weather) ev.active = ev.active.filter((a) => !CARDS[a.card]?.weather);
  if (c.turns > 0) ev.active.push({ card, owner: me, turns: c.turns } satisfies ActiveEvent);
  if (card === 'reinforce') {
    const arrived = reinforce(state, me);
    if (arrived) events.push(arrived);
    else played.note = inLastPlace(state, me) ? 'no free hex for it' : 'not in last place';
  }
  if (card === 'supply') {
    // The unit with the most strength lost (then the lowest id) regains 1 (#188).
    const hurt = state.units.filter((u) => u.owner === me && u.strength > 0 && u.strength < state.datasheets[u.type].strength)
      .sort((a, b) => (state.datasheets[b.type].strength - b.strength) - (state.datasheets[a.type].strength - a.strength) || a.id.localeCompare(b.id))[0];
    if (hurt) { hurt.strength += 1; played.note = `${hurt.name} regains 1 strength (${hurt.strength} of ${state.datasheets[hurt.type].strength})`; played.effect = true; }
    else played.note = 'no unit is damaged';
  }
  if (card === 'last') {
    // Move to the end of the order (#191). If someone still to move this round has units, they go now, and
    // this player's turn waits for the end of the round; otherwise the player moves now, last as it is.
    const order = turnOrder(state);
    const pos = order.indexOf(p);
    const after = [...order.filter((i) => i !== p), p];
    state.order = after.every((x, i) => x === i) ? undefined : after;
    const next = after.slice(pos, -1).find((i) => hasUnits(state, i));
    if (next === undefined) played.note = 'you move last already, so you give orders now';
    else {
      ev.deferred.push(p);
      state.current = next;
      ev.drawn = false;
      ev.played = false;
      played.note = 'your turn comes at the end of the round';
      played.effect = true;
    }
  }
  return { state, events };
}

/** Reinforcements: the cheapest unit of the player's army, on the free zone hex nearest the centre. */
function reinforce(state: GameState, player: PlayerId): ReinforceEvent | null {
  if (!inLastPlace(state, player)) return null;
  const army = ERAS[state.era]?.armies.find((a) => a.id === state.armies[player]);
  if (!army) return null;
  const type = Object.entries(army.units).sort(([a, x], [b, y]) => x.points - y.points || a.localeCompare(b))[0]?.[0];
  if (!type) return null;
  const side = state.players.find((p) => p.id === player)!.side;
  const live = state.units.filter((u) => u.strength > 0);
  const taken = new Set(live.map((u) => u.hex));
  const free = (h: HexKey) => !taken.has(h) && !terrainAt(state.map, h).impassable;
  // Next to the player's weakest unit (#188): least strength, then cheapest, then lowest id; on the free hex
  // fewest enemies are next to, then furthest from the nearest enemy, then nearest the centre.
  const weakest = live.filter((u) => u.owner === player)
    .sort((a, b) => a.strength - b.strength || state.datasheets[a.type].points - state.datasheets[b.type].points || a.id.localeCompare(b.id))[0];
  const enemies = live.filter((u) => u.owner !== player);
  const nextTo = (h: HexKey) => enemies.filter((e) => distance(e.hex, h) === 1).length;
  const nearest = (h: HexKey) => Math.min(Infinity, ...enemies.map((e) => distance(e.hex, h)));
  const hex = (weakest ? neighbors(weakest.hex).filter(free) : [])
    .sort((a, b) => nextTo(a) - nextTo(b) || nearest(b) - nearest(a) || distance(a, CENTRE) - distance(b, CENTRE) || a.localeCompare(b))[0]
    // With no free hex there, the starting zone, as before.
    ?? startingZone(MAP_SIZES[state.size], side, state.players.length).filter(free)
      .sort((a, b) => distance(a, CENTRE) - distance(b, CENTRE) || a.localeCompare(b))[0];
  if (!hex) return null;
  const ds = state.datasheets[type];
  const count = state.units.filter((u) => u.owner === player && u.type === type).length;
  const id = `u${state.units.length + 1}`;
  state.units.push({ id, owner: player, type, name: `${ds.name} ${count + 1}`, hex, facing: facingToward(hex, CENTRE), strength: ds.strength });
  return { type: 'reinforce', unit: id, owner: player, unitType: type, hex };
}

/** The end of a player's turn: their cards count down, and the next player has a card to draw. */
export function endOfTurnEvents(state: GameState, player: PlayerId): void {
  const ev = state.events;
  if (!ev) return;
  ev.deferred = ev.deferred.filter((i) => state.players[i].id !== player);
  ev.played = false;
  // A card whose owner is out of the battle would never count down: it ends now.
  const live = new Set(state.units.filter((u) => u.strength > 0).map((u) => u.owner));
  ev.active = ev.active.map((a) => (a.owner === player ? { ...a, turns: a.turns - 1 } : a)).filter((a) => a.turns > 0 && live.has(a.owner));
  ev.drawn = false;
}
