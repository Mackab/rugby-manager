import { createRng, type Rng } from './mulberry32';

export { createRng, type Rng };

/** Random integer in [min, max], inclusive of both ends. */
export function randomInt(rng: Rng, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

/** True with the given probability (0-1). */
export function randomChance(rng: Rng, probability: number): boolean {
  return rng() < probability;
}

/**
 * Picks one element with probability proportional to its weight. Items with
 * zero or negative weight are never chosen; if every weight is zero the pick
 * falls back to uniform.
 */
export function pickWeighted<T>(rng: Rng, items: readonly T[], weightOf: (item: T) => number): T {
  if (items.length === 0) {
    throw new Error('pickWeighted: items must be non-empty');
  }

  const weights = items.map((item) => Math.max(0, weightOf(item)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) {
    return pickRandom(rng, items);
  }

  let remaining = rng() * total;
  for (let index = 0; index < items.length; index++) {
    remaining -= weights[index] as number;
    if (remaining < 0) {
      return items[index] as T;
    }
  }
  // Only reachable through floating-point drift at the very end of the range.
  return items[items.length - 1] as T;
}

/** Picks one element from a non-empty array. */
export function pickRandom<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) {
    throw new Error('pickRandom: items must be non-empty');
  }
  const index = randomInt(rng, 0, items.length - 1);
  // Guaranteed in-bounds by randomInt's range - noUncheckedIndexedAccess
  // still types this as possibly undefined, hence the assertion.
  return items[index] as T;
}
