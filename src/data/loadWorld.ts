// Assembles the shipped JSON content into a validated WorldState.
//
// World data is content, not code (code style guide §6): everything here
// is parsed through Zod at load time, so a malformed hand-edited JSON file
// fails loudly at startup rather than surfacing as a strange simulation bug
// twenty rounds into a season.
import type { Club, Competition, Fixture, Player, Staff, WorldState } from '../engine/types';
import { assertWorldIntegrity } from '../engine/worldIntegrity';
import { clubSchema, competitionSchema, fixtureSchema, playerSchema, staffSchema } from './schemas';
import clubsJson from './world/clubs.json';
import competitionsJson from './world/competitions.json';
import fixturesJson from './world/fixtures.json';
import leinsterPlayersJson from './world/players/leinster.json';
import munsterPlayersJson from './world/players/munster.json';
import toulousePlayersJson from './world/players/toulouse.json';
import staffJson from './world/staff.json';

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
 * or a plain Error if the files are individually valid but reference each
 * other inconsistently (e.g. a fixture naming a club that doesn't exist).
 */
export function loadWorld(): WorldState {
  const competitions: Competition[] = competitionsJson.map((raw) => competitionSchema.parse(raw));
  const clubs: Club[] = clubsJson.map((raw) => clubSchema.parse(raw));
  const staff: Staff[] = staffJson.map((raw) => staffSchema.parse(raw));
  const players: Player[] = [
    ...leinsterPlayersJson,
    ...munsterPlayersJson,
    ...toulousePlayersJson,
  ].map((raw) => playerSchema.parse(raw));
  const fixtures: Fixture[] = fixturesJson.map((raw) => fixtureSchema.parse(raw));

  const world: WorldState = {
    clubs: byId('club', clubs),
    players: byId('player', players),
    staff: byId('staff', staff),
    competitions: byId('competition', competitions),
    fixtures: byId('fixture', fixtures),
    contracts: {},
    matchResults: {},
    transferOffers: {},
    scoutReports: {},
    managers: {},
  };

  assertWorldIntegrity(world);
  return world;
}
