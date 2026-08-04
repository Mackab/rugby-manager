import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clubSchema,
  competitionSchema,
  fixtureSchema,
  playerSchema,
  staffSchema,
} from '../../src/data/schemas';

const WORLD_DIR = join(import.meta.dirname, '../../src/data/world');

function loadJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(join(WORLD_DIR, relativePath), 'utf-8'));
}

describe('stub world data validates against its Zod schemas', () => {
  it('parses competitions.json', () => {
    const competitions = loadJson('competitions.json') as unknown[];
    expect(competitions.length).toBeGreaterThan(0);
    for (const competition of competitions) {
      expect(() => competitionSchema.parse(competition)).not.toThrow();
    }
  });

  it('parses clubs.json', () => {
    const clubs = loadJson('clubs.json') as unknown[];
    expect(clubs.length).toBeGreaterThanOrEqual(2);
    for (const club of clubs) {
      expect(() => clubSchema.parse(club)).not.toThrow();
    }
  });

  it.each(['leinster', 'munster', 'toulouse'])('parses players/%s.json', (slug) => {
    const players = loadJson(`players/${slug}.json`) as unknown[];
    expect(players.length).toBeGreaterThanOrEqual(23);
    for (const player of players) {
      expect(() => playerSchema.parse(player)).not.toThrow();
    }
  });

  it('parses staff.json', () => {
    const staff = loadJson('staff.json') as unknown[];
    expect(staff.length).toBeGreaterThan(0);
    for (const member of staff) {
      expect(() => staffSchema.parse(member)).not.toThrow();
    }
  });

  it('parses fixtures.json', () => {
    const fixtures = loadJson('fixtures.json') as unknown[];
    expect(fixtures.length).toBeGreaterThan(0);
    for (const fixture of fixtures) {
      expect(() => fixtureSchema.parse(fixture)).not.toThrow();
    }
  });
});

describe('stub world data is internally consistent', () => {
  it('every fixture references a real competition and two real clubs', () => {
    const competitions = (loadJson('competitions.json') as { id: string }[]).map((c) => c.id);
    const clubs = (loadJson('clubs.json') as { id: string }[]).map((c) => c.id);
    const fixtures = loadJson('fixtures.json') as {
      competitionId: string;
      homeClubId: string;
      awayClubId: string;
    }[];

    for (const fixture of fixtures) {
      expect(competitions).toContain(fixture.competitionId);
      expect(clubs).toContain(fixture.homeClubId);
      expect(clubs).toContain(fixture.awayClubId);
      expect(fixture.homeClubId).not.toBe(fixture.awayClubId);
    }
  });

  it('every club references a real league and every squad player exists', () => {
    const leagues = (loadJson('competitions.json') as { id: string; type: string }[])
      .filter((c) => c.type === 'league')
      .map((c) => c.id);
    const clubs = loadJson('clubs.json') as {
      id: string;
      leagueCompetitionId: string;
      squadPlayerIds: string[];
      staffIds: string[];
    }[];
    const staff = loadJson('staff.json') as { id: string; clubId: string }[];

    for (const club of clubs) {
      expect(leagues).toContain(club.leagueCompetitionId);

      const players = loadJson(`players/${club.id}.json`) as { id: string; clubId: string }[];
      const playerIds = players.map((p) => p.id);
      for (const squadId of club.squadPlayerIds) {
        expect(playerIds).toContain(squadId);
      }
      for (const player of players) {
        expect(player.clubId).toBe(club.id);
      }

      const clubStaffIds = staff.filter((s) => s.clubId === club.id).map((s) => s.id);
      expect([...club.staffIds].sort()).toEqual([...clubStaffIds].sort());
    }
  });
});
