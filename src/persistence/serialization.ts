// Save serialization. Kept free of any storage concern so it can be tested
// headless - Dexie only ever hands this module a string.
import { saveGameSchema } from '../data/schemas';
import type { SaveGame } from '../engine/types';
import { assertWorldIntegrity } from '../engine/worldIntegrity';
import { migrateSave } from './migrations';

export function serializeSave(save: SaveGame): string {
  return JSON.stringify(save);
}

/**
 * Parses, migrates, and validates a save. Throws SaveMigrationError for a
 * save this build can't upgrade, SyntaxError for malformed JSON, ZodError if
 * the migrated save still doesn't match the current schema, or
 * WorldIntegrityError if its entities no longer reference each other
 * consistently.
 *
 * The integrity pass matters as much here as at content load: a save embeds a
 * whole WorldState, and a migration bug that leaves dangling references would
 * otherwise surface much later as entities quietly missing from the UI.
 */
export function deserializeSave(json: string): SaveGame {
  const migrated = migrateSave(JSON.parse(json));
  const save = saveGameSchema.parse(migrated);
  assertWorldIntegrity(save.world);
  return save;
}
