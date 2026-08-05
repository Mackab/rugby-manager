import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { MARKET } from '../../src/engine/config';
import { seasonLengthInDays } from '../../src/engine/season/calendar';
import {
  askingWageFrom,
  committedWagesPerWeek,
  contractFromOffer,
  daysUntilExpiry,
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
  thinkingDays,
  wageForClub,
  wageHeadroom,
  weeklyWageBill,
  withdrawOffer,
  MAX_INITIAL_CONTRACT_SEASONS,
  type OfferTerms,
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
/** Late in the season, when deals ending at the season line are within reach. */
const LATE: GameDate = { season: 1, day: 250 };
const SEASONS = baseWorld.seasons;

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

  it('measures time to expiry in days, across the season boundary', () => {
    // Derived from the shipped season rather than hardcoded: a deal expiring on
    // day 1 of next season has exactly one season's days left, whatever
    // calendar the content ships. Hardcoding it made this a content test.
    const season = Object.values(SEASONS).find((entry) => entry?.seasonNumber === NOW.season)!;
    const length = seasonLengthInDays(season);

    expect(daysUntilExpiry(contractRunning(1), NOW, SEASONS)).toBe(length - NOW.day + 1);
    expect(daysUntilExpiry(contractRunning(1), LATE, SEASONS)).toBe(length - LATE.day + 1);
  });

  it('flags a deal only once it is inside its final months', () => {
    // A season out, the same deal is nobody's business but his club's.
    expect(isExpiring(contractRunning(1), NOW, SEASONS)).toBe(false);
    // Come the spring, he can be approached.
    expect(isExpiring(contractRunning(1), LATE, SEASONS)).toBe(true);
    expect(isExpiring(contractRunning(3), LATE, SEASONS)).toBe(false);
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

  it('counts a live offer against the budget before it is accepted', () => {
    const target = playerNamed('Crowley');
    const contract = findContractForPlayer(world, target.id)!;
    const w: WorldState = {
      ...world,
      contracts: {
        ...world.contracts,
        [contract.id]: { ...contract, endDate: { season: NOW.season + 1, day: 1 } },
      },
    };
    const before = wageHeadroom(leinster, w);

    const offer = makeOffer(
      'offer-headroom' as NegotiationOfferId,
      leinster,
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: 4_000,
        lengthSeasons: 2,
        startDate: { season: NOW.season + 1, day: 1 },
        responseDeadlineDays: 21,
      },
      w,
      LATE,
    );
    const withOffer: WorldState = { ...w, negotiationOffers: { [offer.id]: offer } };

    expect(committedWagesPerWeek(leinster, withOffer)).toBe(
      committedWagesPerWeek(leinster, w) + 4_000,
    );
    expect(wageHeadroom(leinster, withOffer)).toBe(before - 4_000);
  });

  it('lists the players whose deals are running down', () => {
    const expiring = expiringPlayers(leinster, world, LATE);
    expect(expiring.length).toBeGreaterThan(0);
    for (const player of expiring) {
      expect(isExpiring(findContractForPlayer(world, player.id)!, LATE, SEASONS)).toBe(true);
    }
    // Nobody is approachable from day one of a four-year contract cycle.
    expect(expiringPlayers(leinster, world, NOW)).toHaveLength(0);
  });
});

describe('negotiation', () => {
  const world = contractedWorld();
  const target = playerNamed('Crowley'); // a Munster player
  const OFFER_ID = 'offer-1' as NegotiationOfferId;
  /** Long enough that the target always gets to answer. */
  const PATIENT = 30;

  /** The day Crowley's own contract runs out, which is when a new one may start. */
  function afterContract(): GameDate {
    return { season: LATE.season + 1, day: 1 };
  }

  function expiringWorld(): WorldState {
    // Put the target into the last months of his deal so he can be approached.
    const contract = findContractForPlayer(world, target.id)!;
    return {
      ...world,
      contracts: {
        ...world.contracts,
        [contract.id]: { ...contract, endDate: afterContract() },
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

  /** An offer from Leinster on the given terms, made on the given day. */
  function offerFrom(
    w: WorldState,
    terms: Partial<OfferTerms> = {},
    id: NegotiationOfferId = OFFER_ID,
    on: GameDate = LATE,
  ) {
    return makeOffer(
      id,
      w.clubs[leinster.id]!,
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: 6_000,
        lengthSeasons: 3,
        startDate: afterContract(),
        responseDeadlineDays: PATIENT,
        ...terms,
      },
      w,
      on,
    );
  }

  it('refuses to approach a player who is not near the end of his contract', () => {
    const contract = findContractForPlayer(world, target.id)!;
    const locked: WorldState = {
      ...world,
      contracts: {
        ...world.contracts,
        [contract.id]: { ...contract, endDate: { season: LATE.season + 4, day: 1 } },
      },
    };

    expect(() =>
      offerFrom(locked, { wagePerWeek: 8_000, startDate: { season: LATE.season + 4, day: 1 } }),
    ).toThrow(/under contract elsewhere/i);
  });

  it('refuses a pre-contract that would start before the current one ends', () => {
    expect(() => offerFrom(expiringWorld(), { startDate: LATE })).toThrow(/cannot start before/i);
  });

  it('refuses wages the club has no room for', () => {
    const w = expiringWorld();
    expect(() => offerFrom(w, { wagePerWeek: wageHeadroom(leinster, w) + 1 })).toThrow(
      NegotiationError,
    );
  });

  it('refuses an offer that gives the target no time at all', () => {
    expect(() => offerFrom(expiringWorld(), { responseDeadlineDays: 0 })).toThrow(
      /at least a day/i,
    );
  });

  it('refuses a second offer from the same club while one is on the table', () => {
    const w = expiringWorld();
    const first = offerFrom(w);
    const withFirst: WorldState = { ...w, negotiationOffers: { [first.id]: first } };

    expect(() => offerFrom(withFirst, {}, 'offer-2' as NegotiationOfferId)).toThrow(
      /already has an offer/i,
    );
  });

  it('opens as pending, with the deadline the club set and a decision date of its own', () => {
    const offer = offerFrom(expiringWorld());

    expect(offer.status).toBe('pending');
    expect(offer.offeredDate).toEqual(LATE);
    expect(offer.responseDeadlineDays).toBe(PATIENT);
    expect(offer.responseDueDate).toEqual({ season: LATE.season, day: LATE.day + PATIENT });
    // The target's own clock is his: it runs from the day he was asked, and
    // here it comfortably beats the club's deadline.
    expect(isOnOrAfter(offer.decisionDate, offer.offeredDate)).toBe(true);
    expect(isOnOrAfter(offer.responseDueDate, offer.decisionDate)).toBe(true);
  });

  it('does not answer before the target has had time to think', () => {
    const rich = richWorld();
    const offer = offerFrom(rich, { wagePerWeek: 99_000 });

    expect(resolveOffer(offer, rich, { season: LATE.season, day: LATE.day + 1 }).status).toBe(
      'pending',
    );
  });

  it('lapses unanswered when the club demands a faster answer than the target gives', () => {
    const rich = richWorld();
    const impatient = offerFrom(rich, { wagePerWeek: 99_000, responseDeadlineDays: 1 });

    expect(thinkingDays(rich, impatient.subject)).toBeGreaterThan(1);
    // Generous terms, but the deadline arrives before he has made his mind up.
    expect(resolveOffer(impatient, rich, impatient.responseDueDate).status).toBe('expired');
  });

  it('accepts a generous offer on the day the target decides', () => {
    const rich = richWorld();
    const offer = offerFrom(rich, { wagePerWeek: askingWageFor(rich) * 1.2 });

    const answered = resolveOffer(offer, rich, offer.decisionDate);
    expect(answered.status).toBe('accepted');
    if (answered.status === 'accepted') {
      expect(answered.respondedDate).toEqual(offer.decisionDate);
    }
  });

  it('rejects a lowball with a reason naming a number', () => {
    const w = expiringWorld();
    const offer = offerFrom(w, { wagePerWeek: 1 });

    const answered = resolveOffer(offer, w, offer.decisionDate);
    expect(answered.status).toBe('rejected');
    if (answered.status === 'rejected') {
      expect(answered.reason).toMatch(/\d/);
      expect(answered.reason).toContain(target.lastName);
    }
  });

  it('lapses an offer nobody answered', () => {
    const offer = offerFrom(expiringWorld());

    expect(expireOffer(offer, offer.responseDueDate).status).toBe('expired');
    // Still pending while the deadline is in the future.
    expect(expireOffer(offer, LATE).status).toBe('pending');
  });

  it('withdraws a pending offer, and only a pending one', () => {
    const offer = offerFrom(expiringWorld());
    const withdrawn = withdrawOffer(offer);

    expect(withdrawn.status).toBe('withdrawn');
    expect(() => withdrawOffer(withdrawn)).toThrow(NegotiationError);
  });

  it('leaves an already-resolved offer alone', () => {
    const w = expiringWorld();
    const settled = { ...offerFrom(w), status: 'withdrawn' as const };

    expect(resolveOffer(settled, w, settled.responseDueDate)).toEqual(settled);
  });

  it('turns an accepted offer into a contract starting on the agreed date', () => {
    const rich = richWorld();
    const start = afterContract();
    const offer = offerFrom(rich, { wagePerWeek: askingWageFor(rich) * 1.2, startDate: start });
    const accepted = resolveOffer(offer, rich, offer.decisionDate);

    const contract = contractFromOffer('new-contract' as ContractId, accepted);
    expect(contract.startDate).toEqual(start);
    expect(contract.endDate.season).toBe(start.season + 3);
    expect(contract.clubId).toBe(leinster.id);
  });

  it('refuses to make a contract from an offer nobody accepted', () => {
    const offer = offerFrom(expiringWorld());
    expect(() => contractFromOffer('c' as ContractId, offer)).toThrow(NegotiationError);
  });

  /** What Leinster would have to pay the target on the day it asks. */
  function askingWageFor(w: WorldState): number {
    return askingWageFrom(w, target, w.clubs[leinster.id]!, LATE);
  }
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
