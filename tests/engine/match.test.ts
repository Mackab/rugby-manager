import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { calculateTeamRatings, selectMatchdaySquad, simulateMatch } from '../../src/engine/match';
import { createRng } from '../../src/engine/rng';
import { SCORING } from '../../src/engine/config';
import type { ClubId, Fixture, FixtureId, MatchEvent, WorldState } from '../../src/engine/types';

const world = loadWorld();

const fixture: Fixture = {
  id: 'fx-leinster-munster-r1' as FixtureId,
  competitionId: world.clubs['leinster' as ClubId]!.leagueCompetitionId,
  round: 1,
  date: { season: 1, day: 1 },
  homeClubId: 'leinster' as ClubId,
  awayClubId: 'munster' as ClubId,
  status: 'scheduled',
  resultId: null,
};

function simulate(seed: number) {
  return simulateMatch(fixture, world, createRng(seed));
}

/** Recomputes the score from the event log, independent of the box score. */
function scoreFromEvents(events: MatchEvent[], clubId: string): number {
  let score = 0;
  for (const event of events) {
    switch (event.type) {
      case 'try':
        if (event.teamClubId === clubId) score += SCORING.try;
        break;
      case 'conversion':
        if (event.teamClubId === clubId && event.successful) score += SCORING.conversion;
        break;
      case 'penaltyGoal':
        if (event.teamClubId === clubId && event.successful) score += SCORING.penaltyGoal;
        break;
      case 'dropGoal':
        if (event.teamClubId === clubId) score += SCORING.dropGoal;
        break;
      default:
        break;
    }
  }
  return score;
}

describe('selectMatchdaySquad', () => {
  it('picks 15 starters and a bench without reusing a player', () => {
    const squad = selectMatchdaySquad(world.clubs['leinster' as ClubId]!, world);

    expect(squad.starters).toHaveLength(15);
    expect(squad.bench.length).toBeGreaterThan(0);

    const ids = [...squad.starters, ...squad.bench].map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never selects an injured player', () => {
    for (const club of Object.values(world.clubs)) {
      const squad = selectMatchdaySquad(club!, world);
      for (const player of [...squad.starters, ...squad.bench]) {
        expect(player.injury.status).toBe('fit');
      }
    }
  });

  it('puts specialists in their own positions', () => {
    const squad = selectMatchdaySquad(world.clubs['leinster' as ClubId]!, world);
    // Shirt 9 and 10 are the most specialised roles on the field.
    expect(squad.starters[8]!.positions).toContain('SH');
    expect(squad.starters[9]!.positions).toContain('FH');
  });

  it('is deterministic', () => {
    const club = world.clubs['munster' as ClubId]!;
    expect(selectMatchdaySquad(club, world)).toEqual(selectMatchdaySquad(club, world));
  });
});

describe('calculateTeamRatings', () => {
  it('produces ratings on a 0-100 scale', () => {
    const { starters } = selectMatchdaySquad(world.clubs['toulouse' as ClubId]!, world);
    const ratings = calculateTeamRatings(starters);

    for (const value of Object.values(ratings)) {
      expect(value).toBeGreaterThan(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });

  it('copes with an empty squad rather than producing NaN', () => {
    const ratings = calculateTeamRatings([]);
    for (const value of Object.values(ratings)) {
      expect(Number.isNaN(value)).toBe(false);
    }
  });
});

describe('simulateMatch', () => {
  it('is deterministic for the same seed and divergent across seeds', () => {
    expect(simulate(1)).toEqual(simulate(1));

    const scores = new Set(
      [1, 2, 3, 4, 5].map((seed) => {
        const ft = simulate(seed).phaseScores.at(-1)!;
        return `${ft.homeScore}-${ft.awayScore}`;
      }),
    );
    expect(scores.size).toBeGreaterThan(1);
  });

  it('derives the box score from the event log without disagreeing with it', () => {
    for (let seed = 0; seed < 50; seed++) {
      const result = simulate(seed);
      const ft = result.phaseScores.at(-1)!;

      expect(ft.homeScore).toBe(scoreFromEvents(result.events, fixture.homeClubId));
      expect(ft.awayScore).toBe(scoreFromEvents(result.events, fixture.awayClubId));

      const homeTries = result.events.filter(
        (e) => e.type === 'try' && e.teamClubId === fixture.homeClubId,
      ).length;
      expect(result.home.tries).toBe(homeTries);
    }
  });

  it('emits an ordered event log bookended by kickoff and fulltime', () => {
    const { events } = simulate(7);

    expect(events[0]!.type).toBe('kickoff');
    expect(events.at(-1)!.type).toBe('fulltime');
    expect(events.some((e) => e.type === 'halftime')).toBe(true);

    const minutes = events.map((e) => e.minute);
    expect([...minutes].sort((a, b) => a - b)).toEqual(minutes);
  });

  it('reports all four staged-reveal phases, never going backwards', () => {
    const { phaseScores } = simulate(11);

    expect(phaseScores.map((p) => p.phase)).toEqual(['20', 'HT', '60', 'FT']);
    for (let i = 1; i < phaseScores.length; i++) {
      expect(phaseScores[i]!.homeScore).toBeGreaterThanOrEqual(phaseScores[i - 1]!.homeScore);
      expect(phaseScores[i]!.awayScore).toBeGreaterThanOrEqual(phaseScores[i - 1]!.awayScore);
    }
  });

  it('keeps box-score internals self-consistent', () => {
    for (let seed = 0; seed < 25; seed++) {
      const result = simulate(seed);

      for (const stats of [result.home, result.away]) {
        expect(stats.conversions).toBeLessThanOrEqual(stats.tries);
        expect(stats.scrumsWon).toBeLessThanOrEqual(stats.scrumsTotal);
        expect(stats.lineoutsWon).toBeLessThanOrEqual(stats.lineoutsTotal);
      }

      expect(result.home.possessionPercent + result.away.possessionPercent).toBeCloseTo(100, 1);
      expect(result.home.territoryPercent + result.away.territoryPercent).toBeCloseTo(100, 1);
    }
  });

  it('rates every player who started, within bounds', () => {
    const result = simulate(3);
    const starters = [
      ...selectMatchdaySquad(world.clubs[fixture.homeClubId]!, world).starters,
      ...selectMatchdaySquad(world.clubs[fixture.awayClubId]!, world).starters,
    ];

    for (const player of starters) {
      const rating = result.playerRatings[player.id];
      expect(rating).toBeDefined();
      expect(rating!).toBeGreaterThanOrEqual(1);
      expect(rating!).toBeLessThanOrEqual(10);
    }
  });

  it('only reports injuries that appear in the event log, with no duplicates', () => {
    for (let seed = 0; seed < 30; seed++) {
      const result = simulate(seed);
      const fromEvents = result.events
        .filter((e) => e.type === 'injury')
        .map((e) => (e.type === 'injury' ? e.playerId : ''));

      expect(new Set(result.injuriesGenerated).size).toBe(result.injuriesGenerated.length);
      for (const id of result.injuriesGenerated) {
        expect(fromEvents).toContain(id);
      }
    }
  });

  it('throws when a fixture names a club that is not in the world', () => {
    const orphan = { ...fixture, awayClubId: 'barbarians' as ClubId };
    expect(() => simulateMatch(orphan, world, createRng(1))).toThrow(/missing from the world/i);
  });

  it('still produces a match when a club has nobody available', () => {
    const emptyWorld: WorldState = {
      ...world,
      clubs: {
        ...world.clubs,
        [fixture.awayClubId]: { ...world.clubs[fixture.awayClubId]!, squadPlayerIds: [] },
      },
    };

    const result = simulateMatch(fixture, emptyWorld, createRng(1));
    const ft = result.phaseScores.at(-1)!;

    expect(ft.awayScore).toBe(0);
    expect(ft.homeScore).toBeGreaterThan(0);
  });
});

// The canary the code style guide asks for (§9): statistical sanity over many
// simulations, so a tuning change that makes rugby scores implausible fails
// loudly rather than quietly skewing a whole season.
describe('simulateMatch statistical sanity over 1,000 matches', () => {
  const results = Array.from({ length: 1000 }, (_, seed) => simulate(seed));
  const finals = results.map((r) => r.phaseScores.at(-1)!);
  const allScores = finals.flatMap((f) => [f.homeScore, f.awayScore]);
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

  it('produces plausible average scores', () => {
    const average = mean(allScores);
    expect(average).toBeGreaterThan(12);
    expect(average).toBeLessThan(40);
  });

  it('produces plausible try counts', () => {
    const tries = mean(results.flatMap((r) => [r.home.tries, r.away.tries]));
    expect(tries).toBeGreaterThan(1.5);
    expect(tries).toBeLessThan(6);
  });

  it('almost never produces a scoreless or absurd blowout scoreline', () => {
    const shutouts = allScores.filter((score) => score === 0).length / allScores.length;
    const absurd = allScores.filter((score) => score > 80).length / allScores.length;

    expect(shutouts).toBeLessThan(0.05);
    expect(absurd).toBeLessThan(0.01);
  });

  it('gives home advantage a real but non-decisive edge', () => {
    const homeWins = finals.filter((f) => f.homeScore > f.awayScore).length / finals.length;
    expect(homeWins).toBeGreaterThan(0.5);
    expect(homeWins).toBeLessThan(0.8);
  });

  it('keeps draws rare, as they are in rugby', () => {
    const draws = finals.filter((f) => f.homeScore === f.awayScore).length / finals.length;
    expect(draws).toBeLessThan(0.08);
  });

  it('keeps cards uncommon', () => {
    const cards = mean(
      results.map((r) => r.home.yellowCards + r.home.redCards + r.away.yellowCards + r.away.redCards),
    );
    expect(cards).toBeGreaterThan(0);
    expect(cards).toBeLessThan(3);
  });
});
