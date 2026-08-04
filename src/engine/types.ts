// Domain types - the single source of truth other code imports from
// (code style guide §4). Shapes are defined once as Zod schemas in
// /data/schemas and re-exported here via z.infer, so schema and type
// cannot drift (code style guide §6).
import type { z } from 'zod';
import type {
  abilityRangeSchema,
  abilityValueSchema,
  attributeRangeSchema,
  attributeValueSchema,
  boardExpectationSchema,
  careerStintSchema,
  clubFacilitiesSchema,
  clubIdSchema,
  clubSchema,
  coachingAttributesSchema,
  coachSpecialitySchema,
  competitionIdSchema,
  competitionSchema,
  contractIdSchema,
  contractSchema,
  fixtureIdSchema,
  fixtureSchema,
  fixtureStatusSchema,
  gameDateSchema,
  leaguePointsSystemSchema,
  managerIdSchema,
  managerSchema,
  matchEventSchema,
  matchFormResultSchema,
  matchPhaseScoreSchema,
  matchResultIdSchema,
  matchResultSchema,
  medicalAttributesSchema,
  mentalAttributesSchema,
  physicalAttributesSchema,
  playerAttributesSchema,
  playerIdSchema,
  playerInjuryStatusSchema,
  playerSchema,
  positionSchema,
  promotionRelegationRulesSchema,
  saveGameIdSchema,
  saveGameSchema,
  scoutedAttributesSchema,
  scoutingAttributesSchema,
  scoutReportIdSchema,
  scoutReportSchema,
  staffIdSchema,
  staffSchema,
  teamMatchStatsSchema,
  technicalAttributesSchema,
  transferOfferIdSchema,
  transferOfferSchema,
  worldStateSchema,
} from '../data/schemas';

// --- Branded IDs ---
export type PlayerId = z.infer<typeof playerIdSchema>;
export type StaffId = z.infer<typeof staffIdSchema>;
export type ClubId = z.infer<typeof clubIdSchema>;
export type CompetitionId = z.infer<typeof competitionIdSchema>;
export type ContractId = z.infer<typeof contractIdSchema>;
export type FixtureId = z.infer<typeof fixtureIdSchema>;
export type MatchResultId = z.infer<typeof matchResultIdSchema>;
export type TransferOfferId = z.infer<typeof transferOfferIdSchema>;
export type ScoutReportId = z.infer<typeof scoutReportIdSchema>;
export type ManagerId = z.infer<typeof managerIdSchema>;
export type SaveGameId = z.infer<typeof saveGameIdSchema>;

// --- Shared primitives ---
export type GameDate = z.infer<typeof gameDateSchema>;
export type Position = z.infer<typeof positionSchema>;
export type AttributeValue = z.infer<typeof attributeValueSchema>;
export type AttributeRange = z.infer<typeof attributeRangeSchema>;
export type AbilityValue = z.infer<typeof abilityValueSchema>;
export type AbilityRange = z.infer<typeof abilityRangeSchema>;
export type PhysicalAttributes = z.infer<typeof physicalAttributesSchema>;
export type TechnicalAttributes = z.infer<typeof technicalAttributesSchema>;
export type MentalAttributes = z.infer<typeof mentalAttributesSchema>;
export type PlayerAttributes = z.infer<typeof playerAttributesSchema>;
export type MatchFormResult = z.infer<typeof matchFormResultSchema>;

// --- Player ---
export type PlayerInjuryStatus = z.infer<typeof playerInjuryStatusSchema>;
export type Player = z.infer<typeof playerSchema>;

// --- Staff ---
export type CoachSpeciality = z.infer<typeof coachSpecialitySchema>;
export type CoachingAttributes = z.infer<typeof coachingAttributesSchema>;
export type ScoutingAttributes = z.infer<typeof scoutingAttributesSchema>;
export type MedicalAttributes = z.infer<typeof medicalAttributesSchema>;
export type Staff = z.infer<typeof staffSchema>;

// --- Club ---
export type BoardExpectation = z.infer<typeof boardExpectationSchema>;
export type ClubFacilities = z.infer<typeof clubFacilitiesSchema>;
export type Club = z.infer<typeof clubSchema>;

// --- Competition ---
export type LeaguePointsSystem = z.infer<typeof leaguePointsSystemSchema>;
export type PromotionRelegationRules = z.infer<typeof promotionRelegationRulesSchema>;
export type Competition = z.infer<typeof competitionSchema>;

// --- Contract ---
export type Contract = z.infer<typeof contractSchema>;

// --- Fixture ---
export type FixtureStatus = z.infer<typeof fixtureStatusSchema>;
export type Fixture = z.infer<typeof fixtureSchema>;

// --- Match result ---
export type MatchEvent = z.infer<typeof matchEventSchema>;
export type MatchPhaseScore = z.infer<typeof matchPhaseScoreSchema>;
export type TeamMatchStats = z.infer<typeof teamMatchStatsSchema>;
export type MatchResult = z.infer<typeof matchResultSchema>;

// --- Transfers ---
export type TransferOffer = z.infer<typeof transferOfferSchema>;

// --- Scouting ---
export type ScoutedAttributes = z.infer<typeof scoutedAttributesSchema>;
export type ScoutReport = z.infer<typeof scoutReportSchema>;

// --- Manager ---
export type CareerStint = z.infer<typeof careerStintSchema>;
export type Manager = z.infer<typeof managerSchema>;

// --- Save data ---
export type WorldState = z.infer<typeof worldStateSchema>;
export type SaveGame = z.infer<typeof saveGameSchema>;
