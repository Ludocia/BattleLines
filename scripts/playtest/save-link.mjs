// Saves the link for the next player exactly as a tester's page shows it (DV-03), and adds it to the playtest's
// link log for the unit statistics. Testers never type links out.
//
//   node scripts/playtest/save-link.mjs <driver port> <file to save to> <link log>
import fs from 'node:fs';

const [port, file, log] = process.argv.slice(2);
if (!port || !file || !log) {
  console.error('Usage: node scripts/playtest/save-link.mjs <driver port> <file> <link log>');
  process.exit(1);
}
const page = await (await fetch(`http://localhost:${port}`, { method: 'POST', body: '[]' })).json();
const link = page.linkForNextPlayer;
if (!link) {
  console.log('No link on the page: end the turn first, so the page shows the link for the next player.');
  process.exit(1);
}
fs.writeFileSync(file, link);
const logged = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n') : [];
if (!logged.includes(link)) fs.appendFileSync(log, `${link}\n`);
console.log(`Saved: ${link.slice(0, 60)}…`);
