// Player development over a training cycle.
//
// Models the shape of a real rugby career: players improve quickly in their
// early twenties, plateau through a peak band in their late twenties, and
// decline afterwards, with forwards' and backs' careers ending for the same
// reason - the body stops keeping up. How fast a young player closes on his
// ceiling depends on how far away it is, the quality of the club's facilities
// and coaching, and whether he is actually playing.
//
// Pure: it takes a player and a context and returns a new player. Deciding
// *when* to run a cycle is the season loop's job (Phase 4).
import { DEVELOPMENT, TRAINING_FOCUS_WEIGHTS } from '../config';
import { pickWeighted, type Rng } from '../rng';
import type { Club, Player, PlayerAttributes, WorldState } from '../types';
import { coachingQuality } from './coaching';

export type TrainingFocus = keyof typeof TRAINING_FOCUS_WEIGHTS;

export interface DevelopmentContext {
  /** Club training facilities, 1-20. Drives how fast a player improves. */
  facilities: number;
  /**
   * Club medical facilities, 1-20. Only slows decline - a good gym does not
   * keep a 34-year-old's body going, the medical department does.
   */
  medicalFacilities: number;
  /** Quality of the coaching staff, 0-100. */
  coaching: number;
  focus: TrainingFocus;
  /** Minutes played over the cycle; game time is what turns talent into ability. */
  minutesPlayed: number;
}

type AttributeGroup = keyof PlayerAttributes;

const ATTRIBUTE_GROUPS: readonly AttributeGroup[] = ['physical', 'technical', 'mental'];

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
    const yearsPastPeak = age - DEVELOPMENT.peakAgeEnd;
    return -yearsPastPeak;
  }
  // Youngest players improve fastest, tapering to nothing at the peak age.
  const yearsToPeak = DEVELOPMENT.peakAgeStart - age;
  return clamp(yearsToPeak / (DEVELOPMENT.peakAgeStart - 16), 0, 1);
}

/** 0-1 multiplier combining everything that makes growth faster or slower. */
function growthQuality(player: Player, context: DevelopmentContext): number {
  const { influence, playingTimeSaturationMinutes } = DEVELOPMENT;

  const potentialGap = clamp(
    (player.potentialAbility - player.currentAbility) / player.potentialAbility,
    0,
    1,
  );
  const facilities = clamp(context.facilities / 20, 0, 1);
  const coaching = clamp(context.coaching / 100, 0, 1);
  const playingTime = clamp(context.minutesPlayed / playingTimeSaturationMinutes, 0, 1);

  return (
    potentialGap * influence.potentialGap +
    facilities * influence.facilities +
    coaching * influence.coaching +
    playingTime * influence.playingTime
  );
}

/** The ability change for this cycle, before it is turned into attributes. */
export function abilityDelta(player: Player, context: DevelopmentContext, rng: Rng): number {
  const ageFactor = ageGrowthFactor(player.age);
  // Jitter so two identical players don't develop in lockstep.
  const jitter = 1 + (rng() * 2 - 1) * DEVELOPMENT.variance;

  if (ageFactor > 0) {
    const raw = DEVELOPMENT.maxGrowthPerCycle * ageFactor * growthQuality(player, context) * jitter;
    // Never past the ceiling.
    return clamp(raw, 0, Math.max(0, player.potentialAbility - player.currentAbility));
  }

  if (ageFactor < 0) {
    // Decline is softened by good medical care, never stopped.
    const care = 1 - clamp(context.medicalFacilities / 20, 0, 1) * DEVELOPMENT.medicalDeclineRelief;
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
  focus: TrainingFocus,
  minutesPlayed: number,
): DevelopmentContext {
  return {
    facilities: club.facilities.training,
    medicalFacilities: club.facilities.medical,
    coaching: coachingQuality(club, world),
    focus,
    minutesPlayed,
  };
}

/**
 * Applies a development cycle. Returns a new player - world state is treated
 * as immutable (code style guide §4).
 */
export function developPlayer(
  player: Player,
  context: DevelopmentContext,
  rng: Rng,
): Player {
  const delta = abilityDelta(player, context, rng);
  const currentAbility = clamp(Math.round(player.currentAbility + delta), 1, 200);

  const attributePoints = Math.round(
    Math.abs(delta) * DEVELOPMENT.attributePointsPerAbilityPoint,
  );
  const attributes =
    attributePoints > 0
      ? moveAttributes(player.attributes, attributePoints, Math.sign(delta), context.focus, rng)
      : player.attributes;

  return { ...player, currentAbility, attributes };
}

/**
 * Spends earned (or lost) attribute points, steered by the training focus.
 * Growth avoids maxed attributes and decline avoids floored ones, so points
 * are never silently thrown away against a clamp.
 */
function moveAttributes(
  attributes: PlayerAttributes,
  points: number,
  direction: number,
  focus: TrainingFocus,
  rng: Rng,
): PlayerAttributes {
  const weights = TRAINING_FOCUS_WEIGHTS[focus];
  const next: PlayerAttributes = {
    physical: { ...attributes.physical },
    technical: { ...attributes.technical },
    mental: { ...attributes.mental },
  };

  for (let i = 0; i < points; i++) {
    const movable = ATTRIBUTE_GROUPS.flatMap((group) =>
      Object.keys(next[group])
        .filter((key) => {
          const value = (next[group] as Record<string, number>)[key] as number;
          return direction > 0 ? value < 20 : value > 1;
        })
        .map((key) => ({ group, key })),
    );
    if (movable.length === 0) {
      break;
    }

    const target = pickWeighted(rng, movable, ({ group }) => weights[group]);
    const bucket = next[target.group] as Record<string, number>;
    bucket[target.key] = clamp((bucket[target.key] as number) + direction, 1, 20);
  }

  return next;
}
