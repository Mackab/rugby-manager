// How a selling club answers an offer.
//
// Models the fact that a club's asking price is not simply what a player is
// worth. A first-choice starter costs more than his market value because
// selling him leaves a hole; a player with three others covering his position
// costs less. A club with a thin squad at that position digs in hardest.
//
// Offers resolve into the `TransferOffer` discriminated union already in the
// domain model, so a negotiation is a chain of offers rather than mutable
// state hanging off a player.
import { MARKET } from '../config';
import { selectMatchdaySquad } from '../match';
import type { Club, GameDate, Player, TransferOffer, WorldState } from '../types';
import { findContractForPlayer } from './contracts';
import { estimateMarketValue } from './valuation';

/** How many players at the club can cover the target's primary position. */
export function coverAtPosition(club: Club, player: Player, world: WorldState): number {
  const primary = player.positions[0];
  if (!primary) {
    return 0;
  }

  let cover = 0;
  for (const id of club.squadPlayerIds) {
    const other = world.players[id];
    if (!other || other.id === player.id) {
      continue;
    }
    if (other.positions.includes(primary)) {
      cover++;
    }
  }
  return cover;
}

/** Whether the player would start in the club's strongest available XV. */
export function isFirstChoice(club: Club, player: Player, world: WorldState): boolean {
  const { starters } = selectMatchdaySquad(club, world);
  return starters.some((selected) => selected.player.id === player.id);
}

/**
 * What the selling club wants for the player: market value marked up by how
 * badly it would rather keep him.
 */
export function askingPrice(
  club: Club,
  player: Player,
  world: WorldState,
  now: GameDate,
): number {
  const contract = findContractForPlayer(world, player.id);
  const value = estimateMarketValue(player, now, contract);

  let markup = 1;
  if (isFirstChoice(club, player, world)) {
    markup += MARKET.starterMarkup;
  }
  if (coverAtPosition(club, player, world) === 0) {
    markup += MARKET.noCoverMarkup;
  }

  return Math.round(value * markup);
}

export interface OfferDecision {
  offer: TransferOffer;
  askingPrice: number;
}

/**
 * Answers an offer on behalf of the selling club. Pure: returns the offer in
 * its new state rather than mutating anything.
 *
 * A pending offer resolves to accepted, countered, or rejected. Anything
 * already resolved is returned untouched - a settled negotiation does not
 * reopen itself.
 */
export function evaluateOffer(
  offer: TransferOffer,
  world: WorldState,
  now: GameDate,
): OfferDecision {
  const player = world.players[offer.playerId];
  const sellingClub = world.clubs[offer.fromClubId];
  const buyingClub = world.clubs[offer.toClubId];

  if (!player) {
    throw new Error(`Offer ${offer.id} references unknown player ${offer.playerId}`);
  }
  if (!sellingClub) {
    throw new Error(`Offer ${offer.id} references unknown selling club ${offer.fromClubId}`);
  }
  if (!buyingClub) {
    throw new Error(`Offer ${offer.id} references unknown buying club ${offer.toClubId}`);
  }
  if (offer.fromClubId === offer.toClubId) {
    throw new Error(`Offer ${offer.id} has the same club buying and selling`);
  }

  const price = askingPrice(sellingClub, player, world, now);

  if (offer.status !== 'pending') {
    return { offer, askingPrice: price };
  }

  // A club cannot spend money it does not have, however good the player is.
  if (offer.fee > buyingClub.budget.transfer) {
    return {
      offer: {
        id: offer.id,
        playerId: offer.playerId,
        fromClubId: offer.fromClubId,
        toClubId: offer.toClubId,
        fee: offer.fee,
        status: 'rejected',
        reason: `${buyingClub.name} cannot afford this fee.`,
      },
      askingPrice: price,
    };
  }

  if (offer.fee >= price) {
    return {
      offer: {
        id: offer.id,
        playerId: offer.playerId,
        fromClubId: offer.fromClubId,
        toClubId: offer.toClubId,
        fee: offer.fee,
        status: 'accepted',
        agreedDate: now,
      },
      askingPrice: price,
    };
  }

  if (offer.fee >= price * MARKET.counterThreshold) {
    return {
      offer: {
        id: offer.id,
        playerId: offer.playerId,
        fromClubId: offer.fromClubId,
        toClubId: offer.toClubId,
        fee: offer.fee,
        status: 'countered',
        counterFee: price,
      },
      askingPrice: price,
    };
  }

  return {
    offer: {
      id: offer.id,
      playerId: offer.playerId,
      fromClubId: offer.fromClubId,
      toClubId: offer.toClubId,
      fee: offer.fee,
      status: 'rejected',
      reason: `${sellingClub.name} want at least ${price.toLocaleString('en-IE')} for ${player.lastName}.`,
    },
    askingPrice: price,
  };
}
