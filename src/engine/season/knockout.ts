// Cup knockouts and league playoffs.
//
// Models the back end of a rugby season: a group stage produces a ranking, the
// top clubs enter a bracket seeded 1v8/2v7/3v6/4v5, the higher seed hosts, and
// each round halves until one club is left.
//
// The bracket SPEC is authored on the competition; the fixtures are not, and
// cannot be. A quarter-final's participants are unknown until the pools finish,
// and `Fixture.homeClubId` is not nullable - so the season loop draws each
// round at the point its feeder results are all in. That is also how the real
// thing works: EPCR draws the round of 16 after the pool stage, not in August.

import type {
  ClubId,
  Competition,
  Fixture,
  GameDate,
  KnockoutRound,
  KnockoutStage,
  MatchResult,
  Season,
  WorldState,
} from '../types';
import { realDateToGameDate } from './calendar';
import { computeStandings, finalScore, groupNames, type StandingsRow } from './standings';

export class KnockoutError extends Error {}

/** A club's place in the bracket. Seed 1 is the best qualifier. */
export interface Seed {
  clubId: ClubId;
  seed: number;
}

/**
 * Ranks a competition's qualifiers into seeding order.
 *
 * `overall-rank` is a single table read top down - a domestic league's playoff.
 * `group-position` ranks by finishing position first and competition points
 * second, so every pool winner outranks every runner-up, which is how a pool
 * competition seeds its bracket.
 */
export function seedQualifiers(world: WorldState, competition: Competition): Seed[] {
  const spec = competition.knockoutStage;
  if (!spec) {
    throw new KnockoutError(`Competition ${competition.id} has no knockout stage`);
  }

  const ranked: { row: StandingsRow; position: number }[] = [];

  if (spec.qualifyBy === 'overall-rank') {
    const table = computeStandings(world, competition.id);
    table.forEach((row, index) => ranked.push({ row, position: index }));
  } else {
    for (const groupName of groupNames(competition)) {
      const table = computeStandings(world, competition.id, { groupName });
      table.forEach((row, index) => ranked.push({ row, position: index }));
    }
    // Pool position first, then points: a pool winner outranks every runner-up
    // however many points the runner-up took off a weaker pool.
    ranked.sort((a, b) => {
      if (a.position !== b.position) {
        return a.position - b.position;
      }
      if (a.row.points !== b.row.points) {
        return b.row.points - a.row.points;
      }
      if (a.row.pointsDifference !== b.row.pointsDifference) {
        return b.row.pointsDifference - a.row.pointsDifference;
      }
      // Stable final fallback, for the same reason the tables have one.
      return a.row.clubId < b.row.clubId ? -1 : a.row.clubId > b.row.clubId ? 1 : 0;
    });
  }

  if (ranked.length < spec.qualifiers) {
    throw new KnockoutError(
      `Competition ${competition.id} needs ${spec.qualifiers} qualifiers but only ${ranked.length} clubs have a table place`,
    );
  }

  return ranked
    .slice(0, spec.qualifiers)
    .map((entry, index) => ({ clubId: entry.row.clubId, seed: index + 1 }));
}

/**
 * Pairs seeds into ties: best against worst, working inwards.
 *
 * `standard-bracket` is the only seeding any of the five competitions uses, so
 * it is a literal on the schema rather than an enum with one member's worth of
 * real variation. If a competition ever needs another, that is a new variant
 * here and a compile error at every call site - which is the point.
 */
export function pairSeeds(seeds: readonly Seed[]): { home: Seed; away: Seed }[] {
  if (seeds.length % 2 !== 0) {
    throw new KnockoutError(`Cannot pair an odd number of seeds (${seeds.length})`);
  }
  const ties: { home: Seed; away: Seed }[] = [];
  for (let i = 0; i < seeds.length / 2; i++) {
    const better = seeds[i];
    const worse = seeds[seeds.length - 1 - i];
    if (!better || !worse) {
      throw new KnockoutError('Seed list has holes in it');
    }
    // The higher seed hosts - the reward for finishing above him.
    ties.push({ home: better, away: worse });
  }
  return ties;
}

/**
 * Which club goes through.
 *
 * A knockout tie cannot end level, and the match engine has no extra time -
 * adding one would be a match-engine rewrite rather than a tuning change, and
 * the engine is calibrated. So a draw is resolved the way EPCR resolves one
 * after extra time: most tries, and failing that the higher seed, standing in
 * for the place kicks. Deterministic and documented, rather than a hidden coin
 * flip inside the simulation.
 */
export function resolveTie(
  result: MatchResult,
  homeSeed: number,
  awaySeed: number,
): 'home' | 'away' {
  const full = result.phaseScores[result.phaseScores.length - 1];
  if (!full) {
    throw new KnockoutError(`Match result ${result.id} has no full-time score`);
  }
  if (full.homeScore !== full.awayScore) {
    return full.homeScore > full.awayScore ? 'home' : 'away';
  }
  if (result.home.tries !== result.away.tries) {
    return result.home.tries > result.away.tries ? 'home' : 'away';
  }
  return homeSeed < awaySeed ? 'home' : 'away';
}

/** Every knockout fixture of a competition already in the world, by round. */
function knockoutFixturesByRound(world: WorldState, competition: Competition): Map<number, Fixture[]> {
  const byRound = new Map<number, Fixture[]>();
  for (const fixture of Object.values(world.fixtures)) {
    if (!fixture || fixture.competitionId !== competition.id || fixture.stage !== 'knockout') {
      continue;
    }
    const existing = byRound.get(fixture.round) ?? [];
    existing.push(fixture);
    byRound.set(fixture.round, existing);
  }
  for (const fixtures of byRound.values()) {
    fixtures.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return byRound;
}

/** Whether every group-stage fixture of a competition has been played. */
export function groupStageComplete(world: WorldState, competition: Competition): boolean {
  if (!competition.groupStage) {
    return true;
  }
  return Object.values(world.fixtures).every(
    (fixture) =>
      !fixture ||
      fixture.competitionId !== competition.id ||
      fixture.stage !== 'group' ||
      fixture.status === 'played',
  );
}

/**
 * The seeds contesting a knockout round.
 *
 * The first round takes them from the group stage; every later round takes the
 * winners of the round before, each carrying his original seed forward - so a
 * bracket stays seeded all the way to the final rather than re-ranking on
 * knockout form nobody accumulates enough of to mean anything.
 */
function entrantsFor(
  world: WorldState,
  competition: Competition,
  spec: KnockoutStage,
  roundIndex: number,
): Seed[] | undefined {
  if (roundIndex === 0) {
    if (!groupStageComplete(world, competition)) {
      return undefined;
    }
    // The seeds with byes sit this round out; they join at the next one.
    return seedQualifiers(world, competition).slice(spec.byes);
  }

  const previous = spec.rounds[roundIndex - 1];
  if (!previous) {
    return undefined;
  }
  const played = knockoutFixturesByRound(world, competition).get(previous.round) ?? [];
  if (played.length !== previous.ties || played.some((fixture) => fixture.status !== 'played')) {
    return undefined;
  }

  const qualified = seedQualifiers(world, competition);
  const seedOf = new Map<ClubId, number>();
  for (const seed of qualified) {
    seedOf.set(seed.clubId, seed.seed);
  }

  const winners: Seed[] = [];
  for (const fixture of played) {
    const score = finalScore(world, fixture);
    if (!score) {
      return undefined;
    }
    const homeSeed = seedOf.get(fixture.homeClubId) ?? Number.MAX_SAFE_INTEGER;
    const awaySeed = seedOf.get(fixture.awayClubId) ?? Number.MAX_SAFE_INTEGER;
    const winner = resolveTie(score.result, homeSeed, awaySeed);
    winners.push(
      winner === 'home'
        ? { clubId: fixture.homeClubId, seed: homeSeed }
        : { clubId: fixture.awayClubId, seed: awaySeed },
    );
  }

  // Clubs held back with a bye enter here, alongside the first round's winners.
  const entering = roundIndex === 1 ? qualified.slice(0, spec.byes) : [];

  // Re-order by original seed so the bracket pairs best against worst again -
  // which is how a bye pays off: the top seed meets the weakest survivor.
  return [...entering, ...winners].sort((a, b) => a.seed - b.seed);
}

/**
 * Draws any knockout round whose entrants are now known and whose date is near
 * enough to draw for.
 *
 * Returns new fixtures only; the caller merges them. Idempotent - a round
 * already in the world is skipped, so calling this every day costs a lookup and
 * never duplicates a bracket.
 */
export function drawDueKnockoutRounds(
  world: WorldState,
  season: Season,
  today: GameDate,
  leadDays: number,
): Fixture[] {
  const drawn: Fixture[] = [];
  const existing = new Set(
    Object.values(world.fixtures)
      .filter((fixture) => fixture !== undefined)
      .map((fixture) => fixture!.id),
  );

  for (const competition of Object.values(world.competitions)) {
    const spec = competition?.knockoutStage;
    if (!competition || !spec) {
      continue;
    }
    const alreadyDrawn = knockoutFixturesByRound(world, competition);

    spec.rounds.forEach((round, index) => {
      if ((alreadyDrawn.get(round.round) ?? []).length > 0) {
        return;
      }
      const roundDate = realDateToGameDate(season, round.realDate);
      // Only draw once the round is in sight; a bracket drawn in August would
      // be stale by the time it is played.
      if (daysUntil(today, roundDate) > leadDays) {
        return;
      }

      const entrants = entrantsFor(world, competition, spec, index);
      if (!entrants) {
        return;
      }
      if (entrants.length !== round.ties * 2) {
        throw new KnockoutError(
          `${competition.id} ${round.name} expects ${round.ties * 2} entrants but has ${entrants.length}`,
        );
      }

      for (const tie of pairSeeds(entrants)) {
        const host = spec.homeAdvantageToHigherSeed ? tie.home : tie.away;
        const visitor = spec.homeAdvantageToHigherSeed ? tie.away : tie.home;
        const id = `${competition.id}-r${round.round}-${host.clubId}-${visitor.clubId}`;
        if (existing.has(id as Fixture['id'])) {
          continue;
        }
        drawn.push({
          id: id as Fixture['id'],
          competitionId: competition.id,
          round: round.round,
          stage: 'knockout',
          groupName: null,
          realDate: round.realDate,
          date: roundDate,
          homeClubId: host.clubId,
          awayClubId: visitor.clubId,
          status: 'scheduled',
          resultId: null,
        });
      }
    });
  }

  return drawn;
}

/** Days from `from` to `to` within one season. */
function daysUntil(from: GameDate, to: GameDate): number {
  if (from.season !== to.season) {
    // Different seasons only happen for a contract, never for a fixture inside
    // the season being played, so treating it as "far away" is right.
    return to.season > from.season ? Number.MAX_SAFE_INTEGER : Number.MIN_SAFE_INTEGER;
  }
  return to.day - from.day;
}

/**
 * The club that won a competition, or undefined while it is still running.
 *
 * A competition with a bracket is won by whoever comes through the last round;
 * one without is won by whoever tops the table, which is how a league with no
 * playoff is decided.
 */
export function competitionWinner(
  world: WorldState,
  competition: Competition,
): ClubId | undefined {
  const spec = competition.knockoutStage;

  if (!spec) {
    if (!groupStageComplete(world, competition)) {
      return undefined;
    }
    return computeStandings(world, competition.id)[0]?.clubId;
  }

  const final: KnockoutRound | undefined = spec.rounds[spec.rounds.length - 1];
  if (!final) {
    return undefined;
  }
  const fixtures = knockoutFixturesByRound(world, competition).get(final.round) ?? [];
  const decider = fixtures[0];
  if (fixtures.length !== final.ties || !decider || decider.status !== 'played') {
    return undefined;
  }

  const score = finalScore(world, decider);
  if (!score) {
    return undefined;
  }
  const seedOf = new Map<ClubId, number>();
  for (const seed of seedQualifiers(world, competition)) {
    seedOf.set(seed.clubId, seed.seed);
  }
  const winner = resolveTie(
    score.result,
    seedOf.get(decider.homeClubId) ?? Number.MAX_SAFE_INTEGER,
    seedOf.get(decider.awayClubId) ?? Number.MAX_SAFE_INTEGER,
  );
  return winner === 'home' ? decider.homeClubId : decider.awayClubId;
}
