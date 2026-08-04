// Box-score match simulator.
//
// Models a match as a sequence of possessions rather than sampling a scoreline
// directly. Each possession belongs to one side and resolves to a try, a
// penalty, a drop goal, or nothing, with cards and injuries layered on top.
// Real rugby scoring is bursty and possession-driven, and simulating it that
// way means the box score is *derived* from an ordered event log rather than
// invented alongside it - so the two can never disagree and the post-match
// event list is real rather than reconstructed (design brief v2).
//
// Players genuinely leave the field: a yellow card empties a shirt for ten
// minutes, a second yellow or a straight red ends the player's match, and an
// injury brings a replacement off the bench. A side playing short has its
// ratings scaled down accordingly, so cards and injuries cost something.
//
// Two separate condition systems (design brief v2):
//   - Energy runs down across the 80 minutes and degrades what a side can do.
//     It is in-match only and is never written back to the player.
//   - Fitness is the persistent one. The match reports what it cost each
//     player as a delta; applying it is season-loop work.
//
// All randomness comes from the injected Rng: same fixture + same world +
// same seed produces the same match, every time (code style guide §5).
import { ENERGY, FITNESS, INJURY, MATCH, MATCH_PHASE_CHECKPOINTS, PLAYER_MATCH_RATING, SCORING } from '../config';
import { isForwardPosition } from '../people/overall';
import { pickWeighted, randomChance, randomInt, type Rng } from '../rng';
import type {
  Club,
  Fixture,
  GeneratedInjury,
  InjurySeverity,
  MatchEvent,
  MatchPhaseScore,
  MatchResult,
  MatchResultId,
  Player,
  PlayerId,
  TeamMatchStats,
  WorldState,
} from '../types';
import {
  backAttribute,
  calculateTeamRatings,
  scaleRatingsForNumbers,
  selectGoalKicker,
  type TeamRatings,
} from './ratings';
import { selectMatchdaySquad, type SelectedPlayer } from './selection';

type Side = 'home' | 'away';

export interface MatchOptions {
  /** Captains drain energy more slowly (design brief v2). */
  homeCaptainId?: PlayerId;
  awayCaptainId?: PlayerId;
  /** Players away with their union, or otherwise unavailable. */
  unavailablePlayerIds?: readonly PlayerId[];
}

interface SinBinEntry {
  selected: SelectedPlayer;
  returnMinute: number;
}

interface TeamState {
  club: Club;
  /** The starting XV as picked, whether or not still on the field. */
  selected: SelectedPlayer[];
  onField: SelectedPlayer[];
  bench: SelectedPlayer[];
  sinBin: SinBinEntry[];
  yellowCards: Map<PlayerId, number>;
  /**
   * Everyone who took the field at any point. Tracked explicitly because a
   * player can leave for good (red card) or be off the field at full time
   * (sin bin), and every one of them still earns a match rating.
   */
  appeared: SelectedPlayer[];
  /** In-match energy, 0-100, keyed by player. Never persisted. */
  energy: Map<PlayerId, number>;
  minutes: Map<PlayerId, number>;
  captainId: PlayerId | undefined;
  baseRatings: TeamRatings;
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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

/** Place-kicking success, centred on the base rate for an average kicker. */
function kickSuccessProbability(base: number, kicker: Player | undefined): number {
  if (!kicker) {
    return base;
  }
  // 50/99 is an average kicker; each point either side moves the chance.
  const skill = backAttribute(kicker, 'kicking');
  return clamp(base + (skill - 50) * MATCH.kickingSkillInfluence, 0.05, 0.98);
}

/**
 * How much of a player's ability is actually available right now. Energy runs
 * down within the match; fitness is what he brought into it. Both bite.
 */
function conditionFactor(team: TeamState, selected: SelectedPlayer): number {
  const energy = team.energy.get(selected.player.id) ?? ENERGY.startingEnergy;
  const energyPenalty = ENERGY.maxAttributePenalty * (1 - energy / 100);
  const fitnessPenalty = FITNESS.maxAttributePenalty * (1 - selected.player.fitness / 100);
  return clamp(1 - energyPenalty - fitnessPenalty, 0.3, 1);
}

/** Ratings as they stand right now: fewer bodies, and tireder ones. */
function currentRatings(team: TeamState): TeamRatings {
  const scaled = scaleRatingsForNumbers(team.baseRatings, team.onField.length);
  if (team.onField.length === 0) {
    return scaled;
  }

  const condition =
    team.onField.reduce((total, selected) => total + conditionFactor(team, selected), 0) /
    team.onField.length;

  return {
    ...scaled,
    attack: scaled.attack * condition,
    defence: scaled.defence * condition,
    setPiece: scaled.setPiece * condition,
  };
}

/** The best place kicker currently on the field, which changes if he is binned. */
function currentGoalKicker(team: TeamState): Player | undefined {
  return selectGoalKicker(team.onField);
}

/**
 * Backs score most tries, but forwards score plenty from close range, so this
 * weights rather than excludes.
 */
function pickTryScorer(rng: Rng, onField: readonly SelectedPlayer[]): SelectedPlayer {
  return pickWeighted(rng, onField, ({ player, position }) => {
    const finishing = player.attributes.speed * 0.7 + backAttribute(player, 'ballHandling') * 0.3;
    return isForwardPosition(position) ? Math.max(1, finishing * 0.5) : Math.max(1, finishing);
  });
}

/**
 * Ill-discipline concentrates in the players who read the game least well.
 * There is no discipline attribute in the v2 model, so intelligence stands in.
 */
function pickOffender(rng: Rng, onField: readonly SelectedPlayer[]): SelectedPlayer {
  return pickWeighted(rng, onField, ({ player }) => Math.max(1, 100 - player.attributes.intelligence));
}

function pickInjuryVictim(rng: Rng, onField: readonly SelectedPlayer[]): SelectedPlayer {
  // Forwards take far more contact, so they pick up more knocks.
  return pickWeighted(rng, onField, ({ position }) => (isForwardPosition(position) ? 2 : 1));
}

function buildTeam(
  club: Club,
  world: WorldState,
  isHome: boolean,
  options: MatchOptions,
): TeamState {
  const { starters, bench } = selectMatchdaySquad(club, world, {
    unavailablePlayerIds: options.unavailablePlayerIds,
  });
  const ratings = calculateTeamRatings(starters);
  const homeBoost = isHome ? MATCH.homeAdvantage : 0;

  const energy = new Map<PlayerId, number>();
  for (const { player } of [...starters, ...bench]) {
    energy.set(player.id, ENERGY.startingEnergy);
  }

  return {
    club,
    selected: starters,
    onField: [...starters],
    bench: [...bench],
    sinBin: [],
    yellowCards: new Map(),
    appeared: [...starters],
    energy,
    minutes: new Map(),
    captainId: isHome ? options.homeCaptainId : options.awayCaptainId,
    baseRatings: {
      ...ratings,
      attack: ratings.attack + homeBoost,
      defence: ratings.defence + homeBoost,
      setPiece: ratings.setPiece + homeBoost,
    },
    stats: emptyStats(),
    score: 0,
  };
}

/**
 * Share of possession the home side wins, as a fraction. Recomputed per
 * possession from current ratings, so a side down to fourteen men starts
 * losing the ball as well as defending worse.
 */
function homePossessionShare(home: TeamState, away: TeamState): number {
  const homeCurrent = currentRatings(home);
  const awayCurrent = currentRatings(away);
  const homeControl = homeCurrent.setPiece + homeCurrent.attack;
  const awayControl = awayCurrent.setPiece + awayCurrent.attack;
  const total = homeControl + awayControl;
  if (total <= 0) {
    return 0.5;
  }
  const rawShare = homeControl / total;
  // Damp it: even a dominant side rarely holds much beyond 60% possession.
  return clamp(0.5 + (rawShare - 0.5) * MATCH.possessionShareInfluence * 2, 0.3, 0.7);
}

/** Ticks energy and minutes for everyone currently playing. */
function advanceTimeOnField(team: TeamState, minutesElapsed: number, totalPossessions: number): void {
  const drainPerPossession = ENERGY.fullMatchDrain / totalPossessions;

  for (const selected of team.onField) {
    const { player } = selected;

    team.minutes.set(player.id, (team.minutes.get(player.id) ?? 0) + minutesElapsed);

    // Stamina offsets the drain; poor fitness accelerates it.
    const staminaRelief = 1 - ENERGY.staminaOffset * (player.attributes.stamina / 99);
    const fitnessPenalty =
      player.fitness <= FITNESS.unfitToStartThreshold ? ENERGY.lowFitnessDrainMultiplier : 1;
    const captainRelief =
      player.id === team.captainId ? ENERGY.captainDrainMultiplier : 1;

    const drain = drainPerPossession * staminaRelief * fitnessPenalty * captainRelief;
    const current = team.energy.get(player.id) ?? ENERGY.startingEnergy;
    team.energy.set(player.id, clamp(current - drain, 0, ENERGY.startingEnergy));
  }
}

/** Returns anyone whose ten minutes are up. */
function releaseFromSinBin(team: TeamState, minute: number): void {
  const returning = team.sinBin.filter((entry) => minute >= entry.returnMinute);
  if (returning.length === 0) {
    return;
  }
  team.sinBin = team.sinBin.filter((entry) => minute < entry.returnMinute);
  for (const entry of returning) {
    team.onField.push(entry.selected);
  }
}

function removeFromField(team: TeamState, playerId: PlayerId): SelectedPlayer | undefined {
  const index = team.onField.findIndex((s) => s.player.id === playerId);
  if (index < 0) {
    return undefined;
  }
  return (team.onField.splice(index, 1) as [SelectedPlayer])[0];
}

export function simulateMatch(
  fixture: Fixture,
  world: WorldState,
  rng: Rng,
  options: MatchOptions = {},
): MatchResult {
  const homeClub = world.clubs[fixture.homeClubId];
  const awayClub = world.clubs[fixture.awayClubId];
  if (!homeClub || !awayClub) {
    throw new Error(`Fixture ${fixture.id} references a club missing from the world`);
  }

  const home = buildTeam(homeClub, world, true, options);
  const away = buildTeam(awayClub, world, false, options);
  const teams: Record<Side, TeamState> = { home, away };

  const events: MatchEvent[] = [];
  const tryScorers = new Map<PlayerId, number>();
  const successfulKicks = new Map<PlayerId, number>();
  const cardedPlayers = new Map<PlayerId, number>();
  const injuries: GeneratedInjury[] = [];

  const totalPossessions = MATCH.possessionsPerTeam * 2;
  const minutesPerPossession = MATCH.matchMinutes / totalPossessions;
  const halfTimeFraction =
    MATCH_PHASE_CHECKPOINTS.find((checkpoint) => checkpoint.phase === 'HT')?.fraction ?? 0.5;
  const halfTimeMinute = Math.round(MATCH.matchMinutes * halfTimeFraction);
  let homePossessions = 0;

  events.push({ type: 'kickoff', minute: 0 });

  let halftimeRecorded = false;
  const phaseScores: MatchPhaseScore[] = [];

  for (let index = 0; index < totalPossessions; index++) {
    const minute = Math.floor((index / totalPossessions) * MATCH.matchMinutes);

    if (minute >= halfTimeMinute && !halftimeRecorded) {
      events.push({ type: 'halftime', minute: halfTimeMinute });
      halftimeRecorded = true;
    }

    releaseFromSinBin(home, minute);
    releaseFromSinBin(away, minute);
    advanceTimeOnField(home, minutesPerPossession, totalPossessions);
    advanceTimeOnField(away, minutesPerPossession, totalPossessions);

    const side: Side = randomChance(rng, homePossessionShare(home, away)) ? 'home' : 'away';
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
      injuries,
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
    playerRatings: buildPlayerRatings([home, away], {
      tryScorers,
      successfulKicks,
      cardedPlayers,
    }),
    minutesPlayed: collectMinutes([home, away]),
    fitnessDeltas: collectFitnessDeltas([home, away]),
    injuriesGenerated: injuries,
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
  injuries: GeneratedInjury[];
}

function resolvePossession(context: PossessionContext): void {
  const { rng, attacking, defending } = context;
  if (attacking.onField.length === 0) {
    return;
  }

  const attackRatings = currentRatings(attacking);
  const defenceRatings = currentRatings(defending);

  if (
    randomChance(
      rng,
      scaleByRatings(MATCH.baseTryProbability, attackRatings.attack, defenceRatings.defence),
    )
  ) {
    scoreTry(context);
  } else if (
    randomChance(
      rng,
      scaleByRatings(
        MATCH.basePenaltyWonProbability,
        attackRatings.attack,
        // A poorly disciplined defence concedes more penalties.
        defenceRatings.discipline,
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
  const scorer = pickTryScorer(rng, attacking.onField);

  attacking.stats.tries++;
  attacking.score += SCORING.try;
  tryScorers.set(scorer.player.id, (tryScorers.get(scorer.player.id) ?? 0) + 1);
  events.push({
    type: 'try',
    minute,
    teamClubId: attacking.club.id,
    scorerId: scorer.player.id,
    assistId: null,
  });

  const kicker = currentGoalKicker(attacking);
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
  const kicker = currentGoalKicker(attacking);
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
  const kicker = currentGoalKicker(attacking);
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
  if (defending.onField.length === 0) {
    return;
  }

  // Cards are conceded by the defending side, and worse discipline means more
  // of them: at influence 1.5 a rating of 99 halves the base rate and a
  // rating of 0 doubles it.
  const disciplineFactor =
    1 + MATCH.disciplineInfluence * (0.5 - defending.baseRatings.discipline / 100);
  if (!randomChance(rng, MATCH.baseCardProbabilityPerPossession * Math.max(0, disciplineFactor))) {
    return;
  }

  const offender = pickOffender(rng, defending.onField);
  const playerId = offender.player.id;
  const priorYellows = defending.yellowCards.get(playerId) ?? 0;

  // A second yellow is a red: the player's match is over either way.
  const isStraightRed = randomChance(rng, MATCH.redCardShare);
  const card = isStraightRed || priorYellows >= 1 ? 'red' : 'yellow';

  if (card === 'red') {
    defending.stats.redCards++;
    // A red also counts the second yellow that produced it.
    if (!isStraightRed) {
      defending.stats.yellowCards++;
      defending.yellowCards.set(playerId, priorYellows + 1);
    }
    removeFromField(defending, playerId);
  } else {
    defending.stats.yellowCards++;
    defending.yellowCards.set(playerId, priorYellows + 1);
    const removed = removeFromField(defending, playerId);
    if (removed) {
      defending.sinBin.push({ selected: removed, returnMinute: minute + MATCH.sinBinMinutes });
    }
  }

  cardedPlayers.set(playerId, (cardedPlayers.get(playerId) ?? 0) + 1);
  events.push({
    type: 'card',
    minute,
    teamClubId: defending.club.id,
    playerId,
    card,
  });
}

function maybeInjury(context: PossessionContext): void {
  const { rng, minute, attacking, defending, events, injuries } = context;

  for (const team of [attacking, defending]) {
    if (team.onField.length === 0) {
      continue;
    }

    // INJURY.baseMatchInjuryProbability is a per-player, per-match chance, so
    // spread it across the possessions a side is involved in to get the odds
    // that *someone* on this team goes down during this one.
    const teamInjuriesPerMatch = INJURY.baseMatchInjuryProbability * team.onField.length;
    const perPossession = teamInjuriesPerMatch / (MATCH.possessionsPerTeam * 2);
    if (!randomChance(rng, perPossession)) {
      continue;
    }

    const victim = pickInjuryVictim(rng, team.onField);
    if (injuries.some((injury) => injury.playerId === victim.player.id)) {
      continue;
    }

    const severity = rollInjurySeverity(rng);
    injuries.push({
      playerId: victim.player.id,
      severity,
      daysRemaining: rollInjuryDuration(rng, severity),
    });
    events.push({
      type: 'injury',
      minute,
      teamClubId: team.club.id,
      playerId: victim.player.id,
      severity,
    });

    removeFromField(team, victim.player.id);

    // Bring on cover if there is any; otherwise the side plays short.
    const replacement = team.bench.shift();
    if (replacement) {
      const arriving: SelectedPlayer = { player: replacement.player, position: victim.position };
      team.onField.push(arriving);
      team.appeared.push(arriving);
      events.push({
        type: 'substitution',
        minute,
        teamClubId: team.club.id,
        playerOffId: victim.player.id,
        playerOnId: replacement.player.id,
      });
    }
  }
}

function rollInjurySeverity(rng: Rng): InjurySeverity {
  const severities = ['knock', 'minor', 'moderate', 'serious'] as const;
  return pickWeighted(rng, severities, (severity) => INJURY.severityWeights[severity]);
}

/** Every injury carries a duration in days (design brief v2). */
function rollInjuryDuration(rng: Rng, severity: InjurySeverity): number {
  const [min, max] = INJURY.severityDurationDays[severity];
  return randomInt(rng, min, max);
}

/**
 * Records the running score at each staged-reveal checkpoint as it passes.
 * Walks the checkpoints in chronological order, so a possession that crosses
 * more than one still records them in sequence.
 */
function recordPhaseScore(
  phaseScores: MatchPhaseScore[],
  minute: number,
  homeScore: number,
  awayScore: number,
): void {
  for (const { phase, fraction } of MATCH_PHASE_CHECKPOINTS) {
    const atMinute = Math.round(MATCH.matchMinutes * fraction);
    if (minute >= atMinute && !phaseScores.some((p) => p.phase === phase)) {
      phaseScores.push({ phase, homeScore, awayScore });
    }
  }
}

/**
 * Backfills any checkpoint the loop never reached, then closes out at FT.
 * Order matters: staged reveal replays these in sequence.
 */
function finalisePhaseScores(
  phaseScores: MatchPhaseScore[],
  homeScore: number,
  awayScore: number,
): void {
  for (const [index, { phase }] of MATCH_PHASE_CHECKPOINTS.entries()) {
    if (!phaseScores.some((p) => p.phase === phase)) {
      // Insert at its chronological slot rather than appending, so a
      // backfilled early phase doesn't land after a later one.
      phaseScores.splice(index, 0, { phase, homeScore, awayScore });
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

  // Territory tracks possession but is pulled towards the side that kicks
  // better out of hand, which is what actually wins the field-position battle.
  // Deliberately not goal kicking, which saturates at the top of the scale.
  const kickingEdge =
    (home.baseRatings.tacticalKicking - away.baseRatings.tacticalKicking) *
    MATCH.territoryKickingInfluence;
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
    const successRate = clamp(
      0.85 + (team.baseRatings.setPiece - opponent.baseRatings.setPiece) / 400,
      0.5,
      0.99,
    );

    team.stats.scrumsTotal = scrums;
    team.stats.lineoutsTotal = lineouts;
    team.stats.scrumsWon = countSuccesses(rng, scrums, successRate);
    team.stats.lineoutsWon = countSuccesses(rng, lineouts, successRate);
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

function collectMinutes(teams: readonly TeamState[]): Record<PlayerId, number> {
  const minutes = {} as Record<PlayerId, number>;
  for (const team of teams) {
    for (const [playerId, played] of team.minutes) {
      minutes[playerId] = round1(played);
    }
  }
  return minutes;
}

/**
 * What the match cost each player in persistent fitness, as a negative delta.
 * Driven by minutes played and softened by stamina - applying it to the player
 * is season-loop work, so the result only reports it.
 */
function collectFitnessDeltas(teams: readonly TeamState[]): Record<PlayerId, number> {
  const deltas = {} as Record<PlayerId, number>;
  for (const team of teams) {
    for (const selected of team.appeared) {
      const played = team.minutes.get(selected.player.id) ?? 0;
      if (played <= 0) {
        continue;
      }
      const share = played / MATCH.matchMinutes;
      const staminaRelief = 1 - ENERGY.staminaOffset * (selected.player.attributes.stamina / 99);
      deltas[selected.player.id] = round1(-FITNESS.fullMatchCost * share * staminaRelief);
    }
  }
  return deltas;
}

function buildPlayerRatings(
  teams: readonly TeamState[],
  contributions: {
    tryScorers: Map<PlayerId, number>;
    successfulKicks: Map<PlayerId, number>;
    cardedPlayers: Map<PlayerId, number>;
  },
): Record<PlayerId, number> {
  const ratings = {} as Record<PlayerId, number>;
  for (const team of teams) {
    for (const { player } of team.appeared) {
      if (ratings[player.id] !== undefined) {
        continue;
      }
      const score =
        PLAYER_MATCH_RATING.base +
        (contributions.tryScorers.get(player.id) ?? 0) * PLAYER_MATCH_RATING.perTryScored +
        (contributions.successfulKicks.get(player.id) ?? 0) * PLAYER_MATCH_RATING.perSuccessfulKick +
        (contributions.cardedPlayers.get(player.id) ?? 0) * PLAYER_MATCH_RATING.perCard;
      ratings[player.id] = round1(clamp(score, PLAYER_MATCH_RATING.min, PLAYER_MATCH_RATING.max));
    }
  }
  return ratings;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
