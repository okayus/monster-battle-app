/**
 * Works: drawings and stages put together into a game of somebody's own.
 *
 * A work points, and copies nothing. So the one question about it that core
 * cannot answer is whether what it points at is there, and that is asked
 * here, like the references of master data (master.ts). A skin may be any
 * there is: whoever draws a work asks for its pictures by id, and is given
 * one whether or not it is still offered to be worn. The stage that comes
 * with the game is not a row, so no work can have it in it.
 *
 * A work is also the one thing a player makes that is written over. Nothing
 * is lost by that but the arrangement: the drawings and the stages are where
 * they were. It does mean that whose it is counts. A work is for everybody to
 * play, and only for whoever made it to change (docs/05-roadmap.md, Step 19).
 */

import { asc, desc, eq, inArray } from "drizzle-orm";

import { CAST_ROLES, checkWork, err, ok } from "@mba/core";
import type {
  Checked,
  KeptWork,
  Result,
  StageSummary,
  WorkDesign,
  WorkError,
  WorkSummary,
} from "@mba/core";
import { skins, stages, workStages, works } from "@mba/db";
import type { Read } from "@mba/db";

import type { UserId } from "./auth.js";
import { resolved } from "./changes.js";
import type { Resolved } from "./changes.js";
import type { BodyError } from "./http.js";
import type { Decision, World } from "./runtime.js";

export type WorkRefusal =
  | WorkError
  /** There is no such skin, or no such stage. */
  | { kind: "unknown_skin"; skinId: string }
  | { kind: "unknown_stage"; stageId: string };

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

/** The rules, then what it points at: a work that may be kept, or why it may not. */
function acceptWork(
  read: Read,
  design: WorkDesign,
): Result<Resolved<Checked<WorkDesign>>, WorkRefusal> {
  const checked = checkWork(design);
  if (!checked.ok) return checked;
  const { cast, stageIds } = checked.value;

  const chosen = CAST_ROLES.flatMap((role) => cast.skins[role] ?? []);
  const skinId = missingFrom(read, skins, chosen);
  if (skinId !== undefined) return err({ kind: "unknown_skin", skinId });
  const stageId = missingFrom(read, stages, stageIds);
  if (stageId !== undefined) return err({ kind: "unknown_stage", stageId });

  // Everything it names has been looked up. This is the line that says so.
  return ok(resolved(checked.value));
}

/** Keeps a new work, for whoever is asking. The body has no say in whose it is. */
export function makeWork(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  design: WorkDesign,
): Result<Kept, WorkRefusal> {
  const accepted = acceptWork(read, design);
  if (!accepted.ok) return accepted;

  const id = newId();
  return ok({
    answer: { id },
    changes: [{ kind: "work_saved", id, ownerId: userId, work: accepted.value }],
  });
}

/**
 * Writes over a work, for whoever made it.
 *
 * A work that is not there is "not found" whatever was sent to replace it,
 * and one that is somebody else's is refused before what was sent is looked
 * at. The refusal says that it is there. So does the list of works, to
 * everybody.
 */
export function changeWork(
  { read }: Pick<World, "read">,
  userId: UserId,
  id: string,
  body: Result<WorkDesign, BodyError>,
): Result<Kept, { kind: "not_found" } | { kind: "forbidden" } | BodyError | WorkRefusal> {
  const row = read.select({ ownerId: works.ownerId }).from(works).where(eq(works.id, id)).get();
  if (row === undefined) return err({ kind: "not_found" });
  if (row.ownerId !== userId) return err({ kind: "forbidden" });
  if (!body.ok) return body;

  const accepted = acceptWork(read, body.value);
  if (!accepted.ok) return accepted;
  return ok({
    answer: { id },
    changes: [{ kind: "work_saved", id, ownerId: userId, work: accepted.value }],
  });
}

/** Every work there is, whoever made it, the one that was last worked on first. */
export function listWorks(read: Read, userId: UserId): WorkSummary[] {
  return (
    read
      .select({ id: works.id, name: works.name, ownerId: works.ownerId })
      .from(works)
      // Stamped to the second, as a stage is, and told apart as stages are.
      .orderBy(desc(works.updatedAt), asc(works.name), asc(works.id))
      .all()
      .map(({ id, name, ownerId }) => ({ id, name, mine: ownerId === userId }))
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
    stages: stagesOf(read, row.id),
  };
}
