# Roadmap

Status values: Not started / In progress / Blocked / Done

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
- [ ] Player attributes & progression
- [ ] Training system
- [ ] Transfers & contracts

## Phase 4 — Season Loop
- [ ] Fixture scheduling across competitions
- [ ] Standings/tables
- [ ] Season-end processing (promotion, awards, player aging)

## Phase 5 — UI/UX
- [ ] Squad screen, tactics screen, match-day screen
- [ ] Save management UI

## Backlog / Ideas (not scheduled)
- [ ] International call-ups
- [ ] Injuries system
- [ ] Youth academy