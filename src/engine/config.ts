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

export const ATTRIBUTE_WEIGHTS = {
  /** How physical/technical/mental attribute groups combine into current ability. */
  currentAbility: {
    physical: 0.3,
    technical: 0.45,
    mental: 0.25,
  },
} as const;
