/**
 * Monsters: reading species, moves, encounters and a player's monsters out of
 * the database, in the shapes the battle rules use (`@mba/core`).
 */

import { and, asc, eq, isNull } from "drizzle-orm";

import type { AdminMove, AdminSpecies, OwnedMonster, Species, Weighted } from "@mba/core";
import { mapEncounters, moves, ownedMonsters, species, speciesMoves, works } from "@mba/db";
import type { NewOwnedMonsterRow, OwnedMonsterRow, Read } from "@mba/db";

import type { UserId } from "./auth.js";

/**
 * A species, for a battle. Retired or not: retiring a species stops it from
 * being offered, it does not take away the monster a player already has. That
 * monster looks its species up here, and goes on fighting.
 */
export function findSpecies(read: Read, id: string): Species | undefined {
  const row = read.select().from(species).where(eq(species.id, id)).get();
  if (row === undefined) return undefined;

  const known = read
    .select({ id: moves.id, name: moves.name, power: moves.power })
    .from(speciesMoves)
    .innerJoin(moves, eq(speciesMoves.moveId, moves.id))
    .where(eq(speciesMoves.speciesId, id))
    // An explicit order: without one, the order of a monster's moves on screen
    // would be whatever the database happened to return.
    .orderBy(asc(moves.id))
    .all();

  return {
    id: row.id,
    name: row.name,
    maxHp: row.maxHp,
    attack: row.attack,
    defense: row.defense,
    skinId: row.skinId,
    moves: known,
  };
}

/** What can be met on a map, with the weights the pick is made by. */
export function encountersOn(read: Read, mapId: string): Weighted<Species>[] {
  const rows = read
    .select()
    .from(mapEncounters)
    .where(eq(mapEncounters.mapId, mapId))
    // Ordered, so that a given roll always means the same species.
    .orderBy(asc(mapEncounters.speciesId))
    .all();

  const entries: Weighted<Species>[] = [];
  for (const row of rows) {
    const value = findSpecies(read, row.speciesId);
    if (value !== undefined) entries.push({ value, weight: row.weight });
  }
  return entries;
}

/**
 * This is where a database row becomes the domain's `OwnedMonster`: the
 * species is looked up and attached, and the two stored numbers are passed on
 * as they are. What they amount to — a level, a health — is not decided here
 * but by the rules in `@mba/core`, each time someone needs to know.
 */
function toOwned(read: Read, row: OwnedMonsterRow): OwnedMonster | undefined {
  const kind = findSpecies(read, row.speciesId);
  if (kind === undefined) return undefined;
  return { id: row.id, species: kind, nickname: row.nickname, exp: row.exp, damage: row.damage };
}

/**
 * A player's monsters in the game that comes with the app, in the order they
 * got them. The one they have in a work is that work's, and is not among
 * these (`partnerOf`).
 */
export function monstersOf(read: Read, userId: UserId): OwnedMonster[] {
  return (
    read
      .select()
      .from(ownedMonsters)
      .where(and(eq(ownedMonsters.userId, userId), isNull(ownedMonsters.workId)))
      // An explicit order, and one that cannot tie: "the first one" has to mean
      // the same monster every time it is asked.
      .orderBy(asc(ownedMonsters.createdAt), asc(ownedMonsters.id))
      .all()
      .flatMap((row) => toOwned(read, row) ?? [])
  );
}

/** The species of the monster everybody begins with. */
const STARTER_SPECIES_ID = "moss";

/**
 * The monster everybody who plays begins with. Of the same species whatever
 * became of that since: one that is retired is no longer met, and somebody
 * with no monster at all could not play.
 */
export function starterMonsterRow(id: string, userId: string, now: Date): NewOwnedMonsterRow {
  return { id, userId, speciesId: STARTER_SPECIES_ID, nickname: null, createdAt: now };
}

/** The monster a player sends into battle in the game that comes with the app: the first one they got. */
export function leadMonsterOf(read: Read, userId: UserId): OwnedMonster | undefined {
  return monstersOf(read, userId)[0];
}

/**
 * The monster a player has in a work, if they have begun it. There is at
 * most one: the table has a unique index that says so
 * (packages/db/src/schema.ts).
 */
export function partnerOf(read: Read, userId: UserId, workId: string): OwnedMonster | undefined {
  const row = read
    .select()
    .from(ownedMonsters)
    .where(and(eq(ownedMonsters.userId, userId), eq(ownedMonsters.workId, workId)))
    .get();
  return row === undefined ? undefined : toOwned(read, row);
}

/**
 * The species of the monster a player is given in a work: the one its maker
 * chose, or the one everybody begins the game with. Whatever became of that
 * species since, as it is for the monster everybody begins with.
 */
export function partnerSpeciesOf(read: Read, workId: string): Species | undefined {
  const work = read
    .select({ speciesId: works.partnerSpeciesId })
    .from(works)
    .where(eq(works.id, workId))
    .get();
  return findSpecies(read, work?.speciesId ?? STARTER_SPECIES_ID);
}

/** A monster for somebody who has just begun a work, as it is before anything became of it. */
export function partnerRow(
  given: { id: string; userId: UserId; workId: string; speciesId: string },
  now: Date,
): NewOwnedMonsterRow {
  const { id, userId, workId, speciesId } = given;
  return { id, userId, speciesId, nickname: null, createdAt: now, workId };
}

// ---------------------------------------------------------------------------
// What the admin API reads
//
// The species and the moves that come with the game, and none that somebody
// made: those are not master data, and not the admin's to change
// (retirement.ts). The two lists leave them out. One that is read by its id
// is read after that file was asked whether it is there (`livenessOf`), or
// straight after it was written, and is not asked about again here.
// ---------------------------------------------------------------------------

/** A species with the mark an admin needs to see: whether it has been retired. */
export function findAdminSpecies(read: Read, id: string): AdminSpecies | undefined {
  const found = findSpecies(read, id);
  if (found === undefined) return undefined;
  const row = read
    .select({ retiredAt: species.retiredAt })
    .from(species)
    .where(eq(species.id, id))
    .get();
  return { ...found, retired: row?.retiredAt != null };
}

/** Every species of the game's own, retired or not. */
export function listSpecies(read: Read): AdminSpecies[] {
  const ids = read
    .select({ id: species.id })
    .from(species)
    .where(isNull(species.ownerId))
    .orderBy(asc(species.name), asc(species.id))
    .all();

  const all: AdminSpecies[] = [];
  for (const { id } of ids) {
    const found = findAdminSpecies(read, id);
    if (found !== undefined) all.push(found);
  }
  return all;
}

/** Every move of the game's own, retired or not. */
export function listMoves(read: Read): AdminMove[] {
  return read
    .select({ id: moves.id, name: moves.name, power: moves.power, retiredAt: moves.retiredAt })
    .from(moves)
    .where(isNull(moves.ownerId))
    .orderBy(asc(moves.name), asc(moves.id))
    .all()
    .map((row) => ({
      id: row.id,
      name: row.name,
      power: row.power,
      retired: row.retiredAt !== null,
    }));
}

/** One of them, as the list has it. */
export function findMove(read: Read, id: string): AdminMove | undefined {
  const row = read.select().from(moves).where(eq(moves.id, id)).get();
  if (row === undefined) return undefined;
  return { id: row.id, name: row.name, power: row.power, retired: row.retiredAt !== null };
}
