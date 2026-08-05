import { z } from 'zod';
import { clubIdSchema, competitionIdSchema } from './ids';
import { realDateSchema } from './primitives';

// Rugby bonus-point league scoring, e.g. 4/2/0 with a try bonus and a
// losing bonus. Real points systems per competition (design brief v2), taken
// from published regulations - the values differ between the URC and the Top 14.
export const leaguePointsSystemSchema = z.object({
  win: z.number().int().nonnegative(),
  draw: z.number().int().nonnegative(),
  loss: z.number().int().nonnegative(),
  /**
   * How the try bonus is earned. Not cosmetic - the two rules reward opposite
   * things, and the Top 14 deliberately uses the second.
   *
   * `threshold`: score `tryBonusThreshold` tries or more, win or lose. Rewards
   * attacking rugby on its own terms, and a beaten side can still take
   * something home. Used by the URC and the Premiership (four tries).
   *
   * `difference`: outscore the opposition by `tryBonusThreshold` tries *and*
   * win. Rewards dominance rather than volume, and gives a losing side nothing
   * - which is exactly why the LNR adopted it, to stop a heavy defeat paying
   * two bonus points.
   */
  tryBonusMode: z.enum(['threshold', 'difference']),
  tryBonusThreshold: z.number().int().positive(),
  tryBonusPoints: z.number().int().nonnegative(),
  losingBonusMargin: z.number().int().nonnegative(),
  losingBonusPoints: z.number().int().nonnegative(),
});

export const promotionRelegationRulesSchema = z.object({
  promotionSpots: z.number().int().nonnegative(),
  relegationSpots: z.number().int().nonnegative(),
});

/**
 * How a table separates clubs level on points. Applied in the order the
 * competition lists them, until one of them breaks the tie.
 *
 * `headToHead` is the odd one out: it can only be evaluated against the tied
 * clubs' mutual fixtures, so it re-folds a sub-table rather than reading a
 * column. Everything else is a plain numeric comparison on the row.
 */
export const tiebreakerSchema = z.enum([
  'points',
  'matchesWon',
  'pointsDifference',
  'pointsFor',
  'triesFor',
  'triesDifference',
  'headToHead',
]);

/**
 * The part of a competition that produces a table: a league's regular season,
 * or a cup's pool phase. Both are the same thing - clubs in a group playing
 * each other for points - so they share one shape and one standings function.
 */
export const groupStageSchema = z.object({
  /**
   * Named pools. `null` means one implicit group holding every club whose
   * `leagueCompetitionId` is this competition, which is what a domestic league
   * is; a cup authors its real draw explicitly.
   */
  groups: z
    .array(
      z.object({
        name: z.string(),
        clubIds: z.array(clubIdSchema),
      }),
    )
    .nullable(),
  rounds: z.number().int().positive(),
  /**
   * The real calendar date each round is played on, in round order. The
   * calendar mirrors the real fixture list (design brief v2), so the round
   * weekends are authored even when the pairings within them are generated.
   * `assertWorldIntegrity` requires exactly one date per round.
   */
  roundDates: z.array(realDateSchema),
  pointsSystem: leaguePointsSystemSchema,
  tiebreakers: z.array(tiebreakerSchema).nonempty(),
});

/**
 * One round of a bracket. `ties` is how many matches it holds, so a bracket
 * declares its own shape (8, 4, 2, 1) rather than the loop inferring it.
 */
export const knockoutRoundSchema = z.object({
  /** Display name, e.g. 'Quarter-final'. */
  name: z.string(),
  /** Continues `Fixture.round` numbering past the group stage. */
  round: z.number().int().positive(),
  realDate: realDateSchema,
  ties: z.number().int().positive(),
});

/**
 * The bracket a group stage feeds. Only the *spec* is authored: the fixtures
 * cannot be, because a quarter-final's participants are unknown until the pools
 * finish and `Fixture.homeClubId` is not nullable. The season loop draws them
 * when the feeder stage completes.
 */
export const knockoutStageSchema = z.object({
  /** Clubs entering the bracket, byes included. */
  qualifiers: z.number().int().positive(),
  /**
   * Top seeds that skip the first round and enter at the second.
   *
   * Not a rounding convenience - it is the shape of a real competition. The
   * Top 14 qualifies six: third to sixth contest the barrages and the top two
   * are held back to the semi-finals, which is the reward for finishing first
   * or second. Without this the bracket would have to pretend the top two
   * played a round they did not.
   */
  byes: z.number().int().nonnegative(),
  /**
   * `overall-rank` ranks every club in the competition into one list, which is
   * how a single-table league seeds its playoff. `group-position` ranks by
   * finishing position first and points second, which is how a pool competition
   * seeds - a pool winner outranks every runner-up.
   */
  qualifyBy: z.enum(['overall-rank', 'group-position']),
  /** 1v8, 2v7, 3v6, 4v5 - the only seeding any of the five competitions uses. */
  seeding: z.literal('standard-bracket'),
  homeAdvantageToHigherSeed: z.boolean(),
  rounds: z.array(knockoutRoundSchema).nonempty(),
});

const competitionBaseSchema = z.object({
  id: competitionIdSchema,
  name: z.string(),
  country: z.string(),
  /**
   * The league phase. Nullable so a pure knockout cup is expressible without
   * inventing a one-round group for it.
   */
  groupStage: groupStageSchema.nullable(),
  /** Nullable: a league without a playoff is decided on the table alone. */
  knockoutStage: knockoutStageSchema.nullable(),
});

export const competitionSchema = z.discriminatedUnion('type', [
  competitionBaseSchema.extend({
    type: z.literal('league'),
    promotionRelegation: promotionRelegationRulesSchema.nullable(),
  }),
  competitionBaseSchema.extend({
    type: z.literal('cup'),
    qualificationCriteria: z.string(),
    drawFormat: z.enum(['knockout', 'group-then-knockout']),
  }),
]);
