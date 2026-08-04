# Changelog

All notable changes to this project, most recent first.

## [Unreleased]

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