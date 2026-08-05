// The canary (code style guide §9).
//
// Runs a full multi-league season headless and asserts it completes with
// consistent tables and plausible statistics. Everything else in the suite
// tests one function; this tests that they still add up to a season when wired
// together, which is the failure mode unit tests do not catch.
//
// The assertions are of three kinds, and they fail for different reasons:
//   - COMPLETENESS: every fixture played, every club playing the right number.
//     Fails when scheduling or the day loop drops matches.
//   - RECONCILIATION: the tables agree with the matches behind them, arithmetic
//     that must hold whatever the engine's balance is. Fails on a real bug.
//   - PLAUSIBILITY: scorelines in the band real top-flight rugby occupies.
//     These are bands, not exact values - they fail when a change to the match
//     engine moves the game somewhere it should not be.

import { describe, expect, it } from 'vitest';
import { computeStandings, finalScore, pointsFromResult } from '../../src/engine/season/standings';
import { competitionWinner } from '../../src/engine/season/knockout';
import { gameDateToRealDate, seasonLengthInDays } from '../../src/engine/season/calendar';
import { simulateSeason } from '../../src/engine/season/simulateSeason';
import { calculateOverall } from '../../src/engine/people/overall';
import { assertWorldIntegrity } from '../../src/engine/worldIntegrity';
import type {
  ClubId,
  CompetitionId,
  Fixture,
  Player,
  SaveGame,
  WorldState,
} from '../../src/engine/types';
import { buildTestSave } from '../helpers/testWorld';

const MANAGED = 'alpha-league-club-1' as ClubId;

/**
 * Two leagues of six playing a home-and-away season, plus a cup with two pools
 * and a bracket. Small enough to run in a test, structurally complete enough
 * that every path - league table, pool table, playoff, knockout - is exercised.
 */
function season() {
  return buildTestSave({
    seed: 20260805,
    squadSize: 33,
    leagues: [
      { id: 'alpha-league', name: 'Alpha League', clubs: 6, rounds: 10, playoffQualifiers: 4 },
      { id: 'beta-league', name: 'Beta League', clubs: 6, rounds: 10 },
    ],
    cup: {
      id: 'test-cup',
      name: 'Test Cup',
      pools: 2,
      clubsPerPool: 4,
      rounds: 3,
      knockoutQualifiers: 4,
    },
  });
}

function run(save: SaveGame) {
  return simulateSeason(save, { managedClubId: MANAGED, autoPlayManagedFixtures: true });
}

const built = season();
const finished = run(built.save);
const world: WorldState = finished.save.world;

const allFixtures = Object.values(world.fixtures).filter(
  (fixture): fixture is Fixture => fixture !== undefined,
);

describe('a full season completes', () => {
  it('plays every fixture it scheduled', () => {
    const unplayed = allFixtures.filter((fixture) => fixture.status !== 'played');
    expect(unplayed).toHaveLength(0);
  });

  it('files a result against every played fixture', () => {
    for (const fixture of allFixtures) {
      expect(fixture.resultId).not.toBeNull();
      expect(world.matchResults[fixture.resultId!]).toBeDefined();
    }
  });

  it('has every club in a league play a full home-and-away programme', () => {
    for (const competitionId of ['alpha-league', 'beta-league'] as CompetitionId[]) {
      const table = computeStandings(world, competitionId);
      expect(table).toHaveLength(6);
      // Six clubs, home and away: ten matches each.
      expect(table.every((row) => row.played === 10)).toBe(true);
    }
  });

  it('has every cup club play its whole pool programme', () => {
    for (const groupName of ['Pool A', 'Pool B']) {
      const table = computeStandings(world, 'test-cup' as CompetitionId, { groupName });
      expect(table).toHaveLength(4);
      expect(table.every((row) => row.played === 3)).toBe(true);
    }
  });

  it('reaches the end of the season', () => {
    expect(finished.daysAdvanced).toBeGreaterThan(300);
    expect(finished.summary.matchesPlayed).toBe(allFixtures.length);
  });

  it('leaves the world valid, so it could be saved and reloaded', () => {
    expect(() => assertWorldIntegrity(world)).not.toThrow();
  });
});

describe('the last day of the season', () => {
  it("plays a managed fixture that falls on the season's last day", () => {
    // The loop guard is `day < lastDay`, so it exits the moment the clock
    // REACHES the last day - and a managed fixture there is never auto-played,
    // because `advanceDay` moves the clock and raises the match-day halt in the
    // same step. `endSeason` then summarises a season with the final missing.
    // On the shipped calendar that is a managed Top 14 finalist exactly.
    const built = season();
    const lastDay = seasonLengthInDays(built.season);
    const own = Object.values(built.world.fixtures)
      .filter(
        (candidate): candidate is Fixture =>
          candidate !== undefined &&
          (candidate.homeClubId === MANAGED || candidate.awayClubId === MANAGED),
      )
      .sort((a, b) => a.date.day - b.date.day)
      .at(-1)!;

    const date = { season: 1, day: lastDay };
    const moved = {
      ...built.save,
      world: {
        ...built.world,
        fixtures: {
          ...built.world.fixtures,
          [own.id]: {
            ...own,
            date,
            realDate: gameDateToRealDate(built.season, date),
          },
        } as WorldState['fixtures'],
      },
    };

    const result = run(moved);

    expect(result.save.world.fixtures[own.id]!.status).toBe('played');
    expect(result.summary.matchesPlayed).toBe(
      Object.keys(result.save.world.fixtures).length,
    );
  });
});

describe('the tables reconcile with the matches behind them', () => {
  const tables = [
    { competitionId: 'alpha-league' as CompetitionId, groupName: undefined },
    { competitionId: 'beta-league' as CompetitionId, groupName: undefined },
    { competitionId: 'test-cup' as CompetitionId, groupName: 'Pool A' },
    { competitionId: 'test-cup' as CompetitionId, groupName: 'Pool B' },
  ];

  it('has won + drawn + lost equal played, in every row', () => {
    for (const { competitionId, groupName } of tables) {
      for (const row of computeStandings(world, competitionId, { groupName })) {
        expect(row.won + row.drawn + row.lost).toBe(row.played);
      }
    }
  });

  it('has points for and points against balance across a table', () => {
    // Every point one club scores is a point another concedes, so the two
    // columns must total the same. A discrepancy means a result was counted
    // for one side and not the other.
    for (const { competitionId, groupName } of tables) {
      const table = computeStandings(world, competitionId, { groupName });
      const scored = table.reduce((total, row) => total + row.pointsFor, 0);
      const conceded = table.reduce((total, row) => total + row.pointsAgainst, 0);
      expect(scored).toBe(conceded);
    }
  });

  it('has points difference sum to zero across a table', () => {
    for (const { competitionId, groupName } of tables) {
      const table = computeStandings(world, competitionId, { groupName });
      expect(table.reduce((total, row) => total + row.pointsDifference, 0)).toBe(0);
    }
  });

  it('has tries for and tries against balance too', () => {
    for (const { competitionId, groupName } of tables) {
      const table = computeStandings(world, competitionId, { groupName });
      const scored = table.reduce((total, row) => total + row.triesFor, 0);
      const conceded = table.reduce((total, row) => total + row.triesAgainst, 0);
      expect(scored).toBe(conceded);
    }
  });

  it('awards each club exactly the points its own matches were worth', () => {
    // The strongest of these: the table is rebuilt match by match from the
    // results, independently of the fold that produced it.
    for (const { competitionId, groupName } of tables) {
      const competition = world.competitions[competitionId]!;
      const pointsSystem = competition.groupStage!.pointsSystem;
      const table = computeStandings(world, competitionId, { groupName });
      const expected = new Map<ClubId, number>(table.map((row) => [row.clubId, 0]));

      for (const fixture of allFixtures) {
        if (
          fixture.competitionId !== competitionId ||
          fixture.stage !== 'group' ||
          (groupName !== undefined && fixture.groupName !== groupName)
        ) {
          continue;
        }
        const score = finalScore(world, fixture)!;
        const home = expected.get(fixture.homeClubId);
        const away = expected.get(fixture.awayClubId);
        if (home === undefined || away === undefined) {
          continue;
        }
        expected.set(
          fixture.homeClubId,
          home +
            pointsFromResult(
              score.home,
              score.away,
              score.result.home.tries,
              score.result.away.tries,
              pointsSystem,
            ),
        );
        expected.set(
          fixture.awayClubId,
          away +
            pointsFromResult(
              score.away,
              score.home,
              score.result.away.tries,
              score.result.home.tries,
              pointsSystem,
            ),
        );
      }

      for (const row of table) {
        expect(row.points).toBe(expected.get(row.clubId));
      }
    }
  });

  it('orders every table weakly descending on points', () => {
    for (const { competitionId, groupName } of tables) {
      const table = computeStandings(world, competitionId, { groupName });
      for (let index = 1; index < table.length; index++) {
        expect(table[index]!.points).toBeLessThanOrEqual(table[index - 1]!.points);
      }
    }
  });
});

describe('every competition produces exactly one winner', () => {
  it('crowns the club that came through the playoff', () => {
    const winner = competitionWinner(world, world.competitions['alpha-league' as CompetitionId]!);
    expect(winner).toBeDefined();
    // The playoff was contested by the top four, so the champion is one of them.
    const topFour = computeStandings(world, 'alpha-league' as CompetitionId)
      .slice(0, 4)
      .map((row) => row.clubId);
    expect(topFour).toContain(winner);
  });

  it('crowns the table-topper of a league with no playoff', () => {
    const winner = competitionWinner(world, world.competitions['beta-league' as CompetitionId]!);
    expect(winner).toBe(computeStandings(world, 'beta-league' as CompetitionId)[0]!.clubId);
  });

  it('crowns a cup winner out of the bracket', () => {
    const winner = competitionWinner(world, world.competitions['test-cup' as CompetitionId]!);
    expect(winner).toBeDefined();
  });

  it('reports a winner for every competition in the summary', () => {
    expect(finished.summary.competitions).toHaveLength(3);
    for (const competition of finished.summary.competitions) {
      expect(competition.winner).toBeDefined();
    }
  });
});

describe('the season is statistically plausible', () => {
  const matches = finished.summary.matchesPlayed;
  const { totals } = finished.summary;

  it('scores like top-flight rugby, around 20-32 points a side', () => {
    const perSide = totals.points / (matches * 2);
    expect(perSide).toBeGreaterThan(20);
    expect(perSide).toBeLessThan(32);
  });

  it('produces roughly 2.5 to 4 tries a side', () => {
    const perSide = totals.tries / (matches * 2);
    expect(perSide).toBeGreaterThan(2.5);
    expect(perSide).toBeLessThan(4);
  });

  it('gives home advantage its usual edge, without making it decisive', () => {
    // Banded for the sample, which is 78 matches - about a fifth of a standard
    // deviation per point. Measured across a dozen seeds this sits at 0.58 with
    // a 0.49-0.68 spread, so the 0.50-0.65 band real rugby occupies is a coin
    // flip here and would fail on seeds that say nothing about the engine. The
    // tight band lives in `world.test.ts`, where a 533-match season makes it
    // roughly three and a half deviations wide and therefore worth asserting.
    const homeWinRate = totals.homeWins / matches;
    expect(homeWinRate).toBeGreaterThan(0.42);
    expect(homeWinRate).toBeLessThan(0.72);
  });

  it('draws rarely, as rugby does', () => {
    expect(totals.draws / matches).toBeLessThan(0.06);
  });

  it('has no knockout tie end level, because one side has to go through', () => {
    for (const fixture of allFixtures) {
      if (fixture.stage !== 'knockout') {
        continue;
      }
      // A knockout tie is *allowed* to be drawn on the scoreboard - the engine
      // has no extra time - but `resolveTie` still names a winner. This asserts
      // the tie was resolvable, not that the scoreline was decisive.
      const score = finalScore(world, fixture)!;
      expect(score.result.phaseScores[score.result.phaseScores.length - 1]!.phase).toBe('FT');
    }
  });
});

describe('a season leaves its mark on the squads', () => {
  it('injures players and lets them recover, rather than injuring them forever', () => {
    const injuries = finished.results.flatMap((result) => result.injuriesGenerated);
    expect(injuries.length).toBeGreaterThan(0);

    const stillOut = Object.values(world.players).filter((player) => player!.injury !== null);
    // Far fewer are out at the final whistle than were injured across the year,
    // which only holds if the countdown actually runs.
    expect(stillOut.length).toBeLessThan(injuries.length);
  });

  it('never leaves a countdown at or below zero', () => {
    for (const player of Object.values(world.players)) {
      if (player!.injury) {
        expect(player!.injury.daysRemaining).toBeGreaterThan(0);
      }
    }
  });

  it('spends fitness and gives it back, keeping everyone in range', () => {
    for (const player of Object.values(world.players)) {
      expect(player!.fitness).toBeGreaterThanOrEqual(0);
      expect(player!.fitness).toBeLessThanOrEqual(100);
    }
  });

  it('develops players over the year', () => {
    const before = built.world.players;
    const moved = Object.values(world.players).filter((player) => {
      const original = before[player!.id];
      return original && calculateOverall(player as Player) !== calculateOverall(original);
    });

    expect(moved.length).toBeGreaterThan(0);
  });

  it('never develops anyone past his potential', () => {
    for (const player of Object.values(world.players)) {
      expect(calculateOverall(player as Player)).toBeLessThanOrEqual((player as Player).potential);
    }
  });
});

describe('the season is deterministic', () => {
  it('replays identically from the same seed', () => {
    const replay = run(season().save);

    expect(replay.save.rngState).toBe(finished.save.rngState);
    expect(replay.summary.totals).toEqual(finished.summary.totals);
    expect(replay.summary.matchesPlayed).toBe(finished.summary.matchesPlayed);

    for (const competitionId of ['alpha-league', 'beta-league'] as CompetitionId[]) {
      expect(computeStandings(replay.save.world, competitionId)).toEqual(
        computeStandings(world, competitionId),
      );
    }
  });

  it('produces a different season from a different seed', () => {
    const other = run(buildTestSave({ ...seasonOptions(), seed: 7 }).save);
    expect(other.summary.totals.points).not.toBe(finished.summary.totals.points);
  });
});

/** The options `season()` uses, so a variant can change only the seed. */
function seasonOptions() {
  return {
    squadSize: 33,
    leagues: [
      { id: 'alpha-league', name: 'Alpha League', clubs: 6, rounds: 10, playoffQualifiers: 4 },
      { id: 'beta-league', name: 'Beta League', clubs: 6, rounds: 10 },
    ],
    cup: {
      id: 'test-cup',
      name: 'Test Cup',
      pools: 2,
      clubsPerPool: 4,
      rounds: 3,
      knockoutQualifiers: 4,
    },
  };
}
