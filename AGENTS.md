# Codex instructions

## Start here

Before reviewing or changing this project, read:

1. `CLAUDE.md`
2. `rugby-manager-design-brief-v2.md`
3. `rugby-manager-style-guide-code.md`
4. `ROADMAP.md`

For UI work, also read:

5. `rugby-manager-style-guide-ui.md`

Treat the current design brief and style guides as binding.

`rugby-manager-design-brief.md` is superseded and is retained for historical
reference only. Do not implement against it.

## Project state

This is a Football Manager-style rugby union management simulation.

The headless engine and 2025/26 content pack are substantially implemented.
The engine can simulate a full season across five competitions.

The principal remaining v1 work is:

- UI and Zustand state integration
- squad, tactics and match-day screens
- save management UI
- scouting behaviour
- news generation

Consult `ROADMAP.md` for the current status. Do not infer current project status
from old changelog entries alone.

## Sources of truth

Use the documents for these purposes:

- Product requirements: `rugby-manager-design-brief-v2.md`
- Code architecture and conventions: `rugby-manager-style-guide-code.md`
- UI design: `rugby-manager-style-guide-ui.md`
- Current work and deferred items: `ROADMAP.md`
- Historical completed work: `CHANGELOG.MD`
- Detailed implementation guidance and project gotchas: `CLAUDE.md`

Do not use `CHANGELOG.MD` as the primary specification for new work.

When documents conflict:

1. The current design brief wins for product behaviour and scope.
2. The code style guide wins for architecture and coding conventions.
3. The UI style guide wins for visual implementation.
4. `ROADMAP.md` determines current status.
5. Ask the user before silently resolving any remaining conflict.

## Non-negotiable architecture rules

- `/src/engine` must remain pure TypeScript.
- `/src/engine` must not import React, DOM APIs or `/src/ui`.
- UI code must not mutate world state directly.
- UI actions must call engine functions through the state layer.
- All engine randomness must use the seeded project PRNG.
- Never use `Math.random` inside `/src/engine`.
- Preserve deterministic behaviour: the same seed and inputs must produce the
  same output.
- Zod schemas are the data contract.
- TypeScript domain types must remain derived from the schemas.
- World state is immutable. Engine functions return new objects.
- Standings are derived and must not be stored in `WorldState`.
- Overall player ratings are derived and must not be stored.
- Fitness is persistent player state.
- Energy is match-only state and must not be persisted.
- Use the existing branded IDs and discriminated unions.
- Preserve exhaustive handling of union variants.
- Do not introduce a second source of truth for derived state.
- Engine functions that need the clock must receive it as an argument rather
  than reading the real system clock.
- Preserve save-version and migration conventions described in `CLAUDE.md`.

Read `CLAUDE.md` and the code style guide for the full rules and exceptions.

## Season-loop rules

The order of operations in `advanceDay` is load-bearing.

Preserve the documented ordering for:

- condition recovery and injury countdowns
- knockout-round creation
- match simulation
- recruitment proposals
- offer resolution
- due signings

The managed club's fixture must not be simulated automatically by the day loop.

When the season loop reaches a managed-club fixture:

- it must halt
- repeated advancement must not skip the fixture
- the fixture must be resolved through `playMatchDay`
- both squads must be excluded from rest-day treatment

Standings must continue to be computed from played fixtures rather than written
to stored state.

Halt conditions must continue to be detected by comparing world state before and
after a day. Do not add persistent notification flags that duplicate this state.

## Match-engine rules

- Match results must remain deterministic for a given seed and input.
- Match events are the source for the derived box score.
- Do not generate a box score independently from the event log.
- Tactics must influence probabilities through the existing matchup system.
- Do not convert tactics into flat unconditional bonuses.
- Keep tactic coefficients in the existing central configuration.
- Preserve matrix-balance checks.
- Gameplan affects variance and discipline rather than granting a free edge.
- Do not move the gameplan form draw into the possession loop.
- Fitness and in-match Energy must remain separate.
- Team ratings must reflect substitutions and players currently on the field.
- Match application must remain idempotent.
- A played fixture must not be applied twice.

## Recruitment rules

- There are no transfer fees.
- Recruitment is based on contracts and pre-contract negotiation.
- A player becomes approachable inside the configured final-months window.
- The club's response deadline and the player's decision date are different.
- Do not collapse them into a single value.
- Use `askingWageFrom` for a player-specific demand.
- Do not substitute the more general `wageForClub` value.
- Wage headroom must include live commitments as well as signed contracts.
- Signing application must move the player and create the contract consistently.
- Preserve the documented order:
  `proposeAiOffers` → `resolveDueOffers` → `applyDueSignings`.

## Competition and standings rules

- Competition formats belong to competition data.
- Points systems and tiebreakers are competition-specific.
- Try bonuses support both threshold and try-difference modes.
- Do not treat these as the same rule with different numeric values.
- Knockout brackets may contain byes.
- Preserve deterministic final ordering when all listed tiebreakers are equal.
- Derived standings must reconcile with match results.
- Do not store league or pool tables in world state.

## Data rules

World data under `/src/data/world` is generated.

When changing clubs, players, staff, competition content, fixture content or
authored ratings, edit the relevant source under `scripts/source/` and run:

```bash
pnpm build:world
```

Do not manually edit generated world JSON unless explicitly instructed.

The shipped data has different confidence levels:

- club lists and competition formats may represent real structures
- player ratings are authored judgement
- player attributes are derived from authored ratings
- some fixture pairings are generated
- documented competition deviations must remain explicit

Do not present authored ratings or generated pairings as verified real-world
facts.

## Commands

Use the project's existing package manager and scripts:

```bash
pnpm install
pnpm dev
pnpm build
pnpm test
pnpm test -- <name>
pnpm lint
pnpm typecheck
pnpm build:world
```

Prefer targeted tests while iterating.

Before declaring substantial work complete, run the relevant broader tests,
type checking and linting unless the user explicitly limits the task.

Do not claim a command passed unless it was actually run successfully.

## Working procedure

Before editing:

1. Inspect `git status`.
2. Read the relevant documentation.
3. Inspect the relevant implementation and tests.
4. State your understanding of the task.
5. Propose a focused plan.
6. List the files likely to change.
7. Explain how the work will be verified.
8. Identify assumptions, conflicts and risks.

Do not begin substantial edits until the plan has been reviewed.

During implementation:

- Keep the change limited to the approved task.
- Follow established code patterns.
- Do not rewrite unrelated code.
- Do not add dependencies without permission.
- Do not change architecture without explicitly calling it out.
- Do not change schemas casually.
- Do not modify secrets or environment files.
- Do not delete files without permission.
- Preserve deterministic behaviour.
- Add or update tests for changed engine behaviour.
- Prefer independent assertions over tests that merely repeat the implementation.
- Keep UI-only state separate from simulation state.
- Do not duplicate engine-derived data in Zustand.

After implementation:

- Run targeted tests during iteration.
- Run the relevant broader tests before declaring the task complete.
- Run type checking and linting where appropriate.
- Report every command run and its result.
- List every changed file.
- Explain how the user can manually verify the result.
- State any unverified behaviour, assumptions or remaining risks.
- Do not commit or push unless explicitly instructed.

## Documentation procedure

Before implementing a meaningful feature, confirm that `ROADMAP.md` contains an
accurate entry for it.

After implementation and successful verification:

- update the relevant status in `ROADMAP.md`
- add a dated entry to `CHANGELOG.MD`
- describe what actually shipped
- include important fixes, limitations and deliberate deviations
- record rejected approaches when they explain an important design decision
- do not describe planned behaviour as completed behaviour

Do not rewrite historical roadmap or changelog entries merely because the model
has changed since they were written. Add a superseding note instead.

Do not update documentation merely to make it agree with an incorrect
implementation.

## Review procedure

When asked to review code:

- Default to read-only review.
- Do not edit files unless explicitly asked.
- Read the relevant requirements and project instructions.
- Inspect the diff, surrounding implementation and tests.
- Prioritise:
  - correctness
  - deterministic behaviour
  - accidental mutation
  - architecture-boundary violations
  - data integrity
  - save compatibility
  - season-loop ordering
  - recruitment timing
  - competition edge cases
  - performance regressions
  - missing or weak tests
- Include file paths and precise code locations.
- Explain why each issue is reachable.
- Explain the likely user-visible consequence.
- Recommend a focused correction.
- Suggest a regression test where appropriate.
- Rank findings by severity.
- Do not invent findings to make the review appear comprehensive.
- Clearly state when no material problems are found.

## Git safety

- Do not commit unless explicitly instructed.
- Do not push unless explicitly instructed.
- Do not switch branches unless explicitly instructed.
- Do not discard uncommitted work.
- Do not overwrite another coding agent's unfinished work.
- Do not use destructive Git commands such as `git reset --hard`.
- Do not rewrite history.
- Do not force-push.
- Inspect the current diff before and after making changes.
