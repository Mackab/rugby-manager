// Domain types - the single source of truth other code imports from
// (code style guide §4). Shapes are defined once as Zod schemas in
// /data/schemas and re-exported here via z.infer, so schema and type
// cannot drift (code style guide §6).
import type { z } from 'zod';
import type {
  attackTacticSchema,
  attributeRangeSchema,
  attributeValueSchema,
  backDrillSchema,
  breakdownTacticSchema,
  clubFacilitiesSchema,
  clubIdSchema,
  clubSchema,
  coachingAttributesSchema,
  coachSpecialitySchema,
  competitionIdSchema,
  competitionSchema,
  contractIdSchema,
  contractSchema,
  contractSubjectSchema,
  defenceTacticSchema,
  fitnessAttributesSchema,
  fixtureIdSchema,
  fixtureSchema,
  fixtureStageSchema,
  fixtureStatusSchema,
  forwardDrillSchema,
  gameDateSchema,
  gameplanTacticSchema,
  generatedInjurySchema,
  groupStageSchema,
  haltSchema,
  injurySchema,
  injurySeveritySchema,
  internationalWindowSchema,
  knockoutRoundSchema,
  knockoutStageSchema,
  leaguePointsSystemSchema,
  managerBackgroundSchema,
  managerIdSchema,
  managerSchema,
  matchEventSchema,
  matchPhaseScoreSchema,
  matchResultIdSchema,
  matchResultSchema,
  medicalAttributesSchema,
  negotiationOfferIdSchema,
  negotiationOfferSchema,
  newsItemIdSchema,
  newsItemSchema,
  newsItemTypeSchema,
  playerAttributesSchema,
  playerIdSchema,
  playerSchema,
  positionSchema,
  promotionRelegationRulesSchema,
  realDateSchema,
  saveGameIdSchema,
  saveGameSchema,
  scoutedAttributesSchema,
  scoutingAttributesSchema,
  scoutReportIdSchema,
  scoutReportSchema,
  seasonIdSchema,
  seasonSchema,
  staffIdSchema,
  staffSchema,
  tacticSetSchema,
  teamMatchStatsSchema,
  tiebreakerSchema,
  trainingFocusSchema,
  trainingScheduleSchema,
  unitSchema,
  worldStateSchema,
} from '../data/schemas';

// --- Branded IDs ---
export type PlayerId = z.infer<typeof playerIdSchema>;
export type StaffId = z.infer<typeof staffIdSchema>;
export type ClubId = z.infer<typeof clubIdSchema>;
export type CompetitionId = z.infer<typeof competitionIdSchema>;
export type SeasonId = z.infer<typeof seasonIdSchema>;
export type ContractId = z.infer<typeof contractIdSchema>;
export type FixtureId = z.infer<typeof fixtureIdSchema>;
export type MatchResultId = z.infer<typeof matchResultIdSchema>;
export type NegotiationOfferId = z.infer<typeof negotiationOfferIdSchema>;
export type ScoutReportId = z.infer<typeof scoutReportIdSchema>;
export type NewsItemId = z.infer<typeof newsItemIdSchema>;
export type ManagerId = z.infer<typeof managerIdSchema>;
export type SaveGameId = z.infer<typeof saveGameIdSchema>;

// --- Shared primitives ---
export type GameDate = z.infer<typeof gameDateSchema>;
export type RealDate = z.infer<typeof realDateSchema>;
export type Position = z.infer<typeof positionSchema>;
export type Unit = z.infer<typeof unitSchema>;
export type AttributeValue = z.infer<typeof attributeValueSchema>;
export type AttributeRange = z.infer<typeof attributeRangeSchema>;

// --- Player ---
export type PlayerAttributes = z.infer<typeof playerAttributesSchema>;
export type ForwardAttributes = Extract<PlayerAttributes, { unit: 'forward' }>;
export type BackAttributes = Extract<PlayerAttributes, { unit: 'back' }>;
export type InjurySeverity = z.infer<typeof injurySeveritySchema>;
export type Injury = z.infer<typeof injurySchema>;
export type Player = z.infer<typeof playerSchema>;

// --- Staff ---
export type CoachSpeciality = z.infer<typeof coachSpecialitySchema>;
export type CoachingAttributes = z.infer<typeof coachingAttributesSchema>;
export type FitnessAttributes = z.infer<typeof fitnessAttributesSchema>;
export type MedicalAttributes = z.infer<typeof medicalAttributesSchema>;
export type ScoutingAttributes = z.infer<typeof scoutingAttributesSchema>;
export type Staff = z.infer<typeof staffSchema>;

// --- Training ---
export type TrainingFocus = z.infer<typeof trainingFocusSchema>;
export type ForwardDrill = z.infer<typeof forwardDrillSchema>;
export type BackDrill = z.infer<typeof backDrillSchema>;
export type TrainingSchedule = z.infer<typeof trainingScheduleSchema>;

// --- Club ---
export type ClubFacilities = z.infer<typeof clubFacilitiesSchema>;
export type Club = z.infer<typeof clubSchema>;

// --- Competition and season ---
export type LeaguePointsSystem = z.infer<typeof leaguePointsSystemSchema>;
export type PromotionRelegationRules = z.infer<typeof promotionRelegationRulesSchema>;
export type Tiebreaker = z.infer<typeof tiebreakerSchema>;
export type GroupStage = z.infer<typeof groupStageSchema>;
export type KnockoutRound = z.infer<typeof knockoutRoundSchema>;
export type KnockoutStage = z.infer<typeof knockoutStageSchema>;
export type Competition = z.infer<typeof competitionSchema>;
export type LeagueCompetition = Extract<Competition, { type: 'league' }>;
export type CupCompetition = Extract<Competition, { type: 'cup' }>;
export type InternationalWindow = z.infer<typeof internationalWindowSchema>;
export type Season = z.infer<typeof seasonSchema>;

// --- Contracts and recruitment ---
export type ContractSubject = z.infer<typeof contractSubjectSchema>;
export type Contract = z.infer<typeof contractSchema>;
export type NegotiationOffer = z.infer<typeof negotiationOfferSchema>;

// --- Fixture ---
export type FixtureStatus = z.infer<typeof fixtureStatusSchema>;
export type FixtureStage = z.infer<typeof fixtureStageSchema>;
export type Fixture = z.infer<typeof fixtureSchema>;

// --- Match ---
export type MatchEvent = z.infer<typeof matchEventSchema>;
export type MatchPhaseScore = z.infer<typeof matchPhaseScoreSchema>;
export type TeamMatchStats = z.infer<typeof teamMatchStatsSchema>;
export type GeneratedInjury = z.infer<typeof generatedInjurySchema>;
export type MatchResult = z.infer<typeof matchResultSchema>;

// --- Tactics ---
export type AttackTactic = z.infer<typeof attackTacticSchema>;
export type DefenceTactic = z.infer<typeof defenceTacticSchema>;
export type BreakdownTactic = z.infer<typeof breakdownTacticSchema>;
export type GameplanTactic = z.infer<typeof gameplanTacticSchema>;
export type TacticSet = z.infer<typeof tacticSetSchema>;

// --- Scouting ---
export type ScoutedAttributes = z.infer<typeof scoutedAttributesSchema>;
export type ScoutReport = z.infer<typeof scoutReportSchema>;

// --- News and manager ---
export type NewsItemType = z.infer<typeof newsItemTypeSchema>;
export type NewsItem = z.infer<typeof newsItemSchema>;
export type ManagerBackground = z.infer<typeof managerBackgroundSchema>;
export type Manager = z.infer<typeof managerSchema>;

// --- Season loop ---
export type Halt = z.infer<typeof haltSchema>;

// --- Save data ---
export type WorldState = z.infer<typeof worldStateSchema>;
export type SaveGame = z.infer<typeof saveGameSchema>;
