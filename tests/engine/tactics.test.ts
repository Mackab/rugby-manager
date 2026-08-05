import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { TACTICS } from '../../src/engine/config';
import { assertMatrixBalanced, simulateMatch, tacticalMultipliers } from '../../src/engine/match';
import { createRng } from '../../src/engine/rng';
import type { AttackTactic, DefenceTactic, Fixture, TacticSet } from '../../src/engine/types';

const world = loadWorld();
const fixture = Object.values(world.fixtures)[0] as Fixture;

const ATTACKS: AttackTactic[] = ['kicking', 'set-pieces', 'pick-and-go', 'wide-and-fast'];
const DEFENCES: DefenceTactic[] = ['blitz', 'drift', 'choke'];
const BREAKDOWNS = ['jackal', 'counter-ruck', 'conservative'] as const;

/** A neutral tactic set with one or two axes overridden. */
function set(over: Partial<TacticSet> = {}): TacticSet {
  return {
    attack: 'wide-and-fast',
    defence: 'drift',
    breakdown: 'conservative',
    gameplan: 'passive',
    ...over,
  };
}

/**
 * Mean points the home side scores playing `attack` into `defence`.
 *
 * Averaged over what the opposition does at the breakdown, because that axis
 * counters attack as well - pinning it would measure one column of the
 * breakdown matrix rather than the attack-versus-defence read.
 */
const pointsCache = new Map<string, number>();

function pointsFor(attack: AttackTactic, defence: DefenceTactic, runs = 200): number {
  // Twelve cells at 600 simulations each is most of this file's runtime, and
  // several tests want the same grid. Compute each cell once.
  const key = `${attack}/${defence}/${runs}`;
  const cached = pointsCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  let total = 0;
  let n = 0;
  for (const breakdown of BREAKDOWNS) {
    for (let seed = 0; seed < runs; seed++) {
      const result = simulateMatch(fixture, world, createRng(seed), {
        homeTactics: set({ attack }),
        awayTactics: set({ defence, breakdown }),
      });
      total += result.phaseScores.at(-1)!.homeScore;
      n++;
    }
  }

  pointsCache.set(key, total / n);
  return total / n;
}

function mean(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function standardDeviation(values: readonly number[]): number {
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
}

describe('the tactics matrix', () => {
  it('is balanced along both axes, so no option is a free win', () => {
    expect(() => assertMatrixBalanced()).not.toThrow();
  });

  it('rejects a matrix where one attack beats a random defence on average', () => {
    // Guards the guard: a check that never fails is not a check. Proves
    // `assertMatrixBalanced` would actually catch an unbalanced table.
    const original = TACTICS.attackVsDefence.kicking.blitz;
    TACTICS.attackVsDefence.kicking.blitz = 2;
    try {
      expect(() => assertMatrixBalanced()).toThrow(/kicking/);
    } finally {
      TACTICS.attackVsDefence.kicking.blitz = original;
    }
  });

  it('gives every attack option the same value against an unknown defence', () => {
    const rowMeans = ATTACKS.map((attack) => mean(DEFENCES.map((d) => pointsFor(attack, d))));
    const overall = mean(rowMeans);

    // Within 1.5 points of ~30 either way. Wide enough for sampling noise at
    // this run count, tight enough that a genuinely dominant attack fails.
    for (const [i, rowMean] of rowMeans.entries()) {
      expect(Math.abs(rowMean - overall), `${ATTACKS[i]} averages ${rowMean.toFixed(2)}`).toBeLessThan(1.5);
    }
  });

  it('gives every defence option the same value against an unknown attack', () => {
    const columnMeans = DEFENCES.map((defence) => mean(ATTACKS.map((a) => pointsFor(a, defence))));
    const overall = mean(columnMeans);

    for (const [i, columnMean] of columnMeans.entries()) {
      expect(
        Math.abs(columnMean - overall),
        `${DEFENCES[i]} concedes ${columnMean.toFixed(2)}`,
      ).toBeLessThan(1.5);
    }
  });

  // The directional claims are lifted straight from the brief's table. These
  // are 4-8 point effects, far outside sampling noise, and they are what makes
  // reading the opposition worth doing.
  it('lets wide-and-fast carve up choke tackling and die against a blitz', () => {
    expect(pointsFor('wide-and-fast', 'choke')).toBeGreaterThan(
      pointsFor('wide-and-fast', 'blitz') + 3,
    );
  });

  it('lets pick-and-go beat line defences and stall against choke', () => {
    expect(pointsFor('pick-and-go', 'blitz')).toBeGreaterThan(pointsFor('pick-and-go', 'choke') + 3);
    expect(pointsFor('pick-and-go', 'drift')).toBeGreaterThan(pointsFor('pick-and-go', 'choke') + 3);
  });

  it('lets a kicking game punish a blitz and founder against a drift', () => {
    expect(pointsFor('kicking', 'blitz')).toBeGreaterThan(pointsFor('kicking', 'drift') + 3);
  });

  it('lets set-piece rugby beat a drift and get disrupted by a blitz', () => {
    expect(pointsFor('set-pieces', 'drift')).toBeGreaterThan(pointsFor('set-pieces', 'blitz') + 3);
  });
});

describe('tacticalMultipliers', () => {
  it('reads my attack against their defence, not against my own', () => {
    const versusChoke = tacticalMultipliers(set({ attack: 'wide-and-fast' }), set({ defence: 'choke' }));
    const versusBlitz = tacticalMultipliers(set({ attack: 'wide-and-fast' }), set({ defence: 'blitz' }));
    expect(versusChoke.scoring).toBeGreaterThan(versusBlitz.scoring);
  });

  it('charges the jackal for its penalties and cards', () => {
    const jackal = tacticalMultipliers(set({ breakdown: 'jackal' }), set());
    const conservative = tacticalMultipliers(set({ breakdown: 'conservative' }), set());
    expect(jackal.cardRisk).toBeGreaterThan(conservative.cardRisk);
  });

  it('thins the defensive line when forwards commit to a counter-ruck', () => {
    expect(tacticalMultipliers(set({ breakdown: 'counter-ruck' }), set()).defenceDrag).toBeLessThan(1);
    expect(tacticalMultipliers(set({ breakdown: 'conservative' }), set()).defenceDrag).toBe(1);
  });

  it('suppresses the attack the opposition actually chose', () => {
    // Jackalling slows pick-and-go ball; it does nothing about a kicking game.
    const versusPick = tacticalMultipliers(set({ attack: 'pick-and-go' }), set({ breakdown: 'jackal' }));
    const versusPickConservative = tacticalMultipliers(
      set({ attack: 'pick-and-go' }),
      set({ breakdown: 'conservative' }),
    );
    expect(versusPick.scoring).toBeLessThan(versusPickConservative.scoring);
  });

  it('lets a defensive opponent drag the whole scoreline down', () => {
    const versusDefensive = tacticalMultipliers(set(), set({ gameplan: 'defensive' }));
    const versusPassive = tacticalMultipliers(set(), set({ gameplan: 'passive' }));
    expect(versusDefensive.scoring).toBeLessThan(versusPassive.scoring);
  });

  it('collapses to no effect at all when influence is dialled to zero', () => {
    const original = TACTICS.influence;
    TACTICS.influence = 0;
    try {
      for (const attack of ATTACKS) {
        for (const defence of DEFENCES) {
          const m = tacticalMultipliers(set({ attack }), set({ defence }));
          expect(m.scoring).toBeCloseTo(1, 10);
          expect(m.cardRisk).toBeCloseTo(1, 10);
          expect(m.defenceDrag).toBeCloseTo(1, 10);
          expect(m.territoryShift).toBeCloseTo(0, 10);
          expect(m.setPieceVolume).toBeCloseTo(1, 10);
        }
      }

      // Gameplan too. The form draw still happens - matches still have good
      // days and bad ones - but which gameplan a side set stops changing it.
      const spreads = (['aggressive', 'passive', 'defensive'] as const).map(
        (gameplan) => tacticalMultipliers(set({ gameplan }), set()).formSpread,
      );
      for (const spread of spreads) {
        expect(spread).toBeCloseTo(TACTICS.baseFormSpread, 10);
      }
    } finally {
      TACTICS.influence = original;
    }
  });

  it('never lets the compounded matrix run away with a match', () => {
    for (const mine of ATTACKS) {
      for (const theirs of DEFENCES) {
        const m = tacticalMultipliers(
          set({ attack: mine, breakdown: 'jackal', gameplan: 'aggressive' }),
          set({ defence: theirs, breakdown: 'jackal', gameplan: 'aggressive' }),
        );
        expect(m.scoring).toBeGreaterThanOrEqual(TACTICS.minSwing);
        expect(m.scoring).toBeLessThanOrEqual(TACTICS.maxSwing);
      }
    }
  });
});

describe('gameplan', () => {
  function margins(gameplan: TacticSet['gameplan'], runs = 1200) {
    const values: number[] = [];
    let yellows = 0;
    for (let seed = 0; seed < runs; seed++) {
      const result = simulateMatch(fixture, world, createRng(seed), {
        homeTactics: set({ gameplan }),
        awayTactics: set({ gameplan }),
      });
      const ft = result.phaseScores.at(-1)!;
      values.push(ft.homeScore - ft.awayScore);
      yellows += result.home.yellowCards + result.away.yellowCards;
    }
    return { spread: standardDeviation(values), mean: mean(values), yellows: yellows / runs };
  }

  const aggressive = margins('aggressive');
  const passive = margins('passive');
  const defensive = margins('defensive');

  it('widens the spread of results when both sides go aggressive', () => {
    expect(aggressive.spread).toBeGreaterThan(passive.spread);
    expect(passive.spread).toBeGreaterThan(defensive.spread);
  });

  it('is a bet on variance rather than an edge', () => {
    // The spread moves; who is favourite does not. If aggressive simply won
    // more it would be a counter, which is exactly what the brief says it
    // is not.
    expect(Math.abs(aggressive.mean - defensive.mean)).toBeLessThan(3);
  });

  it('costs discipline to play aggressively and buys it back defensively', () => {
    expect(aggressive.yellows).toBeGreaterThan(passive.yellows);
    expect(passive.yellows).toBeGreaterThan(defensive.yellows);
  });

  it('lowers the whole scoreline when a side shuts up shop', () => {
    const points = (gameplan: TacticSet['gameplan']) => {
      let total = 0;
      for (let seed = 0; seed < 400; seed++) {
        const ft = simulateMatch(fixture, world, createRng(seed), {
          homeTactics: set({ gameplan }),
          awayTactics: set({ gameplan: 'passive' }),
        }).phaseScores.at(-1)!;
        // Both sides: defensive rugby is supposed to drag the match down, not
        // just the side that chose it.
        total += ft.homeScore + ft.awayScore;
      }
      return total / 400;
    };
    expect(points('defensive')).toBeLessThan(points('aggressive'));
  });
});

describe('tactics and determinism', () => {
  it('produces the same match from the same seed and the same tactics', () => {
    const a = simulateMatch(fixture, world, createRng(7), {
      homeTactics: set({ attack: 'kicking' }),
      awayTactics: set({ defence: 'blitz' }),
    });
    const b = simulateMatch(fixture, world, createRng(7), {
      homeTactics: set({ attack: 'kicking' }),
      awayTactics: set({ defence: 'blitz' }),
    });
    expect(a).toEqual(b);
  });

  it('produces a different match when only the tactics change', () => {
    const a = simulateMatch(fixture, world, createRng(7), {
      homeTactics: set({ attack: 'kicking' }),
      awayTactics: set({ defence: 'blitz' }),
    });
    const b = simulateMatch(fixture, world, createRng(7), {
      homeTactics: set({ attack: 'pick-and-go' }),
      awayTactics: set({ defence: 'blitz' }),
    });
    expect(a).not.toEqual(b);
  });

  it('still produces different results from identical teams and identical tactics', () => {
    // The whole point of the engine: tactics shift expected outcomes, they
    // never determine them.
    const scorelines = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      const ft = simulateMatch(fixture, world, createRng(seed), {
        homeTactics: set(),
        awayTactics: set(),
      }).phaseScores.at(-1)!;
      scorelines.add(`${ft.homeScore}-${ft.awayScore}`);
    }
    expect(scorelines.size).toBeGreaterThan(80);
  });

  it('records what each side actually played', () => {
    const result = simulateMatch(fixture, world, createRng(3), {
      homeTactics: set({ attack: 'kicking', gameplan: 'aggressive' }),
    });
    expect(result.tactics.home).toEqual(set({ attack: 'kicking', gameplan: 'aggressive' }));
    // The away side had no manager, so the engine picked for it - and the
    // result still has to say what it picked.
    expect(ATTACKS).toContain(result.tactics.away.attack);
    expect(DEFENCES).toContain(result.tactics.away.defence);
  });
});
