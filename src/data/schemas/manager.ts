import { z } from 'zod';
import { clubIdSchema, managerIdSchema } from './ids';

/**
 * The manager's rugby background. Affects only how the news feed writes about
 * him (design brief v2) - it carries no simulation weight.
 *
 * The brief asks for "rugby background" without enumerating the options, so
 * these four are a first pass chosen to give the news generator distinct
 * voices to write in.
 */
export const managerBackgroundSchema = z.enum([
  'former-international',
  'former-professional',
  'coaching-badges',
  'analyst',
]);

export const managerSchema = z.object({
  id: managerIdSchema,
  firstName: z.string(),
  lastName: z.string(),
  age: z.number().int().positive(),
  nationality: z.string(),
  background: managerBackgroundSchema,
  clubId: clubIdSchema.nullable(),
});
