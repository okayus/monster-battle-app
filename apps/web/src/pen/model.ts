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

import { LINE_SPEC, RIGS, SKIN_SPEC, toRenderable } from "@mba/sprite";
import type {
  LinePart,
  LineSkin,
  PaletteEntry,
  RenderableLineSkin,
  RigId,
  RigSlot,
  Stroke,
} from "@mba/sprite";

export type Tool = "pen" | "fill" | "dots" | "eraser";

/** A tool that puts something on the sheet: every one but the eraser. */
export type DrawingTool = Exclude<Tool, "eraser">;

/** The widths a line can be drawn in, in canvas units. */
export const WIDTHS = [8, 16, 32, 64] as const;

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
  /** How wide the pen draws. One of `WIDTHS`. */
  width: number;
  /** What `parts` was before each change that can be taken back, oldest first. */
  past: readonly Parts[];
  /** What was taken back and can be put back, the latest last. */
  future: readonly Parts[];
}

export function newPen(rig: RigId = "humanoid"): PenState {
  return {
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

/** How far a point is from the stretch between two others. */
function distanceToStretch(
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
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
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
      const away = distanceToStretch(x(i), y(i), x(from), y(from), x(to), y(to));
      if (away > most) {
        most = away;
        farthest = i;
      }
    }
    if (farthest === -1) continue;
    keep[farthest] = true;
    undecided.push([from, farthest], [farthest, to]);
  }

  const kept: number[] = [];
  for (let i = 0; i < count; i++) {
    if (keep[i] === true) kept.push(x(i), y(i));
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
 * builds them, or the dots it has been on, as `dotsTo` does.
 *
 * Which of the two it is, is settled as the pen goes down, and is not read
 * off the tool again as it is lifted. The tool in hand can change in between
 * (a finger on a button while the pen is down), and the points of a line are
 * not dots.
 */
export type Trail =
  | { kind: "line"; points: readonly number[] }
  | { kind: "dots"; cells: readonly number[] };

/**
 * The trail a tool begins as it goes down, with nothing in it yet, or null
 * for a tool that leaves none. `hasDots` is whether there are dots on the
 * part being drawn on.
 */
export function trailFor(tool: Tool, hasDots: boolean): Trail | null {
  if (tool === "dots") return { kind: "dots", cells: [] };
  // The eraser clears dots where it has been. Lines it takes away as it
  // touches them, so on a part with no dots it has nothing to remember.
  if (tool === "eraser") return hasDots ? { kind: "dots", cells: [] } : null;
  return { kind: "line", points: [] };
}

/**
 * The trail gone on to a place, in canvas units. A move that adds nothing
 * hands back the very trail it was given, as `lineTo` and `dotsTo` do.
 */
export function trailTo(trail: Trail, x: number, y: number, canvasSize: number): Trail {
  if (trail.kind === "dots") {
    const cells = dotsTo(trail.cells, x, y, canvasSize);
    return cells === trail.cells ? trail : { kind: "dots", cells };
  }
  const points = lineTo(trail.points, x, y, canvasSize);
  return points === trail.points ? trail : { kind: "line", points };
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
      into = -1;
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
      else if (tool === "eraser") has.delete(each);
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
  return changed || tool === "eraser" ? withStrokes(state, next) : state;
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
 * Whether the eraser, `reach` wide around a point, is on a stroke.
 *
 * A line is touched anywhere on its width. A fill is touched anywhere inside
 * it. The curve drawn through the points is taken to be the straight
 * stretches between them: an eraser does not need to tell the two apart.
 *
 * Dots are never touched in this sense. They are not taken away whole: the
 * eraser clears them one at a time, where it went (`goOver`).
 */
export function touches(stroke: Stroke, x: number, y: number, reach: number): boolean {
  if (stroke.kind === "dots") return false;
  const { points } = stroke;
  const count = points.length / 2;
  const near = reach + (stroke.kind === "line" ? stroke.width / 2 : 0);
  const px = (i: number) => points[2 * (i % count)] ?? 0;
  const py = (i: number) => points[2 * (i % count) + 1] ?? 0;

  if (count === 1) return Math.hypot(px(0) - x, py(0) - y) <= near;
  // A fill has one more stretch than a line: the one that closes it.
  const stretches = stroke.kind === "fill" ? count : count - 1;
  for (let i = 0; i < stretches; i++) {
    if (distanceToStretch(x, y, px(i), py(i), px(i + 1), py(i + 1)) <= near) return true;
  }
  return stroke.kind === "fill" && isInside(points, x, y);
}

/**
 * The eraser is on a point: every line and fill of the part being drawn on
 * that it touches there is taken away, whole. Touching nothing changes
 * nothing, and leaves nothing to take back.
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
 */
export function fromSkin(skin: LineSkin): PenState {
  return { ...newPen(skin.rig), name: skin.name, palette: skin.palette, parts: skin.parts };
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
  const bytes = new TextEncoder().encode(JSON.stringify(toSkin(state))).length;
  return bytes / SKIN_SPEC.maxBytes;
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
