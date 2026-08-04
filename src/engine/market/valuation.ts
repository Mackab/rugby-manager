// What a player expects to be paid.
//
// There are no transfer fees and no mid-contract transfers (design brief v2):
// rugby's actual model is that players become available when their contracts
// expire. A player's cost to a club is therefore his wage and nothing else,
// which is why there is no market *value* here at all - only a wage demand.
//
// Demands scale with the derived overall rating, so a player who improves
// becomes more expensive to keep without anything else having to update.
import { MARKET } from '../config';
import { calculateOverall } from '../people/overall';
import type { Club, Contract, GameDate, Player } from '../types';

/** Whole seasons left on a deal, floored at zero. */
export function seasonsRemaining(contract: Contract | undefined, now: GameDate): number {
  if (!contract) {
    // No contract at all: the player is free, which is the same standing as
    // one that has run out.
    return 0;
  }
  return Math.max(0, contract.endDate.season - now.season);
}

/**
 * The weekly wage a player expects, driven by his derived overall rating.
 *
 * The curve is steep on purpose: a real squad is a pyramid, a handful of
 * internationals on serious money above a long tail on a fraction of it. A
 * shallower curve pays everyone like a star.
 */
export function estimateWageDemand(player: Player): number {
  const overall = calculateOverall(player);
  const factor = Math.pow(Math.max(1, overall) / 50, MARKET.wageOverallExponent);
  return Math.max(0, Math.round(MARKET.baseWageAtFiftyOverall * factor));
}

/**
 * What a club would have to offer this player. Its standing moves the number:
 * a big club pays over the odds, a small one under.
 */
export function wageForClub(player: Player, club: Club): number {
  const reputationFactor = 0.8 + (club.reputation / 99) * 0.4;
  return Math.round(estimateWageDemand(player) * reputationFactor);
}

/** What a club would have to offer to keep a player it already has. */
export function renewalAskingWage(player: Player, club: Club): number {
  // Players ask for a rise to re-sign; that is what makes renewals cost money.
  return Math.round(wageForClub(player, club) * MARKET.renewalUplift);
}
