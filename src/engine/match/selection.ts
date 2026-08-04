// Picks a matchday 23 from a club's squad.
//
// Models the shape of a real rugby teamsheet: eight forwards and seven backs
// in fixed jersey positions, then a bench that in the modern game is almost
// always five forwards and three backs ("5-3"), because front-row cover is
// mandatory and forwards tire fastest.
//
// This is deliberately a simple best-available picker rather than a tactics
// system - it exists so a season can be simulated headless before any team
// selection screen exists (code style guide §3).
import type { Club, Player, Position, WorldState } from '../types';

/** The 15 starting jerseys, in shirt-number order. */
export const STARTING_POSITIONS: readonly Position[] = [
  'LH',
  'HK',
  'TH',
  'L4',
  'L5',
  'FL',
  'FL',
  'N8',
  'SH',
  'FH',
  'W',
  'IC',
  'OC',
  'W',
  'FB',
];

/** Bench cover, in the conventional order. */
export const BENCH_POSITIONS: readonly Position[] = ['HK', 'LH', 'TH', 'L5', 'FL', 'SH', 'FH', 'IC'];

/** A player together with the jersey they were picked in, which is not always
 *  one of their listed positions when a squad is stretched. */
export interface SelectedPlayer {
  player: Player;
  position: Position;
}

export interface MatchdaySquad {
  starters: SelectedPlayer[];
  bench: SelectedPlayer[];
}

function isAvailable(player: Player): boolean {
  return player.injury.status === 'fit';
}

/**
 * Higher is better. Positional fit dominates ability: a genuine openside is
 * picked at 7 ahead of a better winger, because ability only decides between
 * players who can actually do the job. The tiers are spaced wider than the
 * 1-200 ability scale so they cannot be outweighed by it.
 */
function suitability(player: Player, position: Position): number {
  const index = player.positions.indexOf(position);
  const tier = index === 0 ? 2 : index > 0 ? 1 : 0;
  return tier * 1000 + player.currentAbility;
}

function pickBest(candidates: SelectedPlayer[], position: Position): number {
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
 * throwing if a club cannot field 23 fit players - injury crises are a normal
 * part of a season, and the simulator copes with whoever turns up.
 */
export function selectMatchdaySquad(club: Club, world: WorldState): MatchdaySquad {
  const pool: SelectedPlayer[] = club.squadPlayerIds
    .map((id) => world.players[id])
    .filter((player): player is Player => player !== undefined && isAvailable(player))
    .map((player) => ({ player, position: player.positions[0] as Position }));

  const starters = fill(STARTING_POSITIONS, pool);
  const bench = fill(BENCH_POSITIONS, pool);

  return { starters, bench };
}
