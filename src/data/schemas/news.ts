import { z } from 'zod';
import { newsItemIdSchema } from './ids';
import { gameDateSchema } from './primitives';

/**
 * Weekly reports covering matches played, plus the events that halt the
 * clock. Tone is flavoured by the manager's chosen background - an
 * inexperienced coach losing is written up differently to a decorated one
 * (design brief v2) - so the text is generated, not authored as content.
 */
export const newsItemTypeSchema = z.enum([
  'match-report',
  'injury',
  'contract',
  'scout-report',
  'season',
]);

export const newsItemSchema = z.object({
  id: newsItemIdSchema,
  date: gameDateSchema,
  type: newsItemTypeSchema,
  headline: z.string(),
  body: z.string(),
});
