# Rugby Manager - Rework Plan

What changes in the existing codebase, and the plan-mode prompts to get there. Run these in order. Each is a separate plan-mode session.

## What survives untouched

Project setup and tooling, the ESLint boundary and determinism rules, the seeded RNG, the schemas-as-source-of-truth pattern with branded IDs, save/load and migrations, `assertWorldIntegrity`, the match event log architecture, matchday 23 selection (demoted to auto-pick), and the age-curve development maths.

## What changes

| Area | Now | Target |
|---|---|---|
| Attributes | 23 attributes, 1-20 | 10 attributes, 0-99 |
| Overall rating | Stored (`currentAbility`) | Derived from attributes |
| Training | 4 abstract focuses | Named drills, split backs/forwards |
| Fatigue | Single concept | Fitness (long-term) + Energy (in-match) |
| Staff | 3 categories | 4 (add fitness trainers) |
| Market | Transfer fees, mid-contract buying | Contract expiry and pre-contract only |
| Injuries | Match events only | Persistent, with duration and recovery |
| Tactics | None | Four axes with a counter matrix |
| Selection | Automatic | Manual, with auto-pick, goal kicker, captain |
| Contracts | Wage-based | Wage, length, start date, response time |

## What gets built new

Season calendar and day advancement, league tables, cup pools and knockouts, applying match results to the world, international windows and availability, the news feed, season-end summary, character creation, state management, and the entire UI.

---

## Prompt 1 - Data model rework

```
Read the revised design brief (rugby-manager-design-brief-v2.md) and the code
style guide. This supersedes the original brief. Do not write code yet.

Plan the data model rework. This is a breaking change to schemas and world data,
and no UI exists, so prioritise correctness over migration convenience.

1. Replace the 23-attribute 1-20 scale with the 10-attribute 0-99 model from the
   brief: six general attributes for all players, four forward-specific, three
   back-specific.
2. Remove stored currentAbility. Add a derived overall rating computed from
   attributes, weighted by position.
3. Add fitnessTrainer as a fourth staff category.
4. Split the single fatigue concept into Fitness (persistent, 0-100, on the
   player) and Energy (in-match only, not persisted).
5. Add persistent Injury state: player id, days remaining, severity.
6. Add internationalEligibility to Player.
7. Add TacticSet, NewsItem, and Manager entities per the brief's data model
   sketch.
8. Remove the promised-squad-position term from contracts. Add start date and
   response deadline to NegotiationOffer.
9. Retain club facilities and reputation as schema fields, unwired.
10. Regenerate the stub world data for the three existing clubs against the new
    schemas.

Bump the save version and write the migration. Update assertWorldIntegrity for
the new relationships.

Show me every file you intend to change and what the new schemas look like.
```

## Prompt 2 - Recruitment model replacement

```
Read the revised design brief. Do not write code yet.

The current market module models football-style transfers: fees, valuations, and
buying players who are under contract. Rugby does not work this way and the brief
replaces it entirely.

Plan the replacement:
1. Remove transfer fees and mid-contract acquisition.
2. Players become available only as their contracts approach expiry. Pre-contract
   agreements can be signed in advance of expiry.
3. Negotiation terms are wage, contract length, start date, and response time.
   The target responds after a delay rather than immediately.
4. Wage demands scale with derived overall rating; the existing contract affects
   willingness to move.
5. AI clubs compete for the same out-of-contract players.
6. No salary cap and no squad size limit. Club finances are the only constraint.

Keep the parts of the existing valuation maths that still apply to wage
expectations. Delete what only served the fee model.

Show me the plan with every file you intend to change.
```

## Prompt 3 - Tactics and match engine update

```
Read the revised design brief, especially the Tactics Matrix section. Do not
write code yet.

The match engine stays result-plus-box-score-plus-event-log. It does not become
live or interactive. Plan these changes:

1. Add TacticSet as an input to simulateMatch: attack, defence, breakdown,
   gameplan.
2. Implement tactics as a matchup matrix, NOT flat bonuses. Each option must be
   strong against some opposing choices and weak against others, using the
   starting matrix in the brief. Put every coefficient in config.ts so the matrix
   can be balanced in one file.
3. Gameplan acts as a variance and discipline multiplier rather than a counter.
4. Replace the old fatigue model with Energy: depletes over the match, degrades
   attributes as it runs down, drains faster for players with low Fitness.
   Captain drains more slowly.
5. Match output must write back persistent Fitness loss and any Injury with a
   duration.
6. Recalibrate against real rugby averages after the attribute scale change.
7. Give AI clubs sensible tactic selection so the matrix is exercised on both
   sides.

Randomness must remain: identical teams and identical tactics should still
produce different results across runs.

Show me the plan and the proposed structure of the tactics matrix in config.
```

## Prompt 4 - Season loop

```
Read the revised design brief. Do not write code yet.

Plan the season loop. This is the phase that makes the game playable end to end.

1. A real-calendar season for 2025/26 covering URC, Premiership, Top 14,
   Champions Cup and Challenge Cup, with fixtures on their real dates.
2. Day-by-day advancement: advanceDay simulates every fixture scheduled that day
   across all competitions.
3. Halt conditions that stop advancement, per the brief's core loop section.
4. League tables with each competition's real points system, bonus points and
   tiebreakers. Cup pools and knockouts using the real draw.
5. Applying results: table movement, fitness loss, injury countdowns ticking down
   daily, player development accruing.
6. International windows: flagged players unavailable for club fixtures during
   the window, while leagues continue.
7. Season end: statistics summary, plus a final negotiation window for expiring
   contracts.
8. The simulateSeason integration test from the code style guide - run a full
   headless season and assert consistent tables and plausible statistics.

Show me the plan with every file you intend to create.
```

## Note on data

Prompts 1-4 run against the existing three-club stub data. Expanding to the full
five-competition dataset is a separate content task, and the hardest part of it
is that player attributes do not exist as public data anywhere. That needs a
generator (deriving baselines from position, age, caps, club tier, minutes) plus
manual tuning for prominent players. Decide on that approach before scaling the
dataset up.
