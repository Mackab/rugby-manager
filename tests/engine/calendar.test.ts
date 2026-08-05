import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import {
  addGameDays,
  CalendarError,
  daysBetween,
  daysBetweenGameDates,
  gameDateToRealDate,
  isAwayOnInternationalDuty,
  isInternationalWindow,
  isOnOrAfter,
  NOMINAL_SEASON_DAYS,
  realDateToGameDate,
  seasonLengthInDays,
} from '../../src/engine/season/calendar';
import type { Season } from '../../src/engine/types';

const world = loadWorld();
const season = Object.values(world.seasons).find((s) => s !== undefined) as Season;

describe('daysBetween', () => {
  it('counts plain intervals', () => {
    expect(daysBetween('2025-08-01', '2025-08-02')).toBe(1);
    expect(daysBetween('2025-08-01', '2025-08-01')).toBe(0);
    expect(daysBetween('2025-08-02', '2025-08-01')).toBe(-1);
  });

  it('crosses month and year boundaries', () => {
    expect(daysBetween('2025-08-31', '2025-09-01')).toBe(1);
    expect(daysBetween('2025-12-31', '2026-01-01')).toBe(1);
  });

  it('handles leap years', () => {
    // 2024 is a leap year, 2025 is not.
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2);
    expect(daysBetween('2025-02-28', '2025-03-01')).toBe(1);
    expect(daysBetween('2024-01-01', '2025-01-01')).toBe(366);
    expect(daysBetween('2025-01-01', '2026-01-01')).toBe(365);
  });

  it('rejects dates that look valid but do not exist', () => {
    expect(() => daysBetween('2025-08-01', '2025-02-30')).toThrow(CalendarError);
    expect(() => daysBetween('2025-08-01', '2025-13-01')).toThrow(CalendarError);
    expect(() => daysBetween('2025-08-01', 'not-a-date')).toThrow(CalendarError);
  });
});

describe('game date <-> real date', () => {
  it('anchors day 1 to the season start', () => {
    expect(gameDateToRealDate(season, { season: season.seasonNumber, day: 1 })).toBe(
      season.startRealDate,
    );
    expect(realDateToGameDate(season, season.startRealDate)).toEqual({
      season: season.seasonNumber,
      day: 1,
    });
  });

  it('round-trips every day of the season', () => {
    for (let day = 1; day <= seasonLengthInDays(season); day++) {
      const date = { season: season.seasonNumber, day };
      expect(realDateToGameDate(season, gameDateToRealDate(season, date))).toEqual(date);
    }
  });

  it('refuses a date before the season begins', () => {
    // Derived from the season rather than hardcoded, so moving the shipped
    // calendar is a content change and not a test failure.
    const dayBefore = gameDateToRealDate(season, { season: season.seasonNumber, day: 1 });
    const epoch = Date.UTC(
      Number(dayBefore.slice(0, 4)),
      Number(dayBefore.slice(5, 7)) - 1,
      Number(dayBefore.slice(8, 10)),
    );
    const before = new Date(epoch - 86_400_000).toISOString().slice(0, 10);

    expect(() => realDateToGameDate(season, before)).toThrow(CalendarError);
  });

  it('refuses a game date from another season', () => {
    expect(() =>
      gameDateToRealDate(season, { season: season.seasonNumber + 1, day: 1 }),
    ).toThrow(CalendarError);
  });
});

describe('international windows', () => {
  it('are ordered and do not overlap', () => {
    const windows = [...season.internationalWindows].sort((a, b) => a.startDay - b.startDay);
    for (const [index, window] of windows.entries()) {
      const previous = windows[index - 1];
      expect(window.startDay).toBeLessThanOrEqual(window.endDay);
      if (previous) {
        expect(window.startDay).toBeGreaterThan(previous.endDay);
      }
    }
  });

  it('sit inside the season', () => {
    const length = seasonLengthInDays(season);
    for (const window of season.internationalWindows) {
      expect(window.startDay).toBeGreaterThanOrEqual(1);
      expect(window.endDay).toBeLessThanOrEqual(length);
    }
  });

  it('are inclusive of both boundary days', () => {
    const [window] = season.internationalWindows;
    expect(window).toBeDefined();

    const { startDay, endDay } = window!;
    const on = (day: number) => isInternationalWindow(season, { season: season.seasonNumber, day });

    expect(on(startDay)).toBe(true);
    expect(on(endDay)).toBe(true);
    expect(on(startDay - 1)).toBe(false);
    expect(on(endDay + 1)).toBe(false);
  });

  it('only releases players who actually have a union', () => {
    const [window] = season.internationalWindows;
    const date = { season: season.seasonNumber, day: window!.startDay };

    expect(isAwayOnInternationalDuty(season, date, { internationalEligibility: 'Ireland' })).toBe(
      true,
    );
    expect(isAwayOnInternationalDuty(season, date, { internationalEligibility: null })).toBe(false);
  });

  it('releases nobody outside a window', () => {
    const outside = { season: season.seasonNumber, day: 1 };
    expect(isInternationalWindow(season, outside)).toBe(false);
    expect(
      isAwayOnInternationalDuty(season, outside, { internationalEligibility: 'Ireland' }),
    ).toBe(false);
  });
});

describe('game-date arithmetic', () => {
  const seasons = world.seasons;
  const length = seasonLengthInDays(season);

  it('counts days within a season', () => {
    expect(daysBetweenGameDates(seasons, { season: 1, day: 10 }, { season: 1, day: 40 })).toBe(30);
    expect(daysBetweenGameDates(seasons, { season: 1, day: 40 }, { season: 1, day: 10 })).toBe(-30);
  });

  it('counts across the season boundary using the real season length', () => {
    expect(daysBetweenGameDates(seasons, { season: 1, day: 1 }, { season: 2, day: 1 })).toBe(length);
  });

  it('measures unauthored future seasons at a nominal year', () => {
    // Contracts routinely outlast the seasons that ship as data - a four-year
    // deal signed in the only authored season ends in season 5.
    expect(daysBetweenGameDates(seasons, { season: 2, day: 1 }, { season: 3, day: 1 })).toBe(
      NOMINAL_SEASON_DAYS,
    );
  });

  it('rolls into the next season instead of inventing a day 400', () => {
    const late = { season: 1, day: length - 5 };
    expect(addGameDays(seasons, late, 10)).toEqual({ season: 2, day: 5 });
    // And back again, so the two are inverses.
    expect(addGameDays(seasons, { season: 2, day: 5 }, -10)).toEqual(late);
  });

  it('leaves a date alone when nothing is added', () => {
    expect(addGameDays(seasons, { season: 1, day: 200 }, 0)).toEqual({ season: 1, day: 200 });
  });

  it('refuses to count back past the start of time', () => {
    expect(() => addGameDays(seasons, { season: 0, day: 1 }, -1)).toThrow(CalendarError);
  });

  it('orders dates across seasons', () => {
    expect(isOnOrAfter({ season: 2, day: 1 }, { season: 1, day: 300 })).toBe(true);
    expect(isOnOrAfter({ season: 1, day: 300 }, { season: 1, day: 300 })).toBe(true);
    expect(isOnOrAfter({ season: 1, day: 299 }, { season: 1, day: 300 })).toBe(false);
  });
});

describe('shipped season data', () => {
  it('runs across a real 2025/26 calendar', () => {
    expect(season.label).toBe('2025/26');
    expect(season.startRealDate < season.endRealDate).toBe(true);
    // Roughly a rugby season: pre-season through to a June final.
    expect(seasonLengthInDays(season)).toBeGreaterThan(300);
  });

  it('places every fixture on the day its real date says', () => {
    for (const fixture of Object.values(world.fixtures)) {
      expect(gameDateToRealDate(season, fixture!.date)).toBe(fixture!.realDate);
    }
  });
});
