import { z } from 'zod';
import { clubIdSchema, playerIdSchema } from './ids';
import { attributeValueSchema, positionSchema } from './primitives';

// Six attributes every player has, whatever he plays (design brief v2).
const generalAttributesShape = {
  stamina: attributeValueSchema,
  speed: attributeValueSchema,
  strength: attributeValueSchema,
  intelligence: attributeValueSchema,
  defence: attributeValueSchema,
  tackling: attributeValueSchema,
};

/**
 * Attributes split by unit rather than every player carrying every field.
 * A back has no scrummaging rating because he never scrummages - modelling it
 * as a discriminated union means reading one is a compile error rather than a
 * meaningless zero (code style guide §4).
 */
export const playerAttributesSchema = z.discriminatedUnion('unit', [
  z.object({
    ...generalAttributesShape,
    unit: z.literal('forward'),
    scrummaging: attributeValueSchema,
    lineout: attributeValueSchema,
    carrying: attributeValueSchema,
    breakdown: attributeValueSchema,
  }),
  z.object({
    ...generalAttributesShape,
    unit: z.literal('back'),
    passing: attributeValueSchema,
    kicking: attributeValueSchema,
    ballHandling: attributeValueSchema,
  }),
]);

/**
 * Severity is a label for the UI; `daysRemaining` is what the game actually
 * runs on. Every injury carries a duration (design brief v2) - the mechanism
 * of injury is deliberately unmodelled.
 */
export const injurySeveritySchema = z.enum(['knock', 'minor', 'moderate', 'serious']);

export const injurySchema = z.object({
  daysRemaining: z.number().int().min(1),
  severity: injurySeveritySchema,
});

export const playerSchema = z.object({
  id: playerIdSchema,
  firstName: z.string(),
  lastName: z.string(),
  age: z.number().int().positive(),
  nationality: z.string(),
  // Auto-assigned from attributes at generation, but always overridable.
  position: positionSchema,
  attributes: playerAttributesSchema,
  /** Ceiling on the same 0-99 scale the derived overall rating uses. */
  potential: attributeValueSchema,
  /**
   * Persistent condition, 0-100. Drops after matches and recovers between
   * them. Distinct from in-match Energy, which is never persisted.
   */
  fitness: z.number().min(0).max(100),
  /** null when available; otherwise counts down to a return date. */
  injury: injurySchema.nullable(),
  /**
   * Union the player would be released to during an international window,
   * e.g. 'Ireland'. null for players nobody calls up.
   */
  internationalEligibility: z.string().nullable(),
  clubId: clubIdSchema.nullable(),
});
