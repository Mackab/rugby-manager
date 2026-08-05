// Turns the two sides' tactical choices into the handful of multipliers the
// simulator applies.
//
// Tactics counter each other in a matchup matrix rather than acting as flat
// bonuses (design brief v2): every option beats something and loses to
// something, so there is no setup you can pick blind and expect to win with.
// What a choice is worth depends entirely on what the opposition chose.
//
// The coefficients themselves all live in TACTICS in config.ts. This module
// only decides how they combine - which is deliberately multiplicative, so a
// good read compounds across the axes instead of being averaged away.
//
// Everything here is computed once per side per match, not per possession:
// nothing in the matrix changes while the match is running.
import { TACTICS } from '../config';
import type { AttackTactic, TacticSet } from '../types';

/**
 * What one side's tactics are worth against the other's, this match.
 *
 * All four are multipliers on an existing probability or rating, never
 * additions, so they stay meaningful whatever the underlying number is.
 */
export interface TacticalMultipliers {
  /** On my try chance: the matrix read, plus what their breakdown does to me. */
  scoring: number;
  /** On my chance of winning a penalty in their half. */
  penaltyWon: number;
  /** On the rate at which *I* concede cards. */
  cardRisk: number;
  /** On my own defence rating - the price of committing bodies to the ruck. */
  defenceDrag: number;
  /** Standard deviation of my form draw for this match. */
  formSpread: number;
  /** Percentage points of territory my attack shape pulls towards me. */
  territoryShift: number;
  /** On the number of scrums and lineouts my attack shape produces. */
  setPieceVolume: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Scales a raw matrix coefficient by the global `influence` dial. At influence
 * 1 the tables are used as written; at 0 every lookup collapses to 1.0 and
 * tactics stop mattering, which is what makes the axis testable in isolation.
 */
function weighted(raw: number): number {
  return 1 + (raw - 1) * TACTICS.influence;
}

/**
 * The multipliers for `mine` against `theirs`.
 *
 * Note the asymmetry in which side owns which lookup. My attack is read
 * against their defence, but the breakdown that suppresses my scoring is
 * *theirs*, not mine - jackalling is something you do to the other side's ball.
 * My own breakdown choice shows up here only as what it costs me.
 */
export function tacticalMultipliers(mine: TacticSet, theirs: TacticSet): TacticalMultipliers {
  const matrix = TACTICS.attackVsDefence[mine.attack][theirs.defence];
  const suppression = TACTICS.breakdownVsAttack[theirs.breakdown][mine.attack];
  const myCost = TACTICS.breakdownCost[mine.breakdown];
  const myPlan = TACTICS.gameplan[mine.gameplan];
  const theirPlan = TACTICS.gameplan[theirs.gameplan];
  const shape = TACTICS.attackShape[mine.attack];

  // Gameplan scoring applies to both sides: a defensive side drags the whole
  // scoreline down, not just its own half of it. Taking the mean of the two
  // means one cagey team makes for a tighter match and two make for a dour one.
  const tempo = (weighted(myPlan.scoring) + weighted(theirPlan.scoring)) / 2;

  return {
    scoring: clamp(
      weighted(matrix) * weighted(suppression) * tempo,
      TACTICS.minSwing,
      TACTICS.maxSwing,
    ),
    // Penalties are won off the opposition's indiscipline, so this is priced
    // from what *their* choices cost them, not from what mine buy me.
    penaltyWon: clamp(
      weighted(shape.penaltyWon) *
        weighted(TACTICS.breakdownCost[theirs.breakdown].penaltyConceded) *
        weighted(theirPlan.penaltyConceded),
      TACTICS.minSwing,
      TACTICS.maxSwing,
    ),
    cardRisk: clamp(
      weighted(myCost.cardRisk) * weighted(myPlan.cardRisk),
      TACTICS.minSwing,
      TACTICS.maxSwing,
    ),
    defenceDrag: weighted(myCost.defenceDrag),
    // Through `weighted` like everything else, so influence 0 leaves every
    // gameplan the same baseline spread rather than leaving this one axis
    // live. Matches still have form; the tactical choice stops mattering.
    formSpread: TACTICS.baseFormSpread * weighted(myPlan.formSpread),
    territoryShift: shape.territory * TACTICS.influence,
    setPieceVolume: weighted(shape.setPieceVolume),
  };
}

const ATTACK_OPTIONS = Object.keys(TACTICS.attackVsDefence) as AttackTactic[];

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * The matrix is only rock-paper-scissors if no option is a net win against an
 * opponent picking at random. If a row averaged above 1 you could set that
 * attack every week without reading the opposition; if a column averaged below
 * 1 that defence would be strictly the best one to sit in.
 *
 * So every row and every column must average 1.00. Checked rather than trusted,
 * because a hand-tuned table is easy to unbalance by nudging one cell - the
 * same reason `assertWeightsNormalised` exists for the overall-rating weights.
 *
 * Deliberately scoped to `attackVsDefence`. The breakdown rows are *not*
 * balanced to 1.00, because their asymmetry is paid for in `breakdownCost`
 * rather than inside the matrix.
 */
export function assertMatrixBalanced(tolerance = 0.02): void {
  const rows = Object.entries(TACTICS.attackVsDefence);

  for (const [attack, byDefence] of rows) {
    const rowMean = mean(Object.values(byDefence));
    if (Math.abs(rowMean - 1) > tolerance) {
      throw new Error(
        `Attack tactic '${attack}' averages ${rowMean.toFixed(4)} against a random defence, ` +
          'expected 1. It would be a globally good or bad pick rather than a matchup call.',
      );
    }
  }

  const defences = Object.keys(TACTICS.attackVsDefence.kicking) as (keyof typeof TACTICS.attackVsDefence.kicking)[];
  for (const defence of defences) {
    const columnMean = mean(ATTACK_OPTIONS.map((attack) => TACTICS.attackVsDefence[attack][defence]));
    if (Math.abs(columnMean - 1) > tolerance) {
      throw new Error(
        `Defence tactic '${defence}' concedes ${columnMean.toFixed(4)} against a random attack, ` +
          'expected 1. It would be a globally good or bad pick rather than a matchup call.',
      );
    }
  }
}
