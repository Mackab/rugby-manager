// The save format version describes the shape of WorldState, which the
// engine owns - so the constant lives here rather than in /persistence,
// and the migration chain in /persistence imports it. Bump this whenever a
// breaking change to world-state shape lands, and add the matching
// migration (code style guide §6).
//
// History:
//   1 - initial world state
//   2 - added `world.staff`
//   3 - design brief v2: 0-99 attributes split by unit, derived overall
//       rating, Fitness/Energy split, persistent injuries, seasons and real
//       calendar dates, negotiation offers in place of transfer offers
//   4 - recruitment: response time became a negotiation term
//       (`responseDeadlineDays`), offers carry the target's own `decisionDate`,
//       and a signed offer is a terminal status rather than a deleted row
//   5 - tactics wired into the match engine: a `MatchResult` records the
//       `TacticSet` each side played, which is otherwise unrecoverable for an
//       AI club that chose its own inside the simulation
//   6 - the season loop: competitions carry a group-stage and knockout-stage
//       format, fixtures carry a stage and pool, clubs carry a training
//       schedule, players carry banked development credit, and a save records
//       why the clock last stopped
//   7 - the fixture calendar: domestic rounds no longer share a date with a
//       European knockout weekend, and a club scheduled twice on one day is
//       now a world-integrity error rather than a match quietly simulated
//       behind the manager's back
export const CURRENT_SAVE_VERSION = 7;
