/**
 * Move routes, for whoever makes a monster.
 *
 *   GET  /api/moves       the moves there are to give a monster: the asker's own, and the game's
 *   POST /api/moves       a move that was made: checked, then kept
 *   PUT  /api/moves/:id   the same over one of the asker's own
 *
 * As with the species (routes/species.ts), the admin's paths are others, and
 * what is made here is not the admin's to see.
 */

import { Hono } from "hono";
import { z } from "zod";

import type { MoveInput } from "@mba/core";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { changeMove, makeMove, offeredMoves } from "../made-monsters.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";

/** A move is a name and a number. */
const MAX_MOVE_BYTES = 1024;

/** Shape only. How long a name may be and how strong a move, is `checkMove`'s to decide. */
const moveSchema: z.ZodType<MoveInput> = z.object({
  name: z.string(),
  power: z.number(),
});

export function moveRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/", (c) => c.json(offeredMoves(read, getUserId(read, c))));

  routes.post("/", jsonBodyLimit(MAX_MOVE_BYTES), async (c) => {
    const body = await readBody(c, moveSchema);
    if (!body.ok) return refuse(c, body.error);

    const made = perform((world) => makeMove(world, getUserId(read, c), body.value));
    if (!made.ok) return refuse(c, made.error);
    return c.json(made.value, 201);
  });

  routes.put("/:id", jsonBodyLimit(MAX_MOVE_BYTES), async (c) => {
    // Read before it is asked whose the move is, and looked at after (made-monsters.ts).
    const body = await readBody(c, moveSchema);
    const changed = perform((world) =>
      changeMove(world, getUserId(read, c), c.req.param("id"), body),
    );
    if (!changed.ok) return refuse(c, changed.error);
    return c.json(changed.value);
  });

  return routes;
}
