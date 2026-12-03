# DV-03: Running and evaluating playtests

1. # <a id="1"></a>Purpose

   1. <a id="1.1"></a>This standard operating procedure (SOP) sets out how routine playtests of Battle Lines are planned, run and evaluated, how what they find becomes issues and fixes, and how their results are used to set the units' point values so that every unit is fairly priced.

   2. <a id="1.2"></a>A playtest is a whole battle on the live site, played by testers who know the game only as a player would. Each one varies the players, devices, eras, armies and scenarios, so that over a series of playtests every part of the game is played, and every unit is fielded often enough to judge its price.

2. # <a id="2"></a>Roles and responsibilities

   1. <a id="2.1"></a>The project lead asks for playtests, may set what a playtest should cover, decides the questions a playtest raises that change the game (rules, balance and scope), approves every change to unit points, and says when fixes are merged.

   2. <a id="2.2"></a>Claude organises and runs playtests per the "Machine instructions for running a playtest" ([DV-03-M1](../Attachments/DV-03-M1%20Machine%20instructions%20for%20running%20a%20playtest.md)): it plans the playtest from the playtest log, briefs the testers, carries the links between them, files the report and the findings, and fixes what it is asked to fix per [DV-01](DV-01%20Making%20and%20testing%20game%20changes.md). After each playtest it reviews the unit points per the "Machine instructions for evaluating unit point values" ([DV-03-M2](../Attachments/DV-03-M2%20Machine%20instructions%20for%20evaluating%20unit%20point%20values.md)).

   3. <a id="2.3"></a>Testers play in character and report honestly. Unless people are available, the testers are Claude agents, each given a persona and a browser of its own. Contributors and their friends are welcome as testers, per `CONTRIBUTING.md`, and answer the same survey.

3. # <a id="3"></a>Required resources

   1. <a id="3.1"></a>The live site, https://ludocia.github.io/BattleLines/, after the last merge has published ([AD-03](AD-03%20Publishing%20the%20live%20site.md)).

   2. <a id="3.2"></a>The developer setup in `README.md` (Node.js 22 or later and npm), and Chromium with Playwright, which Claude's cloud sessions have installed.

   3. <a id="3.3"></a>The playtest tools in `scripts/playtest/`: `driver.cjs` (a tester's browser, controlled over HTTP), `save-link.mjs` (saves the link a tester's page shows), `relay.mjs` (passes a link to the next tester and logs it) and `verify-replays.mjs` (checks every link replays).

   4. <a id="3.4"></a>`npm run stats` (`scripts/unit-stats.mjs`), which works out from a playtest's links what each unit type fielded, dealt, took and lost.

   5. <a id="3.5"></a>The links of every playtest, kept in `playtests/links/` (one file a playtest, `playtest-NN.txt`), and the playtest log ([DV-03-D1](../Attachments/DV-03-D1%20Playtest%20log.md)).

   6. <a id="3.6"></a>The tester brief ([DV-03-T1](../Attachments/DV-03-T1%20Tester%20brief%20template.md)), the survey ([DV-03-T2](../Attachments/DV-03-T2%20Playtest%20survey%20template.md)) and the report ([DV-03-T3](../Attachments/DV-03-T3%20Playtest%20report%20template.md)) templates.

4. # <a id="4"></a>General guidelines

   1. <a id="4.1"></a>This SOP will be formatted and maintained IAW [QA-01](QA-01%20Writing%20and%20maintaining%20Battle%20Lines%20standard%20operating%20procedures.md).

   2. <a id="4.2"></a>Playtest the live site, the game players actually get, not a local build. A fix is playtested once it is merged and published.

   3. <a id="4.3"></a>Make each playtest different from the last ones. Use the coverage table in [DV-03-D1](../Attachments/DV-03-D1%20Playtest%20log.md) to choose, for each of the following, what has been played least lately, unless the project lead asks for something else:

      1. <a id="4.3.1"></a>the number of players (two to four) and their personas: veterans and newcomers, patient and impatient players, wargamers and people new to wargames, with at least one newcomer every other playtest;

      2. <a id="4.3.2"></a>the devices: desktop, laptop and phone, with at least one phone with a real touch screen in every playtest, and a turned phone or a tablet now and then;

      3. <a id="4.3.3"></a>the era, and the armies the players choose, so that every army, and every unit in it, is fielded;

      4. <a id="4.3.4"></a>the scenario, the map size, the number of objectives, the number of rounds, the point limit and the event deck.

   4. <a id="4.4"></a>Testers learn the game only as a player could: from the landing page, the Rules page and what the game screens say. They never read the source, never type a link out (they save it with `save-link.mjs`), and play to win, as their persona would.

   5. <a id="4.5"></a>Keep every link of every playtest. A link carries only the turns since each player's last one, so the unit statistics need every link sent in a battle. Commit the playtest's links to `playtests/links/` with its report.

   6. <a id="4.6"></a>A playtest gives evidence, not decisions. Report what happened and what the testers said, with the round and the device. A finding that would change the rules, the balance or the game's scope goes to the project lead as a question with options. Bugs and clear interface problems are fixed without waiting.

   7. <a id="4.7"></a>Personas are made up. Never use real people's names or details for testers, in the game or in the issues.

   8. <a id="4.8"></a>A four-player battle of twelve rounds is about fifty turns of play, plus surveys. Say how big a playtest will be when it is asked for, and keep it to the size asked.

   9. <a id="4.9"></a>Unit statistics from a few battles are a small sample, and testers that are Claude agents are not real players. Treat a points proposal as a judgment the statistics support, say how many of each unit the statistics rest on, and change points in small steps.

5. # <a id="5"></a>Procedures

   1. <a id="5.1"></a>**Plan the playtest.** Claude reads the playtest log ([DV-03-D1](../Attachments/DV-03-D1%20Playtest%20log.md)) and the issues closed since the last playtest, and chooses the players, devices, era, scenario and settings per §4.3. It lists the changes the playtest should check (the fixes and new features since the last one) for the survey's "This version" questions.

   2. <a id="5.2"></a>**Run the playtest.** Claude runs it per [DV-03-M1](../Attachments/DV-03-M1%20Machine%20instructions%20for%20running%20a%20playtest.md): one tester for each player, each with a browser of its own; the links carried between them and logged; a note of what happened each turn; and at the end a survey from every tester ([DV-03-T2](../Attachments/DV-03-T2%20Playtest%20survey%20template.md)). A tester who is knocked out early answers the survey then.

   3. <a id="5.3"></a>**Check the battle.** Claude runs `verify-replays.mjs` on the playtest's links. A link that doesn't verify is a bug unless it is explained.

   4. <a id="5.4"></a>**Report.** Claude posts the report as an issue from the report template ([DV-03-T3](../Attachments/DV-03-T3%20Playtest%20report%20template.md)), and files the findings per [AD-01](AD-01%20Creating%20and%20resolving%20GitHub%20issues.md), each finding once, in three issues:

      1. <a id="5.4.1"></a>**Bugs**: something that doesn't work as the game says it does.

      2. <a id="5.4.2"></a>**Small items**: wording, layout and smaller interface changes that don't change how the game plays.

      3. <a id="5.4.3"></a>**Needs guidance**: questions for the project lead about the rules, the balance or the scope, each with what happened, why, and the options.

   5. <a id="5.5"></a>**Record.** Claude commits the playtest's links to `playtests/links/playtest-NN.txt` and adds the playtest to the log ([DV-03-D1](../Attachments/DV-03-D1%20Playtest%20log.md)), in the same change, per [AD-02](AD-02%20Working%20with%20branches%20and%20pull%20requests.md).

   6. <a id="5.6"></a>**Review the unit points.** Claude runs `npm run stats` over the playtests at the current rules and works out which units look over- or under-priced, per [DV-03-M2](../Attachments/DV-03-M2%20Machine%20instructions%20for%20evaluating%20unit%20point%20values.md). It posts the table and any proposed changes on the standing unit points issue for the project lead. When the project lead approves a change, Claude makes it per [DV-01](DV-01%20Making%20and%20testing%20game%20changes.md) (a points change alters games in progress, so `LINK_VERSION` goes up) and records it in the log.

   7. <a id="5.7"></a>**Address the findings.** When the project lead asks, Claude fixes the bugs and small items per [DV-01](DV-01%20Making%20and%20testing%20game%20changes.md), checks them in a browser at desktop and phone width, and merges them when the project lead says so. A finding Claude cannot reproduce is reported with what was checked and the likely cause, not closed as fixed. "Needs guidance" items wait for the project lead's decision, and each decision is made as its own change.

   8. <a id="5.8"></a>**Close the loop.** The next playtest asks about each change made since the last one, in its survey's "This version" questions. The report issue is closed when its findings are filed, and each findings issue when its items are resolved, per [AD-01](AD-01%20Creating%20and%20resolving%20GitHub%20issues.md).

6. # <a id="6"></a>References

   1. <a id="6.1"></a>[AD-01](AD-01%20Creating%20and%20resolving%20GitHub%20issues.md): Creating and resolving GitHub issues

   2. <a id="6.2"></a>[AD-02](AD-02%20Working%20with%20branches%20and%20pull%20requests.md): Working with branches and pull requests

   3. <a id="6.3"></a>[AD-03](AD-03%20Publishing%20the%20live%20site.md): Publishing the live site

   4. <a id="6.4"></a>[DV-01](DV-01%20Making%20and%20testing%20game%20changes.md): Making and testing game changes

   5. <a id="6.5"></a>[QA-01](QA-01%20Writing%20and%20maintaining%20Battle%20Lines%20standard%20operating%20procedures.md): Writing and maintaining Battle Lines standard operating procedures

7. # <a id="7"></a>Attachments

   1. <a id="7.1"></a>[DV-03-D1](../Attachments/DV-03-D1%20Playtest%20log.md): Playtest log

   2. <a id="7.2"></a>[DV-03-M1](../Attachments/DV-03-M1%20Machine%20instructions%20for%20running%20a%20playtest.md): Machine instructions for running a playtest

   3. <a id="7.3"></a>[DV-03-M2](../Attachments/DV-03-M2%20Machine%20instructions%20for%20evaluating%20unit%20point%20values.md): Machine instructions for evaluating unit point values

   4. <a id="7.4"></a>[DV-03-T1](../Attachments/DV-03-T1%20Tester%20brief%20template.md): Tester brief template

   5. <a id="7.5"></a>[DV-03-T2](../Attachments/DV-03-T2%20Playtest%20survey%20template.md): Playtest survey template

   6. <a id="7.6"></a>[DV-03-T3](../Attachments/DV-03-T3%20Playtest%20report%20template.md): Playtest report template
