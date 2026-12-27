/**
 * Playing a stage: everything the stage screen knows, and every way it
 * changes, as pure functions.
 *
 * The screen holds one `Play` and feeds it what happens: a frame is about to
 * be drawn, a key went down, a button was let go. `play` answers with the next
 * `Play`. The clock and the keyboard are the screen's. Nothing here reads
 * either: a frame comes in with its time, and this file says how many steps
 * of the world that time is worth. Each step is `stepStage`'s, in `@mba/core`.
 *
 * What is drawn follows from the world and is kept nowhere: where the camera
 * is, where each figure goes, what the player is doing, and which stars are
 * still there.
 */

import { PLAYER_BOX, STAGE_PHYSICS, STAGE_STEP_SECONDS, startStage, stepStage } from "@mba/core";
import type {
  AnyStageWorld,
  Position,
  Stage,
  StageDesign,
  StageInput,
  StagePlayer,
  StageTileKind,
} from "@mba/core";
import { RIGS, SKIN_SPEC } from "@mba/sprite";
import type { RenderableSkin } from "@mba/sprite";

import type { Stance } from "../stance.js";

// ---------------------------------------------------------------------------
// What is held
// ---------------------------------------------------------------------------

export type Control = keyof StageInput;

/** The buttons on screen, by the name each holds its control down under. */
export const BUTTONS: Readonly<Record<Control, string>> = {
  left: "button-left",
  right: "button-right",
  jump: "button-jump",
};

/**
 * What holds each control down. A key is named by where it is on the keyboard
 * (`KeyboardEvent.code`) and not by what it types: what it types changes with
 * Shift, and a key let go under another name than it went down under would
 * stay held.
 */
const CONTROL_OF: ReadonlyMap<string, Control> = new Map<string, Control>([
  ["ArrowLeft", "left"],
  ["KeyA", "left"],
  [BUTTONS.left, "left"],
  ["ArrowRight", "right"],
  ["KeyD", "right"],
  [BUTTONS.right, "right"],
  ["Space", "jump"],
  ["ArrowUp", "jump"],
  ["KeyW", "jump"],
  [BUTTONS.jump, "jump"],
]);

/** The control something holds down, or undefined for a key the stage has no use for. */
export function controlOf(holder: string): Control | undefined {
  return CONTROL_OF.get(holder);
}

/** A control is down while anything holds it: one of two keys let go leaves it down. */
export function inputOf(held: readonly string[]): StageInput {
  const down = new Set(held.map((holder) => controlOf(holder)));
  return { left: down.has("left"), right: down.has("right"), jump: down.has("jump") };
}

// ---------------------------------------------------------------------------
// The state, and how it changes
// ---------------------------------------------------------------------------

export interface Play {
  stage: Stage;
  world: AnyStageWorld;
  /** What is holding a control down right now, in the order it went down. */
  held: readonly string[];
  /** When the last frame was, on the clock the frames come in with. Null before the first. */
  frameMs: number | null;
  /** Time that has gone by and has not been stepped through: always less than a step. */
  owedMs: number;
  /** How many tiles of the stage the screen has room for, across. The screen measures it. */
  viewTiles: number;
}

/** How many tiles of a stage are on screen at once, across, where there is room. All of its height always is. */
export const VIEW_TILES = 16;

/** How wide the view is at its widest, in tiles: a stage narrower than the view is shown whole. */
export function widestView(stage: Stage): number {
  return Math.min(VIEW_TILES, stage.width);
}

/** A stage about to be played: at its start, with nothing held and no frame drawn yet. */
export function begun(stage: Stage): Play {
  return {
    stage,
    world: startStage(stage),
    held: [],
    frameMs: null,
    owedMs: 0,
    viewTiles: widestView(stage),
  };
}

export type PlayEvent =
  /** The browser is about to draw a frame, and this is the time it gave. */
  | { kind: "frame"; atMs: number }
  /** A key or a button went down. */
  | { kind: "held"; by: string }
  | { kind: "let_go"; by: string }
  /** The window lost the keyboard: whatever is let go from now on, nobody will say so. */
  | { kind: "all_let_go" }
  | { kind: "started_over" }
  /** The page has measured how many tiles fit across the view: a narrow window has room for fewer. */
  | { kind: "resized"; tiles: number };

const STEP_MS = STAGE_STEP_SECONDS * 1000;

/**
 * The most time one frame is taken to be worth. A tab that was in the
 * background comes back with a frame seconds after the one before, and the
 * player should find the stage where they left it. On a machine too slow to
 * keep up, the stage slows down and does not skip.
 */
export const LONGEST_FRAME_MS = 100;

/** The state after as many steps as the time since the last frame is worth. */
function stepped(state: Play, atMs: number): Play {
  // The first frame has nothing before it to measure from.
  if (state.frameMs === null) return { ...state, frameMs: atMs };

  const passed = Math.min(Math.max(atMs - state.frameMs, 0), LONGEST_FRAME_MS);
  const input = inputOf(state.held);
  let world = state.world;
  let owedMs = state.owedMs + passed;
  while (owedMs >= STEP_MS && world.status === "playing") {
    world = stepStage(world, input, state.stage);
    owedMs -= STEP_MS;
  }
  // A run that is over, cleared or lost, owes nothing: started again, it starts from a whole step.
  return { ...state, world, owedMs: world.status === "playing" ? owedMs : 0, frameMs: atMs };
}

/**
 * The next state. When nothing changes it is the state it was given, the very
 * object: a key that repeats while it is held is not news.
 */
export function play(state: Play, event: PlayEvent): Play {
  switch (event.kind) {
    case "frame":
      return stepped(state, event.atMs);
    case "held":
      if (controlOf(event.by) === undefined || state.held.includes(event.by)) return state;
      return { ...state, held: [...state.held, event.by] };
    case "let_go":
      if (!state.held.includes(event.by)) return state;
      return { ...state, held: state.held.filter((holder) => holder !== event.by) };
    case "all_let_go":
      return state.held.length === 0 ? state : { ...state, held: [] };
    case "started_over":
      // What is held stays held: the fingers have not moved.
      return { ...state, world: startStage(state.stage), owedMs: 0 };
    case "resized": {
      // Measured on the page, so it can be anything. Only a width there is something to see in counts.
      const tiles = Math.min(event.tiles, widestView(state.stage));
      if (!(tiles > 0) || tiles === state.viewTiles) return state;
      return { ...state, viewTiles: tiles };
    }
  }
}

// ---------------------------------------------------------------------------
// What is drawn
// ---------------------------------------------------------------------------

/** How far into the view the player is kept, from its left edge, while there is stage to show on both sides. */
const LEAD = 0.4;

/**
 * Everything that moves is put on a whole dot. A dot is a pixel where a tile
 * is drawn two rem wide at the usual text size. Between pixels, the edges of
 * the squares shimmer as the stage scrolls.
 */
const DOTS_PER_TILE = 32;

function onADot(tiles: number): number {
  return Math.round(tiles * DOTS_PER_TILE) / DOTS_PER_TILE;
}

/**
 * How far the stage has scrolled: the tiles between its left edge and the
 * view's, for a view with room for `viewTiles` across. It stops at both ends
 * of the stage.
 *
 * Taken from the player's place after that has been put on a dot, and not
 * before. The figure is drawn from the same number, so while the camera
 * follows it the two move by the same amount, and the figure does not
 * tremble by a dot on screen.
 */
export function cameraOf(player: StagePlayer, stage: Stage, viewTiles: number): number {
  const farthest = Math.max(0, onADot(stage.width - viewTiles));
  return Math.min(farthest, Math.max(0, onADot(player.x) - onADot(viewTiles * LEAD)));
}

/**
 * How many tiles across and down the player's picture is, whatever it is a
 * picture of. Like the box in `@mba/core`, it does not go by what is worn.
 * A figure drawn to the rig of a person then stands about as tall as the box.
 */
export const FIGURE_TILES = 2;

/** The same for an enemy's picture. The monsters that come with the game then fill about the box of one. */
export const ENEMY_TILES = 1;

/** How far down its own picture a figure stands: 0 is the top edge and 1 the bottom. */
export function soleOf(skin: RenderableSkin): number {
  if (skin.formatVersion === 2) {
    const rig = RIGS[skin.rig];
    return rig.sole / rig.canvasSize;
  }
  // Dots have no rig to say. They stand on the lowest row that has a dot in
  // it, in any frame: a picture that plays does not bob. With no dot at all,
  // on the bottom of the picture.
  let lowest = 0;
  for (const part of skin.parts) {
    for (const frame of part.frames) {
      for (const [, y, , height] of frame.rects) lowest = Math.max(lowest, y + height);
    }
  }
  return lowest === 0 ? 1 : lowest / SKIN_SPEC.canvasSize;
}

/**
 * Where the top left corner of a figure's picture goes, in tiles from the
 * stage's: the middle of the picture over the middle of the body, and the
 * line it stands on at the soles. `body` is a player or an enemy, and `tiles`
 * how big its picture is.
 */
export function cornerOf(body: Position, sole: number, tiles: number = FIGURE_TILES): Position {
  return {
    x: onADot(body.x) - tiles / 2,
    y: onADot(body.y - sole * tiles),
  };
}

/** The same for the plain box that stands in until the picture is here: the room the body takes up. */
export function boxOf(
  body: Position,
  box: { halfWidth: number; height: number } = PLAYER_BOX,
): Position & { width: number; height: number } {
  return {
    x: onADot(body.x) - box.halfWidth,
    y: onADot(body.y) - box.height,
    width: box.halfWidth * 2,
    height: box.height,
  };
}

/**
 * Where the stars that are still there are, each by its place in
 * `stage.tiles`. One that was taken is no longer drawn. How many there were
 * to begin with is how many there are when none is taken.
 */
export function starsLeft(stage: Stage, taken: readonly number[]): number[] {
  const left: number[] = [];
  stage.tiles.forEach((kind, at) => {
    if (kind === "star" && !taken.includes(at)) left.push(at);
  });
  return left;
}

/**
 * What a stage's view shows, in words, for whoever cannot see it: what the
 * stage is called, how big it is, and how much of each thing is on it.
 */
export function describeStage(stage: StageDesign): string {
  const count = (kind: StageTileKind): number => stage.tiles.filter((each) => each === kind).length;
  return (
    `ステージ「${stage.name}」。よこ ${stage.width} ます、たて ${stage.height} ます。` +
    `ほし ${count("star")} こ、とげ ${count("spike")} ます、てき ${stage.enemies.length} ひき`
  );
}

/** How many steps the player is drawn faintly for, and then plainly for, while nothing can hurt them. */
const BLINK_STEPS = 12;

/**
 * Whether the player is drawn faintly on this step. They blink for as long as
 * nothing can hurt them, starting and ending faint, so the first plain
 * picture that stays is the one in which they can be hurt again.
 */
export function faint(player: StagePlayer): boolean {
  return Math.ceil(player.invincible / BLINK_STEPS) % 2 === 1;
}

/** How far a figure goes in one stride, in tiles. A walk is drawn by the ground covered, not by the clock. */
export const STRIDE_TILES = 3.2;

/** Slower than this, in tiles a second, a figure on the ground is drawn standing. */
const STROLL = 0.4;

/**
 * What the figure is doing, for `poseIn`: this is where the world meets the
 * drawing. In the air the place in the posture follows how fast the figure
 * rises or falls, so the arms come down as the jump turns over.
 *
 * A player who was hurt flinches for as long as they cannot steer, in the air
 * and on the ground: that comes before everything else.
 */
export function stanceOf(player: StagePlayer, nowMs: number): Stance {
  if (player.stunned > 0) {
    return { kind: "flinching", phase: 1 - player.stunned / STAGE_PHYSICS.stun };
  }
  if (!player.grounded) {
    const fastest = player.vy < 0 ? STAGE_PHYSICS.jump : STAGE_PHYSICS.maxFall;
    return { kind: "airborne", phase: (1 + player.vy / fastest) / 2 };
  }
  if (Math.abs(player.vx) > STROLL) {
    return { kind: "walking", phase: (player.walked / STRIDE_TILES) % 1 };
  }
  return { kind: "standing", forMs: nowMs };
}
