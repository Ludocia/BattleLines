# Battle Lines: the rules

Battle Lines is a correspondence wargame for two to four players on a hex battlefield with no edges.
Players take turns one after another and pass the game on as a link. Everyone sees the whole
battlefield, and there are no dice: the page shows exactly what your orders will do before you end your
turn. These rules describe the game as it plays on the [live site](https://ludocia.github.io/BattleLines/).

<!-- generated:version -->
These rules are version **35**, the same as the game's link version: a link from another version won't open. If one doesn't, reload the page first, in case your browser kept an older copy of the game; if it still won't, the game was started under earlier rules; start a new one, as the rules are still being playtested and change often.
<!-- /generated -->

The numbers in these rules are placeholders while the game is being playtested, and will change.

## Your first game in two minutes

1. **Open the link** you were sent, read what has happened since your last turn, and press **Play**.
2. **Play or discard a card.** You hold up to three event cards; every turn you play one (it acts on the
   whole turn) or discard one (a new unit, the cheapest of your army, arrives in the free town nearest the centre of
   your army, so keep your army round a town if you want new units close by).
3. **Move.** Click one of your units, then a hex it can reach. Turn it with ⟲ ⟳ so it faces the enemy.
4. **Attack.** With a unit selected, click an enemy: the page moves your unit to a good hex for it (ringed on
   the map) and says how many hits it will do. Hits from the side or behind do more. Keep your units
   near each other: one that strays from the main body (the centre of your army, weighted by points, marked
   with a cross) breaks more easily.
5. **Hold objectives.** End a move on an objective (a circle on the map) to plant your flag. Flags score
   points every round, and more late in the battle.
6. **End the turn.** The review shows exactly what will happen, starting with the units in danger. Press
   **Copy link** and send it to the next player.

The seven ideas below win most battles; the numbered sections are the full rules, to look things up in.

## How to fight

New to wargames? These seven ideas win most battles. The rest of the rules give the details.

- **Facing, flanks and the rear.** Every unit faces one hexside, shown by the point on its counter. Hit
  it from the side (its **flank**) for +1, or from behind (its **rear**) for +2. Turning is free, so
  face your units toward the enemy at the end of each move (section 5).
- **Gang up.** Each of your other units attacking the same enemy in the same turn adds +1, up to +2
  (**support**). Two units attacking together often destroy what one alone can't scratch.
- **Beat the defence by a lot.** An attack does half the margin of its attack over the defence, rounded up:
  attack 6 against defence 2 is 4, so 2 hits. Close combat always does at least 1 hit; fire that doesn't
  beat the defence does none (sections 6 and 7). The page works it out for you before you order it.
- **Ground is armour.** Woods, villages and ruins add their **cover** to a defender, and higher ground
  adds up to +2 to an attacker. Attacking across a river costs −2, so cross by a bridge or fire instead
  (sections 6 and 7).
- **Don't stop next to an enemy you haven't hurt.** Only the player whose turn it is attacks, so a unit
  left next to a fresh enemy will be attacked first. Move in to attack, or stay out of reach. Turn on
  **⚠ Threats** to see where the enemy can strike next turn, and how hard.
- **Read the marks.** Select a unit: red marks are enemies its attack beats, grey ones enemies it would
  only scratch for the minimum 1 hit in close combat, or not hurt at all with fire (picking one says why). A dotted mark is an enemy it could attack after moving, and a crosshair marks
  each hex it could attack from. Nothing is final until you end your turn: the page shows exactly what
  will happen first.
- **Points come from objectives.** In most scenarios you score from objectives, not by destroying units
  (section 9). In Hold the Field, end a unit's move on an objective to plant your flag; each flag scores
  at the end of each of your turns while it stands, and more as the battle goes on, so plant early and hold on to the end.

## 1. Setting up

1. One player opens the site and chooses the **era**, the **battle size**, the **point limit**, the
   **scenario** (section 9), the number of **rounds**, the number of **objectives** where the scenario
   lets you choose, and the number of players (two to four, and no more than the era has armies), and
   names every player.
2. The game draws a battlefield for the era, places the scenario's **objectives**, and puts the players
   in a random **turn order**. The order is the same for deployment and for every round of the battle.
3. **The battlefield has no edges.** Its terrain goes on in every direction, drawn from the game's seed, so
   units can manoeuvre as far as they like; the objectives and the round limit are what bring the armies
   together. The battle is fought round a **centre**, where the objectives are.
4. Each player has a **starting zone**, round a point the same number of hexes from the centre for every
   player. The zones are placed **one turn's march (4 hexes) from the nearest objective**, or, where that is
   nearer, 4 hexes from another player's zone, so the armies meet early in every battle. The objectives stand as
   near the centre as they can with each one turn's march from the others. So the **starting distance and the
   number of players** (and of objectives) set how big the battlefield is; the battle size sets only the
   rounds and objectives it starts with. The players are spaced evenly round the centre in turn
   order, the first in the west and the rest going round clockwise: with two players, west and east; with
   three, a third of the way round from each other; with four, west, north, east and south.

<!-- generated:sizes -->
| Battle size | Rounds (default) | Objectives (default) | Starting zone |
| --- | --- | --- | --- |
| Small | 10 | 3 | every hex within 3 of its middle |
| Medium | 12 | 5 | every hex within 3 of its middle |
| Large | 15 | 5 | every hex within 3 of its middle |

Point limits: 100, 150, 200, 250, 300. Rounds: 6, 8, 10, 12, 15 (at least 8 in a Small battle). Objectives, where the scenario lets you choose: 1, 3, 5.
<!-- /generated -->

## 2. Deployment (turn 0)

1. In turn order, each player picks one of the era's **armies**. No two players may pick the same army.
2. The player then chooses units from that army and places each one on an empty hex of their starting
   zone. Units can't be placed in a lake.
3. The army may cost up to the point limit, and no more. Any mix of the army's units is allowed, and a
   unit type may be taken more than once. At least one unit must be placed.
4. Placed units face the centre of the battle. They can be turned once the battle begins.
5. Instead of choosing units, a player who has picked their army may press **Deploy army for me**: the
   game draws a random mix of the army's units within the point limit, cheaper units far more often
   than expensive ones, and places them in the starting zone, front hexes first. Each press draws a new
   deployment, which the player can still change before finishing.
6. The player passes the link to the next player, who sees where earlier players deployed. The battle
   begins once every player has deployed.

## 3. The turn

The battle is fought in **rounds**. In each round every player with units left takes one turn, in turn
order: the order players were seated in when the game was set up, except that a **Hold back** card moves a player
to the end of the order, from then on, until another player holds back (section 10). If the game has random events, your turn starts with a draw, and you
play one card at any point in the turn (section 10). You give
orders to your units, and end the turn. Ending the turn
resolves it in this order:

1. **Movement**: your units move along their ordered paths (section 4). Units leaving an enemy's front
   hexes take its free attacks as they go (section 4, "Engaging and disengaging").
2. **Facing**: units turn to their ordered facing (section 5).
3. **Combat**: each of your units that you ordered to attack attacks its target, if it can reach it
   (sections 6 and 7).
4. **Morale**: badly damaged units check their morale (section 8).
5. **Advancing and falling back**: your attackers take ground from the enemies they beat (section 8,
   "After the attacks").
6. **Scoring**: you score for the enemy units you brought down (section 9). In **Hold the
   Field**, a unit that ends its move on an objective plants your flag there; each flag scores at the end
   of every round, more late in the battle. In **King of the Hill** and **Capture the Flags**,
   holding scores once a round: when the last player's turn of a round ends, every player scores for what
   they hold then (section 9).

Only the player whose turn it is moves and attacks. The other players' units stand still and don't
strike back on your turn; they act on their own turns.

## 4. Movement

1. Each unit has a **move** allowance in movement points. Its path is a chain of adjacent hexes, and each
   step costs movement points:
   - the **terrain** of the hex entered (see the table below);
   - **along a road**: ½, whatever the terrain;
   - **climbing**: +1 for each level of elevation climbed. Descending is free;
   - **fording a river**: +2.
2. **The first step is always allowed**, whatever it costs, so slow ground never traps a unit. Every
   later step needs the movement points to pay for it.
3. **Climb**: a step may rise or fall by no more than the unit's climb (1 for most units, 2 for light
   troops). Steeper drops are cliffs.
4. **Rivers**: a unit must stop at a river before crossing it. It may only ford a river as the first
   step of a move, so a unit that reaches the bank waits there until its next turn. A **bridge** (where
   a road crosses a river) is a road step: no stop and no extra cost.
5. **Lakes** are impassable. A unit can't enter a hex held by an enemy.
6. **Engaging and disengaging**. An enemy's **front hexes** are the three hexes next to it on its front
   three hexsides (section 5).
   - **Engaging**: a unit that enters an enemy's front hex must stop there and end its move. It can still
     attack. Coming next to an enemy's flank or rear doesn't stop a unit.
   - **Disengaging**: when a unit steps out of an enemy's front hex, that enemy first makes a **free
     attack** on it, a close-combat attack with the usual tally (section 6). Its hits land at once, and a
     unit destroyed this way goes no further. A unit leaving the front hexes of several enemies takes a
     free attack from each.
   - Free attacks are part of your move, not the enemy's turn: they need no orders, and they count
     towards the morale check at the end of the turn (section 8).
7. **Friendly units** may move through each other, but no two may end a move in the same hex. A unit
   that didn't move keeps its hex; otherwise the unit that got there first does, and the other stops on
   the last hex of its path where it can.
8. A unit that moves and isn't ordered to face another way faces **the way it moved** (its last step), or, if
   an enemy could attack it where it stops, takes **the best defensive stance** (section 5).

<!-- generated:terrain -->
| Terrain | Move cost | Cover | Blocks sight |
| --- | --- | --- | --- |
| Open | 1 | 0 | no |
| Light forest | 2 | +1 | no |
| Dense forest | 3 | +2 | yes |
| Hills | 2 | +1 | yes |
| Ruins | 2 | +2 | yes |
| Village | 1 | +2 | yes |
| Marsh | 3 | 0 | no |
| Lake | impassable | – | no |
<!-- /generated -->

Roads and rivers are lines on the map, not terrain: roads run between hex centres and rivers along hex
edges. Roads join towns (villages, or ruins in an era without villages) to their nearest neighbours. A road
never turns sharply: it leaves a hex straight on or bent by one hexside, never through a hexside next to
the one it came in by (roads can meet at any angle in a town or at a junction). A river rises on slightly
higher ground and runs into a lake, only ever downhill or across level ground: each stretch lies at the
height of its lower bank. Every hex also has an **elevation**, shown by its colour, from green lowland to
brown high ground.

## 5. Facing

1. Every unit faces one of the six hexsides. Its **front** is the three hexsides it faces, its **flank**
   the two beside them, and its **rear** the hexside behind.
2. A unit may be ordered to face any direction at the end of its move, whether or not it moved. Turning
   is free.
3. **Facing on its own.** A unit that moves without an ordered facing faces the way it moved, unless an enemy
   could attack it where it stops (by moving and attacking next turn, or by fire). Then it takes the **best
   defensive stance**: the facing where the hardest attack any one of those enemies could make on it does the
   fewest hits, then all of them together. Of facings that are as good, it keeps the way it moved, or else faces
   the strongest of those enemies. A unit that advances after combat (section 8) turns the same way. A unit that
   doesn't move keeps its facing unless ordered to turn. The preview shows which way each unit will end up facing.

## 6. Close combat

1. **Attacks are optional.** A unit attacks only if you order it to, and only the enemy you pick. To
   attack, select your unit and click the enemy on the map (enemies it can reach are marked in red).
   Click it again, or choose "Don't attack", to cancel. Clicking an enemy it could reach only by moving
   first (a dotted mark) moves it to the best hex for that attack, turned to face the enemy.
2. After movement, a unit attacks its target in **close combat** if the target is next to it. If the
   target isn't in reach once the unit has moved, there is no attack.
3. The attack is a **tally** of modifiers, shown before you end your turn:
   - **Attack** = the attacker's full **strength**, − 1 for every 2 points of strength it has lost (a worn-down
     unit hits less hard), +1 if it attacks the target's flank, +2 if it attacks the target's rear, + 1 for each
     level the attacker stands above the target (− 1 for each level below it), counting at most 2 levels either
     way, − 2 attacking across a river,
     − 1 attacking across a bridge, + **support** (below).
   - **Defence** = the target's **defence** (from its datasheet), + the **cover** of the target's hex.
   - **Hits** = (attack − defence) ÷ 2, rounded up, and never less than **1**: every close-combat attack
     does at least 1 hit, however strong the defence, and a fight usually takes more than one attack. (Fire
     has no minimum: section 7.) In full:

     | Attack − defence | 0 or less | 1–2 | 3–4 | 5–6 | 7–8 | 9–10 |
     | --- | --- | --- | --- | --- | --- | --- |
     | Hits, close combat | 1 | 1 | 2 | 3 | 4 | 5 |
     | Hits, fire | 0 | 1 | 2 | 3 | 4 | 5 |

   - **Support**: each attack gets + 1 for each of your other units attacking the same target this turn, up
     to + 2. Support counts close combat and fire alike. Free attacks (section 4, "Engaging and disengaging") get no support.
   - **A strong defence** (the target's defence with its cover, 5 or more) is broken by working together:
     against it, the flank and rear bonuses and support count **double**. Attacking a unit dug in among
     woods or houses head-on rarely works; attacking it from the side and with support does.
4. On the map, enemies your unit can reach are marked in red, and grey when the attack doesn't beat the
   defence: close combat then does only the minimum 1 hit, and fire none (section 7); picking one says why (for example, too far or uphill). Enemies it could attack after moving
   have a dotted mark, and a crosshair marks each hex it could attack from, labelled front, flank or rear; a
   hex's info box lists the enemies it could attack from there. Picking an enemy it can reach only by moving
   moves it to the safest good hex to attack from, off objectives where it can (the message says if it ends on
   one, or leaves your flag). Pick the enemy again for another hex: fire or close combat, flank or rear, one
   after another; after the last, picking it again cancels the attack.
5. All your attacks land together, after movement. Each hit removes one point of the target's strength;
   a unit at 0 is **destroyed**.

## 7. Ranged attacks

1. A unit with a range on its datasheet may **fire** at an enemy that isn't next to it. You pick the
   target the same way as for close combat (section 6), and firing is just as optional.
2. An enemy next to the unit that **faces** it (the unit is on one of that enemy's front three hexsides,
   section 5) stops it firing: it can only attack in close combat. Enemies next to it that show it their
   flank or rear don't stop it, so it may choose between close combat and firing past them.
3. The target must be, once the unit has moved and turned:
   - within its **range** in hexes;
   - in its **front** (section 5);
   - in **line of sight**: no hex between the two blocks sight (see the terrain table). The hexes the
     units stand in never block.
4. The tally:
   - **Attack** = the unit's **fire**, − 1 for each hex beyond 3, + the flank and rear bonuses, the
     height modifier and the support of close combat, − 1 for every 2 points of strength the unit has lost, as
     in close combat. Rivers don't matter.
   - **Defence** = the target's **defence** − 1, + the cover of the target's hex.
   - **Hits** = (attack − defence) ÷ 2, rounded up, and never less than 0: unlike close combat, **fire
     must beat the defence** to do any damage, so units can't snipe from safety at no risk.
5. Units without a range (cavalry, for example) never fire. Fire lands with the close-combat attacks.

## 8. Morale

1. After the attacks, each unit that took hits this turn (free attacks included), survived, and is down to **half its starting
   strength or less** checks its morale.
2. The tally:
   - **Morale** = the unit's **morale**, + the **rally** value of each friendly rallying unit (guards and
     other elites) within 2 hexes, − 1 for every 3 hexes (or part of 3) it stands more than 3 hexes from
     its army's **main body**. The main body is the army's centre weighted by unit points: the hex nearest the
     average position of its units, each counted by its points, so a dear unit pulls it further than a cheap one
     (it need not be a hex a unit stands on). It is marked on the map with a cross in your colour. For example, a unit 4, 5 or 6 hexes from it has −1; 7, 8 or 9 hexes, −2.
     Your isolated units are ringed in amber on the map.
   - **Losses** = the strength the unit has lost since the battle began.
3. The unit **holds** if its morale is greater than its losses. Otherwise it **breaks and disbands**, and
   leaves the battle.
4. All checks are made against the battlefield as it stands after the attacks, so a unit that breaks
   doesn't affect another unit's check in the same turn.

### After the attacks: advancing and falling back

5. **Advancing.** When an enemy unit you attacked this turn is gone (destroyed, or broken and disbanded),
   the **strongest** of your units that attacked it from **next to it** (most strength left, then the dearest,
   then the first in the roster) moves into its hex, facing the way it went, if it can enter the hex (no lake,
   and no climb more than it can make). Units that only fired from further away don't advance.
6. **Falling back.** An enemy unit that survives but lost **more than three quarters** of its strength (as
   it stood when the attacks began) in this turn's attacks is **pushed back** one hex, away from the strongest
   unit that attacked it: to a free hex it can enter, further from that attacker, choosing the one with no
   other enemy of it next to it where it can. With nowhere to go, it stands. Its hex is then free, and your
   strongest attacker next to it advances into it, as above.
7. An advance onto an objective in **Hold the Field** plants your flag there, as ending a move on it does.
   Advancing draws no free attacks. Enemies are taken in the order you first attacked them.
8. **Advancing is optional.** You can order a unit that attacks to **hold** its hex instead (the **Then:
   advance / hold** button, with the unit selected): it never advances, and the next strongest attacker next to
   the hex moves in instead, if there is one. If every attacker next to it holds, the hex stays empty.

## 9. Scenarios, scoring and the end of the battle

1. The **scenario**, chosen at setup, says how points are scored:

<!-- generated:scenarios -->
| Scenario | How to win |
| --- | --- |
| **Hold the Field** | Objectives round the centre of the battle. End a unit's move on an objective to plant your flag there; it stays, even when the unit leaves, until an enemy unit ends its move there. At the end of each of your turns, each of your flags scores for you: 1 a round in the first third of the battle, 2 in the second, 3 in the last. Bringing down an enemy unit scores too: more the bigger the unit is beside your own army. |
| **King of the Hill** | One objective at the centre. At the end of your turn, if you hold it, you score 1: the first to 5 wins at once. |
| **Annihilation** | No objectives. Score the point value of every enemy unit you destroy, or that breaks and disbands. |
| **Capture the Flags** | Each player has a flag in front of their starting zone. At the end of your turn, you score 2 for each enemy flag you hold. Bringing down an enemy unit scores too: more the bigger the unit is beside your own army. |
| **Decisive Ground** | Objectives round the centre of the battle, scored only when the battle ends: each player scores 1 for each objective they hold. Bringing down an enemy unit scores at once: more the bigger the unit is beside your own army. |
<!-- /generated -->

2. **Flags (Hold the Field).** A unit that **ends its move** on an objective plants its side's flag
   there, replacing any other; passing through doesn't. A unit halted on an objective (by an enemy, for
   example) has ended its move there. The flag stays when the unit moves on, until an enemy unit ends its
   move on the objective. Units standing next to an objective don't change its flag. **Flags score
   every turn:** at the end of each of your own turns, each of your flags scores for you. **Flags are worth more as the battle goes on:**
   1 a round in the first third of the battle, 2 in the second third and 3 in the last (in a 12-round battle,
   rounds 1 to 4, 5 to 8 and 9 to 12; in 10 rounds, 1 to 4, 5 to 7 and 8 to 10). The page says what a flag
   scores this round and when it rises.
3. In the other scenarios you **hold** an objective when one of your units stands on it with no enemy
   next to it. **Holding scores at the end of your own turn** in **King of the Hill** and **Capture the
   Flags**: once a round for each player, for what they hold when their turn ends, so it doesn't matter who
   moves last in the round. **Decisive Ground** scores what each player holds when the battle ends.
4. **Hold the Field** and **Decisive Ground** have one, three or five objectives round the centre of the
   battle, chosen at setup. **King of the Hill** has one, at the centre. **Capture the Flags** gives each
   player a flag, drawn in their colour, a little in front of their starting zone; holding your own
   flag scores nothing. **Annihilation** has none.
5. **Objectives are placed fairly.** They are spread round the centre in the gaps between the players, so every
   player is about as far from them as the others: by movement, not just distance, counting slow ground, climbs,
   roads and rivers. (Three objectives among four players, or five among three, can't be shared out exactly,
   so they are spread as evenly as they can be.) Every objective stands on clear ground (open ground, a hill or
   a village) that units can reach from at least two sides without fording a river or climbing a cliff. Each
   flag in Capture the Flags is the same distance in front of its zone.
6. **Units brought down.** A unit counts when it is destroyed or breaks. Units lost on your turn score for
   you; one of your units destroyed by a free attack as it disengages scores for that enemy.
   - In **Annihilation** each scores its full point value.
   - In **Hold the Field**, **Capture the Flags** and **Decisive Ground** each scores for the player whose unit
     did the most to it this turn, by how much it improves that player's odds: the lost unit's point value as a
     share of the scorer's own army, times 4, rounded, and at least 1. The army's value is the points of its units
     on the field as the turn begins. So an underdog picking off a dear unit scores most: a 25-point unit scores
     1 for an army worth 100, 2 for an army worth 50; a 40-point unit scores 3 for an army worth 50.
   - In **King of the Hill** they score nothing: only the hill counts.
7. **Nobody is knocked out.** A player whose units are all gone stays in the battle: they still take their
   turns, draw and play cards, and score for their flags, and a discard or Reinforcements brings them new
   units. In a battle with **no event cards**, a player with no units left gets one at the start of their turn,
   as a discarded card would bring them: the cheapest unit of their army, in the free town nearest the centre of
   their starting zone (or the free hex nearest it).
   **Conceding**: on your turn you may concede instead of giving orders. Your army leaves the field (its
   units are gone, and score nothing for anyone). A player who concedes **can't win**: they don't keep their points. With one other army left, the battle ends; with more, it goes
   on without you.
8. The battle ends after the last round, or when all but one player have conceded, or, in **King of the
   Hill**, at the end of the turn in which a player reaches the target.
9. When it ends, the player with the most points wins, whether or not they still have units; a player who
   conceded can't win. A tie shares the victory.

## 10. Random events

Most games have **random events** (the setup's choice: a mild deck by default, a full deck, or none). Each
player holds a **hand of event cards**, hidden from the other players until played: they see only how many you
hold. On your first battle turn you draw three cards; on each turn after, you **draw** one. **At any point in
the turn** you **play** one card from your hand, whichever you choose: one every turn, so you always choose from
three and keep two. Or you **discard** a card you don't want instead: it leaves your hand unseen (the other
players learn only that you discarded one), and **the cheapest unit of your army arrives** in the free town (a
village, or ruins where there are no villages, with no unit on it) nearest your army's **main body**, the centre of your
army weighted by unit points (section 8); it counts as your card for the turn. The card played acts on all of that turn's moves and attacks, and you can change it until you
end the turn. Some
cards are good and some are bad: the skill is in when you play them. Every card does something, some a little
and some a lot:

<!-- generated:events -->
| Card | Mild deck | Full deck | Touches | Lasts | What it does |
| --- | --- | --- | --- | --- | --- |
| **Fresh orders** (Fuel arrives in the Second World War) | 2 of 24 | 2 of 22 | your army | this turn | Your units move 1 hex further this turn. |
| **Weary troops** (Fuel shortage in the Second World War) | 2 of 24 | 1 of 22 | the next player's army | their next turn | The next player's units move 1 hex less on their next turn (at least 1). |
| **Steady aim** | 2 of 24 | 2 of 22 | your army | this turn | Your units that fire have +1 fire and reach 1 hex further this turn. Fire beyond 3 hexes is weaker (−1 a hex), and Fog still caps the range at 2. |
| **Dig in** | 2 of 24 | 1 of 22 | your army | 2 of your turns | Your units have +1 defence until your next turn ends. |
| **Rousing drums** (Good news from home in the Second World War) | 2 of 24 | 1 of 22 | your army | 2 of your turns | Your units have +2 morale until your next turn ends. |
| **Supply wagons** (Supply trucks in the Second World War) | 2 of 24 | 2 of 22 | your army | instant | Each of your damaged units regains 1 strength. If none is damaged, your units dig in instead: +1 defence until your next turn ends. |
| **Rain** | 1 of 24 | 2 of 22 | the battlefield | 2 of your turns | Rivers flood, so no unit can ford one (bridges still cross), and marsh costs 1 more to enter. For everyone, until your next turn ends; it replaces other weather. |
| **Fog** | 1 of 24 | 1 of 22 | the battlefield | 2 of your turns | No unit can fire further than 2 hexes. It only shortens fire: it hides no one, and enemies can still close in and fire from 2 hexes, or attack in close combat. For everyone, until your next turn ends; it replaces other weather. |
| **Reinforcements** | 2 of 24 | 3 of 22 | your army | instant | Two units join you, in the free town nearest the centre of your army (keep your army round a town to have them close): the two cheapest of your army. If you are last in points (a tie counts, unless everyone is level), one is the dearest unit of up to 30 points instead. |
| **Charge!** (Assault in the Second World War) | 2 of 24 | 2 of 22 | your army | this turn | Your units have +1 attack in close combat this turn. |
| **Smoke** | 2 of 24 | 1 of 22 | your army | 2 of your turns | Your units have +1 defence against fire until your next turn ends. |
| **Marksmen** (Snipers in the Second World War) | 2 of 24 | 2 of 22 | your army | this turn | Your fire this turn ignores 1 point of the target's cover. |
| **Hold back** | 2 of 24 | 2 of 22 | the turn order | this round | You wait: the others move first, and your turn comes at the end of this round. From now on you move last in every round, until someone else holds back. If you move last already, it has no effect, so the last player may keep it to take last place back. |
<!-- /generated -->

1. **A card says exactly what it does, and for how long, as soon as it is played.** The card you played is
   named above the map for the rest of your turn and in everyone's reports, and the cards in force are listed
   there too; **Your cards** shows your hand, and warns when a card would do nothing now. Your orders'
   preview takes the cards into account, so there is still no chance in an attack: the chance is only in the
   draw. You must play or discard a card each turn, but you choose which and when: Supply wagons does most when several
   units are damaged, Reinforcements most in last place, Weary troops when the next player has far to go.
2. **Hold back.** Playing it, you wait: any orders you have given are set aside, the players after you this
   round move first, and your turn comes at the end of the round, without another card (you give orders then).
   It **lasts**: from then on you move last in every round, until another player holds back and takes last
   place from you. If two players hold back in one round, the first to play it moves second-last and the
   other last. If you already move last, Hold back has **no effect**: you give orders at once, and you might
   discard it instead or **keep it to take last place back** when another player holds back. A Weary troops played on you still counts on your delayed turn.
3. **Scope.** A card touches your own army (most cards) or the whole battlefield (the weather: Rain and
   Fog). Only one weather card is in force at a time: a new one replaces it.
4. **Duration** counts the turns of the player who played it, including the one it is played in: a card that
   lasts 2 turns is in force for the rest of this turn and until the end of your next one. An instant card
   (Supply wagons, Reinforcements) happens at once. A card ends early if its player concedes.
   Two of the same card in force **don't add up**: two Dig in cards give +1 defence, not +2, though the second
   keeps it in force for as long as it lasts. A unit's info box shows its
   values with the cards in force.
5. **Catch-up.** Reinforcements always bring **two units**, more than a discard's one: the two cheapest of your
   army, or, for the player in **last place** (nobody has fewer points, and someone has more), the dearest unit of
   up to 30 points and the cheapest. They arrive in the free towns (villages, or ruins where there are no villages, with no unit on them) nearest
   that player's main body, the centre of their army weighted by unit points, or in the starting zone if there is
   none within 24 hexes. **If you want reinforcements, keep your army round a town**: they come to the town
   nearest its centre, wherever the fighting is. A tie for last counts (both players
   are in last place), but an even score, everyone level, is not. Only points already scored count.
6. **Every card does something.** Weary troops lands on the **next player**, not on you: their units move 1 less on
   their next turn. Supply wagons mends every damaged unit, or, with none damaged, digs your army in. Hold back is the
   exception: played by the player who moves last already, it does nothing.
7. **Nobody can foresee or choose a draw, and nobody can see your hand.** Each player's browser holds a secret
   key, made when they deploy, and the link carries public commitments to it. Each card you draw is worked out
   from a secret of your key's for that card and the code the player before you revealed: neither of you knew
   the other's part in advance, and only your browser can work out what the card is. When you play a card, your
   browser reveals that card's secret, which every player's browser checks against your commitment, so nobody
   can play a card they didn't draw; your other cards stay hidden. Because the key lives in your
   browser, you play a game from that browser; the **📱 Other device** button gives a backup to paste into another
   one.
8. **Played cards leave the deck.** Each card is drawn from the deck less every card played before it was drawn
   (by anyone: played cards are seen by everyone), so a card played is less likely to come up again. Cards in
   hands are unknown to the others, so they don't leave the deck, and neither do discards; you can still draw a
   card you already hold. When a card is played with every copy already out, or the deck runs out, the deck starts
   again whole. A card you hold never changes when others are played.

## 11. Armies and units

Each era has its own terrain and four armies, each with its own units. A unit's datasheet gives:

- **Points**: its cost at deployment.
- **Move**: its movement points (section 4). **Climb**: the most levels it can rise or fall in one step.
- **Strength**: its close-combat attack, and how many hits it can take.
- **Defence**: how hard it is to hurt, before cover: in close combat, and one less against fire (sections 6 and 7).
- **Fire** and **range**: its ranged attack (section 7); "–" means it can't fire.
- **Morale** and **rally**: its steadiness, and how much it steadies friends nearby (section 8).

<!-- generated:units -->
### Napoleonic Wars

Line infantry, skirmishers and cavalry among villages, forests, marshes and rolling hills, with a river to cross.

**French Empire.** Fast cavalry and the formidable Old Guard.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Line Infantry | 20 | 3 | 1 | 4 | 3 | 3 | 2 | 3 | – |
| Voltigeurs | 15 | 5 | 2 | 2 | 2 | 3 | 3 | 3 | – |
| Hussars | 25 | 7 | 1 | 3 | 2 | – | – | 3 | – |
| Old Guard | 40 | 3 | 1 | 6 | 4 | 4 | 2 | 5 | 1 |

**British Army.** Steady redcoats and sharpshooting riflemen.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Redcoats | 25 | 3 | 1 | 4 | 3 | 4 | 2 | 3 | – |
| 95th Rifles | 25 | 5 | 2 | 2 | 2 | 4 | 4 | 3 | – |
| Light Dragoons | 25 | 7 | 1 | 3 | 2 | – | – | 3 | – |
| Foot Guards | 40 | 3 | 1 | 6 | 4 | 4 | 2 | 5 | 1 |

**Austrian Empire.** Solid infantry, Grenzer skirmishers and heavy cuirassiers.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Line Infantry | 20 | 3 | 1 | 4 | 3 | 3 | 2 | 3 | – |
| Grenzers | 15 | 5 | 2 | 2 | 2 | 3 | 3 | 3 | – |
| Cuirassiers | 30 | 6 | 1 | 4 | 3 | – | – | 4 | – |
| Grenadiers | 35 | 3 | 1 | 5 | 4 | 3 | 2 | 4 | 1 |

**Prussian Army.** Landwehr in numbers, Jäger and hussars.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Landwehr | 15 | 3 | 1 | 3 | 2 | 2 | 2 | 2 | – |
| Jäger | 20 | 5 | 2 | 2 | 2 | 4 | 3 | 3 | – |
| Black Hussars | 25 | 7 | 1 | 3 | 2 | – | – | 3 | – |
| Guard Infantry | 40 | 3 | 1 | 6 | 4 | 4 | 2 | 5 | 1 |

### Second World War

Infantry, recon and armour fighting over forests, hills, marshes and ruined towns, with a river to cross.

**US Infantry Division.** Rifle squads backed by Shermans and paratroopers.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Rifle Squad | 20 | 4 | 1 | 4 | 3 | 3 | 3 | 3 | – |
| Recon Patrol | 15 | 6 | 2 | 2 | 2 | 2 | 3 | 3 | – |
| Sherman | 45 | 6 | 1 | 6 | 5 | 5 | 5 | 4 | – |
| Paratroopers | 30 | 4 | 2 | 4 | 3 | 3 | 3 | 4 | 1 |

**German Panzergrenadiers.** Grenadiers with heavy armour and mountain troops.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Grenadiers | 20 | 4 | 1 | 4 | 3 | 3 | 3 | 3 | – |
| Scouts | 15 | 6 | 2 | 2 | 2 | 2 | 3 | 3 | – |
| Panzer IV | 50 | 5 | 1 | 7 | 5 | 6 | 5 | 4 | – |
| Gebirgsjäger | 30 | 4 | 2 | 4 | 3 | 3 | 3 | 4 | 1 |

**British Infantry Division.** Rifle sections, Bren carriers, Churchills and commandos.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Rifle Section | 20 | 4 | 1 | 4 | 3 | 3 | 3 | 3 | – |
| Bren Carrier | 20 | 6 | 1 | 3 | 3 | 3 | 3 | 2 | – |
| Churchill | 45 | 4 | 1 | 7 | 6 | 5 | 4 | 4 | – |
| Commandos | 30 | 4 | 2 | 4 | 3 | 3 | 3 | 4 | 1 |

**Soviet Rifle Division.** Masses of riflemen with T-34s.

| Unit | Points | Move | Climb | Strength | Defence | Fire | Range | Morale | Rally |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Rifle Squad | 15 | 4 | 1 | 3 | 3 | 2 | 3 | 2 | – |
| Razvedchiki | 15 | 6 | 2 | 2 | 2 | 2 | 3 | 3 | – |
| T-34 | 45 | 6 | 1 | 6 | 5 | 5 | 5 | 4 | – |
| Guards Rifles | 30 | 4 | 1 | 4 | 4 | 3 | 3 | 4 | 1 |
<!-- /generated -->
