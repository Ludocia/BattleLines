# Battle Lines — System Design

## Overview
Battle Lines is a correspondence hex wargame with no server. The site is static (GitHub Pages) and the
rules engine runs in each player's browser. The whole state of play travels in the link, compressed.
Players take turns one after another and pass the link on by email or message. There is no hidden
information: every player sees the whole battlefield.

Earlier designs are in the git history: a server-refereed version with simultaneous orders and email
(up to commit `509a6f6`), and a serverless version with PIN-locked fog of war (commit `68a50d1`). The
fog of war was dropped because it complicated play and invited players to dig into the page to peek.

## Game Lifecycle
1. **Set up:** the first player chooses the era, the battle size, the point limit, the scenario, the number
   of rounds (and of objectives, where the scenario allows), and the number of players,
   and names every player. The game shuffles the players into a random turn order and shows the link for
   the first player.
2. **Turn 0, deployment:** each player in turn order opens the link, picks one of the era's armies (each
   player a different one, so an era allows as many players as it has armies, up to 4), then
   chooses units from that army and places them in their starting zone, within the point limit (the total
   may equal the limit). Earlier players' units are visible. When the last player has deployed, round 1
   begins with the first player. Starting zones (#145) are spaced evenly round the centre of the battle,
   `0,0`, by turn order from the west going clockwise (`zoneAngle`): each is every hex within `zoneDepth`
   of the hex `zoneRadius` steps out in its direction (#259: the nearest radius at which every zone is at least
   `ONE_TURN`, 4, from every objective and every other zone; in Capture the Flags, from the other players' flags) (`hexAt` counts steps, not pixels, so every direction is
   as far). Units face the centre when placed, and can be turned from round 1.
3. **Each turn:**
   - The player opens the link. They see the battlefield and a report of every turn since they last moved,
     and press "Play <name>'s turn".
   - Their browser replays the other players' orders from the position it sent last time and checks the
     result matches the link (a warning shows only if it doesn't, #66).
   - They give orders (move paths and end-of-turn facing) and end their turn. Their units move, then attack.
     Units brought down score at once (`resolveScoring`): their point value in Annihilation, and in Hold the
     Field, Capture the Flags and Decisive Ground the lost unit's value as a share of the scorer's army (the
     points of its units on the field as the turn began, `fieldValues`), times `KILL_SCALE` (4), rounded, at least 1
     (`killPoints`, #174, #175, #270, version 35). After the attacks and morale, `resolveAdvances` moves the
     strongest adjacent attacker into each hex its target left, and pushes back a target that lost more than
     `PUSHBACK_SHARE` (¾) of its strength, away from its strongest attacker (#173); the preview's `endHex` is
     taken from before the advances, so attacks are planned from where moves end. holding objectives and flags scores at the end of each
     player's own turn, for that player (#255; once a round before, #77), in King of the Hill and Capture the
     Flags. Hold the Field (#127, #108) keeps a flag per objective in the state (`claims`, packed as `o` and
     left out while there are none): a unit ending its move on an objective plants its side's flag (#131;
     passing through doesn't); each flag scores for its army at the end of that
     army's turn (#255; at the end of every round before, #217), rising through the battle (#242, `holdFlagPoints`: 1, 2,
     then 3 in each third of the rounds, `FLAG_STAGES`).
   - The battlefield (#107, #141) is redrawn from related seeds until every objective is clear and every
     side's movement to the objectives is even (`objectiveCosts`, `unfairness`, comparing all sides, #146:
     river fords count as a stop). The search stops after `MAP_TRIES` draws or `MAP_SEARCH_MS`, keeping the
     fairest. The draw chosen travels in the link as `mt`, so opening a game rebuilds only that map.
   - Objectives (#77, #145) go at the centre when their number doesn't divide among the players, and the
     rest on a ring between the players, each in a gap as near as can be the same number of steps from the
     two zones beside it (`objectiveHexes`). Flags stand in front of each zone, toward the centre.
   - The page produces the link for the next player, with buttons to copy, email or share it.
4. **Rounds:** a round ends when every player has moved, in the turn order (`turnOrder`: the seating order,
   except that a Hold back card moves a player to the end for that round, #191; the order resets as the round
   wraps, #217). The game ends after the last round, or when only
   one army is left. A player whose units are all gone is out (an `out` event, #190) and keeps their points;
   the most points wins, but a player who conceded (`conceded`) can't.

## The Link

```
https://<site>/#Round3-Bob/<base64url(deflate(JSON))>
```

Everything is after `#`, which browsers never send to the web server, so the host never sees games.

- **Label:** every link starts with a readable label showing what it waits for: `Deploy-Cara` on turn 0,
  `Round3-Bob` in battle, or `Final` once the battle is over. Names are reduced to plain letters and digits
  (`Player2` if nothing is left). The label is only for people: the page ignores it when reading the
  link, so editing it changes nothing.

- **Contents:** link version, game id, name, era, map size, point limit, map seed, scenario, rounds,
  number of objectives (where chosen), player names in turn order,
  the changing state (phase; each player's army; each unit's type, owner, position, facing and strength;
  scores; round and whose turn it is; with random events, how many cards have been dealt (`n`, #275), the cards
  in force, each player's open hand (`h`: the cards, #199, #275), whether the player to
  move has drawn and played, and the players held back this round; the turn order `r` and the players who conceded `x`, when there are any),
  and the player-turns back to the oldest of each player's latest turn (orders, the
  card played or discarded, and what happened),
  used for reports and replay checks. The deck travels as `ev` (left out for none). A turn held back by
  Hold back has a card and no orders; the same player's orders come in a later record of the round.
- **Not in the link:** the map, datasheets and unit names. They are rebuilt from the era, map size, seed, number of players and the map draw (`mt`).
- **Size:** after three rounds, about 650 characters for 2 players on the small map, and about 1,700 for 4
  players with 44 units on the large map.

## Prescriptive Combat and Fair Play
- There are no dice. Every attack's result is fixed by a tally of modifiers, so the same position and the
  same orders always give the same result. (The seed in the link only generates the map.)
- **Random events (#176)** are the only chance, and it comes before orders, never in an attack. Each player
  holds a hand (#199), open to everyone (#275): at the start of a battle turn they draw (`drawEvent` in
  `src/shared/events.ts`: `FIRST_DRAW` cards the first time, then one: `mustDraw`) and, before
  giving any orders (#285: the page's header has only **Play event card** until one is played or discarded, and no
  unit takes orders before; there is no draw dialog, the hand says what was drawn), play one card of their choice (`playEvent`; `mustPlay`, #226: one every turn, so they choose from
  `HAND_MAX` and keep `HAND_SIZE`; #217 had made it optional, which let dead cards clog the hand). The card acts on the whole turn: the page previews
  the orders on the position after it (or, before one is chosen, `asIfPlayed`), and the player can change it
  until they end the turn, keeping their orders. Or they discard a card instead (#242): a `CardPlay` with
  `x: 1`, recorded in the link as `{ j, card, x: 1 }`; it does nothing. Hold back (#191) moves the player to the end of the turn order for that round and passes the turn
  on; their orders come at the end of the round, without another card. The deck (`DECKS`: mild by default,
  full, or none) and the cards (`CARDS`, each with a scope and a duration in the drawing player's turns) are in
  the rules' generated table. Every card does something (#188: no Calm). A card's effects go through the rules
  engine: `stats` (via `withEvents`) applies moves (Fresh orders, Weary troops), ranges (Steady aim; Fog caps
  them at `FOG_MAX_RANGE`), defence (Dig in) and morale (Rousing drums) to datasheets; `stepCost`/`stepProblem`
  take the weather (Rain: no ford, marsh +1); Supply wagons and Reinforcements (in the free towns nearest the
  player's army, `arrivalTown`, #259) act in `playEvent`. Weather is an ordinary card; a new one replaces the old.
- **The deck is shuffled from the game's seed and dealt in order (#275).** `dealOrder(deck, seed, round)` shuffles
  the deck's cards with the seeded generator (`rng.ts`); `cardDealt` gives the nth card dealt, starting a fresh
  shuffle each time the deck is dealt through. The link counts the cards dealt (`n`), and hands are open, so every
  player can see every hand and, knowing the seed, the cards to come. There are no keys: anyone can open any
  link on any device, and `verifyReplay` re-deals every draw. (Version 26 to 35 had hidden hands drawn with a
  key each player's browser held, #204; #275 took them out, as moving between devices disrupted play.)
- While a player plans, the page runs their orders through the rules engine and shows exactly what ending
  the turn would do: each attack and each morale check as a tally sheet listing every modifier, the units
  destroyed or disbanded, units that
  would stop early on contact, and points scored. The attacks are drawn on the map with their hits.
- Each link carries the orders of the last round. When it's your turn again, your browser replays them from
  the position you sent and checks they produce what you received. An altered position shows a warning.
- Reopening a link to try different orders gains nothing: the page already shows every outcome before
  the turn is ended.

## The Hex Map
- Pointy-top hexes in offset rows. The page shows no hex coordinates (#42); internally hexes are "col,row" keys,
  which may be negative.
- **The battlefield has no edges (#145).** A game's map is a `WorldMap`: the seed, the era's terrain clusters
  and the setup's overrides (zone and objective hexes made passable, objectives on clear ground). Any hex's
  terrain, height, roads and rivers are worked out from those alone (`src/shared/world.ts`), cell by cell
  (8×7 hexes), each cell's features from a generator seeded by the game's seed and the cell, so hexes can be
  asked for in any order and always come out the same; results are cached per map. The rules engine and the
  page use the accessors in `terrain.ts` (`terrainAt`, `elevationAt`, `hasRoad`, `hasRiver`, `onMap`,
  `neighboursOn`, `featuresIn`), which also read a finite `GridMap`, kept for the tests. The page draws the
  hexes round everything of interest (units, zones, objectives) with a margin, growing the drawn area as
  units spread out.
- Terrain affects movement, line of sight and cover; the values are in [rules.md](rules.md) (generated from
  `TERRAIN` in `src/shared/terrain.ts`). Where map generation puts each kind of terrain:

  | Terrain | Where it appears |
  |---|---|
  | Open | everywhere else |
  | Light forest | forest clusters |
  | Dense forest | the heart of a forest (a forest hex surrounded by forest) |
  | Hills | clusters, one level above their surroundings |
  | Ruins | both eras |
  | Village | Napoleonic era |
  | Marsh | grows beside rivers |
  | Lake | small clusters |

- **Roads, rivers and bridges are lines**, not terrain (their effects on movement and combat are in rules.md):
  - **Roads** join hex centres, from each town (a village, or ruins in an era without villages) to its
    nearest town and, when it isn't much further, its second nearest, within 14 hexes (#145). A road never
    moves away from where it's going, so it can't loop back on itself, and it keeps straight on unless a
    turn gets it there sooner, so turns are few. It never turns sharply (#57): it never leaves a hex through
    a face next to the one it came in by (roads meet at any angle in a town or at a junction). It keeps out
    of lakes, and a road that can't reach its town fairly directly is left out.
  - **Rivers** run along hex edges (#59, #145). The lie of the land comes first: ground rises gently round
    scattered peaks, and a hill is a level above its ground. About one cell in three has a spring, the highest
    of a few of its hexes if that is a level or more up; its river starts along a side of the spring's hex and
    is traced, best first, toward the nearest lake within 14 hexes, wandering a little. A stretch of river
    lies at the height of its lower bank, and going downstream that never rises. A river ends where it
    meets the lake, never running along the shore (#60); one that can't reach a lake isn't drawn.
  - **Bridges** are where a road crosses a river.
  - A `GridMap` stores both as pairs of adjacent hexes (`roads`, `rivers`); a pair in both lists is a bridge.

- Event cards (#273, #275, version 35): dealt in order from a deck shuffled from the seed, so a card dealt
  leaves the deck until it is dealt through and shuffled again.
- Every unit faces one of the six hexsides. A unit that moves with no ordered facing faces the way it moved,
  or, where an enemy could attack it (`threatsTo`), the facing that keeps the hardest single blow, then all of
  them together (`threatHits`), lowest (`autoFacing`, #268, version 34); ties keep the way it moved, then face
  the strongest of those enemies. A unit advancing after combat turns the same way. The board reads the end
  facing from the preview.
- Objectives stand on clear ground (#107): the map is redrawn from related seeds, in a fixed order, until no
  objective has a cliff on its edges and each has two sides a unit can come in by without fording; an
  objective's hex is made open ground (an override) unless it is open, a hill or a village, and dense forest
  beside it thins to light. A link rebuilds the same map.
- Every hex has an elevation (0 and up), generated with the map from its seed, so it isn't carried in links.
  Hills sit one level above the ground around them. A hex's colour shows its height on a graded scale, from
  green low ground through yellow and tan to brown high ground (lakes stay blue), and an icon in the hex
  shows its terrain (#53, `src/client/terrain-art.ts`); open ground has no icon. Edges with a drop of 2 or
  more are drawn as cliffs. Icons are hidden when zoomed far out; a unit's info box gives its exact height.
- The map scrolls and zooms. It opens fitted to the screen, unless hexes would get too small to tap (80% on
  touch screens, 65% with a mouse), centred on the forces of the player whose turn it is, or their starting
  zone while deploying (#75). A **focus** picker in the map tools (#145) frames any player's units (their zone
  while they deploy), the objectives or the whole battle (its entry is **Fit map**, #281: the separate Fit map, + and − buttons
  are gone); the choice is remembered for the game, choosing an entry frames it (the list is cleared as it opens,
  so choosing the same entry again frames it again), and the view glides there over about 0.6 s (at once with reduced motion). The focus is framed
  within the part of the map box that's on screen (#163). Each player's view (zoom and centre, in map units from
  hex 0,0) is kept by the browser per game (`battlelines:view:<game>|<player>`), so their next turn opens where they left it (#170; the turn-start page before it has no map, #282). Screens that continue one another (pressing Play, ending a turn) keep the zoom and
  the part of the map in view, so the map doesn't move under the player's finger. On narrow screens the info box
  spans the map at the top or bottom, away from the hex it describes, and while units are being placed a message
  over the map says which. Hovering over a unit (a long press, or tapping an enemy, on a touch screen, #43) shows an info box with its
  details and what will happen to it this turn. Orders are given on the map alone (#39): click your unit,
  then a highlighted hex to move it (planned from where it started the turn, so clicking again re-plans
  the move), drag sideways on its new position to turn it, and click a marked enemy to attack (moving or
  turning the unit clears its attack order). Orders are never dropped silently (#74): a click that can't be
  carried out keeps the selection and a warning in the header says why (#279: no box over the map; a message
  that only confirms an order is not shown), and every change can be undone
  (Undo keeps the orders as they were before each change; Clear all empties them). A unit ordered to move is
  drawn, and clicked, where it will end (`shownHex`, from the preview's `endHex`), with a phantom where it starts
  (#117); so a click on one of the player's units always selects it, and the hex it is leaving is empty and can
  be clicked to move another unit in, so a column can still follow its leader (#23). (This replaces #103's
  one-click rule.) There are
  no unit tables or orders boxes, to keep the screen clear (#34). Selecting a unit doesn't open its info
  box; it shows when the mouse is over the unit's starting hex (#41).
- The threat overlay (#104) is exact, not an estimate: `threatsTo` in the engine takes the state after the
  player's orders (`resolvePlayerTurn`), finds every hex each enemy can reach next turn with `moveReach` (the
  same moves `resolvePlayerTurn` allows, which a property test checks), and marks the hexes it could then attack
  in close combat or, unless pinned, fire into in range and line of sight. `threatHits` gives the most hits a
  threat could do to a unit standing in a hex, from the best of the hexes it can strike from, using the same
  tally as combat. `threatTogether` (#114) adds the threats up, each with support from the others, an upper
  bound (two attackers may need the same hex). The **⚠ Threats** button turns the shading on; the board caches it
  by the orders. Three levels (#116): shaded, then a dashed and a solid red border inside the hex.
- Where a unit could attack from (#113) is worked out in the board, not the engine: for every hex the unit can
  end its move on (`reachable`), and its own, the board asks `attackOptions` with the facing the move leaves it
  in and with each facing toward an enemy in range (turning is free). The best attack on each enemy is the most
  hits, then the shortest move, then no turn; clicking an enemy reachable only that way orders the move, the
  turn and the attack as one Undo step. Cached per unit and orders.
- Undo (#118) keeps the orders before each change; consecutive re-plans of one unit's move share a step, and
  undoing names what changed by comparing the two sets of orders. Redo (#229) keeps what each Undo took back
  until the next change; a card played or changed mid-turn hands the Undo steps to the board that follows. Objectives are named by where they lie on the
  map ("the west objective", #119), for the End turn box, the reports and the info boxes.
- Order feedback after playtest 4: a moving unit's info box describes where it will end (#132); clicking an
  enemy reachable only by moving picks, among the hexes giving the most hits or one fewer, the one the fewest
  enemies could strike next turn (#133, from the same `threatsTo` as the overlay); a move or turn keeps the
  attack order if the target is still in reach and says so (#134); a unit that can't attack anyone says why
  (#135); and every move order reports the threats where the unit will stand, with `threatTogether` (#136).
- After playtest 6: a unit already ordered to move attacks from where it is going when that does as well, or
  nearly, and the pick never trades down to an attack that does nothing (#161); moving it elsewhere is said
  plainly. Cancelling an attack that came with its own move restores the orders before that click
  (`attackMoves`, #162). A placement or enemy tap that can't be carried out says why (`cantAttackWhy`, #165).
  Threat totals say they include support, and say whether one enemy alone, some of them, or only all of them
  together could destroy the unit (`destroyWhen`, #168, #169); morale lines show their modifiers (#168). In the
  final round `previewTurn` also gives `finalIfIdle`, the final score if the players still to move give no
  orders (#172).
- After playtest 7: a tap zooms in on any small screen below the tappable zoom, not only a touch one (#178).
  Reasons name the real cause: Fog (`fogged`), a river limiting a unit with or without orders, and movement cost
  before "blocked" (`unreachableWhy`, #180). Nothing moves under the next click: the Place
  buttons carry the placed count (the deploy table they were once in is gone, #287), the phone place hint keeps two lines, and an event game always has its one-line
  events banner (#181). A tapped hex partly off the edge is panned into view, and messages stay 8 s on a phone
  (#182). A move that leaves an enemy's front warns of the free attacks as it is ordered (`disengageNote`, from
  the preview), and picking up an engaged unit says so (#183). With a unit selected, an enemy's box shows that
  unit's attack on it; threat lines note they can't foresee the enemy's event card; a drag-turn confirms the
  facing, and the End turn box lists facing changes (#184). While deploying, the other zones are drawn faintly, a
  unit placed across a river from its zone's middle is warned about (`acrossRiver`), and from 140% each hex shows
  its height (#185). Event wording is plainer, and the backup button reads "Other device" (#186). The Threats
  overlay outlines hexes instead of filling them (#187).
- Threats are worked out on demand (`threatData`, cached per set of orders), so the hex box (#151), the move
  messages (#136) and the danger dots on move hexes (#153) have them whether or not the overlay is on. The
  combined figure (#152) gives each attacker a hex of its own, by a small search for the best assignment.
- The first-game coach (#144) lives in the board: after a move or attack order it checks four common
  mistakes (left next to an enemy without attacking, ganged up on by threats that together destroy it, a
  front attack with a flank or rear hex in reach, a lone attack a friend could support) and adds one tip,
  each at most once a turn. It starts on until the browser remembers a finished game; the Coach button's
  choice is kept in localStorage (`battlelines:coach`).
- On a touch or narrow screen (#120), framing a player's units or the objectives never goes below the opening
  zoom's tappable size: it fits the map's height and scrolls sideways. Fit map (#281) shows the whole battle at
  any size, and below the tappable size a tap zooms in around the point instead of acting.
- Publishing (#227): the build stamps every script URL and the stylesheet with a hash of their contents
  (`?v=…`, also on each relative import), and writes it to `build.txt`. A tab kept open runs the code it loaded,
  as a new game link changes only the part after `#`; so before opening a link the page fetches `build.txt`,
  and if the site has been published since, reloads once (a session flag stops a loop). An error the page
  didn't expect shows a box saying nothing has been sent and offering a reload, rather than a blank page.
- The map box (#220) pans with a finger or the wheel; at its top or bottom, the same swipe goes on to scroll the
  page (`overscroll-behavior-y: auto`), so a swipe never does nothing, while sideways it stays in the map.
- Playtest 12: the map box fits the window, and a message over the map that would sit below the window is lifted
  into view. A card change that drops orders is itself an Undo step; copying the link from the box records the turn
  as the share buttons do (else the next replay check starts from the turn before). A tap on a target already
  attacked asks before cancelling. Threats count one move per enemy, so the at-risk list says when a held-back
  enemy moves twice before the viewer's next turn.
- #235 (version 29): every card does something (Weary troops lands on the next player, Steady aim adds fire,
  Rousing drums +2, Supply wagons mends every damaged unit or digs in, Reinforcements always bring a unit). Hold back by the
  last player led off the next round until version 31 (#249), which dropped `events.lead`. Units are priced by strength
  across armies (+1 fire is +5 points). `UnitOrder.hold` keeps an attacker out of the advance (`resolveAdvances`).
  Threat warnings give a range, the strongest enemy alone to all together (`hitRange`), and mark a unit red only
  when one enemy alone could destroy it.
- Starting zones (#236): the map search also counts each zone's boxed-in hexes (`boxedIn`: no way out of the zone
  without a ford or a cliff) and its ford-bound hexes (`fordBound`: the way to the nearest objective must ford,
  worked out backwards from the objectives) against a draw. Existing links rebuild the same draw (`mt`), so games
  in progress keep their maps. Deployment marks those hexes ≋.
- #237: the Threats button cycles all, each enemy player, off (`threatsFrom`); the Key listed every army's units (gone with the Key button, #286);
  the threats data carries the viewer's isolated units (`isolated`, from `moraleTally` on the position after the
  orders), ringed on the map; a player moving again at once sees their own last turn in the intro.
- No two turns in a row (#249, version 31): Hold back moves a player's turn to the end of the round; played by the
  player who moves last already, it has no effect. When a round ends, `nextRoundOrder` gives the next round the
  seating order, but if the player who ended the round would lead the next, they swap with the next player. (The
  review's **Play your next turn now**, from #228, stays as a guard for a turn that is the same player's again.)
- Cards bring units back (#249, version 31): a discard calls `reinforceAtZone`, putting the army's cheapest unit
  on the free hex of the player's starting zone nearest its middle; Reinforcements brings two (`reinforce`): the
  cheapest, and if the player is last in points one of up to `REINFORCE_LAST_POINTS` instead of a second cheap
  one. Nobody is knocked out: only a concession takes a player out of the battle (`inBattle`, `inPlay`), and a
  player with no units still draws, plays and discards cards. In a battle with no event cards, `finishTurn`
  gives a player with no units the discard's unit (`reinforceAtZone`) as their turn starts (#268, version 34).
- Holding scores at the end of each player's own turn (#255, version 31): `scoreHolding` runs for the active
  player in `resolvePlayerTurn`, in King of the Hill, Capture the Flags and Hold the Field. Fire falls off only
  beyond `FIRE_FULL_RANGE` (3) hexes, −1 a hex.
- The lead's answers on #259 (version 32): arrivals (a discard, Reinforcements) go to the free town nearest the
  player's army and not next to an enemy (`arrivalTown`: villages, or ruins on maps without them, within
  `TOWN_SEARCH` hexes; the starting zone if none). Hold back changes the order for good: `nextRoundOrder` keeps
  `state.order` until another player holds back, so the last player may keep the card to take last place back.
  A strong defence (defence with cover of `STRONG_DEFENCE` or more) doubles flank, rear and support
  (`STRONG_DEFENCE_FACTOR`) in `combatTally`. Starting zones are placed by `zoneRadius`: the smallest ring on
  which every zone hex is at least `ONE_TURN` (4) hexes from the objectives (in Capture the Flags, the other
  players' flags) and from every other zone, so armies meet within a turn or two.
- The lead's answers on #261 (version 33): the main body is the army's centre weighted by unit points
  (`armyCentre` in events.ts, `mainBody` in engine.ts, `weightedCentre` in hex.ts: the hex nearest the
  points-weighted average position; it need not hold a unit), and isolation is measured from it. The board marks
  it with a cross. Arrivals go to the unoccupied town nearest that centre (`arrivalTown`, within `TOWN_SEARCH`
  = 24), so a player who wants reinforcements keeps the army round a town. Two of the same card in force count
  once (`withEvents`); the second only keeps the effect in force longer. The full deck holds one Fog, not two.
  The battlefield's size comes from the starting distance (`ONE_TURN`) and the number of players: objectives stand
  on the nearest ring where each is a turn from the others (`objectiveRing`), and the zones a turn beyond them, so
  the map size is now a battle size, setting only the default rounds (Large: 15) and objectives.
- The site root is a landing page (#68): what the game is, how a game goes, and the games this browser
  remembers. It is plain HTML in `public/index.html`, so it shows before the script loads and link previews
  and search engines can read it; `main.ts` keeps a copy to show again whenever there is no game link. The
  setup form is at `#new` and the Feedback page at `#feedback` (#292); any other `#…` is a game link, so game links
  are unchanged. The Feedback page builds an `issues/new?title=…&body=…` link: GitHub fills in a
  new issue's title and text from a link, but not an issue form's fields (#293). The text has headed sections and
  ends with "Sent from the Battle Lines Feedback page", by which the workflow `feedback-label.yml` adds the
  `feedback` label (a link can set labels only for people with write access). The player posts it on GitHub, so the
  site keeps no server and no keys. Within the site, the header's **Feedback** opens the same form in a dialog
  over the page (#294), so a turn under way keeps its orders; a capturing click handler takes the click before the
  board's leave-the-turn check. The `#feedback` page stays for the Rules page's link. The game link offered is the
  one open, or on the page the last one opened in the tab; past 8,000 characters the link is left out.
- How to win is on the game screen (#76): the scenario's name in the game bar opens it, and the turn-start page
  repeats it. The board view carries who holds each objective and which are contested (`objectiveHolders`,
  `objectiveContested`, from the engine's `holderOf`), and the map rings each objective in its holder's colour,
  or red dashes when contested. Unit stats are written out in words, with a one-line role worked out from the
  datasheet (no ranged fire: fast cavalry; rally: elite; strength 6+: heavy hitter; climbs 2: skirmishers;
  and so on), so no new data is needed.
- The end of the battle (#78): a "Final round!" notice when the last round begins; the last End turn box names
  the winner and the final score (the board's scores plus the preview's score events); and a finished game
  opens a result box (winner and reason, then each player's points, units left and losses: the board view's
  `losses`, counted from the units at strength 0, which stay in the game state). **Rematch** saves the game's
  settings and players in the browser (`battlelines:rematch`) and opens the setup form at `#new`, which fills
  itself in from them once.
- After playtest 2 (#87): every attack's tally is also given in a line ("attack 6 (strength 4, flank +1,
  support +1) vs defence 3 (defence 3)") in reports, the End turn box and order messages (#93); joining an
  attack says it adds support to the others (#94); moves are confirmed over the map, and a detour says why
  (#95, #97); every hex has an info box, with a one-line summary first (#96, #97); a tap that gives an order
  doesn't open a terrain box (#97); a click off the map, or Escape, puts the selected unit down (#98); Ctrl + wheel
  (or a trackpad pinch) zooms a step about the selected unit (#100; the + and − buttons gave way to it in #281); while deploying, the army's units are buttons above the map (#101).
- The header stays at the top of the screen and carries each screen's main buttons (#40). A screen marks
  its main buttons with `data-major`; `main.ts` shows a copy of each in the header, and pressing a copy
  presses the original, so the screens keep their own logic. It stays pinned on phones too (#278). The board puts
  its `#banner` (the notices and the events line with the cards button) in the header's `#header-notices` row,
  capped in height so a long notice scrolls there. `main.ts` clears that row whenever another screen replaces
  the board.

## Turn Resolution
The rules of play, with every number, are in [rules.md](rules.md), published as the
[Rules page](https://ludocia.github.io/BattleLines/rules.html) and kept in step with the code per DV-02. The
engine (`resolvePlayerTurn` in `src/shared/engine.ts`) resolves the active player's turn in the order the
rules give: movement, facing, combat (close combat and fire land together), morale, scoring. How it does so:

- No side panels (#44): choosing an army is a page of its own (#271), and once one is chosen the army's name, the
  points and the placing hint sit in the Place bar above a full-width map (#291). The game, round, scenario and
  scores are in a bar above the map; reports open in a dialog (the **Report** button). Opening a link at the start of a
  turn shows a page of its own, not a dialog over the map (#282): whose turn it is, how to win, a tip in the first
  rounds, what has happened since the player last moved, the cards in force and every hand; the header holds only
  **Play {name}'s turn** (or **Deploy {name}'s army**), and the map comes with the turn. **End turn** and **Finish deployment** open a full page in place of the board (#283),
  with the turn's preview and a clear choice: send the link on, or go back (the only button in the header) to
  change the orders, which the board, kept underneath, still holds: nothing is saved (replay-check state, address bar, recent games) until a share button is
  used, so going back simply returns to giving orders.
- **Email cards and previews** (#45, #50). Mail programs such as Gmail show only pictures that are on the web,
  and the site can host fixed pictures but not one per turn (that would need a server). So the end-turn
  dialog offers a card: one of the generic graphics in `public/cards/` (battle scenes with a call to action;
  turn, deployment and final ones), picked at random, with the sender's editable message. Copy card writes
  HTML (the hosted graphic inside the game link, then the message) and plain text (message and link). The
  game-specific picture of the turn (#46, #47, #49) was removed. Link previews in chat apps use fixed Open
  Graph tags and `og-image.jpg`: previews can't see the game after the `#`.
- **Movement** is simulated in impulses: every moving unit takes one step per impulse, so contact and
  crowding are decided by who gets where first, not by the order of the orders. Step costs and the river
  rule come from `stepCost` and `stepProblem` in `src/shared/terrain.ts`, which the page also uses to
  highlight moves, so the map only offers hexes the engine will accept. Before each step, enemies whose
  front hexes the unit is leaving make their free attacks (`engagedBy`); after it, a unit that has
  entered an enemy's front hexes stops. The page's move highlights don't route through such hexes.
- **Combat**: every attack is worked out against the board after movement, then all hits are applied.
- **Morale**: every check is made against the board after the attacks, then units that fail are removed.
- **Preview**: the page runs `resolvePlayerTurn` on the planned orders, so the preview is exactly what
  ending the turn will do.

## Versioning
The rules, maps and datasheets are built into the code. Every link records its format version
(`LINK_VERSION`). Before changing rules in a way that would change the outcome of games in progress, the
current version of the site should be kept available (for example under `/v2/`) so running games can finish.

## Open Questions
- **Selling unit cards:** anything on a static site can be read by anyone, so paid datasheets can't be locked.
  Options include an honour system, selling printed or premium era and army packs, or a small licence check later.
- **Rules:** what turning costs, what front/flank/rear do in combat, and whether facing limits sight or fire
  (see [Ludocia/BattleLines#4](https://github.com/Ludocia/BattleLines/issues/4)).
- **Recovering lost links:** the browser remembers the games it played (for the replay check), but no longer lists them (#284).
- **Player-chosen deployment** and **in-game messages:** both fit in the link if wanted.
