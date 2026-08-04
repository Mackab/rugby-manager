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
const STARTING_POSITIONS: readonly Position[] = [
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
const BENCH_POSITIONS: readonly Position[] = ['HK', 'LH', 'TH', 'L5', 'FL', 'SH', 'FH', 'IC'];

export interface MatchdaySquad {
  starters: Player[];
  bench: Player[];
}

function isAvailable(player: Player): boolean {
  return player.injury.status === 'fit';
}

/** Higher is better. A specialist beats a more able player out of position. */
function suitability(player: Player, position: Position): number {
  const index = player.positions.indexOf(position);
  if (index === 0) {
    return player.currentAbility + 40;
  }
  if (index > 0) {
    return player.currentAbility + 20;
  }
  return player.currentAbility;
}

function pickBest(candidates: Player[], position: Position): Player | undefined {
  let best: Player | undefined;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    const score = suitability(candidate, position);
    // Ties break on id so selection stays deterministic regardless of the
    // order players happen to arrive in.
    if (score > bestScore || (score === bestScore && best && candidate.id < best.id)) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

function fill(positions: readonly Position[], pool: Player[]): Player[] {
  const chosen: Player[] = [];
  for (const position of positions) {
    const player = pickBest(pool, position);
    if (!player) {
      break;
    }
    chosen.push(player);
    pool.splice(pool.indexOf(player), 1);
  }
  return chosen;
}

/**
 * Selects the strongest available 23. Returns a short squad rather than
 * throwing if a club cannot field 23 fit players - injury crises are a normal
 * part of a season, and the simulator copes with whoever turns up.
 */
export function selectMatchdaySquad(club: Club, world: WorldState): MatchdaySquad {
  const pool = club.squadPlayerIds
    .map((id) => world.players[id])
    .filter((player): player is Player => player !== undefined && isAvailable(player));

  const starters = fill(STARTING_POSITIONS, pool);
  const bench = fill(BENCH_POSITIONS, pool);

  return { starters, bench };
}
