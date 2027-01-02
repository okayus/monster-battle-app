/**
 * Species routes, for whoever makes a game of their own.
 *
 *   GET  /api/species       the monsters there are to choose: the asker's own, and the game's
 *   POST /api/species       a monster that was made: checked, then kept
 *   PUT  /api/species/:id   the same over one of the asker's own
 *
 * The admin's paths are others (`/api/admin/species`). Those write the
 * monsters that come with the game, and list the ones that were retired. What
 * is made here has an owner, is not master data, and is the admin's neither
 * to see nor to change (retirement.ts).
 *
 * A monster is written over, as a work is: it is a name, three numbers and
 * what it points at. Only whoever made it may, and only they may put it in
 * the grass of a map or give it to whoever plays a work (made-monsters.ts).
 */

import { Hono } from "hono";
import { z } from "zod";

import type { SpeciesInput } from "@mba/core";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { changeSpecies, makeSpecies, offeredSpecies } from "../made-monsters.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";

/** A species is a handful of numbers and ids, as it is for the admin's. */
const MAX_SPECIES_BYTES = 4 * 1024;

/**
 * Shape only: is each field there, and of the right type. The ranges are
 * `checkSpecies`'s to decide, in `@mba/core`, and whether an id stands for
 * anything is made-monsters.ts's.
 */
const speciesSchema: z.ZodType<SpeciesInput> = z.object({
  name: z.string(),
  maxHp: z.number(),
  attack: z.number(),
  defense: z.number(),
  skinId: z.string(),
  moveIds: z.array(z.string()),
});

export function speciesRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/", (c) => c.json(offeredSpecies(read, getUserId(read, c))));

  routes.post("/", jsonBodyLimit(MAX_SPECIES_BYTES), async (c) => {
    const body = await readBody(c, speciesSchema);
    if (!body.ok) return refuse(c, body.error);

    const made = perform((world) => makeSpecies(world, getUserId(read, c), body.value));
    if (!made.ok) return refuse(c, made.error);
    return c.json(made.value, 201);
  });

  routes.put("/:id", jsonBodyLimit(MAX_SPECIES_BYTES), async (c) => {
    // Read before it is asked whose the monster is, and looked at after (made-monsters.ts).
    const body = await readBody(c, speciesSchema);
    const changed = perform((world) =>
      changeSpecies(world, getUserId(read, c), c.req.param("id"), body),
    );
    if (!changed.ok) return refuse(c, changed.error);
    return c.json(changed.value);
  });

  return routes;
}
