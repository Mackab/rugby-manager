import { describe, expect, it } from 'vitest';
import {
  competitionMembers,
  computeStandings,
  groupNames,
  pointsFromResult,
  StandingsError,
} from '../../src/engine/season/standings';
import type {
  ClubId,
  CompetitionId,
  Fixture,
  LeaguePointsSystem,
  MatchResult,
  MatchResultId,
  WorldState,
} from '../../src/engine/types';
import { buildTestWorld, DEFAULT_CUP } from '../helpers/testWorld';

const URC_POINTS: LeaguePointsSystem = {
  win: 4,
  draw: 2,
  loss: 0,
  tryBonusMode: 'threshold',
  tryBonusThreshold: 4,
  tryBonusPoints: 1,
  losingBonusMargin: 7,
  losingBonusPoints: 1,
};

/**
 * The real Top 14 system, which is not the URC's with different numbers: the
 * try bonus is a try *difference* of three and only a winner can take it.
 */
const TOP14_POINTS: LeaguePointsSystem = {
  win: 4,
  draw: 2,
  loss: 0,
  tryBonusMode: 'difference',
  tryBonusThreshold: 3,
  tryBonusPoints: 1,
  losingBonusMargin: 5,
  losingBonusPoints: 1,
};

/**
 * Files a made-up result against a fixture, so a table can be driven to an
 * exact shape rather than whatever a simulated season happened to produce.
 */
function withResult(
  world: WorldState,
  fixtureId: string,
  homeScore: number,
  awayScore: number,
  homeTries = 0,
  awayTries = 0,
): WorldState {
  const fixture = world.fixtures[fixtureId as Fixture['id']];
  if (!fixture) {
    throw new Error(`No fixture ${fixtureId}`);
  }
  const resultId = `result-${fixtureId}` as MatchResultId;
  const blankStats = {
    conversions: 0,
    penaltyGoals: 0,
    dropGoals: 0,
    possessionPercent: 50,
    territoryPercent: 50,
    scrumsWon: 5,
    scrumsTotal: 6,
    lineoutsWon: 10,
    lineoutsTotal: 12,
    yellowCards: 0,
    redCards: 0,
  };
  const result: MatchResult = {
    id: resultId,
    fixtureId: fixture.id,
    phaseScores: [{ phase: 'FT', homeScore, awayScore }],
    home: { ...blankStats, tries: homeTries },
    away: { ...blankStats, tries: awayTries },
    events: [],
    tactics: {
      home: { attack: 'kicking', defence: 'blitz', breakdown: 'jackal', gameplan: 'passive' },
      away: { attack: 'kicking', defence: 'blitz', breakdown: 'jackal', gameplan: 'passive' },
    },
    playerRatings: {},
    minutesPlayed: {},
    fitnessDeltas: {},
    injuriesGenerated: [],
  };

  return {
    ...world,
    fixtures: {
      ...world.fixtures,
      [fixture.id]: { ...fixture, status: 'played', resultId },
    },
    matchResults: { ...world.matchResults, [resultId]: result },
  };
}

/**
 * Records `winner` beating `loser`, whichever of them the schedule made the
 * home side. Constructing a table by hand otherwise means knowing which way
 * round the round-robin dealt every fixture.
 */
function winFor(
  world: WorldState,
  competitionId: string,
  winner: ClubId,
  loser: ClubId,
  winnerScore: number,
  loserScore: number,
  winnerTries: number,
  loserTries = 0,
): WorldState {
  const fixture = Object.values(world.fixtures).find(
    (candidate) =>
      candidate?.competitionId === (competitionId as CompetitionId) &&
      ((candidate.homeClubId === winner && candidate.awayClubId === loser) ||
        (candidate.homeClubId === loser && candidate.awayClubId === winner)),
  );
  if (!fixture) {
    throw new Error(`No ${competitionId} fixture between ${winner} and ${loser}`);
  }

  return fixture.homeClubId === winner
    ? withResult(world, fixture.id, winnerScore, loserScore, winnerTries, loserTries)
    : withResult(world, fixture.id, loserScore, winnerScore, loserTries, winnerTries);
}

/** A two-club league, so a single fixture makes a whole table. */
function twoClubLeague() {
  return buildTestWorld({
    leagues: [{ id: 'duo', name: 'Duo League', clubs: 2, rounds: 1 }],
    squadSize: 23,
  });
}

describe('bonus-point scoring', () => {
  it('awards four for a win, two for a draw, none for a loss', () => {
    expect(pointsFromResult(30, 10, 0, 0, URC_POINTS)).toBe(4);
    expect(pointsFromResult(20, 20, 0, 0, URC_POINTS)).toBe(2);
    expect(pointsFromResult(10, 40, 0, 0, URC_POINTS)).toBe(0);
  });

  it('gives a threshold try bonus to winner and loser alike', () => {
    expect(pointsFromResult(30, 10, 3, 0, URC_POINTS)).toBe(4);
    expect(pointsFromResult(30, 10, 4, 0, URC_POINTS)).toBe(5);
    // A losing side scoring four tries still earns it.
    expect(pointsFromResult(24, 40, 4, 6, URC_POINTS)).toBe(1);
  });

  it('gives a losing bonus inside the margin and not outside it', () => {
    expect(pointsFromResult(20, 27, 0, 0, URC_POINTS)).toBe(1);
    expect(pointsFromResult(20, 28, 0, 0, URC_POINTS)).toBe(0);
  });

  it('gives no losing bonus for a draw, because nobody lost', () => {
    expect(pointsFromResult(20, 20, 0, 0, URC_POINTS)).toBe(2);
  });

  it('reads the margins off the competition rather than hardcoding rugby', () => {
    // The Top 14 wants a five-point losing margin, not seven.
    expect(pointsFromResult(20, 26, 0, 0, TOP14_POINTS)).toBe(0);
    expect(pointsFromResult(20, 26, 0, 0, URC_POINTS)).toBe(1);
    expect(pointsFromResult(20, 25, 0, 0, TOP14_POINTS)).toBe(1);
  });

  describe('the Top 14 try-difference bonus', () => {
    it('pays a winner who outscores by three tries', () => {
      expect(pointsFromResult(30, 10, 4, 1, TOP14_POINTS)).toBe(5);
      // Three tries scored but only two more than the opposition: no bonus.
      expect(pointsFromResult(30, 10, 3, 1, TOP14_POINTS)).toBe(4);
    });

    it('pays a losing side nothing, however many tries it scored', () => {
      // Six tries to one and still beaten - under the URC's rule this is worth
      // a bonus point, and under the LNR's it is deliberately worth none.
      expect(pointsFromResult(34, 36, 6, 1, TOP14_POINTS)).toBe(1);
      expect(pointsFromResult(34, 36, 6, 1, URC_POINTS)).toBe(2);
    });

    it('pays a drawn match nothing either, since only a winner qualifies', () => {
      expect(pointsFromResult(30, 30, 5, 1, TOP14_POINTS)).toBe(2);
      expect(pointsFromResult(30, 30, 5, 1, URC_POINTS)).toBe(3);
    });

    it('differs from a threshold rule on the same scoreline', () => {
      // Four tries to three, won: a threshold rule pays, a difference rule
      // does not. The two systems are not the same idea with different numbers.
      expect(pointsFromResult(28, 25, 4, 3, URC_POINTS)).toBe(5);
      expect(pointsFromResult(28, 25, 4, 3, TOP14_POINTS)).toBe(4);
    });
  });
});

describe('computeStandings', () => {
  it('gives every member a row before a ball is kicked', () => {
    const { world } = buildTestWorld({
      leagues: [{ id: 'solo', name: 'Solo', clubs: 6, rounds: 10 }],
      squadSize: 23,
    });
    const table = computeStandings(world, 'solo' as CompetitionId);

    expect(table).toHaveLength(6);
    expect(table.every((row) => row.played === 0 && row.points === 0)).toBe(true);
  });

  it('folds a result into both clubs at once', () => {
    const { world } = twoClubLeague();
    const fixtureId = Object.keys(world.fixtures)[0]!;
    const played = withResult(world, fixtureId, 31, 12, 5, 1);
    const table = computeStandings(played, 'duo' as CompetitionId);

    const winner = table[0]!;
    const loser = table[1]!;

    expect(winner.played).toBe(1);
    expect(winner.won).toBe(1);
    expect(winner.pointsFor).toBe(31);
    expect(winner.pointsAgainst).toBe(12);
    expect(winner.pointsDifference).toBe(19);
    expect(winner.triesFor).toBe(5);
    expect(winner.tryBonuses).toBe(1);
    expect(winner.points).toBe(5);

    expect(loser.lost).toBe(1);
    expect(loser.pointsDifference).toBe(-19);
    expect(loser.losingBonuses).toBe(0);
    expect(loser.points).toBe(0);
  });

  it('ignores knockout ties, which are worth no league points to anyone', () => {
    const { world } = twoClubLeague();
    const fixtureId = Object.keys(world.fixtures)[0]!;
    const fixture = world.fixtures[fixtureId as Fixture['id']]!;
    const asKnockout: WorldState = {
      ...world,
      fixtures: { ...world.fixtures, [fixture.id]: { ...fixture, stage: 'knockout', groupName: null } },
    };

    const played = withResult(asKnockout, fixtureId, 40, 0, 6, 0);
    const table = computeStandings(played, 'duo' as CompetitionId);

    expect(table.every((row) => row.played === 0)).toBe(true);
  });

  it('leaves an unplayed fixture out of the table', () => {
    const { world } = twoClubLeague();
    const table = computeStandings(world, 'duo' as CompetitionId);
    expect(table.every((row) => row.played === 0)).toBe(true);
  });

  it('honours upTo inclusively, for a table as it stood', () => {
    const { world, season } = buildTestWorld({
      leagues: [{ id: 'duo', name: 'Duo League', clubs: 2, rounds: 2 }],
      squadSize: 23,
    });
    const ids = Object.keys(world.fixtures).sort();
    let played = world;
    for (const id of ids) {
      played = withResult(played, id, 20, 10, 2, 1);
    }

    const firstRound = played.fixtures[ids[0] as Fixture['id']]!;
    const asItStood = computeStandings(played, 'duo' as CompetitionId, { upTo: firstRound.date });

    // The round played on `upTo` counts; the later one does not.
    expect(asItStood.reduce((total, row) => total + row.played, 0)).toBe(2);
    expect(season.seasonNumber).toBe(1);
  });
});

describe('tiebreakers', () => {
  /**
   * Three clubs playing each other once. A three-club round robin gives one
   * fixture per round with a bye, so three rounds is a full circuit.
   */
  function threeWayTie(tiebreakers: string[]) {
    const built = buildTestWorld({
      leagues: [{ id: 'tri', name: 'Tri League', clubs: 3, rounds: 3 }],
      squadSize: 23,
    });
    const competition = built.world.competitions['tri' as CompetitionId]!;
    return {
      ...built,
      world: {
        ...built.world,
        competitions: {
          ...built.world.competitions,
          tri: {
            ...competition,
            groupStage: { ...competition.groupStage!, tiebreakers },
          },
        } as WorldState['competitions'],
      },
    };
  }

  it('separates on points difference when points are level', () => {
    const { world } = threeWayTie(['points', 'pointsDifference']);
    const ids = Object.keys(world.fixtures).sort();

    // Everyone wins one and loses one; only the margins differ.
    let played = withResult(world, ids[0]!, 40, 10);
    played = withResult(played, ids[1]!, 30, 25);
    played = withResult(played, ids[2]!, 20, 18);

    const table = computeStandings(played, 'tri' as CompetitionId);
    for (const [index, row] of table.entries()) {
      const next = table[index + 1];
      if (next) {
        expect(row.pointsDifference).toBeGreaterThanOrEqual(next.pointsDifference);
      }
    }
  });

  it('separates on tries scored when difference is level too', () => {
    const { world } = threeWayTie(['points', 'pointsDifference', 'triesFor']);
    const ids = Object.keys(world.fixtures).sort();

    // Identical scorelines, different try counts.
    let played = withResult(world, ids[0]!, 20, 20, 4, 0);
    played = withResult(played, ids[1]!, 20, 20, 1, 2);
    played = withResult(played, ids[2]!, 20, 20, 0, 3);

    const table = computeStandings(played, 'tri' as CompetitionId);
    for (const [index, row] of table.entries()) {
      const next = table[index + 1];
      if (next) {
        expect(row.triesFor).toBeGreaterThanOrEqual(next.triesFor);
      }
    }
  });

  it('breaks a two-way tie on the match between them', () => {
    const { world } = threeWayTie([
      'points',
      'pointsDifference',
      'triesFor',
      'headToHead',
    ]);
    const [c1, c2, c3] = Object.keys(world.clubs).sort() as ClubId[];

    // Three results that leave c1 and c2 level on points, difference and tries,
    // with c2 having won the match between them. c2 sorts *after* c1, so the
    // club-id fallback would put c1 first - only head-to-head can lift c2 above
    // it, which is what makes this a test of head-to-head rather than of the
    // fallback.
    let played = winFor(world, 'tri', c2!, c1!, 30, 10, 4);
    played = winFor(played, 'tri', c1!, c3!, 30, 10, 4);
    played = winFor(played, 'tri', c3!, c2!, 30, 10, 0);

    const table = computeStandings(played, 'tri' as CompetitionId);
    const [top, second] = table;

    expect(top!.points).toBe(second!.points);
    expect(top!.pointsDifference).toBe(second!.pointsDifference);
    expect(top!.triesFor).toBe(second!.triesFor);
    expect(top!.clubId).toBe(c2);
    expect(second!.clubId).toBe(c1);
  });

  it('orders identical rows by club id, so the same seed gives the same table', () => {
    const { world } = threeWayTie(['points']);
    const table = computeStandings(world, 'tri' as CompetitionId);
    expect(table.map((row) => row.clubId)).toEqual([...table.map((row) => row.clubId)].sort());
  });
});

describe('groups and pools', () => {
  it('treats a league as one implicit group of its own members', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    expect(groupNames(world.competitions['alpha-league' as CompetitionId]!)).toEqual([undefined]);
    expect(competitionMembers(world, world.competitions['alpha-league' as CompetitionId]!)).toHaveLength(6);
  });

  it('reads a cup pool off the authored draw', () => {
    const { world } = buildTestWorld({ cup: DEFAULT_CUP, squadSize: 23 });
    const cup = world.competitions['test-cup' as CompetitionId]!;

    expect(groupNames(cup)).toEqual(['Pool A', 'Pool B']);
    expect(competitionMembers(world, cup, 'Pool A')).toHaveLength(4);
    expect(competitionMembers(world, cup)).toHaveLength(8);
  });

  it('tabulates each pool separately', () => {
    const { world } = buildTestWorld({ cup: DEFAULT_CUP, squadSize: 23 });
    const poolA = computeStandings(world, 'test-cup' as CompetitionId, { groupName: 'Pool A' });
    const poolB = computeStandings(world, 'test-cup' as CompetitionId, { groupName: 'Pool B' });

    expect(poolA).toHaveLength(4);
    expect(poolB).toHaveLength(4);
    const overlap = poolA.filter((row) => poolB.some((other) => other.clubId === row.clubId));
    expect(overlap).toHaveLength(0);
  });

  it('refuses a pool name a competition has no record of', () => {
    const { world } = buildTestWorld({ cup: DEFAULT_CUP, squadSize: 23 });
    expect(() =>
      computeStandings(world, 'test-cup' as CompetitionId, { groupName: 'Pool Z' }),
    ).toThrow(StandingsError);
  });

  it('refuses a pool name on a league that has one implicit group', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    expect(() =>
      computeStandings(world, 'alpha-league' as CompetitionId, { groupName: 'Pool A' }),
    ).toThrow(StandingsError);
  });

  it('refuses a competition with no group stage to tabulate', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    const stripped: WorldState = {
      ...world,
      competitions: {
        ...world.competitions,
        'alpha-league': {
          ...world.competitions['alpha-league' as CompetitionId]!,
          groupStage: null,
          knockoutStage: null,
        },
      } as WorldState['competitions'],
    };
    expect(() => computeStandings(stripped, 'alpha-league' as CompetitionId)).toThrow(StandingsError);
  });

  it('refuses an unknown competition', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    expect(() => computeStandings(world, 'nope' as CompetitionId)).toThrow(StandingsError);
  });

  it('keeps a club out of the other pool of the same cup', () => {
    const { world } = buildTestWorld({ cup: DEFAULT_CUP, squadSize: 23 });
    const cup = world.competitions['test-cup' as CompetitionId]!;
    const all = cup.groupStage!.groups!.flatMap((group) => group.clubIds);
    expect(new Set(all).size).toBe(all.length);
  });

  it('ignores a fixture naming a club outside the pool being tabulated', () => {
    const { world, clubIds } = buildTestWorld({ cup: DEFAULT_CUP, squadSize: 23 });
    const cup = world.competitions['test-cup' as CompetitionId]!;
    const poolA = cup.groupStage!.groups!.find((group) => group.name === 'Pool A')!;
    const outsider = clubIds.find((id) => !poolA.clubIds.includes(id)) as ClubId;

    const poolFixtureId = Object.values(world.fixtures).find(
      (fixture) => fixture?.competitionId === ('test-cup' as CompetitionId) && fixture.groupName === 'Pool A',
    )!.id;
    const fixture = world.fixtures[poolFixtureId]!;

    const strayed: WorldState = {
      ...world,
      fixtures: { ...world.fixtures, [fixture.id]: { ...fixture, awayClubId: outsider } },
    };
    const played = withResult(strayed, poolFixtureId, 30, 0, 5, 0);

    // The home club is in the pool; the away club is not, so the match counts
    // for neither rather than half-crediting one of them.
    const table = computeStandings(played, 'test-cup' as CompetitionId, { groupName: 'Pool A' });
    expect(table.every((row) => row.played === 0)).toBe(true);
  });
});
