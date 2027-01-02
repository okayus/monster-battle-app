/**
 * The map in the making, as the browser keeps it while the page is closed.
 *
 * It is read as anything from outside is. What comes out of here is held to
 * what the rest of the editor counts on: that the map in hand can be kept as
 * soon as it has a name. The rules are the ones a map is kept by
 * (`checkMadeMap`).
 *
 * Who turns up in the grass is read as ids and steps, and no more is asked of
 * them here. Whether there are such monsters is the server's to say, and the
 * editor leaves out the ones it is not offered once it knows which those are
 * (`held_to` in model.ts).
 */

import { TILE_KINDS, checkMadeMap } from "@mba/core";

import { idIn, isRecord, listIn, oneOf, positionIn, recordIn } from "../draft.js";
import type { Drafted } from "../draft.js";
import { BRUSHES, FREQUENCIES, newMap, paint } from "./model.js";
import type { Frequency, Painting } from "./model.js";

/**
 * The editor as text: the map and the name typed so far, which map is being
 * mended, who turns up and the brush in hand. How many were left out of the
 * map when it was opened is not kept: that was said then.
 */
function toDraft({ keeping, name, map, meets, brush }: Painting): string {
  return JSON.stringify({ mending: keeping.id, name, map, meets, brush });
}

function fromDraft(text: string): Painting | null {
  const kept = recordIn(text);
  if (kept === null) return null;
  const { mending, name, brush } = kept;
  const [map, meets] = [mapIn(kept.map), meetsIn(kept.meets)];
  if (map === null || meets === null) return null;

  let state: Painting = { ...newMap(), keeping: { id: idIn(mending) }, name: "", map, meets };
  // Through what takes the same from the screen, which keeps only what can be had there.
  if (typeof name === "string") state = paint(state, { kind: "named", name });
  const inHand = oneOf(BRUSHES, brush);
  return inHand === null ? state : paint(state, { kind: "brush_picked", brush: inHand });
}

export const MAP_DRAFT: Drafted<Painting> = { of: "map", anew: newMap, toDraft, fromDraft };

/** What stands in for a name nobody has typed yet, while the rest is checked. */
const UNNAMED = "-";

/** A map that can be kept once it has a name, or null. */
function mapIn(value: unknown): Painting["map"] | null {
  if (!isRecord(value)) return null;
  const { width, height } = value;
  const tiles = listIn(value.tiles, (kind) => oneOf(TILE_KINDS, kind));
  const spawn = positionIn(value.spawn);
  // A map may have no way out. One that has something else there is not a map.
  const exit = value.exit === undefined ? undefined : positionIn(value.exit);
  if (typeof width !== "number" || typeof height !== "number") return null;
  if (tiles === null || spawn === null || exit === null) return null;

  const map = { width, height, tiles, spawn, exit };
  return checkMadeMap({ ...map, name: UNNAMED, encounters: [] }).ok ? map : null;
}

/** Who turns up, by their id, and how often: or null for what is something else. */
function meetsIn(value: unknown): Painting["meets"] | null {
  if (!isRecord(value) || Array.isArray(value)) return null;
  const meets: Record<string, Frequency> = {};
  for (const [id, step] of Object.entries(value)) {
    const frequency = oneOf(FREQUENCIES, step);
    if (idIn(id) === null || frequency === null) return null;
    meets[id] = frequency;
  }
  return meets;
}
