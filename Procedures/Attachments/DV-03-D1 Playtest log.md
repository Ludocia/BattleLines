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
| 16 | [#260](https://github.com/Ludocia/BattleLines/issues/260) | 3 Dec 2026 | f3e02ad (v31) | Devika: board gamer new to hex wargames, laptop, British Infantry Division (host). Marek: newcomer (chess player), tablet (touch), US Infantry Division. | Second World War; King of the Hill; Large; 12 rounds; 300 points; mild deck | Marek 4, Devika 0 (turn limit) | `playtest-16.txt` |
| 17 | [#264](https://github.com/Ludocia/BattleLines/issues/264) | 4 Dec 2026 | cfcc750 (v32) | Hiroshi: veteran, desktop, German Panzergrenadiers (host). Aisha: board gamer new to hex wargames, tablet (touch), Soviet Rifle Division. Tom: casual, phone held sideways (touch), British Infantry Division. | Second World War; Annihilation; Small; 10 rounds; 300 points (no 250 in the list); full deck | Tom 355, Hiroshi 160, Aisha 140 (turn limit) | `playtest-17.txt` |
| 18 | [#269](https://github.com/Ludocia/BattleLines/issues/269) | 4 Dec 2026 | 88a9f01 (v33) | Ingrid: veteran, laptop, Austrian Empire (host). Sam: newcomer (mobile games), phone held sideways (touch), French Empire. | Napoleonic Wars; Decisive Ground; Large; 15 rounds; 250 points; no event deck | Ingrid 12, Sam 6 (Sam conceded, round 10) | `playtest-18.txt` |

3. <a id="3"></a>Coverage: how often each choice has been played in the logged playtests. Prefer the choices played least.

| Choice | Played | Not yet played |
|---|---|---|
| Players | 4 players: 2; 3 players: 2; 2 players: 2 | |
| Devices | desktop: 4 (6 testers); laptop: 4; phone with touch: 3; tablet: 3; turned phone: 2 | |
| Personas | veteran: 5; casual: 4; board gamer: 4 (counting Aisha, new to hex wargames); newcomer: 5 (counting Lena, new to hex wargames) | |
| Era | Napoleonic Wars: 3; Second World War: 3 | |
| Armies | French, Austrian (Napoleonic): 3 each; British, Prussian (Napoleonic): 2 each; US Infantry Division, German Panzergrenadiers, Soviet Rifle Division, British Infantry Division: 2 each | |
| Scenario | Hold the Field: 2; Capture the Flags: 1; King of the Hill: 1; Annihilation: 1; Decisive Ground: 1 | |
| Map size (battle size from version 33) | Medium: 2; Small: 2; Large: 2 | |
| Event deck | Mild: 3; Full: 2; None: 1 | |
| Rounds, points | 12 rounds, 150 points: 2; 10 rounds, 200 points: 1; 12 rounds, 300 points: 1; 10 rounds, 300 points: 1; 15 rounds, 250 points: 1 | others |

4. <a id="4"></a>Rules versions for the unit statistics

   1. <a id="4.1"></a>Statistics should cover only battles played under the current combat rules ([DV-03-M2](DV-03-M2%20Machine%20instructions%20for%20evaluating%20unit%20point%20values.md) §3.1). Record here each link version that changes combat or the datasheets (other than points).

   2. <a id="4.2"></a>Version 29 (#235): units priced by strength, holding after combat. Version 30 (#242) changed cards and flag values, not combat. Version 31 (#249, #255) changed combat: fire falls off only beyond 3 hexes, and discards bring units. Version 32 (#259) changed combat: a strong defence doubles flank, rear and support. Version 33 (#261) changed morale: the main body is the army's points-weighted centre. Use `--from-version 33`.

5. <a id="5"></a>Unit points

   1. <a id="5.1"></a>The standing issue for points proposals is [#252](https://github.com/Ludocia/BattleLines/issues/252).

   2. <a id="5.2"></a>Changes, newest first: the date, the link version, each unit's old and new points, and the issue.

| Date | Version | Change | Issue |
|---|---|---|---|
| (none yet) | | | |
