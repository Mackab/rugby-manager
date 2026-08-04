import { z } from 'zod';
import { clubIdSchema, competitionIdSchema, fixtureIdSchema, matchResultIdSchema } from './ids';
import { gameDateSchema } from './primitives';

export const fixtureStatusSchema = z.enum(['scheduled', 'played', 'postponed']);

export const fixtureSchema = z.object({
  id: fixtureIdSchema,
  competitionId: competitionIdSchema,
  round: z.number().int().positive(),
  date: gameDateSchema,
  homeClubId: clubIdSchema,
  awayClubId: clubIdSchema,
  status: fixtureStatusSchema,
  resultId: matchResultIdSchema.nullable(),
});
