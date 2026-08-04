// Save migrations. Old saves are never silently broken: a save written by
// an earlier version is upgraded step by step until it matches the current
// shape, then validated (code style guide §6).
//
// Each migration takes the raw parsed JSON of version N and returns raw
// JSON of version N+1. They deliberately work on `unknown`/loose shapes
// rather than the current domain types - a migration must keep describing
// the old format correctly even after the types have moved on.
import { CURRENT_SAVE_VERSION } from '../engine/saveVersion';

type RawSave = Record<string, unknown>;

export type Migration = (save: RawSave) => RawSave;

/** Keyed by the version being migrated *from*. */
export const migrations: Record<number, Migration> = {
  // v1 had no staff in the world, and clubs predate both `staffIds` and the
  // `competitionId` -> `leagueCompetitionId` rename that landed alongside the
  // cup competition.
  1: (save) => {
    const world = (save.world ?? {}) as Record<string, unknown>;
    const clubs = (world.clubs ?? {}) as Record<string, Record<string, unknown>>;
    const migratedClubs: Record<string, unknown> = {};
    for (const [clubId, club] of Object.entries(clubs)) {
      const { competitionId, ...rest } = club;
      migratedClubs[clubId] = {
        ...rest,
        leagueCompetitionId: rest.leagueCompetitionId ?? competitionId,
        staffIds: club.staffIds ?? [],
      };
    }
    return {
      ...save,
      saveVersion: 2,
      world: { ...world, staff: world.staff ?? {}, clubs: migratedClubs },
    };
  },
};

export class SaveMigrationError extends Error {}

/**
 * Upgrades a raw save to the current version. Does not validate the result -
 * callers run it through `saveGameSchema` afterwards.
 */
export function migrateSave(raw: unknown): RawSave {
  if (typeof raw !== 'object' || raw === null) {
    throw new SaveMigrationError('Save data is not an object');
  }

  let save = raw as RawSave;
  const version = save.saveVersion;

  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new SaveMigrationError('Save data has no integer saveVersion');
  }
  if (version > CURRENT_SAVE_VERSION) {
    throw new SaveMigrationError(
      `Save is version ${version}, newer than this build supports (${CURRENT_SAVE_VERSION}). ` +
        'Update the game to load it.',
    );
  }

  let current = version;
  while (current < CURRENT_SAVE_VERSION) {
    const migration = migrations[current];
    if (!migration) {
      throw new SaveMigrationError(`No migration from save version ${current}`);
    }
    save = migration(save);
    const next = save.saveVersion;
    if (next !== current + 1) {
      throw new SaveMigrationError(
        `Migration from version ${current} did not produce version ${current + 1}`,
      );
    }
    current = next;
  }

  return save;
}
