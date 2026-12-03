# DV-03-M1: Machine instructions for running a playtest

1. <a id="1"></a>Always review and follow the most recent version of these instructions.

2. <a id="2"></a>Scope

   1. <a id="2.1"></a>Apply these instructions when the project lead asks for a playtest, per [DV-03](../SOPs/DV-03%20Running%20and%20evaluating%20playtests.md). You are the organiser: you plan the battle, brief the testers, carry the links between them and write up what happened. You do not play.

3. <a id="3"></a>Planning

   1. <a id="3.1"></a>Confirm the request is tracked, per the "Machine instructions for tracking requests with issues" ([AD-01-M3](AD-01-M3%20Machine%20instructions%20for%20tracking%20requests%20with%20issues.md)). The playtest is tracked by its report issue (§6.2); fixes it leads to are tracked by their own issues.

   2. <a id="3.2"></a>Check that the last merge has published to the live site ([AD-03](../SOPs/AD-03%20Publishing%20the%20live%20site.md)), and note the commit and the link version the live site plays.

   3. <a id="3.3"></a>Read the playtest log ([DV-03-D1](DV-03-D1%20Playtest%20log.md)). Take the next playtest number, and choose per [DV-03](../SOPs/DV-03%20Running%20and%20evaluating%20playtests.md) §4.3, from what has been played least lately: the number of players, their personas and devices, the era, the scenario, the map size, the objectives, the rounds, the point limit and the deck. Anything the project lead asked for comes first. Make sure that over the series every army is fielded: when one hasn't been, ask a tester's persona to favour it, without telling them which units to buy.

   4. <a id="3.4"></a>List what changed since the last playtest (the issues closed since then), to make the survey's "This version" questions.

   5. <a id="3.5"></a>Make a playtest folder in your scratch space with a folder for each tester (A, B, …), each holding a browser profile folder and a screenshots folder.

4. <a id="4"></a>Starting the testers

   1. <a id="4.1"></a>Run `npm run build` in the repository (the playtest tools use `dist/`).

   2. <a id="4.2"></a>For each tester, start a browser driver in the background, on its own port: `node scripts/playtest/driver.cjs <port> <profile folder> <screenshots folder>`, adding `phone` for a phone tester, `phone-turned` for a phone held sideways or `tablet` for a tablet (all with touch). A tester's browser keeps their event-card secrets, so it must stay the same browser, with the same profile, for the whole battle.

   3. <a id="4.3"></a>Write each tester's brief from the tester brief template ([DV-03-T1](DV-03-T1%20Tester%20brief%20template.md)), filling in the persona, the device, the port, the number of players and the save-link command, with the repository's full path (testers don't work in it): `node <repository>/scripts/playtest/save-link.mjs <port> <tester folder>/next-link.txt <playtest folder>/links.txt`.

   4. <a id="4.4"></a>Start one Claude agent for each tester, in the background, with its brief. Testers must not see the repository's source or each other's notes.

   5. <a id="4.5"></a>Tell the host (the first tester, or whoever the persona suits) to set up the game you planned on the live site's new-game page with the players' names in order, and to save the first link. Turn order is random: the page says who moves first.

5. <a id="5"></a>Carrying the links

   1. <a id="5.1"></a>When a tester has saved their link, run `node scripts/playtest/relay.mjs <playtest folder> <from> <to> "<note>"`: it copies the link to the next tester's `your-link.txt`, logs it, adds your note to the organiser's log, and prints whose turn it is and the scores. The note says in a line what the turn did, with anything that looked wrong.

   2. <a id="5.2"></a>Then message the tester whose turn it is: the round, that their link is in `your-link.txt`, to play the turn and save the link, and to reply with a one-line summary. After a Hold back the same tester may move twice in a row: send them their next turn at once. When the battle ends, send the final link to every tester.

   3. <a id="5.3"></a>When a tester's reply reports a problem, look at the screenshot or the page they describe, reproduce it on the live site if you can, and note it in the organiser's log with the round and the device. Don't fix anything during the battle.

   4. <a id="5.4"></a>When a tester is knocked out, send them the survey (§5.5) then, and send them each later link to watch, as players would be.

   5. <a id="5.5"></a>Ask for each survey from the template ([DV-03-T2](DV-03-T2%20Playtest%20survey%20template.md)), with the "This version" questions filled in from §3.4, to be written to the tester's `survey.md`.

6. <a id="6"></a>Evaluating and reporting

   1. <a id="6.1"></a>Run `node scripts/playtest/verify-replays.mjs <playtest folder>/links.txt`. Every link should verify; note any that don't.

   2. <a id="6.2"></a>Write the report from the template ([DV-03-T3](DV-03-T3%20Playtest%20report%20template.md)) and post it as an issue titled "Playtest NN: …", per the "Machine instructions for identifying and posting issues" ([AD-01-M2](AD-01-M2%20Machine%20instructions%20for%20identifying%20and%20posting%20issues.md)).

   3. <a id="6.3"></a>Go through the organiser's log, every tester's notes and every survey, and file each finding once, in three issues: "Bugs found in playtest NN", "Small items from playtest NN" and "Needs guidance: …" (the questions for the project lead, each with what happened, why it matters, and the options). Name the tester, the round and the device for each, and quote testers where their words say it best. Link the three from the report.

   4. <a id="6.4"></a>Copy `links.txt` to `playtests/links/playtest-NN.txt` in the repository, add the playtest to the log ([DV-03-D1](DV-03-D1%20Playtest%20log.md)), and commit both, naming the report issue, per [AD-02](../SOPs/AD-02%20Working%20with%20branches%20and%20pull%20requests.md).

   5. <a id="6.5"></a>Review the unit points per the "Machine instructions for evaluating unit point values" ([DV-03-M2](DV-03-M2%20Machine%20instructions%20for%20evaluating%20unit%20point%20values.md)).

   6. <a id="6.6"></a>Stop the browser drivers and the tester agents.

7. <a id="7"></a>Provide a concise summary of activities performed and issues encountered when performing these instructions: the result and the survey scores, the findings filed (with links to the issues), the questions waiting for the project lead, and the unit points proposal.
