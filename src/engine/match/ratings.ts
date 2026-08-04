// Turns a matchday squad into the handful of team ratings the simulator
// actually reasons about.
//
// Models how a rugby side's strengths are unevenly distributed: the set piece
// is the forwards' job, the backline creates most attacking threat, and goal
// kicking rests on one specialist rather than the average of the XV. Ratings
// come out on a 0-100 scale so rating differences read as percentages.
//
// Units are decided by the jersey a player was picked in, not the positions
// he lists: a winger covering at flanker packs down in the scrum regardless of
// what his profile says he is.
import { STARTING_POSITIONS, type SelectedPlayer } from './selection';
import type { Player, Position } from '../types';

export interface TeamRatings {
  attack: number;
  defence: number;
  setPiece: number;
  /** Quality of the designated goal kicker, not the team average. */
  goalKicking: number;
  /** Kicking out of hand - what actually wins the field-position battle. */
  tacticalKicking: number;
  discipline: number;
  fitness: number;
}

const FORWARD_POSITIONS: readonly Position[] = ['LH', 'HK', 'TH', 'L4', 'L5', 'FL', 'N8'];

/** A full XV fields eight forwards; used to scale a short side's ratings. */
export const FULL_TEAM_SIZE = STARTING_POSITIONS.length;

export function isForwardPosition(position: Position): boolean {
  return FORWARD_POSITIONS.includes(position);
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

export function calculateTeamRatings(selected: readonly SelectedPlayer[]): TeamRatings {
  const empty: TeamRatings = {
    attack: 0,
    defence: 0,
    setPiece: 0,
    goalKicking: 0,
    tacticalKicking: 0,
    discipline: 0,
    fitness: 0,
  };
  if (selected.length === 0) {
    // A club with nobody available still has to be given a match to lose.
    return empty;
  }

  const all = selected.map((s) => s.player);
  const forwards = selected.filter((s) => isForwardPosition(s.position)).map((s) => s.player);
  const backs = selected.filter((s) => !isForwardPosition(s.position)).map((s) => s.player);
  // Fall back to the whole side if a shortage left one unit empty.
  const pack = forwards.length > 0 ? forwards : all;
  const backline = backs.length > 0 ? backs : all;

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
      mean(all, (p) => p.attributes.technical.tackling),
      mean(all, (p) => p.attributes.mental.workRate),
      mean(all, (p) => p.attributes.mental.positioning),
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

  return {
    attack,
    defence,
    setPiece,
    goalKicking: toRating(Math.max(...all.map((p) => p.attributes.technical.placeKicking))),
    // The half-backs and fullback do the territorial kicking, but averaging
    // the backline keeps it from hinging on one man's presence.
    tacticalKicking: toRating(mean(backline, (p) => p.attributes.technical.kickingFromHand)),
    discipline: toRating(mean(all, (p) => p.attributes.mental.discipline)),
    fitness: toRating(mean(all, (p) => p.attributes.physical.stamina)),
  };
}

/**
 * Scales the ratings that depend on having bodies on the field. A side down to
 * fourteen men is measurably weaker than the same fifteen players' averages
 * suggest, and without this a raft of injuries or a red card would cost a team
 * nothing at all.
 */
export function scaleRatingsForNumbers(ratings: TeamRatings, onField: number): TeamRatings {
  const factor = Math.min(1, Math.max(0, onField / FULL_TEAM_SIZE));
  return {
    ...ratings,
    attack: ratings.attack * factor,
    defence: ratings.defence * factor,
    setPiece: ratings.setPiece * factor,
  };
}

/**
 * The player who takes shots at goal: the best place kicker on the field.
 * Ties break on id to stay deterministic.
 */
export function selectGoalKicker(selected: readonly SelectedPlayer[]): Player | undefined {
  let best: Player | undefined;
  for (const { player } of selected) {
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
