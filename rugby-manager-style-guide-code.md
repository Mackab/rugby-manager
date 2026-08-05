# Rugby Manager - Code Style Guide

Companion to `rugby-manager-design-brief.md` and `rugby-manager-style-guide-ui.md`. Reference all three from the repo's `CLAUDE.md` so Claude Code loads them every session.

## 1. Stack

- **React 18+ with TypeScript, built with Vite.** Plain browser SPA, no server, no framework like Next - there is no backend in v1.
- **State:** Zustand for UI/app state. The simulation itself does not live in React state (see §3).
- **Tables:** TanStack Table (headless) styled per the UI guide.
- **Validation:** Zod schemas for all data files and save files.
- **Persistence:** IndexedDB via Dexie for the save slot; static world data ships as JSON.
- **Testing:** Vitest. Prettier + ESLint (typescript-eslint recommended) with default configs - no custom rule bikeshedding.

Why this stack: the game is a data-dense panel UI, which is React's strongest ecosystem (headless tables, virtualized lists), and it is the stack Claude Code produces most reliably. Svelte would be a fine lighter open-source alternative, but its data-table ecosystem is thinner and the productivity gap with Claude Code favors React here. React itself is MIT-licensed FOSS with no telemetry, despite the Meta origin.

## 2. Repository structure

```
/src
  /engine        Pure TypeScript simulation. NO React, NO DOM, NO imports from /ui.
    /match       Box-score simulator, event generation
    /season      Calendar, fixtures, tables, cup draws
    /market      Transfers, contracts, AI club behavior
    /people      Player development, aging, retirement, regens
    /rng         Seeded random (see §5)
  /data          JSON world data + Zod schemas (/schemas)
  /state         Zustand stores; the bridge between engine and UI
  /ui
    /components  Reusable pieces (DataTable, PlayerCard, Hoop, Panel...)
    /screens     One folder per screen (Squad, Transfers, MatchDay...)
    /theme       Design tokens as CSS custom properties, club-accent logic
  /persistence   Save/load, Dexie setup, save-version migration
/tests           Mirrors /src/engine - the engine is the tested surface
```

## 3. The prime rule: engine and UI are separate worlds

- `/engine` is pure functions over plain data: `(worldState, action) => newWorldState`. It must run headless in Node/Vitest with no browser APIs.
- The UI never mutates world state directly; it dispatches engine actions through the store.
- The match simulator returns a `MatchResult` containing an ordered `events: MatchEvent[]` array even though v1 renders only aggregates - the staged reveal replays aggregates per phase, and future commentary renders the events. Do not collapse the engine to "just final numbers."
- Enforce the boundary: ESLint `no-restricted-imports` forbidding `/ui` and `react` inside `/engine`.

This rule exists so a full season can be simulated and tested from the command line before any screen exists, and so the UI can be rewritten without touching game logic.

## 4. TypeScript conventions

- `strict: true`. `any` is forbidden; use `unknown` and narrow.
- Domain types live in `/engine/types.ts` and are the single source of truth; UI imports them, never redefines them.
- IDs are branded types (`PlayerId`, `ClubId`, `FixtureId`) to prevent cross-assignment: `type PlayerId = string & { __brand: 'PlayerId' }`.
- Discriminated unions for anything with variants: `MatchEvent`, `PressEvent`, `TransferOffer['status']`. Exhaustive `switch` with a `never` default check.
- World state is treated as immutable: engine functions return new objects, no in-place mutation. (Plain spreads are fine; add Immer only if it becomes painful.)
- Dates in-game are plain `{ season: number; day: number }` game-time values, never JS `Date`, which is reserved for real-world timestamps in saves.

## 5. Determinism and randomness

- All randomness goes through one injected seeded PRNG (`/engine/rng`, e.g. mulberry32). `Math.random` is banned in `/engine` (ESLint rule).
- Every simulation entry point takes the RNG as a parameter. Same seed + same inputs = same season. This makes bugs reproducible and engine tests exact.
- The save file stores the RNG state.

## 6. Data and saves

- World data (clubs, players, competitions) is content, not code: JSON in `/data`, parsed and validated with Zod at load. A club or player is added by editing JSON, never by editing TypeScript.
- Zod schemas are the contract; types are derived via `z.infer` so schema and type cannot drift.
- Save format: single slot, versioned with an integer `saveVersion`. Every breaking change to world-state shape adds a migration function; never silently break old saves.
- Real names live only in the JSON layer, so a fictional dataset can be swapped in without code changes.

## 7. Naming and general conventions

- Files: `PascalCase.tsx` for components, `camelCase.ts` for everything else. One component per file.
- Engine functions are verbs: `simulateMatch`, `advanceDay`, `resolveTransferWindow`. Selectors are `get*`/`select*`. Booleans are `is*`/`has*`/`can*`.
- Rugby domain vocabulary is used precisely and consistently: `lineout`, `scrum`, `flyHalf`, `matchday23`. Position enum uses standard abbreviations (LH, HK, TH, LO, OF, BF, N8, SH, FH, LW, RW, IC, OC, FB).
- No magic numbers in the engine: tuning values (fatigue rates, injury probabilities, attribute weights) live in `/engine/config.ts` so balancing is one-file work.
- Comments explain *why*, not *what*. Every engine module gets a top-of-file comment stating what real-world rugby behavior it models.

## 8. State management

- One Zustand store, sliced: `worldSlice` (current world state + dispatch), `uiSlice` (selected screen, selected entities, table sort states), `settingsSlice`.
- Components read via narrow selectors, never the whole store.
- The staged match reveal is UI state (which phase is shown), not engine state - the engine returns the finished result immediately; the UI reveals it.

## 9. Testing policy

- The engine is the tested surface: unit tests for match simulation (statistical sanity: run 1,000 sims, assert score/possession distributions are plausible), season scheduling (every team plays the right fixtures), transfers, aging/retirement/regens, and save migrations.
- UI gets smoke tests only in v1. Don't spend effort snapshot-testing panels.
- A `simulateSeason` integration test runs a full multi-league season headless and asserts it completes with consistent tables. This is the canary for engine regressions.

## 10. Workflow with Claude Code

- `CLAUDE.md` at repo root links the three guide documents and states the prime rule (§3) and the determinism rule (§5) explicitly.
- Build order: engine + data model → headless season sim passing tests → box-score match engine → transfers/scouting → UI screens → polish.
- Small commits per feature; conventional commit messages (`feat:`, `fix:`, `refactor:`, `data:` for JSON content changes).
