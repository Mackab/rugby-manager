// Turns a matchday squad into the handful of team ratings the simulator
// actually reasons about.
//
// Models how a rugby side's strengths are unevenly distributed: the set piece
// is the forwards' job, the backline creates most attacking threat, and goal
// kicking rests on one specialist rather than the average of the XV. Ratings
// come out on the same 0-99 scale as the attributes feeding them, so rating
// differences read as percentage-point gaps.
//
// Units are decided by the jersey a player was picked in, not the position he
// lists: a winger covering at flanker packs down in the scrum regardless of
// what his profile says he is.
import { isForwardPosition } from '../people/overall';
import type { BackAttributes, ForwardAttributes, Player } from '../types';
import { STARTING_POSITIONS, type SelectedPlayer } from './selection';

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

/** A full XV fields fifteen; used to scale a short side's ratings. */
export const FULL_TEAM_SIZE = STARTING_POSITIONS.length;

function average(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function mean(players: readonly Player[], pick: (player: Player) => number): number {
  return average(players.map(pick));
}

/** Forward-only attributes, or 0 for a back who has none. */
function forwardAttribute(player: Player, key: keyof Omit<ForwardAttributes, 'unit'>): number {
  return player.attributes.unit === 'forward' ? player.attributes[key] : 0;
}

/** Back-only attributes, or 0 for a forward who has none. */
function backAttribute(player: Player, key: keyof Omit<BackAttributes, 'unit'>): number {
  return player.attributes.unit === 'back' ? player.attributes[key] : 0;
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

  const attack = average([
    mean(backline, (p) => backAttribute(p, 'passing')),
    mean(backline, (p) => backAttribute(p, 'ballHandling')),
    mean(backline, (p) => p.attributes.speed),
    mean(backline, (p) => p.attributes.intelligence),
    mean(pack, (p) => forwardAttribute(p, 'carrying')),
    mean(pack, (p) => p.attributes.strength),
  ]);

  const defence = average([
    mean(all, (p) => p.attributes.tackling),
    mean(all, (p) => p.attributes.defence),
    mean(all, (p) => p.attributes.intelligence),
  ]);

  const setPiece = average([
    mean(pack, (p) => forwardAttribute(p, 'scrummaging')),
    mean(pack, (p) => forwardAttribute(p, 'lineout')),
    mean(pack, (p) => forwardAttribute(p, 'breakdown')),
    mean(pack, (p) => p.attributes.strength),
  ]);

  return {
    attack,
    defence,
    setPiece,
    goalKicking: Math.max(0, ...all.map((p) => backAttribute(p, 'kicking'))),
    // The half-backs and fullback do the territorial kicking, but averaging
    // the backline keeps it from hinging on one man's presence.
    tacticalKicking: mean(backline, (p) => backAttribute(p, 'kicking')),
    // No discipline attribute survives the v2 model, so intelligence stands
    // in for it: the players who read the game concede fewer needless
    // penalties. A dedicated attribute would be better if discipline ever
    // becomes a thing the manager can coach.
    discipline: mean(all, (p) => p.attributes.intelligence),
    fitness: mean(all, (p) => p.attributes.stamina),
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
  let bestKicking = -1;
  for (const { player } of selected) {
    const kicking = backAttribute(player, 'kicking');
    if (kicking > bestKicking || (kicking === bestKicking && best && player.id < best.id)) {
      best = player;
      bestKicking = kicking;
    }
  }
  return best;
}

export { backAttribute, forwardAttribute };
