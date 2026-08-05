// Tuning constants for the simulation. No magic numbers in the engine -
// balancing is one-file work (code style guide §7). First-pass values;
// expect these to be rebalanced as the engine fills out.

import type {
  AttackTactic,
  BackDrill,
  BreakdownTactic,
  DefenceTactic,
  ForwardDrill,
  GameplanTactic,
  Position,
  TrainingFocus,
} from './types';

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
  /**
   * Energy spent over a full match by a player of average stamina. Set so a
   * man who lasts the eighty finishes around 30 rather than the mid-forties:
   * below that the drain never bites hard enough for the bench to be worth
   * naming, which is the whole point of a 23.
   */
  fullMatchDrain: 85,
  /** Share of the drain that stamina can offset at 99 versus 0. */
  staminaOffset: 0.4,
  /** The captain's reduced drain, as a multiplier. */
  captainDrainMultiplier: 0.85,
  /** Most of a player's attributes that empty energy can strip away. */
  maxAttributePenalty: 0.3,
  /**
   * Drain multiplier for a player on the floor of the fitness scale, tapering
   * linearly to 1 at full fitness.
   *
   * Graded rather than a threshold on purpose. A step would mean a man at 36
   * fitness lasts exactly as long as one at 99 and then falls off a cliff at
   * 35, which is not what "low fitness drains energy faster" describes and
   * would make conditioning a pass/fail check rather than something worth
   * managing.
   */
  drainMultiplierAtZeroFitness: 1.3,
} as const;

export const INJURY = {
  /** Base probability of any given player picking up an injury in a match. */
  baseMatchInjuryProbability: 0.037,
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
  /**
   * Injury risk for a player on the floor of the fitness scale, tapering
   * linearly to 1 at full fitness. Graded for the same reason the energy drain
   * is - see `ENERGY.drainMultiplierAtZeroFitness`. This is the term that makes
   * rotating a squad worth doing rather than optional.
   */
  riskMultiplierAtZeroFitness: 1.8,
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
  /**
   * Rating points added to the home side, standing for crowd and travel. Sized
   * against the observed home win rate rather than by feel - it has to be big
   * enough to survive the per-match form draw, which pulls every result
   * towards a coin flip.
   */
  homeAdvantage: 9,
  /**
   * How strongly a rating advantage swings an outcome probability. At 0.6, a
   * 20-point rating edge multiplies the base chance by ~1.12.
   */
  ratingInfluence: 0.6,
  /** How strongly a rating edge swings share of possession. */
  possessionShareInfluence: 0.35,

  // Per-possession outcome chances for an average side against an average
  // defence. Calibrated against top-flight European club rugby: roughly 3.3
  // tries, 1.8 penalty goals and 26 points a side.
  baseTryProbability: 0.104,
  basePenaltyWonProbability: 0.116,
  /** Of penalties won in range, how often the shot at goal is taken. */
  penaltyKickAtGoalProbability: 0.6,
  baseDropGoalProbability: 0.008,

  // Place-kicking success for an average (50/99) kicker.
  conversionBaseProbability: 0.61,
  penaltyGoalBaseProbability: 0.7,
  dropGoalBaseProbability: 0.7,
  /**
   * Success added per point of kicking above average. At 0.003 an elite
   * 99-rated kicker converts ~80%, about where the best actually sit.
   */
  kickingSkillInfluence: 0.003,

  baseCardProbabilityPerPossession: 0.023,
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

  /**
   * Set pieces a side is involved in, as inclusive ranges. These only feed the
   * box score - set pieces do not drive scoring in this model - but they are
   * pitched at the real thing: about a dozen scrums and two dozen lineouts
   * across a match.
   */
  minScrumsPerSide: 3,
  maxScrumsPerSide: 9,
  minLineoutsPerSide: 9,
  maxLineoutsPerSide: 16,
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

interface TacticCost {
  cardRisk: number;
  penaltyConceded: number;
  defenceDrag: number;
}

interface GameplanEffect {
  formSpread: number;
  cardRisk: number;
  penaltyConceded: number;
  scoring: number;
}

interface AttackShape {
  territory: number;
  setPieceVolume: number;
  penaltyWon: number;
}

interface TacticsConfig {
  influence: number;
  minSwing: number;
  maxSwing: number;
  attackVsDefence: Record<AttackTactic, Record<DefenceTactic, number>>;
  breakdownVsAttack: Record<BreakdownTactic, Record<AttackTactic, number>>;
  breakdownCost: Record<BreakdownTactic, TacticCost>;
  gameplan: Record<GameplanTactic, GameplanEffect>;
  baseFormSpread: number;
  attackShape: Record<AttackTactic, AttackShape>;
  ai: {
    profileWeight: number;
    decisiveRatingGap: number;
    underdogAggressionWeight: number;
    favouriteCautionWeight: number;
  };
}

/**
 * Every tactical coefficient in the game, in one block so the matrix can be
 * balanced in one place (code style guide §7).
 *
 * The matchup matrix (design brief v2): every option beats something and loses
 * to something. These are multipliers on a side's scoring chance, never flat
 * bonuses, so no choice is universally best. Derived from rugby logic rather
 * than a dataset - opening values to balance, not truth.
 *
 * The types above are explicit rather than inferred from `as const` on purpose:
 * they make a missing tactic a compile error instead of an `undefined` lookup
 * that silently reads as "no effect".
 */
export const TACTICS: TacticsConfig = {
  /**
   * Global dial on how much the whole matrix matters. 0 collapses every lookup
   * to 1.0 and disables tactics entirely; 1 uses the tables as written; above 1
   * exaggerates them. Balancing starts here, before individual cells.
   */
  influence: 1,

  /** Clamp on the compounded product of every tactical multiplier. */
  minSwing: 0.6,
  maxSwing: 1.6,

  /**
   * ATTACK vs DEFENCE, indexed [myAttack][theirDefence]: a multiplier on the
   * attacking side's try chance.
   *
   * Every row *and* every column averages 1.00, so neither an attack nor a
   * defence choice is a net win against a uniformly random opponent - the only
   * way to gain is to read what the opposition is doing. `assertMatrixBalanced`
   * in /match/tactics.ts checks it, the same way `assertWeightsNormalised`
   * guards POSITION_ATTRIBUTE_WEIGHTS below.
   *
   * The pairing worth getting right is wide-and-fast against blitz, since
   * stopping overlaps is exactly what blitz defence was invented for.
   */
  attackVsDefence: {
    //                blitz        drift        choke          row mean
    kicking: { blitz: 1.1, drift: 0.84, choke: 1.06 }, //        1.000
    'set-pieces': { blitz: 0.89, drift: 1.08, choke: 1.03 }, //  1.000
    'pick-and-go': { blitz: 1.12, drift: 1.11, choke: 0.76 }, // 0.997
    'wide-and-fast': { blitz: 0.88, drift: 0.95, choke: 1.16 }, //0.997
    // col mean        0.998       0.995        1.003
  },

  /**
   * BREAKDOWN vs the opposition's ATTACK, indexed [myBreakdown][theirAttack]:
   * a multiplier on *their* scoring chance, so below 1.0 means I suppress them.
   *
   * Rows deliberately do not average 1.00. A breakdown that suppresses more
   * pays for it in `breakdownCost` below: jackal buys the best ball-slowing in
   * the game and pays in penalties and cards, while conservative is the cheap,
   * permissive option that concedes quick ruck ball.
   */
  breakdownVsAttack: {
    //              kicking  set-pieces  pick-and-go  wide-and-fast   row mean
    jackal: {
      kicking: 1.01,
      'set-pieces': 0.89,
      'pick-and-go': 0.9,
      'wide-and-fast': 1.06,
    }, //                                                             0.965
    'counter-ruck': {
      kicking: 0.99,
      'set-pieces': 1.01,
      'pick-and-go': 0.89,
      'wide-and-fast': 1.07,
    }, //                                                             0.990
    conservative: {
      kicking: 1.01,
      'set-pieces': 1.06,
      'pick-and-go': 1.15,
      'wide-and-fast': 0.89,
    }, //                                                             1.028
  },

  /**
   * What each breakdown choice costs the side that picks it. `defenceDrag`
   * multiplies my own defence rating: counter-rucking commits forwards to the
   * ruck, and they are not in the defensive line while they are there.
   */
  breakdownCost: {
    jackal: { cardRisk: 1.35, penaltyConceded: 1.2, defenceDrag: 1.0 },
    'counter-ruck': { cardRisk: 1.1, penaltyConceded: 1.05, defenceDrag: 0.94 },
    conservative: { cardRisk: 0.9, penaltyConceded: 0.95, defenceDrag: 1.0 },
  },

  /**
   * GAMEPLAN is a variance and discipline multiplier rather than a counter
   * (design brief v2). `formSpread` scales the per-match form draw;
   * `scoring` applies to *both* sides, because defensive rugby drags the whole
   * scoreline down rather than just the opposition's half of it.
   */
  gameplan: {
    // The formSpread values are spread wide on purpose. They pass through the
    // rating scale and then through `ratingInfluence` before they reach a
    // scoreline, so a timid 1.3-vs-0.75 contrast arrives as a couple of points
    // of standard deviation and the axis may as well not exist. The three
    // still average ~1, so which gameplan a side sets moves the shape of the
    // result without moving the league's scoring.
    aggressive: { formSpread: 1.6, cardRisk: 1.4, penaltyConceded: 1.15, scoring: 1.06 },
    passive: { formSpread: 1.0, cardRisk: 1.0, penaltyConceded: 1.0, scoring: 1.0 },
    defensive: { formSpread: 0.5, cardRisk: 0.85, penaltyConceded: 0.9, scoring: 0.92 },
  },

  /**
   * Standard deviation of each side's per-match form multiplier at a formSpread
   * of 1.0. Drawn ONCE per side per match, deliberately not per possession:
   * sixty independent per-possession jitters would average out and barely widen
   * the spread of final scores, which is the entire point of the gameplan axis.
   */
  baseFormSpread: 0.06,

  /**
   * How each attack tactic bends the box score beyond raw scoring chance.
   * `territory` is in percentage points pulled towards the side that picks it.
   * Without this the four attack options would be indistinguishable to anyone
   * reading the match report, which is all the manager ever sees.
   */
  attackShape: {
    kicking: { territory: 6, setPieceVolume: 0.95, penaltyWon: 1.0 },
    'set-pieces': { territory: 2, setPieceVolume: 1.25, penaltyWon: 1.1 },
    'pick-and-go': { territory: -2, setPieceVolume: 1.05, penaltyWon: 1.08 },
    'wide-and-fast': { territory: -4, setPieceVolume: 0.9, penaltyWon: 0.95 },
  },

  /** AI clubs picking their own tactics, following the MARKET.ai pattern. */
  ai: {
    /**
     * How strongly a squad's profile steers its pick, as the exponent on a
     * leaning of 1. At 1.0 the most lopsided fixture imaginable makes the
     * favoured option about seven times likelier than the least favoured,
     * which is a pronounced lean rather than a foregone conclusion. 0 is
     * uniform random.
     */
    profileWeight: 1.0,
    /** Overall-rating gap at which a side reads itself underdog or favourite. */
    decisiveRatingGap: 4,
    /**
     * Weight uplift on the gameplan each situation favours. An underdog wants
     * variance and reaches for aggressive; a clear favourite wants the spread
     * narrowed and sits on defensive.
     */
    underdogAggressionWeight: 2.0,
    favouriteCautionWeight: 1.6,
  },
};

/**
 * Replacements. The manager never makes these live - the brief rules out
 * in-match intervention, not substitutions themselves - so the sim runs the
 * bench the way a coach would: forwards start coming off around the hour, and
 * the tiredest man goes first.
 */
export const SUBSTITUTION = {
  /** Before this minute, only injuries empty a shirt. */
  windowOpensMinute: 48,
  /** Energy below which a player is a candidate to come off. */
  energyThreshold: 55,
  /** Replacements a side will make for fatigue, on top of injury cover. */
  maxPerSide: 8,
  /**
   * Chance per possession that an eligible tired player is actually swapped.
   * Pitched so a side with a full bench empties most of it by full time, which
   * is what modern teams do.
   */
  chancePerPossession: 0.3,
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
// The season loop
// ---------------------------------------------------------------------------

export const SEASON = {
  /**
   * Days between development slices. A training month rather than a calendar
   * one, so slices land on a fixed cadence regardless of where a season starts.
   * Roughly twelve slices over a season, which is enough that a January signing
   * has visibly trained by May without attributes flickering week to week.
   */
  developmentIntervalDays: 28,
  /**
   * How far ahead of a knockout round its ties are drawn. The bracket is only
   * drawable once every feeder fixture has been played, so this is a ceiling
   * rather than a promise - a draw happens on the first day inside the window
   * that the standings are final.
   */
  knockoutDrawLeadDays: 14,
  /**
   * Safety stop on `advanceToNextHalt`, in days. A season is under 400 days, so
   * a run that exceeds this has failed to find a halt that should exist rather
   * than legitimately run long - better to stop and be wrong loudly than to
   * spin.
   */
  maxDaysPerAdvance: 400,
} as const;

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

/**
 * How a training focus weights which attributes earn points.
 *
 * Typed against the schema enums rather than inferred with `as const`, for the
 * same reason `TacticsConfig` is: a drill the schema names and this table
 * misses becomes a compile error instead of an `undefined` lookup that silently
 * reads as "no effect".
 */
export const TRAINING_FOCUS_WEIGHTS: Record<TrainingFocus, Record<string, number>> = {
  fitness: { stamina: 3, speed: 3, strength: 1, intelligence: 1, defence: 1, tackling: 1 },
  tackling: { defence: 3, tackling: 3, stamina: 1, speed: 1, strength: 1, intelligence: 1 },
  'set-pieces': { strength: 3, stamina: 2, intelligence: 2, speed: 1, defence: 1, tackling: 1 },
  theory: { intelligence: 4, defence: 1, tackling: 1, stamina: 1, speed: 1, strength: 1 },
  balanced: { stamina: 1, speed: 1, strength: 1, intelligence: 1, defence: 1, tackling: 1 },
};

/**
 * Positional drills, applied on top of the general focus. Forwards and backs
 * train separately (design brief v2), so each unit has its own schedule.
 */
export const FORWARD_DRILL_WEIGHTS: Record<ForwardDrill, Record<string, number>> = {
  scrummaging: { scrummaging: 4, strength: 1 },
  lineout: { lineout: 4, carrying: 1 },
  breakdown: { breakdown: 4, carrying: 1 },
};

export const BACK_DRILL_WEIGHTS: Record<BackDrill, Record<string, number>> = {
  passing: { passing: 4, ballHandling: 1 },
  kicking: { kicking: 4, intelligence: 1 },
  offensive: { ballHandling: 3, speed: 2 },
};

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
