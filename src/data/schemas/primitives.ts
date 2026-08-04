import { z } from 'zod';

// In-game time. Deliberately not JS Date - real Date is reserved for
// real-world save timestamps (code style guide §4).
export const gameDateSchema = z.object({
  season: z.number().int().nonnegative(),
  day: z.number().int().min(1),
});

// Standard rugby position abbreviations (code style guide §7).
export const positionSchema = z.enum([
  'LH',
  'HK',
  'TH',
  'L4',
  'L5',
  'FL',
  'N8',
  'SH',
  'FH',
  'W',
  'IC',
  'OC',
  'FB',
]);

// Attribute values render on a 1-20 scale (UI guide §7).
export const attributeValueSchema = z.number().int().min(1).max(20);

// Current/potential ability use a wider 1-200 scale, distinct from
// individual 1-20 attributes - the FM-style overall rating.
export const abilityValueSchema = z.number().int().min(1).max(200);
export const abilityRangeSchema = z
  .object({
    min: abilityValueSchema,
    max: abilityValueSchema,
  })
  .refine((range) => range.min <= range.max, {
    message: 'min must be <= max',
  });

export const physicalAttributesSchema = z.object({
  pace: attributeValueSchema,
  acceleration: attributeValueSchema,
  strength: attributeValueSchema,
  stamina: attributeValueSchema,
  agility: attributeValueSchema,
  jumpReach: attributeValueSchema,
});

export const technicalAttributesSchema = z.object({
  passing: attributeValueSchema,
  catching: attributeValueSchema,
  tackling: attributeValueSchema,
  rucking: attributeValueSchema,
  kickingFromHand: attributeValueSchema,
  placeKicking: attributeValueSchema,
  scrummaging: attributeValueSchema,
  lineoutThrowing: attributeValueSchema,
  lineoutJumping: attributeValueSchema,
  offload: attributeValueSchema,
});

export const mentalAttributesSchema = z.object({
  workRate: attributeValueSchema,
  decisionMaking: attributeValueSchema,
  positioning: attributeValueSchema,
  composure: attributeValueSchema,
  leadership: attributeValueSchema,
  discipline: attributeValueSchema,
  determination: attributeValueSchema,
});

export const playerAttributesSchema = z.object({
  physical: physicalAttributesSchema,
  technical: technicalAttributesSchema,
  mental: mentalAttributesSchema,
});

// A scouted attribute that isn't fully known yet: a range rather than an
// exact value (design brief: "revealed attribute ranges").
export const attributeRangeSchema = z
  .object({
    min: attributeValueSchema,
    max: attributeValueSchema,
  })
  .refine((range) => range.min <= range.max, {
    message: 'min must be <= max',
  });
