/**
 * Stage routes.
 *
 *   GET  /api/stages       every stage by name, for choosing one to play
 *   POST /api/stages       a stage that was made: checked, then kept
 *   GET  /api/stages/:id   a stage: its squares, and what is put on it
 *
 * Nothing is asked of these while a stage is played. Every step of a run is
 * taken in the browser (docs/05-roadmap.md, Step 17). There is no PUT: a
 * stage that was kept is not changed.
 */

import { Hono } from "hono";
import { z } from "zod";

import { STAGE_TILE_KINDS } from "@mba/core";
import type { StageDesign } from "@mba/core";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";
import { findStage, listStages, makeStage } from "../stages.js";

/** The largest stage there can be is 2,048 names of squares and 100 places: about 20 KB. */
const MAX_STAGE_BYTES = 32 * 1024;

const squareSchema = z.object({ x: z.number(), y: z.number() });

/**
 * Shape only: is each field there, and of the right type. Whether the stage
 * can be played — a size within the limits, a start with room for the player
 * — is `checkStage`'s to decide, in `@mba/core`.
 *
 * A friend is not taken yet. What a body says of one is dropped here, with
 * everything else this does not name, and the stage is kept without one: the
 * only friend there is comes with the game (docs/05-roadmap.md, Step 18).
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
});

export function stageRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/", (c) => c.json(listStages(read)));

  routes.post("/", jsonBodyLimit(MAX_STAGE_BYTES), async (c) => {
    const body = await readBody(c, stageSchema);
    if (!body.ok) return refuse(c, body.error);

    const made = perform((world) => makeStage(world, getUserId(c), body.value));
    if (!made.ok) return refuse(c, made.error);

    const { id } = made.value;
    return c.json({ id }, 201, { Location: `/api/stages/${id}` });
  });

  routes.get("/:id", (c) => {
    const stage = findStage(read, c.req.param("id"));
    if (stage === undefined) return refuse(c, { kind: "not_found" });
    return c.json(stage);
  });

  return routes;
}
