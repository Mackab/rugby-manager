import { describe, expect, it } from 'vitest';
import { createRng, pickRandom, randomChance, randomInt } from '../../src/engine/rng';

describe('createRng', () => {
  it('produces an identical sequence for the same seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it('produces a divergent sequence for a different seed', () => {
    const a = createRng(1);
    const b = createRng(2);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    expect(seqA).not.toEqual(seqB);
  });

  it('stays within [0, 1)', () => {
    const rng = createRng(7);
    for (let i = 0; i < 1000; i++) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('is roughly uniform over many draws', () => {
    const rng = createRng(123);
    const buckets = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) {
      buckets[Math.floor(rng() * 4)]! += 1;
    }
    for (const count of buckets) {
      expect(count).toBeGreaterThan(700);
      expect(count).toBeLessThan(1300);
    }
  });
});

describe('rng state', () => {
  it('resumes the same sequence when recreated from a saved state', () => {
    const original = createRng(2024);
    for (let i = 0; i < 10; i++) {
      original();
    }

    const saved = original.getState();
    const expected = Array.from({ length: 10 }, () => original());
    const resumed = createRng(saved);
    const actual = Array.from({ length: 10 }, () => resumed());

    expect(actual).toEqual(expected);
  });

  it('advances its state as numbers are drawn', () => {
    const rng = createRng(2024);
    const before = rng.getState();
    rng();
    expect(rng.getState()).not.toBe(before);
  });

  it('reports a state that survives a JSON round-trip', () => {
    const rng = createRng(2024);
    rng();
    const state = rng.getState();
    expect(Number.isInteger(state)).toBe(true);
    expect(JSON.parse(JSON.stringify({ state })).state).toBe(state);
  });
});

describe('randomInt', () => {
  it('stays within the inclusive range', () => {
    const rng = createRng(5);
    for (let i = 0; i < 500; i++) {
      const value = randomInt(rng, 3, 7);
      expect(value).toBeGreaterThanOrEqual(3);
      expect(value).toBeLessThanOrEqual(7);
    }
  });
});

describe('randomChance', () => {
  it('always returns true at probability 1 and false at probability 0', () => {
    const rng = createRng(9);
    expect(randomChance(rng, 1)).toBe(true);
    expect(randomChance(rng, 0)).toBe(false);
  });
});

describe('pickRandom', () => {
  it('only returns items from the input array', () => {
    const rng = createRng(11);
    const items = ['a', 'b', 'c'] as const;
    for (let i = 0; i < 50; i++) {
      expect(items).toContain(pickRandom(rng, items));
    }
  });

  it('throws on an empty array', () => {
    const rng = createRng(11);
    expect(() => pickRandom(rng, [])).toThrow();
  });
});
