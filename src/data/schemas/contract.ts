import { z } from 'zod';
import { clubIdSchema, contractIdSchema, playerIdSchema } from './ids';
import { gameDateSchema } from './primitives';

export const contractSchema = z.object({
  id: contractIdSchema,
  playerId: playerIdSchema,
  clubId: clubIdSchema,
  wagePerWeek: z.number().nonnegative(),
  startDate: gameDateSchema,
  endDate: gameDateSchema,
  releaseClause: z.number().nonnegative().nullable(),
});
