// Running a whole season headless.
//
// This is what the engine/UI split is for (code style guide §3): a full
// multi-league season simulates from the command line with no screen in
// existence. The integration test built on this is the canary for engine
// regressions (§9) - if tables stop reconciling or scorelines drift out of
// band, it fails here rather than in a UI nobody has written yet.
//
// It is also the "simulate to end of season" the UI will eventually offer, so
// it lives in the engine rather than in a test helper.

import { SEASON } from '../config';
import type { Halt, MatchResult, SaveGame } from '../types';
import {
  advanceDay,
  ownFixtureOn,
  playMatchDay,
  seasonFor,
  type AdvanceOptions,
} from './advanceDay';
import { seasonLengthInDays } from './calendar';
import { endSeason, type SeasonEndResult } from './seasonEnd';

export class SimulateSeasonError extends Error {}

export interface SimulateSeasonOptions extends AdvanceOptions {
  /**
   * Play the managed club's fixtures automatically, with the sim picking the
   * 23. Required for a headless run: `advanceDay` refuses to step past an
   * unplayed fixture of the managed club, which is the whole point of the
   * match-day halt.
   */
  autoPlayManagedFixtures?: boolean;
  /** Called on every halt, so a caller can watch the season unfold. */
  onHalt?: (halts: readonly Halt[], save: SaveGame) => void;
}

export interface SimulateSeasonResult extends SeasonEndResult {
  results: MatchResult[];
  /** Every halt raised over the season, in the order they fired. */
  halts: Halt[];
  daysAdvanced: number;
}

/**
 * Advances from the current date to the end of the season.
 *
 * Halts do not stop it - they are collected and reported through `onHalt`. A
 * headless run has nobody to stop for, and the point is to reach the end and
 * check what the season produced.
 */
export function simulateSeason(
  save: SaveGame,
  options: SimulateSeasonOptions,
): SimulateSeasonResult {
  const season = seasonFor(save.world, save.currentDate);
  const lastDay = seasonLengthInDays(season);

  let current = save;
  const results: MatchResult[] = [];
  const halts: Halt[] = [];
  let daysAdvanced = 0;

  // Stopping at `day < lastDay` would leave a managed fixture ON the last day
  // unplayed: `advanceDay` moves the clock to that day and raises the match-day
  // halt in the same step, so the loop would exit before the auto-play branch
  // below ever ran, and `endSeason` would summarise a season missing its final.
  // The Top 14 final is on the last day of the shipped calendar, so a managed
  // French club hits this every time. Running on while the club still owes a
  // match keeps the last day no different from any other.
  const unfinished = (): boolean =>
    current.currentDate.day < lastDay ||
    ownFixtureOn(current.world, current.currentDate, options.managedClubId) !== undefined;

  while (unfinished() && daysAdvanced < SEASON.maxDaysPerAdvance) {
    const advanced = advanceDay(current, options);
    const clockMoved = advanced.save.currentDate.day !== current.currentDate.day;

    // A stationary clock means `advanceDay` refused to step past the managed
    // club's unplayed fixture. Auto-playing it here rather than adding a bypass
    // flag to `advanceDay` keeps that guard honest: the clock really is blocked
    // until somebody plays the match, in a headless run as much as a played one.
    if (!clockMoved) {
      if (!options.autoPlayManagedFixtures) {
        throw new SimulateSeasonError(
          "simulateSeason stopped on the managed club's match day. Pass " +
            'autoPlayManagedFixtures to run headless, or play it with playMatchDay.',
        );
      }
      const played = playMatchDay(current, options);
      results.push(...played.results);
      if (played.halts.length > 0) {
        halts.push(...played.halts);
        options.onHalt?.(played.halts, played.save);
      }
      current = played.save;
      continue;
    }

    results.push(...advanced.results);
    if (advanced.halts.length > 0) {
      halts.push(...advanced.halts);
      options.onHalt?.(advanced.halts, advanced.save);
    }
    current = advanced.save;
    daysAdvanced += 1;
  }

  return { ...endSeason(current, options.managedClubId), results, halts, daysAdvanced };
}
