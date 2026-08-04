import { z } from 'zod';
import { clubIdSchema, contractIdSchema, playerIdSchema, staffIdSchema } from './ids';
import { gameDateSchema } from './primitives';

/**
 * Contracts cover players and staff alike - all four staff categories are
 * hireable and firable on contracts (design brief v2). A discriminated union
 * rather than two nullable id fields, so a contract cannot name both or
 * neither.
 */
export const contractSubjectSchema = z.discriminatedUnion('subjectType', [
  z.object({ subjectType: z.literal('player'), playerId: playerIdSchema }),
  z.object({ subjectType: z.literal('staff'), staffId: staffIdSchema }),
]);

export const contractSchema = z.object({
  id: contractIdSchema,
  subject: contractSubjectSchema,
  clubId: clubIdSchema,
  wagePerWeek: z.number().nonnegative(),
  startDate: gameDateSchema,
  endDate: gameDateSchema,
});
