/**
 * Making a stage: everything the stage editor knows, and every way it
 * changes, as pure functions.
 *
 * The stage in hand can always be played. Whatever is done to it here,
 * nothing is put where a run starts, and what is put on the stage is in an
 * empty square. All that `checkStage` in `@mba/core` can still ask for is
 * words: a name, and something to say in every line of the script. The editor
 * keeps to the rules while the stage is drawn, so that nobody is told
 * afterwards. It is not a defence. A stage that is sent is checked again by
 * the server, and that check is the one that counts.
 *
 * A square holds one thing: what it is made of, or the start, or the goal, or
 * an enemy, or the friend. Putting one there takes away what the square was
 * made of, and an enemy. It does not take away the other three. A stage has
 * to have a start and a goal, and the friend has a script, which is work to
 * write: each of them stays until it is moved with its own brush.
 */

import { STAGE_LIMITS, STAGE_TILE_KINDS, checkStage, startSquares } from "@mba/core";
import type { Position, Stage, StageDesign, StageError, StageTileKind } from "@mba/core";

import { keptUnder } from "../keeping.js";
import type { Keeping } from "../keeping.js";
import { VIEW_TILES, widestView } from "../stage/model.js";
import { GREETING, edited } from "./script.js";
import type { ScriptEdit } from "./script.js";

// ---------------------------------------------------------------------------
// What is held
// ---------------------------------------------------------------------------

/** What a press on a square does: makes it of a kind, or puts one of the four things there. */
export type Brush = StageTileKind | "start" | "goal" | "enemy" | "friend";

/** Every brush, in the order they are offered: the kinds a square is made of, then what is put on one. */
export const BRUSHES: readonly Brush[] = [...STAGE_TILE_KINDS, "start", "goal", "enemy", "friend"];

export interface Making {
  /** The stage that is being mended, or none for one that has not been kept. */
  keeping: Keeping;
  name: string;
  stage: Stage;
  brush: Brush;
  /** The first column of the stage that the editor shows. The rest of what it shows follows. */
  from: number;
  /**
   * How many columns the editor shows at once: as many whole ones as the
   * window has room for, and no more than a stage is played through.
   */
  across: number;
}

/** How tall a stage that is begun here is: as tall as the one that comes with the game. */
export const NEW_HEIGHT = 12;

/** How wide it is, and how many columns are added to a stage or taken from it at a time. */
export const NEW_WIDTH = 32;
export const WIDTH_STEP = 8;

/** A stage is not made narrower than the view that shows it. */
export const NARROWEST = VIEW_TILES;

/** How many rows of ground a stage begins with, and so does every column that is added to one. */
const FLOOR_ROWS = 2;

/** What a square in a row is made of before anything is drawn: ground at the bottom, and nothing over it. */
function untouched(row: number, height: number): StageTileKind {
  return row >= height - FLOOR_ROWS ? "ground" : "empty";
}

/** A stage to begin from: flat ground, with the start near one end and the goal near the other. */
export function newStage(): Making {
  const tiles: StageTileKind[] = [];
  for (let row = 0; row < NEW_HEIGHT; row++) {
    for (let column = 0; column < NEW_WIDTH; column++) tiles.push(untouched(row, NEW_HEIGHT));
  }
  const standing = NEW_HEIGHT - FLOOR_ROWS - 1;
  return {
    keeping: { id: null },
    name: "あたらしいステージ",
    stage: {
      width: NEW_WIDTH,
      height: NEW_HEIGHT,
      tiles,
      start: { x: 2, y: standing },
      goal: { x: NEW_WIDTH - 3, y: standing },
      enemies: [],
    },
    brush: "ground",
    from: 0,
    across: VIEW_TILES,
  };
}

// ---------------------------------------------------------------------------
// The stage, and how it changes
// ---------------------------------------------------------------------------

function same(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

function inside(stage: Stage, at: Position): boolean {
  return (
    Number.isInteger(at.x) &&
    Number.isInteger(at.y) &&
    at.x >= 0 &&
    at.x < stage.width &&
    at.y >= 0 &&
    at.y < stage.height
  );
}

/** The squares of the stage that a player starting at `start` is in. */
function roomAt(start: Position): Position[] {
  return startSquares(start).filter((square) => square.y >= 0);
}

/** The three things that stay where they are until they are moved, each with its own brush. */
type Fixture = "start" | "goal" | "friend";

const FIXTURES: readonly Fixture[] = ["start", "goal", "friend"];

/** The squares one of the three is in: none for the friend, on a stage that has none. */
function squaresOf(stage: Stage, fixture: Fixture): readonly Position[] {
  switch (fixture) {
    case "start":
      return roomAt(stage.start);
    case "goal":
      return [stage.goal];
    case "friend":
      return stage.friend === undefined ? [] : [stage.friend.at];
  }
}

/** Whether one of the three is in any of these squares, leaving out the one that is being moved. */
function isTaken(stage: Stage, squares: readonly Position[], moving?: Fixture): boolean {
  return FIXTURES.some(
    (fixture) =>
      fixture !== moving &&
      squaresOf(stage, fixture).some((taken) => squares.some((square) => same(square, taken))),
  );
}

/** Top to bottom and, in a row, left to right: the order a stage's enemies are numbered in. */
function inReadingOrder(squares: readonly Position[]): Position[] {
  return [...squares].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** The stage with nothing in these squares: nothing they are made of, and no enemy. */
function cleared(stage: Stage, squares: readonly Position[]): Stage {
  const tiles = stage.tiles.slice();
  for (const square of squares) tiles[square.y * stage.width + square.x] = "empty";
  const enemies = stage.enemies.filter((enemy) => !squares.some((square) => same(square, enemy)));
  return { ...stage, tiles, enemies };
}

/**
 * The stage with one square made of `kind`. An enemy that was there is gone:
 * rubbing a square out rubs out what stood in it.
 *
 * Where the start, the goal or the friend is, the square is left as it is. It
 * is free once they are moved.
 */
function painted(stage: Stage, at: Position, kind: StageTileKind): Stage {
  if (isTaken(stage, [at])) return stage;
  const index = at.y * stage.width + at.x;
  const stoodThere = stage.enemies.some((enemy) => same(enemy, at));
  if (stage.tiles[index] === kind && !stoodThere) return stage;
  const tiles = stage.tiles.slice();
  tiles[index] = kind;
  return {
    ...stage,
    tiles,
    enemies: stoodThere ? stage.enemies.filter((enemy) => !same(enemy, at)) : stage.enemies,
  };
}

/** The stage with the run starting in a square, and room made there for the player. */
function startMoved(stage: Stage, at: Position): Stage {
  const room = roomAt(at);
  if (same(stage.start, at) || isTaken(stage, room, "start")) return stage;
  return { ...cleared(stage, room), start: at };
}

/** The stage with the goal in a square, and nothing else in it. */
function goalMoved(stage: Stage, at: Position): Stage {
  if (same(stage.goal, at) || isTaken(stage, [at], "goal")) return stage;
  return { ...cleared(stage, [at]), goal: at };
}

/**
 * The stage with the friend in a square, and nothing else in it. A stage has
 * one at the most: one who is there already goes to the square, and what they
 * say goes with them.
 */
function friendMoved(stage: Stage, at: Position): Stage {
  const { friend } = stage;
  if ((friend !== undefined && same(friend.at, at)) || isTaken(stage, [at], "friend")) return stage;
  return { ...cleared(stage, [at]), friend: { at, script: friend?.script ?? GREETING } };
}

/**
 * The stage with an enemy put in a square, or with the one that was there
 * taken away. No more than a stage may have.
 */
function enemyToggled(stage: Stage, at: Position): Stage {
  if (stage.enemies.some((enemy) => same(enemy, at))) {
    return { ...stage, enemies: stage.enemies.filter((enemy) => !same(enemy, at)) };
  }
  if (isTaken(stage, [at]) || stage.enemies.length >= STAGE_LIMITS.maxEnemies) return stage;
  const made = cleared(stage, [at]);
  return { ...made, enemies: inReadingOrder([...made.enemies, at]) };
}

/** Whether a stage has room to grow by a step. */
export function canWiden(stage: Stage): boolean {
  return stage.width + WIDTH_STEP <= STAGE_LIMITS.maxWidth;
}

/**
 * Whether a step can be taken off the right end of a stage: it stays as wide
 * as the view, and the start, the goal and the friend are not in the part
 * that goes. Those are moved first. Everything else in that part goes with it.
 */
export function canNarrow(stage: Stage): boolean {
  const width = stage.width - WIDTH_STEP;
  return (
    width >= NARROWEST &&
    FIXTURES.every((fixture) => squaresOf(stage, fixture).every((square) => square.x < width))
  );
}

/** The stage as wide as `width`: columns added at the right end as a new stage has them, or taken from it. */
function resized(stage: Stage, width: number): Stage {
  const tiles: StageTileKind[] = [];
  for (let row = 0; row < stage.height; row++) {
    for (let column = 0; column < width; column++) {
      const was = column < stage.width ? stage.tiles[row * stage.width + column] : undefined;
      tiles.push(was ?? untouched(row, stage.height));
    }
  }
  return { ...stage, width, tiles, enemies: stage.enemies.filter((enemy) => enemy.x < width) };
}

// ---------------------------------------------------------------------------
// The state, and how it changes
// ---------------------------------------------------------------------------

/** The last column the editor can begin its view at: with the right end of the stage at the view's. */
export function farthest({ stage, across }: Pick<Making, "stage" | "across">): number {
  return stage.width - across;
}

function keptInView(from: number, stage: Stage, across: number): number {
  return Math.min(stage.width - across, Math.max(0, Math.round(from)));
}

export type MakeEvent =
  | { kind: "named"; name: string }
  | { kind: "brush_picked"; brush: Brush }
  /** A square was pressed, or the pointer was drawn across it while pressed. */
  | { kind: "pressed"; at: Position }
  /** What the friend says was changed, a line or a word at a time. */
  | { kind: "script_edited"; edit: ScriptEdit }
  /** The friend was taken off the stage, and what they say with them. */
  | { kind: "friend_removed" }
  /** The view was slid along the stage, to begin at a column. */
  | { kind: "looked_at"; from: number }
  /** The window was measured: it has room for this many columns, which need not be a whole number. */
  | { kind: "fitted"; columns: number }
  | { kind: "widened" }
  | { kind: "narrowed" }
  | { kind: "started_anew" }
  /** What was in hand as this has been kept, under this id. */
  | { kind: "kept"; saved: Keeping; id: string }
  /**
   * A stage that was kept was opened, to be drawn on in place of the one in
   * hand. `id` is the stage it is to be kept in the place of, or null for one
   * that is to be a new stage.
   */
  | { kind: "opened"; design: StageDesign; id: string | null };

/**
 * The next state. When nothing changes it is the state it was given, the very
 * object: a drag over squares that are already painted is not news.
 */
export function made(state: Making, event: MakeEvent): Making {
  switch (event.kind) {
    case "named":
      return { ...state, name: event.name.slice(0, STAGE_LIMITS.maxNameLength) };
    case "brush_picked":
      return event.brush === state.brush ? state : { ...state, brush: event.brush };
    case "pressed": {
      if (!inside(state.stage, event.at)) return state;
      const stage =
        state.brush === "start"
          ? startMoved(state.stage, event.at)
          : state.brush === "goal"
            ? goalMoved(state.stage, event.at)
            : state.brush === "enemy"
              ? enemyToggled(state.stage, event.at)
              : state.brush === "friend"
                ? friendMoved(state.stage, event.at)
                : painted(state.stage, event.at, state.brush);
      return stage === state.stage ? state : { ...state, stage };
    }
    case "script_edited": {
      const { friend } = state.stage;
      if (friend === undefined) return state;
      const script = edited(friend.script, event.edit);
      if (script === friend.script) return state;
      return { ...state, stage: { ...state.stage, friend: { ...friend, script } } };
    }
    case "friend_removed":
      if (state.stage.friend === undefined) return state;
      return { ...state, stage: { ...state.stage, friend: undefined } };
    case "looked_at": {
      // Read off the page, so it can be anything. Only a column there is counts.
      if (!Number.isFinite(event.from)) return state;
      const from = keptInView(event.from, state.stage, state.across);
      return from === state.from ? state : { ...state, from };
    }
    case "fitted": {
      if (!Number.isFinite(event.columns)) return state;
      // Whole columns: half a square cannot be pressed. One at the least, so there is something to press.
      const across = Math.min(widestView(state.stage), Math.max(1, Math.floor(event.columns)));
      if (across === state.across) return state;
      // With room for more, the view may have been looking past the end.
      return { ...state, across, from: keptInView(state.from, state.stage, across) };
    }
    case "widened": {
      if (!canWiden(state.stage)) return state;
      const stage = resized(state.stage, state.stage.width + WIDTH_STEP);
      // To the end that grew: what was added is what there is to draw on.
      return { ...state, stage, from: farthest({ stage, across: state.across }) };
    }
    case "narrowed": {
      if (!canNarrow(state.stage)) return state;
      const stage = resized(state.stage, state.stage.width - WIDTH_STEP);
      return { ...state, stage, from: keptInView(state.from, stage, state.across) };
    }
    case "started_anew":
      // The window is the size it was.
      return { ...newStage(), across: state.across };
    case "kept":
      return keptUnder(state, event.saved, event.id);
    case "opened": {
      // Field by field: what comes with a kept stage beside the stage, whose it is for one, stays behind.
      const { design, id } = event;
      const stage: Stage = {
        width: design.width,
        height: design.height,
        tiles: design.tiles,
        start: design.start,
        goal: design.goal,
        // A stage need not have been made here, and its enemies can be in any order.
        enemies: inReadingOrder(design.enemies),
        friend: design.friend,
      };
      // The brush in hand stays in hand. The view is on the stage, from its left end:
      // a stage that was not made here can be narrower than the one before.
      const across = Math.min(state.across, widestView(stage));
      return { ...state, keeping: { id }, name: design.name, stage, from: 0, across };
    }
  }
}

// ---------------------------------------------------------------------------
// What is shown, and what is sent
// ---------------------------------------------------------------------------

/**
 * Whether a brush goes on working while the pointer is drawn across squares.
 * What a square is made of is painted in a stroke. The four things are put
 * down one press at a time: an enemy pressed twice is taken away again.
 */
export function strokes(brush: Brush): boolean {
  return brush !== "start" && brush !== "goal" && brush !== "enemy" && brush !== "friend";
}

/** What a square holds, by the name of the brush that puts it there. */
export function whatIsAt(stage: Stage, at: Position): Brush {
  if (same(stage.start, at)) return "start";
  if (same(stage.goal, at)) return "goal";
  if (stage.friend !== undefined && same(stage.friend.at, at)) return "friend";
  if (stage.enemies.some((enemy) => same(enemy, at))) return "enemy";
  return stage.tiles[at.y * stage.width + at.x] ?? "empty";
}

/** The squares the editor shows, row by row: `across` columns of the stage, beginning at `from`. */
export function squaresInView({
  stage,
  from,
  across,
}: Pick<Making, "stage" | "from" | "across">): Position[] {
  const squares: Position[] = [];
  for (let y = 0; y < stage.height; y++) {
    for (let x = from; x < from + across; x++) squares.push({ x, y });
  }
  return squares;
}

/**
 * Why the stage cannot be kept as it is, or null when it can. What is drawn
 * here can always be played, so what is missing is words: a name, or what a
 * line of the script says. Neither has to be typed while the stage is drawn.
 * The rules are the ones the server checks by, and the server's check is the
 * one that counts.
 */
export function whyNotKept(state: Pick<Making, "name" | "stage">): StageError["kind"] | null {
  const checked = checkStage(toDesign(state));
  return checked.ok ? null : checked.error.kind;
}

/** The stage as it would be sent to be kept, under its name without the spaces round it. */
export function toDesign({ name, stage }: Pick<Making, "name" | "stage">): StageDesign {
  return {
    name: name.trim(),
    width: stage.width,
    height: stage.height,
    tiles: stage.tiles,
    start: stage.start,
    goal: stage.goal,
    enemies: stage.enemies,
    friend: stage.friend,
  };
}
