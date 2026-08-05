export { simulateMatch, type MatchOptions } from './simulateMatch';
export { applyMatchResult, MatchResultError } from './applyMatchResult';
export { chooseAiTactics } from './aiTactics';
export {
  tacticalMultipliers,
  assertMatrixBalanced,
  type TacticalMultipliers,
} from './tactics';
export {
  selectMatchdaySquad,
  STARTING_POSITIONS,
  BENCH_POSITIONS,
  type MatchdaySquad,
  type SelectedPlayer,
  type SelectionOptions,
} from './selection';
export {
  calculateTeamRatings,
  scaleRatingsForNumbers,
  selectGoalKicker,
  backAttribute,
  forwardAttribute,
  FULL_TEAM_SIZE,
  type TeamRatings,
} from './ratings';
