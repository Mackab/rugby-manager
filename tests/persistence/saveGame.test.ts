import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { createNewGame } from '../../src/engine/newGame';
import { CURRENT_SAVE_VERSION } from '../../src/engine/saveVersion';
import type { ClubId } from '../../src/engine/types';
import { WorldIntegrityError } from '../../src/engine/worldIntegrity';
import { migrateSave, migrations, SaveMigrationError } from '../../src/persistence/migrations';
import { deserializeSave, serializeSave } from '../../src/persistence/serialization';

const NOW = '2026-08-05T12:00:00.000Z';

function newSave() {
  return createNewGame({
    world: loadWorld(),
    firstName: 'Alex',
    lastName: 'Kelly',
    age: 38,
    nationality: 'Ireland',
    background: 'former-international',
    clubId: 'leinster' as ClubId,
    seed: 999,
    now: NOW,
  });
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
    const save = JSON.parse(serializeSave(newSave()));
    expect(migrateSave(save)).toEqual(save);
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

describe('the v1 -> v2 migration still describes the old format correctly', () => {
  // v1 saves can no longer reach the current version - the v2 -> v3 step
  // refuses - but the step itself is still part of the chain and is worth
  // keeping honest, because a migration must keep describing the format it
  // was written for even after the types have moved on.
  it('adds staff and renames the club league field', () => {
    const legacyV1 = {
      saveVersion: 1,
      world: {
        clubs: {
          leinster: { id: 'leinster', competitionId: 'urc', squadPlayerIds: [] },
        },
      },
    };

    const migrated = migrations[1]!(legacyV1);
    const world = migrated.world as Record<string, unknown>;
    const clubs = world.clubs as Record<string, Record<string, unknown>>;

    expect(migrated.saveVersion).toBe(2);
    expect(world.staff).toEqual({});
    expect(clubs.leinster!.leagueCompetitionId).toBe('urc');
    expect(clubs.leinster!.competitionId).toBeUndefined();
    expect(clubs.leinster!.staffIds).toEqual([]);
  });
});

describe('the v3 -> v4 migration', () => {
  // Unlike v2 -> v3, this one converts: nothing about a v3 save is
  // unrepresentable, the recruitment model just learned to tell the club's
  // deadline apart from the target's own decision date.
  function v3Save(offer: Record<string, unknown>) {
    return {
      saveVersion: 3,
      world: { negotiationOffers: { 'offer-1': { id: 'offer-1', ...offer } } },
    };
  }

  it('reads the club deadline back off the date the target was going to answer', () => {
    const migrated = migrations[3]!(
      v3Save({
        offeredDate: { season: 1, day: 100 },
        responseDueDate: { season: 1, day: 110 },
        status: 'pending',
      }),
    );
    const offers = (migrated.world as Record<string, Record<string, Record<string, unknown>>>)
      .negotiationOffers!;

    expect(migrated.saveVersion).toBe(4);
    expect(offers['offer-1']!.responseDeadlineDays).toBe(10);
    // An in-flight negotiation still answers on exactly the day it would have.
    expect(offers['offer-1']!.decisionDate).toEqual({ season: 1, day: 110 });
  });

  it('carries a save with no offers across untouched', () => {
    const migrated = migrations[3]!({ saveVersion: 3, world: { clubs: {} } });
    expect(migrated.saveVersion).toBe(4);
    expect((migrated.world as Record<string, unknown>).negotiationOffers).toEqual({});
  });

  it('takes a real save through v4 and v5 as far as the chain converts', () => {
    const current = JSON.parse(serializeSave(newSave())) as Record<string, unknown>;

    // v3 -> v4 -> v5 all convert; v5 -> v6 is a refusal (see below), so this
    // walks the converting steps by hand rather than through `migrateSave`.
    const v4 = migrations[3]!({ ...current, saveVersion: 3 });
    expect(v4.saveVersion).toBe(4);
    const v5 = migrations[4]!(v4);
    expect(v5.saveVersion).toBe(5);
    expect((v5.world as Record<string, unknown>).matchResults).toEqual({});
  });
});

describe('saves from before competitions described their own format', () => {
  // v5 -> v6 refuses for the same reason v2 -> v3 does. Most of what v6 adds
  // could be defaulted honestly - a balanced training schedule, no banked
  // development credit, every existing fixture as a group fixture - but the
  // competition format cannot be. A v5 competition records a points system and
  // nothing about rounds, round dates, pools or brackets, so there is no
  // calendar to recover and defaulting one would hand back a career whose
  // remaining fixtures belong to a different season than its played ones.
  it('are refused with an explanation rather than given an invented calendar', () => {
    const legacyV5 = { saveVersion: 5, world: { clubs: {}, competitions: {} } };

    expect(() => migrateSave(legacyV5)).toThrow(SaveMigrationError);
    expect(() => migrateSave(legacyV5)).toThrow(/start a new career/i);
  });

  it('a save written today still round-trips at the current version', () => {
    const save = newSave();
    expect(save.saveVersion).toBe(CURRENT_SAVE_VERSION);
    expect(() => deserializeSave(serializeSave(save))).not.toThrow();
  });
});

describe('saves from before the fixture calendar was corrected', () => {
  // v6 -> v7 is the third refusal, and it exists because a save embeds its own
  // WorldState. A v6 career keeps the calendar it was created with - one that
  // put a URC and a Top 14 round on 2026-04-11 alongside both European
  // quarter-finals - and a club playing twice in a day is now an integrity
  // error. It cannot be nudged back into shape either: correcting the calendar
  // re-thinned every round date in all three leagues, so rounds already played
  // would move to dates they were not played on.
  it('are refused rather than left to fail on a day in April', () => {
    const legacyV6 = { saveVersion: 6, world: { clubs: {}, competitions: {}, fixtures: {} } };

    expect(() => migrateSave(legacyV6)).toThrow(SaveMigrationError);
    expect(() => migrateSave(legacyV6)).toThrow(/start a new career/i);
  });

  it('refuses before validation, so the message explains rather than blames the data', () => {
    // The alternative failure mode is worse than the refusal: the save loads,
    // and `assertWorldIntegrity` rejects it with a collision message that reads
    // like corruption rather than an out-of-date career.
    expect(() => migrateSave({ saveVersion: 6, world: {} })).toThrow(/fixture calendar/i);
  });
});

describe('saves from before the squad model changed', () => {
  // The v2 -> v3 rework replaced the attribute system, the position list and
  // the whole transfer mechanic. None of it converts, so the migration says so
  // rather than fabricating values that were never authored. That refusal is
  // explicit, which is the point - silent breakage is what §6 forbids.
  it('are refused with an explanation rather than silently mangled', () => {
    const legacyV2 = { saveVersion: 2, world: { clubs: {}, players: {} } };

    expect(() => migrateSave(legacyV2)).toThrow(SaveMigrationError);
    expect(() => migrateSave(legacyV2)).toThrow(/start a new career/i);
  });

  it('cannot be dragged forward from v1 either', () => {
    const legacyV1 = { saveVersion: 1, world: { clubs: {} } };
    expect(() => migrateSave(legacyV1)).toThrow(SaveMigrationError);
  });

  it('never reports success for a version it cannot actually produce', () => {
    for (const version of [1, 2]) {
      let reached: number | undefined;
      try {
        reached = migrateSave({ saveVersion: version, world: { clubs: {} } })
          .saveVersion as number;
      } catch {
        reached = undefined;
      }
      expect(reached).not.toBe(CURRENT_SAVE_VERSION);
    }
  });
});
