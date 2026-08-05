// Contract negotiation.
//
// Rugby's actual recruitment model (design brief v2): no transfer fees and no
// mid-contract transfers. Players become available when their contracts
// expire, and pre-contract agreements are signed in advance. So an offer is
// made to the *person*, never negotiated with a selling club, and the terms
// are wage, length, start date and how long they have to answer.
//
// The target goes away and responds after a delay rather than answering on the
// spot, which is what gives the day-by-day clock something to halt on - and
// what leaves room for a rival club to get its own offer in before he decides.
import { MARKET } from '../config';
import type { Rng } from '../rng';
import { addGameDays, isOnOrAfter } from '../season/calendar';
import type {
  Club,
  Contract,
  ContractSubject,
  GameDate,
  NegotiationOffer,
  NegotiationOfferId,
  Player,
  WorldState,
} from '../types';
import { findContract, isExpiring, subjectKey, wageHeadroom } from './contracts';
import { estimateWageDemand } from './valuation';
import { askingWageFrom } from './willingness';

export { isOnOrAfter };

export class NegotiationError extends Error {}

function subjectPlayer(world: WorldState, subject: ContractSubject): Player | undefined {
  return subject.subjectType === 'player' ? world.players[subject.playerId] : undefined;
}

/** Every offer in the world, in a fixed order, so resolution never depends on record order. */
function offersById(world: WorldState): NegotiationOffer[] {
  return Object.values(world.negotiationOffers)
    .filter((offer): offer is NegotiationOffer => offer !== undefined)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Terms this subject has said yes to that have not taken effect yet - the gap
 * between agreeing a pre-contract and turning up.
 *
 * Deliberately *not* including `signed` offers. A signed offer is history: the
 * contract it promised now exists and the ordinary contract rules govern him
 * from there. Treating it as a standing agreement would make a player
 * unrecruitable for the rest of his career the moment he signed once.
 */
export function agreedOfferFor(
  world: WorldState,
  subject: ContractSubject,
): NegotiationOffer | undefined {
  const key = subjectKey(subject);
  return offersById(world).find(
    (offer) => subjectKey(offer.subject) === key && offer.status === 'accepted',
  );
}

/**
 * How long this target takes to make his mind up. Better players take longer -
 * they have other clubs to hear from.
 *
 * This is the target's own clock, not the club's deadline. A club that gives
 * him less time than this never gets an answer at all.
 */
export function thinkingDays(world: WorldState, subject: ContractSubject): number {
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
  /** How long the club is prepared to wait for an answer. */
  responseDeadlineDays: number;
}

/**
 * Opens a negotiation. Rejects the cases that are illegal rather than merely
 * unattractive: signing a player who is already under contract elsewhere,
 * starting a deal on top of one still running, chasing a target who has
 * already agreed terms, or committing wages the club has not got.
 */
export function makeOffer(
  id: NegotiationOfferId,
  club: Club,
  subject: ContractSubject,
  terms: OfferTerms,
  world: WorldState,
  now: GameDate,
): NegotiationOffer {
  if (terms.responseDeadlineDays < 1) {
    throw new NegotiationError('An offer has to give the target at least a day to answer.');
  }

  const existing = findContract(world, subject);

  if (existing) {
    // No mid-contract transfers: a rival can only approach once the deal is
    // running down. The incumbent club may re-sign him whenever it likes.
    if (existing.clubId !== club.id && !isExpiring(existing, now, world.seasons)) {
      throw new NegotiationError(
        'That player is under contract elsewhere and cannot be approached yet.',
      );
    }
    // Either way the new deal starts when the old one ends - two live
    // contracts for one man is not a state the world is allowed to reach.
    if (!isOnOrAfter(terms.startDate, existing.endDate)) {
      throw new NegotiationError(
        'A pre-contract cannot start before the existing contract expires.',
      );
    }
  }

  const agreed = agreedOfferFor(world, subject);
  if (agreed) {
    const other = world.clubs[agreed.clubId];
    throw new NegotiationError(
      `That player has already agreed terms with ${other ? other.name : agreed.clubId}.`,
    );
  }

  const key = subjectKey(subject);
  const duplicate = offersById(world).some(
    (offer) =>
      offer.status === 'pending' && offer.clubId === club.id && subjectKey(offer.subject) === key,
  );
  if (duplicate) {
    throw new NegotiationError(`${club.name} already has an offer on the table for that player.`);
  }

  // What this offer actually adds to the wage bill. A renewal only commits the
  // rise, because the deal it replaces is already being paid - measured the
  // same way `committedWagesPerWeek` measures it, or a club near its ceiling
  // would be refused a renewal that leaves it under budget.
  const alreadyPaying = existing && existing.clubId === club.id ? existing.wagePerWeek : 0;
  const marginalCost = Math.max(0, terms.wagePerWeek - alreadyPaying);
  if (marginalCost > wageHeadroom(club, world)) {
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
    responseDeadlineDays: terms.responseDeadlineDays,
    responseDueDate: addGameDays(world.seasons, now, terms.responseDeadlineDays),
    decisionDate: addGameDays(world.seasons, now, thinkingDays(world, subject)),
    status: 'pending',
  };
}

/**
 * The weekly wage this target would accept from this club.
 *
 * Priced as of the day the offer was made, so the number a manager was quoted
 * doesn't drift underneath him while the target is thinking it over.
 */
export function askingWage(world: WorldState, offer: NegotiationOffer): number {
  const player = subjectPlayer(world, offer.subject);
  const club = world.clubs[offer.clubId];
  if (!player || !club) {
    return 0;
  }
  return askingWageFrom(world, player, club, offer.offeredDate);
}

/** Whether the terms clear what the target is asking for. */
function meetsDemand(world: WorldState, offer: NegotiationOffer): boolean {
  return offer.wagePerWeek >= askingWage(world, offer) * MARKET.wageAcceptanceTolerance;
}

/**
 * Whether the target gets to his answer before the club's deadline runs out.
 *
 * An offer that fails this can only ever lapse, however good the terms - which
 * is the whole point of letting the club set the deadline. Fixed at the moment
 * the offer is made, so it does not depend on when resolution happens to run.
 */
function decidesInTime(offer: NegotiationOffer): boolean {
  return isOnOrAfter(offer.responseDueDate, offer.decisionDate);
}

/** The target has made his mind up and the offer was still open when he did. */
function isAnswerable(offer: NegotiationOffer, now: GameDate): boolean {
  return decidesInTime(offer) && isOnOrAfter(now, offer.decisionDate);
}

/**
 * The deadline ran out first. Checked ahead of the decision date rather than
 * after it: an offer that lapsed on Tuesday must not be accepted because
 * resolution first ran on Thursday.
 */
function hasLapsed(offer: NegotiationOffer, now: GameDate): boolean {
  return !decidesInTime(offer) && isOnOrAfter(now, offer.responseDueDate);
}

/**
 * How attractive an offer is once it has cleared the asking wage. Only used to
 * choose between competing offers, so the scale is arbitrary - what matters is
 * that money dominates, with security and the suitor's standing as tiebreakers.
 */
export function scoreOffer(world: WorldState, offer: NegotiationOffer): number {
  const club = world.clubs[offer.clubId];
  const ask = askingWage(world, offer);

  const wageRatio = ask > 0 ? offer.wagePerWeek / ask : 1;
  const standing = club ? club.reputation / 99 : 0;

  return (
    MARKET.offerScore.wage * wageRatio +
    MARKET.offerScore.length * offer.lengthSeasons +
    MARKET.offerScore.standing * standing
  );
}

/** The parts of an offer that survive a change of status. */
function termsOf(offer: NegotiationOffer) {
  const {
    id,
    subject,
    clubId,
    wagePerWeek,
    lengthSeasons,
    startDate,
    offeredDate,
    responseDeadlineDays,
    responseDueDate,
    decisionDate,
  } = offer;
  return {
    id,
    subject,
    clubId,
    wagePerWeek,
    lengthSeasons,
    startDate,
    offeredDate,
    responseDeadlineDays,
    responseDueDate,
    decisionDate,
  };
}

function accept(offer: NegotiationOffer, now: GameDate): NegotiationOffer {
  return { ...termsOf(offer), status: 'accepted', respondedDate: now };
}

function reject(offer: NegotiationOffer, now: GameDate, reason: string): NegotiationOffer {
  return { ...termsOf(offer), status: 'rejected', respondedDate: now, reason };
}

function lapse(offer: NegotiationOffer): NegotiationOffer {
  return { ...termsOf(offer), status: 'expired' };
}

/** The message a target sends back when the money is not enough. */
function lowballReason(world: WorldState, offer: NegotiationOffer): string {
  const player = subjectPlayer(world, offer.subject);
  const wanted = Math.round(askingWage(world, offer));
  const who = player ? player.lastName : 'The target';
  return `${who} wants at least ${wanted.toLocaleString('en-IE')} a week.`;
}

/** The message the losers of a contested signing get. */
function lostOutReason(world: WorldState, winner: NegotiationOffer): string {
  const player = subjectPlayer(world, winner.subject);
  const club = world.clubs[winner.clubId];
  const who = player ? player.lastName : 'The target';
  return `${who} has agreed terms with ${club ? club.name : winner.clubId}.`;
}

/**
 * Resolves a single pending offer.
 *
 * Returns the offer untouched while the target is still thinking, and leaves
 * anything already settled alone - a closed negotiation does not reopen
 * itself. An offer whose deadline passes before the target has made his mind
 * up lapses unanswered, which is the cost of demanding a quick answer.
 *
 * This is the one-offer primitive. Use `resolveDueOffers` for a world where
 * several clubs may be chasing the same player.
 */
export function resolveOffer(
  offer: NegotiationOffer,
  world: WorldState,
  now: GameDate,
): NegotiationOffer {
  if (offer.status !== 'pending') {
    return offer;
  }

  if (hasLapsed(offer, now)) {
    return lapse(offer);
  }
  if (!isAnswerable(offer, now)) {
    return offer;
  }

  const club = world.clubs[offer.clubId];
  if (!club) {
    throw new NegotiationError(`Offer ${offer.id} references unknown club ${offer.clubId}`);
  }

  // Staff have no derived rating to price against yet, so they accept any
  // offer that was legal to make. Staff negotiation gets its own terms when
  // the hiring screen exists.
  if (!subjectPlayer(world, offer.subject)) {
    return accept(offer, now);
  }

  return meetsDemand(world, offer)
    ? accept(offer, now)
    : reject(offer, now, lowballReason(world, offer));
}

/**
 * Resolves every offer that is due an answer, with clubs competing for the
 * same player rather than each being answered in isolation.
 *
 * A target makes his mind up once: as soon as the first of his offers reaches
 * its decision date he weighs everything on the table together, signs for the
 * best of them, and turns the rest down. Answering them one at a time would
 * have him accept a mediocre bid on Tuesday and a better one on Thursday.
 *
 * Returns a new offer collection; nothing is mutated.
 */
export function resolveDueOffers(
  world: WorldState,
  now: GameDate,
  rng: Rng,
): WorldState['negotiationOffers'] {
  const resolved: WorldState['negotiationOffers'] = { ...world.negotiationOffers };

  // Group the live offers by who they are for, in a fixed order: two clubs
  // chasing one player have to be judged against each other.
  const groups = new Map<string, NegotiationOffer[]>();
  for (const offer of offersById(world)) {
    if (offer.status !== 'pending') {
      continue;
    }
    const key = subjectKey(offer.subject);
    const group = groups.get(key);
    if (group) {
      group.push(offer);
    } else {
      groups.set(key, [offer]);
    }
  }

  for (const group of [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, g]) => g)) {
    const subject = (group[0] as NegotiationOffer).subject;

    // An offer whose deadline ran out before the target got to it is gone,
    // whatever else is happening around him.
    const live = group.filter((offer) => {
      if (hasLapsed(offer, now)) {
        resolved[offer.id] = lapse(offer);
        return false;
      }
      return true;
    });

    // Already spoken for. Anything still chasing him is answered as soon as it
    // comes due, rather than sitting pending against an agreement that happened.
    const agreed = agreedOfferFor(world, subject);
    if (agreed) {
      for (const offer of live) {
        if (isAnswerable(offer, now)) {
          resolved[offer.id] = reject(offer, now, lostOutReason(world, agreed));
        }
      }
      continue;
    }

    const decided = live.filter((offer) => isAnswerable(offer, now));
    if (decided.length === 0) {
      continue;
    }

    const isStaff = subject.subjectType === 'staff';
    // Weighed against every live offer, not just the ones he has got round to,
    // so a better bid that lands first does not lose to a worse one that comes
    // due first. But an offer he cannot answer inside its own deadline is not
    // on the table at all, however good the money - a club that demands an
    // answer faster than he gives one has already lost him, and it must not
    // win here just because a rival's decision date happened to arrive first.
    const acceptable = live.filter(
      (offer) => decidesInTime(offer) && (isStaff || meetsDemand(world, offer)),
    );

    if (acceptable.length === 0) {
      for (const offer of decided) {
        resolved[offer.id] = reject(offer, now, lowballReason(world, offer));
      }
      continue;
    }

    // Jitter in a fixed order, so the same seed always picks the same winner.
    let winner = acceptable[0] as NegotiationOffer;
    let best = -Infinity;
    for (const offer of acceptable) {
      const jitter = 1 + MARKET.offerScore.jitter * (rng() * 2 - 1);
      const score = scoreOffer(world, offer) * jitter;
      if (score > best) {
        best = score;
        winner = offer;
      }
    }

    resolved[winner.id] = accept(winner, now);
    for (const offer of live) {
      if (offer.id !== winner.id) {
        resolved[offer.id] = reject(offer, now, lostOutReason(world, winner));
      }
    }
  }

  return resolved;
}

/** Lapses a pending offer whose deadline has passed unanswered. */
export function expireOffer(offer: NegotiationOffer, now: GameDate): NegotiationOffer {
  if (offer.status !== 'pending' || !isOnOrAfter(now, offer.responseDueDate)) {
    return offer;
  }
  return lapse(offer);
}

/** Pulls an offer off the table before it has been answered. */
export function withdrawOffer(offer: NegotiationOffer): NegotiationOffer {
  if (offer.status !== 'pending') {
    throw new NegotiationError('Only a pending offer can be withdrawn');
  }
  return { ...termsOf(offer), status: 'withdrawn' };
}

/**
 * Turns an accepted offer into the contract it promised. Separate from
 * `resolveOffer` because signing takes effect on the agreed start date, which
 * may be months after the answer came back.
 */
export function contractFromOffer(contractId: Contract['id'], offer: NegotiationOffer): Contract {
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
