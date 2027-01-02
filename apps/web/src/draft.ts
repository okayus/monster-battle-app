/**
 * What somebody was making, as text: what the browser keeps of an editor
 * while the page is closed (docs/02-sprite-format.md §描きかけと作りかけ).
 *
 * What is kept, and what is made of it when it is read back, is each
 * editor's to say (`toDraft` and `fromDraft`, beside its model). Here is what
 * they have in common: the name it is kept under, and how a text is looked at
 * that has been where the program cannot see what happens to it. When it is
 * read and when it is written is in `useDraft.ts`.
 */

import { FIRST_PERSON_ID } from "@mba/core";
import type { Position } from "@mba/core";

/** An editor that what is in hand in can be kept of. */
export interface Drafted<S> {
  /** What sort of thing it makes. The name it is kept under has this in it. */
  of: "pen" | "dots" | "stage" | "work" | "map";
  /** The editor with something new in hand: how it opens where nothing was kept. */
  anew: () => S;
  /** The editor as text, or null for one that `fromDraft` would not take back. */
  toDraft: (state: S) => string | null;
  /** The editor as `toDraft` wrote it out, or null for a text that is not one. It never throws. */
  fromDraft: (text: string) => S | null;
}

/**
 * Where the browser keeps it: in a place of its own for each who uses this
 * browser, by their id. The first person's is where it was while there was
 * nobody else, so what they were drawing then is still there.
 */
export function draftKey(of: Drafted<unknown>["of"], me: string): string {
  const key = `mba:${of}-draft`;
  return me === FIRST_PERSON_ID ? key : `${key}:${me}`;
}

/** Whether something read out of a text has fields to look at. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** What a text holds, where that has fields, and null for any other text. */
export function recordIn(text: string): Record<string, unknown> | null {
  try {
    const kept: unknown = JSON.parse(text);
    return isRecord(kept) ? kept : null;
  } catch {
    return null;
  }
}

/** What is made of each thing in a list, or null where there is no list, or nothing can be made of one of them. */
export function listIn<T>(value: unknown, read: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const items: readonly unknown[] = value;
  const list: T[] = [];
  for (const item of items) {
    const one = read(item);
    if (one === null) return null;
    list.push(one);
  }
  return list;
}

/** A place on a grid, or null for what has not the two numbers of one. Whether it is on the grid is not asked here. */
export function positionIn(value: unknown): Position | null {
  if (!isRecord(value)) return null;
  const { x, y } = value;
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
}

/** The one of these it is, or null for anything else. */
export function oneOf<T>(all: readonly T[], value: unknown): T | null {
  return all.find((each) => each === value) ?? null;
}

/**
 * The characters an id is made of, and no more of them than there would be:
 * one the server gave to something, or one of the few that came with the game.
 */
const ID = /^[0-9a-z-]{1,64}$/;

/** An id, or null for what does not look like one. It goes into the address of a request. */
export function idIn(value: unknown): string | null {
  return typeof value === "string" && ID.test(value) ? value : null;
}
