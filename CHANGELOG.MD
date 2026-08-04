# Changelog

All notable changes to this project, most recent first.

## [Unreleased]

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