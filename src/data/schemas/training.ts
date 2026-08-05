import { z } from 'zod';

// Training schedules. Forwards and backs train separately and a schedule is
// changeable at any time (design brief v2), so a club carries one general focus
// plus a drill per unit.
//
// These enums live here rather than being read off the weight tables in
// `/engine/config.ts` as `keyof typeof`. Schemas are the contract and types are
// derived from them (code style guide §6); the config tables are annotated
// `Record<TrainingFocus, ...>` so a drill named here and missing there is a
// compile error rather than an `undefined` lookup that reads as "no effect".

/** General drills, run by both units. */
export const trainingFocusSchema = z.enum([
  'fitness',
  'tackling',
  'set-pieces',
  'theory',
  'balanced',
]);

export const forwardDrillSchema = z.enum(['scrummaging', 'lineout', 'breakdown']);

export const backDrillSchema = z.enum(['passing', 'kicking', 'offensive']);

export const trainingScheduleSchema = z.object({
  focus: trainingFocusSchema,
  forwardDrill: forwardDrillSchema,
  backDrill: backDrillSchema,
});
