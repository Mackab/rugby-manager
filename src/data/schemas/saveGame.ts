import { z } from 'zod';
import { clubSchema } from './club';
import { competitionSchema } from './competition';
import { contractSchema } from './contract';
import { fixtureSchema } from './fixture';
import {
  clubIdSchema,
  competitionIdSchema,
  contractIdSchema,
  fixtureIdSchema,
  managerIdSchema,
  matchResultIdSchema,
  playerIdSchema,
  saveGameIdSchema,
  scoutReportIdSchema,
  transferOfferIdSchema,
} from './ids';
import { managerSchema } from './manager';
import { matchResultSchema } from './matchResult';
import { playerSchema } from './player';
import { gameDateSchema } from './primitives';
import { scoutReportSchema } from './scoutReport';
import { transferOfferSchema } from './transferOffer';

// A plain data container - no season/calendar logic lives here, that's a
// later phase. This is just every entity collection keyed by its own id.
export const worldStateSchema = z.object({
  clubs: z.record(clubIdSchema, clubSchema),
  players: z.record(playerIdSchema, playerSchema),
  competitions: z.record(competitionIdSchema, competitionSchema),
  contracts: z.record(contractIdSchema, contractSchema),
  fixtures: z.record(fixtureIdSchema, fixtureSchema),
  matchResults: z.record(matchResultIdSchema, matchResultSchema),
  transferOffers: z.record(transferOfferIdSchema, transferOfferSchema),
  scoutReports: z.record(scoutReportIdSchema, scoutReportSchema),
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
  // deterministic sequence (code style guide §5).
  rngState: z.number(),
  currentDate: gameDateSchema,
  managerId: managerIdSchema,
  world: worldStateSchema,
});
