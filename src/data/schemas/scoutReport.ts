import { z } from 'zod';
import { playerIdSchema, scoutReportIdSchema } from './ids';
import {
  abilityRangeSchema,
  abilityValueSchema,
  attributeRangeSchema,
  gameDateSchema,
  mentalAttributesSchema,
  physicalAttributesSchema,
  technicalAttributesSchema,
} from './primitives';

// Ranged/partial equivalents of the full attribute groups, used while
// knowledge of a player is incomplete (design brief: "revealed attribute
// ranges").
//
// The mapped return type matters: going through a bare Object.fromEntries
// widens the shape to Record<string, ...>, which silently accepts misspelled
// attribute names at both compile time and runtime.
type RangesOf<T extends z.ZodRawShape> = { [K in keyof T]: typeof attributeRangeSchema };

function rangesOf<T extends z.ZodRawShape>(shape: T): RangesOf<T> {
  return Object.fromEntries(
    Object.keys(shape).map((key) => [key, attributeRangeSchema]),
  ) as RangesOf<T>;
}

const partialPhysicalAttributesSchema = z.object(rangesOf(physicalAttributesSchema.shape)).partial();
const partialTechnicalAttributesSchema = z
  .object(rangesOf(technicalAttributesSchema.shape))
  .partial();
const partialMentalAttributesSchema = z.object(rangesOf(mentalAttributesSchema.shape)).partial();

export const scoutedAttributesSchema = z.discriminatedUnion('knowledge', [
  z.object({
    knowledge: z.literal('rumoured'),
    estimatedAbility: abilityRangeSchema,
  }),
  z.object({
    knowledge: z.literal('partial'),
    ability: abilityRangeSchema,
    attributes: z.object({
      physical: partialPhysicalAttributesSchema,
      technical: partialTechnicalAttributesSchema,
      mental: partialMentalAttributesSchema,
    }),
  }),
  z.object({
    knowledge: z.literal('thorough'),
    ability: abilityValueSchema,
    attributes: z.object({
      physical: physicalAttributesSchema,
      technical: technicalAttributesSchema,
      mental: mentalAttributesSchema,
    }),
  }),
]);

export const scoutReportSchema = z.object({
  id: scoutReportIdSchema,
  playerId: playerIdSchema,
  scoutName: z.string(),
  dateFiled: gameDateSchema,
  scouted: scoutedAttributesSchema,
});
