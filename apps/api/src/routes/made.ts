/**
 * What a player made, wherever they made it.
 *
 *   GET /api/made                    all of it, put away or not
 *   PUT /api/<kind>/:id/put-away     take one off the lists, or put it back. The kinds
 *                                    are the ones in MADE: skins, stages, works, maps,
 *                                    species and moves
 *
 * Everything else about each of them is under its own name (skins.ts,
 * stages.ts, works.ts, maps.ts, species.ts, moves.ts). These are the same for
 * all of them, so they are here once. As with a save, whose things these are
 * is not in the request.
 */

import { Hono } from "hono";
import { z } from "zod";

import { MADE } from "@mba/core";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { listMade, setPutAway } from "../made.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";

/** It is one word. */
const MAX_PUT_AWAY_BYTES = 1024;

const putAwaySchema = z.object({ putAway: z.boolean() });

export function madeRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/made", (c) => c.json(listMade(read, getUserId(read, c))));

  for (const what of MADE) {
    // A PUT that says what should be true, as for retiring (admin.ts): it is
    // the same request however often it is sent.
    routes.put(`/${what}/:id/put-away`, jsonBodyLimit(MAX_PUT_AWAY_BYTES), async (c) => {
      const id = c.req.param("id");
      const body = await readBody(c, putAwaySchema);
      if (!body.ok) return refuse(c, body.error);

      const { putAway } = body.value;
      const done = perform((world) => setPutAway(world, getUserId(read, c), what, id, putAway));
      if (!done.ok) return refuse(c, done.error);
      return c.json({ id, putAway });
    });
  }

  return routes;
}
