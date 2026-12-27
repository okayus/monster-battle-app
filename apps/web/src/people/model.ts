/**
 * Who plays, as the page has it: what follows from what `GET /api/people`
 * answered, and what it is after somebody was added or named again.
 */

import { checkPerson } from "@mba/core";
import type { People, Person } from "@mba/core";

/**
 * Whether it has to be said who plays before anything else: there is more
 * than one who does, and nobody was picked in this browser.
 */
export function mustPick({ people, picked }: People): boolean {
  return !picked && people.length > 1;
}

/**
 * Whether there is one who plays, and so nobody ever had to say so. That
 * stops with the second one. Whoever adds them is the first, and has to be
 * picked before that: the page would ask who plays in the middle of it all.
 */
export function unsaid({ people, picked }: People): boolean {
  return !picked && people.length === 1;
}

/** What whoever plays is called. */
export function myName({ people, me }: People): string {
  return people.find((person) => person.id === me)?.name ?? "";
}

/** With one more, who comes after everybody else. */
export function withPerson(all: People, person: Person): People {
  return { ...all, people: [...all.people, person] };
}

/** With whoever plays going by another name. */
export function withMyName(all: People, name: string): People {
  return {
    ...all,
    people: all.people.map((person) => (person.id === all.me ? { ...person, name } : person)),
  };
}

/** Whether what was typed would do for a name. Whether somebody has it is for the server to say. */
export function isName(typed: string): boolean {
  return checkPerson({ name: typed.trim() }).ok;
}
