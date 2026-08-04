import { z } from 'zod';
import { clubIdSchema, negotiationOfferIdSchema } from './ids';
import { contractSubjectSchema } from './contract';
import { gameDateSchema } from './primitives';

/**
 * An offer of terms to a player or staff member.
 *
 * Rugby's actual model, per design brief v2: there are no transfer fees and
 * no mid-contract transfers. Players become available when their contracts
 * expire, and pre-contract agreements are signed in advance - so an offer is
 * made to the *person*, not negotiated with a selling club, and it carries a
 * start date that may be months away.
 *
 * The target goes away and responds after a delay, which is why the offer
 * records both when it was made and when an answer is due.
 */
const negotiationOfferBaseSchema = z.object({
  id: negotiationOfferIdSchema,
  subject: contractSubjectSchema,
  /** The club making the offer. */
  clubId: clubIdSchema,
  wagePerWeek: z.number().nonnegative(),
  lengthSeasons: z.number().int().min(1),
  /** When the proposed contract would begin. */
  startDate: gameDateSchema,
  offeredDate: gameDateSchema,
  /** The offer lapses if no answer has arrived by this date. */
  responseDueDate: gameDateSchema,
});

export const negotiationOfferSchema = z.discriminatedUnion('status', [
  negotiationOfferBaseSchema.extend({ status: z.literal('pending') }),
  negotiationOfferBaseSchema.extend({
    status: z.literal('accepted'),
    respondedDate: gameDateSchema,
  }),
  negotiationOfferBaseSchema.extend({
    status: z.literal('rejected'),
    respondedDate: gameDateSchema,
    reason: z.string(),
  }),
  /** The deadline passed without an answer. */
  negotiationOfferBaseSchema.extend({ status: z.literal('expired') }),
  negotiationOfferBaseSchema.extend({ status: z.literal('withdrawn') }),
]);
