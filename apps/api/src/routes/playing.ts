/**
 * Playing a work of maps.
 *
 *   POST /api/works/:id/play      open the work: where the player is in it, the map
 *                                 they are on, and their monster there — given to
 *                                 them by this request, the first time
 *   PUT  /api/works/:id/save      store a position on the map they are on — one the
 *                                 player could have walked to
 *   POST /api/works/:id/travel    go through the way out the player is standing on
 *   POST /api/works/:id/battles   start a battle where the player is standing — or
 *                                 go back to the one that is not over yet
 *
 * These are `/api/save`, `/api/travel` and `/api/battles` over again, for a
 * game somebody made, and each takes as little: the work is in the path, who
 * is asking comes from `getUserId(read, c)`, and only a save has a body. A
 * battle that was begun here is played and read under `/api/battles`, like
 * any other.
 *
 * A work of stages has none of this. It is played in the browser, and the
 * server is not asked anything while it is (routes/works.ts).
 */

import { Hono } from "hono";
import { z } from "zod";

import type { WorkSave } from "@mba/core";

import { getUserId } from "../auth.js";
import { beginBattleInWork } from "../battles.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { beginPlay } from "../playing.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";
import { saveInWork, travelInWork } from "../work-saves.js";

/** A place in a work is a few dozen bytes, as a save is. */
const MAX_SAVE_BYTES = 1024;

/** The shape of a place in a work, and nothing more: integers, not "integers that are on the map". */
const saveSchema: z.ZodType<WorkSave> = z.object({
  place: z.number().int(),
  position: z.object({ x: z.number().int(), y: z.number().int() }),
});

export function playingRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.post("/:id/play", (c) => {
    const opened = perform((world) => beginPlay(world, getUserId(read, c), c.req.param("id")));
    if (!opened.ok) return refuse(c, opened.error);

    // The same body either way. The status says whether this request is what
    // gave the player their monster, as it does for a battle.
    const { play, isNew } = opened.value;
    return c.json(play, isNew ? 201 : 200);
  });

  routes.put("/:id/save", jsonBodyLimit(MAX_SAVE_BYTES), async (c) => {
    const body = await readBody(c, saveSchema);
    if (!body.ok) return refuse(c, body.error);

    const saved = perform((world) =>
      saveInWork(world, getUserId(read, c), c.req.param("id"), body.value),
    );
    return saved.ok ? c.json(saved.value) : refuse(c, saved.error);
  });

  routes.post("/:id/travel", (c) => {
    const travelled = perform((world) =>
      travelInWork(world, getUserId(read, c), c.req.param("id")),
    );
    return travelled.ok ? c.json(travelled.value) : refuse(c, travelled.error);
  });

  routes.post("/:id/battles", (c) => {
    const begun = perform((world) =>
      beginBattleInWork(world, getUserId(read, c), c.req.param("id")),
    );
    if (!begun.ok) return refuse(c, begun.error);

    const { battle, isNew } = begun.value;
    return c.json(battle, isNew ? 201 : 200, { Location: `/api/battles/${battle.id}` });
  });

  return routes;
}
