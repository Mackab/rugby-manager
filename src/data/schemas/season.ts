import { z } from 'zod';
import { competitionIdSchema, seasonIdSchema } from './ids';
import { realDateSchema } from './primitives';

/**
 * A period when clubs release internationally eligible players. Leagues keep
 * playing through these windows, which is what makes squad depth matter
 * (design brief v2).
 *
 * Stored as inclusive game-day bounds rather than real dates, because the
 * clock runs on days and this is checked every time a squad is picked.
 */
export const internationalWindowSchema = z
  .object({
    name: z.string(),
    startDay: z.number().int().min(1),
    endDay: z.number().int().min(1),
  })
  .refine((window) => window.startDay <= window.endDay, {
    message: 'startDay must be <= endDay',
  });

/**
 * One playable season. Seasons are swappable data folders, so 24/25 or 26/27
 * can be added without code changes (design brief v2).
 *
 * `startRealDate` anchors day 1, so converting between `GameDate.day` and a
 * real calendar date is a pure offset. Day 1 is the start of pre-season, two
 * months before the opener, because that is where a playthrough begins.
 */
export const seasonSchema = z
  .object({
    id: seasonIdSchema,
    /** Display label, e.g. "2025/26". */
    label: z.string(),
    /** Matches `GameDate.season`, so the clock can find its own season. */
    seasonNumber: z.number().int().nonnegative(),
    startRealDate: realDateSchema,
    endRealDate: realDateSchema,
    competitionIds: z.array(competitionIdSchema),
    internationalWindows: z.array(internationalWindowSchema),
  })
  .refine((season) => season.startRealDate <= season.endRealDate, {
    message: 'startRealDate must be on or before endRealDate',
  });
