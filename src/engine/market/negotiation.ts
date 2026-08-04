// Contract negotiation.
//
// Rugby's actual recruitment model (design brief v2): no transfer fees and no
// mid-contract transfers. Players become available when their contracts
// expire, and pre-contract agreements are signed in advance. So an offer is
// made to the *person*, never negotiated with a selling club, and the terms
// are wage, length, start date and how long they have to answer.
//
// The target goes away and responds after a delay rather than answering on the
// spot, which is what gives the day-by-day clock something to halt on.
import { MARKET } from '../config';
import type {
  Club,
  Contract,
  ContractSubject,
  GameDate,
  NegotiationOffer,
  Player,
  WorldState,
} from '../types';
import { findContract, isExpiring, wageHeadroom } from './contracts';
import { estimateWageDemand, wageForClub } from './valuation';

/** Days later than `from`, on the same season's clock. */
function addDays(date: GameDate, days: number): GameDate {
  return { season: date.season, day: date.day + days };
}

/** True when `a` is on or after `b`. */
export function isOnOrAfter(a: GameDate, b: GameDate): boolean {
  return a.season > b.season || (a.season === b.season && a.day >= b.day);
}

export class NegotiationError extends Error {}

function subjectPlayer(world: WorldState, subject: ContractSubject): Player | undefined {
  return subject.subjectType === 'player' ? world.players[subject.playerId] : undefined;
}

/**
 * How long this target takes to think it over. Better players take longer -
 * they have other clubs to hear from.
 */
export function responseDelayDays(world: WorldState, subject: ContractSubject): number {
  const player = subjectPlayer(world, subject);
  if (!player) {
    return MARKET.baseResponseDays;
  }
  const demand = estimateWageDemand(player);
  const patience = Math.min(7, Math.floor(demand / 2_000));
  return MARKET.baseResponseDays + patience;
}

export interface OfferTerms {
  wagePerWeek: number;
  lengthSeasons: number;
  startDate: GameDate;
}

/**
 * Opens a negotiation. Rejects the cases that are illegal rather than merely
 * unattractive: signing a player who is already under contract elsewhere, or
 * committing wages the club has not got.
 */
export function makeOffer(
  id: NegotiationOffer['id'],
  club: Club,
  subject: ContractSubject,
  terms: OfferTerms,
  world: WorldState,
  now: GameDate,
): NegotiationOffer {
  const existing = findContract(world, subject);

  // No mid-contract transfers: a player can only be approached once his deal
  // is running down, and a pre-contract cannot start before it ends.
  if (existing && existing.clubId !== club.id) {
    if (!isExpiring(existing, now)) {
      throw new NegotiationError(
        'That player is under contract elsewhere and cannot be approached yet.',
      );
    }
    if (!isOnOrAfter(terms.startDate, existing.endDate)) {
      throw new NegotiationError(
        'A pre-contract cannot start before the existing contract expires.',
      );
    }
  }

  if (terms.wagePerWeek > wageHeadroom(club, world)) {
    throw new NegotiationError(`${club.name} cannot fit those wages into its budget.`);
  }

  return {
    id,
    subject,
    clubId: club.id,
    wagePerWeek: terms.wagePerWeek,
    lengthSeasons: terms.lengthSeasons,
    startDate: terms.startDate,
    offeredDate: now,
    responseDueDate: addDays(now, responseDelayDays(world, subject)),
    status: 'pending',
  };
}

/** The weekly wage this target would accept from this club. */
export function askingWage(world: WorldState, offer: NegotiationOffer): number {
  const player = subjectPlayer(world, offer.subject);
  const club = world.clubs[offer.clubId];
  if (!player || !club) {
    return 0;
  }
  return wageForClub(player, club);
}

/**
 * Resolves a pending offer once its response date arrives.
 *
 * Returns the offer untouched while the target is still thinking, and leaves
 * anything already settled alone - a closed negotiation does not reopen
 * itself.
 */
export function resolveOffer(
  offer: NegotiationOffer,
  world: WorldState,
  now: GameDate,
): NegotiationOffer {
  if (offer.status !== 'pending') {
    return offer;
  }
  if (!isOnOrAfter(now, offer.responseDueDate)) {
    return offer;
  }

  const player = subjectPlayer(world, offer.subject);
  const club = world.clubs[offer.clubId];
  if (!club) {
    throw new NegotiationError(`Offer ${offer.id} references unknown club ${offer.clubId}`);
  }

  const {
    id,
    subject,
    clubId,
    wagePerWeek,
    lengthSeasons,
    startDate,
    offeredDate,
    responseDueDate,
  } = offer;
  const base = {
    id,
    subject,
    clubId,
    wagePerWeek,
    lengthSeasons,
    startDate,
    offeredDate,
    responseDueDate,
  };

  // Staff have no derived rating to price against yet, so they accept any
  // offer that was legal to make. Staff negotiation gets its own terms when
  // the hiring screen exists.
  if (!player) {
    return { ...base, status: 'accepted', respondedDate: now };
  }

  const wanted = wageForClub(player, club);
  if (wagePerWeek >= wanted * MARKET.wageAcceptanceTolerance) {
    return { ...base, status: 'accepted', respondedDate: now };
  }

  return {
    ...base,
    status: 'rejected',
    respondedDate: now,
    reason: `${player.lastName} wants at least ${Math.round(wanted).toLocaleString('en-IE')} a week.`,
  };
}

/** Lapses a pending offer whose deadline has passed unanswered. */
export function expireOffer(offer: NegotiationOffer, now: GameDate): NegotiationOffer {
  if (offer.status !== 'pending' || !isOnOrAfter(now, offer.responseDueDate)) {
    return offer;
  }
  const {
    id,
    subject,
    clubId,
    wagePerWeek,
    lengthSeasons,
    startDate,
    offeredDate,
    responseDueDate,
  } = offer;
  return {
    id,
    subject,
    clubId,
    wagePerWeek,
    lengthSeasons,
    startDate,
    offeredDate,
    responseDueDate,
    status: 'expired',
  };
}

/**
 * Turns an accepted offer into the contract it promised. Separate from
 * `resolveOffer` because signing takes effect on the agreed start date, which
 * may be months after the answer came back.
 */
export function contractFromOffer(
  contractId: Contract['id'],
  offer: NegotiationOffer,
): Contract {
  if (offer.status !== 'accepted') {
    throw new NegotiationError('Only an accepted offer becomes a contract');
  }
  return {
    id: contractId,
    subject: offer.subject,
    clubId: offer.clubId,
    wagePerWeek: offer.wagePerWeek,
    startDate: offer.startDate,
    endDate: {
      season: offer.startDate.season + offer.lengthSeasons,
      day: offer.startDate.day,
    },
  };
}
