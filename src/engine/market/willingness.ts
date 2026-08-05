// How willing a player is to move, and what it costs to make him.
//
// `valuation.ts` answers what a player is worth in the abstract - a curve off
// his derived overall rating, plus the standing of whoever is paying. This
// module answers the narrower question the recruitment loop actually asks:
// what would *this* player want from *this* club, given the deal he is already
// on (design brief v2 - "the player's existing contract affects willingness to
// move").
//
// With no transfer fees, this is the only friction in the market. Without it
// every out-of-contract player is equally gettable for the same money, and
// squad building stops being a set of trade-offs.
import { MARKET } from '../config';
import { calculateOverall } from '../people/overall';
import { NOMINAL_SEASON_DAYS } from '../season/calendar';
import type { Club, GameDate, Player, WorldState } from '../types';
import { daysUntilExpiry, findContractForPlayer, type ContractIndex } from './contracts';
import { renewalAskingWage, wageForClub } from './valuation';

/**
 * Where a player sits in his club's pecking order at his own position, as a
 * share from 1 (first choice) down to 0 (last of several).
 *
 * Deliberately computed here from overall ratings rather than borrowed from
 * `/engine/match` selection: this is a question about a squad on a given day,
 * not about a matchday 23, and the market has no business depending on how a
 * teamsheet gets picked.
 */
function firstChoiceShare(world: WorldState, player: Player): number {
  if (player.clubId === null) {
    return 0;
  }
  const club = world.clubs[player.clubId];
  if (!club) {
    return 0;
  }

  const rivals = club.squadPlayerIds
    .map((id) => world.players[id])
    .filter(
      (squadMember): squadMember is Player =>
        squadMember !== undefined && squadMember.position === player.position,
    )
    .sort((a, b) => calculateOverall(b) - calculateOverall(a));

  if (rivals.length <= 1) {
    return 1;
  }
  const rank = rivals.findIndex((rival) => rival.id === player.id);
  if (rank < 0) {
    return 0;
  }
  return 1 - rank / (rivals.length - 1);
}

/**
 * The multiplier a suitor has to pay over this player's usual asking wage.
 *
 * 1 means he is as easy to sign as anyone; above 1 means he takes prising
 * away; below 1 means the move sells itself. The incumbent club always gets 1 -
 * re-signing is priced by `renewalAskingWage` instead, and applying both would
 * charge twice for the same idea.
 */
export function moveReluctance(
  world: WorldState,
  player: Player,
  suitor: Club,
  now: GameDate,
  contracts?: ContractIndex,
): number {
  const contract = contracts ? contracts.get(player.id) : findContractForPlayer(world, player.id);
  if (!contract || contract.clubId === suitor.id) {
    return 1;
  }

  // Time left to run. Committing to a pre-contract years out means turning
  // down whatever else appears in the meantime, so it costs more the earlier
  // a club comes calling.
  const daysLeft = Math.max(0, daysUntilExpiry(contract, now, world.seasons));
  const seasonsLeft = daysLeft / NOMINAL_SEASON_DAYS;
  const timeFactor = 1 + MARKET.reluctance.perSeasonRemaining * seasonsLeft;

  // Standing. Dropping down the pyramid has to be paid for; stepping up
  // discounts, but never to nothing - a glamour move is still a job.
  const currentClub = world.clubs[contract.clubId];
  const standingGap = currentClub ? (currentClub.reputation - suitor.reputation) / 99 : 0;
  const standingFactor = Math.max(
    MARKET.reluctance.minStandingDiscount,
    1 + MARKET.reluctance.perStandingGap * standingGap,
  );

  // Squad status. A man who starts every week needs more persuading than the
  // fourth-choice player behind him.
  const statusFactor = 1 + MARKET.reluctance.firstChoicePremium * firstChoiceShare(world, player);

  return timeFactor * standingFactor * statusFactor;
}

/**
 * The weekly wage this player would sign for at this club - the number an
 * offer has to beat.
 *
 * Floored at what he already earns, because nobody takes a pay cut to move
 * clubs. Re-signing where he is routes through the renewal uplift instead.
 */
export function askingWageFrom(
  world: WorldState,
  player: Player,
  suitor: Club,
  now: GameDate,
  contracts?: ContractIndex,
): number {
  const contract = contracts ? contracts.get(player.id) : findContractForPlayer(world, player.id);
  const incumbent = contract !== undefined && contract.clubId === suitor.id;

  const base = incumbent
    ? renewalAskingWage(player, suitor)
    : wageForClub(player, suitor) * moveReluctance(world, player, suitor, now, contracts);

  const floor = contract ? contract.wagePerWeek : 0;
  return Math.round(Math.max(base, floor));
}
