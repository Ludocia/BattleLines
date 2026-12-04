// Placeholder terrain table. Real values come from the rules document later.
// Shared with the browser.
import type { GameMap, GridMap, HexKey, Terrain, TerrainType, Weather } from './types.js';
import { inBounds, neighbors } from './hex.js';
import { worldTerrain, worldElevation, worldRiver, worldRoad, worldFeatures } from './world.js';

export const TERRAIN: Record<TerrainType, Terrain> = {
  open:         { name: 'Open',          cost: 1, blocksSight: false, defense: 0,  color: '#d4dfa6' },
  light_forest: { name: 'Light forest',  cost: 2, blocksSight: false, defense: 1,  color: '#a3c27e' },
  dense_forest: { name: 'Dense forest',  cost: 3, blocksSight: true,  defense: 2,  color: '#5f8a4c' },
  hills:        { name: 'Hills',         cost: 2, blocksSight: true,  defense: 1,  color: '#c2a878' },
  ruins:        { name: 'Ruins',         cost: 2, blocksSight: true,  defense: 2,  color: '#a9a39a' },
  village:      { name: 'Village',       cost: 1, blocksSight: true,  defense: 2,  color: '#c9a98a' },
  marsh:        { name: 'Marsh',         cost: 3, blocksSight: false, defense: 0,  color: '#8fb5a6' },
  water:        { name: 'Lake',          cost: 0, impassable: true, blocksSight: false, defense: 0, color: '#6fa3cc' },
};

// ---------------------------------------------------------------- roads, rivers and bridges
// Roads join hex centres; rivers run along hex edges. Both are stored as "a|b" keys for a pair of
// adjacent hexes: for a road, the segment from a's centre to b's; for a river, the edge between them.
// A road segment always crosses the edge between its two hexes, so a key in both lists is a bridge.
// PLACEHOLDER values until the rules are written.

/** Following a road: each step along it costs this, whatever the terrain (twice as fast as open ground). */
export const ROAD_STEP_COST = 0.5;
/** Crossing a river (not by a bridge): extra movement. A unit must stop at a river first: it can only
 * cross as the first step of a move. */
export const RIVER_CROSSING_COST = 2;
/** Climbing: extra movement for each level up (descending is free). */
export const CLIMB_COST = 1;
/** Attacking across a river, or across a bridge. */
export const RIVER_ATTACK = -2;
export const BRIDGE_ATTACK = -1;

export const edgeKey = (a: HexKey, b: HexKey) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const lookups = new WeakMap<string[], Set<string>>();
const setOf = (list: string[] | undefined): Set<string> => {
  if (!list) return new Set();
  let s = lookups.get(list);
  if (!s) { s = new Set(list); lookups.set(list, s); }
  return s;
};
export const hasRoad = (map: GameMap, a: HexKey, b: HexKey) => (map.kind === 'world' ? worldRoad(map, a, b) : setOf(map.roads).has(edgeKey(a, b)));
export const hasRiver = (map: GameMap, a: HexKey, b: HexKey) => (map.kind === 'world' ? worldRiver(map, a, b) : setOf(map.rivers).has(edgeKey(a, b)));
export const hasBridge = (map: GameMap, a: HexKey, b: HexKey) => hasRiver(map, a, b) && hasRoad(map, a, b);

/** Whether a step crosses a river other than by a bridge (it must then be the first step of a move). */
export const fordsRiver = (map: GameMap, from: HexKey, to: HexKey) => hasRiver(map, from, to) && !hasRoad(map, from, to);

/**
 * Movement points to step from one hex into an adjacent one (Infinity if it can't be entered). In the rain
 * (#176) a river can't be forded and marsh costs RAIN_MARSH_COST more.
 */
export function stepCost(map: GameMap, from: HexKey, to: HexKey, weather: Weather = null): number {
  const t = terrainAt(map, to);
  if (t.impassable) return Infinity;
  const climb = Math.max(0, elevationAt(map, to) - elevationAt(map, from)) * CLIMB_COST;
  if (hasRoad(map, from, to)) return ROAD_STEP_COST + climb; // following a road; crossing a river by its bridge
  if (weather === 'rain' && hasRiver(map, from, to)) return Infinity; // in flood: no ford (#176)
  const wet = weather === 'rain' && terrainTypeAt(map, to) === 'marsh' ? RAIN_MARSH_COST : 0;
  return t.cost + wet + climb + (hasRiver(map, from, to) ? RIVER_CROSSING_COST : 0);
}
/** How much more marsh costs to enter in the rain (#176). */
export const RAIN_MARSH_COST = 1;

/**
 * Why a unit can't take this step of a move (`index` 0 is the first step; `mp` the movement it has left
 * before the step), or null if it can. The first step is always allowed, whatever it costs, so slow
 * ground never traps a unit.
 */
export function stepProblem(map: GameMap, from: HexKey, to: HexKey, index: number, mp: number, weather: Weather = null): string | null {
  if (weather === 'rain' && fordsRiver(map, from, to)) return 'the river is in flood (rain): it can\'t be forded';
  if (index > 0 && fordsRiver(map, from, to)) return 'must stop at the river before crossing';
  if (index > 0 && stepCost(map, from, to, weather) > mp) return 'not enough movement';
  return null;
}

export function elevationAt(map: GameMap, hex: HexKey): number {
  if (map.kind === 'world') return worldElevation(map, hex);
  const [col, row] = hex.split(',').map(Number);
  return map.elevation[row * map.cols + col] ?? 0;
}

/** The type of terrain in a hex; off a grid map's edge, a lake (impassable). */
export function terrainTypeAt(map: GameMap, hex: HexKey): TerrainType {
  if (map.kind === 'world') return worldTerrain(map, hex);
  if (!onMap(map, hex)) return 'water';
  const [col, row] = hex.split(',').map(Number);
  return map.terrain[row * map.cols + col];
}

/** The terrain of a town (#259): a village, or ruins where the map has no villages (as the world's roads count them). */
export function townTerrain(map: GameMap): TerrainType {
  if (map.kind === 'world') return map.clusters.some(([t]) => t === 'village') ? 'village' : 'ruins';
  return map.terrain.includes('village') ? 'village' : 'ruins';
}

export function terrainAt(map: GameMap, hex: HexKey): Terrain {
  return TERRAIN[terrainTypeAt(map, hex)];
}

/** Whether a hex is on the map: every hex is, on a boundless map (#145); a grid map has edges. */
export const onMap = (map: GameMap, hex: HexKey) => map.kind === 'world' || inBounds(hex, (map as GridMap).cols, (map as GridMap).rows);

/** A hex's neighbours on the map. */
export const neighboursOn = (map: GameMap, hex: HexKey) => (map.kind === 'world' ? neighbors(hex) : neighbors(hex, (map as GridMap).cols, (map as GridMap).rows));

/** The road and river edges among some hexes, for drawing them. */
export function featuresIn(map: GameMap, hexes: Iterable<HexKey>): { roads: string[]; rivers: string[] } {
  if (map.kind === 'world') return worldFeatures(map, hexes);
  const inside = new Set(hexes);
  const keep = (k: string) => k.split('|').every((h) => inside.has(h));
  return { roads: map.roads.filter(keep), rivers: map.rivers.filter(keep) };
}
