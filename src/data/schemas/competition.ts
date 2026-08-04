import { z } from 'zod';
import { competitionIdSchema } from './ids';

// Rugby bonus-point league scoring, e.g. 4/2/0 with a try bonus and a
// losing bonus - distinct enough from a cup's rules to warrant its own shape.
export const leaguePointsSystemSchema = z.object({
  win: z.number().int().nonnegative(),
  draw: z.number().int().nonnegative(),
  loss: z.number().int().nonnegative(),
  tryBonusThreshold: z.number().int().positive(),
  tryBonusPoints: z.number().int().nonnegative(),
  losingBonusMargin: z.number().int().nonnegative(),
  losingBonusPoints: z.number().int().nonnegative(),
});

export const promotionRelegationRulesSchema = z.object({
  promotionSpots: z.number().int().nonnegative(),
  relegationSpots: z.number().int().nonnegative(),
});

const competitionBaseSchema = z.object({
  id: competitionIdSchema,
  name: z.string(),
  country: z.string(),
});

export const competitionSchema = z.discriminatedUnion('type', [
  competitionBaseSchema.extend({
    type: z.literal('league'),
    pointsSystem: leaguePointsSystemSchema,
    promotionRelegation: promotionRelegationRulesSchema.nullable(),
  }),
  competitionBaseSchema.extend({
    type: z.literal('cup'),
    qualificationCriteria: z.string(),
    drawFormat: z.enum(['knockout', 'group-then-knockout']),
  }),
]);
