# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is
A Football Manager-style management sim for rugby union, covering club/franchise
management across major competitions (e.g. domestic leagues, European/international
club competitions, international test rugby where applicable). The player manages
a squad: selection, tactics, training, transfers/contracts, and match outcomes,
without directly controlling on-field action.

## Design documents (read these)
Three companion docs at the repo root govern this project and should be treated
as binding, not aspirational:
- `rugby-manager-design-brief.md` — game design: core loop, v1 feature list,
  what's explicitly out of scope, and the data model sketch.
- `rugby-manager-style-guide-ui.md` — UI design tokens and component rules
  ("Floodlit matchday" direction, color tokens, the hoop device, layout).
- `rugby-manager-style-guide-code.md` — the authoritative source for stack,
  repo structure, and conventions. Two rules from it are non-negotiable:
  - **Engine/UI separation** (§3): `/src/engine` is pure TypeScript, no React,
    no DOM, no imports from `/ui`. The UI never mutates world state directly;
    it dispatches engine actions through the store. This is enforced by an
    ESLint rule (`eslint.config.js`), not just convention.
  - **Determinism** (§5): all randomness goes through the seeded PRNG in
    `/src/engine/rng`. `Math.random` is banned in `/src/engine` (ESLint rule).
    Same seed + same inputs = same season.

## Tech stack
Web-based, single package, no monorepo:
- **React 18 + TypeScript, built with Vite.** Plain browser SPA — no server,
  no backend in v1 (see code style guide §1).
- **State:** Zustand for UI/app state. The simulation itself does not live in
  React state — the engine returns plain data, the store bridges it to the UI.
- **Tables:** TanStack Table (headless), styled per the UI guide.
- **Validation:** Zod schemas for all data files and save files; types are
  derived from schemas via `z.infer` so they can't drift (§6).
- **Persistence:** IndexedDB via Dexie for the single save slot; static world
  data ships as JSON in `/src/data/world`.
- **Testing:** Vitest. Prettier + ESLint (typescript-eslint recommended),
  default configs — no custom rule bikeshedding beyond the two boundary rules
  above.

## Commands
- `pnpm install` — install dependencies
- `pnpm dev` — run the Vite dev server (no UI entry point exists yet as of
  phase 1 — this won't render anything meaningful until the UI phase)
- `pnpm build` — production build
- `pnpm test` — run the full Vitest suite
- `pnpm test -- <name>` — run a single test file/pattern
- `pnpm lint` — ESLint across the repo
- `pnpm typecheck` — `tsc --noEmit`

## Architecture
Repo structure (code style guide §2):
```
/src
  /engine        Pure TypeScript simulation. NO React, NO DOM, NO imports from /ui.
    /match       Box-score simulator, event generation
    /season      Calendar, fixtures, tables, cup draws
    /market      Transfers, contracts, AI club behavior
    /people      Player development, aging, retirement, regens
    /rng         Seeded random (mulberry32)
    types.ts     Domain types - single source of truth, derived from /data/schemas
    config.ts    Tuning constants (fatigue, injury, attribute weights) - no magic numbers
  /data
    /schemas     Zod schemas - the actual contract; types.ts re-exports z.infer of these
    /world       JSON world data (competitions, clubs, players, fixtures)
  /state         Zustand stores; the bridge between engine and UI
  /ui
    /components  Reusable pieces (DataTable, PlayerCard, Hoop, Panel...)
    /screens     One folder per screen (Squad, Transfers, MatchDay...)
    /theme       Design tokens as CSS custom properties, club-accent logic
  /persistence   Save/load, Dexie setup, save-version migration
/tests           Mirrors /src/engine - the engine is the tested surface
```

IDs are branded (`PlayerId`, `ClubId`, etc., via Zod `.brand()`) to prevent
cross-assignment. Anything with variants uses a discriminated union with an
exhaustive switch (`MatchEvent`, `Competition['type']`, `TransferOffer['status']`).
World state is treated as immutable — engine functions return new objects.
Game dates are `{ season, day }`, never JS `Date` (that's reserved for
real-world save timestamps).

Build order (code style guide §10): engine + data model → headless season sim
passing tests → box-score match engine → transfers/scouting → UI screens →
polish.

Phase 1 (Core Foundations) is complete: project setup, directory structure,
domain types + Zod schemas, stub JSON data for 3 real clubs, the seeded RNG,
tuning config, `loadWorld()`, `createNewGame()`, and the save/load system with
versioned migrations.

Phase 2 (Match Engine) has its simulator: `simulateMatch(fixture, world, rng)`
is a pure function returning a `MatchResult`, with matchday selection and team
ratings in `/src/engine/match`. It does not apply results — fatigue, injuries,
and table movement are Phase 4 season-loop work.

Phase 3 (Squad Management) is complete: age-curve development and training
focus in `/src/engine/people`, and valuation, contracts, and AI transfer
negotiation in `/src/engine/market`. Contracts are generated at new-game time
rather than shipped as content. Negotiation is single-round — applying an
accepted transfer, AI-initiated bids, and scouting all need the season clock,
so they belong with Phase 4. No season calendar, UI, or state management yet.

Money is weekly throughout (`Contract.wagePerWeek`, `Club.budget.wageRemaining`)
and deliberately rugby-scale: top wages around €11k/week, fees topping out near
€1.3M, because union fees are modest and many moves happen at contract expiry.

## Workflow
- Before implementing a feature of meaningful size, enter plan mode and write/update
  an entry in ROADMAP.md first.
- After a feature is implemented and tests pass, log it in CHANGELOG.md with the date.
- Run `/code-review` on the diff before considering a feature done.
- Prefer running single/targeted tests over the full suite during iteration.

## Match simulation
- Match results are generated by a stats-driven box-score sim engine, not manual
  play or visual/text commentary — staged reveal (20'/HT/60'/FT) instead.
- The engine emits an ordered `MatchEvent[]` log even though v1 only renders
  aggregates, so staged reveal works now and commentary can be layered on later
  without changing the simulator.
- See ROADMAP.md "Match Engine" section for current design status.

## Gotchas / decisions
- Real club names and real player rosters are used (personal project;
  distribution would require licensing, out of scope). The engine is
  data-agnostic — all clubs/players/competitions live in editable JSON, so a
  fictional dataset could be swapped in without code changes.
- Rugby bonus-point scoring for league competitions: 4 pts win / 2 draw / 0
  loss, +1 try bonus at 4+ tries, +1 losing bonus within a losing margin
  (values are per-competition, see `/src/data/world/competitions.json`).
- Attribute values render on a 1–20 scale; current/potential ability use a
  wider 1–200 scale (FM-style overall rating) — these are deliberately
  different scales, don't conflate them.
- `Club.leagueCompetitionId` is the club's *league* only. Cup participation is
  derived from qualification rules each season, never stored on the club.
- Two unrelated version numbers exist in persistence: Dexie's `version(1)` is
  the IndexedDB table schema, while `saveVersion` is the shape of the game data
  inside the row. Only `saveVersion` needs a migration when the domain model
  changes — bump `CURRENT_SAVE_VERSION` in `/src/engine/saveVersion.ts` and add
  the matching entry to `migrations` in `/src/persistence/migrations.ts`.
- Engine functions that need the clock take a `now` string parameter rather
  than calling `new Date()`, to keep them pure and deterministic.
