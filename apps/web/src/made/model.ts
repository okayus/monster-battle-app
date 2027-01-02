/** The list of what the player made, and how it changes, as pure functions. */

import type { Made, MadeThing, MadeThings } from "@mba/core";

/** The things that are on the lists, and the ones that are put away, each in the order they came in. */
export function apart(things: readonly MadeThing[]): { out: MadeThing[]; away: MadeThing[] } {
  return {
    out: things.filter((thing) => !thing.putAway),
    away: things.filter((thing) => thing.putAway),
  };
}

/** Everything, once one thing was put away or brought out again. */
export function withPutAway(
  made: MadeThings,
  what: Made,
  id: string,
  putAway: boolean,
): MadeThings {
  const things = made[what].map((thing) => (thing.id === id ? { ...thing, putAway } : thing));
  return { ...made, [what]: things };
}

/** The day, as a number that is one more for the day after, wherever the clock is set. */
function dayOf(time: Date): number {
  return Date.UTC(time.getFullYear(), time.getMonth(), time.getDate()) / 86_400_000;
}

/**
 * When something was kept, for telling apart two that have one name: by the
 * clock of whoever is looking, and closer the more recent it is.
 */
export function whenKept(at: Date, now: Date): string {
  const clock = `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  const ago = dayOf(now) - dayOf(at);
  if (ago === 0) return `きょう ${clock}`;
  if (ago === 1) return `きのう ${clock}`;
  const day = `${at.getMonth() + 1}月${at.getDate()}日`;
  if (at.getFullYear() !== now.getFullYear()) return `${at.getFullYear()}年${day}`;
  return `${day} ${clock}`;
}
