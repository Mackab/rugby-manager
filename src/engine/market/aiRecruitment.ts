// AI clubs recruiting for themselves.
//
// Without this the manager is the only club in the league that signs anybody,
// and every out-of-contract player waits patiently to be picked up. The brief
// is explicit that rival clubs compete for the same players (design brief v2),
// and since there are no transfer fees the competition is entirely about who
// offers the better package before the target makes his mind up.
//
// Pure: takes a world and a seeded Rng, returns the offers that would be made.
// Nothing is applied - the day loop merges them and calls `resolveDueOffers`.
import { MARKET, POSITION_ATTRIBUTE_WEIGHTS } from '../config';
import { calculateOverall } from '../people/overall';
import { randomChance, randomInt, type Rng } from '../rng';
import { isOnOrAfter } from '../season/calendar';
import type {
  Club,
  ClubId,
  GameDate,
  NegotiationOffer,
  NegotiationOfferId,
  Player,
  Position,
  WorldState,
} from '../types';
import {
  indexContractsByPlayer,
  isExpiring,
  wageHeadroom,
  type ContractIndex,
} from './contracts';
import { agreedOfferFor, makeOffer } from './negotiation';
import { askingWageFrom } from './willingness';

const ALL_POSITIONS = Object.keys(POSITION_ATTRIBUTE_WEIGHTS) as Position[];

export interface AiRecruitmentOptions {
  /** The club the human manages. It recruits by hand, so the AI leaves it alone. */
  excludeClubId?: ClubId;
}

/** Clubs in a fixed order, so the same seed always plays out the same way. */
function clubsById(world: WorldState): Club[] {
  return Object.values(world.clubs)
    .filter((club): club is Club => club !== undefined)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Positions where a club has fewer players tied down for next season than it
 * wants. A player in the last months of his deal is not cover: he may well be
 * gone, which is precisely when a club goes looking.
 */
function thinPositions(
  world: WorldState,
  club: Club,
  now: GameDate,
  contracts: ContractIndex,
): Position[] {
  const secure = new Map<Position, number>();
  for (const playerId of club.squadPlayerIds) {
    const player = world.players[playerId];
    if (!player) {
      continue;
    }
    const contract = contracts.get(player.id);
    if (contract && !isExpiring(contract, now, world.seasons)) {
      secure.set(player.position, (secure.get(player.position) ?? 0) + 1);
    }
  }

  return ALL_POSITIONS.filter(
    (position) => (secure.get(position) ?? 0) < MARKET.ai.targetDepthByPosition,
  );
}

/** Whether this club could approach this player today. */
function isApproachable(
  world: WorldState,
  player: Player,
  club: Club,
  now: GameDate,
  contracts: ContractIndex,
): boolean {
  if (player.clubId === club.id) {
    return false;
  }
  if (agreedOfferFor(world, { subjectType: 'player', playerId: player.id })) {
    return false;
  }
  // A club waits for an answer rather than shouting over its own offer. Rival
  // clubs are another matter - competing for him is the whole point.
  const chasingHim = Object.values(world.negotiationOffers).some(
    (offer) =>
      offer !== undefined &&
      offer.status === 'pending' &&
      offer.clubId === club.id &&
      offer.subject.subjectType === 'player' &&
      offer.subject.playerId === player.id,
  );
  if (chasingHim) {
    return false;
  }

  const contract = contracts.get(player.id);
  return contract === undefined || isExpiring(contract, now, world.seasons);
}

/**
 * When a new deal could begin: the day the old one runs out, or today if it
 * already has. Never backdated - a deal that lapsed in the autumn does not
 * mean the club is signing him retrospectively.
 */
function earliestStart(
  player: Player,
  now: GameDate,
  contracts: ContractIndex,
): GameDate {
  const contract = contracts.get(player.id);
  if (!contract || isOnOrAfter(now, contract.endDate)) {
    return now;
  }
  return contract.endDate;
}

/**
 * The offers AI clubs would open today.
 *
 * Each club gets one roll: most days it does nothing, so a market that would
 * otherwise resolve itself on the first afternoon instead plays out over weeks,
 * leaving the manager time to be outbid.
 */
export function proposeAiOffers(
  world: WorldState,
  now: GameDate,
  rng: Rng,
  options: AiRecruitmentOptions = {},
): NegotiationOffer[] {
  const proposed: NegotiationOffer[] = [];
  // Offers made earlier in this call have to count against the budget and the
  // duplicate check straight away, so the world is threaded through as it goes.
  let working = world;
  // Contracts do not change within a single call - only offers do - so the
  // index is built once and reused by every club.
  const contracts = indexContractsByPlayer(world);

  for (const club of clubsById(world)) {
    if (club.id === options.excludeClubId) {
      continue;
    }
    if (!randomChance(rng, MARKET.ai.offerChancePerDay)) {
      continue;
    }

    const wanted = new Set(thinPositions(working, club, now, contracts));
    if (wanted.size === 0) {
      continue;
    }

    const targets = Object.values(working.players)
      .filter((player): player is Player => player !== undefined)
      .filter((player) => wanted.has(player.position))
      .filter((player) => isApproachable(working, player, club, now, contracts))
      .sort((a, b) => {
        const gap = calculateOverall(b) - calculateOverall(a);
        return gap !== 0 ? gap : a.id < b.id ? -1 : 1;
      });

    // Hoisted: headroom is a fold over every contract and live offer of the
    // club, and it cannot change while we are only *rejecting* candidates. Left
    // inside the loop it re-scanned fifteen hundred contracts per name on the
    // shortlist. Recomputed below whenever an offer actually commits money.
    let headroom = wageHeadroom(club, working);
    let opened = 0;

    for (const player of targets) {
      if (opened >= MARKET.ai.maxOffersPerClubPerDay) {
        break;
      }

      const markupRange = MARKET.ai.maxWageMarkup - MARKET.ai.minWageMarkup;
      const markup = MARKET.ai.minWageMarkup + rng() * markupRange;
      const wagePerWeek = Math.round(askingWageFrom(working, player, club, now, contracts) * markup);
      if (wagePerWeek > headroom) {
        // Out of its price range. Keep looking rather than giving up on the
        // whole list: the list runs best-first by rating, but the asking wage
        // does not follow it - willingness to move and the no-pay-cut floor
        // mean a lesser player can easily cost more than the man above him.
        continue;
      }

      const offer = makeOffer(
        `offer-${club.id}-${player.id}-s${now.season}d${now.day}` as NegotiationOfferId,
        club,
        { subjectType: 'player', playerId: player.id },
        {
          wagePerWeek,
          lengthSeasons: randomInt(rng, MARKET.ai.minLengthSeasons, MARKET.ai.maxLengthSeasons),
          startDate: earliestStart(player, now, contracts),
          responseDeadlineDays: randomInt(
            rng,
            MARKET.ai.minDeadlineDays,
            MARKET.ai.maxDeadlineDays,
          ),
        },
        working,
        now,
      );

      proposed.push(offer);
      working = {
        ...working,
        negotiationOffers: { ...working.negotiationOffers, [offer.id]: offer },
      };
      headroom = wageHeadroom(club, working);
      opened += 1;
    }
  }

  return proposed;
}

/**
 * Everything an AI club would do on a given day, folded into the world: open
 * negotiations, and nothing else. Kept separate from resolution and signing so
 * the day loop can order the three itself.
 */
export function applyAiRecruitment(
  world: WorldState,
  now: GameDate,
  rng: Rng,
  options: AiRecruitmentOptions = {},
): WorldState {
  const offers = proposeAiOffers(world, now, rng, options);
  if (offers.length === 0) {
    return world;
  }

  const negotiationOffers = { ...world.negotiationOffers };
  for (const offer of offers) {
    negotiationOffers[offer.id] = offer;
  }
  return { ...world, negotiationOffers };
}
