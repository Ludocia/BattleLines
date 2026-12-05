// Game setup: eras (each with its own terrain, armies and units), map sizes, point limits,
// starting zones, and turn 0, when each player in turn picks an army and places units.
// The eras, armies and numbers here are PLACEHOLDERS until the rules and datasheets are written.
import { neighbors, facingToward, hexAt, hexesWithin, distance } from './hex.js';
import { stepCost, hasRiver, hasRoad, terrainAt, terrainTypeAt, elevationAt, neighboursOn } from './terrain.js';
import { isCommitment, isRoot } from './keys.js';
import type { Datasheet, DeployEvent, Facing, GameMap, GameState, HexKey, PlayerId, TerrainType, Unit, WorldMap } from './types.js';

// ---------------------------------------------------------------- eras, armies, units

export interface Army {
  id: string;
  name: string;
  description: string;
  /** Unit types, keyed by id (unique within the era: `${army}.${unit}`). */
  units: Record<string, Datasheet>;
}

export interface Era {
  id: string;
  name: string;
  description: string;
  /**
   * Terrain clusters on a 16×12 map: [type, number of clusters, hexes per cluster], scaled to the map
   * size. Every map also gets a river; marshes grow from it; forest interiors become dense forest.
   */
  terrain: [TerrainType, number, number][];
  armies: Army[];
}

const unitsOf = (army: string, list: (Omit<Datasheet, 'name'> & { id: string; name: string })[]) =>
  Object.fromEntries(list.map(({ id, ...ds }) => [`${army}.${id}`, ds]));

export const ERAS: Record<string, Era> = {
  napoleonic: {
    id: 'napoleonic',
    name: 'Napoleonic Wars',
    description: 'Line infantry, skirmishers and cavalry among villages, forests, marshes and rolling hills, with a river to cross.',
    terrain: [['light_forest', 4, 10], ['hills', 4, 5], ['village', 3, 2], ['ruins', 1, 2], ['marsh', 2, 4], ['water', 1, 4]],
    armies: [
      { id: 'french', name: 'French Empire', description: 'Fast cavalry and the formidable Old Guard.', units: unitsOf('french', [
        { id: 'line', name: 'Line Infantry', code: 'L', points: 20, move: 3, strength: 4, defence: 3, climb: 1, morale: 3, rally: 0, fire: 3, range: 2 },
        { id: 'voltigeurs', name: 'Voltigeurs', code: 'V', points: 15, move: 5, strength: 2, defence: 2, climb: 2, morale: 3, rally: 0, fire: 3, range: 3 },
        { id: 'hussars', name: 'Hussars', code: 'H', points: 25, move: 7, strength: 3, defence: 2, climb: 1, morale: 3, rally: 0, fire: 0, range: 0 },
        { id: 'guard', name: 'Old Guard', code: 'G', points: 40, move: 3, strength: 6, defence: 4, climb: 1, morale: 5, rally: 1, fire: 4, range: 2 },
      ]) },
      { id: 'british', name: 'British Army', description: 'Steady redcoats and sharpshooting riflemen.', units: unitsOf('british', [
        { id: 'line', name: 'Redcoats', code: 'L', points: 25, move: 3, strength: 4, defence: 3, climb: 1, morale: 3, rally: 0, fire: 4, range: 2 },
        { id: 'rifles', name: '95th Rifles', code: 'R', points: 25, move: 5, strength: 2, defence: 2, climb: 2, morale: 3, rally: 0, fire: 4, range: 4 },
        { id: 'dragoons', name: 'Light Dragoons', code: 'D', points: 25, move: 7, strength: 3, defence: 2, climb: 1, morale: 3, rally: 0, fire: 0, range: 0 },
        { id: 'guards', name: 'Foot Guards', code: 'G', points: 40, move: 3, strength: 6, defence: 4, climb: 1, morale: 5, rally: 1, fire: 4, range: 2 },
      ]) },
      { id: 'austrian', name: 'Austrian Empire', description: 'Solid infantry, Grenzer skirmishers and heavy cuirassiers.', units: unitsOf('austrian', [
        { id: 'line', name: 'Line Infantry', code: 'L', points: 20, move: 3, strength: 4, defence: 3, climb: 1, morale: 3, rally: 0, fire: 3, range: 2 },
        { id: 'grenzer', name: 'Grenzers', code: 'Z', points: 15, move: 5, strength: 2, defence: 2, climb: 2, morale: 3, rally: 0, fire: 3, range: 3 },
        { id: 'cuirassiers', name: 'Cuirassiers', code: 'C', points: 30, move: 6, strength: 4, defence: 3, climb: 1, morale: 4, rally: 0, fire: 0, range: 0 },
        { id: 'grenadiers', name: 'Grenadiers', code: 'G', points: 35, move: 3, strength: 5, defence: 4, climb: 1, morale: 4, rally: 1, fire: 3, range: 2 },
      ]) },
      { id: 'prussian', name: 'Prussian Army', description: 'Landwehr in numbers, Jäger and hussars.', units: unitsOf('prussian', [
        { id: 'landwehr', name: 'Landwehr', code: 'W', points: 15, move: 3, strength: 3, defence: 2, climb: 1, morale: 2, rally: 0, fire: 2, range: 2 },
        { id: 'jager', name: 'Jäger', code: 'J', points: 20, move: 5, strength: 2, defence: 2, climb: 2, morale: 3, rally: 0, fire: 4, range: 3 },
        { id: 'hussars', name: 'Black Hussars', code: 'H', points: 25, move: 7, strength: 3, defence: 2, climb: 1, morale: 3, rally: 0, fire: 0, range: 0 },
        { id: 'guard', name: 'Guard Infantry', code: 'G', points: 40, move: 3, strength: 6, defence: 4, climb: 1, morale: 5, rally: 1, fire: 4, range: 2 },
      ]) },
    ],
  },
  ww2: {
    id: 'ww2',
    name: 'Second World War',
    description: 'Infantry, recon and armour fighting over forests, hills, marshes and ruined towns, with a river to cross.',
    terrain: [['light_forest', 5, 10], ['hills', 3, 4], ['ruins', 3, 3], ['marsh', 2, 4], ['water', 1, 4]],
    armies: [
      { id: 'us', name: 'US Infantry Division', description: 'Rifle squads backed by Shermans and paratroopers.', units: unitsOf('us', [
        { id: 'rifles', name: 'Rifle Squad', code: 'R', points: 20, move: 4, strength: 4, defence: 3, climb: 1, morale: 3, rally: 0, fire: 3, range: 3 },
        { id: 'recon', name: 'Recon Patrol', code: 'P', points: 15, move: 6, strength: 2, defence: 2, climb: 2, morale: 3, rally: 0, fire: 2, range: 3 },
        { id: 'sherman', name: 'Sherman', code: 'T', points: 45, move: 6, strength: 6, defence: 5, climb: 1, morale: 4, rally: 0, fire: 5, range: 5 },
        { id: 'airborne', name: 'Paratroopers', code: 'A', points: 30, move: 4, strength: 4, defence: 3, climb: 2, morale: 4, rally: 1, fire: 3, range: 3 },
      ]) },
      { id: 'german', name: 'German Panzergrenadiers', description: 'Grenadiers with heavy armour and mountain troops.', units: unitsOf('german', [
        { id: 'grenadiers', name: 'Grenadiers', code: 'G', points: 20, move: 4, strength: 4, defence: 3, climb: 1, morale: 3, rally: 0, fire: 3, range: 3 },
        { id: 'scouts', name: 'Scouts', code: 'S', points: 15, move: 6, strength: 2, defence: 2, climb: 2, morale: 3, rally: 0, fire: 2, range: 3 },
        { id: 'panzer', name: 'Panzer IV', code: 'P', points: 50, move: 5, strength: 7, defence: 5, climb: 1, morale: 4, rally: 0, fire: 6, range: 5 },
        { id: 'gebirgs', name: 'Gebirgsjäger', code: 'J', points: 30, move: 4, strength: 4, defence: 3, climb: 2, morale: 4, rally: 1, fire: 3, range: 3 },
      ]) },
      { id: 'british', name: 'British Infantry Division', description: 'Rifle sections, Bren carriers, Churchills and commandos.', units: unitsOf('british', [
        { id: 'riflemen', name: 'Rifle Section', code: 'R', points: 20, move: 4, strength: 4, defence: 3, climb: 1, morale: 3, rally: 0, fire: 3, range: 3 },
        { id: 'carrier', name: 'Bren Carrier', code: 'C', points: 20, move: 6, strength: 3, defence: 3, climb: 1, morale: 2, rally: 0, fire: 3, range: 3 },
        { id: 'churchill', name: 'Churchill', code: 'T', points: 45, move: 4, strength: 7, defence: 6, climb: 1, morale: 4, rally: 0, fire: 5, range: 4 },
        { id: 'commandos', name: 'Commandos', code: 'K', points: 30, move: 4, strength: 4, defence: 3, climb: 2, morale: 4, rally: 1, fire: 3, range: 3 },
      ]) },
      { id: 'soviet', name: 'Soviet Rifle Division', description: 'Masses of riflemen with T-34s.', units: unitsOf('soviet', [
        { id: 'riflemen', name: 'Rifle Squad', code: 'R', points: 15, move: 4, strength: 3, defence: 3, climb: 1, morale: 2, rally: 0, fire: 2, range: 3 },
        { id: 'scouts', name: 'Razvedchiki', code: 'S', points: 15, move: 6, strength: 2, defence: 2, climb: 2, morale: 3, rally: 0, fire: 2, range: 3 },
        { id: 't34', name: 'T-34', code: 'T', points: 45, move: 6, strength: 6, defence: 5, climb: 1, morale: 4, rally: 0, fire: 5, range: 5 },
        { id: 'guards', name: 'Guards Rifles', code: 'G', points: 30, move: 4, strength: 4, defence: 4, climb: 1, morale: 4, rally: 1, fire: 3, range: 3 },
      ]) },
    ],
  },
};

/** The most players an era allows: each player needs an army of their own. */
export const maxPlayers = (era: Era) => Math.min(MAX_PLAYERS, era.armies.length);

/** Every unit type in an era, keyed by its unique id. */
export const eraDatasheets = (era: Era): Record<string, Datasheet> => Object.assign({}, ...era.armies.map((a) => a.units));

export const armyOf = (era: Era, unitType: string): Army | undefined => era.armies.find((a) => unitType in a.units);

// ---------------------------------------------------------------- map sizes and point limits

/**
 * A battlefield size (#145). The map has no edges: the size sets how far the starting zones lie from the
 * centre of the battle, and how big they are.
 */
export interface MapSize {
  id: string;
  name: string;
  /**
   * A reference distance for the players' directions and the search for the zones. It no longer sets how big the battle
   * is (#261): the starting distance and the number of players do (`objectiveRing`, `zoneRadius`).
   */
  radius: number;
  turnLimit: number;
  /** A starting zone is every hex within this many of its middle. */
  zoneDepth: number;
  objectives: number;
  /** The fewest rounds a game on this map may have (#109): armies take a while to meet on it. */
  minRounds?: number;
}

export const MAP_SIZES: Record<string, MapSize> = {
  small: { id: 'small', name: 'Small', radius: 9, turnLimit: 10, zoneDepth: 3, objectives: 3, minRounds: 8 },
  medium: { id: 'medium', name: 'Medium', radius: 12, turnLimit: 12, zoneDepth: 3, objectives: 5 },
  large: { id: 'large', name: 'Large', radius: 17, turnLimit: 15, zoneDepth: 3, objectives: 5 },
};

export const POINT_LIMITS = [100, 150, 200, 250, 300];
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

// ---------------------------------------------------------------- starting zones

/** The centre of the battle (#145): the objectives are around it, the starting zones on a circle round it. */
export const CENTRE: HexKey = '0,0';

/**
 * Where a player starts (#145): their place in the turn order spaces the players evenly round the centre,
 * the first in the west, and the rest going round clockwise (2 players: west and east; 3: a third of a turn
 * apart; 4: west, north, east and south). Screen degrees: 0 is east, 90 south.
 */
export const zoneAngle = (side: number, players: number) => (180 + (side * 360) / Math.max(1, players)) % 360;

/** The compass direction of an angle, in words, for the setup screen. */
export function directionName(degrees: number): string {
  // 16 points (#232): with three players the zones are 60° from east, which 8 points named "north-east" though
  // they look nearly north.
  const names = ['east', 'east-south-east', 'south-east', 'south-south-east', 'south', 'south-south-west', 'south-west', 'west-south-west',
    'west', 'west-north-west', 'north-west', 'north-north-west', 'north', 'north-north-east', 'north-east', 'east-north-east'];
  return names[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16];
}

/** The hexes a player may deploy in: every hex within the size's zoneDepth of the middle of their zone, `radius` from the centre. */
export function startingZone(size: MapSize, side: number, players: number, radius = size.radius): HexKey[] {
  return hexesWithin(hexAt(CENTRE, zoneAngle(side, players), radius), size.zoneDepth);
}

/** One turn's march (#259): the commonest move, in hexes of open ground. */
export const ONE_TURN = 4;

/**
 * How far from the centre the starting zones are (#259): as near as they can be with every zone at least ONE_TURN
 * from the nearest objective and from every other zone, so the armies start one turn from the objective or from
 * each other, on any map size. In Capture the Flags the flags stand in front of the zones and move with them: each
 * zone is one turn from the other players' flags.
 */
export function zoneRadius(size: MapSize, scenario: string, objectives: HexKey[], players: number): number {
  for (let r = size.zoneDepth + 1; r < 4 * size.radius; r++) {
    const zones = Array.from({ length: players }, (_, s) => startingZone(size, s, players, r));
    // Capture the Flags: the flags move with the zones, and each player's targets are the others' flags.
    const flags = scenario === 'flags' ? zones.map((_, s) => flagHex(size, s, players, r)) : [];
    if (flags.length && new Set(flags).size < flags.length) continue;
    const targetsOf = (i: number) => (scenario === 'flags' ? flags.filter((_, j) => j !== i) : objectives);
    const ok = zones.every((z, i) => z.every((h) => targetsOf(i).every((o) => distance(h, o) >= ONE_TURN)
      && zones.every((w, j) => j === i || w.every((k) => distance(h, k) >= ONE_TURN))));
    if (ok) return r;
  }
  return size.radius;
}

// ---------------------------------------------------------------- scenarios (#37)

export interface Scenario {
  id: string;
  name: string;
  /** One line for the setup screen and the rules. */
  description: string;
  /** Where the objectives come from: chosen number in the middle, one at the centre, none, or a flag per player. */
  objectives: 'choose' | 'centre' | 'none' | 'flags';
}

/** King of the Hill: the first player to this many points wins at once. */
export const HILL_TARGET = 5;
/** Capture the Flags: points for each enemy flag held at the end of your turn. */
export const FLAG_POINTS = 2;
/** Hold the Field (#217): what each flag scores at the end of its army's turn (#255). A placeholder until the lead settles it. */
export const HOLD_FLAG_POINTS = 1;
/** Hold the Field's flags rise in value toward the end (#242): the battle in thirds, scoring 1, 2, then 3 a turn. */
export const FLAG_STAGES = 3;
export function holdFlagPoints(round: number, turnLimit: number): number {
  return HOLD_FLAG_POINTS + Math.min(FLAG_STAGES - 1, Math.floor(((Math.max(1, round) - 1) * FLAG_STAGES) / Math.max(1, turnLimit)));
}
/** The first round of each stage of flag value (#242), for the rules and the page: [1, 5, 9] in 12 rounds. */
export function flagStageStarts(turnLimit: number): number[] {
  const starts: number[] = [];
  for (let r = 1; r <= turnLimit; r++) if (holdFlagPoints(r, turnLimit) > starts.length) starts.push(r);
  return starts;
}

export const SCENARIOS: Record<string, Scenario> = {
  hold: { id: 'hold', name: 'Hold the Field', objectives: 'choose',
    description: `Objectives round the centre of the battle. End a unit's move on an objective to plant your flag there; it stays, even when the unit leaves, until an enemy unit ends its move there. At the end of each of your turns, each of your flags scores for you: ${HOLD_FLAG_POINTS} a round in the first third of the battle, ${HOLD_FLAG_POINTS + 1} in the second, ${HOLD_FLAG_POINTS + 2} in the last. Bringing down an enemy unit scores too: more for a weaker army picking off units of a stronger one.` },
  hill: { id: 'hill', name: 'King of the Hill', objectives: 'centre',
    description: `One objective at the centre. At the end of your turn, if you hold it, you score 1: the first to ${HILL_TARGET} wins at once.` },
  annihilation: { id: 'annihilation', name: 'Annihilation', objectives: 'none',
    description: 'No objectives. Score the point value of every enemy unit you destroy, or that breaks and disbands.' },
  flags: { id: 'flags', name: 'Capture the Flags', objectives: 'flags',
    description: `Each player has a flag in front of their starting zone. At the end of your turn, you score ${FLAG_POINTS} for each enemy flag you hold. Bringing down an enemy unit scores too: more for a weaker army picking off units of a stronger one.` },
  decisive: { id: 'decisive', name: 'Decisive Ground', objectives: 'choose',
    description: 'Objectives round the centre of the battle, scored only when the battle ends: each player scores 1 for each objective they hold. Bringing down an enemy unit scores at once: more for a weaker army picking off units of a stronger one.' },
};
export const DEFAULT_SCENARIO = 'hold';
export const ROUND_OPTIONS = [6, 8, 10, 12, 15];
/** The numbers of rounds a game on a map size may have (#109). */
export const roundOptions = (sizeId: string) => ROUND_OPTIONS.filter((n) => n >= (MAP_SIZES[sizeId]?.minRounds ?? 0));
export const OBJECTIVE_OPTIONS = [1, 3, 5];

/** Capture the Flags: each player's flag, in front of their starting zone, toward the centre. */
export function flagHex(size: MapSize, side: number, players: number, radius = size.radius): HexKey {
  return hexAt(CENTRE, zoneAngle(side, players), radius - size.zoneDepth - 2);
}

/**
 * The objective in the gap between two neighbouring players: as near as can be the same number of steps
 * from both their zones, within two steps of the middle of the gap, `ring` steps from the centre (or one
 * step either side, if that evens it). On a hex grid a direction halfway between two players isn't always
 * halfway in steps (#145).
 */
function between(size: MapSize, a: number, b: number, players: number, mid: number, ring: number): HexKey {
  const ma = hexAt(CENTRE, zoneAngle(a, players), size.radius);
  const mb = hexAt(CENTRE, zoneAngle(b, players), size.radius);
  const aim = hexAt(CENTRE, mid, ring);
  const scoreOf = (h: HexKey) => [Math.abs(distance(ma, h) - distance(mb, h)), Math.abs(distance(CENTRE, h) - ring), distance(aim, h)];
  let best = aim;
  let bestScore = scoreOf(aim);
  for (const h of hexesWithin(aim, 2)) {
    if (Math.abs(distance(CENTRE, h) - ring) > 1) continue;
    const score = scoreOf(h);
    const d = score.findIndex((x, i) => x !== bestScore[i]);
    if ((d >= 0 && score[d] < bestScore[d]) || (d < 0 && h < best)) { best = h; bestScore = score; }
  }
  return best;
}

/**
 * Objectives round the centre (#77, #145), placed so every player is equally placed whenever the counts
 * allow: at the centre when the count doesn't divide evenly among the players, and the rest on a ring,
 * spread through the gaps between the players' directions. (Five objectives among three players can't be
 * exact; the map fairness check then evens out what it can.)
 */
export function objectiveHexes(size: MapSize, count: number, players: number, ring = objectiveRing(size, count, players)): HexKey[] {
  const step = 360 / players;
  const out: HexKey[] = [];
  let rest = count;
  if (count % players !== 0) { out.push(CENTRE); rest--; }
  if (rest > 0 && rest % players === 0) {
    const g = rest / players;
    for (let i = 0; i < players; i++) {
      const mid = zoneAngle(i, players) + step / 2;
      if (g === 1) out.push(between(size, i, (i + 1) % players, players, mid, ring));
      else for (let j = 0; j < g; j++) out.push(hexAt(CENTRE, mid + (j - (g - 1) / 2) * (step / (g + 1)), ring));
    }
  } else {
    for (let j = 0; j < rest; j++) out.push(hexAt(CENTRE, 180 + step / 2 + (j * 360) / rest, ring));
  }
  return [...new Set(out)];
}

/**
 * How far from the centre the objectives stand (#261): the nearest ring, from 2 hexes out, on which every objective is
 * at least ONE_TURN from every other. The starting zones then stand ONE_TURN beyond them (`zoneRadius`), so the size of
 * the battle comes from the starting distance and the number of players and objectives, not from a chosen map size.
 */
export function objectiveRing(size: MapSize, count: number, players: number): number {
  for (let r = 2; r < 4 * size.radius; r++) {
    const hexes = objectiveHexes(size, count, players, r);
    if (hexes.length === count && hexes.every((a, i) => hexes.every((b, j) => j <= i || distance(a, b) >= ONE_TURN))) return r;
  }
  return Math.max(2, Math.round(size.radius * 0.45));
}

// ---------------------------------------------------------------- map generation

/** Terrain an objective may stand on (#107): no marsh, forest or ruins to hide in or bog down. */
export const OBJECTIVE_TERRAIN: TerrainType[] = ['open', 'hills', 'village'];
/** An objective needs at least this many sides a unit can come in by (#107). */
export const OBJECTIVE_APPROACHES = 2;
export const MAP_TRIES = 40;
/** How long creating a game may spend looking for a fair battlefield (#141, #145). */
export const MAP_SEARCH_MS = 1500;

/**
 * Whether an objective hex is fair to fight over (#107): no cliff on any of its edges, and at least
 * OBJECTIVE_APPROACHES sides a unit can come in by, from a passable hex no more than a level away, without
 * fording a river.
 */
export function clearObjective(map: GameMap, hex: HexKey): boolean {
  const around = neighboursOn(map, hex);
  if (around.some((n) => Math.abs(elevationAt(map, n) - elevationAt(map, hex)) >= 2)) return false;
  const ways = around.filter((n) => !terrainAt(map, n).impassable && !hasRiver(map, hex, n));
  return ways.length >= OBJECTIVE_APPROACHES;
}

/** What stopping at a river bank costs, in movement, when judging fairness (#141): most of a turn's move. */
export const FORD_STOP_COST = 3;
/** How much more one side's movement to the objectives may cost than another's, for a fair map (#141). */
export const FAIR_TOLERANCE = 3;

/**
 * The cheapest movement from a starting zone to each objective (#141), as an infantry unit would move:
 * road steps are cheap, a river without a bridge means stopping at the bank (FORD_STOP_COST more), and
 * cliffs (two levels or more) can't be climbed.
 */
export function objectiveCosts(map: GameMap, zone: HexKey[], objectives: HexKey[], maxCost = 120, fordCost = FORD_STOP_COST): number[] {
  const best = new Map<HexKey, number>(zone.filter((h) => !terrainAt(map, h).impassable).map((h) => [h, 0]));
  // A binary heap of [cost, hex], so a big map stays quick (the map is rebuilt each time a link opens).
  const heap: [number, HexKey][] = [];
  const push = (e: [number, HexKey]) => {
    heap.push(e);
    for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = (): [number, HexKey] => {
    const top = heap[0]; const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1; const r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  for (const h of best.keys()) push([0, h]);
  const wanted = new Set(objectives);
  let found = 0;
  while (heap.length && found < wanted.size) {
    const [cost, h] = pop();
    if (cost > best.get(h)!) continue;
    if (wanted.has(h)) found++;
    if (cost > maxCost) break; // a boundless map (#145): give up on what is this far away
    for (const n of neighboursOn(map, h)) {
      if (Math.abs(elevationAt(map, n) - elevationAt(map, h)) >= 2) continue;
      const step = stepCost(map, h, n);
      if (!Number.isFinite(step)) continue;
      const ford = hasRiver(map, h, n) && !hasRoad(map, h, n);
      if (ford && !Number.isFinite(fordCost)) continue; // #236: no fording at all
      const c = cost + step + (ford ? fordCost : 0);
      if (!best.has(n) || c < best.get(n)!) { best.set(n, c); push([c, n]); }
    }
  }
  return objectives.map((o) => best.get(o) ?? Infinity);
}

/**
 * How unfair a map's objectives are between the starting zones (#141): the spread, across every side
 * (#146: all of them, now that they are spaced evenly round the centre, #145), of the movement to each
 * side's nearest objective, plus the spread of the average movement to all of them. 0 is perfectly even;
 * FAIR_TOLERANCE or less counts as fair.
 */
export function unfairness(map: GameMap, zones: HexKey[][], objectives: HexKey[]): number {
  if (!objectives.length || zones.length < 2) return 0;
  const costs = zones.map((z) => objectiveCosts(map, z, objectives));
  const nearest = costs.map((c) => Math.min(...c));
  const mean = costs.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  return spread(nearest) + spread(mean);
}

/**
 * The hexes of a starting zone boxed in (#236): from them a unit can't leave the zone without fording a river (no
 * bridge) or climbing a cliff, so its first move is spent at the bank. Playtest 12: a zone inside a river loop cost
 * its player about five rounds.
 */
export function boxedIn(map: GameMap, zone: HexKey[]): HexKey[] {
  const inZone = new Set(zone);
  const open = (a: HexKey, b: HexKey) => !terrainAt(map, b).impassable && Math.abs(elevationAt(map, b) - elevationAt(map, a)) < 2
    && (!hasRiver(map, a, b) || hasRoad(map, a, b));
  // Every zone hex that can walk out of the zone without a ford or a cliff, found by spreading from the way out.
  const free = new Set<HexKey>();
  const queue: HexKey[] = [];
  for (const h of zone) {
    if (terrainAt(map, h).impassable) continue;
    if (neighboursOn(map, h).some((n) => !inZone.has(n) && open(h, n))) { free.add(h); queue.push(h); }
  }
  while (queue.length) {
    const h = queue.pop()!;
    for (const n of neighboursOn(map, h)) if (inZone.has(n) && !free.has(n) && open(n, h)) { free.add(n); queue.push(n); }
  }
  return zone.filter((h) => !terrainAt(map, h).impassable && !free.has(h));
}
/** How much a boxed-in zone counts against a map (#236): per zone, its share of boxed-in hexes, times this. */
export const BOXED_IN_WEIGHT = 8;
/** How much a starting zone's share of ford-bound hexes counts against a map (#236). */
export const FORD_BOUND_WEIGHT = 8;

/**
 * The hexes of a starting zone from which the way to the nearest objective must ford a river (#236): its cost with
 * no fording is at least FORD_STOP_COST more than with. Jordan's zone in playtest 12 sat in a river loop facing the
 * fight: 34 of its 37 hexes were ford-bound, the other zones' none. Worked out backwards from the objectives, twice
 * (fording allowed, and not), for speed.
 */
export function fordBound(map: GameMap, zone: HexKey[], objectives: HexKey[]): HexKey[] {
  if (!objectives.length || !zone.length) return [];
  const withFord = objectiveCosts(map, objectives, zone, 60);
  const without = objectiveCosts(map, objectives, zone, 60, Infinity);
  return zone.filter((h, i) => !terrainAt(map, h).impassable && Number.isFinite(withFord[i]) && without[i] - withFord[i] >= FORD_STOP_COST);
}

/**
 * The battlefield for a game (#107, #141, #145): a boundless map drawn from the game's seed, redrawn from
 * related seeds (in a fixed order, so a link always rebuilds the same map) until every objective is clear and
 * the movement to them is even between the sides; if no draw manages both, the clear one that is fairest
 * (or the first). The starting zones and objectives are kept passable, and each objective stands on open
 * ground, a hill or a village. The draw chosen travels in the link, so opening a game rebuilds just that one.
 */
function battlefield(era: Era, seed: number, objectives: HexKey[], sideZones: HexKey[][], mapTry?: number): { map: GameMap; mapTry: number } {
  const zones = sideZones.flat();
  const draw = (k: number) => worldFor(era, (seed + k * 7919) >>> 0, objectives, zones);
  let chosen = mapTry ?? 0;
  let map = draw(chosen);
  if (mapTry === undefined) {
    let best: { map: WorldMap; score: number; k: number } | null = null;
    // Only the game's creator searches (the draw chosen travels in the link), so the search can stop on time:
    // after MAP_SEARCH_MS it keeps the fairest draw found so far.
    const started = Date.now();
    for (let k = 0; k < MAP_TRIES && (k < 2 || Date.now() - started < MAP_SEARCH_MS); k++) {
      const m = k === 0 ? map : draw(k);
      if (!objectives.every((h) => clearObjective(m, h))) continue;
      // #236: a starting zone a river or a cliff boxes in counts against the draw, as if the movement were uneven.
      const boxed = sideZones.reduce((n, z) => n + (z.length ? boxedIn(m, z).length / z.length : 0), 0);
      const bound = sideZones.reduce((n, z) => n + (z.length ? fordBound(m, z, objectives).length / z.length : 0), 0);
      const score = unfairness(m, sideZones, objectives) + boxed * BOXED_IN_WEIGHT + bound * FORD_BOUND_WEIGHT;
      if (!best || score < best.score) best = { map: m, score, k };
      if (score <= FAIR_TOLERANCE) break;
    }
    if (best) { map = best.map; chosen = best.k; }
  }
  return { map, mapTry: chosen };
}

/** One draw of the boundless map, with the setup's terrain overrides (#107, #145). */
export function worldFor(era: Era, seed: number, objectives: HexKey[], zones: HexKey[]): WorldMap {
  const base: WorldMap = { kind: 'world', seed, clusters: era.terrain, overrides: {} };
  const overrides: Record<HexKey, TerrainType> = {};
  // Nobody starts in a lake, or has an objective in one.
  for (const h of [...zones, ...objectives]) if (terrainAt(base, h).impassable) overrides[h] = 'open';
  for (const h of objectives) {
    if (OBJECTIVE_TERRAIN.includes(terrainTypeAt(base, h)) && !overrides[h]) continue;
    overrides[h] = 'open';
    // Dense forest is only the heart of a forest: a neighbour no longer surrounded by forest thins out.
    for (const n of neighbors(h)) if (terrainTypeAt(base, n) === 'dense_forest') overrides[n] = 'light_forest';
  }
  return { ...base, overrides };
}

// ---------------------------------------------------------------- the game at turn 0

export interface SetupPlayer { id: PlayerId; side: number }

/** Scenario choices made at setup; anything left out takes the scenario's and the map size's default. */
export interface ScenarioOptions {
  scenario?: string; rounds?: number; objectives?: number;
  /** Which draw of the map to use (#141), as found when the game was created; searched for if left out. */
  mapTry?: number;
  /** Random events (#176): the deck, or none. */
  events?: 'none' | 'mild' | 'full';
}

/** A new game at turn 0: map and objectives, no units yet; player 1 deploys first. */
export function createSetupState(eraId: string, sizeId: string, pointLimit: number, players: SetupPlayer[], seed: number, opts: ScenarioOptions = {}): GameState {
  const era = ERAS[eraId];
  const size = MAP_SIZES[sizeId];
  const scenario = SCENARIOS[opts.scenario ?? DEFAULT_SCENARIO];
  if (!era) throw new Error(`Unknown era ${eraId}`);
  if (!size) throw new Error(`Unknown map size ${sizeId}`);
  if (!scenario) throw new Error(`Unknown scenario ${opts.scenario}`);
  const objectives =
    scenario.objectives === 'none' ? [] :
    scenario.objectives === 'centre' ? [CENTRE] :
    scenario.objectives === 'flags' ? players.map((p) => flagHex(size, p.side, players.length, zoneRadius(size, 'flags', [], players.length))) :
    objectiveHexes(size, opts.objectives ?? size.objectives, players.length);
  const radius = zoneRadius(size, scenario.id, objectives, players.length);
  const objectiveOwners = scenario.objectives === 'flags' ? players.map((p) => p.id) : objectives.map(() => null);
  return {
    era: eraId,
    size: sizeId,
    pointLimit,
    phase: 'deploy',
    armies: Object.fromEntries(players.map((p) => [p.id, null])),
    seed,
    turn: 0,
    current: 0,
    turnLimit: opts.rounds ?? size.turnLimit,
    ...(() => { const b = battlefield(era, seed, objectives, players.map((p) => startingZone(size, p.side, players.length, radius)), opts.mapTry); return { map: b.map, mapTry: b.mapTry }; })(),
    datasheets: eraDatasheets(era),
    players: players.map((p) => ({ id: p.id, side: p.side })),
    units: [],
    objectives,
    scenario: scenario.id,
    objectiveOwners,
    claims: objectives.map(() => null),
    scores: Object.fromEntries(players.map((p) => [p.id, 0])),
    finished: false,
    result: null,
    // Random events (#176, #199): the deck, the players' key commitments (made as they deploy), the cards in force, the hands.
    ...(opts.events && opts.events !== 'none' ? { events: { deck: opts.events, keys: players.map(() => ''), roots: players.map(() => ''), last: '', active: [], drawn: false, hands: players.map(() => []), played: false, deferred: [] } } : {}),
  };
}

// ---------------------------------------------------------------- turn 0: deployment

export interface Placement {
  type: string;
  hex: HexKey;
  facing?: Facing;
}

export interface Deployment {
  army: string;
  units: Placement[];
  /** The player's key commitment (#176, see keys.ts), when the game has random events. */
  key?: string;
  /** The root binding the player's hidden cards (#204, see keys.ts), when the game has random events. */
  root?: string;
}

export const zoneOf = (state: GameState, playerId: PlayerId): HexKey[] => {
  const p = state.players.find((x) => x.id === playerId);
  if (!p) return [];
  const size = MAP_SIZES[state.size];
  return startingZone(size, p.side, state.players.length, zoneRadius(size, state.scenario, state.objectives, state.players.length));
};

export const deploymentCost = (state: GameState, d: Pick<Deployment, 'units'>) =>
  d.units.reduce((n, u) => n + (state.datasheets[u.type]?.points ?? 0), 0);

/** Check a player's deployment. Input is untrusted. */
export function validateDeployment(state: GameState, playerId: PlayerId, input: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const era = ERAS[state.era];
  const d = input as Partial<Deployment> | null;
  const army = era.armies.find((a) => a.id === d?.army);
  if (state.phase !== 'deploy') errors.push('The battle has already begun.');
  if (!army) return { ok: false, errors: [...errors, 'Choose one of this era\'s armies.'] };
  if (Object.entries(state.armies).some(([p, a]) => p !== playerId && a === army.id)) errors.push(`The ${army.name} has already been chosen by another player.`);
  const units = Array.isArray(d?.units) ? d!.units : [];
  if (!units.length) errors.push('Place at least one unit.');
  const zone = new Set(zoneOf(state, playerId));
  const taken = new Set(state.units.filter((u) => u.strength > 0).map((u) => u.hex));
  for (const u of units) {
    const ds = army.units[u?.type];
    if (!ds) { errors.push(`${u?.type}: not a unit of the ${army.name}.`); continue; }
    if (!zone.has(u.hex)) errors.push(`${ds.name}: must be placed in your starting zone.`);
    else if (terrainAt(state.map, u.hex).impassable) errors.push(`${ds.name}: can't be placed in water.`);
    if (taken.has(u.hex)) errors.push(`${ds.name}: that hex is already taken.`);
    taken.add(u.hex);
  }
  const cost = deploymentCost(state, { units: units.filter((u) => army.units[u?.type]) });
  if (cost > state.pointLimit) errors.push(`The army costs ${cost} points; the limit is ${state.pointLimit}.`);
  if (state.events && (!isCommitment(d?.key) || !isRoot(d?.root))) errors.push('Missing the player\'s key for random events.');
  return { ok: errors.length === 0, errors };
}

/**
 * The current player's turn 0: add their units. After the last player deploys, round 1 begins
 * with the first player in turn order.
 */
export function resolveDeployment(prev: GameState, d: Deployment): { state: GameState; events: DeployEvent[] } {
  const state = structuredClone(prev);
  const me = state.players[state.current].id;
  const check = validateDeployment(state, me, d);
  if (!check.ok) throw new Error(check.errors.join(' '));
  let n = state.units.length;
  const counts: Record<string, number> = {};
  const toward = CENTRE;
  for (const p of d.units) {
    const ds = state.datasheets[p.type];
    counts[p.type] = (counts[p.type] || 0) + 1;
    const unit: Unit = {
      id: `u${++n}`,
      owner: me,
      type: p.type,
      name: `${ds.name} ${counts[p.type]}`,
      hex: p.hex,
      facing: p.facing ?? facingToward(p.hex, toward),
      strength: ds.strength,
    };
    state.units.push(unit);
  }
  state.armies[me] = d.army;
  if (state.events) { state.events.keys[state.current] = d.key!; (state.events.roots ??= state.players.map(() => ''))[state.current] = d.root!; } // #176, #204
  const event: DeployEvent = { type: 'deploy', player: me, army: d.army, units: d.units.length, points: deploymentCost(state, d) };
  if (state.current + 1 < state.players.length) state.current += 1;
  else {
    state.phase = 'battle';
    state.turn = 1;
    state.current = 0;
  }
  return { state, events: [event] };
}
