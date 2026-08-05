import { z } from 'zod';
import { clubSchema } from './club';
import { competitionSchema } from './competition';
import { contractSchema } from './contract';
import { fixtureSchema } from './fixture';
import { haltSchema } from './halt';
import {
  clubIdSchema,
  competitionIdSchema,
  contractIdSchema,
  fixtureIdSchema,
  managerIdSchema,
  matchResultIdSchema,
  negotiationOfferIdSchema,
  newsItemIdSchema,
  playerIdSchema,
  saveGameIdSchema,
  scoutReportIdSchema,
  seasonIdSchema,
  staffIdSchema,
} from './ids';
import { managerSchema } from './manager';
import { matchResultSchema } from './matchResult';
import { negotiationOfferSchema } from './negotiationOffer';
import { newsItemSchema } from './news';
import { playerSchema } from './player';
import { gameDateSchema } from './primitives';
import { scoutReportSchema } from './scoutReport';
import { seasonSchema } from './season';
import { staffSchema } from './staff';

// A plain data container - every entity collection keyed by its own id.
export const worldStateSchema = z.object({
  clubs: z.record(clubIdSchema, clubSchema),
  players: z.record(playerIdSchema, playerSchema),
  staff: z.record(staffIdSchema, staffSchema),
  competitions: z.record(competitionIdSchema, competitionSchema),
  seasons: z.record(seasonIdSchema, seasonSchema),
  contracts: z.record(contractIdSchema, contractSchema),
  fixtures: z.record(fixtureIdSchema, fixtureSchema),
  matchResults: z.record(matchResultIdSchema, matchResultSchema),
  negotiationOffers: z.record(negotiationOfferIdSchema, negotiationOfferSchema),
  scoutReports: z.record(scoutReportIdSchema, scoutReportSchema),
  newsItems: z.record(newsItemIdSchema, newsItemSchema),
  managers: z.record(managerIdSchema, managerSchema),
});

export const saveGameSchema = z.object({
  id: saveGameIdSchema,
  // Integer save-format version - every breaking change to world-state
  // shape adds a migration function, never silently breaks old saves
  // (code style guide §6).
  saveVersion: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  // Seeded PRNG state, so a resumed save continues the exact same
  // deterministic sequence (code style guide §5). Constrained to a uint32:
  // the generator coerces with `>>> 0`, so a fractional or negative value
  // here would load without complaint and then diverge from the sequence it
  // claims to resume.
  rngState: z.number().int().min(0).max(0xffffffff),
  currentDate: gameDateSchema,
  /**
   * Why the clock last stopped. Stored rather than recomputed because a halt
   * is a statement about a *transition* - an offer that was answered today, a
   * window that opened today - and a reloaded save has no yesterday to diff
   * against. Cleared and rewritten by each advance.
   */
  halts: z.array(haltSchema),
  managerId: managerIdSchema,
  world: worldStateSchema,
});
