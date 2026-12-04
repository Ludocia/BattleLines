// The tables in rules.md that come straight from the game's data: terrain, map sizes and every era's
// units. `npm run rules` rewrites them in rules.md; a test fails if rules.md is out of date (DV-02).
import { TERRAIN } from '../shared/terrain.js';
import { ERAS, MAP_SIZES, POINT_LIMITS, SCENARIOS, ROUND_OPTIONS, OBJECTIVE_OPTIONS } from '../shared/setup.js';
import { LINK_VERSION } from '../shared/link.js';
import { CARDS, DECKS } from '../shared/events.js';
import type { TerrainType } from '../shared/types.js';

const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
const table = (head: string[], rows: (string | number)[][]) =>
  [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');

function terrainTable(): string {
  return table(['Terrain', 'Move cost', 'Cover', 'Blocks sight'],
    (Object.keys(TERRAIN) as TerrainType[]).map((id) => {
      const t = TERRAIN[id];
      return [t.name, t.impassable ? 'impassable' : t.cost, t.impassable ? '–' : t.defense ? `+${t.defense}` : 0,
        t.blocksSight ? 'yes' : 'no'];
    }));
}

function sizesTable(): string {
  return table(['Map size', 'Objectives spread up to', 'Rounds (default)', 'Objectives (default)', 'Starting zone'],
    Object.values(MAP_SIZES).map((s) => [s.name, `${Math.max(2, Math.round(s.radius * 0.45))} hexes from the centre`, s.turnLimit, s.objectives, `every hex within ${s.zoneDepth} of its middle`]))
    + `\n\nPoint limits: ${POINT_LIMITS.join(', ')}. Rounds: ${ROUND_OPTIONS.join(', ')}${Object.values(MAP_SIZES).filter((s) => s.minRounds).map((s) => ` (at least ${s.minRounds} on a ${s.name} map)`).join('')}. Objectives, where the scenario lets you choose: ${OBJECTIVE_OPTIONS.join(', ')}.`;
}

function unitsTables(): string {
  const out: string[] = [];
  for (const era of Object.values(ERAS)) {
    out.push(`### ${era.name}`, '', era.description, '');
    for (const army of era.armies) {
      out.push(`**${army.name}.** ${army.description}`, '');
      out.push(table(['Unit', 'Points', 'Move', 'Climb', 'Strength', 'Defence', 'Fire', 'Range', 'Morale', 'Rally'],
        Object.values(army.units).map((u) => [u.name, u.points, u.move, u.climb, u.strength, u.defence,
          u.range ? u.fire : '–', u.range || '–', u.morale, u.rally || '–'])), '');
    }
  }
  return out.join('\n').trimEnd();
}

function eventsTable(): string {
  const count = (deck: keyof typeof DECKS, id: string) => DECKS[deck][id] ?? 0;
  const total = (deck: keyof typeof DECKS) => Object.values(DECKS[deck]).reduce((n, k) => n + k, 0);
  return table(['Card', 'Mild deck', 'Full deck', 'Touches', 'Lasts', 'What it does'],
    Object.values(CARDS).map((c) => [`**${c.name}**${c.names ? ` (${Object.entries(c.names).map(([era, n]) => `${n} in the ${ERAS[era]?.name ?? era}`).join(', ')})` : ''}`,
      `${count('mild', c.id)} of ${total('mild')}`, `${count('full', c.id)} of ${total('full')}`,
      // #239: Weary troops lands on the next player, for their next turn.
      c.id === 'weary' ? "the next player's army" : c.scope === 'none' ? 'the turn order' : c.scope === 'army' ? 'your army' : 'the battlefield',
      c.id === 'weary' ? 'their next turn' : c.turns === 0 ? (c.scope === 'none' ? 'this round' : 'instant') : c.turns === 1 ? 'this turn' : `${c.turns} of your turns`, c.text]));
}

function scenariosTable(): string {
  return table(['Scenario', 'How to win'], Object.values(SCENARIOS).map((sc) => [`**${sc.name}**`, sc.description]));
}

/** Every generated section of rules.md, by the name in its markers. */
export function generatedSections(): Record<string, string> {
  return {
    version: `These rules are version **${LINK_VERSION}**, the same as the game's link version: a link from another version won't open. If one doesn't, reload the page first, in case your browser kept an older copy of the game; if it still won't, the game was started under earlier rules; start a new one, as the rules are still being playtested and change often.`,
    terrain: terrainTable(),
    sizes: sizesTable(),
    scenarios: scenariosTable(),
    events: eventsTable(),
    units: unitsTables(),
  };
}

// The content between the markers is empty or ends with a newline; the lazy match stops at the first end marker.
const MARKER = /<!-- generated:(\w+) -->\n[\s\S]*?<!-- \/generated -->/g;

/** rules.md with every generated section brought up to date. */
export function updateRules(markdown: string): string {
  const sections = generatedSections();
  return markdown.replace(MARKER, (whole, name: string) =>
    name in sections ? `<!-- generated:${name} -->\n${sections[name]}\n<!-- /generated -->` : whole);
}

/** The names of the generated sections present in rules.md. */
export const sectionsIn = (markdown: string) => [...markdown.matchAll(MARKER)].map((m) => m[1]);
