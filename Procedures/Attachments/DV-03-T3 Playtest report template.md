# DV-03-T3: Playtest report template

The organiser posts the report as an issue titled "Playtest {NN}: {players and the main thing tested} (version {link version})", per the "Machine instructions for running a playtest" ([DV-03-M1](DV-03-M1%20Machine%20instructions%20for%20running%20a%20playtest.md)) §6.2. Start and end it as every issue Claude posts does, per [AD-01](../SOPs/AD-01%20Creating%20and%20resolving%20GitHub%20issues.md) §5.6. Keep it short: the details go in the findings issues.

---

# Playtest {NN}: {title} (version {link version})

**Date:** {date} · **Build:** the live site at main {commit} (version {link version}: {the changes since the last playtest, with their issues}) · **Organiser:** Claude

## Setup

| | {Tester A} | {Tester B} | … |
|---|---|---|---|
| Persona | | | |
| Device | | | |
| Army | | | |

**Game:** {era}, {map size} map, {scenario} ({objectives}), {rounds} rounds, {points} points, {deck} deck. {Who set it up.} Turn order: {order}.

## Result: {scores, and who was knocked out in which round}

- {Three to five lines: how the battle went, round by round, and what decided it.}

## Surveys

| | Clarity | Playability | Fun |
|---|---|---|---|
| {Tester} | | | |

{One or two lines: what the scores say, compared with the last playtest.}

## What this version changed

- {For each change since the last playtest: whether it was used, and whether it worked.}

## Findings, filed separately

- Bugs: #{bugs issue}.
- Small items: #{small items issue}.
- Needs the lead's decision: #{guidance issue} ({the questions, in a few words}).
- Unit statistics and points: on #{unit points issue}.

## Links

The battle's links are in `playtests/links/playtest-{NN}.txt`; {all verify by replay, or which don't and why}.
