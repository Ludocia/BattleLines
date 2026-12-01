// The boundless battlefield (#145): terrain drawn from the game's seed at any hex, with no edges.
// Every feature belongs to a "cell" of the plane and is drawn from a random generator seeded by the
// game's seed and the cell, so any hex can be worked out on its own, in any order, in any browser, and
// always comes out the same. Shared with the browser; no dependencies beyond the hex helpers.
import { key, parse, neighbors, distance, FACING_ANGLES } from './hex.js';
import { createRng, type Rng } from './rng.js';
import type { HexKey, TerrainType, WorldMap } from './types.js';

// ---------------------------------------------------------------- cells

/** A cell is CELL_W columns by CELL_H rows of hexes; features are scattered cell by cell. */
const CELL_W = 8;
const CELL_H = 7;
/** Hexes in a cell, and in the 16×12 map the eras' terrain densities were written for. */
const CELL_AREA = CELL_W * CELL_H;
const DENSITY_AREA = 16 * 12;

const floorDiv = (a: number, b: number) => Math.floor(a / b);
const cellOf = (hex: HexKey): [number, number] => { const i = hex.indexOf(','); return [floorDiv(+hex.slice(0, i), CELL_W), floorDiv(+hex.slice(i + 1), CELL_H)]; };

/** A hash of whole numbers, for seeding a cell's generator. */
function hash(...xs: number[]): number {
  let h = 0x811c9dc5;
  for (const x of xs) {
    h ^= x | 0;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995) >>> 0;
    h ^= h >>> 15;
  }
  return h >>> 0;
}
const SALT = { peak: 1, cluster: 2, spring: 3, road: 4 } as const;
const rngFor = (map: WorldMap, salt: number, ...xs: number[]): Rng => createRng(hash(map.seed, salt, ...xs));
const cellHex = (rng: Rng, cx: number, cy: number): HexKey => key(cx * CELL_W + rng.int(CELL_W), cy * CELL_H + rng.int(CELL_H));
/** How many of a feature a cell gets, for `perMap` of them on a 16×12 map: whole ones, and a chance of one more. */
const countFor = (rng: Rng, perMap: number) => { const e = (perMap * CELL_AREA) / DENSITY_AREA; return Math.floor(e) + (rng.next() < e - Math.floor(e) ? 1 : 0); };
function* cellsAround(hex: HexKey, reach: number): Generator<[number, number]> {
  const [cx, cy] = cellOf(hex);
  const rx = Math.ceil(reach / CELL_W) + 1;
  const ry = Math.ceil(reach / CELL_H) + 1;
  for (let y = cy - ry; y <= cy + ry; y++) for (let x = cx - rx; x <= cx + rx; x++) yield [x, y];
}

// ---------------------------------------------------------------- caches, one set per map

/**
 * Everything drawn from the seed alone is shared by every version of a map (the setup's overrides only
 * change a few hexes); the terrain and heights with the overrides are kept per version.
 */
interface Cache {
  peaks: Map<string, { hex: HexKey; height: number; q: number; r: number }[]>;
  clusters: Map<string, { type: TerrainType; start: HexKey; hexes: Set<HexKey> }[]>;
  /** Each cell's hexes, painted with their clusters' terrain (forest hearts not yet dense). */
  tiles: Map<string, Map<HexKey, TerrainType>>;
  /** Terrain and heights as drawn, before overrides; rivers and roads follow these. */
  natural: Map<HexKey, TerrainType>;
  naturalElevation: Map<HexKey, number>;
  rivers: Map<string, Set<string>>;
  riverCells: Map<string, string[][]>;
  roads: Map<string, Set<string>>;
  townRoads: Map<HexKey, string[]>;
}
interface Overlay { terrain: Map<HexKey, TerrainType>; elevation: Map<HexKey, number> }
const caches = new Map<string, Cache>();
const overlays = new Map<string, Overlay>();
const baseKey = (map: WorldMap) => `${map.seed}|${JSON.stringify(map.clusters)}`;
// A map object is looked up by identity first: building its key on every call was the slowest part.
const byObject = new WeakMap<WorldMap, Cache>();
const overlayByObject = new WeakMap<WorldMap, Overlay>();
function cacheOf(map: WorldMap): Cache {
  const known = byObject.get(map);
  if (known) return known;
  const k = baseKey(map);
  let c = caches.get(k);
  if (!c) {
    if (caches.size > 60) caches.delete(caches.keys().next().value!); // keep a few maps: setup tries several
    c = { peaks: new Map(), clusters: new Map(), tiles: new Map(), natural: new Map(), naturalElevation: new Map(), rivers: new Map(), riverCells: new Map(), roads: new Map(), townRoads: new Map() };
    caches.set(k, c);
  }
  byObject.set(map, c);
  return c;
}
function overlayOf(map: WorldMap): Overlay {
  const known = overlayByObject.get(map);
  if (known) return known;
  const k = `${baseKey(map)}|${Object.entries(map.overrides).sort().join(';')}`;
  let o = overlays.get(k);
  if (!o) {
    if (overlays.size > 60) overlays.delete(overlays.keys().next().value!);
    o = { terrain: new Map(), elevation: new Map() };
    overlays.set(k, o);
  }
  overlayByObject.set(map, o);
  return o;
}

// ---------------------------------------------------------------- the lie of the land

/** Rises: about one per cell, each sloping down a level every two hexes (as on the old maps). */
function peaksOf(map: WorldMap, cx: number, cy: number) {
  const c = cacheOf(map);
  const k = `${cx},${cy}`;
  let p = c.peaks.get(k);
  if (!p) {
    const rng = rngFor(map, SALT.peak, cx, cy);
    const hex = cellHex(rng, cx, cy);
    const height = 2 + rng.int(2);
    const [q, r] = axialOf(hex);
    p = rng.next() < 0.9 ? [{ hex, height, q, r }] : [];
    c.peaks.set(k, p);
  }
  return p;
}
const PEAK_REACH = 8;
/** Axial coordinates of a hex, for quick distances. */
function axialOf(hex: HexKey): [number, number] {
  const i = hex.indexOf(',');
  const col = +hex.slice(0, i), row = +hex.slice(i + 1);
  return [col - (row - (row & 1)) / 2, row];
}
const axialDistance = (q1: number, r1: number, q2: number, r2: number) => (Math.abs(q1 - q2) + Math.abs(r1 - r2) + Math.abs(q1 + r1 - q2 - r2)) / 2;
/** The ground's height, before hills and lakes: the highest of the slopes of the rises around. */
function ground(map: WorldMap, hex: HexKey): number {
  let h = 0;
  const [q, r] = axialOf(hex);
  for (const [x, y] of cellsAround(hex, PEAK_REACH)) for (const p of peaksOf(map, x, y)) h = Math.max(h, p.height - Math.floor(axialDistance(q, r, p.q, p.r) / 2));
  return h;
}

// ---------------------------------------------------------------- terrain clusters

/** The terrain clusters a cell starts: for each type in the era's list, its share of the clusters. */
function clustersOf(map: WorldMap, cx: number, cy: number) {
  const c = cacheOf(map);
  const k = `${cx},${cy}`;
  let list = c.clusters.get(k);
  if (!list) {
    list = [];
    map.clusters.forEach(([type, perMap, size], t) => {
      const rng = rngFor(map, SALT.cluster, cx, cy, t);
      for (let i = countFor(rng, perMap); i > 0; i--) {
        const start = cellHex(rng, cx, cy);
        // Grown as on the old maps: each step claims a random hex of the frontier.
        const hexes = new Set<HexKey>();
        let frontier = [start];
        for (let j = 0; j < size && frontier.length; j++) {
          const h = rng.pick(frontier);
          hexes.add(h);
          frontier = frontier.concat(neighbors(h));
        }
        list!.push({ type, start, hexes });
      }
    });
    c.clusters.set(k, list);
  }
  return list;
}
const maxClusterSize = (map: WorldMap) => Math.max(1, ...map.clusters.map(([, , size]) => size));

/**
 * A cell's hexes painted with the clusters that reach them, in the era's order (a later type covers an
 * earlier one, as on the old maps), worked out once for the whole cell.
 */
function tileOf(map: WorldMap, cx: number, cy: number): Map<HexKey, TerrainType> {
  const c = cacheOf(map);
  const k = `${cx},${cy}`;
  let tile = c.tiles.get(k);
  if (tile) return tile;
  tile = new Map();
  const centre = key(cx * CELL_W + (CELL_W >> 1), cy * CELL_H + (CELL_H >> 1));
  const near = [...cellsAround(centre, maxClusterSize(map) + CELL_W)].flatMap(([x, y]) => clustersOf(map, x, y));
  for (const [type] of map.clusters) {
    for (const cl of near) {
      if (cl.type !== type) continue;
      for (const h of cl.hexes) { const [hx, hy] = cellOf(h); if (hx === cx && hy === cy) tile.set(h, type); }
    }
  }
  c.tiles.set(k, tile);
  return tile;
}
/** The terrain a hex's clusters give it: open where none reaches. */
function clusterTerrain(map: WorldMap, hex: HexKey): TerrainType {
  const [cx, cy] = cellOf(hex);
  return tileOf(map, cx, cy).get(hex) ?? 'open';
}
const forest = (t: TerrainType) => t === 'light_forest' || t === 'dense_forest';

/** The terrain as drawn, before the setup's overrides: its cluster, with the heart of a forest dense. */
function naturalTerrain(map: WorldMap, hex: HexKey): TerrainType {
  const c = cacheOf(map);
  let t = c.natural.get(hex);
  if (t) return t;
  t = clusterTerrain(map, hex);
  if (t === 'light_forest' && neighbors(hex).every((n) => forest(clusterTerrain(map, n)))) t = 'dense_forest';
  c.natural.set(hex, t);
  return t;
}
function naturalElevation(map: WorldMap, hex: HexKey): number {
  const c = cacheOf(map);
  let e = c.naturalElevation.get(hex);
  if (e !== undefined) return e;
  const t = naturalTerrain(map, hex);
  e = t === 'water' ? 0 : ground(map, hex) + (t === 'hills' ? 1 : 0);
  c.naturalElevation.set(hex, e);
  return e;
}

/** A hex's terrain: as drawn, then the setup's overrides (#107). */
export function worldTerrain(map: WorldMap, hex: HexKey): TerrainType {
  return map.overrides[hex] ?? naturalTerrain(map, hex);
}

/** A hex's height: the ground, a level more on a hill; lakes lie at 0. */
export function worldElevation(map: WorldMap, hex: HexKey): number {
  if (!map.overrides[hex]) return naturalElevation(map, hex);
  const o = overlayOf(map);
  let e = o.elevation.get(hex);
  if (e !== undefined) return e;
  const t = worldTerrain(map, hex);
  e = t === 'water' ? 0 : ground(map, hex) + (t === 'hills' ? 1 : 0);
  o.elevation.set(hex, e);
  return e;
}

// ---------------------------------------------------------------- rivers: from higher ground into lakes

// Rivers run along hex edges, from corner to corner. Corners sit on a whole-number grid: a hex at
// (col, row) has its centre at X = 2·col + (row odd), Y = 3·row, and its corners at these offsets.
const CORNER_OFFSETS: [number, number][] = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
const mod = (a: number, b: number) => ((a % b) + b) % b;
const centreOf = (hex: HexKey): [number, number] => { const { col, row } = parse(hex); return [2 * col + mod(row, 2), 3 * row]; };
const cornerKey = (x: number, y: number) => `${x}:${y}`;
const cornersOf = (hex: HexKey) => { const [X, Y] = centreOf(hex); return CORNER_OFFSETS.map(([dx, dy]) => cornerKey(X + dx, Y + dy)); };
/** The three hexes that meet at a corner. */
function hexesAtCorner(corner: string): HexKey[] {
  const [x, y] = corner.split(':').map(Number);
  const out: HexKey[] = [];
  for (const [dx, dy] of CORNER_OFFSETS) {
    const X = x - dx, Y = y - dy;
    if (mod(Y, 3) !== 0) continue;
    const row = Y / 3;
    if (mod(X - mod(row, 2), 2) !== 0) continue;
    out.push(key((X - mod(row, 2)) / 2, row));
  }
  return out;
}
/** The corners one hex edge away, each with the two hexes that edge separates (pure geometry: cached for every map). */
const linkCache = new Map<string, { to: string; hexes: [HexKey, HexKey] }[]>();
function cornerLinks(corner: string): { to: string; hexes: [HexKey, HexKey] }[] {
  let cached = linkCache.get(corner);
  if (cached) return cached;
  if (linkCache.size > 200000) linkCache.clear();
  cached = computeLinks(corner);
  linkCache.set(corner, cached);
  return cached;
}
function computeLinks(corner: string): { to: string; hexes: [HexKey, HexKey] }[] {
  const around = hexesAtCorner(corner);
  const out: { to: string; hexes: [HexKey, HexKey] }[] = [];
  for (const h of around) {
    const cs = cornersOf(h);
    const i = cs.indexOf(corner);
    for (const j of [(i + 1) % 6, (i + 5) % 6]) {
      const to = cs[j];
      if (out.some((o) => o.to === to)) continue;
      const both = hexesAtCorner(to).filter((x) => around.includes(x));
      if (both.length === 2) out.push({ to, hexes: [both[0], both[1]] });
    }
  }
  return out;
}
const edgeOf = (a: HexKey, b: HexKey) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** A binary heap ordered by `less` (negative: a comes first). */
function heap<T>(cmp: (a: T, b: T) => number) {
  const a: T[] = [];
  return {
    size: () => a.length,
    push(x: T) { a.push(x); for (let i = a.length - 1; i > 0;) { const p = (i - 1) >> 1; if (cmp(a[p], a[i]) <= 0) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } },
    pop(): T | undefined {
      const top = a[0]; const last = a.pop();
      if (a.length && last !== undefined) {
        a[0] = last;
        for (let i = 0; ;) { const l = 2 * i + 1; const r = l + 1; let m = i; if (l < a.length && cmp(a[l], a[m]) < 0) m = l; if (r < a.length && cmp(a[r], a[m]) < 0) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; }
      }
      return top;
    },
  };
}

/** About one spring every few cells; a river runs from it into a lake within this many hexes, or isn't drawn. */
const SPRINGS_PER_CELL = 0.35;
const RIVER_REACH = 14;
const RIVER_SEARCH = 1500;

/**
 * The rivers that rise in a cell (#145): each from a spring on slightly higher ground (a level or two
 * up), running along hex edges, never uphill, until it meets a lake. A river that can't reach a lake
 * within RIVER_REACH isn't drawn. Each is a list of edge keys ("a|b"), from the spring. Exported for the tests.
 */
export function riversOf(map: WorldMap, cx: number, cy: number): string[][] {
  const c = cacheOf(map);
  const k = `${cx},${cy}`;
  let list = c.riverCells.get(k);
  if (list) return list;
  list = [];
  const rng = rngFor(map, SALT.spring, cx, cy);
  if (rng.next() < SPRINGS_PER_CELL) {
    // The spring: the highest of a few hexes in the cell, if it is at least a level up.
    const tries = Array.from({ length: 4 }, () => cellHex(rng, cx, cy)).filter((h) => naturalTerrain(map, h) !== 'water');
    const spring = tries.sort((a, b) => naturalElevation(map, b) - naturalElevation(map, a) || a.localeCompare(b))[0];
    if (spring && naturalElevation(map, spring) >= 1) {
      const lake = nearestLake(map, spring);
      if (lake) { const r = traceRiver(map, spring, lake, rng); if (r) list.push(r); }
    }
  }
  c.riverCells.set(k, list);
  return list;
}
function nearestLake(map: WorldMap, from: HexKey): HexKey | null {
  let best: HexKey | null = null;
  for (const [x, y] of cellsAround(from, RIVER_REACH)) {
    for (const cl of clustersOf(map, x, y)) {
      if (cl.type !== 'water') continue;
      for (const h of cl.hexes) {
        if (naturalTerrain(map, h) !== 'water') continue;
        const d = distance(from, h);
        if (d <= RIVER_REACH && (!best || d < distance(from, best) || (d === distance(from, best) && h < best))) best = h;
      }
    }
  }
  return best;
}
/** A best-first walk over corners from the spring toward the lake: never uphill, meandering a little. */
function traceRiver(map: WorldMap, spring: HexKey, lake: HexKey, rng: Rng): string[] | null {
  const [lx, ly] = centreOf(lake);
  const levelOf = (hexes: [HexKey, HexKey]) => Math.min(...hexes.filter((h) => naturalTerrain(map, h) !== 'water').map((h) => naturalElevation(map, h)));
  const start = cornersOf(spring)[rng.int(6)];
  type Node = { corner: string; level: number; prev: Node | null; edge: string | null; cost: number; est: number };
  const seen = new Set<string>([start]);
  const toLake = (corner: string) => { const i = corner.indexOf(':'); return Math.hypot((+corner.slice(0, i) - lx) * 0.866, (+corner.slice(i + 1) - ly) * 0.5); };
  const score = (n: Node) => n.cost + n.est;
  const open = heap<Node>((a, b) => score(a) - score(b) || (a.corner < b.corner ? -1 : a.corner > b.corner ? 1 : 0));
  open.push({ corner: start, level: naturalElevation(map, spring), prev: null, edge: null, cost: 0, est: toLake(start) });
  for (let i = 0; i < RIVER_SEARCH && open.size(); i++) {
    const n = open.pop()!;
    for (const link of cornerLinks(n.corner)) {
      if (seen.has(link.to)) continue;
      const [a, b] = link.hexes;
      const wet = naturalTerrain(map, a) === 'water' || naturalTerrain(map, b) === 'water';
      if (wet) {
        // The river meets the lake: it ends here, without running along the shore (#60).
        if (!n.prev) return null;
        const edges: string[] = [];
        for (let m: Node | null = n; m && m.edge; m = m.prev) edges.unshift(m.edge);
        return edges;
      }
      // The river's first edge is a side of the spring's hex: it rises there.
      if (!n.prev && a !== spring && b !== spring) continue;
      const level = levelOf(link.hexes);
      if (level > n.level) continue; // never uphill (#59)
      seen.add(link.to);
      open.push({ corner: link.to, level, prev: n, edge: edgeOf(a, b), cost: n.cost + 1 + rng.next() * 0.6, est: toLake(link.to) });
    }
  }
  return null;
}
/** Every river edge that could lie near a hex: the rivers of the cells within reach. */
function riverEdgesNear(map: WorldMap, hex: HexKey): Set<string> {
  const c = cacheOf(map);
  const [cx, cy] = cellOf(hex);
  const k = `${cx},${cy}`;
  let s = c.rivers.get(k);
  if (!s) {
    s = new Set();
    for (const [x, y] of cellsAround(hex, RIVER_REACH)) for (const r of riversOf(map, x, y)) for (const e of r) s.add(e);
    c.rivers.set(k, s);
  }
  return s;
}
export const worldRiver = (map: WorldMap, a: HexKey, b: HexKey) => riverEdgesNear(map, a).has(edgeOf(a, b));

// ---------------------------------------------------------------- roads: between towns

/** A town: a village (or, where an era has none, ruins); its cluster's first hex. */
const TOWN_REACH = 14;
function townsNear(map: WorldMap, hex: HexKey, reach: number): HexKey[] {
  const types = map.clusters.some(([t]) => t === 'village') ? ['village'] : ['ruins'];
  const out: HexKey[] = [];
  for (const [x, y] of cellsAround(hex, reach)) {
    for (const cl of clustersOf(map, x, y)) {
      if (types.includes(cl.type) && naturalTerrain(map, cl.start) === cl.type && distance(hex, cl.start) <= reach) out.push(cl.start);
    }
  }
  return [...new Set(out)].sort();
}
/**
 * The roads from a town (#145): to its nearest town, and its second nearest when that is not much
 * further, within TOWN_REACH. Each road winds a little but never turns sharply (#57) or doubles back,
 * avoids lakes, and is left out if it can't get there fairly directly.
 */
function roadsFrom(map: WorldMap, town: HexKey): string[] {
  const c = cacheOf(map);
  let edges = c.townRoads.get(town);
  if (edges) return edges;
  edges = [];
  const others = townsNear(map, town, TOWN_REACH).filter((t) => t !== town).sort((a, b) => distance(town, a) - distance(town, b) || a.localeCompare(b));
  const goals = others.slice(0, 2).filter((t, i) => i === 0 || distance(town, t) <= distance(town, others[0]) + 4);
  for (const to of goals) {
    // Each road is drawn once, from the town that comes first, so both ends agree.
    const [from, dest] = town < to ? [town, to] : [to, town];
    const path = wander(map, from, dest, createRng(hash(map.seed, SALT.road, ...centreOf(from), ...centreOf(dest))));
    if (path) for (let i = 1; i < path.length; i++) edges.push(edgeOf(path[i - 1], path[i]));
  }
  c.townRoads.set(town, edges);
  return edges;
}
function wander(map: WorldMap, from: HexKey, to: HexKey, rng: Rng): HexKey[] | null {
  const path = [from];
  const dead = new Set<HexKey>();
  let cur = from;
  const limit = distance(from, to) * 2 + 3;
  for (let i = 0; i < limit * 3 && cur !== to; i++) {
    const prev = path.length > 1 ? path[path.length - 2] : undefined;
    const around = neighbors(cur);
    const ahead = prev ? around[(around.indexOf(prev) + 3) % 6] : undefined;
    // No sharp turn (#57): never leave by a face next to the one the road came in by.
    const sharp = (n: HexKey) => !!prev && distance(prev, n) === 1;
    const options = around.filter((n) => naturalTerrain(map, n) !== 'water' && !path.includes(n) && !dead.has(n) && !sharp(n) && distance(n, to) <= distance(cur, to));
    if (!options.length) {
      if (path.length === 1) return null;
      dead.add(path.pop()!);
      cur = path[path.length - 1];
      continue;
    }
    const scored = options.map((n) => ({ n, score: distance(n, to) * 2 + (prev && n !== ahead ? 0.9 : 0) + rng.next() * 1.4 }));
    scored.sort((x, y) => x.score - y.score || x.n.localeCompare(y.n));
    cur = scored[0].n;
    path.push(cur);
  }
  return cur === to && path.length - 1 <= limit ? path : null;
}
function roadEdgesNear(map: WorldMap, hex: HexKey): Set<string> {
  const c = cacheOf(map);
  const [cx, cy] = cellOf(hex);
  const k = `${cx},${cy}`;
  let s = c.roads.get(k);
  if (!s) {
    s = new Set();
    for (const t of townsNear(map, hex, TOWN_REACH + CELL_W / 2)) for (const e of roadsFrom(map, t)) s.add(e);
    c.roads.set(k, s);
  }
  return s;
}
export const worldRoad = (map: WorldMap, a: HexKey, b: HexKey) => roadEdgesNear(map, a).has(edgeOf(a, b));

/** The road and river edges among a set of hexes, for drawing them. */
export function worldFeatures(map: WorldMap, hexes: Iterable<HexKey>): { roads: string[]; rivers: string[] } {
  const roads = new Set<string>();
  const rivers = new Set<string>();
  const inside = new Set(hexes);
  for (const h of inside) {
    for (const n of neighbors(h)) {
      if (!inside.has(n) || n < h) continue;
      if (worldRoad(map, h, n)) roads.add(edgeOf(h, n));
      if (worldRiver(map, h, n)) rivers.add(edgeOf(h, n));
    }
  }
  return { roads: [...roads].sort(), rivers: [...rivers].sort() };
}
void FACING_ANGLES;
