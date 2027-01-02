/**
 * What a player made — drawings, stages, works, maps, monsters and moves:
 * whose it is, and putting it away.
 *
 * All of it is only for whoever made it to change. `theirOwn` is the one
 * place that is asked. What it hands back is the id with a mark on it, and a
 * change that touches something that was made asks for the mark
 * (changes.ts): one that nobody asked about cannot be written down.
 *
 * Putting something away takes it off the lists, and nothing else. What
 * points at it goes on showing it, so there is nothing that could stand in
 * the way, and it can be brought out again. Retiring is another thing: that
 * is the admin's, and what was wearing something retired falls back
 * (retirement.ts, docs/03-data-model.md §しまう).
 */

import { asc, desc, eq } from "drizzle-orm";

import { err, ok } from "@mba/core";
import type { Made, MadeThing, MadeThings, Result } from "@mba/core";
import { maps, moves, skins, species, stages, works } from "@mba/db";
import type { Read } from "@mba/db";

import type { UserId } from "./auth.js";
import type { Change } from "./changes.js";
import { unchanged } from "./runtime.js";
import type { Decision, World } from "./runtime.js";

/** The tables behind the names. They share the columns this file needs. */
export const MADE_TABLES = { skins, stages, works, maps, species, moves } as const;

/**
 * When each was kept. A drawing, a stage and a map are kept once. A work, a
 * monster and a move are written over, and are as old as the last time they
 * were.
 */
const KEPT_AT = {
  skins: skins.createdAt,
  stages: stages.createdAt,
  works: works.updatedAt,
  maps: maps.createdAt,
  species: species.updatedAt,
  moves: moves.updatedAt,
} as const satisfies Record<Made, unknown>;

declare const theirs: unique symbol;

/**
 * The id of something that whoever is asking made.
 *
 * A plain string to the running program, like the other marks. It is put
 * there in `theirOwn` and nowhere else.
 */
export type OwnId = string & { readonly [theirs]: true };

/** Something of the asker's own, and whether it is put away. */
export interface Own {
  id: OwnId;
  putAway: boolean;
}

/** Why something may not be changed: nobody made it, or somebody else did. */
export type NotTheirs = { kind: "not_found" } | { kind: "forbidden" };

/**
 * Whether something is this user's to change.
 *
 * That it is somebody else's is said, and not passed off as "not found": a
 * drawing, a stage and a work are on the lists everybody is shown. What
 * ships with the game is nobody's, and is not theirs either: the maps, the
 * monsters and the moves of the game are rows of these tables with no owner.
 */
export function theirOwn(
  read: Read,
  userId: UserId,
  what: Made,
  id: string,
): Result<Own, NotTheirs> {
  const table = MADE_TABLES[what];
  const row = read
    .select({ ownerId: table.ownerId, putAwayAt: table.putAwayAt })
    .from(table)
    .where(eq(table.id, id))
    .get();
  if (row === undefined) return err({ kind: "not_found" });
  if (row.ownerId !== userId) return err({ kind: "forbidden" });
  return ok({ id: id as OwnId, putAway: row.putAwayAt !== null });
}

/** What it takes for something to be put away, or brought out: nothing, if it is so already. */
export function puttingAway(what: Made, own: Own, putAway: boolean): Change[] {
  // Not even the time is changed for something that was put away before.
  return own.putAway === putAway ? [] : [{ kind: "put_away_set", what, id: own.id, putAway }];
}

/** Puts something away, or brings it out again. */
export function setPutAway(
  { read }: Pick<World, "read">,
  userId: UserId,
  what: Made,
  id: string,
  putAway: boolean,
): Result<Decision<void>, NotTheirs> {
  const own = theirOwn(read, userId, what, id);
  if (!own.ok) return own;
  const changes = puttingAway(what, own.value, putAway);
  return ok(changes.length === 0 ? unchanged(undefined) : { answer: undefined, changes });
}

/** The things one player made of one kind, put away or not, the one that was kept last first. */
function madeOf(read: Read, userId: UserId, what: Made): MadeThing[] {
  const table = MADE_TABLES[what];
  const keptAt = KEPT_AT[what];
  return (
    read
      .select({ id: table.id, name: table.name, keptAt, putAwayAt: table.putAwayAt })
      .from(table)
      .where(eq(table.ownerId, userId))
      // Stamped to the second. Two of one second are told apart by name, and then by id.
      .orderBy(desc(keptAt), asc(table.name), asc(table.id))
      .all()
      .flatMap((row) =>
        // A map, a monster and a move that come with the game have no such
        // time, and are nobody's. What has an owner was stamped when it was kept.
        row.keptAt === null
          ? []
          : [
              {
                id: row.id,
                name: row.name,
                keptAt: row.keptAt.toISOString(),
                putAway: row.putAwayAt !== null,
              },
            ],
      )
  );
}

/** Everything one player made. */
export function listMade(read: Read, userId: UserId): MadeThings {
  return {
    skins: madeOf(read, userId, "skins"),
    stages: madeOf(read, userId, "stages"),
    works: madeOf(read, userId, "works"),
    maps: madeOf(read, userId, "maps"),
    species: madeOf(read, userId, "species"),
    moves: madeOf(read, userId, "moves"),
  };
}
