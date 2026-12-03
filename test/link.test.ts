import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, endTurn, concedeTurn, drawCard, deploy, readGame, encodeGame, verifyReplay, packState, turnsSince, linkLabel, type Game,
} from '../src/shared/game.js';
import { ERAS, zoneOf } from '../src/shared/setup.js';
import { randomBattleName, randomPlayerName } from '../src/shared/names.js';
import { encodeFragment, fromB64u, toB64u, LinkError } from '../src/shared/link.js';
import { terrainAt, elevationAt, neighboursOn } from '../src/shared/terrain.js';
import { codeFor, commitmentOf, sha256hex, handRoot } from '../src/shared/keys.js';
import { mustDraw, handOf } from '../src/shared/events.js';
import type { GameState, PlayerOrders } from '../src/shared/types.js';

/** Each player's secret for random events (#176): fixed for the tests (a browser makes a random one). */
const secretOf = (player: number) => sha256hex(`test player ${player}`);
/**
 * End the current player's turn: with events, draw with their code, then play a card from the hand (#199):
 * `card` if given, else the first that isn't Hold back.
 */
function turn(g: Game, orders: PlayerOrders, card?: string) {
  if (!mustDraw(g.state)) return endTurn(g, orders);
  const p = g.state.current;
  const code = codeFor(secretOf(p), g.state.turn);
  const hand = handOf(drawCard(g, code).state, p, secretOf(p)); // #204: the player's own, hidden hand
  return endTurn(g, orders, code, hand.find((h) => (card ? h.card === card : h.card !== 'last')) ?? hand[0]);
}

const NAMES = ['Alice', 'Bob', 'Cara', 'Dev'];
const newGame = (players: number, era = 'ww2', size = 'small', points = 150) =>
  createGame({ gameName: 'Test', era, size, points, players: NAMES.slice(0, players) });

/** The current player's deployment: the first army, cheapest units first, until the points run out. */
function autoDeploy(state: GameState) {
  const me = state.players[state.current].id;
  const taken = new Set(Object.values(state.armies));
  const army = ERAS[state.era].armies.find((a) => !taken.has(a.id))!;
  const types = Object.entries(army.units).sort((a, b) => a[1].points - b[1].points);
  const occupied = new Set(state.units.map((u) => u.hex));
  const free = zoneOf(state, me).filter((h) => !occupied.has(h) && !terrainAt(state.map, h).impassable);
  const units: { type: string; hex: string }[] = [];
  let spent = 0;
  for (const hex of free) {
    const [type, ds] = types[units.length % types.length];
    if (spent + ds.points > state.pointLimit) break;
    units.push({ type, hex });
    spent += ds.points;
  }
  return { army: army.id, units, key: commitmentOf(secretOf(state.current)), root: handRoot(secretOf(state.current)) };
}

/** Send a game through a link and read it back, as the next player would. */
const viaLink = async (g: Game) => readGame(`https://ludocia.github.io/BattleLines/#${await encodeGame(g.link)}`);

/** Set up a game and play turn 0 for everyone. */
async function deployedGame(players: number, era = 'ww2', size = 'small', points = 150) {
  let g = newGame(players, era, size, points);
  while (g.state.phase === 'deploy') g = await viaLink(deploy(g, autoDeploy(g.state)));
  return g;
}

/** Move every unit of the current player one step, where possible. */
function someOrders(state: GameState): PlayerOrders {
  const me = state.players[state.current].id;
  const taken = new Set(state.units.filter((u) => u.strength > 0).map((u) => u.hex));
  const orders: PlayerOrders = {};
  for (const u of state.units.filter((x) => x.owner === me && x.strength > 0)) {
    const step = neighboursOn(state.map, u.hex)
      .find((h) => !taken.has(h) && !terrainAt(state.map, h).impassable && terrainAt(state.map, h).cost <= state.datasheets[u.type].move
        && Math.abs(elevationAt(state.map, h) - elevationAt(state.map, u.hex)) <= state.datasheets[u.type].climb);
    if (step) { orders[u.id] = { path: [step] }; taken.add(step); }
  }
  return orders;
}

test('base64url round trip', () => {
  const bytes = new Uint8Array(300).map((_, i) => (i * 37) % 256);
  assert.deepEqual(fromB64u(toB64u(bytes)), bytes);
});

test('create: setup choices are kept, the players are shuffled, turn 0 starts', async () => {
  const g = newGame(4, 'napoleonic', 'medium', 200);
  assert.deepEqual([...g.link.players].sort(), [...NAMES].sort(), 'every player, in some order');
  assert.deepEqual([g.link.era, g.link.size, g.link.points], ['napoleonic', 'medium', 200]);
  assert.equal(g.state.phase, 'deploy');
  assert.equal(g.state.current, 0);
  const back = await viaLink(g);
  assert.deepEqual(packState(back.state), packState(g.state));
  assert.deepEqual(back.state.map, g.state.map, 'the map is rebuilt from the era, size and seed');
  // Over many games, every player sometimes goes first.
  const firsts = new Set(Array.from({ length: 60 }, () => newGame(3).link.players[0]));
  assert.equal(firsts.size, 3);
  assert.throws(() => createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 150, players: ['Solo'] }), /2–4 players/);
  assert.throws(() => createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 150, players: ['A', 'B', 'C', 'D', 'E'] }), /2–4 players/);
  assert.throws(() => createGame({ gameName: 'x', era: 'stone age', size: 'small', points: 150, players: ['A', 'B'] }), /era/);
  assert.throws(() => createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 123, players: ['A', 'B'] }), /point limit/);
});

test('turn 0 travels in the link: each player deploys in turn, then the battle begins', async () => {
  let g = newGame(3, 'napoleonic', 'small', 100);
  for (let i = 0; i < 3; i++) {
    assert.equal(g.state.phase, 'deploy');
    assert.match(linkLabel(g.link), new RegExp(`^Deploy-${g.link.players[i]}$`));
    g = await viaLink(deploy(g, autoDeploy(g.state)));
  }
  assert.equal(g.state.phase, 'battle');
  assert.equal(g.state.turn, 1);
  assert.equal(g.state.current, 0);
  assert.match(linkLabel(g.link), new RegExp(`^Round1-${g.link.players[0]}$`));
  assert.ok(g.state.players.every((p) => g.state.armies[p.id]), 'everyone has an army');
  for (const p of g.state.players) {
    const mine = g.state.units.filter((u) => u.owner === p.id);
    assert.ok(mine.length > 0);
    assert.ok(mine.reduce((n, u) => n + g.state.datasheets[u.type].points, 0) <= 100);
  }
  // Reports: the first player sees the other two deployments.
  assert.deepEqual(turnsSince(g.link, 0).map((r) => r.e[0].type), ['deploy', 'deploy']);
  assert.throws(() => deploy(g, autoDeploy(g.state)), /battle has already begun/);
});

test('damaged links give a clear error', async () => {
  const hash = await encodeGame(newGame(2).link);
  await assert.rejects(readGame(hash.slice(0, hash.indexOf('/') + 30)), /damaged or incomplete/);
  await assert.rejects(readGame('#not*base64'), /unexpected characters/);
  await assert.rejects(readGame(await encodeFragment({ v: 1 })), /different version/);
  await assert.rejects(readGame(await encodeFragment({ ...newGame(2).link, era: 'nowhere' })), LinkError);
});

test('turns pass between players; reports show what happened since your last turn', async () => {
  let g = await deployedGame(3);
  for (let i = 0; i < 3; i++) g = await viaLink(turn(g, someOrders(g.state)));
  assert.equal(g.state.turn, 2);
  assert.equal(g.state.current, 0);
  const since = turnsSince(g.link, 0);
  assert.deepEqual(since.map((r) => r.p), [1, 2], "player 1 sees players 2 and 3's turns");
  assert.ok(since.every((r) => r.e.some((e) => e.type === 'move')));
});

test('each player can check the others\' turns by replay, deployment included; altered links are caught', async () => {
  let g = newGame(3);
  const remembered: Record<number, ReturnType<typeof packState>> = {};
  for (let i = 0; i < 9; i++) {
    const me = g.state.current;
    assert.equal(verifyReplay(g.link, remembered[me] ?? null), i < 3 ? 'unknown' : 'verified', `turn ${i}`);
    const ended = g.state.phase === 'deploy' ? deploy(g, autoDeploy(g.state)) : turn(g, someOrders(g.state));
    remembered[me] = packState(ended.state);
    g = await viaLink(ended);
  }
  const tampered = structuredClone(g.link);
  tampered.s.u[0][5] = 1; // knock a unit's strength down
  assert.equal(verifyReplay(tampered, remembered[g.state.current]), 'mismatch');
});

test('same link + same orders = same result (there are no dice)', async () => {
  const g = await deployedGame(2);
  const a = await viaLink(g);
  const b = await viaLink(g);
  const orders = someOrders(a.state);
  assert.deepEqual(turn(a, orders).link, turn(b, orders).link);
});

test('the game ends at the turn limit', async () => {
  let g = await deployedGame(2);
  for (let i = 0; i < 40 && !g.state.finished; i++) g = await viaLink(turn(g, {}));
  assert.ok(g.state.finished);
  assert.ok(g.state.result);
  assert.equal(linkLabel(g.link), 'Final');
  assert.throws(() => endTurn(g, {}), /over/);
});

test('link labels: names reduced to letters and digits, ignored when reading', async () => {
  const g = createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 100, players: ['Zoë O\'Neil', '***'] });
  assert.ok(['Deploy-ZoeONeil', 'Deploy-Player1', 'Deploy-Player2'].includes(linkLabel(g.link)));
  const data = (await encodeGame(g.link)).split('/')[1];
  assert.deepEqual((await readGame(`#${data}`)).link, g.link);
  assert.deepEqual((await readGame(`#Round9-Mallory/${data}`)).link, g.link);
});

test('link sizes stay short', async () => {
  const rows: string[] = [];
  for (const [size, players, points] of [['small', 2, 150], ['medium', 4, 200], ['large', 2, 300], ['large', 4, 300]] as const) {
    let g = await deployedGame(players, 'ww2', size, points);
    for (let i = 0; i < players * 3; i++) g = await viaLink(turn(g, someOrders(g.state)));
    const units = g.state.units.length;
    const url = `https://ludocia.github.io/BattleLines/#${await encodeGame(g.link)}`;
    rows.push(`${size} map, ${players} players, ${points} points (${units} units) after 3 rounds: ${url.length} chars`);
    assert.ok(url.length < 4000, `${size} ${players}p link is ${url.length} chars`);
  }
  console.log(rows.join('\n'));
});

test('scenarios travel in the link: scenario, rounds and objectives are kept (#37)', async () => {
  const g = createGame({ gameName: 'S', era: 'ww2', size: 'medium', points: 150, players: ['A', 'B'], scenario: 'decisive', rounds: 6, objectives: 1 });
  const back = await readGame(await encodeGame(g.link));
  assert.deepEqual([back.state.scenario, back.state.turnLimit, back.state.objectives.length], ['decisive', 6, 1]);
  const flags = await readGame(await encodeGame(createGame({ gameName: 'F', era: 'napoleonic', size: 'small', points: 100, players: ['A', 'B', 'C'], scenario: 'flags' }).link));
  assert.deepEqual(flags.state.objectiveOwners, ['p0', 'p1', 'p2']);
  const plain = createGame({ gameName: 'P', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'] });
  assert.deepEqual([plain.state.scenario, plain.state.turnLimit], ['hold', 10], 'defaults: Hold the Field, the map size\'s rounds');
  assert.throws(() => createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'], scenario: 'nope' }), /scenario/);
  assert.throws(() => createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'], rounds: 7 }), /rounds/);
  assert.throws(() => createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'], rounds: 6 }), /rounds/, 'at least 8 on a Small map (#109)');
  assert.equal(createGame({ gameName: 'x', era: 'ww2', size: 'medium', points: 150, players: ['A', 'B'], rounds: 6 }).state.turnLimit, 6);
});

test('random era-appropriate battle and player names (#54, #55)', () => {
  for (const era of ['napoleonic', 'ww2']) {
    const names = Array.from({ length: 300 }, () => randomBattleName(era));
    // Random names: 150 is well below the lowest seen in 20,000 trials (185 for ww2), so chance can't fail it (#69).
    assert.ok(new Set(names).size > 150, `${era}: a wide range of battle names`);
    assert.ok(!names.some((n) => n.includes("s's ")), 'possessives read naturally');
    const commanders = Array.from({ length: 200 }, () => randomPlayerName(era));
    assert.ok(new Set(commanders).size > 60, `${era}: a wide range of commanders`);
    for (const c of commanders) assert.match(c, /^(Marshal|General|Colonel|Major|Captain|Brigadier|Lieutenant|Sergeant) \S/);
    assert.ok(commanders.every((c) => c.length <= 30), 'commanders fit the name box');
    // Names in one game are different.
    const four: string[] = [];
    for (let i = 0; i < 4; i++) four.push(randomPlayerName(era, four));
    assert.equal(new Set(four.map((n) => n.split(' ').slice(1).join(' '))).size, 4);
  }
  assert.ok(Array.from({ length: 200 }, () => randomBattleName('ww2')).some((n) => /^Operation |(Hill|Point|Height) \d+$/.test(n)), 'WW2 names include operations and hills');
  assert.ok(!Array.from({ length: 200 }, () => randomBattleName('napoleonic')).some((n) => /^Operation |(Hill|Point|Height) \d+$/.test(n)), 'Napoleonic names do not');
  const g = createGame({ gameName: '  ', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'] });
  assert.notEqual(g.link.name, 'Untitled battle');
  assert.equal(createGame({ gameName: 'My battle', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'] }).link.name, 'My battle');
});

test('Hold the Field flags (#127) travel in the link', async () => {
  const g = await deployedGame(2);
  const state = structuredClone(g.state);
  state.claims = state.objectives.map((_, i) => (i === 0 ? state.players[1].id : null));
  g.link.s = packState(state);
  const back = await viaLink(g);
  assert.deepEqual(back.state.claims, state.claims);
  const none = await deployedGame(2);
  assert.equal(none.link.s.o, undefined, 'left out while there are no flags');
});

test('the map draw travels in the link (#141), and a link naming an impossible draw is refused', async () => {
  const g = newGame(2);
  assert.equal(typeof g.link.mt, 'number');
  const back = await viaLink(g);
  assert.deepEqual(back.state.map, g.state.map);
  const bad = structuredClone(g); bad.link.mt = 9999;
  await assert.rejects(viaLink(bad), LinkError);
});

test('conceding (#143): with two players the other wins at once; with three the battle goes on; the replay checks it', async () => {
  const g = await deployedGame(2);
  const me = g.state.current;
  const remembered = packState(g.state);
  const c = concedeTurn(g);
  assert.equal(c.events[0].type, 'concede');
  assert.equal(c.state.finished, true);
  assert.deepEqual(c.state.result?.winners, [c.state.players[1 - me].id]);
  assert.equal(c.state.result?.reason, 'The other side conceded.');
  const back = await viaLink(c);
  assert.equal(back.state.finished, true);
  assert.equal(verifyReplay(back.link, remembered), 'verified', 'a concession replays like any turn');
  const three = await deployedGame(3);
  const c3 = await viaLink(concedeTurn(three));
  assert.equal(c3.state.finished, false, 'two armies remain');
  assert.ok(!c3.state.units.some((u) => u.owner === three.state.players[three.state.current].id && u.strength > 0), 'the conceding army has left');
  assert.notEqual(c3.state.current, three.state.current);
});

test('random events (#176): on by default (mild), each turn draws a card with the player\'s code, and replays check it', async () => {
  let g = await deployedGame(2);
  assert.equal(g.link.ev, 'mild');
  assert.equal(g.state.events?.keys.every((k) => /^[0-9a-f]{64}$/.test(k)), true, 'every player\'s key commitment, made as they deployed');
  assert.throws(() => endTurn(g, {}), /key/, 'a turn needs the player\'s code');
  const mine = packState(g.state);
  const first = turn(g, {});
  assert.deepEqual(first.events.slice(0, 2).map((e) => e.type), ['draw', 'card'], 'the draw and the card played come first in the turn\'s report');
  assert.match(first.link.h.at(-1)!.k ?? '', /^[0-9a-f]{64}$/, 'the code travels with the turn');
  assert.ok(first.link.h.at(-1)!.c?.path.length, 'and the card played, with its proof (#199, #204)');
  assert.equal(first.state.events!.hands[0].length, 2, 'the hand travels in the link');
  assert.ok(!JSON.stringify(first.link.s).includes(handOf(first.state, 0, secretOf(0))[0].card), 'but not what the cards are');
  g = await viaLink(first);
  assert.equal(verifyReplay(g.link, mine), 'verified');
  const forged = structuredClone(g.link);
  forged.h.at(-1)!.k = codeFor(secretOf(1), 1);
  assert.equal(verifyReplay(forged, mine), 'mismatch', 'someone else\'s code doesn\'t replay');
  // #245: a remembered position older than the link's history (a turn sent without Copy, Email or Share): no turn
  // follows on from it, so it can't be checked, which is not the same as altered.
  const older = { ...mine, t: mine.t - 1 };
  assert.equal(verifyReplay(g.link, older), 'unknown', 'nothing to replay from an older position');
  const swapped = structuredClone(g.link);
  swapped.h.at(-1)!.c = { ...swapped.h.at(-1)!.c!, card: swapped.h.at(-1)!.c!.card === 'rain' ? 'fog' : 'rain' };
  assert.equal(verifyReplay(swapped, mine), 'mismatch', 'nor a card the player didn\'t hold or didn\'t play');
  assert.equal(createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'], events: 'none' }).link.ev, undefined);
  const none = createGame({ gameName: 'x', era: 'ww2', size: 'small', points: 150, players: ['A', 'B'], events: 'none' });
  assert.equal(none.state.events, undefined, 'a game without events needs no keys');
});

test('a card can be discarded unseen instead of played (#242): it does nothing, and the link names only its place', async () => {
  let g = await deployedGame(2);
  const mine = packState(g.state);
  const p = g.state.current;
  const code = codeFor(secretOf(p), g.state.turn);
  const hand = handOf(drawCard(g, code).state, p, secretOf(p));
  const ended = endTurn(g, {}, code, { ...hand[1], x: 1 });
  assert.deepEqual(ended.link.h.at(-1)!.c, { j: 1, x: 1 }, 'no card, secret or proof in the link');
  const card = ended.events.find((e) => e.type === 'card');
  assert.deepEqual(card, { type: 'card', player: g.state.players[p].id, card: '', round: g.state.turn, discard: true });
  assert.equal(ended.state.events!.hands[p].length, hand.length - 1, 'the card has left the hand');
  assert.deepEqual(handOf(ended.state, p, secretOf(p)).map((h) => h.card), hand.filter((_, i) => i !== 1).map((h) => h.card), 'the others are kept');
  assert.deepEqual(ended.state.events!.active, [], 'and nothing is in force');
  g = await viaLink(ended);
  assert.equal(verifyReplay(g.link, mine), 'verified', 'the discard replays');
});

test('Hold back through the link (#191): the turn waits, the order changes, and every step replays', async () => {
  // The first player holds Hold back (their hand put there for the test, and the link made to match).
  {
    let g = await deployedGame(3);
    const first = g.state.current;
    // A slot that deals Hold back from this player's key (from a later round, so it can't clash with this draw).
    for (let k = 0; ; k++) {
      g.state.events!.hands[first] = [{ t: 5, i: 0, r: sha256hex(`r ${k}`).slice(0, 16) }, { t: 5, i: 1, r: 'ab' }];
      if (handOf(g.state, first, secretOf(first))[0].card === 'last') break;
    }
    g = { ...g, link: { ...g.link, s: packState(g.state) } };
    const code = codeFor(secretOf(first), g.state.turn);
    const mine = packState(g.state);
    const hold = handOf(drawCard(g, code).state, first, secretOf(first))[0];
    const held = endTurn(g, {}, code, hold);
    assert.equal(held.link.h.at(-1)!.o, undefined, 'no orders yet');
    assert.notEqual(held.state.current, first);
    g = await viaLink(held);
    assert.deepEqual(g.state.order?.at(-1), first, 'the order travels in the link');
    assert.equal(verifyReplay(g.link, mine), 'verified');
    const second = turn(g, {});
    const secondSent = packState(second.state); // what the second player's browser keeps when they send
    g = await viaLink(second);
    g = await viaLink(turn(g, {}));
    assert.equal(g.state.current, first, 'their turn at the end of the round');
    assert.equal(mustDraw(g.state), false, 'without another card');
    g = await viaLink(turn(g, {}));
    assert.equal(g.state.turn, 2);
    assert.equal(verifyReplay(g.link, secondSent), 'verified', 'the next player\'s check replays the turns since theirs, the held-back one included');
  }
});

test('two held-back turns in a round replay cleanly from each player\'s own position (#211)', async () => {
  // As in playtest 10: the first player moves; the second holds back; the third holds back too, so the second's
  // held-back turn comes next, then the third's.
  let g = await deployedGame(3);
  const [x, a, b] = [g.state.current, (g.state.current + 1) % 3, (g.state.current + 2) % 3];
  for (const p of [a, b]) {
    for (let k = 0; ; k++) {
      g.state.events!.hands[p] = [{ t: 7, i: 0, r: sha256hex(`r ${p} ${k}`).slice(0, 16) }, { t: 7, i: 1, r: 'cd' }];
      if (handOf(g.state, p, secretOf(p))[0].card === 'last') break;
    }
  }
  g = { ...g, link: { ...g.link, s: packState(g.state) } };
  const holdBack = (y: typeof g) => {
    const p = y.state.current;
    const code = codeFor(secretOf(p), y.state.turn);
    const hold = handOf(drawCard(y, code).state, p, secretOf(p)).find((h) => h.card === 'last')!;
    return endTurn(y, {}, code, hold);
  };
  g = await viaLink(turn(g, {}));
  assert.equal(g.state.current, a);
  g = await viaLink(holdBack(g));
  assert.equal(g.state.current, b);
  const bHeld = holdBack(g);
  const bSent = packState(bHeld.state); // what B's browser keeps
  g = await viaLink(bHeld);
  assert.equal(g.state.current, a, 'A\'s held-back turn next');
  g = await viaLink(endTurn(g, {}));
  assert.equal(g.state.current, b, 'then B\'s, the last');
  assert.equal(verifyReplay(g.link, bSent, b), 'verified', 'B\'s check replays only the turns after B\'s own');
  assert.equal(verifyReplay(g.link, bSent), 'mismatch', 'matching by round and player alone fails, as in playtest 10');
  void x;
});
