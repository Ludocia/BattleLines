// Unit-to-unit outcomes from playtest links (#242, DV-03), for setting the units' points.
//
//   npm run stats -- [--from-version N] links.txt [more.txt ...]
//
// Each file holds game links, one a line (the full URL or only the part after #). A link carries only the turns
// since each player's last one, so give every link sent in the game: the turns are pieced together, each counted
// once. Each unit is priced at the points in its own game's link, so games from before a points change still count
// at the price they were played at. --from-version leaves out links older than that link version (for example,
// from before a rule change that alters combat). Prints, per unit type, what it fielded, dealt, took and lost, and
// a table of attacker against target.
import fs from 'node:fs';
import { decodeFragment } from '../dist/src/shared/link.js';
import { unpackState } from '../dist/src/shared/game.js';

const args = process.argv.slice(2);
const fromAt = args.indexOf('--from-version');
const fromVersion = fromAt >= 0 ? Number(args.splice(fromAt, 2)[1]) : 0;
const files = args;
if (!files.length || Number.isNaN(fromVersion)) {
  console.error('Usage: npm run stats -- [--from-version N] links.txt [more.txt ...]');
  process.exit(1);
}

const lines = files.flatMap((f) => fs.readFileSync(f, 'utf8').split(/\s+/)).filter((l) => l.length > 50);
const records = new Map(); // one per turn: the turn, and the datasheets of its game (for names and points)
const names = {};
const price = {}, priceFrom = {}; // each unit's points in the newest version read (shown in the table)
let skipped = 0, old = 0;
const versions = new Set();
for (const line of lines) {
  let link, state;
  const fragment = line.slice(line.indexOf('#') + 1);
  try {
    link = await decodeFragment(fragment.slice(fragment.lastIndexOf('/') + 1)); // past the label
    if (!link?.h) throw new Error('no history');
    if (link.v < fromVersion) { old++; continue; }
    state = unpackState(link, link.s);
  } catch { skipped++; continue; } // a link this code can no longer read
  versions.add(link.v);
  for (const [id, d] of Object.entries(state.datasheets)) { names[id] = d.name; if (link.v >= (priceFrom[id] ?? 0)) { price[id] = d.points; priceFrom[id] = link.v; } }
  for (const r of link.h) records.set(`${link.id}|${JSON.stringify(r)}`, { r, sheets: state.datasheets });
}
const blank = () => ({ fielded: 0, pointsFielded: 0, attacks: 0, hitsDealt: 0, hitsTaken: 0, kills: 0, pointsKilled: 0, lost: 0, pointsLost: 0 });
const byType = {};
const vs = {}; // attacker type → target type → { attacks, hits, kills }
const at = (t) => (byType[t] ??= blank());
const pair = (a, b) => ((vs[a] ??= {})[b] ??= { attacks: 0, hits: 0, kills: 0 });

for (const { r, sheets } of records.values()) {
  const points = (t) => sheets[t]?.points ?? 0;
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
    // A unit lost (destroyed, or broken without being destroyed too) is a kill for the unit that hit it most this
    // turn, in every scenario (#257: King of the Hill scores no kills, so score events can't be used).
    const lost = e.type === 'destroyed' || (e.type === 'morale' && !e.held && !(r.e ?? []).some((x) => x.type === 'destroyed' && x.unit === e.unit));
    if (!lost) continue;
    at(e.unitType).lost++;
    at(e.unitType).pointsLost += points(e.unitType);
    const dealt = new Map();
    for (const x of r.e ?? []) {
      if (x.type !== 'attack' || x.target !== e.unit || x.attackerOwner === e.owner) continue;
      const d = dealt.get(x.attacker) ?? { type: x.attackerType, hits: 0 };
      d.hits += x.hits;
      dealt.set(x.attacker, d);
    }
    const killer = [...dealt.entries()].sort((a, b) => b[1].hits - a[1].hits || String(a[0]).localeCompare(String(b[0])))[0]?.[1];
    if (killer) {
      at(killer.type).kills++;
      at(killer.type).pointsKilled += points(e.unitType);
      pair(killer.type, e.unitType).kills++;
    }
  }
}

const name = (t) => `${names[t] ?? t} (${t.split('.')[0]})`; // the army: two armies can have a unit of the same name
const ratio = (a, b) => (b ? (a / b).toFixed(2) : '–');
console.log(`${records.size} turns from ${lines.length - skipped - old} links (link versions ${[...versions].sort((a, b) => a - b).join(', ') || 'none'})${old ? `; ${old} older than version ${fromVersion} left out` : ''}${skipped ? `; ${skipped} unreadable, left out` : ''}.\n`);
console.log('| Unit (army) | Points now | Fielded | Attacks | Hits dealt | Hits taken | Kills | Lost | Points killed / fielded | Points lost / fielded |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const [t, s] of Object.entries(byType).sort((a, b) => (price[a[0]] ?? 0) - (price[b[0]] ?? 0))) {
  console.log(`| ${name(t)} | ${price[t] ?? '?'} | ${s.fielded} | ${s.attacks} | ${s.hitsDealt} | ${s.hitsTaken} | ${s.kills} | ${s.lost} | ${ratio(s.pointsKilled, s.pointsFielded)} | ${ratio(s.pointsLost, s.pointsFielded)} |`);
}
console.log('\nAttacker against target: attacks, hits, kills.\n');
for (const [a, row] of Object.entries(vs)) {
  for (const [b, p] of Object.entries(row)) console.log(`- ${name(a)} → ${name(b)}: ${p.attacks} attacks, ${p.hits} hits (${ratio(p.hits, p.attacks)} each), ${p.kills} kills`);
}
