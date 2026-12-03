// Checks a playtest's links (DV-03): each player's next link must replay from the link they last sent, the same
// check the page makes when a turn opens. Prints only the links that don't verify.
//
//   npm run build, then: node scripts/playtest/verify-replays.mjs <links file>
import fs from 'node:fs';
import { readGame, verifyReplay } from '../../dist/src/shared/game.js';

const file = process.argv[2];
if (!file) { console.error('Usage: node scripts/playtest/verify-replays.mjs <links file>'); process.exit(1); }
const links = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l.length > 50);
const games = [];
for (const l of links) games.push(await readGame(l));
let bad = 0;
for (let i = 1; i < games.length; i++) {
  if (games[i].state.finished) continue; // the battle is over: nobody moves next
  const p = games[i].state.current;
  // The link this player last sent: the latest earlier one whose last turn is theirs.
  let j = -1;
  for (let k = i - 1; k >= 0; k--) { const h = games[k].link.h; if (h.length && h[h.length - 1].p === p) { j = k; break; } }
  if (j < 0) continue;
  const v = verifyReplay(games[i].link, games[j].link.s, p);
  if (v !== 'verified') { bad++; console.log(`link ${i + 1}: player ${games[i].link.players[p]}, against link ${j + 1}: ${v}`); }
}
console.log(`${links.length} links, ${bad ? `${bad} not verified` : 'all verified'}.`);
