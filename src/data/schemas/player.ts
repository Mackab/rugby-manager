import { z } from 'zod';
import { clubIdSchema, playerIdSchema } from './ids';
import { abilityValueSchema, playerAttributesSchema, positionSchema } from './primitives';

export const playerInjuryStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('fit') }),
  z.object({
    status: z.literal('injured'),
    description: z.string(),
    daysRemaining: z.number().int().nonnegative(),
    severity: z.enum(['minor', 'moderate', 'severe']),
  }),
]);

// Last-5 match form, most recent first (UI guide §7: "form pips").
export const matchFormResultSchema = z.enum(['W', 'D', 'L']);

export const playerSchema = z.object({
  id: playerIdSchema,
  firstName: z.string(),
  lastName: z.string(),
  age: z.number().int().positive(),
  nationality: z.string(),
  positions: z.array(positionSchema).min(1),
  attributes: playerAttributesSchema,
  currentAbility: abilityValueSchema,
  potentialAbility: abilityValueSchema,
  fatigue: z.number().min(0).max(100),
  morale: z.number().min(0).max(100),
  injury: playerInjuryStatusSchema,
  clubId: clubIdSchema.nullable(),
  isRegen: z.boolean(),
  form: z.array(matchFormResultSchema).max(5),
});
