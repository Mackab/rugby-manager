# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is
A management sim for rugby union. You are the head coach of a real club in the
URC, Gallagher Premiership or Top 14, playing a single 2025/26 season across your
league plus the Investec Champions Cup and EPCR Challenge Cup.

You pick the matchday 23, set tactics and training, negotiate contracts with
players and staff, and simulate. You never control on-field action and never
watch a live match: a fixture resolves to a score, a box score and an ordered
event list. Recruitment is contract negotiation only - no transfer fees, no
mid-contract moves. International team management is out of scope for v1.

## Design documents (read these)
Companion docs at the repo root govern this project and should be treated
as binding, not aspirational:
- **`rugby-manager-design-brief-v2.md` — the current brief. It supersedes the
  original entirely; where they disagree, v2 wins.** Core loop, v1 feature
  list, what's out of scope, the tactics matrix, and the data model sketch.
- `rugby-manager-design-brief.md` — the superseded original. Kept for history
  only; do not build against it.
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
- `pnpm build:world`

## Architecture
Repo structure (code style guide §2):
```
/src
  /engine        Pure TypeScript simulation. NO React, NO DOM, NO imports from /ui.
    /match       Box-score simulator, selection, team ratings
    /season      Calendar (real date <-> game day), international windows
    /market      Wages, contracts, willingness to move, negotiation,
                 AI recruitment, signings
    /people      Development, training, staff quality, derived overall rating
    /rng         Seeded random (mulberry32)
    types.ts     Domain types - single source of truth, derived from /data/schemas
    config.ts    Tuning constants (fitness, energy, injury, tactics, weights)
    worldIntegrity.ts  Cross-reference checks, run on content AND on saves
  /data
    /schemas     Zod schemas - the actual contract; types.ts re-exports z.infer of these
    /world       JSON world data (competitions, seasons, clubs, players, staff, fixtures)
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
exhaustive switch (`MatchEvent`, `Competition['type']`,
`NegotiationOffer['status']`, `PlayerAttributes['unit']`).
World state is treated as immutable — engine functions return new objects.
Game dates are `{ season, day }`, never JS `Date` (that's reserved for
real-world save timestamps); `Fixture.realDate` is an ISO **string**.

### Model rules that are easy to get wrong
- **Attributes are 0-99 and split by unit.** `PlayerAttributes` is a
  discriminated union: forwards carry `scrummaging/lineout/carrying/breakdown`,
  backs carry `passing/kicking/ballHandling`, and both share six general
  attributes. Narrow on `attributes.unit` before reading a unit-specific one.
- **Overall rating is derived, never stored.** `calculateOverall(player)` in
  `/engine/people/overall.ts` weights attributes per position using
  `POSITION_ATTRIBUTE_WEIGHTS`. Those weights must sum to 1 per position —
  `assertWeightsNormalised()` checks it, and a test enforces it.
- **Fitness and Energy are different things.** Fitness is persistent, 0-100,
  on the player, and matches report a `fitnessDeltas` cost that
  `applyMatchResult` writes back. Energy is in-match only and is *never*
  written back to a player or a save — not to the result either, which is why
  the energy tests read it through minutes played and substitutions instead.
- **Low fitness penalties are slopes, not thresholds.** The energy drain and
  the injury risk both taper linearly from full fitness
  (`fitnessMultiplier` in `simulateMatch`). `FITNESS.unfitToStartThreshold` is
  a *selection* rule only — it decides who can start, not how anyone performs.
- **A player has one position; a teamsheet has 15 jerseys.** `SelectedPlayer`
  carries the shirt he was picked in, which is what ratings split the pack by.
- **No transfer fees, no mid-contract transfers.** Recruitment is contract
  negotiation only: a player is approachable once his deal is inside its final
  months (`MARKET.approachWindowDays`, measured in days — not whole seasons),
  and a pre-contract cannot start before it ends. There is no market *value* in
  the codebase, only wage demands.
- **An offer's deadline and its answer date are two different things.**
  `responseDeadlineDays` is a term the *club* sets; `decisionDate` is when the
  target actually makes his mind up, derived from his standing and hidden from
  the UI. A deadline shorter than his thinking time lapses the offer unanswered,
  however good the money. Don't collapse the two back together.
- **`wageForClub` is not the number to beat — `askingWageFrom` is.** The second
  adds willingness to move (time left on the deal, standing gap, squad status)
  and floors the result at his current wage. Comparing an offer against
  `wageForClub` skips all the friction the market has.
- **`Fixture.realDate` is authored; `Fixture.date` is derived** by `loadWorld`
  from the season anchor, and `assertWorldIntegrity` asserts they agree.

Build order (code style guide §10): engine + data model → headless season sim
passing tests → box-score match engine → transfers/scouting → UI screens →
polish.

**Current state.** The data model is on design brief v2 (save version 6), and
the game runs end to end headless: `simulateSeason` plays a full 2025/26 season
across five competitions and produces tables, winners and statistics.

Working: world loading and integrity checks, the seeded RNG, derived overall
ratings, the calendar, the box-score match engine with tactics,
Energy/Fitness/minutes/injury durations and automatic substitutions, player
development and training, wages, contracts (players *and* staff), the whole
recruitment loop, and **the season loop** — `advanceDay`/`playMatchDay`, halt
conditions, derived league and pool tables, fixture scheduling, cup pools and
knockout brackets, injury countdowns, daily fitness recovery, monthly
development slices, and season-end processing.

Not built: scouting behaviour, news generation, and the entire UI and state
layer. `ScoutReport` is modelled and nothing produces one.

**Season loop rules that are easy to get wrong**
- **The order of operations in `advanceDay` is load-bearing** and the file says
  so. Condition ticks *before* the day's matches; knockout rounds are drawn
  *before* simulation; the market runs `proposeAiOffers` → `resolveDueOffers` →
  `applyDueSignings`, an order the market documents but does not enforce. Note
  `resolveDueOffers` returns the offers record, not a world.
- **The managed club's fixture is never simulated by the loop.** `advanceDay`
  halts on it and then *refuses to move* until `playMatchDay` resolves it —
  calling it again just re-raises the halt. Anything that reads "who is resting
  today" must exclude both squads of that held fixture, or the human's club
  collects a rest day on its own match day.
- **Standings are derived, never stored.** `computeStandings` folds played
  fixtures on demand. Don't add a standings collection to `WorldState`.
- **Halts are found by diffing** the world either side of a day, never by a
  `notified` flag on the entity. Adding a flag reintroduces a second truth.
- **Try bonuses come in two flavours.** `tryBonusMode` is `threshold` (four
  tries, win or lose — URC, Premiership) or `difference` (outscore by three
  *and* win — Top 14). They are different rules, not different numbers.
- **A bracket can have byes.** `KnockoutStage.byes` holds top seeds back to
  round two; the Top 14's top two enter at the semi-finals.
- **World data is generated from `scripts/source/`** by `pnpm build:world`.
  Edit the sources, not `/src/data/world/*.json` — the latter is overwritten.
  Player *attributes* are derived from an authored rating; the rating is the
  number to change.

Money is weekly throughout (`Contract.wagePerWeek`,
`Club.finances.wageBudgetPerWeek`) and deliberately rugby-scale: top wages
around €10k/week (~€510k/year), because union money is modest and nearly all
moves happen at contract expiry for no fee.

## Workflow
- Before implementing a feature of meaningful size, enter plan mode and write/update
  an entry in ROADMAP.md first.
- After a feature is implemented and tests pass, log it in CHANGELOG.md with the date.
- Run `/code-review` on the diff before considering a feature done.
- Prefer running single/targeted tests over the full suite during iteration.

## Match simulation
- Match results are generated by a stats-driven box-score sim engine. You never
  watch or intervene: you pick a 23, set tactics, simulate, and get a score, a
  box score and an ordered event list.
- The box score is **derived from** the ordered `MatchEvent[]` log rather than
  rolled alongside it, so the two can never disagree and the post-match event
  list is real rather than reconstructed. Do not collapse the engine to "just
  final numbers".
- Tactics counter each other through a matchup matrix, never as flat bonuses.
  Every coefficient lives in the single `TACTICS` block in `config.ts`;
  `tacticalMultipliers` in `/engine/match/tactics.ts` combines them and
  `simulateMatch` applies them as multipliers on probabilities the ratings have
  already decided — so no extra RNG draw, and tactics never determine an
  outcome. Every row *and* column of `TACTICS.attackVsDefence` must average
  1.00 (`assertMatrixBalanced`), or some option becomes a free win.
- Gameplan is the odd axis out: it buys variance and indiscipline, not an edge,
  through a form multiplier drawn **once per side per match**. Do not move that
  draw inside the possession loop — sixty independent jitters average out and
  leave the spread of final scores almost unchanged, which defeats the point.
- See ROADMAP.md "Match Engine" section for current design status.

## Gotchas / decisions
- **The shipped dataset is placeholder, not fact, whatever it looks like.** It
  uses real club and player names, but *nothing in it was checked against a
  published source* — there is no importer or citation in the repo, and the
  rosters were written out from LLM recall. Squad membership and ages for
  2025/26 are unreliable (Leinster's list includes players who had already left
  or retired); competition formats and points systems are likelier right but
  equally unverified. Don't quote it as fact, and don't "correct" a roster from
  memory — that reproduces the same errors with fresh confidence. See ROADMAP
  "Content fidelity" and the `scripts/buildWorld.ts` header. The engine is
  data-agnostic: all clubs/players/competitions live in editable JSON, so a
  corrected or fictional dataset drops in without code changes. (Personal
  project; distributing real names would require licensing, out of scope.)
- Rugby bonus-point scoring for league competitions: 4 pts win / 2 draw / 0
  loss, +1 try bonus at 4+ tries, +1 losing bonus within a losing margin
  (values are per-competition, see `/src/data/world/competitions.json`).
- Everything player-facing is one 0–99 scale: attributes, `potential`, staff
  ratings, club reputation, and the derived overall. There is no second scale
  to conflate it with any more.
- `Club.leagueCompetitionId` is the club's *league* only. Cup participation is
  derived from qualification rules each season, never stored on the club.
- `Club.facilities` and `Club.reputation` are retained schema fields that
  nothing reads in v1 — club star ratings are out of scope. Don't go looking
  for the consumer.
- Injury is embedded on the player rather than being its own keyed collection,
  even though the brief's sketch lists it separately. A standalone record would
  need `injury.playerId` to agree with the player it hangs off; embedding makes
  that disagreement unrepresentable.
- Two unrelated version numbers exist in persistence: Dexie's `version(1)` is
  the IndexedDB table schema, while `saveVersion` is the shape of the game data
  inside the row. Only `saveVersion` needs a migration when the domain model
  changes — bump `CURRENT_SAVE_VERSION` in `/src/engine/saveVersion.ts` and add
  the matching entry to `migrations` in `/src/persistence/migrations.ts`.
- Engine functions that need the clock take a `now` string parameter rather
  than calling `new Date()`, to keep them pure and deterministic.
