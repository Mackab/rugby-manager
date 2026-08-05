import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';

describe('loadWorld', () => {
  it('assembles every entity collection from the shipped JSON', () => {
    const world = loadWorld();

    // The 2025/26 dataset: 16 URC clubs, 10 in the Premiership, 14 in the
    // Top 14. Counts rather than an exact list, so adding a player to a squad
    // is a one-line data change and not a test edit.
    expect(Object.keys(world.clubs)).toHaveLength(40);
    expect(Object.keys(world.players).length).toBeGreaterThan(1200);
    expect(Object.keys(world.staff)).toHaveLength(200);
    expect(Object.keys(world.competitions)).toHaveLength(5);
    expect(Object.keys(world.seasons)).toHaveLength(1);
    // Group-stage fixtures only; knockout ties are drawn by the season loop
    // once their feeder stage finishes.
    expect(Object.keys(world.fixtures).length).toBeGreaterThan(400);

    // Nothing simulated yet - these fill up during a career.
    expect(world.matchResults).toEqual({});
    expect(world.negotiationOffers).toEqual({});
    expect(world.newsItems).toEqual({});
    expect(world.contracts).toEqual({});
    expect(world.managers).toEqual({});
  });

  it('derives each fixture game day from its authored real date', () => {
    const world = loadWorld();
    for (const fixture of Object.values(world.fixtures)) {
      expect(fixture!.date.day).toBeGreaterThanOrEqual(1);
      expect(fixture!.realDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('keys every collection by the entity id', () => {
    const world = loadWorld();
    for (const [id, club] of Object.entries(world.clubs)) {
      expect(club?.id).toBe(id);
    }
    for (const [id, player] of Object.entries(world.players)) {
      expect(player?.id).toBe(id);
    }
  });

  it('includes the three leagues and the two European cups', () => {
    const world = loadWorld();
    const byType = Object.values(world.competitions).reduce<Record<string, number>>(
      (counts, competition) => {
        const type = competition!.type;
        return { ...counts, [type]: (counts[type] ?? 0) + 1 };
      },
      {},
    );
    expect(byType).toEqual({ league: 3, cup: 2 });
    expect(Object.keys(world.competitions).sort()).toEqual([
      'challenge-cup',
      'champions-cup',
      'premiership',
      'top14',
      'urc',
    ]);
  });

  it('gives every club a squad big enough to field a matchday 23', () => {
    const world = loadWorld();
    for (const club of Object.values(world.clubs)) {
      expect(club!.squadPlayerIds.length).toBeGreaterThanOrEqual(23);
      expect(club!.staffIds.length).toBeGreaterThan(0);
    }
  });

  it('is deterministic - repeated loads produce equal worlds', () => {
    expect(loadWorld()).toEqual(loadWorld());
  });

  it('agrees in both directions about who plays for whom', () => {
    const world = loadWorld();

    for (const player of Object.values(world.players)) {
      if (player!.clubId === null) {
        continue;
      }
      expect(world.clubs[player!.clubId]!.squadPlayerIds).toContain(player!.id);
    }
    for (const member of Object.values(world.staff)) {
      if (member!.clubId === null) {
        continue;
      }
      expect(world.clubs[member!.clubId]!.staffIds).toContain(member!.id);
    }
  });

  it('only assigns clubs to leagues, never to the cup', () => {
    const world = loadWorld();
    for (const club of Object.values(world.clubs)) {
      expect(world.competitions[club!.leagueCompetitionId]!.type).toBe('league');
    }
  });

  it('keeps league fixtures within their own league', () => {
    const world = loadWorld();
    for (const fixture of Object.values(world.fixtures)) {
      const competition = world.competitions[fixture!.competitionId]!;
      if (competition.type !== 'league') {
        continue;
      }
      expect(world.clubs[fixture!.homeClubId]!.leagueCompetitionId).toBe(competition.id);
      expect(world.clubs[fixture!.awayClubId]!.leagueCompetitionId).toBe(competition.id);
    }
  });
});
