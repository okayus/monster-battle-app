/**
 * Species routes, for whoever makes a map.
 *
 *   GET /api/species   the monsters there are to put in the grass of a map
 *
 * The admin's list is another one (`/api/admin/species`): it has what a
 * monster is like in a battle, and the ones that were retired. This one is
 * what a map editor offers, and says no more of a monster than what it is
 * called and what it is drawn in.
 */

import { Hono } from "hono";

import type { Read } from "@mba/db";

import { offeredSpecies } from "../monsters.js";

export function speciesRoutes(read: Read) {
  const routes = new Hono();

  routes.get("/", (c) => c.json(offeredSpecies(read)));

  return routes;
}
