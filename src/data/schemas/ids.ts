// Branded ID schemas. Branding via Zod's .brand() means the inferred
// TypeScript types (see /engine/types.ts) cannot be cross-assigned - a
// ClubId cannot be passed where a PlayerId is expected, even though both
// are plain strings at runtime.
import { z } from 'zod';

export const playerIdSchema = z.string().brand<'PlayerId'>();
export const staffIdSchema = z.string().brand<'StaffId'>();
export const clubIdSchema = z.string().brand<'ClubId'>();
export const competitionIdSchema = z.string().brand<'CompetitionId'>();
export const contractIdSchema = z.string().brand<'ContractId'>();
export const fixtureIdSchema = z.string().brand<'FixtureId'>();
export const matchResultIdSchema = z.string().brand<'MatchResultId'>();
export const transferOfferIdSchema = z.string().brand<'TransferOfferId'>();
export const scoutReportIdSchema = z.string().brand<'ScoutReportId'>();
export const managerIdSchema = z.string().brand<'ManagerId'>();
export const saveGameIdSchema = z.string().brand<'SaveGameId'>();
