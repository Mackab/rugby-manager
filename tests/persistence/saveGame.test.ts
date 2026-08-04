import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { createNewGame } from '../../src/engine/newGame';
import { CURRENT_SAVE_VERSION } from '../../src/engine/saveVersion';
import type { ClubId } from '../../src/engine/types';
import { WorldIntegrityError } from '../../src/engine/worldIntegrity';
import { migrateSave, SaveMigrationError } from '../../src/persistence/migrations';
import { deserializeSave, serializeSave } from '../../src/persistence/serialization';

const NOW = '2026-08-04T12:00:00.000Z';

function newSave() {
  return createNewGame({
    world: loadWorld(),
    firstName: 'Alex',
    lastName: 'Kelly',
    clubId: 'leinster' as ClubId,
    seed: 999,
    now: NOW,
  });
}

/**
 * A save in the genuine v1 shape: no `world.staff`, and clubs carrying the
 * pre-rename `competitionId` with no `staffIds`. Built by degrading a current
 * save rather than checked in as a fixture, but it must degrade *every* field
 * that changed - deriving it from the current shape and only deleting `staff`
 * is what let a broken migration pass review once.
 */
function legacyV1Save(): Record<string, unknown> {
  const legacy = JSON.parse(serializeSave(newSave())) as Record<string, unknown>;
  legacy.saveVersion = 1;

  const world = legacy.world as Record<string, unknown>;
  delete world.staff;

  const clubs = world.clubs as Record<string, Record<string, unknown>>;
  for (const club of Object.values(clubs)) {
    club.competitionId = club.leagueCompetitionId;
    delete club.leagueCompetitionId;
    delete club.staffIds;
  }

  return legacy;
}

describe('save round-trip', () => {
  it('survives serialize -> deserialize unchanged', () => {
    const save = newSave();
    expect(deserializeSave(serializeSave(save))).toEqual(save);
  });

  it('preserves the RNG state so a resumed career continues its sequence', () => {
    const save = { ...newSave(), rngState: 4242 };
    expect(deserializeSave(serializeSave(save)).rngState).toBe(4242);
  });

  it('rejects malformed JSON', () => {
    expect(() => deserializeSave('{not json')).toThrow(SyntaxError);
  });

  it('rejects a save whose contents do not match the schema', () => {
    const corrupt = { ...newSave(), currentDate: { season: 'soon' } };
    expect(() => deserializeSave(JSON.stringify(corrupt))).toThrow();
  });

  it('rejects a schema-valid save whose entities disagree with each other', () => {
    // Every entity here is individually well-formed, so schema validation
    // passes; only a cross-reference check catches it. Without that, the
    // player silently disappears from his club's squad screens.
    const save = JSON.parse(serializeSave(newSave())) as Record<string, unknown>;
    const world = save.world as Record<string, Record<string, Record<string, unknown>>>;
    const club = Object.values(world.clubs!)[0]!;
    const squad = club.squadPlayerIds as string[];
    club.squadPlayerIds = squad.slice(1);

    expect(() => deserializeSave(JSON.stringify(save))).toThrow(WorldIntegrityError);
  });
});

describe('migrateSave', () => {
  it('leaves a current-version save alone', () => {
    const save = newSave();
    expect(migrateSave(JSON.parse(serializeSave(save)))).toEqual(
      JSON.parse(serializeSave(save)),
    );
  });

  it('upgrades a v1 save by adding staff and renaming the club league field', () => {
    const legacy = legacyV1Save();

    const migrated = migrateSave(legacy);

    expect(migrated.saveVersion).toBe(CURRENT_SAVE_VERSION);
    const world = migrated.world as Record<string, unknown>;
    expect(world.staff).toEqual({});
    for (const club of Object.values(world.clubs as Record<string, Record<string, unknown>>)) {
      expect(club.staffIds).toEqual([]);
      expect(club.leagueCompetitionId).toBeDefined();
      expect(club.competitionId).toBeUndefined();
    }
  });

  it('produces a v1-migrated save that still validates', () => {
    expect(() => deserializeSave(JSON.stringify(legacyV1Save()))).not.toThrow();
  });

  it('refuses a save from a newer build', () => {
    const future = { ...JSON.parse(serializeSave(newSave())), saveVersion: 99 };
    expect(() => migrateSave(future)).toThrow(SaveMigrationError);
    expect(() => migrateSave(future)).toThrow(/newer than this build/i);
  });

  it('rejects data with no usable version', () => {
    expect(() => migrateSave({ world: {} })).toThrow(SaveMigrationError);
    expect(() => migrateSave(null)).toThrow(SaveMigrationError);
  });
});
