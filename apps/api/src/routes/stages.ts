/**
 * Stage routes.
 *
 *   GET /api/stages       every stage by name, for choosing one to play
 *   GET /api/stages/:id   a stage: its squares, and what is put on it
 *
 * Nothing is asked of these while a stage is played. Every step of a run is
 * taken in the browser (docs/05-roadmap.md, Step 17).
 */

import { Hono } from "hono";

import { refuse } from "../refusals.js";
import { findStage, listStages } from "../stages.js";

export function stageRoutes() {
  const routes = new Hono();

  routes.get("/", (c) => c.json(listStages()));

  routes.get("/:id", (c) => {
    const stage = findStage(c.req.param("id"));
    if (stage === undefined) return refuse(c, { kind: "forbidden" });
    return c.json(stage);
  });

  return routes;
}
