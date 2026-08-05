import { describe, expect, it } from 'vitest';
import {
  endSeason,
  expiringSubjects,
  releaseExpiredContracts,
  summariseSeason,
} from '../../src/engine/season/seasonEnd';
import { simulateSeason } from '../../src/engine/season/simulateSeason';
import { assertWorldIntegrity } from '../../src/engine/worldIntegrity';
import type { ClubId, Contract, ContractId, SaveGame, WorldState } from '../../src/engine/types';
import { buildTestSave } from '../helpers/testWorld';

const MANAGED = 'alpha-league-club-1' as ClubId;

/** A short season, so the whole thing runs inside a test. */
function shortSeason() {
  return buildTestSave({
    seed: 3,
    squadSize: 23,
    leagues: [
      { id: 'alpha-league', name: 'Alpha', clubs: 4, rounds: 6, playoffQualifiers: 4 },
      { id: 'beta-league', name: 'Beta', clubs: 4, rounds: 6 },
    ],
    seasonStart: '2025-08-01',
    seasonEnd: '2025-12-31',
  });
}

function contractFor(
  world: WorldState,
  clubId: ClubId,
  endDate: { season: number; day: number },
): WorldState {
  const playerId = world.clubs[clubId]!.squadPlayerIds[0]!;
  const contract: Contract = {
    id: 'contract-1' as ContractId,
    subject: { subjectType: 'player', playerId },
    clubId,
    wagePerWeek: 4000,
    startDate: { season: 1, day: 1 },
    endDate,
  };
  return { ...world, contracts: { 'contract-1': contract } as WorldState['contracts'] };
}

describe('summariseSeason', () => {
  it('counts every match played and reconciles the win columns', () => {
    const { save } = shortSeason();
    const finished = simulateSeason(save, {
      managedClubId: MANAGED,
      autoPlayManagedFixtures: true,
    });
    const summary = finished.summary;

    expect(summary.matchesPlayed).toBeGreaterThan(0);
    expect(summary.totals.homeWins + summary.totals.awayWins + summary.totals.draws).toBe(
      summary.matchesPlayed,
    );
  });

  it('attributes points to the players who actually scored them', () => {
    const { save } = shortSeason();
    const finished = simulateSeason(save, {
      managedClubId: MANAGED,
      autoPlayManagedFixtures: true,
    });

    const scorers = finished.summary.players.filter((player) => player.points > 0);
    expect(scorers.length).toBeGreaterThan(0);

    // Every try is worth five, so the points a try-scorer earned can never be
    // less than five times his tries.
    for (const player of finished.summary.players) {
      expect(player.points).toBeGreaterThanOrEqual(player.tries * 5);
    }
  });

  it('gives everyone who featured an appearance and some minutes', () => {
    const { save } = shortSeason();
    const finished = simulateSeason(save, {
      managedClubId: MANAGED,
      autoPlayManagedFixtures: true,
    });

    for (const player of finished.summary.players) {
      expect(player.appearances).toBeGreaterThan(0);
      expect(player.minutes).toBeGreaterThan(0);
      expect(player.averageRating).toBeGreaterThan(0);
      expect(player.averageRating).toBeLessThanOrEqual(10);
    }
  });

  it('orders players by rating, best first', () => {
    const { save } = shortSeason();
    const finished = simulateSeason(save, {
      managedClubId: MANAGED,
      autoPlayManagedFixtures: true,
    });
    const ratings = finished.summary.players.map((player) => player.averageRating);

    for (let index = 1; index < ratings.length; index++) {
      expect(ratings[index]!).toBeLessThanOrEqual(ratings[index - 1]!);
    }
  });

  it('produces a table for every competition with a group stage', () => {
    const { save } = shortSeason();
    const finished = simulateSeason(save, {
      managedClubId: MANAGED,
      autoPlayManagedFixtures: true,
    });

    expect(finished.summary.competitions).toHaveLength(2);
    for (const competition of finished.summary.competitions) {
      expect(Object.keys(competition.tables)).toHaveLength(1);
      expect(competition.tables['']).toHaveLength(4);
    }
  });

  it('splits a cup summary by pool', () => {
    const built = buildTestSave({
      seed: 4,
      squadSize: 23,
      leagues: [
        { id: 'alpha-league', name: 'Alpha', clubs: 4, rounds: 4 },
        { id: 'beta-league', name: 'Beta', clubs: 4, rounds: 4 },
      ],
      cup: { id: 'test-cup', name: 'Cup', pools: 2, clubsPerPool: 4, rounds: 3, knockoutQualifiers: 4 },
      seasonStart: '2025-08-01',
      seasonEnd: '2025-12-31',
    });

    const summary = summariseSeason(built.save);
    const cup = summary.competitions.find((entry) => entry.competitionId === 'test-cup')!;

    expect(Object.keys(cup.tables).sort()).toEqual(['Pool A', 'Pool B']);
  });
});

describe('the final negotiation window', () => {
  it('lists your expiring deals without releasing anybody', () => {
    const { save, world } = shortSeason();
    const withContract = contractFor(world, MANAGED, { season: 1, day: 5 });
    const atSeasonEnd: SaveGame = {
      ...save,
      currentDate: { season: 1, day: 100 },
      world: withContract,
    };

    const ended = endSeason(atSeasonEnd, MANAGED);

    expect(ended.expiring).toHaveLength(1);
    expect(ended.expiring[0]!.contract.id).toBe('contract-1');
    // The window only means something if the manager can still act in it, so
    // the player is still under contract when it opens.
    expect(ended.save.world.contracts['contract-1' as ContractId]).toBeDefined();
    const player = ended.expiring[0]!.subject;
    expect(player.subjectType).toBe('player');
    if (player.subjectType === 'player') {
      expect(ended.save.world.players[player.playerId]!.clubId).toBe(MANAGED);
    }
  });

  it('lists nothing while the deal still has time to run', () => {
    const { save, world } = shortSeason();
    const withContract = contractFor(world, MANAGED, { season: 3, day: 1 });
    const midSeason: SaveGame = {
      ...save,
      currentDate: { season: 1, day: 100 },
      world: withContract,
    };

    expect(expiringSubjects(midSeason.world, MANAGED, midSeason.currentDate)).toHaveLength(0);
  });

  it("does not list another club's expiring deals", () => {
    const { save, world } = shortSeason();
    const withContract = contractFor(world, 'beta-league-club-1' as ClubId, { season: 1, day: 5 });

    expect(expiringSubjects(withContract, MANAGED, { season: 1, day: 100 })).toHaveLength(0);
    expect(save.currentDate.day).toBe(1);
  });
});

describe('releaseExpiredContracts', () => {
  it('takes the player out of the squad and clears his club in one step', () => {
    const { world } = shortSeason();
    const withContract = contractFor(world, MANAGED, { season: 1, day: 5 });
    const playerId = world.clubs[MANAGED]!.squadPlayerIds[0]!;

    const released = releaseExpiredContracts(withContract, { season: 1, day: 100 });

    expect(released.contracts['contract-1' as ContractId]).toBeUndefined();
    expect(released.players[playerId]!.clubId).toBeNull();
    expect(released.clubs[MANAGED]!.squadPlayerIds).not.toContain(playerId);
  });

  it('leaves the world valid, which is why both sides move together', () => {
    const { world } = shortSeason();
    const withContract = contractFor(world, MANAGED, { season: 1, day: 5 });
    const released = releaseExpiredContracts(withContract, { season: 1, day: 100 });

    expect(() => assertWorldIntegrity(released)).not.toThrow();
  });

  it('leaves a live contract alone', () => {
    const { world } = shortSeason();
    const withContract = contractFor(world, MANAGED, { season: 5, day: 1 });
    const released = releaseExpiredContracts(withContract, { season: 1, day: 100 });

    expect(released).toBe(withContract);
  });

  it('returns the same world when nothing has expired', () => {
    const { world } = shortSeason();
    expect(releaseExpiredContracts(world, { season: 1, day: 100 })).toBe(world);
  });
});
