// What a player is worth, and what he expects to be paid.
//
// Models the two numbers every negotiation in the game argues over. Value
// rises steeply with ability - the gap between a good player and an elite one
// is far wider than their ratings suggest - and is shaped by age, by how much
// potential is still unrealised, and by how long the current deal has left. A
// player in the last year of his contract is cheap because the buyer could
// simply wait for him.
import { MARKET } from '../config';
import type { Contract, GameDate, Player } from '../types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Whole seasons left on a deal, floored at zero. */
export function seasonsRemaining(contract: Contract | undefined, now: GameDate): number {
  if (!contract) {
    // No contract at all: the player is free, which is the same leverage as
    // an expired one.
    return 0;
  }
  return Math.max(0, contract.endDate.season - now.season);
}

/**
 * Value multiplier from age. Peaks at `peakValueAge`; young players are
 * discounted for being unproven, veterans for having less career left.
 */
export function ageValueMultiplier(age: number): number {
  if (age <= MARKET.peakValueAge) {
    // Ramp up through the early twenties rather than starting at full price.
    const yearsShort = MARKET.peakValueAge - age;
    return clamp(1 - yearsShort * 0.04, 0.5, 1);
  }
  const yearsPast = age - MARKET.peakValueAge;
  return clamp(1 - yearsPast * MARKET.declinePerYearPastPeakValueAge, MARKET.minAgeMultiplier, 1);
}

/** Unrealised potential is worth paying for, but only in someone young. */
export function potentialPremium(player: Player): number {
  const headroom = Math.max(0, player.potentialAbility - player.currentAbility);
  const headroomShare = headroom / Math.max(1, player.potentialAbility);
  // A 30-year-old's theoretical ceiling is worth nothing; he won't reach it.
  const youth = clamp((MARKET.peakValueAge + 4 - player.age) / 10, 0, 1);
  return 1 + headroomShare * youth * MARKET.maxPotentialPremium;
}

/** Contract leverage: a deal running down cheapens the player. */
export function contractValueMultiplier(seasonsLeft: number): number {
  const saturation = MARKET.contractLengthSaturationSeasons;
  const progress = clamp(seasonsLeft / saturation, 0, 1);
  return MARKET.expiringContractMultiplier + (1 - MARKET.expiringContractMultiplier) * progress;
}

/**
 * Market value in whole currency units. `contract` is optional - a player
 * with no deal on file is treated as out of contract, and priced accordingly.
 */
export function estimateMarketValue(
  player: Player,
  now: GameDate,
  contract?: Contract,
): number {
  const abilityFactor = Math.pow(player.currentAbility / 100, MARKET.valueAbilityExponent);
  const value =
    MARKET.baseValueAtHundredAbility *
    abilityFactor *
    ageValueMultiplier(player.age) *
    potentialPremium(player) *
    contractValueMultiplier(seasonsRemaining(contract, now));

  return Math.max(0, Math.round(value));
}

/**
 * The weekly wage a player expects. Driven by ability rather than value:
 * an ageing international still commands a salary long after his transfer
 * value has gone.
 */
export function estimateWageDemand(player: Player): number {
  const abilityFactor = Math.pow(player.currentAbility / 100, MARKET.valueWageExponent);
  return Math.max(0, Math.round(MARKET.baseWageAtHundredAbility * abilityFactor));
}
