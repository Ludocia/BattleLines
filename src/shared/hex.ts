// Hex grid helpers. Pointy-top hexes in "odd-r" offset layout (odd rows shifted right).
// A hex is identified by the string key "col,row". This module has no dependencies and
// is shared with the browser.
import type { Facing, HexKey } from './types.js';

interface Offset { col: number; row: number }
interface Axial { q: number; r: number }

const DIRS: [number, number][] = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

export const key = (col: number, row: number): HexKey => `${col},${row}`;

export function parse(k: HexKey): Offset {
  const [col, row] = k.split(',').map(Number);
  return { col, row };
}

function toAxial({ col, row }: Offset): Axial {
  return { q: col - (row - (row & 1)) / 2, r: row };
}

function fromAxial({ q, r }: Axial): Offset {
  return { col: q + (r - (r & 1)) / 2, row: r };
}

export function inBounds(k: HexKey, cols: number, rows: number): boolean {
  const { col, row } = parse(k);
  return col >= 0 && row >= 0 && col < cols && row < rows;
}

export function neighbors(k: HexKey, cols?: number, rows?: number): HexKey[] {
  const a = toAxial(parse(k));
  const out: HexKey[] = [];
  for (const [dq, dr] of DIRS) {
    const o = fromAxial({ q: a.q + dq, r: a.r + dr });
    const n = key(o.col, o.row);
    if (cols === undefined || rows === undefined || inBounds(n, cols, rows)) out.push(n);
  }
  return out;
}

export function distance(a: HexKey, b: HexKey): number {
  const A = toAxial(parse(a));
  const B = toAxial(parse(b));
  const dq = A.q - B.q;
  const dr = A.r - B.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

function cubeRound(x: number, y: number, z: number): Axial {
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return { q: rx, r: rz };
}

/**
 * The weighted centre of some hexes (#261): the hex nearest their average position, each counted by its weight.
 * Undefined for none (or no weight).
 */
export function weightedCentre(points: { hex: HexKey; weight: number }[]): HexKey | undefined {
  const total = points.reduce((n, p) => n + p.weight, 0);
  if (!points.length || total <= 0) return undefined;
  let q = 0, r = 0;
  for (const p of points) { const a = toAxial(parse(p.hex)); q += a.q * p.weight; r += a.r * p.weight; }
  q /= total; r /= total;
  const o = fromAxial(cubeRound(q, -q - r, r));
  return key(o.col, o.row);
}

// All hexes on the straight line from a to b, inclusive.
export function line(a: HexKey, b: HexKey): HexKey[] {
  const n = distance(a, b);
  const A = toAxial(parse(a));
  const B = toAxial(parse(b));
  const eps = 1e-6;
  const out: HexKey[] = [];
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : i / n;
    const q = A.q + eps + (B.q - A.q) * t;
    const r = A.r + eps + (B.r - A.r) * t;
    const h = fromAxial(cubeRound(q, -q - r, r));
    out.push(key(h.col, h.row));
  }
  return out;
}

export function colLabel(col: number): string {
  let s = '';
  let n = col;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

// Human-readable label used in emails and logs, e.g. "D7".
export function label(k: HexKey): string {
  const { col, row } = parse(k);
  return `${colLabel(col)}${row + 1}`;
}

// Pixel centre of a hex for rendering.
export function toPixel(k: HexKey, size: number): { x: number; y: number } {
  const { col, row } = parse(k);
  return {
    x: size * Math.sqrt(3) * (col + 0.5 * (row & 1)),
    y: size * 1.5 * row,
  };
}

/** The hex whose centre is nearest a pixel position (the inverse of toPixel). */
export function fromPixel(x: number, y: number, size: number): HexKey {
  const q = ((Math.sqrt(3) / 3) * x - y / 3) / size;
  const r = ((2 / 3) * y) / size;
  const h = fromAxial(cubeRound(q, -q - r, r));
  return key(h.col, h.row);
}

/**
 * The hex exactly `dist` steps from a centre hex, in the direction nearest the given one (screen degrees,
 * y down; 0 is east). Counting in steps, not pixels, keeps every direction the same number of moves
 * away (#145): a hex grid isn't round, so a pixel circle would put north and south further off.
 */
export function hexAt(centre: HexKey, degrees: number, dist: number): HexKey {
  if (dist <= 0) return centre;
  const c = toPixel(centre, 1);
  const want = (degrees * Math.PI) / 180;
  let best = centre, bestGap = Infinity;
  for (const h of hexesWithin(centre, dist)) {
    if (distance(centre, h) !== dist) continue;
    const p = toPixel(h, 1);
    const a = Math.atan2(p.y - c.y, p.x - c.x);
    const gap = Math.abs(Math.atan2(Math.sin(a - want), Math.cos(a - want)));
    // Ties (a direction between two hexes) go to the hex first in reading order, so it is always the same.
    if (gap < bestGap - 1e-9 || (Math.abs(gap - bestGap) <= 1e-9 && h < best)) { best = h; bestGap = gap; }
  }
  return best;
}

/** All hexes within a distance of a centre. */
export function hexesWithin(centre: HexKey, radius: number): HexKey[] {
  const c = toAxial(parse(centre));
  const out: HexKey[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = Math.max(-radius, -dq - radius); dr <= Math.min(radius, -dq + radius); dr++) {
      const o = fromAxial({ q: c.q + dq, r: c.r + dr });
      out.push(key(o.col, o.row));
    }
  }
  return out;
}

// ---------------------------------------------------------------- facing
// A facing is the index (0-5) of the hexside a unit faces, in the same order as
// neighbors(): E, NE, NW, W, SW, SE. Angles are screen degrees (y points down).

export const FACING_NAMES = ['E', 'NE', 'NW', 'W', 'SW', 'SE'] as const;
export const FACING_ARROWS = ['→', '↗', '↖', '←', '↙', '↘'] as const;
export const FACING_ANGLES = [0, -60, -120, 180, 120, 60] as const;

export const isFacing = (f: unknown): f is Facing => Number.isInteger(f) && (f as number) >= 0 && (f as number) <= 5;

/** Smallest signed difference between two angles, in degrees (-180..180]. */
function angleDiff(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d <= -180) d += 360;
  if (d > 180) d -= 360;
  return d;
}

function angleBetween(from: HexKey, to: HexKey): number {
  const a = toPixel(from, 1);
  const b = toPixel(to, 1);
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

/** Facing that points from one hex toward another (nearest hexside). */
export function facingToward(from: HexKey, to: HexKey): Facing {
  if (from === to) return 0;
  const a = angleBetween(from, to);
  let best = 0;
  for (let i = 1; i < 6; i++) {
    if (Math.abs(angleDiff(a, FACING_ANGLES[i])) < Math.abs(angleDiff(a, FACING_ANGLES[best]))) best = i;
  }
  return best as Facing;
}

export type Arc = 'front' | 'flank' | 'rear';

/**
 * Which arc of a unit (at `hex`, facing `facing`) the hex `from` lies in.
 * Adjacent hexes: the faced hexside and its two neighbours are front, the next two are
 * flank, and the opposite hexside is rear. PLACEHOLDER until the rules define arcs.
 */
export function arcOf(hex: HexKey, facing: Facing, from: HexKey): Arc {
  const d = Math.abs(angleDiff(angleBetween(hex, from), FACING_ANGLES[facing]));
  return d <= 90 ? 'front' : d <= 150 ? 'flank' : 'rear';
}
