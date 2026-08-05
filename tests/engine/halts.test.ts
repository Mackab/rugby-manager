import { describe, expect, it } from 'vitest';
import { MARKET } from '../../src/engine/config';
import { advanceDay, playMatchDay } from '../../src/engine/season/advanceDay';
import { detectHalts } from '../../src/engine/season/halts';
import type {
  ClubId,
  Contract,
  ContractId,
  Halt,
  NegotiationOffer,
  NegotiationOfferId,
  PlayerId,
  WorldState,
} from '../../src/engine/types';
import { buildTestSave } from '../helpers/testWorld';

const MANAGED = 'alpha-league-club-1' as ClubId;

function baseInput(world: WorldState, season: ReturnType<typeof buildTestSave>['season']) {
  return {
    before: world,
    after: world,
    season,
    yesterday: { season: 1, day: 10 },
    today: { season: 1, day: 11 },
    managedClubId: MANAGED,
    seasonEnded: false,
  };
}

function typesOf(halts: Halt[]): string[] {
  return halts.map((halt) => halt.type);
}

describe('detectHalts', () => {
  it('stops for nothing on an uneventful day', () => {
    const { world, season } = buildTestSave({ squadSize: 23 });
    expect(detectHalts(baseInput(world, season))).toHaveLength(0);
  });

  it('reports the season ending', () => {
    const { world, season } = buildTestSave({ squadSize: 23 });
    const halts = detectHalts({ ...baseInput(world, season), seasonEnded: true });
    expect(typesOf(halts)).toEqual(['season-end']);
  });

  describe('injuries', () => {
    function injure(world: WorldState, playerId: PlayerId, days: number): WorldState {
      return {
        ...world,
        players: {
          ...world.players,
          [playerId]: {
            ...world.players[playerId]!,
            injury: { daysRemaining: days, severity: 'moderate' },
          },
        } as WorldState['players'],
      };
    }

    it('stops for one of your own players going down', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const mine = world.clubs[MANAGED]!.squadPlayerIds[0]!;

      const halts = detectHalts({ ...baseInput(world, season), after: injure(world, mine, 30) });

      expect(halts).toEqual([
        { type: 'player-injured', playerId: mine, daysRemaining: 30, severity: 'moderate' },
      ]);
    });

    it("says nothing about another club's injury", () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const theirs = world.clubs['alpha-league-club-2' as ClubId]!.squadPlayerIds[0]!;

      const halts = detectHalts({ ...baseInput(world, season), after: injure(world, theirs, 30) });
      expect(halts).toHaveLength(0);
    });

    it('does not re-report an injury that is merely counting down', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const mine = world.clubs[MANAGED]!.squadPlayerIds[0]!;
      const before = injure(world, mine, 30);
      const after = injure(world, mine, 29);

      expect(detectHalts({ ...baseInput(world, season), before, after })).toHaveLength(0);
    });

    it('reports a man breaking down again when the lay-off lengthens', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const mine = world.clubs[MANAGED]!.squadPlayerIds[0]!;
      const before = injure(world, mine, 5);
      const after = injure(world, mine, 60);

      expect(typesOf(detectHalts({ ...baseInput(world, season), before, after }))).toEqual([
        'player-injured',
      ]);
    });
  });

  describe('offers', () => {
    function offer(
      world: WorldState,
      clubId: ClubId,
      playerId: PlayerId,
      status: NegotiationOffer['status'],
    ): WorldState {
      const base = {
        id: 'offer-1' as NegotiationOfferId,
        subject: { subjectType: 'player' as const, playerId },
        clubId,
        wagePerWeek: 5000,
        lengthSeasons: 3,
        startDate: { season: 2, day: 1 },
        offeredDate: { season: 1, day: 5 },
        responseDeadlineDays: 14,
        responseDueDate: { season: 1, day: 19 },
        decisionDate: { season: 1, day: 11 },
      };
      const full =
        status === 'pending' || status === 'withdrawn'
          ? { ...base, status }
          : status === 'rejected'
            ? { ...base, status, respondedDate: { season: 1, day: 11 }, reason: 'wage' }
            : status === 'signed'
              ? {
                  ...base,
                  status,
                  respondedDate: { season: 1, day: 11 },
                  signedDate: { season: 1, day: 11 },
                }
              : { ...base, status, respondedDate: { season: 1, day: 11 } };

      return {
        ...world,
        negotiationOffers: { 'offer-1': full } as WorldState['negotiationOffers'],
      };
    }

    it('stops when an offer of yours is answered', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const target = world.clubs['beta-league-club-1' as ClubId]!.squadPlayerIds[0]!;

      const halts = detectHalts({
        ...baseInput(world, season),
        before: offer(world, MANAGED, target, 'pending'),
        after: offer(world, MANAGED, target, 'accepted'),
      });

      expect(halts).toEqual([
        { type: 'offer-answered', offerId: 'offer-1', outcome: 'accepted' },
      ]);
    });

    it('stops when an offer of yours is rejected or lapses', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const target = world.clubs['beta-league-club-1' as ClubId]!.squadPlayerIds[0]!;

      for (const outcome of ['rejected', 'expired'] as const) {
        const halts = detectHalts({
          ...baseInput(world, season),
          before: offer(world, MANAGED, target, 'pending'),
          after: offer(world, MANAGED, target, outcome),
        });
        expect(halts).toEqual([{ type: 'offer-answered', offerId: 'offer-1', outcome }]);
      }
    });

    it('stops when one of your own players accepts a rival', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const mine = world.clubs[MANAGED]!.squadPlayerIds[0]!;
      const rival = 'beta-league-club-1' as ClubId;

      const halts = detectHalts({
        ...baseInput(world, season),
        before: offer(world, rival, mine, 'pending'),
        after: offer(world, rival, mine, 'accepted'),
      });

      expect(typesOf(halts)).toEqual(['offer-answered']);
    });

    it("says nothing when a rival's approach to your player fails", () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const mine = world.clubs[MANAGED]!.squadPlayerIds[0]!;
      const rival = 'beta-league-club-1' as ClubId;

      // Keeping him is not news; losing him is.
      const halts = detectHalts({
        ...baseInput(world, season),
        before: offer(world, rival, mine, 'pending'),
        after: offer(world, rival, mine, 'rejected'),
      });

      expect(halts).toHaveLength(0);
    });

    it('ignores two clubs you have nothing to do with', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const theirs = world.clubs['beta-league-club-2' as ClubId]!.squadPlayerIds[0]!;

      const halts = detectHalts({
        ...baseInput(world, season),
        before: offer(world, 'beta-league-club-1' as ClubId, theirs, 'pending'),
        after: offer(world, 'beta-league-club-1' as ClubId, theirs, 'accepted'),
      });

      expect(halts).toHaveLength(0);
    });

    it('does not re-report an offer whose status has not moved', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const target = world.clubs['beta-league-club-1' as ClubId]!.squadPlayerIds[0]!;
      const settled = offer(world, MANAGED, target, 'accepted');

      expect(
        detectHalts({ ...baseInput(world, season), before: settled, after: settled }),
      ).toHaveLength(0);
    });
  });

  describe('contracts entering their final months', () => {
    function contractEnding(world: WorldState, clubId: ClubId, endDay: number): WorldState {
      const playerId = world.clubs[clubId]!.squadPlayerIds[0]!;
      const contract: Contract = {
        id: 'contract-1' as ContractId,
        subject: { subjectType: 'player', playerId },
        clubId,
        wagePerWeek: 4000,
        startDate: { season: 1, day: 1 },
        endDate: { season: 1, day: endDay },
      };
      return { ...world, contracts: { 'contract-1': contract } as WorldState['contracts'] };
    }

    it('fires on the day the deal crosses the approach window', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      // A deal ending on day 200 becomes approachable 180 days out, on day 20.
      const withContract = contractEnding(world, MANAGED, 200);

      const onTheDay = detectHalts({
        ...baseInput(withContract, season),
        after: withContract,
        yesterday: { season: 1, day: 200 - MARKET.approachWindowDays - 1 },
        today: { season: 1, day: 200 - MARKET.approachWindowDays },
      });

      expect(onTheDay).toEqual([{ type: 'contract-expiring', contractId: 'contract-1' }]);
    });

    it('fires exactly once, not on every day afterwards', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const withContract = contractEnding(world, MANAGED, 200);
      const crossed = 200 - MARKET.approachWindowDays;

      const later = detectHalts({
        ...baseInput(withContract, season),
        after: withContract,
        yesterday: { season: 1, day: crossed + 5 },
        today: { season: 1, day: crossed + 6 },
      });

      expect(later).toHaveLength(0);
    });

    it("says nothing about another club's expiring deal", () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const withContract = contractEnding(world, 'beta-league-club-1' as ClubId, 200);
      const crossed = 200 - MARKET.approachWindowDays;

      const halts = detectHalts({
        ...baseInput(withContract, season),
        after: withContract,
        yesterday: { season: 1, day: crossed - 1 },
        today: { season: 1, day: crossed },
      });

      expect(halts).toHaveLength(0);
    });
  });

  describe('international windows', () => {
    it('fires when a window opens', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const window = season.internationalWindows[0]!;

      const halts = detectHalts({
        ...baseInput(world, season),
        yesterday: { season: 1, day: window.startDay - 1 },
        today: { season: 1, day: window.startDay },
      });

      expect(halts).toEqual([
        { type: 'international-window', window: window.name, edge: 'start' },
      ]);
    });

    it('fires again when it closes, because the squad comes back', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const window = season.internationalWindows[0]!;

      const halts = detectHalts({
        ...baseInput(world, season),
        yesterday: { season: 1, day: window.endDay },
        today: { season: 1, day: window.endDay + 1 },
      });

      expect(halts).toEqual([{ type: 'international-window', window: window.name, edge: 'end' }]);
    });

    it('stays quiet in the middle of a window', () => {
      const { world, season } = buildTestSave({ squadSize: 23 });
      const window = season.internationalWindows[0]!;

      const halts = detectHalts({
        ...baseInput(world, season),
        yesterday: { season: 1, day: window.startDay + 1 },
        today: { season: 1, day: window.startDay + 2 },
      });

      expect(halts).toHaveLength(0);
    });
  });

  it('puts the match day first when several things happen at once', () => {
    const { world, season } = buildTestSave({ squadSize: 23 });
    const fixture = Object.values(world.fixtures).find(
      (candidate) =>
        candidate?.homeClubId === MANAGED || candidate?.awayClubId === MANAGED,
    )!;
    const window = season.internationalWindows[0]!;

    const halts = detectHalts({
      ...baseInput(world, season),
      ownFixture: fixture,
      yesterday: { season: 1, day: window.startDay - 1 },
      today: { season: 1, day: window.startDay },
      seasonEnded: true,
    });

    expect(typesOf(halts)).toEqual(['own-match-day', 'international-window', 'season-end']);
  });
});

describe('halts through the day loop', () => {
  it('records the halts on the save, so a reload lands back on them', () => {
    const { save, season } = buildTestSave({ squadSize: 23 });
    const window = season.internationalWindows[0]!;

    let current = save;
    for (let day = 1; day < window.startDay; day++) {
      const advanced = advanceDay(current, { managedClubId: MANAGED });
      current =
        advanced.save.currentDate.day === current.currentDate.day
          ? { ...advanced.save, world: markOwnFixturePlayed(advanced.save.world) }
          : advanced.save;
    }

    const opening = advanceDay(current, { managedClubId: MANAGED });
    expect(opening.save.halts).toEqual(opening.halts);
    expect(typesOf(opening.halts)).toContain('international-window');
  });
});

describe('halts raised on the managed club match day', () => {
  /** A halt of a kind only `advanceDay` can raise - no match produces one. */
  const offerAnswered: Halt = {
    type: 'offer-answered',
    offerId: 'offer-test' as NegotiationOfferId,
    outcome: 'accepted',
  };

  /** A save parked on the managed club's first match day, with other news on it. */
  function onMatchDay(): ReturnType<typeof buildTestSave>['save'] {
    const { save, world } = buildTestSave({ squadSize: 33, seed: 4 });
    const own = Object.values(world.fixtures)
      .filter(
        (fixture) =>
          fixture !== undefined &&
          (fixture.homeClubId === MANAGED || fixture.awayClubId === MANAGED),
      )
      .sort((a, b) => a!.date.day - b!.date.day)[0]!;

    let current = save;
    for (let day = 1; day <= own.date.day; day++) {
      current = advanceDay(current, { managedClubId: MANAGED }).save;
    }
    expect(typesOf(current.halts)).toContain('own-match-day');

    // The market and the calendar run inside `advanceDay`, so their news is
    // already settled in the world by the time the match is played. Standing one
    // in explicitly is the only way to hold that constant across seeds.
    return { ...current, halts: [...current.halts, offerAnswered] };
  }

  it('keeps the rest of the day when the match is played', () => {
    // `playMatchDay` recomputes halts by diffing the world across the match, and
    // the day's other news is not in that diff - the market ran hours ago, so an
    // offer answered this morning is settled in `before` and can never re-fire.
    // Replacing rather than merging dropped it, on the one day of the week the
    // manager is guaranteed to be looking at the screen.
    const played = playMatchDay(onMatchDay(), { managedClubId: MANAGED });

    expect(played.halts).toContainEqual(offerAnswered);
    // The match has been played, so that particular halt is now stale.
    expect(typesOf(played.halts)).not.toContain('own-match-day');
    expect(played.save.halts).toEqual(played.halts);
  });

  it('keeps the rest of the day when the clock is pressed again instead', () => {
    // The other way past a match day is to press advance again, which re-raises
    // the match-day halt. That path replaced the day's halts outright too.
    const blocked = advanceDay(onMatchDay(), { managedClubId: MANAGED });

    expect(blocked.halts).toContainEqual(offerAnswered);
    expect(typesOf(blocked.halts)).toContain('own-match-day');
  });

  it('raises one halt per piece of news, however often it is merged', () => {
    const once = advanceDay(onMatchDay(), { managedClubId: MANAGED });
    const twice = advanceDay(once.save, { managedClubId: MANAGED });

    expect(twice.halts).toEqual(once.halts);
  });
});

/** Marks the managed club's pending fixture played, to unblock a test loop. */
function markOwnFixturePlayed(world: WorldState): WorldState {
  const fixtures = { ...world.fixtures };
  for (const [id, fixture] of Object.entries(world.fixtures)) {
    if (
      fixture &&
      fixture.status === 'scheduled' &&
      (fixture.homeClubId === MANAGED || fixture.awayClubId === MANAGED)
    ) {
      fixtures[id as keyof typeof fixtures] = { ...fixture, status: 'postponed' };
    }
  }
  return { ...world, fixtures };
}
