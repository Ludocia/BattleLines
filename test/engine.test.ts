import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neighbors, distance, line, label, facingToward, arcOf, FACING_NAMES, inBounds, hexesWithin, weightedCentre } from '../src/shared/hex.js';
import { TERRAIN, RAIN_MARSH_COST, edgeKey, terrainAt, terrainTypeAt, townTerrain, elevationAt, onMap, neighboursOn, featuresIn, stepCost, hasBridge, RIVER_CROSSING_COST, ROAD_STEP_COST, CLIMB_COST, RIVER_ATTACK, BRIDGE_ATTACK } from '../src/shared/terrain.js';
import { SCENARIOS, HILL_TARGET, HOLD_FLAG_POINTS, holdFlagPoints, flagStageStarts, objectiveCosts, unfairness, FAIR_TOLERANCE, FORD_STOP_COST, MAP_TRIES, FLAG_POINTS, flagHex, CENTRE, clearObjective, OBJECTIVE_TERRAIN, createSetupState, resolveDeployment, validateDeployment, startingZone, zoneOf, ONE_TURN, ERAS, MAP_SIZES, eraDatasheets } from '../src/shared/setup.js';
import { resolvePlayerTurn, concede, validateOrders, boardView, canSee, combatTally, previewTurn, attackOptions, FIRE_DEFENCE_OFFSET, PUSHBACK_SHARE, killPoints, SUPPORT_MAX, HEIGHT_CAP, MIN_HITS, HIT_DIVISOR, hitsFor, engagedBy, ARC_BONUS, canFireAt, pinnedBy, moraleTally, mustCheckMorale, mainBody, moveReach, moveRoutes, threatsTo, threatHits, threatTogether, STRONG_DEFENCE, SUPPORT_BONUS } from '../src/shared/engine.js';
import { riversOf } from '../src/shared/world.js';
import { sha256hex, commitmentOf, codeFor, checkCode, handRoot } from '../src/shared/keys.js';
import { deckFor, CARDS, drawEvent, playEvent, handOf, mustDraw, mustPlay, canPlay, HAND_MAX, turnOrder, FIRST_DRAW, HAND_SIZE, DECKS, FOG_MAX_RANGE, weatherOf, inLastPlace, REINFORCE_LAST_POINTS, TOWN_SEARCH } from '../src/shared/events.js';
import type { CardPlay, GameEvent, AttackEvent, MoraleEvent, Datasheet, GameState, GridMap, WorldMap, HexKey, PlayerOrders, Unit } from '../src/shared/types.js';

/** Simple unit types for rule tests (the eras' own units are tested separately). */
const TEST_UNITS: Record<string, Datasheet> = {
  infantry: { name: 'Infantry', code: 'I', points: 20, move: 4, strength: 4, defence: 3, climb: 1, morale: 3, rally: 0, fire: 0, range: 0 },
  scout: { name: 'Scout', code: 'S', points: 15, move: 6, strength: 2, defence: 3, climb: 2, morale: 2, rally: 0, fire: 0, range: 0 },
  heavy: { name: 'Heavy', code: 'H', points: 40, move: 3, strength: 6, defence: 3, climb: 1, morale: 4, rally: 1, fire: 0, range: 0 },
  rifle: { name: 'Rifles', code: 'R', points: 20, move: 4, strength: 3, defence: 3, climb: 1, morale: 3, rally: 0, fire: 4, range: 4 },
};
const START = [
  ['1,4', '1,7', '2,5', '0,6'], ['14,4', '14,7', '13,6', '15,5'], ['6,1', '9,1', '7,2', '8,0'], ['6,10', '9,10', '8,9', '7,11'],
];
/** The test units' defence (#73): the old flat close-combat defence, so these tests keep their numbers. */
const BASE_DEFENCE = 3;
const FIRE_DEFENCE = BASE_DEFENCE + FIRE_DEFENCE_OFFSET;
const ROSTER = ['infantry', 'infantry', 'scout', 'heavy'];

/** A battle on a flat, open 16×12 map, each player with four units at fixed hexes. */
/** A state on a finite test map (GridMap), so tests can write its terrain directly. */
type GridState = GameState & { map: GridMap };
/** A hex placed relative to the boundless map's centre (0,0), moved to the test map's middle (8,6). */
const fromCentre = (h: HexKey) => { const [c, r] = h.split(',').map(Number); return `${c + 8},${r + 6}`; };

function openState(players = 2, scenario = 'hold'): GridState {
  const made = createSetupState('ww2', 'small', 150, Array.from({ length: players }, (_, i) => ({ id: `p${i}`, side: i })), 42, { scenario });
  const s = made as GridState;
  s.map = { kind: 'grid', cols: 16, rows: 12, terrain: Array(16 * 12).fill('open'), elevation: Array(16 * 12).fill(0), roads: [], rivers: [] };
  // The setup places objectives around the boundless map's centre, 0,0; move them to this map's middle,
  // 8,6 (an even number of rows down, so the hexes keep their shape).
  s.objectives = s.objectives.map(fromCentre);
  s.datasheets = TEST_UNITS;
  s.phase = 'battle';
  s.turn = 1;
  let n = 0;
  s.units = s.players.flatMap((p) => START[p.side].map((hex, i) => ({
    id: `u${++n}`, owner: p.id, type: ROSTER[i], name: `${TEST_UNITS[ROSTER[i]].name} ${i + 1}`, hex, facing: facingToward(hex, '8,6'), strength: TEST_UNITS[ROSTER[i]].strength,
  })));
  return s;
}

const unit = (id: string, owner: string, type: string, hex: HexKey, extra: Partial<Unit> = {}): Unit =>
  ({ id, owner, type, name: id.toUpperCase(), hex, facing: 0, strength: { infantry: 4, scout: 2, heavy: 6, rifle: 3 }[type]!, ...extra });

/** Orders for unit `a` to attack unit `b`, staying put. */
const hit = (a: string, b: string): PlayerOrders => ({ [a]: { path: [], target: b } });

/** Resolve a turn for a given player (whatever the state says). */
function play(s: GameState, player: number, orders: PlayerOrders) {
  return resolvePlayerTurn({ ...s, current: player }, orders);
}

test('hex math', () => {
  assert.equal(neighbors('3,3').length, 6);
  assert.equal(neighbors('0,0', 10, 10).length, 2);
  for (const n of neighbors('4,5')) assert.equal(distance('4,5', n), 1);
  assert.equal(distance('0,0', '5,0'), 5);
  assert.equal(line('0,0', '4,0').length, 5);
  assert.equal(label('3,6'), 'D7');
});

test('validateOrders rejects foreign units, gaps and overlong paths', () => {
  const s = openState();
  const mine = s.units.find((u) => u.owner === 'p0' && u.type === 'heavy')!; // move 3
  const theirs = s.units.find((u) => u.owner === 'p1')!;
  assert.equal(validateOrders(s, 'p0', { [theirs.id]: { path: [neighbors(theirs.hex)[0]] } }).ok, false);
  assert.equal(validateOrders(s, 'p0', { [mine.id]: { path: ['9,9'] } }).ok, false);
  let h = mine.hex; const path: HexKey[] = [];
  for (let i = 0; i < 4; i++) { h = neighbors(h, 16, 12).find((n) => !path.includes(n) && n !== mine.hex)!; path.push(h); }
  assert.equal(validateOrders(s, 'p0', { [mine.id]: { path: path.slice(0, 3) } }).ok, true);
  assert.equal(validateOrders(s, 'p0', { [mine.id]: { path } }).ok, false);
});

test('a player turn: ordered units move, others hold, play passes on', () => {
  const s = openState();
  const u = s.units.find((x) => x.owner === 'p0' && x.type === 'infantry')!;
  const { state, events } = resolvePlayerTurn(s, { [u.id]: { path: ['2,4', '3,4'] } });
  assert.equal(state.units.find((x) => x.id === u.id)!.hex, '3,4');
  assert.ok(events.some((e) => e.type === 'move' && e.unit === u.id));
  assert.equal(state.current, 1, "now it is player 2's turn");
  assert.equal(state.turn, 1, 'same round');
  assert.equal(s.units.find((x) => x.id === u.id)!.hex, u.hex, 'input state is not mutated');
  const next = resolvePlayerTurn(state, {}).state;
  assert.equal(next.current, 0);
  assert.equal(next.turn, 2, 'a new round starts when play returns to player 1');
});

test('orders for another player\'s units are ignored', () => {
  const s = openState();
  const theirs = s.units.find((x) => x.owner === 'p1')!;
  const { state } = resolvePlayerTurn(s, { [theirs.id]: { path: [neighbors(theirs.hex, 16, 12)[0]] } });
  assert.equal(state.units.find((x) => x.id === theirs.id)!.hex, theirs.hex);
});

test('a unit cannot move into an enemy', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '5,5'), unit('b', 'p1', 'infantry', '7,5')];
  const { state, events } = play(s, 0, { a: { path: ['6,5', '7,5'] } });
  assert.equal(state.units.find((u) => u.id === 'a')!.hex, '6,5');
  assert.ok(events.some((e) => e.type === 'halt' && e.unit === 'a'));
});

test('a friendly column can follow its leader', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '3,5'), unit('b', 'p0', 'infantry', '2,5'), unit('z', 'p1', 'infantry', '15,11')];
  const { state } = play(s, 0, { a: { path: ['4,5', '5,5'] }, b: { path: ['3,5', '4,5'] } });
  assert.equal(state.units.find((u) => u.id === 'a')!.hex, '5,5');
  assert.equal(state.units.find((u) => u.id === 'b')!.hex, '4,5');
});

test('friendly units pass through each other, but never end a move in the same hex', () => {
  const s = openState();
  const z = unit('z', 'p1', 'infantry', '15,11');
  // Through a unit that stays put.
  s.units = [unit('a', 'p0', 'infantry', '3,5'), unit('still', 'p0', 'heavy', '4,5'), z];
  let r = play(s, 0, { a: { path: ['4,5', '5,5'] } });
  assert.equal(r.state.units.find((u) => u.id === 'a')!.hex, '5,5');
  assert.ok(!r.events.some((e) => e.type === 'halt'));
  // Crossing routes: a goes east along row 5, b goes north across it at the same moment.
  s.units = [unit('a', 'p0', 'infantry', '2,5'), unit('b', 'p0', 'infantry', '4,6'), z];
  r = play(s, 0, { a: { path: ['3,5', '4,5', '5,5'] }, b: { path: ['4,5', '4,4'] } });
  assert.equal(r.state.units.find((u) => u.id === 'a')!.hex, '5,5');
  assert.equal(r.state.units.find((u) => u.id === 'b')!.hex, '4,4');
  // Ending on a unit that stays put: step back to the last free hex of the route.
  s.units = [unit('a', 'p0', 'infantry', '2,5'), unit('still', 'p0', 'heavy', '4,5'), z];
  r = play(s, 0, { a: { path: ['3,5', '4,5'] } });
  assert.equal(r.state.units.find((u) => u.id === 'a')!.hex, '3,5');
  assert.ok(r.events.some((e) => e.type === 'halt' && e.unit === 'a' && /no room/.test(e.reason)));
  // Two units ending in the same hex: the one that got there first keeps it.
  s.units = [unit('far', 'p0', 'infantry', '1,5'), unit('near', 'p0', 'infantry', '4,6'), z];
  r = play(s, 0, { far: { path: ['2,5', '3,5', '4,5'] }, near: { path: ['4,5'] } });
  assert.equal(r.state.units.find((u) => u.id === 'near')!.hex, '4,5', 'arrived first');
  assert.equal(r.state.units.find((u) => u.id === 'far')!.hex, '3,5', 'stepped back one hex');
  assert.equal(new Set(r.state.units.map((u) => u.hex)).size, r.state.units.length);
  // Enemies still block.
  s.units = [unit('a', 'p0', 'infantry', '2,5'), unit('e', 'p1', 'infantry', '4,5')];
  r = play(s, 0, { a: { path: ['3,5', '4,5', '5,5'] } });
  assert.equal(r.state.units.find((u) => u.id === 'a')!.hex, '3,5');
});

test('engaging: a unit entering an enemy\'s front hexes stops there; its flank or rear does not stop it', () => {
  const s = openState();
  const path = ['3,5', '4,5', '5,5', '5,4'];
  s.units = [unit('a', 'p0', 'scout', '2,5'), unit('b', 'p1', 'heavy', '6,5', { facing: facingToward('6,5', '5,5') })];
  assert.deepEqual(engagedBy(s, 'p0', '5,5').map((u) => u.id), ['b']);
  const r = play(s, 0, { a: { path } });
  assert.equal(r.state.units.find((u) => u.id === 'a')!.hex, '5,5');
  assert.ok(r.events.some((e) => e.type === 'halt' && e.reason === 'engaged by B'));
  // Facing away, b's rear is no barrier: a goes on past it (and draws no free attack leaving its rear).
  s.units[1].facing = facingToward('6,5', '7,5');
  assert.deepEqual(engagedBy(s, 'p0', '5,5'), []);
  const past = play(s, 0, { a: { path } });
  assert.equal(past.state.units.find((u) => u.id === 'a')!.hex, '5,4');
  assert.equal(past.events.some((e) => e.type === 'attack'), false);
});

test('disengaging: leaving an enemy\'s front hexes draws a free attack first', () => {
  const s = openState();
  // a is already worn (4 of 6), so the free attack's 2 hits leave it at half strength and it checks morale.
  s.units = [unit('a', 'p0', 'heavy', '5,5', { facing: facingToward('5,5', '6,5'), strength: 4 }), unit('b', 'p1', 'heavy', '6,5', { facing: facingToward('6,5', '5,5') })];
  const r = play(s, 0, { a: { path: ['4,5'] } });
  const free = r.events.find((e): e is AttackEvent => e.type === 'attack')!;
  assert.deepEqual([free.attacker, free.target, free.free, free.ranged, free.targetHex], ['b', 'a', true, false, '5,5']);
  assert.equal(free.hits, 2, '6 against 3, front to front: (6 − 3) ÷ 2, rounded up (#72)');
  const a = r.state.units.find((u) => u.id === 'a')!;
  assert.equal(a.hex, '4,5', 'hit, then on its way (where its morale check then breaks it: 2 left of 6)');
  assert.ok(r.events.some((e) => e.type === 'morale' && e.unit === 'a'), 'free-attack hits count for morale');
  assert.deepEqual(previewTurn(s, { a: { path: ['4,5'] } }).events, r.events, 'the preview shows it');
  // A free attack that destroys the unit stops it where it is.
  s.units[0] = { ...s.units[0], type: 'scout', strength: 2 };
  const gone = play(s, 0, { a: { path: ['4,5'] } });
  assert.equal(gone.state.units.find((u) => u.id === 'a')!.strength, 0);
  assert.ok(gone.events.some((e) => e.type === 'destroyed' && e.unit === 'a'));
  assert.equal(gone.events.some((e) => e.type === 'move'), false);
  assert.equal(gone.events.some((e) => e.type === 'halt'), false, 'reported as destroyed, not as halted (#71)');
  // Holding still draws nothing.
  assert.equal(play(s, 0, {}).events.some((e) => e.type === 'attack'), false);
});

test('only the active player attacks', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '5,5'), unit('b', 'p1', 'heavy', '6,5')];
  assert.equal(play(s, 0, {}).events.some((e) => e.type === 'attack'), false, 'attacks are optional: no orders, no attack');
  assert.equal(play(s, 0, hit('b', 'a')).events.some((e) => e.type === 'attack'), false, 'only your own units take orders');
  const { events } = play(s, 0, hit('a', 'b'));
  const attacks = events.filter((e): e is AttackEvent => e.type === 'attack');
  assert.equal(attacks.length, 1);
  assert.equal(attacks[0].attacker, 'a');
});

test('everyone sees the whole board; only the viewer\'s own units get orders data', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '2,5'), unit('far', 'p1', 'infantry', '14,5'), unit('dead', 'p1', 'scout', '9,9', { strength: 0 })];
  const v = boardView(s, 'p0');
  assert.deepEqual(v.units.map((u) => u.id), ['a', 'far'], 'all living units, however far away');
  const own = v.units.find((u) => u.id === 'a')!;
  assert.ok(own.own && own.move === 4);
  assert.equal(own.own && own.name, 'A', 'unit name is not replaced by the datasheet name');
  assert.ok(boardView(s, null).units.every((u) => !u.own));
  assert.equal(v.names.dead, 'DEAD', 'destroyed units keep their name, so reports can say which one (#81)');
});

test('the board view says who holds each objective, and which are contested (#76)', () => {
  const s = openState(2, 'decisive'); // holding by standing (Hold the Field uses flags, #127)
  s.objectives = ['3,3', '8,8', '12,4'];
  s.units = [unit('a', 'p0', 'infantry', '3,3'), unit('b', 'p0', 'infantry', '8,8'), unit('c', 'p1', 'infantry', '9,8')];
  const v = boardView(s, 'p1');
  assert.deepEqual(v.objectiveHolders, ['p0', null, null], 'held by a unit with no enemy next to it');
  assert.deepEqual(v.objectiveContested, [false, true, false], 'an enemy next to the unit on it: contested; nobody on it: free');
});

test('the board view counts each player\'s losses, for the result (#78)', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '3,3'), unit('b', 'p0', 'scout', '4,3', { strength: 0 }), unit('c', 'p1', 'heavy', '9,8', { strength: 0 }), unit('d', 'p1', 'heavy', '9,9', { strength: 0 })];
  const v = boardView(s, null);
  const pts = (t: string) => s.datasheets[t].points;
  assert.deepEqual(v.losses, { p0: { units: 1, points: pts('scout') }, p1: { units: 2, points: 2 * pts('heavy') } });
});

test('line of sight is blocked by dense forest, not light forest (kept for future rules)', () => {
  const s = openState();
  assert.ok(canSee(s, '2,5', '2,9', 5));
  s.map.terrain[7 * 16 + 1] = 'light_forest';
  s.map.terrain[7 * 16 + 2] = 'light_forest';
  s.map.terrain[7 * 16 + 3] = 'light_forest';
  assert.ok(canSee(s, '2,5', '2,9', 5), 'light forest: still in sight');
  s.map.terrain[7 * 16 + 1] = 'dense_forest';
  s.map.terrain[7 * 16 + 2] = 'dense_forest';
  s.map.terrain[7 * 16 + 3] = 'dense_forest';
  assert.ok(!canSee(s, '2,5', '2,9', 5));
});

test('resolution is deterministic: same state and orders give the same result', () => {
  const s = openState(4);
  const orders = { u1: { path: ['2,4', '3,4'] } };
  assert.deepEqual(resolvePlayerTurn(s, orders), resolvePlayerTurn(s, orders));
});

test('two of your units wanting the same hex: the first in roster order goes, every time', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '3,5'), unit('b', 'p0', 'infantry', '5,5'), unit('z', 'p1', 'infantry', '15,11')];
  for (let i = 0; i < 3; i++) {
    const { state } = play(s, 0, { a: { path: ['4,5'] }, b: { path: ['4,5'] } });
    assert.equal(state.units.find((u) => u.id === 'a')!.hex, '4,5');
    assert.equal(state.units.find((u) => u.id === 'b')!.hex, '5,5');
  }
});

test('game ends after the last player of the final round', () => {
  const s = openState();
  s.turn = s.turnLimit;
  const mid = resolvePlayerTurn(s, {}).state;
  assert.ok(!mid.finished, 'player 2 still gets their last turn');
  const { state, events } = resolvePlayerTurn(mid, {});
  assert.ok(state.finished);
  assert.ok(events.some((e) => e.type === 'gameover'));
});

test('facing: directions and arcs', () => {
  neighbors('5,5').forEach((n, i) => assert.equal(facingToward('5,5', n), i, `toward neighbour ${i}`));
  const arcs = neighbors('5,5').map((n) => arcOf('5,5', 0, n));
  assert.deepEqual(arcs, ['front', 'front', 'flank', 'rear', 'flank', 'front']);
  assert.equal(FACING_NAMES[facingToward('0,5', '9,5')], 'E');
});

test('facing: moving units face their last step unless ordered otherwise', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '3,5', { facing: 3 }), unit('b', 'p0', 'infantry', '3,8'),
    unit('c', 'p0', 'infantry', '3,2'), unit('z', 'p1', 'infantry', '15,11', { facing: 3 })];
  const { state, events } = play(s, 0, {
    a: { path: ['4,5', '5,5'] },          // moves east, no facing given
    b: { path: ['4,8'], facing: 2 },      // moves east, then turns NW
    c: { path: [], facing: 4 },           // turns SW without moving
  });
  const f = (id: string) => state.units.find((u) => u.id === id)!.facing;
  assert.equal(f('a'), 0);
  assert.equal(f('b'), 2);
  assert.equal(f('c'), 4);
  assert.equal(f('z'), 3, 'units without orders keep their facing');
  assert.ok(events.some((e) => e.type === 'turn' && e.unit === 'c'));
  assert.equal(validateOrders(s, 'p0', { a: { path: [], facing: 6 } }).ok, false);
  assert.equal(validateOrders(s, 'p0', { a: { path: [], facing: 1 } }).ok, true);
});

test('facing (#268): a unit moved without a facing takes its best defensive stance where an enemy could attack it', () => {
  const s = openState();
  // a steps back west, away from z: facing its last step would turn its back on z.
  s.units = [unit('a', 'p0', 'infantry', '6,5', { facing: 0 }), unit('z', 'p1', 'heavy', '9,5', { facing: 3 })];
  const back = play(s, 0, { a: { path: ['5,5'] } });
  const a = back.state.units.find((u) => u.id === 'a')!;
  assert.equal(arcOf(a.hex, a.facing, '9,5'), 'front', 'it faces the enemy that could attack it, not the way it went');
  assert.equal(a.facing, facingToward('5,5', '9,5'));
  assert.equal(previewTurn(s, { a: { path: ['5,5'] } }).endFacing.a, a.facing, 'the preview shows it');
  // Moving towards the enemy: the way it moved is as good a stance, so it keeps it.
  const on = play(s, 0, { a: { path: ['7,5'] } }).state.units.find((u) => u.id === 'a')!;
  assert.equal(on.facing, 0);
  // An ordered facing always wins.
  assert.equal(play(s, 0, { a: { path: ['5,5'], facing: 3 } }).state.units.find((u) => u.id === 'a')!.facing, 3);
  // Far from any enemy that could reach it, it faces the way it moved.
  const far = { ...s, units: [s.units[0], unit('z', 'p1', 'heavy', '15,11', { facing: 3 })] };
  assert.equal(play(far, 0, { a: { path: ['5,5'] } }).state.units.find((u) => u.id === 'a')!.facing, 3);
});

test('combat: no dice, hits = attack - defence, every modifier on the tally', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '5,5'), unit('b', 'p1', 'scout', '6,5')]; // a is directly behind b
  const onB = play(s, 0, hit('a', 'b')).events.find((e): e is AttackEvent => e.type === 'attack')!;
  assert.equal(onB.arc, 'rear');
  assert.deepEqual(onB.tally.map((l) => [l.side, l.label, l.value]), [
    ['attack', 'A full strength', 6], ['attack', 'rear attack', 2], ['defence', 'B defence', BASE_DEFENCE]]);
  assert.equal(onB.attack, 8);
  assert.equal(onB.defence, 3);
  assert.equal(onB.hits, 3, '(8 − 3) ÷ 2, rounded up (#72)');
  assert.deepEqual([HIT_DIVISOR, hitsFor(8, 3), hitsFor(7, 3), hitsFor(3, 3), hitsFor(1, 4)], [2, 3, 2, MIN_HITS, MIN_HITS]);
  assert.equal(play(s, 0, hit('a', 'b')).state.units.find((u) => u.id === 'b')!.strength, 0, 'scout destroyed');
  // From b's side: a front attack on the heavy, in the open. 2 - 3 is below 1: the minimum, 1 hit (#126).
  const onA = play(s, 1, hit('b', 'a')).events.find((e): e is AttackEvent => e.type === 'attack')!;
  assert.equal(onA.arc, 'front');
  assert.equal(onA.hits, MIN_HITS);
  assert.equal(MIN_HITS, 1);
  // Cover adds to defence.
  s.map.terrain[5 * 16 + 6] = 'light_forest';
  const inWoods = combatTally(s, s.units[0], '5,5', s.units[1]);
  assert.ok(inWoods.tally.some((l) => l.side === 'defence' && l.label === 'cover (light forest)' && l.value === 1));
  // Dense forest gives more cover.
  s.map.terrain[5 * 16 + 6] = 'dense_forest';
  assert.equal(combatTally(s, s.units[0], '5,5', s.units[1]).defence, BASE_DEFENCE + 2);
  assert.equal(inWoods.hits, 2, '(8 − 4) ÷ 2 (#72)');
});

test('combat (#73): defence comes from the target\'s datasheet, one less against fire', () => {
  const s = openState();
  s.datasheets = { ...s.datasheets, heavy: { ...s.datasheets.heavy, defence: 5 } };
  s.units = [unit('a', 'p0', 'infantry', '5,5'), unit('b', 'p1', 'heavy', '6,5')];
  const close = combatTally(s, s.units[0], '5,5', s.units[1]);
  assert.deepEqual(close.tally.filter((l) => l.side === 'defence').map((l) => [l.label, l.value]), [['B defence', 5]]);
  s.units = [unit('r', 'p0', 'rifle', '3,5', { facing: facingToward('3,5', '6,5') }), unit('b', 'p1', 'heavy', '6,5')];
  const shot = combatTally(s, s.units[0], '3,5', s.units[1]);
  assert.deepEqual(shot.tally.filter((l) => l.side === 'defence').map((l) => [l.label, l.value]), [['B defence against fire', 5 + FIRE_DEFENCE_OFFSET]]);
});

test('combat (#73): each other unit attacking the same target adds 1, up to SUPPORT_MAX', () => {
  const s = openState();
  // Three infantry around one heavy enemy; all attack it.
  s.units = [unit('t', 'p1', 'heavy', '6,5'), unit('a', 'p0', 'infantry', '5,5'), unit('b', 'p0', 'infantry', '7,5'), unit('c', 'p0', 'infantry', '6,4'), unit('d', 'p0', 'infantry', '7,4')];
  const all = { a: { path: [], target: 't' }, b: { path: [], target: 't' }, c: { path: [], target: 't' }, d: { path: [], target: 't' } };
  const attacks = play(s, 0, all).events.filter((e): e is AttackEvent => e.type === 'attack');
  assert.equal(attacks.length, 4);
  for (const e of attacks) {
    const support = e.tally.find((l) => l.label.startsWith('support'));
    assert.deepEqual([support?.label, support?.value], ['support (3 other units attacking it)', SUPPORT_MAX], 'capped');
  }
  // Alone: no support line.
  const one = play(s, 0, { a: { path: [], target: 't' } }).events.find((e): e is AttackEvent => e.type === 'attack')!;
  assert.equal(one.tally.some((l) => l.label.startsWith('support')), false);
  // Two: +1 each.
  const two = play(s, 0, { a: { path: [], target: 't' }, b: { path: [], target: 't' } }).events.filter((e): e is AttackEvent => e.type === 'attack');
  assert.deepEqual(two.map((e) => e.tally.find((l) => l.label.startsWith('support'))?.value), [1, 1]);
  // The attack options show the support a unit would get by joining.
  assert.equal(attackOptions(s, 'a', '5,5', undefined, { t: 2 })[0].tally.find((l) => l.label.startsWith('support'))?.value, 2);
});

test('combat (#73): a damaged unit\'s close-combat attack falls by half the strength it has lost', () => {
  const s = openState();
  const at = (strength: number) => {
    s.units = [unit('a', 'p0', 'heavy', '5,5', { strength }), unit('b', 'p1', 'infantry', '6,5', { facing: facingToward('6,5', '5,5') })];
    return combatTally(s, s.units[0], '5,5', s.units[1]);
  };
  assert.equal(at(6).attack, 6, 'full strength');
  assert.equal(at(5).attack, 6, 'lost 1: rounds down to nothing');
  assert.deepEqual(at(2).tally.filter((l) => l.side === 'attack').map((l) => [l.label, l.value]), [['A full strength', 6], ['worn down (lost 4 strength)', -2]]);
  assert.equal(at(2).attack, 4, 'was 2 when attack equalled strength');
});

test('combat (#106): losses weaken fire the same way', () => {
  const s = openState();
  const shot = (strength: number) => {
    s.units = [unit('r', 'p0', 'rifle', '4,5', { facing: facingToward('4,5', '6,5'), strength }), unit('b', 'p1', 'infantry', '6,5')];
    return combatTally(s, s.units[0], '4,5', s.units[1]);
  };
  const fresh = shot(3);
  assert.equal(fresh.tally.some((l) => l.label.startsWith('worn down')), false);
  assert.deepEqual(shot(1).tally.find((l) => l.label.startsWith('worn down'))?.value, -1, 'lost 2: −1');
  assert.equal(shot(1).attack, fresh.attack - 1);
});

test('combat (#105): the height modifier counts at most HEIGHT_CAP levels either way', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '5,5'), unit('b', 'p1', 'infantry', '6,5')];
  const at = (diff: number) => {
    s.map.elevation = s.map.elevation.map(() => 0);
    s.map.elevation[5 * 16 + 5] = Math.max(0, diff);
    s.map.elevation[5 * 16 + 6] = Math.max(0, -diff);
    return combatTally(s, s.units[0], '5,5', s.units[1]).tally.find((l) => /higher|uphill/.test(l.label));
  };
  assert.deepEqual([at(1)?.label, at(1)?.value], ['higher ground (1 above)', 1]);
  assert.deepEqual([at(2)?.value], [HEIGHT_CAP]);
  assert.deepEqual([at(4)?.label, at(4)?.value], [`higher ground (4 above, counts ${HEIGHT_CAP})`, HEIGHT_CAP]);
  assert.deepEqual([at(-3)?.label, at(-3)?.value], [`attacking uphill (3 below, counts ${HEIGHT_CAP})`, -HEIGHT_CAP]);
});

test('threats (#104): where enemies could strike next turn, exactly by the movement and fire rules', () => {
  const s = openState();
  s.map.terrain = s.map.terrain.map(() => 'open'); s.map.elevation = s.map.elevation.map(() => 0); s.map.rivers = []; s.map.roads = [];
  // An enemy infantry (move 4, close combat only) and an enemy rifle (move 4, range 4), far from p0's unit.
  s.units = [unit('a', 'p0', 'infantry', '2,2'), unit('i', 'p1', 'infantry', '12,8'), unit('r', 'p1', 'rifle', '14,2')];
  const reach = moveReach(s, s.units[1]);
  assert.ok(reach.includes('12,8') && reach.includes('8,8') && !reach.includes('7,8'), 'stays put, or moves up to 4 hexes in the open');
  const t = threatsTo(s, 'p0');
  assert.deepEqual(t['7,8']?.map((x) => [x.unit, x.close, x.fire]), [['i', true, false]], 'next to a hex the infantry can reach: close combat');
  assert.equal(t['6,8'], undefined, 'beyond its reach');
  assert.ok(t['6,2']?.some((x) => x.unit === 'r' && x.fire), 'the rifle can move up and fire 4 hexes');
  assert.equal(t['2,2'], undefined, 'p0\'s unit is out of reach of both');
  // Hits on a unit standing in a threatened hex: the best of the hexes the enemy could strike from.
  const target = unit('a', 'p0', 'infantry', '7,8');
  assert.equal(threatHits(s, t['7,8'][0], target), combatTally(s, { ...s.units[1], hex: '8,8' }, '8,8', target).hits);
  // A lake in the way: the infantry can't go through it.
  s.map.terrain[8 * 16 + 11] = 'water';
  assert.ok(!moveReach(s, s.units[1]).includes('11,8'));
});

test('threats together (#114): each attacks with support from the others', () => {
  const s = openState();
  s.map.terrain = s.map.terrain.map(() => 'open'); s.map.elevation = s.map.elevation.map(() => 0); s.map.rivers = []; s.map.roads = [];
  s.units = [unit('a', 'p0', 'infantry', '7,5'), unit('i', 'p1', 'infantry', '9,5'), unit('j', 'p1', 'infantry', '9,7')];
  const t = threatsTo(s, 'p0')['7,5'];
  assert.equal(t.length, 2);
  const alone = t.map((x) => threatHits(s, x, s.units[0]));
  const both = threatTogether(s, t, s.units[0]);
  assert.equal(both, t.reduce((n, x) => n + threatHits(s, x, s.units[0], 1), 0));
  assert.ok(both > alone[0] + alone[1], `support adds hits: ${alone} alone, ${both} together`);
  assert.equal(threatTogether(s, [t[0]], s.units[0]), alone[0], 'one threat alone has no support');
  // Two attackers that could strike only from the same hex (#152): one gets it, alone, without support.
  const shared = t.map((x) => ({ ...x, from: ['8,5'], close: true, fire: false }));
  assert.equal(threatTogether(s, shared, s.units[0]), Math.max(...shared.map((x) => threatHits(s, x, s.units[0]))));
});

test('threats (#104): every hex moveReach finds, the rules engine really moves the unit to', () => {
  // Real generated maps, a unit of each player; for every reachable hex, order the move and resolve the turn.
  const players = [0, 1].map((i) => ({ id: `p${i}`, side: i }));
  let checked = 0;
  for (const era of ['napoleonic', 'ww2']) {
    for (let seed = 1; seed <= 6; seed++) {
      const s = createSetupState(era, 'small', 150, players, seed * 17, {});
      s.phase = 'battle'; s.turn = 1; s.current = 0;
      const types = Object.keys(s.datasheets);
      const free = (h: string) => !terrainAt(s.map, h).impassable;
      const mover = { id: 'm', owner: 'p0', type: types[seed % types.length], name: 'M', hex: ['-3,0', '-2,1', '-1,-1'].find(free)!, facing: 0 as const, strength: s.datasheets[types[seed % types.length]].strength };
      const foe = { id: 'f', owner: 'p1', type: types[0], name: 'F', hex: ['2,0', '3,1', '1,2'].find(free)!, facing: 3 as const, strength: s.datasheets[types[0]].strength };
      s.units = [mover, foe];
      for (const [hex, path] of moveRoutes(s, mover)) {
        if (!path.length) continue;
        const after = resolvePlayerTurn(s, { m: { path } }).state.units.find((u) => u.id === 'm')!;
        assert.equal(after.hex, hex, `${era} seed ${seed}: route to ${hex}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 100, `checked ${checked} moves`);
});

test('ranged attacks: fire at an enemy in range, in the front arc and in sight', () => {
  const s = openState();
  const shooter = unit('a', 'p0', 'rifle', '4,5', { facing: facingToward('4,5', '7,5') });
  s.units = [shooter, unit('b', 'p1', 'infantry', '7,5')];
  const shot = play(s, 0, hit('a', 'b')).events.find((e): e is AttackEvent => e.type === 'attack')!;
  assert.equal(shot.ranged, true);
  // #255: fire falls off only beyond 3 hexes, so a shot at 3 hexes is at full fire.
  assert.deepEqual(shot.tally.filter((l) => l.side === 'attack').slice(0, 1).map((l) => [l.label, l.value]), [['A fire', 4]]);
  assert.equal(shot.tally.some((l) => l.label.startsWith('range')), false);
  assert.equal(shot.attack, 4 + ARC_BONUS[shot.arc]);
  const far = combatTally(s, shooter, '3,5', s.units[1]);
  assert.deepEqual(far.tally.filter((l) => l.label.startsWith('range')).map((l) => [l.label, l.value]), [['range (4 hexes)', -1]]);
  assert.deepEqual(shot.tally.filter((l) => l.side === 'defence').map((l) => [l.label, l.value]), [['B defence against fire', FIRE_DEFENCE]]);
  assert.equal(shot.hits, hitsFor(shot.attack, shot.defence, true));
  // Fire must beat the defence (#148): no minimum hit, unlike close combat.
  assert.deepEqual([hitsFor(3, 4, true), hitsFor(3, 4, false), hitsFor(5, 4, true)], [0, MIN_HITS, 1]);
  // Out of range, behind the shooter, or out of sight: no shot.
  assert.equal(play(s, 0, {}).events.some((e) => e.type === 'attack'), false, 'no order, no shot');
  const noShot = (st: GameState) => !play(st, 0, hit('a', 'b')).events.some((e) => e.type === 'attack');
  assert.ok(noShot({ ...s, units: [shooter, unit('b', 'p1', 'infantry', '9,5')] }), 'five hexes: out of range');
  assert.ok(noShot({ ...s, units: [{ ...shooter, facing: facingToward('4,5', '1,5') }, unit('b', 'p1', 'infantry', '7,5')] }), 'behind');
  const blocked = structuredClone(s);
  const mid = line('4,5', '7,5')[1];
  blocked.map.terrain[Number(mid.split(',')[1]) * 16 + Number(mid.split(',')[0])] = 'dense_forest';
  assert.ok(noShot(blocked), 'dense forest in the way');
  assert.equal(canFireAt(s, shooter, '4,5', shooter.facing, '7,5'), true);
  // Units without a range never fire.
  assert.ok(noShot({ ...s, units: [{ ...shooter, type: 'infantry' }, unit('b', 'p1', 'infantry', '6,5')] }));
});

test('ranged attacks: the player picks the target; an adjacent enemy facing the unit stops it firing', () => {
  const s = openState();
  const shooter = unit('a', 'p0', 'rifle', '4,5', { facing: facingToward('4,5', '7,5') });
  s.units = [shooter, unit('near', 'p1', 'infantry', '6,5'), unit('far', 'p1', 'scout', '8,5')];
  const atk = (orders: PlayerOrders) => play(s, 0, orders).events.find((e): e is AttackEvent => e.type === 'attack')!;
  assert.equal(atk({ a: { path: [], target: 'near' } }).target, 'near');
  assert.equal(atk({ a: { path: [], target: 'far' } }).target, 'far', 'the ordered target');
  assert.deepEqual(attackOptions(s, 'a', '4,5').map((o) => o.target.id), ['near', 'far'], 'options nearest first');
  // An enemy next to the shooter that faces it (the shooter on its front three hexsides) stops it firing.
  s.units.push(unit('adj', 'p1', 'infantry', '4,6', { facing: facingToward('4,6', '4,5') }));
  assert.deepEqual(pinnedBy(s, shooter, '4,5').map((u) => u.id), ['adj']);
  assert.equal(play(s, 0, { a: { path: [], target: 'far' } }).events.some((e) => e.type === 'attack'), false, "can't fire past an enemy facing it");
  assert.deepEqual(attackOptions(s, 'a', '4,5').map((o) => o.target.id), ['adj'], 'close combat only');
  // Turned away (the shooter in its rear), the same enemy doesn't stop it: close combat or fire.
  s.units[3].facing = facingToward('4,5', '4,6');
  assert.equal(arcOf('4,6', s.units[3].facing, '4,5'), 'rear');
  assert.deepEqual(pinnedBy(s, shooter, '4,5'), []);
  assert.deepEqual(attackOptions(s, 'a', '4,5').map((o) => o.target.id), ['adj', 'near', 'far']);
  const past = play(s, 0, { a: { path: [], target: 'far' } }).events.find((e): e is AttackEvent => e.type === 'attack')!;
  assert.deepEqual([past.target, past.ranged], ['far', true], 'fires past an enemy that is not facing it');
  // Facing it again: close combat against the adjacent enemy only.
  s.units[3].facing = facingToward('4,6', '4,5');
  const close = atk({ a: { path: [], target: 'adj' } });
  assert.deepEqual([close.target, close.ranged, close.tally[0].label], ['adj', false, 'A full strength']);
});

test('morale: a unit at half strength or less holds only while its morale beats its losses', () => {
  const s = openState();
  const b = unit('b', 'p1', 'infantry', '8,5'); // morale 3, strength 4
  s.units = [unit('a', 'p0', 'heavy', '2,2'), b];
  assert.equal(mustCheckMorale(s, { ...b, strength: 3 }), false);
  assert.equal(mustCheckMorale(s, { ...b, strength: 2 }), true);
  assert.equal(moraleTally(s, { ...b, strength: 2 }).held, true, '3 morale beats 2 losses');
  const shaken = moraleTally(s, { ...b, strength: 1 });
  assert.deepEqual([shaken.morale, shaken.losses, shaken.held], [3, 3, false], '3 morale does not beat 3 losses');
  // A rallying friend within two hexes adds its rally value; one further away does not.
  s.units.push(unit('c', 'p1', 'heavy', '10,5'));
  const rallied = moraleTally(s, { ...b, strength: 1 });
  assert.deepEqual(rallied.tally.map((t) => t.value), [3, 1]);
  assert.equal(rallied.held, true);
  s.units[2].hex = '11,5';
  assert.equal(moraleTally(s, { ...b, strength: 1 }).held, false);
});

test('morale: distance from the army\'s main body weakens morale', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'infantry', '0,0'),
    unit('m1', 'p1', 'infantry', '2,6'), unit('m2', 'p1', 'infantry', '2,7'), unit('m3', 'p1', 'infantry', '3,6'),
    unit('far', 'p1', 'infantry', '12,6', { strength: 2 })];
  // #261: the main body is the army's centre weighted by points, not one of its units.
  const centre = mainBody(s, 'p1')!;
  assert.equal(centre, weightedCentre(s.units.slice(1).map((u) => ({ hex: u.hex, weight: s.datasheets[u.type].points }))));
  assert.ok(distance(centre, '2,6') <= 3, 'three units near together outweigh one far off');
  const d = distance('12,6', centre);
  const t = moraleTally(s, s.units[4]);
  assert.deepEqual(t.tally[1].value, -Math.ceil((d - 3) / 3));
  assert.ok(t.tally[1].label.startsWith(`isolated (${d} hexes`));
  assert.equal(t.held, false, 'isolated: 3 - 3 does not beat 2 losses');
  // Close to the main body there is no penalty.
  assert.equal(moraleTally(s, { ...s.units[4], hex: '5,6' }).tally.length, 1);
  // A dear unit pulls the main body toward it (#261): a heavy far off weighs more than an infantry unit.
  const heavy = { ...s, units: [...s.units.slice(0, 4), unit('far', 'p1', 'heavy', '12,6')] };
  assert.ok(distance(mainBody(heavy, 'p1')!, '12,6') < d, 'the heavy draws the centre its way');
});

test('morale: badly damaged units check after the attacks, and disband if they fail', () => {
  const s = openState();
  // the heavy's rear attack in the open: 8 against 3, (8 − 3) ÷ 2 rounded up = 3 hits (#72)
  s.units = [unit('a', 'p0', 'heavy', '5,5'), unit('b', 'p1', 'infantry', '6,5')];
  const r = play(s, 0, hit('a', 'b'));
  const m = r.events.find((e): e is MoraleEvent => e.type === 'morale')!;
  assert.deepEqual([m.unit, m.morale, m.losses, m.held], ['b', 3, 3, false]);
  assert.equal(r.state.units.find((u) => u.id === 'b')!.strength, 0, 'b disbands');
  // The preview shows the same check before the turn ends.
  assert.deepEqual(previewTurn(s, hit('a', 'b')).events.filter((e) => e.type === 'morale'), [m]);
  // A rallying heavy next to b keeps it in the fight.
  s.units.push(unit('d', 'p1', 'heavy', '7,5'));
  const r2 = play(s, 0, hit('a', 'b'));
  const m2 = r2.events.find((e): e is MoraleEvent => e.type === 'morale')!;
  assert.deepEqual([m2.morale, m2.held], [4, true]);
  assert.equal(r2.state.units.find((u) => u.id === 'b')!.strength, 1);
  // A unit still above half strength does not check: an infantry attack on its front does 1 hit (4 against 3).
  s.units[0].type = 'infantry'; s.units[0].strength = 4; s.units[1].facing = facingToward('6,5', '5,5');
  assert.equal(play(s, 0, hit('a', 'b')).events.some((e) => e.type === 'morale'), false);
});

test('combat: only the ordered target is attacked, and only if it is in reach', () => {
  const s = openState();
  // Both enemies face away from a, so it can move off freely.
  s.units = [unit('a', 'p0', 'heavy', '5,5'), unit('weak', 'p1', 'scout', '6,5', { facing: facingToward('6,5', '7,5') }),
    unit('strong', 'p1', 'infantry', '4,5', { facing: facingToward('4,5', '3,5') })];
  const target = (orders: PlayerOrders) => play(s, 0, orders).events.find((e): e is AttackEvent => e.type === 'attack')!.target;
  const attacks = (orders: PlayerOrders) => play(s, 0, orders).events.filter((e) => e.type === 'attack' && !e.free).length;
  assert.equal(attacks({}), 0, 'no order, no attack');
  assert.equal(target({ a: { path: [], target: 'weak' } }), 'weak');
  assert.equal(target({ a: { path: [], target: 'strong' } }), 'strong');
  assert.equal(attacks({ a: { path: [], target: 'nobody' } }), 0, 'invalid targets are dropped by validation');
  assert.equal(attacks({ a: { path: ['5,6', '5,7'], target: 'strong' } }), 0, 'moved out of reach: no attack');
  assert.equal(validateOrders(s, 'p0', { a: { path: [], target: 'a' } }).ok, false, 'cannot target your own unit');
});

test('preview: exactly what ending the turn will do, and the options for each unit', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '3,5'), unit('weak', 'p1', 'scout', '6,5'), unit('strong', 'p1', 'infantry', '6,4')];
  const orders = { a: { path: ['4,5', '5,5'] } };
  const pv = previewTurn(s, orders);
  assert.deepEqual(pv.events, play(s, 0, orders).events, 'the preview is the real result');
  assert.equal(pv.endHex.a, '5,5');
  const opts = attackOptions(s, 'a', pv.endHex.a);
  assert.deepEqual(opts.map((o) => o.target.id), ['weak', 'strong']);
  assert.ok(opts.every((o) => o.hits === hitsFor(o.attack, o.defence, o.ranged)));
  assert.deepEqual(attackOptions(s, 'a', '1,1'), [], 'nothing in reach');
});

test('elevation: units climb or descend at most their climb value per step', () => {
  const s = openState();
  s.units = [unit('inf', 'p0', 'infantry', '3,5'), unit('sc', 'p0', 'scout', '3,7'), unit('z', 'p1', 'infantry', '15,11')];
  const at = (hex: HexKey) => { const [c, r] = hex.split(',').map(Number); return r * 16 + c; };
  s.map.elevation[at('4,5')] = 1;  // a gentle rise: fine for everyone
  s.map.elevation[at('5,5')] = 3;  // then a cliff of 2
  s.map.elevation[at('4,7')] = 2;  // a 2-level step: only the scout (climb 2) can make it
  assert.equal(validateOrders(s, 'p0', { inf: { path: ['4,5'] } }).ok, true);
  assert.match(validateOrders(s, 'p0', { inf: { path: ['4,5', '5,5'] } }).errors[0], /can't climb 2 levels/);
  assert.equal(validateOrders(s, 'p0', { sc: { path: ['4,7'] } }).ok, true, 'scouts climb 2');
  s.units[0].hex = '5,5';
  assert.match(validateOrders(s, 'p0', { inf: { path: ['6,5'] } }).errors[0], /can't descend 3 levels/);
  // Invalid orders are dropped when the turn is resolved: the unit stays put.
  assert.equal(play(s, 0, { inf: { path: ['6,5'] } }).state.units.find((u) => u.id === 'inf')!.hex, '5,5');
});

test('elevation: higher ground adds to the attack, attacking uphill takes away', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '5,5', { facing: 0 }), unit('b', 'p1', 'infantry', '6,5', { facing: 3 })]; // face to face: E and W
  const at = (hex: HexKey) => { const [c, r] = hex.split(',').map(Number); return r * 16 + c; };
  s.map.elevation[at('5,5')] = 2;
  s.map.elevation[at('6,5')] = 0;
  const down = combatTally(s, s.units[0], '5,5', s.units[1]);
  assert.ok(down.tally.some((l) => l.label === 'higher ground (2 above)' && l.value === 2));
  assert.equal(down.attack, 8);
  const up = combatTally(s, s.units[1], '6,5', s.units[0]);
  assert.ok(up.tally.some((l) => l.label === 'attacking uphill (2 below)' && l.value === -2));
  assert.equal(up.attack, 2);
  assert.equal(up.hits, MIN_HITS, 'below the defence: the minimum hit (#126)');
  s.map.elevation[at('5,5')] = 0;
  assert.ok(!combatTally(s, s.units[0], '5,5', s.units[1]).tally.some((l) => /ground|uphill/.test(l.label)), 'level ground: no modifier');
});

test('elevation: drawn from the seed, the same every time, lakes at 0 and hills higher than the ground round them', () => {
  const players = [{ id: 'p0', side: 0 }, { id: 'p1', side: 1 }];
  const a = createSetupState('ww2', 'large', 150, players, 11).map;
  const b = createSetupState('ww2', 'large', 150, players, 11).map;
  assert.deepEqual(a, b, 'the same seed, the same map');
  const area = hexesWithin('0,0', 20);
  const heights = area.map((h) => elevationAt(a, h));
  assert.deepEqual(heights, area.map((h) => elevationAt(b, h)));
  assert.ok(heights.every((e) => Number.isInteger(e) && e >= 0 && e <= 5));
  assert.ok(new Set(heights).size >= 3, 'the ground varies');
  for (const h of area) if (terrainTypeAt(a, h) === 'water') assert.equal(elevationAt(a, h), 0);
  // Any hex, however far out, and in any order: the map has no edge (#145).
  const far = ['400,-310', '-1234,77'];
  assert.deepEqual(far.map((h) => [terrainTypeAt(a, h), elevationAt(a, h)]), [...far].reverse().map((h) => [terrainTypeAt(b, h), elevationAt(b, h)]).reverse());
  assert.ok(onMap(a, '-1234,77') && neighboursOn(a, '-1234,77').length === 6);
});

test('roads: following one costs ½ a step whatever the terrain', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '2,5'), unit('z', 'p1', 'infantry', '15,11')]; // move 3
  for (const h of ['3,5', '4,5', '5,5']) s.map.terrain[Number(h.split(',')[1]) * 16 + Number(h.split(',')[0])] = 'dense_forest';
  const path = ['3,5', '4,5', '5,5'];
  assert.equal(validateOrders(s, 'p0', { a: { path } }).ok, false, 'three hexes of dense forest: 9 points');
  s.map.roads = [edgeKey('2,5', '3,5'), edgeKey('3,5', '4,5'), edgeKey('4,5', '5,5')];
  assert.equal(validateOrders(s, 'p0', { a: { path } }).ok, true, 'along the road: 1½ points');
  assert.equal(play(s, 0, { a: { path } }).state.units[0].hex, '5,5');
  assert.equal(stepCost(s.map, '5,5', '6,5'), 1, 'leaving the road: the terrain cost again (open)');
  // A road doubles a unit's move: six hexes for a move of 3.
  const long = ['3,5', '4,5', '5,5', '6,5', '7,5', '8,5'];
  s.map.roads = long.map((h, i) => edgeKey(i ? long[i - 1] : '2,5', h));
  assert.equal(validateOrders(s, 'p0', { a: { path: long } }).ok, true);
  assert.equal(validateOrders(s, 'p0', { a: { path: [...long, '9,5'] } }).ok, false, 'off the road: no movement left');
});

test('movement: marshes and woods are slow, climbs cost extra, and the first step is always allowed', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '4,5'), unit('z', 'p1', 'infantry', '15,11')]; // move 3
  const set = (h: string, t: GridMap['terrain'][number], e = 0) => {
    const i = Number(h.split(',')[1]) * 16 + Number(h.split(',')[0]);
    s.map.terrain[i] = t; s.map.elevation[i] = e;
  };
  set('5,5', 'marsh');
  assert.equal(stepCost(s.map, '4,5', '5,5'), 3);
  assert.equal(validateOrders(s, 'p0', { a: { path: ['5,5', '6,5'] } }).ok, false, 'marsh uses the whole move');
  set('5,5', 'light_forest');
  assert.equal(validateOrders(s, 'p0', { a: { path: ['5,5', '6,5'] } }).ok, true, 'light forest 2 + open 1');
  set('5,5', 'open', 1);
  assert.equal(stepCost(s.map, '4,5', '5,5'), 1 + CLIMB_COST, 'climbing a level');
  assert.equal(stepCost(s.map, '5,5', '4,5'), 1, 'descending is free');
  set('5,5', 'dense_forest', 1);
  assert.equal(stepCost(s.map, '4,5', '5,5'), 4, 'uphill into dense forest: more than a move of 3');
  assert.equal(validateOrders(s, 'p0', { a: { path: ['5,5'] } }).ok, true, 'but the first step is always allowed');
  assert.equal(validateOrders(s, 'p0', { a: { path: ['3,5', '4,5'] } }).ok, true);
  set('2,5', 'open');
  const later = neighbors('5,5').find((h) => h !== '4,5' && neighbors(h).includes('4,5'))!;
  assert.match(validateOrders(s, 'p0', { a: { path: [later, '5,5'] } }).errors.join(), /not enough movement/, 'not as a later step');
});

test('rivers: crossing costs extra and weakens attacks; a bridge removes the extra cost', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '4,5', { facing: 0 }), unit('b', 'p1', 'infantry', '6,5', { facing: 3 })];
  s.map.rivers = [edgeKey('4,5', '5,5'), edgeKey('5,5', '6,5')];
  assert.equal(stepCost(s.map, '4,5', '5,5'), 1 + RIVER_CROSSING_COST);
  assert.equal(validateOrders(s, 'p0', { a: { path: ['5,5'] } }).ok, true, 'heavy (move 3) can ford: 3 points');
  assert.equal(validateOrders(s, 'p0', { a: { path: ['5,5', '5,4'] } }).ok, false, 'no movement left after fording');
  assert.match(validateOrders(s, 'p0', { a: { path: ['3,5', '4,5', '5,5'] } }).errors.join(), /must stop at the river/);
  assert.equal(validateOrders(s, 'p0', { a: { path: ['3,5', '4,5'] } }).ok, true, 'up to the bank');
  // Attacking across the river from 5,5 into 6,5.
  const across = combatTally(s, { ...s.units[0], hex: '5,5' }, '5,5', s.units[1]);
  assert.ok(across.tally.some((l) => l.label === 'across a river' && l.value === RIVER_ATTACK));
  // A road over the river: a bridge. No extra movement; a smaller attack penalty.
  s.map.roads = [edgeKey('4,5', '5,5'), edgeKey('5,5', '6,5')];
  assert.ok(hasBridge(s.map, '5,5', '4,5'));
  assert.equal(stepCost(s.map, '4,5', '5,5'), ROAD_STEP_COST);
  assert.equal(validateOrders(s, 'p0', { a: { path: ['3,5', '4,5', '5,5'] } }).ok, true, 'a bridge needs no stop');
  const bridge = combatTally(s, { ...s.units[0], hex: '5,5' }, '5,5', s.units[1]);
  assert.ok(bridge.tally.some((l) => l.label === 'across a bridge' && l.value === BRIDGE_ATTACK));
  assert.ok(!bridge.tally.some((l) => l.label === 'across a river'));
});

test('terrain (#145): rivers and roads join neighbours and keep out of lakes; bridges, marsh, forests and towns', () => {
  let bridges = 0;
  for (const era of ['napoleonic', 'ww2']) {
    for (const seed of [1, 2, 3, 4]) {
      const m = { kind: 'world' as const, seed: seed * 7919, clusters: ERAS[era].terrain, overrides: {} };
      const label = `${era} ${seed}`;
      const area = hexesWithin('0,0', 20);
      const terrain = new Map(area.map((h) => [h, terrainTypeAt(m, h)]));
      const all = (t: string) => area.filter((h) => terrain.get(h) === t);
      const { roads, rivers } = featuresIn(m, area);
      assert.ok(roads.length > 30 && rivers.length > 20, `${label}: ${roads.length} road and ${rivers.length} river edges`);
      for (const [a, b] of [...rivers, ...roads].map((k) => k.split('|'))) {
        assert.equal(distance(a, b), 1, `${label}: ${a}|${b} joins neighbours`);
        assert.ok(terrain.get(a) !== 'water' && terrain.get(b) !== 'water', `${label}: ${a}|${b} keeps out of the lake`);
      }
      bridges += roads.filter((k) => rivers.includes(k)).length;
      assert.ok(all('light_forest').length > 0 && all('ruins').length > 0 && all('marsh').length > 0 && all('hills').length > 0, `${label}: forest, ruins, marsh and hills`);
      assert.equal(all('village').length > 0, era === 'napoleonic', 'villages: Napoleonic only');
      for (const h of all('dense_forest')) {
        assert.ok(neighbors(h).every((n) => /forest/.test(terrainTypeAt(m, n))), `${label}: dense forest ${h} sits inside a forest`);
      }
    }
  }
  assert.ok(bridges >= 8, `roads cross rivers on bridges: ${bridges}`);
});

// ---------------------------------------------------------------- setup and turn 0

const setup = (players = 2, era = 'napoleonic', size = 'small', points = 100) =>
  createSetupState(era, size, points, Array.from({ length: players }, (_, i) => ({ id: `p${i}`, side: i })), 5);

test('setup: each era has its own terrain and armies, and unit types are unique across the era', () => {
  for (const era of Object.values(ERAS)) {
    assert.ok(era.armies.length >= 4, 'enough armies for four players, each with their own');
    const all = era.armies.flatMap((a) => Object.keys(a.units));
    assert.equal(new Set(all).size, all.length, 'unit ids are unique within the era');
    assert.ok(Object.values(eraDatasheets(era)).every((u) => u.points > 0 && u.climb >= 1));
  }
  const nap = setup(2, 'napoleonic', 'medium');
  const ww2 = setup(2, 'ww2', 'medium');
  assert.equal(nap.map.kind, 'world');
  assert.deepEqual((nap.map as WorldMap).clusters, ERAS.napoleonic.terrain);
  assert.deepEqual((ww2.map as WorldMap).clusters, ERAS.ww2.terrain);
  assert.equal(nap.phase, 'deploy');
  assert.equal(nap.units.length, 0);
});

test('map: a road never turns sharply, leaving a hex through a face next to the one it came in by, and turns rarely (#57)', () => {
  // Follow every hex where exactly two road segments meet (a bend, not a junction) and check its angle.
  let bends = 0, turns = 0;
  for (const era of Object.keys(ERAS)) {
    for (let seed = 1; seed <= 8; seed++) {
      const m = { kind: 'world' as const, seed: seed * 7919, clusters: ERAS[era].terrain, overrides: {} };
      const area = hexesWithin('0,0', 24);
      const inner = new Set(hexesWithin('0,0', 23));
      const links = new Map<string, string[]>();
      for (const k of featuresIn(m, area).roads) {
        const [a, b] = k.split('|');
        links.set(a, [...(links.get(a) ?? []), b]); links.set(b, [...(links.get(b) ?? []), a]);
      }
      for (const [h, ends] of links) {
        // Roads end at towns, so two roads can meet at any angle in one.
        if (ends.length !== 2 || !inner.has(h) || ['village', 'ruins'].includes(terrainTypeAt(m, h))) continue;
        bends++;
        assert.notEqual(distance(ends[0], ends[1]), 1, `${era} seed ${seed}: sharp turn at ${h}`);
        const around = neighbors(h);
        if (Math.abs(around.indexOf(ends[0]) - around.indexOf(ends[1])) !== 3) turns++;
      }
    }
  }
  assert.ok(bends > 500, `checked plenty of road: ${bends}`);
  assert.ok(turns / bends < 0.35, `roads mostly run straight: ${turns} turns in ${bends} hexes of road`);
});

test('map: rivers rise on higher ground, flow only downhill or across level ground, and end in a lake (#59, #145)', () => {
  let rivers = 0;
  for (const era of Object.keys(ERAS)) {
    for (let seed = 1; seed <= 6; seed++) {
      const m = { kind: 'world' as const, seed: seed * 7919, clusters: ERAS[era].terrain, overrides: {} };
      const height = (h: string) => (terrainTypeAt(m, h) === 'water' ? Infinity : elevationAt(m, h));
      for (let cx = -3; cx <= 3; cx++) {
        for (let cy = -3; cy <= 3; cy++) {
          for (const course of riversOf(m, cx, cy)) {
            rivers++;
            const edges = course.map((k) => k.split('|'));
            assert.ok(Math.max(...edges[0].map(height)) >= 1, `${era} seed ${seed}: the river rises a level or more up`);
            let level = Infinity;
            for (const [a, b] of edges) {
              assert.equal(distance(a, b), 1);
              const here = Math.min(height(a), height(b));
              assert.ok(here <= level, `${era} seed ${seed}: the river rises from ${level} to ${here} at ${a}|${b}`);
              level = here;
            }
            // Its last edge touches a lake: a hex beside both of its hexes is water.
            const [a, b] = edges[edges.length - 1];
            assert.ok(neighbors(a).filter((n) => neighbors(b).includes(n)).some((n) => terrainTypeAt(m, n) === 'water'), `${era} seed ${seed}: the river ends in a lake`);
          }
        }
      }
    }
  }
  assert.ok(rivers > 100, `checked ${rivers} rivers`);
});

test('setup (#145): starting zones are evenly spaced round the centre, the same size, and never overlap', () => {
  for (const size of Object.values(MAP_SIZES)) {
    for (const n of [2, 3, 4]) {
      const zones = Array.from({ length: n }, (_, side) => startingZone(size, side, n));
      const all = zones.flat();
      assert.equal(new Set(all).size, all.length, `${size.id}, ${n} players: no hex in two zones`);
      assert.ok(zones.every((z) => z.length === zones[0].length), 'zones the same size');
      // Each zone's middle is the same number of steps from the centre, and from its neighbours' zones.
      const near = (z: string[], h: string) => Math.min(...z.map((x) => distance(x, h)));
      assert.ok(zones.every((z) => near(z, CENTRE) === size.radius - size.zoneDepth), `${size.id}, ${n} players: as far from the centre`);
      const gaps = zones.map((z, i) => Math.min(...zones[(i + 1) % n].map((h) => near(z, h))));
      assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, `${size.id}, ${n} players: neighbours evenly spaced (${gaps})`);
    }
    assert.equal(startingZone(size, 0, 2).every((h) => Number(h.split(',')[0]) < 0), true, 'player 1 starts in the west');
    assert.equal(startingZone(size, 1, 2).every((h) => Number(h.split(',')[0]) > 0), true, 'player 2 in the east');
  }
  const s = setup(4, 'ww2', 'large');
  for (const p of s.players) {
    for (const h of zoneOf(s, p.id)) assert.ok(!terrainAt(s.map, h).impassable, 'no lake in a starting zone');
  }
});

test('deployment: the army must be from the era, units from the army, in the zone, within the points', () => {
  const s = setup(2, 'napoleonic', 'small', 100);
  const ok = (d: unknown) => validateDeployment(s, 'p0', d);
  assert.equal(ok({ army: 'french', units: [{ type: 'french.line', hex: '-9,0' }, { type: 'french.hussars', hex: '-8,0' }] }).ok, true);
  assert.match(ok({ army: 'us', units: [] }).errors[0], /era's armies/);
  assert.match(ok({ army: 'french', units: [] }).errors.join(), /at least one unit/);
  assert.match(ok({ army: 'french', units: [{ type: 'british.line', hex: '-9,0' }] }).errors.join(), /not a unit of the French/);
  assert.match(ok({ army: 'french', units: [{ type: 'french.line', hex: '5,5' }] }).errors.join(), /starting zone/);
  assert.match(ok({ army: 'french', units: [{ type: 'french.line', hex: '-9,0' }, { type: 'french.line', hex: '-9,0' }] }).errors.join(), /already taken/);
  // 3 × Old Guard = 120 points > 100.
  assert.match(ok({ army: 'french', units: ['-10,0', '-8,0', '-9,0'].map((hex) => ({ type: 'french.guard', hex })) }).errors.join(), /120 points; the limit is 100/);
  assert.equal(ok({ army: 'french', units: ['-10,0', '-8,0'].map((hex) => ({ type: 'french.guard', hex })).concat([{ type: 'french.line', hex: '-9,0' }]) }).ok, true, 'exactly 100 is allowed');
});

test('deployment: players deploy in turn, then round 1 begins with the first player', () => {
  let s = setup(3, 'ww2', 'small', 100);
  const [z0, z1, z2] = ['p0', 'p1', 'p2'].map((p) => zoneOf(s, p));
  const d0 = resolveDeployment(s, { army: 'us', units: [{ type: 'us.rifles', hex: z0[0] }, { type: 'us.sherman', hex: z0[1] }] });
  assert.equal(d0.events[0].points, 65);
  s = d0.state;
  assert.equal(s.phase, 'deploy');
  assert.equal(s.current, 1);
  assert.equal(s.armies.p0, 'us');
  assert.deepEqual(s.units.map((u) => [u.id, u.owner, u.name]), [['u1', 'p0', 'Rifle Squad 1'], ['u2', 'p0', 'Sherman 1']]);
  assert.equal(s.units[0].facing, facingToward(z0[0], CENTRE), 'units face the centre of the battle');
  assert.throws(() => resolvePlayerTurn(s, {}), /still deploying/);
  s = resolveDeployment(s, { army: 'german', units: [{ type: 'german.panzer', hex: z1[0] }] }).state;
  assert.throws(() => resolveDeployment(s, { army: 'us', units: [{ type: 'us.rifles', hex: z0[2] }] }), /starting zone/, 'player 3 deploys in their own zone');
  assert.throws(() => resolveDeployment(s, { army: 'us', units: [{ type: 'us.recon', hex: z2[0] }] }), /already been chosen/, 'each player picks a different army');
  s = resolveDeployment(s, { army: 'soviet', units: [{ type: 'soviet.scouts', hex: z2[0] }] }).state;
  assert.equal(s.phase, 'battle');
  assert.equal(s.turn, 1);
  assert.equal(s.current, 0);
  assert.equal(s.units.length, 4);
});

// ---------------------------------------------------------------- scenarios (#37)

const scoreEvents = (events: { type: string }[]) => events.filter((e): e is Extract<GameEvent, { type: 'score' }> => e.type === 'score');

test('scenarios: objectives by scenario, and setup choices for rounds and objectives', () => {
  const p = [{ id: 'p0', side: 0 }, { id: 'p1', side: 1 }];
  const mk = (scenario: string, opts = {}) => createSetupState('ww2', 'small', 150, p, 7, { scenario, ...opts });
  assert.equal(mk('hold').objectives.length, MAP_SIZES.small.objectives);
  assert.equal(mk('hold', { objectives: 5, rounds: 8 }).objectives.length, 5);
  assert.equal(mk('hold', { rounds: 8 }).turnLimit, 8);
  assert.deepEqual(mk('hill').objectives, [CENTRE]);
  assert.deepEqual(mk('annihilation').objectives, []);
  const f = mk('flags');
  assert.deepEqual(f.objectives, ['-1,0', '1,0'], 'flags move with the zones, one turn from the enemy (#259)');
  assert.deepEqual(f.objectiveOwners, ['p0', 'p1']);
  for (const hex of f.objectives) assert.ok(!terrainAt(f.map, hex).impassable, 'flags are never in a lake');
  assert.equal(mk('decisive', { objectives: 1 }).objectives.length, 1);
  assert.equal(Object.keys(SCENARIOS).length, 5);
});

test('scenarios: Decisive Ground scores only when the battle ends', () => {
  const s = openState(2, 'decisive');
  const [o0, o1] = s.objectives;
  s.units = [unit('a', 'p0', 'infantry', o0), unit('b', 'p1', 'infantry', o1), unit('z', 'p1', 'infantry', '15,11')];
  assert.equal(scoreEvents(play(s, 0, {}).events).length, 0);
  assert.equal(scoreEvents(resolvePlayerTurn({ ...s, current: 1 }, {}).events).length, 0, 'no running score at the end of a round');
  const last = resolvePlayerTurn({ ...s, current: 1, turn: s.turnLimit }, {});
  assert.equal(last.state.finished, true);
  assert.deepEqual(scoreEvents(last.events).map((e) => [e.player, e.reason, e.hex]), [['p0', 'final', o0], ['p1', 'final', o1]]);
});

test('scenarios: Hold the Field plants a flag where a unit ends its move (#127, #131); flags score every round (#217)', () => {
  const s = openState(2, 'hold');
  const [o0] = s.objectives;
  const [n1, n2] = neighbors(o0).filter((h) => inBounds(h, s.map.cols, s.map.rows));
  const beyond = neighbors(o0).find((h) => h !== n1 && h !== n2 && inBounds(h, s.map.cols, s.map.rows) && distance(h, n1) === 2)!;
  s.units = [unit('a', 'p0', 'infantry', n1), unit('b', 'p1', 'infantry', '15,11'), unit('z', 'p1', 'infantry', '15,10')];
  assert.deepEqual(s.claims, s.objectives.map(() => null), 'no flags at the start');
  // Passing through plants nothing (#131).
  const through = play(s, 0, { a: { path: [o0, beyond] } });
  assert.equal(through.events.some((e) => e.type === 'claim'), false, 'passing through plants no flag');
  assert.equal(through.state.claims[0], null);
  // Ending its move on the objective plants the flag, which stays when the unit leaves.
  const on = play(s, 0, { a: { path: [o0] } });
  const t1 = play({ ...on.state, current: 0 }, 0, { a: { path: [beyond] } });
  assert.equal(t1.events.some((e) => e.type === 'claim'), false, 'leaving plants nothing');
  assert.deepEqual(on.events.filter((e) => e.type === 'claim').map((e) => [(e as { owner: string }).owner, (e as { hex: string }).hex, (e as { from: unknown }).from]), [['p0', o0, null]]);
  assert.equal(t1.state.claims[0], 'p0');
  assert.equal(t1.state.units.find((u) => u.id === 'a')!.hex, beyond);
  assert.equal(boardView(t1.state, 'p1').objectiveHolders[0], 'p0', 'the flag counts for p0 with nobody on it');
  assert.equal(boardView(t1.state, 'p1').objectiveContested[0], false);
  // p1's turn ends the round: each flag scores for its player (#217), as it stands then.
  const s2 = { ...t1.state, units: t1.state.units.map((u) => (u.id === 'b' ? { ...u, hex: n2 } : u)) };
  const t2 = play(s2, 1, { b: { path: [o0] } });
  assert.deepEqual(scoreEvents(t2.events).map((e) => [e.player, e.reason, e.hex, e.points]), [['p1', 'hold', o0, HOLD_FLAG_POINTS]], 'the round-end score');
  assert.equal(t2.state.claims[0], 'p1', 'an enemy moving onto it replaces the flag');
  assert.deepEqual(t2.events.filter((e) => e.type === 'claim').map((e) => (e as { from: unknown }).from), ['p0']);
  // In the last round, a turn that doesn't end the battle projects the final score if the rest give no orders (#172).
  const pvLast = previewTurn({ ...t2.state, turn: s.turnLimit, current: 0 }, {});
  assert.deepEqual(pvLast.finalIfIdle, { p0: t2.state.scores.p0, p1: t2.state.scores.p1 + HOLD_FLAG_POINTS + 2 }, 'p1\'s flag, in the last round: worth 3 by then (#242)');
  assert.equal(previewTurn({ ...t2.state, current: 0 }, {}).finalIfIdle, undefined, 'not before the last round');
  // The battle ends with the last round: the flags score for that round, and nothing more.
  const last = play({ ...t2.state, turn: s.turnLimit }, 1, {});
  assert.equal(last.state.finished, true);
  assert.deepEqual(scoreEvents(last.events).map((e) => [e.player, e.reason, e.hex, e.points]), [['p1', 'hold', o0, HOLD_FLAG_POINTS + 2]], 'the last round scores, and nothing more');
  // A turn that doesn't end the round scores nothing.
  assert.equal(scoreEvents(play(t2.state, 0, {}).events).length, 0);
});

test('Hold the Field flags rise in value toward the end of the battle (#242)', () => {
  assert.deepEqual(Array.from({ length: 12 }, (_, i) => holdFlagPoints(i + 1, 12)), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
  assert.deepEqual(flagStageStarts(12), [1, 5, 9]);
  assert.deepEqual(flagStageStarts(10), [1, 5, 8]);
  assert.deepEqual(flagStageStarts(8), [1, 4, 7]);
});

test('objectives are placed evenly between the starting zones (#77, #145)', () => {
  const near = (zone: string[], h: string) => Math.min(...zone.map((z) => distance(z, h)));
  for (const size of Object.values(MAP_SIZES)) {
    for (const n of [2, 3, 4]) {
      const zones = Array.from({ length: n }, (_, side) => startingZone(size, side, n));
      const players = zones.map((_, i) => ({ id: `p${i}`, side: i }));
      for (const opts of [{ scenario: 'hold', objectives: 1 }, { scenario: 'hold', objectives: 3 }, { scenario: 'hold', objectives: 5 }, { scenario: 'flags' }, { scenario: 'hill' }]) {
        const objectives = createSetupState('napoleonic', size.id, 150, players, 1, opts).objectives;
        // Counts that share out evenly (with one at the centre if need be) give every player the same
        // distances. Four players: the grid isn't square, so only the objectives nearest each player match.
        const shared = opts.scenario !== 'hold' || [0, 1].includes((opts.objectives ?? 0) % n);
        if (!shared) continue;
        const dists = zones.map((z) => objectives.map((h) => near(z, h)).sort((a, b) => a - b).slice(0, n === 4 ? objectives.length - 2 : undefined));
        if (opts.scenario === 'flags') {
          // Each flag stands in front of its own zone, the same distance out for everyone.
          assert.ok(zones.every((z, i) => near(z, objectives[i]) === dists[0][0]), `${size.id}, ${n} players: flags`);
          continue;
        }
        for (const d of dists) assert.deepEqual(d, dists[0], `${size.id}, ${n} players, ${opts.scenario} ${opts.objectives ?? ''}: ${dists.join(' / ')}`);
      }
    }
  }
});

test('objectives are fair by movement, not just distance (#141)', () => {
  // The cost of reaching an objective counts rivers: a stop at the bank.
  const s = openState();
  const zone = ['2,5'];
  assert.deepEqual(objectiveCosts(s.map, zone, ['4,5']), [2], 'two open steps');
  s.map.rivers = [edgeKey('2,5', '3,5'), edgeKey('2,5', '3,4'), edgeKey('2,5', '2,4'), edgeKey('2,5', '2,6'), edgeKey('2,5', '1,5'), edgeKey('2,5', '3,6')];
  const [c] = objectiveCosts(s.map, zone, ['4,5']);
  assert.equal(c, 2 + RIVER_CROSSING_COST + FORD_STOP_COST, 'fording costs the crossing and the stop');
  // New games: the map is redrawn until the opposing sides' movement to the objectives is even, and nearly always is.
  let fair = 0; const N = 24;
  for (let seed = 1; seed <= N; seed++) {
    const g = createSetupState('napoleonic', 'small', 150, [{ id: 'p0', side: 0 }, { id: 'p1', side: 1 }], seed * 7717, { scenario: 'hold' });
    const u = unfairness(g.map, [zoneOf(g, 'p0'), zoneOf(g, 'p1')], g.objectives);
    if (u <= FAIR_TOLERANCE) fair++;
    assert.ok(g.mapTry! >= 0 && g.mapTry! < MAP_TRIES);
    // Rebuilt from the draw chosen, the map is the same.
    const again = createSetupState('napoleonic', 'small', 150, [{ id: 'p0', side: 0 }, { id: 'p1', side: 1 }], seed * 7717, { scenario: 'hold', mapTry: g.mapTry });
    assert.deepEqual(again.map, g.map);
  }
  assert.ok(fair >= N - 1, `${fair} of ${N} maps fair`);
});

test('objectives stand on clear ground (#107): no cliff, two ways in, open ground, a hill or a village', () => {
  const players = [0, 1].map((i) => ({ id: `p${i}`, side: i }));
  for (const era of ['napoleonic', 'ww2']) {
    for (const size of ['small', 'medium']) {
      for (let seed = 1; seed <= 12; seed++) {
        const st = createSetupState(era, size, 150, players, seed * 31, { scenario: 'hold', objectives: 5 });
        for (const h of st.objectives) {
          assert.ok(clearObjective(st.map, h), `${era} ${size} seed ${seed}: ${h} is clear`);
          assert.ok(OBJECTIVE_TERRAIN.includes(terrainTypeAt(st.map, h)), `${h} terrain`);
        }
        // The same seed always gives the same map, so links rebuild it exactly.
        assert.deepEqual(createSetupState(era, size, 150, players, seed * 31, { scenario: 'hold', objectives: 5 }).map, st.map);
      }
    }
  }
});

test('scenarios: King of the Hill is won at once by the first to hold the hill long enough', () => {
  const s = openState(2, 'hill');
  s.units = [unit('a', 'p0', 'infantry', s.objectives[0]), unit('z', 'p1', 'infantry', '15,11')];
  // #255: holding scores at the end of the holder's own turn.
  s.scores.p0 = HILL_TARGET - 2;
  const once = play(s, 0, {});
  assert.equal(once.state.finished, false, 'p0 scores, but not enough');
  assert.equal(once.state.scores.p0, HILL_TARGET - 1);
  assert.equal(resolvePlayerTurn({ ...s, current: 1 }, {}).state.scores.p0, HILL_TARGET - 2, 'nothing on p1\'s turn');
  s.scores.p0 = HILL_TARGET - 1;
  const r = play(s, 0, {});
  assert.equal(r.state.finished, true, 'p0 ends a turn on the hill');
  assert.deepEqual(r.state.result!.winners, ['p0']);
  assert.match(r.state.result!.reason, /hill/);
});

test('scenarios: Annihilation scores the point value of units destroyed or broken, for whoever brought them down', () => {
  const s = openState(2, 'annihilation');
  s.units = [unit('a', 'p0', 'heavy', '5,5'), unit('b', 'p1', 'scout', '6,5')];
  const r = play(s, 0, hit('a', 'b'));
  assert.deepEqual(scoreEvents(r.events).map((e) => [e.player, e.points, e.reason, e.unit]), [['p0', TEST_UNITS.scout.points, 'kill', 'b']]);
  // A unit destroyed by a free attack while disengaging scores for the enemy that made it.
  s.units = [unit('a', 'p0', 'scout', '5,5', { facing: facingToward('5,5', '6,5') }), unit('b', 'p1', 'heavy', '6,5', { facing: facingToward('6,5', '5,5') }), unit('c', 'p1', 'infantry', '15,11')];
  const fled = play(s, 0, { a: { path: ['4,5'] } });
  assert.deepEqual(scoreEvents(fled.events).map((e) => [e.player, e.points, e.unit]), [['p1', TEST_UNITS.scout.points, 'a']]);
});

test('scenarios: Capture the Flags scores for enemy flags held, not your own', () => {
  const s = openState(2, 'flags');
  const [own, theirs] = s.objectives;
  s.units = [unit('a', 'p0', 'infantry', theirs), unit('b', 'p0', 'infantry', own), unit('z', 'p1', 'infantry', '8,11')];
  const r = play(s, 0, {}); // #255: the end of p0's own turn
  assert.deepEqual(scoreEvents(r.events).map((e) => [e.player, e.points, e.reason, e.hex]), [['p0', FLAG_POINTS, 'flag', theirs]]);
  assert.deepEqual(scoreEvents(resolvePlayerTurn({ ...s, current: 1 }, {}).events), [], 'nothing for p0 on p1\'s turn');
});

// ---------------------------------------------------------------- random events (#176)

/** An open test battle with random events: every player has a key, and p0 is to draw. */
/** Each test player's secret (#176, #204). */
const testSecret = (i: number) => sha256hex(`secret ${i}`);
function eventsState(deck: 'mild' | 'full' = 'mild') {
  const s = openState(2);
  const secrets = s.players.map((_, i) => testSecret(i));
  s.events = { deck, keys: secrets.map(commitmentOf), roots: secrets.map(handRoot), last: '', active: [], drawn: false, hands: s.players.map(() => []), played: false, deferred: [] };
  return { s, secrets };
}

test('events: key chains (#176): a code fits its round and no other, and a later code can\'t be worked out', () => {
  assert.equal(sha256hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const secret = sha256hex('k');
  const key = commitmentOf(secret);
  for (const t of [1, 2, 7, 15]) assert.equal(checkCode(key, t, codeFor(secret, t)), true);
  assert.equal(checkCode(key, 3, codeFor(secret, 2)), false, 'the wrong round');
  assert.equal(checkCode(key, 1, codeFor(sha256hex('other'), 1)), false, 'someone else\'s');
  assert.equal(sha256hex(codeFor(secret, 4)), codeFor(secret, 3), 'each code hashes to the one before, so codes can be checked but not foreseen');
});

test('events: cards are drawn hidden into the hand, three at first, then one; one is played with its proof (#199, #204)', () => {
  const { s, secrets } = eventsState();
  assert.throws(() => resolvePlayerTurn(s, {}), /draw/);
  assert.throws(() => drawEvent(s, codeFor(secrets[1], s.turn)), /key/, 'not with another player\'s key');
  assert.throws(() => drawEvent(s, codeFor(secrets[0], s.turn + 1)), /key/, 'not with another round\'s code');
  const a = drawEvent(s, codeFor(secrets[0], s.turn));
  assert.deepEqual(drawEvent(s, codeFor(secrets[0], s.turn)), a, 'deterministic');
  assert.deepEqual(a.events[0], { type: 'draw', player: 'p0', count: FIRST_DRAW, round: s.turn }, 'the report says how many, not which');
  assert.equal(a.state.events!.hands[0].length, FIRST_DRAW, 'the first draw deals three');
  assert.ok(a.state.events!.hands[0].every((h) => !('card' in h)), 'the link holds where each card was drawn, not what it is');
  assert.equal(a.state.events!.last, codeFor(secrets[0], s.turn));
  assert.throws(() => drawEvent(a.state, codeFor(secrets[0], s.turn)), /No card/, 'one draw a turn');
  assert.throws(() => resolvePlayerTurn(a.state, {}), /must play/, 'a card must be played every turn (#226)');
  assert.ok(mustPlay(a.state));
  // The player works out their hand from their secret; nobody else can.
  const hand = handOf(a.state, 0, secrets[0]);
  assert.equal(hand.length, FIRST_DRAW);
  const other = handOf(a.state, 0, secrets[1]);
  assert.ok(other.some((h, i) => h.card !== hand[i].card || h.s !== hand[i].s), 'another key gives other secrets');
  assert.throws(() => playEvent(a.state, other[0]), /hand/, 'another key\'s proof fails');
  const lie = Object.keys(DECKS.mild).find((c) => c !== hand[0].card)!;
  assert.throws(() => playEvent(a.state, { ...hand[0], card: lie }), /hand/, 'a card that isn\'t the one drawn fails');
  const pick = hand.find((h) => h.card !== 'last')!;
  const played = playEvent(a.state, pick);
  assert.equal(played.state.events!.hands[0].length, HAND_SIZE, 'two are kept');
  assert.equal((played.events[0] as { card: string }).card, pick.card);
  assert.throws(() => playEvent(played.state, handOf(played.state, 0, secrets[0])[0]), /No card/, 'one card a turn');
  // Playing one card doesn't give away the others: the proof reveals only that card's secret.
  assert.ok(handOf(played.state, 0, secrets[0]).every((h) => h.s !== pick.s));
  let after = resolvePlayerTurn(played.state, {}).state;
  assert.equal(after.events!.drawn, false, 'the next player has a card to draw');
  const p1 = drawEvent(after, codeFor(secrets[1], after.turn)).state;
  after = resolvePlayerTurn(playEvent(p1, handOf(p1, 1, secrets[1]).find((h) => h.card !== 'last')!).state, {}).state;
  const again = drawEvent(after, codeFor(secrets[0], after.turn));
  assert.equal((again.events[0] as { count: number }).count, 1, 'then one a turn');
  assert.equal(again.state.events!.hands[0].length, HAND_SIZE + 1);
  // Every turn a draw and a play (#226): the hand is HAND_MAX when choosing and HAND_SIZE between turns.
  assert.equal(again.state.events!.hands[0].length, HAND_MAX);
  assert.ok(mustPlay(again.state) && canPlay(again.state));
  const second = playEvent(again.state, handOf(again.state, 0, secrets[0]).find((h) => h.card !== 'last')!).state;
  assert.equal(mustDraw(second), false, 'no draw mid-turn after playing (#223)');
  assert.equal(mustPlay(second), false, 'one card a turn');
  const kept = resolvePlayerTurn(second, {}).state;
  assert.equal(kept.events!.hands[0].length, HAND_SIZE, 'two kept between turns');
  // The cards held from before are the same cards: the hand is worked out from where each was drawn.
  assert.deepEqual(handOf(again.state, 0, secrets[0]).slice(0, HAND_SIZE).map((h) => h.card), handOf(played.state, 0, secrets[0]).map((h) => h.card));
  // Over many draws, each card comes up about as often as its share of the mild deck; none is Calm (#188).
  const seen: Record<string, number> = {}; let N = 0;
  for (let i = 0; i < 300; i++) {
    const x = eventsState();
    x.s.events!.last = sha256hex(`previous ${i}`);
    const d = drawEvent(x.s, codeFor(x.secrets[0], x.s.turn));
    for (const h of handOf(d.state, 0, x.secrets[0])) { seen[h.card] = (seen[h.card] ?? 0) + 1; N++; }
  }
  const total = Object.values(DECKS.mild).reduce((n, k) => n + k, 0);
  assert.deepEqual(Object.keys(seen).sort(), Object.keys(DECKS.mild).sort(), 'every card comes up, and nothing else');
  for (const [card, n] of Object.entries(DECKS.mild)) assert.ok(Math.abs(seen[card] / N - n / total) < 0.05, `${card}: ${seen[card]} of ${N}`);
});

/**
 * A state where the player to move holds `card` (a slot found that deals it from their test secret) and has drawn,
 * and the play that plays it (#199, #204).
 */
function holding(st: GameState, card: string): { state: GameState; play: CardPlay } {
  const x = structuredClone(st);
  const p = x.current;
  const secret = testSecret(p);
  x.events!.roots = x.players.map((_, i) => handRoot(testSecret(i)));
  x.events!.drawn = true;
  x.events!.played = false;
  for (let k = 0; k < 2000; k++) {
    const slot = { t: Math.max(1, x.turn), i: 0, r: sha256hex(`r ${card} ${k}`).slice(0, 16) };
    x.events!.hands[p] = [slot];
    const [h] = handOf(x, p, secret);
    if (h.card === card) return { state: x, play: h };
  }
  throw new Error(`no ${card}`);
}
const playHeld = (st: GameState, card: string) => { const h = holding(st, card); return playEvent(h.state, h.play); };

test('Hold back (#191): the player waits, the others move, their turn comes at the end of the round; the new order lasts (#259)', () => {
  const s3 = openState(3);
  s3.units = [unit('a', 'p0', 'infantry', '2,2'), unit('b', 'p1', 'infantry', '8,2'), unit('c', 'p2', 'infantry', '14,10')];
  s3.events = { deck: 'mild', keys: ['', '', ''], roots: [0, 1, 2].map((i) => handRoot(testSecret(i))), last: '', active: [], drawn: false, hands: [[], [], []], played: false, deferred: [] };
  s3.current = 0;
  const held = playHeld(s3, 'last');
  assert.equal(held.state.current, 1, 'the next player moves now');
  assert.deepEqual(turnOrder(held.state), [1, 2, 0]);
  assert.deepEqual(held.state.events!.deferred, [0]);
  assert.equal((held.events[0] as { effect?: boolean }).effect, true);
  assert.equal((held.events[0] as { note?: string }).note, 'p0|1,2,0', 'whose turn moved, and the order from now on (#202)');
  // p1 and p2 play (with a card each); then p0 gives orders without another card; then a new round, p0 last.
  let st = resolvePlayerTurn(playHeld(held.state, 'fresh').state, {}).state;
  assert.equal(st.current, 2);
  st = resolvePlayerTurn(playHeld(st, 'fresh').state, {}).state;
  assert.equal(st.current, 0);
  assert.equal(st.turn, s3.turn, 'still the same round');
  assert.equal(mustDraw(st) || canPlay(st), false, 'no second card on the held-back turn');
  st = resolvePlayerTurn(st, {}).state;
  assert.equal(st.turn, s3.turn + 1, 'the round ends with the held-back player');
  assert.equal(st.current, 1, 'the new order lasts (#259): p1 leads, and p0, who ended the round, moves last');
  assert.deepEqual(st.order, [1, 2, 0], 'never two turns in a row');
  assert.deepEqual(st.events!.deferred, []);
  // A round later the order is still the new one.
  st = resolvePlayerTurn(playHeld(st, 'fresh').state, {}).state;
  st = resolvePlayerTurn(playHeld(st, 'fresh').state, {}).state;
  st = resolvePlayerTurn(playHeld(st, 'fresh').state, {}).state;
  assert.equal(st.turn, s3.turn + 2);
  assert.deepEqual(st.order, [1, 2, 0]);
  assert.equal(st.current, 1);
  // The player who moves last already gains nothing (#249): they give orders at once, and the order stays.
  const last = playHeld({ ...s3, current: 2 }, 'last');
  assert.equal(last.state.current, 2);
  assert.equal((last.events[0] as { note?: string }).note, 'already last: no effect');
  assert.notEqual((last.events[0] as { effect?: boolean }).effect, true);
  const led = resolvePlayerTurn(last.state, {}).state;
  assert.equal(led.turn, s3.turn + 1, 'the round ends');
  assert.equal(led.current, 0, 'the next round starts in the seating order');
  assert.equal(led.order, undefined);
});

test('Hold back by the last player in a reordered round (playtest 15, #253): no one moves twice in the round', () => {
  // Round order p2, p0, p1 (p2 held back at the end of the round before); p2 and p0 have moved; p1, last, holds back.
  const s3 = openState(3);
  s3.units = [unit('a', 'p0', 'infantry', '2,2'), unit('b', 'p1', 'infantry', '8,2'), unit('c', 'p2', 'infantry', '14,10')];
  s3.events = { deck: 'mild', keys: ['', '', ''], roots: [0, 1, 2].map((i) => handRoot(testSecret(i))), last: '', active: [], drawn: false, hands: [[], [], []], played: false, deferred: [] };
  s3.order = [2, 0, 1];
  s3.current = 1;
  const held = playHeld(s3, 'last');
  assert.deepEqual(held.state.order, [2, 0, 1], 'the round\'s order is kept');
  assert.equal(held.state.current, 1, 'p1 gives orders now');
  const after = resolvePlayerTurn(held.state, {}).state;
  assert.equal(after.turn, s3.turn + 1, 'the round ends with p1, not with another turn for p2');
  assert.equal(after.current, 2, 'the order lasts into the next round (#259)');
});

test('nobody is knocked out (#249): a player with no units keeps their turns and can win; conceding can\'t win', () => {
  const s = openState(3);
  s.units = [unit('a', 'p0', 'heavy', '5,5', { facing: facingToward('5,5', '6,5') }), unit('z', 'p1', 'infantry', '6,5', { strength: 1, facing: 3 }), unit('c', 'p2', 'infantry', '15,11')];
  s.scores = { p0: 0, p1: 9, p2: 1 };
  s.armies = { p0: 'us', p1: 'us', p2: 'us' };
  s.map.terrain[1 * 16 + 8] = 'village'; // a town for new units (the starting zones lie off this small test map)
  s.datasheets = { ...TEST_UNITS, ...eraDatasheets(ERAS.ww2) };
  s.turn = s.turnLimit;
  const r = play(s, 0, { a: { path: [], target: 'z' } });
  assert.equal(r.events.some((e) => e.type === 'out'), false, 'no "out" event');
  assert.equal(r.state.finished, false);
  assert.equal(r.state.current, 1, 'p1, with no units, still takes their turn');
  // #268: with no event cards, p1 gets the cheapest unit of their army at the start of the turn.
  const came = r.events.filter((e) => e.type === 'reinforce');
  assert.deepEqual(came.map((e) => e.type === 'reinforce' && e.owner), ['p1']);
  assert.ok(r.state.units.some((u) => u.owner === 'p1' && u.strength > 0 && u.hex === '8,1'), 'in the town');
  assert.equal((r.events.find((e) => e.type === 'reinforce') as { unitType: string }).unitType,
    Object.entries(ERAS.ww2.armies.find((a) => a.id === 'us')!.units).sort((a, b) => a[1].points - b[1].points)[0][0], 'the cheapest');
  assert.deepEqual(boardView(r.state, null).eliminated, []);
  let st = r.state;
  while (!st.finished) st = resolvePlayerTurn(st, {}).state;
  assert.deepEqual(st.result!.winners, ['p1'], 'p1 can still win on points');
  const c = { ...openState(2), scores: { p0: 9, p1: 0 } };
  c.units = [unit('a', 'p0', 'infantry', '2,2'), unit('b', 'p1', 'infantry', '14,10')];
  const conceded = concede(c).state;
  assert.equal(conceded.finished, true);
  assert.deepEqual(conceded.result!.winners, ['p1'], 'a player who concedes can\'t win');
});

test('events: rain floods rivers and slows marsh; fog shortens fire; fresh orders add a hex of movement', () => {
  const s = openState();
  s.map.rivers = [edgeKey('4,5', '5,5')];
  s.map.terrain[5 * 16 + 6] = 'marsh';
  s.units = [unit('a', 'p0', 'heavy', '4,5'), unit('z', 'p1', 'infantry', '15,11')];
  const rainy = { ...s, events: { deck: 'mild' as const, keys: ['', ''], last: '', active: [{ card: 'rain', owner: 'p1', turns: 2 }], drawn: true, hands: [[], []], played: true, deferred: [] } };
  assert.equal(stepCost(s.map, '4,5', '5,5', 'rain'), Infinity, 'no ford in the rain');
  assert.equal(stepCost(s.map, '5,5', '6,5', 'rain'), TERRAIN.marsh.cost + RAIN_MARSH_COST);
  assert.equal(validateOrders(rainy, 'p0', { a: { path: ['5,5'] } }).ok, false, 'even as a first step');
  assert.match(validateOrders(rainy, 'p0', { a: { path: ['5,5'] } }).errors.join(), /flood/);
  assert.notDeepEqual(moveRoutes(rainy, rainy.units[0]).get('5,5')?.slice(0, 1), ['5,5'], 'it can only go round, not across');
  assert.equal(validateOrders(s, 'p0', { a: { path: ['5,5'] } }).ok, true, 'fordable in clear weather');
  // Fog: rifles (range 4) reach only 2 hexes.
  const shooter = unit('r', 'p0', 'rifle', '4,5', { facing: facingToward('4,5', '7,5') });
  const target = unit('b', 'p1', 'infantry', '7,5');
  const clear = { ...s, units: [shooter, target] };
  const foggy = { ...clear, events: { ...rainy.events, active: [{ card: 'fog', owner: 'p1', turns: 2 }] } };
  assert.equal(attackOptions(clear, 'r', '4,5').length, 1);
  assert.equal(attackOptions(foggy, 'r', '4,5').length, 0, 'three hexes away: out of range in fog');
  assert.equal(boardView(foggy, 'p0').units.find((u) => u.id === 'r')!.own && (boardView(foggy, 'p0').units.find((u) => u.id === 'r') as { range: number }).range, FOG_MAX_RANGE);
  assert.equal(boardView(foggy, 'p0').weather, 'fog');
  // Fresh orders: the drawing player's units move 1 further; the other side's don't.
  const fresh = { ...s, events: { ...rainy.events, active: [{ card: 'fresh', owner: 'p0', turns: 1 }] } };
  const far = moveReach(fresh, s.units[0]).length;
  assert.ok(far > moveReach(s, s.units[0]).length);
  assert.equal(moveReach(fresh, s.units[1]).length, moveReach(s, s.units[1]).length);
});

test('events: cards last their owner\'s turns; a new weather card replaces the old; reinforcements go to the last player', () => {
  const { s, secrets } = eventsState('full');
  // Find draws (by varying the code revealed before) that give each card.
  void secrets;
  const drawWith = (st: GameState, card: string) => playHeld(st, card);
  const rain = drawWith(s, 'rain');
  assert.deepEqual(rain.state.events!.active, [{ card: 'rain', owner: 'p0', turns: 2 }]);
  let st = resolvePlayerTurn(rain.state, {}).state; // p0's first turn of rain ends
  assert.deepEqual(st.events!.active, [{ card: 'rain', owner: 'p0', turns: 1 }]);
  const fog = drawWith(st, 'fog'); // p1 draws fog: it replaces the rain
  assert.deepEqual(fog.state.events!.active.map((a) => a.card), ['fog']);
  st = resolvePlayerTurn(fog.state, {}).state;
  const drums = drawWith(st, 'drums');
  st = resolvePlayerTurn(drums.state, {}).state; // p0's turn: the fog is p1's, and still in force
  assert.equal(weatherOf(st), 'fog');
  // Reinforcements (#235): the cheapest unit for anyone; in last place, the dearest up to REINFORCE_LAST_POINTS.
  const real = createSetupState('ww2', 'small', 150, [{ id: 'p0', side: 0 }, { id: 'p1', side: 1 }], 9, { events: 'full' });
  const behind: GameState = { ...real, phase: 'battle', turn: 1, events: { ...s.events! }, units: [unit('x', 'p0', 'infantry', zoneOf(real, 'p0')[0]), unit('y', 'p1', 'infantry', zoneOf(real, 'p1')[0])],
    datasheets: { ...real.datasheets, ...TEST_UNITS }, armies: { p0: 'us', p1: 'german' }, scores: { p0: 0, p1: 2 } };
  const r = drawWith(behind, 'reinforce');
  const both = r.events.filter((e) => e.type === 'reinforce') as { unit: string; hex: string; unitType: string }[];
  assert.equal(both.length, 2, 'two units (#249)');
  const arrived = both[0];
  const usUnits = Object.entries(ERAS.ww2.armies.find((a) => a.id === 'us')!.units).sort((a, b) => a[1].points - b[1].points);
  const dearest = [...usUnits].reverse().find(([, u]) => u.points <= REINFORCE_LAST_POINTS)![0];
  assert.equal(arrived.unitType, dearest, 'in last place, the dearest that fits');
  // #259, #261: in the free town nearest the army's main body (its points-weighted centre; here its only unit).
  const own = mainBody(behind, 'p0')!;
  assert.equal(own, behind.units[0].hex);
  assert.equal(terrainTypeAt(real.map, arrived.hex), townTerrain(real.map), 'in a town (ruins, in this era)');
  assert.equal(terrainTypeAt(real.map, both[1].hex), townTerrain(real.map));
  assert.notEqual(arrived.hex, both[1].hex, 'two towns');
  const towns = hexesWithin(own, TOWN_SEARCH).filter((h) => terrainTypeAt(real.map, h) === townTerrain(real.map) && h !== behind.units[1].hex);
  assert.equal(distance(arrived.hex, own), Math.min(...towns.map((h) => distance(h, own))), 'the nearest town to the army');
  assert.equal(both[1].unitType, usUnits[0][0], 'and the cheapest');
  assert.equal(r.state.units.length, behind.units.length + 2);
  const ahead = drawWith({ ...behind, scores: { p0: 2, p1: 0 } }, 'reinforce');
  const came = ahead.events.filter((e) => e.type === 'reinforce') as { unitType: string }[];
  assert.deepEqual(came.map((e) => e.unitType), [usUnits[0][0], usUnits[0][0]], 'the leader gets the two cheapest');
  // A discard (#249) cashes the card in for the cheapest unit, in the nearest town too (#259).
  const h = holding(behind, 'fresh');
  const dropped = playEvent(h.state, { ...h.play, x: 1 });
  const fresh = dropped.events.find((e) => e.type === 'reinforce') as { unitType: string; hex: string };
  assert.equal(fresh.unitType, usUnits[0][0]);
  assert.equal(terrainTypeAt(real.map, fresh.hex), townTerrain(real.map), 'in a town');
  assert.equal(dropped.state.units.length, behind.units.length + 1);
  assert.equal(inLastPlace({ ...behind, scores: { p0: 1, p1: 1 } }, 'p0'), false, 'not when tied');
});

// ---------------------------------------------------------------- advancing, pushing back, kill points (#173, #174, #175)

test('after combat: the strongest attacker next to it advances into a hex its target left (#173)', () => {
  const s = openState();
  // Two units attack a weak infantry at 6,5: the heavy (strength 6) is the strongest next to it.
  s.units = [unit('h', 'p0', 'heavy', '5,5', { facing: facingToward('5,5', '6,5') }), unit('i', 'p0', 'infantry', '6,4', { facing: facingToward('6,4', '6,5') }),
    unit('z', 'p1', 'infantry', '6,5', { strength: 1, facing: 3 }), unit('far', 'p1', 'infantry', '15,11')];
  const r = play(s, 0, { h: { path: [], target: 'z' }, i: { path: [], target: 'z' } });
  assert.ok(r.events.some((e) => e.type === 'destroyed'));
  const adv = r.events.find((e) => e.type === 'advance') as { unit: string; from: string; to: string };
  assert.deepEqual([adv.unit, adv.from, adv.to], ['h', '5,5', '6,5']);
  assert.equal(r.state.units.find((u) => u.id === 'h')!.hex, '6,5');
  // The preview's end hexes are where the moves end, before the advance: where the attack is made from.
  assert.equal(previewTurn({ ...s, current: 0 }, { h: { path: [], target: 'z' }, i: { path: [], target: 'z' } }).endHex.h, '5,5');
  // On an objective in Hold the Field, the advance plants the flag.
  const o = s.objectives[0];
  const near = neighbors(o).filter((h) => inBounds(h, 16, 12))[0];
  const s2 = { ...s, units: [unit('h', 'p0', 'heavy', near, { facing: facingToward(near, o) }), unit('z', 'p1', 'infantry', o, { strength: 1 }), unit('far', 'p1', 'infantry', '15,11')] };
  const r2 = play(s2, 0, { h: { path: [], target: 'z' } });
  assert.equal(r2.state.claims[0], 'p0', 'the advance plants the flag');
});

test('after combat: a unit losing more than three quarters of its strength is pushed back, and the attacker follows (#173)', () => {
  const s = openState();
  // Two attackers on a heavy down to 5 strength, whose morale holds (Rousing drums and a rallying heavy beside it).
  s.units = [unit('h', 'p0', 'heavy', '5,5', { facing: facingToward('5,5', '6,5') }), unit('g', 'p0', 'heavy', '6,4', { facing: facingToward('6,4', '6,5') }),
    unit('z', 'p1', 'heavy', '6,5', { facing: 3, strength: 5 }), unit('r', 'p1', 'heavy', '8,5', { facing: 3 }), unit('far', 'p1', 'infantry', '15,11')];
  s.events = { deck: 'mild', keys: ['', ''], last: '', active: [{ card: 'drums', owner: 'p1', turns: 2 }], drawn: true, hands: [[], []], played: true, deferred: [] };
  const r = play(s, 0, { h: { path: [], target: 'z' }, g: { path: [], target: 'z' } });
  const lost = r.events.filter((e): e is AttackEvent => e.type === 'attack' && e.target === 'z').reduce((n, e) => n + e.hits, 0);
  const z = r.state.units.find((u) => u.id === 'z')!;
  assert.ok(z.strength > 0 && lost > PUSHBACK_SHARE * 5, `it survives a heavy blow: ${lost} of 5 lost`);
  {
    const pb = r.events.find((e) => e.type === 'pushback') as { from: string; to: string };
    assert.equal(pb.from, '6,5');
    assert.equal(z.hex, pb.to);
    assert.ok(distance(pb.to, '5,5') > distance('6,5', '5,5') || distance(pb.to, '6,4') > distance('6,5', '6,4'), 'away from the strongest attacker');
    assert.ok(r.events.some((e) => e.type === 'advance' && e.to === '6,5'), 'an attacker follows');
  }
  // A light blow pushes nothing back.
  const light = play(s, 0, { h: { path: [], target: 'z' } });
  const one = light.events.filter((e): e is AttackEvent => e.type === 'attack' && e.target === 'z').reduce((n, e) => n + e.hits, 0);
  if (one <= PUSHBACK_SHARE * 6) assert.equal(light.events.some((e) => e.type === 'pushback'), false);
});

test('kill points: the unit\'s share of the scorer\'s army on the field, at least 1, and not in King of the Hill (#174, #175, #270)', () => {
  const s = openState();
  assert.equal(killPoints(25, 100), 1, 'even armies');
  assert.equal(killPoints(25, 50), 2, 'an underdog scores more for the same unit');
  assert.equal(killPoints(40, 50), 3, 'and more for a dear one');
  assert.equal(killPoints(25, 150), 1, 'at least 1');
  // p0: a 15-point scout (its whole army). p1: a 40-point heavy and a 20-point infantry.
  s.units = [unit('a', 'p0', 'scout', '5,5', { facing: facingToward('5,5', '6,5') }), unit('z', 'p1', 'heavy', '6,5', { strength: 1, facing: 3 }), unit('far', 'p1', 'infantry', '15,11')];
  const r = play(s, 0, { a: { path: [], target: 'z' } });
  const kills = scoreEvents(r.events).filter((e) => e.reason === 'kill');
  assert.deepEqual(kills.map((e) => [e.player, e.points, e.byArmy]), [['p0', Math.round(4 * 40 / 15), 15]], 'the heavy beside the scorer\'s 15-point army');
  // The same kill by a strong army (15 + 40 + 40 points) scores 4 × 40 / 95, rounded: 2.
  s.units.push(unit('big', 'p0', 'heavy', '1,1'), unit('big2', 'p0', 'heavy', '1,3'));
  assert.equal(scoreEvents(play(s, 0, { a: { path: [], target: 'z' } }).events).find((e) => e.reason === 'kill')!.points, Math.round(4 * 40 / 95));
  s.units = s.units.slice(0, 3);
  const hill = openState(2, 'hill');
  hill.units = s.units;
  assert.equal(scoreEvents(play(hill, 0, { a: { path: [], target: 'z' } }).events).some((e) => e.reason === 'kill'), false);
});

test('event cards (#273): played cards leave the deck; Charge!, Smoke and Marksmen', () => {
  const ev = { deck: 'mild' as const, used: ['digin', 'digin', 'fog'] };
  const full = deckFor(ev, 0);
  assert.equal(full.length, Object.values(DECKS.mild).reduce((n, k) => n + k, 0));
  assert.ok(Object.keys(DECKS.mild).every((c) => c in CARDS), 'every card in the deck is a card');
  assert.equal(deckFor(ev, 2).filter((c) => c === 'digin').length, 0, 'both Dig in played: none left');
  assert.equal(deckFor(ev, 3).length, full.length - 3);
  assert.equal(deckFor(ev, 1).filter((c) => c === 'digin').length, 1, 'a slot drawn after one play sees only that one gone');
  assert.equal(deckFor({ deck: 'mild', used: ['fog', 'fog'] }, 2).length, full.length - 1, 'a card with no copy left starts the deck again');
  // The new cards on the tally.
  const s = openState();
  s.map.terrain[5 * 16 + 9] = 'light_forest';
  const withCard = (card: string, owner: string) => ({ ...s, events: { deck: 'mild' as const, keys: ['', ''], last: '', active: [{ card, owner, turns: 1 }], drawn: true, hands: [[], []], played: true, deferred: [] } });
  const a = unit('a', 'p0', 'heavy', '5,5', { facing: 0 });
  const r = unit('r', 'p0', 'rifle', '6,5', { facing: 0 });
  const z = unit('z', 'p1', 'infantry', '6,5');
  const zf = unit('zf', 'p1', 'infantry', '9,5');
  const close = (st: GameState) => combatTally(st, a, '5,5', z).attack;
  assert.equal(close(withCard('charge', 'p0')), close(s) + 1, 'Charge!: +1 in close combat');
  assert.equal(close(withCard('charge', 'p1')), close(s), 'only for the side that played it');
  const fire = (st: GameState) => combatTally(st, r, '6,5', zf);
  assert.equal(fire(withCard('smoke', 'p1')).defence, fire(s).defence + 1, 'Smoke: +1 defence against fire');
  assert.equal(combatTally(withCard('smoke', 'p1'), a, '5,5', z).defence, combatTally(s, a, '5,5', z).defence, 'not in close combat');
  assert.equal(fire(withCard('marksmen', 'p0')).attack, fire(s).attack + 1, 'Marksmen: cover counts 1 less');
});

test('event cards (#188): weary troops, dig in, drums, steady aim and supply wagons', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'rifle', '4,5', { strength: 1 }), unit('z', 'p1', 'infantry', '15,11')];
  const withCard = (card: string, owner = 'p0') => ({ ...s, events: { deck: 'mild' as const, keys: ['', ''], last: '', active: [{ card, owner, turns: 1 }], drawn: true, hands: [[], []], played: true, deferred: [] } });
  const sheet = (st: GameState, id = 'a') => boardView(st, st.units.find((u) => u.id === id)!.owner).units.find((u) => u.id === id) as unknown as Datasheet;
  assert.equal(sheet(withCard('weary')).move, TEST_UNITS.rifle.move - 1);
  assert.equal(sheet(withCard('aim')).range, TEST_UNITS.rifle.range + 1);
  assert.equal(sheet(withCard('aim')).fire, TEST_UNITS.rifle.fire + 1, 'Steady aim: +1 fire too (#235)');
  assert.equal(sheet(withCard('digin')).defence, TEST_UNITS.rifle.defence + 1);
  assert.equal(sheet(withCard('drums')).morale, TEST_UNITS.rifle.morale + 2, 'Rousing drums: +2 (#235)');
  assert.equal(sheet(withCard('digin', 'p1')).defence, TEST_UNITS.rifle.defence, 'only the drawing player\'s units');
  // #261: two of the same card in force don't add up.
  const twice = withCard('digin');
  twice.events.active.push({ card: 'digin', owner: 'p0', turns: 2 }, { card: 'drums', owner: 'p0', turns: 2 }, { card: 'drums', owner: 'p0', turns: 1 });
  assert.equal(sheet(twice).defence, TEST_UNITS.rifle.defence + 1, 'two Dig in: +1, not +2');
  assert.equal(sheet(twice).morale, TEST_UNITS.rifle.morale + 2, 'two Rousing drums: +2, not +4');
  // Supply wagons: the most damaged unit regains 1.
  const { s: e } = eventsState();
  e.units = [unit('a', 'p0', 'rifle', '4,5', { strength: 1 }), unit('b', 'p0', 'heavy', '4,6', { strength: 5 }), unit('z', 'p1', 'infantry', '15,11')];
  const r = playHeld(e, 'supply');
  assert.equal(r.state.units.find((u) => u.id === 'a')!.strength, 2, 'every damaged unit regains 1 (#235)');
  assert.equal(r.state.units.find((u) => u.id === 'b')!.strength, 6);
  // With none damaged, the army digs in instead (#235).
  e.units = [unit('a', 'p0', 'rifle', '4,5'), unit('z', 'p1', 'infantry', '15,11')];
  const dug = playHeld(e, 'supply');
  assert.ok(dug.state.events!.active.some((a) => a.card === 'digin' && a.owner === 'p0'));
  // Weary troops lands on the next player, for their next turn (#235).
  const w = playHeld(e, 'weary');
  assert.ok(w.state.events!.active.some((a) => a.card === 'weary' && a.owner === 'p1' && a.turns === 1));
  assert.equal(w.state.events!.active.some((a) => a.card === 'weary' && a.owner === 'p0'), false, 'not on the player who played it');
});

test('advancing after combat is optional (#235): an attacker ordered to hold stays in its hex', () => {
  const s = openState();
  s.units = [unit('a', 'p0', 'heavy', '5,5', { facing: facingToward('5,5', '6,5') }), unit('z', 'p1', 'infantry', '6,5', { strength: 1, facing: 3 })];
  const go = resolvePlayerTurn(s, { a: { path: [], target: 'z' } });
  assert.equal(go.state.units.find((u) => u.id === 'a')!.hex, '6,5', 'by default it advances');
  const hold = resolvePlayerTurn(s, { a: { path: [], target: 'z', hold: true } });
  assert.equal(hold.state.units.find((u) => u.id === 'a')!.hex, '5,5', 'ordered to hold, it stays');
  assert.equal(hold.events.some((e) => e.type === 'advance'), false);
  assert.ok(hold.events.some((e) => e.type === 'destroyed'));
});

test('a strong defence doubles flank, rear and support (#259)', () => {
  const s = openState(2);
  // An open-ground target facing east (toward 6,5): attacked from its flank, with defence raised to 5 or more.
  const target = unit('t', 'p1', 'infantry', '5,5', { facing: facingToward('5,5', '6,5') });
  const flankHex = neighbors('5,5').find((h) => arcOf('5,5', target.facing, h) === 'flank' && terrainAt(s.map, h).defense === 0)!;
  const att = unit('a', 'p0', 'infantry', flankHex);
  s.units = [att, target];
  const weak = combatTally(s, att, flankHex, target, 1);
  const flank = (r: typeof weak) => r.tally.find((t) => t.label.startsWith('flank attack'))!;
  const support = (r: typeof weak) => r.tally.find((t) => t.label.startsWith('support'))!;
  const strongDef = { ...s, datasheets: { ...s.datasheets, infantry: { ...s.datasheets.infantry, defence: STRONG_DEFENCE } } };
  const strong = combatTally(strongDef, att, flankHex, target, 1);
  const total = (r: typeof weak) => r.tally.filter((t) => t.side === 'defence').reduce((n, t) => n + t.value, 0);
  if (total(weak) < STRONG_DEFENCE) {
    assert.equal(flank(weak).value, ARC_BONUS.flank);
    assert.equal(support(weak).value, SUPPORT_BONUS);
  }
  assert.ok(total(strong) >= STRONG_DEFENCE);
  assert.equal(flank(strong).value, ARC_BONUS.flank * 2, 'flank doubled');
  assert.match(flank(strong).label, /doubled: the defence is strong/);
  assert.equal(support(strong).value, SUPPORT_BONUS * 2, 'support doubled');
});

test('starting zones are one turn from the objective or from each other (#259)', () => {
  for (const size of ['small', 'medium', 'large']) for (const n of [2, 3, 4]) for (const scenario of ['hill', 'hold', 'annihilation', 'flags']) {
    const players = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, side: i }));
    const g = createSetupState('ww2', size, 150, players, 5, { scenario });
    const zones = players.map((p) => zoneOf(g, p.id));
    const near = Math.min(...zones.map((z, i) => Math.min(...z.map((h) => Math.min(
      ...(scenario === 'flags' ? g.objectives.filter((_, j) => j !== i) : g.objectives).map((o) => distance(h, o)),
      ...zones.filter((_, j) => j !== i).flat().map((k) => distance(h, k)))))));
    assert.equal(near, ONE_TURN, `${size}, ${n} players, ${scenario}: the nearest objective or enemy zone is one turn away`);
    // #261: objectives a turn apart, as near the centre as that allows; the size doesn't change the ground.
    if (scenario === 'hold') {
      const gap = Math.min(...g.objectives.flatMap((a, i) => g.objectives.filter((_, j) => j > i).map((b) => distance(a, b))));
      assert.ok(g.objectives.length < 2 || gap >= ONE_TURN, `${size}, ${n} players: objectives ${gap} apart`);
      const medium = createSetupState('ww2', 'medium', 150, players, 5, { scenario, objectives: g.objectives.length });
      assert.deepEqual(zoneOf(g, 'p0'), zoneOf(medium, 'p0'), `${size}, ${n} players: the zones depend on the players and objectives, not the size`);
    }
  }
});
