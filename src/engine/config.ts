// Tuning constants for the simulation. No magic numbers in the engine -
// balancing is one-file work (code style guide §7). First-pass values;
// expect these to be rebalanced as the engine fills out.

import type { AttackTactic, BreakdownTactic, DefenceTactic, Position } from './types';

/**
 * Fitness: the persistent condition, 0-100 on the player. Drops after each
 * match on minutes played and match intensity, recovers between matches.
 * Low fitness degrades attributes and drains energy faster (design brief v2).
 */
export const FITNESS = {
  /** Fitness lost by a player who lasts a full 80 minutes. */
  fullMatchCost: 18,
  /** Recovered per rest day, before any fitness-trainer bonus. */
  recoveryPerRestDay: 6,
  /** Best extra share of daily recovery a top fitness trainer adds. */
  maxTrainerRecoveryBonus: 0.5,
  /** At or below this, a player is too jaded to start. */
  unfitToStartThreshold: 35,
  /** Most of a player's attributes that poor fitness can strip away. */
  maxAttributePenalty: 0.25,
} as const;

/**
 * Energy: in-match only, never persisted. Runs down across the 80 minutes and
 * degrades attributes as it goes; the captain drains more slowly.
 */
export const ENERGY = {
  startingEnergy: 100,
  /** Energy spent over a full match by a player of average stamina. */
  fullMatchDrain: 55,
  /** Share of the drain that stamina can offset at 99 versus 0. */
  staminaOffset: 0.4,
  /** The captain's reduced drain, as a multiplier. */
  captainDrainMultiplier: 0.85,
  /** Most of a player's attributes that empty energy can strip away. */
  maxAttributePenalty: 0.3,
  /** Below this fitness, energy drains faster. */
  lowFitnessDrainMultiplier: 1.3,
} as const;

export const INJURY = {
  /** Base probability of any given player picking up an injury in a match. */
  baseMatchInjuryProbability: 0.03,
  /** Relative weighting between severities once an injury occurs. */
  severityWeights: {
    knock: 0.45,
    minor: 0.3,
    moderate: 0.18,
    serious: 0.07,
  },
  /** Inclusive day ranges each severity recovers within. */
  severityDurationDays: {
    knock: [2, 6],
    minor: [7, 21],
    moderate: [22, 60],
    serious: [61, 180],
  },
  /** Injury risk multiplier once fitness is below the threshold. */
  lowFitnessRiskMultiplier: 1.8,
  /** Best share of recovery time a top physiotherapist can cut. */
  maxPhysioRecoveryReduction: 0.3,
} as const;

// Rugby union scoring values. Fixed by the laws of the game, not balancing
// knobs - they live here so nothing else hardcodes them.
export const SCORING = {
  try: 5,
  conversion: 2,
  penaltyGoal: 3,
  dropGoal: 3,
} as const;

export const MATCH = {
  /** Possessions each side gets in a notional even match. */
  possessionsPerTeam: 30,
  matchMinutes: 80,
  /** Rating points added to the home side, standing for crowd and travel. */
  homeAdvantage: 3,
  /**
   * How strongly a rating advantage swings an outcome probability. At 0.6, a
   * 20-point rating edge multiplies the base chance by ~1.12.
   */
  ratingInfluence: 0.6,
  /** How strongly a rating edge swings share of possession. */
  possessionShareInfluence: 0.35,

  // Per-possession outcome chances for an average side against an average
  // defence. Tuned so a typical match lands near 3 tries and 25 points a side.
  baseTryProbability: 0.09,
  basePenaltyWonProbability: 0.13,
  /** Of penalties won in range, how often the shot at goal is taken. */
  penaltyKickAtGoalProbability: 0.6,
  baseDropGoalProbability: 0.008,

  // Place-kicking success for an average (50/99) kicker.
  conversionBaseProbability: 0.65,
  penaltyGoalBaseProbability: 0.7,
  dropGoalBaseProbability: 0.7,
  /**
   * Success added per point of kicking above average. At 0.003 an elite
   * 99-rated kicker converts ~80%, about where the best actually sit.
   */
  kickingSkillInfluence: 0.003,

  baseCardProbabilityPerPossession: 0.026,
  /** Share of cards that are straight reds rather than yellows. */
  redCardShare: 0.05,
  /** Minutes a yellow-carded player spends in the sin bin. */
  sinBinMinutes: 10,
  /**
   * How far discipline swings the card rate. At 1.5, a rating of 99 halves
   * the base rate and a rating of 0 doubles it.
   */
  disciplineInfluence: 1.5,
  /** How strongly a tactical-kicking edge pulls territory away from possession. */
  territoryKickingInfluence: 0.25,
} as const;

/**
 * Points at which staged-reveal scores are captured, in chronological order.
 * Deliberately an ordered array rather than an object: JS iterates
 * integer-like keys ('20', '60') before string ones ('HT'), so an object here
 * would hand back the phases out of sequence.
 */
export const MATCH_PHASE_CHECKPOINTS = [
  { phase: '20', fraction: 0.25 },
  { phase: 'HT', fraction: 0.5 },
  { phase: '60', fraction: 0.75 },
] as const;

export const PLAYER_MATCH_RATING = {
  base: 6.5,
  perTryScored: 0.8,
  perSuccessfulKick: 0.15,
  perCard: -1.2,
  min: 1,
  max: 10,
} as const;

// ---------------------------------------------------------------------------
// Tactics
// ---------------------------------------------------------------------------

/**
 * The matchup matrix (design brief v2). Every option beats something and loses
 * to something - these are multipliers on the attacking side's scoring chance,
 * not flat bonuses, so no choice is universally best.
 *
 * Derived from rugby logic rather than a dataset: opening values to balance,
 * not truth. The pairing worth getting right is wide-and-fast against blitz,
 * since stopping overlaps is exactly what blitz defence was invented for.
 */
export const ATTACK_VS_DEFENCE: Record<AttackTactic, Record<DefenceTactic, number>> = {
  kicking: { blitz: 1.15, drift: 0.88, choke: 1.12 },
  'set-pieces': { blitz: 0.87, drift: 1.1, choke: 1.15 },
  'pick-and-go': { blitz: 1.12, drift: 1.12, choke: 0.85 },
  'wide-and-fast': { blitz: 0.82, drift: 0.9, choke: 1.18 },
};

/** Breakdown choice against the opposition's attack, same multiplier scale. */
export const BREAKDOWN_VS_ATTACK: Record<BreakdownTactic, Record<AttackTactic, number>> = {
  jackal: { kicking: 1.0, 'set-pieces': 0.88, 'pick-and-go': 0.86, 'wide-and-fast': 1.05 },
  'counter-ruck': { kicking: 1.0, 'set-pieces': 1.02, 'pick-and-go': 0.87, 'wide-and-fast': 1.08 },
  conservative: { kicking: 1.02, 'set-pieces': 1.05, 'pick-and-go': 1.08, 'wide-and-fast': 0.88 },
};

/** What each breakdown choice costs the side that picks it. */
export const BREAKDOWN_COST: Record<BreakdownTactic, { cardRisk: number; defenceDrag: number }> = {
  jackal: { cardRisk: 1.35, defenceDrag: 1.0 },
  'counter-ruck': { cardRisk: 1.1, defenceDrag: 0.94 },
  conservative: { cardRisk: 0.9, defenceDrag: 1.0 },
};

/**
 * Gameplan is a variance and discipline multiplier rather than a counter.
 * `scoring` applies to both sides - defensive rugby lowers the whole scoreline.
 */
export const GAMEPLAN_EFFECTS = {
  aggressive: { variance: 1.3, cardRisk: 1.4, scoring: 1.06 },
  passive: { variance: 1.0, cardRisk: 1.0, scoring: 1.0 },
  defensive: { variance: 0.75, cardRisk: 0.85, scoring: 0.92 },
} as const;

// ---------------------------------------------------------------------------
// Derived overall rating
// ---------------------------------------------------------------------------

/**
 * Per-position attribute weights behind the derived overall rating. Overall is
 * never stored (design brief v2) - it is computed from these, so development
 * moves attributes and the rating follows rather than the two drifting apart.
 *
 * Each position's weights sum to 1, which keeps overall on the same 0-99 scale
 * as its inputs. That is what makes ratings comparable across positions, and
 * `overall.ts` asserts it rather than trusting the table by eye.
 */
export const POSITION_ATTRIBUTE_WEIGHTS: Record<Position, Record<string, number>> = {
  // Forwards: general six plus scrummaging, lineout, carrying, breakdown.
  PR: {
    strength: 0.22,
    scrummaging: 0.3,
    tackling: 0.12,
    breakdown: 0.1,
    carrying: 0.1,
    stamina: 0.08,
    defence: 0.05,
    intelligence: 0.03,
    speed: 0,
    lineout: 0,
  },
  HK: {
    lineout: 0.24,
    scrummaging: 0.2,
    strength: 0.12,
    breakdown: 0.12,
    tackling: 0.11,
    carrying: 0.08,
    intelligence: 0.07,
    stamina: 0.06,
    defence: 0,
    speed: 0,
  },
  LO: {
    lineout: 0.26,
    strength: 0.2,
    scrummaging: 0.15,
    carrying: 0.12,
    tackling: 0.11,
    breakdown: 0.08,
    stamina: 0.05,
    defence: 0.03,
    intelligence: 0,
    speed: 0,
  },
  FL: {
    breakdown: 0.24,
    tackling: 0.2,
    stamina: 0.14,
    carrying: 0.13,
    strength: 0.1,
    speed: 0.08,
    defence: 0.06,
    lineout: 0.05,
    intelligence: 0,
    scrummaging: 0,
  },
  N8: {
    carrying: 0.24,
    breakdown: 0.16,
    strength: 0.15,
    tackling: 0.14,
    stamina: 0.11,
    speed: 0.08,
    intelligence: 0.07,
    lineout: 0.05,
    defence: 0,
    scrummaging: 0,
  },
  // Backs: general six plus passing, kicking, ball handling.
  SH: {
    passing: 0.32,
    intelligence: 0.2,
    ballHandling: 0.15,
    speed: 0.12,
    stamina: 0.09,
    kicking: 0.07,
    tackling: 0.05,
    defence: 0,
    strength: 0,
  },
  FH: {
    kicking: 0.28,
    intelligence: 0.24,
    passing: 0.2,
    ballHandling: 0.12,
    defence: 0.06,
    speed: 0.05,
    tackling: 0.05,
    stamina: 0,
    strength: 0,
  },
  C: {
    tackling: 0.18,
    defence: 0.16,
    speed: 0.15,
    strength: 0.14,
    passing: 0.14,
    ballHandling: 0.12,
    intelligence: 0.08,
    kicking: 0.03,
    stamina: 0,
  },
  W: {
    speed: 0.34,
    ballHandling: 0.2,
    strength: 0.12,
    defence: 0.12,
    tackling: 0.1,
    passing: 0.06,
    kicking: 0.03,
    intelligence: 0.03,
    stamina: 0,
  },
  FB: {
    ballHandling: 0.24,
    kicking: 0.2,
    speed: 0.18,
    defence: 0.14,
    intelligence: 0.12,
    tackling: 0.08,
    passing: 0.04,
    strength: 0,
    stamina: 0,
  },
};

// ---------------------------------------------------------------------------
// Development and market
// ---------------------------------------------------------------------------

// A development "cycle" is one season, so these are per-season rates.
export const DEVELOPMENT = {
  /** Ages between which a player is at his peak: no growth, no decline. */
  peakAgeStart: 27,
  peakAgeEnd: 30,
  /** Attribute points a maximally favoured young player gains in a season. */
  maxGrowthPerCycle: 9,
  /** Attribute points an old player loses per year past the peak band. */
  declinePerYearPastPeak: 0.6,
  /** Cap on decline in a single cycle, so careers taper rather than collapse. */
  maxDeclinePerCycle: 4,
  /** Most of a season's decline that top medical facilities can hold off. */
  medicalDeclineRelief: 0.3,
  /**
   * How much of the growth rate comes from each source; shares of the growth
   * multiplier, meant to sum to 1.
   */
  influence: {
    potentialGap: 0.4,
    facilities: 0.13,
    coaching: 0.17,
    // Weighted heavily on purpose: game time is a lever the manager actually
    // pulls, and the brief wants outcomes to trace back to squad decisions.
    playingTime: 0.3,
  },
  /** Minutes in a season at which playing-time benefit is maxed out. */
  playingTimeSaturationMinutes: 1800,
  /** Attribute points moved per point of overall-rating change. */
  attributePointsPerOverallPoint: 1.6,
  /** Random spread applied to each cycle's growth, as a fraction. */
  variance: 0.35,
} as const;

/** How a training focus weights which attributes earn points. */
export const TRAINING_FOCUS_WEIGHTS = {
  fitness: { stamina: 3, speed: 3, strength: 1, intelligence: 1, defence: 1, tackling: 1 },
  tackling: { defence: 3, tackling: 3, stamina: 1, speed: 1, strength: 1, intelligence: 1 },
  'set-pieces': { strength: 3, stamina: 2, intelligence: 2, speed: 1, defence: 1, tackling: 1 },
  theory: { intelligence: 4, defence: 1, tackling: 1, stamina: 1, speed: 1, strength: 1 },
  balanced: { stamina: 1, speed: 1, strength: 1, intelligence: 1, defence: 1, tackling: 1 },
} as const;

/**
 * Positional drills, applied on top of the general focus. Forwards and backs
 * train separately (design brief v2), so each unit has its own schedule.
 */
export const FORWARD_DRILL_WEIGHTS = {
  scrummaging: { scrummaging: 4, strength: 1 },
  lineout: { lineout: 4, carrying: 1 },
  breakdown: { breakdown: 4, carrying: 1 },
} as const;

export const BACK_DRILL_WEIGHTS = {
  passing: { passing: 4, ballHandling: 1 },
  kicking: { kicking: 4, intelligence: 1 },
  offensive: { ballHandling: 3, speed: 2 },
} as const;

/**
 * Money is rugby-scale rather than football-scale, and there are no transfer
 * fees at all (design brief v2) - a player's cost is his wage, nothing more.
 */
export const MARKET = {
  /** Weekly wage of a notional 50-overall player. */
  baseWageAtFiftyOverall: 1_080,
  /**
   * Steep on purpose, because a real squad is a pyramid: a handful of
   * internationals on serious money and a long tail on a fraction of it.
   */
  wageOverallExponent: 3.5,
  /** Players ask for a rise to re-sign. */
  renewalUplift: 1.1,
  /** Days a target takes to answer an offer, before any modifiers. */
  baseResponseDays: 7,
  /** How far below his demand an offer can sit and still be accepted. */
  wageAcceptanceTolerance: 0.95,

  /**
   * How close to expiry a deal has to be before its holder can be approached.
   * Roughly the back half of a season, which is what makes a pre-contract a
   * decision taken months out rather than a formality.
   */
  approachWindowDays: 180,

  /**
   * Willingness to move. Each is a multiplier on the wage a player would
   * otherwise ask, and they compound.
   */
  reluctance: {
    /**
     * Premium per whole season still to run on the current deal. Committing to
     * a pre-contract years out means turning down whatever else comes along in
     * the meantime, and that has a price.
     */
    perSeasonRemaining: 0.12,
    /**
     * Premium for dropping a full 99 points of club standing, pro rata. A step
     * up discounts by the same slope, floored so a glamour move is never free.
     */
    perStandingGap: 0.35,
    minStandingDiscount: 0.85,
    /**
     * Premium for prising away a first-choice player, tapering to nothing for
     * one who is nowhere near his club's best at the position.
     */
    firstChoicePremium: 0.2,
  },

  /** How an offer is judged once it clears the asking wage. */
  offerScore: {
    /** Weight on how far the wage beats the ask. Dominant on purpose. */
    wage: 1,
    /** Weight on contract length - security is worth something, but less. */
    length: 0.08,
    /** Weight on the suitor's standing, as a fraction of 99. */
    standing: 0.25,
    /** Spread of the seeded jitter, so two identical packages don't always tie. */
    jitter: 0.04,
  },

  /** AI clubs recruiting for themselves. */
  ai: {
    /** Players per position an AI club wants under contract for next season. */
    targetDepthByPosition: 2,
    /** Chance a given AI club opens negotiations on a given day. */
    offerChancePerDay: 0.08,
    /** Most new negotiations one AI club will open in a day. */
    maxOffersPerClubPerDay: 1,
    /** Markup band an AI club bids over the asking wage. */
    minWageMarkup: 1,
    maxWageMarkup: 1.15,
    /** Contract length band an AI club offers, in seasons. */
    minLengthSeasons: 2,
    maxLengthSeasons: 4,
    /** Response deadline band an AI club sets, in days. */
    minDeadlineDays: 10,
    maxDeadlineDays: 28,
  },
} as const;
