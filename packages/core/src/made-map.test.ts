import { describe, expect, it } from "vitest";

import { MAP_LIMITS, checkMadeMap, checkMap, wayAt, waysOf } from "./index.js";
import type { Checked, MapDesign, MapInput, Position, TileKind } from "./index.js";

/**
 * A 4×2 map: a path along the top with grass at its end, and under it a
 * tree, water and two more tiles of path.
 *
 *   . . . g      (0,0) is where a player comes in, (3,0) the way out
 *   T w . .
 */
function mapDesign(overrides: Partial<MapDesign> = {}): MapDesign {
  const tiles: TileKind[] = ["path", "path", "path", "grass", "tree", "water", "path", "path"];
  return {
    name: "テスト",
    width: 4,
    height: 2,
    tiles,
    spawn: { x: 0, y: 0 },
    exit: { x: 3, y: 0 },
    encounters: [{ speciesId: "moss", weight: 5 }],
    ...overrides,
  };
}

function refused(overrides: Partial<MapDesign>) {
  const result = checkMadeMap(mapDesign(overrides));
  return result.ok ? "accepted" : result.error;
}

describe("checkMadeMap", () => {
  it("accepts a map within every limit, and hands it back", () => {
    const input = mapDesign();
    const result = checkMadeMap(input);
    expect(result.ok && result.value).toBe(input);
  });

  it("is the only thing that marks a map somebody made as checked", () => {
    const keep = (map: Checked<MapDesign>): MapDesign => map;
    // Nothing in this function runs. It is here for `tsc`: see rules.test.ts.
    const attempt = (map: MapDesign): void => {
      // @ts-expect-error — a map that was not checked
      keep(map);
    };
    expect(attempt).toBeTypeOf("function");
  });

  it("accepts the largest map there may be, and one that nothing lives on", () => {
    const { maxWidth, maxHeight } = MAP_LIMITS;
    const tiles = new Array<TileKind>(maxWidth * maxHeight).fill("path");
    expect(refused({ width: maxWidth, height: maxHeight, tiles })).toBe("accepted");
    expect(refused({ encounters: [] })).toBe("accepted");
  });

  it("is held to what every map is held to", () => {
    const { maxNameLength, maxWidth, maxWeight } = MAP_LIMITS;
    expect(refused({ name: " " })).toEqual({ kind: "bad_name" });
    expect(refused({ name: "あ".repeat(maxNameLength + 1) })).toEqual({ kind: "bad_name" });
    expect(refused({ width: maxWidth + 1 })).toEqual({
      kind: "bad_size",
      width: maxWidth + 1,
      height: 2,
    });
    expect(refused({ tiles: ["path"] })).toEqual({ kind: "bad_tile_count", got: 1, expected: 8 });
    expect(refused({ spawn: { x: 0, y: 1 } })).toEqual({
      kind: "bad_spawn",
      spawn: { x: 0, y: 1 },
    });
    expect(refused({ encounters: [{ speciesId: "moss", weight: maxWeight + 1 }] })).toEqual({
      kind: "bad_weight",
      speciesId: "moss",
      weight: maxWeight + 1,
    });
    const twice = [
      { speciesId: "moss", weight: 1 },
      { speciesId: "moss", weight: 2 },
    ];
    expect(refused({ encounters: twice })).toEqual({
      kind: "duplicate_encounter",
      speciesId: "moss",
    });
  });

  it("says the same of a map as the rules for the maps that come with the game", () => {
    // One list of rules behind both, so a map cannot be fine as one and not as the other.
    const broken: Partial<MapDesign>[] = [
      { name: "" },
      { height: 0 },
      { tiles: [] },
      { spawn: { x: 1, y: 1 } },
      { encounters: [{ speciesId: "moss", weight: 0 }] },
    ];
    for (const overrides of broken) {
      const { exit: _exit, ...ground } = mapDesign(overrides);
      const input: MapInput = { ...ground, tiles: [...ground.tiles], exits: [] };
      const asMaster = checkMap(input);
      expect(asMaster.ok).toBe(false);
      expect(refused(overrides)).toEqual(asMaster.ok ? undefined : asMaster.error);
    }
  });

  it("accepts a map with no way out: it is where a work ends without a goal, or one to turn back on", () => {
    expect(refused({ exit: undefined })).toBe("accepted");
  });

  it("accepts a way out on any tile that can be stood on", () => {
    // Grass as well: a way out is not a kind of tile.
    for (const exit of [
      { x: 1, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 1 },
    ]) {
      expect(refused({ exit })).toBe("accepted");
    }
  });

  it.each<[string, Position]>([
    ["on a tree", { x: 0, y: 1 }],
    ["in the water", { x: 1, y: 1 }],
    ["off the map", { x: 4, y: 0 }],
    ["above the map", { x: 0, y: -1 }],
    ["between two tiles", { x: 1.5, y: 0 }],
  ])("rejects a way out %s: nobody could step onto it", (_where, exit) => {
    expect(refused({ exit })).toEqual({ kind: "bad_exit", at: exit });
  });

  it("rejects a way out where a player comes in: that tile is the way back", () => {
    expect(refused({ exit: { x: 0, y: 0 } })).toEqual({ kind: "bad_exit", at: { x: 0, y: 0 } });
    // Whichever of the two is moved.
    expect(refused({ spawn: { x: 3, y: 0 } })).toEqual({ kind: "bad_exit", at: { x: 3, y: 0 } });
  });
});

describe("waysOf", () => {
  const spawn = { x: 0, y: 0 };
  const exit = { x: 3, y: 0 };

  it("leads on from the first map, and has no way back there", () => {
    expect(waysOf({ spawn, exit }, 0, 3)).toEqual([{ at: exit, leads: "on" }]);
  });

  it("leads both ways from a map in the middle: back from where a player comes in, on from the way out", () => {
    expect(waysOf({ spawn, exit }, 1, 3)).toEqual([
      { at: spawn, leads: "back" },
      { at: exit, leads: "on" },
    ]);
  });

  it("leads out of the work from the last map", () => {
    expect(waysOf({ spawn, exit }, 2, 3)).toEqual([
      { at: spawn, leads: "back" },
      { at: exit, leads: "goal" },
    ]);
  });

  it("makes the way out of an only map the end of the work", () => {
    expect(waysOf({ spawn, exit }, 0, 1)).toEqual([{ at: exit, leads: "goal" }]);
  });

  it("has nothing to lead on with on a map without a way out", () => {
    expect(waysOf({ spawn }, 0, 3)).toEqual([]);
    expect(waysOf({ spawn }, 1, 3)).toEqual([{ at: spawn, leads: "back" }]);
    expect(waysOf({ spawn }, 2, 3)).toEqual([{ at: spawn, leads: "back" }]);
  });
});

describe("wayAt", () => {
  const ways = waysOf({ spawn: { x: 0, y: 0 }, exit: { x: 3, y: 0 } }, 1, 3);

  it("finds the way on the tile, and none where there is none", () => {
    expect(wayAt(ways, { x: 0, y: 0 })).toEqual({ at: { x: 0, y: 0 }, leads: "back" });
    expect(wayAt(ways, { x: 3, y: 0 })).toEqual({ at: { x: 3, y: 0 }, leads: "on" });
    expect(wayAt(ways, { x: 1, y: 0 })).toBeUndefined();
    // Both numbers count: the tile under the way out is not it.
    expect(wayAt(ways, { x: 3, y: 1 })).toBeUndefined();
    expect(wayAt(ways, { x: 0, y: 3 })).toBeUndefined();
  });
});
