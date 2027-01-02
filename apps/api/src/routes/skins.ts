/**
 * Skin routes — the first slice that goes all the way through
 * (docs/05-roadmap.md, Step 2).
 *
 *   GET  /api/skins             every skin by name, for choosing what to wear
 *   POST /api/skins             the editor's output: validated, then stored twice
 *   GET  /api/skins/:id         the render-ready form, exactly as stored
 *   GET  /api/skins/:id/source  the editable form, for opening a skin in the editor
 *   POST /api/skins/:id/mends   what became of a skin of one's own: stored as a new
 *                               one, in its place
 *
 * Putting one away is in made.ts.
 *
 * There is no zod schema here, on purpose. `parseSkin` is the single trust
 * boundary for skins (docs/02-sprite-format.md), and a second description of
 * the same shape would drift from it.
 */

import { Hono } from "hono";

import { SKIN_SPEC } from "@mba/sprite";

import { getUserId } from "../auth.js";
import { jsonBodyLimit, readJson } from "../http.js";
import { mendSkin } from "../mending.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";
import { drawSkin, listWearable, storedDrawing, storedSource } from "../skins.js";

export function skinRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  // Names only. A drawing is asked for by id, by whoever wants to show it.
  routes.get("/", (c) => c.json(listWearable(read, getUserId(read, c))));

  routes.post(
    "/",
    // Two size limits, two different jobs. This one stops the server from
    // buffering an arbitrarily large request, and it runs before a single byte
    // is parsed. `parseSkin` has its own cap (same number) on what may be
    // *stored*; that one cannot protect the process, because by the time it
    // runs the body is already in memory.
    jsonBodyLimit(SKIN_SPEC.maxBytes),
    async (c) => {
      const body = await readJson(c);
      if (!body.ok) return refuse(c, body.error);

      const drawn = perform((world) => drawSkin(world, getUserId(read, c), body.value));
      if (!drawn.ok) return refuse(c, drawn.error);

      const { id } = drawn.value;
      return c.json({ id }, 201, { Location: `/api/skins/${id}` });
    },
  );

  // The stored text goes out as it is, already JSON (see skins.ts).
  routes.get("/:id", (c) => {
    const text = storedDrawing(read, c.req.param("id"));
    if (text === undefined) return refuse(c, { kind: "not_found" });
    return c.body(text, 200, { "Content-Type": "application/json" });
  });

  routes.get("/:id/source", (c) => {
    const text = storedSource(read, c.req.param("id"));
    if (text === undefined) return refuse(c, { kind: "not_found" });
    return c.body(text, 200, { "Content-Type": "application/json" });
  });

  // The same two size limits as for a new one.
  routes.post("/:id/mends", jsonBodyLimit(SKIN_SPEC.maxBytes), async (c) => {
    // Read before it is asked whose the skin is, and looked at after (mending.ts).
    const body = await readJson(c);
    const mended = perform((world) => mendSkin(world, getUserId(read, c), c.req.param("id"), body));
    if (!mended.ok) return refuse(c, mended.error);

    const { id } = mended.value;
    return c.json({ id }, 201, { Location: `/api/skins/${id}` });
  });

  return routes;
}
