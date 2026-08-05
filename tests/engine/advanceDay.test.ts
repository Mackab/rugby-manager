import { describe, expect, it } from 'vitest';
import { SEASON } from '../../src/engine/config';
import {
  advanceDay,
  fixturesOn,
  ownFixtureOn,
  playMatchDay,
  SeasonLoopError,
  seasonFor,
} from '../../src/engine/season/advanceDay';
import {
  gameDateToRealDate,
  seasonLengthInDays,
} from '../../src/engine/season/calendar';
import {
  isDevelopmentDay,
  recoverFitness,
  seasonMinutes,
  tickInjuries,
} from '../../src/engine/season/dailyEffects';
import { unavailablePlayerIds } from '../../src/engine/season/halts';
import { selectGoalKicker, selectMatchdaySquad } from '../../src/engine/match';
import { calculateOverall } from '../../src/engine/people/overall';
import type {
  ClubId,
  Fixture,
  Player,
  PlayerId,
  SaveGame,
  WorldState,
} from '../../src/engine/types';
import { buildTestSave } from '../helpers/testWorld';

/** The first fixture of the season, by date then id. */
function openingFixture(world: WorldState): Fixture {
  return Object.values(world.fixtures)
    .filter((fixture): fixture is Fixture => fixture !== undefined)
    .sort((a, b) => a.date.day - b.date.day || (a.id < b.id ? -1 : 1))[0]!;
}

/**
 * A club taking no part in a given fixture.
 *
 * Managing one of the two sides would mean the loop holds the fixture back for
 * a teamsheet, which is the correct behaviour and the wrong setup for a test
 * about what a *simulated* match costs.
 */
function uninvolvedIn(world: WorldState, fixture: Fixture): ClubId {
  const other = Object.keys(world.clubs).find(
    (id) => id !== fixture.homeClubId && id !== fixture.awayClubId,
  );
  if (!other) {
    throw new Error('Test world has only the two clubs in this fixture');
  }
  return other as ClubId;
}

/** Advances until the fixture is played, or gives up. */
function advanceTo(save: SaveGame, managedClubId: ClubId, day: number): SaveGame {
  let current = save;
  let guard = 0;
  while (current.currentDate.day < day && guard < 500) {
    const next = advanceDay(current, { managedClubId });
    if (next.save.currentDate.day === current.currentDate.day) {
      // Blocked on the managed club's match; play it and carry on.
      current = playMatchDay(next.save, { managedClubId }).save;
    } else {
      current = next.save;
    }
    guard += 1;
  }
  return current;
}

describe('tickInjuries', () => {
  it('counts every lay-off down a day', () => {
    const { world } = buildTestSave({ squadSize: 23 });
    const playerId = Object.keys(world.players)[0] as PlayerId;
    const injured: WorldState = {
      ...world,
      players: {
        ...world.players,
        [playerId]: { ...world.players[playerId]!, injury: { daysRemaining: 5, severity: 'minor' } },
      } as WorldState['players'],
    };

    const ticked = tickInjuries(injured);
    expect(ticked.players[playerId]!.injury!.daysRemaining).toBe(4);
  });

  it('clears the injury when it reaches zero, rather than leaving him out forever', () => {
    const { world } = buildTestSave({ squadSize: 23 });
    const playerId = Object.keys(world.players)[0] as PlayerId;
    const injured: WorldState = {
      ...world,
      players: {
        ...world.players,
        [playerId]: { ...world.players[playerId]!, injury: { daysRemaining: 1, severity: 'knock' } },
      } as WorldState['players'],
    };

    expect(tickInjuries(injured).players[playerId]!.injury).toBeNull();
  });

  it('leaves a world with nobody injured untouched', () => {
    const { world } = buildTestSave({ squadSize: 23 });
    expect(tickInjuries(world)).toBe(world);
  });
});

describe('recoverFitness', () => {
  it('brings a jaded player back on a rest day', () => {
    const { world } = buildTestSave({ squadSize: 23 });
    const playerId = Object.keys(world.players)[0] as PlayerId;
    const tired: WorldState = {
      ...world,
      players: {
        ...world.players,
        [playerId]: { ...world.players[playerId]!, fitness: 50 },
      } as WorldState['players'],
    };

    const recovered = recoverFitness(tired, new Set());
    expect(recovered.players[playerId]!.fitness).toBeGreaterThan(50);
  });

  it('credits nothing to a player who has just played', () => {
    const { world } = buildTestSave({ squadSize: 23 });
    const playerId = Object.keys(world.players)[0] as PlayerId;
    const tired: WorldState = {
      ...world,
      players: {
        ...world.players,
        [playerId]: { ...world.players[playerId]!, fitness: 50 },
      } as WorldState['players'],
    };

    const recovered = recoverFitness(tired, new Set([playerId]));
    expect(recovered.players[playerId]!.fitness).toBe(50);
  });

  it('never pushes anyone past full fitness', () => {
    const { world } = buildTestSave({ squadSize: 23 });
    const recovered = recoverFitness(world, new Set());
    expect(Object.values(recovered.players).every((player) => player!.fitness <= 100)).toBe(true);
  });
});

describe('unavailablePlayerIds', () => {
  it('rules out the injured', () => {
    const { world, season } = buildTestSave({ squadSize: 23, internationalShare: 0 });
    const playerId = Object.keys(world.players)[0] as PlayerId;
    const injured: WorldState = {
      ...world,
      players: {
        ...world.players,
        [playerId]: { ...world.players[playerId]!, injury: { daysRemaining: 9, severity: 'minor' } },
      } as WorldState['players'],
    };

    expect(unavailablePlayerIds(injured, season, { season: 1, day: 1 })).toContain(playerId);
  });

  it('releases internationals during a window and gets them back after it', () => {
    const { world, season } = buildTestSave({ squadSize: 23, internationalShare: 1 });
    const window = season.internationalWindows[0]!;

    const during = unavailablePlayerIds(world, season, { season: 1, day: window.startDay });
    const after = unavailablePlayerIds(world, season, { season: 1, day: window.endDay + 1 });

    expect(during.length).toBe(Object.keys(world.players).length);
    expect(after).toHaveLength(0);
  });

  it('leaves uncapped players available throughout a window', () => {
    const { world, season } = buildTestSave({ squadSize: 23, internationalShare: 0 });
    const window = season.internationalWindows[0]!;

    expect(unavailablePlayerIds(world, season, { season: 1, day: window.startDay })).toHaveLength(0);
  });
});

describe('advanceDay', () => {
  const managedClubId = 'alpha-league-club-1' as ClubId;

  it('moves the clock on a quiet day and simulates nothing', () => {
    const { save } = buildTestSave({ squadSize: 23 });
    const advanced = advanceDay(save, { managedClubId });

    expect(advanced.save.currentDate.day).toBe(2);
    expect(advanced.results).toHaveLength(0);
  });

  it("simulates every other club's fixture on a matchday, and holds back its own", () => {
    const { save, world } = buildTestSave({ squadSize: 23 });
    const opener = openingFixture(world);
    // Both leagues share round weekends, so every club is playing - which is
    // exactly the case worth testing: thirty other fixtures resolve while the
    // manager's own waits for him.
    const managed = opener.homeClubId;

    let current = save;
    for (let day = 1; day <= opener.date.day; day++) {
      current = advanceDay(current, { managedClubId: managed }).save;
    }

    const onTheDay = Object.values(current.world.fixtures).filter(
      (fixture): fixture is Fixture => fixture?.date.day === opener.date.day,
    );
    const [own, others] = [
      onTheDay.filter((f) => f.homeClubId === managed || f.awayClubId === managed),
      onTheDay.filter((f) => f.homeClubId !== managed && f.awayClubId !== managed),
    ];

    expect(others.length).toBeGreaterThan(0);
    expect(others.every((fixture) => fixture.status === 'played')).toBe(true);
    expect(own.every((fixture) => fixture.status === 'scheduled')).toBe(true);
  });

  it('halts on the managed club\'s match day without playing it', () => {
    const { save, world } = buildTestSave({ squadSize: 23 });
    const ownFixture = Object.values(world.fixtures)
      .filter(
        (fixture): fixture is Fixture =>
          fixture !== undefined &&
          (fixture.homeClubId === managedClubId || fixture.awayClubId === managedClubId),
      )
      .sort((a, b) => a.date.day - b.date.day)[0]!;

    let current = save;
    for (let day = 1; day < ownFixture.date.day; day++) {
      current = advanceDay(current, { managedClubId }).save;
    }
    const onMatchDay = advanceDay(current, { managedClubId });

    expect(onMatchDay.save.currentDate.day).toBe(ownFixture.date.day);
    expect(onMatchDay.halts).toContainEqual({ type: 'own-match-day', fixtureId: ownFixture.id });
    expect(onMatchDay.save.world.fixtures[ownFixture.id]!.status).toBe('scheduled');
  });

  it('refuses to advance past an unplayed fixture of the managed club', () => {
    const { save, world } = buildTestSave({ squadSize: 23 });
    const ownFixture = Object.values(world.fixtures)
      .filter(
        (fixture): fixture is Fixture =>
          fixture !== undefined &&
          (fixture.homeClubId === managedClubId || fixture.awayClubId === managedClubId),
      )
      .sort((a, b) => a.date.day - b.date.day)[0]!;

    let current = save;
    for (let day = 1; day <= ownFixture.date.day; day++) {
      current = advanceDay(current, { managedClubId }).save;
    }

    expect(current.currentDate.day).toBe(ownFixture.date.day);

    // However many times it is called, the clock does not move.
    const blocked = advanceDay(advanceDay(current, { managedClubId }).save, { managedClubId });
    expect(blocked.save.currentDate.day).toBe(ownFixture.date.day);
    expect(blocked.halts).toContainEqual({ type: 'own-match-day', fixtureId: ownFixture.id });
  });

  it('lets the clock move again once the match has been played', () => {
    const { save, world } = buildTestSave({ squadSize: 23 });
    const ownFixture = Object.values(world.fixtures)
      .filter(
        (fixture): fixture is Fixture =>
          fixture !== undefined &&
          (fixture.homeClubId === managedClubId || fixture.awayClubId === managedClubId),
      )
      .sort((a, b) => a.date.day - b.date.day)[0]!;

    let current = save;
    for (let day = 1; day <= ownFixture.date.day; day++) {
      current = advanceDay(current, { managedClubId }).save;
    }

    const played = playMatchDay(current, { managedClubId });
    expect(played.save.world.fixtures[ownFixture.id]!.status).toBe('played');
    expect(played.save.currentDate.day).toBe(ownFixture.date.day);

    const next = advanceDay(played.save, { managedClubId });
    expect(next.save.currentDate.day).toBe(ownFixture.date.day + 1);
  });

  it('spends fitness on the players who featured', () => {
    const { save, world } = buildTestSave({ squadSize: 23 });
    const opener = openingFixture(world);
    // Manage a club outside this fixture, so it is simulated rather than held
    // back for a teamsheet.
    const advanced = advanceTo(save, uninvolvedIn(world, opener), opener.date.day);
    const homeSquad = advanced.world.clubs[opener.homeClubId]!.squadPlayerIds;

    expect(homeSquad.some((id) => advanced.world.players[id]!.fitness < 100)).toBe(true);
  });

  it('gives the managed club no rest day on its own match day', () => {
    // Regression: the managed club's fixture is held back for a teamsheet, so
    // nobody in it appears in the day's results. Crediting a rest day on that
    // basis handed the one club with a manager behind it a free recovery every
    // match day - roughly thirty a season - while every club that actually
    // played lost fitness. Squad rotation only matters if fatigue applies to
    // the human's squad too.
    const { save, world } = buildTestSave({ squadSize: 33, seed: 5 });
    const opener = openingFixture(world);
    const managed = opener.homeClubId;

    let current = save;
    for (let day = 2; day < opener.date.day; day++) {
      current = advanceDay(current, { managedClubId: managed }).save;
    }

    // Fatigue everyone, so recovery would be visible rather than clamped at 100.
    const fatigued: Record<string, Player> = {};
    for (const [id, player] of Object.entries(current.world.players)) {
      fatigued[id] = { ...player!, fitness: 50 };
    }
    current = {
      ...current,
      world: { ...current.world, players: fatigued as WorldState['players'] },
    };

    const onMatchDay = advanceDay(current, { managedClubId: managed });
    const after = onMatchDay.save.world;

    expect(after.fixtures[opener.id]!.status).toBe('scheduled');
    for (const clubId of [opener.homeClubId, opener.awayClubId]) {
      for (const playerId of after.clubs[clubId]!.squadPlayerIds) {
        expect(after.players[playerId]!.fitness).toBe(50);
      }
    }

    // Everyone genuinely idle still recovers, so this has not simply switched
    // rest days off.
    const idle = Object.values(after.players).filter(
      (player) =>
        player!.clubId !== opener.homeClubId &&
        player!.clubId !== opener.awayClubId &&
        !onMatchDay.results.some((result) => result.minutesPlayed[player!.id] !== undefined),
    );
    expect(idle.length).toBeGreaterThan(0);
    expect(idle.every((player) => player!.fitness > 50)).toBe(true);
  });

  it('carries the RNG state forward, so a resumed save continues the sequence', () => {
    const { save } = buildTestSave({ squadSize: 23 });
    const first = advanceDay(save, { managedClubId });
    const second = advanceDay(first.save, { managedClubId });

    expect(first.save.rngState).not.toBe(save.rngState);
    expect(second.save.rngState).not.toBe(first.save.rngState);
  });

  it('is deterministic: the same seed replays the same days', () => {
    const a = buildTestSave({ squadSize: 23, seed: 42 });
    const b = buildTestSave({ squadSize: 23, seed: 42 });

    let left = a.save;
    let right = b.save;
    for (let day = 0; day < 40; day++) {
      left = advanceDay(left, { managedClubId: 'beta-league-club-1' as ClubId }).save;
      right = advanceDay(right, { managedClubId: 'beta-league-club-1' as ClubId }).save;
    }

    expect(left.rngState).toBe(right.rngState);
    expect(Object.keys(left.world.matchResults).sort()).toEqual(
      Object.keys(right.world.matchResults).sort(),
    );
  });

  it('throws for a date no season covers', () => {
    const { save } = buildTestSave({ squadSize: 23 });
    const orphaned = { ...save, currentDate: { season: 9, day: 1 } };
    expect(() => advanceDay(orphaned, { managedClubId })).toThrow(SeasonLoopError);
  });
});

describe('playMatchDay', () => {
  const managedClubId = 'alpha-league-club-1' as ClubId;

  it('refuses when there is no fixture to play', () => {
    const { save } = buildTestSave({ squadSize: 23 });
    expect(() => playMatchDay(save, { managedClubId })).toThrow(SeasonLoopError);
  });

  it('honours a manager-picked 23', () => {
    const { save, world } = buildTestSave({ squadSize: 33 });
    const ownFixture = Object.values(world.fixtures)
      .filter(
        (fixture): fixture is Fixture =>
          fixture !== undefined &&
          (fixture.homeClubId === managedClubId || fixture.awayClubId === managedClubId),
      )
      .sort((a, b) => a.date.day - b.date.day)[0]!;

    let current = save;
    for (let day = 1; day <= ownFixture.date.day; day++) {
      current = advanceDay(current, { managedClubId }).save;
    }

    // Pick the *last* 23 in the squad list - the fringe players the auto-pick
    // would never choose - so the teamsheet is unmistakably the manager's.
    const squadIds = current.world.clubs[managedClubId]!.squadPlayerIds;
    const chosen = squadIds.slice(-23).map((id) => current.world.players[id]!);
    const starters = chosen.slice(0, 15).map((player) => ({ player, position: player.position }));
    const bench = chosen.slice(15).map((player) => ({ player, position: player.position }));

    const played = playMatchDay(current, { managedClubId }, { squad: { starters, bench } });
    const featured = new Set(Object.keys(played.results[0]!.minutesPlayed));

    for (const starter of starters) {
      expect(featured.has(starter.player.id)).toBe(true);
    }
  });

  it('threads the designated goal kicker through to the simulation', () => {
    const { save, world } = buildTestSave({ squadSize: 33, seed: 8 });
    const fixture = ownFixtures(world, managedClubId)[0]!;

    let current = save;
    for (let day = 1; day <= fixture.date.day; day++) {
      current = advanceDay(current, { managedClubId }).save;
    }

    const isHome = fixture.homeClubId === managedClubId;
    const starters = selectMatchdaySquad(current.world.clubs[managedClubId]!, current.world)
      .starters;
    const automatic = selectGoalKicker(starters)!;
    const designated = starters.find(({ player }) => player.id !== automatic.id)!.player;

    const played = playMatchDay(current, { managedClubId }, { goalKickerId: designated.id });
    const kicks = played.results[0]!.events.filter(
      (event) =>
        (event.type === 'conversion' ||
          event.type === 'penaltyGoal' ||
          event.type === 'dropGoal') &&
        event.teamClubId === (isHome ? fixture.homeClubId : fixture.awayClubId),
    );

    expect(kicks.length).toBeGreaterThan(0);
    expect((kicks[0] as { kickerId: PlayerId }).kickerId).toBe(designated.id);
  });
});

/** The managed club's fixtures, earliest first. */
function ownFixtures(world: WorldState, managedClubId: ClubId): Fixture[] {
  return Object.values(world.fixtures)
    .filter(
      (fixture): fixture is Fixture =>
        fixture !== undefined &&
        (fixture.homeClubId === managedClubId || fixture.awayClubId === managedClubId),
    )
    .sort((a, b) => a.date.day - b.date.day || (a.id < b.id ? -1 : 1));
}

/** The same save with one fixture moved onto another day. */
function moveFixture(save: SaveGame, fixture: Fixture, to: Fixture['date'], realDate: string): SaveGame {
  return {
    ...save,
    world: {
      ...save.world,
      fixtures: {
        ...save.world.fixtures,
        [fixture.id]: { ...fixture, date: to, realDate },
      } as WorldState['fixtures'],
    },
  };
}

describe('a double-booked club', () => {
  const managedClubId = 'alpha-league-club-1' as ClubId;

  it('refuses to advance rather than silently simulating one of two fixtures', () => {
    // `ownFixtureOn` returns only the FIRST of the managed club's fixtures on a
    // date, and the loop skips only that one - so the second is simulated
    // automatically, spending fitness and landing cards and injuries on a squad
    // the manager never picked. A club cannot play twice in a day; the loop has
    // to say so rather than half-playing the day.
    const { save, world } = buildTestSave({ squadSize: 33 });
    const [first, second] = ownFixtures(world, managedClubId);
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    const collided = moveFixture(save, second!, first!.date, first!.realDate);

    // Stop the day before, so the throw under test is the one the assertion
    // makes rather than one raised winding the clock forward.
    let current = collided;
    while (current.currentDate.day < first!.date.day - 1) {
      current = advanceDay(current, { managedClubId }).save;
    }

    expect(() => advanceDay(current, { managedClubId })).toThrow(SeasonLoopError);
    // The message names the club, the date and both fixtures, so a collision
    // is diagnosable from the failure alone.
    expect(() => advanceDay(current, { managedClubId })).toThrow(
      new RegExp(`${managedClubId} is scheduled twice on ${first!.realDate}.*${second!.id}`),
    );
  });
});

describe('the last day of the season', () => {
  const managedClubId = 'alpha-league-club-1' as ClubId;

  /** A save whose managed club plays its last fixture on the season's final day. */
  function finalOnLastDay(): { save: SaveGame; fixture: Fixture; lastDay: number } {
    const { save, world, season } = buildTestSave({ squadSize: 33, seed: 3 });
    const lastDay = seasonLengthInDays(season);
    const fixtures = ownFixtures(world, managedClubId);
    const fixture = fixtures[fixtures.length - 1]!;
    const date = { season: 1, day: lastDay };
    const realDate = gameDateToRealDate(season, date);

    return { save: moveFixture(save, fixture, date, realDate), fixture, lastDay };
  }

  /** Advances to the last day, playing the managed club's matches on the way. */
  function advanceToLastDay(save: SaveGame, lastDay: number): SaveGame {
    let current = save;
    while (current.currentDate.day < lastDay) {
      const advanced = advanceDay(current, { managedClubId });
      current =
        advanced.save.currentDate.day === current.currentDate.day
          ? playMatchDay(advanced.save, { managedClubId }).save
          : advanced.save;
    }
    return current;
  }

  it('does not raise season-end while the managed club still has a match to play', () => {
    const { save, fixture, lastDay } = finalOnLastDay();
    const onLastDay = advanceToLastDay(save, lastDay);

    expect(onLastDay.currentDate.day).toBe(lastDay);
    expect(onLastDay.world.fixtures[fixture.id]!.status).toBe('scheduled');
    expect(onLastDay.halts).toContainEqual({ type: 'own-match-day', fixtureId: fixture.id });
    expect(onLastDay.halts.some((halt) => halt.type === 'season-end')).toBe(false);
  });

  it('raises season-end from playMatchDay once the final has been played', () => {
    // The Top 14 final falls on the season's last day. `playMatchDay` recomputed
    // halts with `seasonEnded: false` and overwrote the ones `advanceDay` had
    // raised, so a managed finalist played the match and lost the season-end
    // halt - and the next advance rolled into an unauthored season and threw.
    const { save, fixture, lastDay } = finalOnLastDay();
    const played = playMatchDay(advanceToLastDay(save, lastDay), { managedClubId });

    expect(played.save.world.fixtures[fixture.id]!.status).toBe('played');
    expect(played.halts.some((halt) => halt.type === 'season-end')).toBe(true);
  });
});

describe('development over a season', () => {
  it('runs on the monthly cadence and not in between', () => {
    expect(isDevelopmentDay({ season: 1, day: SEASON.developmentIntervalDays })).toBe(true);
    expect(isDevelopmentDay({ season: 1, day: SEASON.developmentIntervalDays * 2 })).toBe(true);
    expect(isDevelopmentDay({ season: 1, day: SEASON.developmentIntervalDays + 1 })).toBe(false);
    expect(isDevelopmentDay({ season: 1, day: 1 })).toBe(false);
  });

  it('banks fractional progress rather than rounding a slice away to nothing', () => {
    const { save } = buildTestSave({ squadSize: 23, seed: 11 });
    const managedClubId = 'beta-league-club-1' as ClubId;

    let current = save;
    for (let day = 0; day < SEASON.developmentIntervalDays; day++) {
      const advanced = advanceDay(current, { managedClubId });
      current = advanced.save.currentDate.day === current.currentDate.day
        ? playMatchDay(advanced.save, { managedClubId }).save
        : advanced.save;
    }

    // A slice is worth a fraction of an attribute point. Without the bank
    // every player's credit would still be exactly zero here.
    const credits = Object.values(current.world.players).map(
      (player) => (player as Player).developmentCredit,
    );
    expect(credits.some((credit) => credit !== 0)).toBe(true);
  });

  it('never lets a player climb past his potential', () => {
    const { save } = buildTestSave({ squadSize: 23, seed: 12 });
    const managedClubId = 'beta-league-club-1' as ClubId;

    let current = save;
    for (let day = 0; day < SEASON.developmentIntervalDays * 3; day++) {
      const advanced = advanceDay(current, { managedClubId });
      current = advanced.save.currentDate.day === current.currentDate.day
        ? playMatchDay(advanced.save, { managedClubId }).save
        : advanced.save;
    }

    for (const player of Object.values(current.world.players)) {
      expect(calculateOverall(player as Player)).toBeLessThanOrEqual((player as Player).potential);
    }
  });
});

describe('seasonMinutes', () => {
  it('sums minutes out of the results rather than a stored counter', () => {
    const { save, world } = buildTestSave({ squadSize: 23 });
    const opener = openingFixture(world);
    const advanced = advanceTo(save, uninvolvedIn(world, opener), opener.date.day);
    const minutes = seasonMinutes(advanced.world, 1);

    expect(minutes.size).toBeGreaterThan(0);
    expect([...minutes.values()].every((played) => played > 0)).toBe(true);
  });
});

describe('fixture lookups', () => {
  it('finds only scheduled fixtures on a day', () => {
    const { save, world } = buildTestSave({ squadSize: 23 });
    const opener = openingFixture(world);

    expect(fixturesOn(world, opener.date).length).toBeGreaterThan(0);
    expect(seasonFor(world, opener.date).seasonNumber).toBe(1);
    expect(ownFixtureOn(world, opener.date, opener.homeClubId)).toBeDefined();
    expect(save.currentDate.day).toBe(1);
  });
});
