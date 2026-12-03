# DV-03-D1: Playtest log

1. <a id="1"></a>This log records every playtest run under [DV-03](../SOPs/DV-03%20Running%20and%20evaluating%20playtests.md): what it covered, so the next one can cover what has been played least ([DV-03](../SOPs/DV-03%20Running%20and%20evaluating%20playtests.md) §4.3), and every change to unit points ([DV-03-M2](DV-03-M2%20Machine%20instructions%20for%20evaluating%20unit%20point%20values.md)). Add a row for each playtest, and update the coverage table, in the same change that commits its links.

2. <a id="2"></a>Playtests

   1. <a id="2.1"></a>Playtests 1 to 12 came before this log; their reports are the issues titled "Playtest N". Their links weren't kept.

   2. <a id="2.2"></a>Each row: the playtest and its report issue; the date; the live commit and link version; the players (persona, device, army); the era and settings; the result; and the link file in `playtests/links/`.

| # | Report | Date | Live at (version) | Players: persona, device, army | Era and settings | Result | Links |
|---|---|---|---|---|---|---|---|
| 13 | [#243](https://github.com/Ludocia/BattleLines/issues/243) | 2 Dec 2026 | 465dba4 (v29) | Maya: veteran, laptop, Prussian. Jordan: casual, phone (touch), French. Sam: board gamer, desktop, Austrian. Priya: newcomer, desktop, British. | Napoleonic Wars; Hold the Field, 5 objectives; Medium; 12 rounds; 150 points; mild deck | Sam 23, Jordan 20 (out in round 11), Priya 19, Maya 15 | `playtest-13.txt` (only 4 links kept: incomplete) |
| 14 | [#250](https://github.com/Ludocia/BattleLines/issues/250) | 3 Dec 2026 | 3d8b3f1 (v30) | Maya: veteran, laptop, French. Jordan: casual, phone (touch), British. Sam: board gamer, desktop, Prussian (host). Tomás: newcomer, desktop, Austrian. | Napoleonic Wars; Hold the Field, 5 objectives; Medium; 12 rounds; 150 points; mild deck | Tomás 69, Maya 60, Jordan 9 (out in round 6), Sam 2 (out in round 6) | `playtest-14.txt` |
| 15 | [#256](https://github.com/Ludocia/BattleLines/issues/256) | 3 Dec 2026 | 241d103 (v30) | Ines: veteran, desktop, German Panzergrenadiers (host). Kofi: casual, phone (touch), US Infantry Division. Lena: strategy player new to hex wargames, tablet (touch), Soviet Rifle Division. | Second World War; Capture the Flags; Small; 10 rounds; 200 points; full deck | Ines 17, Lena 9, Kofi 5 | `playtest-15.txt` |

3. <a id="3"></a>Coverage: how often each choice has been played in the logged playtests. Prefer the choices played least.

| Choice | Played | Not yet played |
|---|---|---|
| Players | 4 players: 2; 3 players: 1 | 2 players |
| Devices | desktop: 3 (5 testers); laptop: 2; phone with touch: 3; tablet: 1 | turned phone |
| Personas | veteran, casual: 3 each; board gamer: 2; newcomer: 3 (counting Lena, new to hex wargames) | |
| Era | Napoleonic Wars: 2; Second World War: 1 | |
| Armies | French, British, Austrian, Prussian (Napoleonic): 2 each; German Panzergrenadiers, US Infantry Division, Soviet Rifle Division: 1 each | British Infantry Division |
| Scenario | Hold the Field: 2; Capture the Flags: 1 | King of the Hill, Annihilation, Decisive Ground |
| Map size | Medium: 2; Small: 1 | Large |
| Event deck | Mild: 2; Full: 1 | None |
| Rounds, points | 12 rounds, 150 points: 2; 10 rounds, 200 points: 1 | others |

4. <a id="4"></a>Rules versions for the unit statistics

   1. <a id="4.1"></a>Statistics should cover only battles played under the current combat rules ([DV-03-M2](DV-03-M2%20Machine%20instructions%20for%20evaluating%20unit%20point%20values.md) §3.1). Record here each link version that changes combat or the datasheets (other than points).

   2. <a id="4.2"></a>Version 29 (#235): units priced by strength, holding after combat. Version 30 (#242) changed cards and flag values, not combat. Version 31 (#249, #255) changed combat: fire falls off only beyond 3 hexes, and discards bring units. Use `--from-version 31`.

5. <a id="5"></a>Unit points

   1. <a id="5.1"></a>The standing issue for points proposals is [#252](https://github.com/Ludocia/BattleLines/issues/252).

   2. <a id="5.2"></a>Changes, newest first: the date, the link version, each unit's old and new points, and the issue.

| Date | Version | Change | Issue |
|---|---|---|---|
| (none yet) | | | |
