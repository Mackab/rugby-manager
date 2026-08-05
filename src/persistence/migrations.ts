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

export class SaveMigrationError extends Error {}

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

  // v2 -> v3 is the design brief v2 rework, and it is deliberately a refusal
  // rather than a conversion.
  //
  // Nothing in a v2 save can be faithfully carried across: 23 attributes on a
  // 1-20 scale became 10 on a 0-99 scale with different names and meanings,
  // `currentAbility` ceased to exist in favour of a derived rating, positions
  // collapsed into grouped ones, and every TransferOffer describes transfer
  // fees, which the game no longer has. A best-effort mapping would invent
  // attribute values nobody authored and hand back a save that looks migrated
  // but is fabricated.
  //
  // Refusing is still explicit, which is what §6 asks for - it is silent
  // breakage that is forbidden, not an honest "this cannot be upgraded".
  2: () => {
    throw new SaveMigrationError(
      'This save was made before the squad model changed (save version 2). ' +
        'Attributes, positions and the transfer system were all reworked, so it ' +
        'cannot be upgraded - please start a new career.',
    );
  },

  // v3 -> v4: response time became a term the club sets, and the date the
  // target answers on became separate from the date the offer lapses.
  //
  // In v3 `responseDueDate` was both at once - it was computed from the
  // target's own thinking time, and the club had no say. Carrying it over as
  // the decision date keeps every in-flight negotiation answering on exactly
  // the day it would have, and reading the deadline back off it gives the club
  // a term consistent with what it was already waiting for.
  3: (save) => {
    const world = (save.world ?? {}) as Record<string, unknown>;
    const offers = (world.negotiationOffers ?? {}) as Record<string, Record<string, unknown>>;
    const migratedOffers: Record<string, unknown> = {};

    for (const [offerId, offer] of Object.entries(offers)) {
      const offered = offer.offeredDate as { season: number; day: number } | undefined;
      const due = offer.responseDueDate as { season: number; day: number } | undefined;
      // A v3 deadline was always within its own season - the arithmetic that
      // produced it never rolled over a season boundary - so a same-season
      // day difference is exact. The fallback only covers malformed rows.
      const deadlineDays =
        offered && due && offered.season === due.season ? Math.max(1, due.day - offered.day) : 14;

      migratedOffers[offerId] = {
        ...offer,
        responseDeadlineDays: offer.responseDeadlineDays ?? deadlineDays,
        decisionDate: offer.decisionDate ?? due,
      };
    }

    return {
      ...save,
      saveVersion: 4,
      world: { ...world, negotiationOffers: migratedOffers },
    };
  },

  // v4 -> v5: a MatchResult now records the tactics each side played.
  //
  // A v4 result cannot say what was set, because tactics reached the simulator
  // through nothing at all - the matrix existed in config and was never read.
  // Rather than invent a plausible-looking set, stored results are dropped.
  // They are a match report and nothing reads them back into the world, so
  // losing them costs a career its history and none of its state; fabricating
  // four tactical choices per match would put authored-looking data in a save
  // that nobody ever chose.
  4: (save) => {
    const world = (save.world ?? {}) as Record<string, unknown>;
    return {
      ...save,
      saveVersion: 5,
      world: { ...world, matchResults: {} },
    };
  },

  // v5 -> v6 is the season loop, and like v2 -> v3 it is a refusal rather than
  // a conversion.
  //
  // Most of what v6 adds could be defaulted honestly: a balanced training
  // schedule, zero banked development credit, no halts, every existing fixture
  // as a group fixture. The competition format cannot. A v5 competition records
  // a points system and nothing about how the season is shaped - no rounds, no
  // round dates, no pools, no bracket - and there is no way to recover the
  // calendar a save was mid-way through playing. Defaulting it would invent a
  // format nobody authored and hand back a career whose remaining fixtures
  // belong to a different competition than the ones already played.
  //
  // The v5 world data also shipped three clubs and three fixtures, so no v5
  // save describes a season worth rescuing.
  5: () => {
    throw new SaveMigrationError(
      'This save was made before competitions described their own format (save version 5). ' +
        'League and cup structure, the fixture calendar and the knockout brackets are all new, ' +
        'and the old save records none of them - so it cannot be upgraded without inventing a ' +
        'season it never played. Please start a new career.',
    );
  },

  // v6 -> v7: the fixture calendar was corrected, and a club scheduled twice on
  // one day became an integrity error. Like v2 -> v3 and v5 -> v6, a refusal.
  //
  // A v6 save embeds its own WorldState, so it keeps the calendar it was
  // created with - one where both European quarter-finals sit on 2026-04-11
  // alongside a URC and a Top 14 round, and both semi-finals on 2026-05-02
  // alongside a URC round. That world is exactly what the new check rejects, so
  // a v6 career now fails to load, and would otherwise have thrown in April
  // when the clock reached the collision.
  //
  // It cannot be repaired in place. Clearing the collision means moving league
  // rounds, and the corrected calendar re-thins every round date in all three
  // leagues rather than nudging two - so rounds a career has already played
  // would be moved to dates it did not play them on, and rounds it has not
  // reached could land behind the current date. That is the v5 -> v6 objection
  // again: a save that looks migrated while describing a season nobody played.
  //
  // Nothing real is lost. The UI does not exist yet, so no career has been
  // played to a point worth rescuing.
  6: () => {
    throw new SaveMigrationError(
      'This save was made against the old fixture calendar (save version 6), which scheduled ' +
        'domestic rounds on the European knockout weekends and so had clubs playing twice in a ' +
        'day. The calendar has been corrected, and correcting it moved every league round date - ' +
        'so the save cannot be upgraded without rewriting matches it has already played. ' +
        'Please start a new career.',
    );
  },
};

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
