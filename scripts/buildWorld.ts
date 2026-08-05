// Builds the shipped world data from the authored sources in ./source.
//
// Run with `pnpm build:world`. Everything it writes into /src/data/world is
// committed, so the game still loads plain JSON and a human can read or hand-
// edit the result - the script is a convenience for regenerating it, not a
// runtime dependency.
//
// WHERE THIS DATA CAME FROM, because it looks far more authoritative than it is.
//
// NONE OF IT WAS CHECKED AGAINST A PUBLISHED SOURCE. There is no importer, no
// scrape and no citation in this repo: the sources under ./source were written
// out from an LLM's recall of rugby union and committed in one go. An earlier
// version of this comment claimed the clubs, competition formats, pool draw and
// every player's name, age and nationality were "real". They are not verified,
// and at least some are wrong - Leinster's roster lists players who had left or
// retired before 2025/26 kicked off.
//
// What that means in practice, worst first:
//   - Season-specific facts are unreliable. Squad membership, player ages, the
//     Champions Cup pool draw and the round weekends all change every year, and
//     they are exactly what recall gets wrong. Treat them as placeholder.
//   - Structural facts are probably right but still unchecked: which leagues
//     exist, how many clubs are in each, the points systems, the bonus-point
//     rules, the playoff shapes. These are stable year to year, which is why
//     they are likelier to have survived - not because anyone confirmed them.
//   - Each player's `rating` is authored judgement and never claimed otherwise.
//     No public dataset scores these players 0-99. The ten attributes are
//     *derived* from the rating rather than typed out, which is both less
//     error-prone and more honest about where the information came from.
//   - Which clubs meet in which round is generated: the pairings come from the
//     engine's own seeded round-robin, so the calendar has the right shape
//     without claiming to be the published fixture list.
//
// Replacing the rosters from a real source is a ROADMAP item. Until then this is
// a plausible league, not the 2025/26 season, and nothing here should be quoted
// as fact.
//
// Fixtures are generated through `scheduleGroupStage` from /engine rather than
// a copy of it, so the shipped calendar and a test calendar cannot diverge.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { POSITION_ATTRIBUTE_WEIGHTS } from '../src/engine/config';
import { calculateOverall, unitForPosition } from '../src/engine/people/overall';
import { createRng, randomInt, type Rng } from '../src/engine/rng';
import { daysBetween, realDateToGameDate } from '../src/engine/season/calendar';
import { scheduleGroupStage } from '../src/engine/season/scheduling';
import type {
  Club,
  ClubId,
  Competition,
  CompetitionId,
  Fixture,
  Player,
  PlayerAttributes,
  PlayerId,
  Position,
  Season,
  SeasonId,
  Staff,
  StaffId,
  WorldState,
} from '../src/engine/types';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(here, 'source');
const OUT = join(here, '..', 'src', 'data', 'world');

/** Seed for every generated decision here, so the dataset is reproducible. */
const BUILD_SEED = 20252026;

// ---------------------------------------------------------------------------
// Source shapes
// ---------------------------------------------------------------------------

interface ClubSource {
  id: string;
  name: string;
  code: string;
  league: string;
  country: string;
  colors: [string, string];
  /** Club standing 0-99, which also sets facilities and staff quality. */
  strength: number;
  budget: number;
  funds: number;
}

interface PointsSource {
  win: number;
  draw: number;
  loss: number;
  tryBonusMode: 'threshold' | 'difference';
  tryBonusThreshold: number;
  tryBonusPoints: number;
  losingBonusMargin: number;
  losingBonusPoints: number;
}

interface KnockoutSource {
  qualifiers: number;
  byes: number;
  qualifyBy: 'overall-rank' | 'group-position';
  rounds: { name: string; realDate: string }[];
}

interface CompetitionSource {
  id: string;
  name: string;
  type: 'league' | 'cup';
  country: string;
  qualificationCriteria?: string;
  rounds: number;
  firstRound?: string;
  lastRound?: string;
  pools?: { name: string; clubIds: string[] }[];
  pointsSystem: PointsSource;
  tiebreakers: string[];
  knockout: KnockoutSource;
}

interface SeasonSource {
  id: string;
  label: string;
  seasonNumber: number;
  startRealDate: string;
  endRealDate: string;
  internationalWindows: { name: string; startRealDate: string; endRealDate: string }[];
}

interface WorldSource {
  season: SeasonSource;
  europeanPoolWeekends: string[];
  competitions: CompetitionSource[];
}

/** One roster line: name, position, age, nationality, rating, potential. */
type RosterEntry = [string, Position, number, string, number, number];

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

function toEpochDay(date: string): number {
  return Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10)),
  ) / DAY_MS;
}

function fromEpochDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Allocates a league's round dates.
 *
 * Rounds land on the same weekday the competition opens on, one a week, and
 * skip the European weekends - both the pool rounds and the knockout rounds.
 * The domestic leagues genuinely stand down for those, and scheduling over one
 * has a club that qualified in Europe playing twice in a weekend: the season
 * loop then halts on one of its two fixtures and simulates the other behind the
 * manager's back, spending fitness and landing cards and injuries twice.
 * Available slots are then thinned evenly rather than taking the first N, so the
 * season is spread across its real window instead of crammed into the front of
 * it.
 *
 * International windows are deliberately NOT skipped: the leagues play through
 * them, which is exactly what makes squad depth matter (design brief v2).
 */
function leagueRoundDates(
  first: string,
  last: string,
  rounds: number,
  blocked: readonly string[],
): string[] {
  const blockedDays = new Set(blocked.flatMap((date) => {
    // A European "weekend" spans Friday to Sunday, so block the neighbours too.
    const day = toEpochDay(date);
    return [day - 1, day, day + 1];
  }));

  const slots: string[] = [];
  for (let day = toEpochDay(first); day <= toEpochDay(last); day += 7) {
    if (!blockedDays.has(day)) {
      slots.push(fromEpochDay(day));
    }
  }

  if (slots.length < rounds) {
    throw new Error(
      `Cannot fit ${rounds} rounds between ${first} and ${last}: only ${slots.length} free weekends`,
    );
  }

  // Thin evenly, always keeping the first and last slot.
  const picked: string[] = [];
  for (let index = 0; index < rounds; index++) {
    const position = Math.round((index * (slots.length - 1)) / (rounds - 1));
    picked.push(slots[position] as string);
  }
  return [...new Set(picked)].length === rounds ? picked : slots.slice(0, rounds);
}

// ---------------------------------------------------------------------------
// Players
// ---------------------------------------------------------------------------

/**
 * Attributes for a player of a given rating and position.
 *
 * Built so `calculateOverall` gives back the authored rating: attributes start
 * at the rating, take a position-flavoured spread, and are then shifted as a
 * block until the derived overall matches. Solving it this way round - rather
 * than typing ten numbers and hoping - is what keeps the roster source
 * meaningful, since the rating is the number a human actually reasoned about.
 */
function attributesFor(position: Position, rating: number, rng: Rng): PlayerAttributes {
  const unit = unitForPosition(position);
  const weights = POSITION_ATTRIBUTE_WEIGHTS[position];

  const keys =
    unit === 'forward'
      ? ['stamina', 'speed', 'strength', 'intelligence', 'defence', 'tackling',
         'scrummaging', 'lineout', 'carrying', 'breakdown']
      : ['stamina', 'speed', 'strength', 'intelligence', 'defence', 'tackling',
         'passing', 'kicking', 'ballHandling'];

  const values: Record<string, number> = {};
  for (const key of keys) {
    // Attributes the position leans on sit above the rest, and everything takes
    // a little spread so two 82-rated locks are not the same player twice.
    const emphasis = (weights[key] ?? 0) * 24;
    values[key] = rating + emphasis - 4 + randomInt(rng, -4, 4);
  }

  const clampAll = (): void => {
    for (const key of keys) {
      values[key] = Math.max(1, Math.min(99, Math.round(values[key] as number)));
    }
  };
  clampAll();

  // Shift the block until the derived overall lands on the authored rating.
  for (let attempt = 0; attempt < 12; attempt++) {
    const attributes = { unit, ...values } as unknown as PlayerAttributes;
    const overall = calculateOverall({ position, attributes });
    if (overall === rating) {
      return attributes;
    }
    const shift = rating - overall;
    for (const key of keys) {
      values[key] = (values[key] as number) + shift;
    }
    clampAll();
  }

  return { unit, ...values } as unknown as PlayerAttributes;
}

/**
 * Rating at or above which a player is released to his union in an
 * international window. A proxy for a real cap list, which the roster source
 * does not carry - the effect that matters is that the strongest clubs lose the
 * most players, which this reproduces.
 */
const INTERNATIONAL_RATING = 78;

function buildPlayers(club: ClubSource, roster: RosterEntry[], rng: Rng): Player[] {
  return roster.map(([name, position, age, nationality, rating, potential], index) => {
    const [firstName, ...rest] = name.split(' ');
    const playerId = `${club.id}-${slug(name)}` as PlayerId;
    const attributes = attributesFor(position, rating, rng);

    return {
      id: playerId,
      firstName: firstName ?? name,
      lastName: rest.join(' ') || name,
      age,
      nationality,
      position,
      attributes,
      potential: Math.max(potential, calculateOverall({ position, attributes })),
      fitness: 100,
      injury: null,
      developmentCredit: 0,
      internationalEligibility: rating >= INTERNATIONAL_RATING ? nationality : null,
      clubId: club.id as ClubId,
      // `index` is unused beyond keeping ids stable if two players share a name.
      ...(index < 0 ? {} : {}),
    } satisfies Player;
  });
}

function slug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

/**
 * Five staff a club: a head coach, an attack coach, a fitness trainer, a physio
 * and a scout. Quality tracks club standing, because the strong clubs are the
 * ones who can pay for it - the same reason their wage budgets are bigger.
 */
function buildStaff(club: ClubSource, rng: Rng): Staff[] {
  const quality = (offset: number): number =>
    Math.max(20, Math.min(99, club.strength + offset + randomInt(rng, -5, 5)));

  const base = (role: string, index: number) => ({
    id: `${club.id}-staff-${role}-${index}` as StaffId,
    firstName: 'Staff',
    lastName: `${club.name} ${role}`,
    age: randomInt(rng, 34, 62),
    nationality: club.country,
    clubId: club.id as ClubId,
  });

  return [
    {
      ...base('head-coach', 1),
      role: 'coach',
      speciality: 'head',
      coaching: {
        attack: quality(0),
        defence: quality(0),
        setPiece: quality(-2),
        technical: quality(-1),
        manManagement: quality(1),
      },
    },
    {
      ...base('attack-coach', 2),
      role: 'coach',
      speciality: 'attack',
      coaching: {
        attack: quality(2),
        defence: quality(-6),
        setPiece: quality(-6),
        technical: quality(-2),
        manManagement: quality(-3),
      },
    },
    {
      ...base('fitness', 3),
      role: 'fitnessTrainer',
      fitness: { conditioning: quality(0), recovery: quality(-1) },
    },
    {
      ...base('physio', 4),
      role: 'physio',
      medical: { treatment: quality(0), injuryPrevention: quality(-2) },
    },
    {
      ...base('scout', 5),
      role: 'scout',
      scouting: {
        judgingAbility: quality(0),
        judgingPotential: quality(-3),
        regionKnowledge: quality(2),
      },
      homeRegion: club.country,
    },
  ] satisfies Staff[];
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function read<T>(name: string): T {
  return JSON.parse(readFileSync(join(SOURCE, name), 'utf8')) as T;
}

function write(name: string, value: unknown): void {
  mkdirSync(dirname(join(OUT, name)), { recursive: true });
  writeFileSync(join(OUT, name), `${JSON.stringify(value, null, 2)}\n`);
}

function main(): void {
  const rng = createRng(BUILD_SEED);
  const clubSources = read<ClubSource[]>('clubs.json');
  const source = read<WorldSource>('competitions.json');

  const rosterDir = join(SOURCE, 'rosters');
  const rosterFiles = new Set(readdirSync(rosterDir));

  // --- Season ---
  const season: Season = {
    id: source.season.id as SeasonId,
    label: source.season.label,
    seasonNumber: source.season.seasonNumber,
    startRealDate: source.season.startRealDate,
    endRealDate: source.season.endRealDate,
    competitionIds: source.competitions.map((competition) => competition.id as CompetitionId),
    internationalWindows: source.season.internationalWindows.map((window) => ({
      name: window.name,
      // Windows are authored as real dates and stored as game days, so the
      // source stays readable and the engine keeps integer arithmetic.
      startDay: daysBetween(source.season.startRealDate, window.startRealDate) + 1,
      endDay: daysBetween(source.season.startRealDate, window.endRealDate) + 1,
    })),
  };

  // Weekends the domestic leagues stand down for: the four European pool rounds
  // plus every European knockout weekend. The knockout dates are read off the
  // cups themselves rather than authored a second time, so moving a
  // quarter-final automatically clears the leagues off it and the two cannot
  // drift apart.
  const europeanWeekends = [
    ...source.europeanPoolWeekends,
    ...source.competitions
      .filter((entry) => entry.type === 'cup')
      .flatMap((entry) => entry.knockout.rounds.map((round) => round.realDate)),
  ];

  // --- Competitions ---
  const competitions: Competition[] = source.competitions.map((entry) => {
    const roundDates =
      entry.type === 'league'
        ? leagueRoundDates(
            entry.firstRound as string,
            entry.lastRound as string,
            entry.rounds,
            // A league's own playoff dates block its regular-round grid too.
            // Today every league's `lastRound` happens to fall before its first
            // playoff, so this changes nothing - but that is a coincidence of
            // the authored dates, not a rule, and moving one `lastRound` later
            // would otherwise schedule a regular round on a semi-final weekend
            // and build without complaint.
            [...europeanWeekends, ...entry.knockout.rounds.map((round) => round.realDate)],
          )
        : source.europeanPoolWeekends.slice(0, entry.rounds);

    const groupStage = {
      groups: entry.pools
        ? entry.pools.map((pool) => ({ name: pool.name, clubIds: pool.clubIds as ClubId[] }))
        : null,
      rounds: entry.rounds,
      roundDates,
      pointsSystem: entry.pointsSystem,
      tiebreakers: entry.tiebreakers,
    };

    // Knockout rounds continue Fixture.round numbering past the group stage.
    const knockoutStage = {
      qualifiers: entry.knockout.qualifiers,
      byes: entry.knockout.byes,
      qualifyBy: entry.knockout.qualifyBy,
      seeding: 'standard-bracket',
      homeAdvantageToHigherSeed: true,
      rounds: entry.knockout.rounds.map((round, index) => ({
        name: round.name,
        round: entry.rounds + index + 1,
        realDate: round.realDate,
        ties: tiesInRound(entry.knockout, index),
      })),
    };

    return entry.type === 'league'
      ? {
          id: entry.id as CompetitionId,
          name: entry.name,
          country: entry.country,
          type: 'league',
          groupStage,
          knockoutStage,
          promotionRelegation: null,
        }
      : {
          id: entry.id as CompetitionId,
          name: entry.name,
          country: entry.country,
          type: 'cup',
          qualificationCriteria: entry.qualificationCriteria ?? '',
          drawFormat: 'group-then-knockout',
          groupStage,
          knockoutStage,
        };
  }) as Competition[];

  // --- Clubs, players, staff ---
  const clubs: Club[] = [];
  const staff: Staff[] = [];
  const playersByClub: Record<string, Player[]> = {};

  for (const clubSource of clubSources) {
    const file = `${clubSource.id}.json`;
    if (!rosterFiles.has(file)) {
      throw new Error(`No roster authored for ${clubSource.id} (expected source/rosters/${file})`);
    }
    const roster = JSON.parse(readFileSync(join(rosterDir, file), 'utf8')) as RosterEntry[];

    // Player ids are derived from the name, so the same man listed twice in a
    // squad collides silently here and only surfaces as a duplicate-id throw
    // deep inside `loadWorld`. Catching it at the source names the club and the
    // player instead.
    const names = new Set<string>();
    for (const [name] of roster) {
      if (names.has(name)) {
        throw new Error(`${clubSource.id} lists ${name} twice`);
      }
      names.add(name);
    }

    const players = buildPlayers(clubSource, roster, rng);
    const clubStaff = buildStaff(clubSource, rng);

    playersByClub[clubSource.id] = players;
    staff.push(...clubStaff);
    clubs.push({
      id: clubSource.id as ClubId,
      name: clubSource.name,
      shortCode: clubSource.code,
      leagueCompetitionId: clubSource.league as CompetitionId,
      colorPrimary: clubSource.colors[0],
      colorSecondary: clubSource.colors[1],
      finances: { wageBudgetPerWeek: clubSource.budget, availableFunds: clubSource.funds },
      facilities: {
        training: clubSource.strength,
        youth: Math.max(20, clubSource.strength - 6),
        medical: Math.max(20, clubSource.strength - 3),
      },
      reputation: clubSource.strength,
      training: { focus: 'balanced', forwardDrill: 'breakdown', backDrill: 'passing' },
      squadPlayerIds: players.map((player) => player.id),
      staffIds: clubStaff.map((member) => member.id),
    });
  }

  // --- Fixtures ---
  // Built against a world that already has clubs and competitions, because the
  // scheduler resolves a league's members from `leagueCompetitionId`.
  const world = {
    clubs: Object.fromEntries(clubs.map((club) => [club.id, club])),
    competitions: Object.fromEntries(competitions.map((entry) => [entry.id, entry])),
  } as unknown as WorldState;

  const fixtures: Fixture[] = [];
  for (const competition of competitions) {
    fixtures.push(...scheduleGroupStage(competition, world, season, rng));
  }
  fixtures.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  // --- Write ---
  write('seasons.json', [
    {
      ...season,
      internationalWindows: season.internationalWindows,
    },
  ]);
  write('competitions.json', competitions);
  write('clubs.json', clubs);
  write('staff.json', staff);
  write(
    'fixtures.json',
    fixtures.map((fixture) => ({
      ...fixture,
      seasonNumber: season.seasonNumber,
      // `date` is derived by loadWorld from realDate, so it is not authored.
      date: undefined,
    })),
  );
  for (const [clubId, players] of Object.entries(playersByClub)) {
    write(join('players', `${clubId}.json`), players);
  }

  const totalPlayers = Object.values(playersByClub).reduce((sum, list) => sum + list.length, 0);
  const knockoutTies = competitions.reduce(
    (sum, competition) =>
      sum + (competition.knockoutStage?.rounds.reduce((n, round) => n + round.ties, 0) ?? 0),
    0,
  );

  console.log(
    `Built ${clubs.length} clubs, ${totalPlayers} players, ${staff.length} staff, ` +
      `${competitions.length} competitions, ${fixtures.length} group fixtures ` +
      `(+${knockoutTies} knockout ties drawn at runtime).`,
  );
  console.log(
    `Season ${season.label}: ${season.startRealDate} to ${season.endRealDate}, ` +
      `${daysBetween(season.startRealDate, season.endRealDate) + 1} days.`,
  );
  // Sorted by id above, so the earliest has to be found rather than read off
  // the front - `champions-cup` sorts before `top14` whatever the calendar says.
  const opener = [...fixtures].sort((a, b) => (a.realDate < b.realDate ? -1 : 1))[0];
  console.log(
    `First competitive fixture: ${opener?.realDate} (game day ${
      opener ? realDateToGameDate(season, opener.realDate).day : '-'
    } of ${daysBetween(season.startRealDate, season.endRealDate) + 1}).`,
  );
}

/** Ties in a knockout round, halving from the first and letting byes in at the second. */
function tiesInRound(knockout: KnockoutSource, index: number): number {
  let entrants = knockout.qualifiers - knockout.byes;
  for (let round = 0; round < index; round++) {
    entrants = entrants / 2 + (round === 0 ? knockout.byes : 0);
  }
  return entrants / 2;
}

main();
