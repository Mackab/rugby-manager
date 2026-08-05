// The end of a season.
//
// Two separate things happen here, and the brief keeps them separate on purpose
// (design brief v2, core loop step 6): a statistics summary, and *then* a final
// window to negotiate with your own players and staff whose contracts are
// expiring and haven't been renewed.
//
// So `endSeason` does not release anybody. It reports who is about to leave and
// leaves them under contract, because the window only means something if the
// manager can still act in it. `releaseExpiredContracts` is the separate step
// that closes it - the last thing to run, not part of producing the summary.

import { SCORING } from '../config';
import { hasExpired } from '../market/contracts';
import type {
  ClubId,
  Competition,
  CompetitionId,
  Contract,
  ContractSubject,
  Fixture,
  GameDate,
  MatchResult,
  Player,
  PlayerId,
  SaveGame,
  SeasonId,
  WorldState,
} from '../types';
import { competitionWinner } from './knockout';
import { computeStandings, finalScore, groupNames, type StandingsRow } from './standings';

export class SeasonEndError extends Error {}

/** One competition's final table, split by pool where it has them. */
export interface CompetitionSummary {
  competitionId: CompetitionId;
  name: string;
  /** Keyed by group name; a league's single implicit group is keyed `''`. */
  tables: Record<string, StandingsRow[]>;
  winner: ClubId | undefined;
}

export interface PlayerSeasonStats {
  playerId: PlayerId;
  appearances: number;
  minutes: number;
  tries: number;
  points: number;
  yellowCards: number;
  redCards: number;
  /** Mean match rating over appearances, or 0 for a player who never featured. */
  averageRating: number;
}

export interface SeasonSummary {
  seasonId: SeasonId;
  competitions: CompetitionSummary[];
  /** Every player who featured, best-rated first. */
  players: PlayerSeasonStats[];
  matchesPlayed: number;
  /** Totals across every match of the season, for sanity-checking a run. */
  totals: {
    points: number;
    tries: number;
    homeWins: number;
    awayWins: number;
    draws: number;
  };
}

function summariseCompetition(world: WorldState, competition: Competition): CompetitionSummary {
  const tables: Record<string, StandingsRow[]> = {};
  for (const groupName of groupNames(competition)) {
    tables[groupName ?? ''] = computeStandings(world, competition.id, { groupName });
  }
  return {
    competitionId: competition.id,
    name: competition.name,
    tables,
    winner: competitionWinner(world, competition),
  };
}

/** Scoring events attributed to individual players, folded out of the event log. */
function accumulatePlayerStats(
  stats: Map<PlayerId, PlayerSeasonStats>,
  result: MatchResult,
): void {
  const rowFor = (playerId: PlayerId): PlayerSeasonStats => {
    let row = stats.get(playerId);
    if (!row) {
      row = {
        playerId,
        appearances: 0,
        minutes: 0,
        tries: 0,
        points: 0,
        yellowCards: 0,
        redCards: 0,
        averageRating: 0,
      };
      stats.set(playerId, row);
    }
    return row;
  };

  for (const [playerId, minutes] of Object.entries(result.minutesPlayed)) {
    if (minutes === undefined) {
      continue;
    }
    const row = rowFor(playerId as PlayerId);
    row.appearances += 1;
    row.minutes += minutes;
    // `averageRating` carries the running total here and is divided through by
    // appearances once every match has been folded in.
    row.averageRating += result.playerRatings[playerId as PlayerId] ?? 0;
  }

  // Points are read off the events rather than the box score, because only the
  // event log says who scored them.
  for (const event of result.events) {
    switch (event.type) {
      case 'try': {
        const row = rowFor(event.scorerId);
        row.tries += 1;
        row.points += SCORING.try;
        break;
      }
      case 'conversion':
        if (event.successful) {
          rowFor(event.kickerId).points += SCORING.conversion;
        }
        break;
      case 'penaltyGoal':
        if (event.successful) {
          rowFor(event.kickerId).points += SCORING.penaltyGoal;
        }
        break;
      case 'dropGoal':
        rowFor(event.kickerId).points += SCORING.dropGoal;
        break;
      case 'card': {
        const row = rowFor(event.playerId);
        if (event.card === 'yellow') {
          row.yellowCards += 1;
        } else {
          row.redCards += 1;
        }
        break;
      }
      default:
        break;
    }
  }
}

/**
 * Every player's season in numbers, plus the season's aggregate totals.
 *
 * Derived from the results, like everything else here - nothing accumulates
 * statistics as it goes, so there is no counter to fall out of step with the
 * matches behind it.
 */
export function summariseSeason(save: SaveGame): SeasonSummary {
  const world = save.world;
  const seasonNumber = save.currentDate.season;
  const season = Object.values(world.seasons).find(
    (candidate) => candidate?.seasonNumber === seasonNumber,
  );
  if (!season) {
    throw new SeasonEndError(`No season authored for season number ${seasonNumber}`);
  }

  const stats = new Map<PlayerId, PlayerSeasonStats>();
  const totals = { points: 0, tries: 0, homeWins: 0, awayWins: 0, draws: 0 };
  let matchesPlayed = 0;

  const fixtures = Object.values(world.fixtures)
    .filter((fixture): fixture is Fixture => fixture !== undefined)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const fixture of fixtures) {
    if (fixture.date.season !== seasonNumber) {
      continue;
    }
    const score = finalScore(world, fixture);
    if (!score) {
      continue;
    }

    matchesPlayed += 1;
    totals.points += score.home + score.away;
    totals.tries += score.result.home.tries + score.result.away.tries;
    if (score.home > score.away) {
      totals.homeWins += 1;
    } else if (score.away > score.home) {
      totals.awayWins += 1;
    } else {
      totals.draws += 1;
    }

    accumulatePlayerStats(stats, score.result);
  }

  const players = [...stats.values()].map((row) => ({
    ...row,
    averageRating: row.appearances === 0 ? 0 : row.averageRating / row.appearances,
  }));
  players.sort((a, b) => {
    if (b.averageRating !== a.averageRating) {
      return b.averageRating - a.averageRating;
    }
    return a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0;
  });

  const competitions = season.competitionIds
    .map((competitionId) => world.competitions[competitionId])
    .filter((competition): competition is Competition => competition !== undefined)
    .filter((competition) => competition.groupStage !== null)
    .map((competition) => summariseCompetition(world, competition));

  return { seasonId: season.id, competitions, players, matchesPlayed, totals };
}

/**
 * Contracts at a club that have run out and not been renewed.
 *
 * This is the list the final negotiation window is about. Staff are included as
 * well as players - contracts cover both (design brief v2), and losing a head
 * coach because nobody looked at his deal is exactly the sort of thing the
 * window exists to prevent.
 */
export function expiringSubjects(
  world: WorldState,
  clubId: ClubId,
  now: GameDate,
): { contract: Contract; subject: ContractSubject }[] {
  return Object.keys(world.contracts)
    .sort()
    .map((contractId) => world.contracts[contractId as Contract['id']])
    .filter((contract): contract is Contract => contract !== undefined)
    .filter((contract) => contract.clubId === clubId && hasExpired(contract, now))
    .map((contract) => ({ contract, subject: contract.subject }));
}

export interface SeasonEndResult {
  save: SaveGame;
  summary: SeasonSummary;
  /** The managed club's expiring deals - the final negotiation window's subject. */
  expiring: { contract: Contract; subject: ContractSubject }[];
}

/**
 * Closes out a season: produces the summary and opens the final negotiation
 * window. Deliberately does NOT release anyone - see the file header.
 */
export function endSeason(save: SaveGame, managedClubId: ClubId): SeasonEndResult {
  return {
    save,
    summary: summariseSeason(save),
    expiring: expiringSubjects(save.world, managedClubId, save.currentDate),
  };
}

/**
 * Releases everyone whose contract has run out, closing the window.
 *
 * A player leaves his club's squad and his `clubId` goes null in the same step,
 * because `assertWorldIntegrity` requires the two to agree - doing one without
 * the other produces a world that fails validation on the next save.
 */
export function releaseExpiredContracts(world: WorldState, now: GameDate): WorldState {
  const expired = Object.keys(world.contracts)
    .sort()
    .map((contractId) => world.contracts[contractId as Contract['id']])
    .filter((contract): contract is Contract => contract !== undefined)
    .filter((contract) => hasExpired(contract, now));

  if (expired.length === 0) {
    return world;
  }

  const clubs = { ...world.clubs };
  const players = { ...world.players };
  const staff = { ...world.staff };
  const contracts = { ...world.contracts };

  for (const contract of expired) {
    delete contracts[contract.id];
    const club = clubs[contract.clubId];
    const subject = contract.subject;

    if (subject.subjectType === 'player') {
      const player: Player | undefined = players[subject.playerId];
      if (player) {
        players[subject.playerId] = { ...player, clubId: null };
      }
      if (club) {
        clubs[club.id] = {
          ...club,
          squadPlayerIds: club.squadPlayerIds.filter((id) => id !== subject.playerId),
        };
      }
    } else {
      const member = staff[subject.staffId];
      if (member) {
        staff[subject.staffId] = { ...member, clubId: null };
      }
      if (club) {
        clubs[club.id] = {
          ...club,
          staffIds: club.staffIds.filter((id) => id !== subject.staffId),
        };
      }
    }
  }

  return { ...world, clubs, players, staff, contracts };
}
