/**
 * Painting a map: everything the map editor knows, and every way it changes,
 * as pure functions.
 *
 * The editor only makes maps that can be walked on. Where a player comes in
 * and the way out stay on tiles that can be stood on, and are never the same
 * tile. That is so nobody is told afterwards that theirs cannot be kept. It
 * is not a defence: a map that is sent is checked by the server
 * (`checkMadeMap` in `@mba/core`), whatever was painted here.
 *
 * Who turns up in the grass is chosen by how often, in three steps, and not
 * by a number. The server keeps a weight, as it does for the maps that come
 * with the game, and this file says which weight each step is.
 *
 * A map that was kept is not painted over. Kept again it is a new map, which
 * takes the place of the old one in the works of whoever painted it. So the
 * editor knows whether what is in hand is kept somewhere already, and where.
 */

import { MAP_LIMITS, TILE_KINDS, canStandOn, checkMadeMap, isWalkable, tileAt } from "@mba/core";
import type { KeptMap, MadeMap, MapDesign, MapError, Position, TileKind } from "@mba/core";

import { keptUnder } from "../keeping.js";
import type { Keeping } from "../keeping.js";

/** How large a map is that is begun here. One that was kept another size is opened as it is. */
export const NEW_MAP_SIZE = { width: 16, height: 12 } as const;

/** What a press on a tile does: paint a kind of tile, move where a player comes in, or put the way out down. */
export const BRUSHES = [...TILE_KINDS, "spawn", "exit"] as const;
export type Brush = (typeof BRUSHES)[number];

/** How often a monster turns up in the grass, where it turns up at all. */
export const FREQUENCIES = ["rare", "usual", "often"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/**
 * The weight each step is kept as. They are far enough apart to be felt:
 * beside one that turns up as usual, "often" is met twice as much, and
 * "rare" a third as much.
 */
export const WEIGHTS: Record<Frequency, number> = { rare: 1, usual: 3, often: 6 };

/** The step a weight is nearest to. The weights of a map that was kept here are each exactly one of them. */
export function frequencyOf(weight: number): Frequency {
  if (weight < 2) return "rare";
  return weight < 5 ? "usual" : "often";
}

export interface Painting {
  /** The map that is being mended, or none for one that has not been kept. */
  keeping: Keeping;
  name: string;
  /** The map without its name, which is above, as it is typed. */
  map: Omit<MadeMap, "name">;
  /** How often each monster turns up, by its id. One that does not turn up is not in here. */
  meets: Readonly<Record<string, Frequency>>;
  brush: Brush;
  /**
   * How many monsters were in the grass of the map in hand that there are no
   * longer to choose from. They were left out, and this is what says so.
   */
  leftOut: number;
}

const LEGEND: Record<string, TileKind> = { ".": "path", g: "grass", T: "tree", w: "water" };

/**
 * What a new map begins as, drawn as text so that it can be read: one string
 * a row, one character a tile. `@` is where a player comes in and `>` is the
 * way out, both on a path.
 */
const NEW_MAP_ART = [
  "TTTTTTTTTTTTTTTT",
  "T@.............T",
  "T..............T",
  "T...gggg.......T",
  "T...gggg.......T",
  "T...gggg.......T",
  "T..............T",
  "T.........ww...T",
  "T.........ww...T",
  "T..............T",
  "T.............>T",
  "TTTTTTTTTTTTTTTT",
];

function fromArt(art: readonly string[]): Omit<MadeMap, "name"> {
  const tiles: TileKind[] = [];
  let spawn: Position = { x: 0, y: 0 };
  let exit: Position | undefined;
  art.forEach((row, y) => {
    [...row].forEach((letter, x) => {
      if (letter === "@") spawn = { x, y };
      if (letter === ">") exit = { x, y };
      tiles.push(LEGEND[letter] ?? "path");
    });
  });
  return { width: art[0]?.length ?? 0, height: art.length, tiles, spawn, exit };
}

/** A map to begin from: one that can be kept as it is, with nobody in its grass yet. */
export function newMap(): Painting {
  return {
    keeping: { id: null },
    name: "あたらしいマップ",
    map: fromArt(NEW_MAP_ART),
    meets: {},
    brush: "grass",
    leftOut: 0,
  };
}

export type PaintEvent =
  | { kind: "named"; name: string }
  | { kind: "brush_picked"; brush: Brush }
  /** A tile was pressed, or the pointer was drawn onto it, with the brush that is in hand. */
  | { kind: "pressed"; at: Position }
  /** How often a monster turns up was chosen, or null for not at all. */
  | { kind: "meeting_picked"; speciesId: string; frequency: Frequency | null }
  /**
   * A map that was kept was opened, in place of the one in hand: the
   * player's own to be mended, and anybody else's to make another from.
   * `offered` are the ids of the monsters there are to choose.
   */
  | { kind: "opened"; map: KeptMap; offered: readonly string[] }
  /**
   * Which monsters there are to choose is known, or known anew. The map in
   * hand may be older than that: painted before one of them was put away, or
   * read back from what the browser kept.
   */
  | { kind: "held_to"; offered: readonly string[] }
  /** What was in hand as this has been kept, under this id: from here on it is that map that is mended. */
  | { kind: "kept"; saved: Keeping; id: string }
  | { kind: "started_anew" };

function same(a: Position, b: Position | undefined): boolean {
  return b !== undefined && a.x === b.x && a.y === b.y;
}

/** The map with a tile painted, or the map it was given where that changes nothing or may not be. */
function painted(map: Painting["map"], at: Position, kind: TileKind): Painting["map"] {
  // Asked of the tile and not of its place in the list: a column past the
  // right edge is a place in the list too, on the row below.
  const now = tileAt(map, at);
  if (now === undefined || now === kind) return map;
  // Where a player comes in, and the way out, stay on what can be stood on.
  // They are moved first, as the start and the goal of a stage are.
  if (!isWalkable(kind) && (same(at, map.spawn) || same(at, map.exit))) return map;
  const tiles = map.tiles.slice();
  tiles[at.y * map.width + at.x] = kind;
  return { ...map, tiles };
}

/** The map after a press with a brush. */
function pressed(map: Painting["map"], at: Position, brush: Brush): Painting["map"] {
  if (brush === "spawn") {
    if (!canStandOn(map, at) || same(at, map.spawn) || same(at, map.exit)) return map;
    return { ...map, spawn: at };
  }
  if (brush === "exit") {
    // Pressed where it is, the way out is taken away: a map may have none.
    if (same(at, map.exit)) return { ...map, exit: undefined };
    if (!canStandOn(map, at) || same(at, map.spawn)) return map;
    return { ...map, exit: at };
  }
  return painted(map, at, brush);
}

/** Whether a brush paints while the pointer is drawn across the tiles. The two that put one thing down do not. */
export function strokes(brush: Brush): boolean {
  return brush !== "spawn" && brush !== "exit";
}

/** A kept map as the editor has one in hand, with what is no longer to be had left out. */
function opened(
  { id, mine, name, width, height, tiles, spawn, exit, encounters }: KeptMap,
  offered: readonly string[],
): Painting {
  const meets: Record<string, Frequency> = {};
  let leftOut = 0;
  for (const { speciesId, weight } of encounters) {
    if (offered.includes(speciesId)) meets[speciesId] = frequencyOf(weight);
    else leftOut += 1;
  }
  return {
    // Only its maker's to mend (the server asks as well). Anybody else's is where a new one begins.
    keeping: { id: mine ? id : null },
    name: name.slice(0, MAP_LIMITS.maxNameLength),
    map: { width, height, tiles, spawn, exit },
    meets,
    brush: "grass",
    leftOut,
  };
}

/** The next state. When nothing changes it is the state it was given, the very object. */
export function paint(state: Painting, event: PaintEvent): Painting {
  switch (event.kind) {
    case "named":
      return { ...state, name: event.name.slice(0, MAP_LIMITS.maxNameLength) };
    case "brush_picked":
      return state.brush === event.brush ? state : { ...state, brush: event.brush };
    case "pressed": {
      const map = pressed(state.map, event.at, state.brush);
      return map === state.map ? state : { ...state, map };
    }
    case "meeting_picked": {
      const { speciesId, frequency } = event;
      if ((state.meets[speciesId] ?? null) === frequency) return state;
      const { [speciesId]: _was, ...others } = state.meets;
      return {
        ...state,
        meets: frequency === null ? others : { ...others, [speciesId]: frequency },
      };
    }
    case "opened":
      return opened(event.map, event.offered);
    case "held_to": {
      const stays = (id: string) => event.offered.includes(id);
      const ids = Object.keys(state.meets);
      const gone = ids.filter((id) => !stays(id)).length;
      if (gone === 0) return state;
      const meets = Object.fromEntries(Object.entries(state.meets).filter(([id]) => stays(id)));
      return { ...state, meets, leftOut: state.leftOut + gone };
    }
    case "kept":
      return keptUnder(state, event.saved, event.id);
    case "started_anew":
      return newMap();
  }
}

/** The map as it would be sent to be kept: its name without the spaces round it, and who turns up by weight. */
export function toDesign({ name, map, meets }: Painting): MapDesign {
  const encounters = Object.entries(meets)
    // In the order of their ids, so that the same map is the same text whatever was picked first.
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([speciesId, frequency]) => ({ speciesId, weight: WEIGHTS[frequency] }));
  return { ...map, name: name.trim(), encounters };
}

/** Why the map cannot be kept as it is, or null when it can: by the rules the server checks by. */
export function whyNotKept(state: Painting): MapError["kind"] | null {
  const checked = checkMadeMap(toDesign(state));
  return checked.ok ? null : checked.error.kind;
}

/** Whether the map has grass in it that nobody turns up in. */
export function grassIsEmpty({ map, meets }: Painting): boolean {
  return map.tiles.includes("grass") && Object.keys(meets).length === 0;
}

/** What is on a tile besides what it is made of. */
export function markAt(map: Painting["map"], at: Position): "spawn" | "exit" | null {
  if (same(at, map.spawn)) return "spawn";
  return same(at, map.exit) ? "exit" : null;
}
