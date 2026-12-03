// Playtest browser driver (DV-03): one persistent Chromium page per tester, controlled over HTTP.
// Usage: node scripts/playtest/driver.cjs <port> <profileDir> <shotDir> [phone | tablet | phone-turned]
// With "phone", the browser is a touch-screen phone ("phone-turned": held sideways; "tablet": a touch-screen
// tablet): clicks are taps, longpress and drag are real touches.
// POST / with a JSON array of actions; replies with page text, map objects and a screenshot path.
const http = require('http');
const { chromium } = require('playwright');
const [port, profile, shots, mode] = process.argv.slice(2);
const SCREENS = { phone: { width: 390, height: 844 }, 'phone-turned': { width: 844, height: 390 }, tablet: { width: 820, height: 1180 } };
const phone = mode in SCREENS; // any touch screen
let n = 0;
(async () => {
  const ctx = await chromium.launchPersistentContext(profile, phone
    ? { viewport: SCREENS[mode], deviceScaleFactor: 1, hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  const page = ctx.pages()[0] || await ctx.newPage();
  const cdp = phone ? await ctx.newCDPSession(page) : null;
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message)));
  page.on('dialog', (d) => d.dismiss());
  const look = async (full) => page.evaluate((full) => {
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    const c = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)]; };
    const out = { url: location.href, viewport: [innerWidth, innerHeight] };
    const dlg = [...document.querySelectorAll('dialog[open]')];
    out.dialog = dlg.map((d) => d.innerText.trim()).join('\n---\n') || undefined;
    out.text = (full ? document.body.innerText : document.body.innerText.slice(0, 2500)).trim();
    out.buttons = [...document.querySelectorAll('button, a.button, a')].filter(vis).filter((b) => getComputedStyle(b).display !== 'none').map((b) => `${(b.innerText || b.getAttribute('aria-label') || b.title || '').trim().replace(/\s+/g, ' ')} @${c(b)}${b.disabled ? ' (disabled)' : ''}`).filter((s) => !s.startsWith(' @'));
    out.inputs = [...document.querySelectorAll('input, select, textarea')].filter(vis).map((i) => `${i.name || i.getAttribute('aria-label') || i.className} = ${JSON.stringify(i.tagName === 'SELECT' ? i.options[i.selectedIndex]?.text : i.value).slice(0, 120)}${i.tagName === 'SELECT' ? ' options: ' + [...i.options].map((o) => o.text).join(' | ') : ''} @${c(i)}`);
    const svg = document.querySelector('.mapwrap svg');
    if (svg) {
      const units = [...svg.querySelectorAll('g.unit')].filter(vis).map((g) => `${g.querySelector('text')?.textContent ?? '?'}(str ${g.querySelector('text.str')?.textContent ?? '?'}, colour ${g.querySelector('circle.body')?.getAttribute('fill')}${g.classList.contains('is-selected') ? ', SELECTED' : ''}) @${c(g.querySelector('circle.body'))}`);
      const pts = (sel) => [...svg.querySelectorAll(sel)].filter(vis).map((e) => `@${c(e)}`);
      out.map = { units, highlightedMoveHexes: pts('polygon.reach'), enemyTargetMarks: pts('polygon.target-mark:not(.none):not(.far)'), targetMarksAfterMoving: pts('polygon.target-mark.far'), hexesToAttackFrom: pts('g.attack-from').length + ' crosshairs', greyTargetMarksMinimumHit: pts('polygon.target-mark.none:not(.far)'), threatShadedHexes: pts('polygon.threat').length + ' hexes shaded (shown only while the Threats button is on)', objectives: pts('circle.objective'), flagsOnObjectives: [...svg.querySelectorAll('path.claim-flag')].filter(vis).map((e) => `${e.getAttribute('fill')} @${c(e)}`), phantomsWhereMovingUnitsStart: pts('g.phantom'), deployZoneHexes: pts('polygon.zone').length + ' hexes, e.g. ' + pts('polygon.zone').slice(0, 6).join(' '), turnHandle: pts('polygon.turn-handle') };
    }
    const info = [...document.querySelectorAll('.infobox')].filter(vis).map((e) => e.innerText.trim()).filter(Boolean);
    if (info.length) out.infoBox = info.join('\n---\n');
    const lb = document.querySelector('dialog[open] .linkbox, .linkbox'); if (lb) out.linkForNextPlayer = lb.value;
    return out;
  }, full);
  const run = async (a) => {
    switch (a.do) {
      case 'goto': await page.goto(a.url); break;
      case 'viewport': if (!phone) await page.setViewportSize(a.size === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 860 }); break;
      case 'click':
        if (phone) { if (a.text) await page.getByText(a.text, { exact: !!a.exact }).first().tap({ timeout: 5000 }); else await page.touchscreen.tap(a.x, a.y); }
        else if (a.text) await page.getByText(a.text, { exact: !!a.exact }).first().click({ timeout: 5000 }); else await page.mouse.click(a.x, a.y);
        break;
      case 'clickButton': if (phone) await page.getByRole('button', { name: a.name }).first().tap({ timeout: 5000 }); else await page.getByRole('button', { name: a.name }).first().click({ timeout: 5000 }); break;
      case 'hover': if (phone) throw new Error('a phone has no hover: use longpress'); await page.mouse.move(a.x, a.y); break;
      case 'longpress':
        if (phone) { await touch('touchStart', [[a.x, a.y]]); await page.waitForTimeout(700); await touch('touchEnd', []); }
        else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up(); }
        break;
      case 'drag':
        if (phone) { await touch('touchStart', [[a.x1, a.y1]]); for (let i = 1; i <= 10; i++) { await touch('touchMove', [[a.x1 + (a.x2 - a.x1) * i / 10, a.y1 + (a.y2 - a.y1) * i / 10]]); await page.waitForTimeout(20); } await touch('touchEnd', []); }
        else { await page.mouse.move(a.x1, a.y1); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(a.x1 + (a.x2 - a.x1) * i / 10, a.y1 + (a.y2 - a.y1) * i / 10); await page.mouse.up(); }
        break;
      case 'scroll':
        if (phone) { const x = a.x ?? 195; const y = a.y ?? 420; await touch('touchStart', [[x, y]]); for (let i = 1; i <= 10; i++) { await touch('touchMove', [[x - (a.dx ?? 0) * i / 10, y - (a.dy ?? 0) * i / 10]]); await page.waitForTimeout(16); } await touch('touchEnd', []); }
        else { await page.mouse.move(a.x ?? 640, a.y ?? 400); await page.mouse.wheel(a.dx ?? 0, a.dy ?? 0); }
        break;
      case 'fill': await page.locator(`[name="${a.name}"]`).nth(a.index ?? 0).fill(a.value); break;
      case 'select': await page.locator(a.selector ?? `select[name="${a.name}"], select[aria-label="${a.name}"]`).first().selectOption({ label: a.label }); break; // #254: unnamed selects by aria-label
      case 'key': await page.keyboard.press(a.key); break;
      case 'wait': await page.waitForTimeout(a.ms ?? 500); break;
      default: throw new Error('unknown action ' + a.do);
    }
    await page.waitForTimeout(250);
  };
  http.createServer(async (req, res) => {
    let body = ''; for await (const ch of req) body += ch;
    let reply;
    try {
      const actions = body ? JSON.parse(body) : [];
      const done = [];
      for (const a of [].concat(actions)) { try { await run(a); done.push(`ok ${a.do}`); } catch (e) { done.push(`FAILED ${a.do}: ${String(e.message).split('\n')[0]}`); break; } }
      const shot = `${shots}/shot-${String(++n).padStart(3, '0')}.png`;
      await page.screenshot({ path: shot });
      reply = { actions: done, screenshot: shot, ...(await look(actions.some?.((a) => a.fullText))), pageErrors: errors.splice(0) };
    } catch (e) { reply = { error: String(e.message) }; }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(reply, null, 1));
  }).listen(Number(port), () => console.log('driver ready on', port));
})();
