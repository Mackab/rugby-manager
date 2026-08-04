// Seeded PRNG (mulberry32). All engine randomness must go through an Rng
// created here rather than Math.random, so that the same seed + same
// inputs always produce the same season (code style guide §5).
//
// An Rng is callable (rng() returns the next float) and also exposes its
// internal state, because the save file stores that state: reloading a
// save and calling createRng(savedState) resumes the exact same sequence
// rather than restarting it from the original seed.
export interface Rng {
  (): number;
  /** Current internal state, suitable for persisting in a save file. */
  getState(): number;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const rng = next as Rng;
  rng.getState = () => state >>> 0;
  return rng;
}
