import { z } from 'zod';
import { clubIdSchema, competitionIdSchema, fixtureIdSchema, matchResultIdSchema } from './ids';
import { gameDateSchema, realDateSchema } from './primitives';

export const fixtureStatusSchema = z.enum(['scheduled', 'played', 'postponed']);

/**
 * Which part of a competition a fixture belongs to. Only `group` fixtures count
 * towards a table; a knockout tie is worth no league points to anyone.
 */
export const fixtureStageSchema = z.enum(['group', 'knockout']);

export const fixtureSchema = z.object({
  id: fixtureIdSchema,
  competitionId: competitionIdSchema,
  round: z.number().int().positive(),
  stage: fixtureStageSchema,
  /**
   * Which pool of the competition's group stage this counts towards. `null` for
   * knockout ties, and for a league whose group stage is the single implicit
   * group (`groupStage.groups === null`).
   */
  groupName: z.string().nullable(),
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
