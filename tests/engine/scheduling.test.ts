import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/engine/rng';
import { generateRoundRobin, SchedulingError } from '../../src/engine/season/scheduling';
import type { ClubId, CompetitionId, Fixture } from '../../src/engine/types';
import { buildTestWorld, DEFAULT_CUP } from '../helpers/testWorld';

function clubs(count: number): ClubId[] {
  return Array.from({ length: count }, (_, index) => `club-${index + 1}` as ClubId);
}

/** Every unordered pair in a schedule, as a sorted key. */
function pairKeys(schedule: { home: ClubId; away: ClubId }[][]): string[] {
  return schedule.flat().map(({ home, away }) => [home, away].sort().join('|'));
}

describe('generateRoundRobin', () => {
  it('has every club play every other exactly once over a full circuit', () => {
    const ids = clubs(6);
    const schedule = generateRoundRobin(ids, 5, createRng(1));
    const keys = pairKeys(schedule);

    // 6 clubs -> 15 distinct pairings over 5 rounds of 3.
    expect(keys).toHaveLength(15);
    expect(new Set(keys).size).toBe(15);
  });

  it('plays each club at most once per round', () => {
    const schedule = generateRoundRobin(clubs(8), 7, createRng(2));

    for (const round of schedule) {
      const appearing = round.flatMap(({ home, away }) => [home, away]);
      expect(new Set(appearing).size).toBe(appearing.length);
    }
  });

  it('gives an odd group a bye rather than a duplicate fixture', () => {
    const schedule = generateRoundRobin(clubs(5), 5, createRng(3));

    // Five clubs means one sits out each round: two fixtures, not two and a
    // half.
    for (const round of schedule) {
      expect(round).toHaveLength(2);
    }
    const keys = pairKeys(schedule);
    expect(new Set(keys).size).toBe(10);
  });

  it('reverses the fixtures on the second circuit, so a repeat is the return leg', () => {
    const ids = clubs(4);
    const schedule = generateRoundRobin(ids, 6, createRng(4));

    const firstCircuit = schedule.slice(0, 3).flat();
    const secondCircuit = schedule.slice(3).flat();

    for (const fixture of firstCircuit) {
      const returnLeg = secondCircuit.find(
        (candidate) => candidate.home === fixture.away && candidate.away === fixture.home,
      );
      expect(returnLeg).toBeDefined();
    }
  });

  it('balances home and away over a home-and-away season', () => {
    const ids = clubs(6);
    const schedule = generateRoundRobin(ids, 10, createRng(5));

    for (const clubId of ids) {
      const home = schedule.flat().filter((fixture) => fixture.home === clubId).length;
      const away = schedule.flat().filter((fixture) => fixture.away === clubId).length;
      expect(home).toBe(5);
      expect(away).toBe(5);
    }
  });

  it('takes the first N rounds of the circuit when asked for fewer', () => {
    const schedule = generateRoundRobin(clubs(6), 3, createRng(6));
    expect(schedule).toHaveLength(3);
    expect(new Set(pairKeys(schedule)).size).toBe(9);
  });

  it('is deterministic for a seed and different across seeds', () => {
    const a = pairKeys(generateRoundRobin(clubs(6), 5, createRng(7)));
    const b = pairKeys(generateRoundRobin(clubs(6), 5, createRng(7)));
    const c = pairKeys(generateRoundRobin(clubs(6), 5, createRng(8)));

    expect(a).toEqual(b);
    // Same pairings, different order - the shuffle is what stops a club opening
    // against the same opponent every season.
    expect(a.join()).not.toEqual(c.join());
  });

  it('refuses a group too small to schedule', () => {
    expect(() => generateRoundRobin(clubs(1), 1, createRng(9))).toThrow(SchedulingError);
  });
});

describe('scheduleGroupStage', () => {
  it('places every round on its authored date', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    const competition = world.competitions['alpha-league' as CompetitionId]!;
    const roundDates = competition.groupStage!.roundDates;

    for (const fixture of Object.values(world.fixtures)) {
      if (fixture?.competitionId !== ('alpha-league' as CompetitionId)) {
        continue;
      }
      expect(fixture.realDate).toBe(roundDates[fixture.round - 1]);
    }
  });

  it('marks league fixtures as group fixtures of the single implicit group', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    const league = Object.values(world.fixtures).filter(
      (fixture): fixture is Fixture =>
        fixture?.competitionId === ('alpha-league' as CompetitionId),
    );

    expect(league.length).toBeGreaterThan(0);
    expect(league.every((fixture) => fixture.stage === 'group')).toBe(true);
    expect(league.every((fixture) => fixture.groupName === null)).toBe(true);
  });

  it('names the pool on every cup fixture, and only pairs clubs within it', () => {
    const { world } = buildTestWorld({ cup: DEFAULT_CUP, squadSize: 23 });
    const cup = world.competitions['test-cup' as CompetitionId]!;

    for (const fixture of Object.values(world.fixtures)) {
      if (fixture?.competitionId !== ('test-cup' as CompetitionId)) {
        continue;
      }
      const pool = cup.groupStage!.groups!.find((group) => group.name === fixture.groupName);
      expect(pool).toBeDefined();
      expect(pool!.clubIds).toContain(fixture.homeClubId);
      expect(pool!.clubIds).toContain(fixture.awayClubId);
    }
  });

  it('gives every club in a league the same number of fixtures', () => {
    const { world } = buildTestWorld({ squadSize: 23 });
    const counts = new Map<ClubId, number>();

    for (const fixture of Object.values(world.fixtures)) {
      if (fixture?.competitionId !== ('alpha-league' as CompetitionId)) {
        continue;
      }
      counts.set(fixture.homeClubId, (counts.get(fixture.homeClubId) ?? 0) + 1);
      counts.set(fixture.awayClubId, (counts.get(fixture.awayClubId) ?? 0) + 1);
    }

    expect(counts.size).toBe(6);
    expect([...counts.values()].every((count) => count === 10)).toBe(true);
  });

  it('derives each fixture game date from its real date', () => {
    const { world, season } = buildTestWorld({ squadSize: 23 });

    for (const fixture of Object.values(world.fixtures)) {
      if (!fixture) {
        continue;
      }
      expect(fixture.date.season).toBe(season.seasonNumber);
      expect(fixture.date.day).toBeGreaterThan(0);
    }
  });
});
