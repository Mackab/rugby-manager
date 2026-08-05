// Contracts: creating them for the shipped squads, and asking what state
// they're in.
//
// The world data ships squads and staff without contracts, because a contract
// is a running-game fact rather than content. Without them there is no
// recruitment at all - everyone would read as a free agent - so a new career
// generates a starting set with staggered expiries, the way a real squad list
// looks.
//
// Contracts cover players and staff alike: all four staff categories are
// hireable and firable on contracts (design brief v2).
import { MARKET } from '../config';
import { randomInt, type Rng } from '../rng';
import { daysBetweenGameDates, type SeasonsById } from '../season/calendar';
import type {
  Club,
  Contract,
  ContractId,
  ContractSubject,
  GameDate,
  Player,
  PlayerId,
  StaffId,
  WorldState,
} from '../types';
import { wageForClub } from './valuation';

/** Longest starting deal, in seasons. */
export const MAX_INITIAL_CONTRACT_SEASONS = 4;

/** A stable key for a subject, used to look contracts up and spot duplicates. */
export function subjectKey(subject: ContractSubject): string {
  return subject.subjectType === 'player'
    ? `player:${subject.playerId}`
    : `staff:${subject.staffId}`;
}

/**
 * Builds a starting contract for every player and staff member at every club.
 * Expiries are staggered so a squad doesn't fall out of contract all at once,
 * which would make the first negotiation window absurd.
 */
export function generateInitialContracts(
  world: WorldState,
  now: GameDate,
  rng: Rng,
): Record<ContractId, Contract> {
  const contracts: Record<ContractId, Contract> = {};

  const add = (club: Club, subject: ContractSubject, wagePerWeek: number, idPart: string) => {
    const seasons = randomInt(rng, 1, MAX_INITIAL_CONTRACT_SEASONS);
    const id = `contract-${club.id}-${idPart}` as ContractId;
    contracts[id] = {
      id,
      subject,
      clubId: club.id,
      wagePerWeek,
      startDate: { season: now.season, day: 1 },
      endDate: { season: now.season + seasons, day: 1 },
    };
  };

  for (const club of Object.values(world.clubs)) {
    if (!club) {
      continue;
    }

    for (const playerId of club.squadPlayerIds) {
      const player = world.players[playerId];
      if (!player) {
        continue;
      }
      add(
        club,
        { subjectType: 'player', playerId: player.id },
        wageForClub(player, club),
        player.id,
      );
    }

    for (const staffId of club.staffIds) {
      const member = world.staff[staffId];
      if (!member) {
        continue;
      }
      // Staff wages are modest next to playing squads and don't scale with a
      // derived rating, so they're a flat band rather than a curve.
      add(
        club,
        { subjectType: 'staff', staffId: member.id },
        randomInt(rng, 1_200, 3_500),
        member.id,
      );
    }
  }

  return contracts;
}

/** The contract a subject is currently on, if any. */
export function findContract(world: WorldState, subject: ContractSubject): Contract | undefined {
  const key = subjectKey(subject);
  for (const contract of Object.values(world.contracts)) {
    if (contract && subjectKey(contract.subject) === key) {
      return contract;
    }
  }
  return undefined;
}

/**
 * Every player's contract, keyed by player.
 *
 * `findContractForPlayer` scans the whole collection, which is fine once and
 * ruinous in a loop. Recruitment asks "what would he sign for?" of hundreds of
 * players a day, and each answer needs his current deal - so the hot paths
 * build this once and look up instead. Optional everywhere it is accepted, so
 * a caller with one question to ask does not have to care.
 */
export type ContractIndex = Map<PlayerId, Contract>;

export function indexContractsByPlayer(world: WorldState): ContractIndex {
  const index: ContractIndex = new Map();
  for (const contract of Object.values(world.contracts)) {
    if (contract?.subject.subjectType === 'player') {
      index.set(contract.subject.playerId, contract);
    }
  }
  return index;
}

export function findContractForPlayer(world: WorldState, playerId: PlayerId): Contract | undefined {
  return findContract(world, { subjectType: 'player', playerId });
}

export function findContractForStaff(world: WorldState, staffId: StaffId): Contract | undefined {
  return findContract(world, { subjectType: 'staff', staffId });
}

/** Days until a deal runs out. Negative once it already has. */
export function daysUntilExpiry(contract: Contract, now: GameDate, seasons: SeasonsById): number {
  return daysBetweenGameDates(seasons, now, contract.endDate);
}

/**
 * True once a deal is inside its final months. This is the point a player
 * becomes recruitable, since pre-contract agreements are signed in advance.
 *
 * Measured in days rather than whole seasons: "approaching expiry" is a
 * question about months, and a season-granular answer would make a player with
 * ten months left and one with ten days left equally approachable.
 */
export function isExpiring(contract: Contract, now: GameDate, seasons: SeasonsById): boolean {
  return daysUntilExpiry(contract, now, seasons) <= MARKET.approachWindowDays;
}

/** True when the deal has run out entirely and the player is free to leave. */
export function hasExpired(contract: Contract, now: GameDate): boolean {
  return (
    contract.endDate.season < now.season ||
    (contract.endDate.season === now.season && contract.endDate.day <= now.day)
  );
}

/**
 * Extends a deal on new terms. Returns a new contract - world state is
 * treated as immutable (code style guide §4).
 */
export function renewContract(
  contract: Contract,
  seasons: number,
  wagePerWeek: number,
  now: GameDate,
): Contract {
  if (seasons < 1) {
    throw new Error('renewContract: a renewal must run at least one season');
  }
  return {
    ...contract,
    wagePerWeek,
    startDate: { season: now.season, day: now.day },
    endDate: { season: now.season + seasons, day: 1 },
  };
}

/** Total weekly wage bill for a club - players and staff together. */
export function weeklyWageBill(club: Club, world: WorldState): number {
  let total = 0;
  for (const contract of Object.values(world.contracts)) {
    if (contract && contract.clubId === club.id) {
      total += contract.wagePerWeek;
    }
  }
  return total;
}

/**
 * Everything a club's wage budget is already spoken for: signed contracts plus
 * the wages it would owe if every offer still live were accepted.
 *
 * Counting live offers is what stops a club opening ten negotiations it could
 * only honour if nine of them failed. A renewal only commits the *rise*, since
 * the deal it replaces is already in the bill.
 */
export function committedWagesPerWeek(club: Club, world: WorldState): number {
  let total = weeklyWageBill(club, world);

  for (const offer of Object.values(world.negotiationOffers)) {
    if (!offer || offer.clubId !== club.id) {
      continue;
    }
    // Only offers that could still turn into wages. Rejected, expired and
    // withdrawn ones never will; signed ones are already in the wage bill.
    if (offer.status !== 'pending' && offer.status !== 'accepted') {
      continue;
    }
    const existing = findContract(world, offer.subject);
    const alreadyCounted = existing && existing.clubId === club.id ? existing.wagePerWeek : 0;
    total += Math.max(0, offer.wagePerWeek - alreadyCounted);
  }

  return total;
}

/**
 * Weekly wage headroom left at a club. The only constraint on recruitment is
 * club finances - there is no salary cap and no squad size limit (design brief
 * v2) - so this is the one thing that ever says no.
 */
export function wageHeadroom(club: Club, world: WorldState): number {
  return club.finances.wageBudgetPerWeek - committedWagesPerWeek(club, world);
}

/** Players at a club whose deals are running down. */
export function expiringPlayers(club: Club, world: WorldState, now: GameDate): Player[] {
  return club.squadPlayerIds
    .map((id) => world.players[id])
    .filter((player): player is Player => {
      if (!player) {
        return false;
      }
      const contract = findContractForPlayer(world, player.id);
      return contract !== undefined && isExpiring(contract, now, world.seasons);
    });
}
