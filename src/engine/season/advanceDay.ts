// The clock.
//
// The game runs on a day-by-day clock advanced by a single button (design brief
// v2, core loop). Every day is simulated including every other club's fixtures,
// and the clock runs silently until it hits a halt condition.
//
// THE ORDER OF OPERATIONS IN `advanceDay` IS LOAD-BEARING. In particular:
//
//   - Injuries tick down and fitness recovers BEFORE the day's matches, so a
//     player whose lay-off ends today is available today rather than tomorrow,
//     and nobody is credited a rest day for a match he is about to play.
//   - Knockout rounds are drawn BEFORE simulation, so a bracket whose ties fall
//     today exists in time to be played today.
//   - The three market functions run in the order the market documents and does
//     not enforce: propose, then resolve, then sign. Proposing after resolving
//     would have a target answer offers that had not been made when he sat down
//     to think about them.
//
// The managed club's own fixture is deliberately NOT simulated here. The loop
// halts on it so the manager can pick a 23 and set tactics; `playMatchDay` is
// the only way past it.

import { SEASON } from '../config';
import { applyMatchResult } from '../match/applyMatchResult';
import { simulateMatch, type MatchOptions } from '../match/simulateMatch';
import type { MatchdaySquad } from '../match/selection';
import { applyDueSignings } from '../market/signings';
import { proposeAiOffers } from '../market/aiRecruitment';
import { resolveDueOffers } from '../market/negotiation';
import { createRng, type Rng } from '../rng';
import type {
  ClubId,
  Fixture,
  GameDate,
  Halt,
  MatchResult,
  PlayerId,
  SaveGame,
  Season,
  TacticSet,
  WorldState,
} from '../types';
import { clubDateCollisions, describeCollision } from '../worldIntegrity';
import { addGameDays, seasonLengthInDays } from './calendar';
import { isDevelopmentDay, recoverFitness, runDevelopmentSlice, tickInjuries } from './dailyEffects';
import { detectHalts, mergeHalts, unavailablePlayerIds } from './halts';
import { drawDueKnockoutRounds } from './knockout';

export class SeasonLoopError extends Error {}

export interface AdvanceOptions {
  /**
   * The club the human manages. Its fixtures halt rather than simulating, and
   * halts are reported from its point of view - it is the only club the manager
   * has any visibility of.
   */
  managedClubId: ClubId;
}

export interface AdvanceResult {
  save: SaveGame;
  halts: Halt[];
  /** Matches simulated by this advance, in the order they were played. */
  results: MatchResult[];
}

/** The season a game date falls in. */
export function seasonFor(world: WorldState, date: GameDate): Season {
  for (const season of Object.values(world.seasons)) {
    if (season && season.seasonNumber === date.season) {
      return season;
    }
  }
  throw new SeasonLoopError(`No season is authored for season number ${date.season}`);
}

/** Fixtures scheduled on a given day, in id order so the RNG stream is fixed. */
export function fixturesOn(world: WorldState, date: GameDate): Fixture[] {
  return Object.values(world.fixtures)
    .filter((fixture): fixture is Fixture => fixture !== undefined)
    .filter((fixture) => fixture.date.season === date.season && fixture.date.day === date.day)
    .filter((fixture) => fixture.status === 'scheduled')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The managed club's unplayed fixture on a day, if it has one. */
export function ownFixtureOn(
  world: WorldState,
  date: GameDate,
  managedClubId: ClubId,
): Fixture | undefined {
  return fixturesOn(world, date).find(
    (fixture) => fixture.homeClubId === managedClubId || fixture.awayClubId === managedClubId,
  );
}

/**
 * Everyone who is NOT resting today: those who took the field, plus both squads
 * of a fixture that is still waiting to be played.
 *
 * A club with a match today is not resting, whether or not the match has
 * resolved yet.
 */
function restedBy(
  world: WorldState,
  results: readonly MatchResult[],
  pendingFixture: Fixture | undefined,
): Set<PlayerId> {
  const busy = new Set<PlayerId>();

  for (const result of results) {
    for (const playerId of Object.keys(result.minutesPlayed)) {
      busy.add(playerId as PlayerId);
    }
  }

  if (pendingFixture) {
    for (const clubId of [pendingFixture.homeClubId, pendingFixture.awayClubId]) {
      for (const playerId of world.clubs[clubId]?.squadPlayerIds ?? []) {
        busy.add(playerId);
      }
    }
  }

  return busy;
}

/** Simulates and applies one fixture, returning the new world and the result. */
function playFixture(
  world: WorldState,
  fixture: Fixture,
  rng: Rng,
  options: MatchOptions,
): { world: WorldState; result: MatchResult } {
  const result = simulateMatch(fixture, world, rng, options);
  return { world: applyMatchResult(world, result), result };
}

/**
 * Runs the day's transfer market.
 *
 * The three functions are pure and individually tested, but the order between
 * them belongs to the loop rather than the market - see the file header. Note
 * that `resolveDueOffers` returns the offers record rather than a world, so it
 * has to be spliced back by hand.
 */
function runMarket(
  world: WorldState,
  date: GameDate,
  rng: Rng,
  managedClubId: ClubId,
): WorldState {
  // The managed club recruits by hand, so the AI leaves it alone.
  const proposed = proposeAiOffers(world, date, rng, { excludeClubId: managedClubId });
  let next = world;
  if (proposed.length > 0) {
    const offers = { ...next.negotiationOffers };
    for (const offer of proposed) {
      offers[offer.id] = offer;
    }
    next = { ...next, negotiationOffers: offers };
  }

  next = { ...next, negotiationOffers: resolveDueOffers(next, date, rng) };
  return applyDueSignings(next, date);
}

/**
 * Advances the clock by one day, simulating everything that happens on it.
 *
 * Refuses to move while the managed club has an unplayed fixture on the current
 * day: that halt is the manager's cue to pick a side, and skipping past it would
 * quietly forfeit the match. `playMatchDay` clears it.
 */
export function advanceDay(save: SaveGame, options: AdvanceOptions): AdvanceResult {
  const pending = ownFixtureOn(save.world, save.currentDate, options.managedClubId);
  if (pending) {
    // Re-raising the match-day halt must not discard the rest of today's news.
    // The day already ran when the clock landed here, so anything it raised is
    // in `save.halts` and nowhere else - a second press of the button would
    // otherwise quietly clear an offer that had just been answered.
    const halts = mergeHalts(save.halts, [{ type: 'own-match-day', fixtureId: pending.id }]);
    return { save: { ...save, halts }, halts, results: [] };
  }

  const before = save.world;
  const yesterday = save.currentDate;
  const today = addGameDays(before.seasons, yesterday, 1);
  const season = seasonFor(before, today);
  const rng = createRng(save.rngState);

  // 1. Condition, before anything is played: a lay-off that ends today ends
  //    before today's team is picked.
  let world = tickInjuries(before);

  // 2. Draw any bracket whose entrants are now known and whose date is close.
  const drawn = drawDueKnockoutRounds(world, season, today, SEASON.knockoutDrawLeadDays);
  if (drawn.length > 0) {
    const fixtures = { ...world.fixtures };
    for (const fixture of drawn) {
      fixtures[fixture.id] = fixture;
    }
    world = { ...world, fixtures };
  }

  // 3. Nobody plays twice in a day.
  //
  // Checked after the draw and before a ball is kicked, because a bracket drawn
  // onto a date a club already has a domestic round on is exactly how this
  // happens. `ownFixtureOn` returns one fixture, so the loop would halt on that
  // one and simulate the other automatically - spending fitness and landing
  // cards and injuries on a side the manager never picked. A scheduling fault
  // has to stop the clock, not half-play the day.
  const todaysFixtures = fixturesOn(world, today);
  const [collision] = clubDateCollisions(todaysFixtures);
  if (collision) {
    throw new SeasonLoopError(describeCollision(collision));
  }

  // 4. Every fixture today except the managed club's.
  const ownFixture = ownFixtureOn(world, today, options.managedClubId);
  const unavailable = unavailablePlayerIds(world, season, today);
  const results: MatchResult[] = [];

  for (const fixture of todaysFixtures) {
    if (ownFixture && fixture.id === ownFixture.id) {
      continue;
    }
    const played = playFixture(world, fixture, rng, { unavailablePlayerIds: unavailable });
    world = played.world;
    results.push(played.result);
  }

  // 5. Rest days, for everyone who did not play.
  //
  // The managed club's fixture is still waiting for a teamsheet, so nobody in
  // it appears in `results` - and without this its squad would draw a rest
  // day's recovery on the very day it plays, then spend fitness from the
  // inflated figure in `playMatchDay`. That is a free ~8 fitness a match, thirty
  // times a season, for the one club with a manager behind it: the human's squad
  // would be quietly insulated from the fatigue that makes rotation matter.
  world = recoverFitness(world, restedBy(world, results, ownFixture));

  // 6. The market.
  world = runMarket(world, today, rng, options.managedClubId);

  // 7. Training, on the monthly cadence.
  if (isDevelopmentDay(today)) {
    world = runDevelopmentSlice(world, season, today, rng);
  }

  // The season has not ended while the manager still owes it a match. Raising
  // season-end alongside the match-day halt loses it: `playMatchDay` recomputes
  // the halts once the result is in, and the news of the season being over is
  // not in that diff. `playMatchDay` raises it instead - see there.
  const seasonEnded = today.day >= seasonLengthInDays(season) && !ownFixture;
  const halts = detectHalts({
    before,
    after: world,
    season,
    yesterday,
    today,
    managedClubId: options.managedClubId,
    ownFixture,
    seasonEnded,
  });

  return {
    save: {
      ...save,
      currentDate: today,
      rngState: rng.getState(),
      halts,
      world,
    },
    halts,
    results,
  };
}

export interface PlayMatchDayInput {
  /** The 23 the manager picked. Omit to let the sim pick best-available. */
  squad?: MatchdaySquad;
  tactics?: TacticSet;
  captainId?: PlayerId;
  /**
   * Who takes the shots at goal. Omit and the sim picks the best kicker on the
   * field, which is also what happens once this one leaves it.
   */
  goalKickerId?: PlayerId;
}

/**
 * Plays the managed club's fixture on the current day.
 *
 * Separate from `advanceDay` because this is the one match the manager has a
 * say in: he picks a 23, names a captain and a goal kicker and sets four
 * tactical instructions, and only then does it simulate. The clock does not
 * move - the rest of the day has already happened, and tomorrow arrives on the
 * next advance.
 *
 * This is also what ends a season the managed club plays the last match of.
 * `advanceDay` deliberately holds season-end back while an own fixture is
 * pending, because a halt raised there would be overwritten by the halts this
 * recomputes - and the next advance would then roll into a season nobody
 * authored. A final on the season's last day is a real fixture: the Top 14's is
 * on the shipped calendar.
 */
export function playMatchDay(
  save: SaveGame,
  options: AdvanceOptions,
  input: PlayMatchDayInput = {},
): AdvanceResult {
  const fixture = ownFixtureOn(save.world, save.currentDate, options.managedClubId);
  if (!fixture) {
    throw new SeasonLoopError(
      `${options.managedClubId} has no unplayed fixture on season ${save.currentDate.season} day ${save.currentDate.day}`,
    );
  }

  const season = seasonFor(save.world, save.currentDate);
  const rng = createRng(save.rngState);
  const isHome = fixture.homeClubId === options.managedClubId;

  const played = playFixture(save.world, fixture, rng, {
    unavailablePlayerIds: unavailablePlayerIds(save.world, season, save.currentDate),
    ...(input.squad ? (isHome ? { homeSquad: input.squad } : { awaySquad: input.squad }) : {}),
    ...(input.tactics ? (isHome ? { homeTactics: input.tactics } : { awayTactics: input.tactics }) : {}),
    ...(input.captainId
      ? isHome
        ? { homeCaptainId: input.captainId }
        : { awayCaptainId: input.captainId }
      : {}),
    ...(input.goalKickerId
      ? isHome
        ? { homeGoalKickerId: input.goalKickerId }
        : { awayGoalKickerId: input.goalKickerId }
      : {}),
  });

  // The manager's own players picking up injuries is a halt in its own right,
  // and the match he has just watched is exactly where they happen.
  const fromMatch = detectHalts({
    before: save.world,
    after: played.world,
    season,
    yesterday: save.currentDate,
    today: save.currentDate,
    managedClubId: options.managedClubId,
    seasonEnded: save.currentDate.day >= seasonLengthInDays(season),
  });

  // Carried forward with the match's own, because this diff cannot rediscover
  // them: the market and the calendar both ran during `advanceDay`, so their
  // news is settled in `before` and shows up in no comparison taken across a
  // match. What does go is the match-day halt itself - the match has been
  // played, which is the one piece of today's news that is now stale.
  const halts = mergeHalts(
    save.halts.filter((halt) => halt.type !== 'own-match-day'),
    fromMatch,
  );

  return {
    save: {
      ...save,
      rngState: rng.getState(),
      halts,
      world: played.world,
    },
    halts,
    results: [played.result],
  };
}

/**
 * Advances until something stops the clock, or the season runs out.
 *
 * This is the single button the game runs on. The day cap is a safety stop, not
 * a design parameter: a season is under 400 days, so exceeding it means a halt
 * that should have fired did not, and stopping loudly beats spinning.
 */
export function advanceToNextHalt(
  save: SaveGame,
  options: AdvanceOptions,
  maxDays: number = SEASON.maxDaysPerAdvance,
): AdvanceResult {
  let current = save;
  const results: MatchResult[] = [];

  for (let day = 0; day < maxDays; day++) {
    const advanced = advanceDay(current, options);
    results.push(...advanced.results);
    current = advanced.save;

    if (advanced.halts.length > 0) {
      return { save: current, halts: advanced.halts, results };
    }
  }

  throw new SeasonLoopError(
    `Advanced ${maxDays} days without reaching a halt - season end should have stopped it`,
  );
}
