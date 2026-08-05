// A synthetic world big enough to play a season in.
//
// The shipped content is three clubs and three fixtures - enough to test a
// single match, nowhere near enough to test a league table, a pool stage or a
// knockout bracket. This builds one to order: as many leagues of as many clubs
// as a test needs, optionally with a cup drawn across them, and squads deep
// enough that a club can field a 23 with players injured and internationals
// away.
//
// Everything is generated from a seed through the same PRNG the engine uses, so
// a test world is as reproducible as a match is (code style guide §5). Nothing
// here is random at call time.

import { calculateOverall } from '../../src/engine/people/overall';
import { createRng, randomInt, type Rng } from '../../src/engine/rng';
import { scheduleGroupStage } from '../../src/engine/season/scheduling';
import { realDateToGameDate } from '../../src/engine/season/calendar';
import { CURRENT_SAVE_VERSION } from '../../src/engine/saveVersion';
import type {
  Club,
  ClubId,
  Competition,
  CompetitionId,
  Fixture,
  GameDate,
  KnockoutRound,
  ManagerId,
  Player,
  PlayerId,
  Position,
  SaveGame,
  SaveGameId,
  Season,
  SeasonId,
  Staff,
  StaffId,
  WorldState,
} from '../../src/engine/types';

/** Jersey-order positions, so a generated squad can actually fill a teamsheet. */
const SQUAD_TEMPLATE: readonly Position[] = [
  'PR', 'PR', 'PR', 'PR',
  'HK', 'HK', 'HK',
  'LO', 'LO', 'LO', 'LO',
  'FL', 'FL', 'FL', 'FL',
  'N8', 'N8',
  'SH', 'SH', 'SH',
  'FH', 'FH', 'FH',
  'C', 'C', 'C', 'C',
  'W', 'W', 'W', 'W',
  'FB', 'FB',
];

const FORWARD_POSITIONS = new Set<Position>(['PR', 'HK', 'LO', 'FL', 'N8']);

export interface LeagueSpec {
  id: string;
  name: string;
  clubs: number;
  rounds: number;
  /** Clubs entering the playoff, or 0 for a league decided on the table. */
  playoffQualifiers?: number;
  tryBonusMode?: 'threshold' | 'difference';
  tryBonusThreshold?: number;
  losingBonusMargin?: number;
}

export interface CupSpec {
  id: string;
  name: string;
  /** Pools of equal size, drawn round-robin across every league's clubs. */
  pools: number;
  clubsPerPool: number;
  rounds: number;
  /** Clubs entering the bracket. Must be a power of two. */
  knockoutQualifiers: number;
}

export interface TestWorldOptions {
  seed?: number;
  leagues?: LeagueSpec[];
  cup?: CupSpec;
  /** Players per club. The template above covers 33. */
  squadSize?: number;
  /** Share of players flagged for international duty. */
  internationalShare?: number;
  seasonStart?: string;
  seasonEnd?: string;
  internationalWindows?: { name: string; startDay: number; endDay: number }[];
}

export const DEFAULT_LEAGUES: LeagueSpec[] = [
  { id: 'alpha-league', name: 'Alpha League', clubs: 6, rounds: 10, playoffQualifiers: 4 },
  { id: 'beta-league', name: 'Beta League', clubs: 6, rounds: 10, playoffQualifiers: 0 },
];

export const DEFAULT_CUP: CupSpec = {
  id: 'test-cup',
  name: 'Test Cup',
  pools: 2,
  clubsPerPool: 4,
  rounds: 3,
  knockoutQualifiers: 4,
};

const toEpoch = (date: string): number => Date.UTC(
  Number(date.slice(0, 4)),
  Number(date.slice(5, 7)) - 1,
  Number(date.slice(8, 10)),
) / 86_400_000;

const fromEpoch = (epoch: number): string =>
  new Date(epoch * 86_400_000).toISOString().slice(0, 10);

/** Evenly spaced round dates between two real dates. */
function spreadDates(start: string, end: string, count: number): string[] {
  const first = toEpoch(start);
  const last = toEpoch(end);
  const step = Math.floor((last - first) / (count + 1));
  return Array.from({ length: count }, (_, index) => fromEpoch(first + step * (index + 1)));
}

/**
 * Moves a date forward until it lands on a day nothing else is using, then
 * claims it.
 *
 * The leagues and the cup are spread across the same season on different
 * grids, so their rounds coincide sooner or later - and a club drawn into both
 * is then scheduled twice on one day, which is not a hard weekend but a
 * scheduling fault: the season loop halts on one of the two fixtures and
 * simulates the other automatically. `assertWorldIntegrity` and `advanceDay`
 * both reject a world like that now, so the helper has to build one that is
 * genuinely playable rather than nearly playable.
 */
function claimFreeDate(date: string, occupied: Set<string>): string {
  let epoch = toEpoch(date);
  while (occupied.has(fromEpoch(epoch))) {
    epoch += 1;
  }
  const free = fromEpoch(epoch);
  occupied.add(free);
  return free;
}

function makeAttributes(rng: Rng, position: Position, quality: number): Player['attributes'] {
  const value = (): number => Math.max(1, Math.min(99, quality + randomInt(rng, -12, 12)));
  const general = {
    stamina: value(),
    speed: value(),
    strength: value(),
    intelligence: value(),
    defence: value(),
    tackling: value(),
  };

  return FORWARD_POSITIONS.has(position)
    ? {
        ...general,
        unit: 'forward' as const,
        scrummaging: value(),
        lineout: value(),
        carrying: value(),
        breakdown: value(),
      }
    : {
        ...general,
        unit: 'back' as const,
        passing: value(),
        kicking: value(),
        ballHandling: value(),
      };
}

export interface TestWorld {
  world: WorldState;
  season: Season;
  clubIds: ClubId[];
}

/**
 * Builds a playable world.
 *
 * Club strength varies by index so tables separate rather than every club
 * finishing level - a season where nobody is better than anyone else makes
 * every tiebreaker test a coin flip.
 */
export function buildTestWorld(options: TestWorldOptions = {}): TestWorld {
  const rng = createRng(options.seed ?? 1);
  const leagues = options.leagues ?? DEFAULT_LEAGUES;
  const squadSize = options.squadSize ?? SQUAD_TEMPLATE.length;
  const internationalShare = options.internationalShare ?? 0.25;
  const seasonStart = options.seasonStart ?? '2025-08-01';
  const seasonEnd = options.seasonEnd ?? '2026-06-30';

  const clubs: Record<string, Club> = {};
  const players: Record<string, Player> = {};
  const staff: Record<string, Staff> = {};
  const competitions: Record<string, Competition> = {};
  const clubIds: ClubId[] = [];
  // Every day a league already has a round on. The cup works around them, the
  // way the real European weekends do.
  const leagueDates = new Set<string>();

  for (const league of leagues) {
    const leagueClubIds: ClubId[] = [];

    for (let index = 0; index < league.clubs; index++) {
      const clubId = `${league.id}-club-${index + 1}` as ClubId;
      leagueClubIds.push(clubId);
      clubIds.push(clubId);

      // Spread strength across the league so the table has a shape.
      const quality = 72 - index * 4;
      const squadPlayerIds: PlayerId[] = [];

      for (let slot = 0; slot < squadSize; slot++) {
        const position = SQUAD_TEMPLATE[slot % SQUAD_TEMPLATE.length] as Position;
        const playerId = `${clubId}-p${slot + 1}` as PlayerId;
        squadPlayerIds.push(playerId);

        // The first fifteen are the first choice, so a squad has a pecking
        // order rather than 33 interchangeable players.
        const slotQuality = quality - Math.floor(slot / 15) * 6;
        const attributes = makeAttributes(rng, position, slotQuality);

        // Potential is set from the *derived* overall rather than from the
        // quality the attributes were drawn around. Deriving it is the only way
        // to guarantee a ceiling above the floor: the per-attribute jitter and
        // the positional weighting between them mean a player's actual overall
        // can land several points either side of the number he was generated
        // from, and a squad seeded with players already past their potential
        // makes any development assertion meaningless.
        const overall = calculateOverall({ position, attributes });
        players[playerId] = {
          id: playerId,
          firstName: 'Player',
          lastName: `${index + 1}-${slot + 1}`,
          age: randomInt(rng, 19, 34),
          nationality: 'Testland',
          position,
          attributes,
          potential: Math.min(99, overall + randomInt(rng, 2, 18)),
          fitness: 100,
          injury: null,
          developmentCredit: 0,
          internationalEligibility: rng() < internationalShare ? 'Testland' : null,
          clubId,
        };
      }

      const staffIds: StaffId[] = [];
      const coachId = `${clubId}-coach` as StaffId;
      const trainerId = `${clubId}-trainer` as StaffId;
      const physioId = `${clubId}-physio` as StaffId;
      const scoutId = `${clubId}-scout` as StaffId;
      staffIds.push(coachId, trainerId, physioId, scoutId);

      staff[coachId] = {
        id: coachId,
        firstName: 'Coach',
        lastName: `${clubId}`,
        age: 48,
        nationality: 'Testland',
        clubId,
        role: 'coach',
        speciality: 'head',
        coaching: {
          attack: quality,
          defence: quality,
          setPiece: quality,
          technical: quality,
          manManagement: quality,
        },
      };
      staff[trainerId] = {
        id: trainerId,
        firstName: 'Trainer',
        lastName: `${clubId}`,
        age: 40,
        nationality: 'Testland',
        clubId,
        role: 'fitnessTrainer',
        fitness: { conditioning: quality, recovery: quality },
      };
      staff[physioId] = {
        id: physioId,
        firstName: 'Physio',
        lastName: `${clubId}`,
        age: 42,
        nationality: 'Testland',
        clubId,
        role: 'physio',
        medical: { treatment: quality, injuryPrevention: quality },
      };
      staff[scoutId] = {
        id: scoutId,
        firstName: 'Scout',
        lastName: `${clubId}`,
        age: 55,
        nationality: 'Testland',
        clubId,
        role: 'scout',
        scouting: { judgingAbility: quality, judgingPotential: quality, regionKnowledge: quality },
        homeRegion: 'Testland',
      };

      clubs[clubId] = {
        id: clubId,
        name: `${league.name} Club ${index + 1}`,
        shortCode: `C${index + 1}`.padEnd(2, 'X').slice(0, 4),
        leagueCompetitionId: league.id as CompetitionId,
        colorPrimary: '#123456',
        colorSecondary: '#FFFFFF',
        finances: { wageBudgetPerWeek: 200_000, availableFunds: 3_000_000 },
        facilities: { training: quality, youth: quality, medical: quality },
        reputation: quality,
        training: { focus: 'balanced', forwardDrill: 'breakdown', backDrill: 'passing' },
        squadPlayerIds,
        staffIds,
      };
    }

    const roundDates = spreadDates(seasonStart, seasonEnd, league.rounds + 4);
    const qualifiers = league.playoffQualifiers ?? 0;
    const knockoutRounds =
      qualifiers > 0 ? bracketRounds(qualifiers, league.rounds, roundDates) : null;

    // Leagues sharing a weekend is fine - no club is in two of them. The cup
    // is what has to keep clear, so record everything they use.
    for (const date of roundDates.slice(0, league.rounds)) {
      leagueDates.add(date);
    }
    for (const round of knockoutRounds ?? []) {
      leagueDates.add(round.realDate);
    }

    competitions[league.id] = {
      id: league.id as CompetitionId,
      name: league.name,
      type: 'league',
      country: 'Testland',
      groupStage: {
        groups: null,
        rounds: league.rounds,
        roundDates: roundDates.slice(0, league.rounds),
        pointsSystem: {
          win: 4,
          draw: 2,
          loss: 0,
          tryBonusMode: league.tryBonusMode ?? 'threshold',
          tryBonusThreshold: league.tryBonusThreshold ?? 4,
          tryBonusPoints: 1,
          losingBonusMargin: league.losingBonusMargin ?? 7,
          losingBonusPoints: 1,
        },
        tiebreakers: ['points', 'matchesWon', 'pointsDifference', 'triesFor', 'headToHead'],
      },
      knockoutStage:
        knockoutRounds !== null
          ? {
              qualifiers,
              byes: 0,
              qualifyBy: 'overall-rank',
              seeding: 'standard-bracket',
              homeAdvantageToHigherSeed: true,
              rounds: knockoutRounds,
            }
          : null,
      promotionRelegation: null,
    };
  }

  if (options.cup) {
    competitions[options.cup.id] = buildCup(
      options.cup,
      clubIds,
      seasonStart,
      seasonEnd,
      leagueDates,
    );
  }

  const season: Season = {
    id: 'test-season' as SeasonId,
    label: '2025/26',
    seasonNumber: 1,
    startRealDate: seasonStart,
    endRealDate: seasonEnd,
    competitionIds: Object.keys(competitions) as CompetitionId[],
    internationalWindows: options.internationalWindows ?? [
      { name: 'Autumn Nations Series', startDay: 93, endDay: 123 },
      { name: 'Six Nations', startDay: 185, endDay: 241 },
    ],
  };

  const world: WorldState = {
    clubs: clubs as WorldState['clubs'],
    players: players as WorldState['players'],
    staff: staff as WorldState['staff'],
    competitions: competitions as WorldState['competitions'],
    seasons: { [season.id]: season } as WorldState['seasons'],
    contracts: {},
    fixtures: {},
    matchResults: {},
    negotiationOffers: {},
    scoutReports: {},
    newsItems: {},
    managers: {},
  };

  // Fixtures last, because the scheduler reads club membership off the world.
  const fixtures: Record<string, Fixture> = {};
  for (const competition of Object.values(competitions)) {
    for (const fixture of scheduleGroupStage(competition, world, season, rng)) {
      fixtures[fixture.id] = fixture;
    }
  }
  world.fixtures = fixtures as WorldState['fixtures'];

  return { world, season, clubIds };
}

/**
 * Knockout rounds halving from `qualifiers` to a single final.
 *
 * The return type is the schema's non-empty tuple rather than a plain array,
 * because `knockoutStage.rounds` is `.nonempty()` - a bracket with no rounds is
 * not a bracket.
 */
function bracketRounds(
  qualifiers: number,
  groupRounds: number,
  roundDates: string[],
): [KnockoutRound, ...KnockoutRound[]] {
  const names: Record<number, string> = {
    16: 'Round of 16',
    8: 'Quarter-final',
    4: 'Semi-final',
    2: 'Final',
  };
  const rounds: KnockoutRound[] = [];
  let remaining = qualifiers;
  let round = groupRounds + 1;
  let dateIndex = groupRounds;

  while (remaining >= 2) {
    const realDate = roundDates[dateIndex];
    if (realDate === undefined) {
      throw new Error('Test world ran out of round dates for its bracket');
    }
    rounds.push({
      name: names[remaining] ?? `Round of ${remaining}`,
      round,
      realDate,
      ties: remaining / 2,
    });
    remaining /= 2;
    round += 1;
    dateIndex += 1;
  }

  const [first, ...rest] = rounds;
  if (!first) {
    throw new Error(`A bracket for ${qualifiers} qualifiers has no rounds`);
  }
  return [first, ...rest];
}

function buildCup(
  spec: CupSpec,
  clubIds: readonly ClubId[],
  seasonStart: string,
  seasonEnd: string,
  leagueDates: ReadonlySet<string>,
): Competition {
  const needed = spec.pools * spec.clubsPerPool;
  if (clubIds.length < needed) {
    throw new Error(`Cup needs ${needed} clubs but the world has ${clubIds.length}`);
  }

  // Deal clubs round-robin across the pools, so each pool draws from every
  // league rather than one pool being an entire league.
  const groups = Array.from({ length: spec.pools }, (_, index) => ({
    name: `Pool ${String.fromCharCode(65 + index)}`,
    clubIds: [] as ClubId[],
  }));
  for (let index = 0; index < needed; index++) {
    groups[index % spec.pools]!.clubIds.push(clubIds[index] as ClubId);
  }

  // Cup rounds sit between league rounds in a real calendar. The two are spread
  // on different grids, so they coincide sooner or later unless each cup date is
  // nudged off any day a league is already using - a club drawn into both would
  // otherwise be scheduled twice on one day.
  const occupied = new Set(leagueDates);
  const roundDates = spreadDates(seasonStart, seasonEnd, spec.rounds + 6).map((date) =>
    claimFreeDate(date, occupied),
  );

  return {
    id: spec.id as CompetitionId,
    name: spec.name,
    type: 'cup',
    country: 'Europe',
    qualificationCriteria: 'Generated for tests',
    drawFormat: 'group-then-knockout',
    groupStage: {
      groups,
      rounds: spec.rounds,
      roundDates: roundDates.slice(1, spec.rounds + 1),
      pointsSystem: {
        win: 4,
        draw: 2,
        loss: 0,
        tryBonusMode: 'threshold',
        tryBonusThreshold: 4,
        tryBonusPoints: 1,
        losingBonusMargin: 7,
        losingBonusPoints: 1,
      },
      tiebreakers: ['points', 'matchesWon', 'pointsDifference', 'triesFor'],
    },
    knockoutStage: {
      qualifiers: spec.knockoutQualifiers,
      byes: 0,
      qualifyBy: 'group-position',
      seeding: 'standard-bracket',
      homeAdvantageToHigherSeed: true,
      rounds: bracketRounds(spec.knockoutQualifiers, spec.rounds, roundDates.slice(1)),
    },
  };
}

export interface TestSave extends TestWorld {
  save: SaveGame;
}

/** A `SaveGame` around a test world, ready to advance. */
export function buildTestSave(options: TestWorldOptions = {}): TestSave {
  const built = buildTestWorld(options);
  return {
    ...built,
    save: {
      id: 'main' as SaveGameId,
      saveVersion: CURRENT_SAVE_VERSION,
      createdAt: '2026-08-05T00:00:00.000Z',
      updatedAt: '2026-08-05T00:00:00.000Z',
      rngState: options.seed ?? 1,
      currentDate: { season: 1, day: 1 },
      halts: [],
      managerId: 'manager-1' as ManagerId,
      world: built.world,
    },
  };
}

/** The game date a real date falls on in a test world's season. */
export function dayOf(season: Season, realDate: string): GameDate {
  return realDateToGameDate(season, realDate);
}
