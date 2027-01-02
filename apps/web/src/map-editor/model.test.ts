import { describe, expect, it } from "vitest";

import { MAP_LIMITS, canStandOn, checkMadeMap, tileAt } from "@mba/core";
import type { KeptMap, Position, TileKind } from "@mba/core";

import {
  BRUSHES,
  FREQUENCIES,
  NEW_MAP_SIZE,
  WEIGHTS,
  frequencyOf,
  grassIsEmpty,
  markAt,
  newMap,
  paint,
  strokes,
  toDesign,
  whyNotKept,
} from "./model.js";
import type { Brush, PaintEvent, Painting } from "./model.js";

// ---------------------------------------------------------------------------
// The map a new one begins as (model.ts), for reading the coordinates:
//
//      0123456789012345
//    0 TTTTTTTTTTTTTTTT
//    1 T@.............T     @ (1,1) where a player comes in
//    3 T...gggg.......T     g grass, from (4,3) to (7,5)
//    7 T.........ww...T     w water, (10,7) to (11,8)
//   10 T.............>T     > (14,10) the way out
//   11 TTTTTTTTTTTTTTTT
// ---------------------------------------------------------------------------

const SPAWN: Position = { x: 1, y: 1 };
const EXIT: Position = { x: 14, y: 10 };
const PATH: Position = { x: 2, y: 2 };
const GRASS: Position = { x: 4, y: 3 };
const TREE: Position = { x: 0, y: 0 };
const WATER: Position = { x: 10, y: 7 };

/** The state after each of these has happened, in order. */
function through(state: Painting, ...events: PaintEvent[]): Painting {
  return events.reduce(paint, state);
}

/** Presses one tile with one brush. */
function pressedWith(state: Painting, brush: Brush, at: Position): Painting {
  return through(state, { kind: "brush_picked", brush }, { kind: "pressed", at });
}

const kindAt = (state: Painting, at: Position): TileKind | undefined => tileAt(state.map, at);

// ---------------------------------------------------------------------------

describe("a new map", () => {
  it("is as large as a map is begun here, with somewhere to come in and a way out", () => {
    const { map } = newMap();
    expect(map).toMatchObject({ ...NEW_MAP_SIZE, spawn: SPAWN, exit: EXIT });
    expect(map.tiles).toHaveLength(NEW_MAP_SIZE.width * NEW_MAP_SIZE.height);
    expect(kindAt(newMap(), GRASS)).toBe("grass");
    expect(kindAt(newMap(), TREE)).toBe("tree");
    expect(kindAt(newMap(), WATER)).toBe("water");
  });

  it("can be kept as it is: by the rules the server checks by", () => {
    expect(whyNotKept(newMap())).toBeNull();
    expect(checkMadeMap(toDesign(newMap())).ok).toBe(true);
  });

  it("has nobody in its grass yet, and says so", () => {
    expect(toDesign(newMap()).encounters).toEqual([]);
    expect(grassIsEmpty(newMap())).toBe(true);
  });

  it("is a new one each time: painting one does not paint the next", () => {
    const first = pressedWith(newMap(), "water", PATH);
    expect(kindAt(first, PATH)).toBe("water");
    expect(kindAt(newMap(), PATH)).toBe("path");
  });
});

describe("the name", () => {
  it("is what is typed, and no longer than it may be", () => {
    const long = "あ".repeat(MAP_LIMITS.maxNameLength + 5);
    expect(paint(newMap(), { kind: "named", name: long }).name).toHaveLength(
      MAP_LIMITS.maxNameLength,
    );
  });

  it("is sent without the spaces round it, and has to be there", () => {
    const state = paint(newMap(), { kind: "named", name: "  もり " });
    expect(toDesign(state).name).toBe("もり");
    expect(whyNotKept(paint(newMap(), { kind: "named", name: "   " }))).toBe("bad_name");
  });
});

describe("a brush", () => {
  it("is the one that was picked, and the very state when it is in hand already", () => {
    const state = paint(newMap(), { kind: "brush_picked", brush: "water" });
    expect(state.brush).toBe("water");
    expect(paint(state, { kind: "brush_picked", brush: "water" })).toBe(state);
  });

  it("paints while it is drawn across the tiles, unless it puts one thing down", () => {
    expect(BRUSHES.filter(strokes)).toEqual(["path", "grass", "tree", "water"]);
  });

  it.each<TileKind>(["path", "grass", "tree", "water"])("paints %s on a tile", (kind) => {
    const state = pressedWith(newMap(), kind, PATH);
    expect(kindAt(state, PATH)).toBe(kind);
    // And nothing beside it.
    const changed = state.map.tiles.filter((each, i) => each !== newMap().map.tiles[i]);
    expect(changed).toHaveLength(kind === "path" ? 0 : 1);
  });

  it("is the very state over a tile that is of its kind already, and off the map", () => {
    const state = paint(newMap(), { kind: "brush_picked", brush: "grass" });
    expect(paint(state, { kind: "pressed", at: GRASS })).toBe(state);
    expect(paint(state, { kind: "pressed", at: { x: 16, y: 0 } })).toBe(state);
    expect(paint(state, { kind: "pressed", at: { x: 0, y: 12 } })).toBe(state);
    expect(paint(state, { kind: "pressed", at: { x: -1, y: 3 } })).toBe(state);
  });

  it.each<[string, Position]>([
    ["where a player comes in", SPAWN],
    ["the way out", EXIT],
  ])("does not paint what cannot be stood on over %s", (_label, at) => {
    const state = newMap();
    expect(pressedWith(state, "tree", at).map).toBe(state.map);
    expect(pressedWith(state, "water", at).map).toBe(state.map);
    // What can be stood on, it paints there.
    expect(kindAt(pressedWith(state, "grass", at), at)).toBe("grass");
  });
});

describe("a tile beside the two that are held to", () => {
  // The row and the column of where a player comes in, and of the way out.
  it.each<[string, Position]>([
    ["in the row of where a player comes in", { x: 2, y: 1 }],
    ["in its column", { x: 1, y: 2 }],
    ["in the row of the way out", { x: 13, y: 10 }],
    ["in its column", { x: 14, y: 9 }],
  ])("is a tile as any other %s: trees are painted on it, and it has no mark", (_label, at) => {
    expect(markAt(newMap().map, at)).toBeNull();
    expect(kindAt(pressedWith(newMap(), "tree", at), at)).toBe("tree");
  });
});

describe("where a player comes in", () => {
  it("is moved to a tile that can be stood on", () => {
    const state = pressedWith(newMap(), "spawn", GRASS);
    expect(state.map.spawn).toEqual(GRASS);
    expect(markAt(state.map, GRASS)).toBe("spawn");
    expect(markAt(state.map, SPAWN)).toBeNull();
  });

  it.each<[string, Position]>([
    ["a tree", TREE],
    ["water", WATER],
    ["the way out", EXIT],
    ["where it is", SPAWN],
    ["a tile off the map", { x: 16, y: 1 }],
  ])("stays where it is when %s is pressed", (_label, at) => {
    const state = paint(newMap(), { kind: "brush_picked", brush: "spawn" });
    expect(paint(state, { kind: "pressed", at })).toBe(state);
  });
});

describe("the way out", () => {
  it("is moved to a tile that can be stood on", () => {
    const state = pressedWith(newMap(), "exit", PATH);
    expect(state.map.exit).toEqual(PATH);
    expect(markAt(state.map, PATH)).toBe("exit");
    expect(markAt(state.map, EXIT)).toBeNull();
  });

  it("is taken away by a press where it is, and put down again by a press anywhere it may be", () => {
    const none = pressedWith(newMap(), "exit", EXIT);
    expect(none.map.exit).toBeUndefined();
    expect(markAt(none.map, EXIT)).toBeNull();
    // A map without one can be kept: it is where a work ends without a goal.
    expect(whyNotKept(none)).toBeNull();
    expect(toDesign(none).exit).toBeUndefined();
    expect(paint(none, { kind: "pressed", at: GRASS }).map.exit).toEqual(GRASS);
  });

  it.each<[string, Position]>([
    ["a tree", TREE],
    ["water", WATER],
    ["where a player comes in", SPAWN],
    ["a tile off the map", { x: 3, y: 12 }],
  ])("stays where it is when %s is pressed", (_label, at) => {
    const state = paint(newMap(), { kind: "brush_picked", brush: "exit" });
    expect(paint(state, { kind: "pressed", at })).toBe(state);
  });

  it("has a tile of its own once there is none: trees can be painted where it was", () => {
    const none = pressedWith(newMap(), "exit", EXIT);
    expect(kindAt(pressedWith(none, "tree", EXIT), EXIT)).toBe("tree");
  });
});

describe("whatever is painted", () => {
  it("can be kept: every brush pressed on every tile leaves a map the server would take", () => {
    let state = newMap();
    const { width, height } = state.map;
    // Not the same brush on the same tile each time round.
    let turn = 0;
    for (let round = 0; round < BRUSHES.length; round++) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const brush = BRUSHES[(turn++ + round) % BRUSHES.length] ?? "path";
          state = pressedWith(state, brush, { x, y });
          expect(canStandOn(state.map, state.map.spawn)).toBe(true);
        }
      }
      expect(whyNotKept(state)).toBeNull();
    }
  });
});

describe("who turns up in the grass", () => {
  const pick = (speciesId: string, frequency: "rare" | "usual" | "often" | null): PaintEvent => ({
    kind: "meeting_picked",
    speciesId,
    frequency,
  });

  it("is sent by weight, in the order of the ids, whatever was picked first", () => {
    const state = through(
      newMap(),
      pick("rock", "often"),
      pick("drop", "rare"),
      pick("moss", "usual"),
    );
    expect(toDesign(state).encounters).toEqual([
      { speciesId: "drop", weight: WEIGHTS.rare },
      { speciesId: "moss", weight: WEIGHTS.usual },
      { speciesId: "rock", weight: WEIGHTS.often },
    ]);
    expect(grassIsEmpty(state)).toBe(false);
    expect(whyNotKept(state)).toBeNull();
  });

  it("is changed by picking again, and is nobody once nobody is picked", () => {
    const state = through(newMap(), pick("moss", "rare"), pick("moss", "often"));
    expect(toDesign(state).encounters).toEqual([{ speciesId: "moss", weight: WEIGHTS.often }]);
    const none = paint(state, pick("moss", null));
    expect(none.meets).toEqual({});
    expect(toDesign(none).encounters).toEqual([]);
    expect(grassIsEmpty(none)).toBe(true);
  });

  it("is the very state when what is picked is what it has", () => {
    const state = paint(newMap(), pick("moss", "usual"));
    expect(paint(state, pick("moss", "usual"))).toBe(state);
    expect(paint(state, pick("drop", null))).toBe(state);
  });

  it("is not missed on a map without grass", () => {
    let state = newMap();
    state.map.tiles.forEach((kind, i) => {
      if (kind !== "grass") return;
      const at = { x: i % state.map.width, y: Math.floor(i / state.map.width) };
      state = pressedWith(state, "path", at);
    });
    expect(grassIsEmpty(state)).toBe(false);
  });

  it("has three steps, each a weight a map may have, and further apart the higher", () => {
    const weights = FREQUENCIES.map((step) => WEIGHTS[step]);
    expect(weights).toEqual([...weights].sort((a, b) => a - b));
    expect(new Set(weights).size).toBe(3);
    for (const weight of weights) {
      expect(weight).toBeGreaterThanOrEqual(1);
      expect(weight).toBeLessThanOrEqual(MAP_LIMITS.maxWeight);
    }
  });

  it.each([
    [1, "rare"],
    [2, "usual"],
    [3, "usual"],
    [4, "usual"],
    [5, "often"],
    [6, "often"],
    [MAP_LIMITS.maxWeight, "often"],
  ])("reads a weight of %i as %s", (weight, step) => {
    expect(frequencyOf(weight)).toBe(step);
  });

  it("reads each of its own weights back as the step it was", () => {
    for (const step of FREQUENCIES) expect(frequencyOf(WEIGHTS[step])).toBe(step);
  });
});

describe("a map that was kept", () => {
  const KEPT: KeptMap = {
    id: "map-1",
    name: "ちいさいもり",
    mine: true,
    width: 3,
    height: 2,
    tiles: ["path", "grass", "path", "tree", "water", "path"],
    spawn: { x: 0, y: 0 },
    exit: { x: 2, y: 1 },
    encounters: [
      { speciesId: "drop", weight: 1 },
      { speciesId: "moss", weight: 3 },
      { speciesId: "rock", weight: 40 },
    ],
  };
  const ALL = ["drop", "moss", "rock"];

  const open = (map: KeptMap, offered: readonly string[] = ALL) =>
    paint(pressedWith(newMap(), "water", PATH), { kind: "opened", map, offered });

  it("is opened in place of the one in hand, at the size it was kept", () => {
    const state = open(KEPT);
    expect(state.name).toBe("ちいさいもり");
    expect(state.map).toEqual({
      width: 3,
      height: 2,
      tiles: KEPT.tiles,
      spawn: KEPT.spawn,
      exit: KEPT.exit,
    });
    expect(state.meets).toEqual({ drop: "rare", moss: "usual", rock: "often" });
    expect(state.leftOut).toBe(0);
  });

  it("is sent back as it was, where its weights are the editor's own", () => {
    const own = { ...KEPT, encounters: [{ speciesId: "moss", weight: WEIGHTS.usual }] };
    const { id: _id, mine: _mine, ...design } = own;
    expect(toDesign(open(own))).toEqual(design);
  });

  it("is opened without the monsters there are no longer to choose, and says how many", () => {
    const state = open(KEPT, ["moss"]);
    expect(state.meets).toEqual({ moss: "usual" });
    expect(state.leftOut).toBe(2);
    expect(toDesign(state).encounters).toEqual([{ speciesId: "moss", weight: WEIGHTS.usual }]);
    // What it says is of the map that was opened. Another one, or a new one, has nothing left out.
    expect(open(KEPT).leftOut).toBe(0);
    expect(paint(state, { kind: "started_anew" }).leftOut).toBe(0);
  });

  it("is opened without a way out where it has none", () => {
    const { exit: _exit, ...without } = KEPT;
    const state = open(without);
    expect(state.map.exit).toBeUndefined();
    expect(whyNotKept(state)).toBeNull();
  });

  it("is painted on as any other, and the map that was opened is not", () => {
    const state = pressedWith(open(KEPT), "grass", { x: 0, y: 0 });
    expect(kindAt(state, { x: 0, y: 0 })).toBe("grass");
    expect(KEPT.tiles[0]).toBe("path");
  });

  it("is let go of when a new one is begun", () => {
    expect(paint(open(KEPT), { kind: "started_anew" })).toEqual(newMap());
  });
});

describe("which map is in hand", () => {
  const KEPT: KeptMap = {
    id: "map-1",
    name: "ちいさいもり",
    mine: true,
    width: 3,
    height: 2,
    tiles: ["path", "grass", "path", "tree", "water", "path"],
    spawn: { x: 0, y: 0 },
    exit: { x: 2, y: 1 },
    encounters: [],
  };
  const open = (map: KeptMap) => paint(newMap(), { kind: "opened", map, offered: [] });

  it("is none that is kept, for a new one", () => {
    expect(newMap().keeping).toEqual({ id: null });
  });

  it("is the player's own that was opened, to be mended, and none where it is somebody else's", () => {
    expect(open(KEPT).keeping).toEqual({ id: "map-1" });
    expect(open({ ...KEPT, mine: false }).keeping).toEqual({ id: null });
    expect(paint(open(KEPT), { kind: "started_anew" }).keeping).toEqual({ id: null });
  });

  it("stays the same one through whatever is done to it", () => {
    const state = open(KEPT);
    const after = through(
      state,
      { kind: "named", name: "おおきいもり" },
      { kind: "brush_picked", brush: "water" },
      { kind: "pressed", at: { x: 1, y: 0 } },
      { kind: "meeting_picked", speciesId: "moss", frequency: "often" },
      { kind: "held_to", offered: [] },
    );
    expect(after).not.toBe(state);
    expect(after.keeping).toBe(state.keeping);
  });

  it("is the one it was kept as, once it is kept: what is kept next is kept in its place", () => {
    const state = pressedWith(newMap(), "water", PATH);
    const kept = paint(state, { kind: "kept", saved: state.keeping, id: "map-2" });
    expect(kept).toEqual({ ...state, keeping: { id: "map-2" } });
    // And again: a map that was mended is under another id from then on.
    const again = paint(kept, { kind: "kept", saved: kept.keeping, id: "map-3" });
    expect(again.keeping).toEqual({ id: "map-3" });
  });

  it("is not changed by the answer to a save of what was in hand before", () => {
    const old = newMap();
    const next = paint(old, { kind: "started_anew" });
    expect(paint(next, { kind: "kept", saved: old.keeping, id: "map-2" })).toBe(next);
    const opened = open(KEPT);
    expect(paint(opened, { kind: "kept", saved: old.keeping, id: "map-2" })).toBe(opened);
  });
});

describe("the monsters there are to choose, once they are known", () => {
  const meeting = (...ids: string[]) =>
    through(
      newMap(),
      ...ids.map(
        (speciesId): PaintEvent => ({ kind: "meeting_picked", speciesId, frequency: "usual" }),
      ),
    );

  it("leave out of the grass whoever is not among them, and say how many that is", () => {
    const state = paint(meeting("moss", "gone", "drop", "away"), {
      kind: "held_to",
      offered: ["drop", "rock", "moss"],
    });
    expect(state.meets).toEqual({ moss: "usual", drop: "usual" });
    expect(state.leftOut).toBe(2);
    expect(toDesign(state).encounters.map((each) => each.speciesId)).toEqual(["drop", "moss"]);
  });

  it("are the very state where everybody in the grass is among them", () => {
    const state = meeting("moss", "drop");
    expect(paint(state, { kind: "held_to", offered: ["drop", "rock", "moss"] })).toBe(state);
    const empty = newMap();
    expect(paint(empty, { kind: "held_to", offered: [] })).toBe(empty);
  });

  it("add to what was left out when the map was opened", () => {
    const map: KeptMap = {
      id: "map-1",
      name: "もり",
      mine: true,
      ...newMap().map,
      encounters: [
        { speciesId: "moss", weight: 3 },
        { speciesId: "drop", weight: 3 },
        { speciesId: "gone", weight: 3 },
      ],
    };
    const opened = paint(newMap(), { kind: "opened", map, offered: ["moss", "drop"] });
    expect(opened.leftOut).toBe(1);
    const held = paint(opened, { kind: "held_to", offered: ["moss"] });
    expect(held.meets).toEqual({ moss: "usual" });
    expect(held.leftOut).toBe(2);
  });
});
