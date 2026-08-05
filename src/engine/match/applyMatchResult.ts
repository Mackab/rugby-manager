// Writing a match back into the world.
//
// `simulateMatch` is pure and reports what a match cost - fitness deltas,
// injuries with durations - without touching anything. This is the other half:
// the point at which eighty minutes leaves a permanent mark on a squad.
//
// Kept separate from the simulator on purpose. The sim has to be re-runnable
// and inspectable without mutating a career, and results for the thirty other
// fixtures on a matchday are applied by the same code path as the player's own.
//
// Nothing calls this yet - the day loop that will is Phase 4 work.
import { adjustedInjuryDays } from '../people/coaching';
import type { Club, Fixture, Injury, MatchResult, Player, WorldState } from '../types';

export class MatchResultError extends Error {}

/** Severities in ascending order, so two knocks can be compared. */
const SEVERITY_ORDER: readonly Injury['severity'][] = ['knock', 'minor', 'moderate', 'serious'];

function severityRank(severity: Injury['severity']): number {
  return SEVERITY_ORDER.indexOf(severity);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The injury a player ends up carrying. A man already in the treatment room
 * who comes back and breaks down again keeps whichever lay-off is longer,
 * rather than having a fresh knock overwrite a torn hamstring.
 */
function worseInjury(existing: Injury | null, incoming: Injury): Injury {
  if (!existing) {
    return incoming;
  }
  if (incoming.daysRemaining > existing.daysRemaining) {
    return incoming;
  }
  if (
    incoming.daysRemaining === existing.daysRemaining &&
    severityRank(incoming.severity) > severityRank(existing.severity)
  ) {
    return incoming;
  }
  return existing;
}

/**
 * Applies a finished match to the world: fitness spent, injuries picked up,
 * the fixture marked played, and the result itself filed against its id.
 *
 * Returns a new `WorldState`; nothing here mutates (code style guide §4).
 * Physiotherapist quality shortens each lay-off at the moment it lands, so the
 * duration stored on the player is the one his club will actually serve -
 * `daysRemaining` then only ever counts down, and no other code has to
 * remember to ask the treatment room how good it is.
 *
 * Idempotent. The day loop will be re-runnable and a save can be reloaded
 * mid-day, and applying a match twice would spend the fitness twice and land
 * every injury again - a silent one, because the world stays perfectly valid
 * afterwards. `fixture.status` is the record of what has already happened, and
 * it is set here because nothing else in the engine writes it.
 */
export function applyMatchResult(world: WorldState, result: MatchResult): WorldState {
  const fixture = world.fixtures[result.fixtureId];
  if (!fixture) {
    throw new MatchResultError(`Match result ${result.id} references unknown fixture`);
  }
  if (fixture.status === 'played') {
    return world;
  }

  const players: Record<string, Player | undefined> = { ...world.players };

  const clubOf = (player: Player): Club | undefined =>
    player.clubId === null ? undefined : world.clubs[player.clubId];

  for (const [playerId, delta] of Object.entries(result.fitnessDeltas)) {
    if (delta === undefined) {
      continue;
    }
    const player = players[playerId];
    if (!player) {
      throw new MatchResultError(
        `Match result ${result.id} reports fitness for unknown player ${playerId}`,
      );
    }
    players[playerId] = { ...player, fitness: clamp(player.fitness + delta, 0, 100) };
  }

  for (const injury of result.injuriesGenerated) {
    const player = players[injury.playerId];
    if (!player) {
      throw new MatchResultError(
        `Match result ${result.id} reports an injury to unknown player ${injury.playerId}`,
      );
    }
    const club = clubOf(player);
    const days = club
      ? adjustedInjuryDays(club, world, injury.daysRemaining)
      : injury.daysRemaining;

    players[injury.playerId] = {
      ...player,
      injury: worseInjury(player.injury, { daysRemaining: days, severity: injury.severity }),
    };
  }

  const played: Fixture = { ...fixture, status: 'played', resultId: result.id };

  return {
    ...world,
    players: players as WorldState['players'],
    fixtures: { ...world.fixtures, [fixture.id]: played },
    matchResults: { ...world.matchResults, [result.id]: result },
  };
}
