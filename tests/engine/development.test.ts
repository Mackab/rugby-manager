import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { DEVELOPMENT } from '../../src/engine/config';
import {
  abilityDelta,
  ageGrowthFactor,
  calculateOverall,
  coachingQuality,
  developPlayer,
  developmentContextForClub,
  fitnessTrainingQuality,
  medicalQuality,
  scoutingQuality,
  type DevelopmentContext,
} from '../../src/engine/people';
import { createRng } from '../../src/engine/rng';
import type { ClubId, Player, PlayerAttributes } from '../../src/engine/types';

const world = loadWorld();
const leinster = world.clubs['leinster' as ClubId]!;

/** A forward from the shipped data, so attributes are a real forward union. */
const basePlayer = Object.values(world.players).find(
  (p) => p!.attributes.unit === 'forward',
) as Player;

function playerAged(age: number, overrides: Partial<Player> = {}): Player {
  return { ...basePlayer, age, ...overrides };
}

const goodContext: DevelopmentContext = {
  facilities: 95,
  medicalFacilities: 90,
  coaching: 85,
  fitnessTraining: 85,
  focus: 'balanced',
  forwardDrill: 'scrummaging',
  backDrill: 'passing',
  minutesPlayed: DEVELOPMENT.playingTimeSaturationMinutes,
  // A whole season, so these tests measure one full development cycle. The
  // season loop runs slices of this - see the cycleFraction tests below.
  cycleFraction: 1,
};

function totalAttributePoints(attributes: PlayerAttributes): number {
  return Object.entries(attributes)
    .filter(([key]) => key !== 'unit')
    .reduce((total, [, value]) => total + (value as number), 0);
}

describe('ageGrowthFactor', () => {
  it('is positive before the peak, zero inside it, negative after', () => {
    expect(ageGrowthFactor(20)).toBeGreaterThan(0);
    expect(ageGrowthFactor(DEVELOPMENT.peakAgeStart)).toBe(0);
    expect(ageGrowthFactor(DEVELOPMENT.peakAgeEnd)).toBe(0);
    expect(ageGrowthFactor(DEVELOPMENT.peakAgeEnd + 1)).toBeLessThan(0);
  });

  it('rewards youth and deepens decline with age', () => {
    expect(ageGrowthFactor(19)).toBeGreaterThan(ageGrowthFactor(24));
    expect(ageGrowthFactor(36)).toBeLessThan(ageGrowthFactor(32));
  });
});

describe('abilityDelta', () => {
  it('never takes a player past his potential', () => {
    const nearlyThere = playerAged(20, { potential: calculateOverall(basePlayer) + 1 });
    for (let seed = 0; seed < 100; seed++) {
      const delta = abilityDelta(nearlyThere, goodContext, createRng(seed));
      expect(calculateOverall(nearlyThere) + delta).toBeLessThanOrEqual(nearlyThere.potential);
    }
  });

  it('grows a young player with room to improve', () => {
    const prospect = playerAged(20, { potential: 95 });
    const deltas = Array.from({ length: 50 }, (_, seed) =>
      abilityDelta(prospect, goodContext, createRng(seed)),
    );
    expect(Math.max(...deltas)).toBeGreaterThan(0);
    expect(Math.min(...deltas)).toBeGreaterThanOrEqual(0);
  });

  it('declines a veteran', () => {
    const veteran = playerAged(35, { potential: calculateOverall(basePlayer) });
    const deltas = Array.from({ length: 50 }, (_, seed) =>
      abilityDelta(veteran, goodContext, createRng(seed)),
    );
    expect(Math.max(...deltas)).toBeLessThanOrEqual(0);
    expect(Math.min(...deltas)).toBeLessThan(0);
  });

  it('leaves a peak-age player flat', () => {
    const peak = playerAged(28, { potential: 99 });
    for (let seed = 0; seed < 20; seed++) {
      expect(abilityDelta(peak, goodContext, createRng(seed))).toBe(0);
    }
  });

  it('rewards playing time, facilities and coaching', () => {
    const prospect = playerAged(20, { potential: 95 });
    const meanDelta = (context: DevelopmentContext) =>
      Array.from({ length: 200 }, (_, seed) =>
        abilityDelta(prospect, context, createRng(seed)),
      ).reduce((a, b) => a + b, 0) / 200;

    expect(meanDelta(goodContext)).toBeGreaterThan(
      meanDelta({ ...goodContext, minutesPlayed: 0 }),
    );
    expect(meanDelta(goodContext)).toBeGreaterThan(
      meanDelta({ ...goodContext, facilities: 10, coaching: 10, fitnessTraining: 10 }),
    );
  });

  it('softens decline at a club with good medical facilities', () => {
    const veteran = playerAged(34, { potential: calculateOverall(basePlayer) });
    const meanDelta = (medicalFacilities: number) =>
      Array.from({ length: 200 }, (_, seed) =>
        abilityDelta(veteran, { ...goodContext, medicalFacilities }, createRng(seed)),
      ).reduce((a, b) => a + b, 0) / 200;

    expect(meanDelta(99)).toBeGreaterThan(meanDelta(0));
  });

  it('does not let the training gym stand in for the medical department', () => {
    const veteran = playerAged(34, { potential: calculateOverall(basePlayer) });
    const meanDelta = (facilities: number) =>
      Array.from({ length: 200 }, (_, seed) =>
        abilityDelta(veteran, { ...goodContext, facilities }, createRng(seed)),
      ).reduce((a, b) => a + b, 0) / 200;

    expect(meanDelta(99)).toBeCloseTo(meanDelta(0), 6);
  });
});

describe('developPlayer', () => {
  it('is deterministic and does not mutate its input', () => {
    const prospect = playerAged(20, { potential: 95 });
    const before = structuredClone(prospect);

    expect(developPlayer(prospect, goodContext, createRng(5))).toEqual(
      developPlayer(prospect, goodContext, createRng(5)),
    );
    expect(prospect).toEqual(before);
  });

  it('raises the derived overall as a young player improves', () => {
    const prospect = playerAged(19, { potential: 95 });
    let developed = prospect;
    for (let cycle = 0; cycle < 8; cycle++) {
      developed = developPlayer(developed, goodContext, createRng(cycle));
    }

    expect(calculateOverall(developed)).toBeGreaterThan(calculateOverall(prospect));
    expect(totalAttributePoints(developed.attributes)).toBeGreaterThan(
      totalAttributePoints(prospect.attributes),
    );
  });

  it('lowers attributes as a veteran declines', () => {
    const veteran = playerAged(35, { potential: calculateOverall(basePlayer) });
    let developed = veteran;
    for (let cycle = 0; cycle < 8; cycle++) {
      developed = developPlayer(developed, goodContext, createRng(cycle));
    }

    expect(totalAttributePoints(developed.attributes)).toBeLessThan(
      totalAttributePoints(veteran.attributes),
    );
  });

  it('steers growth into the drill the schedule names', () => {
    // Deliberately a mid-range forward rather than one from the data: a star
    // hooker's lineout is already at the 99 cap and cannot demonstrate growth.
    const prospect = playerAged(19, {
      potential: 99,
      attributes: {
        unit: 'forward',
        stamina: 60,
        speed: 60,
        strength: 60,
        intelligence: 60,
        defence: 60,
        tackling: 60,
        scrummaging: 60,
        lineout: 60,
        carrying: 60,
        breakdown: 60,
      },
    });

    const gained = (forwardDrill: DevelopmentContext['forwardDrill'], attribute: string) => {
      let developed = prospect;
      for (let cycle = 0; cycle < 12; cycle++) {
        developed = developPlayer(developed, { ...goodContext, forwardDrill }, createRng(cycle));
      }
      const before = prospect.attributes as unknown as Record<string, number>;
      const after = developed.attributes as unknown as Record<string, number>;
      return (after[attribute] ?? 0) - (before[attribute] ?? 0);
    };

    expect(gained('scrummaging', 'scrummaging')).toBeGreaterThan(gained('lineout', 'scrummaging'));
    expect(gained('lineout', 'lineout')).toBeGreaterThan(gained('scrummaging', 'lineout'));
  });

  it('keeps every attribute inside the 0-99 scale', () => {
    let developed = playerAged(19, { potential: 99 });
    for (let cycle = 0; cycle < 40; cycle++) {
      developed = developPlayer(developed, goodContext, createRng(cycle));
    }

    for (const [key, value] of Object.entries(developed.attributes)) {
      if (key === 'unit') {
        continue;
      }
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(99);
      expect(Number.isInteger(value)).toBe(true);
    }
  });

  it('never changes a player from a forward into a back', () => {
    let developed = playerAged(19, { potential: 99 });
    for (let cycle = 0; cycle < 20; cycle++) {
      developed = developPlayer(developed, goodContext, createRng(cycle));
    }
    expect(developed.attributes.unit).toBe(basePlayer.attributes.unit);
  });

  it('leaves a maxed-out player alone rather than looping forever', () => {
    const maxed = playerAged(20, { potential: 0 });
    expect(developPlayer(maxed, goodContext, createRng(1))).toEqual(maxed);
  });
});

describe('staff quality', () => {
  it('rates each category on the 0-99 scale', () => {
    for (const quality of [
      coachingQuality(leinster, world),
      fitnessTrainingQuality(leinster, world),
      medicalQuality(leinster, world),
      scoutingQuality(leinster, world),
    ]) {
      expect(quality).toBeGreaterThan(0);
      expect(quality).toBeLessThanOrEqual(99);
    }
  });

  it('counts fitness trainers separately from coaches', () => {
    // The fourth staff category has its own job; folding it into coaching
    // would make hiring a trainer indistinguishable from hiring a coach.
    const noTrainers = {
      ...leinster,
      staffIds: leinster.staffIds.filter((id) => world.staff[id]!.role !== 'fitnessTrainer'),
    };

    expect(fitnessTrainingQuality(noTrainers, world)).toBe(0);
    expect(coachingQuality(noTrainers, world)).toBeCloseTo(coachingQuality(leinster, world), 6);
  });

  it('returns 0 for a club with no staff at all', () => {
    const bare = { ...leinster, staffIds: [] };
    expect(coachingQuality(bare, world)).toBe(0);
    expect(fitnessTrainingQuality(bare, world)).toBe(0);
    expect(medicalQuality(bare, world)).toBe(0);
    expect(scoutingQuality(bare, world)).toBe(0);
  });
});

describe('developmentContextForClub', () => {
  it('wires training facilities and medical facilities to their own slots', () => {
    const context = developmentContextForClub(leinster, world, {
      minutesPlayed: 900,
      cycleFraction: 1,
    });

    expect(context.facilities).toBe(leinster.facilities.training);
    expect(context.medicalFacilities).toBe(leinster.facilities.medical);
    expect(context.fitnessTraining).toBeGreaterThan(0);
  });

  it("takes the drills from the club's standing schedule, not the caller", () => {
    const club = {
      ...leinster,
      training: { focus: 'theory', forwardDrill: 'lineout', backDrill: 'kicking' },
    } as typeof leinster;

    const context = developmentContextForClub(club, world, {
      minutesPlayed: 900,
      cycleFraction: 1,
    });

    expect(context.focus).toBe('theory');
    expect(context.forwardDrill).toBe('lineout');
    expect(context.backDrill).toBe('kicking');
  });

  it('lets an override preview a schedule the club has not committed to', () => {
    const context = developmentContextForClub(
      leinster,
      world,
      { minutesPlayed: 900, cycleFraction: 1 },
      { focus: 'fitness' },
    );

    expect(context.focus).toBe('fitness');
    // Unspecified drills still come from the club.
    expect(context.forwardDrill).toBe(leinster.training.forwardDrill);
  });
});
