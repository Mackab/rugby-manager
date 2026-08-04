// Builds the starting SaveGame for a new career: the loaded world plus the
// manager the player created, at day 1 of season 1.
//
// `now` is injected rather than read from the clock so this stays a pure
// function - same inputs, same output (code style guide §5). The real
// timestamp is only ever save metadata; in-game time is `currentDate`.
import { CURRENT_SAVE_VERSION } from './saveVersion';
import type { ClubId, GameDate, Manager, ManagerId, SaveGame, SaveGameId, WorldState } from './types';

// Returned fresh each call rather than shared as a module-level constant:
// aliasing one object into both `currentDate` and `careerHistory[0].startDate`
// means any future in-place day advance would silently rewrite career history.
const newGameStartDate = (): GameDate => ({ season: 1, day: 1 });

const MANAGER_ID = 'manager-1' as ManagerId;
const SAVE_ID = 'main' as SaveGameId;

export interface NewGameOptions {
  world: WorldState;
  firstName: string;
  lastName: string;
  /** The club the player takes charge of. Must exist in `world`. */
  clubId: ClubId;
  /** Seed for the career's PRNG; the whole save replays from this. */
  seed: number;
  /** Real-world ISO timestamp for save metadata. */
  now: string;
}

export function createNewGame(options: NewGameOptions): SaveGame {
  const { world, firstName, lastName, clubId, seed, now } = options;

  if (!world.clubs[clubId]) {
    throw new Error(`Cannot start a career at unknown club ${clubId}`);
  }

  const manager: Manager = {
    id: MANAGER_ID,
    firstName,
    lastName,
    clubId,
    // Boards start neutral-positive: a new appointment has credit to spend.
    boardConfidence: 60,
    careerHistory: [
      {
        clubId,
        startDate: newGameStartDate(),
        endDate: null,
        outcome: 'active',
      },
    ],
  };

  return {
    id: SAVE_ID,
    saveVersion: CURRENT_SAVE_VERSION,
    createdAt: now,
    updatedAt: now,
    rngState: seed >>> 0,
    currentDate: newGameStartDate(),
    managerId: manager.id,
    world: {
      ...world,
      managers: { ...world.managers, [manager.id]: manager },
    },
  };
}
