# Roadmap

Status values: Not started / In progress / Blocked / Done

> **2026-08-05 — the data model was reworked onto `rugby-manager-design-brief-v2.md`,
> which supersedes the original brief.** Phases 1-3 below were built against the
> original and their entries are kept for history; where a note describes the old
> model (1-20 attributes, stored `currentAbility`, transfer fees), the rework
> entry at the bottom of this file is what actually shipped.

## Phase 1 — Core Foundations
- [x] Project scaffolding: repo structure, TS/Vite/Vitest/ESLint setup, engine/UI
      boundary + no-`Math.random` lint rules
- [x] Seeded RNG (mulberry32) with save/restore of generator state
- [x] Define competitions & league structure (which comps, promotion/relegation rules)
  - URC and Top 14 as leagues with real bonus-point rules; Champions Cup as the
    cross-league cup with league-placement qualification. Club records point at
    their league; cup entry is derived from qualification, not stored on the club.
- [x] Data models: Club, Player, Staff, Competition, Fixture
  - Zod schemas are the contract, types derived via `z.infer`. Staff is a
    discriminated union on role (coach / scout / physio) so role-specific
    attributes stay type-safe.
- [x] Save/load system
  - Pure serialization + versioned migration chain (`/persistence`), Dexie
    single-slot storage, and `createNewGame` in `/engine` producing a validated
    `SaveGame` from world data + manager choice + seed.

### Deferred out of Phase 1 (picked up later)
- Contracts are modelled but no contract data is generated yet (Phase 3).
- World data is 3 clubs / 73 players, not the full ~40 clubs (content work).
- **Static content is copied into the save.** A `SaveGame` embeds the whole
  `WorldState`, so an in-progress career never picks up newly shipped content —
  adding a competition or club only affects new careers. That is correct for
  anything the career mutates (squads, budgets), but wrong for reference data
  like competition rules. Needs a decision before there is real content churn:
  either split the world into static reference data reloaded at load time vs.
  mutable career state, or accept it and handle content additions through
  migrations. Flagged by code review 2026-08-04.

## Phase 2 — Match Engine
- [x] Choose match-sim approach (event-based text sim vs statistical model)
  - **Decision: possession-driven event simulation.** The match runs as a loop
    over discrete possessions; each possession resolves to a score, a turnover,
    a penalty, or a card/injury, and appends to `MatchEvent[]`. Aggregates (the
    box score) are derived from the event log rather than rolled independently,
    so the two can never disagree — the design brief requires an ordered event
    list anyway (for staged reveal now, commentary later), and generating
    scorelines separately from events would mean maintaining two truths.
  - Rejected: a pure statistical model (sample a scoreline from team ratings).
    Cheaper, but it can't produce a credible event log, and staged reveal by
    phase would be fabricated rather than simulated.
- [x] Core stats that drive outcomes (attack/defense/discipline/fitness/set-piece)
  - Squad attributes aggregate into team ratings (attack, defence, set-piece,
    goal kicking, discipline, fitness) weighted by the positions each attribute
    matters for. Home advantage modifies them.
  - Possession outcome probabilities derive from the attacking side's rating
    against the defending side's, all sampled through the injected seeded RNG.
  - Calibrated over 2,000 sims to ~25 points and ~2.9 tries a side, 80%
    conversion, 58% home wins, 2.5% draws.
- [ ] Match commentary/text feed generation
  - Out of scope for v1 per the design brief (no commentary engine). The event
    log is the substrate that makes it addable later without touching the sim.

### Phase 2 scope notes
- `simulateMatch(fixture, world, rng)` is a pure function returning a
  `MatchResult`; it does not mutate world state. Applying results (fatigue,
  injuries, table movement) is Phase 4 season-loop work.
- Team selection is not part of this phase — the sim picks a matchday 23 by
  best-available-at-position so it can run headless before a tactics screen
  exists. Manager-chosen selection and tactics land with the UI.

## Phase 3 — Squad Management
- [x] Player attributes & progression
  - Age-curve development in `/engine/people`: players below the peak band
    climb towards their potential, hold through the peak, and decline after it.
    Rate is driven by the gap to potential, the club's training facilities and
    coaching staff, and how much rugby the player has actually played.
  - Growth is expressed as attribute points, not just a rising number: a
    developing player's individual attributes move, and `currentAbility` moves
    with them.
- [x] Training system
  - A training focus (physical / technical / mental / balanced) steers which
    attributes the earned points land on, so a manager's choice shows up in
    the squad over a season.
  - Calibrated so a cycle is one season: a 185-potential prospect at an elite
    club peaks around 150 as a regular starter but only ~135 on the bench, so
    selection visibly shapes development.
- [x] Transfers & contracts
  - **Superseded.** This was built against the original brief's fee model:
    market value, club-to-club offers, and a reluctance-to-sell markup. Design
    brief v2 removed transfer fees entirely — see the rework entry below and
    the recruitment entry after it for what actually shipped.
  - Contracts are generated for the shipped squads, which ship without any —
    a world where nobody is contracted has no recruitment to speak of. That
    part survives unchanged.
  - **Data limitation:** the stub squads are 24-25 players who are almost all
    internationals, so a club's whole roster sits near its budget. A real squad
    is ~40 with a long academy tail on far less. Wage-bill realism will
    improve on its own once the dataset is full-size.

### Phase 3 remaining
- Scouting (`ScoutReport` is modelled but unused) is still to do.

### Phase 3 scope notes
- Development is a pure function over a player plus a context; nothing here
  mutates world state or advances the calendar. Applying it on a schedule is
  Phase 4 season-loop work, as is aging, retirement, and regen intake.
- **Known simplification:** `currentAbility` is stored on the player *and*
  moved alongside attribute changes, rather than being derived from attributes
  the way FM does it. Deriving it is cleaner and would make
  `ATTRIBUTE_WEIGHTS.currentAbility` load-bearing, but the shipped stub data
  sets the two independently, so switching now would make every existing
  player's ability jump on first development. Revisit when the dataset is
  generated rather than hand-authored.

## Data model rework — design brief v2 (2026-08-05)
Done. A breaking change to schemas and world data, taken while no UI and no
real saves existed, so correctness was prioritised over migration convenience.

- [x] Attributes: 23 on a 1-20 scale → 10 on 0-99, as a discriminated union on
      `unit`. Forwards carry scrummaging/lineout/carrying/breakdown, backs
      passing/kicking/ballHandling, both share six general attributes.
- [x] Positions: 13 codes → 10 grouped ones (props, locks and centres each
      merge). One position per player; jerseys stay 15 and are a separate idea.
- [x] `currentAbility` removed. Overall is derived per position from
      `POSITION_ATTRIBUTE_WEIGHTS`, which are asserted to sum to 1 so ratings
      stay comparable between a hooker and a fullback. **This closes the known
      simplification recorded under Phase 3.**
- [x] Fitness (persistent, on the player) split from Energy (in-match only,
      never persisted). Matches report `fitnessDeltas` and `minutesPlayed`.
- [x] Injuries are persistent state with a duration in days and a severity.
- [x] `internationalEligibility` on Player, plus international windows on
      Season and squad selection that leaves released players out.
- [x] Season entity and real-calendar fixtures. `realDate` is authored,
      `date` is derived, and integrity asserts they agree.
- [x] `TacticSet`, `NewsItem`, and a reshaped `Manager` (background, age,
      nationality; board confidence and career history dropped as v2 scope).
- [x] Transfer fees removed entirely. `TransferOffer` → `NegotiationOffer`
      with start date and response deadline; `/engine/market/transfers.ts`
      deleted.
- [x] Contracts cover staff as well as players, via a subject union.
- [x] `fitnessTrainer` added as the fourth staff category.
- [x] Club finances reshaped; facilities and reputation retained but unwired.
- [x] Save version 3, with an explicitly refusing v2 → v3 migration.
- [x] World data regenerated: 74 players, 15 staff, 3 clubs, 3 fixtures, the
      2025/26 season with two international windows.

### Deliberately deferred
- ~~**Tactics are modelled but not wired into match outcomes.**~~ **Done** —
  see the tactics entry at the bottom of this file.
- `ScoutAssignment` and scouting behaviour — needs the season clock.
- Competition tiebreakers and playoff formats — not modelled speculatively
  before anything consumes them.
- Premiership and Challenge Cup — no clubs in the stub set to populate them.

## Recruitment model — design brief v2 (2026-08-05)
Done. The data-model rework above deleted the fee machinery; this completed the
replacement. Save version 4.

- [x] **Response time is a term the club sets.** `responseDeadlineDays` is
      offered alongside wage, length and start date. The target keeps his own
      hidden `decisionDate`, driven by his standing — demand an answer faster
      than he gives one and the offer lapses unanswered, however good the money.
- [x] **Approachability is measured in days, not seasons.** `isExpiring` now
      asks whether a deal is inside its final ~six months, so a player with ten
      months left and one with ten days left are no longer equally gettable.
      Day arithmetic across the season boundary lives in `addGameDays` /
      `daysBetweenGameDates`; the old local `addDays` could invent a day 400.
- [x] **The existing contract affects willingness to move**
      (`/engine/market/willingness.ts`). The asking wage is marked up by time
      left to run, the standing gap between his club and the suitor, and
      whether he is first choice — and floored at his current wage, because
      nobody takes a pay cut to move. Re-signing is priced as a renewal instead.
- [x] **AI clubs compete** (`/engine/market/aiRecruitment.ts`). Each club looks
      for positions where it lacks cover for next season and bids for the best
      approachable player it can afford, one roll a day so the market plays out
      over weeks. `resolveDueOffers` has a target weigh every live offer at once
      and sign for the best, rather than accepting whichever landed first.
- [x] **Finances are the only constraint, and they bite.** `wageHeadroom` now
      counts wages committed to live offers, not just signed contracts, so a
      club cannot open ten negotiations it could honour only if nine failed.
- [x] **Pre-contracts become signings** (`/engine/market/signings.ts`).
      `applyDueSignings` creates the contract and moves the player in one step,
      because `assertWorldIntegrity` requires the two to agree.

### Deliberately deferred
- Nothing calls the day's three market functions yet — `proposeAiOffers`,
  `resolveDueOffers`, `applyDueSignings` are pure and tested headless, and
  wiring them to the clock is Phase 4.
- No counter-offers. A rejection names the wage the target wants, which is
  enough to re-offer against; a `countered` status would need a back-and-forth
  state machine the day loop does not have yet.
- Staff accept any offer that was legal to make. They have no derived rating to
  price against until the hiring screen exists.

## Tactics and the match engine — design brief v2 (2026-08-05)
Done. Closes the "modelled but not wired" entry above. Save version 5. The match
stays a result, a box score and an ordered event log — nothing here makes it
live or interactive.

- [x] **`TacticSet` is an input to `simulateMatch`**, via `MatchOptions`. Omit a
      side's set and `chooseAiTactics` picks for it, so every fixture in the
      world has two sets without the caller doing anything. The pair is recorded
      on `MatchResult`, because an AI club's choice is made inside the
      simulation and is otherwise unrecoverable.
- [x] **A matchup matrix, not flat bonuses.** Multipliers on probabilities the
      ratings have already decided, so tactics shift expected outcomes and never
      determine them. Every row *and* column of the attack-versus-defence table
      averages 1.00 — the brief's raw values had choke as a dominated defence
      and wide-and-fast as a net-negative attack — and `assertMatrixBalanced`
      checks it rather than trusting the table by eye. Reading the opposition
      right is worth 4-8 points; picking blind is worth nothing.
- [x] **Every coefficient in one `TACTICS` block** in `config.ts`, including a
      global `influence` dial that collapses the matrix to no effect at zero,
      which is what makes the axis testable in isolation.
- [x] **Gameplan is a variance and discipline multiplier**, through a form draw
      taken once per side before kickoff. Per-possession jitter was rejected:
      sixty independent draws average out and barely move the spread of final
      scores, which is the only thing the axis is for.
- [x] **Energy bites.** Condition now drags discipline and the goal kicker as
      well as the three team ratings, the drain is steep enough to matter, and
      the bench empties from around the hour so a 23 is a 23. Low fitness scales
      the drain and the injury risk on a slope rather than a threshold.
- [x] **`applyMatchResult`** writes fitness loss and injuries back to the world,
      physio quality applied as the lay-off lands.
- [x] **AI clubs choose sensibly**, from where their advantages lie against this
      particular opponent, weighted so a season covers the matrix.
- [x] Recalibrated to ~26 points and 3.2 tries a side, 57% home wins; the
      sanity suite runs mirrored fixtures and bands within ~15% of real
      top-flight figures.

### Deliberately deferred
- **Set pieces still don't drive scoring.** A `set-pieces` attack raises the
  number of scrums and lineouts in the box score, but winning them feeds
  nothing. Making the set piece a source of possession is a match-engine
  rewrite, not a tuning change.
- **No tactical counter-reading by the AI.** A club picks from the mismatch,
  never from what the opposition tends to play. Modelling a tendency needs
  match history the day loop doesn't produce yet.
- **Captaincy is still only reduced energy drain**, per the brief's out-of-scope
  list.

## Phase 4 — Season Loop
Done (started 2026-08-05). This is the phase that makes the game playable
end to end: the engine has a match simulator, a calendar, development, contracts
and a complete recruitment loop.

### Stage A — the loop itself
**Done (2026-08-05).** Save version 6.
- [x] `advanceDay` / `advanceToNextHalt` / `playMatchDay` in `/engine/season`
- [x] Halt conditions as a discriminated union, detected by **diffing** the world
      either side of a day rather than by stored "already notified" flags
- [x] Standings, **derived and never stored** — a table is a pure function of
      results, and storing it creates a second truth that can drift
- [x] Fixture scheduling across competitions (round-robin generator placed on
      authored round dates)
- [x] Cup pools and knockout brackets. The bracket *spec* is authored on the
      competition; the fixtures are drawn by the loop when the feeder stage
      completes, because a quarter-final's participants are unknown at authoring
      time and `Fixture.homeClubId` is non-nullable
- [x] Injury countdowns, daily fitness recovery, monthly development slices
- [x] Applying match results: fitness, injuries — `applyMatchResult` now has a
      caller, and table movement is derived rather than written
- [x] Season-end processing and the final negotiation window
- [x] The `simulateSeason` integration test (code style guide §9) — the canary
      for engine regressions

### Stage B — the 2025/26 content pack
**Done (2026-08-05).** 40 clubs, 1,324 players, 200 staff, 496 group fixtures.
> **Correction (2026-08-06):** the word *real* below was wrong. Nothing in this
> content pack was checked against a source — see "Content fidelity" above. The
> pack is the right *shape*; its season-specific detail is placeholder.
- [x] Five competitions: URC, Gallagher Premiership, Top 14, Investec Champions
      Cup, EPCR Challenge Cup, with their points systems and formats
- [x] 40 clubs and a full roster each (names unverified — see the correction)
- [x] Round weekends and pairings generated by the scheduler and committed as
      JSON, so a published fixture list can replace them later without code
      changes
- [x] `scripts/buildWorld.ts` (`pnpm build:world`) generates the shipped JSON
      from compact authored sources in `scripts/source/`. Fixtures go through
      the engine's own `scheduleGroupStage`, so the shipped calendar and a test
      calendar cannot diverge.

### Content fidelity — where this data came from
**Corrected 2026-08-06.** This section previously claimed the clubs, competition
formats, pool draw and every player's name, age and nationality were *real*.
That claim was false and is withdrawn.

**Nothing in the dataset was checked against a published source.** There is no
importer, no scrape and no citation in the repo — the sources under
`scripts/source/` were written out from an LLM's recall of rugby union and
committed in a single pass. The Real/Judgement/Generated split that used to be
here made it look as though provenance had been tracked per field; only the
rating claim was ever true.

What that means, worst first:
- **Season-specific facts are unreliable — treat them as placeholder.** Squad
  membership, player ages, the Champions Cup pool draw and the round weekends
  change every year, and they are precisely what recall gets wrong. Leinster's
  roster lists players who had left or retired before 2025/26 began, and there
  is no reason to think it is the only squad affected.
- **Structural facts are probably right, but still unchecked:** which leagues
  exist, how many clubs are in each, the points systems, the bonus-point rules,
  the playoff shapes. They are stable year to year, which is why they are
  likelier to have survived — not because anyone confirmed them.
- **Judgement:** each player's rating. No public dataset scores these players
  0-99, so the number is authored and the ten attributes are *derived* from it.
  This was always stated honestly.
- **Generated:** which clubs meet in which round — the seeded round-robin, never
  claimed to be the published fixture list.

The engine is data-agnostic, so none of this is a code problem: clubs, players
and competitions all live in editable JSON and a corrected or fictional dataset
drops in without touching `/src/engine`.

- **Two deviations from the real competitions**, both recorded in
  `scripts/source/competitions.json`:
  - The Challenge Cup's real 18 entrants include Black Lion and the Cheetahs,
    who play in none of the three modelled leagues. The remaining 16 are redrawn
    as four pools of four so every club plays the same number of pool matches.
  - The Challenge Cup knockout takes the best 8 of its own 16 rather than 12
    plus four dropping out of the Champions Cup — cross-competition
    qualification is not modelled.

### Corrections after external review (2026-08-06)
Three defects found by a read-only review, each fixed test-first. See CHANGELOG
for the detail; the durable lessons are:
- **A club playing twice in a day is now unrepresentable in a valid world.**
  `clubDateCollisions` runs inside `assertWorldIntegrity` *and* inside
  `advanceDay`, because the authored fixture list is only half the calendar —
  knockout ties are drawn at runtime and no content check can see them.
- **The league round allocator blocks the European knockout weekends**, read off
  the cups themselves rather than authored twice.
- **`playMatchDay`, not `advanceDay`, ends a season the managed club plays the
  last match of.** A halt raised alongside the match-day halt is overwritten when
  the result comes in.
- **The headless runner is blind to anything that only happens when
  `playMatchDay` resolves the *last* fixture.** `simulateSeason` exits its loop
  and calls `endSeason` directly, so that branch needs its own test rather than
  relying on the canary.

- **A halt is raised once and then carried, not recomputed.** `mergeHalts`
  combines what `advanceDay` raised with what the match produced, because a diff
  taken across a match cannot rediscover the day's other news — the market ran
  hours earlier, so an answered offer is already settled in `before`.

### Known, not fixed
- **`playMatchDay` does not re-draw knockout rounds after applying the result.**
  Harmless on the shipped calendar, where every bracket has at least a week of
  lead, but a round due the same day as its last feeder result would never be
  drawn.

### Decisions taken
- **Drawn knockout ties** resolve by tries scored, then higher seed. The match
  engine has no extra time and is calibrated; adding one would be a match-engine
  rewrite rather than a tuning change.
- **No player aging.** Multi-season aging and retirement are out of scope for v1
  (design brief v2), and v1 ships a single season.
- **Development runs in monthly slices**, not one cycle at season end. A season's
  growth is ~9 attribute points, so a slice rounds to zero unless fractional
  credit is banked — hence `developmentCredit` on the player.
- **Save version 5 → 6 is an explicit refusal**, following the v2 → v3 precedent.
  A v5 save embeds competitions with no stage spec, and a competition format
  cannot be fabricated.

## Phase 5 — UI/UX
- [ ] Squad screen, tactics screen, match-day screen
- [ ] Save management UI
- [ ] Zustand store
- [ ] App shell
- [ ] New-game setup and club selection
- [ ] Squad
- [ ] Tactics
- [ ] Matchday
  - The engine side is ready: `playMatchDay` takes the 23, the tactics, the
    captain and (since 2026-08-06) the goal kicker, so the screen has somewhere
    to hand all four back in.
- [ ] Training
- [ ] Calendar
- [ ] Treatment room
- [ ] Recruitment
- [ ] Staff
- [ ] Standings
- [ ] Season summary
- [ ] Save management
- [ ] Scouting
- [ ] News generation

## Content — replace the rosters from a real source
**Not started.** Raised 2026-08-06, when a read of `leinster.json` turned up
players who had left or retired before 2025/26. See "Content fidelity" above for
what is actually wrong and why.

This cannot be fixed from inside the repo. Rewriting the rosters from the same
LLM recall that produced them reproduces the same errors with fresh confidence,
so it needs an outside source: published squad lists pasted in, or a file
fetched and transcribed. Until one exists the dataset is a plausible league
rather than the 2025/26 season.

- [ ] Decide the direction: corrected real rosters, or a fictional dataset.
      Fictional also removes the licensing problem noted in CLAUDE.md, since
      distributing real names and rosters would need a licence anyway.
- [ ] If real: source squad lists per club, transcribe into
      `scripts/source/rosters/*.json` (`[name, position, age, nationality,
      rating, potential]`), rebuild with `pnpm build:world`.
- [ ] Either way, ratings stay authored judgement — no source scores players
      0-99, and that has never been claimed otherwise.
- [ ] Recheck the structural facts against the same source while it is open:
      club lists per league, points systems, playoff shapes, pool draw, round
      weekends.

## Backlog / Ideas (not scheduled)
- [ ] Youth academy, regens, multi-season aging (out of scope for v1)
- [ ] Player morale, and with it the promised-squad-position contract term