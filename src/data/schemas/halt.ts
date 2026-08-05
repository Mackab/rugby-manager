import { z } from 'zod';
import {
  contractIdSchema,
  fixtureIdSchema,
  negotiationOfferIdSchema,
  playerIdSchema,
  scoutReportIdSchema,
  seasonIdSchema,
} from './ids';
import { injurySeveritySchema } from './player';

// Why the clock stopped.
//
// The game runs on a day-by-day clock advanced by a single button, and it runs
// silently until it hits one of these (design brief v2, core loop). This union
// is that list and nothing else - "anything not on this list passes without
// stopping" is the rhythm of the game, so adding a variant here is a design
// decision, not a convenience.
//
// Halts are detected by diffing the world either side of a day rather than by
// flags stored on the entities they concern. A stored "already notified" bit is
// a second truth that has to be cleared correctly on every path that could
// re-raise it; a diff cannot get out of step with what actually changed.

export const haltSchema = z.discriminatedUnion('type', [
  /** Your own match day. The loop stops *before* simulating it. */
  z.object({
    type: z.literal('own-match-day'),
    fixtureId: fixtureIdSchema,
  }),

  /**
   * A contract offer receiving a response - either one your club made, or one
   * of your own players answering a rival. Losing a man is news too.
   */
  z.object({
    type: z.literal('offer-answered'),
    offerId: negotiationOfferIdSchema,
    outcome: z.enum(['accepted', 'rejected', 'expired']),
  }),

  /**
   * A scout report completing. Nothing raises this yet: `ScoutReport` is
   * modelled but scouting behaviour is its own phase. The variant exists
   * because the brief lists it as a halt condition, and adding it later would
   * touch this union and every exhaustive switch over it anyway.
   */
  z.object({
    type: z.literal('scout-report'),
    reportId: scoutReportIdSchema,
  }),

  /** One of your players getting injured. */
  z.object({
    type: z.literal('player-injured'),
    playerId: playerIdSchema,
    daysRemaining: z.number().int().min(1),
    severity: injurySeveritySchema,
  }),

  /** The start or end of an international window. */
  z.object({
    type: z.literal('international-window'),
    window: z.string(),
    edge: z.enum(['start', 'end']),
  }),

  /**
   * A contract of yours entering its final months. "Final months" means the
   * same thing here as it does in the market - `MARKET.approachWindowDays` -
   * so the day you are warned is the day rivals may approach him.
   */
  z.object({
    type: z.literal('contract-expiring'),
    contractId: contractIdSchema,
  }),

  z.object({
    type: z.literal('season-end'),
    seasonId: seasonIdSchema,
  }),
]);
