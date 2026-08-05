// Building a group stage's fixture list.
//
// Models how a league season is actually laid out: every club plays every other
// home and away, one match per club per round, spread over a fixed set of round
// weekends. The circle method is the standard construction - fix one club and
// rotate the rest around it - and it guarantees the two properties that matter:
// nobody plays twice in a round, and nobody sits out a round unless the group
// has an odd number of clubs.
//
// The round weekends themselves are authored on the competition, because the
// calendar mirrors the real fixture list (design brief v2). This module decides
// who plays whom within a round, not when the round happens.

import type {
  ClubId,
  Competition,
  Fixture,
  Season,
  WorldState,
} from '../types';
import type { Rng } from '../rng';
import { realDateToGameDate } from './calendar';
import { competitionMembers, groupNames } from './standings';

export class SchedulingError extends Error {}

interface Pairing {
  home: ClubId;
  away: ClubId;
}

/**
 * Fisher-Yates through the seeded RNG. Shuffling before the rotation is what
 * stops the same club drawing the same opening fixture every season - the
 * circle method is entirely deterministic given an ordering.
 */
function shuffled(clubIds: readonly ClubId[], rng: Rng): ClubId[] {
  const items = [...clubIds];
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = items[i];
    const b = items[j];
    if (a === undefined || b === undefined) {
      continue;
    }
    items[i] = b;
    items[j] = a;
  }
  return items;
}

/**
 * A single round robin: every club plays every other once, in `n - 1` rounds
 * (or `n` rounds with a bye each, if the group is odd).
 *
 * Home and away alternate by round parity within a round rather than being
 * fixed, which keeps each club's home matches spread through the phase instead
 * of clustered at one end.
 */
function singleRoundRobin(clubIds: readonly ClubId[]): Pairing[][] {
  const clubs: (ClubId | null)[] = [...clubIds];
  // An odd group gets a phantom club; whoever draws it has a bye that round.
  if (clubs.length % 2 === 1) {
    clubs.push(null);
  }

  const count = clubs.length;
  const rounds: Pairing[][] = [];
  // The first club stays put and the rest rotate around it.
  const rotating = clubs.slice(1);

  for (let round = 0; round < count - 1; round++) {
    const pairings: Pairing[] = [];
    const ordered = [clubs[0], ...rotating];

    for (let i = 0; i < count / 2; i++) {
      const first = ordered[i];
      const second = ordered[count - 1 - i];
      if (first === undefined || second === undefined || first === null || second === null) {
        continue; // the bye
      }
      // Alternate which side hosts, so a club's home matches are spread out.
      const homeFirst = (round + i) % 2 === 0;
      pairings.push(
        homeFirst ? { home: first, away: second } : { home: second, away: first },
      );
    }

    rounds.push(pairings);
    // Rotate: last element moves to the front of the rotating block.
    const last = rotating.pop();
    if (last !== undefined) {
      rotating.unshift(last);
    }
  }

  return rounds;
}

/**
 * `rounds` rounds of fixtures for a group.
 *
 * A group of `n` produces `n - 1` rounds per full circuit, so a competition
 * asking for more than that repeats the circuit with the fixtures reversed -
 * which is exactly what a home-and-away league is. Asking for fewer takes the
 * first `rounds` of the circuit, which is how a four-round pool of six works.
 */
export function generateRoundRobin(
  clubIds: readonly ClubId[],
  rounds: number,
  rng: Rng,
): Pairing[][] {
  if (clubIds.length < 2) {
    throw new SchedulingError('A group needs at least two clubs to schedule');
  }

  const order = shuffled(clubIds, rng);
  const circuit = singleRoundRobin(order);
  const schedule: Pairing[][] = [];

  for (let round = 0; round < rounds; round++) {
    const circuitRound = circuit[round % circuit.length];
    if (!circuitRound) {
      throw new SchedulingError('Round robin produced no rounds');
    }
    // Every second circuit reverses the fixtures, so a repeat is the return leg
    // rather than the same match again.
    const reverse = Math.floor(round / circuit.length) % 2 === 1;
    schedule.push(
      circuitRound.map((pairing) =>
        reverse ? { home: pairing.away, away: pairing.home } : { ...pairing },
      ),
    );
  }

  return schedule;
}

/**
 * Every group-stage fixture of a competition, placed on its authored round
 * dates.
 *
 * Returns fixtures rather than a world: this runs from a script that writes
 * `fixtures.json`, so the shipped calendar stays inspectable, diffable JSON and
 * a real published fixture list can replace it without touching code.
 */
export function scheduleGroupStage(
  competition: Competition,
  world: WorldState,
  season: Season,
  rng: Rng,
): Fixture[] {
  const stage = competition.groupStage;
  if (!stage) {
    return [];
  }
  if (stage.roundDates.length !== stage.rounds) {
    throw new SchedulingError(
      `Competition ${competition.id} declares ${stage.rounds} rounds but ${stage.roundDates.length} round dates`,
    );
  }

  const fixtures: Fixture[] = [];

  for (const groupName of groupNames(competition)) {
    const members = competitionMembers(world, competition, groupName);
    const schedule = generateRoundRobin(members, stage.rounds, rng);

    schedule.forEach((pairings, index) => {
      const realDate = stage.roundDates[index];
      if (realDate === undefined) {
        throw new SchedulingError(`Competition ${competition.id} has no date for round ${index + 1}`);
      }
      for (const pairing of pairings) {
        const round = index + 1;
        const id = `${competition.id}-r${round}-${pairing.home}-${pairing.away}`;
        fixtures.push({
          id: id as Fixture['id'],
          competitionId: competition.id,
          round,
          stage: 'group',
          groupName: groupName ?? null,
          realDate,
          date: realDateToGameDate(season, realDate),
          homeClubId: pairing.home,
          awayClubId: pairing.away,
          status: 'scheduled',
          resultId: null,
        });
      }
    });
  }

  return fixtures.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
