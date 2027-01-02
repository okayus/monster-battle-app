/**
 * Works: drawings put together with stages, or with maps, into a game of
 * somebody's own.
 *
 * A work points, and copies nothing. So the one question about it that core
 * cannot answer is whether what it points at is there, and that is asked
 * here, like the references of master data (master.ts). A skin and a stage
 * may be any there is: whoever plays a work asks for each by its id, and is
 * given one whether or not it is still on a list. The stage that comes with
 * the game is not a row, so no work can have it in it.
 *
 * A map has to be the work's maker's own. Nobody draws over a map, but who
 * turns up on one are monsters, and whoever made those writes over them: with
 * somebody else's map in it, a work would play differently one day without
 * its maker having touched it (docs/05-roadmap.md, Step 20). A map that comes
 * with the game is not one that was made, and cannot be in a work either.
 *
 * The monster whoever plays a work of maps is given is held to the same as
 * the monsters on a map: the maker's own, or one of the game's
 * (made-monsters.ts).
 *
 * A work is also the one thing a player makes that is written over. Nothing
 * is lost by that but the arrangement: the drawings and the stages are where
 * they were. It does mean that whose it is counts. A work is for everybody to
 * play, and only for whoever made it to change (docs/05-roadmap.md, Step 19).
 */

import { asc, desc, eq, inArray, isNull } from "drizzle-orm";

import { CAST_ROLES, checkWork, err, ok } from "@mba/core";
import type {
  Checked,
  KeptPlaces,
  KeptWork,
  Listed,
  MapSummary,
  Result,
  StageSummary,
  WorkDesign,
  WorkError,
} from "@mba/core";
import { maps, skins, stages, users, workMaps, workStages, works } from "@mba/db";
import type { Read } from "@mba/db";

import type { UserId } from "./auth.js";
import { resolved } from "./changes.js";
import type { Resolved } from "./changes.js";
import type { BodyError } from "./http.js";
import { speciesNotOffered } from "./made-monsters.js";
import type { SpeciesNotOffered } from "./made-monsters.js";
import { theirOwn } from "./made.js";
import type { NotTheirs } from "./made.js";
import type { Decision, World } from "./runtime.js";

export type WorkRefusal =
  | WorkError
  /** There is no such skin, no such stage, or no such map. */
  | { kind: "unknown_skin"; skinId: string }
  | { kind: "unknown_stage"; stageId: string }
  | { kind: "unknown_map"; mapId: string }
  /** There is such a map, and it is not one that whoever is asking made. */
  | { kind: "not_own_map"; mapId: string }
  /** The monster whoever plays it would be given is not one its maker may choose. */
  | SpeciesNotOffered;

/** A work that was kept, under its id. */
type Kept = Decision<{ id: string }>;

/** The first of these ids that no row of the table has. */
function missingFrom(
  read: Read,
  table: typeof skins | typeof stages,
  ids: readonly string[],
): string | undefined {
  if (ids.length === 0) return undefined;
  const rows = read
    .select({ id: table.id })
    .from(table)
    .where(inArray(table.id, [...ids]))
    .all();
  const there = new Set(rows.map((row) => row.id));
  return ids.find((id) => !there.has(id));
}

/** The first of these maps that a work of this player's may not have in it, and why. */
function firstNotOwn(
  read: Read,
  userId: UserId,
  ids: readonly string[],
): { kind: "unknown_map" | "not_own_map"; mapId: string } | undefined {
  if (ids.length === 0) return undefined;
  const rows = read
    .select({ id: maps.id, ownerId: maps.ownerId })
    .from(maps)
    .where(inArray(maps.id, [...ids]))
    .all();
  const owners = new Map(rows.map((row) => [row.id, row.ownerId]));
  for (const mapId of ids) {
    const ownerId = owners.get(mapId);
    if (ownerId === undefined) return { kind: "unknown_map", mapId };
    // Nobody's is the game's own, which is not theirs either.
    if (ownerId !== userId) return { kind: "not_own_map", mapId };
  }
  return undefined;
}

/** The rules, then what it points at: a work that may be kept, or why it may not. */
function acceptWork(
  read: Read,
  userId: UserId,
  design: WorkDesign,
): Result<Resolved<Checked<WorkDesign>>, WorkRefusal> {
  const checked = checkWork(design);
  if (!checked.ok) return checked;
  const { cast, places } = checked.value;

  const chosen = CAST_ROLES.flatMap((role) => cast.skins[role] ?? []);
  const skinId = missingFrom(read, skins, chosen);
  if (skinId !== undefined) return err({ kind: "unknown_skin", skinId });

  if (places.kind === "stages") {
    const stageId = missingFrom(read, stages, places.stageIds);
    if (stageId !== undefined) return err({ kind: "unknown_stage", stageId });
  } else {
    const map = firstNotOwn(read, userId, places.mapIds);
    if (map !== undefined) return err(map);
    if (places.partnerId !== undefined) {
      const partner = speciesNotOffered(read, userId, [places.partnerId]);
      if (partner !== undefined) return err(partner);
    }
  }

  // Everything it names has been looked up. This is the line that says so.
  return ok(resolved(checked.value));
}

/** Keeps a new work, for whoever is asking. The body has no say in whose it is. */
export function makeWork(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  design: WorkDesign,
): Result<Kept, WorkRefusal> {
  const accepted = acceptWork(read, userId, design);
  if (!accepted.ok) return accepted;

  const id = newId();
  return ok({
    answer: { id },
    changes: [{ kind: "work_made", id, ownerId: userId, work: accepted.value }],
  });
}

/**
 * Writes over a work, for whoever made it.
 *
 * A work that is not there is "not found" whatever was sent to replace it,
 * and one that is somebody else's is refused before what was sent is looked
 * at.
 */
export function changeWork(
  { read }: Pick<World, "read">,
  userId: UserId,
  id: string,
  body: Result<WorkDesign, BodyError>,
): Result<Kept, NotTheirs | BodyError | WorkRefusal> {
  const own = theirOwn(read, userId, "works", id);
  if (!own.ok) return own;
  if (!body.ok) return body;

  const accepted = acceptWork(read, userId, body.value);
  if (!accepted.ok) return accepted;
  return ok({
    answer: { id },
    changes: [{ kind: "work_changed", id: own.value.id, work: accepted.value }],
  });
}

/** Every work that is not put away, whoever made it, the one that was last worked on first. */
export function listWorks(read: Read, userId: UserId): Listed[] {
  return (
    read
      .select({ id: works.id, name: works.name, ownerId: works.ownerId, maker: users.displayName })
      .from(works)
      .innerJoin(users, eq(works.ownerId, users.id))
      .where(isNull(works.putAwayAt))
      // Stamped to the second, as a stage is, and told apart as stages are.
      .orderBy(desc(works.updatedAt), asc(works.name), asc(works.id))
      .all()
      .map(({ id, name, ownerId, maker }) => ({ id, name, mine: ownerId === userId, maker }))
  );
}

/** The stages of a work in the order they are played, each by its id and its name. */
function stagesOf(read: Read, workId: string): StageSummary[] {
  return read
    .select({ id: stages.id, name: stages.name })
    .from(workStages)
    .innerJoin(stages, eq(workStages.stageId, stages.id))
    .where(eq(workStages.workId, workId))
    .orderBy(asc(workStages.position))
    .all();
}

/** The ids of the maps of a work in the order they lie. None, for a work of stages. */
export function mapIdsOf(read: Read, workId: string): string[] {
  return read
    .select({ id: workMaps.mapId })
    .from(workMaps)
    .where(eq(workMaps.workId, workId))
    .orderBy(asc(workMaps.position))
    .all()
    .map((row) => row.id);
}

/** The same maps, each by its id and its name. */
function mapsOf(read: Read, workId: string): MapSummary[] {
  return read
    .select({ id: maps.id, name: maps.name })
    .from(workMaps)
    .innerJoin(maps, eq(workMaps.mapId, maps.id))
    .where(eq(workMaps.workId, workId))
    .orderBy(asc(workMaps.position))
    .all();
}

/**
 * Where a work is played. Which of the two it is, is not written on the
 * work: it is of stages if it has any, and of maps if not. Keeping one
 * empties both lists before it fills one (changes.ts), so it never has both.
 */
function placesOf(read: Read, workId: string, partnerId: string | null): KeptPlaces {
  const played = stagesOf(read, workId);
  if (played.length > 0) return { kind: "stages", stages: played };
  return {
    kind: "maps",
    maps: mapsOf(read, workId),
    // Nobody chosen is null in a column, and nothing at all in an answer.
    ...(partnerId === null ? {} : { partnerId }),
  };
}

export function findWork(read: Read, userId: UserId, id: string): KeptWork | undefined {
  const row = read.select().from(works).where(eq(works.id, id)).get();
  if (row === undefined) return undefined;
  return {
    id: row.id,
    name: row.name,
    mine: row.ownerId === userId,
    // Nobody chosen is null in a column, and nothing at all in an answer.
    cast: {
      skins: {
        me: row.meSkinId ?? undefined,
        enemy: row.enemySkinId ?? undefined,
        friend: row.friendSkinId ?? undefined,
      },
      names: { me: row.meName ?? undefined, friend: row.friendName ?? undefined },
    },
    places: placesOf(read, row.id, row.partnerSpeciesId),
  };
}
