// Box-score match simulator.
//
// Models a match as a sequence of possessions rather than sampling a scoreline
// directly. Each possession belongs to one side and resolves to a try, a
// penalty, a drop goal, or nothing, with cards and injuries layered on top.
// Real rugby scoring is bursty and possession-driven, and simulating it that
// way means the box score is *derived* from an ordered event log rather than
// invented alongside it - so the two can never disagree, staged reveal has
// real per-phase data to show, and commentary can be layered on later without
// touching this file (design brief; code style guide §3).
//
// All randomness comes from the injected Rng: same fixture + same world +
// same seed produces the same match, every time (code style guide §5).
import { INJURY, MATCH, PLAYER_MATCH_RATING, SCORING } from '../config';
import { pickWeighted, randomChance, randomInt, type Rng } from '../rng';
import type {
  Club,
  Fixture,
  MatchEvent,
  MatchPhaseScore,
  MatchResult,
  MatchResultId,
  Player,
  PlayerId,
  TeamMatchStats,
  WorldState,
} from '../types';
import { calculateTeamRatings, isForward, selectGoalKicker, type TeamRatings } from './ratings';
import { selectMatchdaySquad } from './selection';

type Side = 'home' | 'away';

interface TeamState {
  club: Club;
  starters: Player[];
  ratings: TeamRatings;
  goalKicker: Player | undefined;
  stats: TeamMatchStats;
  score: number;
}

function emptyStats(): TeamMatchStats {
  return {
    tries: 0,
    conversions: 0,
    penaltyGoals: 0,
    dropGoals: 0,
    possessionPercent: 0,
    territoryPercent: 0,
    scrumsWon: 0,
    scrumsTotal: 0,
    lineoutsWon: 0,
    lineoutsTotal: 0,
    yellowCards: 0,
    redCards: 0,
  };
}

/**
 * Scales a base probability by how far one rating outclasses another. A side
 * 20 points better than its opponent gets roughly a 12% relative uplift, not a
 * certainty - rugby upsets have to stay possible.
 */
function scaleByRatings(base: number, attacking: number, defending: number): number {
  const edge = (attacking - defending) / 100;
  return clamp(base * (1 + MATCH.ratingInfluence * edge), 0, 1);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Place-kicking success, centred on the base rate for an average kicker. */
function kickSuccessProbability(base: number, kicker: Player | undefined): number {
  if (!kicker) {
    return base;
  }
  const skill = kicker.attributes.technical.placeKicking;
  // 10/20 is an average kicker; each point either side moves the chance.
  return clamp(base + (skill - 10) * MATCH.kickingSkillInfluence, 0.05, 0.98);
}

/**
 * Backs score most tries, but forwards score plenty from close range, so this
 * weights rather than excludes.
 */
function pickTryScorer(rng: Rng, players: readonly Player[]): Player {
  return pickWeighted(rng, players, (player) => {
    const finishing =
      player.attributes.physical.pace * 0.6 + player.attributes.physical.acceleration * 0.4;
    return isForward(player) ? finishing * 0.5 : finishing;
  });
}

/** Ill-discipline is concentrated in the players with the worst discipline. */
function pickOffender(rng: Rng, players: readonly Player[]): Player {
  return pickWeighted(rng, players, (player) => 21 - player.attributes.mental.discipline);
}

function pickInjuryVictim(rng: Rng, players: readonly Player[]): Player {
  // Forwards take far more contact, so they pick up more knocks.
  return pickWeighted(rng, players, (player) => (isForward(player) ? 2 : 1));
}

function buildTeam(club: Club, world: WorldState, isHome: boolean): TeamState {
  const { starters } = selectMatchdaySquad(club, world);
  const ratings = calculateTeamRatings(starters);
  const homeBoost = isHome ? MATCH.homeAdvantage : 0;

  return {
    club,
    starters,
    ratings: {
      ...ratings,
      attack: ratings.attack + homeBoost,
      defence: ratings.defence + homeBoost,
      setPiece: ratings.setPiece + homeBoost,
    },
    goalKicker: selectGoalKicker(starters),
    stats: emptyStats(),
    score: 0,
  };
}

/** Share of possession the home side wins, as a fraction. */
function homePossessionShare(home: TeamState, away: TeamState): number {
  const homeControl = home.ratings.setPiece + home.ratings.attack;
  const awayControl = away.ratings.setPiece + away.ratings.attack;
  const total = homeControl + awayControl;
  if (total <= 0) {
    return 0.5;
  }
  const rawShare = homeControl / total;
  // Damp it: even a dominant side rarely holds much beyond 60% possession.
  return clamp(0.5 + (rawShare - 0.5) * MATCH.possessionShareInfluence * 2, 0.3, 0.7);
}

export function simulateMatch(fixture: Fixture, world: WorldState, rng: Rng): MatchResult {
  const homeClub = world.clubs[fixture.homeClubId];
  const awayClub = world.clubs[fixture.awayClubId];
  if (!homeClub || !awayClub) {
    throw new Error(`Fixture ${fixture.id} references a club missing from the world`);
  }

  const home = buildTeam(homeClub, world, true);
  const away = buildTeam(awayClub, world, false);
  const teams: Record<Side, TeamState> = { home, away };

  const events: MatchEvent[] = [];
  const tryScorers = new Map<PlayerId, number>();
  const successfulKicks = new Map<PlayerId, number>();
  const cardedPlayers = new Map<PlayerId, number>();
  const injured: PlayerId[] = [];

  const totalPossessions = MATCH.possessionsPerTeam * 2;
  const homeShare = homePossessionShare(home, away);
  let homePossessions = 0;

  events.push({ type: 'kickoff', minute: 0 });

  let halftimeRecorded = false;
  const phaseScores: MatchPhaseScore[] = [];

  for (let index = 0; index < totalPossessions; index++) {
    const minute = Math.floor((index / totalPossessions) * MATCH.matchMinutes);

    if (minute >= MATCH.matchMinutes / 2 && !halftimeRecorded) {
      events.push({ type: 'halftime', minute: MATCH.matchMinutes / 2 });
      halftimeRecorded = true;
    }

    const side: Side = randomChance(rng, homeShare) ? 'home' : 'away';
    const attacking = teams[side];
    const defending = teams[side === 'home' ? 'away' : 'home'];
    if (side === 'home') {
      homePossessions++;
    }

    resolvePossession({
      rng,
      minute,
      attacking,
      defending,
      events,
      tryScorers,
      successfulKicks,
      cardedPlayers,
      injured,
    });

    recordPhaseScore(phaseScores, minute, home.score, away.score);
  }

  events.push({ type: 'fulltime', minute: MATCH.matchMinutes });
  finalisePhaseScores(phaseScores, home.score, away.score);

  applyPossessionStats(home, away, homePossessions, totalPossessions);
  simulateSetPieces(rng, home, away);

  return {
    id: `result-${fixture.id}` as MatchResultId,
    fixtureId: fixture.id,
    phaseScores,
    home: home.stats,
    away: away.stats,
    events,
    playerRatings: buildPlayerRatings([...home.starters, ...away.starters], {
      tryScorers,
      successfulKicks,
      cardedPlayers,
    }),
    injuriesGenerated: injured,
  };
}

interface PossessionContext {
  rng: Rng;
  minute: number;
  attacking: TeamState;
  defending: TeamState;
  events: MatchEvent[];
  tryScorers: Map<PlayerId, number>;
  successfulKicks: Map<PlayerId, number>;
  cardedPlayers: Map<PlayerId, number>;
  injured: PlayerId[];
}

function resolvePossession(context: PossessionContext): void {
  const { rng, attacking, defending } = context;
  if (attacking.starters.length === 0) {
    return;
  }

  const tryChance = scaleByRatings(
    MATCH.baseTryProbability,
    attacking.ratings.attack,
    defending.ratings.defence,
  );

  if (randomChance(rng, tryChance)) {
    scoreTry(context);
  } else if (
    randomChance(
      rng,
      scaleByRatings(
        MATCH.basePenaltyWonProbability,
        attacking.ratings.attack,
        // A poorly disciplined defence concedes more penalties.
        defending.ratings.discipline,
      ),
    )
  ) {
    attemptPenalty(context);
  } else if (randomChance(rng, MATCH.baseDropGoalProbability)) {
    attemptDropGoal(context);
  }

  maybeCard(context);
  maybeInjury(context);
}

function scoreTry(context: PossessionContext): void {
  const { rng, minute, attacking, events, tryScorers, successfulKicks } = context;
  const scorer = pickTryScorer(rng, attacking.starters);

  attacking.stats.tries++;
  attacking.score += SCORING.try;
  tryScorers.set(scorer.id, (tryScorers.get(scorer.id) ?? 0) + 1);
  events.push({
    type: 'try',
    minute,
    teamClubId: attacking.club.id,
    scorerId: scorer.id,
    assistId: null,
  });

  const kicker = attacking.goalKicker;
  if (!kicker) {
    return;
  }
  const successful = randomChance(
    rng,
    kickSuccessProbability(MATCH.conversionBaseProbability, kicker),
  );
  if (successful) {
    attacking.stats.conversions++;
    attacking.score += SCORING.conversion;
    successfulKicks.set(kicker.id, (successfulKicks.get(kicker.id) ?? 0) + 1);
  }
  events.push({
    type: 'conversion',
    minute,
    teamClubId: attacking.club.id,
    kickerId: kicker.id,
    successful,
  });
}

function attemptPenalty(context: PossessionContext): void {
  const { rng, minute, attacking, events, successfulKicks } = context;
  const kicker = attacking.goalKicker;
  if (!kicker || !randomChance(rng, MATCH.penaltyKickAtGoalProbability)) {
    // Penalty won but kicked to the corner instead - no points this possession.
    return;
  }

  const successful = randomChance(
    rng,
    kickSuccessProbability(MATCH.penaltyGoalBaseProbability, kicker),
  );
  if (successful) {
    attacking.stats.penaltyGoals++;
    attacking.score += SCORING.penaltyGoal;
    successfulKicks.set(kicker.id, (successfulKicks.get(kicker.id) ?? 0) + 1);
  }
  events.push({
    type: 'penaltyGoal',
    minute,
    teamClubId: attacking.club.id,
    kickerId: kicker.id,
    successful,
  });
}

function attemptDropGoal(context: PossessionContext): void {
  const { rng, minute, attacking, events, successfulKicks } = context;
  const kicker = attacking.goalKicker;
  if (!kicker || !randomChance(rng, kickSuccessProbability(MATCH.dropGoalBaseProbability, kicker))) {
    return;
  }

  attacking.stats.dropGoals++;
  attacking.score += SCORING.dropGoal;
  successfulKicks.set(kicker.id, (successfulKicks.get(kicker.id) ?? 0) + 1);
  events.push({ type: 'dropGoal', minute, teamClubId: attacking.club.id, kickerId: kicker.id });
}

function maybeCard(context: PossessionContext): void {
  const { rng, minute, defending, events, cardedPlayers } = context;
  if (defending.starters.length === 0) {
    return;
  }

  // Cards are conceded by the defending side, and worse discipline means more
  // of them: a rating of 100 halves the base rate, a rating of 0 doubles it.
  const disciplineFactor = 2 - defending.ratings.discipline / 100;
  if (!randomChance(rng, MATCH.baseCardProbabilityPerPossession * disciplineFactor)) {
    return;
  }

  const offender = pickOffender(rng, defending.starters);
  const card = randomChance(rng, MATCH.redCardShare) ? 'red' : 'yellow';
  if (card === 'red') {
    defending.stats.redCards++;
  } else {
    defending.stats.yellowCards++;
  }
  cardedPlayers.set(offender.id, (cardedPlayers.get(offender.id) ?? 0) + 1);
  events.push({
    type: 'card',
    minute,
    teamClubId: defending.club.id,
    playerId: offender.id,
    card,
  });
}

function maybeInjury(context: PossessionContext): void {
  const { rng, minute, attacking, defending, events, injured } = context;

  for (const team of [attacking, defending]) {
    if (team.starters.length === 0) {
      continue;
    }

    // INJURY.baseMatchInjuryProbability is a per-player, per-match chance, so
    // spread it across the possessions a side is involved in to get the odds
    // that *someone* on this team goes down during this one.
    const teamInjuriesPerMatch = INJURY.baseMatchInjuryProbability * team.starters.length;
    const perPossession = teamInjuriesPerMatch / (MATCH.possessionsPerTeam * 2);
    if (!randomChance(rng, perPossession)) {
      continue;
    }

    const victim = pickInjuryVictim(rng, team.starters);
    if (injured.includes(victim.id)) {
      continue;
    }
    injured.push(victim.id);
    events.push({
      type: 'injury',
      minute,
      teamClubId: team.club.id,
      playerId: victim.id,
      severity: rollInjurySeverity(rng),
    });
  }
}

function rollInjurySeverity(rng: Rng): 'minor' | 'moderate' | 'severe' {
  const severities = ['minor', 'moderate', 'severe'] as const;
  return pickWeighted(rng, severities, (severity) => INJURY.severityWeights[severity]);
}

/** Records the running score at each staged-reveal checkpoint as it passes. */
function recordPhaseScore(
  phaseScores: MatchPhaseScore[],
  minute: number,
  homeScore: number,
  awayScore: number,
): void {
  const checkpoints: { phase: MatchPhaseScore['phase']; atMinute: number }[] = [
    { phase: '20', atMinute: 20 },
    { phase: 'HT', atMinute: 40 },
    { phase: '60', atMinute: 60 },
  ];

  for (const checkpoint of checkpoints) {
    if (minute >= checkpoint.atMinute && !phaseScores.some((p) => p.phase === checkpoint.phase)) {
      phaseScores.push({ phase: checkpoint.phase, homeScore, awayScore });
    }
  }
}

/** Backfills any checkpoint the loop never reached, then closes out at FT. */
function finalisePhaseScores(
  phaseScores: MatchPhaseScore[],
  homeScore: number,
  awayScore: number,
): void {
  for (const phase of ['20', 'HT', '60'] as const) {
    if (!phaseScores.some((p) => p.phase === phase)) {
      phaseScores.push({ phase, homeScore, awayScore });
    }
  }
  phaseScores.push({ phase: 'FT', homeScore, awayScore });
}

function applyPossessionStats(
  home: TeamState,
  away: TeamState,
  homePossessions: number,
  totalPossessions: number,
): void {
  const homePercent = (homePossessions / totalPossessions) * 100;
  home.stats.possessionPercent = round1(homePercent);
  away.stats.possessionPercent = round1(100 - homePercent);

  // Territory tracks possession but is pulled towards the better kicking side,
  // which is what actually wins the field-position battle.
  const kickingEdge = (home.ratings.goalKicking - away.ratings.goalKicking) / 10;
  const homeTerritory = clamp(homePercent + kickingEdge, 5, 95);
  home.stats.territoryPercent = round1(homeTerritory);
  away.stats.territoryPercent = round1(100 - homeTerritory);
}

/**
 * Set pieces don't drive scoring in this model, but the box score reports
 * them, so they're rolled from the two packs' set-piece ratings.
 */
function simulateSetPieces(rng: Rng, home: TeamState, away: TeamState): void {
  for (const [team, opponent] of [
    [home, away],
    [away, home],
  ] as const) {
    const scrums = randomInt(rng, 5, 12);
    const lineouts = randomInt(rng, 8, 18);
    const scrumSuccess = clamp(
      0.85 + (team.ratings.setPiece - opponent.ratings.setPiece) / 400,
      0.5,
      0.99,
    );
    const lineoutSuccess = clamp(
      0.85 + (team.ratings.setPiece - opponent.ratings.setPiece) / 400,
      0.5,
      0.99,
    );

    team.stats.scrumsTotal = scrums;
    team.stats.lineoutsTotal = lineouts;
    team.stats.scrumsWon = countSuccesses(rng, scrums, scrumSuccess);
    team.stats.lineoutsWon = countSuccesses(rng, lineouts, lineoutSuccess);
  }
}

function countSuccesses(rng: Rng, attempts: number, probability: number): number {
  let won = 0;
  for (let i = 0; i < attempts; i++) {
    if (randomChance(rng, probability)) {
      won++;
    }
  }
  return won;
}

function buildPlayerRatings(
  players: readonly Player[],
  contributions: {
    tryScorers: Map<PlayerId, number>;
    successfulKicks: Map<PlayerId, number>;
    cardedPlayers: Map<PlayerId, number>;
  },
): Record<PlayerId, number> {
  const ratings = {} as Record<PlayerId, number>;
  for (const player of players) {
    const score =
      PLAYER_MATCH_RATING.base +
      (contributions.tryScorers.get(player.id) ?? 0) * PLAYER_MATCH_RATING.perTryScored +
      (contributions.successfulKicks.get(player.id) ?? 0) * PLAYER_MATCH_RATING.perSuccessfulKick +
      (contributions.cardedPlayers.get(player.id) ?? 0) * PLAYER_MATCH_RATING.perCard;
    ratings[player.id] = round1(
      clamp(score, PLAYER_MATCH_RATING.min, PLAYER_MATCH_RATING.max),
    );
  }
  return ratings;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
