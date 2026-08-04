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
- [ ] Choose match-sim approach (event-based text sim vs statistical model)
- [ ] Core stats that drive outcomes (attack/defense/discipline/fitness/set-piece)
- [ ] Match commentary/text feed generation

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