// What a day does to a squad when nobody is playing.
//
// Three things that the rest of the engine already knew how to compute and
// nothing ever called: injuries counting down, fitness coming back between
// matches, and training turning into attributes.
//
// Injuries are the starkest of the three. `applyMatchResult` writes a lay-off
// with a duration in days and, before this module existed, nothing anywhere
// decremented it - an injured player was injured for the rest of time.

import { FITNESS, SEASON } from '../config';
import { dailyFitnessRecovery } from '../people/coaching';
import { developPlayer, developmentContextForClub } from '../people/development';
import type { Rng } from '../rng';
import type { ClubId, GameDate, Player, PlayerId, Season, WorldState } from '../types';
import { seasonLengthInDays } from './calendar';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * One day off every lay-off; anyone who reaches zero is available again.
 *
 * The duration stored on the player is already physio-adjusted -
 * `applyMatchResult` applies the treatment room's quality at the moment the
 * injury lands - so this only ever counts down. Nothing here has to know how
 * good a club's medical staff are.
 */
export function tickInjuries(world: WorldState): WorldState {
  const players: Record<string, Player | undefined> = { ...world.players };
  let changed = false;

  for (const [playerId, player] of Object.entries(world.players)) {
    if (!player?.injury) {
      continue;
    }
    const daysRemaining = player.injury.daysRemaining - 1;
    players[playerId] = {
      ...player,
      injury: daysRemaining <= 0 ? null : { ...player.injury, daysRemaining },
    };
    changed = true;
  }

  return changed ? { ...world, players: players as WorldState['players'] } : world;
}

/**
 * Fitness recovered by everyone who did not play today.
 *
 * A match already costs fitness through `MatchResult.fitnessDeltas`, so
 * crediting a day's rest to someone who has just played eighty minutes would
 * hand part of it straight back. The recovery rate is per club, because a good
 * fitness trainer is what makes a squad turn around quickly.
 */
export function recoverFitness(
  world: WorldState,
  playedToday: ReadonlySet<PlayerId>,
): WorldState {
  const players: Record<string, Player | undefined> = { ...world.players };
  const recoveryByClub = new Map<ClubId, number>();
  let changed = false;

  for (const [playerId, player] of Object.entries(world.players)) {
    if (!player || playedToday.has(player.id) || player.fitness >= 100) {
      continue;
    }

    let recovery: number = FITNESS.recoveryPerRestDay;
    if (player.clubId !== null) {
      let clubRecovery = recoveryByClub.get(player.clubId);
      if (clubRecovery === undefined) {
        const club = world.clubs[player.clubId];
        clubRecovery = club ? dailyFitnessRecovery(club, world) : FITNESS.recoveryPerRestDay;
        recoveryByClub.set(player.clubId, clubRecovery);
      }
      recovery = clubRecovery;
    }

    players[playerId] = { ...player, fitness: clamp(player.fitness + recovery, 0, 100) };
    changed = true;
  }

  return changed ? { ...world, players: players as WorldState['players'] } : world;
}

/** Whether today is a development day. */
export function isDevelopmentDay(date: GameDate): boolean {
  return date.day > 0 && date.day % SEASON.developmentIntervalDays === 0;
}

/**
 * Minutes each player has played in a season so far.
 *
 * Derived from the match results rather than accumulated on the player, for the
 * same reason standings are derived: it is a fold over data the world already
 * holds, and a stored counter is a second truth that has to be kept in step
 * with every path that applies a result.
 */
export function seasonMinutes(world: WorldState, seasonNumber: number): Map<PlayerId, number> {
  const minutes = new Map<PlayerId, number>();

  for (const fixture of Object.values(world.fixtures)) {
    if (!fixture || fixture.date.season !== seasonNumber || fixture.resultId === null) {
      continue;
    }
    const result = world.matchResults[fixture.resultId];
    if (!result) {
      continue;
    }
    for (const [playerId, played] of Object.entries(result.minutesPlayed)) {
      if (played === undefined) {
        continue;
      }
      minutes.set(playerId as PlayerId, (minutes.get(playerId as PlayerId) ?? 0) + played);
    }
  }

  return minutes;
}

/**
 * A month's worth of training, applied to every contracted player.
 *
 * Minutes are annualised before they reach `developPlayer`: the playing-time
 * term is measured against a whole season's saturation figure, so feeding it
 * minutes-to-date would score every regular starter as a fringe player in
 * September and let him catch up only in May. Dividing by the share of the
 * season elapsed asks the right question - "is he playing regularly?" - at
 * every point in the year.
 *
 * Clubs and their squads are walked in id order so the RNG draws in a fixed
 * sequence (code style guide §5).
 */
export function runDevelopmentSlice(
  world: WorldState,
  season: Season,
  today: GameDate,
  rng: Rng,
): WorldState {
  const length = seasonLengthInDays(season);
  const elapsed = clamp(today.day / length, 1 / length, 1);
  const cycleFraction = Math.min(SEASON.developmentIntervalDays / length, 1);
  const minutes = seasonMinutes(world, season.seasonNumber);

  const players: Record<string, Player | undefined> = { ...world.players };
  const clubIds = Object.keys(world.clubs).sort();

  for (const clubId of clubIds) {
    const club = world.clubs[clubId as ClubId];
    if (!club) {
      continue;
    }

    for (const playerId of [...club.squadPlayerIds].sort()) {
      const player = players[playerId];
      if (!player) {
        continue;
      }
      const context = developmentContextForClub(club, world, {
        minutesPlayed: (minutes.get(player.id) ?? 0) / elapsed,
        cycleFraction,
      });
      players[playerId] = developPlayer(player, context, rng);
    }
  }

  return { ...world, players: players as WorldState['players'] };
}
