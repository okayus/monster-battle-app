/**
 * Work routes.
 *
 *   GET  /api/works       every work by name, for choosing one to play
 *   POST /api/works       a work that was put together: checked, then kept
 *   GET  /api/works/:id   a work: its cast, and its stages or its maps in order
 *   PUT  /api/works/:id   the same work, put together another way
 *
 * A work names its pictures and its stages by id, and whoever plays it asks
 * for each of them as it would by itself. Nothing is asked of these while a
 * work of stages is played, and nobody is told how it went. A work of maps
 * is another matter: where a player is in one is the server's to know, and
 * what is asked while it is played is in playing.ts. Putting a work away is
 * in made.ts.
 */

import { Hono } from "hono";
import { z } from "zod";

import type { WorkDesign } from "@mba/core";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";
import { changeWork, findWork, listWorks, makeWork } from "../works.js";

/**
 * The largest work there can be is 23 ids and 56 characters of names: about
 * 1.2 KB, and 1.6 KB from a client that writes every character as an escape.
 * A work has as many maps, at most, as it can have stages.
 */
const MAX_WORK_BYTES = 4 * 1024;

/**
 * Shape only: is each field there, and of the right type. How long a name may
 * be and how many stages or maps there may be are `checkWork`'s to decide,
 * and whether an id stands for anything is `works.ts`'s.
 *
 * That a work is of stages or of maps, and not of both, is shape: each of the
 * two is an object that says which it is and has the one list.
 */
const workSchema: z.ZodType<WorkDesign> = z.object({
  name: z.string(),
  cast: z.object({
    skins: z.object({
      me: z.string().optional(),
      enemy: z.string().optional(),
      friend: z.string().optional(),
    }),
    names: z.object({ me: z.string().optional(), friend: z.string().optional() }),
  }),
  places: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("stages"), stageIds: z.array(z.string()) }),
    z.object({
      kind: z.literal("maps"),
      mapIds: z.array(z.string()),
      partnerId: z.string().optional(),
    }),
  ]),
});

export function workRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/", (c) => c.json(listWorks(read, getUserId(read, c))));

  routes.post("/", jsonBodyLimit(MAX_WORK_BYTES), async (c) => {
    const body = await readBody(c, workSchema);
    if (!body.ok) return refuse(c, body.error);

    const made = perform((world) => makeWork(world, getUserId(read, c), body.value));
    if (!made.ok) return refuse(c, made.error);

    const { id } = made.value;
    return c.json({ id }, 201, { Location: `/api/works/${id}` });
  });

  routes.get("/:id", (c) => {
    const work = findWork(read, getUserId(read, c), c.req.param("id"));
    if (work === undefined) return refuse(c, { kind: "not_found" });
    return c.json(work);
  });

  routes.put("/:id", jsonBodyLimit(MAX_WORK_BYTES), async (c) => {
    // Read before it is asked whose the work is, and looked at after (works.ts).
    const body = await readBody(c, workSchema);
    const changed = perform((world) =>
      changeWork(world, getUserId(read, c), c.req.param("id"), body),
    );
    if (!changed.ok) return refuse(c, changed.error);
    return c.json(changed.value);
  });

  return routes;
}
