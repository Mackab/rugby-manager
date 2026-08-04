import { z } from 'zod';
import { clubIdSchema, competitionIdSchema, fixtureIdSchema, matchResultIdSchema } from './ids';
import { gameDateSchema, realDateSchema } from './primitives';

export const fixtureStatusSchema = z.enum(['scheduled', 'played', 'postponed']);

export const fixtureSchema = z.object({
  id: fixtureIdSchema,
  competitionId: competitionIdSchema,
  round: z.number().int().positive(),
  /**
   * The real calendar date the match is played on - fixtures mirror the real
   * fixture list (design brief v2). This is what world data authors.
   */
  realDate: realDateSchema,
  /**
   * The same day expressed on the game clock. Derived from `realDate` against
   * the season anchor by `loadWorld`, and cross-checked by
   * `assertWorldIntegrity`, so the two representations cannot drift apart.
   */
  date: gameDateSchema,
  homeClubId: clubIdSchema,
  awayClubId: clubIdSchema,
  status: fixtureStatusSchema,
  resultId: matchResultIdSchema.nullable(),
});
