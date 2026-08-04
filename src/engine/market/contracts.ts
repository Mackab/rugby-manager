// Contracts: creating them for the shipped squads, and asking what state
// they're in.
//
// The world data ships squads without contracts, because a contract is a
// running-game fact rather than content. Without them there is no market at
// all - every player would read as a free agent - so a new game generates a
// starting set with staggered expiries, the way a real squad list looks.
import { randomInt, type Rng } from '../rng';
import type { Club, Contract, ContractId, GameDate, Player, WorldState } from '../types';
import { estimateWageDemand, seasonsRemaining } from './valuation';

/** Longest starting deal, in seasons. */
const MAX_INITIAL_CONTRACT_SEASONS = 4;

/**
 * A club pays roughly what a player asks, nudged by its own standing: a
 * wealthy, high-reputation club pays over the odds, a small one under.
 */
function wageForClub(player: Player, club: Club): number {
  const reputationFactor = 0.8 + (club.reputation / 20) * 0.4;
  return Math.round(estimateWageDemand(player) * reputationFactor);
}

/**
 * Builds a starting contract for every player at every club. Expiries are
 * staggered so a squad doesn't fall out of contract all at once, which would
 * make the first transfer window absurd.
 */
export function generateInitialContracts(
  world: WorldState,
  now: GameDate,
  rng: Rng,
): Record<ContractId, Contract> {
  const contracts: Record<ContractId, Contract> = {};

  for (const club of Object.values(world.clubs)) {
    if (!club) {
      continue;
    }
    for (const playerId of club.squadPlayerIds) {
      const player = world.players[playerId];
      if (!player) {
        continue;
      }

      const seasons = randomInt(rng, 1, MAX_INITIAL_CONTRACT_SEASONS);
      const id = `contract-${club.id}-${player.id}` as ContractId;
      contracts[id] = {
        id,
        playerId: player.id,
        clubId: club.id,
        wagePerWeek: wageForClub(player, club),
        startDate: { season: now.season, day: 1 },
        endDate: { season: now.season + seasons, day: 1 },
        releaseClause: null,
      };
    }
  }

  return contracts;
}

/** The contract a player is currently on, if any. */
export function findContractForPlayer(
  world: WorldState,
  playerId: Player['id'],
): Contract | undefined {
  for (const contract of Object.values(world.contracts)) {
    if (contract && contract.playerId === playerId) {
      return contract;
    }
  }
  return undefined;
}

/** True once a deal has a season or less to run - the point it becomes urgent. */
export function isExpiring(contract: Contract, now: GameDate): boolean {
  return seasonsRemaining(contract, now) <= 1;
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

/** What a club would have to offer to keep a player, per week. */
export function renewalAskingWage(player: Player, club: Club): number {
  // Players ask for a rise to re-sign; that is what makes renewals cost money.
  const RENEWAL_UPLIFT = 1.1;
  return Math.round(wageForClub(player, club) * RENEWAL_UPLIFT);
}

/** Total weekly wage bill for a club's contracted players. */
export function weeklyWageBill(club: Club, world: WorldState): number {
  let total = 0;
  for (const contract of Object.values(world.contracts)) {
    if (contract && contract.clubId === club.id) {
      total += contract.wagePerWeek;
    }
  }
  return total;
}

export { MAX_INITIAL_CONTRACT_SEASONS };
