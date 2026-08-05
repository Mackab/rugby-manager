// Turning agreed terms into a signing.
//
// A pre-contract is agreed months before it takes effect (design brief v2), so
// accepting an offer and actually joining are two separate events. This is the
// second one: on the day an accepted offer starts, it becomes a contract and
// the player changes club.
//
// The contract and the squad move happen together on purpose.
// `assertWorldIntegrity` requires a contract's club to be the club its subject
// belongs to, so doing one without the other would produce a world that fails
// its own checks - which is exactly the disagreement the check exists to catch.
import { isOnOrAfter } from '../season/calendar';
import type {
  Club,
  Contract,
  ContractId,
  ContractSubject,
  GameDate,
  NegotiationOffer,
  NegotiationOfferId,
  Player,
  Staff,
  WorldState,
} from '../types';
import { subjectKey } from './contracts';
import { contractFromOffer } from './negotiation';

export class SigningError extends Error {}

/** An offer the target has said yes to, but which has not taken effect yet. */
type AcceptedOffer = Extract<NegotiationOffer, { status: 'accepted' }>;

/** The contract a subject holds in a work-in-progress contract map. */
function contractFor(
  contracts: Record<ContractId, Contract | undefined>,
  subject: ContractSubject,
): Contract | undefined {
  const key = subjectKey(subject);
  for (const contract of Object.values(contracts)) {
    if (contract && subjectKey(contract.subject) === key) {
      return contract;
    }
  }
  return undefined;
}

function withoutId<T extends string>(ids: readonly T[], id: T): T[] {
  return ids.filter((existing) => existing !== id);
}

function withId<T extends string>(ids: readonly T[], id: T): T[] {
  return ids.includes(id) ? [...ids] : [...ids, id];
}

/**
 * Applies every accepted offer whose start date has arrived.
 *
 * Idempotent: a signed offer is a terminal status, so running this twice on
 * the same day changes nothing the second time. Returns a new `WorldState` -
 * nothing here mutates (code style guide §4).
 */
export function applyDueSignings(world: WorldState, now: GameDate): WorldState {
  const due = Object.values(world.negotiationOffers)
    .filter((offer): offer is AcceptedOffer => offer?.status === 'accepted')
    .filter((offer) => isOnOrAfter(now, offer.startDate))
    // A fixed order, so two signings landing on the same day always resolve
    // into the same squad lists.
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  if (due.length === 0) {
    return world;
  }

  const contracts: Record<ContractId, Contract | undefined> = { ...world.contracts };
  const offers: Record<NegotiationOfferId, NegotiationOffer | undefined> = {
    ...world.negotiationOffers,
  };
  const clubs: Record<string, Club | undefined> = { ...world.clubs };
  const players: Record<string, Player | undefined> = { ...world.players };
  const staff: Record<string, Staff | undefined> = { ...world.staff };

  for (const offer of due) {
    const newClub = clubs[offer.clubId];
    if (!newClub) {
      throw new SigningError(`Offer ${offer.id} references unknown club ${offer.clubId}`);
    }

    // The deal this one replaces has necessarily run out - an offer cannot
    // start before the contract it succeeds ends - so it goes.
    const previous = contractFor(contracts, offer.subject);
    if (previous) {
      delete contracts[previous.id];
    }

    const contractId = `contract-${offer.id}` as ContractId;
    if (contracts[contractId]) {
      throw new SigningError(`Contract ${contractId} already exists`);
    }
    contracts[contractId] = contractFromOffer(contractId, offer);

    if (offer.subject.subjectType === 'player') {
      const player = players[offer.subject.playerId];
      if (!player) {
        throw new SigningError(`Offer ${offer.id} references unknown player`);
      }
      if (player.clubId !== null && player.clubId !== newClub.id) {
        const oldClub = clubs[player.clubId];
        if (oldClub) {
          clubs[oldClub.id] = {
            ...oldClub,
            squadPlayerIds: withoutId(oldClub.squadPlayerIds, player.id),
          };
        }
      }
      const target = clubs[newClub.id] as Club;
      clubs[newClub.id] = { ...target, squadPlayerIds: withId(target.squadPlayerIds, player.id) };
      players[player.id] = { ...player, clubId: newClub.id };
    } else {
      const member = staff[offer.subject.staffId];
      if (!member) {
        throw new SigningError(`Offer ${offer.id} references unknown staff member`);
      }
      if (member.clubId !== null && member.clubId !== newClub.id) {
        const oldClub = clubs[member.clubId];
        if (oldClub) {
          clubs[oldClub.id] = { ...oldClub, staffIds: withoutId(oldClub.staffIds, member.id) };
        }
      }
      const target = clubs[newClub.id] as Club;
      clubs[newClub.id] = { ...target, staffIds: withId(target.staffIds, member.id) };
      staff[member.id] = { ...member, clubId: newClub.id };
    }

    offers[offer.id] = { ...offer, status: 'signed', signedDate: now };
  }

  return {
    ...world,
    clubs: clubs as WorldState['clubs'],
    players: players as WorldState['players'],
    staff: staff as WorldState['staff'],
    contracts: contracts as WorldState['contracts'],
    negotiationOffers: offers as WorldState['negotiationOffers'],
  };
}
