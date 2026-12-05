// Random events (#176, #199): each player holds a hand of cards from the era's deck, hidden until played (#204). A
// player draws three on their first battle turn and one on each turn after, and plays one of their hand at any
// point in the turn (#226): it acts on the whole turn, and the hand stays at three when they choose. Every card has a scope (the player's army, or the whole battlefield) and a
// duration (instant, or a number of the player's turns). Once played, a card says exactly what it does, so the
// preview stays exact: the chance is only in the draw, and the draw can't be foreseen or chosen (see keys.ts).
import { ERAS, CENTRE, zoneOf } from './setup.js';
import { checkCode, drawNumber, isCommitment, sha256hex, cardProof, checkProof } from './keys.js';
import { distance, facingToward, hexesWithin, weightedCentre } from './hex.js';
import { terrainAt, terrainTypeAt, townTerrain, RAIN_MARSH_COST } from './terrain.js';
import type { ActiveEvent, CardEvent, CardPlay, HandSlot, Datasheet, EventsState, GameEvent, GameState, HexKey, PlayerId, ReinforceEvent, Weather } from './types.js';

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
/** Reinforcements in last place (#235): the dearest unit of the army up to this many points joins (PLACEHOLDER). */
export const REINFORCE_LAST_POINTS = 30;

export const CARDS: Record<string, EventCard> = {
  fresh: { id: 'fresh', name: 'Fresh orders', names: { ww2: 'Fuel arrives' }, scope: 'army', turns: 1,
    text: 'Your units move 1 hex further this turn.' },
  weary: { id: 'weary', name: 'Weary troops', names: { ww2: 'Fuel shortage' }, scope: 'army', turns: 1,
    text: 'The next player\'s units move 1 hex less on their next turn (at least 1).' },
  aim: { id: 'aim', name: 'Steady aim', scope: 'army', turns: 1,
    text: `Your units that fire have +1 fire and reach 1 hex further this turn. Fire beyond 3 hexes is weaker (−1 a hex), and Fog still caps the range at ${FOG_MAX_RANGE}.` },
  digin: { id: 'digin', name: 'Dig in', scope: 'army', turns: 2,
    text: 'Your units have +1 defence until your next turn ends.' },
  drums: { id: 'drums', name: 'Rousing drums', names: { ww2: 'Good news from home' }, scope: 'army', turns: 2,
    text: 'Your units have +2 morale until your next turn ends.' },
  supply: { id: 'supply', name: 'Supply wagons', names: { ww2: 'Supply trucks' }, scope: 'army', turns: 0,
    text: 'Each of your damaged units regains 1 strength. If none is damaged, your units dig in instead: +1 defence until your next turn ends.' },
  rain: { id: 'rain', name: 'Rain', scope: 'battlefield', turns: 2, weather: 'rain',
    text: `Rivers flood, so no unit can ford one (bridges still cross), and marsh costs ${RAIN_MARSH_COST} more to enter. For everyone, until your next turn ends; it replaces other weather.` },
  fog: { id: 'fog', name: 'Fog', scope: 'battlefield', turns: 2, weather: 'fog',
    text: `No unit can fire further than ${FOG_MAX_RANGE} hexes. It only shortens fire: it hides no one, and enemies can still close in and fire from ${FOG_MAX_RANGE} hexes, or attack in close combat. For everyone, until your next turn ends; it replaces other weather.` },
  reinforce: { id: 'reinforce', name: 'Reinforcements', scope: 'army', turns: 0,
    text: `Two units join you, in the free town nearest the centre of your army (keep your army round a town to have them close): the two cheapest of your army. If you are last in points (a tie counts, unless everyone is level), one is the dearest unit of up to ${REINFORCE_LAST_POINTS} points instead.` },
  // #273: three more kinds, so any one kind is a smaller share of the deck (PLACEHOLDER effects).
  charge: { id: 'charge', name: 'Charge!', names: { ww2: 'Assault' }, scope: 'army', turns: 1,
    text: 'Your units have +1 attack in close combat this turn.' },
  smoke: { id: 'smoke', name: 'Smoke', scope: 'army', turns: 2,
    text: 'Your units have +1 defence against fire until your next turn ends.' },
  marksmen: { id: 'marksmen', name: 'Marksmen', names: { ww2: 'Snipers' }, scope: 'army', turns: 1,
    text: 'Your fire this turn ignores 1 point of the target\'s cover.' },
  last: { id: 'last', name: 'Hold back', scope: 'none', turns: 0,
    text: 'You wait: the others move first, and your turn comes at the end of this round. From now on you move last in every round, until someone else holds back. If you move last already, it has no effect, so the last player may keep it to take last place back.' },
};
/** The decks (#176, #188): how many of each card. The mild deck is the default; the full one has more weather and catch-up. */
export const DECKS: Record<EventsState['deck'], Record<string, number>> = {
  mild: { fresh: 2, weary: 2, aim: 2, digin: 2, drums: 2, supply: 2, rain: 1, fog: 1, reinforce: 2, last: 2, charge: 2, smoke: 2, marksmen: 2 },
  full: { fresh: 2, weary: 1, aim: 2, digin: 1, drums: 1, supply: 2, rain: 2, fog: 1, reinforce: 3, last: 2, charge: 2, smoke: 1, marksmen: 2 }, // #261: one Fog, not two; #273: three more kinds
};
export const DECK_NAMES: Record<'none' | EventsState['deck'], string> = { none: 'No events', mild: 'Mild', full: 'Full' };

export const cardName = (id: string, era: string) => CARDS[id]?.names?.[era] ?? CARDS[id]?.name ?? id;

/** A deck as a list, one entry per card, in a fixed order. */
const deckList = (deck: EventsState['deck']) => Object.entries(DECKS[deck]).flatMap(([id, n]) => Array.from({ length: n }, () => id));

/** The events state a new game starts with. */
export const newEvents = (deck: EventsState['deck'], players: number): EventsState =>
  ({ deck, keys: Array.from({ length: players }, () => ''), roots: Array.from({ length: players }, () => ''), last: '', active: [], drawn: false, hands: Array.from({ length: players }, () => []), played: false, deferred: [] });

/**
 * The first draw deals this many cards (#199); each later turn, one (#226). A player draws and plays one card every
 * battle turn, so they choose from HAND_MAX cards and keep HAND_SIZE between turns.
 */
export const FIRST_DRAW = 3;
export const HAND_MAX = 3;
/** Cards kept after drawing and playing one: HAND_MAX − 1. */
export const HAND_SIZE = HAND_MAX - 1;

/** The weather in force, if any. */
export const weatherOf = (state: { events?: EventsState }): Weather =>
  (state.events?.active.map((a) => CARDS[a.card]?.weather).find(Boolean) ?? null);

/** A unit's datasheet with the cards in force applied (#176, #188): moves, fire ranges, defence and morale. */
export function withEvents(state: GameState, unit: { owner?: PlayerId }, ds: Datasheet): Datasheet {
  const active = state.events?.active;
  if (!active?.length) return ds;
  let { move, range, defence, morale, fire } = ds;
  const mine = (a: ActiveEvent) => a.owner === unit.owner;
  // #261: two of the same card in force at once don't add up; each card's effect counts once.
  const seen = new Set<string>();
  for (const a of active) {
    if (!mine(a) || seen.has(a.card)) continue;
    seen.add(a.card);
    if (a.card === 'fresh') move += 1;
    if (a.card === 'weary') move = Math.max(1, move - 1);
    if (a.card === 'aim' && range > 1) { range += 1; fire += 1; } // #235: +1 fire too
    if (a.card === 'digin') defence += 1;
    if (a.card === 'drums') morale += 2; // #235: +2
  }
  // Fog last: it caps whatever range the unit would otherwise have.
  if (active.some((a) => a.card === 'fog') && range > FOG_MAX_RANGE) range = FOG_MAX_RANGE;
  return move === ds.move && range === ds.range && defence === ds.defence && morale === ds.morale && fire === ds.fire ? ds : { ...ds, move, range, defence, morale, fire };
}

/** Whether the player whose turn it is draws a card before giving orders: every battle turn but a held-back one (#191, #226). */
export const mustDraw = (state: GameState) => !!state.events && state.phase === 'battle' && !state.finished && !state.events.drawn
  && !state.events.deferred.includes(state.current);
/** Whether the player whose turn it is can play a card now: drawn, none played yet, not a held-back turn. */
export const canPlay = (state: GameState) => !!state.events && state.phase === 'battle' && !state.finished && !mustDraw(state)
  && !state.events.played && !state.events.deferred.includes(state.current) && (state.events.hands[state.current]?.length ?? 0) > 0;
/** Whether the player whose turn it is must still play a card before the turn can end (#199, #226): one every turn. */
export const mustPlay = canPlay;
/** The seating order, or the order Hold back cards have made (#191). */
export const turnOrder = (state: GameState) => state.order ?? state.players.map((_, i) => i);
/** Whether a player is still in the battle (#249): everyone but a player who conceded, with units or without. */
export const inBattle = (state: GameState, p: number) => !(state.conceded ?? []).includes(state.players[p].id);
const hasUnits = inBattle;

/** Whether a player is in last place (#176): nobody still in the battle has fewer points, and someone has more. */
export function inLastPlace(state: GameState, player: PlayerId): boolean {
  const live = state.players.filter((_, i) => inBattle(state, i)).map((p) => p.id); // #249: with units or without
  const mine = state.scores[player] ?? 0;
  return live.every((id) => (state.scores[id] ?? 0) >= mine) && live.some((id) => (state.scores[id] ?? 0) > mine);
}

/** The card a hand slot holds (#204), from its secret: only its player knows the secret until they play it. */
export function cardAt(state: GameState, player: number, slot: HandSlot, s: string): string {
  const deck = deckFor(state.events!, slot.u ?? 0);
  return deck[drawNumber(slot.r, s, slot.t, player, slot.i) % deck.length];
}

/**
 * The deck a card is drawn from (#273): the full deck less the cards played (seen by everyone) before it was drawn,
 * the first `used` of them. A card played with every copy already out reshuffles the deck whole, as does emptying it.
 * Discards stay unseen, so they don't leave the deck.
 */
export function deckFor(ev: Pick<EventsState, 'deck' | 'used'>, used: number): string[] {
  const full = deckList(ev.deck);
  let left = [...full];
  for (const card of (ev.used ?? []).slice(0, used)) {
    let i = left.indexOf(card);
    if (i < 0) { left = [...full]; i = left.indexOf(card); }
    if (i >= 0) left.splice(i, 1);
    if (!left.length) left = [...full];
  }
  return left;
}

/** A player's hand as they see it (#204): each card with the proof that plays it, worked out from their secret. */
export function handOf(state: GameState, player: number, secret: string): CardPlay[] {
  return (state.events?.hands[player] ?? []).map((slot, j) => {
    const proof = cardProof(secret, slot.t, slot.i);
    return { j, card: cardAt(state, player, slot, proof.s), ...proof };
  });
}

/**
 * Draw the current player's cards (#176, #199, #204) with the code their browser reveals for this round: three on
 * their first draw, one after that. The link records only where each card was drawn; what it is stays hidden
 * until it is played. Throws if the code isn't the player's (it must fit the commitment they made when they deployed).
 */
export function drawEvent(prev: GameState, code: string): { state: GameState; events: GameEvent[] } {
  if (!mustDraw(prev)) throw new Error('No card to draw now.');
  const state = structuredClone(prev);
  const ev = state.events!;
  const p = state.current;
  const commitment = ev.keys[p];
  if (!isCommitment(commitment) || !checkCode(commitment, state.turn, code)) throw new Error('That key isn\'t this player\'s.');
  // Drawn against the code revealed before, which nobody knew when the player's card secrets were bound (#204).
  const r = sha256hex(ev.last || ev.keys.join('')).slice(0, 16);
  const hand = ev.hands[p];
  const count = hand.length ? 1 : FIRST_DRAW;
  const u = ev.used?.length ?? 0; // #273: the cards played so far are out of the deck for this draw
  for (let i = 0; i < count; i++) hand.push({ t: state.turn, i, r, ...(u ? { u } : {}) });
  ev.last = code;
  ev.drawn = true;
  ev.played = false;
  return { state, events: [{ type: 'draw', player: state.players[p].id, count, round: state.turn }] };
}

/**
 * Play a card from the current player's hand (#199, #204): they reveal which card it is, with the proof that it was
 * drawn there. What it does happens now, or lasts its turns. Hold back (#191) ends the player's part of the round for
 * now: the next player moves, and their turn comes at the end.
 */
export function playEvent(prev: GameState, play: CardPlay): { state: GameState; events: GameEvent[] } {
  if (!canPlay(prev)) throw new Error('No card to play now.');
  const state = structuredClone(prev);
  const ev = state.events!;
  const p = state.current;
  const me = state.players[p].id;
  const slot = ev.hands[p][play.j];
  if (play.x) {
    // A discard (#242): the card goes unseen and does nothing, but counts as the turn's card.
    if (!slot) throw new Error('That card isn\'t in this player\'s hand.');
    ev.hands[p].splice(play.j, 1);
    ev.played = true;
    ev.drawn = true;
    const events: GameEvent[] = [{ type: 'card', player: me, card: '', round: state.turn, discard: true } satisfies CardEvent];
    // #249: a discard cashes the card in for the cheapest unit of the army, in the middle of the starting zone.
    const arrived = reinforceAtZone(state, me);
    if (arrived) events.push(arrived);
    return { state, events };
  }
  const root = ev.roots?.[p] ?? '';
  if (!slot || !CARDS[play.card] || !checkProof(root, slot.t, slot.i, play) || cardAt(state, p, slot, play.s) !== play.card) throw new Error('That card isn\'t in this player\'s hand.');
  const card = play.card;
  ev.hands[p].splice(play.j, 1);
  (ev.used ??= []).push(card); // #273: seen by everyone, so out of the deck for later draws
  ev.played = true;
  // The turn's draw is past once a card is played (#223): a hand that was full, now short, draws next turn.
  ev.drawn = true;
  const events: GameEvent[] = [];
  const played: CardEvent = { type: 'card', player: me, card, round: state.turn };
  events.push(played);
  const c = CARDS[card];
  if (c.weather) ev.active = ev.active.filter((a) => !CARDS[a.card]?.weather);
  if (card === 'weary') {
    // #235: on the next player with units still to move, for their next turn: a choice, not a cost.
    const next = nextPlayerAfter(state, p);
    if (next !== null) {
      ev.active.push({ card, owner: state.players[next].id, turns: 1 } satisfies ActiveEvent);
      played.note = `${state.players[next].id}|weary`;
      played.effect = true;
    } else played.note = 'no player moves after you this battle';
  } else if (c.turns > 0) ev.active.push({ card, owner: me, turns: c.turns } satisfies ActiveEvent);
  if (card === 'reinforce') {
    // #249: two units, so the card is worth more than a discard's one.
    const first = reinforce(state, me, true);
    const second = reinforce(state, me, false);
    for (const a of [first, second]) if (a) events.push(a);
    if (!first && !second) played.note = 'no free hex for them';
  }
  if (card === 'supply') {
    // Every damaged unit regains 1 (#235); with none damaged, the army digs in instead (as Dig in).
    const hurt = state.units.filter((u) => u.owner === me && u.strength > 0 && u.strength < state.datasheets[u.type].strength)
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const u of hurt) u.strength += 1;
    if (hurt.length) played.note = hurt.length === 1 ? `${hurt[0].name} regains 1 strength (${hurt[0].strength} of ${state.datasheets[hurt[0].type].strength})` : `${hurt.length} units regain 1 strength each`;
    else {
      ev.active.push({ card: 'digin', owner: me, turns: CARDS.digin.turns } satisfies ActiveEvent);
      played.note = 'no unit is damaged, so the army digs in: +1 defence until your next turn ends, through the other players\' turns in between';
    }
    played.effect = true;
  }
  if (card === 'last') {
    // Move to the end of the order (#191), for good (#259): later rounds keep the new order. If someone still to
    // move this round has units, they go now, and this player's turn waits for the end of the round. A player who
    // moves last already gains nothing: the order stays as it is.
    const order = turnOrder(state);
    const pos = order.indexOf(p);
    const after = [...order.filter((i) => i !== p), p];
    const next = after.slice(pos, -1).find((i) => hasUnits(state, i));
    if (next === undefined) {
      played.note = 'already last: no effect';
    } else {
      state.order = after.every((x, i) => x === i) ? undefined : after;
      ev.deferred.push(p);
      state.current = next;
      ev.drawn = false;
      ev.played = false;
      // In everyone's report (#202): name the player, and the order for this round (#217).
      played.note = `${state.players[p].id}|${after.join(',')}`;
      played.effect = true;
    }
  }
  return { state, events };
}

/** The units of a player's army, cheapest first. */
const armyByCost = (state: GameState, player: PlayerId) =>
  Object.entries(ERAS[state.era]?.armies.find((a) => a.id === state.armies[player])?.units ?? {})
    .sort(([a, x], [b, y]) => x.points - y.points || a.localeCompare(b));

/** A new unit of `type` for `player` at `hex`. */
function addUnit(state: GameState, player: PlayerId, type: string, hex: HexKey): ReinforceEvent {
  const ds = state.datasheets[type];
  const count = state.units.filter((u) => u.owner === player && u.type === type).length;
  const id = `u${state.units.length + 1}`;
  state.units.push({ id, owner: player, type, name: `${ds.name} ${count + 1}`, hex, facing: facingToward(hex, CENTRE), strength: ds.strength });
  return { type: 'reinforce', unit: id, owner: player, unitType: type, hex };
}

/** How far from the army's centre to look for a town for new units (#259, #261). */
export const TOWN_SEARCH = 24;

/**
 * An army's main body (#261): its centre weighted by unit points, the hex nearest the points-weighted average of its
 * living units' positions. Undefined if the player has no units.
 */
export function armyCentre(state: GameState, owner: PlayerId): HexKey | undefined {
  return weightedCentre(state.units.filter((u) => u.owner === owner && u.strength > 0)
    .map((u) => ({ hex: u.hex, weight: Math.max(1, state.datasheets[u.type]?.points ?? 1) })));
}

/** The middle of a player's starting zone: the zone hex with the least total distance to the rest. */
function zoneMiddle(state: GameState, player: PlayerId): HexKey | undefined {
  const zone = zoneOf(state, player);
  return [...zone].sort((a, b) => zone.reduce((n, h) => n + distance(a, h), 0) - zone.reduce((n, h) => n + distance(b, h), 0) || a.localeCompare(b))[0];
}

/**
 * Where new units arrive (#259, #261): the unoccupied town (a village, or ruins in an era with none) nearest the
 * army's main body, its centre weighted by unit points; with no units left, nearest the middle of the starting zone.
 * Ties go to the town nearer that middle, then to the first in reading order. Null if no town is within TOWN_SEARCH;
 * then the caller falls back to the starting zone.
 */
export function arrivalTown(state: GameState, player: PlayerId, taken: Set<HexKey>): HexKey | null {
  const middle = zoneMiddle(state, player);
  const centre = armyCentre(state, player) ?? middle;
  if (!centre) return null;
  const town = townTerrain(state.map);
  const towns = hexesWithin(centre, TOWN_SEARCH).filter((h) => terrainTypeAt(state.map, h) === town && !taken.has(h));
  return towns.sort((a, b) => distance(a, centre) - distance(b, centre) || (middle ? distance(a, middle) - distance(b, middle) : 0) || a.localeCompare(b))[0] ?? null;
}

/** The free hex nearest the middle of a player's starting zone, for a new unit with no town to go to. */
function zoneHex(state: GameState, player: PlayerId, taken: Set<HexKey>): HexKey | undefined {
  const middle = zoneMiddle(state, player);
  return zoneOf(state, player).filter((h) => !taken.has(h) && !terrainAt(state.map, h).impassable)
    .sort((a, b) => (middle ? distance(a, middle) - distance(b, middle) : 0) || a.localeCompare(b))[0];
}

const takenHexes = (state: GameState) => new Set(state.units.filter((u) => u.strength > 0).map((u) => u.hex));

/** A discard's unit (#249): the cheapest of the player's army, in the nearest free town (#259). */
export function reinforceAtZone(state: GameState, player: PlayerId): ReinforceEvent | null {
  const type = armyByCost(state, player)[0]?.[0];
  if (!type) return null;
  const taken = takenHexes(state);
  const hex = arrivalTown(state, player, taken) ?? zoneHex(state, player, taken);
  return hex ? addUnit(state, player, type, hex) : null;
}

/**
 * Reinforcements: a unit of the player's army in the nearest free town (#259). The cheapest, or with `best` for a
 * player in last place, the dearest of up to REINFORCE_LAST_POINTS.
 */
function reinforce(state: GameState, player: PlayerId, best: boolean): ReinforceEvent | null {
  // #235: everyone gets the cheapest unit; the player in last place, the dearest up to REINFORCE_LAST_POINTS.
  const byCost = armyByCost(state, player);
  if (!byCost.length) return null;
  const last = best && inLastPlace(state, player);
  const type = (last ? [...byCost].reverse().find(([, u]) => u.points <= REINFORCE_LAST_POINTS) : byCost[0])?.[0] ?? byCost[0]?.[0];
  if (!type) return null;
  const taken = takenHexes(state);
  const hex = arrivalTown(state, player, taken) ?? zoneHex(state, player, taken);
  if (!hex) return null;
  return addUnit(state, player, type, hex);
}

/**
 * The order of the next round (#259): the order Hold back left, kept from round to round, so nobody moves twice in
 * a row (#249): the player who ended a round ends the next one too.
 */
export function nextRoundOrder(state: GameState, _last?: number): number[] {
  return turnOrder(state);
}

/** The next player after `p` this round, or the first of the next, with units and turns still to come. */
export function nextPlayerAfter(state: GameState, p: number): number | null {
  const order = turnOrder(state);
  const rest = order.slice(order.indexOf(p) + 1).filter((i) => hasUnits(state, i));
  if (rest.length) return rest[0];
  if (state.turnLimit && state.turn >= state.turnLimit) return null; // no next round
  const first = nextRoundOrder(state, p).find((i) => i !== p && hasUnits(state, i));
  return first ?? null;
}

/** The end of a player's turn: their cards count down, and the next player has a card to draw. */
export function endOfTurnEvents(state: GameState, player: PlayerId): void {
  const ev = state.events;
  if (!ev) return;
  ev.deferred = ev.deferred.filter((i) => state.players[i].id !== player);
  ev.played = false;
  // A card whose owner is out of the battle (conceded) would never count down: it ends now.
  const live = new Set(state.players.filter((_, i) => inBattle(state, i)).map((p) => p.id));
  ev.active = ev.active.map((a) => (a.owner === player ? { ...a, turns: a.turns - 1 } : a)).filter((a) => a.turns > 0 && live.has(a.owner));
  ev.drawn = false;
}

/** The position as if the player had played no card (#204): for the orders' preview before they choose one. */
export const asIfPlayed = (state: GameState): GameState => (mustPlay(state) ? { ...state, events: { ...state.events!, played: true } } : state);
