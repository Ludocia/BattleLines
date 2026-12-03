// Unit-to-unit outcomes from playtest links (#242), for setting the units' points.
//
//   npm run stats -- links.txt [more.txt ...]
//
// Each file holds game links, one a line (the full URL or only the part after #). A link carries only the turns
// since each player's last one, so give every link sent in the game: the turns are pieced together, each counted
// once. Prints, per unit type, what it fielded, dealt, took and lost, and a table of attacker against target.
import fs from 'node:fs';
import { decodeFragment } from '../dist/src/shared/link.js';
import { unpackState } from '../dist/src/shared/game.js';

const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: npm run stats -- links.txt [more.txt ...]');
  process.exit(1);
}

const lines = files.flatMap((f) => fs.readFileSync(f, 'utf8').split(/\s+/)).filter((l) => l.length > 50);
const records = new Map(); // one per turn: game, round, player, and what was done
const sheets = {};
const names = {};
for (const line of lines) {
  let link;
  const fragment = line.slice(line.indexOf('#') + 1);
  try { link = await decodeFragment(fragment.slice(fragment.lastIndexOf('/') + 1)); } catch { continue; } // past the label
  if (!link?.h) continue;
  const state = unpackState(link, link.s);
  Object.assign(sheets, state.datasheets);
  for (const r of link.h) records.set(`${link.id}|${JSON.stringify(r)}`, r);
}
for (const [id, d] of Object.entries(sheets)) names[id] = d.name;

const blank = () => ({ fielded: 0, pointsFielded: 0, attacks: 0, hitsDealt: 0, hitsTaken: 0, kills: 0, pointsKilled: 0, lost: 0, pointsLost: 0 });
const byType = {};
const vs = {}; // attacker type → target type → { attacks, hits, kills }
const at = (t) => (byType[t] ??= blank());
const pair = (a, b) => ((vs[a] ??= {})[b] ??= { attacks: 0, hits: 0, kills: 0 });
const points = (t) => sheets[t]?.points ?? 0;

for (const r of records.values()) {
  for (const u of r.d?.units ?? []) { at(u.type).fielded++; at(u.type).pointsFielded += points(u.type); }
  for (const e of r.e ?? []) {
    if (e.type === 'reinforce') { at(e.unitType).fielded++; at(e.unitType).pointsFielded += points(e.unitType); }
    if (e.type === 'attack') {
      at(e.attackerType).attacks++;
      at(e.attackerType).hitsDealt += e.hits;
      at(e.targetType).hitsTaken += e.hits;
      const p = pair(e.attackerType, e.targetType);
      p.attacks++;
      p.hits += e.hits;
    }
    if (e.type === 'score' && e.reason === 'kill' && e.byType && e.unitType) {
      at(e.byType).kills++;
      at(e.byType).pointsKilled += points(e.unitType);
      pair(e.byType, e.unitType).kills++;
    }
    if (e.type === 'destroyed' || (e.type === 'morale' && !e.held)) { at(e.unitType).lost++; at(e.unitType).pointsLost += points(e.unitType); }
  }
}

const name = (t) => names[t] ?? t;
const ratio = (a, b) => (b ? (a / b).toFixed(2) : '–');
console.log(`${records.size} turns from ${lines.length} links.\n`);
console.log('| Unit | Points | Fielded | Attacks | Hits dealt | Hits taken | Kills | Lost | Points killed / fielded | Points lost / fielded |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const [t, s] of Object.entries(byType).sort((a, b) => points(a[0]) - points(b[0]))) {
  console.log(`| ${name(t)} | ${points(t)} | ${s.fielded} | ${s.attacks} | ${s.hitsDealt} | ${s.hitsTaken} | ${s.kills} | ${s.lost} | ${ratio(s.pointsKilled, s.pointsFielded)} | ${ratio(s.pointsLost, s.pointsFielded)} |`);
}
console.log('\nAttacker against target: attacks, hits, kills.\n');
for (const [a, row] of Object.entries(vs)) {
  for (const [b, p] of Object.entries(row)) console.log(`- ${name(a)} → ${name(b)}: ${p.attacks} attacks, ${p.hits} hits (${ratio(p.hits, p.attacks)} each), ${p.kills} kills`);
}
