import { describe, expect, it } from 'vitest';
import { loadWorld } from '../../src/data/loadWorld';
import {
  calculateTeamRatings,
  isForwardPosition,
  scaleRatingsForNumbers,
  selectMatchdaySquad,
  simulateMatch,
  STARTING_POSITIONS,
} from '../../src/engine/match';
import { createRng } from '../../src/engine/rng';
import { MATCH, MATCH_PHASE_CHECKPOINTS, SCORING } from '../../src/engine/config';

const SIN_BIN_MINUTES = MATCH.sinBinMinutes;
import type {
  ClubId,
  Fixture,
  FixtureId,
  MatchEvent,
  PlayerId,
  WorldState,
} from '../../src/engine/types';

const world = loadWorld();

const fixture: Fixture = {
  id: 'fx-leinster-munster-r1' as FixtureId,
  competitionId: world.clubs['leinster' as ClubId]!.leagueCompetitionId,
  round: 1,
  date: { season: 1, day: 1 },
  homeClubId: 'leinster' as ClubId,
  awayClubId: 'munster' as ClubId,
  status: 'scheduled',
  resultId: null,
};

function simulate(seed: number) {
  return simulateMatch(fixture, world, createRng(seed));
}

/** Recomputes the score from the event log, independent of the box score. */
function scoreFromEvents(events: MatchEvent[], clubId: string): number {
  let score = 0;
  for (const event of events) {
    switch (event.type) {
      case 'try':
        if (event.teamClubId === clubId) score += SCORING.try;
        break;
      case 'conversion':
        if (event.teamClubId === clubId && event.successful) score += SCORING.conversion;
        break;
      case 'penaltyGoal':
        if (event.teamClubId === clubId && event.successful) score += SCORING.penaltyGoal;
        break;
      case 'dropGoal':
        if (event.teamClubId === clubId) score += SCORING.dropGoal;
        break;
      default:
        break;
    }
  }
  return score;
}

describe('selectMatchdaySquad', () => {
  it('picks 15 starters and a bench without reusing a player', () => {
    const squad = selectMatchdaySquad(world.clubs['leinster' as ClubId]!, world);

    expect(squad.starters).toHaveLength(15);
    expect(squad.bench.length).toBeGreaterThan(0);

    const ids = [...squad.starters, ...squad.bench].map((s) => s.player.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never selects an injured player', () => {
    for (const club of Object.values(world.clubs)) {
      const squad = selectMatchdaySquad(club!, world);
      for (const { player } of [...squad.starters, ...squad.bench]) {
        expect(player.injury.status).toBe('fit');
      }
    }
  });

  it('fills every jersey with a player who actually plays there', () => {
    // Positional fit has to beat raw ability, or a great winger ends up at 7.
    for (const club of Object.values(world.clubs)) {
      const squad = selectMatchdaySquad(club!, world);
      for (const { player, position } of squad.starters) {
        expect(player.positions).toContain(position);
      }
    }
  });

  it('assigns the jerseys in shirt-number order', () => {
    const squad = selectMatchdaySquad(world.clubs['leinster' as ClubId]!, world);
    expect(squad.starters.map((s) => s.position)).toEqual([...STARTING_POSITIONS]);
  });

  it('fields exactly eight forwards', () => {
    for (const club of Object.values(world.clubs)) {
      const squad = selectMatchdaySquad(club!, world);
      const forwards = squad.starters.filter((s) => isForwardPosition(s.position));
      expect(forwards).toHaveLength(8);
    }
  });

  it('is deterministic', () => {
    const club = world.clubs['munster' as ClubId]!;
    expect(selectMatchdaySquad(club, world)).toEqual(selectMatchdaySquad(club, world));
  });
});

describe('calculateTeamRatings', () => {
  it('produces ratings on a 0-100 scale', () => {
    const { starters } = selectMatchdaySquad(world.clubs['toulouse' as ClubId]!, world);
    const ratings = calculateTeamRatings(starters);

    for (const value of Object.values(ratings)) {
      expect(value).toBeGreaterThan(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });

  it('copes with an empty squad rather than producing NaN', () => {
    const ratings = calculateTeamRatings([]);
    for (const value of Object.values(ratings)) {
      expect(Number.isNaN(value)).toBe(false);
    }
  });

  it('makes a short-handed side weaker, not merely equal on averages', () => {
    const { starters } = selectMatchdaySquad(world.clubs['leinster' as ClubId]!, world);
    const full = calculateTeamRatings(starters);

    // The same players, but only four of them on the field.
    const shortHanded = scaleRatingsForNumbers(full, 4);
    expect(shortHanded.attack).toBeLessThan(full.attack);
    expect(shortHanded.defence).toBeLessThan(full.defence);
    expect(shortHanded.setPiece).toBeLessThan(full.setPiece);

    // Fifteen on the field is unscaled.
    expect(scaleRatingsForNumbers(full, 15).attack).toBeCloseTo(full.attack, 6);
  });

  it('splits the pack from the backline by assigned jersey, not listed position', () => {
    const { starters } = selectMatchdaySquad(world.clubs['leinster' as ClubId]!, world);
    const ratings = calculateTeamRatings(starters);

    // Move a specialist winger into the back row and the set piece should
    // notice, because he now packs down regardless of his profile.
    const winger = starters.find((s) => s.position === 'W')!;
    const withWingerInPack = starters.map((s) =>
      s.player.id === winger.player.id ? { ...s, position: 'FL' as const } : s,
    );

    expect(calculateTeamRatings(withWingerInPack).setPiece).not.toBeCloseTo(ratings.setPiece, 6);
  });
});

describe('simulateMatch', () => {
  it('is deterministic for the same seed and divergent across seeds', () => {
    expect(simulate(1)).toEqual(simulate(1));

    const scores = new Set(
      [1, 2, 3, 4, 5].map((seed) => {
        const ft = simulate(seed).phaseScores.at(-1)!;
        return `${ft.homeScore}-${ft.awayScore}`;
      }),
    );
    expect(scores.size).toBeGreaterThan(1);
  });

  it('derives the box score from the event log without disagreeing with it', () => {
    for (let seed = 0; seed < 50; seed++) {
      const result = simulate(seed);
      const ft = result.phaseScores.at(-1)!;

      expect(ft.homeScore).toBe(scoreFromEvents(result.events, fixture.homeClubId));
      expect(ft.awayScore).toBe(scoreFromEvents(result.events, fixture.awayClubId));

      const homeTries = result.events.filter(
        (e) => e.type === 'try' && e.teamClubId === fixture.homeClubId,
      ).length;
      expect(result.home.tries).toBe(homeTries);
    }
  });

  it('emits an ordered event log bookended by kickoff and fulltime', () => {
    const { events } = simulate(7);

    expect(events[0]!.type).toBe('kickoff');
    expect(events.at(-1)!.type).toBe('fulltime');
    expect(events.some((e) => e.type === 'halftime')).toBe(true);

    const minutes = events.map((e) => e.minute);
    expect([...minutes].sort((a, b) => a - b)).toEqual(minutes);
  });

  it('declares its phase checkpoints in chronological order', () => {
    // These used to live in an object, where JS sorts integer-like keys
    // ('20', '60') ahead of string ones ('HT') and hands them back out of
    // sequence. Staged reveal replays them in order, so the order is the
    // contract.
    const minutes = MATCH_PHASE_CHECKPOINTS.map((c) => c.fraction * MATCH.matchMinutes);
    expect([...minutes].sort((a, b) => a - b)).toEqual(minutes);
    expect(MATCH_PHASE_CHECKPOINTS.map((c) => c.phase)).toEqual(['20', 'HT', '60']);
  });

  it('reports all four staged-reveal phases, never going backwards', () => {
    const { phaseScores } = simulate(11);

    expect(phaseScores.map((p) => p.phase)).toEqual(['20', 'HT', '60', 'FT']);
    for (let i = 1; i < phaseScores.length; i++) {
      expect(phaseScores[i]!.homeScore).toBeGreaterThanOrEqual(phaseScores[i - 1]!.homeScore);
      expect(phaseScores[i]!.awayScore).toBeGreaterThanOrEqual(phaseScores[i - 1]!.awayScore);
    }
  });

  it('keeps box-score internals self-consistent', () => {
    for (let seed = 0; seed < 25; seed++) {
      const result = simulate(seed);

      for (const stats of [result.home, result.away]) {
        expect(stats.conversions).toBeLessThanOrEqual(stats.tries);
        expect(stats.scrumsWon).toBeLessThanOrEqual(stats.scrumsTotal);
        expect(stats.lineoutsWon).toBeLessThanOrEqual(stats.lineoutsTotal);
      }

      expect(result.home.possessionPercent + result.away.possessionPercent).toBeCloseTo(100, 1);
      expect(result.home.territoryPercent + result.away.territoryPercent).toBeCloseTo(100, 1);
    }
  });

  it('rates every player who started, within bounds', () => {
    const result = simulate(3);
    const starters = [
      ...selectMatchdaySquad(world.clubs[fixture.homeClubId]!, world).starters,
      ...selectMatchdaySquad(world.clubs[fixture.awayClubId]!, world).starters,
    ];

    for (const { player } of starters) {
      const rating = result.playerRatings[player.id];
      expect(rating).toBeDefined();
      expect(rating!).toBeGreaterThanOrEqual(1);
      expect(rating!).toBeLessThanOrEqual(10);
    }
  });

  it('only reports injuries that appear in the event log, with no duplicates', () => {
    for (let seed = 0; seed < 30; seed++) {
      const result = simulate(seed);
      const fromEvents = result.events
        .filter((e) => e.type === 'injury')
        .map((e) => (e.type === 'injury' ? e.playerId : ''));

      expect(new Set(result.injuriesGenerated).size).toBe(result.injuriesGenerated.length);
      for (const id of result.injuriesGenerated) {
        expect(fromEvents).toContain(id);
      }
    }
  });

  it('takes a carded player off the field for the rest of his sanction', () => {
    // A red-carded player must not keep contributing; a yellow-carded one must
    // not contribute during his ten minutes off.
    for (let seed = 0; seed < 400; seed++) {
      const { events } = simulate(seed);

      for (const [index, event] of events.entries()) {
        if (event.type !== 'card') {
          continue;
        }
        const banUntil =
          event.card === 'red' ? Number.POSITIVE_INFINITY : event.minute + SIN_BIN_MINUTES;

        for (const later of events.slice(index + 1)) {
          if (later.minute >= banUntil) {
            break;
          }
          const involved =
            (later.type === 'try' && later.scorerId === event.playerId) ||
            ((later.type === 'conversion' ||
              later.type === 'penaltyGoal' ||
              later.type === 'dropGoal') &&
              later.kickerId === event.playerId);
          expect(involved).toBe(false);
        }
      }
    }
  });

  it('never sends the same player off twice', () => {
    for (let seed = 0; seed < 400; seed++) {
      const { events } = simulate(seed);
      const sentOff = new Set<string>();
      for (const event of events) {
        if (event.type === 'card' && event.card === 'red') {
          expect(sentOff.has(event.playerId)).toBe(false);
          sentOff.add(event.playerId);
        }
      }
    }
  });

  it('brings a replacement on when a player is injured', () => {
    for (let seed = 0; seed < 200; seed++) {
      const { events } = simulate(seed);
      const injuries = events.filter((e) => e.type === 'injury');
      const subs = events.filter((e) => e.type === 'substitution');

      // Every substitution here is injury-driven, and matches an injury for
      // the same player at the same minute.
      for (const sub of subs) {
        if (sub.type !== 'substitution') continue;
        expect(
          injuries.some(
            (i) => i.type === 'injury' && i.playerId === sub.playerOffId && i.minute === sub.minute,
          ),
        ).toBe(true);
      }
      expect(subs.length).toBeLessThanOrEqual(injuries.length);
    }
  });

  it('rates everyone who took the field, including replacements who left it', () => {
    // A replacement who came on and was then carded used to vanish from the
    // ratings entirely, because collection read the XV plus whoever happened
    // to still be on the pitch at full time.
    for (let seed = 0; seed < 1000; seed++) {
      const result = simulate(seed);
      const appeared = new Set<string>();
      for (const event of result.events) {
        switch (event.type) {
          case 'substitution':
            appeared.add(event.playerOnId);
            break;
          case 'try':
            appeared.add(event.scorerId);
            break;
          case 'card':
          case 'injury':
            appeared.add(event.playerId);
            break;
          default:
            break;
        }
      }

      for (const id of appeared) {
        expect(result.playerRatings[id as PlayerId]).toBeDefined();
      }
    }
  });

  it('costs a side possession when it is reduced to fourteen', () => {
    // Cards must cost field position too, not only defensive quality.
    const evenSquads = selectMatchdaySquad(world.clubs[fixture.homeClubId]!, world);
    const full = calculateTeamRatings(evenSquads.starters);
    const short = scaleRatingsForNumbers(full, 14);

    expect(short.attack + short.setPiece).toBeLessThan(full.attack + full.setPiece);
  });

  it('separates territory from possession', () => {
    // Territory used to be a byte-for-byte copy of possession because the
    // rating behind it saturated for every club.
    const differing = Array.from({ length: 100 }, (_, seed) => simulate(seed)).filter(
      (r) => r.home.territoryPercent !== r.home.possessionPercent,
    );
    expect(differing.length).toBeGreaterThan(0);
  });

  it('throws when a fixture names a club that is not in the world', () => {
    const orphan = { ...fixture, awayClubId: 'barbarians' as ClubId };
    expect(() => simulateMatch(orphan, world, createRng(1))).toThrow(/missing from the world/i);
  });

  it('still produces a match when a club has nobody available', () => {
    const emptyWorld: WorldState = {
      ...world,
      clubs: {
        ...world.clubs,
        [fixture.awayClubId]: { ...world.clubs[fixture.awayClubId]!, squadPlayerIds: [] },
      },
    };

    const result = simulateMatch(fixture, emptyWorld, createRng(1));
    const ft = result.phaseScores.at(-1)!;

    expect(ft.awayScore).toBe(0);
    expect(ft.homeScore).toBeGreaterThan(0);
  });
});

// The canary the code style guide asks for (§9): statistical sanity over many
// simulations, so a tuning change that makes rugby scores implausible fails
// loudly rather than quietly skewing a whole season.
describe('simulateMatch statistical sanity over 1,000 matches', () => {
  const results = Array.from({ length: 1000 }, (_, seed) => simulate(seed));
  const finals = results.map((r) => r.phaseScores.at(-1)!);
  const allScores = finals.flatMap((f) => [f.homeScore, f.awayScore]);
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

  it('produces plausible average scores', () => {
    const average = mean(allScores);
    expect(average).toBeGreaterThan(12);
    expect(average).toBeLessThan(40);
  });

  it('produces plausible try counts', () => {
    const tries = mean(results.flatMap((r) => [r.home.tries, r.away.tries]));
    expect(tries).toBeGreaterThan(1.5);
    expect(tries).toBeLessThan(6);
  });

  it('almost never produces a scoreless or absurd blowout scoreline', () => {
    const shutouts = allScores.filter((score) => score === 0).length / allScores.length;
    const absurd = allScores.filter((score) => score > 80).length / allScores.length;

    expect(shutouts).toBeLessThan(0.05);
    expect(absurd).toBeLessThan(0.01);
  });

  it('gives home advantage a real but non-decisive edge', () => {
    const homeWins = finals.filter((f) => f.homeScore > f.awayScore).length / finals.length;
    expect(homeWins).toBeGreaterThan(0.5);
    expect(homeWins).toBeLessThan(0.8);
  });

  it('keeps draws rare, as they are in rugby', () => {
    const draws = finals.filter((f) => f.homeScore === f.awayScore).length / finals.length;
    expect(draws).toBeLessThan(0.08);
  });

  it('keeps cards uncommon', () => {
    const cards = mean(
      results.map((r) => r.home.yellowCards + r.home.redCards + r.away.yellowCards + r.away.redCards),
    );
    expect(cards).toBeGreaterThan(0);
    expect(cards).toBeLessThan(3);
  });
});
