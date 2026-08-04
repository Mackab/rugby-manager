// Save/load API for the single save slot. The UI calls these; the engine
// never does.
import type { SaveGame } from '../engine/types';
import { db, SAVE_SLOT_ID, type StoredSave } from './db';
import { deserializeSave, serializeSave } from './serialization';

export async function writeSave(save: SaveGame, now: string): Promise<void> {
  const stored: StoredSave = {
    id: SAVE_SLOT_ID,
    json: serializeSave({ ...save, updatedAt: now }),
    updatedAt: now,
  };
  await db.saves.put(stored);
}

/** Returns null when no save exists yet - a first run, not an error. */
export async function readSave(): Promise<SaveGame | null> {
  const stored = await db.saves.get(SAVE_SLOT_ID);
  if (!stored) {
    return null;
  }
  return deserializeSave(stored.json);
}

export async function deleteSave(): Promise<void> {
  await db.saves.delete(SAVE_SLOT_ID);
}

export async function hasSave(): Promise<boolean> {
  return (await db.saves.get(SAVE_SLOT_ID)) !== undefined;
}
