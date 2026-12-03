// The organiser's relay (DV-03): passes one tester's saved link to the next, notes what happened in the organiser's
// log, and says whose turn it is and the scores, so the right tester is told next.
//
//   npm run build, then: node scripts/playtest/relay.mjs <playtest folder> <from tester> <to tester> ["note"]
//
// Each tester has a folder (A, B, …) in the playtest folder; a tester's page saves next-link.txt there, and the
// relay writes the next tester's your-link.txt. Notes go to organiser-log.md, links to links.txt.
import fs from 'node:fs';
import path from 'node:path';
import { readGame } from '../../dist/src/shared/game.js';
import { turnOrder } from '../../dist/src/shared/events.js';

const [dir, from, to, note] = process.argv.slice(2);
if (!dir || !from || !to) {
  console.error('Usage: node scripts/playtest/relay.mjs <playtest folder> <from> <to> ["note"]');
  process.exit(1);
}
const link = fs.readFileSync(path.join(dir, from, 'next-link.txt'), 'utf8').trim();
fs.writeFileSync(path.join(dir, to, 'your-link.txt'), link);
const log = path.join(dir, 'links.txt');
const logged = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n') : [];
if (!logged.includes(link)) fs.appendFileSync(log, `${link}\n`);
if (note) fs.appendFileSync(path.join(dir, 'organiser-log.md'), `${note}\n`);
const { state, link: game } = await readGame(link.slice(link.indexOf('#') + 1));
const name = (i) => game.players[i];
const scores = state.players.map((p, i) => `${name(i)} ${state.scores[p.id]}`).join(', ');
console.log(state.finished
  ? `Battle over. Scores: ${scores}.`
  : `Round ${state.turn}: ${name(state.current)} to play. Order this round: ${turnOrder(state).map(name).join(', ')}. Scores: ${scores}.`);
