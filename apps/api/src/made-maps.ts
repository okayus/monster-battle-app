/**
 * Maps that somebody made: how one becomes a row, and how they are read.
 *
 * They are rows of the table the game's own maps are in, with an owner on
 * them (packages/db/src/schema.ts). What is read here is only those. A map
 * that comes with the game is master data and is read in maps.ts, and
 * neither file hands out what is the other's: the game that comes with the
 * app is not walked onto a map somebody made, and a work has none of the
 * game's own maps in it.
 *
 * A map that was made is kept as it is and never changed, as a stage is.
 * Who turns up on it is kept with it, in the rows the game's maps have
 * theirs in. One that is mended is a new map (mending.ts).
 */

import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";

import { checkMadeMap, err, ok } from "@mba/core";
import type {
  Checked,
  KeptMap,
  MadeMap,
  MapDesign,
  MapError,
  MapSummary,
  Position,
  Result,
  TileKind,
} from "@mba/core";
import { maps } from "@mba/db";
import type { MapRow, Read } from "@mba/db";

import type { UserId } from "./auth.js";
import { resolved } from "./changes.js";
import type { Resolved } from "./changes.js";
import { speciesNotOffered } from "./made-monsters.js";
import type { SpeciesNotOffered } from "./made-monsters.js";
import { encounterRowsOf } from "./maps.js";
import type { Decision, World } from "./runtime.js";

export type MadeMapRefusal =
  | MapError
  /**
   * A monster that may not turn up on it: there is none such, it is one of
   * the game's that was retired, or it is one that somebody else made.
   */
  | SpeciesNotOffered;

/** The rules, then who turns up on it: a map that may be kept, or why it may not. */
export function acceptMadeMap(
  read: Read,
  userId: UserId,
  design: MapDesign,
): Result<Resolved<Checked<MapDesign>>, MadeMapRefusal> {
  const checked = checkMadeMap(design);
  if (!checked.ok) return checked;

  // The map's maker's own monsters, and the game's: what the map editor offers (made-monsters.ts).
  const kind = speciesNotOffered(
    read,
    userId,
    design.encounters.map((encounter) => encounter.speciesId),
  );
  if (kind !== undefined) return err(kind);

  // Everything it names has been looked up. This is the line that says so.
  return ok(resolved(checked.value));
}

/**
 * Keeps a map somebody made, as a new map.
 *
 * `design` has the shape of a map and nothing more is known of it. The owner
 * is whoever is asking; the body has no say in it.
 */
export function makeMap(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  design: MapDesign,
): Result<Decision<{ id: string }>, MadeMapRefusal> {
  const accepted = acceptMadeMap(read, userId, design);
  if (!accepted.ok) return accepted;

  const id = newId();
  return ok({
    answer: { id },
    changes: [{ kind: "map_made", id, ownerId: userId, map: accepted.value }],
  });
}

function exitOf(row: MapRow): Position | undefined {
  return row.exitX === null || row.exitY === null ? undefined : { x: row.exitX, y: row.exitY };
}

/**
 * Turns a row into the map it holds. The cast is the one-way trust of every
 * place a row is read: what is in the database was checked by the code that
 * put it there.
 */
function toMadeMap(row: MapRow): MadeMap {
  const exit = exitOf(row);
  return {
    name: row.name,
    width: row.width,
    height: row.height,
    tiles: JSON.parse(row.tiles) as TileKind[],
    spawn: { x: row.spawnX, y: row.spawnY },
    ...(exit === undefined ? {} : { exit }),
  };
}

/** The row of a map somebody made. One that comes with the game is not here to be found. */
function madeRow(read: Read, id: string): MapRow | undefined {
  return read
    .select()
    .from(maps)
    .where(and(eq(maps.id, id), isNotNull(maps.ownerId)))
    .get();
}

/** A map that was made, under its id: what a work of maps is walked on. */
export type WalkedMap = MadeMap & { id: string };

/** A map that was made, by its id, put away or not: a work may still have it in it. */
export function findMadeMap(read: Read, id: string): WalkedMap | undefined {
  const row = madeRow(read, id);
  return row === undefined ? undefined : { id: row.id, ...toMadeMap(row) };
}

/** The same with who turns up on it, as whoever made it opens it again. */
export function findKeptMap(read: Read, userId: UserId, id: string): KeptMap | undefined {
  const row = madeRow(read, id);
  if (row === undefined) return undefined;
  return {
    id: row.id,
    mine: row.ownerId === userId,
    ...toMadeMap(row),
    encounters: encounterRowsOf(read, row.id),
  };
}

/**
 * The maps one player made and did not put away, by name, the newest first.
 *
 * Their own and nobody else's: a map is played in a work, and a work has
 * only its maker's maps in it (works.ts), so there is nothing to choose
 * somebody else's for.
 */
export function listOwnMaps(read: Read, userId: UserId): MapSummary[] {
  return (
    read
      .select({ id: maps.id, name: maps.name })
      .from(maps)
      .where(and(eq(maps.ownerId, userId), isNull(maps.putAwayAt)))
      // Stamped to the second, as a stage is, and told apart as stages are.
      .orderBy(desc(maps.createdAt), asc(maps.name), asc(maps.id))
      .all()
  );
}
