// Why the clock stops.
//
// The game runs day by day on a single button and runs silently until it hits
// one of the conditions in the brief's core loop. Everything else passes
// without stopping - the list is the rhythm of the game, so this module is
// deliberately a closed set rather than a general event bus.
//
// Every halt is found by DIFFING the world either side of a day. The
// alternative - a `notified` flag on each contract, offer and injury - is a
// second truth that has to be cleared correctly on every path that could raise
// it again, and gets out of step the first time one doesn't. A diff cannot:
// it only ever reports what actually changed.

import { isExpiring } from '../market/contracts';
import type {
  ClubId,
  Contract,
  Fixture,
  GameDate,
  Halt,
  NegotiationOffer,
  Player,
  Season,
  WorldState,
} from '../types';
import { isInternationalWindow } from './calendar';

/** Halts are emitted in this order, so the UI presents a day consistently. */
const HALT_ORDER: readonly Halt['type'][] = [
  'own-match-day',
  'player-injured',
  'offer-answered',
  'contract-expiring',
  'scout-report',
  'international-window',
  'season-end',
];

function sortHalts(halts: Halt[]): Halt[] {
  return [...halts].sort((a, b) => HALT_ORDER.indexOf(a.type) - HALT_ORDER.indexOf(b.type));
}

/** Identity of a halt, for deduplication. Every field on every variant is a primitive. */
function haltKey(halt: Halt): string {
  return JSON.stringify(Object.entries(halt).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * Combines halts raised at different points of the same day, keeping one of
 * each and the presentation order.
 *
 * `playMatchDay` needs this because it recomputes halts by diffing the world
 * either side of a match, and a day's other news is not in that diff: the
 * market ran during `advanceDay`, so an offer answered this morning is already
 * settled in `before` and can never re-fire. Replacing the day's halts with the
 * match's own therefore drops `offer-answered`, `contract-expiring` and
 * `international-window` for anyone whose club happened to be playing - the one
 * day a manager is guaranteed to be looking at the screen.
 */
export function mergeHalts(...lists: readonly (readonly Halt[])[]): Halt[] {
  const seen = new Set<string>();
  const merged: Halt[] = [];

  for (const halt of lists.flat()) {
    const key = haltKey(halt);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push(halt);
  }

  return sortHalts(merged);
}

/** Squad members of a club, as a set for membership tests. */
function squadOf(world: WorldState, clubId: ClubId): ReadonlySet<string> {
  return new Set(world.clubs[clubId]?.squadPlayerIds ?? []);
}

/**
 * A player of yours picking up an injury today.
 *
 * Compares the lay-off before and after, so a man who breaks down again while
 * already injured raises a halt when his return date moves out - which is the
 * news, even though he was unavailable either way.
 */
function injuryHalts(before: WorldState, after: WorldState, managedClubId: ClubId): Halt[] {
  const squad = squadOf(after, managedClubId);
  const halts: Halt[] = [];

  for (const playerId of [...squad].sort()) {
    const now: Player | undefined = after.players[playerId as Player['id']];
    const then: Player | undefined = before.players[playerId as Player['id']];
    if (!now?.injury) {
      continue;
    }
    const wasOut = then?.injury?.daysRemaining ?? 0;
    if (now.injury.daysRemaining <= wasOut) {
      continue;
    }
    halts.push({
      type: 'player-injured',
      playerId: now.id,
      daysRemaining: now.injury.daysRemaining,
      severity: now.injury.severity,
    });
  }

  return halts;
}

/**
 * An offer of yours being answered, or one of your players answering a rival.
 *
 * Both directions matter to the manager: an answer to your own approach is the
 * obvious one, but losing a first-choice player on a pre-contract is news you
 * would rather not find out about a month later.
 */
function offerHalts(before: WorldState, after: WorldState, managedClubId: ClubId): Halt[] {
  const squad = squadOf(before, managedClubId);
  const halts: Halt[] = [];

  for (const offerId of Object.keys(after.negotiationOffers).sort()) {
    const now: NegotiationOffer | undefined = after.negotiationOffers[offerId as NegotiationOffer['id']];
    const then: NegotiationOffer | undefined = before.negotiationOffers[offerId as NegotiationOffer['id']];
    if (!now || now.status === then?.status) {
      continue;
    }
    if (now.status !== 'accepted' && now.status !== 'rejected' && now.status !== 'expired') {
      continue;
    }

    const isMine = now.clubId === managedClubId;
    const isMyPlayer = now.subject.subjectType === 'player' && squad.has(now.subject.playerId);
    // A rival's offer being rejected or lapsing is not news; only losing the
    // player is. Your own offers report either way.
    if (!isMine && !(isMyPlayer && now.status === 'accepted')) {
      continue;
    }

    halts.push({ type: 'offer-answered', offerId: now.id, outcome: now.status });
  }

  return halts;
}

/**
 * A contract of yours crossing into its final months.
 *
 * "Final months" is `MARKET.approachWindowDays`, the same rule the market uses
 * to decide who may be approached - so the day you are warned is the day rivals
 * can start talking to him, rather than a separate number that could drift away
 * from it.
 */
function expiringContractHalts(
  world: WorldState,
  yesterday: GameDate,
  today: GameDate,
  managedClubId: ClubId,
): Halt[] {
  const halts: Halt[] = [];

  for (const contractId of Object.keys(world.contracts).sort()) {
    const contract: Contract | undefined = world.contracts[contractId as Contract['id']];
    if (!contract || contract.clubId !== managedClubId) {
      continue;
    }
    if (
      !isExpiring(contract, yesterday, world.seasons) &&
      isExpiring(contract, today, world.seasons)
    ) {
      halts.push({ type: 'contract-expiring', contractId: contract.id });
    }
  }

  return halts;
}

/** The window a game day falls inside, if any. */
function windowOn(season: Season, date: GameDate): string | undefined {
  if (date.season !== season.seasonNumber) {
    return undefined;
  }
  return season.internationalWindows.find(
    (window) => date.day >= window.startDay && date.day <= window.endDay,
  )?.name;
}

/**
 * An international window opening or closing.
 *
 * Both edges are halts because both change what the manager can field: one day
 * he loses his internationals, and one day he gets them back.
 */
function windowHalts(season: Season, yesterday: GameDate, today: GameDate): Halt[] {
  const was = windowOn(season, yesterday);
  const now = windowOn(season, today);

  if (was === now) {
    return [];
  }
  const halts: Halt[] = [];
  if (was !== undefined) {
    halts.push({ type: 'international-window', window: was, edge: 'end' });
  }
  if (now !== undefined) {
    halts.push({ type: 'international-window', window: now, edge: 'start' });
  }
  return halts;
}

export interface DetectHaltsInput {
  before: WorldState;
  after: WorldState;
  season: Season;
  yesterday: GameDate;
  today: GameDate;
  managedClubId: ClubId;
  /** The managed club's fixture today, if it has one and it is unplayed. */
  ownFixture?: Fixture;
  /** Whether today is the last day of the season. */
  seasonEnded: boolean;
}

/** Everything worth stopping the clock for on a given day. */
export function detectHalts(input: DetectHaltsInput): Halt[] {
  const halts: Halt[] = [];

  if (input.ownFixture) {
    halts.push({ type: 'own-match-day', fixtureId: input.ownFixture.id });
  }

  halts.push(...injuryHalts(input.before, input.after, input.managedClubId));
  halts.push(...offerHalts(input.before, input.after, input.managedClubId));
  halts.push(
    ...expiringContractHalts(input.after, input.yesterday, input.today, input.managedClubId),
  );
  halts.push(...windowHalts(input.season, input.yesterday, input.today));

  if (input.seasonEnded) {
    halts.push({ type: 'season-end', seasonId: input.season.id });
  }

  return sortHalts(halts);
}

/**
 * Whether a player is unavailable to his club today.
 *
 * Two unrelated reasons, deliberately in one place so no caller checks the
 * treatment room and forgets the international window. `isInternationalWindow`
 * is the same function the calendar exposes; this adds the eligibility test and
 * the injury test around it.
 */
export function unavailablePlayerIds(
  world: WorldState,
  season: Season,
  date: GameDate,
): Player['id'][] {
  const inWindow = isInternationalWindow(season, date);

  return Object.values(world.players)
    .filter((player): player is Player => player !== undefined)
    .filter(
      (player) =>
        player.injury !== null || (inWindow && player.internationalEligibility !== null),
    )
    .map((player) => player.id)
    .sort();
}
