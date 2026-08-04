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
