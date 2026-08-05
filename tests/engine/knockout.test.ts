import { describe, expect, it } from 'vitest';
import {
  competitionWinner,
  drawDueKnockoutRounds,
  groupStageComplete,
  KnockoutError,
  pairSeeds,
  resolveTie,
  seedQualifiers,
  type Seed,
} from '../../src/engine/season/knockout';
import { computeStandings } from '../../src/engine/season/standings';
import type {
  ClubId,
  CompetitionId,
  Fixture,
  MatchResult,
  MatchResultId,
  WorldState,
} from '../../src/engine/types';
import { buildTestWorld, DEFAULT_CUP } from '../helpers/testWorld';

const blankStats = {
  tries: 0,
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

function makeResult(
  fixtureId: string,
  homeScore: number,
  awayScore: number,
  homeTries = 0,
  awayTries = 0,
): MatchResult {
  return {
    id: `result-${fixtureId}` as MatchResultId,
    fixtureId: fixtureId as Fixture['id'],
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
}

function withResult(
  world: WorldState,
  fixtureId: string,
  homeScore: number,
  awayScore: number,
  homeTries = 0,
  awayTries = 0,
): WorldState {
  const fixture = world.fixtures[fixtureId as Fixture['id']]!;
  const result = makeResult(fixtureId, homeScore, awayScore, homeTries, awayTries);
  return {
    ...world,
    fixtures: {
      ...world.fixtures,
      [fixture.id]: { ...fixture, status: 'played', resultId: result.id },
    },
    matchResults: { ...world.matchResults, [result.id]: result },
  };
}

/** Plays every group fixture of a competition, home side winning each time. */
function playGroupStage(world: WorldState, competitionId: string): WorldState {
  let played = world;
  const ids = Object.values(world.fixtures)
    .filter(
      (fixture): fixture is Fixture =>
        fixture !== undefined &&
        fixture.competitionId === (competitionId as CompetitionId) &&
        fixture.stage === 'group',
    )
    .map((fixture) => fixture.id)
    .sort();

  for (const [index, id] of ids.entries()) {
    // Vary the scores so the table separates rather than everyone tying.
    played = withResult(played, id, 20 + (index % 7) * 4, 10, 2 + (index % 4), 1);
  }
  return played;
}

const seeds = (count: number): Seed[] =>
  Array.from({ length: count }, (_, index) => ({
    clubId: `club-${index + 1}` as ClubId,
    seed: index + 1,
  }));

describe('pairSeeds', () => {
  it('pairs best against worst, working inwards', () => {
    const ties = pairSeeds(seeds(8));

    expect(ties.map(({ home, away }) => [home.seed, away.seed])).toEqual([
      [1, 8],
      [2, 7],
      [3, 6],
      [4, 5],
    ]);
  });

  it('puts the higher seed at home', () => {
    for (const tie of pairSeeds(seeds(4))) {
      expect(tie.home.seed).toBeLessThan(tie.away.seed);
    }
  });

  it('refuses an odd number of seeds', () => {
    expect(() => pairSeeds(seeds(5))).toThrow(KnockoutError);
  });
});

describe('resolveTie', () => {
  it('sends the winner through on the scoreline', () => {
    expect(resolveTie(makeResult('f', 24, 17), 1, 8)).toBe('home');
    expect(resolveTie(makeResult('f', 17, 24), 1, 8)).toBe('away');
  });

  it('resolves a draw on tries scored', () => {
    // A knockout tie cannot end level, and the engine has no extra time - so
    // the EPCR rule stands in: most tries.
    expect(resolveTie(makeResult('f', 20, 20, 3, 1), 1, 8)).toBe('home');
    expect(resolveTie(makeResult('f', 20, 20, 1, 3), 1, 8)).toBe('away');
  });

  it('falls back to the higher seed when tries are level too', () => {
    expect(resolveTie(makeResult('f', 20, 20, 2, 2), 4, 5)).toBe('home');
    // Seeding, not venue: the away side goes through when it is seeded higher.
    expect(resolveTie(makeResult('f', 20, 20, 2, 2), 5, 4)).toBe('away');
  });
});

describe('seedQualifiers', () => {
  it('reads a league playoff straight off the table', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    const played = playGroupStage(world, 'alpha-league');
    const competition = played.competitions['alpha-league' as CompetitionId]!;

    const qualified = seedQualifiers(played, competition);
    const table = computeStandings(played, 'alpha-league' as CompetitionId);

    expect(qualified).toHaveLength(4);
    expect(qualified.map((seed) => seed.clubId)).toEqual(
      table.slice(0, 4).map((row) => row.clubId),
    );
    expect(qualified.map((seed) => seed.seed)).toEqual([1, 2, 3, 4]);
  });

  it('ranks a pool competition by position first, so every winner outranks every runner-up', () => {
    const { world } = buildTestWorld({ cup: DEFAULT_CUP, squadSize: 23 });
    const played = playGroupStage(world, 'test-cup');
    const cup = played.competitions['test-cup' as CompetitionId]!;

    const qualified = seedQualifiers(played, cup);
    const poolA = computeStandings(played, 'test-cup' as CompetitionId, { groupName: 'Pool A' });
    const poolB = computeStandings(played, 'test-cup' as CompetitionId, { groupName: 'Pool B' });

    expect(qualified).toHaveLength(4);
    const winners = new Set([poolA[0]!.clubId, poolB[0]!.clubId]);
    // Seeds 1 and 2 are the two pool winners, whatever the runners-up scored.
    expect(new Set([qualified[0]!.clubId, qualified[1]!.clubId])).toEqual(winners);
    const runnersUp = new Set([poolA[1]!.clubId, poolB[1]!.clubId]);
    expect(new Set([qualified[2]!.clubId, qualified[3]!.clubId])).toEqual(runnersUp);
  });

  it('refuses a competition with no bracket', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    expect(() => seedQualifiers(world, world.competitions['beta-league' as CompetitionId]!)).toThrow(
      KnockoutError,
    );
  });
});

describe('drawDueKnockoutRounds', () => {
  it('draws nothing while the group stage is still running', () => {
    const { world, season } = buildTestWorld({ squadSize: 23 });
    const competition = world.competitions['alpha-league' as CompetitionId]!;
    const firstRound = competition.knockoutStage!.rounds[0]!;

    expect(groupStageComplete(world, competition)).toBe(false);
    const drawn = drawDueKnockoutRounds(
      world,
      season,
      { season: 1, day: 1 },
      9999,
    );
    expect(drawn.filter((fixture) => fixture.round === firstRound.round)).toHaveLength(0);
  });

  it('draws the first round once every group fixture is in', () => {
    const { world, season } = buildTestWorld({ squadSize: 23 });
    const played = playGroupStage(world, 'alpha-league');
    const competition = played.competitions['alpha-league' as CompetitionId]!;

    expect(groupStageComplete(played, competition)).toBe(true);

    const drawn = drawDueKnockoutRounds(played, season, { season: 1, day: 1 }, 9999).filter(
      (fixture) => fixture.competitionId === ('alpha-league' as CompetitionId),
    );
    const semiFinals = drawn.filter((fixture) => fixture.round === competition.knockoutStage!.rounds[0]!.round);

    expect(semiFinals).toHaveLength(2);
    expect(semiFinals.every((fixture) => fixture.stage === 'knockout')).toBe(true);
    expect(semiFinals.every((fixture) => fixture.groupName === null)).toBe(true);

    // 1v4 and 2v3, with the higher seed hosting.
    const table = computeStandings(played, 'alpha-league' as CompetitionId);
    const hosts = semiFinals.map((fixture) => fixture.homeClubId).sort();
    expect(hosts).toEqual([table[0]!.clubId, table[1]!.clubId].sort());
  });

  it('waits until the round is within the draw window', () => {
    const { world, season } = buildTestWorld({ squadSize: 23 });
    const played = playGroupStage(world, 'alpha-league');

    // Day 1 with a 14-day lead: the semi-final is months away.
    const early = drawDueKnockoutRounds(played, season, { season: 1, day: 1 }, 14);
    expect(early).toHaveLength(0);
  });

  it('does not redraw a round it has already drawn', () => {
    const { world, season } = buildTestWorld({ squadSize: 23 });
    let played = playGroupStage(world, 'alpha-league');

    const first = drawDueKnockoutRounds(played, season, { season: 1, day: 1 }, 9999);
    const fixtures = { ...played.fixtures };
    for (const fixture of first) {
      fixtures[fixture.id] = fixture;
    }
    played = { ...played, fixtures: fixtures as WorldState['fixtures'] };

    const again = drawDueKnockoutRounds(played, season, { season: 1, day: 1 }, 9999);
    const semiFinalRound = played.competitions['alpha-league' as CompetitionId]!.knockoutStage!
      .rounds[0]!.round;
    expect(again.filter((fixture) => fixture.round === semiFinalRound)).toHaveLength(0);
  });

  it('feeds the next round from the winners of the last, keeping original seeds', () => {
    const { world, season } = buildTestWorld({ squadSize: 23 });
    let played = playGroupStage(world, 'alpha-league');
    const competition = played.competitions['alpha-league' as CompetitionId]!;

    // Draw and play the semi-finals, top seeds winning.
    const semis = drawDueKnockoutRounds(played, season, { season: 1, day: 1 }, 9999).filter(
      (fixture) => fixture.competitionId === ('alpha-league' as CompetitionId),
    );
    const withSemis = { ...played.fixtures };
    for (const fixture of semis) {
      withSemis[fixture.id] = fixture;
    }
    played = { ...played, fixtures: withSemis as WorldState['fixtures'] };
    for (const fixture of semis) {
      played = withResult(played, fixture.id, 30, 10, 4, 1);
    }

    const final = drawDueKnockoutRounds(played, season, { season: 1, day: 1 }, 9999).filter(
      (fixture) => fixture.competitionId === ('alpha-league' as CompetitionId),
    );

    expect(final).toHaveLength(1);
    // Both semi-final hosts won, so the final is seed 1 against seed 2 with
    // seed 1 at home.
    const table = computeStandings(played, 'alpha-league' as CompetitionId);
    expect(final[0]!.homeClubId).toBe(table[0]!.clubId);
    expect(final[0]!.awayClubId).toBe(table[1]!.clubId);
    expect(final[0]!.round).toBe(competition.knockoutStage!.rounds[1]!.round);
  });
});

describe('competitionWinner', () => {
  it('is undefined while a competition is still being played', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    expect(competitionWinner(world, world.competitions['alpha-league' as CompetitionId]!)).toBeUndefined();
  });

  it('is the table-topper for a league with no playoff', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    const played = playGroupStage(world, 'beta-league');
    const table = computeStandings(played, 'beta-league' as CompetitionId);

    expect(competitionWinner(played, played.competitions['beta-league' as CompetitionId]!)).toBe(
      table[0]!.clubId,
    );
  });

  it('is whoever comes through the final for a competition with a bracket', () => {
    const { world, season } = buildTestWorld({ squadSize: 23 });
    let played = playGroupStage(world, 'alpha-league');

    // Play the whole bracket out, the away side winning every tie so the
    // winner is not simply the club that topped the table.
    for (let round = 0; round < 2; round++) {
      const drawn = drawDueKnockoutRounds(played, season, { season: 1, day: 1 }, 9999).filter(
        (fixture) => fixture.competitionId === ('alpha-league' as CompetitionId),
      );
      const fixtures = { ...played.fixtures };
      for (const fixture of drawn) {
        fixtures[fixture.id] = fixture;
      }
      played = { ...played, fixtures: fixtures as WorldState['fixtures'] };
      for (const fixture of drawn) {
        played = withResult(played, fixture.id, 10, 30, 1, 4);
      }
    }

    const competition = played.competitions['alpha-league' as CompetitionId]!;
    const winner = competitionWinner(played, competition);
    const table = computeStandings(played, 'alpha-league' as CompetitionId);

    expect(winner).toBeDefined();
    // The away side won every tie, so the lower seed of the final lifted it.
    expect(winner).not.toBe(table[0]!.clubId);
    expect(table.slice(0, 4).map((row) => row.clubId)).toContain(winner);
  });
});
