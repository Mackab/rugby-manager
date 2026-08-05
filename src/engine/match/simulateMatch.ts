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
// Both sides set four tactical instructions, and they counter each other in a
// matchup matrix rather than as flat bonuses (see ./tactics.ts): the matrix
// multiplies probabilities the ratings have already decided, so tactics shift
// expected outcomes without ever determining them. Gameplan is the odd axis
// out - it buys variance and indiscipline rather than an edge, through a form
// multiplier drawn once per side before kickoff.
//
// Two separate condition systems (design brief v2):
//   - Energy runs down across the 80 minutes and degrades what a side can do.
//     It is in-match only and is never written back to the player. From around
//     the hour the bench empties, tiredest man first.
//   - Fitness is the persistent one. The match reports what it cost each
//     player as a delta; `applyMatchResult` writes it back.
//
// All randomness comes from the injected Rng: same fixture + same world +
// same seed produces the same match, every time (code style guide §5).
import {
  ENERGY,
  FITNESS,
  INJURY,
  MATCH,
  MATCH_PHASE_CHECKPOINTS,
  PLAYER_MATCH_RATING,
  SCORING,
  SUBSTITUTION,
} from '../config';
import { isForwardPosition } from '../people/overall';
import { pickWeighted, randomChance, randomInt, randomNormal, type Rng } from '../rng';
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
  TacticSet,
  TeamMatchStats,
  WorldState,
} from '../types';
import { chooseAiTactics } from './aiTactics';
import {
  backAttribute,
  calculateTeamRatings,
  scaleRatingsForNumbers,
  selectGoalKicker,
  type TeamRatings,
} from './ratings';
import {
  selectMatchdaySquad,
  type MatchdaySquad,
  type SelectedPlayer,
} from './selection';
import { tacticalMultipliers, type TacticalMultipliers } from './tactics';

type Side = 'home' | 'away';

export interface MatchOptions {
  /** Captains drain energy more slowly (design brief v2). */
  homeCaptainId?: PlayerId;
  awayCaptainId?: PlayerId;
  /**
   * Who takes the shots at goal. The manager designates one on match day
   * (design brief v2); omit it and the best kicker on the field takes them,
   * which is what happens anyway the moment the designated man is binned,
   * replaced or injured.
   */
  homeGoalKickerId?: PlayerId;
  awayGoalKickerId?: PlayerId;
  /** Players away with their union, or otherwise unavailable. */
  unavailablePlayerIds?: readonly PlayerId[];
  /**
   * What each side sets. Omit for a club with no manager behind it and
   * `chooseAiTactics` picks from its squad profile, so an AI-versus-AI fixture
   * needs nothing from the caller.
   */
  homeTactics?: TacticSet;
  awayTactics?: TacticSet;
  /**
   * A manager-picked 23. Omit and the sim picks best-available-at-position, so
   * the thirty other fixtures on a matchday need nothing from the caller.
   *
   * The manager picks the 23 himself (design brief v2), and the season loop
   * halts on his match day precisely so he can - which needs somewhere to hand
   * the teamsheet back in. Nothing about the simulation changes when it is
   * supplied; only where the squad came from.
   */
  homeSquad?: MatchdaySquad;
  awaySquad?: MatchdaySquad;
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
  /** The manager's nominated place kicker, if he named one. */
  goalKickerId: PlayerId | undefined;
  /** Rating points the venue is worth, added on top of the XV's own. */
  homeBoost: number;
  /**
   * The current XV's ratings, venue included. Recomputed whenever the players
   * on the field change - a frozen set would mean a replacement inherited the
   * quality of the man he came on for, which makes every substitution free and
   * turns a weak bench into an asset.
   */
  baseRatings: TeamRatings;
  stats: TeamMatchStats;
  score: number;
  /** Replacements made for fatigue. Injury cover is not counted here. */
  substitutionsMade: number;
  tactics: TacticSet;
  multipliers: TacticalMultipliers;
  /**
   * How well this side is playing today, as a multiplier around 1. Drawn once
   * before kickoff from the gameplan's spread - this is what makes two
   * identical sides with identical tactics produce genuinely different matches
   * rather than the same one with noise on top.
   */
  form: number;
}

/** A team before its tactics are known - the AI picks them from its ratings. */
type TeamCore = Omit<TeamState, 'tactics' | 'multipliers' | 'form'>;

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

/**
 * Place-kicking success, centred on the base rate for an average kicker and
 * discounted by how much is left in his legs - a fly-half kicking for the
 * corner in the 78th minute is not the same kicker who started.
 */
function kickSuccessProbability(base: number, kicker: Player | undefined, condition: number): number {
  if (!kicker) {
    return base;
  }
  // 50/99 is an average kicker; each point either side moves the chance.
  const skill = backAttribute(kicker, 'kicking') * condition;
  return clamp(base + (skill - 50) * MATCH.kickingSkillInfluence, 0.05, 0.98);
}

/**
 * Scales a penalty by how far below full fitness a player is: 1 at 100
 * fitness, `atZero` at 0, straight line between.
 *
 * Used for both the energy drain and the injury risk, and linear on purpose.
 * A threshold would make conditioning a pass/fail check - fine at 36, doomed
 * at 35 - when what the brief describes is a player getting steadily easier to
 * run into the ground.
 */
function fitnessMultiplier(player: Player, atZero: number): number {
  return 1 + (atZero - 1) * (1 - clamp(player.fitness, 0, 100) / 100);
}

/**
 * How much of a player's ability is actually available right now. Energy runs
 * down within the match; fitness is what he brought into it. Both bite.
 */
function playerCondition(team: TeamState, player: Player): number {
  const energy = team.energy.get(player.id) ?? ENERGY.startingEnergy;
  const energyPenalty = ENERGY.maxAttributePenalty * (1 - energy / 100);
  const fitnessPenalty = FITNESS.maxAttributePenalty * (1 - player.fitness / 100);
  return clamp(1 - energyPenalty - fitnessPenalty, 0.3, 1);
}

/** Mean condition across everyone currently on the field. */
function teamCondition(team: TeamState): number {
  if (team.onField.length === 0) {
    return 1;
  }
  return (
    team.onField.reduce((total, { player }) => total + playerCondition(team, player), 0) /
    team.onField.length
  );
}

/**
 * Ratings as they stand right now: fewer bodies, tireder ones, whatever form
 * the side turned up in, and the price of its own breakdown choice.
 *
 * Form deliberately does not touch discipline. It is a performance multiplier,
 * and letting it also buy a side out of penalties would mean a good day made
 * you both better and better-behaved. Condition does touch it, because tired
 * players concede penalties - that is the mechanic the energy model is for.
 */
function currentRatings(team: TeamState): TeamRatings {
  const scaled = scaleRatingsForNumbers(team.baseRatings, team.onField.length);
  if (team.onField.length === 0) {
    return scaled;
  }

  const condition = teamCondition(team);
  const performance = condition * team.form;

  return {
    ...scaled,
    attack: scaled.attack * performance,
    // Counter-rucking commits forwards to the ruck, and they are not in the
    // defensive line while they are there.
    defence: scaled.defence * performance * team.multipliers.defenceDrag,
    setPiece: scaled.setPiece * performance,
    discipline: scaled.discipline * condition,
  };
}

/**
 * Who kicks at goal right now: the man the manager designated if he is still on
 * the field, otherwise the best kicker who is.
 *
 * The fallback is not an edge case - it is what happens every time the
 * designated kicker is sin-binned, substituted or carried off, which is also why
 * an id naming nobody in the 23 quietly degrades to the automatic choice rather
 * than throwing. A teamsheet is validated where it is picked, not eighty minutes
 * into a match that cannot be replayed.
 */
function currentGoalKicker(team: TeamState): Player | undefined {
  if (team.goalKickerId !== undefined) {
    const designated = team.onField.find(({ player }) => player.id === team.goalKickerId);
    if (designated) {
      return designated.player;
    }
  }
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
  return pickWeighted(rng, onField, ({ player, position }) => {
    // Forwards take far more contact, so they pick up more knocks - and a
    // player carrying poor fitness into a match is the one who breaks down.
    const contact = isForwardPosition(position) ? 2 : 1;
    return contact * fitnessMultiplier(player, INJURY.riskMultiplierAtZeroFitness);
  });
}

function buildTeam(
  club: Club,
  world: WorldState,
  isHome: boolean,
  options: MatchOptions,
): TeamCore {
  const picked = isHome ? options.homeSquad : options.awaySquad;
  const { starters, bench } =
    picked ??
    selectMatchdaySquad(club, world, {
      unavailablePlayerIds: options.unavailablePlayerIds,
    });
  const homeBoost = isHome ? MATCH.homeAdvantage : 0;

  const energy = new Map<PlayerId, number>();
  for (const { player } of [...starters, ...bench]) {
    energy.set(player.id, ENERGY.startingEnergy);
  }

  const core: TeamCore = {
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
    goalKickerId: isHome ? options.homeGoalKickerId : options.awayGoalKickerId,
    homeBoost,
    baseRatings: ratingsForField(starters, homeBoost),
    stats: emptyStats(),
    score: 0,
    substitutionsMade: 0,
  };
  return core;
}

/** The ratings of whoever is currently on the field, plus the venue. */
function ratingsForField(onField: readonly SelectedPlayer[], homeBoost: number): TeamRatings {
  const ratings = calculateTeamRatings(onField);
  return {
    ...ratings,
    attack: ratings.attack + homeBoost,
    defence: ratings.defence + homeBoost,
    setPiece: ratings.setPiece + homeBoost,
  };
}

/**
 * Re-reads the ratings from who is actually playing. Called by every mutator
 * that changes the XV, so the two cannot drift apart - if they did, a side
 * would keep the quality of players who had left the field.
 */
function refreshRatings(team: Pick<TeamState, 'onField' | 'homeBoost'> & { baseRatings: TeamRatings }): void {
  team.baseRatings = ratingsForField(team.onField, team.homeBoost);
}

/**
 * Locks in a side's tactics and rolls the form it turned up in.
 *
 * The form draw is normal rather than uniform and is taken once, here, rather
 * than per possession: sixty independent per-possession jitters would average
 * out and leave the spread of final scores almost untouched, which is the one
 * thing the gameplan axis exists to move.
 */
function withTactics(core: TeamCore, mine: TacticSet, theirs: TacticSet, rng: Rng): TeamState {
  const multipliers = tacticalMultipliers(mine, theirs);
  return {
    ...core,
    tactics: mine,
    multipliers,
    form: clamp(randomNormal(rng, 1, multipliers.formSpread), 0.7, 1.3),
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

    // Stamina offsets the drain; poor fitness accelerates it, on a slope
    // rather than a threshold.
    const staminaRelief = 1 - ENERGY.staminaOffset * (player.attributes.stamina / 99);
    const fitnessPenalty = fitnessMultiplier(player, ENERGY.drainMultiplierAtZeroFitness);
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
  refreshRatings(team);
}

function removeFromField(team: TeamState, playerId: PlayerId): SelectedPlayer | undefined {
  const index = team.onField.findIndex((s) => s.player.id === playerId);
  if (index < 0) {
    return undefined;
  }
  const removed = (team.onField.splice(index, 1) as [SelectedPlayer])[0];
  refreshRatings(team);
  return removed;
}

/**
 * Brings the best available replacement on in a departing player's jersey.
 *
 * Cover is taken by position first, then from the same unit, then from whoever
 * is left rather than leaving the side short. Position before unit matters: a
 * bench is picked 5-3 and ordered HK, PR, PR, LO, FL, so taking the first
 * forward available would put the reserve hooker into the first forward shirt
 * to come free and burn specialist front-row cover on a second row.
 */
function bringOnReplacement(
  team: TeamState,
  departing: SelectedPlayer,
  minute: number,
  events: MatchEvent[],
): SelectedPlayer | undefined {
  const wantForward = isForwardPosition(departing.position);
  const byPosition = team.bench.findIndex((s) => s.position === departing.position);
  const byUnit = team.bench.findIndex((s) => isForwardPosition(s.position) === wantForward);
  const index = byPosition >= 0 ? byPosition : byUnit >= 0 ? byUnit : 0;

  const [replacement] = team.bench.splice(index, 1) as (SelectedPlayer | undefined)[];
  if (!replacement) {
    return undefined;
  }

  const arriving: SelectedPlayer = { player: replacement.player, position: departing.position };
  team.onField.push(arriving);
  team.appeared.push(arriving);
  refreshRatings(team);
  events.push({
    type: 'substitution',
    minute,
    teamClubId: team.club.id,
    playerOffId: departing.player.id,
    playerOnId: replacement.player.id,
  });
  return arriving;
}

/**
 * Runs the bench the way a coach would: from around the hour, the man with
 * least left in his legs comes off.
 *
 * The manager never makes this call - the brief rules out intervening in a
 * live match, not substitutions themselves. Without it the energy model has
 * nowhere to land, a matchday 23 is really a 15, and naming a strong bench
 * buys nothing.
 */
function maybeSubstitute(rng: Rng, team: TeamState, minute: number, events: MatchEvent[]): void {
  if (
    minute < SUBSTITUTION.windowOpensMinute ||
    team.substitutionsMade >= SUBSTITUTION.maxPerSide ||
    team.bench.length === 0
  ) {
    return;
  }

  let tiredest: SelectedPlayer | undefined;
  let lowestEnergy: number = SUBSTITUTION.energyThreshold;
  for (const selected of team.onField) {
    const energy = team.energy.get(selected.player.id) ?? ENERGY.startingEnergy;
    if (energy < lowestEnergy) {
      tiredest = selected;
      lowestEnergy = energy;
    }
  }

  // Checked before rolling so a side with nobody tired enough doesn't burn a
  // draw, which would make the RNG stream depend on how fresh the XV happened
  // to be.
  if (!tiredest || !randomChance(rng, SUBSTITUTION.chancePerPossession)) {
    return;
  }

  removeFromField(team, tiredest.player.id);
  if (bringOnReplacement(team, tiredest, minute, events)) {
    team.substitutionsMade++;
  } else {
    // Unreachable - the bench was checked non-empty above and nothing since
    // could have emptied it. Kept because the alternative to handling it is
    // asserting it away, and a side quietly playing fourteen for the last
    // twenty minutes is a bug that would never announce itself.
    team.onField.push(tiredest);
    refreshRatings(team);
  }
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

  const homeCore = buildTeam(homeClub, world, true, options);
  const awayCore = buildTeam(awayClub, world, false, options);

  // Both sides commit before kickoff and neither sees the other's sheet, so
  // the AI picks from its own squad profile. Resolved home-then-away, and the
  // form draws taken in the same order, to keep the RNG stream reproducible.
  //
  // Read from the XV alone, deliberately not from `baseRatings`, which has the
  // venue folded into it. Home advantage lands on attack, defence and set
  // piece but not on kicking or discipline, so a side reading its boosted
  // ratings sees a mismatch that is really just the fixture list: the home
  // team concludes it cannot kick and is a runaway favourite, the away team
  // concludes the opposite, and both do it whoever they are playing.
  const homeShape = calculateTeamRatings(homeCore.selected);
  const awayShape = calculateTeamRatings(awayCore.selected);
  const homeTactics = options.homeTactics ?? chooseAiTactics(homeShape, awayShape, rng);
  const awayTactics = options.awayTactics ?? chooseAiTactics(awayShape, homeShape, rng);

  const home = withTactics(homeCore, homeTactics, awayTactics, rng);
  const away = withTactics(awayCore, awayTactics, homeTactics, rng);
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
    maybeSubstitute(rng, home, minute, events);
    maybeSubstitute(rng, away, minute, events);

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
    tactics: { home: home.tactics, away: away.tactics },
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

  // The matrix multiplies a probability that ratings have already decided, so
  // tactics shift expected outcomes without ever determining them - and no
  // extra draw is taken, which keeps the RNG stream tied to events rather than
  // to how the two sides happened to set up.
  const tryChance = clamp(
    scaleByRatings(MATCH.baseTryProbability, attackRatings.attack, defenceRatings.defence) *
      attacking.multipliers.scoring,
    0,
    1,
  );
  const penaltyChance = clamp(
    scaleByRatings(
      MATCH.basePenaltyWonProbability,
      attackRatings.attack,
      // A poorly disciplined defence concedes more penalties.
      defenceRatings.discipline,
    ) * attacking.multipliers.penaltyWon,
    0,
    1,
  );

  if (randomChance(rng, tryChance)) {
    scoreTry(context);
  } else if (randomChance(rng, penaltyChance)) {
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
    kickSuccessProbability(
      MATCH.conversionBaseProbability,
      kicker,
      playerCondition(attacking, kicker),
    ),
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
    kickSuccessProbability(
      MATCH.penaltyGoalBaseProbability,
      kicker,
      playerCondition(attacking, kicker),
    ),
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
  if (
    !kicker ||
    !randomChance(
      rng,
      kickSuccessProbability(
        MATCH.dropGoalBaseProbability,
        kicker,
        playerCondition(attacking, kicker),
      ),
    )
  ) {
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
  // rating of 0 doubles it. Read from current ratings rather than the base
  // ones, so a side that has run itself into the ground starts giving away
  // what it was keeping hold of at half time.
  const disciplineFactor =
    1 + MATCH.disciplineInfluence * (0.5 - currentRatings(defending).discipline / 100);
  const cardChance =
    MATCH.baseCardProbabilityPerPossession *
    Math.max(0, disciplineFactor) *
    // Jackalling and an aggressive gameplan both cost you here.
    defending.multipliers.cardRisk;
  if (!randomChance(rng, clamp(cardChance, 0, 1))) {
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
    // sum it across the XV and spread it over the possessions a side is
    // involved in to get the odds that *someone* here goes down during this
    // one. Summed rather than multiplied by the headcount because the players
    // do not all carry the same risk: a squad running on fumes breaks down
    // more often, which is what makes rotation worth doing.
    const teamInjuriesPerMatch = team.onField.reduce(
      (total, { player }) =>
        total +
        INJURY.baseMatchInjuryProbability *
          fitnessMultiplier(player, INJURY.riskMultiplierAtZeroFitness),
      0,
    );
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
    // Bring on cover if there is any; otherwise the side plays short. Forced
    // changes do not count against the fatigue substitution budget.
    bringOnReplacement(team, victim, minute, events);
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
  // What each side was *trying* to do with the ball. Without this the four
  // attack options are invisible in the only report the manager ever reads.
  const tacticalEdge = home.multipliers.territoryShift - away.multipliers.territoryShift;
  const homeTerritory = clamp(homePercent + kickingEdge + tacticalEdge, 5, 95);
  home.stats.territoryPercent = round1(homeTerritory);
  away.stats.territoryPercent = round1(100 - homeTerritory);
}

/**
 * Set pieces don't drive scoring in this model, but the box score reports
 * them, so they're rolled from the two packs' set-piece ratings - and from how
 * much each side wanted to play there, since a team built around its set piece
 * should visibly have more of them than one throwing it wide.
 */
function simulateSetPieces(rng: Rng, home: TeamState, away: TeamState): void {
  for (const [team, opponent] of [
    [home, away],
    [away, home],
  ] as const) {
    const volume = team.multipliers.setPieceVolume;
    const scrums = Math.max(
      1,
      Math.round(randomInt(rng, MATCH.minScrumsPerSide, MATCH.maxScrumsPerSide) * volume),
    );
    const lineouts = Math.max(
      1,
      Math.round(randomInt(rng, MATCH.minLineoutsPerSide, MATCH.maxLineoutsPerSide) * volume),
    );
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
