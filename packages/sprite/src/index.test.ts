import { describe, expect, it } from "vitest";

import {
  APPEARANCE_SPEC,
  CELLS_PER_FRAME,
  CLIP_IDS,
  LINE_SPEC,
  OUTLINE_SPEC,
  PART_SLOTS,
  RIGS,
  SKIN_SPEC,
  brushOutline,
  coloursOf,
  composeAppearance,
  expandFrame,
  frameAt,
  packFrame,
  parseAppearance,
  parseSkin,
  partsFit,
  pathD,
  phaseAt,
  poseAt,
  poseInAir,
  skinsNamedBy,
  toRenderable,
  transformOf,
} from "./index.js";
import type {
  Appearance,
  AppearanceError,
  CellGrid,
  Clip,
  ClipId,
  DotSkin,
  Frame,
  LineSkin,
  Matrix,
  PaletteEntry,
  Parsed,
  PartSlot,
  Pose,
  Rect,
  RenderableDotSkin,
  RenderableLineSkin,
  RenderableSkin,
  RenderableStroke,
  Rig,
  RigGuide,
  RigId,
  RigSlot,
  Skin,
  SkinError,
  Stroke,
  Track,
  Tracks,
} from "./index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

/**
 * A grid of palette indices. `sticky` biases each cell towards its left
 * neighbour, which produces flat runs like real pixel art; without it the grid
 * is noise, which is the worst case for the merger and worth testing too.
 */
function randomGrid(rand: () => number, colours: number, sticky: boolean): number[] {
  const grid = new Array<number>(CELLS_PER_FRAME).fill(0);
  for (let i = 0; i < CELLS_PER_FRAME; i++) {
    const previous = grid[i - 1] ?? 0;
    grid[i] = sticky && i > 0 && rand() < 0.65 ? previous : Math.floor(rand() * (colours + 1));
  }
  return grid;
}

/** Paints rects back onto a blank grid — the inverse of the merge step. */
function gridFromRects(rects: readonly Rect[]): number[] {
  const size = SKIN_SPEC.canvasSize;
  const grid = new Array<number>(CELLS_PER_FRAME).fill(0);
  for (const [x, y, w, h, paletteIndex] of rects) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        grid[(y + dy) * size + x + dx] = paletteIndex;
      }
    }
  }
  return grid;
}

function frameOf(grid: CellGrid, durationMs = 120): Frame {
  return packFrame(grid, durationMs);
}

/** A one-part-visible skin, so a single grid can be pushed through the real API. */
function skinFromGrid(grid: CellGrid, colours: number): DotSkin {
  const blank = frameOf(new Array<number>(CELLS_PER_FRAME).fill(0));
  return {
    formatVersion: 1,
    name: "fixture",
    palette: Array.from({ length: colours }, (_, i) => ({
      id: `c${i}`,
      hex: "#123456",
    })),
    parts: PART_SLOTS.map((slot) => ({
      slot,
      frames: [slot === "body" ? frameOf(grid) : blank],
    })),
  };
}

/** Runs a grid through the public path and returns the rects it produced. */
function rectsOf(grid: CellGrid, colours = SKIN_SPEC.maxPaletteEntries): Rect[] {
  const renderable = toRenderable(skinFromGrid(grid, colours));
  const body = renderable.parts.find((part) => part.slot === "body");
  const frame = body?.frames[0];
  if (frame === undefined) throw new Error("fixture lost its body part");
  return frame.rects;
}

// ---------------------------------------------------------------------------
// Fixtures for the validator
// ---------------------------------------------------------------------------

const VALID_PALETTE = [
  { id: "skin", hex: "#e8b98a" },
  { id: "hair", hex: "#5a3921" },
];

/** A structurally valid payload, as it would arrive from the editor. */
function validInput(): Record<string, unknown> {
  return {
    formatVersion: 1,
    name: "fixture",
    palette: VALID_PALETTE.map((entry) => ({ ...entry })),
    parts: PART_SLOTS.map((slot) => ({
      slot,
      frames: [{ durationMs: 120, cells: [[slot === "body" ? 1 : 0, CELLS_PER_FRAME]] }],
    })),
  };
}

/** Applies one mutation to an otherwise valid payload. */
function inputWith(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...validInput(), ...patch };
}

function partsWith(slot: PartSlot, frames: unknown): unknown[] {
  return PART_SLOTS.map((s) =>
    s === slot
      ? { slot: s, frames }
      : { slot: s, frames: [{ durationMs: 120, cells: [[0, CELLS_PER_FRAME]] }] },
  );
}

function rejection(input: unknown): SkinError {
  const result = parseSkin(input);
  if (result.ok)
    throw new Error(`expected parseSkin to reject, got ${JSON.stringify(result.value)}`);
  return result.error;
}

function accepted(input: unknown): Parsed<Skin> {
  const result = parseSkin(input);
  if (!result.ok)
    throw new Error(`expected parseSkin to accept, got ${JSON.stringify(result.error)}`);
  return result.value;
}

// ---------------------------------------------------------------------------
// The property the format lives or dies by
// ---------------------------------------------------------------------------

describe("toRenderable", () => {
  it("loses nothing: expanding the merged rects reproduces the grid exactly", () => {
    const rand = mulberry32(0x5eed);
    for (let n = 0; n < 300; n++) {
      const colours = 1 + Math.floor(rand() * 6);
      const grid = randomGrid(rand, colours, n % 2 === 0);
      expect(gridFromRects(rectsOf(grid))).toEqual(grid);
    }
  });

  it("emits rects that never overlap", () => {
    const rand = mulberry32(0xc0ffee);
    for (let n = 0; n < 200; n++) {
      const grid = randomGrid(rand, 1 + Math.floor(rand() * 4), true);
      const painted = new Array<number>(CELLS_PER_FRAME).fill(0);
      for (const [x, y, w, h] of rectsOf(grid)) {
        for (let dy = 0; dy < h; dy++) {
          for (let dx = 0; dx < w; dx++) {
            const i = (y + dy) * SKIN_SPEC.canvasSize + x + dx;
            painted[i] = (painted[i] ?? 0) + 1;
          }
        }
      }
      expect(painted.every((count) => count <= 1)).toBe(true);
    }
  });

  it("draws nothing for transparent cells", () => {
    expect(rectsOf(new Array<number>(CELLS_PER_FRAME).fill(0))).toEqual([]);

    const rand = mulberry32(42);
    for (let n = 0; n < 50; n++) {
      const grid = randomGrid(rand, 3, true);
      const covered = gridFromRects(rectsOf(grid));
      grid.forEach((paletteIndex, i) => {
        if (paletteIndex === 0) expect(covered[i]).toBe(0);
      });
    }
  });

  it("collapses a flat fill to a single rect covering the canvas", () => {
    const size = SKIN_SPEC.canvasSize;
    expect(rectsOf(new Array<number>(CELLS_PER_FRAME).fill(2))).toEqual([[0, 0, size, size, 2]]);
  });

  it("merges a solid row into one wide rect rather than 16 cells", () => {
    const grid = new Array<number>(CELLS_PER_FRAME).fill(0);
    for (let x = 0; x < SKIN_SPEC.canvasSize; x++) grid[x] = 1;
    expect(rectsOf(grid)).toEqual([[0, 0, SKIN_SPEC.canvasSize, 1, 1]]);
  });

  it("keeps every part and its frame timing", () => {
    const skin = skinFromGrid(new Array<number>(CELLS_PER_FRAME).fill(1), 2);
    const renderable = toRenderable(skin);
    expect(renderable.parts.map((part) => part.slot)).toEqual([...PART_SLOTS]);
    expect(renderable.formatVersion).toBe(1);
    expect(renderable.palette).toEqual(skin.palette);
    expect(renderable.parts.every((part) => part.frames.every((f) => f.durationMs === 120))).toBe(
      true,
    );
  });

  it("does not alias the skin it was given", () => {
    const skin = skinFromGrid(new Array<number>(CELLS_PER_FRAME).fill(1), 2);
    const renderable = toRenderable(skin);
    const first = renderable.palette[0];
    if (first === undefined) throw new Error("empty palette");
    first.hex = "#000000";
    expect(skin.palette[0]?.hex).toBe("#123456");
  });
});

// ---------------------------------------------------------------------------
// Run-length encoding, both directions
// ---------------------------------------------------------------------------

describe("expandFrame / packFrame", () => {
  it("round-trips any grid", () => {
    const rand = mulberry32(7);
    for (let n = 0; n < 200; n++) {
      const grid = randomGrid(rand, 1 + Math.floor(rand() * 8), n % 3 !== 0);
      expect(expandFrame(packFrame(grid, 100))).toEqual(grid);
    }
  });

  it("always produces runs that cover exactly one canvas", () => {
    const rand = mulberry32(11);
    for (let n = 0; n < 100; n++) {
      const frame = packFrame(randomGrid(rand, 4, true), 100);
      const total = frame.cells.reduce((sum, [, runLength]) => sum + runLength, 0);
      expect(total).toBe(CELLS_PER_FRAME);
    }
  });

  it("merges runs of the same colour that arrived split", () => {
    const split: Frame = {
      durationMs: 100,
      cells: [
        [1, 100],
        [1, 156],
      ],
    };
    expect(packFrame(expandFrame(split), 100).cells).toEqual([[1, CELLS_PER_FRAME]]);
  });

  it("keeps a grid's row order (row-major, not column-major)", () => {
    const grid = new Array<number>(CELLS_PER_FRAME).fill(0);
    grid[SKIN_SPEC.canvasSize] = 3; // first cell of the second row
    const rects = rectsOf(grid);
    expect(rects).toEqual([[0, 1, 1, 1, 3]]);
  });
});

// ---------------------------------------------------------------------------
// The trust boundary
// ---------------------------------------------------------------------------

describe("parseSkin", () => {
  it("accepts a well-formed skin and hands back a usable Skin", () => {
    const skin = accepted(validInput());
    expect(skin.formatVersion).toBe(1);
    expect(skin.name).toBe("fixture");
    expect(skin.palette).toEqual(VALID_PALETTE);
    expect(skin.parts.map((part) => part.slot)).toEqual([...PART_SLOTS]);
    expect(() => toRenderable(skin)).not.toThrow();
  });

  it("marks what it hands back as parsed, which nothing else can be", () => {
    /** Stands in for anything that stores a skin: it asks for one that was parsed. */
    const store = (skin: Parsed<Skin>): Skin => skin;

    const skin = accepted(validInput());
    expect(store(skin)).toBe(skin);

    // Nothing below this line runs. It is here for `tsc`, which fails on a
    // `@ts-expect-error` with nothing to suppress: if a skin that did not come
    // out of `parseSkin` could ever be passed where a parsed one is asked for,
    // the build stops here.
    const attempts = (byHand: Skin, body: unknown): void => {
      // @ts-expect-error — a Skin that was not parsed is not a Parsed<Skin>
      store(byHand);
      // @ts-expect-error — and a request body certainly is not
      store(body);
    };
    expect(attempts).toBeTypeOf("function");
  });

  it("puts parts back in draw order however they arrived", () => {
    const reversed = inputWith({ parts: [...(validInput().parts as unknown[])].reverse() });
    expect(accepted(reversed).parts.map((part) => part.slot)).toEqual([...PART_SLOTS]);
  });

  it("rebuilds the skin, so unknown properties cannot ride along into storage", () => {
    const hostile = inputWith({
      evil: "<script>alert(1)</script>",
      palette: [{ id: "skin", hex: "#e8b98a", onload: "alert(1)" }],
    });
    const serialized = JSON.stringify(accepted(hostile));
    expect(serialized).not.toContain("evil");
    expect(serialized).not.toContain("onload");
    expect(serialized).not.toContain("script");
  });

  describe("rejects payloads that are not a skin at all", () => {
    it.each([
      ["null", null],
      ["undefined", undefined],
      ["an array", []],
      ["a string", "skin"],
      ["a number", 1],
    ])("%s", (_label, input) => {
      expect(rejection(input)).toEqual({ kind: "malformed", at: "$" });
    });

    it("a circular object", () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      expect(rejection(circular)).toEqual({ kind: "malformed", at: "$" });
    });

    it("a payload over the byte cap, before it looks at the shape", () => {
      const error = rejection({ junk: "x".repeat(SKIN_SPEC.maxBytes + 1) });
      expect(error.kind).toBe("too_large");
    });

    it.each([0, 3, "1", null, undefined])("a format version there is not (%s)", (formatVersion) => {
      expect(rejection(inputWith({ formatVersion }))).toEqual({
        kind: "malformed",
        at: "$.formatVersion",
      });
    });
  });

  describe("rejects bad names", () => {
    it.each([
      ["missing", undefined],
      ["empty", ""],
      ["not a string", 7],
    ])("%s", (_label, name) => {
      expect(rejection(inputWith({ name }))).toEqual({ kind: "malformed", at: "$.name" });
    });

    it("over the length cap", () => {
      const name = "x".repeat(SKIN_SPEC.maxNameLength + 1);
      expect(rejection(inputWith({ name }))).toEqual({
        kind: "too_many",
        what: "name",
        got: name.length,
        max: SKIN_SPEC.maxNameLength,
      });
    });
  });

  describe("rejects palettes that could escape into CSS or SVG", () => {
    it.each([
      ["a colour keyword", "red"],
      ["shorthand hex", "#fff"],
      ["a url() reference", "url(#evil)"],
      ["a non-hex digit", "#12345g"],
      ["trailing junk", "#123456;x"],
      ["a javascript: url", "javascript:alert(1)"],
    ])("hex: %s", (_label, hex) => {
      expect(rejection(inputWith({ palette: [{ id: "skin", hex }] }))).toEqual({
        kind: "bad_hex",
        hex,
      });
    });

    it.each([
      ["uppercase", "Hair"],
      ["a space", "hair colour"],
      ["a CSS declaration", "hair;color:red"],
      ["a closing paren", "hair)"],
      ["an underscore", "hair_2"],
      ["empty", ""],
      ["over 32 characters", "h".repeat(33)],
    ])("id: %s", (_label, id) => {
      expect(rejection(inputWith({ palette: [{ id, hex: "#123456" }] }))).toEqual({
        kind: "bad_palette_id",
        id,
      });
    });

    it("a duplicate id, which would make a recolour ambiguous", () => {
      const palette = [
        { id: "hair", hex: "#111111" },
        { id: "hair", hex: "#222222" },
      ];
      expect(rejection(inputWith({ palette }))).toEqual({
        kind: "duplicate_palette_id",
        id: "hair",
      });
    });

    it("an empty palette", () => {
      expect(rejection(inputWith({ palette: [] }))).toEqual({ kind: "malformed", at: "$.palette" });
    });

    it("more colours than the spec allows", () => {
      const palette = Array.from({ length: SKIN_SPEC.maxPaletteEntries + 1 }, (_, i) => ({
        id: `c${i}`,
        hex: "#123456",
      }));
      expect(rejection(inputWith({ palette }))).toEqual({
        kind: "too_many",
        what: "palette",
        got: palette.length,
        max: SKIN_SPEC.maxPaletteEntries,
      });
    });
  });

  describe("rejects part sets that would not compose", () => {
    it("a missing slot", () => {
      const parts = (validInput().parts as unknown[]).slice(0, 4);
      expect(rejection(inputWith({ parts }))).toEqual({ kind: "missing_slot", slot: "hair" });
    });

    it("an unknown slot", () => {
      const parts = (validInput().parts as Record<string, unknown>[]).map((part, i) =>
        i === 0 ? { ...part, slot: "hat" } : part,
      );
      expect(rejection(inputWith({ parts }))).toEqual({ kind: "malformed", at: "$.parts[0].slot" });
    });

    it("a duplicated slot", () => {
      const parts = validInput().parts as Record<string, unknown>[];
      const first = parts[0];
      expect(rejection(inputWith({ parts: [first, first, ...parts.slice(1, 4)] }))).toEqual({
        kind: "malformed",
        at: "$.parts[1].slot",
      });
    });

    it("more parts than there are slots", () => {
      const parts = validInput().parts as unknown[];
      expect(rejection(inputWith({ parts: [...parts, parts[0]] }))).toEqual({
        kind: "too_many",
        what: "parts",
        got: PART_SLOTS.length + 1,
        max: PART_SLOTS.length,
      });
    });
  });

  describe("rejects bad frames", () => {
    it("no frames at all", () => {
      expect(rejection(inputWith({ parts: partsWith("hair", []) }))).toEqual({
        kind: "malformed",
        at: "$.parts[4].frames",
      });
    });

    it("more frames than the spec allows", () => {
      const frame = { durationMs: 120, cells: [[0, CELLS_PER_FRAME]] };
      const frames = Array.from({ length: SKIN_SPEC.maxFramesPerPart + 1 }, () => frame);
      expect(rejection(inputWith({ parts: partsWith("body", frames) }))).toEqual({
        kind: "too_many",
        what: "$.parts[0].frames",
        got: frames.length,
        max: SKIN_SPEC.maxFramesPerPart,
      });
    });

    it.each([
      ["zero", 0],
      ["negative", -1],
      ["fractional", 16.7],
      ["a string", "120"],
      ["over the cap", SKIN_SPEC.maxFrameDurationMs + 1],
    ])("a duration that is %s", (_label, durationMs) => {
      const frames = [{ durationMs, cells: [[0, CELLS_PER_FRAME]] }];
      expect(rejection(inputWith({ parts: partsWith("body", frames) }))).toEqual({
        kind: "malformed",
        at: "$.parts[0].frames[0].durationMs",
      });
    });
  });

  describe("rejects cells that do not describe one canvas", () => {
    it.each([
      ["one short", CELLS_PER_FRAME - 1],
      ["one over", CELLS_PER_FRAME + 1],
      ["wildly over", CELLS_PER_FRAME * 4],
    ])("a run total %s", (_label, total) => {
      const frames = [{ durationMs: 120, cells: [[1, total]] }];
      expect(rejection(inputWith({ parts: partsWith("body", frames) }))).toEqual({
        kind: "bad_cell_count",
        slot: "body",
        frame: 0,
        got: total,
      });
    });

    it("a palette index past the end of the palette", () => {
      const frames = [{ durationMs: 120, cells: [[VALID_PALETTE.length + 1, CELLS_PER_FRAME]] }];
      expect(rejection(inputWith({ parts: partsWith("body", frames) }))).toEqual({
        kind: "bad_palette_index",
        slot: "body",
        frame: 0,
        index: VALID_PALETTE.length + 1,
      });
    });

    it("accepts the last palette index, since 0 means transparent", () => {
      const frames = [{ durationMs: 120, cells: [[VALID_PALETTE.length, CELLS_PER_FRAME]] }];
      expect(parseSkin(inputWith({ parts: partsWith("body", frames) })).ok).toBe(true);
    });

    it.each([
      ["a bare number", [1, 2, 3]],
      ["a triple", [[1, 2, 3]]],
      ["a negative index", [[-1, CELLS_PER_FRAME]]],
      ["a zero-length run", [[1, 0]]],
      ["a fractional run", [[1, 12.5]]],
      ["a string run", [[1, "256"]]],
    ])("%s", (_label, cells) => {
      expect(
        rejection(inputWith({ parts: partsWith("body", [{ durationMs: 120, cells }]) })).kind,
      ).toBe("malformed");
    });
  });

  it("accepts a payload right at every limit", () => {
    const palette = Array.from({ length: SKIN_SPEC.maxPaletteEntries }, (_, i) => ({
      id: `c${i}`,
      hex: "#abcdef",
    }));
    const frame = {
      durationMs: SKIN_SPEC.maxFrameDurationMs,
      cells: [[SKIN_SPEC.maxPaletteEntries, CELLS_PER_FRAME]],
    };
    const input = {
      formatVersion: 1,
      name: "x".repeat(SKIN_SPEC.maxNameLength),
      palette,
      parts: PART_SLOTS.map((slot) => ({
        slot,
        frames: Array.from({ length: SKIN_SPEC.maxFramesPerPart }, () => frame),
      })),
    };
    const skin = accepted(input);
    if (skin.formatVersion !== 1) throw new Error("a dot skin went in");
    expect(skin.parts).toHaveLength(PART_SLOTS.length);
    expect(skin.parts[0]?.frames).toHaveLength(SKIN_SPEC.maxFramesPerPart);
  });
});

// ---------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------

describe("frameAt", () => {
  const timeline = [{ durationMs: 100 }, { durationMs: 50 }, { durationMs: 200 }];

  it.each([
    [0, 0],
    [99, 0],
    [100, 1],
    [149, 1],
    [150, 2],
    [349, 2],
  ])("shows each frame for as long as it lasts (%i ms)", (elapsedMs, frame) => {
    expect(frameAt(timeline, elapsedMs)).toBe(frame);
  });

  it("loops back to the first frame when the timeline runs out", () => {
    expect(frameAt(timeline, 350)).toBe(0);
    expect(frameAt(timeline, 350 + 120)).toBe(1);
    expect(frameAt(timeline, 350 * 1000 + 160)).toBe(2);
  });

  it("stays on the only frame of a still image", () => {
    for (const elapsedMs of [0, 1, 119, 120, 5_000]) {
      expect(frameAt([{ durationMs: 120 }], elapsedMs)).toBe(0);
    }
  });

  it("gives every frame time on screen in proportion to its duration", () => {
    const shown = [0, 0, 0];
    for (let elapsedMs = 0; elapsedMs < 3500; elapsedMs++) {
      const frame = frameAt(timeline, elapsedMs);
      shown[frame] = (shown[frame] ?? 0) + 1;
    }
    expect(shown).toEqual([1000, 500, 2000]);
  });

  it("wraps a time from before the start the same way", () => {
    // 10 ms before the start is 10 ms before the end of the loop.
    expect(frameAt(timeline, -10)).toBe(2);
    expect(frameAt(timeline, -350)).toBe(0);
  });

  it.each([
    ["no frames", [], 500],
    ["durations that add up to nothing", [{ durationMs: 0 }, { durationMs: 0 }], 500],
    ["a time that is not a number", timeline, Number.NaN],
    ["a time that never arrives", timeline, Number.POSITIVE_INFINITY],
  ])("answers 0 for %s", (_label, frames, elapsedMs) => {
    expect(frameAt(frames, elapsedMs)).toBe(0);
  });

  it("skips a frame that lasts no time at all", () => {
    const withGap = [{ durationMs: 100 }, { durationMs: 0 }, { durationMs: 100 }];
    expect(frameAt(withGap, 99)).toBe(0);
    expect(frameAt(withGap, 100)).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Appearances — the recipe, and what it puts together
// ---------------------------------------------------------------------------

/** A recipe as a screen would send it. */
function validAppearance(): Record<string, unknown> {
  return {
    skinId: "skin-a",
    parts: { hair: "skin-b" },
    colours: [{ id: "hair", hex: "#cc3344" }],
  };
}

function appearanceWith(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...validAppearance(), ...patch };
}

function appearanceRejection(input: unknown): AppearanceError {
  const result = parseAppearance(input);
  if (result.ok) {
    throw new Error(`expected parseAppearance to reject, got ${JSON.stringify(result.value)}`);
  }
  return result.error;
}

function acceptedAppearance(input: unknown): Parsed<Appearance> {
  const result = parseAppearance(input);
  if (!result.ok) {
    throw new Error(`expected parseAppearance to accept, got ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

describe("parseAppearance", () => {
  it("accepts a recipe and hands it back", () => {
    expect(acceptedAppearance(validAppearance())).toEqual({
      skinId: "skin-a",
      parts: { hair: "skin-b" },
      colours: [{ id: "hair", hex: "#cc3344" }],
    });
  });

  it("marks what it hands back as parsed, as parseSkin does", () => {
    const keep = (appearance: Parsed<Appearance>): Appearance => appearance;

    const recipe = acceptedAppearance(validAppearance());
    expect(keep(recipe)).toBe(recipe);

    // Never called: checked by `tsc`, as in the test for parseSkin above.
    const attempts = (byHand: Appearance): void => {
      // @ts-expect-error — a recipe that was not parsed is not a Parsed<Appearance>
      keep(byHand);
    };
    expect(attempts).toBeTypeOf("function");
  });

  it("accepts the plainest recipe there is: a skin, worn as drawn", () => {
    expect(acceptedAppearance({ skinId: "skin-a", parts: {}, colours: [] })).toEqual({
      skinId: "skin-a",
      parts: {},
      colours: [],
    });
  });

  it("rebuilds the recipe, so unknown properties cannot ride along into storage", () => {
    const hostile = {
      ...validAppearance(),
      userId: "someone-else",
      colours: [{ id: "hair", hex: "#cc3344", onload: "alert(1)" }],
    };
    const serialized = JSON.stringify(acceptedAppearance(hostile));
    expect(serialized).not.toContain("userId");
    expect(serialized).not.toContain("onload");
  });

  it("writes the slots down in draw order however they arrived", () => {
    const parts = { hair: "skin-b", body: "skin-c", shoes: "skin-d" };
    expect(Object.keys(acceptedAppearance(appearanceWith({ parts })).parts)).toEqual([
      "body",
      "shoes",
      "hair",
    ]);
  });

  it("does not keep a slot that is taken from the skin that is worn anyway", () => {
    const parts = { hair: "skin-a", shirt: "skin-b" };
    expect(acceptedAppearance(appearanceWith({ parts })).parts).toEqual({ shirt: "skin-b" });
  });

  describe("rejects what is not a recipe at all", () => {
    it.each([
      ["null", null],
      ["undefined", undefined],
      ["an array", []],
      ["a string", "skin-a"],
      ["a number", 1],
    ])("%s", (_label, input) => {
      expect(appearanceRejection(input)).toEqual({ kind: "malformed", at: "$" });
    });
  });

  describe("rejects a skin id that could not be one", () => {
    it.each([
      ["missing", undefined],
      ["a number", 7],
      ["empty", ""],
      ["over the length an id can have", "s".repeat(APPEARANCE_SPEC.maxSkinIdLength + 1)],
      ["an object", { id: "skin-a" }],
    ])("worn skin: %s", (_label, skinId) => {
      expect(appearanceRejection(appearanceWith({ skinId }))).toEqual({
        kind: "malformed",
        at: "$.skinId",
      });
    });

    it.each([
      ["a number", 7],
      ["empty", ""],
      ["over the length an id can have", "s".repeat(APPEARANCE_SPEC.maxSkinIdLength + 1)],
      ["null", null],
    ])("a part's skin: %s", (_label, from) => {
      expect(appearanceRejection(appearanceWith({ parts: { shirt: from } }))).toEqual({
        kind: "malformed",
        at: "$.parts.shirt",
      });
    });
  });

  describe("rejects parts that are not slots", () => {
    it.each([
      ["missing", undefined],
      ["an array", [["hair", "skin-b"]]],
      ["a string", "hair"],
      ["a slot the format does not have", { hat: "skin-b" }],
      ["a property every object has", JSON.parse('{"__proto__":"skin-b"}') as unknown],
    ])("%s", (_label, parts) => {
      expect(appearanceRejection(appearanceWith({ parts }))).toEqual({
        kind: "malformed",
        at: "$.parts",
      });
    });
  });

  describe("rejects colours that could escape into CSS", () => {
    it.each([
      ["a colour keyword", "red"],
      ["shorthand hex", "#fff"],
      ["a url() reference", "url(https://example.invalid/x.svg#a)"],
      ["a non-hex digit", "#12345g"],
      ["trailing junk", "#123456;x"],
      ["a second declaration", "#123456;background:url(x)"],
      ["a var() of its own", "var(--c-other)"],
    ])("hex: %s", (_label, hex) => {
      expect(appearanceRejection(appearanceWith({ colours: [{ id: "hair", hex }] }))).toEqual({
        kind: "bad_hex",
        hex,
      });
    });

    it.each([
      ["uppercase", "Hair"],
      ["a space", "hair colour"],
      ["a CSS declaration", "hair:red;--c-skin"],
      ["a closing brace", "hair}"],
      ["an underscore", "hair_2"],
      ["empty", ""],
      ["over 32 characters", "h".repeat(33)],
    ])("id: %s", (_label, id) => {
      expect(appearanceRejection(appearanceWith({ colours: [{ id, hex: "#123456" }] }))).toEqual({
        kind: "bad_palette_id",
        id,
      });
    });

    it("the same id twice, which would leave it to chance which colour wins", () => {
      const colours = [
        { id: "hair", hex: "#111111" },
        { id: "hair", hex: "#222222" },
      ];
      expect(appearanceRejection(appearanceWith({ colours }))).toEqual({
        kind: "duplicate_palette_id",
        id: "hair",
      });
    });

    it.each([
      ["missing", undefined, "$.colours"],
      ["an object keyed by id", { hair: "#cc3344" }, "$.colours"],
      ["an entry that is not an object", ["hair"], "$.colours[0]"],
      ["an entry with no id", [{ hex: "#cc3344" }], "$.colours[0].id"],
      ["an entry with no hex", [{ id: "hair" }], "$.colours[0].hex"],
      ["a hex that is a number", [{ id: "hair", hex: 0xcc3344 }], "$.colours[0].hex"],
    ])("the wrong shape: %s", (_label, colours, at) => {
      expect(appearanceRejection(appearanceWith({ colours }))).toEqual({ kind: "malformed", at });
    });

    it("more colours than a skin can have", () => {
      const colours = Array.from({ length: APPEARANCE_SPEC.maxColours + 1 }, (_, i) => ({
        id: `c${i}`,
        hex: "#123456",
      }));
      expect(appearanceRejection(appearanceWith({ colours }))).toEqual({
        kind: "too_many",
        what: "colours",
        got: colours.length,
        max: APPEARANCE_SPEC.maxColours,
      });
    });
  });

  it("accepts an id that is also the name of something every object has", () => {
    // "constructor" matches the id pattern. The recipe keeps colours as a list
    // so that a name like this is only ever data.
    const colours = [{ id: "constructor", hex: "#123456" }];
    expect(acceptedAppearance(appearanceWith({ colours })).colours).toEqual(colours);
  });
});

/** A skin with something different drawn on every part, through the real pipeline. */
function drawnSkin(seed: number, palette: PaletteEntry[], frames = 1): RenderableDotSkin {
  const rand = mulberry32(seed);
  const parsed = parseSkin({
    formatVersion: 1,
    name: `fixture ${seed}`,
    palette,
    parts: PART_SLOTS.map((slot) => ({
      slot,
      frames: Array.from({ length: frames }, (_, f) =>
        frameOf(randomGrid(rand, palette.length, true), 100 + 10 * f),
      ),
    })),
  });
  if (!parsed.ok) throw new Error(`fixture is invalid: ${JSON.stringify(parsed.error)}`);
  if (parsed.value.formatVersion !== 1) throw new Error("a dot skin went in");
  return toRenderable(parsed.value);
}

/**
 * What one frame of one part shows, cell by cell, as the palette entry each
 * cell is painted with. This is what has to survive being composed: not the
 * colour numbers, which are renumbered, but what they stand for.
 */
function shown(skin: RenderableDotSkin, slot: PartSlot, frame = 0): (string | null)[] {
  const rects = skin.parts.find((part) => part.slot === slot)?.frames[frame]?.rects;
  if (rects === undefined) throw new Error(`no frame ${frame} for ${slot}`);
  return gridFromRects(rects).map((index) => {
    if (index === 0) return null;
    const entry = skin.palette[index - 1];
    if (entry === undefined) throw new Error(`colour ${index} is not in the palette`);
    return `${entry.id} ${entry.hex}`;
  });
}

const PALETTE_A: PaletteEntry[] = [
  { id: "skin", hex: "#e8b98a" },
  { id: "hair", hex: "#5a3921" },
  { id: "shirt", hex: "#3f7bd6" },
];

// Shares two ids with A, in other colours, and has one of its own.
const PALETTE_B: PaletteEntry[] = [
  { id: "hair", hex: "#222222" },
  { id: "hat", hex: "#aa2200" },
  { id: "skin", hex: "#c68642" },
  { id: "shirt", hex: "#ffffff" },
];

describe("skinsNamedBy", () => {
  it("names the worn skin alone when nothing is swapped", () => {
    expect(skinsNamedBy({ skinId: "a", parts: {} })).toEqual(["a"]);
  });

  it("names each skin once, however many slots are taken from it, worn skin first", () => {
    const parts = { hair: "b", shoes: "b", shirt: "c" };
    expect(skinsNamedBy({ skinId: "a", parts })).toEqual(["a", "c", "b"]);
  });
});

describe("composeAppearance", () => {
  const a = drawnSkin(1, PALETTE_A, 2);
  const b = drawnSkin(2, PALETTE_B, 3);
  const skins = new Map([
    ["a", a],
    ["b", b],
  ]);

  it("draws the worn skin exactly as it is when nothing is swapped", () => {
    const look = composeAppearance({ skinId: "a", parts: {} }, skins);
    expect(look).toEqual(a);
  });

  it("takes each swapped slot from the other skin and leaves the rest alone", () => {
    // Every way of choosing, for each of the five slots, between two skins.
    for (let mask = 0; mask < 1 << PART_SLOTS.length; mask++) {
      const parts: Partial<Record<PartSlot, string>> = {};
      PART_SLOTS.forEach((slot, i) => {
        if ((mask & (1 << i)) !== 0) parts[slot] = "b";
      });

      const look = composeAppearance({ skinId: "a", parts }, skins);
      if (look === undefined || look.formatVersion !== 1) throw new Error("two dot skins went in");

      for (const slot of PART_SLOTS) {
        const source = parts[slot] === undefined ? a : b;
        const frames = source.parts.find((part) => part.slot === slot)?.frames ?? [];
        const composed = look.parts.find((part) => part.slot === slot)?.frames ?? [];
        // Each part brings its own frames and timings with it.
        expect(composed.map((frame) => frame.durationMs)).toEqual(
          frames.map((frame) => frame.durationMs),
        );
        frames.forEach((_, f) => {
          expect(shown(look, slot, f)).toEqual(shown(source, slot, f));
        });
      }
    }
  });

  it("keeps the parts in draw order whatever the recipe says first", () => {
    const look = composeAppearance({ skinId: "a", parts: { hair: "b", body: "b" } }, skins);
    expect(look?.parts.map((part) => part.slot)).toEqual([...PART_SLOTS]);
  });

  it("carries a skin's palette once, however many of its parts are used", () => {
    const look = composeAppearance({ skinId: "a", parts: { hair: "b", shoes: "b" } }, skins);
    expect(look?.palette).toEqual([...PALETTE_A, ...PALETTE_B]);
  });

  it("leaves out the palette of a skin that contributes nothing", () => {
    const everything = Object.fromEntries(PART_SLOTS.map((slot) => [slot, "b"]));
    const look = composeAppearance({ skinId: "a", parts: everything }, skins);
    expect(look?.palette).toEqual(PALETTE_B);
  });

  it("falls back to the worn skin's own part when the other skin is not there", () => {
    const look = composeAppearance({ skinId: "a", parts: { hair: "gone" } }, skins);
    expect(look).toEqual(a);
  });

  it("has nothing to draw when the worn skin is not there", () => {
    expect(composeAppearance({ skinId: "gone", parts: { hair: "b" } }, skins)).toBeUndefined();
  });

  it("does not change the skins it was given", () => {
    const before = JSON.stringify([a, b]);
    composeAppearance({ skinId: "a", parts: { hair: "b", pants: "b" } }, skins);
    expect(JSON.stringify([a, b])).toBe(before);
  });
});

describe("coloursOf", () => {
  /** A skin whose body is painted with exactly these colour numbers. */
  function paintedWith(palette: PaletteEntry[], indices: number[]): RenderableSkin {
    const grid = new Array<number>(CELLS_PER_FRAME).fill(0);
    indices.forEach((index, i) => {
      grid[i * 2] = index;
    });
    const parsed = parseSkin({
      formatVersion: 1,
      name: "fixture",
      palette,
      parts: PART_SLOTS.map((slot) => ({
        slot,
        frames: [frameOf(slot === "body" ? grid : new Array<number>(CELLS_PER_FRAME).fill(0))],
      })),
    });
    if (!parsed.ok) throw new Error(`fixture is invalid: ${JSON.stringify(parsed.error)}`);
    return toRenderable(parsed.value);
  }

  it("lists the colours that are painted with, in palette order", () => {
    expect(coloursOf(paintedWith(PALETTE_A, [3, 1]))).toEqual([PALETTE_A[0], PALETTE_A[2]]);
  });

  it("leaves out a colour no cell uses", () => {
    expect(coloursOf(paintedWith(PALETTE_A, [2])).map((entry) => entry.id)).toEqual(["hair"]);
  });

  it("is empty for a skin with nothing drawn on it", () => {
    expect(coloursOf(paintedWith(PALETTE_A, []))).toEqual([]);
  });

  it("counts a colour used only in a later frame", () => {
    const only = (index: number) => new Array<number>(CELLS_PER_FRAME).fill(index);
    const parsed = parseSkin({
      formatVersion: 1,
      name: "fixture",
      palette: PALETTE_A,
      parts: PART_SLOTS.map((slot) => ({
        slot,
        frames: slot === "body" ? [frameOf(only(1)), frameOf(only(3))] : [frameOf(only(0))],
      })),
    });
    if (!parsed.ok) throw new Error(`fixture is invalid: ${JSON.stringify(parsed.error)}`);
    expect(coloursOf(toRenderable(parsed.value)).map((entry) => entry.id)).toEqual([
      "skin",
      "shirt",
    ]);
  });

  it("does not offer the colours of a skin whose swapped-in part has nothing drawn on it", () => {
    // Both fixtures draw on the body only. B is worn, and A lends its shirt,
    // which is blank: A's palette comes along, but nothing is painted with it.
    const a = paintedWith(PALETTE_A, [1, 2, 3]);
    const b = paintedWith(PALETTE_B, [1, 2, 3, 4]);
    const look = composeAppearance(
      { skinId: "b", parts: { shirt: "a" } },
      new Map([
        ["a", a],
        ["b", b],
      ]),
    );
    if (look === undefined) throw new Error("the worn skin was there");
    expect(look.palette).toEqual([...PALETTE_B, ...PALETTE_A]);
    expect(coloursOf(look)).toEqual(PALETTE_B);
  });

  it("offers every role once across the skins that are actually drawn", () => {
    const a = drawnSkin(3, PALETTE_A);
    const b = drawnSkin(4, PALETTE_B);
    const look = composeAppearance(
      { skinId: "a", parts: { hair: "b" } },
      new Map([
        ["a", a],
        ["b", b],
      ]),
    );
    if (look === undefined) throw new Error("the worn skin was there");
    const ids = coloursOf(look).map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    // A comes first, so where both have an id it is A's colour that is shown.
    expect(coloursOf(look).find((entry) => entry.id === "hair")?.hex).toBe("#5a3921");
    expect(ids).toContain("hat");
  });
});

// ---------------------------------------------------------------------------
// Line skins
// ---------------------------------------------------------------------------

const LINE_PALETTE: PaletteEntry[] = [
  { id: "line", hex: "#26323b" },
  { id: "skin", hex: "#f2c9a5" },
];

/** Where a humanoid's body keeps its strokes, as the errors name the place. */
const BODY = "$.parts[2].strokes";

function line(points: number[] = [100, 100, 200, 150, 300, 100]): Stroke {
  return { kind: "line", colour: 1, width: 16, points };
}

/** Dots in the second colour: two side by side, unless others are asked for. */
function dotsAt(cells: number[] = [3, 4, 4, 4], colour = 2): Stroke {
  return { kind: "dots", colour, cells };
}

/** A brush in the first colour: thin at both ends and wide between, unless told otherwise. */
function brush(
  points: number[] = [100, 100, 200, 150, 300, 100],
  widths: number[] = [8, 32, 8],
): Stroke {
  return { kind: "brush", colour: 1, points, widths };
}

function slotsOf(rig: RigId): string[] {
  return RIGS[rig].parts.map((part) => part.slot);
}

/** A structurally valid line skin, as the editor would send it: one line, on the body. */
function validLines(rig: RigId = "humanoid"): Record<string, unknown> {
  return {
    formatVersion: 2,
    name: "fixture",
    rig,
    palette: LINE_PALETTE.map((entry) => ({ ...entry })),
    parts: RIGS[rig].parts.map(({ slot }) => ({ slot, strokes: slot === "body" ? [line()] : [] })),
  };
}

/** The valid humanoid, with whatever is given where the body's strokes go. */
function bodyDrawn(strokes: unknown): Record<string, unknown> {
  return {
    ...validLines(),
    parts: slotsOf("humanoid").map((slot) => ({ slot, strokes: slot === "body" ? strokes : [] })),
  };
}

function acceptedLines(input: unknown): LineSkin {
  const skin = accepted(input);
  if (skin.formatVersion !== 2) throw new Error("a line skin went in");
  return skin;
}

describe("parseSkin, for a skin drawn in lines", () => {
  it.each(["humanoid", "creature"] as const)("accepts a drawing to the %s rig", (rig) => {
    const skin = acceptedLines(validLines(rig));
    expect(skin.rig).toBe(rig);
    expect(skin.parts.map((part) => part.slot)).toEqual(slotsOf(rig));
  });

  it("hands back the drawing it was given, when there is nothing wrong with it", () => {
    const input = validLines();
    expect(accepted(input)).toEqual(input);
  });

  it("puts the parts in the rig's order, whatever order they arrived in", () => {
    const input = validLines();
    const backwards = { ...input, parts: [...(input.parts as unknown[])].reverse() };
    expect(acceptedLines(backwards).parts.map((part) => part.slot)).toEqual(slotsOf("humanoid"));
  });

  it("rebuilds every stroke, so nothing it did not check rides along", () => {
    const hostile = {
      ...bodyDrawn([{ ...line(), d: "M0 0", onload: "alert(1)" }]),
      evil: "<script>alert(1)</script>",
    };
    const text = JSON.stringify(accepted(hostile));
    expect(text).not.toContain("alert");
    expect(text).not.toContain("M0 0");
    expect(JSON.parse(text)).toEqual(validLines());
  });

  it("keeps no width for a fill, which has no outline", () => {
    const fill = { kind: "fill", colour: 2, points: [0, 0, 10, 0, 10, 10] };
    const skin = acceptedLines(bodyDrawn([{ ...fill, width: 16 }]));
    expect(skin.parts[2]?.strokes).toEqual([fill]);
  });

  it("takes a single point as a line: a dot", () => {
    const skin = acceptedLines(bodyDrawn([line([5, 5])]));
    expect(skin.parts[2]?.strokes).toEqual([line([5, 5])]);
  });

  it("takes points on the very edge of the canvas, and the widest line there may be", () => {
    const edge = RIGS.humanoid.canvasSize;
    const stroke = { ...line([0, 0, edge, edge]), width: LINE_SPEC.maxStrokeWidth };
    expect(acceptedLines(bodyDrawn([stroke])).parts[2]?.strokes).toEqual([stroke]);
  });

  it("takes dots among the lines, in the order they were made", () => {
    const strokes = [line(), dotsAt(), line([5, 5])];
    expect(acceptedLines(bodyDrawn(strokes)).parts[2]?.strokes).toEqual(strokes);
  });

  it("takes the dots in the corners of the grid", () => {
    const last = LINE_SPEC.dotsPerSide - 1;
    const stroke = dotsAt([0, 0, last, 0, 0, last, last, last]);
    expect(acceptedLines(bodyDrawn([stroke])).parts[2]?.strokes).toEqual([stroke]);
  });

  it("takes every dot of the grid on a part, and the same dot on another part", () => {
    const side = LINE_SPEC.dotsPerSide;
    const every: number[] = [];
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) every.push(x, y);
    const full = dotsAt(every);
    const parts = slotsOf("humanoid").map((slot) => ({ slot, strokes: [full] }));
    const skin = acceptedLines({ ...validLines(), parts });
    expect(skin.parts.map((part) => part.strokes)).toEqual(parts.map(() => [full]));
  });

  it("keeps nothing for dots that dots do not have: no width, no points, no path", () => {
    const hostile = { ...dotsAt(), width: 16, points: [1, 2], d: "M0 0", onload: "alert(1)" };
    expect(acceptedLines(bodyDrawn([hostile])).parts[2]?.strokes).toEqual([dotsAt()]);
  });

  it("takes a brush among the lines: a line with a width for each of its points", () => {
    const strokes = [line(), brush(), dotsAt()];
    expect(acceptedLines(bodyDrawn(strokes)).parts[2]?.strokes).toEqual(strokes);
  });

  it("takes a brush of a single point, and the thinnest and the widest a brush may be", () => {
    const edge = RIGS.humanoid.canvasSize;
    const strokes = [brush([5, 5], [1]), brush([0, 0, edge, edge], [1, LINE_SPEC.maxStrokeWidth])];
    expect(acceptedLines(bodyDrawn(strokes)).parts[2]?.strokes).toEqual(strokes);
  });

  it("keeps nothing for a brush that a brush does not have: no one width, no outline, no path", () => {
    const hostile = { ...brush(), width: 16, outline: [0, 0, 9, 0, 9, 9], d: "M0 0", onload: "x" };
    expect(acceptedLines(bodyDrawn([hostile])).parts[2]?.strokes).toEqual([brush()]);
  });

  it("keeps no widths for a line, which has one width", () => {
    const skin = acceptedLines(bodyDrawn([{ ...line(), widths: [8, 32, 8] }]));
    expect(skin.parts[2]?.strokes).toEqual([line()]);
  });

  describe("refuses", () => {
    it.each([
      ["a rig there is not", "dragon"],
      ["a name every object answers to", "constructor"],
      ["no rig", undefined],
      ["a rig that is not a name", 1],
    ])("%s", (_label, rig) => {
      expect(rejection({ ...validLines(), rig })).toEqual({ kind: "malformed", at: "$.rig" });
    });

    it("a dot skin under the version line skins have", () => {
      expect(rejection(inputWith({ formatVersion: 2 }))).toEqual({
        kind: "malformed",
        at: "$.rig",
      });
    });

    it("a line skin under the version dot skins have", () => {
      expect(rejection({ ...validLines("creature"), formatVersion: 1 })).toEqual({
        kind: "malformed",
        at: "$.parts[0].frames",
      });
    });

    // "shirt" is a dot skin's, "face" is the other rig's.
    it.each(["shirt", "face", "constructor"])("a part the rig does not have (%s)", (slot) => {
      const parts = slotsOf("humanoid").map((own, i) => ({
        slot: i === 0 ? slot : own,
        strokes: [],
      }));
      expect(rejection({ ...validLines(), parts })).toEqual({
        kind: "malformed",
        at: "$.parts[0].slot",
      });
    });

    it("the same part twice", () => {
      const parts = slotsOf("humanoid").map(() => ({ slot: "head", strokes: [] }));
      expect(rejection({ ...validLines(), parts })).toEqual({
        kind: "malformed",
        at: "$.parts[1].slot",
      });
    });

    it("a drawing with a part missing", () => {
      const parts = (validLines().parts as unknown[]).slice(0, -1);
      expect(rejection({ ...validLines(), parts })).toEqual({ kind: "missing_slot", slot: "head" });
    });

    it("more parts than the rig has", () => {
      const parts = [...(validLines().parts as unknown[]), { slot: "head", strokes: [] }];
      expect(rejection({ ...validLines(), parts })).toEqual({
        kind: "too_many",
        what: "parts",
        got: 7,
        max: 6,
      });
    });

    it.each([
      ["strokes that are a path", "M0 0L10 10", BODY],
      ["a stroke that is a path", ["M0 0L10 10"], `${BODY}[0]`],
      ["a kind of stroke there is not", [{ ...line(), kind: "curve" }], `${BODY}[0].kind`],
      ["a colour that is not a whole number", [{ ...line(), colour: 1.5 }], `${BODY}[0].colour`],
      ["a colour given by name", [{ ...line(), colour: "red" }], `${BODY}[0].colour`],
      ["a line without a width", [{ kind: "line", colour: 1, points: [1, 1] }], `${BODY}[0].width`],
      ["a line of no width", [{ ...line(), width: 0 }], `${BODY}[0].width`],
      [
        "a line wider than a line may be",
        [{ ...line(), width: LINE_SPEC.maxStrokeWidth + 1 }],
        `${BODY}[0].width`,
      ],
      ["a width that is not a whole number", [{ ...line(), width: 2.5 }], `${BODY}[0].width`],
      ["points that are a path", [{ ...line(), points: "M0 0L10 10" }], `${BODY}[0].points`],
      ["a point before the canvas begins", [line([10, -1])], `${BODY}[0].points[1]`],
      ["a point after the canvas ends", [line([1025, 10])], `${BODY}[0].points[0]`],
      ["a point between two whole numbers", [line([10, 10.5])], `${BODY}[0].points[1]`],
      ["a point that is text", [{ ...line(), points: [10, "10"] }], `${BODY}[0].points[1]`],
      ["dots that are a path", [{ ...dotsAt(), cells: "M0 0L10 10" }], `${BODY}[0].cells`],
      ["dots given as points", [{ kind: "dots", colour: 1, points: [1, 1] }], `${BODY}[0].cells`],
      ["a dot before the grid begins", [dotsAt([3, -1])], `${BODY}[0].cells[1]`],
      ["a dot after the grid ends", [dotsAt([LINE_SPEC.dotsPerSide, 3])], `${BODY}[0].cells[0]`],
      ["a dot between two whole numbers", [dotsAt([3, 2.5])], `${BODY}[0].cells[1]`],
      ["a dot that is text", [{ ...dotsAt(), cells: [3, "3"] }], `${BODY}[0].cells[1]`],
      ["a dot named twice", [dotsAt([3, 4, 4, 4, 3, 4])], `${BODY}[0].cells[4]`],
      // A dot is one colour: the second stroke to name it is the one refused.
      ["a dot in two colours", [dotsAt(), dotsAt([9, 9, 4, 4], 1)], `${BODY}[1].cells[2]`],
      ["a dot named again after a line", [dotsAt(), line(), dotsAt([3, 4])], `${BODY}[2].cells[0]`],
      ["a brush with no widths", [{ ...brush(), widths: undefined }], `${BODY}[0].widths`],
      ["a brush with a line's one width", [{ ...line(), kind: "brush" }], `${BODY}[0].widths`],
      ["widths that are a path", [{ ...brush(), widths: "M0 0L10 10" }], `${BODY}[0].widths`],
      ["a point of a brush with no width", [brush([1, 1, 2, 2], [8])], `${BODY}[0].widths`],
      ["a width of a brush with no point", [brush([1, 1, 2, 2], [8, 8, 8])], `${BODY}[0].widths`],
      ["a brush of no width at a point", [brush([1, 1, 2, 2], [8, 0])], `${BODY}[0].widths[1]`],
      [
        "a brush wider at a point than a line may be",
        [brush([1, 1], [LINE_SPEC.maxStrokeWidth + 1])],
        `${BODY}[0].widths[0]`,
      ],
      ["a brush width that is not whole", [brush([1, 1], [2.5])], `${BODY}[0].widths[0]`],
      ["a brush width that is text", [{ ...brush([1, 1]), widths: ["8"] }], `${BODY}[0].widths[0]`],
      ["a brush point after the canvas ends", [brush([10, 1025], [8])], `${BODY}[0].points[1]`],
      ["a brush with no points", [{ ...brush(), points: undefined }], `${BODY}[0].points`],
      ["a second stroke that is wrong", [line(), { ...line(), kind: "curve" }], `${BODY}[1].kind`],
    ])("%s", (_label, strokes, at) => {
      expect(rejection(bodyDrawn(strokes))).toEqual({ kind: "malformed", at });
    });

    // The palette has two colours, and no line is transparent.
    it.each([0, 3, -1])("a stroke in a colour the palette does not have (%s)", (index) => {
      expect(rejection(bodyDrawn([{ ...line(), colour: index }]))).toEqual({
        kind: "bad_stroke_colour",
        slot: "body",
        stroke: 0,
        index,
      });
    });

    it("dots in a colour the palette does not have", () => {
      expect(rejection(bodyDrawn([line(), { ...dotsAt(), colour: 3 }]))).toEqual({
        kind: "bad_stroke_colour",
        slot: "body",
        stroke: 1,
        index: 3,
      });
    });

    it.each([
      ["a line with no points", line([]), 0],
      ["a point with no y", line([1, 2, 3]), 3],
      ["a fill that encloses nothing", { kind: "fill", colour: 1, points: [0, 0, 10, 10] }, 4],
      ["a stroke of no dots", dotsAt([]), 0],
      ["a dot with no row", dotsAt([1, 2, 3]), 3],
      ["a brush of no points", brush([], []), 0],
      ["a point of a brush with no y", brush([1, 2, 3], [8]), 3],
    ])("%s", (_label, stroke, got) => {
      expect(rejection(bodyDrawn([line(), stroke]))).toEqual({
        kind: "bad_point_count",
        slot: "body",
        stroke: 1,
        got,
      });
    });

    it("a drawing over the byte cap, as it does a dot skin", () => {
      // Four bytes for each number, with its comma: twice the cap.
      const points = new Array<number>(SKIN_SPEC.maxBytes / 2).fill(512);
      expect(rejection(bodyDrawn([line(points)])).kind).toBe("too_large");
    });

    it("a palette a dot skin could not have either", () => {
      const palette = [{ id: "line", hex: "url(#evil)" }];
      expect(rejection({ ...validLines(), palette })).toEqual({
        kind: "bad_hex",
        hex: "url(#evil)",
      });
    });
  });
});

describe("pathD", () => {
  it("draws nothing for no points", () => {
    expect(pathD([], false)).toBe("");
  });

  it("makes one point a stroke too short to see, which a round cap turns into a dot", () => {
    expect(pathD([10, 20], false)).toBe("M10 20l0.01 0");
  });

  it("joins two points with a straight line", () => {
    expect(pathD([10, 20, 30, 40], false)).toBe("M10 20L30 40");
  });

  it("curves through every point of a longer line, and ends on the last", () => {
    expect(pathD([0, 0, 60, 60, 120, 0], false)).toBe("M0 0C10 10 40 60 60 60C80 60 110 10 120 0");
  });

  it("closes a fill back onto its first point", () => {
    const d = pathD([0, 0, 60, 0, 60, 60], true);
    expect(d.startsWith("M0 0C")).toBe(true);
    expect(d.endsWith(" 0 0Z")).toBe(true);
    // One stretch for each point, the last of them back to the start.
    expect(d.match(/C/g)).toHaveLength(3);
  });

  it("rounds to a hundredth of a unit", () => {
    expect(pathD([0, 0, 1, 0, 2, 0], false)).toBe("M0 0C0.17 0 0.67 0 1 0C1.33 0 1.83 0 2 0");
  });

  it("joins the points with straight lines when it is asked to, with no curve between them", () => {
    expect(pathD([0, 0, 10, 0, 10, 10], true, "straight")).toBe("M0 0L10 0L10 10Z");
    expect(pathD([0, 0, 10, 0, 10, 10], false, "straight")).toBe("M0 0L10 0L10 10");
  });

  it("writes the text of numbers and nothing else, whatever it is handed", () => {
    // What a response could hold if it had not come from this server. The
    // type says numbers, and the function does not count on it.
    const hostile = ['"><script>', "10", null, {}, 5, 6, 7, 8] as unknown as number[];
    for (const closed of [false, true]) {
      expect(pathD(hostile, closed)).toMatch(/^[A-Za-z0-9 .+-]+$/);
      expect(pathD(hostile, closed, "straight")).toMatch(/^[A-Za-z0-9 .+-]+$/);
    }
  });
});

describe("toRenderable, for a skin drawn in lines", () => {
  it("is the strokes as they are, without the name", () => {
    const skin = acceptedLines(validLines());
    const renderable: RenderableLineSkin = toRenderable(skin);
    expect(renderable).toEqual({
      formatVersion: 2,
      rig: "humanoid",
      palette: LINE_PALETTE,
      parts: skin.parts,
    });
    // Not a copy: a part with no dots on it is drawn from the list it has.
    expect(renderable.parts[2]?.strokes).toBe(skin.parts[2]?.strokes);
  });
});

describe("toRenderable, for dots painted on a rig", () => {
  /** How wide a dot is on the humanoid's canvas. */
  const DOT = RIGS.humanoid.canvasSize / LINE_SPEC.dotsPerSide;
  const strokesOf = (strokes: Stroke[]) =>
    toRenderable(acceptedLines(bodyDrawn(strokes))).parts[2]?.strokes;

  it.each(["humanoid", "creature"] as const)("has a whole number of units to a dot (%s)", (rig) => {
    const unit = RIGS[rig].canvasSize / LINE_SPEC.dotsPerSide;
    expect(Number.isInteger(unit)).toBe(true);
    expect(unit).toBeGreaterThan(0);
  });

  it("merges the dots of a stroke into rectangles, in canvas units", () => {
    // Two rows of three, and a dot on its own.
    const block = dotsAt([1, 1, 2, 1, 3, 1, 1, 2, 2, 2, 3, 2, 10, 20]);
    expect(strokesOf([block])).toEqual([
      {
        kind: "dots",
        colour: 2,
        rects: [
          [DOT, DOT, 3 * DOT, 2 * DOT],
          [10 * DOT, 20 * DOT, DOT, DOT],
        ],
      },
    ]);
  });

  it("keeps the cells out of what is drawn, and the rectangles out of what is stored", () => {
    const skin = acceptedLines(bodyDrawn([dotsAt()]));
    expect(JSON.stringify(skin)).not.toContain("rects");
    expect(JSON.stringify(toRenderable(skin))).not.toContain("cells");
  });

  // The editor shows what it holds before it is sent, so what is drawn here
  // did not come through parseSkin.
  const unchecked = (strokes: Stroke[]): LineSkin => ({
    ...acceptedLines(validLines()),
    parts: RIGS.humanoid.parts.map(({ slot }) => ({
      slot,
      strokes: slot === "body" ? strokes : [],
    })),
  });

  it("draws a dot that is named twice once", () => {
    expect(toRenderable(unchecked([dotsAt([3, 3, 3, 3])])).parts[2]?.strokes).toEqual([
      { kind: "dots", colour: 2, rects: [[3 * DOT, 3 * DOT, DOT, DOT]] },
    ]);
  });

  it("leaves out a dot that is not on the grid", () => {
    // It must not turn up as some other dot that is on it.
    const side = LINE_SPEC.dotsPerSide;
    // Half a row down is a whole number of cells along, and the last column has no row.
    const cells = [side, 0, 0, side, -1, 3, 3, -1, 2.5, 2, side / 2, 0.5, 5, 5, 7];
    expect(toRenderable(unchecked([dotsAt(cells)])).parts[2]?.strokes).toEqual([
      { kind: "dots", colour: 2, rects: [[5 * DOT, 5 * DOT, DOT, DOT]] },
    ]);
  });

  it("leaves the lines and fills among the dots as they are, in the order they were made", () => {
    const fill: Stroke = { kind: "fill", colour: 1, points: [0, 0, 9, 0, 9, 9] };
    expect(strokesOf([line(), dotsAt([0, 0]), fill])).toEqual([
      line(),
      { kind: "dots", colour: 2, rects: [[0, 0, DOT, DOT]] },
      fill,
    ]);
  });

  it("merges each stroke of dots on its own: two colours side by side stay two", () => {
    expect(strokesOf([{ kind: "dots", colour: 1, cells: [0, 0] }, dotsAt([1, 0])])).toEqual([
      { kind: "dots", colour: 1, rects: [[0, 0, DOT, DOT]] },
      { kind: "dots", colour: 2, rects: [[DOT, 0, DOT, DOT]] },
    ]);
  });

  it("covers every dot of the stroke once, and nothing else, whatever dots they are", () => {
    const rand = mulberry32(32);
    const side = LINE_SPEC.dotsPerSide;
    for (let round = 0; round < 40; round++) {
      // From a few dots to most of the grid, some of them more than once.
      const cells: number[] = [];
      const count = 1 + Math.floor(rand() * side * side * (round % 2 === 0 ? 0.1 : 1.5));
      for (let n = 0; n < count; n++) {
        cells.push(Math.floor(rand() * side), Math.floor(rand() * side));
      }
      const painted = new Set<number>();
      for (let i = 0; i < cells.length; i += 2) {
        painted.add((cells[i + 1] ?? 0) * side + (cells[i] ?? 0));
      }

      const [drawn] = toRenderable(unchecked([dotsAt(cells)])).parts[2]?.strokes ?? [];
      if (drawn?.kind !== "dots") throw new Error("dots went in");
      const covered: number[] = [];
      for (const [x, y, w, h] of drawn.rects) {
        for (const edge of [x, y, w, h]) expect(edge % DOT).toBe(0);
        for (let row = y / DOT; row < (y + h) / DOT; row++) {
          for (let column = x / DOT; column < (x + w) / DOT; column++) {
            covered.push(row * side + column);
          }
        }
      }
      expect(covered.sort((a, b) => a - b)).toEqual([...painted].sort((a, b) => a - b));
      expect(drawn.rects.length).toBeLessThanOrEqual(painted.size);
    }
  });
});

// ---------------------------------------------------------------------------
// Brushes
// ---------------------------------------------------------------------------

type Circle = [x: number, y: number, r: number];
type Place = [x: number, y: number];

/**
 * How many times a ring goes round a place. A ring that is filled wherever it
 * goes round paints the places where this is not 0.
 */
function turnsAround(ring: readonly number[], x: number, y: number): number {
  let turns = 0;
  const count = ring.length / 2;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    const ax = ring[2 * i] ?? 0;
    const ay = ring[2 * i + 1] ?? 0;
    const bx = ring[2 * next] ?? 0;
    const by = ring[2 * next + 1] ?? 0;
    const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
    if (ay <= y && by > y && side > 0) turns++;
    if (ay > y && by <= y && side < 0) turns--;
  }
  return turns;
}

/**
 * The shape a brush stands for, as circles two units apart at most along the
 * curve through its points. No two points in a row may be in the same place.
 *
 * Worked out another way than `brushOutline` does it, so that the two can be
 * held against each other. The curve is the same, written as its definition:
 * a Catmull-Rom spline whose knots are the square root of the distance apart
 * (Barry and Goldman's pyramid), with a point mirrored past either end.
 */
function circlesOf(points: readonly number[], widths: readonly number[]): Circle[] {
  const count = widths.length;
  const x = (i: number) => points[2 * i] ?? 0;
  const y = (i: number) => points[2 * i + 1] ?? 0;
  if (count === 1) return [[x(0), y(0), (widths[0] ?? 0) / 2]];

  const place = (i: number): Place => {
    if (i < 0) return [2 * x(0) - x(1), 2 * y(0) - y(1)];
    if (i >= count) return [2 * x(count - 1) - x(count - 2), 2 * y(count - 1) - y(count - 2)];
    return [x(i), y(i)];
  };
  const gap = (a: Place, b: Place) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]));
  /** Where the straight line through `a` at `ta` and `b` at `tb` is at `t`. */
  const mix = (a: Place, b: Place, ta: number, tb: number, t: number): Place => [
    ((tb - t) * a[0] + (t - ta) * b[0]) / (tb - ta),
    ((tb - t) * a[1] + (t - ta) * b[1]) / (tb - ta),
  ];

  const circles: Circle[] = [];
  for (let i = 0; i + 1 < count; i++) {
    const p0 = place(i - 1);
    const p1 = place(i);
    const p2 = place(i + 1);
    const p3 = place(i + 2);
    const t1 = gap(p0, p1);
    const t2 = t1 + gap(p1, p2);
    const t3 = t2 + gap(p2, p3);
    const from = widths[i] ?? 0;
    const to = widths[i + 1] ?? 0;
    const steps = Math.max(8, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2));
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const t = t1 + (t2 - t1) * u;
      const a1 = mix(p0, p1, 0, t1, t);
      const a2 = mix(p1, p2, t1, t2, t);
      const a3 = mix(p2, p3, t2, t3, t);
      const b1 = mix(a1, a2, 0, t2, t);
      const b2 = mix(a2, a3, t1, t3, t);
      const [cx, cy] = mix(b1, b2, t1, t2, t);
      circles.push([cx, cy, (from + (to - from) * u) / 2]);
    }
  }
  return circles;
}

/** How far outside every circle a place is. Below 0, it is inside one. */
function outside(circles: readonly Circle[], x: number, y: number): number {
  let least = Infinity;
  for (const [cx, cy, r] of circles) {
    least = Math.min(least, Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy)) - r);
  }
  return least;
}

/** How far from the edge of a brush its outline may be, in canvas units. */
const SLACK = 1;

/**
 * The places an outline paints that are more than `SLACK` outside its brush,
 * and the ones it leaves bare that are more than `SLACK` inside, each with
 * how far outside the brush it is.
 *
 * Looked for on a grid over the brush, and just inside and just outside the
 * rim of its circles: an outline that cuts a corner, or leaves one out, is
 * wrong there first.
 */
function misplaced(
  points: readonly number[],
  widths: readonly number[],
): [x: number, y: number, away: number][] {
  const ring = brushOutline(points, widths);
  const circles = circlesOf(points, widths);
  const wrong: [x: number, y: number, away: number][] = [];
  const look = (x: number, y: number): void => {
    const away = outside(circles, x, y);
    const painted = turnsAround(ring, x, y) !== 0;
    if (Math.abs(away) > SLACK && painted !== away < 0) wrong.push([x, y, away]);
  };

  const left = Math.min(...circles.map(([cx, , r]) => cx - r));
  const right = Math.max(...circles.map(([cx, , r]) => cx + r));
  const top = Math.min(...circles.map(([, cy, r]) => cy - r));
  const bottom = Math.max(...circles.map(([, cy, r]) => cy + r));
  const step = Math.max(right - left, bottom - top) / 32;
  for (let y = top - 2 * SLACK; y <= bottom + 2 * SLACK; y += step) {
    for (let x = left - 2 * SLACK; x <= right + 2 * SLACK; x += step) look(x, y);
  }

  // Every third circle: the next one's rim is six units along at most.
  for (let i = 0; i < circles.length; i += 3) {
    const [cx, cy, r] = circles[i] ?? [0, 0, 0];
    const around = Math.max(8, Math.ceil((2 * Math.PI * r) / 5));
    for (let k = 0; k < around; k++) {
      const angle = (2 * Math.PI * k) / around;
      for (const reach of [r - SLACK - 0.01, r + SLACK + 0.01]) {
        if (reach > 0) look(cx + reach * Math.cos(angle), cy + reach * Math.sin(angle));
      }
    }
  }
  return wrong;
}

/** `count` points along a path, as a stroke holds them. `at` is given how far along, from 0 to 1. */
function along(count: number, at: (u: number) => Place): number[] {
  return Array.from({ length: count }, (_, i) => at(i / (count - 1)).map(Math.round)).flat();
}

/** A stroke's points from its other end. */
function backwards(points: readonly number[]): number[] {
  const turned: number[] = [];
  for (let i = points.length - 2; i >= 0; i -= 2) turned.push(points[i] ?? 0, points[i + 1] ?? 0);
  return turned;
}

/** A figure of eight, begun and ended short of its middle: the line crosses itself there once. */
const EIGHT = along(20, (u) => {
  const turn = 2 * Math.PI * (0.7 * u - 0.1);
  return [512 + 300 * Math.sin(turn), 512 + 200 * Math.sin(2 * turn)];
});

/**
 * Lines a pen could draw, each with a width for every point. None needs more
 * points than its cap, so each is drawn as finely as an outline is.
 */
const DRAWN: [name: string, points: number[], widths: number[]][] = [
  ["a single point", [500, 500], [64]],
  ["a straight line", [200, 500, 800, 500], [64, 64]],
  ["a line that swells from one end to the other", [200, 300, 800, 700], [8, 96]],
  ["an arch", [150, 800, 320, 480, 500, 250, 680, 480, 850, 800], [40, 40, 40, 40, 40]],
  [
    "a line that turns back beside itself",
    [200, 400, 500, 400, 800, 400, 880, 500, 800, 600, 500, 600, 200, 600],
    [60, 60, 60, 60, 60, 60, 60],
  ],
  [
    "a corner sharper than the line is wide",
    [
      ...along(7, (u) => [200 + 300 * u, 800 - 600 * u]),
      ...along(6, (u) => [510 + 50 * u, 300 + 500 * u]),
    ],
    new Array<number>(13).fill(50),
  ],
  ["a figure of eight, which crosses itself", EIGHT, new Array<number>(20).fill(40)],
  [
    "a wave pressed harder in the middle",
    along(16, (u) => [100 + 820 * u, 512 + 260 * Math.sin(2 * Math.PI * u)]),
    Array.from({ length: 16 }, (_, i) => Math.round(4 + 76 * Math.sin((Math.PI * i) / 15))),
  ],
  [
    // Wider at the second point than the two are apart: the first circle is inside the second.
    "a line pressed down hard before it has gone anywhere",
    [300, 500, 304, 502, 330, 520, 500, 600, 700, 560],
    [2, 60, 90, 90, 10],
  ],
  [
    "a curl tighter than the line is wide",
    along(14, (u) => [500 + 25 * Math.cos(5 * u) + 200 * u, 500 + 25 * Math.sin(5 * u)]),
    new Array<number>(14).fill(70),
  ],
  // The ends lean in as far as the widths do: the wide one is most of a disc.
  ["a short line that swells fast", [400, 500, 448, 500], [40, 128]],
  ["a line pressed hard at one point", [300, 500, 400, 500, 500, 500], [4, 120, 4]],
  ["a line that goes back over itself", [200, 500, 600, 500, 300, 500], [40, 40, 40]],
  [
    "a line that doubles back, pressed lighter on the way",
    [200, 500, 483, 500, 341, 487],
    [45, 53, 23],
  ],
  [
    // Each stretch leaves one point and comes to the next the same way: it bends twice.
    "a thin line in a few long strides",
    [300, 500, 424, 553, 531, 530, 648, 578, 789, 647],
    [5, 5, 5, 5, 5],
  ],
  // The pen presses down as it stops: the circles there are inside one another.
  ["a line that ends in a dab", [500, 500, 530, 500, 528, 502], [20, 64, 20]],
  [
    "a line pressed hard before and after a short way back",
    [500, 500, 560, 520, 557, 522],
    [64, 20, 64],
  ],
  // Three points and back to the first: every stretch is a third of the way round.
  ["a small loop", [520, 500, 490, 517, 490, 483, 520, 500], [20, 20, 20, 20]],
];

describe("brushOutline", () => {
  const capOf = (points: number) => OUTLINE_SPEC.maxPerPoint * points + OUTLINE_SPEC.maxPerStroke;

  it("is nothing for no points", () => {
    expect(brushOutline([], [])).toEqual([]);
  });

  it("draws a straight line of one width as a band, with half a disc on either end", () => {
    const ring = brushOutline([200, 500, 800, 500], [64, 64]);
    const xs = ring.filter((_, i) => i % 2 === 0);
    const ys = ring.filter((_, i) => i % 2 === 1);
    // Half the width past either end, and half the width to either side.
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([168, 832]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([468, 532]);
    // The two long sides are one edge each: the ends of both are in the ring.
    const corners = xs.map((x, i) => `${x},${ys[i] ?? 0}`);
    for (const corner of ["200,468", "800,468", "800,532", "200,532"]) {
      expect(corners).toContain(corner);
    }
  });

  it.each(DRAWN)("paints the shape of %s, and nothing else", (_name, points, widths) => {
    expect(misplaced(points, widths)).toEqual([]);
    // The same shape, drawn from its other end.
    expect(misplaced(backwards(points), [...widths].reverse())).toEqual([]);
  });

  it("goes round a place once for each time the line passes over it", () => {
    const ring = brushOutline(EIGHT, new Array<number>(20).fill(40));
    // Where the line crosses itself. Filled by the other rule, this would be a hole.
    expect(Math.abs(turnsAround(ring, 512, 512))).toBe(2);
    expect(Math.abs(turnsAround(ring, 812, 512))).toBe(1);
    expect(turnsAround(ring, 512, 300)).toBe(0);
  });

  it("is whole numbers, and no more of them than its cap, whatever the line", () => {
    const rand = mulberry32(16);
    const size = RIGS.humanoid.canvasSize;
    for (let round = 0; round < 60; round++) {
      const points: number[] = [];
      const widths: number[] = [];
      let places = 0;
      for (let i = Math.floor(rand() * 24); i >= 0; i--) {
        // Anywhere on the canvas, however far from the point before, and now and then on top of it.
        const stays = places > 0 && rand() < 0.1;
        const x = stays ? (points.at(-2) ?? 0) : Math.floor(rand() * (size + 1));
        const y = stays ? (points.at(-1) ?? 0) : Math.floor(rand() * (size + 1));
        if (x !== points.at(-2) || y !== points.at(-1)) places++;
        points.push(x, y);
        widths.push(1 + Math.floor(rand() * LINE_SPEC.maxStrokeWidth));
      }

      const ring = brushOutline(points, widths);
      expect(ring.every(Number.isInteger)).toBe(true);
      expect(ring.length % 2).toBe(0);
      expect(ring.length / 2).toBeLessThanOrEqual(capOf(places));
    }
  });

  it("is done with a line that turns back at every point in a time that grows with its points", () => {
    // From side to side of the canvas, 1,600 times. Thinned all at once, the ring of this line
    // takes the square of its points: ten seconds. Thinned a run at a time, it takes a tenth of
    // a second. Three seconds is far from both.
    const size = RIGS.humanoid.canvasSize;
    const points = Array.from({ length: 1600 }, (_, i) => [(i % 2) * size, Math.floor(i / 6)]);
    const widths = points.map((_, i) => (i % 2 === 0 ? 32 : 128));
    const started = Date.now();
    brushOutline(points.flat(), widths);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("writes nought as nought, never as minus nought", () => {
    // Rounding gives minus nought for anything from -0.5 up to 0, as at the left and the top
    // of this dot. JSON has none, so what is stored would not be what was worked out.
    const ring = brushOutline([0, 0], [1]);
    expect(ring).toContain(0);
    expect(ring.some((value) => Object.is(value, -0))).toBe(false);
  });

  it("keeps the weight of a straight line eight units wide or more, whichever way it runs", () => {
    /** The area inside a ring that does not cross itself. */
    const areaOf = (ring: readonly number[]): number => {
      let twice = 0;
      for (let i = 0; i < ring.length; i += 2) {
        const next = (i + 2) % ring.length;
        twice += (ring[i] ?? 0) * (ring[next + 1] ?? 0) - (ring[next] ?? 0) * (ring[i + 1] ?? 0);
      }
      return Math.abs(twice) / 2;
    };
    for (const width of [8, 16, 64]) {
      for (const length of [40, 150, 400]) {
        for (let degrees = 0; degrees < 360; degrees += 3) {
          const angle = (degrees * Math.PI) / 180;
          const x = Math.round(500 + length * Math.cos(angle));
          const y = Math.round(500 + length * Math.sin(angle));
          // A band as long as the line and a disc for its two ends.
          const line = Math.hypot(x - 500, y - 500) * width + (Math.PI * width * width) / 4;
          const share = areaOf(brushOutline([500, 500, x, y], [width, width])) / line;
          expect(share).toBeGreaterThan(0.8);
          expect(share).toBeLessThan(1.2);
        }
      }
    }
  });

  it("takes two points in the same place for one, as wide as the wider of them", () => {
    expect(brushOutline([5, 5, 5, 5], [10, 30])).toEqual(brushOutline([5, 5], [30]));
    expect(brushOutline([5, 5, 5, 5], [30, 10])).toEqual(brushOutline([5, 5], [30]));
    expect(brushOutline([0, 0, 50, 0, 50, 0, 100, 0], [10, 4, 40, 10])).toEqual(
      brushOutline([0, 0, 50, 0, 100, 0], [10, 40, 10]),
    );
  });

  it("reaches past the edge of the canvas where a wide line runs along it", () => {
    const edge = RIGS.humanoid.canvasSize;
    const ring = brushOutline([0, 0, edge, 0], [128, 128]);
    expect(Math.min(...ring)).toBe(-64);
    expect(Math.max(...ring)).toBe(edge + 64);
  });
});

describe("toRenderable, for a brush on a rig", () => {
  const strokesOf = (strokes: Stroke[]) =>
    toRenderable(acceptedLines(bodyDrawn(strokes))).parts[2]?.strokes;
  const outline = brushOutline([100, 100, 200, 150, 300, 100], [8, 32, 8]);

  it("turns a brush into its outline", () => {
    expect(outline.length).toBeGreaterThan(6);
    expect(strokesOf([brush()])).toEqual([{ kind: "brush", colour: 1, outline }]);
  });

  it("keeps the points and the widths out of what is drawn, and the outline out of what is stored", () => {
    const skin = acceptedLines(bodyDrawn([brush()]));
    expect(JSON.stringify(skin)).not.toContain("outline");
    const drawn = JSON.stringify(toRenderable(skin));
    expect(drawn).not.toContain("points");
    expect(drawn).not.toContain("widths");
  });

  it("leaves the lines, fills and dots among the brushes as they are drawn, in the order they were made", () => {
    const dot = RIGS.humanoid.canvasSize / LINE_SPEC.dotsPerSide;
    const fill: Stroke = { kind: "fill", colour: 2, points: [0, 0, 9, 0, 9, 9] };
    expect(strokesOf([line(), brush(), fill, dotsAt([0, 0])])).toEqual([
      line(),
      { kind: "brush", colour: 1, outline },
      fill,
      { kind: "dots", colour: 2, rects: [[0, 0, dot, dot]] },
    ]);
  });

  it("has nothing to draw a brush from but its outline", () => {
    /** Stands in for anything that draws a stroke. */
    const draw = (stroke: RenderableStroke): RenderableStroke => stroke;
    const [drawn] = strokesOf([brush()]) ?? [];
    if (drawn === undefined) throw new Error("a brush went in");
    expect(draw(drawn)).toBe(drawn);

    // Never called: checked by `tsc`, as in the test for parseSkin above.
    const attempts = (stored: Extract<Stroke, { kind: "brush" }>): void => {
      // @ts-expect-error — a brush as it is stored has no outline, and its points are not one
      draw(stored);
    };
    expect(attempts).toBeTypeOf("function");
  });
});

describe("a look with a line skin in it", () => {
  const dots = drawnSkin(5, PALETTE_A);
  const lines = toRenderable(acceptedLines(validLines()));
  const skins = new Map<string, RenderableSkin>([
    ["dots", dots],
    ["lines", lines],
  ]);

  it("is the line skin itself, when that is what is worn", () => {
    expect(composeAppearance({ skinId: "lines", parts: {} }, skins)).toEqual(lines);
  });

  it("puts no part of a dot skin onto a line skin", () => {
    expect(composeAppearance({ skinId: "lines", parts: { hair: "dots" } }, skins)).toEqual(lines);
  });

  it("puts no part of a line skin onto a dot skin", () => {
    expect(composeAppearance({ skinId: "dots", parts: { body: "lines" } }, skins)).toEqual(dots);
  });

  it("says which parts fit: a dot skin's, on a dot skin", () => {
    expect(partsFit(dots, dots)).toBe(true);
    expect(partsFit(dots, lines)).toBe(false);
    expect(partsFit(lines, dots)).toBe(false);
    expect(partsFit(lines, lines)).toBe(false);
  });

  it("offers the colours its strokes are drawn in, and no others", () => {
    expect(coloursOf(lines)).toEqual([LINE_PALETTE[0]]);

    const fill = { kind: "fill", colour: 2, points: [0, 0, 9, 0, 9, 9] };
    const both = toRenderable(acceptedLines(bodyDrawn([line(), fill])));
    expect(coloursOf(both)).toEqual(LINE_PALETTE);
  });

  it("offers the colours its dots are painted in", () => {
    const dotted = toRenderable(acceptedLines(bodyDrawn([dotsAt()])));
    expect(coloursOf(dotted)).toEqual([LINE_PALETTE[1]]);
  });

  it("offers the colours its brushes are painted in", () => {
    const brushed = toRenderable(acceptedLines(bodyDrawn([{ ...brush(), colour: 2 }])));
    expect(coloursOf(brushed)).toEqual([LINE_PALETTE[1]]);
  });
});

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

const AT_REST = [1, 0, 0, 1, 0, 0];

/** One part's transform. Every pose has one for every part of its rig. */
function partOf(pose: Pose, slot: RigSlot): Matrix {
  const matrix = pose.get(slot);
  if (matrix === undefined) throw new Error(`no ${slot} in the pose`);
  return matrix;
}

/** Where a transform puts a point. */
function moved(matrix: Matrix, x: number, y: number): [number, number] {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

/** Six numbers, compared loosely enough that a turn's rounding and a minus zero do not matter. */
function expectMatrix(actual: readonly number[], expected: readonly number[]): void {
  expect(actual).toHaveLength(6);
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 6));
}

/** How far down the canvas a guide reaches. */
function lowestOf(guide: RigGuide): number {
  if (guide.shape === "ellipse") return guide.cy + guide.ry;
  if (guide.shape === "box") return guide.y + guide.h;
  return Math.max(guide.y1, guide.y2) + guide.r;
}

/** Every part's six numbers, in the rig's order: a pose as something two of can be compared. */
function numbersOf(rig: Rig, pose: Pose): number[] {
  return rig.parts.flatMap((part) => [...partOf(pose, part.slot)]);
}

describe("the rigs, as figures that move", () => {
  for (const id of Object.keys(RIGS) as RigId[]) {
    const rig = RIGS[id];
    const slots = rig.parts.map((part) => part.slot);

    describe(id, () => {
      it("has one part that carries the rest, and hangs every other from a part it has", () => {
        expect(rig.parts.filter((part) => part.parent === null)).toHaveLength(1);

        const parentOf = new Map<RigSlot, RigSlot | null>(
          rig.parts.map((part) => [part.slot, part.parent]),
        );
        for (const part of rig.parts) {
          // Following the parents ends at the one that has none. It does not go round.
          let at: RigSlot | null = part.slot;
          for (let hops = 0; at !== null; hops++) {
            expect(parentOf.has(at)).toBe(true);
            expect(hops).toBeLessThan(rig.parts.length);
            at = parentOf.get(at) ?? null;
          }
        }
      });

      it("turns every part about a point on the canvas", () => {
        for (const part of rig.parts) {
          expect(part.pivot).toHaveLength(2);
          for (const value of part.pivot) {
            expect(Number.isInteger(value)).toBe(true);
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(rig.canvasSize);
          }
        }
      });

      for (const clipId of CLIP_IDS) {
        const clip = rig.clips[clipId];
        const tracks = Object.entries(clip.tracks) as [RigSlot, Track][];

        describe(`in the clip ${clipId}`, () => {
          it("takes time, and moves only parts the rig has", () => {
            expect(clip.durationMs).toBeGreaterThan(0);
            expect(tracks.length).toBeGreaterThan(0);
            for (const [slot] of tracks) expect(slots).toContain(slot);
          });

          it("has keys from the start of the clip to its end, in order", () => {
            for (const [, track] of tracks) {
              for (const keys of Object.values(track)) {
                expect(keys.length % 2).toBe(0);
                expect(keys.every((value) => Number.isFinite(value))).toBe(true);
                const places = keys.filter((_, i) => i % 2 === 0);
                expect(places[0]).toBe(0);
                expect(places[places.length - 1]).toBe(1);
                for (let i = 1; i < places.length; i++) {
                  expect(places[i]).toBeGreaterThan(places[i - 1] ?? 1);
                }
              }
            }
          });

          it("starts and ends at rest, so that one clip can follow another without a jump", () => {
            for (const phase of [0, 1]) {
              const pose = poseAt(rig, clipId, phase);
              for (const slot of slots) expectMatrix(partOf(pose, slot), AT_REST);
            }
          });

          it("moves something in between", () => {
            const pose = poseAt(rig, clipId, 0.25);
            const still = slots.every((slot) =>
              partOf(pose, slot).every((value, i) => Math.abs(value - (AT_REST[i] ?? 0)) < 1e-9),
            );
            expect(still).toBe(false);
          });
        });
      }

      /** How far right of where it rests the part that carries the rest is, all through a clip. */
      function reachOf(clipId: ClipId): number[] {
        const root = rig.parts.find((part) => part.parent === null);
        if (root === undefined) return [];
        const [x, y] = root.pivot;
        return Array.from({ length: 101 }, (_, i) => {
          const [a = 1, , c = 0, , e = 0] = partOf(poseAt(rig, clipId, i / 100), root.slot);
          return a * x + c * y + e - x;
        });
      }

      // Whoever shows a figure facing left turns the picture over. That only
      // comes out right if every rig strikes the same way.
      it("strikes to the right: it draws back first, and then goes further forward", () => {
        const reach = reachOf("attack");
        const back = Math.min(...reach);
        const forward = Math.max(...reach);
        expect(back).toBeLessThan(-10);
        expect(forward).toBeGreaterThan(-back);
        expect(reach.indexOf(back)).toBeLessThan(reach.indexOf(forward));
      });

      it("is knocked back to the left when it is hit, before it sways the other way", () => {
        const reach = reachOf("hurt");
        const back = Math.min(...reach);
        const forward = Math.max(...reach);
        expect(back).toBeLessThan(-10);
        expect(forward).toBeGreaterThan(0);
        expect(reach.indexOf(back)).toBeLessThan(reach.indexOf(forward));
      });

      it("stays where it is when it stands and when it walks", () => {
        for (const clipId of ["idle", "walk"] as const) {
          for (const x of reachOf(clipId)) expect(Math.abs(x)).toBeLessThan(1e-9);
        }
      });

      it("stands on a line where its guides end: no further from the lowest of them than a twentieth of the canvas", () => {
        expect(Number.isInteger(rig.sole)).toBe(true);
        const lowest = Math.max(...rig.parts.map((part) => lowestOf(part.guide)));
        expect(Math.abs(rig.sole - lowest)).toBeLessThanOrEqual(rig.canvasSize / 20);
        expect(rig.sole).toBeLessThanOrEqual(rig.canvasSize);
      });

      describe("in the air", () => {
        const tracks = Object.entries(rig.air) as [RigSlot, Track][];

        it("holds parts the rig has, with keys from the way up to the way down, in order", () => {
          expect(tracks.length).toBeGreaterThan(0);
          for (const [slot, track] of tracks) {
            expect(slots).toContain(slot);
            for (const keys of Object.values(track)) {
              expect(keys.length % 2).toBe(0);
              expect(keys.every((value) => Number.isFinite(value))).toBe(true);
              const places = keys.filter((_, i) => i % 2 === 0);
              expect(places[0]).toBe(0);
              expect(places[places.length - 1]).toBe(1);
              for (let i = 1; i < places.length; i++) {
                expect(places[i]).toBeGreaterThan(places[i - 1] ?? 1);
              }
            }
          }
        });

        // What throws a figure into the air carries it. A posture that shifted
        // a part as well would move the figure twice.
        it("turns and stretches its parts, and shifts none of them", () => {
          for (const [, track] of tracks) {
            expect(track.dx).toBeUndefined();
            expect(track.dy).toBeUndefined();
          }
        });

        it("is held one way going up, another at the top and another coming down, and none of them is at rest", () => {
          const rest = rig.parts.flatMap(() => AT_REST);
          const [up, top, down] = [0, 0.5, 1].map((phase) => numbersOf(rig, poseInAir(rig, phase)));
          expect(up).not.toEqual(top);
          expect(top).not.toEqual(down);
          expect(up).not.toEqual(down);
          for (const held of [up, top, down]) expect(held).not.toEqual(rest);
        });
      });
    });
  }
});

describe("phaseAt", () => {
  const clip: Clip = { durationMs: 400, tracks: {} };

  it("goes from 0 towards 1 over one pass, and round again", () => {
    expect(phaseAt(clip, 0)).toBe(0);
    expect(phaseAt(clip, 100)).toBe(0.25);
    expect(phaseAt(clip, 300)).toBe(0.75);
    expect(phaseAt(clip, 400)).toBe(0);
    expect(phaseAt(clip, 900)).toBe(0.25);
  });

  it("counts back from the end for a time before the start", () => {
    expect(phaseAt(clip, -100)).toBe(0.75);
  });

  it("is the start for a time that is not one, and for a clip that takes no time", () => {
    expect(phaseAt(clip, Number.NaN)).toBe(0);
    expect(phaseAt(clip, Number.POSITIVE_INFINITY)).toBe(0);
    expect(phaseAt({ durationMs: 0, tracks: {} }, 100)).toBe(0);
  });
});

describe("poseAt", () => {
  const guide = { shape: "ellipse", cx: 50, cy: 50, rx: 10, ry: 10 } as const;

  /**
   * A rig small enough to work out by hand: an arm on a body. The arm is
   * listed first, as the humanoid's legs are: what is drawn behind comes
   * before what carries it.
   */
  function toy(idle: Tracks, walk: Tracks = {}, air: Tracks = {}): Rig {
    return {
      canvasSize: 100,
      parts: [
        { slot: "arm-l", guide, pivot: [50, 20], parent: "body" },
        { slot: "body", guide, pivot: [50, 50], parent: null },
      ],
      clips: {
        idle: { durationMs: 1000, tracks: idle },
        walk: { durationMs: 1000, tracks: walk },
        attack: { durationMs: 1000, tracks: {} },
        hurt: { durationMs: 1000, tracks: {} },
      },
      sole: 90,
      air,
    };
  }

  it("gives every part of the rig a transform, and leaves alone what no track moves", () => {
    const pose = poseAt(toy({}), "idle", 0.5);
    expect([...pose.keys()].sort()).toEqual(["arm-l", "body"]);
    expectMatrix(partOf(pose, "arm-l"), AT_REST);
    expectMatrix(partOf(pose, "body"), AT_REST);
  });

  it("shifts a part by its own track, in canvas units", () => {
    const rig = toy({ body: { dx: [0, 0, 0.5, 30, 1, 0], dy: [0, 0, 0.5, 10, 1, 0] } });
    expectMatrix(partOf(poseAt(rig, "idle", 0.5), "body"), [1, 0, 0, 1, 30, 10]);
  });

  it("carries a part with the part it hangs from", () => {
    const pose = poseAt(toy({ body: { dy: [0, 0, 0.5, 10, 1, 0] } }), "idle", 0.5);
    expectMatrix(partOf(pose, "arm-l"), [1, 0, 0, 1, 0, 10]);
  });

  it("turns a part with the part it hangs from: two quarter turns make a half turn", () => {
    const rig = toy({
      body: { turn: [0, 0, 0.5, 90, 1, 0] },
      "arm-l": { turn: [0, 0, 0.5, 90, 1, 0] },
    });
    const arm = partOf(poseAt(rig, "idle", 0.5), "arm-l");
    expectMatrix(arm, [-1, 0, 0, -1, 130, 70]);
    // The arm's own turn puts (60, 20) under its pivot, at (50, 30). That is
    // 20 above the body's pivot, and the body's turn puts it 20 to the right.
    const [x, y] = moved(arm, 60, 20);
    expect(x).toBeCloseTo(70, 6);
    expect(y).toBeCloseTo(50, 6);
  });

  it("does not move a parent with its child", () => {
    const pose = poseAt(toy({ "arm-l": { dy: [0, 0, 0.5, 10, 1, 0] } }), "idle", 0.5);
    expectMatrix(partOf(pose, "body"), AT_REST);
    expectMatrix(partOf(pose, "arm-l"), [1, 0, 0, 1, 0, 10]);
  });

  it("turns a part clockwise about its pivot: the pivot stays, and what is beside it goes round", () => {
    const pose = poseAt(toy({ "arm-l": { turn: [0, 0, 0.5, 90, 1, 0] } }), "idle", 0.5);
    const arm = partOf(pose, "arm-l");
    const [px, py] = moved(arm, 50, 20);
    expect(px).toBeCloseTo(50, 6);
    expect(py).toBeCloseTo(20, 6);
    // A point to the right of the pivot ends up below it: the screen's y runs down.
    const [x, y] = moved(arm, 60, 20);
    expect(x).toBeCloseTo(50, 6);
    expect(y).toBeCloseTo(30, 6);
  });

  it("stretches a part about its pivot", () => {
    const rig = toy({ body: { sx: [0, 1, 0.5, 2, 1, 1], sy: [0, 1, 0.5, 0.5, 1, 1] } });
    const body = partOf(poseAt(rig, "idle", 0.5), "body");
    expect(moved(body, 50, 50)).toEqual([50, 50]);
    expect(moved(body, 60, 60)).toEqual([70, 55]);
  });

  it("stretches, then turns, then shifts, and the parent's movement comes after the part's own", () => {
    const rig = toy(
      {},
      {
        body: { dx: [0, 0, 0.5, 30, 1, 0] },
        "arm-l": { turn: [0, 0, 0.5, 90, 1, 0], sx: [0, 1, 0.5, 2, 1, 1] },
      },
    );
    const arm = partOf(poseAt(rig, "walk", 0.5), "arm-l");
    // (60, 20) is 10 right of the pivot: stretched to 20 right, turned to 20
    // below, and carried 30 to the right by the body.
    const [x, y] = moved(arm, 60, 20);
    expect(x).toBeCloseTo(80, 6);
    expect(y).toBeCloseTo(40, 6);
    // (50, 30) is 10 below the pivot, and the stretch is across only: turned
    // to 10 left of the pivot, and carried 30 to the right.
    const [u, v] = moved(arm, 50, 30);
    expect(u).toBeCloseTo(70, 6);
    expect(v).toBeCloseTo(20, 6);
  });

  it("eases between two keys: half-way there at half the time, and slower near each key", () => {
    const rig = toy({ body: { dx: [0, 0, 0.5, 30, 1, 0] } });
    expect(partOf(poseAt(rig, "idle", 0.25), "body")[4]).toBeCloseTo(15, 6);
    // An eighth of the way through the clip is a quarter of the way to the
    // key. Going straight there it would be at 7.5.
    expect(partOf(poseAt(rig, "idle", 0.125), "body")[4]).toBeCloseTo(4.3934, 3);
    expect(partOf(poseAt(rig, "idle", 0.375), "body")[4]).toBeCloseTo(25.6066, 3);
  });

  it("holds the first key's value before it, and the last one's after it", () => {
    const rig = toy({ body: { dx: [0.25, 5, 0.75, 9] } });
    expect(partOf(poseAt(rig, "idle", 0), "body")[4]).toBe(5);
    expect(partOf(poseAt(rig, "idle", 0.25), "body")[4]).toBe(5);
    expect(partOf(poseAt(rig, "idle", 0.75), "body")[4]).toBeCloseTo(9, 6);
    expect(partOf(poseAt(rig, "idle", 1), "body")[4]).toBe(9);
  });

  it("stays inside the clip: below 0 is the start, above 1 is the end, and not a number is the start", () => {
    const rig = toy({ body: { dx: [0, 5, 1, 9] } });
    expect(partOf(poseAt(rig, "idle", -3), "body")[4]).toBe(5);
    expect(partOf(poseAt(rig, "idle", 3), "body")[4]).toBeCloseTo(9, 6);
    expect(partOf(poseAt(rig, "idle", Number.NaN), "body")[4]).toBe(5);
  });

  it("plays the clip it is asked for", () => {
    const rig = toy(
      { body: { dx: [0, 0, 0.5, 30, 1, 0] } },
      { body: { dy: [0, 0, 0.5, 7, 1, 0] } },
    );
    expectMatrix(partOf(poseAt(rig, "idle", 0.5), "body"), [1, 0, 0, 1, 30, 0]);
    expectMatrix(partOf(poseAt(rig, "walk", 0.5), "body"), [1, 0, 0, 1, 0, 7]);
  });

  describe("in the air", () => {
    const rig = toy(
      { body: { dx: [0, 0, 0.5, 30, 1, 0] } },
      {},
      { body: { sy: [0, 2, 1, 0.5] }, "arm-l": { turn: [0, 90, 0.5, 0, 1, -90] } },
    );

    it("is held as the rig says for the air, and not as any clip says", () => {
      // The body is twice as tall about its pivot at (50, 50), and the arm, a
      // quarter turn round, is carried by that.
      expectMatrix(partOf(poseInAir(rig, 0), "body"), [1, 0, 0, 2, 0, -50]);
      const [x, y] = moved(partOf(poseInAir(rig, 0), "arm-l"), 60, 20);
      expect(x).toBeCloseTo(50, 6);
      expect(y).toBeCloseTo(10, 6);
      // Half-way through, the clip would have shifted the body by 30.
      expect(partOf(poseInAir(rig, 0.5), "body")[4]).toBe(0);
    });

    it("goes from the way up to the way down, and is eased between its keys", () => {
      // At the top the arm is not turned at all.
      const top = partOf(poseInAir(rig, 0.5), "arm-l");
      expect(top[0]).toBeCloseTo(1, 6);
      expect(top[1]).toBeCloseTo(0, 6);
      // On the way down it is a quarter turn the other way, in a body half as tall.
      const down = partOf(poseInAir(rig, 1), "arm-l");
      expect(down[1]).toBeCloseTo(-0.5, 6);
      expect(down[2]).toBeCloseTo(1, 6);
      expect(partOf(poseInAir(rig, 0.5), "body")[3]).toBeCloseTo(1.25, 6);
    });

    it("stays between its ends: below 0 is the way up, above 1 is the way down, and not a number is the way up", () => {
      expect(partOf(poseInAir(rig, -3), "body")[3]).toBe(2);
      expect(partOf(poseInAir(rig, 3), "body")[3]).toBeCloseTo(0.5, 6);
      expect(partOf(poseInAir(rig, Number.NaN), "body")[3]).toBe(2);
    });
  });
});

describe("transformOf", () => {
  it("writes the six numbers in the order SVG's matrix() takes them", () => {
    expect(transformOf([1, 0, 0, 1, 0, 10])).toBe("matrix(1 0 0 1 0 10)");
  });

  it("rounds to four decimal places", () => {
    expect(transformOf([0.123456, -0.5, 0.00004, 1, 12.34567, -0])).toBe(
      "matrix(0.1235 -0.5 0 1 12.3457 0)",
    );
  });

  it("writes the text of numbers and nothing else, whatever it is handed", () => {
    const hostile = ['"><script>', "10", null, {}, 5, 6] as unknown as Matrix;
    expect(transformOf(hostile)).toMatch(/^matrix\([A-Za-z0-9 .+-]+\)$/);
  });
});
