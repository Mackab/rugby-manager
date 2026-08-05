// The shipped 2025/26 dataset.
//
// `loadWorld.test.ts` proves the files parse and cross-reference; this proves
// the content is *playable* - that every club can field a side, every pool
// partitions its entrants, and a full season of it actually simulates.
//
// The season run at the bottom is the real canary. `simulateSeason.test.ts`
// runs the engine against a generated world; this runs it against the content
// the game ships, which is where a format error in competitions.json shows up.

import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { createNewGame } from '../../src/engine/newGame';
import { calculateOverall } from '../../src/engine/people/overall';
import { competitionWinner } from '../../src/engine/season/knockout';
import { simulateSeason } from '../../src/engine/season/simulateSeason';
import { computeStandings, groupNames } from '../../src/engine/season/standings';
import { assertWorldIntegrity } from '../../src/engine/worldIntegrity';
import type { ClubId, CompetitionId, Player, Position } from '../../src/engine/types';

const world = loadWorld();

/** The minimum a club needs to name a matchday 23 in jersey order. */
const REQUIRED: Record<Position, number> = {
  PR: 4,
  HK: 2,
  LO: 3,
  FL: 3,
  N8: 1,
  SH: 2,
  FH: 2,
  C: 3,
  W: 2,
  FB: 1,
};

describe('the 2025/26 squads', () => {
  it('gives every club enough players in every position to field a 23', () => {
    for (const club of Object.values(world.clubs)) {
      const counts: Partial<Record<Position, number>> = {};
      for (const playerId of club!.squadPlayerIds) {
        const position = world.players[playerId]!.position;
        counts[position] = (counts[position] ?? 0) + 1;
      }
      for (const [position, needed] of Object.entries(REQUIRED)) {
        expect(
          counts[position as Position] ?? 0,
          `${club!.name} has too few at ${position}`,
        ).toBeGreaterThanOrEqual(needed);
      }
    }
  });

  it('gives every player a unique id and a squad place at exactly one club', () => {
    const ids = Object.keys(world.players);
    expect(new Set(ids).size).toBe(ids.length);

    const squadCount = new Map<string, number>();
    for (const club of Object.values(world.clubs)) {
      for (const playerId of club!.squadPlayerIds) {
        squadCount.set(playerId, (squadCount.get(playerId) ?? 0) + 1);
      }
    }
    for (const [playerId, count] of squadCount) {
      expect(count, `${playerId} is in more than one squad`).toBe(1);
    }
  });

  it('matches each player to the unit his position implies', () => {
    // A prop carrying back attributes would read scrummaging as undefined
    // everywhere it matters. `assertWorldIntegrity` enforces it; this states it.
    const forwards = new Set<Position>(['PR', 'HK', 'LO', 'FL', 'N8']);
    for (const player of Object.values(world.players)) {
      const expected = forwards.has(player!.position) ? 'forward' : 'back';
      expect(player!.attributes.unit).toBe(expected);
    }
  });

  it('never rates a player above his potential', () => {
    for (const player of Object.values(world.players)) {
      expect(calculateOverall(player as Player)).toBeLessThanOrEqual((player as Player).potential);
    }
  });

  it('spreads squad strength so the leagues are not uniform', () => {
    const strengths = Object.values(world.clubs).map((club) => {
      const overalls = club!.squadPlayerIds.map((id) => calculateOverall(world.players[id]!));
      return overalls.reduce((sum, value) => sum + value, 0) / overalls.length;
    });
    const best = Math.max(...strengths);
    const worst = Math.min(...strengths);
    // A dataset where every club is the same makes every table a coin flip.
    expect(best - worst).toBeGreaterThan(8);
  });

  it('releases a plausible share of players in an international window', () => {
    const capped = Object.values(world.players).filter(
      (player) => player!.internationalEligibility !== null,
    );
    const share = capped.length / Object.keys(world.players).length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.4);
  });
});

describe('the 2025/26 competitions', () => {
  it('puts every club in exactly one league', () => {
    const leagues = ['urc', 'premiership', 'top14'] as CompetitionId[];
    const counts = new Map<CompetitionId, number>();
    for (const club of Object.values(world.clubs)) {
      const league = club!.leagueCompetitionId;
      expect(leagues).toContain(league);
      counts.set(league, (counts.get(league) ?? 0) + 1);
    }
    expect(counts.get('urc' as CompetitionId)).toBe(16);
    expect(counts.get('premiership' as CompetitionId)).toBe(10);
    expect(counts.get('top14' as CompetitionId)).toBe(14);
  });

  it('draws each cup pool from clubs that exist, with nobody in two pools', () => {
    for (const cupId of ['champions-cup', 'challenge-cup'] as CompetitionId[]) {
      const cup = world.competitions[cupId]!;
      const drawn = cup.groupStage!.groups!.flatMap((group) => group.clubIds);

      expect(new Set(drawn).size, `${cupId} has a club in two pools`).toBe(drawn.length);
      for (const clubId of drawn) {
        expect(world.clubs[clubId], `${cupId} names unknown club ${clubId}`).toBeDefined();
      }
    }
  });

  it('sends 24 clubs into the Champions Cup and 16 into the Challenge Cup', () => {
    const champions = world.competitions['champions-cup' as CompetitionId]!;
    const challenge = world.competitions['challenge-cup' as CompetitionId]!;

    expect(champions.groupStage!.groups!.flatMap((g) => g.clubIds)).toHaveLength(24);
    expect(challenge.groupStage!.groups!.flatMap((g) => g.clubIds)).toHaveLength(16);
  });

  it('never enters a club in both European competitions', () => {
    const inCup = (id: CompetitionId): Set<ClubId> =>
      new Set(world.competitions[id]!.groupStage!.groups!.flatMap((group) => group.clubIds));

    const champions = inCup('champions-cup' as CompetitionId);
    const challenge = inCup('challenge-cup' as CompetitionId);
    const both = [...champions].filter((clubId) => challenge.has(clubId));
    expect(both).toEqual([]);
  });

  it('carries the real points system for each competition', () => {
    const urc = world.competitions['urc' as CompetitionId]!.groupStage!.pointsSystem;
    const top14 = world.competitions['top14' as CompetitionId]!.groupStage!.pointsSystem;

    expect(urc.tryBonusMode).toBe('threshold');
    expect(urc.tryBonusThreshold).toBe(4);
    expect(urc.losingBonusMargin).toBe(7);

    // The LNR's bonus is a try *difference* on a win, and a tighter margin.
    expect(top14.tryBonusMode).toBe('difference');
    expect(top14.tryBonusThreshold).toBe(3);
    expect(top14.losingBonusMargin).toBe(5);
  });

  it("gives the Top 14's top two a bye into the semi-finals", () => {
    const top14 = world.competitions['top14' as CompetitionId]!.knockoutStage!;
    expect(top14.qualifiers).toBe(6);
    expect(top14.byes).toBe(2);
    // Third to sixth contest two barrages; the top two join at the semi-finals.
    expect(top14.rounds[0]!.ties).toBe(2);
    expect(top14.rounds[1]!.ties).toBe(2);
    expect(top14.rounds[2]!.ties).toBe(1);
  });

  it('schedules every league club the same number of fixtures', () => {
    for (const [competitionId, expected] of [
      ['urc', 18],
      ['premiership', 18],
      ['top14', 26],
    ] as const) {
      const counts = new Map<ClubId, number>();
      for (const fixture of Object.values(world.fixtures)) {
        if (fixture!.competitionId !== (competitionId as CompetitionId)) {
          continue;
        }
        counts.set(fixture!.homeClubId, (counts.get(fixture!.homeClubId) ?? 0) + 1);
        counts.set(fixture!.awayClubId, (counts.get(fixture!.awayClubId) ?? 0) + 1);
      }
      for (const [clubId, played] of counts) {
        expect(played, `${clubId} in ${competitionId}`).toBe(expected);
      }
    }
  });

  it('never schedules a club twice on the same day', () => {
    const byDay = new Map<string, Set<ClubId>>();
    for (const fixture of Object.values(world.fixtures)) {
      const key = fixture!.realDate;
      const seen = byDay.get(key) ?? new Set<ClubId>();
      for (const clubId of [fixture!.homeClubId, fixture!.awayClubId]) {
        expect(seen.has(clubId), `${clubId} plays twice on ${key}`).toBe(false);
        seen.add(clubId);
      }
      byDay.set(key, seen);
    }
  });

  it('never puts a domestic round on a European knockout weekend', () => {
    // A club in a European quarter-final has a domestic round the same day, so
    // it is scheduled twice - and the season loop plays one of the two behind
    // the manager's back. The real leagues schedule around those weekends.
    const europeanKnockoutDates = new Set(
      Object.values(world.competitions)
        .filter((competition) => competition!.type === 'cup')
        .flatMap((competition) =>
          (competition!.knockoutStage?.rounds ?? []).map((round) => round.realDate),
        ),
    );
    expect(europeanKnockoutDates.size).toBeGreaterThan(0);

    for (const competition of Object.values(world.competitions)) {
      if (competition!.type !== 'league') {
        continue;
      }
      for (const roundDate of competition!.groupStage!.roundDates) {
        expect(
          europeanKnockoutDates.has(roundDate),
          `${competition!.id} has a round on ${roundDate}, a European knockout weekend`,
        ).toBe(false);
      }
    }
  });

  it('keeps every fixture inside the season it belongs to', () => {
    const season = Object.values(world.seasons)[0]!;
    for (const fixture of Object.values(world.fixtures)) {
      expect(fixture!.realDate >= season.startRealDate).toBe(true);
      expect(fixture!.realDate <= season.endRealDate).toBe(true);
    }
  });
});

describe('a full 2025/26 season', () => {
  const save = createNewGame({
    world,
    firstName: 'Test',
    lastName: 'Manager',
    age: 40,
    nationality: 'Ireland',
    background: 'former-international',
    clubId: 'leinster' as ClubId,
    seed: 2026,
    now: '2026-08-05T00:00:00.000Z',
  });

  const finished = simulateSeason(save, {
    managedClubId: 'leinster' as ClubId,
    autoPlayManagedFixtures: true,
  });
  const played = finished.save.world;

  it('plays every scheduled fixture, knockouts included', () => {
    const unplayed = Object.values(played.fixtures).filter(
      (fixture) => fixture!.status !== 'played',
    );
    expect(unplayed).toHaveLength(0);
    // The group fixtures that shipped, plus every knockout tie drawn en route.
    expect(Object.keys(played.fixtures).length).toBeGreaterThan(
      Object.keys(world.fixtures).length,
    );
  });

  it('never schedules a club twice on the same day, knockout ties included', () => {
    // The authored-fixture version of this test above cannot see knockout ties:
    // they do not exist until the season loop draws them. This one runs against
    // the world a played season left behind, which is where a bracket landing
    // on an occupied domestic weekend shows up.
    const byDay = new Map<string, Set<ClubId>>();
    for (const fixture of Object.values(played.fixtures)) {
      // A postponed fixture is not a match anyone played that day.
      if (fixture!.status === 'postponed') {
        continue;
      }
      const seen = byDay.get(fixture!.realDate) ?? new Set<ClubId>();
      for (const clubId of [fixture!.homeClubId, fixture!.awayClubId]) {
        expect(
          seen.has(clubId),
          `${clubId} plays twice on ${fixture!.realDate} (${fixture!.id})`,
        ).toBe(false);
        seen.add(clubId);
      }
      byDay.set(fixture!.realDate, seen);
    }
  });

  it('crowns exactly one winner in each of the five competitions', () => {
    for (const competition of Object.values(played.competitions)) {
      expect(
        competitionWinner(played, competition!),
        `${competition!.name} has no winner`,
      ).toBeDefined();
    }
  });

  it('produces tables that reconcile', () => {
    for (const competition of Object.values(played.competitions)) {
      for (const groupName of groupNames(competition!)) {
        const table = computeStandings(played, competition!.id, { groupName });
        const scored = table.reduce((sum, row) => sum + row.pointsFor, 0);
        const conceded = table.reduce((sum, row) => sum + row.pointsAgainst, 0);

        expect(scored).toBe(conceded);
        for (const row of table) {
          expect(row.won + row.drawn + row.lost).toBe(row.played);
        }
      }
    }
  });

  it('scores like real top-flight rugby', () => {
    const { totals, matchesPlayed } = finished.summary;
    const perSide = totals.points / (matchesPlayed * 2);
    const triesPerSide = totals.tries / (matchesPlayed * 2);

    expect(perSide).toBeGreaterThan(20);
    expect(perSide).toBeLessThan(32);
    expect(triesPerSide).toBeGreaterThan(2.5);
    expect(triesPerSide).toBeLessThan(4);
    expect(totals.homeWins / matchesPlayed).toBeGreaterThan(0.5);
    expect(totals.homeWins / matchesPlayed).toBeLessThan(0.65);
  });

  it('leaves the world valid, so the career could be saved', () => {
    expect(() => assertWorldIntegrity(played)).not.toThrow();
  });
});
