import { z } from 'zod';
import { clubIdSchema, staffIdSchema } from './ids';
import { attributeValueSchema } from './primitives';

// Non-playing staff, in the four categories the brief hires and fires:
// coaches, fitness trainers, physiotherapists, scouts.
//
// Role is a discriminated union rather than a flat enum with every attribute
// optional, because a scout's judgement ratings and a physio's treatment
// ratings have nothing to do with each other - separate variants mean an
// exhaustive switch can only read the attributes that actually apply
// (code style guide §4).

export const coachSpecialitySchema = z.enum(['head', 'attack', 'defence', 'set-piece']);

export const coachingAttributesSchema = z.object({
  attack: attributeValueSchema,
  defence: attributeValueSchema,
  setPiece: attributeValueSchema,
  technical: attributeValueSchema,
  manManagement: attributeValueSchema,
});

/** Fitness trainers drive conditioning gains and fitness recovery. */
export const fitnessAttributesSchema = z.object({
  conditioning: attributeValueSchema,
  recovery: attributeValueSchema,
});

/** Physiotherapist quality shortens injury recovery (design brief v2). */
export const medicalAttributesSchema = z.object({
  treatment: attributeValueSchema,
  injuryPrevention: attributeValueSchema,
});

export const scoutingAttributesSchema = z.object({
  judgingAbility: attributeValueSchema,
  judgingPotential: attributeValueSchema,
  regionKnowledge: attributeValueSchema,
});

const staffBaseSchema = z.object({
  id: staffIdSchema,
  firstName: z.string(),
  lastName: z.string(),
  age: z.number().int().positive(),
  nationality: z.string(),
  clubId: clubIdSchema.nullable(),
});

export const staffSchema = z.discriminatedUnion('role', [
  staffBaseSchema.extend({
    role: z.literal('coach'),
    speciality: coachSpecialitySchema,
    coaching: coachingAttributesSchema,
  }),
  staffBaseSchema.extend({
    role: z.literal('fitnessTrainer'),
    fitness: fitnessAttributesSchema,
  }),
  staffBaseSchema.extend({
    role: z.literal('physio'),
    medical: medicalAttributesSchema,
  }),
  staffBaseSchema.extend({
    role: z.literal('scout'),
    scouting: scoutingAttributesSchema,
    /** The scout's background region, not a current posting. */
    homeRegion: z.string(),
  }),
]);
