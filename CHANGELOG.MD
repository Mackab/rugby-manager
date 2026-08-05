# Changelog

All notable changes to this project, most recent first.

## [Unreleased]

## 2026-08-06 — The dataset is placeholder, and the docs said otherwise
No code or data changed here. What changed is what the repo claims about the
data it ships, which was false.

Reading `scripts/source/rosters/leinster.json` turns up players who had left the
club or retired before the 2025/26 season began. Chasing it down: there is no
importer, no scrape and no citation anywhere in the repo. All 40 roster files
were written out from an LLM's recall of rugby union and committed in a single
pass (`8c8ff04`), and never checked against anything.

### Fixed (documentation)
- **The "what is real and what is not" claims are withdrawn.** The header in
  `scripts/buildWorld.ts` and the matching ROADMAP section both listed the 40
  clubs, every competition format, the Champions Cup pool draw and *every
  player's name, position, age and nationality* as **Real**, with only the
  0-99 rating marked as authored judgement. That split was itself the problem:
  it read as though provenance had been tracked field by field, when only the
  rating claim was ever true. Both now describe where the data actually came
  from, ordered by how much to trust it — season-specific facts (squads, ages,
  the pool draw, round weekends) are placeholder, structural facts (leagues,
  points systems, playoff shapes) are probably right but unverified, ratings are
  judgement, pairings are generated.
- **CLAUDE.md said "real player rosters are used".** Now says the dataset is
  placeholder whatever it looks like, and warns against "correcting" a roster
  from memory — doing that reproduces the same errors with fresh confidence.

### Added
- **A ROADMAP entry for replacing the rosters from a real source**, noting that
  it cannot be done from inside the repo, and that the alternative worth
  considering is a fictional dataset — which also removes the licensing problem
  distributing real names would create. The engine is data-agnostic either way.

## 2026-08-06 — Double-booked clubs, the lost season-end halt, and the goal kicker
Three defects from an external review, each with its regression test written and
confirmed failing before the implementation changed. Two were correctness bugs
that only bite on the shipped calendar, in situations the headless tests could
not structurally reach; the third was a brief requirement with nowhere to land.

### Fixed
- **A club could be scheduled twice on one day, and one of the two matches was
  played behind the manager's back.** Both European quarter-finals were authored
  on 2026-04-11 and both semi-finals on 2026-05-02, and the league round
  allocator was free to put a URC or Top 14 round on the same date — which it
  did, on both. (The allocator now also blocks each league's own playoff dates.
  That changes nothing today — every league's authored `lastRound` happens to
  precede its first playoff — but the coincidence was load-bearing, and moving
  one `lastRound` later would have built a colliding calendar in silence.)
  `ownFixtureOn` returns *one* fixture, so `advanceDay` halted on
  that one and simulated the other automatically: fitness, minutes, cards and
  injuries all landing twice on a side the manager picked once. Fixed at both
  levels. `leagueRoundDates` now blocks the European knockout weekends as well
  as the pool weekends, reading them off each cup's own `knockout.rounds` so
  moving a quarter-final clears the leagues off it and the two cannot drift.
  And a club playing twice in a day is now an error rather than a quiet
  half-simulation: `clubDateCollisions` is checked by `assertWorldIntegrity`
  over every fixture — which is what catches a **knockout tie drawn onto an
  occupied date**, since those ties do not exist in shipped content — and by
  `advanceDay` over each day after the bracket is drawn, so the clock stops on
  the day it would have been played.
- **The season-end halt was lost whenever the managed club played on the final
  day.** `playMatchDay` recomputed halts with `seasonEnded: false` and
  overwrote the ones `advanceDay` had raised, so a managed Top 14 finalist —
  the final is on 2026-06-27, the last day of the season — played the match,
  lost the halt, and the next advance rolled into an unauthored season and threw
  in `seasonFor`. `advanceDay` now holds season-end back while an own fixture is
  pending and `playMatchDay` raises it once the result is in.
- **`simulateSeason` never played a managed fixture on the season's last day.**
  Same root cause, found by looking for the shape: the loop guard was
  `day < lastDay`, and `advanceDay` moves the clock to the last day and raises
  the match-day halt in one step — so the loop exited before the auto-play branch
  ran and `endSeason` summarised a season missing its final. Invisible to the
  tests because the shipped-data run manages Leinster, who are done on 2026-06-20.
- **The test-world helper built worlds that double-booked clubs.** Its comment
  claimed cup rounds were offset from league rounds; they were spread on a
  different grid and coincided twice a season. The new integrity check found it.
  Cup dates are now nudged off any day a league is already using.
- **A match day dropped the rest of the day's halts.** `playMatchDay` recomputes
  halts by diffing the world either side of the match, and the day's other news
  is not in that diff: the market and the calendar both ran during `advanceDay`,
  so an offer answered that morning is settled in `before` and can never
  re-fire. Replacing the day's halts therefore lost `offer-answered`,
  `contract-expiring` and `international-window` on the one day of the week the
  manager is certain to be looking at the screen — and pressing advance again
  instead of playing lost them the same way. `mergeHalts` combines them,
  dropping only the match-day halt the result has just made stale.

### Changed (breaking)
- **Save version 6 → 7, an explicit refusal.** A save embeds its own
  `WorldState`, so a v6 career keeps the calendar it was created with — the one
  that put domestic rounds on the European knockout weekends. That world is
  exactly what the new integrity check rejects, so without a migration a v6 save
  would fail to load, and would otherwise have thrown mid-April when the clock
  reached the collision. It cannot be repaired in place either: correcting the
  calendar re-thinned every round date in all three leagues, so rounds a career
  had already played would move to dates it did not play them on. Following the
  v2 → v3 and v5 → v6 precedent, the migration refuses with an explanation
  rather than handing back a season nobody played. Nothing real is lost — the
  UI does not exist yet.

### Added
- **The manager can designate a goal kicker** (design brief v2, match day).
  `MatchOptions.homeGoalKickerId`/`awayGoalKickerId` and
  `PlayMatchDayInput.goalKickerId`. Optional throughout: omit it, or lose the man
  to a card, a substitution or an injury, and the best kicker on the field takes
  over — which is what happened for every kick before. No new RNG draw and no
  reordering of the existing ones, so a match with no kicker named is unchanged.

### Changed
- **The synthetic season's home-advantage band is banded for its sample.** It
  asserted the 0.50–0.65 range real rugby occupies over 78 matches, where that is
  about ±1.3 standard deviations — measured across a dozen seeds the rate sits at
  0.58 with a 0.49–0.68 spread, so the assertion was a coin flip that happened to
  land on the seed the file pins. The tight band stays where the sample supports
  it, in `world.test.ts`, over a 533-match season.

## 2026-08-05 — The 2025/26 season (stage B: the content)
Stage A built the season loop against a generated world. This is the world the
game actually ships: **40 clubs, 1,324 players, 200 staff, five competitions and
496 group fixtures**, replacing a stub of 3 clubs and 3 fixtures.

### Added
- **Five competitions with their real formats.** URC (16 clubs, 18 rounds, top 8
  → quarter-finals), Gallagher Premiership (10, 18, top 4 → semi-finals), Top 14
  (14, 26, top 6 with the top two given a bye into the semi-finals), Investec
  Champions Cup (24 in four pools of six, four rounds, top four per pool → round
  of 16) and EPCR Challenge Cup.
- **40 real clubs** across the three leagues, with real rosters — every player's
  name, position, age and nationality.
  > **Correction, 2026-08-06:** this claim was false. The rosters were never
  > checked against a source and contain players who had left or retired before
  > 2025/26. See the entry at the top of this file. The heading's "the *real*
  > 2025/26 season" should be read as "a plausible one".
- **`scripts/buildWorld.ts`** (`pnpm build:world`) generates the shipped JSON
  from compact one-line-per-player sources in `scripts/source/`. Fixtures are
  generated through the engine's own `scheduleGroupStage` rather than a copy of
  it, so the shipped calendar and a test calendar cannot diverge. The generated
  JSON is committed, so the game still loads plain data and a human can still
  hand-edit it.
- **`tests/data/world.test.ts`** — the content canary: every club can field a 23
  in every position, every pool partitions its entrants, nobody is entered in
  both European competitions, no club plays twice in a day, and **a full 2025/26
  season simulates end to end** with five winners, tables that reconcile, and
  scoring in the real band.
- `src/vite-env.d.ts`, so `import.meta.glob` typechecks.

### Changed
- **The Top 14's try bonus is a try _difference_, not a threshold.** The LNR
  awards it for winning while outscoring the opposition by three tries; a beaten
  side takes nothing however many it scored. That is a different rule from the
  URC's "four tries, win or lose", not the same rule with different numbers, so
  `LeaguePointsSystem` gained `tryBonusMode: 'threshold' | 'difference'`.
- **Knockout brackets can carry byes.** `KnockoutStage.byes` holds top seeds back
  to the second round, which is how the Top 14 works: third to sixth contest the
  barrages while the top two wait in the semi-finals. Without it the bracket
  would have to pretend the top two played a round they did not.
- **`loadWorld` globs the squad files** instead of importing them one by one. A
  hand-maintained list of forty imports is a file every new club has to remember
  to appear in, and forgetting leaves a club with an empty squad rather than an
  error. Sorted by path, so squad order is stable across machines.

### Fixed
Going from 3 clubs to 40 turned two linear scans into quadratic ones. Both were
invisible on the stub dataset and neither changes behaviour:
- **`proposeAiOffers` indexed its contract lookups.** It asks "is he
  approachable?" and "what would he sign for?" of every player at every position
  a club is short in, and each answer called `findContractForPlayer`, which
  scans all 1,524 contracts. `indexContractsByPlayer` builds the map once per
  call; `askingWageFrom` and `moveReluctance` now take it optionally.
- **`wageHeadroom` was hoisted out of the candidate loop.** It folds over every
  contract and live offer of a club and cannot change while candidates are only
  being *rejected*, so it is computed once and recomputed only when an offer
  actually commits money.

Together these took a full 2025/26 season from ~50s to ~20s, and the market
stress tests from over six minutes to five seconds. A rejected third change is
worth recording: capping each club to a 25-name shortlist was faster still, but
it broke a test that correctly insists a club with little headroom keeps looking
past the expensive names — the cheap player it can afford sits at the bottom of
a rating-sorted list. Truncating by rating quietly removed him.

### Fidelity
The dataset looks more authoritative than it is, so: club lists, competition
formats, points systems, playoff structures, the EPCR pool weekends and the
Champions Cup pool draw are real. **Player ratings are authored judgement** — no
public dataset scores these players 0-99 — and the ten attributes are derived
from the rating rather than typed out. **Fixture pairings are generated**: the
round weekends are real, the pairings within them are the seeded round-robin.

Two deliberate deviations, both recorded in the source data:
- The Challenge Cup's real 18 entrants include Black Lion and the Cheetahs, who
  play in none of the three modelled leagues. The other 16 are redrawn as four
  pools of four so every club plays the same number of pool matches.
- Its knockout takes the best 8 of its own 16 rather than 12 plus four dropping
  out of the Champions Cup; cross-competition qualification is not modelled.

## 2026-08-05 — The season loop (stage A: the engine)
The engine had a match simulator, a calendar, development, contracts and a whole
recruitment loop, and **nothing called any of it**. `applyMatchResult`,
`proposeAiOffers`, `resolveDueOffers`, `applyDueSignings`, `developPlayer` and
`dailyFitnessRecovery` were all pure, tested headless, and had zero production
callers. There was no clock, no standings, and no injury countdown — an injured
player was injured forever, because nothing decremented `injury.daysRemaining`.

This is the clock that calls them. Built and tested against a generated
multi-competition world, before the real 2025/26 dataset exists, so the engine is
provably content-agnostic. Save version 6.

### Added
- **`advanceDay`** (`/src/engine/season/advanceDay.ts`) — one day at a time,
  simulating every fixture across every competition. The order of operations is
  load-bearing and says so at the top of the file: injuries tick down and fitness
  recovers *before* the day's matches, so a lay-off ending today ends in time for
  today's team; knockout rounds are drawn *before* simulation, so a bracket
  falling today exists to be played; and the three market functions run in the
  order the market documents but does not enforce — propose, resolve, sign.
- **`playMatchDay`.** The managed club's fixture is deliberately not simulated by
  the loop. `advanceDay` halts on it and then *refuses to move* until it is
  played, however many times it is called — skipping past would quietly forfeit
  the match. This is the only way through.
- **Halt conditions** (`/src/engine/season/halts.ts`) as a discriminated union,
  one variant per line of the brief's core loop. Every one is found by **diffing
  the world either side of a day** rather than by a `notified` flag on each
  contract, offer and injury: a stored flag is a second truth that has to be
  cleared correctly on every path that could re-raise it, and gets out of step the
  first time one doesn't. "Final months" means `MARKET.approachWindowDays`, the
  same rule the market uses — so the day you are warned is the day rivals may
  approach him.
- **League and pool tables** (`/src/engine/season/standings.ts`), **derived and
  never stored**. A table is a pure function of its results; storing one creates
  a second truth that can drift and needs a migration. Both rugby bonus points
  are per-competition, so the URC's four tries and seven-point margin and the
  Top 14's three and five are data, not code.
- **Tiebreakers** applied in the order a competition lists them, with
  `headToHead` re-folding a sub-table over just the tied clubs' mutual fixtures —
  it cannot be read off a row, because a row is a total over the whole table.
  Club id is the final unlisted tiebreaker, so two identical rows still order
  deterministically (§5).
- **Fixture scheduling** (`/src/engine/season/scheduling.ts`) by the circle
  method, shuffled through the seeded RNG first so a club does not open against
  the same opponent every season, with home and away alternating so a club's home
  matches spread through the phase.
- **Cup pools and knockout brackets** (`/src/engine/season/knockout.ts`). The
  bracket *spec* is authored on the competition; the fixtures cannot be, because
  a quarter-final's participants are unknown until the pools finish and
  `Fixture.homeClubId` is not nullable — so the loop draws each round when its
  feeder results are in, which is also how EPCR does it. Seeding is 1v8/2v7 with
  the higher seed hosting, and winners carry their original seed forward so the
  bracket stays seeded to the final.
- **Injury countdowns, daily fitness recovery and monthly development slices**
  (`/src/engine/season/dailyEffects.ts`) — the three things the engine already
  knew how to compute and never did.
- **Season end** (`/src/engine/season/seasonEnd.ts`): a statistics summary, and
  then a final negotiation window that deliberately releases nobody. The window
  only means something if the manager can still act in it, so
  `releaseExpiredContracts` is a separate step.
- **`simulateSeason`** and its integration test — the canary the code style guide
  asks for (§9). 28 assertions in three kinds: completeness (every fixture
  played, every club playing the right number), reconciliation (points for equals
  points against, and each club's total rebuilt match by match independently of
  the fold that produced it), and plausibility (~20-32 points and 2.5-4 tries a
  side, 50-65% home wins, under 6% draws). Plus determinism: the same seed
  replays to an identical `rngState` and identical tables.
- `tests/helpers/testWorld.ts` — a shared world builder, overdue. Every existing
  test re-derived its own world with file-private helpers, duplicated across five
  files, and a season test needs enough clubs to fill pools.

### Changed
- **Development runs monthly, not once a season.** A slice is a fraction of an
  attribute point, so `Player.developmentCredit` banks the remainder and only
  whole points are ever spent — rounding each slice would throw away everything
  under half a point twelve times a year and a fringe player would never develop
  at all. Minutes reach `developPlayer` *annualised*, so an early slice is not
  systematically under-credited against a saturation figure pitched at a whole
  season.
- **`developmentContextForClub` reads the drills off `club.training`** rather
  than taking them as an argument, so a caller cannot develop a squad against a
  schedule its club never ran.
- **`MatchOptions` gains `homeSquad`/`awaySquad`.** The manager picks his own 23
  (design brief v2), and the match-day halt exists precisely so he can — which
  needs somewhere to hand the teamsheet back in. Omit it and the existing
  auto-pick runs unchanged, so no calibration moves.
- **Competitions describe their own format.** `groupStage` (pools or one implicit
  group, rounds, round dates, points system, tiebreakers) and `knockoutStage`
  (qualifiers, seeding, rounds). `pointsSystem` moved onto `groupStage` so a
  cup's pool scoring is expressible.
- Training focus and drill enums moved into `/src/data/schemas/training.ts`.
  They were `keyof typeof` over the config tables, which inverts §6 — schemas are
  the contract. The tables are now `Record<TrainingFocus, …>`, so a drill the
  schema names and the table misses is a compile error rather than an `undefined`
  lookup that reads as "no effect".
- `assertWorldIntegrity` gained the checks the loop would otherwise discover the
  hard way: a round with no date, a bracket that never narrows to one tie, a club
  drawn into two pools of the same cup, and a fixture whose `groupName` matches
  no pool — which is the quiet one, since it plays, files a result, and counts
  towards no table at all.

### Fixed
- **The managed club no longer gets a free rest day on its own match day.**
  Its fixture is held back for a teamsheet, so nobody in it appeared in the
  day's results, and the rest-day credit went to it anyway — then `playMatchDay`
  spent fitness from the inflated figure. Worth ~8 fitness a match, thirty times
  a season, to the one club with a manager behind it, while every club that
  actually played lost fitness normally. Squad rotation only means something if
  fatigue applies to the human's squad too. Caught reviewing this diff; there is
  a regression test.

### Deliberately deferred
- **Nothing raises a `scout-report` halt.** Scouting behaviour is its own phase.
  The variant exists because the brief lists it as a halt condition and adding it
  later would touch the union and every exhaustive switch over it anyway.
- **A drawn knockout tie is resolved by tries, then the higher seed.** The match
  engine has no extra time and is calibrated; adding one is a match-engine
  rewrite, not a tuning change. Documented and deterministic rather than a hidden
  coin flip inside the simulation.
- **No player ageing or retirement.** Out of scope for v1, and v1 ships a single
  season.
- **v5 → v6 refuses rather than converting**, following the v2 → v3 precedent.
  Most of what v6 adds could be defaulted honestly; a competition format cannot.
  A v5 competition records a points system and nothing about rounds, dates, pools
  or brackets, so defaulting one hands back a career whose remaining fixtures
  belong to a different season than its played ones.
- **The real 2025/26 dataset is stage B.** The shipped world is still three clubs
  and three fixtures; the season loop is tested against a generated world.

## 2026-08-05 — Tactics wired into the match engine
The matchup matrix has existed in `config.ts` since the v2 rework and was
imported by nothing. This connects it, gives Energy somewhere to land, and adds
the write-back that turns a match into something that happened. The match is
still a result, a box score and an ordered event log — nothing here makes it
live or interactive. Save version 5.

### Added
- **`TacticSet` reaches the simulator.** `MatchOptions` gains `homeTactics` and
  `awayTactics`; omit either and `chooseAiTactics` picks for that club, so an
  AI-versus-AI fixture needs nothing from the caller. `MatchResult` records what
  both sides played — an AI club's choice is made inside the simulation and
  would otherwise be unrecoverable.
- **The matrix, in one `TACTICS` block** (`/src/engine/config.ts`), replacing
  four scattered constants. Every coefficient in the game is now in one place:
  the two matrices, what each breakdown choice costs, the gameplan effects, the
  attack shapes that bend the box score, the AI's weighting, a global
  `influence` dial that collapses the whole thing to 1.0 at zero, and a clamp on
  the compounded swing.
- **`tacticalMultipliers`** (`/src/engine/match/tactics.ts`) combines the axes
  multiplicatively, so reading the opposition right compounds instead of
  averaging out. `assertMatrixBalanced` proves every row *and* column of the
  attack-versus-defence table averages 1.00, mirroring `assertWeightsNormalised`
  for the overall-rating weights.
- **`chooseAiTactics`** (`/src/engine/match/aiTactics.ts`) picks from where a
  club's advantages lie against this particular opponent — no peeking at their
  choice, since both sides commit before kickoff. Weighted, not deterministic,
  so a season covers the matrix rather than four cells of it.
- **`applyMatchResult`** (`/src/engine/match/applyMatchResult.ts`) spends the
  fitness the match reported and puts the injured in the treatment room with a
  duration, physio quality applied as the lay-off lands. Pure, immutable,
  called by nothing yet — the day loop is Phase 4.
- **Automatic substitutions.** From around the hour the tiredest man comes off.
  The brief rules out intervening in a live match, not substitutions themselves,
  and without them the bench was reserve cover for injuries only — a matchday 23
  was really a 15 and Energy had nowhere to bite.
- `randomNormal` (Box–Muller) in `/src/engine/rng`. Everything else there
  samples uniformly, which is right for "did this happen" and wrong for "how
  well is this side playing today".

### Changed
- **Gameplan is variance, not an edge.** Each side draws a form multiplier once
  before kickoff, with a spread its gameplan sets. Drawn per *match*, not per
  possession: sixty independent jitters average out and would leave the spread
  of final scores almost untouched, which is the one thing the axis exists to
  move. Aggressive also concedes ~60% more yellow cards than defensive.
- **Energy reaches more of the match.** Condition now drags `discipline` (a
  tired side gives away what it was holding on to at half time) and the goal
  kicker individually (a fly-half kicking in the 78th is not the one who
  started). `fullMatchDrain` 55 → 85, so eighty minutes actually costs
  something.
- **Low fitness is a slope, not a cliff.** Both the energy drain and the injury
  risk scaled off a threshold at fitness 35, which meant a player at 36 lasted
  exactly as long as one at 99 and then fell off a ledge. Both now taper
  linearly from full fitness, which is what the brief describes and what makes
  conditioning worth managing rather than a pass/fail check. This also connects
  `INJURY.riskMultiplierAtZeroFitness` (formerly `lowFitnessRiskMultiplier`),
  which existed in config and was referenced nowhere.
- **Recalibrated against top-flight European club rugby.** Over 3,000
  simulations across every fixture and its mirror image: **26.6 points and 3.23
  tries a side, 71.7% conversions, 1.79 penalty goals, 1.07 yellows and 0.08
  reds a match, 1.16 injuries, 6.1 replacements a side, 57.5% home wins, 1.8%
  draws**, home advantage worth 3.8 points. The statistical-sanity suite now
  runs mirrored fixtures — the stub world has Leinster away in two of its three,
  so the old single-fixture measure was reading Leinster, not home advantage —
  and its bands are ±15% of the real figures rather than "somewhere between 12
  and 40 points".
- Scrum and lineout counts moved out of `simulateMatch` into `MATCH` and
  repitched at the real thing: about a dozen scrums and two dozen lineouts.
- Injury cover and fatigue replacements share one `bringOnReplacement`, which
  takes cover from the same unit where the bench has any. Previously an injury
  brought on whoever was first on the bench, so a prop could be replaced by a
  scrum-half.

### Fixed
Found by code review of this change, all of it silent — nothing crashed, and
every one of these left a perfectly valid world behind.

- **An impatient offer could be accepted.** `resolveDueOffers` weighed every
  live offer when the target made his mind up, including ones whose deadline
  was shorter than his thinking time. Those must always lapse unanswered — it
  is the whole point of the deadline being a term the club sets — but a rival's
  decision date landing first pulled him into a decision while the doomed offer
  was still on the table, and the biggest number won. Reachable with default AI
  parameters (`minDeadlineDays` 10 against a thinking time of up to 14).
- **A substitution used to be free.** Team ratings were computed once at
  kickoff and never re-read, so a replacement inherited the quality of the man
  he came on for and brought fresh legs with him. Naming your eight worst
  players on the bench was strictly better than naming your eight best. Ratings
  are now re-read from whoever is on the field, by every mutator that changes
  it.
- **AI clubs read the venue as squad shape.** `chooseAiTactics` was handed
  ratings with home advantage already folded in. It lands on attack, defence
  and set piece but not on kicking or discipline, so the home side concluded it
  could not kick and was a runaway favourite — against everyone, everywhere. It
  picked `kicking` 5.7% of the time at home and 67.7% away. It now reads the XV
  alone.
- **`applyMatchResult` was not idempotent and left the fixture untouched.**
  Applying a match twice spent the fitness twice and landed every injury again;
  nothing in the repo wrote `fixture.resultId` or `status`, so a day loop had no
  way to tell a played fixture from an unplayed one. It now marks the fixture
  and returns the world unchanged on a second application.
- **Replacements matched unit, not position**, despite the comment promising a
  prop for a prop. With the bench ordered HK, PR, PR, LO, FL, the reserve hooker
  covered the first forward off and specialist front-row cover got burned on a
  second-row shirt.
- **`TACTICS.influence = 0` did not fully disable tactics.** `formSpread` was
  the one multiplier that skipped the influence dial, so the gameplan axis
  stayed live with everything else switched off.
- `randomNormal`'s doc claimed one underlying draw; it takes two.

### Removed
- `TeamRatings.fitness`, a mean of the XV's stamina that nothing read.
  Per-player stamina already drives the drain directly.

## 2026-08-05 — Recruitment: competing clubs, response deadlines, signings
The data-model rework earlier today deleted the fee machinery. This completes
the replacement it left behind: what makes a player hard to sign, rival clubs
chasing the same signature, and a pre-contract turning into a squad member.
Save version 4.

### Added
- **Willingness to move** (`/src/engine/market/willingness.ts`). `wageForClub`
  says what a player is worth in the abstract; `askingWageFrom` says what *this*
  player wants from *this* club. The ask is marked up by how long his current
  deal has left, the standing gap between his club and the suitor, and whether
  he is first choice at his position — then floored at his current wage, because
  nobody takes a pay cut to move. Re-signing is priced as a renewal instead, so
  loyalty and the renewal uplift can't charge twice for the same idea.
- **AI clubs recruiting** (`/src/engine/market/aiRecruitment.ts`).
  `proposeAiOffers` finds positions where a club lacks cover for next season and
  bids for the best approachable player it can afford. One roll per club per day,
  so the market plays out over weeks rather than resolving on the first
  afternoon — which is what leaves the manager time to be outbid.
- **Competing offers.** `resolveDueOffers` groups every live offer by target: as
  soon as the first reaches its decision date he weighs them all together, signs
  for the best, and turns the rest down naming the club that got him. Answering
  them one at a time would have him accept a mediocre bid on Tuesday and a
  better one on Thursday.
- **Signings** (`/src/engine/market/signings.ts`). `applyDueSignings` turns an
  accepted pre-contract into a contract *and* moves the player in one step —
  `assertWorldIntegrity` requires a contract's club to be the club its subject
  plays for, so doing either alone would produce a world that fails its own
  checks. `signed` is a terminal offer status, which makes it idempotent without
  deleting the negotiation.
- `addGameDays` and `daysBetweenGameDates` in the calendar, plus `withdrawOffer`
  and `committedWagesPerWeek`.

### Changed
- **Response time is now a term the club sets.** An offer carries
  `responseDeadlineDays`; the target carries his own hidden `decisionDate`,
  driven by his standing. Squeeze a wanted player for a fast answer and the
  offer lapses unanswered however good the money — and give him a long window
  and a rival has time to gatecrash. Previously the engine decided the wait and
  the club had no say.
- **Approachability is measured in days, not whole seasons.** `isExpiring` asks
  whether a deal is inside its final ~six months, so a player with ten months
  left and one with ten days left are no longer equally gettable. This is also
  the predicate behind the brief's "contract entering its final months" halt.
- **Wage headroom counts commitments, not just contracts.** Wages promised to
  live offers now reduce it, so a club cannot open ten negotiations it could
  honour only if nine of them failed. With no salary cap and no squad size
  limit, this is the one thing that ever says no. An offer is measured by what
  it adds to the bill, so a renewal commits only the rise — a club at its
  ceiling can still re-sign its own players.
- Date arithmetic rolls across the season boundary. The old local `addDays` in
  negotiation produced a day 400 for anything counted from late in a season,
  which then converted to a real date outside it.
- `makeOffer` now also refuses a renewal that would overlap the deal it
  replaces, a second offer from a club that already has one on the table, and
  any approach to a player who has already agreed terms elsewhere.

### Fixed
- Save version 4, with a real v3 → v4 conversion (not a refusal): the old
  `responseDueDate` becomes the target's decision date, and the club's deadline
  is read back off it, so in-flight negotiations answer on exactly the day they
  would have.

## 2026-08-05 — Data model rework for design brief v2
`rugby-manager-design-brief-v2.md` supersedes the original brief and changes
the domain model substantially. Taken as one breaking change while no UI and no
real saves existed, so correctness was prioritised over migration convenience.

### Changed
- **Attributes**: 23 on a 1-20 scale become 10 on 0-99, modelled as a
  discriminated union on `unit` — forwards carry scrummaging, lineout,
  carrying and breakdown; backs carry passing, kicking and ball handling; both
  share six general attributes. Reading a back's scrummaging is now a compile
  error rather than a meaningless zero.
- **Positions**: 13 codes collapse to 10, grouping close variants (props,
  locks, centres). A player has one position; a teamsheet still has 15
  jerseys, which stay a separate concept.
- **Overall rating is derived, never stored.** `currentAbility` is gone;
  `calculateOverall` weights attributes per position, and those weights are
  asserted to sum to 1 so ratings stay comparable across positions. This
  closes the known simplification recorded in ROADMAP — development now moves
  attributes and the rating follows, instead of the two drifting apart.
- **Condition splits in two**: Fitness is persistent on the player, Energy is
  in-match only and never persisted. Matches report `minutesPlayed` and
  `fitnessDeltas` rather than mutating anyone.
- **Recruitment loses transfer fees entirely**, matching rugby's actual model.
  `TransferOffer` becomes `NegotiationOffer` with a start date and a response
  deadline; a player can only be approached once his deal is expiring, and a
  pre-contract cannot begin before it ends.
- Contracts cover staff as well as players, through a subject union.
- Club finances reshaped to a weekly wage budget and available funds; board
  expectations dropped as v2 scope. Facilities and reputation are retained as
  schema fields but nothing reads them, which the schema now says out loud.
- `Manager` reshaped to name, age, nationality, background and club.
- Save version 3.

### Added
- Persistent injuries with a duration in days and a severity, embedded on the
  player rather than kept as a separate keyed collection — a standalone record
  would need its `playerId` to agree with the player it hangs off, and
  embedding makes that disagreement unrepresentable.
- `internationalEligibility` on Player, international windows on Season, and
  squad selection that leaves released players out.
- Season entity and real-calendar fixtures for 2025/26. `realDate` is
  authored, `date` is derived by `loadWorld` from the season anchor, and
  `assertWorldIntegrity` asserts the two agree. Date arithmetic is integer
  based rather than going through JS `Date`, which would drag in timezone
  behaviour that could shift a fixture across a day boundary.
- `TacticSet` and the tactics matchup matrix in `config.ts`. **The matrix is
  not yet wired into `simulateMatch`** — that is follow-up.
- `NewsItem`, `fitnessTrainer` as a fourth staff category, and staff quality
  helpers per category.
- Integrity checks for the new relationships: position/unit agreement, one
  contract per subject across players and staff, fixture date consistency,
  non-overlapping international windows, and offer deadlines.
- 172 tests, including new suites for the derived overall rating and the
  calendar.

### Removed
- `/src/engine/market/transfers.ts` in full — asking prices, offer evaluation
  and squad-cover reasoning all modelled club-to-club fee negotiation, which
  the game no longer has. Market value went with it; wage demands remain.

### Migration
- The v2 → v3 migration **refuses old saves** with an explanation rather than
  converting them. Nothing carries across faithfully: the attribute system,
  its scale, the position list and the entire transfer mechanic all changed. A
  best-effort mapping would fabricate attribute values nobody authored and
  return a save that looks migrated but is invented. Refusing is explicit,
  which is what the style guide asks for — silent breakage is what it forbids.

### Verification
Calibration held through the rewrite: 2,000 sims give ~24.2 points and ~2.81
tries a side, 78% conversions, 58.8% home wins, 2.1% draws, 0.86 yellows and
0.94 injuries a match — materially unchanged from before the attribute remap.

## 2026-08-04 — Phase 3: transfers and contracts
Completes Phase 3 (Squad Management).

### Added
- Player valuation (`/src/engine/market`). Market value rises steeply with
  ability and is shaped by age, unrealised potential, and contract length —
  a player in his final year is cheap because a buyer could simply wait.
  Wage demands track ability rather than value, so an ageing international
  still commands a salary after his transfer value has gone.
- Contract generation for the shipped squads, which ship without any. Expiries
  are staggered so a squad doesn't fall out of contract all at once, and
  `createNewGame` now generates them at kickoff — a world where nobody is
  contracted has no transfer market at all.
- Contract lifecycle helpers: `isExpiring`, `hasExpired`, `renewContract`
  (players ask for a rise to re-sign), `renewalAskingWage`, `weeklyWageBill`.
- AI transfer negotiation. A selling club's asking price is market value
  marked up by reluctance — whether the player starts, and whether anyone
  covers his position — and offers resolve to accepted / countered / rejected
  through the existing `TransferOffer` discriminated union. Clubs cannot
  accept fees the buyer can't afford.
- Contract checks in `assertWorldIntegrity`: no player under two contracts, no
  contract with a club the player doesn't play for, no deal ending before it
  starts.
- 33 market tests plus new-game and integrity coverage.

### Changed
- `createNewGame` now stores the RNG state left *after* world setup rather
  than the raw seed, so a resumed save continues the sequence instead of
  replaying the draws that built the contracts.
- Steepened the wage curve. A flat exponent paid every stub player like a
  star — they are nearly all internationals — and blew past any realistic
  salary cap. Top wages now sit near €571k/year and squad players near
  €113k/year, putting club bills at €7.8-10.7M/year, in range for the URC and
  Top 14 caps.

### Fixed
- `Club.budget.wageRemaining` had no defined unit and was set to figures that
  made no sense against weekly wages (€1.8M versus a €205k/week bill). It is
  now documented as weekly headroom, matching `Contract.wagePerWeek`, and the
  stub clubs carry plausible weekly values.

## 2026-08-04 — Self-review fixes
Found by reviewing the Phase 2 and Phase 3 commits.

### Fixed
- Replacements who left the field lost their match rating entirely. Ratings
  were collected from the starting XV plus whoever was still on the pitch, so
  a player who came on for an injury and was later carded appeared nowhere —
  81 missing ratings across 5,000 simulations. Every side now tracks who
  actually took the field.
- Player decline was mitigated by the club's *training* facilities rather than
  its medical facilities, so a good gym prolonged a 34-year-old's career.
  `DevelopmentContext` now carries both, with a `developmentContextForClub`
  builder so callers stop wiring the numbers up by hand.
- Possession share was computed once before kickoff from full-strength
  ratings, so a side reduced to fourteen kept winning the ball at the same
  rate. It is now recomputed per possession, and a card costs field position
  as well as defensive quality.
- Staged-reveal checkpoints lived in an object keyed `'20' / 'HT' / '60'`.
  JavaScript iterates integer-like keys first, so those came back as
  `20, 60, HT` and the backfill path could emit phases out of sequence. They
  are now an ordered array (`MATCH_PHASE_CHECKPOINTS`), and the backfill
  inserts at the right slot. Latent rather than live — unreachable at the
  current possession count, but the code read as if order were guaranteed.

## 2026-08-04 — Phase 3: player development and training
### Added
- Age-curve player development (`/src/engine/people`). Players below the peak
  band (27-30) climb towards their potential, hold through it, and decline
  afterwards. Rate is driven by the gap to potential, the club's facilities,
  its coaching staff, and minutes played. Pure functions — scheduling cycles
  is Phase 4 season-loop work.
- Training focus (physical / technical / mental / balanced) steering which
  attribute group earns the points a development cycle produces, so a
  manager's choice shows up in the squad over a season.
- `coachingQuality`: derives a club's 0-100 coaching rating from its actual
  staff, counting only coaches and weighting the head coach double.
- 18 development tests covering the age curve, the potential ceiling, focus
  steering, attribute bounds, immutability, and determinism.

### Changed
- Calibrated development so one cycle is one season: a 185-potential prospect
  at an elite club peaks around 150 as a regular starter but only ~135 if he
  barely plays. Playing time is weighted heavily on purpose — it is a lever
  the manager actually pulls, and the design brief wants outcomes to trace
  back to squad decisions.

## 2026-08-04 — Match engine correctness pass
Findings from code review of the Phase 2 diff.

### Added
- Sin bin and dismissals. A yellow card removes the player for ten minutes, a
  second yellow or a straight red ends his match, and an injury brings a
  replacement off the bench (emitting the previously unused `substitution`
  event). Previously a red-carded player kept playing and could score — the
  event log could read "red card, 22'" then "try, 55'" for the same man.
- `scaleRatingsForNumbers`: a side's attack, defence, and set piece now scale
  with bodies on the field, so playing short actually costs something. Ratings
  were pure means, which made a club fielding four players rate identically to
  a full XV of the same quality and an injury crisis entirely free.
- `assertWorldIntegrity` (`/src/engine/worldIntegrity.ts`), extracted from
  `loadWorld` and now also run on every deserialized save. Saves embed a whole
  `WorldState` but skipped every cross-reference check applied to shipped JSON,
  so a save whose player pointed at a club that no longer listed him loaded
  clean and then vanished from squad screens.
- `TeamRatings.tacticalKicking`, derived from kicking out of hand.

### Fixed
- Selection put the best player in the shirt rather than the best fit: the
  out-of-position penalty was ~40 points on the 1-200 ability scale, so
  Leinster fielded winger James Lowe at openside flanker and No. 8 Jack Conan
  at fullback. Positional fit is now tiered above ability, which only breaks
  ties between players who can do the job.
- Ratings split the pack from the backline using each player's *listed*
  position rather than the jersey he was picked in, so a winger covering at
  flanker was averaged into the backline and left out of the set piece.
  Selection now carries the assigned jersey through to ratings.
- `territoryPercent` was a byte-for-byte copy of `possessionPercent`: it keyed
  off goal kicking, which saturates at 100 for every club that has a
  20-rated kicker. It now keys off tactical kicking, which actually varies
  (Leinster 88.6, Munster 75.7).
- The card discipline factor gave 1.0 at rating 100 rather than the 0.5 its
  comment claimed, inflating cards ~23% above the tuned base and leaving
  almost no spread between well- and poorly-disciplined sides.
- Staged-reveal checkpoints hardcoded minutes 20/40/60 while half-time derived
  from `matchMinutes`, so the two disagreed for any other match length and an
  odd value produced a fractional minute that failed schema validation. Both
  now derive from `MATCH_PHASE_FRACTIONS`.

### Changed
- Recalibrated after the discipline fix: ~0.96 yellows and 0.06 reds a match
  (5.8% of matches feature a red), with the better-disciplined side visibly
  conceding fewer. Scoring is unchanged at ~25 points and ~2.8 tries a side.

## 2026-08-04 — Phase 2: match engine
### Added
- Box-score match simulator (`/src/engine/match`). A match runs as a sequence
  of possessions that each resolve to a try, penalty, drop goal, or nothing,
  with cards and injuries layered on. The box score is *derived* from the
  ordered `MatchEvent[]` log rather than rolled separately, so the two can
  never disagree and staged reveal has real per-phase data to show.
- `selectMatchdaySquad`: best-available matchday 23 in real jersey order (eight
  forwards, seven backs, 5-3 bench), skipping injured players and preferring
  specialists over more able players out of position. Exists so seasons can be
  simulated headless before any team-selection screen.
- `calculateTeamRatings`: squad attributes aggregate into attack, defence, set
  piece, goal kicking, discipline, and fitness on a 0-100 scale, weighted by
  the unit each attribute belongs to — the set piece is the pack's job, and
  goal kicking is the designated kicker rather than a team average.
- `pickWeighted` RNG helper for weighted, seeded selection.
- Match tuning constants in `config.ts` (`SCORING`, `MATCH`,
  `PLAYER_MATCH_RATING`).
- 21 match-engine tests, including the statistical canary the code style guide
  asks for: 1,000 simulations asserting plausible scores, try counts, home
  advantage, and draw rate.

### Changed
- Calibrated the simulator over 2,000 sims to ~25 points and ~2.9 tries a side,
  80% conversions, ~2 penalties, 58% home wins, 2.5% draws.

### Fixed
- Stub player data gave every position its generic base place-kicking, so
  scrum-halves and flankers rated as goal kickers and conversion rates came out
  at 94%. Place kicking is now capped by position, leaving fly-halves and
  fullbacks as the recognised kickers.

## 2026-08-04
### Added
- Phase 1 scaffolding: Vite + React + TypeScript project setup, full `/src`
  directory structure, Vitest, Prettier, and ESLint.
- ESLint rules enforcing the two prime rules: no React/`/ui` imports inside
  `/src/engine`, and no `Math.random` in the engine.
- Zod schemas for every domain entity (`/src/data/schemas`), with domain types
  in `/src/engine/types.ts` derived via `z.infer` so schema and type can't drift.
  Branded IDs; discriminated unions for `MatchEvent`, `Competition`,
  `TransferOffer.status`, `ScoutReport.knowledge`, and player injury status.
- Seeded mulberry32 RNG (`/src/engine/rng`) with `randomInt`/`randomChance`/
  `pickRandom` helpers, and generator-state save/restore so a reloaded career
  resumes its exact sequence.
- Tuning constants in `/src/engine/config.ts` (fatigue, injury, attribute
  weights) so balancing is one-file work.
- Staff model as a discriminated union on role (coach / scout / physio), with
  role-specific attribute groups.
- Competition structure: URC and Top 14 as leagues with real bonus-point rules,
  plus the European Champions Cup as the cross-league cup.
- Stub world data: 3 clubs (Leinster, Munster, Toulouse), 73 players, 12 staff,
  and one sample fixture. Player and staff attribute values are hand-estimated
  first passes, to be rebalanced once the match engine exists; scout and physio
  names are invented, unlike the real player and head-coach names.
- `loadWorld()` (`/src/data/loadWorld.ts`): validates all shipped JSON through
  Zod and cross-checks references between clubs, players, staff, competitions,
  and fixtures.
- `createNewGame()` (`/src/engine/newGame.ts`): pure function building the
  starting `SaveGame` from world data, manager details, seed, and an injected
  timestamp.
- Save/load system (`/src/persistence`): pure serialization, a versioned
  migration chain that refuses saves from newer builds, and single-slot Dexie
  storage.
- Tests: 40 covering RNG determinism and state restore, schema validation of
  all world JSON, world loading, new-game creation, and save round-trip plus
  migration.

### Changed
- `CLAUDE.md` rewritten to match the style guides — it previously described a
  Fastify + Prisma/SQLite backend and a client/server monorepo, contradicting
  the code style guide's browser-only SPA with Dexie persistence.
- `Club.competitionId` renamed to `Club.leagueCompetitionId`. With a cup
  competition now in the data, the old name was ambiguous; cup entry is derived
  from qualification rather than stored on the club.

### Fixed
Findings from code review of the Phase 1 diff, all fixed before commit:
- The v1→v2 save migration added `staff`/`staffIds` but never applied the
  `competitionId` → `leagueCompetitionId` rename, so a genuine v1 save failed
  validation on every club. The v1 test fixture was derived from a *current*
  save with only `staff` deleted, which is why the gap passed as green — it now
  degrades every field that actually changed between the versions.
- `createNewGame` aliased one module-level start-date object into both
  `currentDate` and `careerHistory[0].startDate`; a future in-place day advance
  would have rewritten career history. Each call now gets a fresh date.
- `loadWorld`'s `byId` silently dropped entities on duplicate ids, contradicting
  the module's fail-loudly contract. It now throws.
- `loadWorld` only checked club → player/staff references. It now also checks
  the reverse direction (a player claiming a club that doesn't list them), that
  clubs sit in leagues rather than cups, and that league fixtures stay within
  their own league.
- The scout report's partial attribute schemas were built through a bare
  `Object.fromEntries`, widening them to `Record<string, ...>` so misspelled
  attribute names type-checked and silently read `undefined`. A mapped return
  type now preserves the real key names.
- `rngState` accepted fractional and negative numbers that the generator would
  silently coerce with `>>> 0`, breaking the determinism the field exists to
  guarantee. Constrained to a uint32.

## 2026-07-24
### Added
- Project scaffolding: CLAUDE.md, ROADMAP.md, CHANGELOG.md created.