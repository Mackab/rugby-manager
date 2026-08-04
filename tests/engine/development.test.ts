import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { DEVELOPMENT } from '../../src/engine/config';
import {
  abilityDelta,
  ageGrowthFactor,
  coachingQuality,
  developPlayer,
  type DevelopmentContext,
} from '../../src/engine/people';
import { createRng } from '../../src/engine/rng';
import type { ClubId, Player, PlayerAttributes } from '../../src/engine/types';

const world = loadWorld();
const leinster = world.clubs['leinster' as ClubId]!;

function playerAged(age: number, overrides: Partial<Player> = {}): Player {
  const base = world.players[leinster.squadPlayerIds[0]!]!;
  return { ...base, age, ...overrides };
}

const goodContext: DevelopmentContext = {
  facilities: 19,
  medicalFacilities: 18,
  coaching: 85,
  focus: 'balanced',
  minutesPlayed: DEVELOPMENT.playingTimeSaturationMinutes,
};

function totalAttributePoints(attributes: PlayerAttributes): number {
  return [attributes.physical, attributes.technical, attributes.mental]
    .flatMap((group) => Object.values(group))
    .reduce((total, value) => total + value, 0);
}

describe('ageGrowthFactor', () => {
  it('is positive before the peak, zero inside it, negative after', () => {
    expect(ageGrowthFactor(20)).toBeGreaterThan(0);
    expect(ageGrowthFactor(DEVELOPMENT.peakAgeStart)).toBe(0);
    expect(ageGrowthFactor(DEVELOPMENT.peakAgeEnd)).toBe(0);
    expect(ageGrowthFactor(DEVELOPMENT.peakAgeEnd + 1)).toBeLessThan(0);
  });

  it('rewards youth: a 19-year-old grows faster than a 24-year-old', () => {
    expect(ageGrowthFactor(19)).toBeGreaterThan(ageGrowthFactor(24));
  });

  it('deepens decline with age', () => {
    expect(ageGrowthFactor(36)).toBeLessThan(ageGrowthFactor(32));
  });
});

describe('abilityDelta', () => {
  it('never takes a player past his potential', () => {
    const nearlyThere = playerAged(20, { currentAbility: 149, potentialAbility: 150 });
    for (let seed = 0; seed < 100; seed++) {
      const delta = abilityDelta(nearlyThere, goodContext, createRng(seed));
      expect(nearlyThere.currentAbility + delta).toBeLessThanOrEqual(150);
    }
  });

  it('grows a young player with room to improve', () => {
    const prospect = playerAged(20, { currentAbility: 110, potentialAbility: 180 });
    const deltas = Array.from({ length: 50 }, (_, seed) =>
      abilityDelta(prospect, goodContext, createRng(seed)),
    );
    expect(Math.max(...deltas)).toBeGreaterThan(0);
    expect(Math.min(...deltas)).toBeGreaterThanOrEqual(0);
  });

  it('declines a veteran', () => {
    const veteran = playerAged(35, { currentAbility: 150, potentialAbility: 150 });
    const deltas = Array.from({ length: 50 }, (_, seed) =>
      abilityDelta(veteran, goodContext, createRng(seed)),
    );
    expect(Math.max(...deltas)).toBeLessThanOrEqual(0);
    expect(Math.min(...deltas)).toBeLessThan(0);
  });

  it('leaves a peak-age player flat', () => {
    const peak = playerAged(28, { currentAbility: 160, potentialAbility: 190 });
    for (let seed = 0; seed < 20; seed++) {
      expect(abilityDelta(peak, goodContext, createRng(seed))).toBe(0);
    }
  });

  it('rewards playing time, facilities, and coaching', () => {
    const prospect = playerAged(20, { currentAbility: 110, potentialAbility: 180 });
    const meanDelta = (context: DevelopmentContext) =>
      Array.from({ length: 200 }, (_, seed) => abilityDelta(prospect, context, createRng(seed))).reduce(
        (a, b) => a + b,
        0,
      ) / 200;

    const benched = meanDelta({ ...goodContext, minutesPlayed: 0 });
    const poorClub = meanDelta({ ...goodContext, facilities: 1, coaching: 5 });

    expect(meanDelta(goodContext)).toBeGreaterThan(benched);
    expect(meanDelta(goodContext)).toBeGreaterThan(poorClub);
  });

  it('softens decline at a club with good medical facilities', () => {
    const veteran = playerAged(34, { currentAbility: 150, potentialAbility: 150 });
    const meanDelta = (medicalFacilities: number) =>
      Array.from({ length: 200 }, (_, seed) =>
        abilityDelta(veteran, { ...goodContext, medicalFacilities }, createRng(seed)),
      ).reduce((a, b) => a + b, 0) / 200;

    expect(meanDelta(20)).toBeGreaterThan(meanDelta(1));
  });

  it('does not let the training gym stand in for the medical department', () => {
    // Decline is a medical matter; a great gym must not prolong a career.
    const veteran = playerAged(34, { currentAbility: 150, potentialAbility: 150 });
    const meanDelta = (facilities: number) =>
      Array.from({ length: 200 }, (_, seed) =>
        abilityDelta(veteran, { ...goodContext, facilities }, createRng(seed)),
      ).reduce((a, b) => a + b, 0) / 200;

    expect(meanDelta(20)).toBeCloseTo(meanDelta(1), 6);
  });
});

describe('developPlayer', () => {
  it('is deterministic and does not mutate its input', () => {
    const prospect = playerAged(20, { currentAbility: 110, potentialAbility: 180 });
    const before = structuredClone(prospect);

    const first = developPlayer(prospect, goodContext, createRng(5));
    const second = developPlayer(prospect, goodContext, createRng(5));

    expect(first).toEqual(second);
    expect(prospect).toEqual(before);
  });

  it('moves attributes upward as a young player improves', () => {
    const prospect = playerAged(19, { currentAbility: 100, potentialAbility: 190 });
    let developed = prospect;
    for (let cycle = 0; cycle < 8; cycle++) {
      developed = developPlayer(developed, goodContext, createRng(cycle));
    }

    expect(developed.currentAbility).toBeGreaterThan(prospect.currentAbility);
    expect(totalAttributePoints(developed.attributes)).toBeGreaterThan(
      totalAttributePoints(prospect.attributes),
    );
  });

  it('moves attributes downward as a veteran declines', () => {
    const veteran = playerAged(35, { currentAbility: 160, potentialAbility: 160 });
    let developed = veteran;
    for (let cycle = 0; cycle < 8; cycle++) {
      developed = developPlayer(developed, goodContext, createRng(cycle));
    }

    expect(developed.currentAbility).toBeLessThan(veteran.currentAbility);
    expect(totalAttributePoints(developed.attributes)).toBeLessThan(
      totalAttributePoints(veteran.attributes),
    );
  });

  it('steers growth into the group the training focus names', () => {
    const prospect = playerAged(19, { currentAbility: 100, potentialAbility: 195 });

    const grow = (focus: DevelopmentContext['focus']) => {
      let developed = prospect;
      for (let cycle = 0; cycle < 12; cycle++) {
        developed = developPlayer(developed, { ...goodContext, focus }, createRng(cycle));
      }
      const gained = (group: keyof PlayerAttributes) =>
        Object.values(developed.attributes[group]).reduce((a, b) => a + b, 0) -
        Object.values(prospect.attributes[group]).reduce((a, b) => a + b, 0);
      return { physical: gained('physical'), mental: gained('mental') };
    };

    expect(grow('physical').physical).toBeGreaterThan(grow('mental').physical);
    expect(grow('mental').mental).toBeGreaterThan(grow('physical').mental);
  });

  it('keeps every attribute inside the 1-20 scale', () => {
    let developed = playerAged(19, { currentAbility: 100, potentialAbility: 200 });
    for (let cycle = 0; cycle < 40; cycle++) {
      developed = developPlayer(developed, goodContext, createRng(cycle));
    }

    for (const group of Object.values(developed.attributes)) {
      for (const value of Object.values(group)) {
        expect(value).toBeGreaterThanOrEqual(1);
        expect(value).toBeLessThanOrEqual(20);
        expect(Number.isInteger(value)).toBe(true);
      }
    }
  });

  it('leaves a maxed-out player alone rather than looping forever', () => {
    const maxed = playerAged(20, { currentAbility: 200, potentialAbility: 200 });
    expect(developPlayer(maxed, goodContext, createRng(1)).currentAbility).toBe(200);
  });
});

describe('coachingQuality', () => {
  it('rates a real club on a 0-100 scale', () => {
    const quality = coachingQuality(leinster, world);
    expect(quality).toBeGreaterThan(0);
    expect(quality).toBeLessThanOrEqual(100);
  });

  it('ignores scouts and physios', () => {
    const coachesOnly = leinster.staffIds.filter(
      (id) => world.staff[id]!.role === 'coach',
    );
    expect(coachingQuality({ ...leinster, staffIds: coachesOnly }, world)).toBeCloseTo(
      coachingQuality(leinster, world),
      6,
    );
  });

  it('returns 0 for a club with no coaches', () => {
    expect(coachingQuality({ ...leinster, staffIds: [] }, world)).toBe(0);
  });
});
