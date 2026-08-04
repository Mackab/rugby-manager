import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { saveGameSchema } from '../../src/data/schemas';
import { createNewGame } from '../../src/engine/newGame';
import { CURRENT_SAVE_VERSION } from '../../src/engine/saveVersion';
import type { ClubId } from '../../src/engine/types';

const NOW = '2026-08-05T12:00:00.000Z';

function newGame(clubId = 'leinster' as ClubId) {
  return createNewGame({
    world: loadWorld(),
    firstName: 'Alex',
    lastName: 'Kelly',
    age: 38,
    nationality: 'Ireland',
    background: 'former-international',
    clubId,
    seed: 12345,
    now: NOW,
  });
}

describe('createNewGame', () => {
  it('produces a save that validates against the save schema', () => {
    expect(() => saveGameSchema.parse(newGame())).not.toThrow();
  });

  it('starts on day 1 of the season with the current save version', () => {
    const save = newGame();
    // Day 1 is the start of pre-season, two months before the opener.
    expect(save.currentDate).toEqual({ season: 1, day: 1 });
    expect(save.saveVersion).toBe(CURRENT_SAVE_VERSION);
  });

  it('stores the RNG state left after setting the world up, not the raw seed', () => {
    // Starting a career consumes draws (generating contracts). Storing the
    // seed itself would make a resumed save replay those draws and hand the
    // same numbers back to the season loop.
    const save = newGame();
    expect(save.rngState).not.toBe(12345);
    expect(Number.isInteger(save.rngState)).toBe(true);
  });

  it('is still deterministic for a given seed', () => {
    expect(newGame().rngState).toBe(newGame().rngState);
    expect(newGame().world.contracts).toEqual(newGame().world.contracts);
  });

  it('installs the manager into the world at the chosen club', () => {
    const save = newGame('munster' as ClubId);
    const manager = save.world.managers[save.managerId];

    expect(manager).toBeDefined();
    expect(manager!.clubId).toBe('munster');
    expect(manager!.background).toBe('former-international');
    expect(manager!.age).toBe(38);
  });

  it('carries no board confidence or career history - both are out of scope', () => {
    const manager = newGame().world.managers[newGame().managerId]!;
    expect(manager).not.toHaveProperty('boardConfidence');
    expect(manager).not.toHaveProperty('careerHistory');
  });

  it('leaves the loaded world otherwise untouched', () => {
    const world = loadWorld();
    const save = createNewGame({
      world,
      firstName: 'Alex',
      lastName: 'Kelly',
      age: 38,
      nationality: 'Ireland',
      background: 'analyst',
      clubId: 'leinster' as ClubId,
      seed: 1,
      now: NOW,
    });

    expect(save.world.clubs).toEqual(world.clubs);
    expect(save.world.players).toEqual(world.players);
    // Only `managers` and `contracts` are replaced; the other collections are
    // shared with the input world by reference, which is fine because world
    // state is treated as immutable (code style guide §4).
    expect(world.managers).toEqual({});
    expect(world.contracts).toEqual({});
  });

  it('rejects an unknown club', () => {
    expect(() => newGame('barbarians' as ClubId)).toThrow(/unknown club/i);
  });

  it('is deterministic for the same inputs', () => {
    expect(newGame()).toEqual(newGame());
  });
});
