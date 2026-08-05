export {
  addGameDays,
  CalendarError,
  daysBetween,
  daysBetweenGameDates,
  gameDateToRealDate,
  isAwayOnInternationalDuty,
  isInternationalWindow,
  isOnOrAfter,
  NOMINAL_SEASON_DAYS,
  realDateToGameDate,
  seasonLengthInDays,
  type SeasonsById,
} from './calendar';

export {
  competitionMembers,
  computeStandings,
  finalScore,
  groupNames,
  pointsFromResult,
  StandingsError,
  type StandingsOptions,
  type StandingsRow,
} from './standings';

export {
  generateRoundRobin,
  scheduleGroupStage,
  SchedulingError,
} from './scheduling';

export {
  competitionWinner,
  drawDueKnockoutRounds,
  groupStageComplete,
  KnockoutError,
  pairSeeds,
  resolveTie,
  seedQualifiers,
  type Seed,
} from './knockout';

export {
  isDevelopmentDay,
  recoverFitness,
  runDevelopmentSlice,
  seasonMinutes,
  tickInjuries,
} from './dailyEffects';

export { detectHalts, unavailablePlayerIds, type DetectHaltsInput } from './halts';

export {
  advanceDay,
  advanceToNextHalt,
  fixturesOn,
  ownFixtureOn,
  playMatchDay,
  seasonFor,
  SeasonLoopError,
  type AdvanceOptions,
  type AdvanceResult,
  type PlayMatchDayInput,
} from './advanceDay';

export {
  endSeason,
  expiringSubjects,
  releaseExpiredContracts,
  SeasonEndError,
  summariseSeason,
  type CompetitionSummary,
  type PlayerSeasonStats,
  type SeasonEndResult,
  type SeasonSummary,
} from './seasonEnd';

export {
  simulateSeason,
  SimulateSeasonError,
  type SimulateSeasonOptions,
  type SimulateSeasonResult,
} from './simulateSeason';
