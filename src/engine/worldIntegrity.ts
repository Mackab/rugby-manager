// Cross-reference checks on a WorldState.
//
// Lives in the engine rather than next to the JSON loader because a save file
// embeds an entire WorldState: the same invariants have to hold whether the
// world came from shipped content or from a player's save, and a save that
// has drifted (a player whose clubId points at a club that no longer lists
// him) would otherwise load clean and then silently vanish from squad screens.
import type { WorldState } from './types';

// Under noUncheckedIndexedAccess these records read as possibly-undefined
// per key, which is right for lookups but noise when walking a collection.
function values<T>(record: Record<string, T | undefined>): T[] {
  return Object.values(record).filter((value): value is T => value !== undefined);
}

export class WorldIntegrityError extends Error {}

function fail(message: string): never {
  throw new WorldIntegrityError(message);
}

/**
 * Throws WorldIntegrityError if the world's entities reference each other
 * inconsistently. Schema validation proves each entity is individually
 * well-formed; this proves they agree with one another.
 */
export function assertWorldIntegrity(world: WorldState): void {
  for (const club of values(world.clubs)) {
    const league = world.competitions[club.leagueCompetitionId];
    if (!league) {
      fail(`Club ${club.id} references unknown competition ${club.leagueCompetitionId}`);
    }
    // A club's home competition is a league; cup entry is earned, not stored.
    if (league.type !== 'league') {
      fail(`Club ${club.id} has a non-league home competition ${league.id}`);
    }
    for (const playerId of club.squadPlayerIds) {
      const player = world.players[playerId];
      if (!player) {
        fail(`Club ${club.id} references unknown player ${playerId}`);
      }
      if (player.clubId !== club.id) {
        fail(`Player ${playerId} is in ${club.id}'s squad but has clubId ${player.clubId}`);
      }
    }
    for (const staffId of club.staffIds) {
      const member = world.staff[staffId];
      if (!member) {
        fail(`Club ${club.id} references unknown staff member ${staffId}`);
      }
      if (member.clubId !== club.id) {
        fail(`Staff ${staffId} is on ${club.id}'s staff but has clubId ${member.clubId}`);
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
      fail(`Player ${player.id} references unknown club ${player.clubId}`);
    }
    if (!club.squadPlayerIds.includes(player.id)) {
      fail(`Player ${player.id} claims ${club.id} but is not in its squad`);
    }
  }

  for (const member of values(world.staff)) {
    if (member.clubId === null) {
      continue;
    }
    const club = world.clubs[member.clubId];
    if (!club) {
      fail(`Staff ${member.id} references unknown club ${member.clubId}`);
    }
    if (!club.staffIds.includes(member.id)) {
      fail(`Staff ${member.id} claims ${club.id} but is not on its staff`);
    }
  }

  for (const fixture of values(world.fixtures)) {
    const competition = world.competitions[fixture.competitionId];
    if (!competition) {
      fail(`Fixture ${fixture.id} references unknown competition`);
    }
    const home = world.clubs[fixture.homeClubId];
    const away = world.clubs[fixture.awayClubId];
    if (!home || !away) {
      fail(`Fixture ${fixture.id} references unknown club`);
    }
    if (fixture.homeClubId === fixture.awayClubId) {
      fail(`Fixture ${fixture.id} has the same club on both sides`);
    }
    // League fixtures are between members of that league. Cup fixtures draw
    // across leagues, so they get no such constraint.
    if (competition.type === 'league') {
      for (const club of [home, away]) {
        if (club.leagueCompetitionId !== competition.id) {
          fail(
            `Fixture ${fixture.id} is a ${competition.id} fixture but ${club.id} plays in ${club.leagueCompetitionId}`,
          );
        }
      }
    }
  }

  for (const manager of values(world.managers)) {
    if (manager.clubId !== null && !world.clubs[manager.clubId]) {
      fail(`Manager ${manager.id} references unknown club ${manager.clubId}`);
    }
  }

  // A player can only be under contract to one club at a time, and that has to
  // be the club whose squad he is in - otherwise wages are paid by one club
  // for a player turning out for another.
  const contractedPlayers = new Set<string>();
  for (const contract of values(world.contracts)) {
    const player = world.players[contract.playerId];
    if (!player) {
      fail(`Contract ${contract.id} references unknown player ${contract.playerId}`);
    }
    if (!world.clubs[contract.clubId]) {
      fail(`Contract ${contract.id} references unknown club ${contract.clubId}`);
    }
    if (player.clubId !== contract.clubId) {
      fail(
        `Contract ${contract.id} is with ${contract.clubId} but ${player.id} plays for ${player.clubId}`,
      );
    }
    if (contractedPlayers.has(contract.playerId)) {
      fail(`Player ${contract.playerId} has more than one contract`);
    }
    contractedPlayers.add(contract.playerId);

    if (contract.endDate.season < contract.startDate.season) {
      fail(`Contract ${contract.id} ends before it starts`);
    }
  }
}
