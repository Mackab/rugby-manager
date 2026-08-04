// Save serialization. Kept free of any storage concern so it can be tested
// headless - Dexie only ever hands this module a string.
import { saveGameSchema } from '../data/schemas';
import type { SaveGame } from '../engine/types';
import { migrateSave } from './migrations';

export function serializeSave(save: SaveGame): string {
  return JSON.stringify(save);
}

/**
 * Parses, migrates, and validates a save. Throws SaveMigrationError for a
 * save this build can't upgrade, SyntaxError for malformed JSON, or
 * ZodError if the migrated save still doesn't match the current schema.
 */
export function deserializeSave(json: string): SaveGame {
  const migrated = migrateSave(JSON.parse(json));
  return saveGameSchema.parse(migrated);
}
