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
// #262: it once printed "Saved" and still exited with code 1. The exit code now says only whether the link was saved:
// 0 once it is written and logged, 1 with the reason otherwise. The script ends itself once the link is saved,
// so nothing left open (a kept-alive socket to the driver) can fail after the work is done.
let link;
try {
  const res = await fetch(`http://localhost:${port}`, { method: 'POST', body: '[]' });
  const page = await res.json();
  link = page.linkForNextPlayer;
} catch (e) {
  console.error(`Couldn't read the page from the driver on port ${port}: ${e.message}`);
  process.exit(1);
}
if (!link) {
  console.log('No link on the page: end the turn first, so the page shows the link for the next player.');
  process.exit(1);
}
try {
  fs.writeFileSync(file, link);
  const logged = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n') : [];
  if (!logged.includes(link)) fs.appendFileSync(log, `${link}\n`);
} catch (e) {
  console.error(`Couldn't save the link: ${e.message}`);
  process.exit(1);
}
console.log(`Saved: ${link.slice(0, 60)}…`);
process.exit(0);
