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
 * A stage is played, or the player and the friend on it are talking. While
 * they talk the world stands still: no step is taken, and what goes down is
 * the talk's. What is said next is `@mba/core`'s to say as well. All that a
 * talk does to the world is to add to what the run has been given.
 *
 * What is drawn follows from the world and is kept nowhere: where the camera
 * is, where each figure goes, what the player is doing, and which stars are
 * still there.
 */

import {
  PLAYER_BOX,
  STAGE_PHYSICS,
  STAGE_STEP_SECONDS,
  answerTalk,
  compileTalk,
  nextTalk,
  startStage,
  startTalk,
  stepStage,
} from "@mba/core";
import type {
  AnyStageWorld,
  Position,
  Stage,
  StageDesign,
  StageEnemy,
  StageFriend,
  StageInput,
  StagePlayer,
  StageTileKind,
  TalkAsking,
  TalkFlag,
  TalkGiven,
  TalkOp,
  TalkReading,
  TalkSaying,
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

/** The key that talks to whoever is near. */
export const TALK_KEY = "KeyE";

/**
 * What goes on with a talk: on from a line, and on from a question with the
 * answer that is picked out. The key that begins a talk is one of them, and
 * so is the button the thumb is on.
 */
const GOES_ON: ReadonlySet<string> = new Set(["Space", "Enter", TALK_KEY, BUTTONS.jump]);

/** Whether the stage has a use for a key at all, played or talked on. Any other key is the page's. */
export function hears(key: string): boolean {
  return controlOf(key) !== undefined || GOES_ON.has(key);
}

/** A control is down while anything holds it: one of two keys let go leaves it down. */
export function inputOf(held: readonly string[]): StageInput {
  const down = new Set(held.map((holder) => controlOf(holder)));
  return { left: down.has("left"), right: down.has("right"), jump: down.has("jump") };
}

// ---------------------------------------------------------------------------
// The state, and how it changes
// ---------------------------------------------------------------------------

/** What is on show while the two talk: a line, the key that is given, or a question with one of its answers picked out. */
export type Said = TalkSaying | TalkGiven | (TalkAsking & { choice: number });

export interface Play {
  stage: Stage;
  /** What had been given before the stage was begun, on the ones before it in a work. A run started over has it again. */
  entered: readonly TalkFlag[];
  world: AnyStageWorld;
  /** What is holding a control down right now, in the order it went down. */
  held: readonly string[];
  /**
   * What is down and holds nothing until it is let go. It was down when a talk
   * began, or went down while one went on, and is the talk's: a key that ends
   * a talk does not also jump. Or it was down when the player fell out of the
   * stage and was put back: held through, it would take them over the same
   * edge again before they had seen where they were.
   */
  spent: readonly string[];
  /** What the friend says, laid out to be read. Nothing, on a stage with no friend. */
  script: readonly TalkOp[];
  /** What is being said, or null while nobody talks. The world stands still for as long as it is not null. */
  talk: Said | null;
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
export function begun(stage: Stage, entered: readonly TalkFlag[] = []): Play {
  return {
    stage,
    entered,
    world: startStage(stage, entered),
    held: [],
    spent: [],
    // Laid out once, when the stage is begun, and not for every talk.
    script: compileTalk(stage.friend?.script ?? []),
    talk: null,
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
  /** A finger slid off one button onto another, without coming up in between. */
  | { kind: "slid"; from: string; to: string }
  /** The window lost the keyboard: whatever is let go from now on, nobody will say so. */
  | { kind: "all_let_go" }
  | { kind: "started_over" }
  /** The button that talks to whoever is near was pressed. */
  | { kind: "talked" }
  /** The button under a line was pressed. */
  | { kind: "went_on" }
  /** An answer to the question on show was pressed: the one at this place among them. */
  | { kind: "answered"; answer: number }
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

/**
 * Whether a step ended with the player put back on the stage, having fallen
 * out of it. It takes a heart, as everything that hurts does. The rest throws
 * the player as well, and leaves them stunned.
 */
function wasPutBack(before: AnyStageWorld, after: AnyStageWorld): boolean {
  return after.status === "playing" && after.hearts < before.hearts && after.player.stunned === 0;
}

/** The state after as many steps as the time since the last frame is worth. */
function stepped(state: Play, atMs: number): Play {
  // The first frame has nothing before it to measure from. And while the two
  // talk no step is taken: the time that goes by then is owed to nobody.
  if (state.frameMs === null || state.talk !== null) return { ...state, frameMs: atMs };

  const passed = Math.min(Math.max(atMs - state.frameMs, 0), LONGEST_FRAME_MS);
  let { world, held, spent } = state;
  let owedMs = state.owedMs + passed;
  while (owedMs >= STEP_MS && world.status === "playing") {
    const next = stepStage(world, inputOf(held), state.stage);
    if (held.length > 0 && wasPutBack(world, next)) {
      spent = [...spent, ...held];
      held = [];
    }
    world = next;
    owedMs -= STEP_MS;
  }
  // A run that is over, cleared or lost, owes nothing: started again, it starts from a whole step.
  if (world.status !== "playing") owedMs = 0;
  return { ...state, world, held, spent, owedMs, frameMs: atMs };
}

/** How near the friend the player has to be to talk to them, in tiles: across, and up or down. */
export const TALK_REACH = { across: 1.7, up: 1.2 } as const;

/** Where a friend stands, as a body's place is said: the middle of their square across, and its bottom edge. */
export function friendPlace(friend: StageFriend): Position {
  return { x: friend.at.x + 0.5, y: friend.at.y + 1 };
}

/**
 * Whether a talk can begin now: the run is going on, nobody is talking
 * already, the player is on the ground within reach of a friend, and
 * something would come of it.
 */
export function canTalk({
  stage,
  script,
  world,
  talk,
}: Pick<Play, "stage" | "script" | "world" | "talk">): boolean {
  if (stage.friend === undefined || talk !== null || world.status !== "playing") return false;
  const { player, flags } = world;
  const friend = friendPlace(stage.friend);
  const near =
    player.grounded &&
    Math.abs(player.x - friend.x) < TALK_REACH.across &&
    Math.abs(player.y - friend.y) < TALK_REACH.up;
  if (!near) return false;
  // A script can be empty, or have nothing more for a player who holds what it gives.
  const first = startTalk(script, flags);
  return first.talk.phase !== "over" || first.flags !== flags;
}

/**
 * The state as a reading has left it: something on show, or the talk over and
 * the stage played again. What was given on the way is the run's from here on.
 */
function showing(state: Play, { talk, flags }: TalkReading): Play {
  // The very world for as long as nothing is given: there is nothing to draw again.
  const world = flags === state.world.flags ? state.world : { ...state.world, flags };
  if (talk.phase === "over") return { ...state, world, talk: null };
  // A question comes up with its first answer picked out.
  return { ...state, world, talk: talk.phase === "asking" ? { ...talk, choice: 0 } : talk };
}

/** A talk begun, if one can be. */
function talked(state: Play): Play {
  if (!canTalk(state)) return state;
  const first = startTalk(state.script, state.world.flags);
  // Nothing to show, and a mark left all the same: what is held stays held.
  if (first.talk.phase === "over") return showing(state, first);
  // Whatever is down has been let go of, as far as the stage goes, and is the talk's.
  return showing({ ...state, held: [], spent: [...state.spent, ...state.held] }, first);
}

/** On from what is on show: from a question by the answer that is picked out, and from anything else to what is next. */
function wentOn(state: Play): Play {
  const { script, talk, world } = state;
  if (talk === null) return state;
  if (talk.phase === "asking") {
    return showing(state, answerTalk(script, talk, talk.choice, world.flags));
  }
  return showing(state, nextTalk(script, talk, world.flags));
}

function answered(state: Play, answer: number): Play {
  const { talk } = state;
  if (talk === null || talk.phase !== "asking") return state;
  const after = answerTalk(state.script, talk, answer, state.world.flags);
  // No such answer: the talk is the one that was handed in.
  return after.talk === talk ? state : showing(state, after);
}

/** Another answer picked out: the one before or after, and no further than the first and the last. */
function picked(state: Play, by: -1 | 1): Play {
  const { talk } = state;
  if (talk === null || talk.phase !== "asking") return state;
  const choice = Math.min(Math.max(talk.choice + by, 0), talk.answers.length - 1);
  return choice === talk.choice ? state : { ...state, talk: { ...talk, choice } };
}

/**
 * What a finger that slid from one button onto another does: it lets go of the
 * one and holds the other, as if it had come up in between. While the two talk
 * it is still the talk's, which hears a finger once and not for every button
 * it passes over.
 */
function slid(state: Play, from: string, to: string): Play {
  if (!state.held.includes(from) && !state.spent.includes(from)) return state;
  const others = (down: readonly string[]) =>
    down.filter((holder) => holder !== from && holder !== to);
  const held = others(state.held);
  const spent = others(state.spent);
  return state.talk === null
    ? { ...state, held: [...held, to], spent }
    : { ...state, held, spent: [...spent, to] };
}

/** What a key or a button that has just gone down does. */
function pressed(state: Play, by: string): Play {
  // A key that repeats while it is down is not news, whoever it is down for.
  if (state.held.includes(by) || state.spent.includes(by)) return state;

  if (state.talk === null) {
    if (by === TALK_KEY) {
      const talking = talked(state);
      // The key that began the talk is down as well.
      return talking === state ? state : { ...talking, spent: [...talking.spent, by] };
    }
    return controlOf(by) === undefined ? state : { ...state, held: [...state.held, by] };
  }

  // While the two talk, what goes down does what the talk has for it to do,
  // and holds nothing: left and right pick an answer out.
  if (!hears(by)) return state;
  const control = controlOf(by);
  const after = GOES_ON.has(by)
    ? wentOn(state)
    : control === "left"
      ? picked(state, -1)
      : control === "right"
        ? picked(state, 1)
        : state;
  return { ...after, spent: [...after.spent, by] };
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
      return pressed(state, event.by);
    case "let_go": {
      const { by } = event;
      if (!state.held.includes(by) && !state.spent.includes(by)) return state;
      return {
        ...state,
        held: state.held.filter((holder) => holder !== by),
        spent: state.spent.filter((holder) => holder !== by),
      };
    }
    case "slid":
      return slid(state, event.from, event.to);
    case "all_let_go":
      if (state.held.length === 0 && state.spent.length === 0) return state;
      return { ...state, held: [], spent: [] };
    case "started_over":
      // What is held stays held: the fingers have not moved.
      return { ...state, world: startStage(state.stage, state.entered), owedMs: 0, talk: null };
    case "talked":
      return talked(state);
    case "went_on":
      return wentOn(state);
    case "answered":
      return answered(state, event.answer);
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
  const doors = count("door");
  return (
    `ステージ「${stage.name}」。よこ ${stage.width} ます、たて ${stage.height} ます。` +
    `ほし ${count("star")} こ、とげ ${count("spike")} ます、てき ${stage.enemies.length} ひき` +
    (doors === 0 ? "" : `、とびら ${doors} ます`) +
    (stage.friend === undefined ? "" : "、ともだち 1 にん")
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

/** The same for an enemy. Its picture is half as big, and so is the stride drawn in it. */
export const ENEMY_STRIDE_TILES = (STRIDE_TILES * ENEMY_TILES) / FIGURE_TILES;

/**
 * How far through a stride an enemy is, from 0 to 1. It is always walking, and
 * never says how far it has come. So its stride is taken from where it is,
 * and goes on in the way it is facing: a stride is always at the same point
 * at the same place.
 */
export function strideOf({ x, facing }: Pick<StageEnemy, "x" | "facing">): number {
  const strides = (facing === "left" ? -x : x) / ENEMY_STRIDE_TILES;
  return strides - Math.floor(strides);
}

/**
 * Whether some of an enemy's picture may be in a view that begins `camera`
 * tiles into the stage and is `across` tiles wide. One that is not is still
 * there, and nobody sees its legs.
 */
export function mayBeSeen({ x }: Pick<StageEnemy, "x">, camera: number, across: number): boolean {
  // Half a picture is what sticks out past the middle. The other half is to spare.
  return x > camera - ENEMY_TILES && x < camera + across + ENEMY_TILES;
}

/** Slower than this, in tiles a second, a figure on the ground is drawn standing. */
const STROLL = 0.4;

/**
 * What the figure is doing, for `poseIn`: this is where the world meets the
 * drawing. In the air the place in the posture follows how fast the figure
 * rises or falls, so the arms come down as the jump turns over.
 *
 * A player who was hurt flinches for as long as they cannot steer, in the air
 * and on the ground: that comes before everything else but a talk. While the
 * two talk the figure stands, whatever it was doing when the world stopped: a
 * stride held for as long as a talk takes is not a way to stand.
 */
export function stanceOf(player: StagePlayer, nowMs: number, talking = false): Stance {
  if (talking) return { kind: "standing", forMs: nowMs };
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
