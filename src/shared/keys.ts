// Players' keys for random events (#176). Each player's browser makes a secret when they deploy and puts a
// commitment to a chain of codes in the link: code(t) is the secret hashed (CHAIN − t) times, and the
// commitment is code(0). Opening their turn in round t, the player's browser reveals code(t); anyone can check
// it by hashing it t times back to the commitment, but nobody can work out a later code from an earlier one.
// A card is drawn from the code just revealed and the last code anyone else revealed, so no player can foresee
// or choose a card. Synchronous (the rules engine is), so SHA-256 is written out here.

/** The longest battle a key chain covers, in rounds (more than any round limit). */
export const CHAIN = 40;

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of a string (UTF-8), as 64 hex digits. */
export function sha256hex(text: string): string {
  const msg = new TextEncoder().encode(text);
  const len = msg.length;
  const blocks = Math.ceil((len + 9) / 64);
  const buf = new Uint8Array(blocks * 64);
  buf.set(msg);
  buf[len] = 0x80;
  const bits = len * 8;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, Math.floor(bits / 2 ** 32));
  view.setUint32(buf.length - 4, bits >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(b * 64 + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, bb, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const t2 = (S0 + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += bb; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return [...h].map((x) => x.toString(16).padStart(8, '0')).join('');
}

const hashTimes = (s: string, n: number) => { let x = s; for (let i = 0; i < n; i++) x = sha256hex(x); return x; };

/** A new secret: 32 random bytes as hex. Kept by the player's browser, never put in a link. */
export function newSecret(): string {
  return [...globalThis.crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A player's code for round `t` (1 to CHAIN); round 0 is the commitment that goes in the link. */
export const codeFor = (secret: string, t: number) => hashTimes(secret, CHAIN - t);
export const commitmentOf = (secret: string) => codeFor(secret, 0);

/** Whether a code revealed for round `t` belongs to the chain with this commitment. */
export const checkCode = (commitment: string, t: number, code: string) =>
  /^[0-9a-f]{64}$/.test(code) && t >= 1 && t <= CHAIN && hashTimes(code, t) === commitment;

export const isCommitment = (k: unknown): k is string => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k);
/** A hand root (#204): 32 hex digits. */
export const isRoot = (k: unknown): k is string => typeof k === 'string' && /^[0-9a-f]{32}$/.test(k);

/** The number a card is drawn with: from the code just revealed and the last code anyone else revealed. */
export function drawNumber(previous: string, code: string, round: number, player: number, card = 0): number {
  return parseInt(sha256hex(`${previous}|${code}|${round}|${player}|${card}`).slice(0, 8), 16);
}

// ---------------------------------------------------------------- hidden hands (#204)
// A player's cards are hidden until played. Each card a player can ever draw has its own secret, worked out from
// their key: the secret for card i of their draw in round t. The link carries, from deployment, the root of a
// Merkle tree over those secrets' hashes, so the player is bound to them before any draw. A card is drawn from its
// secret and the code the player before revealed (which nobody knew when the secrets were bound), so the player
// can work out their own cards and nobody else can; when they play one, they reveal its secret and the tree path
// to the root, and everyone can check that the card is the one drawn.

/** Cards a draw can deal (the first deals three), and the tree's leaves: one per round and card, padded. */
export const DRAW_MAX = 3;
const LEAVES = 128; // ≥ CHAIN × DRAW_MAX
const leafIndex = (t: number, i: number) => (t - 1) * DRAW_MAX + i;

/** The secret for card `i` of the player's draw in round `t`. */
// 128 bits (32 hex digits) each, to keep links short: plenty for a game, where nobody can search 2^128.
const h128 = (text: string) => sha256hex(text).slice(0, 32);
export const cardSecret = (secret: string, t: number, i: number) => h128(`card|${secret}|${t}|${i}`);
const leafHash = (s: string) => h128(`leaf|${s}`);
const node = (a: string, b: string) => h128(`node|${a}|${b}`);

/** Every level of the tree, leaves first. */
function tree(secret: string): string[][] {
  let level = Array.from({ length: LEAVES }, (_, k) => (k < CHAIN * DRAW_MAX ? leafHash(cardSecret(secret, Math.floor(k / DRAW_MAX) + 1, k % DRAW_MAX)) : h128(`pad|${k}`)));
  const levels = [level];
  while (level.length > 1) { level = Array.from({ length: level.length / 2 }, (_, k) => node(level[2 * k], level[2 * k + 1])); levels.push(level); }
  return levels;
}
const trees = new Map<string, string[][]>();
const treeOf = (secret: string) => { let t = trees.get(secret); if (!t) { t = tree(secret); trees.set(secret, t); } return t; };

/** The root that goes in the link when the player deploys. */
export const handRoot = (secret: string) => treeOf(secret).at(-1)![0];

/** What playing a card reveals: its secret and the path of sibling hashes from its leaf to the root. */
export interface CardProof { s: string; path: string[] }
export function cardProof(secret: string, t: number, i: number): CardProof {
  const levels = treeOf(secret);
  let k = leafIndex(t, i);
  const path: string[] = [];
  for (let l = 0; l < levels.length - 1; l++) { path.push(levels[l][k ^ 1]); k >>= 1; }
  return { s: cardSecret(secret, t, i), path };
}

/** Whether a revealed card secret is the one bound, at round `t` card `i`, by the root. */
export function checkProof(root: string, t: number, i: number, p: CardProof): boolean {
  if (!/^[0-9a-f]{32}$/.test(p.s) || !Array.isArray(p.path) || p.path.length !== Math.log2(LEAVES)) return false;
  if (!(t >= 1 && t <= CHAIN && i >= 0 && i < DRAW_MAX)) return false;
  let h = leafHash(p.s);
  let k = leafIndex(t, i);
  for (const sib of p.path) { h = k & 1 ? node(sib, h) : node(h, sib); k >>= 1; }
  return h === root;
}
