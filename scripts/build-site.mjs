// Assemble the static site in dist/site: public/ files plus the compiled browser code.
// (Run after `tsc`, which compiles src/ to dist/src/.)
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { markdownToHtml } from './markdown.mjs';

const out = 'dist/site';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('public', out, { recursive: true });
for (const dir of ['client', 'shared']) {
  cpSync(`dist/src/${dir}`, `${out}/src/${dir}`, { recursive: true, filter: (f) => !f.endsWith('.map') });
}

// Every script and the stylesheet carry the build's content hash in their URLs (#227), so a browser that kept an
// older copy fetches the new one after a publish; build.txt holds the hash, for an open page to see it is stale.
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
const scripts = files(`${out}/src`).filter((f) => f.endsWith('.js')).sort();
const hash = createHash('sha256');
for (const f of [...scripts, `${out}/style.css`]) hash.update(f).update(readFileSync(f));
const build = hash.digest('hex').slice(0, 12);
const stamp = (src) => src.replace(/((?:\bfrom|\bimport)\s*\(?\s*)(['"])(\.{1,2}\/[^'"?]+\.js)\2/g, `$1$2$3?v=${build}$2`);
for (const f of scripts) writeFileSync(f, stamp(readFileSync(f, 'utf8')));
const index = readFileSync(`${out}/index.html`, 'utf8')
  .replace('src="src/client/main.js"', `src="src/client/main.js?v=${build}"`)
  .replace('href="style.css"', `href="style.css?v=${build}"`);
writeFileSync(`${out}/index.html`, index);
writeFileSync(`${out}/build.txt`, build);

// The rules page, built from rules.md (DV-02): the rulebook with a table of contents.
const body = markdownToHtml(readFileSync('rules.md', 'utf8'));
const contents = [...body.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)].map(([, id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('');
const firstH2 = body.indexOf('<h2');
const rulesPage = index
  .replace(/<title>.*<\/title>/, '<title>Rules · Battle Lines</title>')
  .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="The rules of Battle Lines, a correspondence hex wargame.">')
  .replaceAll('content="Battle Lines: your move"', 'content="Battle Lines: the rules"')
  .replace('<meta property="og:url" content="https://ludocia.github.io/BattleLines/">', '<meta property="og:url" content="https://ludocia.github.io/BattleLines/rules.html">')
  .replace(/<main[\s\S]*<\/main>/, `<main class="rules">${body.slice(0, firstH2)}<nav class="contents"><h2>Contents</h2><ul>${contents}</ul></nav>${body.slice(firstH2)}</main>`)
  .replace(/\s*<script[^>]*><\/script>/, '');
writeFileSync(`${out}/rules.html`, rulesPage);

console.log(`Site built in ${out}/ (build ${build}).`);
