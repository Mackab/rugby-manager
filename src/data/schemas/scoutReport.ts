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
const partialPhysicalAttributesSchema = z
  .object(
    Object.fromEntries(
      Object.keys(physicalAttributesSchema.shape).map((key) => [key, attributeRangeSchema]),
    ),
  )
  .partial();

const partialTechnicalAttributesSchema = z
  .object(
    Object.fromEntries(
      Object.keys(technicalAttributesSchema.shape).map((key) => [key, attributeRangeSchema]),
    ),
  )
  .partial();

const partialMentalAttributesSchema = z
  .object(
    Object.fromEntries(
      Object.keys(mentalAttributesSchema.shape).map((key) => [key, attributeRangeSchema]),
    ),
  )
  .partial();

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
