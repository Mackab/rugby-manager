// Dexie/IndexedDB setup. This is the only browser-dependent module in the
// persistence layer; everything else (serialization, migrations) is pure so
// it can be tested in Node.
//
// Note the two unrelated version numbers: Dexie's `version(1)` is the
// IndexedDB *table* schema, while a save's `saveVersion` is the shape of
// the game data stored inside the row. Only the latter needs migrations
// when the domain model changes.
import Dexie, { type Table } from 'dexie';

export interface StoredSave {
  /** Single save slot in v1, so this is always SAVE_SLOT_ID. */
  id: string;
  /** Serialized SaveGame - opaque to Dexie. */
  json: string;
  updatedAt: string;
}

export const SAVE_SLOT_ID = 'main';

class RugbyManagerDatabase extends Dexie {
  saves!: Table<StoredSave, string>;

  constructor() {
    super('rugby-manager');
    this.version(1).stores({ saves: 'id' });
  }
}

export const db = new RugbyManagerDatabase();
