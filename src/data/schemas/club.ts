import { z } from 'zod';
import { clubIdSchema, competitionIdSchema, playerIdSchema, staffIdSchema } from './ids';
import { attributeValueSchema } from './primitives';
import { trainingScheduleSchema } from './training';

// Real kit colors, carried through the interface (UI guide §3).
const hexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

/**
 * Facilities are retained as schema fields but nothing reads them in v1 -
 * club star ratings for performance and facilities are explicitly out of
 * scope (design brief v2). Kept so the data doesn't have to be re-authored
 * when they are wired up.
 */
export const clubFacilitiesSchema = z.object({
  training: attributeValueSchema,
  youth: attributeValueSchema,
  medical: attributeValueSchema,
});

export const clubSchema = z.object({
  id: clubIdSchema,
  name: z.string(),
  shortCode: z.string().min(2).max(4),
  // The club's home league. Cup participation is derived from qualification
  // rules each season, so it is deliberately not stored here.
  leagueCompetitionId: competitionIdSchema,
  colorPrimary: hexColorSchema,
  colorSecondary: hexColorSchema,
  /**
   * The only constraint on recruitment is club finances - there is no salary
   * cap and no squad size limit (design brief v2). Wages are weekly
   * throughout, matching `Contract.wagePerWeek`.
   */
  finances: z.object({
    wageBudgetPerWeek: z.number().nonnegative(),
    availableFunds: z.number().nonnegative(),
  }),
  facilities: clubFacilitiesSchema,
  /** Retained, unwired in v1 - see `clubFacilitiesSchema`. */
  reputation: attributeValueSchema,
  /**
   * The standing training schedule. Every club carries one, not just the
   * managed club: AI squads develop on the same code path, and a development
   * slice has to know which drills a player has been running.
   */
  training: trainingScheduleSchema,
  squadPlayerIds: z.array(playerIdSchema),
  staffIds: z.array(staffIdSchema),
});
