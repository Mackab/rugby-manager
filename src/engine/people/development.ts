// Player development over a training cycle.
//
// Models the shape of a real rugby career: players improve quickly in their
// early twenties, plateau through a peak band in their late twenties, and
// decline afterwards. How fast a young player closes on his ceiling depends on
// how far away it is, the quality of the club's facilities and coaching, and
// whether he is actually playing.
//
// Growth is spent as attribute points. The overall rating is derived from
// attributes rather than stored (design brief v2), so it follows automatically
// instead of being nudged alongside them and drifting.
//
// Pure: it takes a player and a context and returns a new player. Deciding
// *when* to run a cycle is the season loop's job.
import {
  BACK_DRILL_WEIGHTS,
  DEVELOPMENT,
  FORWARD_DRILL_WEIGHTS,
  TRAINING_FOCUS_WEIGHTS,
} from '../config';
import { pickWeighted, type Rng } from '../rng';
import type { Club, Player, PlayerAttributes, WorldState } from '../types';
import { coachingQuality, fitnessTrainingQuality } from './coaching';
import { calculateOverall } from './overall';

export type TrainingFocus = keyof typeof TRAINING_FOCUS_WEIGHTS;
export type ForwardDrill = keyof typeof FORWARD_DRILL_WEIGHTS;
export type BackDrill = keyof typeof BACK_DRILL_WEIGHTS;

export interface DevelopmentContext {
  /** Club training facilities, 0-99. Drives how fast a player improves. */
  facilities: number;
  /**
   * Club medical facilities, 0-99. Only slows decline - a good gym does not
   * keep a 34-year-old's body going, the medical department does.
   */
  medicalFacilities: number;
  /** Quality of the coaching staff, 0-99. */
  coaching: number;
  /** Quality of the fitness trainers, 0-99. Helps conditioning gains. */
  fitnessTraining: number;
  /** General drill both units run. */
  focus: TrainingFocus;
  /** Unit-specific drills - forwards and backs train separately. */
  forwardDrill: ForwardDrill;
  backDrill: BackDrill;
  /** Minutes played over the cycle; game time is what turns talent into ability. */
  minutesPlayed: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * How much of a growth cycle a player's age entitles him to.
 * Positive below the peak band, zero inside it, negative above it.
 */
export function ageGrowthFactor(age: number): number {
  if (age >= DEVELOPMENT.peakAgeStart && age <= DEVELOPMENT.peakAgeEnd) {
    return 0;
  }
  if (age > DEVELOPMENT.peakAgeEnd) {
    return -(age - DEVELOPMENT.peakAgeEnd);
  }
  // Youngest players improve fastest, tapering to nothing at the peak age.
  const yearsToPeak = DEVELOPMENT.peakAgeStart - age;
  return clamp(yearsToPeak / (DEVELOPMENT.peakAgeStart - 16), 0, 1);
}

/** 0-1 multiplier combining everything that makes growth faster or slower. */
function growthQuality(player: Player, context: DevelopmentContext): number {
  const { influence, playingTimeSaturationMinutes } = DEVELOPMENT;

  const overall = calculateOverall(player);
  const potentialGap = clamp(
    (player.potential - overall) / Math.max(1, player.potential),
    0,
    1,
  );
  const facilities = clamp(context.facilities / 99, 0, 1);
  // Coaches and fitness trainers both contribute to what a session is worth.
  const staff = clamp((context.coaching * 0.7 + context.fitnessTraining * 0.3) / 99, 0, 1);
  const playingTime = clamp(context.minutesPlayed / playingTimeSaturationMinutes, 0, 1);

  return (
    potentialGap * influence.potentialGap +
    facilities * influence.facilities +
    staff * influence.coaching +
    playingTime * influence.playingTime
  );
}

/** The overall-rating change for this cycle, before it becomes attributes. */
export function abilityDelta(player: Player, context: DevelopmentContext, rng: Rng): number {
  const ageFactor = ageGrowthFactor(player.age);
  // Jitter so two identical players don't develop in lockstep.
  const jitter = 1 + (rng() * 2 - 1) * DEVELOPMENT.variance;
  const overall = calculateOverall(player);

  if (ageFactor > 0) {
    const raw = DEVELOPMENT.maxGrowthPerCycle * ageFactor * growthQuality(player, context) * jitter;
    // Never past the ceiling.
    return clamp(raw, 0, Math.max(0, player.potential - overall));
  }

  if (ageFactor < 0) {
    // Decline is softened by good medical care, never stopped.
    const care = 1 - clamp(context.medicalFacilities / 99, 0, 1) * DEVELOPMENT.medicalDeclineRelief;
    const raw = DEVELOPMENT.declinePerYearPastPeak * ageFactor * care * jitter;
    return clamp(raw, -DEVELOPMENT.maxDeclinePerCycle, 0);
  }

  return 0;
}

/**
 * Builds a development context from a club, so callers don't have to wire the
 * facility numbers up by hand and accidentally feed the training gym in where
 * the medical department belongs.
 */
export function developmentContextForClub(
  club: Club,
  world: WorldState,
  training: {
    focus: TrainingFocus;
    forwardDrill: ForwardDrill;
    backDrill: BackDrill;
    minutesPlayed: number;
  },
): DevelopmentContext {
  return {
    facilities: club.facilities.training,
    medicalFacilities: club.facilities.medical,
    coaching: coachingQuality(club, world),
    fitnessTraining: fitnessTrainingQuality(club, world),
    ...training,
  };
}

/**
 * Applies a development cycle. Returns a new player - world state is treated
 * as immutable (code style guide §4).
 */
export function developPlayer(player: Player, context: DevelopmentContext, rng: Rng): Player {
  const delta = abilityDelta(player, context, rng);
  const attributePoints = Math.round(
    Math.abs(delta) * DEVELOPMENT.attributePointsPerOverallPoint,
  );
  if (attributePoints === 0) {
    return player;
  }

  return {
    ...player,
    attributes: moveAttributes(player.attributes, attributePoints, Math.sign(delta), context, rng),
  };
}

/** Combined weight for an attribute across the general focus and unit drill. */
function drillWeights(
  attributes: PlayerAttributes,
  context: DevelopmentContext,
): Record<string, number> {
  const focus = TRAINING_FOCUS_WEIGHTS[context.focus] as Record<string, number>;
  const drill = (
    attributes.unit === 'forward'
      ? FORWARD_DRILL_WEIGHTS[context.forwardDrill]
      : BACK_DRILL_WEIGHTS[context.backDrill]
  ) as Record<string, number>;

  return { ...focus, ...drill };
}

/**
 * Spends earned (or lost) attribute points, steered by the training schedule.
 * Growth avoids maxed attributes and decline avoids floored ones, so points
 * are never silently thrown away against a clamp.
 */
function moveAttributes(
  attributes: PlayerAttributes,
  points: number,
  direction: number,
  context: DevelopmentContext,
  rng: Rng,
): PlayerAttributes {
  const weights = drillWeights(attributes, context);
  const next = { ...attributes } as PlayerAttributes & Record<string, number>;

  for (let i = 0; i < points; i++) {
    const movable = Object.keys(next).filter((key) => {
      if (key === 'unit') {
        return false;
      }
      const value = next[key];
      if (typeof value !== 'number') {
        return false;
      }
      return direction > 0 ? value < 99 : value > 0;
    });
    if (movable.length === 0) {
      break;
    }

    // Attributes the schedule doesn't name still drift a little, which is what
    // keeps a squad from becoming a set of identical specialists.
    const target = pickWeighted(rng, movable, (key) => weights[key] ?? 0.5);
    next[target] = clamp((next[target] as number) + direction, 0, 99);
  }

  return next as PlayerAttributes;
}
