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
- **Tactics are modelled but not wired into match outcomes.** The matrix
  constants exist in `config.ts`; `simulateMatch` does not consume them yet.
  This is the next piece of match-engine work.
- `ScoutAssignment` and scouting behaviour — needs the season clock.
- Competition tiebreakers and playoff formats — not modelled speculatively
  before anything consumes them.
- Premiership and Challenge Cup — no clubs in the stub set to populate them.

## Phase 4 — Season Loop
- [ ] The day-by-day advance loop and its halt conditions (own match day,
      contract responses, scout reports, injuries, international windows
      opening/closing, contracts entering their final months, season end)
- [ ] Fixture scheduling across competitions
- [ ] Standings/tables
- [ ] Applying match results: fitness, injuries, table movement
- [ ] Season-end processing and the final negotiation window

## Phase 5 — UI/UX
- [ ] Squad screen, tactics screen, match-day screen
- [ ] Save management UI

## Backlog / Ideas (not scheduled)
- [ ] Youth academy, regens, multi-season aging (out of scope for v1)
- [ ] Player morale, and with it the promised-squad-position contract term