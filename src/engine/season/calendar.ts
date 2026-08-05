// Converting between the game clock and the real calendar.
//
// Fixtures mirror the real fixture list (design brief v2), but the clock runs
// on `GameDate.day` - a plain integer offset from the season's first day. Day
// 1 is the start of pre-season, two months before the opener, because that is
// where a playthrough begins.
//
// The arithmetic is done on integers rather than JS Date. Style guide §4
// reserves Date for real-world save timestamps, and going through it here
// would drag in timezone behaviour that could shift a fixture across a day
// boundary depending on where the machine is.
import type { GameDate, RealDate, Season, WorldState } from '../types';

/** Every season the world knows about, keyed by id - as a `WorldState` holds them. */
export type SeasonsById = WorldState['seasons'];

/**
 * Length assumed for a season the world has no record of.
 *
 * Contracts routinely run past the last authored season - a four-year deal
 * signed in the only season that ships ends in season 5 - so day arithmetic
 * has to be able to measure across years nobody has written yet. A nominal
 * year is the honest answer; once those seasons exist as data, their real
 * lengths are used instead.
 */
export const NOMINAL_SEASON_DAYS = 365;

/**
 * Days since 1970-01-01 for a proleptic Gregorian date.
 * Howard Hinnant's days_from_civil - exact integer arithmetic, no Date.
 */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** The inverse of `daysFromCivil`. */
function civilFromDays(days: number): { year: number; month: number; day: number } {
  const z = days + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  return { year: y + (month <= 2 ? 1 : 0), month, day };
}

export class CalendarError extends Error {}

function parseRealDate(date: RealDate): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) {
    throw new CalendarError(`Not an ISO calendar date: ${date}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new CalendarError(`Not a valid calendar date: ${date}`);
  }

  const epochDay = daysFromCivil(year, month, day);
  // Round-trip guards against dates that parse but don't exist, like 2025-02-30.
  const civil = civilFromDays(epochDay);
  if (civil.year !== year || civil.month !== month || civil.day !== day) {
    throw new CalendarError(`No such calendar date: ${date}`);
  }
  return epochDay;
}

function formatRealDate(epochDay: number): RealDate {
  const { year, month, day } = civilFromDays(epochDay);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}

/** Whole days from `from` to `to`; negative if `to` is earlier. */
export function daysBetween(from: RealDate, to: RealDate): number {
  return parseRealDate(to) - parseRealDate(from);
}

/** The game date a real calendar date falls on within a season. */
export function realDateToGameDate(season: Season, realDate: RealDate): GameDate {
  const offset = daysBetween(season.startRealDate, realDate);
  if (offset < 0) {
    throw new CalendarError(
      `${realDate} falls before season ${season.label} begins (${season.startRealDate})`,
    );
  }
  return { season: season.seasonNumber, day: offset + 1 };
}

/** The real calendar date a game day falls on. */
export function gameDateToRealDate(season: Season, date: GameDate): RealDate {
  if (date.season !== season.seasonNumber) {
    throw new CalendarError(
      `Game date is in season ${date.season}, but ${season.label} is season ${season.seasonNumber}`,
    );
  }
  return formatRealDate(parseRealDate(season.startRealDate) + date.day - 1);
}

/** Total days the season spans, inclusive of both ends. */
export function seasonLengthInDays(season: Season): number {
  return daysBetween(season.startRealDate, season.endRealDate) + 1;
}

/** Days in a numbered season, falling back to a nominal year if it isn't authored. */
function lengthOfSeasonNumber(seasons: SeasonsById, seasonNumber: number): number {
  for (const season of Object.values(seasons)) {
    if (season && season.seasonNumber === seasonNumber) {
      return seasonLengthInDays(season);
    }
  }
  return NOMINAL_SEASON_DAYS;
}

/**
 * A game date flattened to a single day number, so two dates in different
 * seasons can be compared and subtracted.
 *
 * The origin (day 1 of season 0) is arbitrary and never leaves this module -
 * only differences are meaningful, which is why this is not exported.
 */
function absoluteDay(seasons: SeasonsById, date: GameDate): number {
  let total = 0;
  for (let season = 0; season < date.season; season++) {
    total += lengthOfSeasonNumber(seasons, season);
  }
  return total + date.day - 1;
}

/** Whole days from `from` to `to`, across season boundaries. Negative if `to` is earlier. */
export function daysBetweenGameDates(seasons: SeasonsById, from: GameDate, to: GameDate): number {
  return absoluteDay(seasons, to) - absoluteDay(seasons, from);
}

/**
 * `days` after `date`, rolling into the next season rather than running off the
 * end of this one. Naive `day + days` arithmetic invents a day 400 for anything
 * counted from late in a season, which then converts to a real date outside it.
 */
export function addGameDays(seasons: SeasonsById, date: GameDate, days: number): GameDate {
  let season = date.season;
  let day = date.day + days;

  while (day > lengthOfSeasonNumber(seasons, season)) {
    day -= lengthOfSeasonNumber(seasons, season);
    season += 1;
  }
  while (day < 1) {
    if (season === 0) {
      throw new CalendarError(`Cannot count ${days} days back from season 0, day ${date.day}`);
    }
    season -= 1;
    day += lengthOfSeasonNumber(seasons, season);
  }

  return { season, day };
}

/** True when `a` falls on or after `b`. */
export function isOnOrAfter(a: GameDate, b: GameDate): boolean {
  return a.season > b.season || (a.season === b.season && a.day >= b.day);
}

/** Whether a game day falls inside one of the season's international windows. */
export function isInternationalWindow(season: Season, date: GameDate): boolean {
  if (date.season !== season.seasonNumber) {
    return false;
  }
  return season.internationalWindows.some(
    (window) => date.day >= window.startDay && date.day <= window.endDay,
  );
}

/**
 * Whether a player is unavailable to his club on a given day because his union
 * has him. Clubs release eligible players for the run-up to tournaments, while
 * the leagues keep playing - which is what makes squad depth matter.
 */
export function isAwayOnInternationalDuty(
  season: Season,
  date: GameDate,
  player: { internationalEligibility: string | null },
): boolean {
  return player.internationalEligibility !== null && isInternationalWindow(season, date);
}
