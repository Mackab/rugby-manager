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
import type {
  BackDrill,
  Club,
  ForwardDrill,
  Player,
  PlayerAttributes,
  TrainingFocus,
  WorldState,
} from '../types';
import { coachingQuality, fitnessTrainingQuality } from './coaching';
import { calculateOverall } from './overall';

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
  /**
   * Minutes played over the cycle; game time is what turns talent into ability.
   *
   * Measured against a *full* cycle even when `cycleFraction` is a slice of one,
   * so callers running slices pass annualised minutes (minutes so far divided by
   * the share of the season elapsed). Feeding raw minutes-to-date instead would
   * under-credit every early slice: a regular starter has 200 minutes in
   * September and would score as a fringe player against a saturation figure
   * pitched at a whole season.
   */
  minutesPlayed: number;
  /**
   * Share of a full development cycle this run covers. 1 is a whole season.
   * Development runs monthly (`SEASON.developmentIntervalDays`), so the usual
   * value here is a twelfth or so.
   */
  cycleFraction: number;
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

/**
 * The overall-rating change for this cycle, before it becomes attributes.
 *
 * Scaled by `cycleFraction`, so twelve monthly slices sum to about what one
 * whole-season run would have produced. The ceiling and floor clamps are applied
 * *after* the scaling, because they bound the answer for this run - a slice can
 * still only take a player as far as his potential, and it should not be
 * allowed a whole season's decline in a month.
 */
export function abilityDelta(player: Player, context: DevelopmentContext, rng: Rng): number {
  const ageFactor = ageGrowthFactor(player.age);
  // Jitter so two identical players don't develop in lockstep.
  const jitter = 1 + (rng() * 2 - 1) * DEVELOPMENT.variance;
  const overall = calculateOverall(player);
  const fraction = Math.max(0, context.cycleFraction);

  if (ageFactor > 0) {
    const raw =
      DEVELOPMENT.maxGrowthPerCycle *
      ageFactor *
      growthQuality(player, context) *
      jitter *
      fraction;
    // Never past the ceiling.
    return clamp(raw, 0, Math.max(0, player.potential - overall));
  }

  if (ageFactor < 0) {
    // Decline is softened by good medical care, never stopped.
    const care = 1 - clamp(context.medicalFacilities / 99, 0, 1) * DEVELOPMENT.medicalDeclineRelief;
    const raw = DEVELOPMENT.declinePerYearPastPeak * ageFactor * care * jitter * fraction;
    return clamp(raw, -DEVELOPMENT.maxDeclinePerCycle * fraction, 0);
  }

  return 0;
}

/**
 * Builds a development context from a club, so callers don't have to wire the
 * facility numbers up by hand and accidentally feed the training gym in where
 * the medical department belongs.
 *
 * The drills come off `club.training` - the standing schedule the manager set -
 * rather than being passed in, so a caller cannot develop a squad against a
 * schedule its club never ran. `overrides` exists for previewing a schedule
 * change without committing it.
 */
export function developmentContextForClub(
  club: Club,
  world: WorldState,
  run: { minutesPlayed: number; cycleFraction: number },
  overrides: Partial<{
    focus: TrainingFocus;
    forwardDrill: ForwardDrill;
    backDrill: BackDrill;
  }> = {},
): DevelopmentContext {
  return {
    facilities: club.facilities.training,
    medicalFacilities: club.facilities.medical,
    coaching: coachingQuality(club, world),
    fitnessTraining: fitnessTrainingQuality(club, world),
    focus: overrides.focus ?? club.training.focus,
    forwardDrill: overrides.forwardDrill ?? club.training.forwardDrill,
    backDrill: overrides.backDrill ?? club.training.backDrill,
    ...run,
  };
}

/**
 * Applies a development cycle. Returns a new player - world state is treated
 * as immutable (code style guide §4).
 *
 * A slice's worth of growth is a fraction of an attribute point, so the earned
 * amount is banked on the player and only whole points are ever spent. Rounding
 * each slice instead would throw away everything under a half point twelve
 * times a season, and a fringe player would never develop at all.
 *
 * The bank is signed and shared between growth and decline: a player who ticks
 * past his peak mid-season spends his banked growth back down rather than
 * carrying a credit he can no longer earn against.
 */
export function developPlayer(player: Player, context: DevelopmentContext, rng: Rng): Player {
  const delta = abilityDelta(player, context, rng);
  const credit =
    player.developmentCredit + delta * DEVELOPMENT.attributePointsPerOverallPoint;

  // Truncate towards zero: whatever is left is a real fraction of a point, and
  // rounding here would let a slice spend a point it had not fully earned.
  const attributePoints = Math.trunc(credit);
  const carried = credit - attributePoints;

  if (attributePoints === 0) {
    return { ...player, developmentCredit: carried };
  }

  return {
    ...player,
    developmentCredit: carried,
    attributes: moveAttributes(
      player.attributes,
      Math.abs(attributePoints),
      Math.sign(attributePoints),
      context,
      rng,
    ),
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
