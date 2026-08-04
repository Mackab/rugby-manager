import { z } from 'zod';
import { playerIdSchema, scoutReportIdSchema, staffIdSchema } from './ids';
import { attributeRangeSchema, attributeValueSchema, gameDateSchema } from './primitives';
import { playerAttributesSchema } from './player';

/**
 * What a scout currently believes about a player, at three levels of
 * confidence. Accuracy improves the longer a scout watches (design brief v2),
 * so early reports give ranges and only a thorough one gives exact numbers.
 */
export const scoutedAttributesSchema = z.discriminatedUnion('knowledge', [
  z.object({
    knowledge: z.literal('rumoured'),
    /** Nothing but a sense of how good he is. */
    estimatedOverall: attributeRangeSchema,
  }),
  z.object({
    knowledge: z.literal('partial'),
    overall: attributeRangeSchema,
    /** Only the attributes watched often enough to have a view on. */
    attributes: z.record(z.string(), attributeRangeSchema),
  }),
  z.object({
    knowledge: z.literal('thorough'),
    overall: attributeValueSchema,
    attributes: playerAttributesSchema,
  }),
]);

export const scoutReportSchema = z.object({
  id: scoutReportIdSchema,
  playerId: playerIdSchema,
  scoutId: staffIdSchema,
  dateFiled: gameDateSchema,
  /**
   * Whether this player's contract is running down - the thing that actually
   * makes him recruitable, since there are no mid-contract transfers.
   */
  contractExpiring: z.boolean(),
  scouted: scoutedAttributesSchema,
});
