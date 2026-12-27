import { describe, expect, it } from "vitest";

import { STAGE_LIMITS, STAGE_TILE_KINDS, checkStage, startStage } from "@mba/core";
import type { Position, Stage, StageDesign, StageFriend, StageTileKind } from "@mba/core";

import { VIEW_TILES } from "../stage/model.js";
import {
  BRUSHES,
  NARROWEST,
  NEW_HEIGHT,
  NEW_WIDTH,
  WIDTH_STEP,
  canNarrow,
  canWiden,
  farthest,
  made,
  newStage,
  squaresInView,
  strokes,
  toDesign,
  whatIsAt,
  whyNotKept,
} from "./model.js";
import type { Brush, MakeEvent, Making } from "./model.js";
import { GREETING } from "./script.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Frozen all the way down: a function that wrote to what it was handed would throw. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) frozen(inner);
  }
  return value;
}

/** A new stage, frozen: nothing below may write to the state it is given. */
function fresh(): Making {
  return frozen(newStage());
}

/** The state after these, in order. Each state on the way is frozen too. */
function after(state: Making, ...events: MakeEvent[]): Making {
  return events.reduce((now, event) => frozen(made(now, event)), state);
}

/** A press on a square with a brush. */
function press(brush: Brush, x: number, y: number): MakeEvent[] {
  return [
    { kind: "brush_picked", brush },
    { kind: "pressed", at: { x, y } },
  ];
}

function kindAt(stage: Stage, x: number, y: number): StageTileKind | undefined {
  return stage.tiles[y * stage.width + x];
}

/** The stage as rows of letters: what each square holds, as `whatIsAt` says it. */
function picture(stage: Stage): string[] {
  const letters: Record<Brush, string> = {
    empty: ".",
    ground: "#",
    block: "B",
    star: "*",
    spike: "^",
    door: "D",
    start: "S",
    goal: "G",
    enemy: "E",
    friend: "F",
  };
  return Array.from({ length: stage.height }, (_, y) =>
    Array.from({ length: stage.width }, (_, x) => letters[whatIsAt(stage, { x, y })]).join(""),
  );
}

/** Where a new stage has its start and its goal, and the row they stand in. */
const START = { x: 2, y: 9 };
const GOAL = { x: 29, y: 9 };
const STANDING = 9;

// ---------------------------------------------------------------------------

describe("a new stage", () => {
  it("is flat ground with the start near one end and the goal near the other", () => {
    const { stage } = fresh();
    expect(picture(stage)).toEqual([
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "..S..........................G..",
      "################################",
      "################################",
    ]);
    expect([stage.width, stage.height]).toEqual([NEW_WIDTH, NEW_HEIGHT]);
    expect(stage.start).toEqual(START);
    expect(stage.goal).toEqual(GOAL);
    expect(stage.enemies).toEqual([]);
  });

  it("can be played as it is: it would be kept, and the player stands on the ground", () => {
    const state = fresh();
    expect(checkStage(toDesign(state)).ok).toBe(true);
    expect(startStage(state.stage).player.grounded).toBe(true);
  });

  it("is shown from its left end, as wide as a stage is played through, with the ground brush in hand", () => {
    const state = fresh();
    expect(state.from).toBe(0);
    expect(state.across).toBe(VIEW_TILES);
    expect(state.brush).toBe("ground");
  });

  it("is a new one every time: drawing on one leaves the next as it was", () => {
    const one = newStage();
    const other = newStage();
    expect(other).toEqual(one);
    expect(other.stage.tiles).not.toBe(one.stage.tiles);
  });
});

describe("picking a brush", () => {
  it("offers every kind a square is made of, and the four things that are put on one", () => {
    expect(BRUSHES).toEqual([...STAGE_TILE_KINDS, "start", "goal", "enemy", "friend"]);
  });

  it("takes the brush that was picked, and is not news when it is the one in hand", () => {
    const state = fresh();
    expect(after(state, { kind: "brush_picked", brush: "star" }).brush).toBe("star");
    expect(made(state, { kind: "brush_picked", brush: "ground" })).toBe(state);
  });

  it.each(STAGE_TILE_KINDS)("paints %s in a stroke", (kind) => {
    expect(strokes(kind)).toBe(true);
  });

  it.each(["start", "goal", "enemy", "friend"] as const)(
    "puts the %s down one press at a time",
    (brush) => {
      expect(strokes(brush)).toBe(false);
    },
  );
});

describe("painting a square", () => {
  it.each(STAGE_TILE_KINDS)("makes the square of the kind in hand: %s", (kind) => {
    // A square of ground for the brush that rubs out, and one of nothing for the others.
    const [x, y] = kind === "empty" ? [5, 10] : [5, 4];
    const state = fresh();
    const next = after(state, ...press(kind, x, y));
    expect(kindAt(next.stage, x, y)).toBe(kind);
    // Nothing else: every other square is as it was.
    const others = next.stage.tiles.filter((_, at) => at !== y * NEW_WIDTH + x);
    expect(others).toEqual(state.stage.tiles.filter((_, at) => at !== y * NEW_WIDTH + x));
    expect(next.stage.start).toBe(state.stage.start);
    expect(next.stage.goal).toBe(state.stage.goal);
  });

  it("is not news where the square is already of that kind: a drag over what is painted draws nothing again", () => {
    const state = after(fresh(), ...press("block", 5, 4));
    expect(made(state, { kind: "pressed", at: { x: 5, y: 4 } })).toBe(state);
  });

  it.each(STAGE_TILE_KINDS)(
    "leaves the squares the run starts in, the goal's and the friend's as they are: %s",
    (kind) => {
      const state = after(fresh(), ...press("friend", 7, 9), { kind: "brush_picked", brush: kind });
      for (const at of [START, { x: START.x, y: START.y - 1 }, GOAL, { x: 7, y: 9 }]) {
        expect(made(state, { kind: "pressed", at })).toBe(state);
      }
    },
  );

  it("paints right beside them, and over the player's head", () => {
    const state = after(
      fresh(),
      ...press("block", START.x + 1, START.y),
      ...press("block", START.x, START.y - 2),
      ...press("block", GOAL.x, GOAL.y - 1),
    );
    expect(picture(state.stage).slice(6, 10)).toEqual([
      "................................",
      "..B.............................",
      ".............................B..",
      "..SB.........................G..",
    ]);
    expect(checkStage(toDesign(state)).ok).toBe(true);
  });

  it.each(STAGE_TILE_KINDS)("takes away an enemy that stood in the square: %s", (kind) => {
    const state = after(fresh(), ...press("enemy", 7, STANDING), ...press("enemy", 9, STANDING));
    const next = after(state, ...press(kind, 7, STANDING));
    expect(next.stage.enemies).toEqual([{ x: 9, y: STANDING }]);
    expect(kindAt(next.stage, 7, STANDING)).toBe(kind);
  });

  it.each([
    ["past the right edge", { x: NEW_WIDTH, y: 3 }],
    ["past the left edge", { x: -1, y: 3 }],
    ["under the stage", { x: 3, y: NEW_HEIGHT }],
    ["above it", { x: 3, y: -1 }],
    ["between two squares", { x: 3.5, y: 3 }],
  ])("is not news for a press %s", (_label, at) => {
    const state = after(fresh(), { kind: "brush_picked", brush: "block" });
    expect(made(state, { kind: "pressed", at })).toBe(state);
  });
});

describe("moving the start", () => {
  it("starts the run in the square that was pressed", () => {
    const next = after(fresh(), ...press("start", 6, 4));
    expect(next.stage.start).toEqual({ x: 6, y: 4 });
    expect(startStage(next.stage).player).toMatchObject({ x: 6.5, y: 5, grounded: false });
  });

  it("makes room for the player: the square and the one above it are emptied, and an enemy there is gone", () => {
    const state = after(
      fresh(),
      ...press("block", 6, 9),
      ...press("star", 6, 8),
      ...press("block", 6, 7),
      ...press("enemy", 8, 8),
    );
    const next = after(state, ...press("start", 6, 9), ...press("start", 8, 9));
    expect(picture(next.stage).slice(7, 10)).toEqual([
      "......B.........................",
      "................................",
      "........S....................G..",
    ]);
    expect(next.stage.enemies).toEqual([]);
    expect(checkStage(toDesign(next)).ok).toBe(true);
  });

  it("goes into the ground, which opens for it", () => {
    const next = after(fresh(), ...press("start", 6, 11));
    expect(picture(next.stage).slice(9, 12)).toEqual([
      ".............................G..",
      "######.#########################",
      "######S#########################",
    ]);
    expect(checkStage(toDesign(next)).ok).toBe(true);
  });

  it("goes in the top row, where there is no square above to empty", () => {
    const state = after(fresh(), ...press("star", 6, 0));
    const next = after(state, ...press("start", 6, 0));
    expect(next.stage.start).toEqual({ x: 6, y: 0 });
    expect(kindAt(next.stage, 6, 0)).toBe("empty");
    // Nothing was written before the first square, where an array takes it without a word.
    expect(Object.keys(next.stage.tiles)).toHaveLength(NEW_WIDTH * NEW_HEIGHT);
    expect(checkStage(toDesign(next)).ok).toBe(true);
  });

  it("does not go where the goal is, or right under it: the goal would be in the player", () => {
    const state = after(fresh(), { kind: "brush_picked", brush: "start" });
    expect(made(state, { kind: "pressed", at: GOAL })).toBe(state);
    expect(made(state, { kind: "pressed", at: { x: GOAL.x, y: GOAL.y + 1 } })).toBe(state);
  });

  it("does not go where the friend is, or right under them", () => {
    const state = after(fresh(), ...press("friend", 7, 9), {
      kind: "brush_picked",
      brush: "start",
    });
    expect(made(state, { kind: "pressed", at: { x: 7, y: 9 } })).toBe(state);
    expect(made(state, { kind: "pressed", at: { x: 7, y: 10 } })).toBe(state);
  });

  it("goes up or down by a square: the player who is moved is not in the way", () => {
    const up = after(fresh(), ...press("start", START.x, START.y - 1));
    expect(up.stage.start).toEqual({ x: START.x, y: START.y - 1 });
    expect(after(up, ...press("start", START.x, START.y)).stage.start).toEqual(START);
  });

  it("is not news where the run already starts", () => {
    const state = after(fresh(), { kind: "brush_picked", brush: "start" });
    expect(made(state, { kind: "pressed", at: START })).toBe(state);
  });
});

describe("moving the goal", () => {
  it("ends the run in the square that was pressed, and empties it", () => {
    const state = after(fresh(), ...press("enemy", 20, 9));
    const next = after(state, ...press("goal", 20, 9), ...press("goal", 12, 10));
    expect(next.stage.goal).toEqual({ x: 12, y: 10 });
    expect(next.stage.enemies).toEqual([]);
    expect(picture(next.stage).slice(9, 11)).toEqual([
      "..S.............................",
      "############G###################",
    ]);
    expect(checkStage(toDesign(next)).ok).toBe(true);
  });

  it("does not go where the run starts, or where the player's head is then, or where the friend is", () => {
    const state = after(fresh(), ...press("friend", 7, 9), { kind: "brush_picked", brush: "goal" });
    for (const at of [START, { x: START.x, y: START.y - 1 }, { x: 7, y: 9 }]) {
      expect(made(state, { kind: "pressed", at })).toBe(state);
    }
  });

  it("is not news where the goal already is", () => {
    const state = after(fresh(), { kind: "brush_picked", brush: "goal" });
    expect(made(state, { kind: "pressed", at: GOAL })).toBe(state);
  });
});

describe("putting enemies down", () => {
  it("puts one in the square that was pressed, and empties it", () => {
    const next = after(fresh(), ...press("enemy", 7, 10));
    expect(next.stage.enemies).toEqual([{ x: 7, y: 10 }]);
    expect(kindAt(next.stage, 7, 10)).toBe("empty");
    expect(checkStage(toDesign(next)).ok).toBe(true);
  });

  it("takes it away again on the second press, and leaves the square empty", () => {
    const next = after(fresh(), ...press("enemy", 7, 10), { kind: "pressed", at: { x: 7, y: 10 } });
    expect(next.stage.enemies).toEqual([]);
    expect(kindAt(next.stage, 7, 10)).toBe("empty");
  });

  it("does not put one where the run starts or ends, or where the friend is", () => {
    const state = after(fresh(), ...press("friend", 7, 9), {
      kind: "brush_picked",
      brush: "enemy",
    });
    for (const at of [START, { x: START.x, y: START.y - 1 }, GOAL, { x: 7, y: 9 }]) {
      expect(made(state, { kind: "pressed", at })).toBe(state);
    }
  });

  it("numbers them as they are read, top to bottom and left to right, whatever order they were put down in", () => {
    const next = after(
      fresh(),
      ...press("enemy", 20, 9),
      { kind: "pressed", at: { x: 5, y: 9 } },
      { kind: "pressed", at: { x: 12, y: 3 } },
      { kind: "pressed", at: { x: 4, y: 3 } },
      { kind: "pressed", at: { x: 8, y: 9 } },
    );
    expect(next.stage.enemies).toEqual([
      { x: 4, y: 3 },
      { x: 12, y: 3 },
      { x: 5, y: 9 },
      { x: 8, y: 9 },
      { x: 20, y: 9 },
    ]);
    // Which is the order they set off in: every other one the other way.
    expect(startStage(next.stage).enemies.map(({ x, facing }) => [x, facing])).toEqual([
      [4.5, "left"],
      [12.5, "right"],
      [5.5, "left"],
      [8.5, "right"],
      [20.5, "left"],
    ]);
  });

  it("puts down as many as a stage may have, and not one more", () => {
    const squares: Position[] = [];
    for (let y = 0; y < 4; y++) for (let x = 3; x < 28; x++) squares.push({ x, y });
    expect(squares).toHaveLength(STAGE_LIMITS.maxEnemies);
    const full = after(
      fresh(),
      { kind: "brush_picked", brush: "enemy" },
      ...squares.map((at): MakeEvent => ({ kind: "pressed", at })),
    );
    expect(full.stage.enemies).toHaveLength(STAGE_LIMITS.maxEnemies);
    expect(checkStage(toDesign(full)).ok).toBe(true);

    expect(made(full, { kind: "pressed", at: { x: 3, y: 5 } })).toBe(full);
    // One of them can still be taken away, and then there is room for another.
    const fewer = after(full, { kind: "pressed", at: { x: 3, y: 0 } });
    expect(fewer.stage.enemies).toHaveLength(STAGE_LIMITS.maxEnemies - 1);
    expect(after(fewer, { kind: "pressed", at: { x: 3, y: 5 } }).stage.enemies).toHaveLength(
      STAGE_LIMITS.maxEnemies,
    );
  });
});

describe("putting the friend down", () => {
  it("puts them in the square that was pressed, and empties it, with something to say", () => {
    const next = after(fresh(), ...press("friend", 7, 10));
    expect(next.stage.friend).toEqual({ at: { x: 7, y: 10 }, script: GREETING });
    expect(kindAt(next.stage, 7, 10)).toBe("empty");
    // The stage can be kept as it is: nothing has to be typed first.
    expect(whyNotKept(next)).toBeNull();
  });

  it("moves the one there is, with what they say: a stage has one friend", () => {
    const state = after(
      fresh(),
      ...press("friend", 7, 9),
      { kind: "script_edited", edit: { kind: "line_added", to: [], what: "give" } },
      ...press("enemy", 12, 9),
    );
    const next = after(state, ...press("friend", 12, 9));
    expect(next.stage.friend?.at).toEqual({ x: 12, y: 9 });
    expect(next.stage.friend?.script).toBe(state.stage.friend?.script);
    // The enemy that stood there is gone, and nothing is left where the friend was.
    expect(picture(next.stage)[9]).toBe("..S.........F................G..");
  });

  it("does not put them where the run starts or ends", () => {
    const state = after(fresh(), { kind: "brush_picked", brush: "friend" });
    for (const at of [START, { x: START.x, y: START.y - 1 }, GOAL]) {
      expect(made(state, { kind: "pressed", at })).toBe(state);
    }
  });

  it("is not news where they already are: pressing on them does not take them away", () => {
    const state = after(fresh(), ...press("friend", 7, 9));
    expect(made(state, { kind: "pressed", at: { x: 7, y: 9 } })).toBe(state);
  });

  it("takes them off again, with what they say, and leaves the rest of the stage", () => {
    const state = after(fresh(), ...press("star", 5, 5));
    const next = after(state, ...press("friend", 7, 9), { kind: "friend_removed" });
    expect(next.stage).toEqual(state.stage);
    expect(next.stage.friend).toBeUndefined();
    // There is nobody to take off a second time.
    expect(made(next, { kind: "friend_removed" })).toBe(next);
    // And whoever is put down next has not heard of the one before.
    expect(after(next, ...press("friend", 8, 9)).stage.friend?.script).toEqual(GREETING);
  });
});

describe("writing what the friend says", () => {
  const typed: MakeEvent = {
    kind: "script_edited",
    edit: { kind: "text_typed", at: { list: [], line: 0 }, text: "やあ" },
  };

  it("changes the script, and nothing else about the stage", () => {
    const state = after(fresh(), ...press("friend", 7, 9));
    const next = after(state, typed);
    expect(next.stage.friend).toEqual({
      at: { x: 7, y: 9 },
      script: [{ kind: "say", who: "friend", text: "やあ" }],
    });
    expect(next.stage.tiles).toBe(state.stage.tiles);
    expect({ ...next.stage, friend: null }).toEqual({ ...state.stage, friend: null });
  });

  it("is not news when it changes nothing, or when there is nobody to say it", () => {
    const state = after(fresh(), ...press("friend", 7, 9), typed);
    expect(made(state, typed)).toBe(state);
    const nobody = fresh();
    expect(made(nobody, typed)).toBe(nobody);
  });
});

describe("what a square holds", () => {
  it("is the start, the goal, an enemy or the friend where one is, and what the square is made of everywhere else", () => {
    const { stage } = after(
      fresh(),
      ...press("enemy", 7, 9),
      ...press("spike", 8, 9),
      ...press("friend", 9, 9),
    );
    expect(whatIsAt(stage, START)).toBe("start");
    // The player's head is in it, and nothing is put there: it holds nothing.
    expect(whatIsAt(stage, { x: START.x, y: START.y - 1 })).toBe("empty");
    expect(whatIsAt(stage, GOAL)).toBe("goal");
    expect(whatIsAt(stage, { x: 7, y: 9 })).toBe("enemy");
    expect(whatIsAt(stage, { x: 9, y: 9 })).toBe("friend");
    expect(whatIsAt(stage, { x: 8, y: 9 })).toBe("spike");
    expect(whatIsAt(stage, { x: 8, y: 10 })).toBe("ground");
  });

  it("is nothing outside the stage", () => {
    const { stage } = fresh();
    expect(whatIsAt(stage, { x: 0, y: NEW_HEIGHT })).toBe("empty");
  });
});

describe("looking along the stage", () => {
  it("shows as many columns as the view has, beginning where it was slid to", () => {
    const state = after(fresh(), { kind: "looked_at", from: 5 });
    expect(state.from).toBe(5);
    const squares = squaresInView(state);
    expect(squares).toHaveLength(VIEW_TILES * NEW_HEIGHT);
    // Row by row, as a grid is filled.
    expect(squares.slice(0, 3)).toEqual([
      { x: 5, y: 0 },
      { x: 6, y: 0 },
      { x: 7, y: 0 },
    ]);
    expect(squares[VIEW_TILES - 1]).toEqual({ x: 5 + VIEW_TILES - 1, y: 0 });
    expect(squares[VIEW_TILES]).toEqual({ x: 5, y: 1 });
    expect(squares.at(-1)).toEqual({ x: 5 + VIEW_TILES - 1, y: NEW_HEIGHT - 1 });
  });

  it("goes no further than the ends of the stage, and begins at a whole column", () => {
    const state = fresh();
    expect(farthest(state)).toBe(NEW_WIDTH - VIEW_TILES);
    expect(after(state, { kind: "looked_at", from: 99 }).from).toBe(NEW_WIDTH - VIEW_TILES);
    expect(after(state, { kind: "looked_at", from: 3 }, { kind: "looked_at", from: -4 }).from).toBe(
      0,
    );
    expect(after(state, { kind: "looked_at", from: 6.6 }).from).toBe(7);
  });

  it("is not news when the view is already there, or when what was read is no number", () => {
    const state = after(fresh(), { kind: "looked_at", from: 5 });
    expect(made(state, { kind: "looked_at", from: 5 })).toBe(state);
    expect(made(state, { kind: "looked_at", from: Number.NaN })).toBe(state);
    expect(made(state, { kind: "looked_at", from: Number.POSITIVE_INFINITY })).toBe(state);
  });

  it("leaves the stage as it is", () => {
    const state = fresh();
    expect(after(state, { kind: "looked_at", from: 5 }).stage).toBe(state.stage);
  });
});

describe("fitting the window", () => {
  it("shows as many whole columns as there is room for", () => {
    const state = after(fresh(), { kind: "fitted", columns: 10.9 });
    expect(state.across).toBe(10);
    const squares = squaresInView(state);
    expect(squares).toHaveLength(10 * NEW_HEIGHT);
    expect(squares[9]).toEqual({ x: 9, y: 0 });
    expect(squares[10]).toEqual({ x: 0, y: 1 });
    // And so the view can begin further along: the right end is still reached.
    expect(farthest(state)).toBe(NEW_WIDTH - 10);
    expect(after(state, { kind: "looked_at", from: 99 }).from).toBe(NEW_WIDTH - 10);
  });

  it.each([
    ["no more than a stage is played through", 40, VIEW_TILES],
    ["exactly what is measured, when that is whole", 12, 12],
    ["one, where there is room for less", 0.3, 1],
    ["one, for a width that is less than nothing", -5, 1],
  ])("shows %s", (_label, columns, across) => {
    expect(after(fresh(), { kind: "fitted", columns }).across).toBe(across);
  });

  it("brings the view back onto the stage when there is room for more", () => {
    const narrow = after(fresh(), { kind: "fitted", columns: 10 }, { kind: "looked_at", from: 22 });
    expect(narrow.from).toBe(22);
    const wide = after(narrow, { kind: "fitted", columns: 16 });
    expect([wide.across, wide.from]).toEqual([16, NEW_WIDTH - 16]);
  });

  it("leaves the view where it is when there is room for less", () => {
    const state = after(fresh(), { kind: "looked_at", from: 5 }, { kind: "fitted", columns: 10 });
    expect([state.across, state.from]).toEqual([10, 5]);
  });

  it("is not news when the room is what it was, or when what was measured is no number", () => {
    const state = fresh();
    expect(made(state, { kind: "fitted", columns: 16.9 })).toBe(state);
    expect(made(state, { kind: "fitted", columns: Number.NaN })).toBe(state);
    // What comes of dividing by the width of a square that is not shown.
    expect(made(state, { kind: "fitted", columns: Number.POSITIVE_INFINITY })).toBe(state);
    expect(made(state, { kind: "fitted", columns: Number.NEGATIVE_INFINITY })).toBe(state);
  });

  it("leaves the stage as it is", () => {
    const state = fresh();
    expect(after(state, { kind: "fitted", columns: 10 }).stage).toBe(state.stage);
  });
});

describe("making the stage wider", () => {
  it("adds columns at the right end as a new stage has them, and looks at them", () => {
    const state = after(fresh(), ...press("block", 31, 5));
    const next = after(state, { kind: "widened" });
    expect(next.stage.width).toBe(NEW_WIDTH + WIDTH_STEP);
    expect(picture(next.stage)).toEqual([
      "........................................",
      "........................................",
      "........................................",
      "........................................",
      "........................................",
      "...............................B........",
      "........................................",
      "........................................",
      "........................................",
      "..S..........................G..........",
      "########################################",
      "########################################",
    ]);
    expect(next.from).toBe(NEW_WIDTH + WIDTH_STEP - VIEW_TILES);
    expect(checkStage(toDesign(next)).ok).toBe(true);
  });

  it("looks at the new end in a narrow window too: the last column is in the view", () => {
    const next = after(fresh(), { kind: "fitted", columns: 10 }, { kind: "widened" });
    expect(next.from).toBe(NEW_WIDTH + WIDTH_STEP - 10);
    expect(squaresInView(next).at(-1)).toEqual({
      x: NEW_WIDTH + WIDTH_STEP - 1,
      y: NEW_HEIGHT - 1,
    });
  });

  it("goes on to the widest a stage may be, and no further", () => {
    let state = fresh();
    const steps = (STAGE_LIMITS.maxWidth - NEW_WIDTH) / WIDTH_STEP;
    for (let i = 0; i < steps; i++) {
      expect(canWiden(state.stage)).toBe(true);
      state = after(state, { kind: "widened" });
    }
    expect(state.stage.width).toBe(STAGE_LIMITS.maxWidth);
    expect(state.stage.tiles).toHaveLength(STAGE_LIMITS.maxWidth * NEW_HEIGHT);
    expect(checkStage(toDesign(state)).ok).toBe(true);
    expect(canWiden(state.stage)).toBe(false);
    expect(made(state, { kind: "widened" })).toBe(state);
  });
});

describe("making the stage narrower", () => {
  /** A new stage with its goal brought in, so that the right end can go. */
  const roomy = (): Making => after(fresh(), ...press("goal", 12, STANDING));

  it("takes columns off the right end, with everything that was in them", () => {
    const state = after(
      roomy(),
      ...press("block", 23, 5),
      ...press("block", 24, 5),
      ...press("enemy", 23, 9),
      ...press("enemy", 24, 9),
    );
    expect(canNarrow(state.stage)).toBe(true);
    const next = after(state, { kind: "narrowed" });
    expect(next.stage.width).toBe(NEW_WIDTH - WIDTH_STEP);
    expect(picture(next.stage).slice(5, 11)).toEqual([
      ".......................B",
      "........................",
      "........................",
      "........................",
      "..S.........G..........E",
      "########################",
    ]);
    expect(next.stage.enemies).toEqual([{ x: 23, y: 9 }]);
    expect(checkStage(toDesign(next)).ok).toBe(true);
  });

  it("keeps the view on the stage: it comes back with the end it was looking at", () => {
    const state = after(roomy(), { kind: "looked_at", from: NEW_WIDTH - VIEW_TILES });
    expect(after(state, { kind: "narrowed" }).from).toBe(NEW_WIDTH - WIDTH_STEP - VIEW_TILES);
    // A view that still fits stays where it is.
    const left = after(roomy(), { kind: "looked_at", from: 3 });
    expect(after(left, { kind: "narrowed" }).from).toBe(3);
    // In a narrow window the view began further along, and comes back as far as it has to.
    const narrow = after(roomy(), { kind: "fitted", columns: 10 }, { kind: "looked_at", from: 22 });
    expect(after(narrow, { kind: "narrowed" }).from).toBe(NEW_WIDTH - WIDTH_STEP - 10);
  });

  it("stops at the width of the view, with nothing in the way", () => {
    // The goal is further in than another step would take.
    const narrowest = after(
      fresh(),
      ...press("goal", 5, STANDING),
      { kind: "narrowed" },
      { kind: "narrowed" },
    );
    expect(narrowest.stage.width).toBe(NARROWEST);
    expect(NARROWEST).toBe(VIEW_TILES);
    expect(canNarrow(narrowest.stage)).toBe(false);
    expect(made(narrowest, { kind: "narrowed" })).toBe(narrowest);
    expect(farthest(narrowest)).toBe(0);
  });

  it.each([
    ["the goal", "goal", NEW_WIDTH - WIDTH_STEP],
    ["the start", "start", NEW_WIDTH - 1],
    ["the friend", "friend", NEW_WIDTH - WIDTH_STEP],
  ] as const)("does not take %s with it: that is moved first", (_label, brush, x) => {
    const state = after(roomy(), ...press(brush, x, STANDING));
    expect(canNarrow(state.stage)).toBe(false);
    expect(made(state, { kind: "narrowed" })).toBe(state);
    // In the last column that stays, it is no longer in the way.
    const moved = after(state, {
      kind: "pressed",
      at: { x: NEW_WIDTH - WIDTH_STEP - 1, y: STANDING },
    });
    expect(canNarrow(moved.stage)).toBe(true);
  });
});

describe("naming the stage", () => {
  it("takes the name as it is typed, spaces and all", () => {
    expect(after(fresh(), { kind: "named", name: " やま の ステージ " }).name).toBe(
      " やま の ステージ ",
    );
  });

  it("takes no more of it than a name may be long", () => {
    const long = "あ".repeat(STAGE_LIMITS.maxNameLength + 5);
    expect(after(fresh(), { kind: "named", name: long }).name).toBe(
      "あ".repeat(STAGE_LIMITS.maxNameLength),
    );
  });

  it("is sent without the spaces round it, with the stage as it is", () => {
    const state = after(
      fresh(),
      { kind: "named", name: "  やま  " },
      ...press("enemy", 7, 9),
      ...press("friend", 9, 9),
    );
    expect(toDesign(state)).toEqual({ name: "やま", ...state.stage });
    // And nothing else: what the editor is looking at is not part of a stage.
    expect(Object.keys(toDesign(state)).sort()).toEqual(
      ["enemies", "friend", "goal", "height", "name", "start", "tiles", "width"].sort(),
    );
  });
});

describe("starting anew", () => {
  it("throws away what was made: the stage, its name, the brush and where the view was", () => {
    const state = after(
      fresh(),
      { kind: "named", name: "やま" },
      ...press("enemy", 7, 9),
      ...press("friend", 9, 9),
      { kind: "widened" },
    );
    expect(after(state, { kind: "started_anew" })).toEqual(newStage());
  });

  it("keeps to the room the window has: that is not the stage's", () => {
    const state = after(fresh(), { kind: "fitted", columns: 10 }, ...press("enemy", 7, 9));
    expect(after(state, { kind: "started_anew" })).toEqual({ ...newStage(), across: 10 });
  });
});

describe("opening a kept stage", () => {
  const KIND_OF: Readonly<Record<string, StageTileKind>> = {
    "#": "ground",
    B: "block",
    "*": "star",
    "^": "spike",
  };

  /**
   * A stage as one that was not made here can be: seven squares by four,
   * narrower than the view, with its enemies in no order.
   */
  function hill(): StageDesign {
    const rows = ["B...*..", ".......", ".....^.", "#######"];
    return {
      name: "やま",
      width: 7,
      height: 4,
      tiles: rows.flatMap((row) => [...row].map((letter) => KIND_OF[letter] ?? "empty")),
      start: { x: 1, y: 2 },
      goal: { x: 6, y: 2 },
      enemies: [
        { x: 3, y: 2 },
        { x: 2, y: 0 },
      ],
    };
  }

  const HILL = ["B.E.*..", ".......", ".S.E.^G", "#######"];

  it("puts the stage and its name in hand, in place of what was made", () => {
    const state = after(fresh(), { kind: "named", name: "かわ" }, ...press("enemy", 7, 9), {
      kind: "widened",
    });
    const opened = after(state, { kind: "opened", design: frozen(hill()), id: null });
    expect(opened.name).toBe("やま");
    expect(picture(opened.stage)).toEqual(HILL);
  });

  it("numbers its enemies as they are read, as the ones put down here are", () => {
    const opened = after(fresh(), { kind: "opened", design: frozen(hill()), id: null });
    expect(opened.stage.enemies).toEqual([
      { x: 2, y: 0 },
      { x: 3, y: 2 },
    ]);
  });

  it("is mended from there on where it is the player's own, and is a new stage where it is not", () => {
    const design = frozen(hill());
    const mending = after(fresh(), { kind: "opened", design, id: "a-kept-stage" });
    expect(mending.keeping).toEqual({ id: "a-kept-stage" });
    expect(after(mending, { kind: "opened", design, id: null }).keeping).toEqual({ id: null });
  });

  it("leaves behind what came with the stage beside it: an id is not part of a stage", () => {
    const kept = { id: "a-kept-stage", ...hill() };
    const opened = after(fresh(), { kind: "opened", design: frozen(kept), id: null });
    expect(Object.keys(opened.stage).sort()).toEqual(
      ["enemies", "friend", "goal", "height", "start", "tiles", "width"].sort(),
    );
    expect(toDesign(opened)).toEqual({ ...hill(), enemies: opened.stage.enemies });
  });

  it("brings its doors, and its friend with everything they say", () => {
    const tiles = hill().tiles.slice();
    for (const at of [4, 13]) tiles[at] = "door";
    const friend: StageFriend = {
      at: { x: 4, y: 2 },
      script: [
        { kind: "say", who: "friend", text: "やあ" },
        { kind: "give", flag: "key" },
      ],
    };
    const opened = after(fresh(), {
      kind: "opened",
      design: frozen({ ...hill(), tiles, friend }),
      id: null,
    });
    expect(picture(opened.stage)).toEqual(["B.E.D..", "......D", ".S.EF^G", "#######"]);
    expect(opened.stage.friend).toEqual(friend);
  });

  it("puts the friend that was there out of hand, with what they said, where the stage has none", () => {
    const state = after(fresh(), ...press("friend", 7, 9));
    const opened = after(state, { kind: "opened", design: frozen(hill()), id: null });
    expect(opened.stage.friend).toBeUndefined();
  });

  it("shows it from its left end, in no more columns than it has, with the brush that was in hand", () => {
    const state = after(
      fresh(),
      { kind: "brush_picked", brush: "star" },
      { kind: "looked_at", from: 10 },
    );
    const opened = after(state, { kind: "opened", design: frozen(hill()), id: null });
    expect(opened).toMatchObject({ brush: "star", from: 0, across: 7 });
  });

  it("keeps to the room the window has when the stage is wider than that", () => {
    const wide = toDesign(after(fresh(), { kind: "widened" }));
    const state = after(fresh(), { kind: "fitted", columns: 10 }, { kind: "looked_at", from: 20 });
    const opened = after(state, { kind: "opened", design: frozen(wide), id: null });
    expect(opened).toMatchObject({ from: 0, across: 10 });
    expect(opened.stage.width).toBe(NEW_WIDTH + WIDTH_STEP);
  });

  it("is drawn on like any other, and what comes of it would be kept", () => {
    const opened = after(
      fresh(),
      { kind: "opened", design: frozen(hill()), id: null },
      ...press("star", 6, 0),
      ...press("goal", 4, 2),
      ...press("enemy", 0, 2),
      { kind: "widened" },
    );
    expect(picture(opened.stage).map((row) => row.slice(0, 7))).toEqual([
      "B.E.*.*",
      ".......",
      "ES.EG^.",
      "#######",
    ]);
    expect(opened.stage.width).toBe(7 + WIDTH_STEP);
    expect(checkStage(toDesign(opened))).toMatchObject({ ok: true });
  });
});

describe("whether the stage can be kept", () => {
  it("can be as soon as it is begun: a new stage has a name, and can be played", () => {
    expect(whyNotKept(fresh())).toBeNull();
  });

  it.each(["", "   ", "　"])("cannot be under the name %j: a name has to say something", (name) => {
    expect(whyNotKept(after(fresh(), { kind: "named", name }))).toBe("bad_name");
  });

  it("can be again once a name is typed, with spaces round it or not", () => {
    const state = after(fresh(), { kind: "named", name: "" }, { kind: "named", name: " やま " });
    expect(whyNotKept(state)).toBeNull();
  });

  it("cannot be while a line of the script says nothing, and can be once it does", () => {
    const state = after(fresh(), ...press("friend", 7, 9), {
      kind: "script_edited",
      edit: { kind: "line_added", to: [], what: "say" },
    });
    expect(whyNotKept(state)).toBe("bad_talk_text");
    // What is missing first is said first: the name is at the top of the page.
    expect(whyNotKept(after(state, { kind: "named", name: "" }))).toBe("bad_name");

    const said = after(state, {
      kind: "script_edited",
      edit: { kind: "text_typed", at: { list: [], line: 1 }, text: "また来てね" },
    });
    expect(whyNotKept(said)).toBeNull();
  });

  it("says what the server would say of a stage that was not made here", () => {
    const { stage } = newStage();
    expect(whyNotKept({ name: "やま", stage: { ...stage, goal: stage.start } })).toBe("bad_goal");
  });
});

describe("whatever is done", () => {
  /** A generator that gives the same numbers every time it is started from the same one. */
  function numbers(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("the stage in hand would be kept, and the view is on it", () => {
    const next = numbers(17);
    const upTo = (n: number): number => Math.floor(next() * n);
    let state = fresh();
    let kept = 0;
    let befriended = 0;
    for (let i = 0; i < 6000; i++) {
      const roll = next();
      const event: MakeEvent =
        roll < 0.2
          ? { kind: "brush_picked", brush: BRUSHES[upTo(BRUSHES.length)] ?? "empty" }
          : roll < 0.9
            ? // Now and then outside the stage, by a column or a row.
              {
                kind: "pressed",
                at: { x: upTo(state.stage.width + 2) - 1, y: upTo(state.stage.height + 2) - 1 },
              }
            : roll < 0.93
              ? // Now and then there is nobody on the stage.
                { kind: roll < 0.915 ? "widened" : "friend_removed" }
              : roll < 0.96
                ? { kind: "narrowed" }
                : roll < 0.98
                  ? { kind: "looked_at", from: upTo(140) - 5 }
                  : // Now and then with room for none, or for more than a view holds.
                    { kind: "fitted", columns: next() * 20 - 1 };
      state = after(state, event);

      const { stage, from, across } = state;
      const checked = checkStage(toDesign(state));
      if (!checked.ok) throw new Error(`after ${i} events: ${JSON.stringify(checked.error)}`);
      kept++;
      if (stage.friend !== undefined) befriended++;
      expect(across).toBeGreaterThanOrEqual(1);
      expect(across).toBeLessThanOrEqual(VIEW_TILES);
      expect(Number.isInteger(across)).toBe(true);
      expect(from).toBeGreaterThanOrEqual(0);
      expect(from).toBeLessThanOrEqual(stage.width - across);
      expect(stage.width).toBeGreaterThanOrEqual(NARROWEST);
    }
    expect(kept).toBe(6000);
    // It got somewhere: the walk was not all refusals. There are squares of every kind.
    expect(state.stage.enemies.length).toBeGreaterThan(5);
    expect(new Set(state.stage.tiles).size).toBe(STAGE_TILE_KINDS.length);
    expect(befriended).toBeGreaterThan(1000);
  });
});

describe("which stage is in hand", () => {
  const HOUSE: StageDesign = toDesign(after(fresh(), { kind: "named", name: "いえ" }));

  it("is one that is kept nowhere, when it is begun here", () => {
    expect(newStage().keeping).toEqual({ id: null });
  });

  it("is the same through everything that is done to it", () => {
    const opened = after(fresh(), { kind: "opened", design: HOUSE, id: "a-kept-stage" });
    const drawn = after(
      opened,
      { kind: "named", name: "おおきいいえ" },
      ...press("friend", 9, 9),
      ...press("star", 6, 5),
      {
        kind: "script_edited",
        edit: { kind: "text_typed", at: { list: [], line: 0 }, text: "おかえり" },
      },
      { kind: "friend_removed" },
      { kind: "widened" },
      { kind: "looked_at", from: 3 },
      { kind: "fitted", columns: 9 },
      { kind: "narrowed" },
    );
    expect(drawn.keeping).toBe(opened.keeping);
  });

  it("is the one it was kept as, once it is", () => {
    const state = after(fresh(), { kind: "named", name: "いえ" });
    const kept = after(state, { kind: "kept", saved: state.keeping, id: "a-new-stage" });
    expect(kept).toEqual({ ...state, keeping: { id: "a-new-stage" } });
  });

  it("is not one that was kept while another was begun or opened in its place", () => {
    const state = after(fresh(), { kind: "named", name: "いえ" });
    const answer: MakeEvent = { kind: "kept", saved: state.keeping, id: "a-new-stage" };
    const begun = after(state, { kind: "started_anew" });
    expect(after(begun, answer)).toBe(begun);
    const opened = after(state, { kind: "opened", design: HOUSE, id: "a-kept-stage" });
    expect(after(opened, answer)).toBe(opened);
  });
});
