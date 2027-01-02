import { describe, expect, it } from "vitest";

import { MAP_LIMITS, TILE_KINDS, canStandOn } from "@mba/core";
import type { KeptMap } from "@mba/core";

import { MAP_DRAFT } from "./draft.js";
import { BRUSHES, FREQUENCIES, newMap, paint, whyNotKept } from "./model.js";
import type { Brush, PaintEvent, Painting } from "./model.js";

const { toDraft, fromDraft } = MAP_DRAFT;

/** Seeded PRNG. The property tests must fail reproducibly or they are noise. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAVED_ID = "0a1b2c3d-0000-4000-8000-000000000001";

function after(state: Painting, ...events: PaintEvent[]): Painting {
  return events.reduce(paint, state);
}

function press(brush: Brush, x: number, y: number): PaintEvent[] {
  return [
    { kind: "brush_picked", brush },
    { kind: "pressed", at: { x, y } },
  ];
}

/** A map that is being mended, with something of everything done to it. */
function busy(): Painting {
  const state = after(
    newMap(),
    ...press("water", 3, 8),
    ...press("tree", 5, 5),
    ...press("spawn", 2, 2),
    ...press("exit", 12, 2),
    { kind: "meeting_picked", speciesId: "moss", frequency: "often" },
    { kind: "meeting_picked", speciesId: SAVED_ID, frequency: "rare" },
    { kind: "brush_picked", brush: "water" },
    { kind: "named", name: "  もり " },
  );
  return { ...state, keeping: { id: SAVED_ID } };
}

/** The editor that is opened on what was written out of one. */
function reopened(state: Painting): Painting | null {
  const text = toDraft(state);
  return text === null ? null : fromDraft(text);
}

/** What `busy()` is written out as, with some of it written over: of the editor, and of the map. */
function written(over: Record<string, unknown>, map: Record<string, unknown> = {}): string {
  const kept = JSON.parse(toDraft(busy()) ?? "") as Record<string, unknown>;
  return JSON.stringify({ ...kept, map: { ...busy().map, ...map }, ...over });
}

describe("the map kept while the page is closed", () => {
  it("is the editor as it was left", () => {
    expect(reopened(busy())).toEqual(busy());
    expect(reopened(newMap())).toEqual(newMap());
  });

  it("is kept with no name, and without a way out", () => {
    const state = after(busy(), { kind: "named", name: "" }, ...press("exit", 12, 2));
    expect(state.map.exit).toBeUndefined();
    expect(whyNotKept(state)).toBe("bad_name");
    expect(reopened(state)).toEqual(state);
  });

  it("does not say again how many were left out of the map when it was opened", () => {
    const map: KeptMap = {
      id: SAVED_ID,
      mine: true,
      name: "もり",
      ...newMap().map,
      encounters: [
        { speciesId: "moss", weight: 3 },
        { speciesId: "gone", weight: 3 },
      ],
    };
    const opened = paint(newMap(), { kind: "opened", map, offered: ["moss"] });
    expect(opened.leftOut).toBe(1);
    expect(reopened(opened)).toEqual({ ...opened, leftOut: 0 });
  });

  it("is read back as it was written, whatever was done to it", () => {
    const rand = mulberry32(23);
    const upTo = (n: number) => Math.floor(rand() * n);
    const pick = <T>(from: readonly T[]): T => from[upTo(from.length)] as T;
    let [painted, closed, mending] = [0, 0, 0];
    for (let round = 0; round < 80; round++) {
      let state = paint(newMap(), { kind: "named", name: pick(["", " a ", "なまえ"]) });
      for (let step = 0; step < 60; step++) {
        const events: PaintEvent[][] = [
          [{ kind: "brush_picked", brush: pick(BRUSHES) }],
          [{ kind: "pressed", at: { x: upTo(state.map.width), y: upTo(state.map.height) } }],
          [
            {
              kind: "meeting_picked",
              speciesId: pick(["moss", "drop", SAVED_ID]),
              frequency: pick([...FREQUENCIES, null]),
            },
          ],
          // The way out is taken away by a press where it is, which a press anywhere seldom is.
          state.map.exit === undefined || step % 12 !== 0
            ? []
            : press("exit", state.map.exit.x, state.map.exit.y),
          step === 40 ? [{ kind: "kept", saved: state.keeping, id: SAVED_ID }] : [],
        ];
        state = after(state, ...pick(events));
      }
      if (state.map.tiles.join() !== newMap().map.tiles.join()) painted++;
      if (state.map.exit === undefined) closed++;
      if (state.keeping.id !== null) mending++;
      expect(reopened(state)).toEqual(state);
    }
    // There was something of each to read back.
    expect(painted).toBeGreaterThan(70);
    expect(closed).toBeGreaterThan(5);
    expect(closed).toBeLessThan(75);
    expect(mending).toBeGreaterThan(5);
    expect(mending).toBeLessThan(75);
  });

  it("is as large as a map may be", () => {
    const { maxWidth: width, maxHeight: height } = MAP_LIMITS;
    const map: KeptMap = {
      id: SAVED_ID,
      mine: true,
      name: "x".repeat(MAP_LIMITS.maxNameLength),
      width,
      height,
      tiles: Array.from({ length: width * height }, () => "grass" as const),
      spawn: { x: 0, y: 0 },
      exit: { x: width - 1, y: height - 1 },
      encounters: [],
    };
    const state = paint(newMap(), { kind: "opened", map, offered: [] });
    expect(reopened(state)).toEqual(state);
  });

  it.each([
    ["nothing", ""],
    ["null", "null"],
    ["a list", "[]"],
    ["cut short", "{"],
    ["a word", '"a map"'],
    ["a number", "12"],
    ["a name without a map", JSON.stringify({ name: "もり" })],
    ["a map without who turns up on it", written({ meets: undefined })],
  ])("is nothing to open where the text is %s", (_what, text) => {
    expect(fromDraft(text)).toBeNull();
  });

  it.each([
    // The rules a map is kept by.
    ["no width", { width: 0 }],
    ["a width past the widest", { width: 33 }],
    ["a width its tiles do not come to", { width: 15 }],
    ["half a row", { height: 12.5 }],
    ["a width in words", { width: "16" }],
    ["a word for its tiles", { tiles: "path" }],
    ["a tile that is of no kind", { tiles: [...busy().map.tiles.slice(1), "lava"] }],
    ["a tile too few", { tiles: busy().map.tiles.slice(1) }],
    ["a tree where a player comes in", { spawn: { x: 0, y: 0 } }],
    ["a player coming in off the map", { spawn: { x: 16, y: 1 } }],
    ["a player coming in between two tiles", { spawn: { x: 1.5, y: 1 } }],
    ["a list where a player comes in", { spawn: [1, 1] }],
    ["nowhere to come in", { spawn: undefined }],
    ["its way out in the water", { exit: { x: 10, y: 7 } }],
    ["its way out where a player comes in", { exit: { x: 2, y: 2 } }],
    ["a way out that is null", { exit: null }],
    ["a word for its way out", { exit: "12,2" }],
  ])("is nothing to open where the map has %s", (_what, map) => {
    expect(fromDraft(written({}, map))).toBeNull();
  });

  it.each([
    [{ meets: [] }],
    [{ meets: ["often"] }],
    [{ meets: "moss" }],
    [{ meets: { moss: "always" } }],
    [{ meets: { moss: 6 } }],
    [{ meets: { "no such/id": "rare" } }],
  ])("is nothing to open where who turns up is %j", (over) => {
    expect(fromDraft(written(over))).toBeNull();
  });

  it("is nothing to open where somebody turns up under a name no id has", () => {
    // Written as text: in an object as it is typed here, this would be no key at all.
    const text = written({}).replace('"meets":{', '"meets":{"__proto__":"rare",');
    expect(Object.keys((JSON.parse(text) as { meets: object }).meets)).toContain("__proto__");
    expect(fromDraft(text)).toBeNull();
  });

  it.each([
    [{ mending: "../../works" }, { keeping: { id: null } }],
    [{ mending: 7 }, { keeping: { id: null } }],
    [{ mending: undefined }, { keeping: { id: null } }],
    [{ name: 7 }, { name: "" }],
    [{ name: undefined }, { name: "" }],
    [{ name: "x".repeat(40) }, { name: "x".repeat(MAP_LIMITS.maxNameLength) }],
    [{ brush: "eraser" }, { brush: newMap().brush }],
    [{ brush: undefined }, { brush: newMap().brush }],
    [{ leftOut: 3 }, {}],
    [{ meets: {} }, { meets: {} }],
  ])("takes %j for nothing, and opens the rest", (over, instead) => {
    expect(busy().brush).not.toBe(newMap().brush);
    expect(fromDraft(written(over))).toEqual({ ...busy(), ...instead });
  });

  it("is a map that can be kept once it has a name, or none, whatever became of the text", () => {
    const rand = mulberry32(11);
    const upTo = (n: number) => Math.floor(rand() * n);
    const junk = [null, -1, 0, 0.5, 1e9, "", "path", "rare", true, [], {}, [[]], { x: 1, y: 1 }];
    /** Something in here, however deep, is something else. */
    const spoiled = (value: unknown): unknown => {
      if (typeof value !== "object" || value === null || rand() < 0.15)
        return junk[upTo(junk.length)];
      const keys = Object.keys(value);
      if (keys.length === 0) return junk[upTo(junk.length)];
      const key = keys[upTo(keys.length)] ?? "";
      const inner = spoiled((value as Record<string, unknown>)[key]);
      const copy = structuredClone(value) as Record<string, unknown>;
      copy[key] = inner;
      return copy;
    };
    let opened = 0;
    for (let round = 0; round < 3000; round++) {
      const state = fromDraft(JSON.stringify(spoiled(JSON.parse(written({})))));
      if (state === null) continue;
      opened++;
      expect([null, "bad_name"]).toContain(whyNotKept(state));
      expect(BRUSHES).toContain(state.brush);
      expect(state.leftOut).toBe(0);
      expect(state.map.tiles.every((kind) => TILE_KINDS.includes(kind))).toBe(true);
      expect(canStandOn(state.map, state.map.spawn)).toBe(true);
      expect(Object.values(state.meets).every((step) => FREQUENCIES.includes(step))).toBe(true);
    }
    // Some of it did not matter, and some of it did.
    expect(opened).toBeGreaterThan(300);
    expect(opened).toBeLessThan(2700);
  });
});
