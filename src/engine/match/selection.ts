// Picks a matchday 23 from a club's squad.
//
// Models the shape of a real rugby teamsheet: eight forwards and seven backs
// in fixed jersey positions, then a bench that in the modern game is almost
// always five forwards and three backs ("5-3"), because front-row cover is
// mandatory and forwards tire fastest.
//
// A player has one position, but a teamsheet has fifteen numbered shirts, so
// the same position fills several of them - two props, two locks, two
// flankers, two centres, two wings. Covering out of position is normal and
// this copes with it, just badly, which is the point.
//
// This is the auto-pick the brief asks for as a starting point; manual
// selection sits on top of it in the UI.
import { FITNESS } from '../config';
import { calculateOverall, isForwardPosition } from '../people/overall';
import type { Club, Player, Position, WorldState } from '../types';

/** The 15 starting jerseys, in shirt-number order. */
export const STARTING_POSITIONS: readonly Position[] = [
  'PR', // 1 loosehead
  'HK',
  'PR', // 3 tighthead
  'LO',
  'LO',
  'FL', // 6 blindside
  'FL', // 7 openside
  'N8',
  'SH',
  'FH',
  'W',
  'C', // 12 inside centre
  'C', // 13 outside centre
  'W',
  'FB',
];

/** Bench cover, in the conventional 5-3 order. */
export const BENCH_POSITIONS: readonly Position[] = [
  'HK',
  'PR',
  'PR',
  'LO',
  'FL',
  'SH',
  'FH',
  'C',
];

/**
 * A player together with the jersey he was picked in, which is not always his
 * own position when a squad is stretched.
 */
export interface SelectedPlayer {
  player: Player;
  position: Position;
}

export interface MatchdaySquad {
  starters: SelectedPlayer[];
  bench: SelectedPlayer[];
}

export interface SelectionOptions {
  /**
   * Players unavailable for reasons outside the squad list - in practice,
   * away with their union during an international window.
   */
  unavailablePlayerIds?: readonly Player['id'][];
}

/** Injured players cannot be selected; badly jaded ones cannot start. */
function isAvailable(player: Player): boolean {
  return player.injury === null;
}

function canStart(player: Player): boolean {
  return player.fitness > FITNESS.unfitToStartThreshold;
}

/**
 * Higher is better. Positional fit dominates ability: a genuine openside is
 * picked at 7 ahead of a better winger, because ability only decides between
 * players who can actually do the job. The tiers are spaced wider than the
 * 0-99 rating scale so they cannot be outweighed by it.
 */
function suitability(player: Player, position: Position): number {
  if (player.position === position) {
    return 2000 + calculateOverall(player);
  }
  // Covering within your own unit is a stretch; across units it is a mess.
  const sameUnit = isForwardPosition(player.position) === isForwardPosition(position);
  return (sameUnit ? 1000 : 0) + calculateOverall(player);
}

function pickBest(candidates: readonly SelectedPlayer[], position: Position): number {
  let bestIndex = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i] as SelectedPlayer;
    const score = suitability(candidate.player, position);
    // Ties break on id so selection stays deterministic regardless of the
    // order players happen to arrive in.
    if (
      score > bestScore ||
      (score === bestScore &&
        bestIndex >= 0 &&
        candidate.player.id < (candidates[bestIndex] as SelectedPlayer).player.id)
    ) {
      bestIndex = i;
      bestScore = score;
    }
  }
  return bestIndex;
}

function fill(positions: readonly Position[], pool: SelectedPlayer[]): SelectedPlayer[] {
  const chosen: SelectedPlayer[] = [];
  for (const position of positions) {
    const index = pickBest(pool, position);
    if (index < 0) {
      break;
    }
    const [picked] = pool.splice(index, 1) as [SelectedPlayer];
    chosen.push({ player: picked.player, position });
  }
  return chosen;
}

/**
 * Selects the strongest available 23. Returns a short squad rather than
 * throwing if a club cannot field 23 - injury crises and international
 * windows are a normal part of a season, and the simulator copes with
 * whoever turns up.
 */
export function selectMatchdaySquad(
  club: Club,
  world: WorldState,
  options: SelectionOptions = {},
): MatchdaySquad {
  const unavailable = new Set(options.unavailablePlayerIds ?? []);

  const available = club.squadPlayerIds
    .map((id) => world.players[id])
    .filter(
      (player): player is Player =>
        player !== undefined && isAvailable(player) && !unavailable.has(player.id),
    );

  // A player too jaded to start can still be named on the bench.
  const startingPool: SelectedPlayer[] = available
    .filter(canStart)
    .map((player) => ({ player, position: player.position }));

  const starters = fill(STARTING_POSITIONS, startingPool);

  const startedIds = new Set(starters.map((s) => s.player.id));
  const benchPool: SelectedPlayer[] = available
    .filter((player) => !startedIds.has(player.id))
    .map((player) => ({ player, position: player.position }));

  const bench = fill(BENCH_POSITIONS, benchPool);

  return { starters, bench };
}
