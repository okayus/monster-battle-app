import { describe, expect, it } from "vitest";

import { ENEMY_BOX, PLAYER_BOX, STAGE_HEARTS, STAGE_PHYSICS, startStage } from "@mba/core";
import type { Stage, StageDesign, StagePlayer, StageTileKind } from "@mba/core";
import { RIGS } from "@mba/sprite";
import type { RenderableSkin } from "@mba/sprite";

import {
  BUTTONS,
  ENEMY_TILES,
  FIGURE_TILES,
  LONGEST_FRAME_MS,
  STRIDE_TILES,
  VIEW_TILES,
  begun,
  boxOf,
  cameraOf,
  controlOf,
  cornerOf,
  describeStage,
  faint,
  inputOf,
  play,
  soleOf,
  stanceOf,
  starsLeft,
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
