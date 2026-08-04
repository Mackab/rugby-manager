// The derived overall rating.
//
// Overall is computed from attributes and never stored (design brief v2).
// That matters beyond tidiness: when the rating was a stored number nudged
// alongside attribute changes, the two could - and did - drift apart. Deriving
// it means a player's rating is always exactly what his attributes say.
//
// Weighting is per position, because the same attributes matter very
// differently to a prop and a wing.
import { POSITION_ATTRIBUTE_WEIGHTS } from '../config';
import type { PlayerAttributes, Position } from '../types';

/** Attributes as a flat lookup, so weights can be applied by name. */
export function attributeEntries(attributes: PlayerAttributes): Record<string, number> {
  const { unit, ...rest } = attributes;
  void unit;
  return rest as unknown as Record<string, number>;
}

/**
 * Weights are only meaningful if they sum to 1 - that is what keeps overall on
 * the same 0-99 scale as the attributes feeding it, and therefore comparable
 * between a hooker and a fullback. Checked rather than trusted, because a
 * hand-edited table is easy to get subtly wrong.
 */
export function assertWeightsNormalised(tolerance = 1e-9): void {
  for (const [position, weights] of Object.entries(POSITION_ATTRIBUTE_WEIGHTS)) {
    const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
    if (Math.abs(total - 1) > tolerance) {
      throw new Error(
        `Attribute weights for ${position} sum to ${total.toFixed(6)}, expected 1. ` +
          'Overall ratings would not be comparable across positions.',
      );
    }
  }
}

/**
 * A player's overall rating on the same 0-99 scale as his attributes.
 *
 * Weights naming an attribute the player doesn't have (a back has no
 * scrummaging) contribute nothing. The position tables are written so this
 * only ever applies to zero-weighted entries.
 */
export function calculateOverall(player: {
  position: Position;
  attributes: PlayerAttributes;
}): number {
  const weights = POSITION_ATTRIBUTE_WEIGHTS[player.position];
  const values = attributeEntries(player.attributes);

  let total = 0;
  for (const [attribute, weight] of Object.entries(weights)) {
    const value = values[attribute];
    if (value !== undefined) {
      total += value * weight;
    }
  }

  return Math.round(Math.min(99, Math.max(0, total)));
}

/** Which unit a position belongs to. Forwards contest the set piece. */
const FORWARD_POSITIONS: readonly Position[] = ['PR', 'HK', 'LO', 'FL', 'N8'];

export function isForwardPosition(position: Position): boolean {
  return FORWARD_POSITIONS.includes(position);
}

export function unitForPosition(position: Position): 'forward' | 'back' {
  return isForwardPosition(position) ? 'forward' : 'back';
}
