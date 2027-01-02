/**
 * Where a player is in a work of maps, as far as the server is concerned.
 *
 * This is saves.ts over again, for a game somebody made. Each work has its
 * own record of where each player is, so what is asked here always comes with
 * a work: which of its maps the player is on, counted from the first, and
 * where on it. The lines drawn around a position are the ones drawn there
 * (docs/04-api-design.md). A position is stored if it is on the map the
 * player is on and can be walked to, and the player comes onto another map
 * only through a way out that the position the server has is on.
 *
 * What differs is where a way out leads. The maps of a work point at no other
 * map. They lie in the order their maker put them in, and `waysOf` in
 * `@mba/core` says what that makes of each map's two places. The browser asks
 * the same function what to draw.
 */

import { and, eq } from "drizzle-orm";

import { canStandOn, canWalkTo, err, ok, wayAt, waysOf } from "@mba/core";
import type { Position, Result, WorkSave, WorkTravel } from "@mba/core";
import { workSaves, works } from "@mba/db";
import type { Read } from "@mba/db";

import type { UserId } from "./auth.js";
import { findMadeMap } from "./made-maps.js";
import type { WalkedMap } from "./made-maps.js";
import type { Decision, World } from "./runtime.js";
import { unchanged } from "./runtime.js";
import { mapIdsOf } from "./works.js";

/** Why nobody can be anywhere in a work: there is no such work, or it is one of stages. */
export type NotWalked = { kind: "not_found" } | { kind: "work_has_no_maps" };

/** Where a player is in a work: the map they are on, which of the work's maps that is, and where on it. */
export interface Standing {
  /** The ids of the work's maps, in the order they lie. */
  mapIds: readonly string[];
  place: number;
  map: WalkedMap;
  position: Position;
}

/** The maps of a work, if it is one that has any. */
function walkedIn(read: Read, workId: string): Result<string[], NotWalked> {
  const work = read.select({ id: works.id }).from(works).where(eq(works.id, workId)).get();
  if (work === undefined) return err({ kind: "not_found" });
  const mapIds = mapIdsOf(read, workId);
  return mapIds.length === 0 ? err({ kind: "work_has_no_maps" }) : ok(mapIds);
}

/**
 * Where a work begins: on its first map, where a player comes in. It is also
 * where a player is put back to: one whose record no longer makes sense, and
 * one whose monster has just lost a battle in the work.
 */
export function startOfWork(read: Read, workId: string): WorkSave | undefined {
  const first = mapIdsOf(read, workId)[0];
  const map = first === undefined ? undefined : findMadeMap(read, first);
  return map === undefined ? undefined : { place: 0, position: map.spawn };
}

/**
 * Where this player is in this work, or where it begins if they have nothing
 * worth keeping.
 *
 * A work is written over by whoever made it, so a record can outlive what it
 * says. The work may have fewer maps than it had: then the player is at the
 * beginning. Or another map lies where they were, with a tree where they
 * stood: then they are where that map is come in on. That is decided here,
 * once, so nothing that asks has to handle a position nobody can be at.
 */
export function whereIn(read: Read, userId: UserId, workId: string): Result<Standing, NotWalked> {
  const walked = walkedIn(read, workId);
  if (!walked.ok) return walked;
  const mapIds = walked.value;

  const row = read
    .select()
    .from(workSaves)
    .where(and(eq(workSaves.userId, userId), eq(workSaves.workId, workId)))
    .get();

  const kept = row !== undefined && row.place < mapIds.length ? row : undefined;
  const place = kept?.place ?? 0;
  const mapId = mapIds[place];
  const map = mapId === undefined ? undefined : findMadeMap(read, mapId);
  // The rows of a work's maps point at maps that were made, and those are
  // never taken away. A work whose maps cannot be read is not one to play.
  if (map === undefined) return err({ kind: "not_found" });

  const stood = kept === undefined ? undefined : { x: kept.x, y: kept.y };
  const position = stood !== undefined && canStandOn(map, stood) ? stood : map.spawn;
  return ok({ mapIds, place, map, position });
}

// ---------------------------------------------------------------------------
// Storing a position
// ---------------------------------------------------------------------------

export type WorkSaveError =
  | NotWalked
  | { kind: "wrong_place"; place: number; current: number }
  | { kind: "cannot_stand"; mapId: string; position: Position }
  | { kind: "unreachable"; mapId: string; position: Position };

/**
 * Stores where the player says they are in a work, if it is somewhere they
 * could have walked to.
 *
 * As in `savePosition`: what was sent has the shape of a place in a work and
 * nothing more. It cannot say that the player is on another map. That takes a
 * way out, which is `travelInWork` below.
 */
export function saveInWork(
  { read }: Pick<World, "read">,
  userId: UserId,
  workId: string,
  wanted: WorkSave,
): Result<Decision<WorkSave>, WorkSaveError> {
  const here = whereIn(read, userId, workId);
  if (!here.ok) return here;
  const { place, map } = here.value;
  const { position } = wanted;

  if (wanted.place !== place) {
    return err({ kind: "wrong_place", place: wanted.place, current: place });
  }
  if (!canStandOn(map, position)) return err({ kind: "cannot_stand", mapId: map.id, position });
  if (!canWalkTo(map, here.value.position, position)) {
    return err({ kind: "unreachable", mapId: map.id, position });
  }

  // Rebuilt from the two fields that were checked, not passed along.
  const stored: WorkSave = { place, position };
  return ok({
    answer: stored,
    changes: [{ kind: "work_player_placed", userId, workId, at: stored }],
  });
}

// ---------------------------------------------------------------------------
// Going through a way out
// ---------------------------------------------------------------------------

export type WorkTravelError = NotWalked | { kind: "no_exit_here" };

/**
 * Takes the player through the way out they are standing on: onto the next
 * map, back onto the one before, or, from the last way out of all, nowhere.
 *
 * As in `takeExit` it takes no input but who is asking, and of which work.
 * Which way out, and where it leads, are read from what the server has.
 *
 * The end of a work is not written down. Whoever stands on its last way out
 * is told that they are at the end, each time they ask, and is left standing
 * there (docs/05-roadmap.md, Step 20).
 */
export function travelInWork(
  { read }: Pick<World, "read">,
  userId: UserId,
  workId: string,
): Result<Decision<WorkTravel>, WorkTravelError> {
  const here = whereIn(read, userId, workId);
  if (!here.ok) return here;
  const { mapIds, place, map, position } = here.value;

  const way = wayAt(waysOf(map, place, mapIds.length), position);
  if (way === undefined) return err({ kind: "no_exit_here" });
  if (way.leads === "goal") return ok(unchanged({ cleared: true }));

  const onto = way.leads === "on" ? place + 1 : place - 1;
  const farId = mapIds[onto];
  const far = farId === undefined ? undefined : findMadeMap(read, farId);
  if (far === undefined) return err({ kind: "not_found" });

  // Onto the next map where it is come in on. Back onto the one before where
  // it was left: its way out, which it has, or nobody could have come from it
  // this way. (Its maker may have lined the maps up another way since. Then
  // it is where that map is come in on.)
  const arrived: WorkSave = {
    place: onto,
    position: way.leads === "on" ? far.spawn : (far.exit ?? far.spawn),
  };
  return ok({
    answer: { cleared: false },
    changes: [{ kind: "work_player_placed", userId, workId, at: arrived }],
  });
}
