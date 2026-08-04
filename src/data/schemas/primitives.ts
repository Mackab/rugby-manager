import { z } from 'zod';

// In-game time. Deliberately not JS Date - real Date is reserved for
// real-world save timestamps (code style guide §4).
export const gameDateSchema = z.object({
  season: z.number().int().nonnegative(),
  day: z.number().int().min(1),
});

// A real calendar day, ISO yyyy-mm-dd. Fixtures follow the real 2025/26
// calendar (design brief v2), but this is a string rather than a JS Date so
// world data stays diffable, serialisable, and free of timezone behaviour.
export const realDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
  message: 'Expected an ISO calendar date, yyyy-mm-dd',
});

/**
 * Playing positions, with close variants grouped (design brief v2): loosehead
 * and tighthead are both PR, the two locks are LO, inside and outside centre
 * are C. A player has exactly one.
 *
 * This is distinct from the shirt a player is picked in - a matchday XV still
 * has 15 numbered jerseys, and covering out of position is normal.
 */
export const positionSchema = z.enum([
  'PR',
  'HK',
  'LO',
  'FL',
  'N8',
  'SH',
  'FH',
  'C',
  'W',
  'FB',
]);

/** Forwards contest the set piece; backs do not. Drives which attributes apply. */
export const unitSchema = z.enum(['forward', 'back']);

/** Attributes run 0-99 (design brief v2). */
export const attributeValueSchema = z.number().int().min(0).max(99);

/**
 * A scouted attribute that isn't fully known yet: a range rather than an exact
 * value (design brief: "revealed attribute ranges").
 */
export const attributeRangeSchema = z
  .object({
    min: attributeValueSchema,
    max: attributeValueSchema,
  })
  .refine((range) => range.min <= range.max, {
    message: 'min must be <= max',
  });
