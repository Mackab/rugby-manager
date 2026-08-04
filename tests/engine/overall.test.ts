import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { POSITION_ATTRIBUTE_WEIGHTS } from '../../src/engine/config';
import {
  assertWeightsNormalised,
  calculateOverall,
  isForwardPosition,
  unitForPosition,
} from '../../src/engine/people';
import type { PlayerAttributes, Position } from '../../src/engine/types';

const world = loadWorld();
const players = Object.values(world.players).filter((p) => p !== undefined);

function forwardAttributes(value: number): PlayerAttributes {
  return {
    unit: 'forward',
    stamina: value,
    speed: value,
    strength: value,
    intelligence: value,
    defence: value,
    tackling: value,
    scrummaging: value,
    lineout: value,
    carrying: value,
    breakdown: value,
  };
}

function backAttributes(value: number): PlayerAttributes {
  return {
    unit: 'back',
    stamina: value,
    speed: value,
    strength: value,
    intelligence: value,
    defence: value,
    tackling: value,
    passing: value,
    kicking: value,
    ballHandling: value,
  };
}

describe('position attribute weights', () => {
  it('sum to 1 for every position', () => {
    // Overall is only comparable across positions if each table is normalised,
    // so this is checked rather than trusted.
    expect(() => assertWeightsNormalised()).not.toThrow();
  });

  it('covers all ten positions', () => {
    expect(Object.keys(POSITION_ATTRIBUTE_WEIGHTS).sort()).toEqual(
      ['C', 'FB', 'FH', 'FL', 'HK', 'LO', 'N8', 'PR', 'SH', 'W'].sort(),
    );
  });

  it('only weights attributes the position actually has', () => {
    for (const [position, weights] of Object.entries(POSITION_ATTRIBUTE_WEIGHTS)) {
      const unit = unitForPosition(position as Position);
      const available = new Set(
        Object.keys(unit === 'forward' ? forwardAttributes(0) : backAttributes(0)),
      );
      for (const [attribute, weight] of Object.entries(weights)) {
        if (weight > 0) {
          expect(available.has(attribute), `${position} weights ${attribute}`).toBe(true);
        }
      }
    }
  });
});

describe('calculateOverall', () => {
  it('returns the flat attribute value when everything is equal', () => {
    // Normalised weights mean a player who is 70 at everything rates 70,
    // whatever he plays.
    for (const position of Object.keys(POSITION_ATTRIBUTE_WEIGHTS) as Position[]) {
      const attributes = isForwardPosition(position)
        ? forwardAttributes(70)
        : backAttributes(70);
      expect(calculateOverall({ position, attributes })).toBe(70);
    }
  });

  it('stays within 0-99', () => {
    for (const position of Object.keys(POSITION_ATTRIBUTE_WEIGHTS) as Position[]) {
      const attributes = isForwardPosition(position) ? forwardAttributes(99) : backAttributes(99);
      const floor = isForwardPosition(position) ? forwardAttributes(0) : backAttributes(0);
      expect(calculateOverall({ position, attributes })).toBeLessThanOrEqual(99);
      expect(calculateOverall({ position, attributes: floor })).toBeGreaterThanOrEqual(0);
    }
  });

  it('weights by position: scrummaging makes a prop, not a wing', () => {
    const strongScrum = { ...forwardAttributes(60), scrummaging: 99 };
    const prop = calculateOverall({ position: 'PR', attributes: strongScrum });
    const flanker = calculateOverall({ position: 'FL', attributes: strongScrum });

    // PR weights scrummaging at 0.30; FL not at all.
    expect(prop).toBeGreaterThan(flanker);
  });

  it('weights by position: pace makes a wing, not a hooker', () => {
    const quick = { ...backAttributes(60), speed: 99 };
    const wing = calculateOverall({ position: 'W', attributes: quick });
    const scrumHalf = calculateOverall({ position: 'SH', attributes: quick });

    expect(wing).toBeGreaterThan(scrumHalf);
  });

  it('is derived, never stored - no player carries an overall field', () => {
    for (const player of players) {
      expect(player).not.toHaveProperty('overall');
      expect(player).not.toHaveProperty('currentAbility');
    }
  });

  it('rates every shipped player inside the scale', () => {
    for (const player of players) {
      const overall = calculateOverall(player!);
      expect(overall).toBeGreaterThan(0);
      expect(overall).toBeLessThanOrEqual(99);
    }
  });

  it('never rates a player above his potential ceiling by more than rounding', () => {
    // Generated data sets potential from the derived overall, so a mismatch
    // here means the config weights and the generator have drifted apart.
    for (const player of players) {
      expect(calculateOverall(player!)).toBeLessThanOrEqual(player!.potential);
    }
  });
});

describe('unit classification', () => {
  it('splits the pack from the backline', () => {
    expect(['PR', 'HK', 'LO', 'FL', 'N8'].every((p) => isForwardPosition(p as Position))).toBe(true);
    expect(['SH', 'FH', 'C', 'W', 'FB'].some((p) => isForwardPosition(p as Position))).toBe(false);
  });

  it('agrees with the attributes every shipped player carries', () => {
    for (const player of players) {
      expect(player!.attributes.unit).toBe(unitForPosition(player!.position));
    }
  });
});
