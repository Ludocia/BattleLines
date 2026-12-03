# DV-03-M2: Machine instructions for evaluating unit point values

1. <a id="1"></a>Always review and follow the most recent version of these instructions.

2. <a id="2"></a>Scope

   1. <a id="2.1"></a>Apply these instructions after every playtest, per [DV-03](../SOPs/DV-03%20Running%20and%20evaluating%20playtests.md) §5.6, and whenever the project lead asks whether the units are fairly priced. The aim is that a unit's points match what it does for its army, so no army choice is a trap or a sure thing.

3. <a id="3"></a>Gathering the statistics

   1. <a id="3.1"></a>Find, in the playtest log ([DV-03-D1](DV-03-D1%20Playtest%20log.md)), the link version from which the combat rules and the datasheets (other than points) last changed. Statistics from before a combat rule change describe a different game.

   2. <a id="3.2"></a>Run `npm run stats -- --from-version <that version> playtests/links/*.txt`. Each unit is priced at the points of its own battle, so battles from before a points change still count. The script names each unit with its army, as two armies can field units of the same name.

   3. <a id="3.3"></a>Read the table for each unit type:

      1. <a id="3.3.1"></a>**Fielded**: how many were deployed or brought in by Reinforcements. The other figures mean little for a unit fielded fewer than four times.

      2. <a id="3.3.2"></a>**Points killed / fielded**: the points of enemy units it destroyed for each point it cost. About 1 is fair value.

      3. <a id="3.3.3"></a>**Points lost / fielded**: how much of what was spent on it was lost. A cheap unit lost every time can still be fairly priced if it did its job; a costly one that was never lost and never killed may be sitting out battles.

      4. <a id="3.3.4"></a>**Attacker against target**: which match-ups decide those figures, for example cavalry charging rifles in the open.

   4. <a id="3.4"></a>Read the testers' notes and surveys for each unit: what they found strong, weak or pointless, and whether a unit's worth came from what the statistics don't count, such as holding or taking objectives, screening or scouting.

4. <a id="4"></a>Judging the price

   1. <a id="4.1"></a>A unit is a candidate for a points change when it has been fielded at least four times in at least two playtests, and its points killed per point fielded is below 0.6 or above 1.5, or its points lost per point fielded is far from that of units of the same role. These thresholds are placeholders until the project lead settles them.

   2. <a id="4.2"></a>Before proposing a change, check whether the figure has another cause: one battle, one player, a scenario that favoured a role, or a rule a change has since fixed. Say so if it might.

   3. <a id="4.3"></a>Propose the smallest step: 5 points up or down for a unit, never more than 10 at once. Keep units of the same role in different armies priced alike unless their datasheets differ, and say how each change moves the cost of a typical army.

   4. <a id="4.4"></a>Prefer changing points to changing datasheets. A datasheet change (moves, strength, fire and so on) changes how the unit plays, and is a question for the project lead, not a price.

5. <a id="5"></a>Proposing and making a change

   1. <a id="5.1"></a>Post the statistics table, what it shows and the proposed changes as a comment on the standing unit points issue named in the playtest log, per the "Machine instructions for identifying and posting issues" ([AD-01-M2](AD-01-M2%20Machine%20instructions%20for%20identifying%20and%20posting%20issues.md)). Say how many of each unit the figures rest on. When nothing is proposed, say why (for example, too few fielded) and what the next playtest should field.

   2. <a id="5.2"></a>Make a change only when the project lead approves it. Make it per the "Machine instructions for making a game change" ([DV-01-M1](DV-01-M1%20Machine%20instructions%20for%20making%20a%20game%20change.md)): the datasheets are in `src/shared/setup.ts`; a points change alters games in progress, so increase `LINK_VERSION`; run `npm run rules` so the Rules page's army tables show the new points.

   3. <a id="5.3"></a>Add the change to the points history in the playtest log ([DV-03-D1](DV-03-D1%20Playtest%20log.md)): the date, the link version, each unit's old and new points, and the issue.

6. <a id="6"></a>Provide a concise summary of activities performed and issues encountered when performing these instructions: the link versions and number of battles the statistics cover, the units proposed for a change and why, and the units that need more battles before they can be judged.
