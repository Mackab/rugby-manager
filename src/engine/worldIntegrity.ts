// Cross-reference checks on a WorldState.
//
// Lives in the engine rather than next to the JSON loader because a save file
// embeds an entire WorldState: the same invariants have to hold whether the
// world came from shipped content or from a player's save, and a save that
// has drifted (a player whose clubId points at a club that no longer lists
// him) would otherwise load clean and then silently vanish from squad screens.
import { gameDateToRealDate } from './season/calendar';
import { unitForPosition } from './people/overall';
import type { ClubId, ContractSubject, Fixture, FixtureId, RealDate, Season, WorldState } from './types';

// Under noUncheckedIndexedAccess these records read as possibly-undefined
// per key, which is right for lookups but noise when walking a collection.
function values<T>(record: Record<string, T | undefined>): T[] {
  return Object.values(record).filter((value): value is T => value !== undefined);
}

export class WorldIntegrityError extends Error {}

function fail(message: string): never {
  throw new WorldIntegrityError(message);
}

/** A club scheduled for more than one match on the same day. */
export interface ClubDateCollision {
  clubId: ClubId;
  realDate: RealDate;
  fixtureIds: FixtureId[];
}

/**
 * Clubs scheduled to play twice on the same day.
 *
 * Nobody plays two matches in a day, and a world that says otherwise is a
 * scheduling error rather than a hard weekend: the season loop halts on one of
 * the two fixtures and simulates the other automatically, so fitness, minutes,
 * cards and injuries all land twice on a squad the manager picked once.
 *
 * Exported because it has two callers with different jobs. The world-integrity
 * pass runs it over every fixture, which is what catches a knockout tie drawn
 * onto an occupied date - those ties do not exist in shipped content, so
 * authored-data checks cannot see them. `advanceDay` runs it over one day at a
 * time, so a collision stops the clock on the day it would have been played
 * rather than waiting for the next save.
 *
 * A `postponed` fixture is not a match anyone turns up for, so it does not
 * collide with anything.
 */
export function clubDateCollisions(fixtures: readonly Fixture[]): ClubDateCollision[] {
  const byDate = new Map<RealDate, Map<ClubId, FixtureId[]>>();

  for (const fixture of fixtures) {
    if (fixture.status === 'postponed') {
      continue;
    }
    const onDate = byDate.get(fixture.realDate) ?? new Map<ClubId, FixtureId[]>();
    for (const clubId of [fixture.homeClubId, fixture.awayClubId]) {
      onDate.set(clubId, [...(onDate.get(clubId) ?? []), fixture.id]);
    }
    byDate.set(fixture.realDate, onDate);
  }

  const collisions: ClubDateCollision[] = [];
  for (const [realDate, clubs] of byDate) {
    for (const [clubId, fixtureIds] of clubs) {
      if (fixtureIds.length > 1) {
        collisions.push({ clubId, realDate, fixtureIds: [...fixtureIds].sort() });
      }
    }
  }
  // Sorted so the message a caller builds is stable run to run.
  return collisions.sort(
    (a, b) =>
      (a.realDate < b.realDate ? -1 : a.realDate > b.realDate ? 1 : 0) ||
      (a.clubId < b.clubId ? -1 : a.clubId > b.clubId ? 1 : 0),
  );
}

/** One collision, phrased for a human. */
export function describeCollision(collision: ClubDateCollision): string {
  return `${collision.clubId} is scheduled twice on ${collision.realDate} (${collision.fixtureIds.join(', ')})`;
}

/** A stable key for a contract or offer subject, for duplicate detection. */
function subjectKey(subject: ContractSubject): string {
  return subject.subjectType === 'player'
    ? `player:${subject.playerId}`
    : `staff:${subject.staffId}`;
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
    // A prop carrying back attributes would read scrummaging as undefined
    // everywhere it matters, so the two have to agree.
    if (player.attributes.unit !== unitForPosition(player.position)) {
      fail(
        `Player ${player.id} plays ${player.position} but carries ${player.attributes.unit} attributes`,
      );
    }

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

  assertSeasonsValid(world);
  assertCompetitionsValid(world);
  assertFixturesValid(world);
  assertContractsValid(world);
  assertOffersValid(world);

  for (const manager of values(world.managers)) {
    if (manager.clubId !== null && !world.clubs[manager.clubId]) {
      fail(`Manager ${manager.id} references unknown club ${manager.clubId}`);
    }
  }
}

function assertSeasonsValid(world: WorldState): void {
  const seenNumbers = new Set<number>();
  for (const season of values(world.seasons)) {
    if (seenNumbers.has(season.seasonNumber)) {
      fail(`More than one season is numbered ${season.seasonNumber}`);
    }
    seenNumbers.add(season.seasonNumber);

    for (const competitionId of season.competitionIds) {
      if (!world.competitions[competitionId]) {
        fail(`Season ${season.id} references unknown competition ${competitionId}`);
      }
    }

    // Overlapping windows would make "is he away?" ambiguous, and an
    // out-of-order list makes the calendar unreadable.
    const windows = [...season.internationalWindows].sort((a, b) => a.startDay - b.startDay);
    for (const [index, window] of windows.entries()) {
      const previous = windows[index - 1];
      if (previous && window.startDay <= previous.endDay) {
        fail(
          `Season ${season.id} has overlapping international windows: ` +
            `${previous.name} and ${window.name}`,
        );
      }
    }
  }
}

/**
 * Competition formats have to describe a season that can actually be played.
 *
 * These are the checks the season loop would otherwise discover the hard way -
 * a round with no date scheduling nothing, a bracket that never narrows to one
 * club, a club drawn into two pools of the same cup and playing itself.
 */
function assertCompetitionsValid(world: WorldState): void {
  for (const competition of values(world.competitions)) {
    const stage = competition.groupStage;

    if (stage) {
      if (stage.roundDates.length !== stage.rounds) {
        fail(
          `Competition ${competition.id} declares ${stage.rounds} rounds but ` +
            `${stage.roundDates.length} round dates`,
        );
      }

      if (stage.groups !== null) {
        const seen = new Map<string, string>();
        for (const group of stage.groups) {
          if (group.clubIds.length < 2) {
            fail(`Competition ${competition.id} pool ${group.name} has fewer than two clubs`);
          }
          for (const clubId of group.clubIds) {
            if (!world.clubs[clubId]) {
              fail(`Competition ${competition.id} pool ${group.name} references unknown club ${clubId}`);
            }
            const already = seen.get(clubId);
            if (already !== undefined) {
              fail(
                `Club ${clubId} is in both ${already} and ${group.name} of ${competition.id}`,
              );
            }
            seen.set(clubId, group.name);
          }
        }
      }
    }

    const knockout = competition.knockoutStage;
    if (!knockout) {
      continue;
    }
    if (!stage) {
      fail(`Competition ${competition.id} has a knockout stage with no group stage to feed it`);
    }

    if (knockout.byes >= knockout.qualifiers) {
      fail(
        `Competition ${competition.id} gives byes to ${knockout.byes} of ${knockout.qualifiers} ` +
          'qualifiers, leaving nobody to play the first round',
      );
    }

    const first = knockout.rounds[0];
    if (!first || first.ties * 2 !== knockout.qualifiers - knockout.byes) {
      fail(
        `Competition ${competition.id} sends ${knockout.qualifiers - knockout.byes} clubs into ` +
          `its first knockout round (${knockout.qualifiers} qualifiers less ${knockout.byes} ` +
          `byes) but that round holds ${first ? first.ties * 2 : 0}`,
      );
    }

    // Each round has to consume exactly the winners of the one before, plus the
    // bye seeds entering at round two - or the bracket strands clubs or runs
    // out of them.
    for (const [index, round] of knockout.rounds.entries()) {
      const previous = knockout.rounds[index - 1];
      if (!previous) {
        continue;
      }
      const entering = previous.ties + (index === 1 ? knockout.byes : 0);
      if (round.ties * 2 !== entering) {
        fail(
          `Competition ${competition.id} ${round.name} holds ${round.ties * 2} clubs but ` +
            `${entering} arrive from ${previous.name}`,
        );
      }
    }

    const last = knockout.rounds[knockout.rounds.length - 1];
    if (!last || last.ties !== 1) {
      fail(`Competition ${competition.id} has a knockout stage that never narrows to one tie`);
    }
  }
}

/** The season a game date belongs to, if the world has it. */
function seasonFor(world: WorldState, seasonNumber: number): Season | undefined {
  return values(world.seasons).find((season) => season.seasonNumber === seasonNumber);
}

function assertFixturesValid(world: WorldState): void {
  const collisions = clubDateCollisions(values(world.fixtures));
  const [collision] = collisions;
  if (collision) {
    fail(
      `${describeCollision(collision)}` +
        (collisions.length > 1 ? `, and ${collisions.length - 1} more like it` : ''),
    );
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

    assertFixtureStageValid(world, fixture);

    // realDate and date are two views of the same day. Storing both buys fast
    // clock lookups and authorable JSON, but only if they cannot disagree.
    const season = seasonFor(world, fixture.date.season);
    if (!season) {
      fail(`Fixture ${fixture.id} is in season ${fixture.date.season}, which the world has no record of`);
    }
    const expected = gameDateToRealDate(season, fixture.date);
    if (expected !== fixture.realDate) {
      fail(
        `Fixture ${fixture.id} says ${fixture.realDate} but day ${fixture.date.day} of ` +
          `${season.label} is ${expected}`,
      );
    }
    if (fixture.realDate < season.startRealDate || fixture.realDate > season.endRealDate) {
      fail(`Fixture ${fixture.id} on ${fixture.realDate} falls outside ${season.label}`);
    }
  }
}

/**
 * A fixture's stage and pool have to name something the competition declares.
 *
 * A `groupName` that matches no pool is the quiet failure this catches: the
 * fixture is played, the result is filed, and it counts towards no table at
 * all - which looks like a scheduling bug weeks later rather than a data one
 * now.
 */
function assertFixtureStageValid(world: WorldState, fixture: Fixture): void {
  const competition = world.competitions[fixture.competitionId];
  if (!competition) {
    return;
  }

  if (fixture.stage === 'knockout') {
    if (fixture.groupName !== null) {
      fail(`Fixture ${fixture.id} is a knockout tie but names pool ${fixture.groupName}`);
    }
    const rounds = competition.knockoutStage?.rounds ?? [];
    if (!rounds.some((round) => round.round === fixture.round)) {
      fail(
        `Fixture ${fixture.id} is a knockout tie in round ${fixture.round}, which ` +
          `${competition.id} does not declare`,
      );
    }
    return;
  }

  const stage = competition.groupStage;
  if (!stage) {
    fail(`Fixture ${fixture.id} is a group fixture but ${competition.id} has no group stage`);
  }
  if (fixture.round > stage.rounds) {
    fail(
      `Fixture ${fixture.id} is round ${fixture.round} of a ${stage.rounds}-round group stage`,
    );
  }
  if (stage.groups === null) {
    if (fixture.groupName !== null) {
      fail(
        `Fixture ${fixture.id} names pool ${fixture.groupName}, but ${competition.id} has a ` +
          'single implicit group',
      );
    }
    return;
  }
  const group = stage.groups.find((candidate) => candidate.name === fixture.groupName);
  if (!group) {
    fail(`Fixture ${fixture.id} names pool ${fixture.groupName}, which ${competition.id} has no record of`);
  }
  for (const clubId of [fixture.homeClubId, fixture.awayClubId]) {
    if (!group.clubIds.includes(clubId)) {
      fail(`Fixture ${fixture.id} is in pool ${group.name}, which ${clubId} is not drawn into`);
    }
  }
}

function assertContractsValid(world: WorldState): void {
  // A player can only be under contract to one club at a time, and that has to
  // be the club he plays for - otherwise wages are paid by one club for a
  // player turning out for another. The same holds for staff.
  const contracted = new Set<string>();

  for (const contract of values(world.contracts)) {
    const key = subjectKey(contract.subject);

    if (contract.subject.subjectType === 'player') {
      const player = world.players[contract.subject.playerId];
      if (!player) {
        fail(`Contract ${contract.id} references unknown player ${contract.subject.playerId}`);
      }
      if (player.clubId !== contract.clubId) {
        fail(
          `Contract ${contract.id} is with ${contract.clubId} but ${player.id} plays for ${player.clubId}`,
        );
      }
    } else {
      const member = world.staff[contract.subject.staffId];
      if (!member) {
        fail(`Contract ${contract.id} references unknown staff ${contract.subject.staffId}`);
      }
      if (member.clubId !== contract.clubId) {
        fail(
          `Contract ${contract.id} is with ${contract.clubId} but ${member.id} works for ${member.clubId}`,
        );
      }
    }

    if (!world.clubs[contract.clubId]) {
      fail(`Contract ${contract.id} references unknown club ${contract.clubId}`);
    }
    if (contracted.has(key)) {
      fail(`${key} has more than one contract`);
    }
    contracted.add(key);

    if (contract.endDate.season < contract.startDate.season) {
      fail(`Contract ${contract.id} ends before it starts`);
    }
  }
}

function assertOffersValid(world: WorldState): void {
  for (const offer of values(world.negotiationOffers)) {
    if (!world.clubs[offer.clubId]) {
      fail(`Offer ${offer.id} references unknown club ${offer.clubId}`);
    }
    if (offer.subject.subjectType === 'player') {
      if (!world.players[offer.subject.playerId]) {
        fail(`Offer ${offer.id} references unknown player ${offer.subject.playerId}`);
      }
    } else if (!world.staff[offer.subject.staffId]) {
      fail(`Offer ${offer.id} references unknown staff ${offer.subject.staffId}`);
    }

    const offered = offer.offeredDate;
    const isBefore = (date: { season: number; day: number }): boolean =>
      date.season < offered.season || (date.season === offered.season && date.day < offered.day);

    if (isBefore(offer.responseDueDate)) {
      fail(`Offer ${offer.id} is due for an answer before it was made`);
    }
    // The target cannot have made his mind up before he was asked.
    if (isBefore(offer.decisionDate)) {
      fail(`Offer ${offer.id} has the target deciding before the offer was made`);
    }

    // Nothing is asserted about a `signed` offer beyond this. It is a record of
    // a negotiation that once completed, not a claim about the present: the
    // contract it produced may since have expired and been replaced by a move
    // elsewhere, and requiring it to still exist would make a career stop
    // loading the second time a player changed club.
  }
}
