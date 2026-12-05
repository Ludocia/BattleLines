// Battle Lines in the browser, no server: the whole game travels in the link's #fragment.
//
//   (no link)   the landing page (#68), written in index.html: what the game is, how it goes, recent games
//   #new        set up a new game (era, map size, points, players)
//   game link   see the battlefield; on turn 0 the player whose turn it is picks an army and
//               places units; after that they give orders. Either way, finishing produces the
//               link for the next player.
import { mountBoard, SIDE_COLORS, SIDE_NAMES, type BoardContext, type BoardPlayer } from './board.js';
import { esc, store, openDialog } from './util.js';
import { ERAS, MAP_SIZES, POINT_LIMITS, MIN_PLAYERS, maxPlayers, zoneOf, SCENARIOS, roundOptions, OBJECTIVE_OPTIONS, zoneAngle, directionName, ONE_TURN } from '../shared/setup.js';
import { validateOrders, boardView, previewTurn, attackOptions, resolvePlayerTurn, threatsTo, threatHits, threatTogether, moraleTally, mainBody } from '../shared/engine.js';
import {
  createGame, endTurn, concedeTurn, deploy, drawCard, playCard, type EndedTurn, readGame, encodeGame, verifyReplay, turnsSince, packState, playerId, playerIndex,
  type Game, type GameLink, type PackedState, type TurnRecord,
} from '../shared/game.js';
import { LinkError } from '../shared/link.js';
import { newSecret, codeFor, commitmentOf, handRoot } from '../shared/keys.js';
import { mustDraw, turnOrder, handOf, asIfPlayed, inLastPlace, nextPlayerAfter, nextRoundOrder, HAND_MAX, CARDS as EVENT_CARDS, cardName, DECK_NAMES, FOG_MAX_RANGE } from '../shared/events.js';
import { randomBattleName, randomPlayerName } from '../shared/names.js';
import { distance } from '../shared/hex.js';
import type { CardEvent, CardPlay, GameEvent, GameState, PlayerId, PlayerOrders } from '../shared/types.js';
import type { Threat } from '../shared/engine.js';

const app = document.getElementById('app')!;
/** The landing page, as index.html has it, kept to show again whenever there is no game link. */
const landingHtml = app.innerHTML;

// ---------------------------------------------------------------- header actions (#40)
// Each screen marks its main buttons with data-major. The header, which stays in view, shows a copy of
// each one; pressing the copy presses the original, so every screen keeps its own logic. The originals
// are hidden by the stylesheet.
const headerActions = document.getElementById('header-actions');
function syncHeaderActions(): void {
  if (!headerActions) return;
  const majors = [...app.querySelectorAll<HTMLButtonElement>('button[data-major]')];
  headerActions.replaceChildren(...majors.map((orig) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = orig.textContent?.trim() ?? '';
    b.disabled = orig.disabled;
    b.className = orig.className;
    if (orig.title) b.title = orig.title;
    b.onclick = () => orig.click();
    return b;
  }));
}
new MutationObserver(syncHeaderActions).observe(app, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'class'] });

// ---------------------------------------------------------------- remembered games (this browser only)

interface SavedGame { id: string; name: string; hash: string; updated: number; status: string }
const GAMES_KEY = 'battlelines:games';
const stateKey = (id: string, player: number) => `battlelines:state:${id}:${player}`;

function remember(link: GameLink, hash: string, status: string): void {
  const games = store.get<Record<string, SavedGame>>(GAMES_KEY) ?? {};
  games[link.id] = { id: link.id, name: link.name, hash, updated: Date.now(), status };
  store.set(GAMES_KEY, games);
}

// ---------------------------------------------------------------- helpers

const urlFor = (hash: string) => `${location.origin}${location.pathname}#${hash}`;

/** Show a new link in the address bar without adding a history entry to go "back" to. */
const showInAddressBar = (hash: string) => history.replaceState(null, '', `#${hash}`);

const statusOf = (g: Game) => (g.state.finished ? 'finished'
  : g.state.phase === 'deploy' ? `turn 0 · ${g.link.players[g.state.current]} to deploy`
    : `round ${g.state.turn} · ${g.link.players[g.state.current]} to move`);
const armyName = (g: Game, id: string | null) => ERAS[g.state.era].armies.find((a) => a.id === id)?.name;
const boardPlayers = (g: Game): BoardPlayer[] =>
  g.link.players.map((name, i) => ({ id: playerId(i), name, side: i, army: armyName(g, g.state.armies[playerId(i)]) }));

function page(html: string): void {
  window.onbeforeunload = null;
  document.querySelectorAll('dialog.bl-dialog').forEach((d) => d.remove());
  app.innerHTML = `<div class="narrow">${html}</div>`;
}

// ---------------------------------------------------------------- email cards (#50)
// Generic graphics hosted on the site (public/cards/): a battle scene with a call to action. Mail programs
// such as Gmail show pictures only when they are on the web, so a card is a hosted graphic, clickable,
// with the sender's message under it. Each link gets a card to suit it; "Different picture" tries another.

type CardKind = 'turn' | 'deploy' | 'final';
const CARDS: Record<CardKind, string[]> = {
  turn: ['turn-1', 'turn-2', 'turn-3', 'turn-4', 'turn-5', 'turn-6'],
  deploy: ['deploy-1', 'deploy-2'],
  final: ['final-1'],
};
const CARD_ALT: Record<CardKind, string> = {
  turn: 'Battle Lines: your turn. Click to play.',
  deploy: 'Battle Lines: deploy your army. Click to play.',
  final: 'Battle Lines: the battle is over. Click to see how it ended.',
};
const cardUrl = (id: string) => new URL(`cards/${id}.jpg`, document.baseURI).href;

/** What to send with a link: who it's for, the card to show and the default message. */
interface Sending { title: string; text: string; subject: string; kind: CardKind; message: string; pending?: string }

function shareCard(hash: string, s: Sending): string {
  const url = urlFor(hash);
  const cards = CARDS[s.kind];
  const first = cards[Math.floor(Math.random() * cards.length)];
  return `<div class="card share" data-card="${first}">
    <h3>${esc(s.title)}</h3>
    <p class="small">${esc(s.text)}</p>
    <div class="email-card">
      <a href="${esc(url)}" target="_blank" rel="noopener"><img class="card-img" src="${esc(cardUrl(first))}" alt="${esc(CARD_ALT[s.kind])}"></a>
      ${cards.length > 1 ? '<button class="link card-next" type="button" data-card-next>Different picture</button>' : ''}
      <span class="small card-note" hidden>The picture is the same for every game: the link opens your battle.</span>
      <label class="small card-msg">Your message, shown under the picture
        <textarea class="message" rows="2" maxlength="280">${esc(s.message)}</textarea></label>
    </div>
    <div class="row">
      <button data-share="copy-card">Copy card</button>
      <button class="secondary" data-share="copy">Copy link</button>
      <a class="button secondary" data-share="email" href="#">Email…</a>
      ${'share' in navigator ? '<button class="secondary" data-share="native">Share…</button>' : ''}
    </div>
    <p class="small share-note">Copy card, then paste it into an email (Gmail and others) or a document: the picture opens
      the game when clicked, with your message under it.${'share' in navigator ? ' Share… sends your message and the link to an app;' : ''}
      Copy link copies the link alone, as a clickable link.</p>
    <textarea class="linkbox" readonly rows="2" aria-label="The link">${esc(url)}</textarea>
    <p class="small">The link <b>is</b> the game (${url.length} characters). Send all of it.</p>
  </div>`;
}

/**
 * Copy formatted content (#51): the way Ctrl+C does, with the copy command and the HTML and text set on the
 * copy event, which Gmail pastes as formatted; navigator.clipboard.write is the fallback. True if it worked.
 */
async function copyRich(html: string, text: string): Promise<boolean> {
  let copied = false;
  const onCopy = (ev: ClipboardEvent) => {
    ev.clipboardData?.setData('text/html', html);
    ev.clipboardData?.setData('text/plain', text);
    ev.preventDefault();
    copied = !!ev.clipboardData;
  };
  document.addEventListener('copy', onCopy);
  try { document.execCommand('copy'); } catch { /* not supported */ } finally { document.removeEventListener('copy', onCopy); }
  if (copied) return true;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    return true;
  } catch {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
  }
}

function wireShare(root: HTMLElement, hash: string, s: Sending, onShared?: () => void): void {
  const url = urlFor(hash);
  const card = root.querySelector<HTMLElement>('.share')!;
  // The note about the picture only once there is a picture to see (#158).
  const img = root.querySelector<HTMLImageElement>('.card-img');
  const note = root.querySelector<HTMLElement>('.card-note');
  if (img && note) { const show = () => { note.hidden = !(img.complete && img.naturalWidth > 0); }; img.addEventListener('load', show); show(); }
  const msgBox = root.querySelector<HTMLTextAreaElement>('textarea.message')!;
  const message = () => msgBox.value.trim();
  const email = root.querySelector<HTMLAnchorElement>('[data-share="email"]')!;
  const setMail = () => { email.href = `mailto:?subject=${encodeURIComponent(s.subject)}&body=${encodeURIComponent(`${message()}\n\n${url}\n`)}`; };
  setMail();
  msgBox.addEventListener('input', setMail);
  root.querySelector('[data-card-next]')?.addEventListener('click', () => {
    const cards = CARDS[s.kind];
    const next = cards[(cards.indexOf(card.dataset.card!) + 1) % cards.length];
    card.dataset.card = next;
    root.querySelector<HTMLImageElement>('.card-img')!.src = cardUrl(next);
  });
  root.querySelectorAll<HTMLElement>('[data-share]').forEach((btn) => {
    btn.onclick = async () => {
      onShared?.();
      const kind = btn.dataset.share;
      if (kind === 'email') return; // the mailto: link opens the mail app itself
      if (kind === 'copy-card') {
        // The card as HTML (the hosted graphic, clickable, then the message and the link) for mail and
        // documents, and as plain text (the message and the link) for anywhere else.
        const msg = message();
        const html = `<div><a href="${esc(url)}"><img src="${esc(cardUrl(card.dataset.card!))}" alt="${esc(CARD_ALT[s.kind])}" width="600" style="max-width:100%;height:auto;border:0;border-radius:8px"></a>`
          + (msg ? `<p style="font-size:16px;margin:12px 0 6px">${esc(msg).replace(/\n/g, '<br>')}</p>` : '')
          + `<p style="margin:6px 0"><a href="${esc(url)}">Open the game</a></p></div>`;
        const text = `${msg ? `${msg}\n` : ''}${url}`;
        const copied = await copyRich(html, text);
        btn.textContent = copied ? 'Card copied ✓' : "This browser won't copy the card: use Copy link";
      } else if (kind === 'copy') {
        // #56: a clickable link for mail and documents (Gmail doesn't link a pasted address), the plain address for chats.
        if (await copyRich(`<a href="${esc(url)}">${esc(url)}</a>`, url)) {
          btn.textContent = 'Link copied ✓';
        } else {
          root.querySelector<HTMLTextAreaElement>('.linkbox')?.select();
          btn.textContent = 'Select and copy the link below';
        }
      } else {
        try { await navigator.share({ title: s.subject, text: message() || s.subject, url }); } catch { /* cancelled */ }
      }
    };
  });
  root.querySelector<HTMLTextAreaElement>('.linkbox')?.addEventListener('focus', (e) => (e.target as HTMLTextAreaElement).select());
  // Copying the link from the box by hand sends it as surely as the buttons do (playtest 12): the turn is recorded
  // then too, or the next turn's replay check would start from the turn before and warn of an altered link.
  root.querySelector<HTMLTextAreaElement>('.linkbox')?.addEventListener('copy', () => onShared?.());
}

/**
 * The end-turn dialog (#44): what the turn does, then the card and link for the next player (#50). Nothing
 * is saved or sent until a share button is used (onShared, once); then Done shows the result. Cancel or ×
 * goes back to giving orders.
 */
function sendDialog(title: string, summaryHtml: string, hash: string, sending: Sending, onShared: () => void, onDone: () => void, back = 'Cancel'): void {
  let shared = false;
  // Before the link is sent the turn isn't final (#74): say so, and name the way back.
  const card = sending.pending ? { ...sending, text: sending.pending } : sending;
  // The way back is at the top (#157), next to what the turn will do, not under the share card.
  const dlg = openDialog(title, `${summaryHtml ? `<div class="dlg-summary">${summaryHtml}</div>` : ''}
    ${sending.pending ? `<p class="small not-sent">Nothing is sent yet: your turn is final once you copy, email or share the link below. <button class="secondary small-btn" data-dialog-close>${esc(back)}</button></p>` : `<div class="row dlg-buttons"><button class="secondary" data-dialog-close>${esc(back)}</button></div>`}
    ${shareCard(hash, card)}
    <div class="row dlg-buttons"><button data-done hidden>Done</button></div>`);
  wireShare(dlg, hash, sending, () => {
    if (!shared) { shared = true; onShared(); }
    dlg.querySelector<HTMLButtonElement>('[data-done]')!.hidden = false;
    // #241: once the link is copied or sent, the turn is final: no way back to change it (that would fork the game).
    const note = dlg.querySelector<HTMLElement>('.not-sent');
    if (note) note.textContent = 'Your turn is final: the link is copied or sent. Press Done once the next player has it.';
  });
  dlg.querySelector('[data-done]')!.addEventListener('click', () => { dlg.close(); onDone(); });
}

/** Who gets the link next, and what to tell them. */
function sendText(state: GameState, link: GameLink, events: GameEvent[]): Sending {
  const finished = state.finished;
  const next = link.players[state.current];
  const deploying = state.phase === 'deploy';
  const subject = finished ? `Battle Lines: ${link.name} — the battle is over`
    : `Battle Lines: ${link.name} — ${deploying ? 'your turn to deploy' : 'your move'}, ${next}`;
  // Players out of the battle (#191) follow it by link: they're sent each turn's link too.
  const out = state.players.filter((p) => (state.conceded ?? []).includes(p.id)).map((p) => link.players[playerIndex(p.id)]); // #249: only by conceding
  const watchers = deploying || finished ? '' : out.join(' and ');
  const watch = watchers ? ` Send it to ${watchers} too: out of the battle, they follow it by link.` : '';
  const held = events.some((e) => e.type === 'card' && e.card === 'last' && e.effect); // #249: a last player's Hold back has no effect
  if (finished) return { title: 'Send the final link to everyone', text: 'The battle is over. This link shows the final position.', subject, kind: 'final', message: 'The battle is over. See how it ended!',
    pending: 'Once you send this link, your last turn is done and everyone can see how the battle ended.' };
  return { title: `Send this link to ${next}${watchers ? ` (and ${watchers}, to watch)` : ''}`, subject, kind: deploying ? 'deploy' : 'turn',
    message: deploying ? `${next}, it's your turn to deploy.` : `${next}, it's your turn.${watchers ? ` ${watchers}: this link shows the battle as it stands.` : ''}`,
    pending: held ? `Once you send this link, ${next} moves, and your turn comes at the end of the round.${watch}`
      : `Once you send this link, your ${events.some((e) => e.type === 'deploy') ? 'deployment' : 'turn'} is done and ${next} ${deploying ? 'deploys' : 'moves'} next.${watch}`,
    text: deploying ? `Your army is in place. ${next} deploys next.`
      : held ? `You hold back. ${next} moves now; your turn comes at the end of the round.${watch}`
        : state.turn === 1 && events.some((e) => e.type === 'deploy') ? `Everyone has deployed: the battle begins! ${next} moves first.`
          : `Your turn is done. ${next} moves next.${watch}` };
}

/** Run an async form action with a busy button and an error line. */
function formAction(form: HTMLFormElement, action: (data: FormData) => Promise<void>): void {
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const errorEl = form.querySelector<HTMLElement>('.error')!;
    const text = button.textContent;
    button.disabled = true;
    errorEl.hidden = true;
    try {
      await action(new FormData(form));
    } catch (err) {
      errorEl.textContent = err instanceof LinkError ? err.message : 'Something went wrong. Please try again.';
      errorEl.hidden = false;
      if (!(err instanceof LinkError)) console.error(err);
      button.disabled = false;
      button.textContent = text;
    }
  };
}

function reportSections(link: GameLink, turns: TurnRecord[]): BoardContext['reports'] {
  // A turn with no orders says so (#205): otherwise nothing shows, and a quiet army can look as if it moved.
  const idle = (r: TurnRecord): GameEvent[] => (r.o && !Object.keys(r.o).length ? [{ type: 'idle', player: playerId(r.p) }] : []);
  return turns.map((r) => ({ title: `${link.players[r.p]}, ${r.t === 0 ? 'deployment' : `round ${r.t}`}`, events: [...r.e, ...idle(r)] }));
}

// ---------------------------------------------------------------- screens

const recentGames = (): SavedGame[] => Object.values(store.get<Record<string, SavedGame>>(GAMES_KEY) ?? {}).sort((a, b) => b.updated - a.updated);

/** The landing page (#68), with the games this browser remembers. */
function landingScreen(): void {
  window.onbeforeunload = null;
  document.querySelectorAll('dialog.bl-dialog').forEach((d) => d.remove());
  app.innerHTML = landingHtml;
  const games = recentGames();
  const recent = document.getElementById('recent-games');
  if (!recent || !games.length) return;
  recent.className = 'card';
  recent.innerHTML = `<h2>Your recent games</h2><p class="hint">Remembered by this browser only.</p>
    <table class="roster"><tr><th>Game</th><th>Status</th><th>Last opened</th></tr>
    ${games.map((g) => `<tr><td><a href="#${esc(g.hash)}">${esc(g.name)}</a></td><td>${esc(g.status)}</td>
      <td>${esc(new Date(g.updated).toLocaleDateString())}</td></tr>`).join('')}</table>`;
  recent.hidden = false;
}

/** The setup form for a new game, at #new. */
function setupScreen(): void {
  const eraOptions = Object.values(ERAS).map((e) => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('');
  const sizeOptions = Object.values(MAP_SIZES).map((m) => `<option value="${esc(m.id)}" ${m.id === 'medium' ? 'selected' : ''}>${esc(m.name)} (${m.turnLimit} rounds, ${m.objectives} objectives)</option>`).join('');
  const scenarioOptions = Object.values(SCENARIOS).map((sc) => `<option value="${esc(sc.id)}">${esc(sc.name)}</option>`).join('');
  const pointOptions = POINT_LIMITS.map((n) => `<option value="${n}" ${n === 150 ? 'selected' : ''}>${n} points</option>`).join('');
  page(`
    <section class="hero"><h1>Start a new game</h1>
      <p>Choose the battle and name the players, then create the game and send the link to the first player.
      <a href="./">What is Battle Lines?</a></p></section>
    <section class="card">
      <form id="create" class="form">
        <label>Game name <span class="name-row"><input name="gameName" maxlength="60" value="${esc(randomBattleName(Object.values(ERAS)[0].id))}">
          <button type="button" class="secondary small-btn" id="new-name" title="Another name" aria-label="Another name">🎲</button></span></label>
        <label>Number of players <select name="count"></select></label>
        <div id="names"></div>
        <p class="hint">Name every player, yourself among them, in any order: the game puts them in a random turn order.</p>
        <label>Era <select name="era">${eraOptions}</select></label>
        <p class="hint" id="era-about"></p>
        <label>Battle size <select name="size">${sizeOptions}</select></label>
        <p class="hint" id="size-about"></p>
        <label>Scenario <select name="scenario">${scenarioOptions}</select></label>
        <p class="hint" id="scenario-about"></p>
        <label id="objectives-row">Number of objectives <select name="objectives">${OBJECTIVE_OPTIONS.map((n) => `<option value="${n}">${n}</option>`).join('')}</select></label>
        <label>Rounds <select name="rounds"></select><span class="small hint rounds-note" hidden></span></label>
        <label>Point limit (per player) <select name="points">${pointOptions}</select></label>
        <label>Random events <select name="events">${(['mild', 'full', 'none'] as const).map((d) => `<option value="${d}">${DECK_NAMES[d]}${d === 'mild' ? ' (smaller effects)' : d === 'full' ? ' (more weather and reinforcements)' : ''}</option>`).join('')}</select></label>
        <p class="hint">Each player holds a hand of event cards, hidden from the others until played: every turn they draw one and play one, at any point in the turn, such as rain, fresh orders, two units of reinforcements (a stronger one for whoever is last), or Hold back to move last from then on. A card you don't want can be discarded instead, unseen, for a new unit. A card says exactly what it does before you give orders. <a href="rules.html#10-random-events" target="_blank" rel="noopener">The cards</a></p>
        <p class="hint">The battlefield has no edges: the players start spaced evenly round the objectives, the first
          in the west (two players: west and east; three: a third of the way round from each other; four: west, north, east
          and south), and the game puts them in a random order. On turn 0, each player in turn picks a different army
          from the era and places units in their starting zone, up to the point limit. Then the battle begins.</p>
        <p class="error" hidden></p>
        <button type="submit" data-major>Create game</button>
      </form></section>
`);

  const form = document.getElementById('create') as HTMLFormElement;
  // Names (#54, #55): random and era-appropriate. A box the player has typed in keeps its text when the era
  // changes; the others get new names. 🎲 draws another name for its box.
  const gameName = form.elements.namedItem('gameName') as HTMLInputElement;
  form.addEventListener('input', (ev) => { const t = ev.target as HTMLInputElement; if (t.name === 'gameName' || t.name === 'player') t.dataset.typed = '1'; });
  document.getElementById('new-name')!.onclick = () => { gameName.value = randomBattleName(eraSel.value); delete gameName.dataset.typed; };
  const eraSel = form.elements.namedItem('era') as HTMLSelectElement;
  const countSel = form.elements.namedItem('count') as HTMLSelectElement;
  const namesDiv = document.getElementById('names')!;
  const about = document.getElementById('era-about')!;
  /** Player name boxes for the chosen count. A new era redraws the names nobody typed; otherwise they stay. */
  const fillNames = (newEra = false) => {
    const before = [...namesDiv.querySelectorAll<HTMLInputElement>('input')];
    const names: string[] = [];
    const typed: boolean[] = [];
    for (let i = 0; i < Number(countSel.value); i++) {
      const keep = before[i] && (before[i].dataset.typed || !newEra) ? before[i] : undefined;
      names.push(keep ? keep.value : randomPlayerName(eraSel.value, [...names, ...before.filter((b) => b.dataset.typed).map((b) => b.value)]));
      typed.push(!!keep?.dataset.typed);
    }
    namesDiv.innerHTML = names.map((n, i) =>
      `<label>Player name ${i + 1}<span class="name-row">
        <input name="player" maxlength="30" placeholder="Player ${i + 1}" value="${esc(n)}"${typed[i] ? ' data-typed="1"' : ''}>
        <button type="button" class="secondary small-btn" data-new-player="${i}" title="Another name" aria-label="Another name">🎲</button></span></label>`).join('');
  };
  namesDiv.addEventListener('click', (ev) => {
    const i = (ev.target as Element).closest<HTMLElement>('[data-new-player]')?.dataset.newPlayer;
    if (i === undefined) return;
    const inputs = [...namesDiv.querySelectorAll<HTMLInputElement>('input')];
    inputs[Number(i)].value = randomPlayerName(eraSel.value, inputs.filter((_, k) => k !== Number(i)).map((x) => x.value));
    delete inputs[Number(i)].dataset.typed;
  });
  const fillAbout = () => {
    const era = ERAS[eraSel.value];
    about.textContent = `${era.description} Armies: ${era.armies.map((a) => a.name).join(', ')}. Each player picks a different army.`;
    const keep = Number(countSel.value) || MIN_PLAYERS;
    countSel.innerHTML = Array.from({ length: maxPlayers(era) - MIN_PLAYERS + 1 }, (_, i) => MIN_PLAYERS + i)
      .map((n) => `<option value="${n}" ${n === Math.min(keep, maxPlayers(era)) ? 'selected' : ''}>${n}</option>`).join('');
    if (!gameName.dataset.typed) gameName.value = randomBattleName(era.id);
    fillNames(true);
  };
  // Scenario, objectives and rounds (#37): defaults follow the map size.
  const sizeSel = form.elements.namedItem('size') as HTMLSelectElement;
  const scSel = form.elements.namedItem('scenario') as HTMLSelectElement;
  const objSel = form.elements.namedItem('objectives') as HTMLSelectElement;
  const roundsSel = form.elements.namedItem('rounds') as HTMLSelectElement;
  const fillScenario = () => {
    const sc = SCENARIOS[scSel.value];
    document.getElementById('scenario-about')!.textContent = sc.description;
    document.getElementById('objectives-row')!.hidden = sc.objectives !== 'choose';
  };
  const fillSizeDefaults = () => {
    const size = MAP_SIZES[sizeSel.value];
    // The rounds a map size allows (#109): at least 8 on a Small map.
    roundsSel.innerHTML = roundOptions(size.id).map((n) => `<option value="${n}">${n} rounds</option>`).join('');
    roundsSel.value = String(size.turnLimit);
    // Say why some choices are missing (#122).
    const note = form.querySelector<HTMLElement>('.rounds-note')!;
    note.textContent = size.minRounds ? ` A ${size.name.replace(/ \(.*$/, '')} map takes at least ${size.minRounds} rounds, so the armies have time to meet.` : '';
    note.hidden = !size.minRounds;
    objSel.value = String(size.objectives);
    sizeHint();
  };
  // #241: which map suits how many players.
  const sizeHint = () => {
    const n = Number(countSel.value) || MIN_PLAYERS;
    const size = MAP_SIZES[sizeSel.value];
    // #261: the battle's size sets its length and objectives; the ground comes from the players.
    document.getElementById('size-about')!.textContent = `The armies start one turn's march (${ONE_TURN} hexes) from the objectives and from each other, so the battlefield grows with the number of players${n ? ` (${n} now)` : ''}. The size sets the rounds and objectives: Small for a quick battle${size?.id === 'large' ? ', Large for a long one' : ', Medium for a longer one, Large for the longest'}.`;
  };
  scSel.onchange = fillScenario;
  sizeSel.onchange = fillSizeDefaults;
  fillScenario();
  fillSizeDefaults();
  eraSel.onchange = fillAbout;
  countSel.onchange = () => { fillNames(); sizeHint(); };
  fillAbout();
  sizeHint();
  // A rematch (#78): the last game's settings and players, with a new name, battlefield and turn order.
  const again = store.get<Rematch>(REMATCH_KEY);
  if (again) {
    store.set(REMATCH_KEY, null);
    const set = (sel: HTMLSelectElement, v: string | number) => { if ([...sel.options].some((o) => o.value === String(v))) sel.value = String(v); };
    set(eraSel, again.era); fillAbout();
    set(sizeSel, again.size); fillSizeDefaults();
    set(scSel, again.scenario); fillScenario();
    set(roundsSel, again.rounds); set(objSel, again.objectives);
    set(form.elements.namedItem('points') as HTMLSelectElement, again.points);
    set(countSel, again.players.length); fillNames(); sizeHint();
    namesDiv.querySelectorAll<HTMLInputElement>('input').forEach((input, i) => { if (again.players[i]) { input.value = again.players[i]; input.dataset.typed = '1'; } });
    document.querySelector('.hero p')!.insertAdjacentHTML('afterend', '<p class="ok">Rematch: the same settings and players. Create the game for a new battlefield and a new turn order.</p>');
  }
  formAction(form, async (data) => {
    const game = createGame({
      gameName: String(data.get('gameName') ?? ''), era: String(data.get('era')), size: String(data.get('size')),
      points: Number(data.get('points')), players: data.getAll('player').map(String),
      scenario: String(data.get('scenario')), rounds: Number(data.get('rounds')),
      events: String(data.get('events') ?? 'mild') as 'none' | 'mild' | 'full',
      ...(SCENARIOS[String(data.get('scenario'))]?.objectives === 'choose' ? { objectives: Number(data.get('objectives')) } : {}),
    });
    const hash = await encodeGame(game.link);
    showInAddressBar(hash);
    remember(game.link, hash, statusOf(game));
    createdScreen(game, hash);
  });
}

/** Where each player in the turn order deploys (#102), as rules.md section 1 says. */
/** Where each player starts (#145): their direction from the centre of the battle. */
const startsFrom = (side: number, players: number) => directionName(zoneAngle(side, players));

/** A new game: show the random turn order and the link for the first player. */
function createdScreen(game: Game, hash: string): void {
  const { link, state } = game;
  requestAnimationFrame(() => window.scrollTo(0, 0)); // once drawn: the "deploy now" button is at the top (#181)
  const first = link.players[0];
  const era = ERAS[state.era];
  const subject = `Battle Lines: ${link.name} — you deploy first, ${first}`;
  const firstSending: Sending = { title: `Or send this link to ${first}`, text: `${first} picks an army and places units first.`, subject, kind: 'deploy', message: `${first}, it's your turn to deploy.` };
  page(`<section class="card"><h2>${esc(link.name)}</h2>
      <p>${esc(era.name)} · ${esc(MAP_SIZES[state.size].name)} battle · ${state.pointLimit} points per player · ${state.turnLimit} rounds.</p>
      <p><b>${esc(SCENARIOS[state.scenario].name)}</b>: ${esc(SCENARIOS[state.scenario].description)}</p>
      <h3>Turn order</h3>
      <ol class="order">${link.players.map((n, i) => `<li><span class="swatch" style="background:${SIDE_COLORS[i]}"></span> ${esc(n)} <span class="small">(${SIDE_NAMES[i]}, starts in the ${startsFrom(i, link.players.length)})</span></li>`).join('')}</ol>
      <p class="hint">The order was drawn at random. Each player deploys in this order, then takes their turns in it.</p>
      <p>${esc(first)} deploys first. If that's you, deploy on this device; otherwise send ${esc(first)} the link below, and don't play their turn for them.</p>
      <div class="row"><button id="deploy-now" class="secondary">I'm ${esc(first)}: deploy now</button></div></section>
    ${shareCard(hash, firstSending)}`);
  wireShare(app, hash, firstSending);
  document.getElementById('deploy-now')!.onclick = () => deployScreen(game);
}

/** A player with no units left (#249): how to get more. */
function outLine(game: Game): string {
  // #249: nobody is knocked out; a player with no units left is told how to get more.
  const { state, link } = game;
  if (state.phase !== 'battle') return '';
  const me = state.players[state.current];
  if (state.units.some((u) => u.owner === me.id && u.strength > 0)) return '';
  // #268: with no event cards, a unit arrives at the start of the turn; this shows only if there was nowhere for it.
  return state.events ? `${link.players[state.current]} has no units left: discarding a card, or playing Reinforcements, brings new ones. `
    : `${link.players[state.current]} has no units left, and there was no free hex for a new one this turn: end the turn to pass, or concede. `;
}

/** Someone opened a game link: show the battlefield and whose turn it is. */
function gameScreen(game: Game, hash: string): void {
  const { link, state } = game;
  remember(link, hash, statusOf(game));
  if (state.finished) return finalScreen(game);
  const who = link.players[state.current];
  // #247: a player out of the battle follows it by link; their browser holds their own hand's secret but not this
  // player's, so it's theirs watching: no "Play X's turn" button (a shared browser holds every player's).
  const outIds = state.phase === 'battle' ? state.players.filter((p) => (state.conceded ?? []).includes(p.id)).map((p) => playerIndex(p.id)) : [];
  const watcher = !!link.ev && !secretFor(link, state.current) ? outIds.find((i) => i !== state.current && secretFor(link, i)) : undefined;
  mountBoard(app, {
    gameName: link.name,
    round: state.turn,
    turnLimit: state.turnLimit,
    players: boardPlayers(game),
    current: playerId(state.current),
    me: null,
    view: boardView(state, null),
    mode: 'review',
    // #237: a player moving again straight after their held-back turn sees what that turn did.
    reports: reportSections(link, sinceOrOwn(link, state.current)),
    threats: state.phase === 'battle' ? threatsFor(state, playerId(state.current)) : undefined,
    focus: state.phase === 'deploy' ? zoneOf(state, playerId(state.current)) : undefined, // open on the starting zone (#75)
    intro: state.phase === 'deploy'
      ? { title: `Turn 0 · ${who} deploys`, play: `Deploy ${who}'s army`,
        text: `${who} picks an army from the ${ERAS[state.era].name} and places units in their starting zone, up to ${state.pointLimit} points.` }
      : watcher !== undefined ? { title: `Round ${state.turn} · ${who}'s turn`, play: '',
        text: `${link.players[watcher]}, you're out of the battle and watching it: this is ${who}'s turn to play, on ${who}'s own phone or computer. You keep your ${state.scores[state.players[watcher].id]} point${state.scores[state.players[watcher].id] === 1 ? '' : 's'}. What has happened since ${who} last moved:` }
      : { title: `Round ${state.turn} · ${who}'s turn`, play: `Play ${who}'s turn`,
        text: `${outLine(game)}${mustDraw(state) ? `${who} draws an event card, and plays one during the turn. ` : state.events?.deferred.includes(state.current) ? `${who} held back earlier this round: no card this time. ` : ''}${wearyLine(state, who)}What has happened since ${who} last moved:` },
    afterRender: (root) => {
      const btn = root.querySelector<HTMLButtonElement>('[data-play]');
      if (btn) btn.onclick = () => (state.phase === 'deploy' ? deployScreen(game) : startTurn(game));
    },
  });
}

/** The turns since a player's last one; when there are none (they move again at once), their own last turn (#237). */
function sinceOrOwn(link: GameLink, player: number): TurnRecord[] {
  const since = turnsSince(link, player);
  if (since.length) return since;
  const own = [...link.h].reverse().find((r) => r.p === player && r.e.length);
  return own ? [own] : [];
}

function checkNotice(game: Game, me: number): BoardContext['notice'] {
  const check = verifyReplay(game.link, store.get<PackedState>(stateKey(game.link.id, me)), me);
  // Only a mismatch is worth a banner; a link that replays exactly needs no notice (#66).
  return check === 'mismatch'
    ? { kind: 'warn', html: '⚠ This position does not match a replay of the other players\' turns from the position you sent. The link may have been altered.' }
    : undefined;
}

/**
 * Threats (#104) for a board: where the enemies of `viewer` could strike on their next turn, from the position
 * the viewer's orders would leave (or the board as it stands), and the hits on a unit of theirs in a hex.
 */
function threatsFor(state: GameState, viewer: PlayerId): NonNullable<BoardContext['threats']> {
  return (orders) => {
    let after = state;
    let resolved = false;
    if (orders && !state.finished && state.phase === 'battle') { try { after = resolvePlayerTurn(state, orders).state; resolved = true; } catch { /* keep the board */ } }
    // #228: when the viewer's turn is next again, nobody moves in between (no longer happens since #249, kept as a guard).
    const again = resolved && !after.finished && after.players[after.current]?.id === viewer;
    // Playtest 12: who moves before the viewer's next turn, in order; a player in it twice (a Hold back) moves twice.
    const twice: PlayerId[] = [];
    let movers: Set<PlayerId> | null = null; // #239: only players who move before the viewer's next turn threaten
    if (resolved && !after.finished && !again) {
      const live = (i: number) => !(after.conceded ?? []).includes(after.players[i].id); // #249: with units or without
      const order = turnOrder(after);
      const rest = order.slice(order.indexOf(after.current));
      // The order a Hold back set lasts (#259), and nobody moves twice in a row (#249).
      const next = nextRoundOrder(after, rest.filter(live).at(-1) ?? after.current);
      const lastRound = !!after.turnLimit && after.turn >= after.turnLimit; // no next round to count
      const seq = [...rest, ...(lastRound ? [] : next)].filter(live);
      const until = seq.findIndex((i) => after.players[i].id === viewer);
      const before = until < 0 ? seq : seq.slice(0, until);
      for (const i of new Set(before)) if (before.filter((x) => x === i).length > 1) twice.push(after.players[i].id);
      movers = new Set(before.map((i) => after.players[i].id));
    }
    const all = again ? {} : lastRoundThreats(after, threatsTo(after, viewer));
    const byHex = movers ? Object.fromEntries(Object.entries(all).map(([h, l]) => [h, l.filter((t) => movers!.has(t.owner))] as const).filter(([, l]) => l.length)) : all;
    return {
      byHex,
      twice,
      // #262: everyone who moves before the viewer's next turn (or before the battle ends), named with a "Safe".
      movers: again || after.finished ? [] : movers ? [...movers] : undefined,
      // #237: isolation shown on the map, not only in the info boxes.
      isolated: Object.fromEntries(after.units.filter((u) => u.owner === viewer && u.strength > 0).map((u) => [u.id, moraleTally(after, u).tally.find((t) => t.label.startsWith('isolated'))] as const)
        .filter(([, t]) => t).map(([id, t]) => [id, `${t!.label}: morale ${t!.value}`])),
      // #261: the main body, the army's centre weighted by points, where the orders leave it.
      mainBody: mainBody(after, viewer),
      hits: (t, unitId, hex, facing) => {
        const u = after.units.find((x) => x.id === unitId);
        return u ? threatHits(after, t, { ...u, hex, facing }) : 0;
      },
      together: (list, unitId, hex, facing) => {
        const u = after.units.find((x) => x.id === unitId);
        return u ? { hits: threatTogether(after, list, { ...u, hex, facing }), strength: u.strength } : { hits: 0, strength: 0 };
      },
      // Morale where a unit would stand (#196): the fewest hits that would make it check morale and break.
      breakAt: (unitId, hex) => {
        const u = after.units.find((x) => x.id === unitId);
        if (!u) return null;
        const placed = { ...after, units: after.units.map((x) => (x.id === unitId ? { ...x, hex } : x)) };
        const full = after.datasheets[u.type].strength;
        for (let h = 1; h < u.strength; h++) {
          const left = { ...u, hex, strength: u.strength - h };
          const m = moraleTally(placed, left);
          if (left.strength * 2 <= full && !m.held) return { hits: h, morale: m.morale, tally: m.tally.slice(1).map((t) => `${t.label} ${t.value > 0 ? '+' : '−'}${Math.abs(t.value)}`) };
        }
        return null;
      },
    };
  };
}

/**
 * In the last round (#214), only the players still to move can strike: drop the threats of those who have moved. The
 * players still to move are the one whose turn is next and those after them in this round's order.
 */
function lastRoundThreats(after: GameState, byHex: Record<string, Threat[]>): Record<string, Threat[]> {
  if (!after.turnLimit || after.turn < after.turnLimit) return byHex;
  if (after.finished) return {};
  const order = turnOrder(after);
  const still = new Set(order.slice(order.indexOf(after.current)).map((i) => after.players[i].id));
  return Object.fromEntries(Object.entries(byHex).map(([h, list]) => [h, list.filter((t) => still.has(t.owner))] as const).filter(([, l]) => l.length));
}

/** Turn 0: the current player picks an army and places units. */
function deployScreen(game: Game): void {
  const { link, state } = game;
  const me = state.current;
  const era = ERAS[state.era];
  mountBoard(app, {
    gameName: link.name,
    round: 0,
    turnLimit: state.turnLimit,
    players: boardPlayers(game),
    current: playerId(me),
    me: playerId(me),
    view: boardView(state, playerId(me)),
    mode: 'deploy',
    keepView: true, // continues the turn-start screen: the map stays put (#75)
    reports: reportSections(link, turnsSince(link, me)),
    notice: checkNotice(game, me),
    deploy: {
      armies: era.armies,
      taken: Object.fromEntries(state.players.filter((p) => state.armies[p.id]).map((p) => [state.armies[p.id]!, link.players[playerIndex(p.id)]])),
      zone: zoneOf(state, playerId(me)),
      others: state.players.filter((p) => p.id !== playerId(me)).map((p) => ({ player: p.id, hexes: zoneOf(state, p.id) })), // #185
      pointLimit: state.pointLimit,
      onFinish: async (d, summaryHtml) => {
        // Random events (#176): this browser makes the player's secret, and the link gets their key commitment.
        // #204: and the root that binds their hidden cards.
        const secret = link.ev ? secretFor(link, me, true)! : '';
        const ended = deploy(game, link.ev ? { ...d, key: commitmentOf(secret), root: handRoot(secret) } : d);
        const hash = await encodeGame(ended.link);
        const t = sendText(ended.state, ended.link, ended.events);
        sendDialog('Review and send your deployment', summaryHtml, hash, t, () => commitTurn(ended, hash, me), () => sentScreen(ended, hash, me, ended.events), 'Back to deployment');
      },
    },
  });
}

// ---------------------------------------------------------------- random events: keys and the draw (#176)

/** Where this browser keeps a player's secret for a game's random events. */
const keyName = (link: GameLink, p: number) => `battlelines:key:${link.id}|${p}`;
/** The player's secret, made now if `create` and there is none yet. */
function secretFor(link: GameLink, p: number, create = false): string | null {
  let secret = store.get<string>(keyName(link, p));
  if (!secret && create) { secret = newSecret(); store.set(keyName(link, p), secret); }
  return secret;
}
/** A key backup: everything another browser needs to play this player's turns. */
const backupOf = (link: GameLink, p: number, secret: string) => `BLKEY1.${link.id}.${p}.${secret}`;

/** Show a player's key backup, to copy and keep (or paste into another browser). */
function keyBackupDialog(link: GameLink, p: number): void {
  const secret = secretFor(link, p);
  openDialog('Play on another device', secret
    ? `<p>Your event cards are drawn with a secret this browser keeps, so nobody can see them coming or change them.
        To play <b>${esc(link.players[p])}</b>'s turns in <b>${esc(link.name)}</b> on another phone or computer, copy this
        backup and paste it there when it asks. Keep it to yourself: it lets anyone play your turns.</p>
      <textarea class="key-backup" rows="3" readonly>${esc(backupOf(link, p, secret))}</textarea>
      <div class="row dlg-buttons"><button data-copy-key>Copy</button><button class="secondary" data-dialog-close>Close</button></div>`
    : '<p>This browser doesn\'t hold your key for this game.</p><div class="row dlg-buttons"><button class="secondary" data-dialog-close>Close</button></div>');
  const dlg = document.querySelector('dialog.bl-dialog');
  dlg?.querySelector('[data-copy-key]')?.addEventListener('click', async (ev) => {
    const ta = dlg.querySelector<HTMLTextAreaElement>('textarea')!;
    try { await navigator.clipboard.writeText(ta.value); (ev.target as HTMLButtonElement).textContent = 'Copied'; } catch { ta.select(); }
  });
}

/** This browser has no key (or the wrong one) for the player whose turn it is: paste a backup to go on. */
function restoreKeyDialog(game: Game, p: number, then: () => void, why = ''): void {
  const { link } = game;
  const dlg = openDialog(`Play ${link.players[p]}'s turn here?`, `<p>${why || `This browser isn't the one <b>${esc(link.players[p])}</b> plays this game on.`}
      Each turn starts with an event card drawn with a secret only ${esc(link.players[p])}'s own browser keeps (so nobody can
      see it coming). Open this link on that phone or computer, or paste the backup from its <b>📱 Other device</b> button here.</p>
    <textarea class="key-backup" rows="3" placeholder="BLKEY1...."></textarea><p class="error" hidden></p>
    <div class="row dlg-buttons"><button data-use-key>Use this backup</button><button class="secondary" data-dialog-close>Cancel</button></div>`);
  dlg.querySelector('[data-use-key]')!.addEventListener('click', () => {
    const text = dlg.querySelector<HTMLTextAreaElement>('textarea')!.value.trim();
    const [tag, id, who, secret] = text.split('.');
    const err = dlg.querySelector<HTMLElement>('.error')!;
    const fits = tag === 'BLKEY1' && id === link.id && Number(who) === p && /^[0-9a-f]{64}$/.test(secret ?? '') && commitmentOf(secret) === game.state.events?.keys[p];
    if (!fits) { err.hidden = false; err.textContent = `That isn't ${link.players[p]}'s backup for this game.`; return; }
    store.set(keyName(link, p), secret);
    dlg.close();
    then();
  });
}

/**
 * Start a battle turn (#176, #199, #204): draw into the player's hidden hand with their key, then give orders; the
 * player plays a card from their hand at any point before ending the turn. A held-back turn (#191) has no card.
 */
/** #248: Weary troops on the player whose turn it is, said when the turn opens (it was easy to miss). */
function wearyLine(state: GameState, who?: string): string {
  const me = state.players[state.current]?.id;
  if (!state.events?.active.some((a) => a.card === 'weary' && a.owner === me)) return '';
  const name = cardName('weary', state.era);
  // HTML for the draw dialog; plain text (escaped where it's shown) for the opening message.
  return who === undefined ? `<p><b>${esc(name)} is on you:</b> your units move 1 hex less this turn (at least 1).</p>`
    : `${name} is on ${who}: their units move 1 hex less this turn. `;
}

function startTurn(game: Game): void {
  const p = game.state.current;
  const ev = game.state.events;
  // A held-back turn (#191), or a game without events: no cards.
  if (!ev || ev.deferred.includes(p) || game.state.phase !== 'battle') return playScreen(game);
  const secret = secretFor(game.link, p);
  if (!secret) return restoreKeyDialog(game, p, () => startTurn(game));
  // A draw only while the hand isn't full (#217); otherwise the turn starts with the hand as it is.
  let drawn: EndedTurn = { ...game, events: [] };
  let code: string | undefined;
  if (mustDraw(game.state)) {
    code = codeFor(secret, game.state.turn);
    try { drawn = drawCard(game, code); } catch {
      return restoreKeyDialog(game, p, () => startTurn(game), `What this browser keeps for <b>${esc(game.link.players[p])}</b> doesn't fit this game.`);
    }
  }
  const turn: Turn = { drawn: drawn.state, code, secret };
  playScreen(game, turn);
  const hand = handOf(drawn.state, p, secret);
  const count = (drawn.events.find((e) => e.type === 'draw') as { count: number } | undefined)?.count ?? 0;
  const fresh = hand.slice(hand.length - count).map((h) => `<b>${esc(cardName(h.card, game.state.era))}</b>`);
  openDialog(count > 1 ? 'Your first event cards' : 'You drew an event card', `<p>${count > 1 ? `Your first hand: ${fresh.join(', ')}.` : `You drew ${fresh[0] ?? 'a card'}.`}
      You hold ${hand.length} cards, hidden from the other players. <b>Every turn you play one or discard one</b> (a discarded card
      brings the cheapest unit of your army, in the free town nearest your army's centre, so keep your army round a town), at any point in the turn, from the line above the map: a card played acts on all of this turn's moves and attacks, and
      you can change it until you end the turn. You keep the other ${HAND_MAX - 1}, and draw one at the start of each turn.</p>${wearyLine(drawn.state)}
    <p class="small">Nobody could see your cards coming or change them; the others see only how many you hold.</p>
    <div class="row dlg-buttons"><button data-dialog-close>Look at the map</button></div>`);
}

/** What a card does, with how long it lasts. */
function cardText(id: string): string {
  const c = EVENT_CARDS[id];
  if (!c) return '';
  return `${c.text}${c.turns === 1 ? ' This turn only.' : ''}`;
}

/** A battle turn under way (#204): the position once drawn, the code revealed, and the secret that shows the hand. */
interface Turn { drawn: GameState; code?: string; secret: string; play?: CardPlay }

/** When playing a card now would do nothing (#204, #209), a warning to show beside it. */
function cardHint(state: GameState, card: string, names: string[] = []): string {
  const playerName = (_s: GameState, i: number) => names[i] ?? state.players[i]?.id ?? 'another player';
  const p = state.current;
  const me = state.players[p].id;
  // #235: every card does something now; the hints say which way it goes.
  if (card === 'supply' && !state.units.some((u) => u.owner === me && u.strength > 0 && u.strength < state.datasheets[u.type].strength)) return 'None of your units is damaged, so your army digs in.';
  if (card === 'reinforce') return inLastPlace(state, me) ? 'You are in last place: the cheapest unit and a stronger one join.' : 'You are not in last place: the two cheapest units join.';
  if (card === 'aim') {
    // Playtest 12: Steady aim with nothing to shoot at. A unit that fires could use it if an enemy is within its move,
    // its range and the extra hex.
    const mine = state.units.filter((u) => u.owner === me && u.strength > 0 && (state.datasheets[u.type].range ?? 0) > 0);
    const foes = state.units.filter((u) => u.owner !== me && u.strength > 0);
    const could = mine.some((u) => foes.some((e) => distance(u.hex, e.hex) <= state.datasheets[u.type].move + state.datasheets[u.type].range + 1));
    if (!could) return 'Does nothing now: no enemy is near enough for your units that fire, even 1 hex further.';
  }
  if (['fresh', 'aim', 'digin', 'drums', 'charge', 'smoke', 'marksmen'].includes(card) && state.events?.active.some((a) => a.card === card && a.owner === me)) {
    // #261: two of the same card don't add up.
    return `${cardName(card, state.era)} is in force for you already: two don't add up, so this one only makes it last longer.`;
  }
  if (card === 'weary') { // #241: name the player it lands on
    const next = nextPlayerAfter(state, p);
    const already = next !== null && state.events?.active.some((a) => a.card === 'weary' && a.owner === state.players[next].id) ? ' They are weary already, and two don\'t add up.' : '';
    if (already) return `It lands on ${playerName(state, next!)}.${already}`;
    return next === null ? 'No player moves after you this battle, so it would do nothing.' : `It lands on ${state.players[next].id === me ? 'you' : playerName(state, next)}: their units move 1 hex less on their next turn.`;
  }
  if (card === 'rain' || card === 'fog') { // #241: how long, and what it replaces
    // #263: Fog is no protection: it caps the range, and enemies can still close in.
    const cover = card === 'fog' ? `No protection: enemies can still close in to ${FOG_MAX_RANGE} hexes and fire, or attack in close combat.` : '';
    const w = state.events?.active.find((a) => EVENT_CARDS[a.card]?.weather);
    if (!w) return cover; // #248: the card's own text says how long it lasts
    const whose = w.owner === me ? 'yours' : `${playerName(state, state.players.findIndex((x) => x.id === w.owner))}'s`;
    return (w.card === card ? `${cardName(card, state.era)} (${whose}) is in force already: playing it starts it again.` : `It ends ${cardName(w.card, state.era)} (${whose}), in force now${w.owner === me ? ', which you may want to keep' : ''}.`) + (cover ? ` ${cover}` : '');
  }
  if (card === 'last') {
    const order = turnOrder(state);
    const rest = order.slice(order.indexOf(p) + 1).filter((i) => state.units.some((u) => u.owner === state.players[i].id && u.strength > 0));
    // #241: where you'd end up, when someone else holds back too.
    const held = rest.filter((i) => state.events?.deferred.includes(i));
    const tail = held.length ? ` You would move after ${held.map((i) => playerName(state, i)).join(' and ')}, who held back already.` : '';
    return rest.length ? `You would give no orders now: your turn moves to the end of this round, so you move last, and you play no other card on that turn.${tail}${holdBackNote(state, names)}` : 'You move last already, so Hold back would have no effect: give orders now as usual. Keep it to take last place back if another player holds back, or discard it for a unit.';
  }
  return '';
}

/**
 * After Hold back moves a turn to the end of the round (#248): in plain words, where the player moves next round
 * (never twice in a row, #249), and that a Weary troops on them still counts on the delayed turn.
 */
function holdBackNote(state: GameState, names: string[] = []): string {
  const playerName = (i: number) => names[i] ?? state.players[i]?.id ?? 'another player';
  const p = state.current;
  const me = state.players[p].id;
  const lastRound = !!state.turnLimit && state.turn >= state.turnLimit;
  const alive = (i: number) => state.units.some((u) => u.owner === state.players[i].id && u.strength > 0);
  // #259: the new order lasts: this player moves last in every round from now on, until someone else holds back.
  const others = turnOrder(state).filter((i) => i !== p && alive(i));
  const next = lastRound || !others.length ? '' : ` From now on you move last in every round, after ${others.map(playerName).join(', ')}, until someone else holds back.`;
  const weary = state.events?.active.some((a) => a.card === 'weary' && a.owner === me) ? ` ${cardName('weary', state.era)} is on you, and it still counts on your delayed turn.` : '';
  return next + weary;
}

function playScreen(game: Game, turn?: Turn, kept?: PlayerOrders): void {
  const { link } = game;
  // With a card played (#204), orders are given on the position after it; before one is, on the position as if none
  // were (so the preview works from the start). The turn is ended from before the draw.
  let played: EndedTurn | null = null;
  if (turn?.play) played = playCard({ link, state: turn.drawn }, turn.play);
  const base = turn ? turn.drawn : game.state;
  const state = played ? played.state : asIfPlayed(base);
  const me = base.current;
  const notice = checkNotice(game, me);
  const hand = turn ? handOf(turn.drawn, me, turn.secret) : [];
  // A discard (#242) is unseen by the others, but its player knows which card went.
  const found = played?.events.find((e) => e.type === 'card') as CardEvent | undefined;
  const ev = found?.discard && turn?.play ? { ...found, card: turn.play.card, note: 'discarded, for a new unit', effect: true } : found;
  // A card changed mid-turn (#212): check the orders kept against the new position, and say which no longer stand.
  let orders = kept;
  let message: string | undefined;
  if (kept && Object.keys(kept).length) {
    const checked = validateOrders(state, playerId(me), kept);
    const changed = Object.keys(kept).filter((id) => JSON.stringify(kept[id]) !== JSON.stringify(checked.orders[id]));
    if (changed.length) {
      orders = checked.orders;
      const name = (id: string) => state.units.find((u) => u.id === id)?.name ?? id;
      message = `⚠ With ${ev ? cardName(ev.card, state.era) : 'no card'} in play, ${changed.length === 1 ? 'this order no longer stands' : 'these orders no longer stand'}, so ${changed.length === 1 ? 'it was' : 'they were'} dropped: ${changed.map(name).join(', ')}. Give ${changed.length === 1 ? 'it' : 'them'} again, or Undo to bring back every order as it was (changing the card back makes them stand again).`;
    }
    // #262: a unit the card brings lands on the hex where one of the player's moves was to end: that move would
    // stop short (and its attack go from the wrong hex). Drop those orders and say so, naming the unit.
    const landed = new Map((played?.events ?? []).filter((e): e is Extract<GameEvent, { type: 'reinforce' }> => e.type === 'reinforce' && e.owner === playerId(me)).map((e) => [e.hex, e]));
    const blocked = Object.entries(orders ?? {}).filter(([, o]) => o.path.length && landed.has(o.path[o.path.length - 1]));
    if (blocked.length) {
      orders = Object.fromEntries(Object.entries(orders!).filter(([id]) => !blocked.some(([b]) => b === id)));
      const unitName = (id: string) => state.units.find((u) => u.id === id)?.name ?? id;
      const what = blocked.map(([id, o]) => {
        const r = landed.get(o.path[o.path.length - 1])!;
        return `${unitName(id)} (${state.units.find((u) => u.id === r.unit)?.name ?? 'a new unit'} arrives on the hex its move ended on)`;
      });
      const one = blocked.length === 1;
      message = `${message ? `${message} ` : '⚠ '}The card brings a unit onto the hex where ${one ? 'a move of yours ended, so that order was' : 'moves of yours ended, so those orders were'} dropped${message ? ' as well' : ''} (${one ? 'the move' : 'each move'} would have stopped short): ${what.join('; ')}. Give ${one ? 'it a new order' : 'them new orders'}, or Undo to bring ${one ? 'it' : 'them'} back.`;
    }
  }
  mountBoard(app, {
    gameName: link.name,
    round: state.turn,
    turnLimit: state.turnLimit,
    players: boardPlayers(game),
    current: playerId(me),
    me: playerId(me),
    view: boardView(state, playerId(me)),
    mode: 'orders',
    keepView: true, // continues the turn-start screen: the map stays put (#75)
    reports: reportSections(link, turnsSince(link, me)),
    notice,
    preview: (o) => previewTurn(state, o),
    threats: threatsFor(state, playerId(me)),
    attackOptions: (unitId, hex, facing, supporters) => attackOptions(state, unitId, hex, facing, supporters),
    // The first-game coach (#144) starts on until this browser has seen a battle through to the end.
    coach: !recentGames().some((g) => g.status === 'finished'),
    ...(link.ev ? { keyBackup: () => keyBackupDialog(link, me) } : {}),
    ...(ev ? { played: ev } : {}),
    ...(base.events?.deferred.includes(me) && base.phase === 'battle' ? { heldBack: true } : {}),
    ...(turn ? {
      hand: hand.map((h) => h.card),
      handHints: hand.map((h) => cardHint(base, h.card, link.players)),
      arrivals: played?.events.filter((e) => e.type === 'reinforce'),
      ...(turn.play ? { playedIndex: turn.play.j } : {}),
      onPlayCard: (i: number | null, kept: PlayerOrders, discard?: boolean) => {
        const play = i === null ? undefined : discard ? { ...hand[i], x: 1 as const } : hand[i];
        if (play?.card === 'last' && !play.x && cardHint(base, 'last').startsWith('You would give no orders')) {
          // #239: behind the send dialog, the board without the card played before (no Reinforcements left on the map).
          if (turn.play) playScreen(game, { ...turn, play: undefined }, kept);
          return holdBack(game, turn, play, kept);
        }
        playScreen(game, { ...turn, play }, kept);
      },
    } : {}),
    ...(orders ? { initialOrders: orders } : {}),
    ...(message ? { message } : {}),
    ...(message && kept ? { droppedFrom: kept } : {}),
    onEndTurn: async (o, summaryHtml) => {
      const ended = endTurn(game, o, turn?.code, turn?.play);
      const hash = await encodeGame(ended.link);
      const t = sendText(ended.state, ended.link, ended.events);
      // #228: the next turn is this player's own (a held-back turn, then the first of the next round): nothing to
      // send but to watchers; they play on at once.
      if (!ended.state.finished && ended.state.current === me) return nextTurnDialog(ended, hash, me, summaryHtml, t);
      sendDialog('Review and send your turn', summaryHtml, hash, t, () => commitTurn(ended, hash, me), () => sentScreen(ended, hash, me, ended.events), 'Back to orders');
    },
    onConcede: async (summaryHtml) => {
      const ended = concedeTurn(game);
      const hash = await encodeGame(ended.link);
      const t = sendText(ended.state, ended.link, ended.events);
      sendDialog('Send your concession', summaryHtml, hash, t, () => commitTurn(ended, hash, me), () => sentScreen(ended, hash, me, ended.events), 'Back to orders');
    },
  });
}

/** Hold back (#191) played mid-turn (#204): the orders so far are set aside, and the link goes on to the next player. */
function holdBack(game: Game, turn: Turn, play: CardPlay, kept: PlayerOrders): void {
  void (async () => {
    const p = game.state.current;
    const ended = endTurn(game, {}, turn.code, play);
    const hash = await encodeGame(ended.link);
    const t = sendText(ended.state, ended.link, ended.events);
    const after = turnOrder(ended.state).map((i) => game.link.players[i]);
    sendDialog('Hold back: send the link on', `<p>You play <b>${esc(cardName('last', game.state.era))}</b>: ${esc(game.link.players[ended.state.current])} moves now, and your turn comes at the end of the round, without another card.
      ${Object.keys(kept).length ? 'The orders you have given are set aside: you give your orders then. ' : ''}For this round the order is ${esc(after.join(', '))}.${esc(holdBackNote(game.state, game.link.players))}</p>`,
    hash, t, () => commitTurn(ended, hash, p), () => sentScreen(ended, hash, p, ended.events), 'Back to orders');
    document.querySelector('dialog.bl-dialog')?.addEventListener('close', () => {
      if (location.hash.slice(1) !== hash) playScreen(game, { ...turn, play: undefined }, kept);
    }, { once: true });
  })();
}

/** The turn is sent (a share button was used): remember it, for the replay check and the recent-games list. */
/**
 * Ending a turn when the next one is the same player's (#228): they held back, so their turn ended the round, and
 * they move first in the next. No link to send (except to players out of the battle, who watch): play on now.
 */
function nextTurnDialog(ended: Game, hash: string, me: number, summaryHtml: string, t: Sending): void {
  const name = ended.link.players[me];
  const dlg = openDialog('Review your turn', `${summaryHtml ? `<div class="dlg-summary">${summaryHtml}</div>` : ''}
    <p><b>You move next too</b>: your turn ended round ${ended.state.turn - 1}, and you move first in round ${ended.state.turn}.
      There is no link to send yet; ${esc(name)}'s next turn starts now.</p>
    <div class="row dlg-buttons"><button data-play-next>Play your next turn now</button>
      <button class="secondary" data-dialog-close>Back to orders</button></div>
    ${t.title.includes('to watch') ? '<p class="small">Players out of the battle follow it by link: <button class="link small" data-send-watch>send them this position</button>.</p>' : ''}`);
  dlg.querySelector<HTMLButtonElement>('[data-play-next]')!.onclick = () => {
    commitTurn(ended, hash, me); // puts the link in the address bar, without a hashchange
    void route();
  };
  dlg.querySelector<HTMLButtonElement>('[data-send-watch]')?.addEventListener('click', () => {
    dlg.dataset.dropped = '1';
    dlg.close();
    sendDialog('Send the link to watch', '', hash, { ...t, pending: undefined }, () => commitTurn(ended, hash, me), () => void route(), 'Back');
  });
}

function commitTurn(ended: Game, hash: string, me: number): void {
  store.set(stateKey(ended.link.id, me), packState(ended.state));
  showInAddressBar(hash);
  remember(ended.link, hash, statusOf(ended));
}

/** After Done: the new position, with a header button to send the link again. */
function sentScreen(game: Game, hash: string, me: number, events: GameEvent[]): void {
  const { link, state } = game;
  const finished = state.finished;
  const t = sendText(state, link, events);
  mountBoard(app, {
    gameName: link.name,
    round: state.turn,
    turnLimit: state.turnLimit,
    players: boardPlayers(game),
    current: finished ? null : playerId(state.current),
    me: playerId(me),
    view: boardView(state, playerId(me)),
    mode: 'review',
    reports: [{ title: events.some((e) => e.type === 'deploy') ? 'Your deployment' : 'Your turn', events }],
    keepView: true,
    ...(link.ev ? { keyBackup: () => keyBackupDialog(link, me) } : {}),
    threats: finished ? undefined : threatsFor(state, playerId(me)),
    showResult: finished, // the turn that ended the battle: who won (#78)
    onRematch: () => rematch(game),
    notice: { kind: 'ok', html: `Turn complete. ${esc(t.text)}${link.ev && events.some((e) => e.type === 'deploy') ? ' This browser keeps what draws your event cards: to play this game on another phone or computer, press <b>📱 Other device</b> in the tools over the map (in the ⋯ menu on a phone) first.' : ''}` },
    actions: [{ id: 'send-again', label: 'Send the link again' }],
    afterRender: (root) => {
      const btn = root.querySelector<HTMLButtonElement>('[data-action-id="send-again"]');
      if (btn) btn.onclick = () => sendDialog('Send the link', '', hash, { ...t, pending: undefined }, () => {}, () => {}, 'Close');
    },
  });
}

/** Rematch (#78): the setup form, filled in with this game's settings and players. */
const REMATCH_KEY = 'battlelines:rematch';
interface Rematch { era: string; size: string; points: number; scenario: string; rounds: number; objectives: number; players: string[] }
function rematch(game: Game): void {
  const { link, state } = game;
  store.set(REMATCH_KEY, { era: state.era, size: state.size, points: state.pointLimit, scenario: state.scenario, rounds: state.turnLimit,
    objectives: state.objectives.length, players: link.players } satisfies Rematch);
  location.hash = 'new';
}

function finalScreen(game: Game): void {
  const { link, state } = game;
  mountBoard(app, {
    showResult: true,
    onRematch: () => rematch(game),
    gameName: link.name,
    round: state.turn,
    turnLimit: state.turnLimit,
    players: boardPlayers(game),
    current: null,
    me: null,
    view: boardView(state, null),
    mode: 'review',
    reports: reportSections(link, link.h),
  });
}

// ---------------------------------------------------------------- routing

/** This page's build (#227): the hash the site's build stamps on every script URL. */
const BUILD = new URL(import.meta.url).searchParams.get('v');

/**
 * Whether the site has been published again since this page loaded (#227): a tab kept open keeps running the code
 * it loaded, as a new game link changes only the part after #. Then the page reloads, once per build, to open the
 * link with the current code.
 */
async function reloadIfStale(): Promise<boolean> {
  if (!BUILD) return false;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 2500);
    const res = await fetch('build.txt', { cache: 'no-store', signal: ctl.signal });
    clearTimeout(timer);
    const live = res.ok ? (await res.text()).trim() : '';
    const key = `battlelines:reloaded:${live}`;
    if (!/^[0-9a-f]{6,}$/.test(live) || live === BUILD || sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
    location.reload();
    return true;
  } catch {
    return false;
  }
}

async function route(first = false): Promise<void> {
  // A new link replaces whatever was showing, even an open dialog from the last turn (#224), without its close action.
  document.querySelectorAll('dialog').forEach((d) => { d.dataset.dropped = '1'; if (d.open) d.close(); d.remove(); });
  if (!first && await reloadIfStale()) return;
  const hash = location.hash.slice(1);
  if (!hash) return landingScreen();
  if (hash === 'new') return setupScreen();
  try {
    gameScreen(await readGame(hash), hash);
  } catch (err) {
    page(`<section class="card"><h2>This link can't be opened</h2>
      <p>${esc(err instanceof LinkError ? err.message : 'It may be damaged or incomplete.')}</p>
      <p><a href="./">Start or reopen a game</a></p></section>`);
    if (!(err instanceof LinkError)) console.error(err);
  }
}

/**
 * When the game hits an error (#227), say so over the page rather than leave it blank or stuck: nothing is sent
 * until a link is copied, so reloading is safe, and the turn starts again from the link.
 */
function showFailure(err: unknown): void {
  if (document.getElementById('failure')) return;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  document.querySelectorAll('dialog').forEach((d) => { d.dataset.dropped = '1'; if (d.open) d.close(); d.remove(); });
  const box = document.createElement('div');
  box.id = 'failure';
  box.className = 'failure';
  box.setAttribute('role', 'alert');
  box.innerHTML = `<h2>Something went wrong</h2>
    <p>The game hit an error and stopped. Nothing has been sent: your turn is only sent when you copy, email or share
    its link. Reload the page to start this turn again from the same link.</p>
    ${msg ? `<p class="small">The error: ${esc(msg)}</p>` : ''}
    <div class="row"><button type="button" data-reload>Reload the page</button></div>`;
  box.querySelector<HTMLButtonElement>('[data-reload]')!.onclick = () => location.reload();
  document.body.append(box);
}
window.addEventListener('error', (e) => { if (e.error) showFailure(e.error); });
// A share sheet the player closed, or a clipboard the browser refused, isn't a failure of the game.
window.addEventListener('unhandledrejection', (e) => { if (!(e.reason instanceof DOMException)) showFailure(e.reason); });

window.addEventListener('hashchange', () => void route());
void route(true);
