/**
 * Map routes.
 *
 *   GET  /api/maps             the maps whoever is asking made, by name
 *   POST /api/maps             a map that was made: checked, then kept
 *   GET  /api/maps/:id         a map of the game that comes with the app: the grid,
 *                              where a new player starts, and its exits
 *   GET  /api/maps/:id/design  a map that was made, as it was kept, with who turns
 *                              up on it
 *   POST /api/maps/:id/mends   what became of a map of one's own: kept as a new
 *                              one, which takes the old one's place in its
 *                              maker's works
 *
 * Two kinds of map, and a path for reading each. The maps of the game that
 * comes with the app are master data: they are written through the admin API
 * (`/api/admin/maps`), behind its own authorization, and read here as the
 * game walks on them. A map somebody made is kept here and never changed, as
 * a stage is. It is not walked on by itself. It is played where it lies in a
 * work, and that is asked of the work (routes/playing.ts). Putting one away
 * is with the other things that are made (routes/made.ts).
 */

import { Hono } from "hono";
import { z } from "zod";

import { TILE_KINDS } from "@mba/core";
import type { MapDesign } from "@mba/core";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { findKeptMap, listOwnMaps, makeMap } from "../made-maps.js";
import { findMap } from "../maps.js";
import { mendMap } from "../mending.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";

/** The largest map allowed is 32×32 tile names, about 10 KB, as it is for the admin's. */
const MAX_MAP_BYTES = 64 * 1024;

const tileSchema = z.object({ x: z.number(), y: z.number() });

/**
 * Shape only: is each field there, and of the right type. Whether the map
 * can be walked on — a size within the limits, somewhere to come in that can
 * be stood on — is `checkMadeMap`'s to decide, in `@mba/core`.
 */
const mapSchema: z.ZodType<MapDesign> = z.object({
  name: z.string(),
  width: z.number(),
  height: z.number(),
  // Which words are tile kinds is shape, not a rule: a tile that is not one of
  // these is not a tile.
  tiles: z.array(z.enum(TILE_KINDS)),
  spawn: tileSchema,
  exit: tileSchema.optional(),
  encounters: z.array(z.object({ speciesId: z.string(), weight: z.number() })),
});

export function mapRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/", (c) => c.json(listOwnMaps(read, getUserId(read, c))));

  routes.post("/", jsonBodyLimit(MAX_MAP_BYTES), async (c) => {
    const body = await readBody(c, mapSchema);
    if (!body.ok) return refuse(c, body.error);

    const made = perform((world) => makeMap(world, getUserId(read, c), body.value));
    if (!made.ok) return refuse(c, made.error);

    const { id } = made.value;
    return c.json({ id }, 201, { Location: `/api/maps/${id}/design` });
  });

  routes.get("/:id", (c) => {
    const map = findMap(read, c.req.param("id"));
    if (map === undefined) return refuse(c, { kind: "not_found" });
    return c.json(map);
  });

  routes.get("/:id/design", (c) => {
    const map = findKeptMap(read, getUserId(read, c), c.req.param("id"));
    if (map === undefined) return refuse(c, { kind: "not_found" });
    return c.json(map);
  });

  routes.post("/:id/mends", jsonBodyLimit(MAX_MAP_BYTES), async (c) => {
    // Read before it is asked whose the map is, and looked at after (mending.ts).
    const body = await readBody(c, mapSchema);
    const mended = perform((world) => mendMap(world, getUserId(read, c), c.req.param("id"), body));
    if (!mended.ok) return refuse(c, mended.error);

    const { id } = mended.value;
    return c.json({ id }, 201, { Location: `/api/maps/${id}/design` });
  });

  return routes;
}
