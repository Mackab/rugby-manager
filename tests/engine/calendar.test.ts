import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import {
  CalendarError,
  daysBetween,
  gameDateToRealDate,
  isAwayOnInternationalDuty,
  isInternationalWindow,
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
    expect(() => realDateToGameDate(season, '2025-07-31')).toThrow(CalendarError);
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
