import { z } from 'zod';
import { clubIdSchema, playerIdSchema, transferOfferIdSchema } from './ids';
import { gameDateSchema } from './primitives';

const transferOfferBaseSchema = z.object({
  id: transferOfferIdSchema,
  playerId: playerIdSchema,
  fromClubId: clubIdSchema,
  toClubId: clubIdSchema,
  fee: z.number().nonnegative(),
});

export const transferOfferSchema = z.discriminatedUnion('status', [
  transferOfferBaseSchema.extend({ status: z.literal('pending') }),
  transferOfferBaseSchema.extend({ status: z.literal('accepted'), agreedDate: gameDateSchema }),
  transferOfferBaseSchema.extend({ status: z.literal('rejected'), reason: z.string() }),
  transferOfferBaseSchema.extend({
    status: z.literal('countered'),
    counterFee: z.number().nonnegative(),
  }),
  transferOfferBaseSchema.extend({ status: z.literal('withdrawn') }),
]);
