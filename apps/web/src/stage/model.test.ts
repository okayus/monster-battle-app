import { describe, expect, it } from "vitest";

import {
  ENEMY_BOX,
  PLAYER_BOX,
  STAGE_HEARTS,
  STAGE_PHYSICS,
  compileTalk,
  startStage,
} from "@mba/core";
import type {
  Position,
  Stage,
  StageDesign,
  StagePlayer,
  StageTileKind,
  TalkAnswer,
  TalkFlag,
  TalkLine,
  TalkSpeaker,
} from "@mba/core";
import { RIGS } from "@mba/sprite";
import type { RenderableSkin } from "@mba/sprite";

import {
  BUTTONS,
  ENEMY_STRIDE_TILES,
  ENEMY_TILES,
  FIGURE_TILES,
  LONGEST_FRAME_MS,
  STRIDE_TILES,
  TALK_KEY,
  TALK_REACH,
  VIEW_TILES,
  begun,
  boxOf,
  cameraOf,
  canTalk,
  controlOf,
  cornerOf,
  describeStage,
  faint,
  friendPlace,
  hears,
  inputOf,
  mayBeSeen,
  play,
  soleOf,
  stanceOf,
  starsLeft,
  strideOf,
  widestView,
} from "./model.js";
import type { Play, PlayEvent } from "./model.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Flat ground under four rows of air, `width` squares across. The run starts
 * in the third square, and the goal is where the test puts it: out of reach
 * in the top right corner, unless it says otherwise.
 */
function flat(width: number, goalX = width - 1, goalY = 0): Stage {
  const row = (kind: StageTileKind) => new Array<StageTileKind>(width).fill(kind);
  return {
    width,
    height: 6,
    tiles: [
      ...row("empty"),
      ...row("empty"),
      ...row("empty"),
      ...row("empty"),
      ...row("ground"),
      ...row("ground"),
    ],
    start: { x: 2, y: 3 },
    goal: { x: goalX, y: goalY },
    enemies: [],
  };
}

const WIDE = flat(40);

/** The same with no ground at all: whoever starts there falls out of it, and again when put back. */
function bottomless(): Stage {
  const stage = flat(8);
  return { ...stage, tiles: stage.tiles.map((): StageTileKind => "empty") };
}

function cleared(state: Play): boolean {
  return state.world.status === "cleared";
}

/** Frames 16 ms apart, until the run is over or ten seconds have gone by. */
function toTheEnd(state: Play, fromMs: number): Play {
  let now = state;
  for (
    let atMs = fromMs + 16;
    now.world.status === "playing" && atMs < fromMs + 10_000;
    atMs += 16
  ) {
    now = play(now, { kind: "frame", atMs });
  }
  return now;
}

/** The state after each of these has happened, in order. */
function through(state: Play, ...events: PlayEvent[]): Play {
  return events.reduce(play, state);
}

/** A frame at each of these times, in order. */
function frames(state: Play, ...times: number[]): Play {
  return through(state, ...times.map((atMs): PlayEvent => ({ kind: "frame", atMs })));
}

/** A player standing still at the start of `WIDE`, with whatever the test says is otherwise. */
function someone(overrides: Partial<StagePlayer> = {}): StagePlayer {
  return { ...startStage(WIDE).player, ...overrides };
}

// ---------------------------------------------------------------------------

describe("what is held", () => {
  it("knows each control by the keys and the button that hold it down", () => {
    expect(["ArrowLeft", "KeyA", BUTTONS.left].map(controlOf)).toEqual(["left", "left", "left"]);
    expect(["ArrowRight", "KeyD", BUTTONS.right].map(controlOf)).toEqual([
      "right",
      "right",
      "right",
    ]);
    expect(["Space", "ArrowUp", "KeyW", BUTTONS.jump].map(controlOf)).toEqual([
      "jump",
      "jump",
      "jump",
      "jump",
    ]);
  });

  it("has no use for any other key, nor for a key named by what it types", () => {
    for (const other of ["Enter", "ArrowDown", "KeyS", "Tab", "a", "d", " ", "", "constructor"]) {
      expect(controlOf(other)).toBeUndefined();
    }
  });

  it("starts with nothing held", () => {
    expect(begun(WIDE).held).toEqual([]);
    expect(inputOf(begun(WIDE).held)).toEqual({ left: false, right: false, jump: false });
  });

  it("holds a control down from when a key goes down until it is let go", () => {
    const held = play(begun(WIDE), { kind: "held", by: "ArrowRight" });
    expect(inputOf(held.held)).toEqual({ left: false, right: true, jump: false });
    const letGo = play(held, { kind: "let_go", by: "ArrowRight" });
    expect(inputOf(letGo.held)).toEqual({ left: false, right: false, jump: false });
  });

  it("holds each control by itself: running and jumping at once", () => {
    const state = through(
      begun(WIDE),
      { kind: "held", by: "KeyA" },
      { kind: "held", by: BUTTONS.jump },
    );
    expect(inputOf(state.held)).toEqual({ left: true, right: false, jump: true });
  });

  it("keeps a control down while anything holds it: one of two keys let go is not both", () => {
    const both = through(
      begun(WIDE),
      { kind: "held", by: "ArrowRight" },
      { kind: "held", by: "KeyD" },
    );
    const one = play(both, { kind: "let_go", by: "ArrowRight" });
    expect(inputOf(one.held).right).toBe(true);
    expect(inputOf(play(one, { kind: "let_go", by: "KeyD" }).held).right).toBe(false);
  });

  it("is the same state, the very object, when a key that is down goes down again", () => {
    const held = play(begun(WIDE), { kind: "held", by: "Space" });
    expect(play(held, { kind: "held", by: "Space" })).toBe(held);
    expect(held.held).toEqual(["Space"]);
  });

  it("is the same state for a key the stage has no use for, and for one let go that was not held", () => {
    const state = begun(WIDE);
    expect(play(state, { kind: "held", by: "Enter" })).toBe(state);
    expect(play(state, { kind: "let_go", by: "ArrowRight" })).toBe(state);
    expect(play(state, { kind: "all_let_go" })).toBe(state);
  });

  it("goes from one button to the other with the finger that slides onto it", () => {
    const right = play(begun(WIDE), { kind: "held", by: BUTTONS.right });
    const left = play(right, { kind: "slid", from: BUTTONS.right, to: BUTTONS.left });
    expect(inputOf(left.held)).toEqual({ left: true, right: false, jump: false });
    // It is the one it slid onto that is let go.
    expect(play(left, { kind: "let_go", by: BUTTONS.left }).held).toEqual([]);
  });

  it("stays down for whatever else holds it when a finger slides off, and is held once where two meet", () => {
    const both = through(
      begun(WIDE),
      { kind: "held", by: "ArrowRight" },
      { kind: "held", by: BUTTONS.right },
      { kind: "held", by: BUTTONS.jump },
      { kind: "slid", from: BUTTONS.right, to: BUTTONS.jump },
    );
    expect(both.held).toEqual(["ArrowRight", BUTTONS.jump]);
  });

  it("is the same state, the very object, for a finger that slides and is not known to be down", () => {
    const state = play(begun(WIDE), { kind: "held", by: BUTTONS.jump });
    expect(play(state, { kind: "slid", from: BUTTONS.right, to: BUTTONS.left })).toBe(state);
  });

  it("lets go of everything at once when the window loses the keyboard", () => {
    const state = through(
      begun(WIDE),
      { kind: "held", by: "ArrowRight" },
      { kind: "held", by: "Space" },
      { kind: "held", by: BUTTONS.left },
      { kind: "all_let_go" },
    );
    expect(state.held).toEqual([]);
  });
});

describe("a frame", () => {
  it("steps nothing the first time: there is no frame before it to measure from", () => {
    const state = frames(begun(WIDE), 5000);
    expect(state.world.steps).toBe(0);
    expect(state.frameMs).toBe(5000);
    expect(state.owedMs).toBe(0);
  });

  it("steps the world once for every 120th of a second since the frame before", () => {
    // 30 ms is three steps and 5 ms over.
    const state = frames(begun(WIDE), 1000, 1030);
    expect(state.world.steps).toBe(3);
    expect(state.owedMs).toBeCloseTo(5, 6);
    expect(state.frameMs).toBe(1030);
  });

  it("carries what is left over to the next frame, so that short frames add up", () => {
    // Three frames of 5 ms: none of them is a step, and together they are one.
    const short = frames(begun(WIDE), 1000, 1005, 1010, 1015);
    expect(frames(begun(WIDE), 1000, 1005).world.steps).toBe(0);
    expect(short.world.steps).toBe(1);
    // However the time is cut up, it comes to the same number of steps.
    const cutUp = frames(begun(WIDE), 0, 7, 19, 20, 46, 70, 100, 131, 150, 190, 245);
    expect(cutUp.world.steps).toBe(frames(begun(WIDE), 0, 245).world.steps + 17);
    expect(cutUp.world.steps).toBe(29);
  });

  it("steps with what is held when the frame comes", () => {
    // 55 ms is six steps and 5 ms over.
    const idle = frames(begun(WIDE), 0, 55);
    expect(idle.world.player.vx).toBe(0);

    const running = through(
      begun(WIDE),
      { kind: "frame", atMs: 0 },
      { kind: "held", by: "ArrowRight" },
      { kind: "frame", atMs: 55 },
    );
    expect(running.world.steps).toBe(6);
    expect(running.world.player.vx).toBeGreaterThan(0);
    expect(running.world.player.x).toBeGreaterThan(idle.world.player.x);

    const jumping = through(
      begun(WIDE),
      { kind: "frame", atMs: 0 },
      { kind: "held", by: BUTTONS.jump },
      { kind: "frame", atMs: 55 },
    );
    expect(jumping.world.player.grounded).toBe(false);
  });

  it("takes a frame that comes late for a tenth of a second and no more", () => {
    const late = frames(begun(WIDE), 0, 5000);
    // 12 steps, or 11 and all but nothing of a 12th: a step is not a whole number of milliseconds.
    expect(late.world.steps).toBeGreaterThanOrEqual(11);
    expect(late.world.steps).toBeLessThanOrEqual(12);
    expect(late.frameMs).toBe(5000);
    expect(frames(begun(WIDE), 0, LONGEST_FRAME_MS + 1).world.steps).toBe(late.world.steps);
    // The frame after it is measured from the late one, not from where the stage had got to.
    expect(frames(late, 5030).world.steps - late.world.steps).toBeLessThanOrEqual(4);
  });

  it("steps nothing for a frame whose time is before the last one's", () => {
    const state = frames(begun(WIDE), 1000, 1030);
    const back = frames(state, 900);
    expect(back.world).toBe(state.world);
    expect(back.owedMs).toBe(state.owedMs);
    expect(back.frameMs).toBe(900);
  });

  it("stops stepping when the run is cleared, and owes nothing", () => {
    // The goal is a square and a half to the right of the start.
    const near = flat(8, 4, 3);
    let state = through(begun(near), { kind: "frame", atMs: 0 }, { kind: "held", by: "KeyD" });
    let atMs = 0;
    while (!cleared(state) && atMs < 10_000) {
      atMs += 16;
      state = play(state, { kind: "frame", atMs });
    }
    expect(cleared(state)).toBe(true);
    expect(state.owedMs).toBe(0);

    const later = frames(state, atMs + 16, atMs + 500);
    expect(later.world).toBe(state.world);
    expect(later.owedMs).toBe(0);
    expect(cleared(begun(near))).toBe(false);
  });

  it("stops stepping when the run is lost, and owes nothing", () => {
    const state = toTheEnd(frames(begun(bottomless()), 0), 0);
    expect(state.world).toMatchObject({ status: "lost", hearts: 0 });
    expect(state.owedMs).toBe(0);

    const at = state.frameMs ?? 0;
    const later = frames(state, at + 16, at + 500);
    expect(later.world).toBe(state.world);
    expect(later.owedMs).toBe(0);
  });
});

describe("a player who fell out of the stage", () => {
  /** Ground under the first six squares, and nothing under the rest. */
  const LEDGE: Stage = {
    ...WIDE,
    tiles: WIDE.tiles.map((kind, at) => (at % WIDE.width < 6 ? kind : "empty")),
  };
  /** The middle of the last square there is ground under. */
  const PUT_BACK = { x: 5.5, y: 4 };

  /** Frames 16 ms apart until a heart has gone. */
  function untilHurt(state: Play, fromMs: number): { state: Play; atMs: number } {
    let [now, atMs] = [state, fromMs];
    const { hearts } = state.world;
    while (now.world.hearts === hearts && atMs < fromMs + 10_000) {
      atMs += 16;
      now = play(now, { kind: "frame", atMs });
    }
    expect(now.world.hearts).toBe(hearts - 1);
    return { state: now, atMs };
  }

  it("stands where they were put back, with the key that took them over the edge still down", () => {
    const { state, atMs } = untilHurt(play(begun(LEDGE), { kind: "held", by: "ArrowRight" }), 0);
    // A key that is down repeats, and that is not going down again.
    const later = through(
      state,
      { kind: "held", by: "ArrowRight" },
      ...[1, 2, 3, 4].map((n): PlayEvent => ({ kind: "frame", atMs: atMs + n * 100 })),
    );
    expect(later.world.player).toMatchObject({ ...PUT_BACK, vx: 0 });
    expect(later.world.hearts).toBe(STAGE_HEARTS - 1);
  });

  it("runs again with the key once it was let go, and at once with any other", () => {
    const { state, atMs } = untilHurt(play(begun(LEDGE), { kind: "held", by: "ArrowRight" }), 0);
    const pressed = (...events: PlayEvent[]) =>
      frames(through(state, ...events), atMs + 50, atMs + 100).world.player.vx;
    expect(
      pressed({ kind: "let_go", by: "ArrowRight" }, { kind: "held", by: "ArrowRight" }),
    ).toBeGreaterThan(0);
    expect(pressed({ kind: "held", by: "ArrowLeft" })).toBeLessThan(0);
  });

  it("runs again with a finger that slides onto the other button", () => {
    const { state, atMs } = untilHurt(play(begun(LEDGE), { kind: "held", by: BUTTONS.right }), 0);
    const back = play(state, { kind: "slid", from: BUTTONS.right, to: BUTTONS.left });
    expect(back.spent).toEqual([]);
    expect(frames(back, atMs + 50, atMs + 100).world.player.vx).toBeLessThan(0);
  });

  it("is not who was hurt by a spike: what they held they hold", () => {
    const spiked: Stage = {
      ...WIDE,
      tiles: WIDE.tiles.map((kind, at) => (at === 3 * WIDE.width + 6 ? "spike" : kind)),
    };
    const { state } = untilHurt(play(begun(spiked), { kind: "held", by: "ArrowRight" }), 0);
    expect(state.held).toEqual(["ArrowRight"]);
    expect(state.spent).toEqual([]);
  });

  it("holds what they held when the last heart went, for the run that is started over", () => {
    let last = untilHurt(begun(bottomless()), 0);
    while (last.state.world.hearts > 1) last = untilHurt(last.state, last.atMs);
    const lost = untilHurt(play(last.state, { kind: "held", by: "ArrowRight" }), last.atMs).state;
    expect(lost.world.status).toBe("lost");
    expect(play(lost, { kind: "started_over" }).held).toEqual(["ArrowRight"]);
  });
});

describe("starting over", () => {
  it("puts the world back at the start, with what is held still held", () => {
    const near = flat(8, 4, 3);
    let state = through(begun(near), { kind: "frame", atMs: 0 }, { kind: "held", by: "KeyD" });
    for (let atMs = 16; !cleared(state) && atMs < 10_000; atMs += 16) {
      state = play(state, { kind: "frame", atMs });
    }
    expect(cleared(state)).toBe(true);

    const again = play(state, { kind: "started_over" });
    expect(again.world).toEqual(startStage(near));
    expect(again.held).toEqual(["KeyD"]);
    expect(again.frameMs).toBe(state.frameMs);

    // And it is played from there: the next frame moves it.
    const moved = play(again, { kind: "frame", atMs: (state.frameMs ?? 0) + 55 });
    expect(moved.world.steps).toBe(6);
    expect(moved.world.player.x).toBeGreaterThan(again.world.player.x);
  });

  it("owes nothing from the run before", () => {
    const state = frames(begun(WIDE), 0, 30);
    expect(state.owedMs).toBeGreaterThan(4);
    expect(play(state, { kind: "started_over" }).owedMs).toBe(0);
  });

  it("starts a run that was lost over as it starts one that was cleared: with every heart", () => {
    const pit = bottomless();
    const lost = toTheEnd(frames(begun(pit), 0), 0);
    expect(lost.world.status).toBe("lost");

    const again = play(lost, { kind: "started_over" });
    expect(again.world).toEqual(startStage(pit));
    expect(again.world.hearts).toBe(STAGE_HEARTS);
    // And it is played from there: it falls again.
    const at = lost.frameMs ?? 0;
    expect(frames(again, at + 55).world.player.y).toBeGreaterThan(again.world.player.y);
  });

  it("gives back the stars that were taken, and puts the enemies back where they set off from", () => {
    const stage = flat(12);
    // A star in the square to the right of the one the run starts in, and an enemy far from both.
    const at = 3 * stage.width + 3;
    const busy: Stage = {
      ...stage,
      tiles: stage.tiles.map((kind, i): StageTileKind => (i === at ? "star" : kind)),
      enemies: [{ x: 10, y: 3 }],
    };
    const state = frames(
      through(begun(busy), { kind: "frame", atMs: 0 }, { kind: "held", by: "KeyD" }),
      100,
      200,
      300,
      400,
    );
    expect(state.world.taken).toEqual([at]);
    expect(state.world.enemies[0]?.x).toBeLessThan(10.5);

    const again = play(state, { kind: "started_over" });
    expect(again.world).toEqual(startStage(busy));
    expect(starsLeft(busy, again.world.taken)).toEqual([at]);
  });

  it("has again what the stage was begun with, and nothing that was given on it", () => {
    const state = begun(WIDE, ["flag-1"]);
    expect(state.world.flags).toEqual(["flag-1"]);

    const given: Play = {
      ...state,
      world: { ...state.world, flags: ["flag-1", "key", "flag-2"] },
    };
    const again = play(given, { kind: "started_over" });
    expect(again.world.flags).toEqual(["flag-1"]);
    // As often as it is started over.
    expect(play(again, { kind: "started_over" }).world.flags).toEqual(["flag-1"]);
    // A stage begun with nothing has nothing.
    const alone: Play = { ...begun(WIDE), world: { ...begun(WIDE).world, flags: ["key"] } };
    expect(play(alone, { kind: "started_over" }).world.flags).toEqual([]);
  });
});

describe("how much of the stage fits across", () => {
  it("starts as the widest view there is: 16 tiles, or all of a stage that is narrower", () => {
    expect(widestView(WIDE)).toBe(VIEW_TILES);
    expect(begun(WIDE).viewTiles).toBe(VIEW_TILES);
    expect(widestView(flat(10))).toBe(10);
    expect(begun(flat(10)).viewTiles).toBe(10);
  });

  it("is what the page measures, when that is less", () => {
    const narrow = play(begun(WIDE), { kind: "resized", tiles: 11.25 });
    expect(narrow.viewTiles).toBe(11.25);
    // And it grows back with the window, as far as the widest view.
    expect(play(narrow, { kind: "resized", tiles: 14 }).viewTiles).toBe(14);
    expect(play(narrow, { kind: "resized", tiles: 40 }).viewTiles).toBe(VIEW_TILES);
    expect(play(begun(flat(10)), { kind: "resized", tiles: 12 }).viewTiles).toBe(10);
  });

  it("is the same state, the very object, when the page measures what it measured before", () => {
    const state = begun(WIDE);
    expect(play(state, { kind: "resized", tiles: VIEW_TILES })).toBe(state);
    expect(play(state, { kind: "resized", tiles: 99 })).toBe(state);
    const narrow = play(state, { kind: "resized", tiles: 9.5 });
    expect(play(narrow, { kind: "resized", tiles: 9.5 })).toBe(narrow);
  });

  it("does not take a width there is nothing to see in, nor one that is no number", () => {
    const state = play(begun(WIDE), { kind: "resized", tiles: 12 });
    for (const tiles of [0, -3, Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(play(state, { kind: "resized", tiles })).toBe(state);
    }
    expect(play(state, { kind: "resized", tiles: Number.POSITIVE_INFINITY }).viewTiles).toBe(
      VIEW_TILES,
    );
  });

  it("leaves the run as it is", () => {
    const state = through(
      begun(WIDE),
      { kind: "frame", atMs: 0 },
      { kind: "held", by: "KeyD" },
      { kind: "frame", atMs: 30 },
    );
    const narrow = play(state, { kind: "resized", tiles: 8 });
    expect(narrow).toEqual({ ...state, viewTiles: 8 });
    expect(narrow.world).toBe(state.world);
    // Starting over does not forget it either: the window is as wide as it was.
    expect(play(narrow, { kind: "started_over" }).viewTiles).toBe(8);
  });
});

describe("the camera", () => {
  const camera = (x: number, stage = WIDE, viewTiles = widestView(stage)) =>
    cameraOf(someone({ x }), stage, viewTiles);

  it("shows a stage narrower than the view whole, and does not scroll it", () => {
    for (const x of [0.3, 5, 9.7]) {
      expect(camera(x, flat(10))).toBe(0);
      // Nor when it is asked about a view with more room than the stage has squares.
      expect(camera(x, flat(10), VIEW_TILES)).toBe(0);
    }
  });

  it("stays at the left end until the player is as far into the view as it keeps them", () => {
    expect(camera(0.3)).toBe(0);
    expect(camera(6.4)).toBe(0);
    expect(camera(6.5)).toBeGreaterThan(0);
  });

  it("follows the player from there, and stops at the right end", () => {
    expect(camera(20) - camera(10)).toBe(10);
    expect(10 - camera(10)).toBeCloseTo(VIEW_TILES * 0.4, 1);
    expect(camera(39.7)).toBe(40 - VIEW_TILES);
    expect(camera(36)).toBe(40 - VIEW_TILES);
    expect(camera(30)).toBeLessThan(40 - VIEW_TILES);
  });

  it("keeps the player as far into a narrow view as into a wide one, by its share of the width", () => {
    // Ten tiles across: the player is kept four tiles in, and not the 6.4 of the widest view.
    expect(camera(3.9, WIDE, 10)).toBe(0);
    expect(camera(5, WIDE, 10)).toBe(1);
    expect(camera(20, WIDE, 10)).toBe(16);
  });

  it("stops a narrow view where its right edge is the stage's: the end of the stage is on screen", () => {
    expect(camera(39.7, WIDE, 10)).toBe(30);
    expect(camera(34, WIDE, 10)).toBe(30);
    expect(camera(33.9, WIDE, 10)).toBeLessThan(30);
    // The widest view stops 6 tiles sooner, and would leave those 6 off a narrow screen.
    expect(camera(39.7, WIDE, VIEW_TILES)).toBe(24);
  });

  it("is on a whole dot for a view that is not a whole number of dots wide", () => {
    for (const viewTiles of [11.26, 9.99, 15.01]) {
      for (const x of [0.3, 8.123, 22.7, 39.7]) {
        expect(Number.isInteger(camera(x, WIDE, viewTiles) * 32)).toBe(true);
      }
      expect(camera(39.7, WIDE, viewTiles)).toBeCloseTo(40 - viewTiles, 1);
    }
  });

  it("moves by the same amount as the figure while it follows: the figure keeps its place on screen", () => {
    for (const viewTiles of [VIEW_TILES, 11.25]) {
      const onScreen = (x: number) => cornerOf(someone({ x }), 1).x - camera(x, WIDE, viewTiles);
      const first = onScreen(8);
      for (let x = 8; x < 24; x += 0.0137) expect(onScreen(x)).toBe(first);
    }
  });

  it("goes by 32nds of a tile: a place on one is kept, and one between two goes to the nearer", () => {
    const dot = 1 / 32;
    expect(cornerOf(someone({ x: 10 + dot, y: 4 - dot }), 1)).toEqual({ x: 9 + dot, y: 2 - dot });
    expect(cornerOf(someone({ x: 10 + 0.4 * dot, y: 4 - 0.6 * dot }), 1)).toEqual({
      x: 9,
      y: 2 - dot,
    });
    expect(camera(10 + dot) - camera(10)).toBe(dot);
    expect(camera(10 + 0.4 * dot)).toBe(camera(10));
    expect(boxOf(someone({ x: 10 + dot, y: 4 - dot }))).toMatchObject({
      x: 10 + dot - PLAYER_BOX.halfWidth,
      y: 4 - dot - PLAYER_BOX.height,
    });
  });

  it("is on a whole dot, a 32nd of a tile, and so is the figure", () => {
    for (let x = 7; x < 30; x += 0.0137) {
      const player = someone({ x, y: 4 - x / 100 });
      expect(Number.isInteger(camera(x) * 32)).toBe(true);
      const corner = cornerOf(player, 0.93);
      expect(Number.isInteger(corner.x * 32)).toBe(true);
      expect(Number.isInteger(corner.y * 32)).toBe(true);
      // The plain box is put by its middle and its soles: those are what is on a dot.
      const box = boxOf(player);
      const middle = (box.x + box.width / 2) * 32;
      const soles = (box.y + box.height) * 32;
      expect(Math.abs(middle - Math.round(middle))).toBeLessThan(1e-9);
      expect(Math.abs(soles - Math.round(soles))).toBeLessThan(1e-9);
    }
  });
});

describe("where the figure goes", () => {
  /** A picture in dots, 16 across and down: each frame is the rectangles it is drawn with. */
  function dotted(
    ...frames: (readonly [x: number, y: number, w: number, h: number])[][]
  ): RenderableSkin {
    return {
      formatVersion: 1,
      palette: [],
      parts: [
        {
          slot: "body",
          frames: frames.map((rects) => ({
            durationMs: 100,
            rects: rects.map(([x, y, w, h]) => [x, y, w, h, 0] as const),
          })),
        },
        // A part with nothing drawn on it, as every part but the body of a monster is.
        { slot: "hair", frames: [{ durationMs: 100, rects: [] }] },
      ],
    };
  }
  const person: RenderableSkin = { formatVersion: 2, rig: "humanoid", palette: [], parts: [] };
  const creature: RenderableSkin = { formatVersion: 2, rig: "creature", palette: [], parts: [] };

  it("stands a figure drawn to a rig on the rig's line", () => {
    expect(soleOf(person)).toBe(RIGS.humanoid.sole / RIGS.humanoid.canvasSize);
    expect(soleOf(creature)).toBe(RIGS.creature.sole / RIGS.creature.canvasSize);
    expect(soleOf(person)).toBeLessThan(1);
    expect(soleOf(person)).toBeGreaterThan(0.9);
    expect(soleOf(creature)).not.toBe(soleOf(person));
  });

  it("stands a figure painted in dots on the lowest row that has a dot in it", () => {
    // Down to the last row: on the bottom of the picture.
    expect(soleOf(dotted([[4, 1, 8, 15]]))).toBe(1);
    // Rows 2 to 13 of 16, as the monsters that come with the game are: two rows short of it.
    expect(soleOf(dotted([[2, 2, 12, 12]]))).toBe(14 / 16);
    // The lowest of several rectangles, wherever it is among them and however far across.
    expect(
      soleOf(
        dotted([
          [0, 0, 16, 3],
          [15, 9, 1, 2],
          [3, 4, 2, 5],
        ]),
      ),
    ).toBe(11 / 16);
  });

  it("looks at every part of the picture: the shoes are lower than the body", () => {
    const body = dotted([[4, 3, 8, 10]]);
    expect(soleOf(body)).toBe(13 / 16);
    const withShoes: RenderableSkin = {
      formatVersion: 1,
      palette: [],
      parts: [
        ...(body.formatVersion === 1 ? body.parts : []),
        { slot: "shoes", frames: [{ durationMs: 100, rects: [[4, 15, 3, 1, 0]] }] },
      ],
    };
    expect(soleOf(withShoes)).toBe(1);
  });

  it("stands a picture that plays on the lowest row of any of its frames, so that it does not bob", () => {
    expect(soleOf(dotted([[2, 2, 4, 6]], [[2, 2, 4, 10]], [[2, 2, 4, 3]]))).toBe(12 / 16);
  });

  it("stands a picture with no dot in it on its bottom edge, as one with no parts", () => {
    expect(soleOf(dotted([]))).toBe(1);
    expect(soleOf({ formatVersion: 1, palette: [], parts: [] })).toBe(1);
  });

  it("puts the middle of the picture over the middle of the body, and the line it stands on at the soles", () => {
    const player = someone({ x: 10, y: 4 });
    expect(cornerOf(player, 1)).toEqual({ x: 10 - FIGURE_TILES / 2, y: 4 - FIGURE_TILES });
    // A line three quarters of the way down the picture: a quarter of it hangs below the soles.
    expect(cornerOf(player, 0.75)).toEqual({ x: 9, y: 4 - 0.75 * FIGURE_TILES });
    expect(cornerOf(someone({ x: 3.5, y: 2 }), 0.75)).toEqual({ x: 2.5, y: 0.5 });
  });

  it("puts the plain box where the body is: as wide and as tall, on the soles", () => {
    expect(boxOf(someone({ x: 10, y: 4 }))).toEqual({
      x: 10 - PLAYER_BOX.halfWidth,
      y: 4 - PLAYER_BOX.height,
      width: PLAYER_BOX.halfWidth * 2,
      height: PLAYER_BOX.height,
    });
    // Its soles are where the soles of a picture painted in dots are.
    const player = someone({ x: 7.013, y: 3.377 });
    const box = boxOf(player);
    expect(box.y + box.height).toBeCloseTo(cornerOf(player, 1).y + FIGURE_TILES, 9);
    expect(box.x + box.width / 2).toBeCloseTo(cornerOf(player, 1).x + FIGURE_TILES / 2, 9);
  });

  it("puts an enemy's picture the same way, as big as an enemy's is", () => {
    const enemy = { x: 10, y: 4 };
    expect(ENEMY_TILES).toBeLessThan(FIGURE_TILES);
    expect(cornerOf(enemy, 1, ENEMY_TILES)).toEqual({
      x: 10 - ENEMY_TILES / 2,
      y: 4 - ENEMY_TILES,
    });
    expect(cornerOf(enemy, 0.875, ENEMY_TILES)).toEqual({ x: 9.5, y: 4 - 0.875 * ENEMY_TILES });
    // On a dot, like the player.
    const corner = cornerOf({ x: 7.013, y: 3.377 }, 0.875, ENEMY_TILES);
    expect(Number.isInteger(corner.x * 32)).toBe(true);
    expect(Number.isInteger(corner.y * 32)).toBe(true);
  });

  it("puts an enemy's plain box where its body is, which is not where a player's would be", () => {
    const enemy = { x: 10, y: 4 };
    expect(boxOf(enemy, ENEMY_BOX)).toEqual({
      x: 10 - ENEMY_BOX.halfWidth,
      y: 4 - ENEMY_BOX.height,
      width: ENEMY_BOX.halfWidth * 2,
      height: ENEMY_BOX.height,
    });
    expect(boxOf(enemy, ENEMY_BOX)).not.toEqual(boxOf(enemy));
  });
});

describe("the stars that are still there", () => {
  /** `WIDE` with a star in each of these squares of its top row. */
  function starred(...columns: number[]): Stage {
    return {
      ...WIDE,
      tiles: WIDE.tiles.map((kind, at) => (columns.includes(at) ? "star" : kind)),
    };
  }

  it("are all of the stage's while none is taken, each by its place among the squares, in order", () => {
    expect(starsLeft(starred(30, 4, 17), [])).toEqual([4, 17, 30]);
    // A star in another row is its row's width further on.
    const lower: Stage = {
      ...WIDE,
      tiles: WIDE.tiles.map((kind, at) => (at === 43 ? "star" : kind)),
    };
    expect(starsLeft(lower, [])).toEqual([43]);
  });

  it("are none on a stage without stars, whatever is said to be taken", () => {
    expect(starsLeft(WIDE, [])).toEqual([]);
    expect(starsLeft(WIDE, [4])).toEqual([]);
  });

  it("do not have one that was taken among them, in whatever order they were taken", () => {
    const stage = starred(4, 17, 30);
    expect(starsLeft(stage, [17])).toEqual([4, 30]);
    expect(starsLeft(stage, [30, 4])).toEqual([17]);
    expect(starsLeft(stage, [30, 4, 17])).toEqual([]);
  });

  it("leave the list of those taken as it was", () => {
    const taken = [17];
    starsLeft(starred(4, 17, 30), taken);
    expect(taken).toEqual([17]);
  });
});

describe("a stage in words", () => {
  it("says what the stage is called, how big it is, and how much of each thing is on it", () => {
    const stage: StageDesign = {
      ...WIDE,
      name: "やま",
      tiles: WIDE.tiles.map((kind, at) => {
        if (at === 4 || at === 17) return "star";
        return at === 45 ? "spike" : kind;
      }),
      enemies: [
        { x: 9, y: 3 },
        { x: 12, y: 3 },
        { x: 20, y: 3 },
      ],
    };
    expect(describeStage(stage)).toBe(
      "ステージ「やま」。よこ 40 ます、たて 6 ます。ほし 2 こ、とげ 1 ます、てき 3 ひき",
    );
  });

  it("says that there is none of a thing the stage has none of", () => {
    expect(describeStage({ ...flat(8), name: "はら" })).toBe(
      "ステージ「はら」。よこ 8 ます、たて 6 ます。ほし 0 こ、とげ 0 ます、てき 0 ひき",
    );
  });

  it("says that there is a friend, on a stage that has one", () => {
    const friend = { at: { x: 5, y: 3 }, script: [] };
    expect(describeStage({ ...flat(8), name: "はら", friend })).toBe(
      "ステージ「はら」。よこ 8 ます、たて 6 ます。ほし 0 こ、とげ 0 ます、てき 0 ひき、ともだち 1 にん",
    );
  });

  it("says how many squares of door there are, on a stage that has any, before the friend", () => {
    const stage = flat(8);
    const tiles = stage.tiles.slice();
    for (const at of [14, 22]) tiles[at] = "door";
    expect(describeStage({ ...stage, name: "はら", tiles })).toBe(
      "ステージ「はら」。よこ 8 ます、たて 6 ます。ほし 0 こ、とげ 0 ます、てき 0 ひき、とびら 2 ます",
    );
    const friend = { at: { x: 5, y: 3 }, script: [] };
    expect(describeStage({ ...stage, name: "はら", tiles, friend })).toMatch(
      /てき 0 ひき、とびら 2 ます、ともだち 1 にん$/,
    );
  });
});

describe("blinking", () => {
  const blinks = (invincible: number) => faint(someone({ invincible }));

  it("does not, while the player can be hurt", () => {
    expect(blinks(0)).toBe(false);
  });

  it("is faint for twelve steps and plain for the next twelve, counting down", () => {
    expect([156, 150, 145].map(blinks)).toEqual([true, true, true]);
    expect([144, 138, 133].map(blinks)).toEqual([false, false, false]);
    expect([132, 121].map(blinks)).toEqual([true, true]);
    expect([120, 109].map(blinks)).toEqual([false, false]);
  });

  it("starts faint on the step the player is hurt, and is faint on the last step before they can be again", () => {
    expect(blinks(STAGE_PHYSICS.invincible)).toBe(true);
    expect([12, 6, 1].map(blinks)).toEqual([true, true, true]);
    // Seven times faint and six times plain between the two.
    let changes = 0;
    for (let left = STAGE_PHYSICS.invincible; left > 1; left--) {
      if (blinks(left) !== blinks(left - 1)) changes += 1;
    }
    expect(changes).toBe(12);
  });
});

describe("what the figure is doing", () => {
  it("stands while it is on the ground and still, for as long as the clock says", () => {
    expect(stanceOf(someone(), 1234)).toEqual({ kind: "standing", forMs: 1234 });
    expect(stanceOf(someone({ vx: 0.4 }), 99)).toEqual({ kind: "standing", forMs: 99 });
    expect(stanceOf(someone({ vx: -0.4 }), 99)).toEqual({ kind: "standing", forMs: 99 });
  });

  it("walks while it moves along the ground, as far through a stride as the ground it has covered", () => {
    expect(stanceOf(someone({ vx: 0.5, walked: 0 }), 0)).toEqual({ kind: "walking", phase: 0 });
    const half = stanceOf(someone({ vx: 7.5, walked: STRIDE_TILES / 2 }), 0);
    expect(half).toEqual({ kind: "walking", phase: 0.5 });
    // The next stride starts where the last one ended, and a walk to the left is a walk.
    const next = stanceOf(someone({ vx: -3, walked: STRIDE_TILES * 5 + STRIDE_TILES / 4 }), 0);
    expect(next.kind).toBe("walking");
    expect(next).toMatchObject({ kind: "walking" });
    if (next.kind === "walking") expect(next.phase).toBeCloseTo(0.25, 9);
  });

  it("is in the air whenever it is off the ground, however it is moving along", () => {
    for (const vx of [0, 7.5, -7.5]) {
      expect(stanceOf(someone({ grounded: false, vx, vy: 0 }), 0).kind).toBe("airborne");
    }
  });

  it("flinches for as long as it cannot steer, as far through as that time is gone, on the ground and in the air", () => {
    const { stun } = STAGE_PHYSICS;
    expect(stanceOf(someone({ stunned: stun }), 0)).toEqual({ kind: "flinching", phase: 0 });
    expect(stanceOf(someone({ stunned: stun / 2 }), 0)).toEqual({ kind: "flinching", phase: 0.5 });
    expect(stanceOf(someone({ stunned: 1 }), 0)).toEqual({
      kind: "flinching",
      phase: 1 - 1 / stun,
    });
    // Thrown into the air, and running when it comes down: it is flinching all the same.
    expect(stanceOf(someone({ stunned: 9, grounded: false, vy: -11 }), 0).kind).toBe("flinching");
    expect(stanceOf(someone({ stunned: 9, vx: 6.5 }), 0).kind).toBe("flinching");
    // And no longer than that: nothing can hurt it for a while yet, and it stands.
    expect(stanceOf(someone({ stunned: 0, invincible: 100 }), 77)).toEqual({
      kind: "standing",
      forMs: 77,
    });
  });

  it("stands while the two talk, whatever it was doing when the world stopped", () => {
    for (const doing of [
      someone({ vx: 7.5, walked: 1 }),
      someone({ stunned: 9, vx: -6.5 }),
      someone({ grounded: false, vy: -11 }),
    ]) {
      expect(stanceOf(doing, 321, true)).toEqual({ kind: "standing", forMs: 321 });
      // And does what it was doing when they are not: the third thing said is what decides.
      expect(stanceOf(doing, 321, false)).toEqual(stanceOf(doing, 321));
      expect(stanceOf(doing, 321).kind).not.toBe("standing");
    }
  });

  it("is as far through the posture in the air as its rise or fall is fast: half-way at the top", () => {
    const phaseAt = (vy: number) => {
      const stance = stanceOf(someone({ grounded: false, vy }), 0);
      return stance.kind === "airborne" ? stance.phase : Number.NaN;
    };
    expect(phaseAt(-STAGE_PHYSICS.jump)).toBe(0);
    expect(phaseAt(-STAGE_PHYSICS.jump / 2)).toBe(0.25);
    expect(phaseAt(0)).toBe(0.5);
    expect(phaseAt(STAGE_PHYSICS.maxFall / 2)).toBe(0.75);
    expect(phaseAt(STAGE_PHYSICS.maxFall)).toBe(1);
  });
});

describe("the stride of an enemy", () => {
  it("goes by the ground it covers, and in the way it is facing", () => {
    expect(strideOf({ x: 0, facing: "right" })).toBe(0);
    expect(strideOf({ x: ENEMY_STRIDE_TILES / 4, facing: "right" })).toBeCloseTo(0.25, 9);
    // Walking to the left the place gets smaller, and the stride goes on all the same.
    const at = 10 * ENEMY_STRIDE_TILES;
    const further = at - ENEMY_STRIDE_TILES / 4;
    expect(strideOf({ x: at, facing: "left" })).toBeCloseTo(0, 9);
    expect(strideOf({ x: further, facing: "left" })).toBeCloseTo(0.25, 9);
    expect(strideOf({ x: further, facing: "right" })).toBeCloseTo(0.75, 9);
  });

  it("is a place in a clip wherever the enemy is", () => {
    for (const facing of ["left", "right"] as const) {
      for (let x = 0; x < 9; x += 0.13) {
        const phase = strideOf({ x, facing });
        expect(phase).toBeGreaterThanOrEqual(0);
        expect(phase).toBeLessThan(1);
      }
    }
  });

  it("is as long beside the enemy as the player's is beside the player", () => {
    expect(ENEMY_STRIDE_TILES / ENEMY_TILES).toBe(STRIDE_TILES / FIGURE_TILES);
  });
});

describe("whether an enemy may be in view", () => {
  // The view shows the stage from the 10th tile to the 26th.
  const seen = (x: number) => mayBeSeen({ x }, 10, 16);

  it("is so for as long as any of its picture is, at either edge", () => {
    expect([10, 18, 26].map(seen)).toEqual([true, true, true]);
    // The picture is as wide on each side of the middle as this, and still sticks out into the view.
    const half = ENEMY_TILES / 2;
    expect([10 - half + 0.01, 26 + half - 0.01].map(seen)).toEqual([true, true]);
  });

  it("is not so further away", () => {
    expect([0, 10 - 2 * ENEMY_TILES, 26 + 2 * ENEMY_TILES, 60].map(seen)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });
});

// ---------------------------------------------------------------------------
// Talking
// ---------------------------------------------------------------------------

function say(text: string, who: TalkSpeaker = "friend"): TalkLine {
  return { kind: "say", who, text };
}

function ask(text: string, ...answers: TalkAnswer[]): TalkLine {
  return { kind: "ask", who: "friend", text, answers };
}

function answer(text: string, ...after: TalkLine[]): TalkAnswer {
  return { text, after };
}

/** A line, a question with three answers, and a line that every answer comes back to. */
const SCRIPT: readonly TalkLine[] = [
  say("やあ"),
  ask(
    "ほしい？",
    answer("ほしい", say("どうぞ"), say("ありがとう", "me")),
    answer("いらない", say("そう？")),
    answer("わからない"),
  ),
  say("またね"),
];

/** `WIDE` with a friend in a square of the row a run starts in, saying `SCRIPT` unless the test says otherwise. */
function withFriend(x: number, script: readonly TalkLine[] = SCRIPT): Stage {
  return { ...WIDE, friend: { at: { x, y: 3 }, script } };
}

/** The friend is in the square beside the start: a run begins within reach of them. */
const NEAR = withFriend(3);
/** The friend is far down the stage. */
const FAR = withFriend(30);

/** The state with the player somewhere else, as they would be had they got there. */
function moved(state: Play, to: Partial<StagePlayer>): Play {
  return { ...state, world: { ...state.world, player: { ...state.world.player, ...to } } };
}

const E: PlayEvent = { kind: "held", by: TALK_KEY };
const E_UP: PlayEvent = { kind: "let_go", by: TALK_KEY };
const SPACE: PlayEvent = { kind: "held", by: "Space" };
const SPACE_UP: PlayEvent = { kind: "let_go", by: "Space" };
/** The space bar pressed and let go: on by one from whatever is on show. */
const ON: PlayEvent[] = [SPACE, SPACE_UP];

/** What is on show: the words, for a question the answer that is picked out, or what is given. */
function shown(state: Play): string {
  const { talk } = state;
  if (talk === null) return "nobody is talking";
  if (talk.phase === "given") return `(${talk.flag})`;
  return talk.phase === "saying" ? talk.text : `${talk.text} → ${talk.answers[talk.choice]}`;
}

describe("the keys the stage hears", () => {
  it("are the ones that hold a control down, the one that talks, and Enter", () => {
    for (const key of ["ArrowLeft", "KeyA", "ArrowRight", "KeyD", "Space", "ArrowUp", "KeyW"]) {
      expect(hears(key)).toBe(true);
    }
    expect(TALK_KEY).toBe("KeyE");
    expect(hears(TALK_KEY)).toBe(true);
    expect(hears("Enter")).toBe(true);
    for (const button of Object.values(BUTTONS)) expect(hears(button)).toBe(true);
  });

  it("are no others: the page keeps the keys it scrolls and moves the focus with", () => {
    for (const other of [
      "ArrowDown",
      "KeyS",
      "Tab",
      "PageDown",
      "Escape",
      "e",
      "",
      "constructor",
    ]) {
      expect(hears(other)).toBe(false);
    }
  });
});

describe("whether there is somebody to talk to", () => {
  /** A run on `NEAR`, with the player put somewhere. The friend stands at (3.5, 4). */
  const at = (to: Partial<StagePlayer>) => moved(begun(NEAR), to);

  it("has the friend standing in the middle of their square, on its bottom edge", () => {
    expect(friendPlace({ at: { x: 3, y: 3 }, script: [] })).toEqual({ x: 3.5, y: 4 });
    const where: Position = friendPlace({ at: { x: 0, y: 0 }, script: SCRIPT });
    expect(where).toEqual({ x: 0.5, y: 1 });
  });

  it("is nobody on a stage without a friend", () => {
    expect(canTalk(begun(WIDE))).toBe(false);
  });

  it("is the friend, for a player who stands beside them", () => {
    // A run on `NEAR` begins a tile from the friend.
    expect(canTalk(begun(NEAR))).toBe(true);
    expect(canTalk(begun(FAR))).toBe(false);
  });

  it("is the friend from less than 1.7 tiles to either side, and no further", () => {
    expect(TALK_REACH.across).toBe(1.7);
    for (const x of [3.5, 3.5 - 1.69, 3.5 + 1.69]) expect(canTalk(at({ x }))).toBe(true);
    for (const x of [3.5 - 1.71, 3.5 + 1.71, 30]) expect(canTalk(at({ x }))).toBe(false);
  });

  it("is the friend from less than 1.2 tiles above or below, and no further", () => {
    expect(TALK_REACH.up).toBe(1.2);
    for (const y of [4, 4 - 1.19, 4 + 1.19]) expect(canTalk(at({ y }))).toBe(true);
    for (const y of [4 - 1.21, 4 + 1.21]) expect(canTalk(at({ y }))).toBe(false);
    // Near across and near up or down, both: one alone is not near.
    expect(canTalk(at({ x: 3.5 + 1.71, y: 4 - 1.19 }))).toBe(false);
  });

  it("is nobody for a player who is in the air, however near", () => {
    expect(canTalk(at({ grounded: false }))).toBe(false);
  });

  it("is nobody once the run is over, cleared or lost", () => {
    const run = begun(NEAR);
    for (const status of ["cleared", "lost"] as const) {
      expect(canTalk({ ...run, world: { ...run.world, status } })).toBe(false);
    }
  });

  it("is nobody while the two are talking already", () => {
    expect(canTalk(play(begun(NEAR), E))).toBe(false);
  });

  it("is nobody where the friend has nothing to say, from the start or once it has all been said", () => {
    expect(canTalk(begun(withFriend(3, [])))).toBe(false);

    const once = begun(
      withFriend(3, [
        { kind: "if", flag: "key", yes: [], no: [say("どうぞ"), { kind: "give", flag: "key" }] },
      ]),
    );
    expect(canTalk(once)).toBe(true);
    const given = through(once, E, E_UP, ...ON, ...ON);
    expect(given.talk).toBeNull();
    expect(given.world.flags).toEqual(["key"]);
    expect(canTalk(given)).toBe(false);
  });

  it("is the friend for as long as they have a mark to leave, though nothing is shown", () => {
    const silent = begun(withFriend(3, [{ kind: "give", flag: "flag-1" }]));
    expect(canTalk(silent)).toBe(true);
    expect(canTalk(play(silent, E))).toBe(false);
  });
});

describe("beginning a talk", () => {
  it("lays the friend's script out as the stage is begun, and nothing for a stage without a friend", () => {
    const state = begun(NEAR);
    expect(state.script).toEqual(compileTalk(SCRIPT));
    expect(state.talk).toBeNull();
    expect(begun(WIDE).script).toEqual([]);
    // Once: it is the same list after a talk as before one.
    expect(through(state, E, E_UP, ...ON).script).toBe(state.script);
  });

  it("begins with the key that talks, at the first thing the friend has to say", () => {
    const state = play(begun(NEAR), E);
    expect(state.talk).toEqual({ phase: "saying", at: 0, who: "friend", text: "やあ" });
  });

  it("begins with the button on screen as well", () => {
    expect(shown(play(begun(NEAR), { kind: "talked" }))).toBe("やあ");
  });

  it("begins with a question, picked out at its first answer, when that is what the friend has first", () => {
    const stage = withFriend(3, [ask("どっち？", answer("みぎ"), answer("ひだり"))]);
    expect(play(begun(stage), E).talk).toEqual({
      phase: "asking",
      at: 0,
      who: "friend",
      text: "どっち？",
      answers: ["みぎ", "ひだり"],
      choice: 0,
    });
  });

  it("does not begin out of reach of the friend: it is the same state, the very object", () => {
    const state = begun(FAR);
    expect(play(state, E)).toBe(state);
    expect(play(state, { kind: "talked" })).toBe(state);
    const inTheAir = moved(begun(NEAR), { grounded: false });
    expect(play(inTheAir, E)).toBe(inTheAir);
  });

  it("does not begin on a stage with no friend, nor with a friend who has nothing to say", () => {
    const alone = begun(WIDE);
    expect(play(alone, E)).toBe(alone);
    expect(play(alone, { kind: "talked" })).toBe(alone);
    const silent = begun(withFriend(3, []));
    expect(play(silent, E)).toBe(silent);
    expect(play(silent, { kind: "talked" })).toBe(silent);
  });

  it("does not begin again while the two are talking", () => {
    const talking = play(begun(NEAR), { kind: "talked" });
    expect(play(talking, { kind: "talked" })).toBe(talking);
  });

  it("begins as soon as the player comes within reach with the key down: a key that repeats is heard", () => {
    const away = moved(begun(NEAR), { x: 30 });
    // Out of reach the key does nothing, and nothing is kept of its being down.
    expect(play(away, E)).toBe(away);
    expect(shown(play(moved(away, { x: 3 }), E))).toBe("やあ");
  });

  it("lets go of everything that is held, and what was down is the talk's", () => {
    const running = through(
      begun(NEAR),
      { kind: "held", by: "ArrowRight" },
      { kind: "held", by: BUTTONS.jump },
    );
    const talking = play(running, E);
    expect(talking.held).toEqual([]);
    expect(inputOf(talking.held)).toEqual({ left: false, right: false, jump: false });
    // What was held, and the key that began the talk.
    expect(talking.spent).toEqual(["ArrowRight", BUTTONS.jump, TALK_KEY]);
    // Begun by the button, there is no key to keep.
    expect(play(running, { kind: "talked" }).spent).toEqual(["ArrowRight", BUTTONS.jump]);
  });
});

describe("while the two talk", () => {
  /** A talk on `NEAR` that the key began and has been let go of: the first line is on show. */
  const talking = () => through(begun(NEAR), E, E_UP);
  /** The same, on from the first line: the question is on show. */
  const asked = () => through(talking(), ...ON);

  it("takes no step, however much time goes by, and owes none of it", () => {
    const before = frames(begun(NEAR), 1000, 1021);
    expect(before.world.steps).toBe(2);
    const state = play(before, E);
    const later = frames(state, 1040, 1500, 9000);
    // The very world: nobody moved, and no enemy either.
    expect(later.world).toBe(state.world);
    expect(later.owedMs).toBe(state.owedMs);
    expect(later.frameMs).toBe(9000);
  });

  it("takes up where it stood when the talk ends: the time the talk took is not stepped through", () => {
    const state = frames(through(begun(NEAR), { kind: "frame", atMs: 1000 }, E, E_UP), 5000, 9000);
    const over = through(state, ...ON, { kind: "answered", answer: 2 }, ...ON);
    expect(over.talk).toBeNull();
    // A frame 16 ms after the last one of the talk is worth 16 ms, and not eight seconds.
    const next = play(over, { kind: "frame", atMs: 9016 });
    expect(next.world.steps).toBe(1);
  });

  it.each(["Space", "Enter", TALK_KEY, BUTTONS.jump])(
    "goes on from a line when %s goes down",
    (by) => {
      expect(shown(play(talking(), { kind: "held", by }))).toBe("ほしい？ → ほしい");
    },
  );

  it("goes on from a line with the button under it", () => {
    expect(shown(play(talking(), { kind: "went_on" }))).toBe("ほしい？ → ほしい");
  });

  it("goes on once for a key that goes down: it has to be let go before it goes on again", () => {
    // The key that began the talk is still down, and says nothing more until it is let go.
    const begunByKey = play(begun(NEAR), E);
    expect(play(begunByKey, E)).toBe(begunByKey);
    expect(shown(through(begunByKey, E_UP, E))).toBe("ほしい？ → ほしい");

    const once = play(talking(), SPACE);
    expect(play(once, SPACE)).toBe(once);
    expect(shown(through(once, SPACE_UP, SPACE))).toBe("どうぞ");
  });

  it("holds nothing down for what goes down: nobody runs or jumps, and the keys are the talk's", () => {
    const state = through(
      talking(),
      { kind: "held", by: "ArrowRight" },
      { kind: "held", by: "KeyW" },
      { kind: "held", by: BUTTONS.left },
    );
    expect(state.held).toEqual([]);
    expect(state.spent).toEqual(["ArrowRight", "KeyW", BUTTONS.left]);
    // None of them goes on from a line, or does anything else to it.
    expect(shown(state)).toBe("やあ");
  });

  it("is the same state for a key the stage has no use for", () => {
    const state = talking();
    expect(play(state, { kind: "held", by: "KeyQ" })).toBe(state);
    expect(play(state, { kind: "held", by: "ArrowDown" })).toBe(state);
  });

  it("picks out the first answer of a question, and the next and the one before with right and left", () => {
    const state = asked();
    expect(shown(state)).toBe("ほしい？ → ほしい");
    const right = (by: string) => [{ kind: "held", by } as const, { kind: "let_go", by } as const];
    expect(shown(through(state, ...right("ArrowRight")))).toBe("ほしい？ → いらない");
    expect(shown(through(state, ...right("KeyD"), ...right(BUTTONS.right)))).toBe(
      "ほしい？ → わからない",
    );
    expect(
      shown(through(state, ...right("ArrowRight"), ...right("ArrowRight"), ...right("ArrowLeft"))),
    ).toBe("ほしい？ → いらない");
    expect(shown(through(state, ...right("KeyD"), ...right("KeyA"), ...right(BUTTONS.left)))).toBe(
      "ほしい？ → ほしい",
    );
  });

  it("picks out no answer before the first or after the last", () => {
    const state = asked();
    const press = (by: string) => [{ kind: "held", by } as const, { kind: "let_go", by } as const];
    const first = through(state, ...press("ArrowLeft"));
    expect(first.talk).toBe(state.talk);
    const last = through(state, ...press("ArrowRight"), ...press("ArrowRight"));
    expect(through(last, ...press("ArrowRight")).talk).toBe(last.talk);
    expect(shown(last)).toBe("ほしい？ → わからない");
  });

  it("leaves a line as it is for left and right: there is nothing to pick from", () => {
    const state = talking();
    expect(play(state, { kind: "held", by: "ArrowRight" }).talk).toBe(state.talk);
    expect(play(state, { kind: "held", by: "ArrowLeft" }).talk).toBe(state.talk);
  });

  it.each(["Space", "Enter", TALK_KEY, BUTTONS.jump])(
    "answers with the answer that is picked out when %s goes down",
    (by) => {
      const second = through(
        asked(),
        { kind: "held", by: "ArrowRight" },
        { kind: "let_go", by: "ArrowRight" },
      );
      expect(shown(play(second, { kind: "held", by }))).toBe("そう？");
      expect(shown(play(asked(), { kind: "held", by }))).toBe("どうぞ");
    },
  );

  it("answers with the answer that is pressed, whichever is picked out", () => {
    const state = asked();
    expect(shown(play(state, { kind: "answered", answer: 0 }))).toBe("どうぞ");
    expect(shown(play(state, { kind: "answered", answer: 1 }))).toBe("そう？");
    // The third has nothing under it: the talk goes on with what is under the question.
    expect(shown(play(state, { kind: "answered", answer: 2 }))).toBe("またね");
  });

  it("goes on from the button under a line only for a line: a question waits for its answer", () => {
    // The answer that is picked out is the button's as it is a key's.
    expect(shown(play(asked(), { kind: "went_on" }))).toBe("どうぞ");
  });

  it("is the same state for an answer that is not there, and for an answer to a line", () => {
    const question = asked();
    for (const place of [-1, 3, 0.5, Number.NaN]) {
      expect(play(question, { kind: "answered", answer: place })).toBe(question);
    }
    const line = talking();
    expect(play(line, { kind: "answered", answer: 0 })).toBe(line);
  });

  it("is the same state for the buttons of a talk when nobody is talking", () => {
    const state = begun(NEAR);
    expect(play(state, { kind: "went_on" })).toBe(state);
    expect(play(state, { kind: "answered", answer: 0 })).toBe(state);
  });

  it("says every line down one answer, and then the one under the question, and then is over", () => {
    const said: string[] = [];
    let state = talking();
    for (let presses = 0; state.talk !== null && presses < 20; presses++) {
      said.push(shown(state));
      state = through(state, ...ON);
    }
    expect(said).toEqual(["やあ", "ほしい？ → ほしい", "どうぞ", "ありがとう", "またね"]);
    expect(state.talk).toBeNull();
    // And it can begin again, from the first line.
    expect(shown(through(state, E))).toBe("やあ");
  });

  it("steps the world again once the talk is over", () => {
    const over = through(frames(talking(), 1000), ...ON, { kind: "answered", answer: 2 }, ...ON);
    expect(over.talk).toBeNull();
    // 51 ms after the last frame of the talk: six steps of a 120th of a second.
    expect(frames(over, 1051).world.steps).toBe(6);
  });

  it("does not jump with the key that ended the talk, for as long as it stays down", () => {
    // The last line is on show, and the space bar goes down and stays down.
    const last = through(frames(talking(), 1000), ...ON, { kind: "answered", answer: 2 });
    expect(shown(last)).toBe("またね");
    const over = play(last, SPACE);
    expect(over.talk).toBeNull();
    expect(inputOf(over.held)).toEqual({ left: false, right: false, jump: false });
    // It repeats, as a key that is down does, and that is not news.
    expect(play(over, SPACE)).toBe(over);
    const later = frames(over, 1100, 1200);
    expect(later.world.player.grounded).toBe(true);
    expect(later.world.player.y).toBe(over.world.player.y);

    // Let go and down again, it jumps.
    const again = frames(through(later, SPACE_UP, SPACE), 1250);
    expect(inputOf(again.held).jump).toBe(true);
    expect(again.world.player.y).toBeLessThan(over.world.player.y);
  });

  it("does not run with a key that was down when the talk began, until it is let go and goes down again", () => {
    const running = play(frames(begun(NEAR), 1000), { kind: "held", by: "ArrowRight" });
    const over = through(running, E, E_UP, ...ON, { kind: "answered", answer: 2 }, ...ON);
    expect(over.talk).toBeNull();
    expect(play(over, { kind: "held", by: "ArrowRight" })).toBe(over);
    expect(frames(over, 1100).world.player.x).toBe(running.world.player.x);

    const again = through(
      over,
      { kind: "let_go", by: "ArrowRight" },
      { kind: "held", by: "ArrowRight" },
    );
    expect(again.held).toEqual(["ArrowRight"]);
    expect(again.spent).toEqual([]);
    expect(frames(again, 1200).world.player.x).toBeGreaterThan(running.world.player.x);
  });

  it("is not gone on with by a finger that slides onto another button, which holds nothing till it is over", () => {
    const talking = through(
      begun(NEAR),
      { kind: "held", by: BUTTONS.right },
      { kind: "talked" },
      { kind: "slid", from: BUTTONS.right, to: BUTTONS.jump },
    );
    expect(talking.talk).toEqual(play(begun(NEAR), { kind: "talked" }).talk);
    expect({ held: talking.held, spent: talking.spent }).toEqual({
      held: [],
      spent: [BUTTONS.jump],
    });
  });

  it("forgets what was down when the window loses the keyboard", () => {
    const state = through(talking(), SPACE, { kind: "held", by: "ArrowRight" });
    expect(state.spent).toEqual(["Space", "ArrowRight"]);
    const lost = play(state, { kind: "all_let_go" });
    expect(lost.spent).toEqual([]);
    expect(lost.held).toEqual([]);
    // The talk is where it was.
    expect(lost.talk).toBe(state.talk);
  });

  it("is over when the run is started over", () => {
    const state = play(talking(), { kind: "started_over" });
    expect(state.talk).toBeNull();
    expect(state.world).toEqual(startStage(NEAR));
  });
});

describe("what a talk gives", () => {
  const give = (flag: TalkFlag): TalkLine => ({ kind: "give", flag });

  /**
   * The key for whoever says they want it, and something else to say to one
   * who has it. Each talk leaves the first mark.
   */
  const OFFER: readonly TalkLine[] = [
    {
      kind: "if",
      flag: "key",
      yes: [say("もうわたした")],
      no: [ask("かぎ、いる？", answer("いる", give("key"), say("どうぞ")), answer("いらない"))],
    },
    give("flag-1"),
    say("またね"),
  ];
  const OFFERING = withFriend(3, OFFER);

  /** A talk on `OFFERING`, begun by the key that talks and that key let go of. */
  const offered = () => through(begun(OFFERING), E, E_UP);

  it("is the run's from when the talk comes to it, while the two go on talking", () => {
    const question = offered();
    expect(shown(question)).toBe("かぎ、いる？ → いる");
    expect(question.world.flags).toEqual([]);

    const given = through(question, ...ON);
    expect(shown(given)).toBe("(key)");
    expect(given.world.flags).toEqual(["key"]);
    // Nothing else in the world has changed, and no step has been taken.
    expect(given.world).toEqual({ ...question.world, flags: ["key"] });

    // On from the key as from a line, by the keys and by the button under it.
    expect(shown(through(given, ...ON))).toBe("どうぞ");
    expect(shown(play(given, { kind: "went_on" }))).toBe("どうぞ");
  });

  it("is given by the answer that is pressed as by the one that is picked out", () => {
    expect(play(offered(), { kind: "answered", answer: 0 }).world.flags).toEqual(["key"]);
    const refused = play(offered(), { kind: "answered", answer: 1 });
    expect(shown(refused)).toBe("またね");
    expect(refused.world.flags).toEqual(["flag-1"]);
  });

  it("is what the lines under an answer go by, however the answer was given", () => {
    const met: TalkLine = {
      kind: "if",
      flag: "flag-1",
      yes: [say("また会ったね")],
      no: [say("はじめまして")],
    };
    const meeting = withFriend(3, [ask("だれ？", answer("ともだち", met)), give("flag-1")]);
    const first = through(begun(meeting), E, E_UP);
    expect(shown(through(first, ...ON))).toBe("はじめまして");
    expect(shown(play(first, { kind: "answered", answer: 0 }))).toBe("はじめまして");

    const second = through(first, ...ON, ...ON, E, E_UP);
    expect(second.world.flags).toEqual(["flag-1"]);
    expect(shown(through(second, ...ON))).toBe("また会ったね");
    expect(shown(play(second, { kind: "answered", answer: 0 }))).toBe("また会ったね");
  });

  it("shows no mark as it is given, and has the line after it on show", () => {
    const last = through(offered(), ...ON, ...ON, ...ON);
    expect(shown(last)).toBe("またね");
    expect(last.world.flags).toEqual(["key", "flag-1"]);
  });

  it("leaves the world the very world it was for as long as nothing is given", () => {
    const before = begun(NEAR);
    const question = through(before, E, E_UP, ...ON);
    expect(shown(question)).toBe("ほしい？ → ほしい");
    expect(question.world).toBe(before.world);
    // Nor does what the run already has change it, when it is given again.
    const again = through(
      { ...before, script: compileTalk([give("key")]), world: { ...before.world, flags: ["key"] } },
      E,
    );
    expect(shown(again)).toBe("(key)");
    expect(again.world.flags).toEqual(["key"]);
  });

  it("is still the run's when the talk is over: the friend goes by it the next time", () => {
    const over = through(offered(), ...ON, ...ON, ...ON, ...ON);
    expect(over.talk).toBeNull();
    expect(over.world.flags).toEqual(["key", "flag-1"]);
    // Steps are taken, and it is still there.
    const later = frames(over, 1000, 1100);
    expect(later.world.steps).toBeGreaterThan(0);
    expect(later.world.flags).toEqual(["key", "flag-1"]);

    const next = through(later, E, E_UP);
    expect(shown(next)).toBe("もうわたした");
    expect(shown(through(next, ...ON))).toBe("またね");
  });

  it("is given by a friend who shows nothing, and no talk begins: what is held stays held", () => {
    const silent = through(begun(withFriend(3, [give("flag-2")])), {
      kind: "held",
      by: "ArrowRight",
    });
    const after = play(silent, { kind: "talked" });
    expect(after.talk).toBeNull();
    expect(after.world.flags).toEqual(["flag-2"]);
    expect(after.held).toEqual(["ArrowRight"]);
    expect(after.spent).toEqual([]);
    // The second time there is nothing more to give: it is the same state, the very object.
    expect(play(after, { kind: "talked" })).toBe(after);
  });

  it("opens the door the player is up against, and they run on through it", () => {
    // `OFFERING` with a door beside the friend, as tall as the player, and a wall on it.
    const { width } = WIDE;
    const gate = OFFERING.tiles.map((kind, at): StageTileKind => {
      if (at % width !== 5) return kind;
      const row = Math.floor(at / width);
      return row < 2 ? "block" : row < 4 ? "door" : kind;
    });
    const RIGHT: PlayEvent = { kind: "held", by: "ArrowRight" };
    const against = frames(
      play(begun({ ...OFFERING, tiles: gate }), RIGHT),
      1000,
      1100,
      1200,
      1300,
      1400,
      1500,
      1600,
    );
    expect(against.world.player.x).toBeCloseTo(5 - PLAYER_BOX.halfWidth, 2);
    expect(canTalk(against)).toBe(true);

    const given = through(
      against,
      E,
      E_UP,
      { kind: "let_go", by: "ArrowRight" },
      ...ON,
      ...ON,
      ...ON,
      ...ON,
    );
    expect(given.talk).toBeNull();
    const beyond = frames(play(given, RIGHT), 1700, 1800, 1900, 2000);
    expect(beyond.world.player.x).toBeGreaterThan(6);
  });

  it("is gone when the run is started over, in a talk or out of one: the friend offers it again", () => {
    const given = through(offered(), ...ON);
    expect(given.world.flags).toEqual(["key"]);
    const again = play(given, { kind: "started_over" });
    expect(again.talk).toBeNull();
    expect(again.world.flags).toEqual([]);
    expect(shown(through(again, E))).toBe("かぎ、いる？ → いる");
  });
});
