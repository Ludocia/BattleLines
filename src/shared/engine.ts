// Rules engine: pure functions only (no I/O, no clock, no randomness). There are no dice: the
// same position and orders always give the same result, so the page can show a player exactly
// what their orders will do before they end their turn.
//   resolvePlayerTurn(state, orders) -> { state, events }
// The movement/combat/scoring numbers below are PLACEHOLDERS until the rules are written.
import { neighbors, distance, line, isFacing, facingToward, arcOf } from './hex.js';
import { terrainAt, elevationAt, onMap, neighboursOn, stepCost, stepProblem, hasRiver, hasBridge, fordsRiver, RIVER_ATTACK, BRIDGE_ATTACK } from './terrain.js';
import { HILL_TARGET, FLAG_POINTS, holdFlagPoints } from './setup.js';
import { armyCentre, withEvents, weatherOf, mustDraw, mustPlay, endOfTurnEvents, turnOrder, nextRoundOrder, inBattle, reinforceAtZone, cardName } from './events.js';
import type {
  AttackEvent, Datasheet, Facing, GameEvent, GameState, MoraleEvent, ScoreEvent, TallyLine, HexKey, PlayerId, PlayerOrders, PlayerView, Unit, UnitId, VisibleUnit,
} from './types.js';

const alive = (state: GameState): Unit[] => state.units.filter((u) => u.strength > 0);
/** A unit's datasheet, with any random event cards in force applied (#176). */
const stats = (state: GameState, unit: { type: string; owner?: PlayerId }): Datasheet => withEvents(state, unit, state.datasheets[unit.type]);

// ---------------------------------------------------------------- line of sight

/** Whether a unit at fromHex can see toHex (for rules such as ranged fire; there is no fog of war). */

export function canSee(state: GameState, fromHex: HexKey, toHex: HexKey, sight: number): boolean {
  if (distance(fromHex, toHex) > sight) return false;
  const path = line(fromHex, toHex);
  for (let i = 1; i < path.length - 1; i++) {
    if (terrainAt(state.map, path[i]).blocksSight) return false;
  }
  return true;
}

// ---------------------------------------------------------------- orders

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  /** Only the valid, non-empty orders. */
  orders: PlayerOrders;
}

/** Checks orders submitted by a player. Input is untrusted (it comes from the browser). */
export function validateOrders(state: GameState, playerId: PlayerId, orders: unknown): ValidationResult {
  const errors: string[] = [];
  const clean: PlayerOrders = {};
  const entries = orders && typeof orders === 'object' ? Object.entries(orders as Record<string, unknown>) : [];
  for (const [unitId, order] of entries) {
    const unit = state.units.find((u) => u.id === unitId);
    if (!unit || unit.owner !== playerId || unit.strength <= 0) {
      errors.push(`${unitId}: not your unit`);
      continue;
    }
    const rawPath = (order as { path?: unknown } | null)?.path;
    const path = Array.isArray(rawPath) ? rawPath.map(String) : [];
    let mp = stats(state, unit).move;
    let prev = unit.hex;
    let ok = true;
    for (const [i, h] of path.entries()) {
      if (!onMap(state.map, h) || !neighbors(prev).includes(h)) {
        errors.push(`${unit.name}: path is not continuous`);
        ok = false;
        break;
      }
      const rise = elevationAt(state.map, h) - elevationAt(state.map, prev);
      if (Math.abs(rise) > stats(state, unit).climb) {
        errors.push(`${unit.name}: can't ${rise > 0 ? 'climb' : 'descend'} ${Math.abs(rise)} levels in one step (climb ${stats(state, unit).climb})`);
        ok = false;
        break;
      }
      const t = terrainAt(state.map, h);
      if (t.impassable) { errors.push(`${unit.name}: cannot enter ${t.name}`); ok = false; break; }
      const problem = stepProblem(state.map, prev, h, i, mp, weatherOf(state)); // slow ground, roads, rivers and climbs, weather (#176)
      if (problem) { errors.push(`${unit.name}: ${problem}`); ok = false; break; }
      mp -= stepCost(state.map, prev, h, weatherOf(state));
      prev = h;
    }
    const facing = (order as { facing?: unknown } | null)?.facing;
    if (facing !== undefined && facing !== null && !isFacing(facing)) {
      errors.push(`${unit.name}: facing must be 0-5`);
      ok = false;
    }
    const target = (order as { target?: unknown } | null)?.target;
    if (target !== undefined && target !== null) {
      const t = state.units.find((u) => u.id === target);
      if (!t || t.owner === playerId || t.strength <= 0) { errors.push(`${unit.name}: can only target an enemy unit`); ok = false; }
    }
    if (ok && (path.length || isFacing(facing) || typeof target === 'string')) {
      const hold = (order as { hold?: unknown } | null)?.hold === true && typeof target === 'string';
      clean[unitId] = { path, ...(isFacing(facing) ? { facing } : {}), ...(typeof target === 'string' ? { target } : {}), ...(hold ? { hold: true as const } : {}) };
    }
  }
  return { ok: errors.length === 0, errors, orders: clean };
}

// ---------------------------------------------------------------- resolution

function enemiesAdjacent(units: Unit[], unit: Unit): Unit[] {
  const adj = new Set(neighbors(unit.hex));
  return units.filter((o) => o.owner !== unit.owner && o.strength > 0 && adj.has(o.hex));
}

interface Mover {
  unit: Unit;
  path: HexKey[];
  mp: number;
  traversed: HexKey[];
  stopped: boolean;
  reason: string | null;
  /** Facing before moving, in case the unit is bumped back to where it started. */
  startFacing: Facing;
}

/**
 * The enemies whose front hexes include `hex`: `hex` is next to them, on one of their front three
 * hexsides (#33). A unit entering such a hex is engaged and stops; leaving one draws a free attack.
 */
export function engagedBy(state: GameState, owner: PlayerId, hex: HexKey): Unit[] {
  const adj = new Set(neighbors(hex));
  return alive(state).filter((o) => o.owner !== owner && adj.has(o.hex) && arcOf(o.hex, o.facing, hex) === 'front');
}

function resolveMovement(state: GameState, ordersByPlayer: Record<PlayerId, PlayerOrders>, events: GameEvent[], struck: Set<UnitId>): void {
  const units = alive(state);
  const byId = new Map(units.map((u) => [u.id, u]));
  const movers = new Map<UnitId, Mover>();
  for (const orders of Object.values(ordersByPlayer)) {
    for (const [unitId, order] of Object.entries(orders)) {
      const u = byId.get(unitId);
      if (!u || !order.path.length) continue;
      movers.set(unitId, { unit: u, path: [...order.path], mp: stats(state, u).move,
        traversed: [u.hex], stopped: false, reason: null, startFacing: u.facing });
    }
  }
  const stop = (m: Mover, reason: string) => { if (!m.stopped) { m.stopped = true; m.reason = reason; } };
  const maxImpulses = Math.max(0, ...[...movers.values()].map((m) => m.path.length));

  for (let impulse = 0; impulse < maxImpulses; impulse++) {
    const active = [...movers.values()].filter((m) => !m.stopped && m.path.length);
    if (!active.length) break;
    const occupant = new Map(units.filter((u) => u.strength > 0).map((u) => [u.hex, u]));

    // Everyone declares the hex they want to enter this impulse.
    const wants = new Map<HexKey, Mover[]>();
    for (const m of active) {
      const next = m.path[0];
      if (!wants.has(next)) wants.set(next, []);
      wants.get(next)!.push(m);
    }
    // Friendly units may pass through each other (#23); only enemies block the way.
    const accepted = new Set<Mover>();
    for (const [hex, ms] of [...wants].sort(([a], [b]) => a.localeCompare(b))) {
      const owners = new Set(ms.map((m) => m.unit.owner));
      if (owners.size > 1) {
        for (const m of ms) stop(m, 'clash');
        events.push({ type: 'clash', hex, units: ms.map((m) => m.unit.id) });
        continue;
      }
      for (const m of ms) {
        const occ = occupant.get(hex);
        if (occ && occ.owner !== m.unit.owner) stop(m, 'blocked by enemy');
        else accepted.add(m);
      }
    }
    // Disengaging (#33): each enemy whose front hexes the unit is leaving makes a free close-combat
    // attack on it first. Hits land at once; a unit destroyed this way goes no further.
    for (const m of [...accepted].sort((a, b) => a.unit.id.localeCompare(b.unit.id))) {
      for (const e of engagedBy(state, m.unit.owner, m.unit.hex).sort((a, b) => a.id.localeCompare(b.id))) {
        const result = combatTally(state, e, e.hex, m.unit);
        events.push({ type: 'attack', attacker: e.id, attackerOwner: e.owner, attackerType: e.type, attackerHex: e.hex,
          target: m.unit.id, targetOwner: m.unit.owner, targetType: m.unit.type, targetHex: m.unit.hex, ...result, free: true });
        if (!result.hits) continue;
        struck.add(m.unit.id);
        m.unit.strength = Math.max(0, m.unit.strength - result.hits);
        if (m.unit.strength === 0) {
          events.push({ type: 'destroyed', unit: m.unit.id, owner: m.unit.owner, unitType: m.unit.type, hex: m.unit.hex });
          accepted.delete(m);
          m.stopped = true;
          m.path = [];
          break;
        }
      }
    }
    for (const m of accepted) {
      const hex = m.path.shift()!;
      m.mp -= stepCost(state.map, m.unit.hex, hex, weatherOf(state));
      m.unit.facing = facingToward(m.unit.hex, hex);
      m.unit.hex = hex;
      m.traversed.push(hex);
    }
    // Engaging (#33): a unit that enters an enemy's front hexes stops there.
    for (const m of accepted) {
      if (m.stopped || !m.path.length) continue;
      const by = engagedBy(state, m.unit.owner, m.unit.hex);
      if (by.length) stop(m, `engaged by ${by.map((e) => e.name).join(' and ')}`);
    }
  }

  // No two friendly units may end their moves in the same hex. A unit that didn't move keeps its
  // hex; otherwise the one that got there first does (ties: roster order), and the other steps back
  // along its route to the last hex where it can stop.
  const rank = new Map(state.units.map((u, i) => [u.id, i]));
  for (;;) {
    const at = new Map<HexKey, { unit: Unit; arrived: number }[]>();
    for (const u of units.filter((x) => x.strength > 0)) { // a unit destroyed while disengaging takes no room
      const m = movers.get(u.id);
      const entry = { unit: u, arrived: m ? m.traversed.length - 1 : -1 };
      if (!at.has(u.hex)) at.set(u.hex, []);
      at.get(u.hex)!.push(entry);
    }
    const crowded = [...at.values()].filter((list) => list.length > 1);
    if (!crowded.length) break;
    for (const list of crowded) {
      list.sort((a, b) => a.arrived - b.arrived || rank.get(a.unit.id)! - rank.get(b.unit.id)!);
      for (const { unit } of list.slice(1)) {
        const m = movers.get(unit.id)!; // only units that moved can be bumped (start hexes never overlap)
        m.traversed.pop();
        unit.hex = m.traversed[m.traversed.length - 1];
        unit.facing = m.traversed.length > 1 ? facingToward(m.traversed[m.traversed.length - 2], unit.hex) : m.startFacing;
        m.stopped = true;
        m.reason = 'no room to stop further on (a friendly unit is there)';
      }
    }
  }

  // Units turn to their ordered facing at the end of movement (PLACEHOLDER: turning is free,
  // even for units halted by contact). Otherwise a unit that moved faces the way it moved, or, where an enemy
  // could attack it, takes the best defensive stance (#268).
  for (const orders of Object.values(ordersByPlayer)) {
    for (const [unitId, order] of Object.entries(orders)) {
      const u = byId.get(unitId);
      if (u && order.facing !== undefined && u.facing !== order.facing) {
        u.facing = order.facing;
        if (!movers.has(unitId)) events.push({ type: 'turn', unit: u.id, owner: u.owner, unitType: u.type, hex: u.hex, facing: u.facing });
      }
    }
  }

  const facingFree = [...movers.values()].filter((m) => m.traversed.length > 1 && m.unit.strength > 0
    && ordersByPlayer[m.unit.owner]?.[m.unit.id]?.facing === undefined);
  if (facingFree.length) {
    const threats = new Map<PlayerId, Record<HexKey, Threat[]>>();
    for (const m of facingFree) {
      if (!threats.has(m.unit.owner)) threats.set(m.unit.owner, threatsTo(state, m.unit.owner));
      m.unit.facing = autoFacing(state, m.unit, m.unit.facing, threats.get(m.unit.owner)![m.unit.hex] ?? []);
    }
  }

  for (const m of movers.values()) {
    if (m.traversed.length > 1) {
      events.push({ type: 'move', unit: m.unit.id, owner: m.unit.owner, unitType: m.unit.type, path: m.traversed, facing: m.unit.facing });
    }
    // A unit destroyed by a free attack as it left is reported as destroyed, not as halted (#71).
    if (m.stopped && m.reason && m.unit.strength > 0) events.push({ type: 'halt', unit: m.unit.id, owner: m.unit.owner, hex: m.unit.hex, reason: m.reason });
  }
  // Hold the Field (#127): a unit that ends its move on an objective (#131: not one it only passes through,
  // but including one where it was halted) plants its side's flag there.
  if (state.scenario === 'hold') {
    for (const m of movers.values()) {
      if (m.traversed.length < 2 || m.unit.strength <= 0) continue;
      const hex = m.unit.hex;
      const i = state.objectives.indexOf(hex);
      if (i < 0 || state.claims[i] === m.unit.owner) continue;
      events.push({ type: 'claim', unit: m.unit.id, owner: m.unit.owner, unitType: m.unit.type, hex, from: state.claims[i] });
      state.claims[i] = m.unit.owner;
    }
  }
}

// ---------------------------------------------------------------- combat (PLACEHOLDER numbers)

export const ARC_BONUS = { front: 0, flank: 1, rear: 2 } as const;
/** Defence against fire is the target's defence plus this (#73): one less than in close combat. */
export const FIRE_DEFENCE_OFFSET = -1;
/** Support (#73): +1 attack for each other unit attacking the same target this turn, up to +2. */
export const SUPPORT_BONUS = 1;
export const SUPPORT_MAX = 2;
/**
 * A strong defence (#259): against a target whose defence, with its cover, is at least this, flank and rear attacks
 * and support count double, so a well-handled attack can still wear down a tough unit.
 */
export const STRONG_DEFENCE = 5;
export const STRONG_DEFENCE_FACTOR = 2;
/** High ground (#105): the height modifier counts at most this many levels either way. */
export const HEIGHT_CAP = 2;
/** The fewest hits any attack does (#126): a strong defence can't make a unit untouchable. */
export const MIN_HITS = 1;
/** Hits are the margin of attack over defence divided by this, rounded up (#72): fights take more than one attack. */
export const HIT_DIVISOR = 2;
/**
 * The hits an attack does: (attack − defence) ÷ HIT_DIVISOR, rounded up. Close combat does at least MIN_HITS
 * (#126); fire must beat the defence to do any (#148), so units can't snipe at no risk for a hit a turn.
 */
export const hitsFor = (attack: number, defence: number, ranged = false) =>
  Math.max(ranged ? 0 : MIN_HITS, Math.ceil((attack - defence) / HIT_DIVISOR));
/** Worn down (#73, #106): attack, close or fire, falls by 1 for every this many points of strength lost. */
export const WEAR_STEP = 2;
/** Fire at this many hexes or fewer is at full strength; −1 for each hex beyond. */
export const FIRE_FULL_RANGE = 3; // #255: fire falls off only beyond 3 hexes (2 until version 31)

type AttackResult = Pick<AttackEvent, 'ranged' | 'arc' | 'tally' | 'attack' | 'defence' | 'hits'>;

/**
 * The tally sheet for one unit attacking another: attack against defence, every modifier listed.
 * `attackerHex` is where the attacker will be when it attacks (after moving). Next to the target it is
 * close combat; further away it is a ranged attack (fire).
 */
export function combatTally(state: GameState, attacker: Unit, attackerHex: HexKey, target: Unit, supporters = 0): AttackResult {
  const arc = arcOf(target.hex, target.facing, attackerHex);
  const cover = terrainAt(state.map, target.hex);
  const range = distance(attackerHex, target.hex);
  const ranged = range > 1;
  const ds = stats(state, attacker);
  const lost = ds.strength - attacker.strength;
  // Defence (#73): the target's own defence, one less against fire, and its cover. Worked out first, as a strong
  // defence doubles flank, rear and support (#259).
  const td = stats(state, target);
  const guard: TallyLine[] = [ranged
    ? { side: 'defence', label: `${target.name} defence against fire`, value: td.defence + FIRE_DEFENCE_OFFSET }
    : { side: 'defence', label: `${target.name} defence`, value: td.defence }];
  if (cover.defense > 0) guard.push({ side: 'defence', label: `cover (${cover.name.toLowerCase()})`, value: cover.defense });
  if (cover.defense < 0) guard.push({ side: 'defence', label: `exposed (${cover.name.toLowerCase()})`, value: cover.defense });
  // #273: cards in force on the attack or the defence.
  const inForce = (card: string, owner: PlayerId) => !!state.events?.active.some((a) => a.card === card && a.owner === owner);
  if (ranged && inForce('smoke', target.owner)) guard.push({ side: 'defence', label: 'smoke (card)', value: 1 });
  const strong = guard.reduce((n, t) => n + t.value, 0) >= STRONG_DEFENCE;
  const x = strong ? STRONG_DEFENCE_FACTOR : 1;
  // Worded so it never ends in "defence": the page shortens a label ending in it to the defence line (#257).
  const doubled = strong ? ', doubled: the defence is strong' : '';
  const tally: TallyLine[] = ranged
    ? [{ side: 'attack', label: `${attacker.name} fire`, value: ds.fire }]
    // Close combat (#73): the unit's full strength, falling by half the strength it has lost (rounded down).
    // #209: its FULL strength, as the counter shows what's left; a little lost doesn't wear it down yet.
    : [{ side: 'attack', label: `${attacker.name} full strength${lost > 0 && lost < WEAR_STEP ? ` (lost ${lost}: not worn down yet)` : ''}`, value: ds.strength }];
  // Worn down (#73, and for fire too since #106): −1 for every WEAR_STEP points of strength lost.
  if (lost >= WEAR_STEP) tally.push({ side: 'attack', label: `worn down (lost ${lost} strength)`, value: -Math.floor(lost / WEAR_STEP) });
  if (ranged && range > FIRE_FULL_RANGE) tally.push({ side: 'attack', label: `range (${range} hexes)`, value: FIRE_FULL_RANGE - range });
  if (!ranged && inForce('charge', attacker.owner)) tally.push({ side: 'attack', label: `${cardName('charge', state.era)} (card)`, value: 1 });
  if (ranged && cover.defense > 0 && inForce('marksmen', attacker.owner)) tally.push({ side: 'attack', label: `${cardName('marksmen', state.era).toLowerCase()} (card): cover counts 1 less`, value: 1 });
  if (ARC_BONUS[arc]) tally.push({ side: 'attack', label: `${arc} attack${doubled}`, value: ARC_BONUS[arc] * x });
  if (!ranged && hasBridge(state.map, attackerHex, target.hex)) tally.push({ side: 'attack', label: 'across a bridge', value: BRIDGE_ATTACK });
  else if (!ranged && hasRiver(state.map, attackerHex, target.hex)) tally.push({ side: 'attack', label: 'across a river', value: RIVER_ATTACK });
  const height = elevationAt(state.map, attackerHex) - elevationAt(state.map, target.hex);
  // Capped (#105): a big height difference counts no more than HEIGHT_CAP levels.
  const counts = Math.max(-HEIGHT_CAP, Math.min(HEIGHT_CAP, height));
  const capNote = counts !== height ? `, counts ${Math.abs(counts)}` : '';
  if (height > 0) tally.push({ side: 'attack', label: `higher ground (${height} above${capNote})`, value: counts });
  if (height < 0) tally.push({ side: 'attack', label: `${ranged ? 'firing' : 'attacking'} uphill (${-height} below${capNote})`, value: counts });
  if (supporters > 0) {
    tally.push({ side: 'attack', label: `support (${supporters} other unit${supporters === 1 ? '' : 's'} attacking it${doubled})`, value: Math.min(supporters * SUPPORT_BONUS, SUPPORT_MAX) * x });
  }
  tally.push(...guard);
  const attack = tally.filter((t) => t.side === 'attack').reduce((n, t) => n + t.value, 0);
  const defence = tally.filter((t) => t.side === 'defence').reduce((n, t) => n + t.value, 0);
  // Attrition (#72): half the margin, rounded up, so fights take more than one attack; and every attack does
  // at least MIN_HITS in close combat (#126), however strong the defence; fire must beat it (#148).
  return { ranged, arc, tally, attack, defence, hits: hitsFor(attack, defence, ranged) };
}

/** Whether a unit at `hex` facing `facing` can fire at `target`: in range, in its front arc and in sight. */
export function canFireAt(state: GameState, attacker: Unit, hex: HexKey, facing: Facing, target: HexKey): boolean {
  const range = stats(state, attacker).range;
  const d = distance(hex, target);
  return range > 1 && d > 1 && d <= range && arcOf(hex, facing, target) === 'front' && canSee(state, hex, target, range);
}

/**
 * The adjacent enemies that stop a unit at `hex` from firing: those facing it, with the unit on one of
 * their front three hexsides (#32). Enemies showing it their flank or rear don't stop it.
 */
export function pinnedBy(state: GameState, attacker: Unit, hex: HexKey): Unit[] {
  const adj = new Set(neighbors(hex));
  return alive(state).filter((o) => o.owner !== attacker.owner && adj.has(o.hex) && arcOf(o.hex, o.facing, hex) === 'front');
}

/**
 * Enemies a unit could attack from a hex, for the player to pick from: every living enemy next to it
 * (close combat, weakest first), then, unless an adjacent enemy faces it, every enemy it can fire at
 * (nearest first, then weakest).
 */
export function targetsFrom(state: GameState, attacker: Unit, hex: HexKey, facing: Facing = attacker.facing): Unit[] {
  const adj = new Set(neighbors(hex));
  const enemies = alive(state).filter((o) => o.owner !== attacker.owner);
  const close = enemies.filter((o) => adj.has(o.hex)).sort((a, b) => a.strength - b.strength || a.id.localeCompare(b.id));
  if (pinnedBy(state, attacker, hex).length) return close;
  const fire = enemies.filter((o) => canFireAt(state, attacker, hex, facing, o.hex))
    .sort((a, b) => distance(hex, a.hex) - distance(hex, b.hex) || a.strength - b.strength || a.id.localeCompare(b.id));
  return [...close, ...fire];
}

function resolveCombat(state: GameState, attacker: PlayerId, orders: PlayerOrders, events: GameEvent[], struck: Set<UnitId>): void {
  // Attacks are optional and deliberate (#31): a unit attacks only the enemy its orders name, and
  // only if that enemy is in reach after movement: next to it (close combat), or, unless an adjacent
  // enemy faces it (#32), in range, in front and in sight (fire). All attacks land together, after movement.
  const units = alive(state);
  const hits = new Map<UnitId, number>();
  // Who attacks whom, then the support each attack gets (#73): the other units attacking the same target.
  const attacks: [Unit, Unit][] = [];
  for (const u of units) {
    if (u.owner !== attacker || !orders[u.id]?.target) continue;
    const t = targetsFrom(state, u, u.hex).find((x) => x.id === orders[u.id].target);
    if (t) attacks.push([u, t]);
  }
  const on = new Map<UnitId, number>();
  for (const [, t] of attacks) on.set(t.id, (on.get(t.id) ?? 0) + 1);
  for (const [u, t] of attacks) {
    const result = combatTally(state, u, u.hex, t, on.get(t.id)! - 1);
    events.push({ type: 'attack', attacker: u.id, attackerOwner: u.owner, attackerType: u.type, attackerHex: u.hex,
      target: t.id, targetOwner: t.owner, targetType: t.type, targetHex: t.hex, ...result });
    if (result.hits) hits.set(t.id, (hits.get(t.id) || 0) + result.hits);
  }
  const before = new Map(attacks.map(([, t]) => [t.id, t.strength] as const));
  for (const [id, n] of hits) {
    const u = state.units.find((x) => x.id === id)!;
    u.strength = Math.max(0, u.strength - n);
    if (u.strength === 0) events.push({ type: 'destroyed', unit: u.id, owner: u.owner, unitType: u.type, hex: u.hex });
  }
  resolveMorale(state, [...new Set([...struck, ...hits.keys()])], events);
  resolveAdvances(state, attacks, before, hits, events, orders);
}

/** A unit that loses more than this share of its strength (as the attacks began) in one turn's attacks falls back (#173). */
export const PUSHBACK_SHARE = 0.75;

/**
 * After the attacks and morale (#173): every target that is gone (destroyed or disbanded) leaves its hex to the
 * strongest of its attackers standing next to it, which advances into it; a target that survives but lost more
 * than PUSHBACK_SHARE of its strength falls back a hex, directly away from its strongest attacker where it can
 * (to a free hex it can enter, not next to another enemy where avoidable), and that attacker advances. A unit
 * advancing onto an objective in Hold the Field plants its flag. Targets are taken in the order first attacked.
 * An attacker ordered to hold (#235) never advances; if all of them hold, the hex stays empty.
 */
function resolveAdvances(state: GameState, attacks: [Unit, Unit][], before: Map<UnitId, number>, hits: Map<UnitId, number>, events: GameEvent[], orders: PlayerOrders = {}): void {
  const done = new Set<UnitId>();
  const strongest = (list: Unit[]) => [...list].sort((a, b) => b.strength - a.strength || stats(state, b).points - stats(state, a).points || a.id.localeCompare(b.id))[0];
  const occupied = (hex: HexKey) => alive(state).some((u) => u.hex === hex);
  const canStep = (u: Unit, from: HexKey, to: HexKey) => !terrainAt(state.map, to).impassable && !occupied(to)
    && Math.abs(elevationAt(state.map, to) - elevationAt(state.map, from)) <= stats(state, u).climb;
  for (const [, t0] of attacks) {
    if (done.has(t0.id)) continue;
    done.add(t0.id);
    const t = state.units.find((u) => u.id === t0.id)!;
    const at = t.hex;
    const by = attacks.filter(([, x]) => x.id === t.id).map(([a]) => state.units.find((u) => u.id === a.id)!).filter((a) => a.strength > 0);
    if (!by.length) continue;
    const near = by.filter((a) => distance(a.hex, at) === 1);
    if (t.strength > 0) {
      // Pushed back: more than three quarters of its strength lost in these attacks.
      const lost = hits.get(t.id) ?? 0;
      const of = before.get(t.id) ?? t.strength;
      if (lost <= PUSHBACK_SHARE * of) continue;
      const from = strongest(by).hex;
      const enemyNear = (h: HexKey) => alive(state).some((u) => u.owner !== t.owner && u.id !== t.id && distance(u.hex, h) === 1);
      const away = neighboursOn(state.map, at).filter((h) => distance(h, from) > distance(at, from) && canStep(t, at, h))
        .sort((a, b) => distance(b, from) - distance(a, from) || Number(enemyNear(a)) - Number(enemyNear(b)) || a.localeCompare(b));
      if (!away.length) continue; // nowhere to go: it stands
      t.hex = away[0];
      events.push({ type: 'pushback', unit: t.id, owner: t.owner, unitType: t.type, from: at, to: t.hex, lost, of });
    }
    // The hex is free: the strongest attacker next to it advances (#173), unless ordered to hold its hex (#235).
    const movers = near.filter((a) => canStep(a, a.hex, at) && !orders[a.id]?.hold);
    if (!movers.length) continue;
    const a = strongest(movers);
    const from = a.hex;
    const fromFacing = a.facing;
    a.hex = at;
    a.facing = autoFacing(state, a, facingToward(from, at)); // #268: the way it advanced, or its best stance
    events.push({ type: 'advance', unit: a.id, owner: a.owner, unitType: a.type, from, to: at, fromFacing });
    // Hold the Field: advancing onto an objective plants the flag, like ending a move there (#131).
    const i = state.scenario === 'hold' ? state.objectives.indexOf(at) : -1;
    if (i >= 0 && state.claims[i] !== a.owner) {
      events.push({ type: 'claim', unit: a.id, owner: a.owner, unitType: a.type, hex: at, from: state.claims[i] });
      state.claims[i] = a.owner;
    }
  }
}

// ---------------------------------------------------------------- morale (PLACEHOLDER numbers)

/** Rallying units help friends within this many hexes. */
export const RALLY_RANGE = 2;
/** A unit this many hexes or fewer from its army's main body is not isolated. */
export const MAIN_BODY_RANGE = 3;
/** Beyond MAIN_BODY_RANGE, −1 morale for every this many hexes further (or part of it). */
export const ISOLATION_STEP = 3;

/**
 * The army's main body (#261): its centre weighted by unit points, the hex nearest the points-weighted average
 * of its living units' positions. Undefined if the player has no units.
 */
export const mainBody = (state: GameState, owner: PlayerId): HexKey | undefined => armyCentre(state, owner);

/** Whether a unit with this much strength left must check morale: half its starting strength or less. */
export const mustCheckMorale = (state: GameState, unit: Unit): boolean =>
  unit.strength > 0 && unit.strength * 2 <= stats(state, unit).strength;

/** The morale tally for a unit as things stand: morale, rallying friends and isolation, against losses. */
export function moraleTally(state: GameState, unit: Unit): Pick<MoraleEvent, 'tally' | 'morale' | 'losses' | 'held'> {
  const ds = stats(state, unit);
  const tally: MoraleEvent['tally'] = [{ label: `${ds.name} morale`, value: ds.morale }];
  const friends = alive(state).filter((u) => u.owner === unit.owner && u.id !== unit.id);
  for (const f of friends) {
    const rally = stats(state, f).rally;
    const d = distance(unit.hex, f.hex);
    if (rally > 0 && d <= RALLY_RANGE) tally.push({ label: `rallied by ${f.name} (${d} hex${d === 1 ? '' : 'es'} away)`, value: rally });
  }
  const centre = mainBody(state, unit.owner);
  const far = centre ? distance(unit.hex, centre) - MAIN_BODY_RANGE : 0;
  if (far > 0) {
    tally.push({ label: `isolated (${far + MAIN_BODY_RANGE} hexes from the main body, the centre of the army weighted by points)`, value: -Math.ceil(far / ISOLATION_STEP) });
  }
  const morale = tally.reduce((n, t) => n + t.value, 0);
  const losses = ds.strength - unit.strength;
  return { tally, morale, losses, held: morale > losses };
}

function resolveMorale(state: GameState, hitIds: UnitId[], events: GameEvent[]): void {
  // Every unit that took hits this turn and is down to half strength or less checks morale. All
  // checks are made against the battlefield as it stands after the attacks, then failures disband.
  const checks: MoraleEvent[] = [];
  for (const id of [...hitIds].sort()) {
    const u = state.units.find((x) => x.id === id)!;
    if (!mustCheckMorale(state, u)) continue;
    checks.push({ type: 'morale', unit: u.id, owner: u.owner, unitType: u.type, hex: u.hex, ...moraleTally(state, u) });
  }
  for (const c of checks) {
    events.push(c);
    if (!c.held) state.units.find((x) => x.id === c.unit)!.strength = 0;
  }
}

// ---------------------------------------------------------------- scoring and victory, by scenario (#37)

/**
 * Who an objective counts for: in Hold the Field, whose flag is on it (#127); otherwise who holds it.
 */
export function objectiveHolder(state: GameState, i: number): PlayerId | null {
  return state.scenario === 'hold' ? state.claims[i] ?? null : holderOf(state, state.objectives[i]);
}

/** The player holding an objective: one of their units is on it with no enemy next to it. */
export function holderOf(state: GameState, hex: HexKey): PlayerId | null {
  const units = alive(state);
  const on = units.find((u) => u.hex === hex);
  return on && enemiesAdjacent(units, on).length === 0 ? on.owner : null;
}

const addScore = (state: GameState, events: GameEvent[], e: Omit<ScoreEvent, 'type'>) => { state.scores[e.player] += e.points; events.push({ type: 'score', ...e }); };

/**
 * Holding scores at the end of each player's own turn (#255; once a round for everyone at its end before version
 * 31): the player scores for the objective they hold then (King of the Hill), the flags they have planted (Hold the
 * Field, #217), or the enemy flags they hold (Capture the Flags). Each player scores once a round, as before, but
 * nobody's holding depends on who moves last in the round.
 */
function scoreHolding(state: GameState, p: PlayerId, events: GameEvent[]): void {
  if (state.scenario === 'hill') {
    for (const hex of state.objectives) if (holderOf(state, hex) === p) addScore(state, events, { player: p, points: 1, reason: 'hold', hex });
  } else if (state.scenario === 'hold') {
    // Hold the Field (#217): each flag scores while its player is in the battle. Each flag is worth more as the
    // battle goes on (#242).
    const points = holdFlagPoints(state.turn, state.turnLimit);
    state.objectives.forEach((hex, i) => { if (state.claims[i] === p) addScore(state, events, { player: p, points, reason: 'hold', hex }); });
  } else if (state.scenario === 'flags') {
    state.objectives.forEach((hex, i) => {
      if (state.objectiveOwners[i] !== p && holderOf(state, hex) === p) addScore(state, events, { player: p, points: FLAG_POINTS, reason: 'flag', hex });
    });
  }
}

/** Scoring at the end of a turn: points for units brought down. Holding scores in scoreHolding. */
function resolveScoring(state: GameState, scorer: PlayerId, events: GameEvent[], field: Record<PlayerId, number> = fieldValues(state)): void {
  const score = (e: Omit<ScoreEvent, 'type'>) => addScore(state, events, e);
  if (state.scenario === 'annihilation') {
    // Every unit lost this turn scores its point value for whoever brought it down: the active player
    // for enemies, or the enemy whose free attack hit one of the active player's moving units.
    for (const e of events) {
      const lost = e.type === 'destroyed' || (e.type === 'morale' && !e.held) ? e : null;
      if (!lost) continue;
      const by = lost.owner !== scorer ? scorer
        : [...events].reverse().find((x): x is AttackEvent => x.type === 'attack' && !!x.free && x.target === lost.unit)?.attackerOwner;
      if (by && by !== lost.owner) score({ player: by, points: state.datasheets[lost.unitType].points, reason: 'kill', unit: lost.unit, unitOwner: lost.owner, unitType: lost.unitType });
    }
  }
  // Other scenarios but King of the Hill (#174, #175): a unit destroyed or broken scores for whoever brought it
  // down, by the unit's value beside the scorer's own army on the field (#270): what the kill does for the scorer's
  // odds, so an underdog picking off a dear unit scores most.
  if (state.scenario !== 'annihilation' && state.scenario !== 'hill') {
    for (const e of events) {
      const lost = e.type === 'destroyed' || (e.type === 'morale' && !e.held) ? e : null;
      if (!lost || (e.type === 'morale' && events.some((x) => x.type === 'destroyed' && x.unit === lost.unit))) continue;
      // The unit that did the most to it this turn: its attackers' hits added up, free attacks included.
      const dealt = new Map<UnitId, { owner: PlayerId; type: string; hits: number }>();
      for (const x of events) {
        if (x.type !== 'attack' || x.target !== lost.unit || x.attackerOwner === lost.owner) continue;
        const d = dealt.get(x.attacker) ?? { owner: x.attackerOwner, type: x.attackerType, hits: 0 };
        d.hits += x.hits;
        dealt.set(x.attacker, d);
      }
      const killer = [...dealt.entries()].sort((p, q) => q[1].hits - p[1].hits || p[0].localeCompare(q[0]))[0];
      if (!killer) continue;
      const byArmy = field[killer[1].owner] ?? 0;
      const points = killPoints(state.datasheets[lost.unitType]?.points ?? 0, byArmy);
      score({ player: killer[1].owner, points, reason: 'kill', unit: lost.unit, unitOwner: lost.owner, unitType: lost.unitType, by: killer[0], byType: killer[1].type, byArmy });
    }
  }
}

/** #270: kill points are the unit's value as a share of the scorer's army, times this (PLACEHOLDER). */
export const KILL_SCALE = 4;
/**
 * Points for bringing down an enemy unit outside Annihilation (#175, #270): how much the kill improves the scorer's
 * odds, measured as the unit's value as a share of the scorer's own army on the field at the start of the turn,
 * times KILL_SCALE, rounded, and at least 1. A 25-point unit: 1 for a 100-point army, 2 for a 50-point one.
 */
export const killPoints = (unitValue: number, ownArmy: number) => Math.max(1, Math.round(KILL_SCALE * unitValue / Math.max(1, ownArmy)));

/** Each army's value on the field (#270): the points of its units still standing. */
export function fieldValues(state: GameState): Record<PlayerId, number> {
  const out: Record<PlayerId, number> = Object.fromEntries(state.players.map((p) => [p.id, 0]));
  for (const u of alive(state)) out[u.owner] = (out[u.owner] ?? 0) + (state.datasheets[u.type]?.points ?? 0);
  return out;
}

export interface TurnResolution {
  state: GameState;
  /** Everything that happened during the turn. */
  events: GameEvent[];
}

export const currentPlayer = (state: GameState): PlayerId => state.players[state.current].id;
/** The players still in the battle (#249): every player who hasn't conceded, with units or without. */
const inPlay = (state: GameState) => new Set(state.players.map((p) => p.id).filter((id) => !(state.conceded ?? []).includes(id)));

/**
 * Resolve the current player's turn: their units move (and turn), then attack, then score.
 * Deterministic: the same state and orders always give the same result, so it doubles as a preview.
 */
export function resolvePlayerTurn(prevState: GameState, orders: PlayerOrders): TurnResolution {
  if (prevState.finished) throw new Error('The game is over.');
  if (prevState.phase === 'deploy') throw new Error('Players are still deploying.');
  if (mustDraw(prevState)) throw new Error('The player must draw their event card first.'); // #176
  if (mustPlay(prevState)) throw new Error('The player must play an event card first.'); // #199, #226
  const state = structuredClone(prevState);
  const active = currentPlayer(state);
  const events: GameEvent[] = [];
  const valid = validateOrders(state, active, orders).orders;
  const struck = new Set<UnitId>(); // units hit by free attacks while moving (#33), for morale
  const field = fieldValues(state); // #270: the armies' values as the turn starts, for kill points
  resolveMovement(state, { [active]: valid }, events, struck);
  resolveCombat(state, active, valid, events, struck);
  resolveScoring(state, active, events, field);
  endOfTurnEvents(state, active);
  // #255: the player scores for what they hold at the end of their own turn.
  if (inPlay(state).size > 1) scoreHolding(state, active, events);
  // #249: a player whose last unit is gone stays in the battle: cards bring them new units.
  finishTurn(state, events);
  return { state, events };
}

/**
 * Concede (#143): the current player's army leaves the field (its units are gone, scoring nothing for
 * anyone), and the turn passes on as if they had ended it. A player who concedes can't win (#191), though
 * one knocked out keeps their points. With one army left, the battle ends; with more, it goes on without them.
 */
export function concede(prevState: GameState): TurnResolution {
  if (prevState.finished) throw new Error('The game is over.');
  if (prevState.phase === 'deploy') throw new Error('Players are still deploying.');
  const state = structuredClone(prevState);
  const active = currentPlayer(state);
  const events: GameEvent[] = [{ type: 'concede', player: active }];
  for (const u of state.units) if (u.owner === active) u.strength = 0;
  state.conceded = [...(state.conceded ?? []), active];
  endOfTurnEvents(state, active);
  finishTurn(state, events, true);
  return { state, events };
}

/** The end of a player's turn: the next player, round scoring, and whether the battle is over. */
function finishTurn(state: GameState, events: GameEvent[], conceded = false): void {
  // Next player with units left, in this round's order (#191); a new round starts when play wraps around.
  const n = state.players.length;
  const order = turnOrder(state);
  const pos = order.indexOf(state.current);
  let next = state.current;
  let wrapped = false;
  for (let i = 1; i <= n; i++) {
    if (pos + i >= n) wrapped = true;
    const idx = order[(pos + i) % n];
    if (inBattle(state, idx)) { next = idx; break; }
  }
  if (wrapped && state.events) state.events.deferred = [];
  // Hold back changes the order for good (#259): a new round keeps it, so nobody moves twice in a row (#249).
  if (wrapped) next = nextRoundOrder(state).find((i) => inBattle(state, i)) ?? next;
  const ownersAlive = inPlay(state);
  const hillWon = state.scenario === 'hill' && state.players.some((p) => state.scores[p.id] >= HILL_TARGET);
  if (ownersAlive.size <= 1 || hillWon || (wrapped && state.turn >= state.turnLimit)) {
    // Decisive Ground: the objectives count once, when the battle ends. (Hold the Field's flags score every round, #217.)
    if (state.scenario === 'decisive') {
      state.objectives.forEach((hex, i) => {
        const holder = objectiveHolder(state, i);
        const pts = 1;
        if (holder && ownersAlive.has(holder)) { state.scores[holder] += pts; events.push({ type: 'score', player: holder, points: pts, reason: 'final', hex }); }
      });
    }
    // Every player who didn't concede can win (#191).
    const can = (id: PlayerId) => !(state.conceded ?? []).includes(id);
    const best = Math.max(...state.players.map((p) => (can(p.id) ? state.scores[p.id] : -Infinity)));
    // The most points wins, ties share the victory; in King of the Hill, the most points once someone reaches the target.
    const winners = state.players.filter((p) => can(p.id) && state.scores[p.id] === best).map((p) => p.id);
    state.finished = true;
    state.result = {
      winners,
      reason: hillWon ? `Held the hill for ${HILL_TARGET} rounds.` : ownersAlive.size <= 1 ? 'The other side conceded.' : 'Turn limit reached.',
    };
    events.push({ type: 'gameover', ...state.result });
  }

  if (!state.finished) {
    if (wrapped) state.turn += 1;
    state.current = next;
    // #268: with no event deck, a player whose units are all gone gets a unit at the start of their turn, as a card
    // discarded would bring them (#249), so they stay in the battle.
    const id = state.players[next].id;
    if (!state.events && !alive(state).some((u) => u.owner === id)) {
      const arrived = reinforceAtZone(state, id);
      if (arrived) events.push(arrived);
    }
  }
}

/**
 * The board as seen by `viewer`: everything is visible (there is no fog of war); the viewer's
 * own units carry their full datasheet so they can be given orders.
 */
export function boardView(state: GameState, viewer: PlayerId | null): PlayerView {
  const units: VisibleUnit[] = alive(state).map((u) => (u.owner === viewer
    ? { ...stats(state, u), ...u, own: true as const } // unit's own name/strength win over the datasheet's
    : { id: u.id, owner: u.owner, type: u.type, name: u.name, hex: u.hex, facing: u.facing, strength: u.strength, code: stats(state, u).code, own: false as const }));
  return {
    map: state.map,
    objectives: state.objectives,
    objectiveOwners: state.objectiveOwners,
    objectiveHolders: state.objectives.map((_, i) => objectiveHolder(state, i)),
    // Hold the Field has no contesting (#127): a flag stays until an enemy unit ends its move there (#131).
    objectiveContested: state.objectives.map((hex) => {
      const on = alive(state).find((u) => u.hex === hex);
      return state.scenario !== 'hold' && !!on && holderOf(state, hex) === null;
    }),
    scenario: state.scenario,
    datasheets: state.datasheets,
    units,
    names: Object.fromEntries(state.units.map((u) => [u.id, u.name])),
    losses: Object.fromEntries(state.players.map((p) => {
      const lost = state.units.filter((u) => u.owner === p.id && u.strength <= 0);
      return [p.id, { units: lost.length, points: lost.reduce((n, u) => n + (state.datasheets[u.type]?.points ?? 0), 0) }];
    })),
    scores: state.scores,
    turn: state.turn,
    turnLimit: state.turnLimit,
    finished: state.finished,
    result: state.result,
    era: state.era,
    events: !!state.events,
    active: state.events?.active ?? [],
    weather: weatherOf(state),
    // #249: nobody is knocked out; only a player who conceded is out of the battle.
    eliminated: state.phase === 'deploy' ? [] : state.conceded ?? [],
    conceded: state.conceded ?? [],
    order: turnOrder(state).map((i) => state.players[i].id),
    handSizes: Object.fromEntries(state.players.map((p, i) => [p.id, state.events?.hands[i]?.length ?? 0])),
    hands: Object.fromEntries(state.players.map((p, i) => [p.id, [...(state.events?.hands[i] ?? [])]])), // open hands (#275)
    modified: Object.fromEntries(alive(state).flatMap((u) => {
      const ds = state.datasheets[u.type];
      const x = stats(state, u);
      return x === ds ? [] : [[u.id, { move: x.move, range: x.range, defence: x.defence, morale: x.morale, fire: x.fire }]]; // #253: fire too
    })),
  };
}

// ---------------------------------------------------------------- preview

export interface TurnPreview {
  /** Exactly what ending the turn with these orders would do. */
  events: GameEvent[];
  /** Where each of the active player's units would end up. */
  endHex: Record<UnitId, HexKey>;
  /** Which way each of the active player's units would face at the end. */
  endFacing: Record<UnitId, Facing>;
  /** Who would hold each objective once the turn's moves and attacks are done (#92), before any round-end scoring. */
  holders: (PlayerId | null)[];
  /**
   * In the final round, when this turn doesn't end the battle (#172): the final score if every player still
   * to move gives no orders. Undefined otherwise.
   */
  finalIfIdle?: Record<PlayerId, number>;
}

/** Run the active player's planned orders through the rules without committing them. */
export function previewTurn(state: GameState, orders: PlayerOrders): TurnPreview {
  const active = currentPlayer(state);
  const { state: after, events } = resolvePlayerTurn(state, orders);
  const mine = after.units.filter((u) => u.owner === active);
  const endHex = Object.fromEntries(mine.map((u) => [u.id, u.hex]));
  const endFacing = Object.fromEntries(mine.map((u) => [u.id, u.facing]));
  // Where units stand to attack from is where their moves end, before any advance after combat (#173).
  for (const e of [...events].reverse()) if (e.type === 'advance' && e.unit in endHex) { endHex[e.unit] = e.from; endFacing[e.unit] = e.fromFacing; }
  let finalIfIdle: Record<PlayerId, number> | undefined;
  if (!after.finished && state.turnLimit && state.turn >= state.turnLimit) {
    let s = after;
    // The players still to move give no orders, and draw no card (theirs can't be known yet, #176).
    const idle = (x: GameState) => (x.events ? { ...x, events: { ...x.events, drawn: true, played: true } } : x);
    for (let i = 0; i < state.players.length && !s.finished; i++) s = resolvePlayerTurn(idle(s), {}).state;
    if (s.finished) finalIfIdle = s.scores;
  }
  return { events, endHex, endFacing, holders: after.objectives.map((_, i) => objectiveHolder(after, i)), finalIfIdle };
}

export interface AttackOption extends AttackResult {
  target: Unit;
}

/** Every enemy a unit could attack from `hex`, with the tally sheet for each. */
/**
 * The enemies a unit could attack from a hex, each with its tally. `supporters` gives, for each enemy, how
 * many of the player's other units are attacking it this turn (#73), so the tally includes their support.
 */
export function attackOptions(state: GameState, unitId: UnitId, hex: HexKey, facing?: Facing, supporters: Record<UnitId, number> = {}): AttackOption[] {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit) return [];
  return targetsFrom(state, unit, hex, facing ?? unit.facing).map((target) => ({ target, ...combatTally(state, unit, hex, target, supporters[target.id] ?? 0) }));
}

// ---------------------------------------------------------------- threats (#104)

/**
 * Every hex a unit could end its next move in, by the movement rules (#104): its move points and climb,
 * rivers forded only as the first step, lakes, enemies blocking the way, stopping on entering an enemy's
 * front hexes, and never ending on a friend (friends may be passed through). Includes staying put.
 */
export function moveReach(state: GameState, unit: Unit): HexKey[] {
  return [...moveRoutes(state, unit).keys()];
}

/** moveReach, with the route the unit would take to each hex (the cheapest; for tests and the page). */
export function moveRoutes(state: GameState, unit: Unit): Map<HexKey, HexKey[]> {
  const ds = stats(state, unit);
  const weather = weatherOf(state);
  const units = alive(state);
  const blocked = new Set(units.filter((u) => u.owner !== unit.owner).map((u) => u.hex));
  const friends = new Set(units.filter((u) => u.owner === unit.owner && u.id !== unit.id).map((u) => u.hex));
  const engaged = new Set(units.filter((u) => u.owner !== unit.owner)
    .flatMap((e) => neighboursOn(state.map, e.hex).filter((h) => arcOf(e.hex, e.facing, h) === 'front')));
  const best = new Map<HexKey, number>([[unit.hex, 0]]);
  const prev = new Map<HexKey, HexKey>();
  const queue = [unit.hex];
  while (queue.length) {
    queue.sort((a, b) => best.get(a)! - best.get(b)!);
    const h = queue.shift()!;
    if (engaged.has(h) && h !== unit.hex) continue; // a unit that enters an enemy's front hexes stops there
    for (const n of neighboursOn(state.map, h)) {
      if (terrainAt(state.map, n).impassable || blocked.has(n)) continue;
      if (Math.abs(elevationAt(state.map, n) - elevationAt(state.map, h)) > ds.climb) continue;
      const first = h === unit.hex;
      if (!first && fordsRiver(state.map, h, n)) continue;
      const sc = stepCost(state.map, h, n, weather);
      if (sc === Infinity) continue; // a river in flood (#176)
      const c = best.get(h)! + sc;
      if (!first && c > ds.move) continue;
      if (!best.has(n) || c < best.get(n)!) { best.set(n, c); prev.set(n, h); queue.push(n); }
    }
  }
  const routes = new Map<HexKey, HexKey[]>();
  for (const h of best.keys()) {
    if (h !== unit.hex && friends.has(h)) continue;
    const path: HexKey[] = [];
    for (let x = h; x !== unit.hex; x = prev.get(x)!) path.unshift(x);
    routes.set(h, path);
  }
  return routes;
}

/** One enemy unit that could strike a hex on its next turn (#104), how, and from which hexes. */
/**
 * The way a unit that moved faces when its orders give no facing (#268): the way it moved, unless an enemy could
 * attack it there, when it takes the best defensive stance: the facing that leaves the hardest blow any one enemy
 * could strike, then all of them together, as low as it can. Of facings that are as good, it keeps the way it moved,
 * or else faces the strongest of those enemies.
 */
export function autoFacing(state: GameState, unit: Unit, moved: Facing, threats: Threat[] = threatsTo(state, unit.owner)[unit.hex] ?? []): Facing {
  if (!threats.length) return moved;
  const scored = threats.map((t) => ({ t, hits: threatHits(state, t, unit) })).sort((a, b) => b.hits - a.hits || a.t.unit.localeCompare(b.t.unit));
  const foe = state.units.find((u) => u.id === scored[0].t.unit)!;
  const toward = foe.hex === unit.hex ? moved : facingToward(unit.hex, foe.hex);
  const score = (f: Facing) => {
    const hits = threats.map((t) => threatHits(state, t, { ...unit, facing: f }));
    return [Math.max(...hits), hits.reduce((n, h) => n + h, 0), f === moved ? 0 : 1, f === toward ? 0 : 1, f];
  };
  const better = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
  let best = score(moved);
  for (const f of [0, 1, 2, 3, 4, 5] as Facing[]) { const s = score(f); if (better(s, best)) best = s; }
  return best[4] as Facing;
}

export interface Threat { unit: UnitId; owner: PlayerId; name: string; close: boolean; fire: boolean; from: HexKey[] }

/**
 * Where the enemies of `viewer` could strike on their next turn (#104), exactly by the rules: for each hex,
 * every enemy unit that could attack a unit standing there, from any hex it could reach. Close combat from a
 * hex next to it; fire from a hex in range and in sight (it may turn to face any way), unless an enemy next
 * to it faces it. `state` is the position to plan from, usually after the viewer's own orders.
 */
export function threatsTo(state: GameState, viewer: PlayerId): Record<HexKey, Threat[]> {
  const out: Record<HexKey, Threat[]> = {};
  for (const e of alive(state).filter((u) => u.owner !== viewer).sort((a, b) => a.id.localeCompare(b.id))) {
    const ds = stats(state, e);
    const seen = new Map<HexKey, Threat>();
    const add = (hex: HexKey, from: HexKey, how: 'close' | 'fire') => {
      if (!seen.has(hex)) seen.set(hex, { unit: e.id, owner: e.owner, name: e.name, close: false, fire: false, from: [] });
      const t = seen.get(hex)!;
      t[how] = true;
      if (!t.from.includes(from)) t.from.push(from);
    };
    for (const r of moveReach(state, e)) {
      for (const n of neighboursOn(state.map, r)) add(n, r, 'close');
      if (ds.range > 1 && !pinnedBy(state, { ...e, hex: r }, r).length) {
        const [rc, rr] = r.split(',').map(Number);
        for (let row = rr - ds.range; row <= rr + ds.range; row++) {
          for (let col = rc - ds.range - 1; col <= rc + ds.range + 1; col++) {
            const h = `${col},${row}`;
            if (!onMap(state.map, h)) continue;
            const d = distance(r, h);
            if (d > 1 && d <= ds.range && canSee(state, r, h, ds.range)) add(h, r, 'fire');
          }
        }
      }
    }
    for (const [hex, t] of seen) (out[hex] ??= []).push(t);
  }
  return out;
}

/** The most hits a threat could do to `target` standing at its hex (#104): the best of the hexes it could strike from, alone. */
export function threatHits(state: GameState, t: Threat, target: Unit, supporters = 0): number {
  const e = state.units.find((u) => u.id === t.unit);
  if (!e) return 0;
  return Math.max(0, ...t.from.filter((r) => (distance(r, target.hex) === 1 ? t.close : t.fire))
    .map((r) => combatTally(state, { ...e, hex: r }, r, target, supporters).hits));
}

/**
 * The most hits several threats could do to a unit together (#114, #152): each attacker on a hex of its
 * own (two can't share one), chosen to do the most damage, with support from the others that also get a hex,
 * as the rules give when several units attack the same target in a turn.
 */
export function threatTogether(state: GameState, threats: Threat[], target: Unit): number {
  const strike = (t: Threat, supporters: number) => {
    const e = state.units.find((u) => u.id === t.unit);
    if (!e) return [];
    return t.from.filter((r) => (distance(r, target.hex) === 1 ? t.close : t.fire))
      .map((r) => ({ hex: r, hits: combatTally(state, { ...e, hex: r }, r, target, supporters).hits }))
      .sort((a, b) => b.hits - a.hits).slice(0, 8); // the best few hexes are enough to search
  };
  // The best assignment of attackers to distinct hexes, by a small search (there are only a few threats).
  const best = (supporters: number) => {
    const options = threats.map((t) => strike(t, supporters));
    let top = { hits: 0, used: 0 };
    const taken = new Set<HexKey>();
    const go = (i: number, hits: number, used: number) => {
      if (i === options.length) { if (hits > top.hits) top = { hits, used }; return; }
      const rest = options.slice(i).reduce((n, o) => n + (o[0]?.hits ?? 0), 0);
      if (hits + rest <= top.hits) return;
      for (const o of options[i]) if (!taken.has(o.hex)) { taken.add(o.hex); go(i + 1, hits + o.hits, used + 1); taken.delete(o.hex); }
      go(i + 1, hits, used); // this one finds no hex left
    };
    go(0, 0, 0);
    return top;
  };
  let result = best(threats.length - 1);
  // If not every attacker found a hex, support is from fewer: work it out again with that many.
  if (result.used < threats.length && result.used > 0) result = best(result.used - 1);
  return result.hits;
}
