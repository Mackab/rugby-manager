// The recruitment loop: what a player wants to move, clubs competing for the
// same signature, and pre-contracts turning into squad members.
//
// `market.test.ts` covers the pieces in isolation - wages, contract state, a
// single negotiation. This file is about them running together.
import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import { MARKET } from '../../src/engine/config';
import {
  applyDueSignings,
  askingWageFrom,
  committedWagesPerWeek,
  findContractForPlayer,
  generateInitialContracts,
  makeOffer,
  moveReluctance,
  NegotiationError,
  proposeAiOffers,
  renewalAskingWage,
  resolveDueOffers,
  resolveOffer,
  subjectKey,
  wageHeadroom,
} from '../../src/engine/market';
import { calculateOverall } from '../../src/engine/people';
import { createRng } from '../../src/engine/rng';
import { addGameDays, daysBetweenGameDates, isOnOrAfter } from '../../src/engine/season/calendar';
import { assertWorldIntegrity } from '../../src/engine/worldIntegrity';
import type {
  Club,
  ClubId,
  Contract,
  GameDate,
  NegotiationOffer,
  NegotiationOfferId,
  Player,
  WorldState,
} from '../../src/engine/types';

const baseWorld = loadWorld();
const START: GameDate = { season: 1, day: 1 };
/** Late enough in the season that deals ending at the season line are in reach. */
const LATE: GameDate = { season: 1, day: 250 };
/** The day those deals run out, and so the earliest a pre-contract may start. */
const NEXT_SEASON: GameDate = { season: 2, day: 1 };

const world = (): WorldState => ({
  ...baseWorld,
  contracts: generateInitialContracts(baseWorld, START, createRng(1)),
});

/**
 * The shipped world cut down to a handful of clubs.
 *
 * The market stress tests below open the whole market at once - every contract
 * expiring, so every player in the world is approachable - and then run it for
 * a hundred days or more. That is a deliberately extreme scenario, and against
 * forty clubs and thirteen hundred players it costs minutes per test while
 * proving nothing the same scenario over six clubs does not. What they are
 * about is the *logic*: rival clubs competing, budgets holding, offers being
 * answered. Content scale is `tests/data/world.test.ts`'s job.
 */
const STRESS_CLUBS = [
  'leinster',
  'munster',
  'ulster',
  'connacht',
  'glasgow',
  'edinburgh',
] as const;

function trimmed(): WorldState {
  const keep = new Set<string>(STRESS_CLUBS);
  const clubs = Object.fromEntries(
    Object.entries(baseWorld.clubs).filter(([id]) => keep.has(id)),
  ) as WorldState['clubs'];
  const players = Object.fromEntries(
    Object.entries(baseWorld.players).filter(([, p]) => p && keep.has(p.clubId ?? '')),
  ) as WorldState['players'];
  const staff = Object.fromEntries(
    Object.entries(baseWorld.staff).filter(([, s]) => s && keep.has(s.clubId ?? '')),
  ) as WorldState['staff'];
  const fixtures = Object.fromEntries(
    Object.entries(baseWorld.fixtures).filter(
      ([, f]) => f && keep.has(f.homeClubId) && keep.has(f.awayClubId),
    ),
  ) as WorldState['fixtures'];

  // Competitions have to come down with the clubs: a cup pool naming a club
  // that is no longer in the world fails `assertWorldIntegrity`, which these
  // tests call on every simulated day. All six are URC sides, so the URC is the
  // only competition left standing.
  const competitions = Object.fromEntries(
    Object.entries(baseWorld.competitions).filter(([id]) => id === 'urc'),
  ) as WorldState['competitions'];
  const seasons = Object.fromEntries(
    Object.entries(baseWorld.seasons).map(([id, season]) => [
      id,
      { ...season!, competitionIds: season!.competitionIds.filter((c) => c === 'urc') },
    ]),
  ) as WorldState['seasons'];

  const trimmedWorld: WorldState = {
    ...baseWorld,
    clubs,
    players,
    staff,
    competitions,
    seasons,
    fixtures: Object.fromEntries(
      Object.entries(fixtures).filter(([, f]) => f && f.competitionId === 'urc'),
    ) as WorldState['fixtures'],
  };
  return { ...trimmedWorld, contracts: generateInitialContracts(trimmedWorld, START, createRng(1)) };
}

const clubOf = (w: WorldState, id: string): Club => w.clubs[id as ClubId]!;

function playerNamed(last: string): Player {
  const found = Object.values(baseWorld.players).find((p) => p!.lastName === last);
  if (!found) {
    throw new Error(`No player named ${last} in the stub data`);
  }
  return found;
}

/** The same world, with one player's deal moved to a chosen end date. */
function withContractEnd(w: WorldState, player: Player, endDate: GameDate): WorldState {
  const contract = findContractForPlayer(w, player.id)!;
  return {
    ...w,
    contracts: { ...w.contracts, [contract.id]: { ...contract, endDate } },
  };
}

/** The same world, with a club rich enough to pay whatever it likes. */
function enriched(w: WorldState, ...clubIds: string[]): WorldState {
  const clubs = { ...w.clubs };
  for (const id of clubIds) {
    const club = clubOf(w, id);
    clubs[club.id] = { ...club, finances: { ...club.finances, wageBudgetPerWeek: 1_000_000 } };
  }
  return { ...w, clubs };
}

describe('willingness to move', () => {
  const target = playerNamed('Crowley'); // a Munster player
  const leinster = clubOf(baseWorld, 'leinster');

  it('charges a premium to commit years before the current deal ends', () => {
    const soon = withContractEnd(world(), target, NEXT_SEASON);
    const distant = withContractEnd(world(), target, { season: 4, day: 1 });

    expect(askingWageFrom(distant, target, leinster, LATE)).toBeGreaterThan(
      askingWageFrom(soon, target, leinster, LATE),
    );
  });

  it('is cheaper to step up the pyramid than down it', () => {
    // A Toulouse player, so both suitors are somebody else's club.
    const toulousain = Object.values(baseWorld.players).find(
      (p) => p!.clubId === ('toulouse' as ClubId),
    )!;
    const w = withContractEnd(world(), toulousain, NEXT_SEASON);

    const up = moveReluctance(w, toulousain, clubOf(w, 'leinster'), LATE);
    const down = moveReluctance(w, toulousain, clubOf(w, 'munster'), LATE);

    expect(clubOf(w, 'leinster').reputation).toBeGreaterThan(clubOf(w, 'munster').reputation);
    expect(up).toBeLessThan(down);
  });

  it('costs more to prise away a first-choice player than his understudy', () => {
    const w = withContractEnd(world(), target, NEXT_SEASON);
    const munster = clubOf(w, 'munster');

    // Give Munster a better player in the same position, demoting the target.
    const understudy = munster.squadPlayerIds
      .map((id) => w.players[id]!)
      .find((p) => p.position === target.position && p.id !== target.id);
    expect(understudy).toBeDefined();

    const demoted: WorldState = {
      ...w,
      players: {
        ...w.players,
        [understudy!.id]: {
          ...understudy!,
          attributes: Object.fromEntries(
            Object.entries(understudy!.attributes).map(([key, value]) =>
              typeof value === 'number' ? [key, 99] : [key, value],
            ),
          ) as Player['attributes'],
        },
      },
    };

    expect(calculateOverall(demoted.players[understudy!.id]!)).toBeGreaterThan(
      calculateOverall(target),
    );
    expect(moveReluctance(demoted, target, leinster, LATE)).toBeLessThan(
      moveReluctance(w, target, leinster, LATE),
    );
  });

  it('never asks a player to take a pay cut to move', () => {
    const w = world();
    const contract = findContractForPlayer(w, target.id)!;
    const overpaid: WorldState = {
      ...w,
      contracts: {
        ...w.contracts,
        [contract.id]: { ...contract, endDate: NEXT_SEASON, wagePerWeek: 50_000 },
      },
    };

    expect(askingWageFrom(overpaid, target, leinster, LATE)).toBeGreaterThanOrEqual(50_000);
  });

  it('prices re-signing as a renewal, not as a move', () => {
    const w = withContractEnd(world(), target, NEXT_SEASON);
    const munster = clubOf(w, 'munster');

    expect(moveReluctance(w, target, munster, LATE)).toBe(1);
    expect(askingWageFrom(w, target, munster, LATE)).toBe(
      Math.round(renewalAskingWage(target, munster)),
    );
  });
});

describe('clubs competing for the same player', () => {
  const target = playerNamed('Crowley');

  /** Two suitors, both able to pay, with the target's deal running down. */
  function contested(leinsterWage: number, toulouseWage: number) {
    const w = enriched(withContractEnd(world(), target, NEXT_SEASON), 'leinster', 'toulouse');
    const subject = { subjectType: 'player', playerId: target.id } as const;
    const terms = {
      lengthSeasons: 3,
      startDate: NEXT_SEASON,
      responseDeadlineDays: 40,
    };

    const fromLeinster = makeOffer(
      'offer-leinster' as NegotiationOfferId,
      clubOf(w, 'leinster'),
      subject,
      { ...terms, wagePerWeek: leinsterWage },
      w,
      LATE,
    );
    const fromToulouse = makeOffer(
      'offer-toulouse' as NegotiationOfferId,
      clubOf(w, 'toulouse'),
      subject,
      { ...terms, wagePerWeek: toulouseWage },
      w,
      LATE,
    );

    return {
      world: {
        ...w,
        negotiationOffers: {
          [fromLeinster.id]: fromLeinster,
          [fromToulouse.id]: fromToulouse,
        },
      } as WorldState,
      fromLeinster,
      fromToulouse,
    };
  }

  it('signs for the better package and turns the other club down by name', () => {
    const ask = askingWageFrom(world(), target, clubOf(baseWorld, 'leinster'), LATE);
    const { world: w, fromLeinster } = contested(ask * 2, ask * 1.05);

    const offers = resolveDueOffers(w, fromLeinster.decisionDate, createRng(5));

    expect(offers['offer-leinster' as NegotiationOfferId]!.status).toBe('accepted');
    const loser = offers['offer-toulouse' as NegotiationOfferId]!;
    expect(loser.status).toBe('rejected');
    if (loser.status === 'rejected') {
      expect(loser.reason).toContain('Leinster');
      expect(loser.reason).toContain(target.lastName);
    }
  });

  it('never accepts two offers for the same player', () => {
    const ask = askingWageFrom(world(), target, clubOf(baseWorld, 'leinster'), LATE);
    const { world: w, fromLeinster } = contested(ask * 1.5, ask * 1.5);

    const offers = resolveDueOffers(w, fromLeinster.decisionDate, createRng(11));
    const accepted = Object.values(offers).filter((offer) => offer!.status === 'accepted');

    expect(accepted).toHaveLength(1);
  });

  it('turns down both when neither meets the asking wage', () => {
    const { world: w, fromLeinster } = contested(1, 2);

    const offers = resolveDueOffers(w, fromLeinster.decisionDate, createRng(3));
    for (const offer of Object.values(offers)) {
      expect(offer!.status).toBe('rejected');
      if (offer!.status === 'rejected') {
        expect(offer!.reason).toMatch(/wants at least/i);
      }
    }
  });

  it('refuses a late approach to a player who has already agreed terms', () => {
    const ask = askingWageFrom(world(), target, clubOf(baseWorld, 'leinster'), LATE);
    const { world: w, fromLeinster } = contested(ask * 2, ask * 1.05);
    const settled: WorldState = {
      ...w,
      negotiationOffers: resolveDueOffers(w, fromLeinster.decisionDate, createRng(5)),
    };

    expect(() =>
      makeOffer(
        'offer-late' as NegotiationOfferId,
        clubOf(settled, 'toulouse'),
        { subjectType: 'player', playerId: target.id },
        {
          wagePerWeek: ask * 3,
          lengthSeasons: 3,
          startDate: NEXT_SEASON,
          responseDeadlineDays: 20,
        },
        settled,
        addGameDays(settled.seasons, fromLeinster.decisionDate, 1),
      ),
    ).toThrow(/already agreed terms/i);
  });
});

describe('applying a signing', () => {
  const target = playerNamed('Crowley');

  /** A world where the target has agreed to join Leinster next season. */
  function agreed(): WorldState {
    const w = enriched(withContractEnd(world(), target, NEXT_SEASON), 'leinster');
    const ask = askingWageFrom(w, target, clubOf(w, 'leinster'), LATE);
    const offer = makeOffer(
      'offer-signing' as NegotiationOfferId,
      clubOf(w, 'leinster'),
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: Math.round(ask * 1.2),
        lengthSeasons: 3,
        startDate: NEXT_SEASON,
        responseDeadlineDays: 40,
      },
      w,
      LATE,
    );
    const withOffer: WorldState = { ...w, negotiationOffers: { [offer.id]: offer } };
    return {
      ...withOffer,
      negotiationOffers: resolveDueOffers(withOffer, offer.decisionDate, createRng(2)),
    };
  }

  it('does nothing before the agreed start date', () => {
    const w = agreed();
    expect(applyDueSignings(w, LATE)).toBe(w);
  });

  it('moves the player and gives him the contract he agreed', () => {
    const before = agreed();
    const after = applyDueSignings(before, NEXT_SEASON);

    expect(after.players[target.id]!.clubId).toBe('leinster');
    expect(clubOf(after, 'leinster').squadPlayerIds).toContain(target.id);
    expect(clubOf(after, 'munster').squadPlayerIds).not.toContain(target.id);

    const contract = findContractForPlayer(after, target.id)!;
    expect(contract.clubId).toBe('leinster');
    expect(contract.startDate).toEqual(NEXT_SEASON);
    expect(contract.endDate.season).toBe(NEXT_SEASON.season + 3);

    // One man, one contract - the Munster deal is gone, not shadowing it.
    const his = Object.values(after.contracts).filter(
      (c) => subjectKey(c!.subject) === subjectKey(contract.subject),
    );
    expect(his).toHaveLength(1);

    expect(() => assertWorldIntegrity(after)).not.toThrow();
    expect(before.players[target.id]!.clubId).toBe('munster');
  });

  it('is idempotent - a signed offer is never applied twice', () => {
    const once = applyDueSignings(agreed(), NEXT_SEASON);
    expect(applyDueSignings(once, NEXT_SEASON)).toBe(once);
    expect(once.negotiationOffers['offer-signing' as NegotiationOfferId]!.status).toBe('signed');
  });
});

describe('a signing is history, not a standing agreement', () => {
  const target = playerNamed('Crowley');

  /** Crowley, having joined Leinster on a three-year deal starting next season. */
  function afterJoining(): WorldState {
    const w = enriched(withContractEnd(world(), target, NEXT_SEASON), 'leinster');
    const offer = makeOffer(
      'offer-first' as NegotiationOfferId,
      clubOf(w, 'leinster'),
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: Math.round(askingWageFrom(w, target, clubOf(w, 'leinster'), LATE) * 1.2),
        lengthSeasons: 3,
        startDate: NEXT_SEASON,
        responseDeadlineDays: 40,
      },
      w,
      LATE,
    );
    const withOffer: WorldState = { ...w, negotiationOffers: { [offer.id]: offer } };
    const agreed: WorldState = {
      ...withOffer,
      negotiationOffers: resolveDueOffers(withOffer, offer.decisionDate, createRng(2)),
    };
    return applyDueSignings(agreed, NEXT_SEASON);
  }

  it('lets a player be recruited again once the deal he signed runs down', () => {
    const joined = afterJoining();
    const back = enriched(joined, 'munster');
    // The deal he signed runs to season 5; approach him in its final months.
    const late: GameDate = { season: 4, day: 250 };

    expect(findContractForPlayer(joined, target.id)!.endDate).toEqual({ season: 5, day: 1 });
    expect(() =>
      makeOffer(
        'offer-second' as NegotiationOfferId,
        clubOf(back, 'munster'),
        { subjectType: 'player', playerId: target.id },
        {
          wagePerWeek: 200_000,
          lengthSeasons: 2,
          startDate: { season: 5, day: 1 },
          responseDeadlineDays: 30,
        },
        back,
        late,
      ),
    ).not.toThrow();
  });

  it('keeps the world loadable after a second move', () => {
    const joined = afterJoining();
    const late: GameDate = { season: 4, day: 250 };
    const back = enriched(joined, 'munster');

    const offer = makeOffer(
      'offer-second' as NegotiationOfferId,
      clubOf(back, 'munster'),
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: 200_000,
        lengthSeasons: 2,
        startDate: { season: 5, day: 1 },
        responseDeadlineDays: 30,
      },
      back,
      late,
    );
    const withOffer: WorldState = {
      ...back,
      negotiationOffers: { ...back.negotiationOffers, [offer.id]: offer },
    };
    const agreed: WorldState = {
      ...withOffer,
      negotiationOffers: resolveDueOffers(withOffer, offer.decisionDate, createRng(3)),
    };
    const moved = applyDueSignings(agreed, { season: 5, day: 1 });

    expect(moved.players[target.id]!.clubId).toBe('munster');
    // The first signing's contract is gone; the offer that produced it is not a
    // claim about the present, so integrity must not go looking for it.
    expect(() => assertWorldIntegrity(moved)).not.toThrow();
  });
});

describe('a lapsed offer stays lapsed', () => {
  const target = playerNamed('Crowley');

  it('is not accepted just because resolution first runs after the decision date', () => {
    const w = enriched(withContractEnd(world(), target, NEXT_SEASON), 'leinster');
    const impatient = makeOffer(
      'offer-late-look' as NegotiationOfferId,
      clubOf(w, 'leinster'),
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: Math.round(askingWageFrom(w, target, clubOf(w, 'leinster'), LATE) * 3),
        lengthSeasons: 3,
        startDate: NEXT_SEASON,
        responseDeadlineDays: 1,
      },
      w,
      LATE,
    );
    const withOffer: WorldState = { ...w, negotiationOffers: { [impatient.id]: impatient } };

    // The deadline passed days ago; the target's decision date has since
    // arrived. The offer was already gone when it did.
    const wellAfter = addGameDays(w.seasons, impatient.decisionDate, 5);
    expect(resolveDueOffers(withOffer, wellAfter, createRng(1))[impatient.id]!.status).toBe(
      'expired',
    );
    expect(resolveOffer(impatient, withOffer, wellAfter).status).toBe('expired');
  });
});

describe('a renewal only commits the rise', () => {
  const target = playerNamed('Crowley');

  /** Munster with just enough headroom for a modest rise and nothing more. */
  function nearTheCeiling(spare: number): WorldState {
    const w = withContractEnd(world(), target, NEXT_SEASON);
    const munster = clubOf(w, 'munster');
    return {
      ...w,
      clubs: {
        ...w.clubs,
        [munster.id]: {
          ...munster,
          finances: {
            ...munster.finances,
            wageBudgetPerWeek: committedWagesPerWeek(munster, w) + spare,
          },
        },
      },
    };
  }

  it('lets a club at its ceiling re-sign its own player', () => {
    const w = nearTheCeiling(500);
    const munster = clubOf(w, 'munster');
    const current = findContractForPlayer(w, target.id)!.wagePerWeek;

    expect(wageHeadroom(munster, w)).toBe(500);
    expect(current).toBeGreaterThan(500); // the gross wage is far past the headroom

    expect(() =>
      makeOffer(
        'offer-renewal' as NegotiationOfferId,
        munster,
        { subjectType: 'player', playerId: target.id },
        {
          wagePerWeek: current + 400,
          lengthSeasons: 2,
          startDate: NEXT_SEASON,
          responseDeadlineDays: 30,
        },
        w,
        LATE,
      ),
    ).not.toThrow();
  });

  it('still refuses a rise the club genuinely cannot fund', () => {
    const w = nearTheCeiling(500);
    const current = findContractForPlayer(w, target.id)!.wagePerWeek;

    expect(() =>
      makeOffer(
        'offer-renewal' as NegotiationOfferId,
        clubOf(w, 'munster'),
        { subjectType: 'player', playerId: target.id },
        {
          wagePerWeek: current + 600,
          lengthSeasons: 2,
          startDate: NEXT_SEASON,
          responseDeadlineDays: 30,
        },
        w,
        LATE,
      ),
    ).toThrow(NegotiationError);
  });
});

describe('AI clubs recruiting', () => {
  /** Everyone's deal runs out at the season line, so the whole market is live. */
  function openMarket(): WorldState {
    const w = trimmed();
    const contracts: Record<string, Contract> = {};
    for (const contract of Object.values(w.contracts)) {
      contracts[contract!.id] = { ...contract!, endDate: NEXT_SEASON };
    }
    return { ...w, contracts: contracts as WorldState['contracts'] };
  }

  it('opens negotiations for players it does not already have', () => {
    const w = openMarket();
    const offers = proposeAiOffers(w, LATE, createRng(4));

    // A quiet day is normal - the roll is deliberately low - so sample a week.
    const week: NegotiationOffer[] = [];
    const rng = createRng(4);
    let day = LATE;
    for (let i = 0; i < 30; i++) {
      week.push(...proposeAiOffers(w, day, rng));
      day = addGameDays(w.seasons, day, 1);
    }

    expect(offers.length).toBeGreaterThanOrEqual(0);
    expect(week.length).toBeGreaterThan(0);
    for (const offer of week) {
      expect(offer.subject.subjectType).toBe('player');
      if (offer.subject.subjectType !== 'player') {
        continue;
      }
      const player = w.players[offer.subject.playerId];
      expect(player).toBeDefined();
      expect(player!.clubId).not.toBe(offer.clubId);
    }
  });

  it('leaves the human manager’s club to recruit for itself', () => {
    const w = openMarket();
    const rng = createRng(9);
    let day = LATE;
    for (let i = 0; i < 40; i++) {
      for (const offer of proposeAiOffers(w, day, rng, { excludeClubId: 'leinster' as ClubId })) {
        expect(offer.clubId).not.toBe('leinster');
      }
      day = addGameDays(w.seasons, day, 1);
    }
  });

  it('will not chase a player who is years from the end of his deal', () => {
    const locked = world(); // contracts run 1-4 seasons from day one
    const far: WorldState = {
      ...locked,
      contracts: Object.fromEntries(
        Object.entries(locked.contracts).map(([id, c]) => [
          id,
          { ...c!, endDate: { season: 9, day: 1 } },
        ]),
      ) as WorldState['contracts'],
    };

    const rng = createRng(6);
    let day = START;
    for (let i = 0; i < 60; i++) {
      expect(proposeAiOffers(far, day, rng)).toHaveLength(0);
      day = addGameDays(far.seasons, day, 1);
    }
  });

  it('keeps looking past a target it cannot afford', () => {
    // The list of targets runs best-first by rating, but the asking wage does
    // not follow it - so giving up at the first unaffordable name would leave a
    // poorer club never signing anybody.
    const open = openMarket();
    const munster = clubOf(open, 'munster');
    const asks = Object.values(open.players)
      .filter((p) => p!.clubId !== munster.id)
      .map((p) => askingWageFrom(open, p!, munster, LATE));
    const cheapest = Math.min(...asks);
    const dearest = Math.max(...asks);

    const spare = Math.round(cheapest * MARKET.ai.maxWageMarkup) + 1;
    const w: WorldState = {
      ...open,
      clubs: {
        ...open.clubs,
        [munster.id]: {
          ...munster,
          finances: {
            ...munster.finances,
            wageBudgetPerWeek: committedWagesPerWeek(munster, open) + spare,
          },
        },
      },
    };
    expect(dearest).toBeGreaterThan(spare); // the best names are out of reach

    const rng = createRng(13);
    let current = w;
    let day = LATE;
    let bids = 0;
    for (let i = 0; i < 120; i++) {
      for (const offer of proposeAiOffers(current, day, rng)) {
        if (offer.clubId === munster.id) {
          bids += 1;
        }
        current = {
          ...current,
          negotiationOffers: { ...current.negotiationOffers, [offer.id]: offer },
        };
      }
      day = addGameDays(current.seasons, day, 1);
    }

    expect(bids).toBeGreaterThan(0);
  });

  it('never commits wages a club has not got', () => {
    const w = openMarket();
    const rng = createRng(8);
    let day = LATE;
    let current = w;

    for (let i = 0; i < 60; i++) {
      const offers = proposeAiOffers(current, day, rng);
      for (const offer of offers) {
        current = {
          ...current,
          negotiationOffers: { ...current.negotiationOffers, [offer.id]: offer },
        };
        const club = clubOf(current, offer.clubId);
        expect(committedWagesPerWeek(club, current)).toBeLessThanOrEqual(
          club.finances.wageBudgetPerWeek,
        );
      }
      day = addGameDays(current.seasons, day, 1);
    }
  });
});

describe('a headless run of the market', () => {
  // Six clubs, not forty - see `trimmed()`.
  /**
   * The three pure functions the day loop will call, in the order it will call
   * them. Nothing here knows about the calendar beyond the day it is handed.
   */
  function marketDay(w: WorldState, day: GameDate, rng: ReturnType<typeof createRng>): WorldState {
    let next = w;
    for (const offer of proposeAiOffers(next, day, rng)) {
      next = { ...next, negotiationOffers: { ...next.negotiationOffers, [offer.id]: offer } };
    }
    next = { ...next, negotiationOffers: resolveDueOffers(next, day, rng) };
    return applyDueSignings(next, day);
  }

  function run(seed: number, days = 150): WorldState {
    const start = trimmed();
    const contracts: Record<string, Contract> = {};
    for (const contract of Object.values(start.contracts)) {
      contracts[contract!.id] = { ...contract!, endDate: NEXT_SEASON };
    }

    let current: WorldState = { ...start, contracts: contracts as WorldState['contracts'] };
    const rng = createRng(seed);
    let day: GameDate = LATE;

    for (let i = 0; i < days; i++) {
      current = marketDay(current, day, rng);

      assertWorldIntegrity(current);
      for (const club of Object.values(current.clubs)) {
        expect(committedWagesPerWeek(club!, current)).toBeLessThanOrEqual(
          club!.finances.wageBudgetPerWeek,
        );
      }
      day = addGameDays(current.seasons, day, 1);
    }
    return current;
  }

  it('holds every invariant across a season boundary, and actually signs people', () => {
    const end = run(21);

    const signed = Object.values(end.negotiationOffers).filter((o) => o!.status === 'signed');
    expect(signed.length).toBeGreaterThan(0);

    // Nobody ended up with two deals, and every squad list agrees with the
    // players in it - `assertWorldIntegrity` proved that on every single day.
    const keys = Object.values(end.contracts).map((c) => subjectKey(c!.subject));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is deterministic: same seed, same market', () => {
    expect(run(21)).toEqual(run(21));
    expect(run(21)).not.toEqual(run(22));
  });

  it('answers or lapses every offer it opens - nothing sits pending forever', () => {
    const end = run(21, 200);
    const stale = Object.values(end.negotiationOffers).filter(
      (offer) =>
        offer!.status === 'pending' &&
        offer!.responseDueDate.season === LATE.season &&
        offer!.responseDueDate.day < LATE.day + 100,
    );
    expect(stale).toHaveLength(0);
  });
});

describe('the deadline is a real term', () => {
  const target = playerNamed('Crowley');

  it('lapses when the club gives less time than the target takes', () => {
    const w = enriched(withContractEnd(world(), target, NEXT_SEASON), 'leinster');
    const ask = askingWageFrom(w, target, clubOf(w, 'leinster'), LATE);
    const impatient = makeOffer(
      'offer-fast' as NegotiationOfferId,
      clubOf(w, 'leinster'),
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: Math.round(ask * 3),
        lengthSeasons: 3,
        startDate: NEXT_SEASON,
        responseDeadlineDays: 1,
      },
      w,
      LATE,
    );
    const withOffer: WorldState = { ...w, negotiationOffers: { [impatient.id]: impatient } };

    const offers = resolveDueOffers(withOffer, impatient.responseDueDate, createRng(1));
    expect(offers[impatient.id]!.status).toBe('expired');
  });

  it('cannot be rescued by a rival offer coming due first', () => {
    // The bug this pins down: the target weighs every live offer at once, so
    // a rival's decision date pulls him into a decision early - and an
    // impatient offer that must always lapse could be *accepted* in that
    // window, however good the money. A deadline shorter than his thinking
    // time has to mean he never answers, not "he never answers unless someone
    // else asks him first".
    const w = enriched(withContractEnd(world(), target, NEXT_SEASON), 'leinster');
    const ask = askingWageFrom(w, target, clubOf(w, 'leinster'), LATE);

    const terms = (responseDeadlineDays: number, wageMultiple: number) => ({
      wagePerWeek: Math.round(ask * wageMultiple),
      lengthSeasons: 3,
      startDate: NEXT_SEASON,
      responseDeadlineDays,
    });

    // Modest money, but the club waits, so this is the one he answers first.
    const patient = makeOffer(
      'offer-patient' as NegotiationOfferId,
      clubOf(w, 'munster'),
      { subjectType: 'player', playerId: target.id },
      terms(MARKET.baseResponseDays + 30, 1.5),
      w,
      LATE,
    );

    // Enormous money, tabled a few days later, demanding an answer a day
    // sooner than he gives one. Its deadline has NOT passed when the patient
    // offer comes due - that gap is the window the bug lived in, and it is
    // why offering later rather than earlier is what exposes it.
    const thinkingDays = daysBetweenGameDates(w.seasons, LATE, patient.decisionDate);
    const impatient = makeOffer(
      'offer-impatient' as NegotiationOfferId,
      clubOf(w, 'leinster'),
      { subjectType: 'player', playerId: target.id },
      terms(thinkingDays - 1, 10),
      w,
      addGameDays(w.seasons, LATE, 3),
    );

    const withOffers: WorldState = {
      ...w,
      negotiationOffers: { [impatient.id]: impatient, [patient.id]: patient },
    };

    // The window really is open: the impatient offer is still live, and still
    // cannot be answered in time. If either stops holding the test is no
    // longer exercising anything.
    expect(isOnOrAfter(impatient.responseDueDate, patient.decisionDate)).toBe(true);
    expect(isOnOrAfter(impatient.responseDueDate, impatient.decisionDate)).toBe(false);

    const offers = resolveDueOffers(withOffers, patient.decisionDate, createRng(1));
    expect(offers[impatient.id]?.status).not.toBe('accepted');
    expect(offers[patient.id]!.status).toBe('accepted');
  });

  it('still answers when the club waits', () => {
    const w = enriched(withContractEnd(world(), target, NEXT_SEASON), 'leinster');
    const ask = askingWageFrom(w, target, clubOf(w, 'leinster'), LATE);
    const patient = makeOffer(
      'offer-slow' as NegotiationOfferId,
      clubOf(w, 'leinster'),
      { subjectType: 'player', playerId: target.id },
      {
        wagePerWeek: Math.round(ask * 3),
        lengthSeasons: 3,
        startDate: NEXT_SEASON,
        responseDeadlineDays: MARKET.baseResponseDays + 30,
      },
      w,
      LATE,
    );
    const withOffer: WorldState = { ...w, negotiationOffers: { [patient.id]: patient } };

    const offers = resolveDueOffers(withOffer, patient.decisionDate, createRng(1));
    expect(offers[patient.id]!.status).toBe('accepted');
  });

  it('refuses to open a negotiation nobody could answer', () => {
    const w = withContractEnd(world(), target, NEXT_SEASON);
    expect(() =>
      makeOffer(
        'offer-none' as NegotiationOfferId,
        clubOf(w, 'leinster'),
        { subjectType: 'player', playerId: target.id },
        {
          wagePerWeek: 5_000,
          lengthSeasons: 2,
          startDate: NEXT_SEASON,
          responseDeadlineDays: 0,
        },
        w,
        LATE,
      ),
    ).toThrow(NegotiationError);
  });
});
