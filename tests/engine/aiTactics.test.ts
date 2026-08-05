import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { chooseAiTactics, simulateMatch, type TeamRatings } from '../../src/engine/match';
import { createRng } from '../../src/engine/rng';
import type { Fixture, TacticSet } from '../../src/engine/types';

const world = loadWorld();
const fixtures = Object.values(world.fixtures) as Fixture[];

const AVERAGE: TeamRatings = {
  attack: 70,
  defence: 70,
  setPiece: 70,
  goalKicking: 70,
  tacticalKicking: 70,
  discipline: 70,
};

function ratings(over: Partial<TeamRatings> = {}): TeamRatings {
  return { ...AVERAGE, ...over };
}

/** How often each option comes up over many seeds, as a share of 1. */
function distribution<K extends keyof TacticSet>(
  key: K,
  mine: TeamRatings,
  theirs: TeamRatings,
  runs = 3000,
): Map<TacticSet[K], number> {
  const counts = new Map<TacticSet[K], number>();
  for (let seed = 0; seed < runs; seed++) {
    const choice = chooseAiTactics(mine, theirs, createRng(seed))[key];
    counts.set(choice, (counts.get(choice) ?? 0) + 1);
  }
  return new Map([...counts].map(([option, count]) => [option, count / runs]));
}

describe('chooseAiTactics', () => {
  it('picks the same set from the same ratings and the same seed', () => {
    const a = chooseAiTactics(ratings(), ratings(), createRng(11));
    const b = chooseAiTactics(ratings(), ratings(), createRng(11));
    expect(a).toEqual(b);
  });

  it('does not pick the same set every week', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 200; seed++) {
      seen.add(JSON.stringify(chooseAiTactics(ratings(), ratings(), createRng(seed))));
    }
    expect(seen.size).toBeGreaterThan(20);
  });

  it('keeps every option reachable between evenly matched sides', () => {
    // If an option were unreachable, a whole column of the matrix would go
    // untested across a season and would quietly become a free win.
    for (const key of ['attack', 'defence', 'breakdown', 'gameplan'] as const) {
      for (const [, share] of distribution(key, ratings(), ratings())) {
        expect(share).toBeGreaterThan(0.05);
      }
    }
    expect(distribution('attack', ratings(), ratings()).size).toBe(4);
    expect(distribution('defence', ratings(), ratings()).size).toBe(3);
    expect(distribution('breakdown', ratings(), ratings()).size).toBe(3);
  });

  it('forwards the ball when it has the bigger pack', () => {
    const bigPack = distribution('attack', ratings({ setPiece: 82 }), ratings());
    const evenly = distribution('attack', ratings(), ratings());
    expect(bigPack.get('set-pieces') ?? 0).toBeGreaterThan(evenly.get('set-pieces') ?? 0);
  });

  it('throws it wide when it has the quicker backline', () => {
    const fastBacks = distribution('attack', ratings({ attack: 82 }), ratings());
    const evenly = distribution('attack', ratings(), ratings());
    expect(fastBacks.get('wide-and-fast') ?? 0).toBeGreaterThan(evenly.get('wide-and-fast') ?? 0);
  });

  it('kicks for territory when it out-kicks the opposition', () => {
    const goodBoot = distribution('attack', ratings({ tacticalKicking: 82 }), ratings());
    const evenly = distribution('attack', ratings(), ratings());
    expect(goodBoot.get('kicking') ?? 0).toBeGreaterThan(evenly.get('kicking') ?? 0);
  });

  it('chokes the ball when it dominates up front', () => {
    const bigPack = distribution('defence', ratings({ setPiece: 82 }), ratings());
    const evenly = distribution('defence', ratings(), ratings());
    expect(bigPack.get('choke') ?? 0).toBeGreaterThan(evenly.get('choke') ?? 0);
  });

  it('reads squad shape rather than squad quality', () => {
    // A side better at everything by the same margin has no mismatch to
    // exploit, so it should pick much as an evenly matched side does. This is
    // the bug the centring in `profileOf` exists to prevent: without it a
    // class gap reads as an edge everywhere and skews the whole distribution.
    const stronger = distribution(
      'attack',
      ratings({ attack: 82, defence: 82, setPiece: 82, tacticalKicking: 82, discipline: 82 }),
      ratings(),
    );
    const evenly = distribution('attack', ratings(), ratings());
    for (const [option, share] of evenly) {
      expect(Math.abs((stronger.get(option) ?? 0) - share)).toBeLessThan(0.05);
    }
  });

  it('sends an underdog looking for variance', () => {
    const underdog = distribution(
      'gameplan',
      ratings({ attack: 60, defence: 60, setPiece: 60 }),
      ratings({ attack: 80, defence: 80, setPiece: 80 }),
    );
    const evenly = distribution('gameplan', ratings(), ratings());
    expect(underdog.get('aggressive') ?? 0).toBeGreaterThan(evenly.get('aggressive') ?? 0);
  });

  it('sends a clear favourite looking to kill the game', () => {
    const favourite = distribution(
      'gameplan',
      ratings({ attack: 80, defence: 80, setPiece: 80 }),
      ratings({ attack: 60, defence: 60, setPiece: 60 }),
    );
    const evenly = distribution('gameplan', ratings(), ratings());
    expect(favourite.get('defensive') ?? 0).toBeGreaterThan(evenly.get('defensive') ?? 0);
  });
});

describe('AI tactics inside a match', () => {
  it('gives both sides a tactic set without the caller supplying either', () => {
    const result = simulateMatch(fixtures[0] as Fixture, world, createRng(1));
    expect(result.tactics.home).toBeDefined();
    expect(result.tactics.away).toBeDefined();
  });

  it('leaves a set the manager supplied alone', () => {
    const chosen: TacticSet = {
      attack: 'pick-and-go',
      defence: 'choke',
      breakdown: 'jackal',
      gameplan: 'defensive',
    };
    const result = simulateMatch(fixtures[0] as Fixture, world, createRng(1), {
      homeTactics: chosen,
    });
    expect(result.tactics.home).toEqual(chosen);
  });

  it('picks from the squad, not from which end of the country it is in', () => {
    // Home advantage is folded into the ratings the simulator reasons with,
    // and it lands on attack, defence and set piece but not on kicking or
    // discipline. A side reading those boosted numbers sees a mismatch that is
    // really just the venue: it concludes it cannot kick and is a runaway
    // favourite, and does it against every opponent it ever plays.
    const home = fixtures[0] as Fixture;
    const away: Fixture = {
      ...home,
      id: `${home.id}-mirrored` as Fixture['id'],
      homeClubId: home.awayClubId,
      awayClubId: home.homeClubId,
    };

    const tally = (pick: (seed: number) => TacticSet) => {
      const counts = new Map<string, number>();
      for (let seed = 0; seed < 400; seed++) {
        const set = pick(seed);
        for (const key of ['attack', 'defence', 'gameplan'] as const) {
          const label = `${key}:${set[key]}`;
          counts.set(label, (counts.get(label) ?? 0) + 1 / 400);
        }
      }
      return counts;
    };

    // The same club, picking at home and then away, against the same opponent.
    const atHome = tally((seed) => simulateMatch(home, world, createRng(seed)).tactics.home);
    const onTheRoad = tally((seed) => simulateMatch(away, world, createRng(seed)).tactics.away);

    for (const [option, share] of atHome) {
      expect(
        Math.abs((onTheRoad.get(option) ?? 0) - share),
        `${option}: ${(share * 100).toFixed(0)}% at home, ${((onTheRoad.get(option) ?? 0) * 100).toFixed(0)}% away`,
      ).toBeLessThan(0.12);
    }
  });

  it('exercises the whole matrix over a run of fixtures', () => {
    const attacks = new Set<string>();
    const defences = new Set<string>();
    for (let seed = 0; seed < 300; seed++) {
      const result = simulateMatch(
        fixtures[seed % fixtures.length] as Fixture,
        world,
        createRng(seed),
      );
      for (const t of [result.tactics.home, result.tactics.away]) {
        attacks.add(t.attack);
        defences.add(t.defence);
      }
    }
    expect(attacks.size).toBe(4);
    expect(defences.size).toBe(3);
  });
});
