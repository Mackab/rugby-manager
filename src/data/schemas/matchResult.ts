import { z } from 'zod';
import { clubIdSchema, fixtureIdSchema, matchResultIdSchema, playerIdSchema } from './ids';
import { injurySeveritySchema } from './player';
import { tacticSetSchema } from './tactics';

// Ordered event log. v1 only renders aggregates, but the engine emits the
// full sequence so staged reveal (and future commentary) can be built on
// top without changing the match simulator (code style guide §3).
export const matchEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('kickoff'), minute: z.number().int().nonnegative() }),
  z.object({
    type: z.literal('try'),
    minute: z.number().int().nonnegative(),
    teamClubId: clubIdSchema,
    scorerId: playerIdSchema,
    assistId: playerIdSchema.nullable(),
  }),
  z.object({
    type: z.literal('conversion'),
    minute: z.number().int().nonnegative(),
    teamClubId: clubIdSchema,
    kickerId: playerIdSchema,
    successful: z.boolean(),
  }),
  z.object({
    type: z.literal('penaltyGoal'),
    minute: z.number().int().nonnegative(),
    teamClubId: clubIdSchema,
    kickerId: playerIdSchema,
    successful: z.boolean(),
  }),
  z.object({
    type: z.literal('dropGoal'),
    minute: z.number().int().nonnegative(),
    teamClubId: clubIdSchema,
    kickerId: playerIdSchema,
  }),
  z.object({
    type: z.literal('card'),
    minute: z.number().int().nonnegative(),
    teamClubId: clubIdSchema,
    playerId: playerIdSchema,
    card: z.enum(['yellow', 'red']),
  }),
  z.object({
    type: z.literal('injury'),
    minute: z.number().int().nonnegative(),
    teamClubId: clubIdSchema,
    playerId: playerIdSchema,
    severity: injurySeveritySchema,
  }),
  z.object({
    type: z.literal('substitution'),
    minute: z.number().int().nonnegative(),
    teamClubId: clubIdSchema,
    playerOffId: playerIdSchema,
    playerOnId: playerIdSchema,
  }),
  z.object({ type: z.literal('halftime'), minute: z.number().int().nonnegative() }),
  z.object({ type: z.literal('fulltime'), minute: z.number().int().nonnegative() }),
]);

// Staged reveal phases (design brief: 20' / HT / 60' / FT ticks).
export const matchPhaseScoreSchema = z.object({
  phase: z.enum(['20', 'HT', '60', 'FT']),
  homeScore: z.number().int().nonnegative(),
  awayScore: z.number().int().nonnegative(),
});

export const teamMatchStatsSchema = z.object({
  tries: z.number().int().nonnegative(),
  conversions: z.number().int().nonnegative(),
  penaltyGoals: z.number().int().nonnegative(),
  dropGoals: z.number().int().nonnegative(),
  possessionPercent: z.number().min(0).max(100),
  territoryPercent: z.number().min(0).max(100),
  scrumsWon: z.number().int().nonnegative(),
  scrumsTotal: z.number().int().nonnegative(),
  lineoutsWon: z.number().int().nonnegative(),
  lineoutsTotal: z.number().int().nonnegative(),
  yellowCards: z.number().int().nonnegative(),
  redCards: z.number().int().nonnegative(),
});

/**
 * An injury the match produced. Carries its duration so the season loop can
 * apply it to the player without re-rolling anything (design brief v2: every
 * injury carries a duration in days).
 */
export const generatedInjurySchema = z.object({
  playerId: playerIdSchema,
  daysRemaining: z.number().int().min(1),
  severity: injurySeveritySchema,
});

export const matchResultSchema = z.object({
  id: matchResultIdSchema,
  fixtureId: fixtureIdSchema,
  phaseScores: z.array(matchPhaseScoreSchema),
  home: teamMatchStatsSchema,
  away: teamMatchStatsSchema,
  events: z.array(matchEventSchema),
  /**
   * What each side actually set. Recorded because the tactics an AI club chose
   * are decided inside the simulation and would otherwise be unrecoverable,
   * and a post-match report that can't say what was played is half a report.
   */
  tactics: z.object({ home: tacticSetSchema, away: tacticSetSchema }),
  playerRatings: z.record(playerIdSchema, z.number().min(0).max(10)),
  /** Minutes each player was on the field, for development and fitness. */
  minutesPlayed: z.record(playerIdSchema, z.number().min(0)),
  /**
   * Fitness lost by each player, as a negative delta. The match reports what
   * it cost; applying it to the player is season-loop work.
   */
  fitnessDeltas: z.record(playerIdSchema, z.number()),
  injuriesGenerated: z.array(generatedInjurySchema),
});
