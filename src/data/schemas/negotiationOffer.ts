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
 * The terms are wage, contract length, start date and response time. The
 * target goes away and responds after a delay rather than on the spot, so the
 * offer records when it was made, how long the club is prepared to wait, and
 * when the target will actually make his mind up.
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
  /**
   * How long the club gives the target to answer - a term the club sets, not
   * something the engine decides. Squeezing a wanted player for a fast answer
   * risks the offer lapsing before he has made up his mind; a long window
   * leaves room for a rival to outbid you.
   */
  responseDeadlineDays: z.number().int().min(1),
  /** `offeredDate` + `responseDeadlineDays`. The offer lapses on this day. */
  responseDueDate: gameDateSchema,
  /**
   * When the target will actually answer. Hidden from the club - the UI shows
   * the deadline it set, never this.
   *
   * Fixed when the offer is made rather than recomputed on demand, because it
   * derives from the target's standing, and standing drifts as he develops:
   * recomputing would quietly move the date mid-negotiation.
   */
  decisionDate: gameDateSchema,
});

export const negotiationOfferSchema = z.discriminatedUnion('status', [
  negotiationOfferBaseSchema.extend({ status: z.literal('pending') }),
  negotiationOfferBaseSchema.extend({
    status: z.literal('accepted'),
    respondedDate: gameDateSchema,
  }),
  /**
   * Accepted and since turned into a contract. Terminal, and the reason
   * applying signings is idempotent: a signed offer is never looked at again,
   * and the negotiation stays in the record rather than being deleted.
   */
  negotiationOfferBaseSchema.extend({
    status: z.literal('signed'),
    respondedDate: gameDateSchema,
    signedDate: gameDateSchema,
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
