import { describe, expect, it } from "vitest";

import { RIGS, SKIN_SPEC, parseSkin, toRenderable } from "@mba/sprite";
import type { LineSkin, RigSlot, Stroke } from "@mba/sprite";

import {
  PEN_PALETTE,
  WIDTHS,
  canRedo,
  canUndo,
  clearPart,
  currentStrokes,
  draw,
  drawn,
  eraseAt,
  fromSkin,
  fullness,
  isBlank,
  lineTo,
  newPen,
  pickColour,
  pickTool,
  pickWidth,
  redo,
  rename,
  selectPart,
  shortcutOf,
  thinned,
  toSkin,
  touches,
  undo,
  whyNotSaved,
} from "./model.js";
import type { PenState } from "./model.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SIZE = RIGS.humanoid.canvasSize;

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

/** A line as the pen would have drawn it: through each of these places, in order. */
function trace(...places: (readonly [x: number, y: number])[]): readonly number[] {
  return places.reduce<readonly number[]>((line, [x, y]) => lineTo(line, x, y, SIZE), []);
}

/** A line of `count` points that goes up and down too far for any of them to be left out. */
function zigzag(count: number, y = 500): readonly number[] {
  const line: number[] = [];
  for (let i = 0; i < count; i++) line.push(i, i % 2 === 0 ? y : y + 40);
  return line;
}

function strokesOn(state: PenState, slot: RigSlot): readonly Stroke[] {
  return state.parts.find((part) => part.slot === slot)?.strokes ?? [];
}

/** The skin as the server would see it and answer it: through JSON, then through `parseSkin`. */
function accepted(state: PenState): LineSkin {
  const result = parseSkin(JSON.parse(JSON.stringify(toSkin(state))));
  if (!result.ok) throw new Error(`the validator rejected it: ${JSON.stringify(result.error)}`);
  if (result.value.formatVersion !== 2) throw new Error("a line skin went in");
  return result.value;
}

/** How far a point is from the nearest stretch of a line. */
function distanceTo(line: readonly number[], x: number, y: number): number {
  let nearest = Infinity;
  for (let i = 0; i + 3 < line.length; i += 2) {
    const [ax = 0, ay = 0, bx = 0, by = 0] = line.slice(i, i + 4);
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const along = length2 === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / length2;
    const t = Math.min(1, Math.max(0, along));
    nearest = Math.min(nearest, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return nearest;
}

const ACROSS = trace([100, 500], [300, 520], [500, 500]);
const TRIANGLE = trace([100, 100], [300, 100], [200, 300]);

// ---------------------------------------------------------------------------

describe("a new drawing", () => {
  it.each(["humanoid", "creature"] as const)("has every part of the %s rig, empty", (rig) => {
    const state = newPen(rig);
    expect(state.parts).toEqual(RIGS[rig].parts.map(({ slot }) => ({ slot, strokes: [] })));
    expect(isBlank(state)).toBe(true);
    expect(state.parts.some((part) => part.slot === state.slot)).toBe(true);
  });

  it("starts with the pen, in the first colour, with nothing to take back", () => {
    const state = newPen();
    expect(state.tool).toBe("pen");
    expect(state.colour).toBe(1);
    expect(WIDTHS).toContain(state.width);
    expect(canUndo(state)).toBe(false);
    expect(canRedo(state)).toBe(false);
  });

  it("comes with colours the validator takes", () => {
    expect(accepted(rename(newPen(), "empty")).palette).toEqual(PEN_PALETTE);
  });
});

describe("lineTo", () => {
  it("begins a line, and carries it on", () => {
    expect(trace([10, 20])).toEqual([10, 20]);
    expect(trace([10, 20], [30, 40])).toEqual([10, 20, 30, 40]);
  });

  it("keeps whole numbers, wherever between them the pen was", () => {
    expect(trace([10.4, 19.6], [10.5, 20.5])).toEqual([10, 20, 11, 21]);
  });

  it("adds nothing for a move that stays on the same point, and hands the same line back", () => {
    const line = trace([10, 20]);
    expect(lineTo(line, 10.3, 19.8, SIZE)).toBe(line);
  });

  it("comes back to a point it has been on before", () => {
    expect(trace([10, 20], [30, 40], [10, 20])).toEqual([10, 20, 30, 40, 10, 20]);
  });

  it("keeps a pen that was dragged off the canvas on its edge", () => {
    expect(trace([-50, 2000], [SIZE + 0.4, -0.4])).toEqual([0, SIZE, SIZE, 0]);
  });

  it.each([NaN, Infinity, -Infinity])("ignores a place that is not one (%s)", (nowhere) => {
    const line = trace([10, 20]);
    expect(lineTo(line, nowhere, 5, SIZE)).toBe(line);
    expect(lineTo(line, 5, nowhere, SIZE)).toBe(line);
  });
});

describe("thinned", () => {
  it("leaves a straight line its two ends", () => {
    const line = trace([0, 0], [10, 10], [20, 20], [30, 30], [40, 40]);
    expect(thinned(line, 1)).toEqual([0, 0, 40, 40]);
  });

  it("keeps a corner", () => {
    const line = trace([0, 0], [50, 0], [100, 0], [100, 50], [100, 100]);
    expect(thinned(line, 1)).toEqual([0, 0, 100, 0, 100, 100]);
  });

  it("drops a point that is within the tolerance, and keeps one that is not", () => {
    expect(thinned(trace([0, 0], [50, 1], [100, 0]), 1)).toEqual([0, 0, 100, 0]);
    expect(thinned(trace([0, 0], [50, 2], [100, 0]), 1)).toEqual([0, 0, 50, 2, 100, 0]);
  });

  it("keeps a line that comes back to where it began", () => {
    // The ends are the same point, so "the line through them" has no
    // direction: what counts is how far each point is from that point.
    const loop = trace([0, 0], [100, 0], [100, 100], [0, 0]);
    expect(thinned(loop, 1)).toEqual(loop);
  });

  it.each([[[]], [[5, 5]], [[5, 5, 9, 9]]])("has nothing to take out of %j", (line) => {
    expect(thinned(line, 1)).toEqual(line);
  });

  it("never moves the line further than the tolerance, and never loses its ends", () => {
    const rand = mulberry32(15);
    for (let round = 0; round < 200; round++) {
      // A wandering line: each point a short, random way from the one before.
      let line: readonly number[] = [];
      let x = rand() * SIZE;
      let y = rand() * SIZE;
      const count = 2 + Math.floor(rand() * 120);
      for (let i = 0; i < count; i++) {
        line = lineTo(line, x, y, SIZE);
        x += (rand() - 0.5) * 30;
        y += (rand() - 0.5) * 30;
      }
      const tolerance = 0.5 + rand() * 4;
      const kept = thinned(line, tolerance);

      expect(kept.length).toBeLessThanOrEqual(line.length);
      expect(kept.slice(0, 2)).toEqual(line.slice(0, 2));
      expect(kept.slice(-2)).toEqual(line.slice(-2));
      for (let i = 0; i < line.length; i += 2) {
        const away = distanceTo(kept, line[i] ?? 0, line[i + 1] ?? 0);
        expect(away).toBeLessThanOrEqual(tolerance + 1e-9);
      }
    }
  });
});

describe("drawing", () => {
  it("makes the line a stroke on the part being drawn on, in the colour and width in hand", () => {
    const state = draw(pickWidth(pickColour(selectPart(newPen(), "head"), 3), 32), ACROSS);
    expect(strokesOn(state, "head")).toEqual([
      { kind: "line", colour: 3, width: 32, points: [100, 500, 300, 520, 500, 500] },
    ]);
    for (const part of state.parts) {
      if (part.slot !== "head") expect(part.strokes).toEqual([]);
    }
    expect(isBlank(state)).toBe(false);
  });

  it("puts each stroke on top of the ones before", () => {
    const first = draw(newPen(), ACROSS);
    const second = draw(pickColour(first, 2), TRIANGLE);
    expect(currentStrokes(second).map((stroke) => stroke.colour)).toEqual([1, 2]);
  });

  it("stores the line thinned out", () => {
    const state = draw(newPen(), trace([0, 0], [10, 10], [20, 20], [30, 30]));
    expect(currentStrokes(state)[0]?.points).toEqual([0, 0, 30, 30]);
  });

  it("makes a dot of a pen that was put down and lifted", () => {
    const state = draw(newPen(), trace([40, 40]));
    expect(currentStrokes(state)).toEqual([
      { kind: "line", colour: 1, width: 16, points: [40, 40] },
    ]);
  });

  it("fills the inside of a line, with no width", () => {
    const state = draw(pickColour(pickTool(newPen(), "fill"), 2), TRIANGLE);
    expect(currentStrokes(state)).toEqual([
      { kind: "fill", colour: 2, points: [100, 100, 300, 100, 200, 300] },
    ]);
  });

  it.each([
    ["a single point", trace([40, 40])],
    ["two points", trace([40, 40], [80, 80])],
    ["a straight line, which is two points once it is thinned", trace([0, 0], [50, 50], [90, 90])],
  ])("fills nothing with %s, and changes nothing", (_label, line) => {
    const state = pickTool(newPen(), "fill");
    expect(draw(state, line)).toBe(state);
  });

  it("draws nothing with the eraser, or with no line at all", () => {
    const erasing = pickTool(newPen(), "eraser");
    expect(draw(erasing, ACROSS)).toBe(erasing);
    const state = newPen();
    expect(draw(state, [])).toBe(state);
  });

  it("only ever makes what the validator takes, whatever is drawn", () => {
    const rand = mulberry32(2);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(rand() * from.length)] as T;
    for (const rig of ["humanoid", "creature"] as const) {
      let state = rename(newPen(rig), "drawn at random");
      for (let n = 0; n < 60; n++) {
        state = selectPart(state, pick(RIGS[rig].parts).slot);
        state = pickWidth(state, pick(WIDTHS));
        state = pickTool(state, pick(["pen", "fill", "eraser"] as const));
        state = pickColour(state, 1 + Math.floor(rand() * PEN_PALETTE.length));
        // Places on the canvas, off it on every side, and between whole numbers.
        let line: readonly number[] = [];
        const count = Math.floor(rand() * 40);
        for (let i = 0; i < count; i++) {
          line = lineTo(line, (rand() * 1.4 - 0.2) * SIZE, (rand() * 1.4 - 0.2) * SIZE, SIZE);
        }
        state = draw(state, line);
        if (rand() < 0.1) state = eraseAt(state, rand() * SIZE, rand() * SIZE, 20);
        if (rand() < 0.1) state = undo(state);
      }
      expect(isBlank(state)).toBe(false);
      // Accepted, and stored as it was sent: there was nothing to put right.
      expect(accepted(state)).toEqual(toSkin(state));
    }
  });
});

describe("the eraser", () => {
  const line: Stroke = { kind: "line", colour: 1, width: 16, points: [100, 100, 300, 100] };
  const dot: Stroke = { kind: "line", colour: 1, width: 64, points: [500, 500] };
  const fill: Stroke = { kind: "fill", colour: 2, points: [100, 100, 300, 100, 200, 300] };

  it("touches a line anywhere on its width, and as far out as it reaches", () => {
    expect(touches(line, 200, 100, 0)).toBe(true);
    expect(touches(line, 200, 108, 0)).toBe(true);
    expect(touches(line, 200, 109, 0)).toBe(false);
    expect(touches(line, 200, 118, 10)).toBe(true);
    expect(touches(line, 200, 119, 10)).toBe(false);
  });

  it("does not touch a line past its ends", () => {
    expect(touches(line, 309, 100, 0)).toBe(false);
    expect(touches(line, 91, 100, 0)).toBe(false);
  });

  it("touches a dot on its roundness", () => {
    expect(touches(dot, 532, 500, 0)).toBe(true);
    expect(touches(dot, 533, 500, 0)).toBe(false);
  });

  it("touches a fill anywhere inside it, and on the edge that closes it", () => {
    expect(touches(fill, 200, 150, 0)).toBe(true);
    // The edge from the last point back to the first is not between two
    // points of the list.
    expect(touches(fill, 150, 200, 0)).toBe(true);
    // Outside, 49 units from that edge.
    expect(touches(fill, 120, 250, 40)).toBe(false);
    expect(touches(fill, 120, 250, 50)).toBe(true);
  });

  it("takes away every stroke it touches, whole, and leaves the rest", () => {
    let state = draw(newPen(), ACROSS);
    state = draw(state, trace([100, 800], [500, 800]));
    state = draw(state, trace([300, 400], [300, 900]));

    const erased = eraseAt(state, 300, 800, 5);
    expect(currentStrokes(erased).map((stroke) => stroke.points)).toEqual([
      [100, 500, 300, 520, 500, 500],
    ]);
  });

  it("only erases on the part being drawn on", () => {
    const body = draw(newPen(), ACROSS);
    const head = selectPart(body, "head");
    expect(eraseAt(head, 300, 520, 5)).toBe(head);
    expect(strokesOn(head, "body")).toHaveLength(1);
  });

  it("changes nothing where there is nothing to erase, and leaves nothing to take back", () => {
    const state = draw(newPen(), ACROSS);
    expect(eraseAt(state, 900, 900, 5)).toBe(state);
  });

  it("can be taken back", () => {
    const state = draw(newPen(), ACROSS);
    const erased = eraseAt(state, 300, 520, 5);
    expect(isBlank(erased)).toBe(true);
    expect(undo(erased).parts).toEqual(state.parts);
  });
});

describe("clearing a part", () => {
  it("takes every stroke off the part being drawn on, and no other", () => {
    let state = draw(newPen(), ACROSS);
    state = draw(selectPart(state, "head"), TRIANGLE);
    state = draw(state, ACROSS);

    const cleared = clearPart(state);
    expect(strokesOn(cleared, "head")).toEqual([]);
    expect(strokesOn(cleared, "body")).toHaveLength(1);
    expect(undo(cleared).parts).toEqual(state.parts);
  });

  it("changes nothing on a part with nothing on it", () => {
    const state = newPen();
    expect(clearPart(state)).toBe(state);
  });
});

describe("taking back and putting back", () => {
  it("takes back one change at a time, the latest first", () => {
    const one = draw(newPen(), ACROSS);
    const two = draw(one, TRIANGLE);

    expect(undo(two).parts).toEqual(one.parts);
    expect(isBlank(undo(undo(two)))).toBe(true);
    expect(canUndo(undo(undo(two)))).toBe(false);
  });

  it("puts back what was taken back, in the order it was drawn", () => {
    const one = draw(newPen(), ACROSS);
    const two = draw(one, TRIANGLE);
    const back = undo(undo(two));

    expect(redo(back).parts).toEqual(one.parts);
    expect(redo(redo(back)).parts).toEqual(two.parts);
    expect(canRedo(redo(redo(back)))).toBe(false);
  });

  it("takes back what was put back", () => {
    const one = draw(newPen(), ACROSS);
    const two = draw(one, TRIANGLE);
    const again = redo(undo(two));
    expect(again.parts).toEqual(two.parts);
    expect(undo(again).parts).toEqual(one.parts);
  });

  it("has nothing to put back once something else is drawn", () => {
    const back = undo(draw(newPen(), ACROSS));
    expect(canRedo(back)).toBe(true);
    const drawnOver = draw(back, TRIANGLE);
    expect(canRedo(drawnOver)).toBe(false);
    expect(redo(drawnOver)).toBe(drawnOver);
  });

  it("changes nothing when there is nothing to take back or put back", () => {
    const state = newPen();
    expect(undo(state)).toBe(state);
    expect(redo(state)).toBe(state);
  });

  it("takes back a change to another part than the one now being drawn on", () => {
    const state = selectPart(draw(newPen(), ACROSS), "head");
    const back = undo(state);
    expect(isBlank(back)).toBe(true);
    expect(back.slot).toBe("head");
  });

  it("leaves the tool, the colour, the width and the name as they are", () => {
    let state = draw(newPen(), ACROSS);
    state = rename(pickWidth(pickColour(pickTool(state, "fill"), 4), 64), "named");
    const back = undo(state);
    expect(back).toMatchObject({ tool: "pen", colour: 4, width: 64, name: "named" });
    expect(isBlank(back)).toBe(true);
  });

  it("remembers the last hundred changes, and no more", () => {
    let state = newPen();
    for (let n = 0; n < 150; n++) state = draw(state, trace([n, 0], [n, 100]));
    let steps = 0;
    for (; canUndo(state); steps++) state = undo(state);
    expect(steps).toBe(100);
    expect(currentStrokes(state)).toHaveLength(50);
  });
});

describe("choosing what to draw with", () => {
  it("does not count as a change to the drawing", () => {
    let state = newPen();
    state = rename(pickWidth(pickColour(pickTool(selectPart(state, "head"), "fill"), 2), 8), "x");
    expect(canUndo(state)).toBe(false);
  });

  it("keeps what there is to put back", () => {
    const back = undo(draw(newPen(), ACROSS));
    expect(canRedo(pickColour(selectPart(back, "head"), 2))).toBe(true);
  });

  it.each([0, PEN_PALETTE.length + 1, 1.5, NaN])("has no colour %s", (colour) => {
    const state = newPen();
    expect(pickColour(state, colour)).toBe(state);
  });

  it("puts the eraser down when a colour is picked, and keeps the fill", () => {
    expect(pickColour(pickTool(newPen(), "eraser"), 2).tool).toBe("pen");
    expect(pickColour(pickTool(newPen(), "fill"), 2).tool).toBe("fill");
  });

  it("takes the pen up when a width is picked", () => {
    expect(pickWidth(pickTool(newPen(), "eraser"), 64)).toMatchObject({ tool: "pen", width: 64 });
    expect(pickWidth(pickTool(newPen(), "fill"), 8)).toMatchObject({ tool: "pen", width: 8 });
  });

  it("has only the widths there are", () => {
    const state = newPen();
    expect(pickWidth(state, 20)).toBe(state);
  });

  it("does not select a part the rig does not have", () => {
    const state = newPen("creature");
    expect(selectPart(state, "head")).toBe(state);
    expect(selectPart(state, "face").slot).toBe("face");
  });

  it("cuts a name off at the longest a skin may have", () => {
    const long = "あ".repeat(SKIN_SPEC.maxNameLength + 10);
    expect(rename(newPen(), long).name).toBe("あ".repeat(SKIN_SPEC.maxNameLength));
  });
});

describe("saving and opening", () => {
  it("writes the name without the spaces around it", () => {
    expect(toSkin(rename(newPen(), "  spaced  ")).name).toBe("spaced");
  });

  it("opens a saved skin as the drawing it was, with nothing to take back", () => {
    let state = rename(draw(newPen("creature"), ACROSS), "saved");
    state = draw(pickTool(selectPart(state, "face"), "fill"), TRIANGLE);

    const opened = fromSkin(accepted(state));
    expect(toSkin(opened)).toEqual(toSkin(state));
    expect(opened.slot).toBe("body");
    expect(opened.tool).toBe("pen");
    expect(canUndo(opened)).toBe(false);
    expect(canRedo(opened)).toBe(false);
  });

  it("opens a skin with the palette it was saved with, not the editor's", () => {
    // The strokes say which colour by its number in that palette.
    const palette = [{ id: "ink", hex: "#101010" }];
    const saved = accepted({ ...draw(newPen(), ACROSS), name: "other", palette });
    expect(fromSkin(saved).palette).toEqual(palette);
  });

  it("shows the drawing as the server will hand it back", () => {
    const state = rename(draw(newPen(), ACROSS), "shown");
    expect(drawn(state)).toEqual(toRenderable(accepted(state)));
  });

  it("measures how full the drawing is in bytes, as the server does", () => {
    const state = draw(newPen(), ACROSS);
    const bytes = (name: string) => Math.round(fullness(rename(state, name)) * SKIN_SPEC.maxBytes);
    // One character each, three bytes against one.
    expect(bytes("あ") - bytes("a")).toBe(2);
    expect(fullness(draw(state, zigzag(100)))).toBeGreaterThan(fullness(state));
  });

  it("says why a drawing cannot be saved, and stops saying it once it can", () => {
    const blank = rename(newPen(), "named");
    expect(whyNotSaved(blank)).toBe("nothing_drawn");
    expect(whyNotSaved(draw(newPen(), ACROSS))).toBe("no_name");
    expect(whyNotSaved(rename(draw(newPen(), ACROSS), "   "))).toBe("no_name");
    expect(whyNotSaved(draw(blank, ACROSS))).toBeNull();
    // Something is drawn, whichever part is being looked at.
    expect(whyNotSaved(selectPart(draw(blank, ACROSS), "head"))).toBeNull();
  });

  it("calls a drawing too large exactly when the server would", () => {
    let state = rename(newPen(), "large");
    // Each of these is about eight thousand bytes of points.
    for (let n = 0; fullness(state) <= 1; n++) {
      expect(whyNotSaved(state)).toBe(n === 0 ? "nothing_drawn" : null);
      if (n > 0) expect(accepted(state)).toEqual(toSkin(state));
      state = draw(state, zigzag(SIZE, n * 10));
    }
    expect(whyNotSaved(state)).toBe("too_large");
    const refused = parseSkin(toSkin(state));
    expect(refused.ok ? null : refused.error.kind).toBe("too_large");
    // One stroke fewer fits again.
    expect(whyNotSaved(undo(state))).toBeNull();
  });

  it("can save a drawing that is exactly as large as a skin may be", () => {
    const room = (s: PenState) => SKIN_SPEC.maxBytes - Math.round(fullness(s) * SKIN_SPEC.maxBytes);
    let state = draw(rename(newPen(), "x"), ACROSS);
    // Whole lines while they fit, then one as long as still fits, found by halving…
    for (let n = 0; room(draw(state, zigzag(SIZE, n * 10))) >= 0; n++) {
      state = draw(state, zigzag(SIZE, n * 10));
    }
    let most = 0;
    for (let step = SIZE / 2; step >= 1; step /= 2) {
      if (room(draw(state, zigzag(most + step, 900))) >= 0) most += step;
    }
    if (most > 0) state = draw(state, zigzag(most, 900));
    // …and the name for the last few bytes.
    state = rename(state, "x".repeat(1 + room(state)));

    expect(fullness(state)).toBe(1);
    expect(whyNotSaved(state)).toBeNull();
    expect(accepted(state)).toEqual(toSkin(state));
  });
});

describe("shortcutOf", () => {
  const press = (key: string, held: { ctrl?: boolean; meta?: boolean; shift?: boolean } = {}) => ({
    key,
    ctrlKey: held.ctrl === true,
    metaKey: held.meta === true,
    shiftKey: held.shift === true,
  });

  it("takes back on Ctrl+Z, and on the command key", () => {
    expect(shortcutOf(press("z", { ctrl: true }))).toBe("undo");
    expect(shortcutOf(press("z", { meta: true }))).toBe("undo");
  });

  it("puts back on Ctrl+Y and on Ctrl+Shift+Z", () => {
    expect(shortcutOf(press("y", { ctrl: true }))).toBe("redo");
    // With shift held the key arrives as a capital.
    expect(shortcutOf(press("Z", { ctrl: true, shift: true }))).toBe("redo");
    expect(shortcutOf(press("Z", { meta: true, shift: true }))).toBe("redo");
  });

  it("leaves every other key alone", () => {
    expect(shortcutOf(press("z"))).toBeNull();
    expect(shortcutOf(press("y"))).toBeNull();
    expect(shortcutOf(press("a", { ctrl: true }))).toBeNull();
  });
});
