// Assembles the shipped JSON content into a validated WorldState.
//
// World data is content, not code (code style guide §6): everything here
// is parsed through Zod at load time, so a malformed hand-edited JSON file
// fails loudly at startup rather than surfacing as a strange simulation bug
// twenty rounds into a season.
import { realDateToGameDate } from '../engine/season/calendar';
import type { Club, Competition, Fixture, Player, Season, Staff, WorldState } from '../engine/types';
import { assertWorldIntegrity } from '../engine/worldIntegrity';
import {
  clubSchema,
  competitionSchema,
  fixtureSchema,
  playerSchema,
  seasonSchema,
  staffSchema,
} from './schemas';
import clubsJson from './world/clubs.json';
import competitionsJson from './world/competitions.json';
import fixturesJson from './world/fixtures.json';
import seasonsJson from './world/seasons.json';
import staffJson from './world/staff.json';

/**
 * Every squad file, one per club.
 *
 * Globbed rather than listed: there are forty of them, and a per-club import
 * list is a file every new club has to remember to appear in - exactly the kind
 * of thing that goes wrong quietly, leaving a club with an empty squad instead
 * of failing at load. `eager` keeps this a build-time inline, so `loadWorld`
 * stays synchronous and the data still ships as part of the bundle.
 */
const playerModules = import.meta.glob<{ default: unknown[] }>('./world/players/*.json', {
  eager: true,
});

function byId<K extends string, T extends { id: K }>(
  label: string,
  items: readonly T[],
): Record<K, T> {
  const out = {} as Record<K, T>;
  for (const item of items) {
    if (out[item.id]) {
      throw new Error(`Duplicate ${label} id in world data: ${item.id}`);
    }
    out[item.id] = item;
  }
  return out;
}

/**
 * Parses the shipped world data. Throws a ZodError if any file is invalid,
 * or a WorldIntegrityError if the files are individually valid but reference
 * each other inconsistently (e.g. a fixture naming a club that doesn't exist).
 */
export function loadWorld(): WorldState {
  const competitions: Competition[] = competitionsJson.map((raw) => competitionSchema.parse(raw));
  const seasons: Season[] = seasonsJson.map((raw) => seasonSchema.parse(raw));
  const clubs: Club[] = clubsJson.map((raw) => clubSchema.parse(raw));
  const staff: Staff[] = staffJson.map((raw) => staffSchema.parse(raw));
  // Sorted by path so the squad order is the same on every machine - glob order
  // is not guaranteed, and an unstable player order would make world data a
  // source of non-determinism (code style guide §5).
  const players: Player[] = Object.keys(playerModules)
    .sort()
    .flatMap((path) => playerModules[path]?.default ?? [])
    .map((raw) => playerSchema.parse(raw));

  if (players.length === 0) {
    throw new Error('No squad files found in /data/world/players - the world has no players');
  }

  // Fixtures are authored with a real calendar date; the game-clock date is
  // derived here rather than hand-written, so the two cannot disagree.
  // `assertWorldIntegrity` re-checks the pair for saves, which don't come
  // through this path.
  const fixtures: Fixture[] = fixturesJson.map((raw) => {
    const seasonNumber = raw.seasonNumber;
    const season = seasons.find((candidate) => candidate.seasonNumber === seasonNumber);
    if (!season) {
      throw new Error(`Fixture ${raw.id} is in season ${seasonNumber}, which no season file defines`);
    }
    // `seasonNumber` is an authoring aid rather than part of a Fixture; the
    // schema strips it along with anything else it doesn't declare.
    return fixtureSchema.parse({
      ...raw,
      date: realDateToGameDate(season, raw.realDate),
    });
  });

  const world: WorldState = {
    clubs: byId('club', clubs),
    players: byId('player', players),
    staff: byId('staff', staff),
    competitions: byId('competition', competitions),
    seasons: byId('season', seasons),
    fixtures: byId('fixture', fixtures),
    contracts: {},
    matchResults: {},
    negotiationOffers: {},
    scoutReports: {},
    newsItems: {},
    managers: {},
  };

  assertWorldIntegrity(world);
  return world;
}
