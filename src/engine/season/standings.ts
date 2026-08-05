// League and pool tables.
//
// Models a rugby union table: four points for a win and two for a draw, plus
// the two bonus points that make the sport's tables read differently to
// football's - one for scoring a threshold number of tries, one for losing
// inside a margin. Both thresholds are per-competition (the URC wants four
// tries and a seven-point margin, the Top 14 three and five), so nothing here
// hardcodes either.
//
// Standings are DERIVED, never stored. A table is a pure function of the
// results behind it, so recomputing it can never disagree with the fixtures
// while a stored table can drift the moment a result is applied by a path that
// forgets to update it. It also keeps the save format out of it: no migration
// is needed for a column nobody persists.

import type {
  ClubId,
  Competition,
  CompetitionId,
  Fixture,
  GameDate,
  GroupStage,
  LeaguePointsSystem,
  MatchResult,
  Tiebreaker,
  WorldState,
} from '../types';
import { isOnOrAfter } from './calendar';

export class StandingsError extends Error {}

export interface StandingsRow {
  clubId: ClubId;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  pointsFor: number;
  pointsAgainst: number;
  pointsDifference: number;
  triesFor: number;
  triesAgainst: number;
  tryBonuses: number;
  losingBonuses: number;
  /** Competition points: results plus bonuses. */
  points: number;
}

export interface StandingsOptions {
  /** Restrict to one pool. Omit for a league's single implicit group. */
  groupName?: string;
  /** Ignore anything played after this date, for a table "as it stood". */
  upTo?: GameDate;
}

/** The final score of a played fixture, or undefined if it has not been played. */
export function finalScore(
  world: WorldState,
  fixture: Fixture,
): { home: number; away: number; result: MatchResult } | undefined {
  if (fixture.status !== 'played' || fixture.resultId === null) {
    return undefined;
  }
  const result = world.matchResults[fixture.resultId];
  if (!result) {
    return undefined;
  }
  // The scoreline lives on the phase scores rather than as its own field - the
  // box score is derived from the event log, and 'FT' is the last checkpoint.
  const full = result.phaseScores[result.phaseScores.length - 1];
  if (!full) {
    throw new StandingsError(`Match result ${result.id} has no full-time score`);
  }
  return { home: full.homeScore, away: full.awayScore, result };
}

/**
 * The clubs contesting a competition, or one of its pools.
 *
 * A league authors no groups: its members are every club whose home league this
 * is, which is already on the club and would only be a second truth if the
 * competition repeated it. A cup authors its real draw, because pool membership
 * is not derivable from anything.
 */
export function competitionMembers(
  world: WorldState,
  competition: Competition,
  groupName?: string,
): ClubId[] {
  const stage = competition.groupStage;
  if (!stage) {
    return [];
  }

  if (stage.groups === null) {
    if (groupName !== undefined) {
      throw new StandingsError(
        `Competition ${competition.id} has a single implicit group, but group '${groupName}' was asked for`,
      );
    }
    return Object.values(world.clubs)
      .filter((club) => club !== undefined && club.leagueCompetitionId === competition.id)
      .map((club) => club!.id)
      .sort();
  }

  if (groupName === undefined) {
    return stage.groups.flatMap((group) => group.clubIds);
  }

  const group = stage.groups.find((candidate) => candidate.name === groupName);
  if (!group) {
    throw new StandingsError(`Competition ${competition.id} has no group '${groupName}'`);
  }
  return [...group.clubIds];
}

/** Every group name a competition's tables split into; `[undefined]` for a league. */
export function groupNames(competition: Competition): (string | undefined)[] {
  const stage = competition.groupStage;
  if (!stage) {
    return [];
  }
  return stage.groups === null ? [undefined] : stage.groups.map((group) => group.name);
}

function emptyRow(clubId: ClubId): StandingsRow {
  return {
    clubId,
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    pointsDifference: 0,
    triesFor: 0,
    triesAgainst: 0,
    tryBonuses: 0,
    losingBonuses: 0,
    points: 0,
  };
}

/**
 * Whether a side earned the try bonus.
 *
 * The two modes reward opposite things and neither is the "obvious" reading of
 * a try bonus, so this is kept apart from the rest of the fold: `threshold` is
 * volume and pays a beaten side, `difference` is dominance and pays only the
 * winner.
 */
function earnedTryBonus(
  scored: number,
  conceded: number,
  tries: number,
  triesConceded: number,
  points: LeaguePointsSystem,
): boolean {
  if (points.tryBonusMode === 'threshold') {
    return tries >= points.tryBonusThreshold;
  }
  return scored > conceded && tries - triesConceded >= points.tryBonusThreshold;
}

/**
 * Adds one side's half of a match to its row.
 *
 * Both bonus points are rugby-specific and easy to get subtly wrong: the losing
 * bonus goes only to the losing side and only within the margin, and a draw
 * earns none of it because neither side lost. The try bonus depends on the
 * competition's mode - see `earnedTryBonus`.
 */
function accumulate(
  row: StandingsRow,
  scored: number,
  conceded: number,
  tries: number,
  triesConceded: number,
  points: LeaguePointsSystem,
): StandingsRow {
  const next = { ...row };
  next.played += 1;
  next.pointsFor += scored;
  next.pointsAgainst += conceded;
  next.pointsDifference = next.pointsFor - next.pointsAgainst;
  next.triesFor += tries;
  next.triesAgainst += triesConceded;

  if (scored > conceded) {
    next.won += 1;
    next.points += points.win;
  } else if (scored === conceded) {
    next.drawn += 1;
    next.points += points.draw;
  } else {
    next.lost += 1;
    next.points += points.loss;
    if (conceded - scored <= points.losingBonusMargin) {
      next.losingBonuses += 1;
      next.points += points.losingBonusPoints;
    }
  }

  if (earnedTryBonus(scored, conceded, tries, triesConceded, points)) {
    next.tryBonuses += 1;
    next.points += points.tryBonusPoints;
  }

  return next;
}

/** Group-stage fixtures of a competition that count towards one table. */
function tableFixtures(
  world: WorldState,
  competitionId: CompetitionId,
  options: StandingsOptions,
): Fixture[] {
  return Object.values(world.fixtures)
    .filter((fixture): fixture is Fixture => fixture !== undefined)
    .filter((fixture) => fixture.competitionId === competitionId)
    .filter((fixture) => fixture.stage === 'group')
    .filter((fixture) => options.groupName === undefined || fixture.groupName === options.groupName)
    // `upTo` is inclusive: a table "as it stood on the 12th" includes the 12th.
    .filter((fixture) => options.upTo === undefined || isOnOrAfter(options.upTo, fixture.date))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/**
 * The table for a competition, or one of its pools, best-placed first.
 *
 * Every member gets a row whether or not they have played, so a table is
 * complete from day one rather than filling in as results arrive.
 */
export function computeStandings(
  world: WorldState,
  competitionId: CompetitionId,
  options: StandingsOptions = {},
): StandingsRow[] {
  const competition = world.competitions[competitionId];
  if (!competition) {
    throw new StandingsError(`Unknown competition ${competitionId}`);
  }
  const stage = competition.groupStage;
  if (!stage) {
    throw new StandingsError(`Competition ${competitionId} has no group stage to tabulate`);
  }

  const members = competitionMembers(world, competition, options.groupName);
  const rows = new Map<ClubId, StandingsRow>(members.map((clubId) => [clubId, emptyRow(clubId)]));

  for (const fixture of tableFixtures(world, competitionId, options)) {
    const score = finalScore(world, fixture);
    if (!score) {
      continue;
    }
    const home = rows.get(fixture.homeClubId);
    const away = rows.get(fixture.awayClubId);
    // A fixture naming a club outside this pool is somebody else's table.
    if (!home || !away) {
      continue;
    }

    const homeTries = score.result.home.tries;
    const awayTries = score.result.away.tries;
    rows.set(
      fixture.homeClubId,
      accumulate(home, score.home, score.away, homeTries, awayTries, stage.pointsSystem),
    );
    rows.set(
      fixture.awayClubId,
      accumulate(away, score.away, score.home, awayTries, homeTries, stage.pointsSystem),
    );
  }

  return rankRows([...rows.values()], stage, world, competitionId, options);
}

/** The value a numeric tiebreaker compares; `headToHead` is handled separately. */
function tiebreakerValue(row: StandingsRow, tiebreaker: Tiebreaker): number {
  switch (tiebreaker) {
    case 'points':
      return row.points;
    case 'matchesWon':
      return row.won;
    case 'pointsDifference':
      return row.pointsDifference;
    case 'pointsFor':
      return row.pointsFor;
    case 'triesFor':
      return row.triesFor;
    case 'triesDifference':
      return row.triesFor - row.triesAgainst;
    case 'headToHead':
      throw new StandingsError('headToHead is not a row value - it needs a sub-table');
    default: {
      const exhaustive: never = tiebreaker;
      throw new StandingsError(`Unhandled tiebreaker ${String(exhaustive)}`);
    }
  }
}

/**
 * Competition points won in matches between a given set of clubs only.
 *
 * Head-to-head cannot be read off a row, because a row is a total over the
 * whole table. It has to be re-folded over just the tied clubs' mutual
 * fixtures, which is exactly what the regulations describe.
 */
function headToHeadPoints(
  world: WorldState,
  competitionId: CompetitionId,
  stage: GroupStage,
  tied: readonly ClubId[],
  options: StandingsOptions,
): Map<ClubId, number> {
  const among = new Set(tied);
  const points = new Map<ClubId, number>(tied.map((clubId) => [clubId, 0]));

  for (const fixture of tableFixtures(world, competitionId, options)) {
    if (!among.has(fixture.homeClubId) || !among.has(fixture.awayClubId)) {
      continue;
    }
    const score = finalScore(world, fixture);
    if (!score) {
      continue;
    }
    const home = accumulate(
      emptyRow(fixture.homeClubId),
      score.home,
      score.away,
      score.result.home.tries,
      score.result.away.tries,
      stage.pointsSystem,
    );
    const away = accumulate(
      emptyRow(fixture.awayClubId),
      score.away,
      score.home,
      score.result.away.tries,
      score.result.home.tries,
      stage.pointsSystem,
    );
    points.set(fixture.homeClubId, (points.get(fixture.homeClubId) ?? 0) + home.points);
    points.set(fixture.awayClubId, (points.get(fixture.awayClubId) ?? 0) + away.points);
  }

  return points;
}

/**
 * Orders a table by the competition's tiebreakers, in the order it lists them.
 *
 * Club id is the final, unlisted tiebreaker. Two clubs identical on every
 * criterion have to be ordered somehow, and an arbitrary-but-stable rule keeps
 * the same seed producing the same season - which the determinism rule (§5)
 * requires and a sort that left them in map-insertion order would not give.
 */
function rankRows(
  rows: StandingsRow[],
  stage: GroupStage,
  world: WorldState,
  competitionId: CompetitionId,
  options: StandingsOptions,
): StandingsRow[] {
  // Head-to-head is resolved lazily and memoised: it needs the set of clubs
  // that are actually tied, which is only known once the comparison reaches it.
  const headToHeadCache = new Map<string, Map<ClubId, number>>();

  const compare = (a: StandingsRow, b: StandingsRow): number => {
    for (const tiebreaker of stage.tiebreakers) {
      if (tiebreaker === 'headToHead') {
        const tied = rows
          .filter((row) => sharesEveryPriorCriterion(row, a, stage.tiebreakers, tiebreaker))
          .map((row) => row.clubId)
          .sort();
        const key = tied.join('|');
        let table = headToHeadCache.get(key);
        if (!table) {
          table = headToHeadPoints(world, competitionId, stage, tied, options);
          headToHeadCache.set(key, table);
        }
        const diff = (table.get(b.clubId) ?? 0) - (table.get(a.clubId) ?? 0);
        if (diff !== 0) {
          return diff;
        }
        continue;
      }

      const diff = tiebreakerValue(b, tiebreaker) - tiebreakerValue(a, tiebreaker);
      if (diff !== 0) {
        return diff;
      }
    }
    return a.clubId < b.clubId ? -1 : a.clubId > b.clubId ? 1 : 0;
  };

  return [...rows].sort(compare);
}

/** Whether `row` is level with `reference` on every criterion before `upTo`. */
function sharesEveryPriorCriterion(
  row: StandingsRow,
  reference: StandingsRow,
  tiebreakers: readonly Tiebreaker[],
  upTo: Tiebreaker,
): boolean {
  for (const tiebreaker of tiebreakers) {
    if (tiebreaker === upTo) {
      return true;
    }
    if (tiebreakerValue(row, tiebreaker) !== tiebreakerValue(reference, tiebreaker)) {
      return false;
    }
  }
  return true;
}

/**
 * Competition points a single result is worth to one side.
 *
 * Exported so a test can reconcile a finished table against the matches behind
 * it without reimplementing the bonus-point rules it is trying to check.
 */
export function pointsFromResult(
  scored: number,
  conceded: number,
  tries: number,
  triesConceded: number,
  points: LeaguePointsSystem,
): number {
  return accumulate(emptyRow('' as ClubId), scored, conceded, tries, triesConceded, points).points;
}
