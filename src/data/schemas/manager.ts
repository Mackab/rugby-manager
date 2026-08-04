import { z } from 'zod';
import { clubIdSchema, managerIdSchema } from './ids';
import { gameDateSchema } from './primitives';

export const careerStintSchema = z.object({
  clubId: clubIdSchema,
  startDate: gameDateSchema,
  endDate: gameDateSchema.nullable(),
  outcome: z.enum(['active', 'resigned', 'sacked', 'contract-ended']),
});

export const managerSchema = z.object({
  id: managerIdSchema,
  firstName: z.string(),
  lastName: z.string(),
  clubId: clubIdSchema.nullable(),
  boardConfidence: z.number().min(0).max(100),
  careerHistory: z.array(careerStintSchema),
});
