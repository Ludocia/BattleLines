// Random events (#176): a card drawn at the start of each player's battle turn, from the era's deck. Every card
// has a scope (the drawing player's army, or the whole battlefield) and a duration (instant, or a number of the
// drawing player's turns). Once drawn, a card says exactly what it does, so the preview stays exact: the chance
// is only in the draw, and the draw can't be foreseen or chosen (see keys.ts).
import { ERAS, MAP_SIZES, CENTRE, startingZone } from './setup.js';
import { checkCode, drawNumber, isCommitment } from './keys.js';
import { distance, facingToward } from './hex.js';
import { terrainAt, RAIN_MARSH_COST } from './terrain.js';
import type { ActiveEvent, CardEvent, Datasheet, EventsState, GameEvent, GameState, PlayerId, ReinforceEvent, Weather } from './types.js';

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

/** How much shorter fire range is in fog. */
export const FOG_RANGE = 2;

export const CARDS: Record<string, EventCard> = {
  calm: { id: 'calm', name: 'Calm', scope: 'none', turns: 0, text: 'Nothing happens.' },
  fresh: { id: 'fresh', name: 'Fresh orders', names: { ww2: 'Fuel arrives' }, scope: 'army', turns: 1,
    text: 'Your units move 1 hex further this turn.' },
  rain: { id: 'rain', name: 'Rain', scope: 'battlefield', turns: 2, weather: 'rain',
    text: `Rivers are in flood: no unit can ford one (bridges still cross). Marsh costs ${RAIN_MARSH_COST} more to enter. Replaces any weather in force.` },
  fog: { id: 'fog', name: 'Fog', scope: 'battlefield', turns: 2, weather: 'fog',
    text: `Every unit's fire range is ${FOG_RANGE} shorter (a unit left with a range of 1 can't fire). Replaces any weather in force.` },
  reinforce: { id: 'reinforce', name: 'Reinforcements', scope: 'army', turns: 0,
    text: 'If you are in last place: the cheapest unit of your army joins you, in your starting zone, on the free hex nearest the centre. Otherwise nothing happens.' },
};
/** The decks (#176): how many of each card. The mild deck is the default; most of it is Calm. */
export const DECKS: Record<EventsState['deck'], Record<string, number>> = {
  mild: { calm: 12, fresh: 1, rain: 1, fog: 1, reinforce: 1 },
  full: { calm: 4, fresh: 1, rain: 1, fog: 1, reinforce: 1 },
};
export const DECK_NAMES: Record<'none' | EventsState['deck'], string> = { none: 'No events', mild: 'Mild', full: 'Full' };

export const cardName = (id: string, era: string) => CARDS[id]?.names?.[era] ?? CARDS[id]?.name ?? id;

/** A deck as a list, one entry per card, in a fixed order. */
const deckList = (deck: EventsState['deck']) => Object.entries(DECKS[deck]).flatMap(([id, n]) => Array.from({ length: n }, () => id));

/** The events state a new game starts with. */
export const newEvents = (deck: EventsState['deck'], players: number): EventsState =>
  ({ deck, keys: Array.from({ length: players }, () => ''), last: '', active: [], drawn: false });

/** The weather in force, if any. */
export const weatherOf = (state: { events?: EventsState }): Weather =>
  (state.events?.active.map((a) => CARDS[a.card]?.weather).find(Boolean) ?? null);

/** A unit's datasheet with the cards in force applied (#176): Fresh orders, Fog. */
export function withEvents(state: GameState, unit: { owner?: PlayerId }, ds: Datasheet): Datasheet {
  const active = state.events?.active;
  if (!active?.length) return ds;
  let { move, range } = ds;
  for (const a of active) {
    if (a.card === 'fresh' && a.owner === unit.owner) move += 1;
    if (a.card === 'fog' && range > 1) range = Math.max(1, range - FOG_RANGE);
  }
  return move === ds.move && range === ds.range ? ds : { ...ds, move, range };
}

/** Whether the player whose turn it is must draw a card before giving orders. */
export const mustDraw = (state: GameState) => !!state.events && state.phase === 'battle' && !state.finished && !state.events.drawn;

/** Whether a player is in last place (#176): nobody still in the battle has fewer points, and someone has more. */
export function inLastPlace(state: GameState, player: PlayerId): boolean {
  const live = state.players.filter((p) => state.units.some((u) => u.owner === p.id && u.strength > 0)).map((p) => p.id);
  const mine = state.scores[player] ?? 0;
  return live.every((id) => (state.scores[id] ?? 0) >= mine) && live.some((id) => (state.scores[id] ?? 0) > mine);
}

/**
 * Draw the current player's card (#176) with the code their browser reveals for this round. Pure: the same
 * state and code always give the same card. Throws if the code isn't the player's (it must fit the commitment
 * they made when they deployed).
 */
export function drawEvent(prev: GameState, code: string): { state: GameState; events: GameEvent[] } {
  if (!mustDraw(prev)) throw new Error('No card to draw now.');
  const state = structuredClone(prev);
  const ev = state.events!;
  const p = state.current;
  const me = state.players[p].id;
  const commitment = ev.keys[p];
  if (!isCommitment(commitment) || !checkCode(commitment, state.turn, code)) throw new Error('That key isn\'t this player\'s.');
  const previous = ev.last || ev.keys.join('');
  const deck = deckList(ev.deck);
  const card = deck[drawNumber(previous, code, state.turn, p) % deck.length];
  ev.last = code;
  ev.drawn = true;
  const events: GameEvent[] = [];
  const drawn: CardEvent = { type: 'card', player: me, card, round: state.turn };
  events.push(drawn);
  const c = CARDS[card];
  if (c.weather) ev.active = ev.active.filter((a) => !CARDS[a.card]?.weather);
  if (c.turns > 0) ev.active.push({ card, owner: me, turns: c.turns } satisfies ActiveEvent);
  if (card === 'reinforce') {
    const arrived = reinforce(state, me);
    if (arrived) events.push(arrived);
    else drawn.note = inLastPlace(state, me) ? 'no free hex in the starting zone' : 'not in last place';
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
  const taken = new Set(state.units.filter((u) => u.strength > 0).map((u) => u.hex));
  const hex = startingZone(MAP_SIZES[state.size], side, state.players.length)
    .filter((h) => !taken.has(h) && !terrainAt(state.map, h).impassable)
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
  // A card whose owner is out of the battle would never count down: it ends now.
  const live = new Set(state.units.filter((u) => u.strength > 0).map((u) => u.owner));
  ev.active = ev.active.map((a) => (a.owner === player ? { ...a, turns: a.turns - 1 } : a)).filter((a) => a.turns > 0 && live.has(a.owner));
  ev.drawn = false;
}
