import { z } from 'zod';
import { clubIdSchema, staffIdSchema } from './ids';
import { attributeValueSchema } from './primitives';

// Non-playing staff. Role is a discriminated union rather than a flat enum
// with every attribute optional, because a scout's judgement ratings and a
// physio's treatment ratings have nothing to do with each other - keeping
// them in separate variants means an exhaustive switch can only read the
// attributes that actually apply (code style guide §4).

export const coachSpecialitySchema = z.enum([
  'head',
  'attack',
  'defence',
  'set-piece',
  'fitness',
]);

export const coachingAttributesSchema = z.object({
  attack: attributeValueSchema,
  defence: attributeValueSchema,
  setPiece: attributeValueSchema,
  fitness: attributeValueSchema,
  manManagement: attributeValueSchema,
});

export const scoutingAttributesSchema = z.object({
  judgingPlayerAbility: attributeValueSchema,
  judgingPlayerPotential: attributeValueSchema,
  regionKnowledge: attributeValueSchema,
});

export const medicalAttributesSchema = z.object({
  physiotherapy: attributeValueSchema,
  injuryPrevention: attributeValueSchema,
});

const staffBaseSchema = z.object({
  id: staffIdSchema,
  firstName: z.string(),
  lastName: z.string(),
  age: z.number().int().positive(),
  nationality: z.string(),
  clubId: clubIdSchema.nullable(),
  reputation: z.number().int().min(1).max(20),
});

export const staffSchema = z.discriminatedUnion('role', [
  staffBaseSchema.extend({
    role: z.literal('coach'),
    speciality: coachSpecialitySchema,
    coaching: coachingAttributesSchema,
  }),
  staffBaseSchema.extend({
    role: z.literal('scout'),
    scouting: scoutingAttributesSchema,
    // Region a scout knows best. Assignments themselves are Phase 3 - this
    // is the scout's background, not their current posting.
    homeRegion: z.string(),
  }),
  staffBaseSchema.extend({
    role: z.literal('physio'),
    medical: medicalAttributesSchema,
  }),
]);
