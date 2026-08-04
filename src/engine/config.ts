// Tuning constants for the simulation. No magic numbers in the engine -
// balancing is one-file work (code style guide §7). First-pass values;
// expect these to be rebalanced once the match engine exists.

export const FATIGUE = {
  /** Fatigue points added to a player who plays a full 80 minutes. */
  matchFatigueCost: 22,
  /** Fatigue points recovered per full rest day between matches. */
  recoveryPerRestDay: 8,
  /** Fatigue level (0-100) above which injury risk starts climbing. */
  fatigueInjuryRiskThreshold: 75,
} as const;

export const INJURY = {
  /** Base probability of any given player picking up an injury in a match. */
  baseMatchInjuryProbability: 0.03,
  /** Relative weighting between injury severities once one occurs. */
  severityWeights: {
    minor: 0.6,
    moderate: 0.3,
    severe: 0.1,
  },
  /** Multiplier applied to injury probability once fatigue is above threshold. */
  fatigueRiskMultiplier: 1.8,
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

  // Place-kicking success for an average (10/20) kicker. Conversions sit
  // below penalties because they are taken from wherever the try was scored,
  // including the touchline, while penalty shots are usually more central.
  conversionBaseProbability: 0.65,
  penaltyGoalBaseProbability: 0.7,
  dropGoalBaseProbability: 0.7,
  /**
   * Success added per point of placeKicking above average. At 0.015 an elite
   * 20-rated kicker converts ~80%, which is about where the best actually sit.
   */
  kickingSkillInfluence: 0.015,

  baseCardProbabilityPerPossession: 0.026,
  /** Share of cards that are straight reds rather than yellows. */
  redCardShare: 0.05,
  /** Minutes a yellow-carded player spends in the sin bin. */
  sinBinMinutes: 10,
  /**
   * How far discipline swings the card rate. At 1.5, a rating of 100 halves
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

// A development "cycle" is one season. All the per-cycle figures below are
// therefore per-season rates.
export const DEVELOPMENT = {
  /** Ages between which a player is at his peak: no growth, no decline. */
  peakAgeStart: 27,
  peakAgeEnd: 30,
  /** Ability points a maximally favoured young player can gain in a season. */
  maxGrowthPerCycle: 18,
  /** Ability points an old player loses per year past the peak band. */
  declinePerYearPastPeak: 1.2,
  /** Cap on decline in a single cycle, so careers taper rather than collapse. */
  maxDeclinePerCycle: 8,
  /** Most of a season's decline that top medical facilities can hold off. */
  medicalDeclineRelief: 0.3,
  /**
   * How much of the growth rate comes from each source. These are shares of
   * the growth multiplier and are meant to sum to 1.
   */
  influence: {
    potentialGap: 0.4,
    facilities: 0.13,
    coaching: 0.17,
    // Weighted heavily on purpose: game time is a lever the manager actually
    // pulls, and the design brief wants outcomes to trace back to squad
    // decisions. Benching a prospect should visibly cost him.
    playingTime: 0.3,
  },
  /** Minutes in a season at which playing-time benefit is maxed out - roughly
   *  a regular starter across a league campaign. */
  playingTimeSaturationMinutes: 1800,
  /** Attribute points moved per point of ability change. */
  attributePointsPerAbilityPoint: 0.35,
  /** Random spread applied to each cycle's growth, as a fraction. */
  variance: 0.35,
} as const;

/** How a training focus weights which attribute group earns points. */
export const TRAINING_FOCUS_WEIGHTS = {
  physical: { physical: 3, technical: 1, mental: 1 },
  technical: { physical: 1, technical: 3, mental: 1 },
  mental: { physical: 1, technical: 1, mental: 3 },
  balanced: { physical: 1, technical: 1, mental: 1 },
} as const;

// Money is deliberately rugby-scale rather than football-scale: union
// transfer fees are modest, and a great many moves happen at contract expiry
// for no fee at all.
export const MARKET = {
  /** Value of a notional 100-ability player, before any modifiers. */
  baseValueAtHundredAbility: 115_000,
  /** Exponent on ability. Steep, so elite players cost far more than good ones. */
  valueAbilityExponent: 4,
  /** Weekly wage of a notional 100-ability player. */
  baseWageAtHundredAbility: 1_080,
  /**
   * Steeper than it looks necessary, because a real squad is a pyramid: a
   * handful of internationals on serious money and a long tail of academy and
   * squad players on a fraction of it. A shallower curve pays everyone like a
   * star and blows past any realistic salary cap.
   */
  valueWageExponent: 3.5,

  /** Age at which a player is worth most; value falls away on either side. */
  peakValueAge: 25,
  /** Value lost per year past the peak, as a fraction. */
  declinePerYearPastPeakValueAge: 0.09,
  /** Floor on the age multiplier, so a veteran is never literally worthless. */
  minAgeMultiplier: 0.12,
  /** Extra value for unrealised potential, at most this fraction on top. */
  maxPotentialPremium: 0.6,

  /**
   * A player entering his final season is cheap: the buyer could wait and
   * take him for nothing. This is the multiplier at zero seasons remaining.
   */
  expiringContractMultiplier: 0.35,
  /** Seasons of contract beyond which length stops adding value. */
  contractLengthSaturationSeasons: 3,

  // How reluctant a selling club is, expressed as mark-up on market value.
  /** Mark-up for a player who is a first-choice starter. */
  starterMarkup: 0.45,
  /** Mark-up when the club has no cover at his position. */
  noCoverMarkup: 0.35,
  /** An offer at least this share of the asking price draws a counter. */
  counterThreshold: 0.75,
} as const;

export const ATTRIBUTE_WEIGHTS = {
  /** How physical/technical/mental attribute groups combine into current ability. */
  currentAbility: {
    physical: 0.3,
    technical: 0.45,
    mental: 0.25,
  },
} as const;
