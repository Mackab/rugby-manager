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
  - Valuation first: a player's market value and wage demand derive from
    ability, age, remaining potential, and how long his contract has left.
    Everything else in the market negotiates against those two numbers.
  - Contracts are generated for the shipped squads, which ship without any —
    a world where nobody is contracted has no transfer market to speak of.
  - AI clubs answer offers by weighing the fee against their own asking price,
    which is the market value marked up by how reluctant they are to sell:
    squad depth at the position, whether the player starts, and contract
    length left. Offers resolve to accept / counter / reject, matching the
    `TransferOffer` discriminated union already in the model.
  - Rugby-scale money, not football's: fees top out near €1.3M and wages near
    €11k/week (~€570k/year), because rugby union transfer fees are modest and
    many moves happen at contract expiry for nothing. Club wage bills land at
    €7.8-10.7M/year, in range for the URC and Top 14 salary caps.
  - **Data limitation:** the stub squads are 24-25 players who are almost all
    internationals, so a club's whole roster sits near the cap. A real squad
    is ~40 with a long academy tail on far less. Wage-bill realism will
    improve on its own once the dataset is full-size.

### Phase 3 remaining
- Negotiation is single-round: an offer resolves to accept / counter / reject,
  but nothing yet tracks a back-and-forth over time, applies an accepted
  transfer to the world, or has AI clubs initiate their own bids. That needs
  the season loop's clock, so it belongs with Phase 4.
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