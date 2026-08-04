import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { MARKET } from '../../src/engine/config';
import {
  askingPrice,
  coverAtPosition,
  estimateMarketValue,
  estimateWageDemand,
  evaluateOffer,
  findContractForPlayer,
  generateInitialContracts,
  hasExpired,
  isExpiring,
  isFirstChoice,
  renewContract,
  renewalAskingWage,
  seasonsRemaining,
  weeklyWageBill,
  MAX_INITIAL_CONTRACT_SEASONS,
} from '../../src/engine/market';
import { createNewGame } from '../../src/engine/newGame';
import { createRng } from '../../src/engine/rng';
import { assertWorldIntegrity, WorldIntegrityError } from '../../src/engine/worldIntegrity';
import type {
  ClubId,
  Contract,
  ContractId,
  GameDate,
  Player,
  TransferOffer,
  TransferOfferId,
  WorldState,
} from '../../src/engine/types';

const baseWorld = loadWorld();
const NOW: GameDate = { season: 1, day: 1 };

const leinster = baseWorld.clubs['leinster' as ClubId]!;
const munster = baseWorld.clubs['munster' as ClubId]!;

/** A world with contracts in place, as a real career would have. */
function contractedWorld(): WorldState {
  return {
    ...baseWorld,
    contracts: generateInitialContracts(baseWorld, NOW, createRng(1)),
  };
}

function playerNamed(last: string): Player {
  const found = Object.values(baseWorld.players).find((p) => p!.lastName === last);
  if (!found) {
    throw new Error(`No player named ${last} in the stub data`);
  }
  return found;
}

function contractRunning(seasons: number): Contract {
  return {
    id: 'c' as ContractId,
    playerId: playerNamed('Doris').id,
    clubId: leinster.id,
    wagePerWeek: 5000,
    startDate: NOW,
    endDate: { season: NOW.season + seasons, day: 1 },
    releaseClause: null,
  };
}

describe('estimateMarketValue', () => {
  it('rises steeply with ability', () => {
    const good = { ...playerNamed('Doris'), age: 25, currentAbility: 140, potentialAbility: 140 };
    const elite = { ...good, currentAbility: 190, potentialAbility: 190 };

    const goodValue = estimateMarketValue(good, NOW, contractRunning(3));
    const eliteValue = estimateMarketValue(elite, NOW, contractRunning(3));

    expect(eliteValue).toBeGreaterThan(goodValue * 2);
  });

  it('peaks in the mid-twenties and falls away for a veteran', () => {
    const base = { ...playerNamed('Doris'), currentAbility: 170, potentialAbility: 170 };
    const value = (age: number) =>
      estimateMarketValue({ ...base, age }, NOW, contractRunning(3));

    expect(value(MARKET.peakValueAge)).toBeGreaterThan(value(35));
    expect(value(MARKET.peakValueAge)).toBeGreaterThan(value(19));
    expect(value(35)).toBeGreaterThan(0);
  });

  it('pays a premium for unrealised potential in a young player only', () => {
    const young = { ...playerNamed('Doris'), age: 20, currentAbility: 130, potentialAbility: 190 };
    const youngCapped = { ...young, potentialAbility: 130 };
    const old = { ...playerNamed('Doris'), age: 33, currentAbility: 130, potentialAbility: 190 };
    const oldCapped = { ...old, potentialAbility: 130 };

    const contract = contractRunning(3);
    expect(estimateMarketValue(young, NOW, contract)).toBeGreaterThan(
      estimateMarketValue(youngCapped, NOW, contract),
    );
    // A 33-year-old will never reach his ceiling, so nobody pays for it.
    expect(estimateMarketValue(old, NOW, contract)).toBe(
      estimateMarketValue(oldCapped, NOW, contract),
    );
  });

  it('discounts a player whose contract is running down', () => {
    const player = { ...playerNamed('Doris'), age: 25, currentAbility: 170 };

    const long = estimateMarketValue(player, NOW, contractRunning(4));
    const expiring = estimateMarketValue(player, NOW, contractRunning(0));

    expect(expiring).toBeLessThan(long);
    expect(expiring / long).toBeCloseTo(MARKET.expiringContractMultiplier, 1);
  });

  it('treats a player with no contract as a free agent', () => {
    const player = { ...playerNamed('Doris'), age: 25, currentAbility: 170 };
    expect(estimateMarketValue(player, NOW)).toBe(
      estimateMarketValue(player, NOW, contractRunning(0)),
    );
  });

  it('keeps rugby-scale money: the best players cost around 1.5M, not 100M', () => {
    const best = Object.values(baseWorld.players)
      .map((p) => estimateMarketValue({ ...p!, age: 25 }, NOW, contractRunning(4)))
      .sort((a, b) => b - a)[0]!;

    expect(best).toBeGreaterThan(500_000);
    expect(best).toBeLessThan(3_000_000);
  });
});

describe('estimateWageDemand', () => {
  it('scales with ability and stays rugby-scale', () => {
    const player = playerNamed('Doris');
    const elite = estimateWageDemand({ ...player, currentAbility: 190 });
    const squad = estimateWageDemand({ ...player, currentAbility: 120 });

    expect(elite).toBeGreaterThan(squad);
    expect(elite).toBeLessThan(20_000);
  });

  it('does not collapse with age the way transfer value does', () => {
    const player = { ...playerNamed('Doris'), currentAbility: 170 };
    expect(estimateWageDemand({ ...player, age: 34 })).toBe(
      estimateWageDemand({ ...player, age: 24 }),
    );
  });
});

describe('generateInitialContracts', () => {
  const world = contractedWorld();

  it('contracts every player at every club', () => {
    const expected = Object.values(world.clubs).reduce(
      (total, club) => total + club!.squadPlayerIds.length,
      0,
    );
    expect(Object.keys(world.contracts)).toHaveLength(expected);
  });

  it('staggers expiries rather than expiring a whole squad at once', () => {
    const endSeasons = new Set(
      Object.values(world.contracts).map((c) => c!.endDate.season),
    );
    expect(endSeasons.size).toBeGreaterThan(1);
    for (const season of endSeasons) {
      expect(season).toBeGreaterThan(NOW.season);
      expect(season).toBeLessThanOrEqual(NOW.season + MAX_INITIAL_CONTRACT_SEASONS);
    }
  });

  it('pays better players more', () => {
    const wages = leinster.squadPlayerIds
      .map((id) => ({
        ability: world.players[id]!.currentAbility,
        wage: findContractForPlayer(world, id)!.wagePerWeek,
      }))
      .sort((a, b) => b.ability - a.ability);

    expect(wages[0]!.wage).toBeGreaterThan(wages.at(-1)!.wage);
  });

  it('is deterministic for a given seed', () => {
    expect(generateInitialContracts(baseWorld, NOW, createRng(7))).toEqual(
      generateInitialContracts(baseWorld, NOW, createRng(7)),
    );
  });

  it('produces a world that passes integrity checks', () => {
    expect(() => assertWorldIntegrity(world)).not.toThrow();
  });
});

describe('contract state', () => {
  it('reports seasons remaining, floored at zero', () => {
    expect(seasonsRemaining(contractRunning(3), NOW)).toBe(3);
    expect(seasonsRemaining(contractRunning(0), NOW)).toBe(0);
    expect(seasonsRemaining(undefined, NOW)).toBe(0);
  });

  it('flags a deal with a season or less left as expiring', () => {
    expect(isExpiring(contractRunning(1), NOW)).toBe(true);
    expect(isExpiring(contractRunning(3), NOW)).toBe(false);
  });

  it('knows when a deal has actually run out', () => {
    expect(hasExpired(contractRunning(2), NOW)).toBe(false);
    expect(hasExpired(contractRunning(0), { season: 5, day: 1 })).toBe(true);
  });

  it('renews on new terms without mutating the original', () => {
    const original = contractRunning(1);
    const before = structuredClone(original);
    const renewed = renewContract(original, 3, 9000, { season: 2, day: 40 });

    expect(original).toEqual(before);
    expect(renewed.wagePerWeek).toBe(9000);
    expect(renewed.endDate.season).toBe(5);
    expect(renewed.playerId).toBe(original.playerId);
  });

  it('refuses a renewal shorter than a season', () => {
    expect(() => renewContract(contractRunning(1), 0, 9000, NOW)).toThrow();
  });

  it('asks for a rise to re-sign', () => {
    const player = playerNamed('Doris');
    const contract = findContractForPlayer(contractedWorld(), player.id)!;
    expect(renewalAskingWage(player, leinster)).toBeGreaterThan(contract.wagePerWeek);
  });

  it('totals a club wage bill from its own contracts only', () => {
    const world = contractedWorld();
    const bill = weeklyWageBill(leinster, world);
    const manual = leinster.squadPlayerIds.reduce(
      (total, id) => total + findContractForPlayer(world, id)!.wagePerWeek,
      0,
    );
    expect(bill).toBe(manual);
  });
});

describe('askingPrice', () => {
  const world = contractedWorld();

  it('marks a first-choice starter above his market value', () => {
    const starter = Object.values(world.players).find(
      (p) => p!.clubId === leinster.id && isFirstChoice(leinster, p!, world),
    )!;
    const contract = findContractForPlayer(world, starter.id);

    expect(askingPrice(leinster, starter, world, NOW)).toBeGreaterThan(
      estimateMarketValue(starter, NOW, contract),
    );
  });

  it('counts how many others can cover a position', () => {
    const player = playerNamed('Doris');
    expect(coverAtPosition(leinster, player, world)).toBeGreaterThanOrEqual(0);
    // A club that lists only this player has nobody else to cover him.
    const bare = { ...leinster, squadPlayerIds: [player.id] };
    expect(coverAtPosition(bare, player, world)).toBe(0);
  });
});

describe('evaluateOffer', () => {
  const world = contractedWorld();
  const target = playerNamed('Crowley');

  function offerOf(fee: number): TransferOffer {
    return {
      id: 'offer-1' as TransferOfferId,
      playerId: target.id,
      fromClubId: munster.id,
      toClubId: leinster.id,
      fee,
      status: 'pending',
    };
  }

  const price = askingPrice(munster, target, world, NOW);

  it('accepts an offer at or above the asking price', () => {
    const { offer } = evaluateOffer(offerOf(price), world, NOW);
    expect(offer.status).toBe('accepted');
    if (offer.status === 'accepted') {
      expect(offer.agreedDate).toEqual(NOW);
    }
  });

  it('counters a near miss with the real price', () => {
    const near = Math.round(price * ((MARKET.counterThreshold + 1) / 2));
    const { offer } = evaluateOffer(offerOf(near), world, NOW);

    expect(offer.status).toBe('countered');
    if (offer.status === 'countered') {
      expect(offer.counterFee).toBe(price);
    }
  });

  it('rejects a lowball with a reason naming a number', () => {
    const { offer } = evaluateOffer(offerOf(Math.round(price * 0.2)), world, NOW);

    expect(offer.status).toBe('rejected');
    if (offer.status === 'rejected') {
      expect(offer.reason).toMatch(/\d/);
      expect(offer.reason).toContain(target.lastName);
    }
  });

  it('rejects a fee the buying club cannot afford, however good the offer', () => {
    const beyondBudget = leinster.budget.transfer + 1;
    const { offer } = evaluateOffer(offerOf(beyondBudget), world, NOW);

    expect(offer.status).toBe('rejected');
    if (offer.status === 'rejected') {
      expect(offer.reason).toMatch(/afford/i);
    }
  });

  it('leaves an already-resolved offer alone', () => {
    const settled: TransferOffer = {
      id: 'offer-2' as TransferOfferId,
      playerId: target.id,
      fromClubId: munster.id,
      toClubId: leinster.id,
      fee: price,
      status: 'withdrawn',
    };
    expect(evaluateOffer(settled, world, NOW).offer).toEqual(settled);
  });

  it('is pure - the same offer evaluates the same way twice', () => {
    const offer = offerOf(price);
    expect(evaluateOffer(offer, world, NOW)).toEqual(evaluateOffer(offer, world, NOW));
    expect(offer.status).toBe('pending');
  });

  it('rejects nonsense: unknown entities and a club buying from itself', () => {
    expect(() =>
      evaluateOffer({ ...offerOf(price), playerId: 'nobody' as Player['id'] }, world, NOW),
    ).toThrow(/unknown player/i);
    expect(() =>
      evaluateOffer({ ...offerOf(price), toClubId: munster.id }, world, NOW),
    ).toThrow(/same club/i);
  });
});

describe('new game contract generation', () => {
  it('starts a career with every player under contract', () => {
    const save = createNewGame({
      world: baseWorld,
      firstName: 'Test',
      lastName: 'Manager',
      clubId: leinster.id,
      seed: 99,
      now: '2026-08-04T00:00:00.000Z',
    });

    expect(Object.keys(save.world.contracts).length).toBeGreaterThan(0);
    for (const club of Object.values(save.world.clubs)) {
      for (const playerId of club!.squadPlayerIds) {
        expect(findContractForPlayer(save.world, playerId)).toBeDefined();
      }
    }
    expect(() => assertWorldIntegrity(save.world)).not.toThrow();
  });

  it('advances the stored RNG state past the draws that built the contracts', () => {
    const save = createNewGame({
      world: baseWorld,
      firstName: 'Test',
      lastName: 'Manager',
      clubId: leinster.id,
      seed: 99,
      now: '2026-08-04T00:00:00.000Z',
    });

    // Resuming must not replay the contract draws.
    expect(save.rngState).not.toBe(99);
  });
});

describe('world integrity catches contract inconsistencies', () => {
  it('rejects a player contracted to a club he does not play for', () => {
    const world = contractedWorld();
    const contract = findContractForPlayer(world, playerNamed('Doris').id)!;
    const broken: WorldState = {
      ...world,
      contracts: { ...world.contracts, [contract.id]: { ...contract, clubId: munster.id } },
    };

    expect(() => assertWorldIntegrity(broken)).toThrow(WorldIntegrityError);
  });

  it('rejects a player holding two contracts at once', () => {
    const world = contractedWorld();
    const contract = findContractForPlayer(world, playerNamed('Doris').id)!;
    const duplicateId = 'contract-duplicate' as ContractId;
    const broken: WorldState = {
      ...world,
      contracts: { ...world.contracts, [duplicateId]: { ...contract, id: duplicateId } },
    };

    expect(() => assertWorldIntegrity(broken)).toThrow(/more than one contract/i);
  });
});
