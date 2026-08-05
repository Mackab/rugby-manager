// Builds the starting SaveGame for a new career: the loaded world plus the
// manager the player created, at day 1 of the season.
//
// A playthrough begins two months before the season opens (design brief v2),
// which is what day 1 of the season data anchors - so a new career starts in
// pre-season with contracts to sort out and training to set.
//
// `now` is injected rather than read from the clock so this stays a pure
// function - same inputs, same output (code style guide §5). The real
// timestamp is only ever save metadata; in-game time is `currentDate`.
import { generateInitialContracts } from './market';
import { createRng } from './rng';
import { CURRENT_SAVE_VERSION } from './saveVersion';
import type {
  ClubId,
  GameDate,
  Manager,
  ManagerBackground,
  ManagerId,
  SaveGame,
  SaveGameId,
  WorldState,
} from './types';

const MANAGER_ID = 'manager-1' as ManagerId;
const SAVE_ID = 'main' as SaveGameId;

export interface NewGameOptions {
  world: WorldState;
  firstName: string;
  lastName: string;
  age: number;
  nationality: string;
  /** Affects only how the news feed writes about the manager. */
  background: ManagerBackground;
  /** The club the player takes charge of. Must exist in `world`. */
  clubId: ClubId;
  /** Seed for the career's PRNG; the whole save replays from this. */
  seed: number;
  /** Real-world ISO timestamp for save metadata. */
  now: string;
}

/**
 * Day 1 of the world's earliest season. Returned fresh each call rather than
 * shared as a module-level constant: aliasing one object into both
 * `currentDate` and a contract's start date means any future in-place day
 * advance would silently rewrite the other.
 */
function startDateFor(world: WorldState): GameDate {
  const seasonNumbers = Object.values(world.seasons)
    .filter((season): season is NonNullable<typeof season> => season !== undefined)
    .map((season) => season.seasonNumber);

  if (seasonNumbers.length === 0) {
    throw new Error('Cannot start a career in a world with no seasons');
  }
  return { season: Math.min(...seasonNumbers), day: 1 };
}

export function createNewGame(options: NewGameOptions): SaveGame {
  const { world, firstName, lastName, age, nationality, background, clubId, seed, now } = options;

  if (!world.clubs[clubId]) {
    throw new Error(`Cannot start a career at unknown club ${clubId}`);
  }

  const manager: Manager = {
    id: MANAGER_ID,
    firstName,
    lastName,
    age,
    nationality,
    background,
    clubId,
  };

  // The shipped world has no contracts - they're a running-game fact, not
  // content - so a career generates them at kickoff. Without this every
  // player and staff member would read as a free agent.
  const startDate = startDateFor(world);
  const rng = createRng(seed);
  const contracts = generateInitialContracts(world, startDate, rng);

  return {
    id: SAVE_ID,
    saveVersion: CURRENT_SAVE_VERSION,
    createdAt: now,
    updatedAt: now,
    // Stored *after* contract generation, so resuming the save continues the
    // sequence rather than replaying the draws that built the squads.
    rngState: rng.getState(),
    currentDate: startDate,
    // A new career starts on the first day of pre-season with nothing behind
    // it, so there is no transition to report.
    halts: [],
    managerId: manager.id,
    world: {
      ...world,
      contracts,
      managers: { ...world.managers, [manager.id]: manager },
    },
  };
}
