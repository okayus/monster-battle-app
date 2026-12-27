/**
 * The pen editor's state, and everything that can be done to it.
 *
 * Pure, like the dot editor's `model.ts`: every operation takes a state and
 * returns a state, and none of them touches the DOM or the network. The
 * components only decide *when* to call these.
 *
 * The drawing is held in the form it is sent in — a list of strokes for each
 * part of the rig — so writing a skin out is copying, and what is on screen
 * while drawing is put there by the same `<Sprite>` that draws the skin once
 * it has been to the server and back.
 *
 * As everywhere on this side of the API, the limits kept here are a courtesy.
 * The server checks the result again in `parseSkin`, and that check is the
 * one that counts.
 */

import { FIRST_PERSON_ID } from "@mba/core";
import { LINE_SPEC, RIGS, SKIN_SPEC, brushOutline, parseSkin, toRenderable } from "@mba/sprite";
import type {
  LinePart,
  LineSkin,
  PaletteEntry,
  RenderableLineSkin,
  RigId,
  RigSlot,
  Stroke,
} from "@mba/sprite";

import type { Keeping } from "../keeping.js";

export type Tool = "pen" | "fill" | "dots" | "eraser";

/** A tool that puts something on the sheet: every one but the eraser. */
export type DrawingTool = Exclude<Tool, "eraser">;

const DRAWING_TOOLS: readonly DrawingTool[] = ["pen", "fill", "dots"];

/** The widths a line can be drawn in, in canvas units. */
export const WIDTHS = [8, 16, 32, 64] as const;

/**
 * The narrowest a pen draws that says how hard it is pressed, however
 * lightly that is: the narrowest of `WIDTHS`. The outline of a narrower brush
 * wears away where it is rounded to whole numbers (docs/02-sprite-format.md).
 */
const FINEST: number = WIDTHS[0];

/**
 * The colours there are to draw with. The first six are named for what they
 * are usually drawn on: a recolour is by name (`--c-<id>`), so "hair, in red"
 * means the same thing on every drawing that used `hair` for hair.
 */
export const PEN_PALETTE: readonly PaletteEntry[] = [
  { id: "line", hex: "#26323b" },
  { id: "skin", hex: "#f2c9a5" },
  { id: "hair", hex: "#7a4b2a" },
  { id: "shirt", hex: "#3f7bd6" },
  { id: "pants", hex: "#36425e" },
  { id: "shoes", hex: "#8a5a3c" },
  { id: "white", hex: "#ffffff" },
  { id: "color-1", hex: "#e2553f" },
  { id: "color-2", hex: "#f2c230" },
  { id: "color-3", hex: "#4caf6a" },
  { id: "color-4", hex: "#8a63c9" },
  { id: "color-5", hex: "#f08fb0" },
];

/**
 * How far a point may stray from the line through its neighbours and still be
 * dropped, in canvas units. One unit is about half a pixel of the screen on
 * the sheet, and less wherever the drawing is shown smaller
 * (docs/05-roadmap.md Step 15).
 */
const TOLERANCE = 1;

/** How many changes can be taken back. */
const HISTORY = 100;

/** The strokes of every part of a rig, in the rig's order. Never mutated. */
type Parts = readonly LinePart[];

export interface PenState {
  /** The skin that is being mended, or none for one that has not been saved. */
  keeping: Keeping;
  name: string;
  rig: RigId;
  palette: readonly PaletteEntry[];
  parts: Parts;
  /** The part being drawn on. */
  slot: RigSlot;
  /** The tool there is to draw with: the last one taken up, not counting the eraser. */
  tool: DrawingTool;
  /**
   * Whether the eraser is in hand instead. `tool` is kept meanwhile, and is
   * in hand again when the eraser is put down.
   */
  erasing: boolean;
  /** The palette number being drawn with. From 1: no line is transparent. */
  colour: number;
  /**
   * How wide the pen draws. One of `WIDTHS`. Under a pen that says how hard
   * it is pressed, this is how wide it draws pressed its hardest.
   */
  width: number;
  /** What `parts` was before each change that can be taken back, oldest first. */
  past: readonly Parts[];
  /** What was taken back and can be put back, the latest last. */
  future: readonly Parts[];
}

export function newPen(rig: RigId = "humanoid"): PenState {
  return {
    keeping: { id: null },
    name: "",
    rig,
    palette: PEN_PALETTE,
    parts: RIGS[rig].parts.map(({ slot }) => ({ slot, strokes: [] })),
    // Every rig has a body.
    slot: "body",
    tool: "pen",
    erasing: false,
    colour: 1,
    width: WIDTHS[1],
    past: [],
    future: [],
  };
}

// ---------------------------------------------------------------------------
// Looking at the state
// ---------------------------------------------------------------------------

/** The strokes on the part being drawn on. */
export function currentStrokes(state: PenState): readonly Stroke[] {
  return state.parts.find((part) => part.slot === state.slot)?.strokes ?? [];
}

/** The tool in hand: the eraser while it is, and otherwise the tool there is to draw with. */
export function toolInHand(state: PenState): Tool {
  return state.erasing ? "eraser" : state.tool;
}

/** Whether nothing is drawn on any part. */
export function isBlank(state: PenState): boolean {
  return state.parts.every((part) => part.strokes.length === 0);
}

export function canUndo(state: PenState): boolean {
  return state.past.length > 0;
}

export function canRedo(state: PenState): boolean {
  return state.future.length > 0;
}

// ---------------------------------------------------------------------------
// Choosing what to draw with
// ---------------------------------------------------------------------------

/** Draws on another part. A part the rig does not have is not selected. */
export function selectPart(state: PenState, slot: RigSlot): PenState {
  if (!state.parts.some((part) => part.slot === slot)) return state;
  return { ...state, slot };
}

/**
 * Takes a tool up. The eraser is taken up beside the tool there is to draw
 * with, not in its place.
 */
export function pickTool(state: PenState, tool: Tool): PenState {
  if (tool === "eraser") return { ...state, erasing: true };
  return { ...state, tool, erasing: false };
}

/**
 * Draws in another colour. Someone who picks a colour means to draw with it,
 * so the eraser is put down: after rubbing out a dot, the next thing drawn
 * is a dot again, and not a line.
 */
export function pickColour(state: PenState, colour: number): PenState {
  if (!Number.isInteger(colour) || colour < 1 || colour > state.palette.length) return state;
  return { ...state, colour, erasing: false };
}

/** Draws wider or narrower. Only the pen has a width, so this takes the pen up. */
export function pickWidth(state: PenState, width: number): PenState {
  if (!WIDTHS.some((each) => each === width)) return state;
  return { ...state, width, tool: "pen", erasing: false };
}

export function rename(state: PenState, name: string): PenState {
  return { ...state, name: name.slice(0, SKIN_SPEC.maxNameLength) };
}

// ---------------------------------------------------------------------------
// The line under the pen
// ---------------------------------------------------------------------------

/**
 * The line being drawn goes on to a point — or, from an empty line, begins
 * there.
 *
 * Points are kept the way they are stored: whole numbers on the canvas, as
 * `x0, y0, x1, y1, …`. A pen reports where it is far more finely than that,
 * so a move that stays on the same whole point adds nothing, and hands back
 * the very line it was given. A pen dragged off the canvas stays on its edge.
 */
export function lineTo(
  line: readonly number[],
  x: number,
  y: number,
  canvasSize: number,
): readonly number[] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return line;
  const px = Math.min(canvasSize, Math.max(0, Math.round(x)));
  const py = Math.min(canvasSize, Math.max(0, Math.round(y)));
  if (line.length >= 2 && line.at(-2) === px && line.at(-1) === py) return line;
  return [...line, px, py];
}

/**
 * Whether a pointer of this type says how hard it is pressed. Only a pen
 * does. A mouse has nothing to say: the browser gives one number for it
 * whenever a button is down. A finger is left out until it has been seen what
 * one reports (docs/05-roadmap.md Step 16).
 */
export function saysHowHard(pointerType: string): boolean {
  return pointerType === "pen";
}

/**
 * How wide the pen draws where it is pressed this hard: `FINEST` at 0, the
 * width in hand at 1, and evenly in between. A whole number, as a width is
 * stored.
 *
 * `pressure` is what the pointer reports, from 0 to 1. A skin holds widths
 * and not pressures (docs/02-sprite-format.md), so this is the one place that
 * says what a pressure means. Changing it changes no drawing that is saved.
 */
export function widthUnder(pressure: number, widest: number): number {
  const hard = Number.isFinite(pressure) ? Math.min(1, Math.max(0, pressure)) : 0;
  const most = Number.isFinite(widest)
    ? Math.min(LINE_SPEC.maxStrokeWidth, Math.max(FINEST, widest))
    : FINEST;
  return Math.round(FINEST + hard * (most - FINEST));
}

/** How far along the stretch from one point to another the place nearest a third is: 0 to 1. */
function nearestAlong(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const along = length2 === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / length2;
  return Math.min(1, Math.max(0, along));
}

/** How far a point is from the stretch between two others. */
function distanceToStretch(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const t = nearestAlong(x, y, ax, ay, bx, by);
  return Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay)));
}

/**
 * Which of `count` points in a row are kept when the ones that can be done
 * without are taken out (Ramer–Douglas–Peucker). `away` says how far point
 * `i` is from the stretch that `from` and `to` would make without it. The
 * first and the last are always kept. `count` is 2 at least.
 */
function keptOf(
  count: number,
  tolerance: number,
  away: (i: number, from: number, to: number) => number,
): boolean[] {
  const keep = new Array<boolean>(count).fill(false);
  keep[0] = true;
  keep[count - 1] = true;
  // Each entry is a stretch whose ends are kept and whose middle is undecided.
  const undecided: [from: number, to: number][] = [[0, count - 1]];
  for (let next = undecided.pop(); next !== undefined; next = undecided.pop()) {
    const [from, to] = next;
    let farthest = -1;
    let most = tolerance;
    for (let i = from + 1; i < to; i++) {
      const far = away(i, from, to);
      if (far > most) {
        most = far;
        farthest = i;
      }
    }
    if (farthest === -1) continue;
    keep[farthest] = true;
    undecided.push([from, farthest], [farthest, to]);
  }
  return keep;
}

/**
 * The line with the points it can do without taken out: the ones that are
 * within `tolerance` of the line their neighbours make (Ramer–Douglas–Peucker).
 *
 * A pen hands over a point every few thousandths of a second, and nearly all
 * of them say nothing the points around them do not. What is left is a few
 * dozen numbers for a line, which is what makes a drawing small enough to
 * store as it is (docs/05-roadmap.md Step 15). The first and last points are
 * always kept.
 */
export function thinned(line: readonly number[], tolerance: number): number[] {
  const count = Math.floor(line.length / 2);
  // Two points have nothing between them to take out.
  if (count <= 2) return line.slice(0, 2 * count);
  const x = (i: number) => line[2 * i] ?? 0;
  const y = (i: number) => line[2 * i + 1] ?? 0;

  const keep = keptOf(count, tolerance, (i, from, to) =>
    distanceToStretch(x(i), y(i), x(from), y(from), x(to), y(to)),
  );
  const kept: number[] = [];
  for (let i = 0; i < count; i++) {
    if (keep[i] === true) kept.push(x(i), y(i));
  }
  return kept;
}

/**
 * A brush with the points it can do without taken out, each with its width.
 * As `thinned`, but a point also says how wide the line is there, and a line
 * that swells between two points is not the line that goes evenly from one to
 * the other.
 *
 * What a point is away from the stretch its neighbours make is how far its
 * place is from the nearest place on it, and how far its half width is from
 * the half width there, added. That is how far the edge of the line can move
 * when the point goes: no further than `tolerance`.
 */
export function thinnedBrush(
  points: readonly number[],
  widths: readonly number[],
  tolerance: number,
): { points: number[]; widths: number[] } {
  const count = Math.min(Math.floor(points.length / 2), widths.length);
  // Two points have nothing between them to take out.
  if (count <= 2) return { points: points.slice(0, 2 * count), widths: widths.slice(0, count) };
  const x = (i: number) => points[2 * i] ?? 0;
  const y = (i: number) => points[2 * i + 1] ?? 0;
  const half = (i: number) => (widths[i] ?? 0) / 2;

  const keep = keptOf(count, tolerance, (i, from, to) => {
    const t = nearestAlong(x(i), y(i), x(from), y(from), x(to), y(to));
    const aside = Math.hypot(
      x(i) - (x(from) + t * (x(to) - x(from))),
      y(i) - (y(from) + t * (y(to) - y(from))),
    );
    return aside + Math.abs(half(i) - (half(from) + t * (half(to) - half(from))));
  });
  const kept: { points: number[]; widths: number[] } = { points: [], widths: [] };
  for (let i = 0; i < count; i++) {
    if (keep[i] !== true) continue;
    kept.points.push(x(i), y(i));
    kept.widths.push(widths[i] ?? 0);
  }
  return kept;
}

// ---------------------------------------------------------------------------
// The dots under the pen
// ---------------------------------------------------------------------------

/**
 * The dots the pen has been on go on to a place — or, from none, begin there.
 *
 * Dots are kept the way they are stored: the column and the row of each, as
 * `x0, y0, x1, y1, …`, on the grid `LINE_SPEC.dotsPerSide` lays over the
 * canvas. `x` and `y` are where the pen is, in canvas units.
 *
 * A pen moves further between two reports than a dot is wide, so every dot
 * on the straight way from the last one is taken as well: a quick drag
 * leaves no gaps. A move that stays on the same dot adds nothing, and hands
 * back the very list it was given. A pen dragged off the canvas stays on the
 * dots along its edge.
 */
export function dotsTo(
  cells: readonly number[],
  x: number,
  y: number,
  canvasSize: number,
): readonly number[] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return cells;
  const side = LINE_SPEC.dotsPerSide;
  const toX = Math.min(side - 1, Math.max(0, Math.floor((x * side) / canvasSize)));
  const toY = Math.min(side - 1, Math.max(0, Math.floor((y * side) / canvasSize)));
  const fromX = cells.at(-2);
  const fromY = cells.at(-1);
  if (fromX === undefined || fromY === undefined) return [toX, toY];
  if (fromX === toX && fromY === toY) return cells;

  // One dot at a time towards the one the pen is on now, keeping as near the
  // straight way there as whole dots allow (Bresenham's line).
  const across = Math.abs(toX - fromX);
  const down = Math.abs(toY - fromY);
  const stepX = Math.sign(toX - fromX);
  const stepY = Math.sign(toY - fromY);
  const next = [...cells];
  let atX = fromX;
  let atY = fromY;
  let lean = across - down;
  // Every turn of this goes a dot across, a dot down, or both.
  for (let left = across + down; left > 0 && (atX !== toX || atY !== toY); left--) {
    const twice = 2 * lean;
    if (twice > -down) {
      lean -= down;
      atX += stepX;
    }
    if (twice < across) {
      lean += across;
      atY += stepY;
    }
    next.push(atX, atY);
  }
  return next;
}

/** Which dot of the grid a column and a row are: the rows counted one after another. */
function dotAt(x: number, y: number): number {
  return y * LINE_SPEC.dotsPerSide + x;
}

/** The dots in a list, each once, as `dotAt` numbers them. A place off the grid is no dot. */
function dotsIn(cells: readonly number[]): Set<number> {
  const side = LINE_SPEC.dotsPerSide;
  const dots = new Set<number>();
  for (let i = 0; i < cells.length; i += 2) {
    const x = cells[i] ?? -1;
    // A column with no row after it is on no row of the grid.
    const y = cells[i + 1] ?? -1;
    if (!Number.isInteger(x) || !Number.isInteger(y)) continue;
    if (x >= 0 && y >= 0 && x < side && y < side) dots.add(dotAt(x, y));
  }
  return dots;
}

/** The other way: dots as they are stored, row by row, and left to right along each. */
function cellsOf(dots: ReadonlySet<number>): number[] {
  const side = LINE_SPEC.dotsPerSide;
  return [...dots].sort((a, b) => a - b).flatMap((dot) => [dot % side, Math.floor(dot / side)]);
}

// ---------------------------------------------------------------------------
// From pen down to pen up
// ---------------------------------------------------------------------------

/**
 * What the pen has made since it went down: the points of a line, as `lineTo`
 * builds them, the same with a width for each point, or the dots it has been
 * on, as `dotsTo` builds them.
 *
 * Which of the three it is, is settled as the pen goes down, and is not read
 * off the tool again as it is lifted. The tool in hand can change in between
 * (a finger on a button while the pen is down), and the points of a line are
 * not dots.
 *
 * A brush has widths and not pressures: whole numbers, as a stroke stores
 * them. What the pen reported is gone once `trailTo` has made a width of it.
 */
export type Trail =
  | { kind: "line"; points: readonly number[] }
  | { kind: "brush"; points: readonly number[]; widths: readonly number[] }
  | { kind: "dots"; cells: readonly number[] };

/**
 * The trail a tool begins as it goes down, with nothing in it yet, or null
 * for a tool that leaves none. `hasDots` is whether there are dots on the
 * part being drawn on, and `pressed` whether the pointer says how hard it is
 * pressed (`saysHowHard`).
 */
export function trailFor(tool: Tool, hasDots: boolean, pressed: boolean): Trail | null {
  if (tool === "dots") return { kind: "dots", cells: [] };
  // The eraser clears dots where it has been. Lines it takes away as it
  // touches them, so on a part with no dots it has nothing to remember.
  if (tool === "eraser") return hasDots ? { kind: "dots", cells: [] } : null;
  // A fill has no width for a pressure to change.
  if (tool === "pen" && pressed) return { kind: "brush", points: [], widths: [] };
  return { kind: "line", points: [] };
}

/**
 * The trail gone on to a place, in canvas units. A move that adds nothing
 * hands back the very trail it was given, as `lineTo` and `dotsTo` do.
 *
 * `pressure` is how hard the pointer says it is pressed there, and `widest`
 * the width in hand. Only a brush has a use for them: its new point is as
 * wide as `widthUnder` makes of the two.
 */
export function trailTo(
  trail: Trail,
  x: number,
  y: number,
  canvasSize: number,
  pressure: number,
  widest: number,
): Trail {
  if (trail.kind === "dots") {
    const cells = dotsTo(trail.cells, x, y, canvasSize);
    return cells === trail.cells ? trail : { kind: "dots", cells };
  }
  const points = lineTo(trail.points, x, y, canvasSize);
  if (trail.kind === "line") return points === trail.points ? trail : { kind: "line", points };

  const width = widthUnder(pressure, widest);
  if (points !== trail.points) return { kind: "brush", points, widths: [...trail.widths, width] };
  // No new point: the place is not one, or the pen is still on the point it
  // was on. A pen can be pressed harder without moving, and the point is then
  // as wide as the pen has drawn there at its widest.
  const last = trail.widths.at(-1);
  const stayed = Number.isFinite(x) && Number.isFinite(y);
  if (!stayed || last === undefined || width <= last) return trail;
  return { kind: "brush", points, widths: [...trail.widths.slice(0, -1), width] };
}

/** How many stretches of a brush under the pen are outlined together. */
const PIECE = 64;

/**
 * The outlines that show a brush while it is being drawn: one for every
 * `PIECE` stretches of it, each as `brushOutline` makes it. A piece begins on
 * the point the one before it ends on, so together they cover the whole line.
 *
 * The outline of a whole line is work for every point of it, and a pen
 * reports more than a hundred times a second. In pieces, a move is work for
 * the last piece alone. `before` is what this gave for the same line when it
 * was shorter: none of its pieces but the last can change any more, and they
 * are handed back as they are.
 *
 * Only for showing. What is saved is the one outline `toRenderable` makes of
 * the thinned line.
 */
export function outlinesInPieces(
  points: readonly number[],
  widths: readonly number[],
  before: readonly (readonly number[])[],
): readonly (readonly number[])[] {
  const last = widths.length - 1;
  const pieces: (readonly number[])[] = [];
  for (let from = 0; from < last || (from === 0 && last === 0); from += PIECE) {
    const to = Math.min(from + PIECE, last);
    const had = before[pieces.length];
    // The last piece of `before` ended on the last point there was, and that
    // point could still grow wider.
    const done = had !== undefined && pieces.length < before.length - 1;
    pieces.push(
      done ? had : brushOutline(points.slice(2 * from, 2 * to + 2), widths.slice(from, to + 1)),
    );
  }
  return pieces;
}

/** The stroke the tool in hand makes of a line, or undefined if it makes none. */
function strokeOf(state: PenState, line: readonly number[]): Stroke | undefined {
  const tool = toolInHand(state);
  const points = thinned(line, TOLERANCE);
  if (tool === "pen" && points.length >= 2) {
    return { kind: "line", colour: state.colour, width: state.width, points };
  }
  // A fill is the inside of its line. Fewer than three points have no inside.
  if (tool === "fill" && points.length >= 6) {
    return { kind: "fill", colour: state.colour, points };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Changing the drawing
// ---------------------------------------------------------------------------

/** The state with other strokes on the part being drawn on, as a change that can be taken back. */
function withStrokes(state: PenState, strokes: readonly Stroke[]): PenState {
  const parts = state.parts.map((part) =>
    part.slot === state.slot ? { slot: part.slot, strokes } : part,
  );
  return { ...state, parts, past: [...state.past, state.parts].slice(-HISTORY), future: [] };
}

/**
 * The pen is lifted: the line it drew becomes a stroke, on top of the others
 * on the part being drawn on.
 *
 * `line` is what `lineTo` built. A line the tool in hand makes nothing of — a
 * fill with no inside, anything at all under the eraser or the dot pen —
 * changes nothing.
 */
export function draw(state: PenState, line: readonly number[]): PenState {
  const stroke = strokeOf(state, line);
  if (stroke === undefined) return state;
  return withStrokes(state, [...currentStrokes(state), stroke]);
}

/**
 * The pen is lifted, and it said how hard it was pressed: the line it drew
 * becomes a stroke as wide at each point as the pen drew there, on top of the
 * others on the part being drawn on.
 *
 * `points` and `widths` are what `trailTo` built: a width for every point.
 * Only the pen makes a brush. With any other tool in hand by now, or with no
 * points, or with widths that are not one for each point, nothing changes.
 *
 * A line that came out as wide all along is stored as a line. That says the
 * same in fewer numbers, and a line is drawn as it is, with no outline to
 * work out.
 */
export function drawBrush(
  state: PenState,
  points: readonly number[],
  widths: readonly number[],
): PenState {
  if (toolInHand(state) !== "pen") return state;
  if (points.length !== 2 * widths.length) return state;
  const thin = thinnedBrush(points, widths, TOLERANCE);
  const [first] = thin.widths;
  if (first === undefined) return state;
  const stroke: Stroke = thin.widths.every((width) => width === first)
    ? { kind: "line", colour: state.colour, width: first, points: thin.points }
    : { kind: "brush", colour: state.colour, points: thin.points, widths: thin.widths };
  return withStrokes(state, [...currentStrokes(state), stroke]);
}

/**
 * The pen is lifted, and these are the dots it went over, as `dotsTo` built
 * them. With the dot pen in hand they are painted in the colour in hand, on
 * top of what is on the part being drawn on. With the eraser in hand they
 * are cleared. Any other tool makes nothing of them.
 *
 * A dot is one colour: `parseSkin` refuses a part that has one twice. So
 * painting a dot takes it out of every other stroke of dots on the part.
 * That is also what lets the new dots join a stroke that is already there:
 * the strokes of dots that nothing else was drawn after do not overlap, so
 * which of them came first makes no difference, and the one in the colour in
 * hand takes the new dots in. A thousand dots put down one at a time are
 * then one stroke for each colour, not a thousand.
 *
 * Painting what is already there, and clearing where there are no dots,
 * changes nothing and leaves nothing to take back.
 */
export function goOver(state: PenState, cells: readonly number[]): PenState {
  const tool = toolInHand(state);
  if (tool !== "dots" && tool !== "eraser") return state;
  const over = dotsIn(cells);
  if (over.size === 0) return state;

  const strokes = currentStrokes(state);
  let into = -1;
  if (tool === "dots") {
    for (let i = strokes.length - 1; i >= 0 && strokes[i]?.kind === "dots"; i--) {
      if (strokes[i]?.colour !== state.colour) continue;
      into = i;
      break;
    }
  }

  let changed = false;
  const next: Stroke[] = [];
  strokes.forEach((stroke, i) => {
    if (stroke.kind !== "dots") {
      next.push(stroke);
      return;
    }
    const had = dotsIn(stroke.cells);
    const has = new Set(had);
    for (const each of over) {
      if (i === into) has.add(each);
      else has.delete(each);
    }
    // Only added to, or only taken from: the same size is the same dots.
    if (has.size === had.size) {
      next.push(stroke);
      return;
    }
    changed = true;
    if (has.size > 0) next.push({ kind: "dots", colour: stroke.colour, cells: cellsOf(has) });
  });
  if (tool === "dots" && into === -1) {
    changed = true;
    next.push({ kind: "dots", colour: state.colour, cells: cellsOf(over) });
  }
  return changed ? withStrokes(state, next) : state;
}

/** Whether a point is inside the outline a fill's points make (even-odd). */
function isInside(points: readonly number[], x: number, y: number): boolean {
  const count = points.length / 2;
  let inside = false;
  for (let i = 0, j = count - 1; i < count; j = i, i++) {
    const xi = points[2 * i] ?? 0;
    const yi = points[2 * i + 1] ?? 0;
    const xj = points[2 * j] ?? 0;
    const yj = points[2 * j + 1] ?? 0;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * How far a point is outside a stretch of a brush: the circles from one point
 * of it to the next, whose radius goes evenly from `ar` to `br`. Nought on
 * the edge, and less inside.
 */
function outsideStretch(
  x: number,
  y: number,
  ax: number,
  ay: number,
  ar: number,
  bx: number,
  by: number,
  br: number,
): number {
  const length = Math.hypot(bx - ax, by - ay);
  // A circle at one end that reaches round the one at the other end holds
  // every circle between them as well. So does either of two in one place.
  if (Math.abs(br - ar) >= length) {
    return br > ar ? Math.hypot(x - bx, y - by) - br : Math.hypot(x - ax, y - ay) - ar;
  }
  const ux = (bx - ax) / length;
  const uy = (by - ay) / length;
  const along = (x - ax) * ux + (y - ay) * uy;
  const aside = Math.abs((x - ax) * uy - (y - ay) * ux);
  const slope = (br - ar) / length;
  // The circle nearest the point is not the one abreast of it. Where the
  // stretch widens it is one further on, which reaches back: as much further
  // as the point is aside, times how steeply the edge leans away.
  const lean = slope / Math.sqrt(1 - slope * slope);
  const at = Math.min(length, Math.max(0, along + aside * lean));
  return Math.hypot(along - at, aside) - (ar + slope * at);
}

/**
 * Whether the eraser, `reach` wide around a point, is on a stroke.
 *
 * A line is touched anywhere on its width, and so is a brush, on the width
 * it has there. A fill is touched anywhere inside it. The curve drawn through
 * the points is taken to be the straight stretches between them: an eraser
 * does not need to tell the two apart.
 *
 * Dots are never touched in this sense. They are not taken away whole: the
 * eraser clears them one at a time, where it went (`goOver`).
 */
export function touches(stroke: Stroke, x: number, y: number, reach: number): boolean {
  if (stroke.kind === "dots") return false;
  const { points } = stroke;
  const count = points.length / 2;
  const px = (i: number) => points[2 * (i % count)] ?? 0;
  const py = (i: number) => points[2 * (i % count) + 1] ?? 0;

  if (stroke.kind === "brush") {
    const half = (i: number) => (stroke.widths[i] ?? 0) / 2;
    if (count === 1) return Math.hypot(px(0) - x, py(0) - y) <= reach + half(0);
    for (let i = 0; i < count - 1; i++) {
      const j = i + 1;
      if (outsideStretch(x, y, px(i), py(i), half(i), px(j), py(j), half(j)) <= reach) return true;
    }
    return false;
  }

  const near = reach + (stroke.kind === "line" ? stroke.width / 2 : 0);
  if (count === 1) return Math.hypot(px(0) - x, py(0) - y) <= near;
  // A fill has one more stretch than a line: the one that closes it.
  const stretches = stroke.kind === "fill" ? count : count - 1;
  for (let i = 0; i < stretches; i++) {
    if (distanceToStretch(x, y, px(i), py(i), px(i + 1), py(i + 1)) <= near) return true;
  }
  return stroke.kind === "fill" && isInside(points, x, y);
}

/**
 * The eraser is on a point: every line, brush and fill of the part being
 * drawn on that it touches there is taken away, whole. Touching nothing
 * changes nothing, and leaves nothing to take back.
 */
export function eraseAt(state: PenState, x: number, y: number, reach: number): PenState {
  const strokes = currentStrokes(state);
  const left = strokes.filter((stroke) => !touches(stroke, x, y, reach));
  return left.length === strokes.length ? state : withStrokes(state, left);
}

/** Takes every stroke off the part being drawn on. */
export function clearPart(state: PenState): PenState {
  return currentStrokes(state).length === 0 ? state : withStrokes(state, []);
}

/** Takes the last change to the drawing back. */
export function undo(state: PenState): PenState {
  const before = state.past.at(-1);
  if (before === undefined) return state;
  return {
    ...state,
    parts: before,
    past: state.past.slice(0, -1),
    future: [...state.future, state.parts],
  };
}

/**
 * Puts back what `undo` took back. There is something to put back only until
 * the drawing is changed some other way.
 */
export function redo(state: PenState): PenState {
  const after = state.future.at(-1);
  if (after === undefined) return state;
  return {
    ...state,
    parts: after,
    past: [...state.past, state.parts],
    future: state.future.slice(0, -1),
  };
}

/** A key that was pressed, as far as a shortcut cares. */
export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/**
 * What a key press asks for: Ctrl+Z takes back, Ctrl+Y and Ctrl+Shift+Z put
 * back. The command key counts as Ctrl.
 */
export function shortcutOf(press: KeyPress): "undo" | "redo" | null {
  if (!press.ctrlKey && !press.metaKey) return null;
  const key = press.key.toLowerCase();
  if (key === "z") return press.shiftKey ? "redo" : "undo";
  if (key === "y") return "redo";
  return null;
}

// ---------------------------------------------------------------------------
// In and out
// ---------------------------------------------------------------------------

/** The state as a skin: what is sent to the API. */
export function toSkin(state: PenState): LineSkin {
  return {
    formatVersion: 2,
    name: state.name.trim(),
    rig: state.rig,
    palette: state.palette.map(({ id, hex }) => ({ id, hex })),
    parts: state.parts.map(({ slot, strokes }) => ({ slot, strokes })),
  };
}

/**
 * The editor, opened on a skin that was saved. There is nothing to take back:
 * how the drawing came to be was never stored.
 *
 * `id` is the skin it is to be saved in the place of. Without one, what is
 * saved is a new skin.
 */
export function fromSkin(skin: LineSkin, id: string | null = null): PenState {
  const { name, palette, parts } = skin;
  return { ...newPen(skin.rig), keeping: { id }, name, palette, parts };
}

/** The drawing as it will be drawn once it is saved. */
export function drawn(state: PenState): RenderableLineSkin {
  return toRenderable(toSkin(state));
}

/**
 * How much of the room a skin has is taken, from 0 to 1 — and beyond, when
 * the drawing is too large to be stored. Counted the way the server counts:
 * the bytes of the skin as JSON.
 */
export function fullness(state: PenState): number {
  return bytesOf(toSkin(state)) / SKIN_SPEC.maxBytes;
}

/** How large a skin is, counted the way the server counts: the bytes of it as JSON. */
function bytesOf(skin: LineSkin): number {
  return new TextEncoder().encode(JSON.stringify(skin)).length;
}

/**
 * Why the drawing cannot be saved as it is, or null when it can. The server
 * takes a skin with nothing drawn; the editor does not send one, because
 * nobody means to wear nothing.
 */
export function whyNotSaved(state: PenState): "no_name" | "nothing_drawn" | "too_large" | null {
  if (isBlank(state)) return "nothing_drawn";
  if (state.name.trim() === "") return "no_name";
  if (fullness(state) > 1) return "too_large";
  return null;
}

// ---------------------------------------------------------------------------
// Between visits
// ---------------------------------------------------------------------------

/**
 * Where the browser keeps a drawing in progress: one for each who draws in this browser, by
 * their id. The first person's is where it was while there was nobody else,
 * so what they were drawing then is still there.
 */
export function draftKey(me: string): string {
  return me === FIRST_PERSON_ID ? "mba:pen-draft" : `mba:pen-draft:${me}`;
}

/**
 * The name a drawing is kept under. A skin has to have a name (`parseSkin`),
 * and a drawing that is not finished may have none yet. The name typed so
 * far is kept beside the skin.
 */
const UNNAMED = "-";

/**
 * The editor as text, to be kept while the page is closed: the drawing as the
 * skin it would be sent as, the name typed so far, which skin is being
 * mended, and what is in hand. Null when the drawing is too large for
 * `fromDraft` to take back.
 *
 * What can be taken back and put back is not kept. It is a copy of the
 * drawing for every change, up to `HISTORY` of them.
 */
export function toDraft(state: PenState): string | null {
  const skin: LineSkin = { ...toSkin(state), name: UNNAMED };
  if (bytesOf(skin) > SKIN_SPEC.maxBytes) return null;
  return JSON.stringify({
    mending: state.keeping.id,
    name: state.name,
    skin,
    slot: state.slot,
    tool: state.tool,
    erasing: state.erasing,
    colour: state.colour,
    width: state.width,
  });
}

/** The characters an id is made of, and no more of them than there would be (as in route.ts). */
const ID = /^[0-9a-f-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * The editor as `toDraft` wrote it out, or null if the text is not a drawing.
 *
 * The text has been where the program cannot see what happens to it, so it
 * is read as anything from outside is. The drawing goes through `parseSkin`:
 * its colours end up in the page's CSS. The name and what is in hand go
 * through the operations that take them from the screen, which keep only
 * what can be chosen there. The id of the skin that is being mended goes into
 * the address of a request, so it has to look like one. Whether there is such
 * a skin, and whose it is, is asked by the server when the drawing is saved.
 */
export function fromDraft(text: string): PenState | null {
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(kept)) return null;
  const { mending, name, skin, slot, tool, erasing, colour, width } = kept;
  const drawing = parseSkin(skin);
  if (!drawing.ok || drawing.value.formatVersion !== 2) return null;

  const id = typeof mending === "string" && ID.test(mending) ? mending : null;
  let state = rename(fromSkin(drawing.value, id), typeof name === "string" ? name : "");
  const part = state.parts.find((each) => each.slot === slot);
  if (part !== undefined) state = selectPart(state, part.slot);
  // Each of the next three puts the eraser down, and a width takes the pen
  // up. In this order, none undoes one before it.
  if (typeof colour === "number") state = pickColour(state, colour);
  if (typeof width === "number") state = pickWidth(state, width);
  const inHand = DRAWING_TOOLS.find((each) => each === tool);
  if (inHand !== undefined) state = pickTool(state, inHand);
  return erasing === true ? pickTool(state, "eraser") : state;
}
