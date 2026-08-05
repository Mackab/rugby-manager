import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { applyMatchResult, MatchResultError, simulateMatch } from '../../src/engine/match';
import { adjustedInjuryDays } from '../../src/engine/people';
import { createRng } from '../../src/engine/rng';
import { assertWorldIntegrity } from '../../src/engine/worldIntegrity';
import type {
  Fixture,
  MatchResult,
  Player,
  PlayerId,
  WorldState,
} from '../../src/engine/types';

const world = loadWorld();
const fixture = Object.values(world.fixtures)[0] as Fixture;

/** A seed whose match produced at least one injury, so the path is covered. */
function resultWithAnInjury(): MatchResult {
  for (let seed = 0; seed < 200; seed++) {
    const result = simulateMatch(fixture, world, createRng(seed));
    if (result.injuriesGenerated.length > 0) {
      return result;
    }
  }
  throw new Error('no seed in range produced an injury');
}

function clubOf(state: WorldState, playerId: PlayerId) {
  const player = state.players[playerId] as Player;
  return state.clubs[player.clubId!]!;
}

describe('applyMatchResult', () => {
  const result = resultWithAnInjury();
  const after = applyMatchResult(world, result);

  it('spends the fitness the match reported, on exactly the players who played', () => {
    for (const [playerId, delta] of Object.entries(result.fitnessDeltas)) {
      const before = world.players[playerId as PlayerId] as Player;
      const now = after.players[playerId as PlayerId] as Player;
      expect(now.fitness).toBeCloseTo(before.fitness + delta!, 6);
    }

    const touched = new Set(Object.keys(result.fitnessDeltas));
    for (const [playerId, player] of Object.entries(world.players)) {
      if (!touched.has(playerId)) {
        expect((after.players[playerId as PlayerId] as Player).fitness).toBe(player!.fitness);
      }
    }
  });

  it('never drives fitness below zero', () => {
    const exhausted: WorldState = {
      ...world,
      players: Object.fromEntries(
        Object.entries(world.players).map(([id, player]) => [id, { ...player!, fitness: 1 }]),
      ) as WorldState['players'],
    };
    const applied = applyMatchResult(exhausted, result);
    for (const playerId of Object.keys(result.fitnessDeltas)) {
      expect((applied.players[playerId as PlayerId] as Player).fitness).toBeGreaterThanOrEqual(0);
    }
  });

  it('puts every injured player in the treatment room with a duration', () => {
    for (const injury of result.injuriesGenerated) {
      const player = after.players[injury.playerId] as Player;
      expect(player.injury).not.toBeNull();
      expect(player.injury!.severity).toBe(injury.severity);
      expect(player.injury!.daysRemaining).toBeGreaterThanOrEqual(1);
    }
  });

  it('lets the physiotherapists shorten the lay-off as it lands', () => {
    for (const injury of result.injuriesGenerated) {
      const club = clubOf(world, injury.playerId);
      const expected = adjustedInjuryDays(club, world, injury.daysRemaining);
      expect((after.players[injury.playerId] as Player).injury!.daysRemaining).toBe(expected);
      // A club with staff should actually be shortening something, or the
      // physio rating is decorative.
      expect(expected).toBeLessThanOrEqual(injury.daysRemaining);
    }
  });

  it('keeps the longer lay-off when a player is hurt again', () => {
    const injury = result.injuriesGenerated[0]!;
    const alreadyOut: WorldState = {
      ...world,
      players: {
        ...world.players,
        [injury.playerId]: {
          ...(world.players[injury.playerId] as Player),
          injury: { daysRemaining: 400, severity: 'serious' },
        },
      } as WorldState['players'],
    };
    const applied = applyMatchResult(alreadyOut, result);
    expect((applied.players[injury.playerId] as Player).injury!.daysRemaining).toBe(400);
  });

  it('files the result against its own id', () => {
    expect(after.matchResults[result.id]).toEqual(result);
  });

  it('marks the fixture played and points it at the result', () => {
    const played = after.fixtures[result.fixtureId]!;
    expect(played.status).toBe('played');
    expect(played.resultId).toBe(result.id);
    // Nothing else in the engine writes these, so a day loop would have no way
    // to tell a fixture it had already simulated from one it had not.
    expect(world.fixtures[result.fixtureId]!.status).toBe('scheduled');
  });

  it('does nothing at all the second time', () => {
    // The day loop will be re-runnable and a save can be reloaded mid-day.
    // Applying twice used to spend the fitness twice and land every injury
    // again, and leave a perfectly valid world behind while doing it.
    expect(applyMatchResult(after, result)).toBe(after);
  });

  it('refuses a result for a fixture that is not in the world', () => {
    const orphaned: MatchResult = { ...result, fixtureId: 'fixture-nowhere' as Fixture['id'] };
    expect(() => applyMatchResult(world, orphaned)).toThrow(MatchResultError);
  });

  it('leaves the world it was given untouched', () => {
    const snapshot = JSON.stringify(world);
    applyMatchResult(world, result);
    expect(JSON.stringify(world)).toBe(snapshot);
  });

  it('produces a world that still passes its own integrity checks', () => {
    expect(() => assertWorldIntegrity(after)).not.toThrow();
  });

  it('refuses a result naming a player who is not in the world', () => {
    const orphaned: MatchResult = {
      ...result,
      fitnessDeltas: { ...result.fitnessDeltas, ['player-nobody' as PlayerId]: -5 },
    };
    expect(() => applyMatchResult(world, orphaned)).toThrow(MatchResultError);
  });

  it('applies a match with no injuries without touching anyone else', () => {
    let clean: MatchResult | undefined;
    for (let seed = 0; seed < 200; seed++) {
      const candidate = simulateMatch(fixture, world, createRng(seed));
      if (candidate.injuriesGenerated.length === 0) {
        clean = candidate;
        break;
      }
    }
    expect(clean).toBeDefined();

    const applied = applyMatchResult(world, clean!);
    for (const [playerId, player] of Object.entries(world.players)) {
      expect((applied.players[playerId as PlayerId] as Player).injury).toEqual(player!.injury);
    }
  });
});
