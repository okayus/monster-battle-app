/**
 * Who plays (docs/04-api-design.md §だれが使うか).
 *
 *   GET  /api/people     everybody, and which of them is asking
 *   POST /api/people     adds somebody
 *   PUT  /api/me         picks who this browser is used by from here on
 *   PUT  /api/me/name    has whoever is asking go by another name
 *
 * There is no way to change what somebody else is called, and none to remove
 * anybody.
 */

import { Hono } from "hono";
import { z } from "zod";

import type { PersonInput } from "@mba/core";

import { askerOf, getUserId, pickUser } from "../auth.js";
import { jsonBodyLimit, readBody } from "../http.js";
import { addPerson, listPeople, renamePerson } from "../people.js";
import { refuse } from "../refusals.js";
import type { Runtime } from "../runtime.js";

/** A name, or an id. */
const MAX_PERSON_BYTES = 1024;

const personSchema: z.ZodType<PersonInput> = z.object({ name: z.string() });
const pickSchema = z.object({ id: z.string() });

export function peopleRoutes({ read, perform }: Runtime) {
  const routes = new Hono();

  routes.get("/people", (c) => c.json(listPeople(read, askerOf(read, c))));

  // Whoever was added is on the list. Nothing is to be had at an address of
  // their own, so there is no `Location`. And they are not picked by it: one
  // who sets this up for everybody adds them one after another.
  routes.post("/people", jsonBodyLimit(MAX_PERSON_BYTES), async (c) => {
    const body = await readBody(c, personSchema);
    if (!body.ok) return refuse(c, body.error);

    const added = perform((world) => addPerson(world, body.value));
    return added.ok ? c.json(added.value, 201) : refuse(c, added.error);
  });

  routes.put("/me", jsonBodyLimit(MAX_PERSON_BYTES), async (c) => {
    const body = await readBody(c, pickSchema);
    if (!body.ok) return refuse(c, body.error);

    const picked = pickUser(read, c, body.value.id);
    return picked.ok ? c.json(picked.value) : refuse(c, picked.error);
  });

  routes.put("/me/name", jsonBodyLimit(MAX_PERSON_BYTES), async (c) => {
    const body = await readBody(c, personSchema);
    if (!body.ok) return refuse(c, body.error);

    const named = perform((world) => renamePerson(world, getUserId(read, c), body.value));
    return named.ok ? c.json(named.value) : refuse(c, named.error);
  });

  return routes;
}
