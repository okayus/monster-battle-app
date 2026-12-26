import { describe, expect, it } from "vitest";

import { PLAYER_BOX, STAGE_PHYSICS, STAGE_STEP_SECONDS, startStage, stepStage } from "./index.js";
import type {
  AnyStageWorld,
  PlayingWorld,
  Stage,
  StageInput,
  StagePlayer,
  StageTileKind,
} from "./index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const KIND_OF: Record<string, StageTileKind> = { "#": "ground", B: "block" };

/**
 * A stage from a picture, one letter a square: `#` is ground, `B` a block,
 * `S` the start and `G` the goal, and anything else is empty. Frozen, like
 * what every other test in this package shares.
 */
function stageOf(...rows: string[]): Stage {
  const width = rows[0]?.length ?? 0;
  const letters = rows.flatMap((row) => [...row]);
  const squareOf = (letter: string) => {
    const index = letters.indexOf(letter);
    if (index < 0) throw new Error(`the picture has no ${letter}`);
    return Object.freeze({ x: index % width, y: Math.floor(index / width) });
  };
  if (letters.length !== width * rows.length)
    throw new Error("the picture's rows differ in length");
  return Object.freeze({
    width,
    height: rows.length,
    tiles: Object.freeze(letters.map((letter) => KIND_OF[letter] ?? "empty")),
    start: squareOf("S"),
    goal: squareOf("G"),
  });
}

const NOTHING: StageInput = Object.freeze({ left: false, right: false, jump: false });
const RIGHT: StageInput = Object.freeze({ ...NOTHING, right: true });
const LEFT: StageInput = Object.freeze({ ...NOTHING, left: true });
const JUMP: StageInput = Object.freeze({ ...NOTHING, jump: true });

/** Sixteen squares of flat ground, with the top of the ground at y = 6 and the goal out of the way. */
const FLAT = stageOf(
  "...............G",
  "................",
  "................",
  "................",
  "................",
  "..S.............",
  "################",
);
const FLOOR = 6;

/** A world that is still being played, or the test stops here. */
function playing(world: AnyStageWorld): PlayingWorld {
  if (world.status !== "playing") throw new Error(`the run is ${world.status}`);
  return world;
}

/** The world after `steps` steps with the same things held. */
function after(world: PlayingWorld, input: StageInput, steps: number, stage: Stage): PlayingWorld {
  let now = world;
  for (let i = 0; i < steps; i++) now = playing(stepStage(now, input, stage));
  return now;
}

/** The players of the next `steps` steps, in order. */
function trail(world: PlayingWorld, input: StageInput, steps: number, stage: Stage): StagePlayer[] {
  const seen: StagePlayer[] = [];
  let now = world;
  for (let i = 0; i < steps; i++) {
    now = playing(stepStage(now, input, stage));
    seen.push(now.player);
  }
  return seen;
}

/** Steps on with the same things held until `stop` says so, and says how many it took. */
function until(
  world: PlayingWorld,
  input: StageInput,
  stage: Stage,
  stop: (player: StagePlayer) => boolean,
): { world: PlayingWorld; steps: number } {
  let now = world;
  for (let steps = 1; steps <= 2000; steps++) {
    now = playing(stepStage(now, input, stage));
    if (stop(now.player)) return { world: now, steps };
  }
  throw new Error("it never happened");
}

/** How far above the ground it stood on a jump got: the least `y` of a trail, taken from where it began. */
function riseOf(from: number, seen: readonly StagePlayer[]): number {
  return from - Math.min(...seen.map((player) => player.y));
}

function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

// ---------------------------------------------------------------------------

describe("startStage", () => {
  it("stands the player in the middle of the start square, on its bottom edge", () => {
    const world = startStage(FLAT);
    expect(world.status).toBe("playing");
    expect(world.steps).toBe(0);
    expect(world.player).toEqual({
      x: 2.5,
      y: FLOOR,
      vx: 0,
      vy: 0,
      grounded: true,
      facing: "right",
      coyote: 0,
      buffer: 0,
      held: false,
      walked: 0,
    });
    expect(world.safe).toEqual({ x: 2.5, y: FLOOR });
  });

  it("starts in the air where the start has nothing under it, and comes down", () => {
    const stage = stageOf("...G", ".S..", "....", "....", "####");
    const world = startStage(stage);
    expect(world.player.grounded).toBe(false);
    expect(world.player.y).toBe(2);

    const { world: landed } = until(world, NOTHING, stage, (player) => player.grounded);
    expect(landed.player.y).toBe(4);
    expect(landed.player.vy).toBe(0);
  });
});

describe("stepStage, along the ground", () => {
  it("stays where it is while nothing is held", () => {
    const world = after(startStage(FLAT), NOTHING, 240, FLAT);
    expect(world.player).toMatchObject({ x: 2.5, y: FLOOR, vx: 0, vy: 0, grounded: true });
    expect(world.steps).toBe(240);
  });

  it("picks up speed step by step, and runs no faster than its top speed", () => {
    const first = after(startStage(FLAT), RIGHT, 1, FLAT).player;
    expect(first.vx).toBeCloseTo(STAGE_PHYSICS.accel * STAGE_STEP_SECONDS, 9);
    expect(first.x).toBeCloseTo(2.5 + first.vx * STAGE_STEP_SECONDS, 9);

    const seen = trail(startStage(FLAT), RIGHT, 60, FLAT);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]?.vx).toBeGreaterThanOrEqual(seen[i - 1]?.vx ?? 0);
      expect(seen[i]?.x).toBeGreaterThan(seen[i - 1]?.x ?? 0);
    }
    expect(seen.at(-1)?.vx).toBe(STAGE_PHYSICS.run);
    expect(seen.at(-1)?.y).toBe(FLOOR);
  });

  it("runs left as it runs right, and faces the way it was last sent", () => {
    const stage = stageOf("...............G", "........S.......", "################");
    const right = after(startStage(stage), RIGHT, 30, stage).player;
    const left = after(startStage(stage), LEFT, 30, stage).player;
    expect(left.vx).toBe(-right.vx);
    expect(left.x - 8.5).toBeCloseTo(8.5 - right.x, 9);
    expect(right.facing).toBe("right");
    expect(left.facing).toBe("left");
    // Letting go does not turn the player round.
    expect(after(startStage(stage), LEFT, 30, stage).player.facing).toBe("left");
    const stopped = after(after(startStage(stage), LEFT, 30, stage), NOTHING, 60, stage).player;
    expect(stopped.vx).toBe(0);
    expect(stopped.facing).toBe("left");
  });

  it("slows to a stop once nothing is held, in the time the friction takes", () => {
    const running = after(startStage(FLAT), RIGHT, 60, FLAT);
    const toStop = Math.ceil(STAGE_PHYSICS.run / (STAGE_PHYSICS.friction * STAGE_STEP_SECONDS));
    expect(after(running, NOTHING, toStop - 1, FLAT).player.vx).toBeGreaterThan(0);
    const stopped = after(running, NOTHING, toStop, FLAT).player;
    expect(stopped.vx).toBe(0);
    expect(stopped.x).toBeGreaterThan(running.player.x);
    expect(after(running, NOTHING, toStop + 30, FLAT).player.x).toBe(stopped.x);
  });

  it("comes to a dead stop from any speed, and not only from one the friction divides", () => {
    const slow = after(startStage(FLAT), RIGHT, 7, FLAT);
    const stopped = after(slow, NOTHING, 30, FLAT).player;
    expect(stopped.vx).toBe(0);
    expect(after(slow, NOTHING, 31, FLAT).player.x).toBe(stopped.x);
  });

  it("faces the way it is sent at once, while it still slides the other way", () => {
    const running = after(startStage(FLAT), RIGHT, 60, FLAT);
    const turned = after(running, LEFT, 1, FLAT).player;
    expect(turned.vx).toBeGreaterThan(0);
    expect(turned.facing).toBe("left");
  });

  it("turns round sooner than it stops: the push the other way is added to the friction", () => {
    const running = after(startStage(FLAT), RIGHT, 60, FLAT);
    const { steps: turning } = until(running, LEFT, FLAT, (player) => player.vx < 0);
    const { steps: stopping } = until(running, NOTHING, FLAT, (player) => player.vx === 0);
    expect(turning).toBeLessThan(stopping);
    const each = (STAGE_PHYSICS.accel + STAGE_PHYSICS.friction) * STAGE_STEP_SECONDS;
    expect(turning).toBe(Math.floor(STAGE_PHYSICS.run / each) + 1);
  });

  it("takes both ways held for neither", () => {
    const both: StageInput = { left: true, right: true, jump: false };
    expect(after(startStage(FLAT), both, 30, FLAT).player).toMatchObject({ x: 2.5, vx: 0 });
    const running = after(startStage(FLAT), RIGHT, 60, FLAT);
    expect(after(running, both, 20, FLAT).player).toEqual(after(running, NOTHING, 20, FLAT).player);
  });

  it("is stopped by a block in its way, with its side against the block", () => {
    const stage = stageOf(
      "...............G",
      "................",
      "..S.....B.......",
      "################",
    );
    const world = after(startStage(stage), RIGHT, 240, stage);
    expect(world.player.x).toBeCloseTo(8 - PLAYER_BOX.halfWidth, 3);
    expect(world.player.x).toBeLessThan(8 - PLAYER_BOX.halfWidth);
    expect(world.player.vx).toBe(0);
    expect(world.player.grounded).toBe(true);
    // And from the other side.
    const from = stageOf(
      "...............G",
      "................",
      "....B.....S.....",
      "################",
    );
    const back = after(startStage(from), LEFT, 240, from);
    expect(back.player.x).toBeCloseTo(5 + PLAYER_BOX.halfWidth, 3);
    expect(back.player.x).toBeGreaterThan(5 + PLAYER_BOX.halfWidth);
  });

  it("is stopped by the sides of the stage as by walls", () => {
    const stage = stageOf("...G....", "........", "...S....", "########");
    const left = after(startStage(stage), LEFT, 240, stage).player;
    expect(left.x).toBeCloseTo(PLAYER_BOX.halfWidth, 3);
    expect(left.grounded).toBe(true);
    const right = after(startStage(stage), RIGHT, 240, stage).player;
    expect(right.x).toBeCloseTo(8 - PLAYER_BOX.halfWidth, 3);
  });

  it("goes under a block that leaves room for its head, and not under one that does not", () => {
    // The body is 1.6 tall. Two squares of room under the first block, one under the second.
    const high = stageOf(
      "...............G",
      "......B.........",
      "................",
      "..S.............",
      "################",
    );
    expect(after(startStage(high), RIGHT, 240, high).player.x).toBeGreaterThan(8);
    const low = stageOf(
      "...............G",
      "................",
      "......B.........",
      "..S.............",
      "################",
    );
    expect(after(startStage(low), RIGHT, 240, low).player.x).toBeCloseTo(
      6 - PLAYER_BOX.halfWidth,
      3,
    );
  });

  it("counts the ground it covers, either way, and not the air", () => {
    const out = after(startStage(FLAT), RIGHT, 60, FLAT);
    expect(out.player.walked).toBeCloseTo(out.player.x - 2.5, 9);
    const back = after(out, LEFT, 120, FLAT);
    expect(back.player.x).toBeLessThan(out.player.x);
    expect(back.player.walked).toBeGreaterThan(out.player.walked);

    // A whole jump, at a run: the place changes and the count does not.
    const seen = trail(out, { ...RIGHT, jump: true }, 60, FLAT);
    const inAir = seen.filter((player) => !player.grounded);
    expect(inAir.length).toBeGreaterThan(50);
    expect(inAir.at(-1)?.x).toBeGreaterThan((inAir[0]?.x ?? 0) + 3);
    expect(new Set(inAir.map((player) => player.walked)).size).toBe(1);
  });
});

describe("stepStage, jumping", () => {
  const analytic = STAGE_PHYSICS.jump ** 2 / (2 * STAGE_PHYSICS.gravity);

  it("leaves the ground on the step the button goes down, and comes back to where it stood", () => {
    const world = startStage(FLAT);
    const first = after(world, JUMP, 1, FLAT).player;
    expect(first.grounded).toBe(false);
    expect(first.vy).toBeLessThan(0);
    expect(first.y).toBeLessThan(FLOOR);

    const seen = trail(world, JUMP, 120, FLAT);
    const landedAt = seen.findIndex((player) => player.grounded);
    // Up and down again takes twice the time the jump's speed lasts against gravity.
    const steps = (2 * STAGE_PHYSICS.jump) / STAGE_PHYSICS.gravity / STAGE_STEP_SECONDS;
    expect(Math.abs(landedAt + 1 - steps)).toBeLessThan(2);
    expect(seen[landedAt]).toMatchObject({ x: 2.5, y: FLOOR, vy: 0 });

    // As high as the speed it leaves at carries it, within what a step is worth.
    const rise = riseOf(FLOOR, seen);
    expect(rise).toBeGreaterThan(analytic - 0.1);
    expect(rise).toBeLessThanOrEqual(analytic);
  });

  it("rises for as long as the button is held: let go at once, it rises a fraction as high", () => {
    const world = startStage(FLAT);
    const pressed = playing(stepStage(world, JUMP, FLAT));
    const tapped = riseOf(FLOOR, trail(pressed, NOTHING, 120, FLAT));
    const held = riseOf(FLOOR, trail(pressed, JUMP, 120, FLAT));
    expect(held).toBeGreaterThan(3);
    expect(tapped).toBeGreaterThan(0.3);
    expect(tapped).toBeLessThan(1);

    // Held for a tenth of a second, in between.
    const briefly = riseOf(FLOOR, trail(after(pressed, JUMP, 11, FLAT), NOTHING, 120, FLAT));
    expect(briefly).toBeGreaterThan(tapped + 0.5);
    expect(briefly).toBeLessThan(held - 0.5);
  });

  it("spends the press and the ledge on a jump: neither is left for a second one", () => {
    const jumped = after(startStage(FLAT), JUMP, 1, FLAT).player;
    expect(jumped.vy).toBeLessThan(0);
    expect(jumped).toMatchObject({ buffer: 0, coyote: 0 });
  });

  it("takes one press for one jump: held through the landing, it stays on the ground", () => {
    const seen = trail(startStage(FLAT), JUMP, 300, FLAT);
    const landedAt = seen.findIndex((player) => player.grounded);
    expect(landedAt).toBeGreaterThan(0);
    for (const player of seen.slice(landedAt))
      expect(player).toMatchObject({ y: FLOOR, grounded: true });

    // Let go and pressed again, it jumps again.
    const landed = after(startStage(FLAT), JUMP, 300, FLAT);
    const again = after(after(landed, NOTHING, 1, FLAT), JUMP, 1, FLAT).player;
    expect(again.grounded).toBe(false);
  });

  it("does not jump in the air", () => {
    const rising = after(startStage(FLAT), JUMP, 20, FLAT);
    const letGo = after(rising, NOTHING, 1, FLAT);
    const same = after(letGo, NOTHING, 30, FLAT).player;
    const pressed = after(letGo, JUMP, 30, FLAT).player;
    // The button held does stop the jump being cut short, so compare once it is falling.
    expect(same.vy).toBeGreaterThan(0);
    expect(pressed.vy).toBeGreaterThan(0);
  });

  it("steers in the air with a weaker push than on the ground, and no stronger for turning round", () => {
    expect(STAGE_PHYSICS.airAccel).toBeLessThan(STAGE_PHYSICS.accel);
    const each = STAGE_PHYSICS.airAccel * STAGE_STEP_SECONDS;
    const up = after(startStage(FLAT), JUMP, 1, FLAT);
    expect(up.player.grounded).toBe(false);

    const right = { ...RIGHT, jump: true };
    expect(after(up, right, 1, FLAT).player.vx).toBeCloseTo(each, 9);
    const back = after(after(up, right, 10, FLAT), { ...LEFT, jump: true }, 1, FLAT).player;
    expect(back.grounded).toBe(false);
    expect(back.vx).toBeCloseTo(9 * each, 9);
  });

  it("keeps its speed along while it is in the air with nothing held", () => {
    const running = after(startStage(FLAT), RIGHT, 60, FLAT);
    const drifting = trail(after(running, { ...RIGHT, jump: true }, 2, FLAT), NOTHING, 20, FLAT);
    expect(drifting.every((player) => !player.grounded)).toBe(true);
    expect(drifting.map((player) => player.vx)).toEqual(drifting.map(() => STAGE_PHYSICS.run));
  });

  it("falls no faster than its fastest fall, however far it falls", () => {
    const air = new Array<string>(10).fill("....");
    const tall = stageOf("S..G", ...air, "####");
    const seen = trail(startStage(tall), NOTHING, 120, tall);
    const fastest = Math.max(...seen.map((player) => player.vy));
    expect(fastest).toBe(STAGE_PHYSICS.maxFall);
    expect(seen.filter((player) => player.vy === fastest).length).toBeGreaterThan(5);
    expect(seen.at(-1)).toMatchObject({ y: 11, grounded: true, vy: 0 });
  });

  /** A ledge three squares up, and the player at a run towards its end. */
  const LEDGE = stageOf(
    "...............G",
    "................",
    "..S.............",
    "########........",
    "................",
    "................",
    "################",
  );

  /** The world on the step the player runs off the ledge: the first that ends with nothing under them. */
  function offTheLedge(): PlayingWorld {
    return until(startStage(LEDGE), RIGHT, LEDGE, (player) => !player.grounded).world;
  }

  it("still jumps for 11 steps after running off a ledge, and not on the 12th", () => {
    const off = offTheLedge();
    expect(off.player.y).toBeGreaterThan(3);

    const late = after(after(off, RIGHT, 10, LEDGE), { ...RIGHT, jump: true }, 1, LEDGE).player;
    expect(late.vy).toBeLessThan(-STAGE_PHYSICS.cut);

    const tooLate = after(after(off, RIGHT, 11, LEDGE), { ...RIGHT, jump: true }, 1, LEDGE).player;
    expect(tooLate.vy).toBeGreaterThan(0);
  });

  it("gets one jump from a ledge and no more", () => {
    const off = offTheLedge();
    const jumped = after(after(off, RIGHT, 5, LEDGE), { ...RIGHT, jump: true }, 1, LEDGE);
    expect(jumped.player.vy).toBeLessThan(0);
    // Let go and pressed again inside the same 11 steps.
    const again = after(after(jumped, RIGHT, 1, LEDGE), { ...RIGHT, jump: true }, 1, LEDGE).player;
    expect(again.vy).toBeGreaterThan(-STAGE_PHYSICS.cut - 0.01);
    expect(again.vy).toBeLessThan(0);
  });

  it("takes a jump asked for up to 14 steps before there is ground, on the first step there is", () => {
    const off = after(offTheLedge(), NOTHING, 12, LEDGE);
    // Without a press, when does it land?
    const { steps: landing } = until(off, NOTHING, LEDGE, (player) => player.grounded);
    expect(landing).toBeGreaterThan(20);

    // The jump is taken on the step after the one that lands.
    const press = (stepsBefore: number) => {
      const falling = after(off, NOTHING, landing + 1 - stepsBefore - 1, LEDGE);
      return trail(falling, JUMP, stepsBefore + 1, LEDGE).at(-1);
    };
    expect(press(14)?.vy).toBeLessThan(-STAGE_PHYSICS.cut);
    expect(press(14)?.grounded).toBe(false);
    expect(press(15)).toMatchObject({ grounded: true, vy: 0 });
  });

  it("bumps its head on a block, and comes down from there", () => {
    // The block's underside is 2 above the ground, and the body is 1.6 tall.
    const stage = stageOf(
      "...............G",
      "..B.............",
      "................",
      "..S.............",
      "################",
    );
    const seen = trail(startStage(stage), JUMP, 120, stage);
    const rise = riseOf(4, seen);
    expect(rise).toBeCloseTo(2 - PLAYER_BOX.height, 3);
    expect(rise).toBeLessThan(2 - PLAYER_BOX.height);
    const bumped = seen.findIndex((player) => player.vy === 0);
    expect(seen[bumped + 1]?.vy).toBeGreaterThan(0);
    expect(seen.at(-1)).toMatchObject({ y: 4, grounded: true });
  });

  it("lands on top of a block it jumps onto, and stands there", () => {
    // Far enough off that the jump is on its way down when it gets there.
    const stage = stageOf(
      "...............G",
      "................",
      "................",
      "..S..BBB........",
      "################",
    );
    const { world } = until(
      startStage(stage),
      { ...RIGHT, jump: true },
      stage,
      (player) => player.grounded,
    );
    expect(world.player.y).toBe(3);
    expect(world.player.x).toBeGreaterThan(5);
    expect(world.player.x).toBeLessThan(8);
    const standing = after(world, NOTHING, 60, stage).player;
    expect(standing).toMatchObject({ y: 3, grounded: true, vx: 0 });
  });
});

describe("stepStage, falling out of the stage", () => {
  /** Ground, a pit two squares wide from x = 6, and ground again. */
  const PIT = stageOf(
    "...............G",
    "................",
    "..S.............",
    "######..########",
    "######..########",
  );

  it("puts the player back where they last stood, at rest, and the run goes on", () => {
    const inThePit = until(startStage(PIT), RIGHT, PIT, (player) => player.y > 5).world;
    expect(inThePit.player.x).toBeGreaterThan(6);
    expect(inThePit.player.x).toBeLessThan(8);

    // Below the stage by more than its own height and a square, it is back.
    const { world: back } = until(inThePit, RIGHT, PIT, (player) => player.y < 5);
    expect(back.status).toBe("playing");
    expect(back.player).toMatchObject({ x: 5.5, y: 3, vx: 0, vy: 0, grounded: true });
    expect(back.safe).toEqual({ x: 5.5, y: 3 });
    // It had fallen until its head was a square below the stage, to within the last step's fall.
    const deepest = Math.max(...trail(inThePit, RIGHT, 200, PIT).map((player) => player.y));
    const aStep = STAGE_PHYSICS.maxFall * STAGE_STEP_SECONDS;
    expect(deepest - PLAYER_BOX.height).toBeLessThanOrEqual(PIT.height + 1);
    expect(deepest - PLAYER_BOX.height).toBeGreaterThan(PIT.height + 1 - aStep);
  });

  it("keeps the walls of a pit: the player does not come out through its sides", () => {
    const inThePit = until(startStage(PIT), RIGHT, PIT, (player) => player.y > 3.5).world;
    // For as long as any of the body is still beside the ground. Below the stage there is nothing.
    const beside = trail(inThePit, RIGHT, 40, PIT).filter(
      (player) => player.y > 3 && player.y - PLAYER_BOX.height < PIT.height,
    );
    expect(beside.length).toBeGreaterThan(10);
    for (const player of beside) expect(player.x).toBeLessThan(8 - PLAYER_BOX.halfWidth);
    expect(beside.at(-1)?.x).toBeCloseTo(8 - PLAYER_BOX.halfWidth, 3);
  });

  it("puts the player back on the middle of a square with ground under it, not on the lip they ran off", () => {
    // At the lip the body still has ground under one side, and its middle is over the pit.
    const { world: atTheLip } = until(startStage(PIT), RIGHT, PIT, (player) => player.x > 6.1);
    expect(atTheLip.player.grounded).toBe(true);
    expect(atTheLip.safe).toEqual({ x: 5.5, y: 3 });
  });

  it("does not take the air for somewhere to stand", () => {
    const standing = after(startStage(FLAT), RIGHT, 30, FLAT);
    const jumping = after(standing, { ...RIGHT, jump: true }, 40, FLAT);
    expect(jumping.player.grounded).toBe(false);
    expect(jumping.player.x).toBeGreaterThan(standing.player.x + 2);
    expect(jumping.safe).toEqual({ x: Math.floor(standing.player.x) + 0.5, y: FLOOR });
  });

  it("goes on being put back for as long as the player goes on falling in", () => {
    let world = startStage(PIT);
    let falls = 0;
    for (let i = 0; i < 120 * 10; i++) {
      const next = playing(stepStage(world, RIGHT, PIT));
      if (next.player.x < world.player.x - 0.5) falls += 1;
      world = next;
    }
    expect(falls).toBeGreaterThan(5);
    expect(world.player.x).toBeLessThan(8);
  });
});

describe("stepStage, at the goal", () => {
  const SHORT = stageOf("........", "..S...G.", "########");

  it("clears the run on the step the player touches the goal's square, and not before", () => {
    let world: AnyStageWorld = startStage(SHORT);
    let before = world;
    for (let i = 0; i < 600 && world.status === "playing"; i++) {
      before = world;
      world = stepStage(world, RIGHT, SHORT);
    }
    expect(world.status).toBe("cleared");
    expect(before.player.x + PLAYER_BOX.halfWidth).toBeLessThanOrEqual(6);
    expect(world.player.x + PLAYER_BOX.halfWidth).toBeGreaterThan(6);
    expect(world.steps).toBe(before.steps + 1);
  });

  it("is touched from below as well: a jump up into it clears the run", () => {
    const stage = stageOf("........", "..G.....", "........", "..S.....", "########");
    expect(after(startStage(stage), NOTHING, 60, stage).status).toBe("playing");

    let world: AnyStageWorld = startStage(stage);
    for (let i = 0; i < 120 && world.status === "playing"; i++)
      world = stepStage(world, JUMP, stage);
    expect(world.status).toBe("cleared");
    // The head is in the goal's square, and the soles are still below it.
    expect(world.player.y - PLAYER_BOX.height).toBeLessThan(2);
    expect(world.player.y).toBeGreaterThan(2);
  });

  it("is touched from the right as from the left: by the side of the body, and from no further", () => {
    const stage = stageOf("........", "..G...S.", "########");
    let world: AnyStageWorld = startStage(stage);
    let before = world;
    for (let i = 0; i < 600 && world.status === "playing"; i++) {
      before = world;
      world = stepStage(world, LEFT, stage);
    }
    expect(world.status).toBe("cleared");
    expect(before.player.x - PLAYER_BOX.halfWidth).toBeGreaterThanOrEqual(3);
    expect(world.player.x - PLAYER_BOX.halfWidth).toBeLessThan(3);
  });

  it("is not touched by running over it, on something above it", () => {
    const stage = stageOf("........", "..S.....", "#####...", "...G....", "########");
    const world = after(startStage(stage), RIGHT, 240, stage);
    expect(world.player).toMatchObject({ y: 4, grounded: true });
    expect(world.player.x).toBeGreaterThan(7);
  });

  it("is not touched by running under it or past it", () => {
    const stage = stageOf("....G...", "........", "........", "..S.....", "########");
    expect(after(startStage(stage), RIGHT, 240, stage).player.x).toBeGreaterThan(7);
  });

  it("cannot be stepped once it is cleared", () => {
    let world: AnyStageWorld = startStage(SHORT);
    for (let i = 0; i < 600 && world.status === "playing"; i++) {
      world = stepStage(world, RIGHT, SHORT);
    }
    expect(world.status).toBe("cleared");
    const over = world;
    // Not refused when it is asked: impossible to ask. This function is never
    // called; it is here for `tsc`, which fails on a `@ts-expect-error` with
    // nothing to suppress.
    const attempt = () => {
      // @ts-expect-error — only a run that is still going on can be stepped
      stepStage(over, RIGHT, SHORT);
    };
    expect(attempt).toBeTypeOf("function");
  });
});

describe("stepStage, as a function", () => {
  /** Something of everything: a run, jumps of two lengths, a turn, a pit and a wall. */
  const COURSE = stageOf(
    "...............G",
    "................",
    "................",
    "................",
    "................",
    "..S......B......",
    "######..########",
    "######..########",
  );

  function inputAt(i: number): StageInput {
    return { left: i % 400 > 330, right: i % 400 <= 330, jump: i % 90 < 25 || i % 37 === 0 };
  }

  function played(from: PlayingWorld, steps: number): PlayingWorld {
    let world = from;
    for (let i = 0; i < steps; i++) world = playing(stepStage(world, inputAt(i), COURSE));
    return world;
  }

  it("leaves the world, the input and the stage it was given as they were", () => {
    const world = frozen(played(startStage(COURSE), 100));
    const written = JSON.stringify(world);
    const input = frozen({ left: false, right: true, jump: true });
    // Frozen all the way down: writing to any of them would throw.
    const next = stepStage(world, input, COURSE);
    expect(JSON.stringify(world)).toBe(written);
    expect(next).not.toBe(world);
    expect(next.player).not.toBe(world.player);
    expect(next.steps).toBe(101);
  });

  it("comes to the same world from the same inputs, however often it is asked", () => {
    const once = played(startStage(COURSE), 3000);
    const twice = played(startStage(COURSE), 3000);
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
    // And it has been somewhere: this is not two worlds that never moved.
    expect(once.player.walked).toBeGreaterThan(10);
  });

  it("works on a world that is plain data: written down and read back, it goes on the same", () => {
    const half = played(startStage(COURSE), 700);
    const readBack = JSON.parse(JSON.stringify(half)) as PlayingWorld;
    expect(readBack).toEqual(half);

    let fromCopy = readBack;
    let fromOriginal = half;
    for (let i = 700; i < 1400; i++) {
      fromCopy = playing(stepStage(fromCopy, inputAt(i), COURSE));
      fromOriginal = playing(stepStage(fromOriginal, inputAt(i), COURSE));
    }
    expect(fromCopy).toEqual(fromOriginal);
  });
});
