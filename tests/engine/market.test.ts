import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { MARKET } from '../../src/engine/config';
import {
  contractFromOffer,
  estimateWageDemand,
  expireOffer,
  expiringPlayers,
  findContractForPlayer,
  findContractForStaff,
  generateInitialContracts,
  hasExpired,
  isExpiring,
  isOnOrAfter,
  makeOffer,
  NegotiationError,
  renewContract,
  renewalAskingWage,
  resolveOffer,
  seasonsRemaining,
  wageForClub,
  wageHeadroom,
  weeklyWageBill,
  MAX_INITIAL_CONTRACT_SEASONS,
} from '../../src/engine/market';
import { createNewGame } from '../../src/engine/newGame';
import { calculateOverall } from '../../src/engine/people';
import { createRng } from '../../src/engine/rng';
import { assertWorldIntegrity, WorldIntegrityError } from '../../src/engine/worldIntegrity';
import type {
  ClubId,
  Contract,
  ContractId,
  GameDate,
  NegotiationOfferId,
  Player,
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

describe('estimateWageDemand', () => {
  it('scales with the derived overall rating', () => {
    const player = playerNamed('Doris');
    const better = { ...player, attributes: { ...player.attributes, carrying: 99, strength: 99 } };

    expect(calculateOverall(better)).toBeGreaterThan(calculateOverall(player));
    expect(estimateWageDemand(better)).toBeGreaterThan(estimateWageDemand(player));
  });

  it('keeps rugby-scale money: the best earn hundreds of thousands, not millions', () => {
    const wages = Object.values(baseWorld.players).map((p) => estimateWageDemand(p!));
    const top = Math.max(...wages);

    expect(top).toBeGreaterThan(3_000);
    expect(top * 52).toBeLessThan(1_500_000);
  });

  it('does not depend on age - an ageing international still commands a salary', () => {
    const player = playerNamed('Doris');
    expect(estimateWageDemand({ ...player, age: 34 })).toBe(
      estimateWageDemand({ ...player, age: 24 }),
    );
  });

  it('has no concept of a transfer fee anywhere in the market module', async () => {
    // Rugby's model: no fees, no mid-contract transfers. A fee field creeping
    // back in would mean the recruitment loop had drifted from the brief.
    const market = await import('../../src/engine/market');
    expect(Object.keys(market).join(' ')).not.toMatch(/fee|transfer/i);
  });
});

describe('wageForClub', () => {
  it('has a bigger club pay over the odds', () => {
    const player = playerNamed('Crowley');
    expect(leinster.reputation).toBeGreaterThan(munster.reputation);
    expect(wageForClub(player, leinster)).toBeGreaterThan(wageForClub(player, munster));
  });

  it('asks for a rise to re-sign', () => {
    const player = playerNamed('Doris');
    expect(renewalAskingWage(player, leinster)).toBeGreaterThan(wageForClub(player, leinster));
    expect(renewalAskingWage(player, leinster)).toBeCloseTo(
      wageForClub(player, leinster) * MARKET.renewalUplift,
      0,
    );
  });
});

describe('generateInitialContracts', () => {
  const world = contractedWorld();

  it('contracts every player and every staff member', () => {
    const expected = Object.values(world.clubs).reduce(
      (total, club) => total + club!.squadPlayerIds.length + club!.staffIds.length,
      0,
    );
    expect(Object.keys(world.contracts)).toHaveLength(expected);
  });

  it('covers staff as well as players', () => {
    for (const staffId of leinster.staffIds) {
      expect(findContractForStaff(world, staffId)).toBeDefined();
    }
  });

  it('staggers expiries rather than expiring a whole squad at once', () => {
    const endSeasons = new Set(Object.values(world.contracts).map((c) => c!.endDate.season));
    expect(endSeasons.size).toBeGreaterThan(1);
    for (const season of endSeasons) {
      expect(season).toBeGreaterThan(NOW.season);
      expect(season).toBeLessThanOrEqual(NOW.season + MAX_INITIAL_CONTRACT_SEASONS);
    }
  });

  it('pays better players more', () => {
    const wages = leinster.squadPlayerIds
      .map((id) => ({
        overall: calculateOverall(world.players[id]!),
        wage: findContractForPlayer(world, id)!.wagePerWeek,
      }))
      .sort((a, b) => b.overall - a.overall);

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
  const world = contractedWorld();

  function contractRunning(seasons: number): Contract {
    return {
      id: 'c' as ContractId,
      subject: { subjectType: 'player', playerId: playerNamed('Doris').id },
      clubId: leinster.id,
      wagePerWeek: 5000,
      startDate: NOW,
      endDate: { season: NOW.season + seasons, day: 1 },
    };
  }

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
    expect(renewed.subject).toEqual(original.subject);
  });

  it('refuses a renewal shorter than a season', () => {
    expect(() => renewContract(contractRunning(1), 0, 9000, NOW)).toThrow();
  });

  it('totals a wage bill across players and staff', () => {
    const bill = weeklyWageBill(leinster, world);
    const manual = [
      ...leinster.squadPlayerIds.map((id) => findContractForPlayer(world, id)!.wagePerWeek),
      ...leinster.staffIds.map((id) => findContractForStaff(world, id)!.wagePerWeek),
    ].reduce((a, b) => a + b, 0);

    expect(bill).toBe(manual);
  });

  it('reports headroom against the club wage budget', () => {
    expect(wageHeadroom(leinster, world)).toBe(
      leinster.finances.wageBudgetPerWeek - weeklyWageBill(leinster, world),
    );
  });

  it('lists the players whose deals are running down', () => {
    const expiring = expiringPlayers(leinster, world, NOW);
    for (const player of expiring) {
      expect(isExpiring(findContractForPlayer(world, player.id)!, NOW)).toBe(true);
    }
  });
});

describe('negotiation', () => {
  const world = contractedWorld();
  const target = playerNamed('Crowley'); // a Munster player
  const OFFER_ID = 'offer-1' as NegotiationOfferId;

  /** A date past the point Crowley's own contract runs out. */
  function afterContract(): GameDate {
    const contract = findContractForPlayer(world, target.id)!;
    return { season: contract.endDate.season, day: 1 };
  }

  function expiringWorld(): WorldState {
    // Put the target into the last year of his deal so he can be approached.
    const contract = findContractForPlayer(world, target.id)!;
    return {
      ...world,
      contracts: {
        ...world.contracts,
        [contract.id]: { ...contract, endDate: { season: NOW.season + 1, day: 1 } },
      },
    };
  }

  /** The same world, but with Leinster rich enough to pay whatever it likes. */
  function richWorld(): WorldState {
    const base = expiringWorld();
    return {
      ...base,
      clubs: {
        ...base.clubs,
        [leinster.id]: {
          ...leinster,
          finances: { ...leinster.finances, wageBudgetPerWeek: 1_000_000 },
        },
      },
    };
  }

  it('refuses to approach a player who is not near the end of his contract', () => {
    const locked: WorldState = {
      ...world,
      contracts: {
        ...world.contracts,
        [findContractForPlayer(world, target.id)!.id]: {
          ...findContractForPlayer(world, target.id)!,
          endDate: { season: NOW.season + 4, day: 1 },
        },
      },
    };

    expect(() =>
      makeOffer(
        OFFER_ID,
        leinster,
        { subjectType: 'player', playerId: target.id },
        { wagePerWeek: 8000, lengthSeasons: 3, startDate: { season: NOW.season + 4, day: 1 } },
        locked,
        NOW,
      ),
    ).toThrow(/under contract elsewhere/i);
  });

  it('refuses a pre-contract that would start before the current one ends', () => {
    const w = expiringWorld();
    expect(() =>
      makeOffer(
        OFFER_ID,
        leinster,
        { subjectType: 'player', playerId: target.id },
        { wagePerWeek: 8000, lengthSeasons: 3, startDate: NOW },
        w,
        NOW,
      ),
    ).toThrow(/cannot start before/i);
  });

  it('refuses wages the club has no room for', () => {
    const w = expiringWorld();
    expect(() =>
      makeOffer(
        OFFER_ID,
        leinster,
        { subjectType: 'player', playerId: target.id },
        {
          wagePerWeek: wageHeadroom(leinster, w) + 1,
          lengthSeasons: 3,
          startDate: afterContract(),
        },
        w,
        NOW,
      ),
    ).toThrow(NegotiationError);
  });

  it('opens as pending with a response deadline in the future', () => {
    const w = expiringWorld();
    const offer = makeOffer(
      OFFER_ID,
      leinster,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: 6000, lengthSeasons: 3, startDate: afterContract() },
      w,
      NOW,
    );

    expect(offer.status).toBe('pending');
    expect(offer.offeredDate).toEqual(NOW);
    expect(isOnOrAfter(offer.responseDueDate, offer.offeredDate)).toBe(true);
    expect(offer.responseDueDate.day).toBeGreaterThan(NOW.day);
  });

  it('does not answer before the target has had time to think', () => {
    const rich = richWorld();
    const offer = makeOffer(
      OFFER_ID,
      rich.clubs[leinster.id]!,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: 99_000, lengthSeasons: 3, startDate: afterContract() },
      rich,
      NOW,
    );

    expect(resolveOffer(offer, rich, { season: NOW.season, day: NOW.day + 1 }).status).toBe(
      'pending',
    );
  });

  it('accepts a generous offer once the deadline arrives', () => {
    const rich = richWorld();
    const wanted = wageForClub(target, leinster);
    const offer = makeOffer(
      OFFER_ID,
      rich.clubs[leinster.id]!,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: wanted * 1.2, lengthSeasons: 3, startDate: afterContract() },
      rich,
      NOW,
    );

    const answered = resolveOffer(offer, rich, offer.responseDueDate);
    expect(answered.status).toBe('accepted');
    if (answered.status === 'accepted') {
      expect(answered.respondedDate).toEqual(offer.responseDueDate);
    }
  });

  it('rejects a lowball with a reason naming a number', () => {
    const w = expiringWorld();
    const offer = makeOffer(
      OFFER_ID,
      leinster,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: 1, lengthSeasons: 3, startDate: afterContract() },
      w,
      NOW,
    );

    const answered = resolveOffer(offer, w, offer.responseDueDate);
    expect(answered.status).toBe('rejected');
    if (answered.status === 'rejected') {
      expect(answered.reason).toMatch(/\d/);
      expect(answered.reason).toContain(target.lastName);
    }
  });

  it('lapses an offer nobody answered', () => {
    const w = expiringWorld();
    const offer = makeOffer(
      OFFER_ID,
      leinster,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: 6000, lengthSeasons: 3, startDate: afterContract() },
      w,
      NOW,
    );

    expect(expireOffer(offer, offer.responseDueDate).status).toBe('expired');
    // Still pending while the deadline is in the future.
    expect(expireOffer(offer, NOW).status).toBe('pending');
  });

  it('leaves an already-resolved offer alone', () => {
    const w = expiringWorld();
    const offer = makeOffer(
      OFFER_ID,
      leinster,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: 6000, lengthSeasons: 3, startDate: afterContract() },
      w,
      NOW,
    );
    const settled = { ...offer, status: 'withdrawn' as const };

    expect(resolveOffer(settled, w, offer.responseDueDate)).toEqual(settled);
  });

  it('turns an accepted offer into a contract starting on the agreed date', () => {
    const rich = richWorld();
    const start = afterContract();
    const offer = makeOffer(
      OFFER_ID,
      rich.clubs[leinster.id]!,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: wageForClub(target, leinster) * 1.2, lengthSeasons: 3, startDate: start },
      rich,
      NOW,
    );
    const accepted = resolveOffer(offer, rich, offer.responseDueDate);

    const contract = contractFromOffer('new-contract' as ContractId, accepted);
    expect(contract.startDate).toEqual(start);
    expect(contract.endDate.season).toBe(start.season + 3);
    expect(contract.clubId).toBe(leinster.id);
  });

  it('refuses to make a contract from an offer nobody accepted', () => {
    const w = expiringWorld();
    const offer = makeOffer(
      OFFER_ID,
      leinster,
      { subjectType: 'player', playerId: target.id },
      { wagePerWeek: 6000, lengthSeasons: 3, startDate: afterContract() },
      w,
      NOW,
    );
    expect(() => contractFromOffer('c' as ContractId, offer)).toThrow(NegotiationError);
  });
});

describe('new game contract generation', () => {
  function newSave() {
    return createNewGame({
      world: baseWorld,
      firstName: 'Test',
      lastName: 'Manager',
      age: 40,
      nationality: 'Ireland',
      background: 'former-professional',
      clubId: leinster.id,
      seed: 99,
      now: '2026-08-05T00:00:00.000Z',
    });
  }

  it('starts a career with every player and staff member under contract', () => {
    const save = newSave();

    for (const club of Object.values(save.world.clubs)) {
      for (const playerId of club!.squadPlayerIds) {
        expect(findContractForPlayer(save.world, playerId)).toBeDefined();
      }
      for (const staffId of club!.staffIds) {
        expect(findContractForStaff(save.world, staffId)).toBeDefined();
      }
    }
    expect(() => assertWorldIntegrity(save.world)).not.toThrow();
  });

  it('advances the stored RNG state past the draws that built the contracts', () => {
    expect(newSave().rngState).not.toBe(99);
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

  it('rejects a subject holding two contracts at once', () => {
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
