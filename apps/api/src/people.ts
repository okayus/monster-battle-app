/**
 * Who plays: the list to pick from, adding somebody, and what somebody is
 * called.
 *
 * Who is asking is not answered here but in auth.ts, and picking somebody
 * writes nothing down. Nobody is ever removed: everything they made is theirs
 * (docs/03-data-model.md §削除しない).
 */

import { asc } from "drizzle-orm";

import { checkPerson, err, ok } from "@mba/core";
import type { Checked, People, PersonError, PersonInput, Result } from "@mba/core";
import { users } from "@mba/db";
import type { Read } from "@mba/db";

import type { Asker, UserId } from "./auth.js";
import type { Decision, World } from "./runtime.js";

/** Why somebody cannot be called that: it is no name, or somebody else has it. */
export type PersonRefusal = PersonError | { kind: "name_taken" };

/** Everybody who plays, whoever was there first first, and which of them is asking. */
export function listPeople(read: Read, { userId, picked }: Asker): People {
  const people = read
    .select({ id: users.id, name: users.displayName })
    .from(users)
    // Stamped to the second. Two of one second are told apart by name, and then by id.
    .orderBy(asc(users.createdAt), asc(users.displayName), asc(users.id))
    .all();
  return { people, me: userId, picked };
}

/**
 * The rule for a name, and that nobody else goes by it.
 *
 * Two of one name could not be told apart on the list they are picked from.
 * And one who was added twice, by a button that was pressed twice, would be
 * there for good.
 */
function acceptName(
  read: Read,
  input: PersonInput,
  whose?: UserId,
): Result<Checked<PersonInput>, PersonRefusal> {
  const checked = checkPerson(input);
  if (!checked.ok) return checked;
  const name = checked.value.name.trim();
  const taken = read
    .select({ id: users.id, name: users.displayName })
    .from(users)
    .all()
    .some((user) => user.id !== whose && user.name.trim() === name);
  return taken ? err({ kind: "name_taken" }) : checked;
}

/** Adds somebody, with the monster everybody begins with. */
export function addPerson(
  { read, newId }: Pick<World, "read" | "newId">,
  input: PersonInput,
): Result<Decision<{ id: string }>, PersonRefusal> {
  const accepted = acceptName(read, input);
  if (!accepted.ok) return accepted;

  const id = newId();
  return ok({
    answer: { id },
    changes: [{ kind: "person_added", id, person: accepted.value, monsterId: newId() }],
  });
}

/** Has whoever is asking go by another name. */
export function renamePerson(
  { read }: Pick<World, "read">,
  userId: UserId,
  input: PersonInput,
): Result<Decision<{ name: string }>, PersonRefusal> {
  const accepted = acceptName(read, input, userId);
  if (!accepted.ok) return accepted;
  return ok({
    answer: { name: accepted.value.name },
    changes: [{ kind: "person_renamed", userId, person: accepted.value }],
  });
}
