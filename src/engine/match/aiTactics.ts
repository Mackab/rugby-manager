// How an AI club decides what to play.
//
// Exists so the matchup matrix is exercised on both sides of every fixture. If
// AI clubs always set the same thing, the matrix collapses into a flat bonus
// for whichever tactic happens to beat it, which is exactly what design brief
// v2 rules out.
//
// A club picks from its *own* profile and the shape of the fixture, never from
// what the opposition chose - both sides pick simultaneously and neither gets
// to read the other's teamsheet. The choice is weighted rather than
// deterministic, so a side with a monstrous pack usually forwards it but not
// invariably, and a season's fixtures cover the matrix rather than four cells
// of it.
//
// Follows the AI pattern established by `proposeAiOffers` in /engine/market:
// pure, seeded, and decided from data the club could actually know.
import { TACTICS } from '../config';
import { pickWeighted, type Rng } from '../rng';
import type {
  AttackTactic,
  BreakdownTactic,
  DefenceTactic,
  GameplanTactic,
  TacticSet,
} from '../types';
import type { TeamRatings } from './ratings';

// Option orders are fixed literals rather than derived from the config object,
// because `pickWeighted` walks them in order and key ordering must never leak
// into the RNG stream.
const ATTACK_OPTIONS: readonly AttackTactic[] = [
  'kicking',
  'set-pieces',
  'pick-and-go',
  'wide-and-fast',
];
const DEFENCE_OPTIONS: readonly DefenceTactic[] = ['blitz', 'drift', 'choke'];
const BREAKDOWN_OPTIONS: readonly BreakdownTactic[] = ['jackal', 'counter-ruck', 'conservative'];
const GAMEPLAN_OPTIONS: readonly GameplanTactic[] = ['aggressive', 'passive', 'defensive'];

/**
 * Rating points of mismatch that count as a pronounced lean. Once the gaps are
 * centred (see `profileOf`) what is left is a few points either way, so three
 * is already a lopsided fixture.
 */
const BIAS_SCALE = 3;

/** Where a side's advantages lie in this particular fixture. */
interface Profile {
  pack: number;
  backs: number;
  kicking: number;
  defence: number;
  organisation: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function core(ratings: TeamRatings): number {
  return (ratings.attack + ratings.defence + ratings.setPiece) / 3;
}

/**
 * Where this side's advantages lie *against this opponent*, as signed leanings.
 *
 * Two centring steps, and both are load-bearing:
 *
 * Each leaning is a gap against the same rating on the other side, not a
 * reading of one squad in isolation. The team ratings are not on a common
 * scale - set piece comes out systematically higher than tactical kicking for
 * every club alive, because they average different attributes - so measuring a
 * side against its own mean makes every team in the game look like a
 * pack-heavy side that cannot kick, and they all pick the same tactics.
 *
 * The gaps are then centred on each other, which strips out how much better
 * one side simply is. Otherwise a class gap would read as an advantage
 * everywhere at once and say nothing about where to attack. What survives both
 * steps is the only thing worth setting up against: which mismatch is biggest.
 */
function profileOf(mine: TeamRatings, theirs: TeamRatings): Profile {
  const gaps = {
    pack: mine.setPiece - theirs.setPiece,
    backs: mine.attack - theirs.attack,
    kicking: mine.tacticalKicking - theirs.tacticalKicking,
    defence: mine.defence - theirs.defence,
    // `discipline` is the mean of the XV's intelligence, which is as close as
    // the model gets to how well a side organises itself without the ball.
    organisation: mine.discipline - theirs.discipline,
  };

  const values = Object.values(gaps);
  const centre = values.reduce((sum, gap) => sum + gap, 0) / values.length;
  const lean = (gap: number): number => clamp((gap - centre) / BIAS_SCALE, -1, 1);

  return {
    pack: lean(gaps.pack),
    backs: lean(gaps.backs),
    kicking: lean(gaps.kicking),
    defence: lean(gaps.defence),
    organisation: lean(gaps.organisation),
  };
}

/**
 * Turns a signed leaning into a selection weight.
 *
 * Exponential rather than linear so it cannot reach zero and never needs a
 * floor clamping it off one. A linear weight goes negative on a pronounced
 * leaning, and floored at some small number it makes every unfavoured option
 * equally near-impossible - which quietly collapses the AI onto two or three
 * tactics and leaves most of the matrix untested across a whole season.
 */
function weightFor(lean: number): number {
  return Math.exp(TACTICS.ai.profileWeight * lean);
}

function attackWeight(option: AttackTactic, profile: Profile): number {
  switch (option) {
    case 'kicking':
      return weightFor(profile.kicking);
    case 'set-pieces':
      return weightFor(profile.pack);
    // A forward-oriented side that can't kick has to carry the ball up itself.
    case 'pick-and-go':
      return weightFor(profile.pack * 0.7 - profile.kicking * 0.3);
    case 'wide-and-fast':
      return weightFor(profile.backs);
  }
}

function defenceWeight(option: DefenceTactic, profile: Profile): number {
  switch (option) {
    // Rushing up is a fitness and tackling bet; drifting is a reading one.
    case 'blitz':
      return weightFor(profile.defence);
    case 'drift':
      return weightFor(profile.organisation);
    case 'choke':
      return weightFor(profile.pack);
  }
}

function breakdownWeight(option: BreakdownTactic, profile: Profile): number {
  switch (option) {
    // Jackalling is only worth the penalty risk if the back row is good enough
    // to win the ball and disciplined enough not to give it straight back.
    case 'jackal':
      return weightFor(profile.pack * 0.8 + profile.organisation * 0.4);
    case 'counter-ruck':
      return weightFor(profile.pack);
    case 'conservative':
      return weightFor(profile.defence);
  }
}

/**
 * Gameplan comes from the fixture rather than the squad, because it is a bet
 * on variance rather than a strength. An underdog wants a wide spread of
 * outcomes - it only wins in the tail - while a clear favourite wants the
 * match to be as boring as possible.
 */
function gameplanWeight(option: GameplanTactic, ratingGap: number): number {
  const { decisiveRatingGap, underdogAggressionWeight, favouriteCautionWeight } = TACTICS.ai;

  if (ratingGap <= -decisiveRatingGap) {
    return option === 'aggressive' ? underdogAggressionWeight : 1;
  }
  if (ratingGap >= decisiveRatingGap) {
    return option === 'defensive' ? favouriteCautionWeight : 1;
  }
  // An even match: no reason to reach for the tails either way.
  return option === 'passive' ? 1.5 : 1;
}

/**
 * Picks a tactic set for a club with no manager behind it.
 *
 * Consumes exactly four draws from the generator, one per axis, always in the
 * same order - so a fixture's tactics are reproducible from its seed.
 */
export function chooseAiTactics(mine: TeamRatings, theirs: TeamRatings, rng: Rng): TacticSet {
  const profile = profileOf(mine, theirs);
  const ratingGap = core(mine) - core(theirs);

  return {
    attack: pickWeighted(rng, ATTACK_OPTIONS, (option) => attackWeight(option, profile)),
    defence: pickWeighted(rng, DEFENCE_OPTIONS, (option) => defenceWeight(option, profile)),
    breakdown: pickWeighted(rng, BREAKDOWN_OPTIONS, (option) => breakdownWeight(option, profile)),
    gameplan: pickWeighted(rng, GAMEPLAN_OPTIONS, (option) => gameplanWeight(option, ratingGap)),
  };
}
