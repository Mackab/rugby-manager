// Turns a matchday squad into the handful of team ratings the simulator
// actually reasons about.
//
// Models how a rugby side's strengths are unevenly distributed: the set piece
// is the forwards' job, the backline creates most attacking threat, and goal
// kicking rests on one specialist rather than the average of the XV. Ratings
// come out on a 0-100 scale so rating differences read as percentages.
import type { Player, Position } from '../types';

export interface TeamRatings {
  attack: number;
  defence: number;
  setPiece: number;
  /** Quality of the designated goal kicker, not the team average. */
  goalKicking: number;
  discipline: number;
  fitness: number;
}

const FORWARD_POSITIONS: readonly Position[] = ['LH', 'HK', 'TH', 'L4', 'L5', 'FL', 'N8'];

export function isForward(player: Player): boolean {
  const primary = player.positions[0];
  return primary !== undefined && FORWARD_POSITIONS.includes(primary);
}

/** Attributes are 1-20; ratings are 0-100. */
function toRating(attributeAverage: number): number {
  return (attributeAverage / 20) * 100;
}

function average(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function mean(players: readonly Player[], pick: (player: Player) => number): number {
  return average(players.map(pick));
}

export function calculateTeamRatings(starters: readonly Player[]): TeamRatings {
  if (starters.length === 0) {
    // A club with nobody available still has to be given a match to lose.
    return { attack: 0, defence: 0, setPiece: 0, goalKicking: 0, discipline: 0, fitness: 0 };
  }

  const forwards = starters.filter(isForward);
  const backs = starters.filter((player) => !isForward(player));
  // Fall back to the whole XV if a shortage left one unit empty.
  const pack = forwards.length > 0 ? forwards : starters;
  const backline = backs.length > 0 ? backs : starters;

  const attack = toRating(
    average([
      mean(backline, (p) => p.attributes.technical.passing),
      mean(backline, (p) => p.attributes.technical.offload),
      mean(backline, (p) => p.attributes.physical.pace),
      mean(backline, (p) => p.attributes.mental.decisionMaking),
      mean(pack, (p) => p.attributes.technical.rucking),
      mean(pack, (p) => p.attributes.physical.strength),
    ]),
  );

  const defence = toRating(
    average([
      mean(starters, (p) => p.attributes.technical.tackling),
      mean(starters, (p) => p.attributes.mental.workRate),
      mean(starters, (p) => p.attributes.mental.positioning),
    ]),
  );

  const setPiece = toRating(
    average([
      mean(pack, (p) => p.attributes.technical.scrummaging),
      mean(pack, (p) => p.attributes.technical.lineoutJumping),
      mean(pack, (p) => p.attributes.technical.lineoutThrowing),
      mean(pack, (p) => p.attributes.physical.jumpReach),
    ]),
  );

  const goalKicking = toRating(
    Math.max(...starters.map((player) => player.attributes.technical.placeKicking)),
  );

  return {
    attack,
    defence,
    setPiece,
    goalKicking,
    discipline: toRating(mean(starters, (p) => p.attributes.mental.discipline)),
    fitness: toRating(mean(starters, (p) => p.attributes.physical.stamina)),
  };
}

/**
 * The player who takes shots at goal: the best place kicker on the field.
 * Ties break on id to stay deterministic.
 */
export function selectGoalKicker(starters: readonly Player[]): Player | undefined {
  let best: Player | undefined;
  for (const player of starters) {
    if (
      !best ||
      player.attributes.technical.placeKicking > best.attributes.technical.placeKicking ||
      (player.attributes.technical.placeKicking === best.attributes.technical.placeKicking &&
        player.id < best.id)
    ) {
      best = player;
    }
  }
  return best;
}
