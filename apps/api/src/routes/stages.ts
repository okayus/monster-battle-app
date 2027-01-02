/**
 * Stage routes.
 *
 *   GET  /api/stages            every stage by name, for choosing one to play
 *   POST /api/stages            a stage that was made: checked, then kept
 *   GET  /api/stages/:id        a stage: its squares, and who and what is put on it
 *   POST /api/stages/:id/mends  what became of a stage of one's own: kept as a new
 *                               one, in its place
 *
 * Nothing is asked of these while a stage is played. Every step of a run is
 * taken in the browser (docs/05-roadmap.md, Step 17). There is no PUT for
 * what a stage is: one that was kept is not changed. Putting one away is in
 * made.ts.
 */

import { Hono } from "hono";
import { z } from "zod";

import { STAGE_TILE_KINDS, TALK_FLAGS, TALK_LIMITS, TALK_SPEAKERS } from "@mba/core";
import type { StageDesign, TalkLine } from "@mba/core";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { mendStage } from "../mending.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";
import { findStage, listStages, makeStage } from "../stages.js";

/**
 * The largest stage there can be is 2,048 names of squares and 100 places,
 * about 20 KB, with a friend on it who has 60 lines to say, about 13 KB. A
 * client that writes every character of them as an escape sends 24 KB for
 * those lines, and that is still a stage that may be kept.
 */
const MAX_STAGE_BYTES = 48 * 1024;

const squareSchema = z.object({ x: z.number(), y: z.number() });

/** The two kinds of line with no other lines inside them. */
const saySchema = z.object({
  kind: z.literal("say"),
  who: z.enum(TALK_SPEAKERS),
  text: z.string(),
});
const giveSchema = z.object({ kind: z.literal("give"), flag: z.enum(TALK_FLAGS) });

/**
 * The lines of a script, which go on inside one another for `levels` levels.
 *
 * It is written out that far, and is not a schema that refers to itself. How
 * deep a body goes is up to whoever sends it, and following one all the way
 * down runs out of stack: a thousand lines inside one another are 22 KB.
 */
function linesSchema(levels: number): z.ZodType<TalkLine[]> {
  if (levels === 0) return z.array(z.discriminatedUnion("kind", [saySchema, giveSchema]));
  const inside = linesSchema(levels - 1);
  return z.array(
    z.discriminatedUnion("kind", [
      saySchema,
      giveSchema,
      z.object({
        kind: z.literal("ask"),
        who: z.enum(TALK_SPEAKERS),
        text: z.string(),
        answers: z.array(z.object({ text: z.string(), after: inside })),
      }),
      z.object({ kind: z.literal("if"), flag: z.enum(TALK_FLAGS), yes: inside, no: inside }),
    ]),
  );
}

/**
 * Shape only: is each field there, and of the right type. Whether the stage
 * can be played — a size within the limits, a start with room for the player,
 * a script that may be kept — is `checkStage`'s to decide, in `@mba/core`.
 */
const stageSchema: z.ZodType<StageDesign> = z.object({
  name: z.string(),
  width: z.number(),
  height: z.number(),
  // Which words are kinds of square is shape, not a rule: a square that is
  // not one of these is not a square.
  tiles: z.array(z.enum(STAGE_TILE_KINDS)),
  start: squareSchema,
  goal: squareSchema,
  enemies: z.array(squareSchema),
  friend: z
    .object({
      at: squareSchema,
      // One level more than a script may have, so that it is the rule that says so.
      script: linesSchema(TALK_LIMITS.maxDepth + 1),
    })
    .optional(),
});

export function stageRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/", (c) => c.json(listStages(read, getUserId(read, c))));

  routes.post("/", jsonBodyLimit(MAX_STAGE_BYTES), async (c) => {
    const body = await readBody(c, stageSchema);
    if (!body.ok) return refuse(c, body.error);

    const made = perform((world) => makeStage(world, getUserId(read, c), body.value));
    if (!made.ok) return refuse(c, made.error);

    const { id } = made.value;
    return c.json({ id }, 201, { Location: `/api/stages/${id}` });
  });

  routes.get("/:id", (c) => {
    const stage = findStage(read, getUserId(read, c), c.req.param("id"));
    if (stage === undefined) return refuse(c, { kind: "not_found" });
    return c.json(stage);
  });

  routes.post("/:id/mends", jsonBodyLimit(MAX_STAGE_BYTES), async (c) => {
    // Read before it is asked whose the stage is, and looked at after (mending.ts).
    const body = await readBody(c, stageSchema);
    const mended = perform((world) =>
      mendStage(world, getUserId(read, c), c.req.param("id"), body),
    );
    if (!mended.ok) return refuse(c, mended.error);

    const { id } = mended.value;
    return c.json({ id }, 201, { Location: `/api/stages/${id}` });
  });

  return routes;
}
