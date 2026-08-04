// Seeded PRNG (mulberry32). All engine randomness must go through an Rng
// created here rather than Math.random, so that the same seed + same
// inputs always produce the same season (code style guide §5). The save
// file stores the returned state so a resumed save continues the exact
// same sequence.
export type Rng = () => number;

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return function next(): number {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
