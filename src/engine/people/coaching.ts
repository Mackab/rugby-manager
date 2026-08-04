// Turns a club's coaching staff into the single quality number development
// cares about.
//
// Models why clubs with the same facilities still develop players at different
// rates: the coaches. Only coaches count - a scout or physio does not run
// training sessions - and the head coach carries more weight than a specialist
// because he sets what the week looks like.
import type { Club, WorldState } from '../types';

const HEAD_COACH_WEIGHT = 2;
const SPECIALIST_COACH_WEIGHT = 1;

/** 0-100. Returns 0 for a club with no coaches on the books. */
export function coachingQuality(club: Club, world: WorldState): number {
  let weightedTotal = 0;
  let weight = 0;

  for (const staffId of club.staffIds) {
    const member = world.staff[staffId];
    if (!member || member.role !== 'coach') {
      continue;
    }
    const { attack, defence, setPiece, fitness, manManagement } = member.coaching;
    const average = (attack + defence + setPiece + fitness + manManagement) / 5;
    const memberWeight =
      member.speciality === 'head' ? HEAD_COACH_WEIGHT : SPECIALIST_COACH_WEIGHT;

    weightedTotal += average * memberWeight;
    weight += memberWeight;
  }

  if (weight === 0) {
    return 0;
  }
  // Attributes are 1-20; the result is 0-100.
  return (weightedTotal / weight / 20) * 100;
}
