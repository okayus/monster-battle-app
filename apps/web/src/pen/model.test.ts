import { describe, expect, it } from "vitest";

import { FIRST_PERSON_ID } from "@mba/core";
import {
  LINE_SPEC,
  PART_SLOTS,
  RIGS,
  SKIN_SPEC,
  brushOutline,
  parseSkin,
  toRenderable,
} from "@mba/sprite";
import type { LineSkin, RigSlot, Stroke } from "@mba/sprite";

import {
  PEN_PALETTE,
  WIDTHS,
  canRedo,
  canUndo,
  clearPart,
  currentStrokes,
  dotsTo,
  draftKey,
  draw,
  drawBrush,
  drawn,
  eraseAt,
  fromDraft,
  fromSkin,
  fullness,
  goOver,
  isBlank,
  lineTo,
  newPen,
  outlinesInPieces,
  pickColour,
  pickTool,
  pickWidth,
  redo,
  rename,
  saysHowHard,
  selectPart,
  shortcutOf,
  thinned,
  thinnedBrush,
  toDraft,
  toSkin,
  toolInHand,
  touches,
  trailFor,
  trailTo,
  undo,
  whyNotSaved,
  widthUnder,
} from "./model.js";
import type { PenState, Trail } from "./model.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SIZE = RIGS.humanoid.canvasSize;
/** How wide a dot is, in canvas units, and the number of the last one in a row. */
const DOT = SIZE / LINE_SPEC.dotsPerSide;
const LAST = LINE_SPEC.dotsPerSide - 1;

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

/** The middle of a dot, in canvas units: where a pen put down on that column or row would be. */
function on(cell: number): number {
  return cell * DOT + DOT / 2;
}

/** The dots a pen would have gone over: through each of these places, in order. */
function dotted(...places: (readonly [x: number, y: number])[]): readonly number[] {
  return places.reduce<readonly number[]>((cells, [x, y]) => dotsTo(cells, x, y, SIZE), []);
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

/**
 * How far a point of a brush is from the nearest stretch of another: how far
 * its place is from the nearest place on the stretch, and how far its half
 * width is from the half width there, added.
 */
function awayFrom(
  brush: { points: readonly number[]; widths: readonly number[] },
  x: number,
  y: number,
  half: number,
): number {
  let nearest = Infinity;
  for (let i = 0; i + 1 < brush.widths.length; i++) {
    const [ax = 0, ay = 0, bx = 0, by = 0] = brush.points.slice(2 * i, 2 * i + 4);
    const [aw = 0, bw = 0] = brush.widths.slice(i, i + 2);
    const dx = bx - ax;
    const dy = by - ay;
    const length2 = dx * dx + dy * dy;
    const along = length2 === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / length2;
    const t = Math.min(1, Math.max(0, along));
    const aside = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
    nearest = Math.min(nearest, aside + Math.abs(half - (aw + t * (bw - aw)) / 2));
  }
  return nearest;
}

/**
 * How far a point is outside a brush, by trying the circles along it one
 * after another: 400 to a stretch. Less than nought inside.
 */
function outsideOf(
  brush: { points: readonly number[]; widths: readonly number[] },
  x: number,
  y: number,
): number {
  let nearest = Infinity;
  for (let i = 0; i + 1 < brush.widths.length; i++) {
    const [ax = 0, ay = 0, bx = 0, by = 0] = brush.points.slice(2 * i, 2 * i + 4);
    const [aw = 0, bw = 0] = brush.widths.slice(i, i + 2);
    for (let step = 0; step <= 400; step++) {
      const t = step / 400;
      const away = Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay)));
      nearest = Math.min(nearest, away - (aw + t * (bw - aw)) / 2);
    }
  }
  return nearest;
}

/** A brush trail with nothing in it yet. */
const NO_BRUSH: Trail = { kind: "brush", points: [], widths: [] };

const ACROSS = trace([100, 500], [300, 520], [500, 500]);
const TRIANGLE = trace([100, 100], [300, 100], [200, 300]);

/** A line of `count` points that wanders, a few units at a time, with a width that wanders as well. */
function wandering(count: number, seed: number): { points: number[]; widths: number[] } {
  const rand = mulberry32(seed);
  let trail: Trail = NO_BRUSH;
  let x = 500;
  let y = 500;
  let pressure = 0.5;
  while (trail.kind === "brush" && trail.widths.length < count) {
    trail = trailTo(trail, x, y, SIZE, pressure, 64);
    x = Math.min(900, Math.max(100, x + (rand() - 0.5) * 12));
    y = Math.min(900, Math.max(100, y + (rand() - 0.5) * 12));
    pressure = Math.min(1, Math.max(0, pressure + (rand() - 0.5) * 0.2));
  }
  if (trail.kind !== "brush") throw new Error("a brush went in");
  return { points: [...trail.points], widths: [...trail.widths] };
}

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
    expect(toolInHand(state)).toBe("pen");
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

describe("dotsTo", () => {
  it("begins on the dot the pen is on", () => {
    expect(dotted([on(4), on(9)])).toEqual([4, 9]);
    // A dot takes in its top and left edges, and not its bottom and right ones.
    expect(dotsTo([], 0, 0, SIZE)).toEqual([0, 0]);
    expect(dotsTo([], DOT - 0.1, DOT, SIZE)).toEqual([0, 1]);
    expect(dotsTo([], SIZE - DOT, SIZE - 0.1, SIZE)).toEqual([LAST, LAST]);
  });

  it("takes every dot on the way to where the pen went next", () => {
    expect(dotted([on(2), on(5)], [on(6), on(5)])).toEqual([2, 5, 3, 5, 4, 5, 5, 5, 6, 5]);
    expect(dotted([on(2), on(5)], [on(2), on(2)])).toEqual([2, 5, 2, 4, 2, 3, 2, 2]);
    expect(dotted([on(0), on(0)], [on(3), on(3)])).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    // Twice as far across as down: a step down for every other step across.
    expect(dotted([on(0), on(0)], [on(4), on(2)])).toEqual([0, 0, 1, 0, 2, 1, 3, 1, 4, 2]);
  });

  it("adds nothing for a move that stays on the same dot, and hands the same list back", () => {
    const cells = dotted([on(2), on(5)]);
    expect(dotsTo(cells, on(2) + DOT / 2 - 1, on(5) - DOT / 2, SIZE)).toBe(cells);
  });

  it("comes back over a dot it has been on before", () => {
    expect(dotted([on(1), on(1)], [on(2), on(1)], [on(1), on(1)])).toEqual([1, 1, 2, 1, 1, 1]);
  });

  it("keeps a pen that was dragged off the canvas on the dots along its edge", () => {
    expect(dotted([-50, 2000])).toEqual([0, LAST]);
    expect(dotted([2000, -50])).toEqual([LAST, 0]);
    expect(dotted([SIZE, SIZE])).toEqual([LAST, LAST]);
    expect(dotted([on(LAST - 1), on(0)], [SIZE + 500, on(0)])).toEqual([LAST - 1, 0, LAST, 0]);
  });

  it.each([NaN, Infinity, -Infinity])("ignores a place that is not one (%s)", (nowhere) => {
    const cells = dotted([on(2), on(5)]);
    expect(dotsTo(cells, nowhere, 5, SIZE)).toBe(cells);
    expect(dotsTo(cells, 5, nowhere, SIZE)).toBe(cells);
  });

  it("goes from any dot to any other a neighbour at a time, by no more dots than it is far", () => {
    const rand = mulberry32(32);
    const anywhere = () => Math.floor(rand() * LINE_SPEC.dotsPerSide);
    for (let round = 0; round < 500; round++) {
      const [fromX, fromY, toX, toY] = [anywhere(), anywhere(), anywhere(), anywhere()];
      const cells = dotted([on(fromX), on(fromY)], [on(toX), on(toY)]);

      expect(cells.slice(0, 2)).toEqual([fromX, fromY]);
      expect(cells.slice(-2)).toEqual([toX, toY]);
      expect(cells.length / 2).toBe(Math.max(Math.abs(toX - fromX), Math.abs(toY - fromY)) + 1);
      for (let i = 2; i < cells.length; i += 2) {
        const across = Math.abs((cells[i] ?? 0) - (cells[i - 2] ?? 0));
        const down = Math.abs((cells[i + 1] ?? 0) - (cells[i - 1] ?? 0));
        expect(Math.max(across, down)).toBe(1);
      }
    }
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
    expect(currentStrokes(state)).toEqual([
      { kind: "line", colour: 1, width: 16, points: [0, 0, 30, 30] },
    ]);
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

  it("draws nothing with the eraser or the dot pen, or with no line at all", () => {
    const erasing = pickTool(newPen(), "eraser");
    expect(draw(erasing, ACROSS)).toBe(erasing);
    // The points of a line are not dots: a line is not painted as if they were.
    const dotting = pickTool(newPen(), "dots");
    expect(draw(dotting, ACROSS)).toBe(dotting);
    const state = newPen();
    expect(draw(state, [])).toBe(state);
  });

  it("only ever makes what the validator takes, whatever is drawn", () => {
    const rand = mulberry32(2);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(rand() * from.length)] as T;
    const made = new Set<string>();
    for (const rig of ["humanoid", "creature"] as const) {
      let state = rename(newPen(rig), "drawn at random");
      for (let n = 0; n < 60; n++) {
        state = selectPart(state, pick(RIGS[rig].parts).slot);
        state = pickWidth(state, pick(WIDTHS));
        state = pickColour(state, 1 + Math.floor(rand() * PEN_PALETTE.length));
        state = pickTool(state, pick(["pen", "fill", "dots", "eraser"] as const));
        // Places on the canvas, off it on every side, and between whole numbers.
        let trail = trailFor(toolInHand(state), true, rand() < 0.5);
        const count = Math.floor(rand() * 40);
        for (let i = 0; i < count && trail !== null; i++) {
          const x = (rand() * 1.4 - 0.2) * SIZE;
          const y = (rand() * 1.4 - 0.2) * SIZE;
          // Pressed harder and more lightly than a pen can be, as well.
          trail = trailTo(trail, x, y, SIZE, rand() * 1.4 - 0.2, state.width);
        }
        if (trail?.kind === "line") state = draw(state, trail.points);
        if (trail?.kind === "brush") state = drawBrush(state, trail.points, trail.widths);
        if (trail?.kind === "dots") state = goOver(state, trail.cells);
        if (rand() < 0.1) state = eraseAt(state, rand() * SIZE, rand() * SIZE, 20);
        if (rand() < 0.1) state = undo(state);
        // Accepted, and stored as it was sent: there was nothing to put right.
        // After every change: what the eraser takes away next was looked at too.
        expect(accepted(state)).toEqual(toSkin(state));
        for (const part of state.parts) {
          for (const stroke of part.strokes) made.add(stroke.kind);
        }
      }
      expect(isBlank(state)).toBe(false);
    }
    expect([...made].sort()).toEqual(["brush", "dots", "fill", "line"]);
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

  it("touches a brush on the width it has there: further out where it is wide", () => {
    // From 8 wide to 64 wide over 200 units. The edge leans away from the middle of the line.
    const brush: Stroke = {
      kind: "brush",
      colour: 1,
      points: [100, 100, 300, 100],
      widths: [8, 64],
    };
    expect(touches(brush, 120, 106, 0)).toBe(true);
    expect(touches(brush, 120, 107, 0)).toBe(false);
    expect(touches(brush, 200, 118, 0)).toBe(true);
    expect(touches(brush, 200, 119, 0)).toBe(false);
    expect(touches(brush, 280, 129, 0)).toBe(true);
    expect(touches(brush, 280, 130, 0)).toBe(false);
    // And as far out as the eraser reaches.
    expect(touches(brush, 200, 128, 10)).toBe(true);
    expect(touches(brush, 200, 129, 10)).toBe(false);
  });

  it("touches a brush on the roundness of its ends, each as wide as the line is there", () => {
    const brush: Stroke = {
      kind: "brush",
      colour: 1,
      points: [100, 100, 300, 100],
      widths: [8, 64],
    };
    expect(touches(brush, 96, 100, 0)).toBe(true);
    expect(touches(brush, 95, 100, 0)).toBe(false);
    expect(touches(brush, 332, 100, 0)).toBe(true);
    expect(touches(brush, 333, 100, 0)).toBe(false);
  });

  it("touches a brush beside its narrow end, where the wider line further on reaches back", () => {
    // Abreast of the first point, where the line is 8 wide, and 5 from its middle.
    const steep: Stroke = {
      kind: "brush",
      colour: 1,
      points: [100, 100, 140, 100],
      widths: [8, 64],
    };
    expect(touches(steep, 100, 105, 0)).toBe(true);
    expect(touches(steep, 100, 106, 0)).toBe(false);
    // Further out, the edge is 17.4 nearer than the point is: the eraser has to reach that far.
    expect(touches(steep, 100, 130, 17.7)).toBe(true);
    expect(touches(steep, 100, 130, 17.2)).toBe(false);
  });

  it("touches a brush that is so wide so soon that one end is inside the other, on the wide end alone", () => {
    // 20 apart, and the wide end is 28 further round than the narrow one.
    const blob: Stroke = {
      kind: "brush",
      colour: 1,
      points: [100, 100, 120, 100],
      widths: [8, 64],
    };
    expect(touches(blob, 100, 124, 0)).toBe(true);
    expect(touches(blob, 100, 125, 0)).toBe(false);
    expect(touches(blob, 88, 100, 0)).toBe(true);
    expect(touches(blob, 87, 100, 0)).toBe(false);
    // 28 apart, the two edges meet behind the narrow end, and no further out.
    const kiss: Stroke = {
      kind: "brush",
      colour: 1,
      points: [100, 100, 128, 100],
      widths: [8, 64],
    };
    expect(touches(kiss, 96, 100, 0)).toBe(true);
    expect(touches(kiss, 95, 100, 0)).toBe(false);
  });

  it("touches a brush of one point, or of two in one place, on the roundness of the widest", () => {
    const dab: Stroke = { kind: "brush", colour: 1, points: [500, 500], widths: [64] };
    expect(touches(dab, 532, 500, 0)).toBe(true);
    expect(touches(dab, 533, 500, 0)).toBe(false);
    for (const widths of [
      [8, 64],
      [64, 8],
    ]) {
      const twice: Stroke = { kind: "brush", colour: 1, points: [500, 500, 500, 500], widths };
      expect(touches(twice, 532, 500, 0)).toBe(true);
      expect(touches(twice, 533, 500, 0)).toBe(false);
    }
  });

  it("touches a brush exactly where one of the circles it is made of comes within reach", () => {
    const rand = mulberry32(18);
    let touched = 0;
    for (let round = 0; round < 300; round++) {
      const count = 2 + Math.floor(rand() * 4);
      const points = Array.from({ length: 2 * count }, () => 300 + Math.floor(rand() * 400));
      const widths = Array.from({ length: count }, () => 1 + Math.floor(rand() * 128));
      const brush: Stroke = { kind: "brush", colour: 1, points, widths };
      for (let n = 0; n < 40; n++) {
        const x = 200 + rand() * 600;
        const y = 200 + rand() * 600;
        const reach = rand() * 30;
        const outside = outsideOf(brush, x, y);
        // Too near the edge of the reach for 400 circles to a stretch to tell.
        if (Math.abs(outside - reach) < 0.5) continue;
        expect(touches(brush, x, y, reach)).toBe(outside < reach);
        if (outside < reach) touched++;
      }
    }
    // Both answers were asked for.
    expect(touched).toBeGreaterThan(1000);
    expect(touched).toBeLessThan(11000);
  });

  it("takes a brush away where it is touched on its width, and not where it is only near", () => {
    const state = drawBrush(newPen(), [100, 100, 300, 100], [8, 64]);
    // 25 from the middle of the line: inside it where it is wide, and outside where it is narrow.
    expect(eraseAt(state, 120, 125, 5)).toBe(state);
    expect(isBlank(eraseAt(state, 280, 125, 5))).toBe(true);
  });

  it("takes away every stroke it touches, whole, and leaves the rest", () => {
    let state = draw(newPen(), ACROSS);
    state = draw(state, trace([100, 800], [500, 800]));
    state = draw(state, trace([300, 400], [300, 900]));

    const erased = eraseAt(state, 300, 800, 5);
    expect(currentStrokes(erased)).toEqual([
      { kind: "line", colour: 1, width: 16, points: [100, 500, 300, 520, 500, 500] },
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

describe("painting in dots", () => {
  const dotting = pickTool(newPen(), "dots");

  it("paints the dots on the part being drawn on, in the colour in hand", () => {
    const state = goOver(pickColour(selectPart(dotting, "head"), 3), [4, 2, 5, 2]);
    expect(strokesOn(state, "head")).toEqual([{ kind: "dots", colour: 3, cells: [4, 2, 5, 2] }]);
    for (const part of state.parts) {
      if (part.slot !== "head") expect(part.strokes).toEqual([]);
    }
    expect(isBlank(state)).toBe(false);
  });

  it("stores each dot once, row by row, whichever way the pen went over them", () => {
    const state = goOver(dotting, [5, 9, 4, 9, 5, 9, LAST, 0, 0, 10]);
    expect(currentStrokes(state)).toEqual([
      { kind: "dots", colour: 1, cells: [LAST, 0, 4, 9, 5, 9, 0, 10] },
    ]);
  });

  it("adds to the dots already there in the same colour, as the one stroke", () => {
    const state = goOver(goOver(dotting, [1, 1]), [0, 1, 2, 1]);
    expect(currentStrokes(state)).toEqual([{ kind: "dots", colour: 1, cells: [0, 1, 1, 1, 2, 1] }]);
  });

  it("repaints a dot in another colour, and leaves it in no other stroke", () => {
    let state = goOver(dotting, [1, 1, 2, 1, 3, 1]);
    state = goOver(pickColour(state, 2), [2, 1]);
    expect(currentStrokes(state)).toEqual([
      { kind: "dots", colour: 1, cells: [1, 1, 3, 1] },
      { kind: "dots", colour: 2, cells: [2, 1] },
    ]);

    // Back again: the first stroke takes the dot in, and the second has none left.
    state = goOver(pickColour(state, 1), [2, 1]);
    expect(currentStrokes(state)).toEqual([{ kind: "dots", colour: 1, cells: [1, 1, 2, 1, 3, 1] }]);
  });

  it("keeps one stroke for each colour, however many dots are put down one at a time", () => {
    let state = dotting;
    for (let n = 0; n < 300; n++) {
      const cell = [n % LINE_SPEC.dotsPerSide, Math.floor(n / LINE_SPEC.dotsPerSide)];
      state = goOver(pickColour(state, 1 + (n % 3)), cell);
    }
    expect(currentStrokes(state).map((stroke) => stroke.colour)).toEqual([1, 2, 3]);
  });

  it("paints on top of what was drawn before, and joins no dots from under it", () => {
    let state = goOver(dotting, [1, 1, 2, 1]);
    state = draw(pickTool(state, "pen"), ACROSS);
    state = goOver(pickTool(state, "dots"), [3, 1]);
    expect(currentStrokes(state)).toEqual([
      { kind: "dots", colour: 1, cells: [1, 1, 2, 1] },
      { kind: "line", colour: 1, width: 16, points: [100, 500, 300, 520, 500, 500] },
      { kind: "dots", colour: 1, cells: [3, 1] },
    ]);

    // A dot from under the line, painted again, is on top of it from then on.
    state = goOver(state, [1, 1]);
    expect(currentStrokes(state)).toEqual([
      { kind: "dots", colour: 1, cells: [2, 1] },
      { kind: "line", colour: 1, width: 16, points: [100, 500, 300, 520, 500, 500] },
      { kind: "dots", colour: 1, cells: [1, 1, 3, 1] },
    ]);
  });

  it("changes nothing where the dots are that colour already, and leaves nothing to take back", () => {
    const state = goOver(dotting, [1, 1, 2, 1]);
    expect(goOver(state, [2, 1, 1, 1])).toBe(state);
  });

  it("makes nothing of no dots, or of places that are not on the grid", () => {
    expect(goOver(dotting, [])).toBe(dotting);
    expect(goOver(dotting, [LAST + 1, 0, 0, -1, 1.5, 2])).toBe(dotting);
    // A column with no row to go with it.
    expect(goOver(dotting, [7])).toBe(dotting);
    expect(currentStrokes(goOver(dotting, [7, 7, 7]))).toEqual([
      { kind: "dots", colour: 1, cells: [7, 7] },
    ]);
  });

  it.each(["pen", "fill"] as const)("paints nothing with the %s, and clears nothing", (tool) => {
    const state = pickTool(goOver(dotting, [1, 1]), tool);
    expect(goOver(state, [1, 1, 2, 1])).toBe(state);
  });

  it("can be taken back, one lift of the pen at a time", () => {
    const one = goOver(dotting, [1, 1, 2, 1]);
    const two = goOver(pickColour(one, 2), [2, 1, 3, 1]);
    expect(undo(two).parts).toEqual(one.parts);
    expect(isBlank(undo(undo(two)))).toBe(true);
    expect(redo(redo(undo(undo(two)))).parts).toEqual(two.parts);
  });
});

describe("the eraser, on dots", () => {
  const painted = goOver(pickTool(newPen(), "dots"), [1, 1, 2, 1, 3, 1]);
  const erasing = pickTool(painted, "eraser");

  it("clears the dots it went over, and leaves the others", () => {
    const erased = goOver(erasing, [2, 1, 9, 9]);
    expect(currentStrokes(erased)).toEqual([{ kind: "dots", colour: 1, cells: [1, 1, 3, 1] }]);
    expect(undo(erased).parts).toEqual(painted.parts);
  });

  it("clears a dot whatever colour it is, and takes away a stroke with none left in it", () => {
    const twoColours = goOver(pickColour(painted, 2), [2, 1, 2, 2]);
    const erased = goOver(pickTool(twoColours, "eraser"), [1, 1, 2, 1, 3, 1]);
    expect(currentStrokes(erased)).toEqual([{ kind: "dots", colour: 2, cells: [2, 2] }]);
    expect(isBlank(goOver(erased, [2, 2]))).toBe(true);
  });

  it("leaves the lines where it clears dots", () => {
    const withLine = pickTool(draw(pickTool(painted, "pen"), ACROSS), "eraser");
    expect(currentStrokes(goOver(withLine, [1, 1, 2, 1, 3, 1]))).toEqual([
      { kind: "line", colour: 1, width: 16, points: [100, 500, 300, 520, 500, 500] },
    ]);
  });

  it("does not take dots away whole, the way it takes a line it touches", () => {
    const [dots] = currentStrokes(painted);
    if (dots === undefined) throw new Error("the dots were painted");
    // The middle of a dot that is painted.
    expect(touches(dots, on(2), on(1), 20)).toBe(false);
    expect(eraseAt(erasing, on(2), on(1), 20)).toBe(erasing);
  });

  it("only clears on the part being drawn on", () => {
    const head = selectPart(erasing, "head");
    expect(goOver(head, [2, 1])).toBe(head);
    expect(strokesOn(head, "body")).toEqual(currentStrokes(painted));
  });

  it("changes nothing where there are no dots, and leaves nothing to take back", () => {
    expect(goOver(erasing, [9, 9, 10, 9])).toBe(erasing);
  });
});

describe("dots, painted and cleared at random", () => {
  it("are each seen in the colour last painted there, and are each in one stroke", () => {
    const rand = mulberry32(1024);
    const somewhere = (): readonly [number, number] => [rand() * SIZE, rand() * SIZE];
    const numbered = (cells: readonly number[]) =>
      Array.from(
        { length: cells.length / 2 },
        (_, i) => (cells[2 * i + 1] ?? 0) * LINE_SPEC.dotsPerSide + (cells[2 * i] ?? 0),
      );

    let state = rename(pickTool(newPen(), "dots"), "at random");
    // What ought to be seen: the colour of every dot that has one.
    const painted = new Map<number, number>();
    for (let n = 0; n < 400; n++) {
      const cells = dotted(somewhere(), somewhere());
      const roll = rand();
      if (roll < 0.55) {
        state = pickColour(pickTool(state, "dots"), 1 + Math.floor(rand() * 4));
        state = goOver(state, cells);
        for (const each of numbered(cells)) painted.set(each, state.colour);
      } else if (roll < 0.85) {
        state = goOver(pickTool(state, "eraser"), cells);
        for (const each of numbered(cells)) painted.delete(each);
      } else if (roll < 0.95) {
        // A line in between: the dots painted after it are on top of it.
        state = draw(pickTool(state, "pen"), ACROSS);
      } else {
        state = eraseAt(pickTool(state, "eraser"), 300, 520, 5);
      }
    }

    const seen = new Map<number, number>();
    for (const stroke of currentStrokes(state)) {
      if (stroke.kind !== "dots") continue;
      for (const each of numbered(stroke.cells)) {
        expect(seen.has(each)).toBe(false);
        seen.set(each, stroke.colour);
      }
    }
    expect(seen.size).toBeGreaterThan(100);
    expect(Object.fromEntries(seen)).toEqual(Object.fromEntries(painted));
    expect(accepted(state)).toEqual(toSkin(state));
  });
});

describe("from pen down to pen up", () => {
  it("begins a line with the pen and with the fill, and dots with the dot pen", () => {
    expect(trailFor("pen", true, false)).toEqual({ kind: "line", points: [] });
    expect(trailFor("fill", true, false)).toEqual({ kind: "line", points: [] });
    expect(trailFor("dots", false, false)).toEqual({ kind: "dots", cells: [] });
  });

  it("has the eraser keep where it went only where there are dots to clear", () => {
    expect(trailFor("eraser", true, false)).toEqual({ kind: "dots", cells: [] });
    expect(trailFor("eraser", false, false)).toBeNull();
  });

  it("begins a brush with the pen when the pointer says how hard it is pressed, and with no other tool", () => {
    expect(trailFor("pen", true, true)).toEqual({ kind: "brush", points: [], widths: [] });
    expect(trailFor("fill", true, true)).toEqual({ kind: "line", points: [] });
    expect(trailFor("dots", false, true)).toEqual({ kind: "dots", cells: [] });
    expect(trailFor("eraser", true, true)).toEqual({ kind: "dots", cells: [] });
    expect(trailFor("eraser", false, true)).toBeNull();
  });

  it("carries a line on point by point, and dots dot by dot", () => {
    const line: Trail = { kind: "line", points: [] };
    expect(
      trailTo(trailTo(line, on(2), on(5), SIZE, 0.2, 64), on(4), on(5), SIZE, 0.9, 64),
    ).toEqual({
      kind: "line",
      points: trace([on(2), on(5)], [on(4), on(5)]),
    });
    const dots: Trail = { kind: "dots", cells: [] };
    expect(
      trailTo(trailTo(dots, on(2), on(5), SIZE, 0.2, 64), on(4), on(5), SIZE, 0.9, 64),
    ).toEqual({
      kind: "dots",
      cells: [2, 5, 3, 5, 4, 5],
    });
  });

  it("carries a brush on point by point, as wide at each as the pen was pressed there", () => {
    let brush = trailTo(NO_BRUSH, 100, 500, SIZE, 0, 64);
    brush = trailTo(brush, 300.4, 519.7, SIZE, 1, 64);
    brush = trailTo(brush, 500, 500, SIZE, 0.5, 64);
    expect(brush).toEqual({
      kind: "brush",
      points: [100, 500, 300, 520, 500, 500],
      widths: [8, 64, 36],
    });
  });

  it("goes by the width in hand as each point of a brush is put down", () => {
    const narrow = trailTo(NO_BRUSH, 10, 10, SIZE, 1, 16);
    expect(trailTo(narrow, 20, 10, SIZE, 1, 64)).toEqual({
      kind: "brush",
      points: [10, 10, 20, 10],
      widths: [16, 64],
    });
  });

  it("keeps the hardest a pen was pressed on a point it stayed on", () => {
    const light = trailTo(NO_BRUSH, 10, 20, SIZE, 0.25, 64);
    const harder = trailTo(light, 10.3, 19.8, SIZE, 0.75, 64);
    expect(harder).toEqual({ kind: "brush", points: [10, 20], widths: [50] });

    // Only the point the pen is on: the one before it is as it was left.
    const gone = trailTo(harder, 40, 20, SIZE, 0.25, 64);
    expect(trailTo(gone, 40, 20, SIZE, 1, 64)).toEqual({
      kind: "brush",
      points: [10, 20, 40, 20],
      widths: [50, 64],
    });
  });

  it("hands the same trail back for a move that adds nothing to it", () => {
    const line = trailTo({ kind: "line", points: [] }, 10, 20, SIZE, 0.2, 64);
    expect(trailTo(line, 10.3, 19.8, SIZE, 0.9, 64)).toBe(line);
    const dots = trailTo({ kind: "dots", cells: [] }, on(2), on(5), SIZE, 0.2, 64);
    expect(trailTo(dots, on(2) + 3, on(5) - 3, SIZE, 0.9, 64)).toBe(dots);
    // A brush that stays where it is, pressed as hard or more lightly.
    const brush = trailTo(NO_BRUSH, 10, 20, SIZE, 0.75, 64);
    expect(trailTo(brush, 10.3, 19.8, SIZE, 0.75, 64)).toBe(brush);
    expect(trailTo(brush, 10.3, 19.8, SIZE, 0.5, 64)).toBe(brush);
  });

  it.each([NaN, Infinity, -Infinity])(
    "ignores a place that is not one (%s), however hard the pen is pressed there",
    (nowhere) => {
      const brush = trailTo(NO_BRUSH, 10, 20, SIZE, 0.25, 64);
      expect(trailTo(brush, nowhere, 20, SIZE, 1, 64)).toBe(brush);
      expect(trailTo(brush, 10, nowhere, SIZE, 1, 64)).toBe(brush);
      expect(trailTo(NO_BRUSH, nowhere, 20, SIZE, 1, 64)).toBe(NO_BRUSH);
    },
  );

  it("has a width for every point of a brush, wherever the pen goes and however long it stays", () => {
    const rand = mulberry32(21);
    let brush: Trail = NO_BRUSH;
    for (let i = 0; i < 500; i++) {
      // One of seven places in a row, so that it is often the place it was on before.
      brush = trailTo(brush, Math.floor(rand() * 7) * 3, 5, SIZE, rand(), 64);
      if (brush.kind !== "brush") throw new Error("a brush went in");
      expect(brush.widths).toHaveLength(brush.points.length / 2);
    }
    expect(brush.widths.length).toBeGreaterThan(100);
  });
});

describe("a pen that says how hard it is pressed", () => {
  it("is the only pointer that does", () => {
    expect(saysHowHard("pen")).toBe(true);
    expect(saysHowHard("mouse")).toBe(false);
    expect(saysHowHard("touch")).toBe(false);
    expect(saysHowHard("")).toBe(false);
  });

  it("draws the narrowest width at its lightest, the width in hand at its hardest, and evenly between", () => {
    expect(widthUnder(0, 64)).toBe(8);
    expect(widthUnder(0.25, 64)).toBe(22);
    expect(widthUnder(0.5, 64)).toBe(36);
    expect(widthUnder(1, 64)).toBe(64);
    expect(widthUnder(0.5, 32)).toBe(20);
    expect(widthUnder(1, 32)).toBe(32);
  });

  it("draws the narrowest width however hard it is pressed, when that is the width in hand", () => {
    for (const pressure of [0, 0.3, 1]) expect(widthUnder(pressure, WIDTHS[0])).toBe(WIDTHS[0]);
  });

  it("takes a pressure outside what a pointer reports as the nearest inside it", () => {
    expect(widthUnder(-0.5, 64)).toBe(8);
    expect(widthUnder(1.5, 64)).toBe(64);
  });

  it.each([NaN, Infinity, -Infinity])(
    "takes a pressure that is not one (%s) as the lightest",
    (pressure) => {
      expect(widthUnder(pressure, 64)).toBe(8);
    },
  );

  it("draws no wider than a line may be, and no narrower than the narrowest, whatever width is in hand", () => {
    expect(widthUnder(1, 1000)).toBe(LINE_SPEC.maxStrokeWidth);
    expect(widthUnder(1, 2)).toBe(8);
    expect(widthUnder(1, NaN)).toBe(8);
  });

  it("only ever draws a whole number of units, from the narrowest width to the one in hand", () => {
    const rand = mulberry32(16);
    for (let n = 0; n < 2000; n++) {
      const widest = WIDTHS[Math.floor(rand() * WIDTHS.length)] ?? 0;
      const width = widthUnder(rand() * 1.4 - 0.2, widest);
      expect(Number.isInteger(width)).toBe(true);
      expect(width).toBeGreaterThanOrEqual(WIDTHS[0]);
      expect(width).toBeLessThanOrEqual(widest);
    }
  });
});

describe("thinnedBrush", () => {
  it("leaves a straight line that widens evenly its two ends", () => {
    const line = trace([0, 0], [10, 10], [20, 20], [30, 30], [40, 40]);
    expect(thinnedBrush(line, [10, 15, 20, 25, 30], 1)).toEqual({
      points: [0, 0, 40, 40],
      widths: [10, 30],
    });
  });

  it("keeps a point where the line swells, though it lies on the way from one end to the other", () => {
    expect(thinnedBrush([0, 0, 50, 0, 100, 0], [10, 40, 10], 1)).toEqual({
      points: [0, 0, 50, 0, 100, 0],
      widths: [10, 40, 10],
    });
  });

  it("drops a point whose half width is within the tolerance, and keeps one whose is not", () => {
    // Half of 12 is 1 from half of 10, and half of 13 is 1.5 from it.
    expect(thinnedBrush([0, 0, 50, 0, 100, 0], [10, 12, 10], 1)).toEqual({
      points: [0, 0, 100, 0],
      widths: [10, 10],
    });
    expect(thinnedBrush([0, 0, 50, 0, 100, 0], [10, 13, 10], 1).widths).toEqual([10, 13, 10]);
  });

  it("adds how far a point is out of place to how far it is out of width", () => {
    // 1 out of place and 0.5 out of width: within the tolerance each, and not together.
    expect(thinnedBrush([0, 0, 50, 1, 100, 0], [10, 11, 10], 1).widths).toEqual([10, 11, 10]);
    expect(thinnedBrush([0, 0, 50, 1, 100, 0], [10, 10, 10], 1).widths).toEqual([10, 10]);
    expect(thinnedBrush([0, 0, 50, 0, 100, 0], [10, 11, 10], 1).widths).toEqual([10, 10]);
  });

  it("measures a width against the width the line has where the point is, not halfway along", () => {
    // A quarter of the way along a line that goes from 10 wide to 50, it is 20 wide.
    expect(thinnedBrush([0, 0, 25, 0, 100, 0], [10, 20, 50], 1).widths).toEqual([10, 50]);
    expect(thinnedBrush([0, 0, 25, 0, 100, 0], [10, 30, 50], 1).widths).toEqual([10, 30, 50]);
  });

  it.each([
    [[], []],
    [[5, 5], [9]],
    [
      [5, 5, 9, 9],
      [9, 20],
    ],
  ])("has nothing to take out of %j, as wide as %j", (points, widths) => {
    expect(thinnedBrush(points, widths, 1)).toEqual({ points, widths });
  });

  it("goes by the points that have a width, and the widths that have a point", () => {
    expect(thinnedBrush([0, 0, 10, 0, 20, 9], [8, 9], 1)).toEqual({
      points: [0, 0, 10, 0],
      widths: [8, 9],
    });
    expect(thinnedBrush([0, 0, 10, 0], [8, 9, 30], 1)).toEqual({
      points: [0, 0, 10, 0],
      widths: [8, 9],
    });
    expect(thinnedBrush([0, 0, 10, 0, 20, 9, 30, 0], [8, 9, 30], 1)).toEqual({
      points: [0, 0, 10, 0, 20, 9],
      widths: [8, 9, 30],
    });
  });

  it("never moves the edge of the line further than the tolerance, and never loses its ends", () => {
    const rand = mulberry32(17);
    for (let round = 0; round < 200; round++) {
      const line = wandering(2 + Math.floor(rand() * 120), 1000 + round);
      const tolerance = 0.5 + rand() * 4;
      const kept = thinnedBrush(line.points, line.widths, tolerance);

      expect(kept.widths).toHaveLength(kept.points.length / 2);
      expect(kept.widths.length).toBeLessThanOrEqual(line.widths.length);
      expect(kept.points.slice(0, 2)).toEqual(line.points.slice(0, 2));
      expect(kept.points.slice(-2)).toEqual(line.points.slice(-2));
      expect(kept.widths.at(0)).toBe(line.widths.at(0));
      expect(kept.widths.at(-1)).toBe(line.widths.at(-1));
      for (let i = 0; i < line.widths.length; i++) {
        const half = (line.widths[i] ?? 0) / 2;
        const away = awayFrom(kept, line.points[2 * i] ?? 0, line.points[2 * i + 1] ?? 0, half);
        expect(away).toBeLessThanOrEqual(tolerance + 1e-9);
      }
    }
  });
});

describe("drawing with a pen that says how hard it is pressed", () => {
  it("makes the line a brush on the part being drawn on, in the colour in hand, as wide as it was drawn", () => {
    const state = drawBrush(pickColour(selectPart(newPen(), "head"), 3), ACROSS, [8, 64, 36]);
    expect(strokesOn(state, "head")).toEqual([
      { kind: "brush", colour: 3, points: [100, 500, 300, 520, 500, 500], widths: [8, 64, 36] },
    ]);
    for (const part of state.parts) {
      if (part.slot !== "head") expect(part.strokes).toEqual([]);
    }
  });

  it("stores the brush thinned out, with the widths of the points that are left", () => {
    const line = trace([0, 0], [10, 10], [20, 20], [30, 30]);
    expect(currentStrokes(drawBrush(newPen(), line, [10, 14, 18, 22]))).toEqual([
      { kind: "brush", colour: 1, points: [0, 0, 30, 30], widths: [10, 22] },
    ]);
  });

  it("stores a line that is as wide all along as a line of that width", () => {
    expect(currentStrokes(drawBrush(pickColour(newPen(), 3), ACROSS, [20, 20, 20]))).toEqual([
      { kind: "line", colour: 3, width: 20, points: [100, 500, 300, 520, 500, 500] },
    ]);
    // What counts is the widths that are left. The one thinned out was another: its half is 1 from
    // half of 20, which is as far out as a point may be.
    expect(currentStrokes(drawBrush(newPen(), [0, 0, 50, 0, 100, 0], [20, 22, 20]))).toEqual([
      { kind: "line", colour: 1, width: 20, points: [0, 0, 100, 0] },
    ]);
  });

  it("keeps a brush that is as wide at both ends, and wider between by more than is thinned out", () => {
    // Half of 13 is 1.5 from half of 10: more than the 1 a point may be out by.
    expect(currentStrokes(drawBrush(newPen(), [0, 0, 50, 0, 100, 0], [10, 13, 10]))).toEqual([
      { kind: "brush", colour: 1, points: [0, 0, 50, 0, 100, 0], widths: [10, 13, 10] },
    ]);
  });

  it("makes a dot of a pen that was put down and lifted, as wide as it was pressed", () => {
    expect(currentStrokes(drawBrush(newPen(), trace([40, 40]), [36]))).toEqual([
      { kind: "line", colour: 1, width: 36, points: [40, 40] },
    ]);
  });

  it("puts a brush on top of the strokes before it, and can be taken back", () => {
    const first = draw(newPen(), TRIANGLE);
    const second = drawBrush(pickColour(first, 2), ACROSS, [8, 64, 36]);
    expect(currentStrokes(second).map((stroke) => stroke.kind)).toEqual(["line", "brush"]);
    expect(undo(second).parts).toEqual(first.parts);
  });

  it.each(["fill", "dots", "eraser"] as const)(
    "makes nothing of a brush with the %s in hand",
    (tool) => {
      const state = pickTool(newPen(), tool);
      expect(drawBrush(state, ACROSS, [8, 64, 36])).toBe(state);
    },
  );

  it("makes nothing of no points, or of widths that are not one for each point", () => {
    const state = newPen();
    expect(drawBrush(state, [], [])).toBe(state);
    expect(drawBrush(state, ACROSS, [8, 64])).toBe(state);
    expect(drawBrush(state, ACROSS, [8, 64, 36, 20])).toBe(state);
    // Half a point is not one.
    expect(drawBrush(state, [100, 500, 300], [8])).toBe(state);
  });
});

describe("the outlines that show a brush under the pen", () => {
  const line = wandering(200, 3);
  /** The outline of the stretches from one point of the line to another, both among them. */
  const outlineOf = (from: number, to: number, widths = line.widths) =>
    brushOutline(line.points.slice(2 * from, 2 * to + 2), widths.slice(from, to + 1));

  it("is the outline of the whole line while it is short", () => {
    expect(outlinesInPieces(ACROSS, [8, 64, 36], [])).toEqual([brushOutline(ACROSS, [8, 64, 36])]);
  });

  it("shows a pen that was only put down as the round dot it would make", () => {
    expect(outlinesInPieces([40, 40], [36], [])).toEqual([brushOutline([40, 40], [36])]);
  });

  it("has nothing to show of no line", () => {
    expect(outlinesInPieces([], [], [])).toEqual([]);
  });

  it("goes in pieces of 64 stretches, each beginning on the point the one before it ends on", () => {
    expect(outlinesInPieces(line.points, line.widths, [])).toEqual([
      outlineOf(0, 64),
      outlineOf(64, 128),
      outlineOf(128, 192),
      outlineOf(192, 199),
    ]);
  });

  it("begins no piece on the last point of the line", () => {
    // 65 points are 64 stretches: one piece, and nothing left over for another.
    const points = line.points.slice(0, 2 * 65);
    expect(outlinesInPieces(points, line.widths.slice(0, 65), [])).toEqual([outlineOf(0, 64)]);
    expect(outlinesInPieces(line.points.slice(0, 2 * 66), line.widths.slice(0, 66), [])).toEqual([
      outlineOf(0, 64),
      outlineOf(64, 65),
    ]);
  });

  it("hands back the pieces that cannot change any more, and works out the others", () => {
    const shorter = outlinesInPieces(line.points.slice(0, 2 * 150), line.widths.slice(0, 150), []);
    expect(shorter).toHaveLength(3);
    const longer = outlinesInPieces(line.points, line.widths, shorter);
    expect(longer).toEqual(outlinesInPieces(line.points, line.widths, []));
    expect(longer[0]).toBe(shorter[0]);
    expect(longer[1]).toBe(shorter[1]);
  });

  it("works the last piece out again, which the pen was still on when it was made", () => {
    // The pen stays on the last point and is pressed harder there.
    const before = outlinesInPieces(line.points, line.widths, []);
    const wider = [...line.widths.slice(0, -1), 64];
    expect(line.widths.at(-1)).not.toBe(64);
    const after = outlinesInPieces(line.points, wider, before);
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(after[3]).toEqual(outlineOf(192, 199, wider));
    expect(after[3]).not.toEqual(before[3]);
  });

  it("works a piece out again that ended on the last point, though it is a whole piece by now", () => {
    // 65 points, and the pen is pressed harder on the last of them before it goes on.
    const before = outlinesInPieces(line.points.slice(0, 2 * 65), line.widths.slice(0, 65), []);
    const wider = line.widths.map((width, i) => (i === 64 ? 64 : width));
    expect(line.widths[64]).not.toBe(64);
    const after = outlinesInPieces(line.points, wider, before);
    expect(after[0]).toEqual(outlineOf(0, 64, wider));
    expect(after[0]).not.toEqual(before[0]);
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
    expect(back).toMatchObject({ tool: "pen", erasing: false, colour: 4, width: 64 });
    expect(back.name).toBe("named");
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

  it("takes up the tool that is picked, the eraser among them", () => {
    for (const tool of ["pen", "fill", "dots", "eraser"] as const) {
      expect(toolInHand(pickTool(newPen(), tool))).toBe(tool);
      expect(toolInHand(pickTool(pickTool(newPen(), "eraser"), tool))).toBe(tool);
    }
  });

  it("puts the eraser down when a colour is picked, and keeps the fill", () => {
    expect(toolInHand(pickColour(pickTool(newPen(), "eraser"), 2))).toBe("pen");
    expect(toolInHand(pickColour(pickTool(newPen(), "fill"), 2))).toBe("fill");
  });

  it.each(["pen", "fill", "dots"] as const)(
    "puts the eraser down for the %s, when that was in hand before it",
    (tool) => {
      const erasing = pickTool(pickTool(newPen(), tool), "eraser");
      expect(toolInHand(erasing)).toBe("eraser");
      const drawing = pickColour(erasing, 2);
      expect(toolInHand(drawing)).toBe(tool);
      expect(drawing.colour).toBe(2);
      // However many times the eraser was picked up in between.
      expect(toolInHand(pickColour(pickTool(erasing, "eraser"), 3))).toBe(tool);
      // And when that tool was itself taken up straight from the eraser.
      const fromEraser = pickTool(pickTool(pickTool(newPen(), "eraser"), tool), "eraser");
      expect(toolInHand(pickColour(fromEraser, 2))).toBe(tool);
    },
  );

  it("takes the pen up when a width is picked", () => {
    expect(toolInHand(pickWidth(pickTool(newPen(), "eraser"), 64))).toBe("pen");
    expect(pickWidth(pickTool(newPen(), "fill"), 8)).toMatchObject({ tool: "pen", width: 8 });
    // And it is the pen the eraser is put down for from then on.
    const widened = pickWidth(pickTool(newPen(), "dots"), 32);
    expect(toolInHand(widened)).toBe("pen");
    expect(toolInHand(pickColour(pickTool(widened, "eraser"), 2))).toBe("pen");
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
    state = goOver(pickTool(state, "dots"), [3, 4, 4, 4]);

    const opened = fromSkin(accepted(state));
    expect(toSkin(opened)).toEqual(toSkin(state));
    expect(opened.slot).toBe("body");
    expect(toolInHand(opened)).toBe("pen");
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

  it("shows dots as the rectangles they are drawn as, and saves them as dots", () => {
    const state = rename(goOver(pickTool(newPen(), "dots"), [3, 4, 4, 4]), "dotted");
    expect(drawn(state).parts.find((part) => part.slot === "body")?.strokes).toEqual([
      { kind: "dots", colour: 1, rects: [[3 * DOT, 4 * DOT, 2 * DOT, DOT]] },
    ]);
    expect(drawn(state)).toEqual(toRenderable(accepted(state)));
    expect(whyNotSaved(state)).toBeNull();
  });

  it("shows a brush as the outline it is drawn as, and saves it as points and widths", () => {
    const state = rename(drawBrush(newPen(), ACROSS, [8, 64, 36]), "brushed");
    expect(drawn(state).parts.find((part) => part.slot === "body")?.strokes).toEqual([
      { kind: "brush", colour: 1, outline: brushOutline(ACROSS, [8, 64, 36]) },
    ]);
    expect(drawn(state)).toEqual(toRenderable(accepted(state)));
    expect(toSkin(fromSkin(accepted(state)))).toEqual(toSkin(state));
    expect(whyNotSaved(state)).toBeNull();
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
    // Far fewer than a hundred fit. The count is there so that a pen that
    // draws nothing fails this test, and does not keep it going for ever.
    for (let n = 0; n < 100 && room(draw(state, zigzag(SIZE, n * 10))) >= 0; n++) {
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

/** As long an id as there are. */
const SAVED_ID = "170c2cb0-cf69-4cf2-ba79-38159de1ec3b";

describe("which skin is in hand", () => {
  it("is one that is saved nowhere, when it is begun here", () => {
    expect(newPen().keeping).toEqual({ id: null });
  });

  it("is the one that is mended, where it was opened to be, and none where it was not", () => {
    const saved = accepted(rename(draw(newPen(), ACROSS), "saved"));
    expect(fromSkin(saved, SAVED_ID).keeping).toEqual({ id: SAVED_ID });
    expect(fromSkin(saved).keeping).toEqual({ id: null });
  });

  it("is the same through everything that is done to it", () => {
    const opened = fromSkin(accepted(rename(draw(newPen(), ACROSS), "saved")), SAVED_ID);
    let state = rename(selectPart(opened, "head"), "mended");
    state = draw(pickColour(pickWidth(pickTool(state, "fill"), 32), 2), TRIANGLE);
    state = goOver(state, [3, 4, 4, 4]);
    state = redo(undo(eraseAt(clearPart(state), 10, 10, 5)));
    expect(state.keeping).toBe(opened.keeping);
  });
});

describe("the drawing kept while the page is closed", () => {
  it("is where it was for the first person, who had one before there was anybody else", () => {
    expect(draftKey(FIRST_PERSON_ID)).toBe("mba:pen-draft");
  });

  it("is in a place of its own for everybody else", () => {
    const keys = [FIRST_PERSON_ID, "0a1b", "2c3d"].map(draftKey);
    expect(new Set(keys).size).toBe(3);
  });

  /** A monster on two parts, in every kind of stroke, with nothing in hand that a new editor has. */
  function busy(): PenState {
    let state = rename(draw(newPen("creature"), ACROSS), "  kept so far ");
    state = draw(pickTool(selectPart(state, "face"), "fill"), TRIANGLE);
    state = drawBrush(pickWidth(state, 64), ACROSS, [8, 64, 36]);
    state = goOver(pickTool(pickColour(state, 3), "dots"), [3, 4, 4, 4]);
    return { ...state, keeping: { id: SAVED_ID } };
  }

  /** The editor that is opened on what was written out of one, or null where nothing was. */
  function reopened(state: PenState): PenState | null {
    const text = toDraft(state);
    return text === null ? null : fromDraft(text);
  }

  /** A state with nothing to take back or put back. */
  function settled(state: PenState): PenState {
    return { ...state, past: [], future: [] };
  }

  /** What `busy()` is written out as, with some of it written over. */
  function written(over: Record<string, unknown>): string {
    const kept: unknown = JSON.parse(toDraft(busy()) ?? "");
    return JSON.stringify({ ...(kept as Record<string, unknown>), ...over });
  }

  /** The skin `busy()` is kept as, with some of it written over. */
  function skinWith(over: Record<string, unknown>): Record<string, unknown> {
    return { ...toSkin(busy()), name: "-", ...over };
  }

  it("is the editor as it was left, but for what could be taken back", () => {
    const state = busy();
    expect(canUndo(state)).toBe(true);
    expect(reopened(state)).toEqual(settled(state));
    // The eraser is in hand again, beside the tool it was taken up beside.
    const erasing = pickTool(pickTool(state, "fill"), "eraser");
    expect(reopened(erasing)).toEqual(settled(erasing));
  });

  it("is kept with no name, and with nothing drawn", () => {
    const unnamed = draw(newPen(), ACROSS);
    expect(reopened(unnamed)).toEqual(settled(unnamed));
    expect(reopened(newPen("creature"))).toEqual(newPen("creature"));
  });

  it("is written out as the skin it would be sent as, beside the name typed so far", () => {
    const state = busy();
    expect(JSON.parse(toDraft(state) ?? "")).toEqual({
      mending: SAVED_ID,
      name: "  kept so far ",
      skin: { ...toSkin(state), name: "-" },
      slot: "face",
      tool: "dots",
      erasing: false,
      colour: 3,
      width: 64,
    });
  });

  it("is kept in the palette it was opened in, with a colour of that palette in hand", () => {
    const palette = [
      { id: "ink", hex: "#101010" },
      { id: "wash", hex: "#c0c0c0" },
    ];
    const saved = accepted({ ...draw(newPen(), ACROSS), palette, name: "other" });
    const opened = pickColour(fromSkin(saved), 2);
    expect(reopened(opened)).toEqual(opened);
    // The third colour of the editor's own palette is not one of this one's.
    const text = JSON.stringify({ ...JSON.parse(toDraft(opened) ?? ""), colour: 3 });
    expect(fromDraft(text)).toEqual({ ...opened, colour: 1 });
  });

  it("is written out exactly as long as it is small enough to be read back", () => {
    const size = (state: PenState) =>
      new TextEncoder().encode(JSON.stringify({ ...toSkin(state), name: "-" })).length;
    const room = (state: PenState) => SKIN_SPEC.maxBytes - size(state);
    // Whole lines while they fit, then one as long as still fits, found by halving…
    let state = newPen();
    for (let n = 0; n < 100 && room(draw(state, zigzag(SIZE, n * 10))) >= 0; n++) {
      state = draw(state, zigzag(SIZE, n * 10));
    }
    let most = 0;
    for (let step = SIZE / 2; step >= 1; step /= 2) {
      if (room(draw(state, zigzag(most + step, 900))) >= 0) most += step;
    }
    if (most > 0) state = draw(state, zigzag(most, 900));
    // …and the id of a colour for the last few bytes. An id can be 32 letters.
    const longer = (by: number): PenState => ({
      ...state,
      palette: state.palette.map((entry, i) =>
        i === 0 ? { ...entry, id: entry.id + "x".repeat(by) } : entry,
      ),
    });
    expect(room(state)).toBeLessThan(28);

    const full = longer(room(state));
    expect(size(full)).toBe(SKIN_SPEC.maxBytes);
    expect(reopened(full)).toEqual(settled(full));
    expect(toDraft(longer(room(state) + 1))).toBeNull();
    // The name is not part of what has to fit: it is kept beside the skin.
    const named = rename(full, "x".repeat(SKIN_SPEC.maxNameLength));
    expect(whyNotSaved(named)).toBe("too_large");
    expect(reopened(named)).toEqual(settled(named));
  });

  it("is read back as it was written, whatever was drawn and whatever is in hand", () => {
    const rand = mulberry32(16);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(rand() * from.length)] as T;
    const place = () => Math.floor(rand() * (SIZE + 1));
    for (let round = 0; round < 60; round++) {
      let state = rename(newPen(pick(["humanoid", "creature"])), pick(["", " a ", "なまえ"]));
      for (let step = 0; step < 12; step++) {
        state = selectPart(state, pick(state.parts).slot);
        state = pickWidth(pickColour(state, 1 + Math.floor(rand() * 12)), pick(WIDTHS));
        const line = trace([place(), place()], [place(), place()], [place(), place()]);
        const tool = pick(["pen", "fill", "dots", "brush", "eraser"] as const);
        if (tool === "brush") state = drawBrush(state, line, [8, 1 + Math.floor(rand() * 128), 8]);
        else if (tool === "dots") state = goOver(pickTool(state, "dots"), [step, step, step, 31]);
        else if (tool === "eraser")
          state = eraseAt(pickTool(state, "eraser"), place(), place(), 40);
        else state = draw(pickTool(state, tool), line);
      }
      expect(reopened(state)).toEqual(settled(state));
    }
  });

  it.each([
    ["nothing", ""],
    ["half of it", (toDraft(busy()) ?? "").slice(0, 200)],
    ["not an object", "null"],
    ["a number", "7"],
    ["a list", JSON.stringify([JSON.parse(written({}))])],
    ["no skin", written({ skin: undefined })],
    ["a skin with no name", written({ skin: skinWith({ name: "" }) })],
    [
      "a colour that is not one",
      written({ skin: skinWith({ palette: [{ id: "a", hex: "red" }] }) }),
    ],
    ["a rig there is none of", written({ skin: skinWith({ rig: "serpent" }) })],
    ["a part with no strokes", written({ skin: skinWith({ parts: [{ slot: "body" }] }) })],
  ])("is not read out of text that holds %s", (_what, text) => {
    expect(fromDraft(text)).toBeNull();
  });

  it("is not read out of a skin of the other kind, or of one too large to be one", () => {
    const frames = [{ durationMs: 100, cells: [[0, SKIN_SPEC.canvasSize ** 2]] }];
    const dots = {
      formatVersion: 1,
      name: "dots",
      palette: [{ id: "a", hex: "#000000" }],
      parts: PART_SLOTS.map((slot) => ({ slot, frames })),
    };
    // A skin, so it is the kind that is refused and not the shape.
    expect(parseSkin(dots).ok).toBe(true);
    expect(fromDraft(written({ skin: dots }))).toBeNull();

    // The count is there so that a pen that draws nothing fails this test,
    // and does not keep it going for ever.
    let large = pickTool(busy(), "pen");
    for (let n = 0; n < 100 && fullness(large) <= 1; n++) {
      large = draw(large, zigzag(SIZE, n * 10));
    }
    expect(fullness(large)).toBeGreaterThan(1);
    expect(fromDraft(written({ skin: { ...toSkin(large), name: "-" } }))).toBeNull();
  });

  it.each<[Record<string, unknown>, Partial<PenState>]>([
    // The monster has no head. `busy()` is on its face, and opens on its body.
    [{ slot: "head" }, { slot: "body" }],
    [{ slot: 2 }, { slot: "body" }],
    // A width takes the pen up, and no tool that can be in hand puts it down.
    [{ tool: "eraser" }, { tool: "pen" }],
    [{ tool: "brush" }, { tool: "pen" }],
    [{ erasing: "yes" }, {}],
    [{ erasing: 1 }, {}],
    [{ colour: 0 }, { colour: 1 }],
    [{ colour: 13 }, { colour: 1 }],
    [{ colour: 2.5 }, { colour: 1 }],
    [{ colour: "3" }, { colour: 1 }],
    [{ width: 9 }, { width: 16 }],
    [{ width: "64" }, { width: 16, tool: "dots" }],
    // Written before a skin could be mended, or by nobody who knows what an id is.
    [{ mending: undefined }, { keeping: { id: null } }],
    [{ mending: null }, { keeping: { id: null } }],
    [{ mending: 7 }, { keeping: { id: null } }],
    [{ mending: "" }, { keeping: { id: null } }],
    [{ mending: "../stages/abc" }, { keeping: { id: null } }],
    [{ mending: "a".repeat(65) }, { keeping: { id: null } }],
    [{ name: 7 }, { name: "" }],
    [{ name: "x".repeat(100) }, { name: "x".repeat(SKIN_SPEC.maxNameLength) }],
  ])("takes %j for nothing, and opens the rest", (over, instead) => {
    expect(fromDraft(written(over))).toEqual({ ...settled(busy()), ...instead });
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
