import { z } from 'zod';
import { clubIdSchema, competitionIdSchema, playerIdSchema, staffIdSchema } from './ids';

// Real kit colors, carried through the interface (UI guide §3).
const hexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

export const boardExpectationSchema = z.enum([
  'relegation-battle',
  'mid-table',
  'top-half',
  'title-challenge',
  'trophy-required',
]);

export const clubFacilitiesSchema = z.object({
  training: z.number().int().min(1).max(20),
  youth: z.number().int().min(1).max(20),
  medical: z.number().int().min(1).max(20),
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
  budget: z.object({
    transfer: z.number().nonnegative(),
    wageRemaining: z.number().nonnegative(),
  }),
  reputation: z.number().int().min(1).max(20),
  boardExpectation: boardExpectationSchema,
  facilities: clubFacilitiesSchema,
  squadPlayerIds: z.array(playerIdSchema),
  staffIds: z.array(staffIdSchema),
});
