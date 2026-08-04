import { z } from 'zod';

// The four tactical axes set per match (design brief v2).
//
// These counter each other in a matchup matrix rather than acting as flat
// bonuses: no option is universally best, each is strong against some
// opposition choices and weak against others. The matrix itself lives in
// /engine/config.ts as tuning data.

export const attackTacticSchema = z.enum([
  'kicking',
  'set-pieces',
  'pick-and-go',
  'wide-and-fast',
]);

export const defenceTacticSchema = z.enum(['blitz', 'drift', 'choke']);

export const breakdownTacticSchema = z.enum(['jackal', 'counter-ruck', 'conservative']);

/**
 * Not a counter but a variance and discipline multiplier: aggressive widens
 * the outcome spread both ways and raises penalty and card rates, defensive
 * narrows it and lowers scoring for both sides.
 */
export const gameplanTacticSchema = z.enum(['aggressive', 'passive', 'defensive']);

export const tacticSetSchema = z.object({
  attack: attackTacticSchema,
  defence: defenceTacticSchema,
  breakdown: breakdownTacticSchema,
  gameplan: gameplanTacticSchema,
});
