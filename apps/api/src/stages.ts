/**
 * Stages: how one that was made becomes a row, and how stages are read.
 *
 * A stage is read by its id, and this is the one way to. The stage that comes
 * with the game is code and not a row (sample-stage.ts). It is answered here,
 * under an id of its own, so whoever reads a stage does not have to know that
 * there are two places one can be.
 *
 * A stage that was made is kept as it is and never changed. What comes of
 * mending one is kept as a new stage, in the place of the old one
 * (mending.ts).
 */

import { asc, desc, eq, isNull } from "drizzle-orm";

import { SAMPLE_STAGE_ID, checkStage, ok } from "@mba/core";
import type {
  Checked,
  KeptStage,
  Listed,
  Position,
  Result,
  StageDesign,
  StageError,
  StageFriend,
  StageTileKind,
} from "@mba/core";
import { stages, users } from "@mba/db";
import type { NewStageRow, Read, StageRow } from "@mba/db";

import type { UserId } from "./auth.js";
import type { Decision, World } from "./runtime.js";
import { SAMPLE_STAGE } from "./sample-stage.js";

/**
 * Keeps a stage somebody made, as a new stage.
 *
 * `design` has the shape of a stage and nothing more is known of it. Whether
 * it can be played is `checkStage`'s to say, and what goes on from here is
 * the value that passed. The owner is whoever is asking; the body has no say
 * in it.
 */
export function makeStage(
  { newId }: Pick<World, "newId">,
  userId: UserId,
  design: StageDesign,
): Result<Decision<{ id: string }>, StageError> {
  const checked = checkStage(design);
  if (!checked.ok) return checked;

  const id = newId();
  return ok({
    answer: { id },
    changes: [{ kind: "stage_made", id, ownerId: userId, stage: checked.value }],
  });
}

export function stageRow(
  id: string,
  ownerId: UserId,
  stage: Checked<StageDesign>,
  now: Date,
): NewStageRow {
  return {
    id,
    ownerId,
    name: stage.name,
    width: stage.width,
    height: stage.height,
    tiles: JSON.stringify(stage.tiles),
    startX: stage.start.x,
    startY: stage.start.y,
    goalX: stage.goal.x,
    goalY: stage.goal.y,
    enemies: JSON.stringify(stage.enemies),
    friend: stage.friend === undefined ? null : JSON.stringify(stage.friend),
    createdAt: now,
  };
}

/**
 * Turns a row into the stage it holds. The casts are the one-way trust of
 * every place a row is read: what is in the database was checked by the code
 * that put it there.
 */
function toKept(row: StageRow, userId: UserId): KeptStage {
  return {
    id: row.id,
    name: row.name,
    mine: row.ownerId === userId,
    width: row.width,
    height: row.height,
    tiles: JSON.parse(row.tiles) as StageTileKind[],
    start: { x: row.startX, y: row.startY },
    goal: { x: row.goalX, y: row.goalY },
    enemies: JSON.parse(row.enemies) as Position[],
    ...(row.friend === null ? {} : { friend: JSON.parse(row.friend) as StageFriend }),
  };
}

/**
 * Every stage there is to play, by name. The one that comes with the game is
 * first, and then the ones that were made and are not put away, the newest
 * first: what somebody has just made is what they look for.
 */
export function listStages(read: Read, userId: UserId): Listed[] {
  const made = read
    .select({
      id: stages.id,
      name: stages.name,
      ownerId: stages.ownerId,
      maker: users.displayName,
    })
    .from(stages)
    .innerJoin(users, eq(stages.ownerId, users.id))
    .where(isNull(stages.putAwayAt))
    // A stage is stamped to the second. Two of one second are told apart by name, and then by id.
    .orderBy(desc(stages.createdAt), asc(stages.name), asc(stages.id))
    .all()
    .map(({ id, name, ownerId, maker }) => ({ id, name, mine: ownerId === userId, maker }));
  return [{ id: SAMPLE_STAGE.id, name: SAMPLE_STAGE.name, mine: false, maker: null }, ...made];
}

/** A stage by its id, put away or not: a work may still have it in it. */
export function findStage(read: Read, userId: UserId, id: string): KeptStage | undefined {
  if (id === SAMPLE_STAGE_ID) return SAMPLE_STAGE;
  const row = read.select().from(stages).where(eq(stages.id, id)).get();
  return row === undefined ? undefined : toKept(row, userId);
}
