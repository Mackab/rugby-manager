# Rugby Manager - v1 Game Design Brief

## Overview

A single-player, Football-Manager-style rugby union management game, built as a browser game (desktop app wrapper is a later phase). The player manages a real club across multiple real leagues plus a European cup competition, over a multi-season career in a single save.

The heart of the game is **squad building**: scouting, transfers, and contracts. Matches resolve as box scores - no commentary or visual sim - but reveal in a staged, tension-building way. A full season should be playable in a few evenings.

Real club names and real player rosters are used. This is a personal project; distribution would require licensing, which is out of scope. The engine must be **data-agnostic**: all clubs, players, and competitions live in editable data files (JSON or SQLite), so real data is content, not code.

## Core Loop

1. **Between matches:** review squad fitness/injuries, respond to transfer market activity, assign scouts, negotiate contracts, handle board expectations and press conferences.
2. **Match day:** pick the 23, set tactics (formation/style, set-piece priorities), simulate.
3. **Match reveal:** score and key stats tick in across phases (20', HT, 60', FT) to build tension - no commentary engine, just staged box-score reveal.
4. **Post-match:** box score, player ratings, injury/fatigue outcomes, league table movement.
5. **Season end:** cup/league outcomes, board review, contract expiries, retirements, regen youth intake, transfer window.

Success in the loop should always trace back to squad-building decisions: the match engine exists to validate (or punish) recruitment.

## v1 Feature List

**World & competitions**
- Multiple real leagues (e.g. URC, Top 14, Premiership) with real clubs and real players (~40+ clubs, ~1500+ players, stored as editable data files)
- Cross-league European cup competition with qualification from league placement
- Unified season calendar coordinating league rounds and cup fixtures

**Match engine**
- Box-score simulator: possession, territory, tries, conversions, penalties, cards, set-piece success rates (scrums/lineouts), driven by player ratings + tactics
- Staged reveal pacing (phase-by-phase score/stat updates)
- Fatigue and injury generation per match; fatigue accumulates across the calendar and forces rotation

**Squad & career (the core)**
- Scouting: assign scouts to regions/leagues, reports improve knowledge of player attributes over time
- Transfers: offers, negotiations, AI clubs buying/selling with their own squad needs
- Contracts: wages, lengths, expiries, renewal negotiations
- Tactics and match-day squad selection (23-man rugby squads, position validity)
- Board expectations and job security (sackable)
- Press conferences (lightweight)

**Progression**
- Single save, multi-season career
- Player aging, development, and retirement
- Procedural regen/youth players backfill retirements (world diverges from reality after season 1, FM-style)

**UI**
- Clean modern panel-based interface, FM24-style: sidebar navigation, data tables, player/club profile pages, match-day screen

## Explicitly Out of Scope (for now)

- Multiplayer in any form
- Desktop app packaging (browser only for v1)
- Text commentary and 2D/visual match simulation (engine should emit internal match events so commentary can be layered on later)
- Deep kicking-strategy and detailed set-piece tactical instructions (set pieces are stat-based only)
- Multiple saves/profiles
- International rugby, national teams, and leagues beyond the chosen set
- Licensing/distribution concerns (personal project)
- Editors, mods, or in-game data editing UI (data files are edited externally)

## Data Model Sketch

Entities and key relationships (storage: JSON files or SQLite, loaded into game state):

- **Competition** - id, type (league | cup), country/region, rules (points system, playoff format, cup qualification criteria)
- **Season** - year, calendar of rounds, participating competitions
- **Club** - id, name, league, budget (transfer + wage), reputation, board expectation level, facilities
- **Player** - id, name, age, positions[], attributes (physical/technical/mental, incl. set-piece-relevant stats), current ability / potential, fatigue, morale, injury status, club id, `is_regen` flag
- **Contract** - player id, club id, wage, end date, clauses (minimal for v1)
- **Fixture** - competition, round, date, home/away club ids, result id
- **MatchResult** - box score: score by phase (20/HT/60/FT), tries/cons/pens per side, possession, territory, scrum/lineout success, cards, player ratings, injuries generated
- **TransferOffer** - player, from club, to club, fee, status, negotiation state
- **ScoutAssignment / ScoutReport** - scout, target region or player, knowledge level, revealed attribute ranges
- **Manager (player character)** - club, board confidence, career history
- **PressEvent** - trigger (result/transfer/milestone), question set, response effects (morale/board confidence)
- **SaveGame** - single slot: full world state serialized

Simulation note: the match engine should internally generate an ordered list of match events (score events, cards, injuries) even though v1 only renders aggregates - this is what makes staged reveal work now and commentary possible later.
