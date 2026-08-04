// Assembles the shipped JSON content into a validated WorldState.
//
// World data is content, not code (code style guide §6): everything here
// is parsed through Zod at load time, so a malformed hand-edited JSON file
// fails loudly at startup rather than surfacing as a strange simulation bug
// twenty rounds into a season.
import type { Club, Competition, Fixture, Player, Staff, WorldState } from '../engine/types';
import { clubSchema, competitionSchema, fixtureSchema, playerSchema, staffSchema } from './schemas';
import clubsJson from './world/clubs.json';
import competitionsJson from './world/competitions.json';
import fixturesJson from './world/fixtures.json';
import leinsterPlayersJson from './world/players/leinster.json';
import munsterPlayersJson from './world/players/munster.json';
import toulousePlayersJson from './world/players/toulouse.json';
import staffJson from './world/staff.json';

function byId<K extends string, T extends { id: K }>(
  label: string,
  items: readonly T[],
): Record<K, T> {
  const out = {} as Record<K, T>;
  for (const item of items) {
    if (out[item.id]) {
      throw new Error(`Duplicate ${label} id in world data: ${item.id}`);
    }
    out[item.id] = item;
  }
  return out;
}

// Under noUncheckedIndexedAccess these records read as possibly-undefined
// per key, which is right for lookups but noise when walking a collection
// we just built.
function values<T>(record: Record<string, T | undefined>): T[] {
  return Object.values(record).filter((value): value is T => value !== undefined);
}

/**
 * Parses the shipped world data. Throws a ZodError if any file is invalid,
 * or a plain Error if the files are individually valid but reference each
 * other inconsistently (e.g. a fixture naming a club that doesn't exist).
 */
export function loadWorld(): WorldState {
  const competitions: Competition[] = competitionsJson.map((raw) => competitionSchema.parse(raw));
  const clubs: Club[] = clubsJson.map((raw) => clubSchema.parse(raw));
  const staff: Staff[] = staffJson.map((raw) => staffSchema.parse(raw));
  const players: Player[] = [
    ...leinsterPlayersJson,
    ...munsterPlayersJson,
    ...toulousePlayersJson,
  ].map((raw) => playerSchema.parse(raw));
  const fixtures: Fixture[] = fixturesJson.map((raw) => fixtureSchema.parse(raw));

  const world: WorldState = {
    clubs: byId('club', clubs),
    players: byId('player', players),
    staff: byId('staff', staff),
    competitions: byId('competition', competitions),
    fixtures: byId('fixture', fixtures),
    contracts: {},
    matchResults: {},
    transferOffers: {},
    scoutReports: {},
    managers: {},
  };

  assertReferentialIntegrity(world);
  return world;
}

function assertReferentialIntegrity(world: WorldState): void {
  for (const club of values(world.clubs)) {
    const league = world.competitions[club.leagueCompetitionId];
    if (!league) {
      throw new Error(`Club ${club.id} references unknown competition ${club.leagueCompetitionId}`);
    }
    // A club's home competition is a league; cup entry is earned, not stored.
    if (league.type !== 'league') {
      throw new Error(`Club ${club.id} has a non-league home competition ${league.id}`);
    }
    for (const playerId of club.squadPlayerIds) {
      const player = world.players[playerId];
      if (!player) {
        throw new Error(`Club ${club.id} references unknown player ${playerId}`);
      }
      if (player.clubId !== club.id) {
        throw new Error(`Player ${playerId} is in ${club.id}'s squad but has clubId ${player.clubId}`);
      }
    }
    for (const staffId of club.staffIds) {
      const member = world.staff[staffId];
      if (!member) {
        throw new Error(`Club ${club.id} references unknown staff member ${staffId}`);
      }
      if (member.clubId !== club.id) {
        throw new Error(`Staff ${staffId} is on ${club.id}'s staff but has clubId ${member.clubId}`);
      }
    }
  }

  // The reverse direction: a player or staff member pointing at a club that
  // does not list them would otherwise load fine and then go missing from
  // every squad screen.
  for (const player of values(world.players)) {
    if (player.clubId === null) {
      continue;
    }
    const club = world.clubs[player.clubId];
    if (!club) {
      throw new Error(`Player ${player.id} references unknown club ${player.clubId}`);
    }
    if (!club.squadPlayerIds.includes(player.id)) {
      throw new Error(`Player ${player.id} claims ${club.id} but is not in its squad`);
    }
  }

  for (const member of values(world.staff)) {
    if (member.clubId === null) {
      continue;
    }
    const club = world.clubs[member.clubId];
    if (!club) {
      throw new Error(`Staff ${member.id} references unknown club ${member.clubId}`);
    }
    if (!club.staffIds.includes(member.id)) {
      throw new Error(`Staff ${member.id} claims ${club.id} but is not on its staff`);
    }
  }

  for (const fixture of values(world.fixtures)) {
    const competition = world.competitions[fixture.competitionId];
    if (!competition) {
      throw new Error(`Fixture ${fixture.id} references unknown competition`);
    }
    const home = world.clubs[fixture.homeClubId];
    const away = world.clubs[fixture.awayClubId];
    if (!home || !away) {
      throw new Error(`Fixture ${fixture.id} references unknown club`);
    }
    // League fixtures are between members of that league. Cup fixtures draw
    // across leagues, so they get no such constraint.
    if (competition.type === 'league') {
      for (const club of [home, away]) {
        if (club.leagueCompetitionId !== competition.id) {
          throw new Error(
            `Fixture ${fixture.id} is a ${competition.id} fixture but ${club.id} plays in ${club.leagueCompetitionId}`,
          );
        }
      }
    }
    if (fixture.homeClubId === fixture.awayClubId) {
      throw new Error(`Fixture ${fixture.id} has the same club on both sides`);
    }
  }
}
