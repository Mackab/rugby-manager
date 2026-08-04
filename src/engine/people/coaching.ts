// Turns a club's backroom staff into the quality numbers the rest of the
// engine cares about.
//
// Models why clubs with the same facilities still develop players at different
// rates: the staff. The four categories do different jobs (design brief v2) -
// coaches run training, fitness trainers handle conditioning and recovery,
// physios shorten injury lay-offs - so they are rated separately rather than
// averaged into one number.
import { FITNESS, INJURY } from '../config';
import type { Club, Staff, WorldState } from '../types';

const HEAD_COACH_WEIGHT = 2;
const SPECIALIST_COACH_WEIGHT = 1;

function staffOf(club: Club, world: WorldState): Staff[] {
  return club.staffIds
    .map((id) => world.staff[id])
    .filter((member): member is Staff => member !== undefined);
}

function average(values: readonly number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

/**
 * Coaching quality, 0-99. Only coaches count - a scout or physio does not run
 * training sessions - and the head coach carries more weight because he sets
 * what the week looks like.
 */
export function coachingQuality(club: Club, world: WorldState): number {
  let weightedTotal = 0;
  let weight = 0;

  for (const member of staffOf(club, world)) {
    if (member.role !== 'coach') {
      continue;
    }
    const { attack, defence, setPiece, technical, manManagement } = member.coaching;
    const quality = average([attack, defence, setPiece, technical, manManagement]);
    const memberWeight = member.speciality === 'head' ? HEAD_COACH_WEIGHT : SPECIALIST_COACH_WEIGHT;

    weightedTotal += quality * memberWeight;
    weight += memberWeight;
  }

  return weight === 0 ? 0 : weightedTotal / weight;
}

/** Fitness-trainer quality, 0-99: conditioning gains and fitness recovery. */
export function fitnessTrainingQuality(club: Club, world: WorldState): number {
  const trainers = staffOf(club, world).filter(
    (member): member is Extract<Staff, { role: 'fitnessTrainer' }> =>
      member.role === 'fitnessTrainer',
  );
  return average(trainers.map((t) => average([t.fitness.conditioning, t.fitness.recovery])));
}

/** Physiotherapy quality, 0-99: how fast the treatment room turns players around. */
export function medicalQuality(club: Club, world: WorldState): number {
  const physios = staffOf(club, world).filter(
    (member): member is Extract<Staff, { role: 'physio' }> => member.role === 'physio',
  );
  return average(physios.map((p) => average([p.medical.treatment, p.medical.injuryPrevention])));
}

/** Scouting quality, 0-99: report speed and accuracy. */
export function scoutingQuality(club: Club, world: WorldState): number {
  const scouts = staffOf(club, world).filter(
    (member): member is Extract<Staff, { role: 'scout' }> => member.role === 'scout',
  );
  return average(
    scouts.map((s) =>
      average([s.scouting.judgingAbility, s.scouting.judgingPotential, s.scouting.regionKnowledge]),
    ),
  );
}

/**
 * Fitness recovered in a day of rest at this club. Better fitness trainers
 * turn players around faster, which is the whole point of employing them.
 */
export function dailyFitnessRecovery(club: Club, world: WorldState): number {
  const trainerBonus =
    1 + (fitnessTrainingQuality(club, world) / 99) * FITNESS.maxTrainerRecoveryBonus;
  return FITNESS.recoveryPerRestDay * trainerBonus;
}

/**
 * How long an injury actually keeps a player out at this club. Physiotherapist
 * quality shortens recovery (design brief v2), but never to nothing.
 */
export function adjustedInjuryDays(club: Club, world: WorldState, baseDays: number): number {
  const reduction = (medicalQuality(club, world) / 99) * INJURY.maxPhysioRecoveryReduction;
  return Math.max(1, Math.round(baseDays * (1 - reduction)));
}
