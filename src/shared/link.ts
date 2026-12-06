// Low-level link encoding: the game travels in the URL fragment (#...), so no server is needed.
//
//   https://<site>/#<base64url(deflate(JSON))>
//
// Browsers never send the fragment to the web server, so the host never sees games.

/** Bump when the link format changes. */
export const LINK_VERSION = 35; // 3: no dice (#21); 4: elevation (#22); 5: eras and deployment (#7); 6: friendly pass-through (#23); 7: terrain (#24); 8: morale (#27); 9: ranged attacks (#28); 10: movement costs (#29); 11: attacks only on orders (#31); 12: only a facing enemy stops fire (#32); 13: engaging and disengaging (#33); 14: scenarios (#37); 15: no sharp road turns (#57); 16: unit defence, support and wear (#73), even objectives and scoring once a round (#77); 17: high ground capped (#105), fire worn down (#106), clear objectives (#107); 18: every attack does at least 1 hit (#126), flags on objectives scored at the end (#127, #108), hits halved (#72); 19: a flag only for ending a move on an objective (#131); 20: battlefields fair by movement (#141), skirmishers' morale (#142); 21: fire must beat the defence (#148), flags score each round (#149); 22: a boundless battlefield, players spaced evenly round the centre (#145), fair for every side (#146); 23: random events (#176); 24: advancing and pushing back after combat (#173), points for units brought down (#174, #175), a deck with no Calm (#188); 25: a hand of event cards (#199), Hold back and kept points (#191); 26: hidden hands played any time in the turn (#204), Hold the Field flags scored at the end (#203); 27: flags score every round again, Hold back for one round, optional cards and a hand of at most three (#217); 28: a card drawn and played every turn again (#226); 29: cards that always do something, units priced by strength, holding after combat (#235); 30: discarding a card, flags worth more as the battle goes on (#242); 31: Hold back never gives two turns in a row, a discard brings a unit, nobody knocked out (#249), holding scored at the end of each turn, fire falls off beyond 3 hexes (#255); 32: arrivals in the nearest town, Hold back lasts, a strong defence doubles flank and support, zones a turn from the objectives (#259); 33: the main body and arrivals at the army's points-weighted centre, same cards don't add up, one Fog in the full deck, objectives a turn apart (#261); 34: units moved without an ordered facing face the way they moved or take the best defensive stance, and with no event cards a player with no units gets one each turn (#268); 35: kill points by the unit's value as a share of the scorer's army on the field (#270), three more kinds of card (#273), open hands and a deck shuffled from the seed and dealt in order, with no keys (#275)

export class LinkError extends Error {}

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64u(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64u(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new LinkError('The link is damaged (unexpected characters).');
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([new Uint8Array(data)]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
export const deflate = (data: Uint8Array) => pipe(data, new CompressionStream('deflate-raw'));
export const inflate = (data: Uint8Array) => pipe(data, new DecompressionStream('deflate-raw'));

/** Compress a value into a link fragment. */
export async function encodeFragment(value: unknown): Promise<string> {
  return toB64u(await deflate(enc.encode(JSON.stringify(value))));
}

/** Read a link fragment (or a full URL containing one). */
export async function decodeFragment<T>(hashOrUrl: string): Promise<T> {
  const fragment = hashOrUrl.includes('#') ? hashOrUrl.slice(hashOrUrl.indexOf('#') + 1) : hashOrUrl;
  try {
    return JSON.parse(dec.decode(await inflate(fromB64u(fragment.trim())))) as T;
  } catch (err) {
    if (err instanceof LinkError) throw err;
    throw new LinkError('The link is damaged or incomplete. Check you copied all of it.');
  }
}

export async function sha256(text: string): Promise<string> {
  return toB64u(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', enc.encode(text)))).slice(0, 22);
}
