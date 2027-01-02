import { describe, expect, it } from "vitest";

import {
  ENEMY_BOX,
  PLAYER_BOX,
  STAGE_HEARTS,
  STAGE_PHYSICS,
  STAGE_STEP_SECONDS,
  hasKey,
  startStage,
  stepStage,
} from "./index.js";
import type {
  AnyStageWorld,
  PlayingWorld,
  Position,
  Stage,
  StageEnemy,
  StageInput,
  StagePlayer,
  StageTileKind,
  TalkFlag,
} from "./index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const KIND_OF: Record<string, StageTileKind> = {
  "#": "ground",
  B: "block",
  "*": "star",
  "^": "spike",
  D: "door",
};

/**
 * A stage from a picture, one letter a square: `#` is ground, `B` a block,
 * `*` a star, `^` a spike and `D` a door. `S` is the start, `G` the goal and
 * `E` an enemy, in the order they are read, and those squares and any other
 * are empty. Frozen, like what every other test in this package shares.
 */
function stageOf(...rows: string[]): Stage {
  const width = rows[0]?.length ?? 0;
  const letters = rows.flatMap((row) => [...row]);
  const square = (index: number): Position =>
    Object.freeze({ x: index % width, y: Math.floor(index / width) });
  const squareOf = (letter: string) => {
    const index = letters.indexOf(letter);
    if (index < 0) throw new Error(`the picture has no ${letter}`);
    return square(index);
  };
  if (letters.length !== width * rows.length)
    throw new Error("the picture's rows differ in length");
  return Object.freeze({
    width,
    height: rows.length,
    tiles: Object.freeze(letters.map((letter) => KIND_OF[letter] ?? "empty")),
    start: squareOf("S"),
    goal: squareOf("G"),
    enemies: Object.freeze(
      letters.flatMap((letter, index) => (letter === "E" ? [square(index)] : [])),
    ),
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

/** The same world with the player somewhere else, or doing something else. */
function withPlayer(world: PlayingWorld, player: Partial<StagePlayer>): PlayingWorld {
  return { ...world, player: { ...world.player, ...player } };
}

/** The worlds of the next `steps` steps, in order. */
function worlds(
  world: PlayingWorld,
  input: StageInput,
  steps: number,
  stage: Stage,
): PlayingWorld[] {
  const seen: PlayingWorld[] = [];
  let now = world;
  for (let i = 0; i < steps; i++) {
    now = playing(stepStage(now, input, stage));
    seen.push(now);
  }
  return seen;
}

/** Steps on with the same things held until the run is over, and says how it ended. */
function toTheEnd(world: PlayingWorld, input: StageInput, stage: Stage): AnyStageWorld {
  let now: AnyStageWorld = world;
  for (let i = 0; i < 20000 && now.status === "playing"; i++) now = stepStage(now, input, stage);
  if (now.status === "playing") throw new Error("the run never ended");
  return now;
}

/** The only enemy of a world, or the test stops here. */
function only(world: AnyStageWorld): StageEnemy {
  const [enemy, ...others] = world.enemies;
  if (enemy === undefined || others.length > 0)
    throw new Error(`there are ${world.enemies.length} enemies`);
  return enemy;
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
      stunned: 0,
      invincible: 0,
    });
    expect(world.safe).toEqual({ x: 2.5, y: FLOOR });
  });

  it("starts with every heart, with no star and nothing given, and with no enemy where the stage has none", () => {
    expect(startStage(FLAT)).toMatchObject({
      hearts: STAGE_HEARTS,
      taken: [],
      enemies: [],
      flags: [],
    });
    expect(STAGE_HEARTS).toBeGreaterThan(1);
  });

  it("starts with what it is handed, where something was given before the stage was begun", () => {
    const stage = stageOf("S.D.G", "#####");
    const world = startStage(stage, ["flag-1"]);
    expect(world.flags).toEqual(["flag-1"]);
    // All else is as it is on a stage begun with nothing.
    expect({ ...world, flags: [] }).toEqual(startStage(stage));
  });

  it("stands the player on a door that is shut, and over one that is open", () => {
    const stage = stageOf("S.G", "D##", "...");
    expect(startStage(stage).player.grounded).toBe(true);
    expect(startStage(stage, ["flag-1", "flag-2"]).player.grounded).toBe(true);
    expect(startStage(stage, ["key"]).player.grounded).toBe(false);
  });

  it("stands each enemy in the middle of its square, on its bottom edge, every other one facing the other way", () => {
    const stage = stageOf("...........G", "......E.....", "..S..E...E.E", "############");
    expect(startStage(stage).enemies).toEqual([
      { id: 0, x: 6.5, y: 2, vy: 0, facing: "left" },
      { id: 1, x: 5.5, y: 3, vy: 0, facing: "right" },
      { id: 2, x: 9.5, y: 3, vy: 0, facing: "left" },
      { id: 3, x: 11.5, y: 3, vy: 0, facing: "right" },
    ]);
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
    const { world: back, steps } = until(inThePit, RIGHT, PIT, (player) => player.y < 5);
    expect(back.status).toBe("playing");
    expect(back.player).toMatchObject({ x: 5.5, y: 3, vx: 0, vy: 0, grounded: true });
    expect(back.safe).toEqual({ x: 5.5, y: 3 });
    // It had fallen until its head was a square below the stage, to within the last step's fall.
    const deepest = Math.max(...trail(inThePit, RIGHT, steps - 1, PIT).map((player) => player.y));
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

  it("takes a heart for each fall, and loses the run on the fall that takes the last", () => {
    let world: AnyStageWorld = startStage(PIT);
    const hearts: number[] = [];
    for (let i = 0; i < 120 * 20 && world.status === "playing"; i++) {
      const next = stepStage(world, RIGHT, PIT);
      if (next.hearts !== world.hearts) hearts.push(next.hearts);
      // Put back each time but the last, to the same place.
      if (next.status === "playing" && next.hearts !== world.hearts) {
        expect(next.player).toMatchObject({ x: 5.5, y: 3, vx: 0, vy: 0, grounded: true });
      }
      world = next;
    }
    expect(hearts).toEqual(Array.from({ length: STAGE_HEARTS }, (_, i) => STAGE_HEARTS - 1 - i));
    expect(world.status).toBe("lost");
    expect(world.hearts).toBe(0);
    // Where the last fall left them: under the stage, and not back on it.
    expect(world.player.y - PLAYER_BOX.height).toBeGreaterThan(PIT.height + 1);
  });

  it("puts the player back where nothing hurts them for a while, and where they can steer at once", () => {
    // Thrown into the pit by something: they cannot steer on the way down.
    const falling = until(startStage(PIT), RIGHT, PIT, (player) => player.y > 5).world;
    const thrown = withPlayer(falling, { stunned: 10_000 });
    const { world: back } = until(thrown, RIGHT, PIT, (player) => player.y < 5);
    expect(back.hearts).toBe(STAGE_HEARTS - 1);
    expect(back.player).toMatchObject({ stunned: 0, invincible: STAGE_PHYSICS.invincible });
    expect(after(back, RIGHT, 1, PIT).player.vx).toBeGreaterThan(0);
  });

  it("takes a heart for a fall even from a player nothing else can hurt", () => {
    const falling = until(startStage(PIT), RIGHT, PIT, (player) => player.y > 5).world;
    const spared = withPlayer(falling, { invincible: 10_000 });
    const { world: back } = until(spared, RIGHT, PIT, (player) => player.y < 5);
    expect(back.hearts).toBe(STAGE_HEARTS - 1);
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

  it("is cleared with the hearts the run still had, and the stars it had taken", () => {
    const stage = stageOf("........", "..S.*.G.", "########");
    const world = toTheEnd(startStage(stage), RIGHT, stage);
    expect(world).toMatchObject({ status: "cleared", hearts: STAGE_HEARTS, taken: [12] });
  });

  it("is cleared with the enemies where that step took them", () => {
    const stage = stageOf("...............", "..S...G......E.", "###############");
    let world: AnyStageWorld = startStage(stage);
    let before = world;
    for (let i = 0; i < 600 && world.status === "playing"; i++) {
      before = world;
      world = stepStage(world, RIGHT, stage);
    }
    expect(world.status).toBe("cleared");
    const [was, now] = [only(before), only(world)];
    expect(now.x).toBeCloseTo(was.x - STAGE_PHYSICS.enemy * STAGE_STEP_SECONDS, 9);
  });

  it("counts a star that is reached on the very step the goal is", () => {
    // Side by side one above the other: the body comes to both squares at once.
    const stage = stageOf("......*.", "..S...G.", "########");
    const world = toTheEnd(startStage(stage), RIGHT, stage);
    expect(world).toMatchObject({ status: "cleared", taken: [6] });
  });

  it("is cleared, and not hurt, by a goal that is reached on the step a spike is", () => {
    // The spike is under the goal. Run into, its side is reached a step or two
    // after the goal's, so the player is put in both at once.
    const stage = stageOf("........", "..S...G.", "......^.", "########");
    const inBoth = withPlayer(startStage(stage), { x: 6.5, y: 3 });
    const world = stepStage(inBoth, NOTHING, stage);
    expect(world).toMatchObject({ status: "cleared", hearts: STAGE_HEARTS, steps: 1 });
    expect(world.player).toMatchObject({ stunned: 0, invincible: 0 });
    // The spike does hurt there, where there is no goal.
    const bare = { ...stage, goal: { x: 0, y: 0 } };
    expect(stepStage(inBoth, NOTHING, bare).hearts).toBe(STAGE_HEARTS - 1);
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

describe("stepStage, taking stars", () => {
  /** A star in the way, one further on, and one over the player's head: the body is 1.6 tall. */
  const STARS = stageOf(
    "...............G",
    "................",
    "................",
    "......*.........",
    "................",
    "..S.*......*....",
    "################",
  );
  const [IN_THE_WAY, FURTHER_ON, OVERHEAD] = [5 * 16 + 4, 5 * 16 + 11, 3 * 16 + 6];

  it("takes a star on the step the side of the body comes to the star's square, and not before", () => {
    const seen = worlds(startStage(STARS), RIGHT, 60, STARS);
    const at = seen.findIndex((world) => world.taken.length > 0);
    expect(seen[at]?.taken).toEqual([IN_THE_WAY]);
    expect((seen[at - 1]?.player.x ?? 0) + PLAYER_BOX.halfWidth).toBeLessThan(4);
    expect((seen[at]?.player.x ?? 0) + PLAYER_BOX.halfWidth).toBeGreaterThanOrEqual(4);
  });

  it("takes a star once: going back through its square adds nothing", () => {
    const { world: past } = until(startStage(STARS), RIGHT, STARS, (player) => player.x > 6);
    expect(past.taken).toEqual([IN_THE_WAY]);
    const { world: back } = until(past, LEFT, STARS, (player) => player.x < 3);
    const { world: again } = until(back, RIGHT, STARS, (player) => player.x > 6);
    expect(again.taken).toEqual([IN_THE_WAY]);
  });

  it("lists the stars in the order they were taken", () => {
    const { world } = until(startStage(STARS), RIGHT, STARS, (player) => player.x > 12);
    expect(world.taken).toEqual([IN_THE_WAY, FURTHER_ON]);

    const fromTheRight = stageOf("...............G", "..*......*...S..", "################");
    const { world: back } = until(startStage(fromTheRight), LEFT, fromTheRight, (p) => p.x < 2);
    expect(back.taken).toEqual([16 + 9, 16 + 2]);
  });

  it("goes under a star that is over its head, and takes it with a jump", () => {
    const under = withPlayer(startStage(STARS), { x: 6.5 });
    expect(after(under, NOTHING, 60, STARS).taken).toEqual([]);

    const seen = worlds(under, JUMP, 60, STARS);
    const at = seen.findIndex((world) => world.taken.length > 0);
    expect(seen[at]?.taken).toEqual([OVERHEAD]);
    // With the top of its head: the first step that has it in the star's square.
    expect((seen[at - 1]?.player.y ?? 0) - PLAYER_BOX.height).toBeGreaterThanOrEqual(4);
    expect((seen[at]?.player.y ?? 0) - PLAYER_BOX.height).toBeLessThan(4);
  });

  it("is not stopped by a star: it runs as it would if the star were not there", () => {
    const bare = stageOf(
      "...............G",
      "................",
      "................",
      "................",
      "................",
      "..S.............",
      "################",
    );
    const through = after(startStage(STARS), RIGHT, 90, STARS).player;
    expect(through).toEqual(after(startStage(bare), RIGHT, 90, bare).player);
    expect(through.x).toBeGreaterThan(5);
  });

  it("hands on the very same list for as long as no star is taken, and a new one when one is", () => {
    const start = startStage(STARS);
    const seen = worlds(start, RIGHT, 60, STARS);
    const at = seen.findIndex((world) => world.taken.length > 0);
    expect(at).toBeGreaterThan(1);
    for (const world of seen.slice(0, at)) expect(world.taken).toBe(start.taken);
    expect(seen[at]?.taken).not.toBe(start.taken);
    expect(start.taken).toEqual([]);
    for (const world of seen.slice(at)) expect(world.taken).toBe(seen[at]?.taken);
  });
});

describe("stepStage, among spikes", () => {
  /** One spike on the ground, in the square from x = 7, with the top of the ground at y = 3. */
  const SPIKE = stageOf(
    "...............G",
    "................",
    "..S....^........",
    "################",
  );
  const GROUND = 3;
  const { knockBack, knockUp, stun, invincible } = STAGE_PHYSICS;

  /** The world on the step something first hurts the player, and the one before. */
  function firstHurt(
    world: PlayingWorld,
    input: StageInput,
    stage: Stage,
  ): { before: PlayingWorld; hurt: PlayingWorld } {
    let before = world;
    for (let i = 0; i < 2000; i++) {
      const next = playing(stepStage(before, input, stage));
      if (next.hearts < before.hearts) return { before, hurt: next };
      before = next;
    }
    throw new Error("nothing hurt them");
  }

  it("hurts a player who runs into it: a heart fewer, and thrown back the way they came, and up", () => {
    const { before, hurt } = firstHurt(startStage(SPIKE), RIGHT, SPIKE);
    expect(hurt.hearts).toBe(STAGE_HEARTS - 1);
    expect(hurt.player).toMatchObject({
      vx: -knockBack,
      vy: -knockUp,
      grounded: false,
      stunned: stun,
      invincible,
    });
    // On the step the side of the body is past the outer part of the square.
    expect(before.player.x + PLAYER_BOX.halfWidth).toBeLessThanOrEqual(7.12);
    expect(hurt.player.x + PLAYER_BOX.halfWidth).toBeGreaterThan(7.12);
    // It is not solid: the body is in its square by then.
    expect(hurt.player.x + PLAYER_BOX.halfWidth).toBeGreaterThan(7);
  });

  it("throws a player who came from the right to the right", () => {
    const stage = stageOf(
      "...............G",
      "................",
      "....^......S....",
      "################",
    );
    const { hurt } = firstHurt(startStage(stage), LEFT, stage);
    expect(hurt.player).toMatchObject({ vx: knockBack, vy: -knockUp });
    expect(hurt.player.x - PLAYER_BOX.halfWidth).toBeLessThan(5 - 0.12);
  });

  it("throws a player who stands still back from the way they face", () => {
    const inIt = withPlayer(startStage(SPIKE), { x: 7.5 });
    expect(after(inIt, NOTHING, 1, SPIKE).player.vx).toBe(-knockBack);
    const facingLeft = withPlayer(inIt, { facing: "left" });
    expect(after(facingLeft, NOTHING, 1, SPIKE).player.vx).toBe(knockBack);
  });

  it("hurts in the lower half of its square only: a body passing over the points is not touched", () => {
    const over = withPlayer(startStage(SPIKE), { x: 7.5, y: GROUND - 0.6, grounded: false });
    expect(after(over, NOTHING, 1, SPIKE).hearts).toBe(STAGE_HEARTS);
    const lower = withPlayer(over, { y: GROUND - 0.45 });
    expect(after(lower, NOTHING, 1, SPIKE).hearts).toBe(STAGE_HEARTS - 1);
  });

  it("does not hurt at its very sides: a body that is only just in its square is not touched", () => {
    const sideAt = (x: number) =>
      after(withPlayer(startStage(SPIKE), { x }), NOTHING, 1, SPIKE).hearts;
    // From the left: the right side of the body is a tenth in, and then a seventh.
    expect(sideAt(7.1 - PLAYER_BOX.halfWidth)).toBe(STAGE_HEARTS);
    expect(sideAt(7.14 - PLAYER_BOX.halfWidth)).toBe(STAGE_HEARTS - 1);
    // From the right.
    expect(sideAt(7.9 + PLAYER_BOX.halfWidth)).toBe(STAGE_HEARTS);
    expect(sideAt(7.86 + PLAYER_BOX.halfWidth)).toBe(STAGE_HEARTS - 1);
  });

  it("leaves a player who was hurt neither steering nor jumping for as many steps as `stun`, and both on the next", () => {
    const { hurt } = firstHurt(startStage(SPIKE), RIGHT, SPIKE);
    // In the air nothing slows them, so the speed they were thrown at is the speed they keep.
    const steered = trail(hurt, RIGHT, stun + 1, SPIKE);
    expect(new Set(steered.slice(0, stun).map((player) => player.vx))).toEqual(
      new Set([-knockBack]),
    );
    expect(steered[stun]?.vx).toBeCloseTo(
      -knockBack + STAGE_PHYSICS.airAccel * STAGE_STEP_SECONDS,
      9,
    );
    expect(steered.slice(0, stun).every((player) => player.facing === "right")).toBe(true);
    expect(trail(hurt, LEFT, stun + 1, SPIKE).map((player) => player.facing)).toEqual([
      ...new Array<string>(stun).fill("right"),
      "left",
    ]);

    // They were on the ground a step ago, which is a ledge left a step ago: a jump is there to be had.
    const each = STAGE_PHYSICS.gravity * STAGE_STEP_SECONDS;
    expect(hurt.player.coyote).toBeGreaterThan(1);
    expect(after(hurt, JUMP, 1, SPIKE).player.vy).toBeCloseTo(-knockUp + each, 9);
    // And the button being up does not cut the throw short as it cuts a jump.
    expect(knockUp).toBeGreaterThan(STAGE_PHYSICS.cut);
    expect(after(hurt, NOTHING, 1, SPIKE).player.vy).toBeCloseTo(-knockUp + each, 9);
    expect(trail(hurt, NOTHING, stun, SPIKE).map((player) => player.stunned)).toEqual(
      Array.from({ length: stun }, (_, i) => stun - 1 - i),
    );
  });

  it("slows a stunned player on the ground as if nothing were held", () => {
    const sliding = withPlayer(startStage(SPIKE), { vx: 3, stunned: 10 });
    const each = STAGE_PHYSICS.friction * STAGE_STEP_SECONDS;
    expect(after(sliding, RIGHT, 1, SPIKE).player.vx).toBeCloseTo(3 - each, 9);
    expect(after(sliding, JUMP, 1, SPIKE).player.grounded).toBe(true);
  });

  it("does not hurt again until `invincible` has run down, a step at a time, and the player walks through it meanwhile", () => {
    const inIt = withPlayer(startStage(SPIKE), { x: 7.5 });
    const spared = after(withPlayer(inIt, { invincible: 2 }), NOTHING, 1, SPIKE);
    expect(spared).toMatchObject({ hearts: STAGE_HEARTS, player: { invincible: 1, stunned: 0 } });
    const hurtNow = after(spared, NOTHING, 1, SPIKE);
    expect(hurtNow).toMatchObject({ hearts: STAGE_HEARTS - 1, player: { invincible } });

    // One a step, from the step they were hurt.
    const { hurt } = firstHurt(startStage(SPIKE), RIGHT, SPIKE);
    expect(trail(hurt, RIGHT, 10, SPIKE).at(-1)?.invincible).toBe(invincible - 10);
    // Thrown back, down again and through the spike with time to spare.
    const { world: past } = until(hurt, RIGHT, SPIKE, (player) => player.x > 9);
    expect(past.hearts).toBe(STAGE_HEARTS - 1);
    expect(past.player.invincible).toBeGreaterThan(0);
  });

  it("does not take a square of spikes for somewhere to stand", () => {
    const start = startStage(SPIKE);
    const inIt = withPlayer(start, { x: 7.5 });
    const next = after(inIt, NOTHING, 1, SPIKE);
    expect(next.hearts).toBe(STAGE_HEARTS - 1);
    expect(next.safe).toEqual(start.safe);
  });

  it("takes nowhere for somewhere to stand while nothing can hurt the player", () => {
    const start = startStage(SPIKE);
    const spared = withPlayer(start, { x: 10.5, invincible: 3 });
    const seen = worlds(spared, NOTHING, 3, SPIKE).map((world) => world.safe);
    expect(seen).toEqual([start.safe, start.safe, { x: 10.5, y: GROUND }]);
  });

  it("loses the run on the hurt that takes the last heart", () => {
    const last = { ...withPlayer(startStage(SPIKE), { x: 7.5 }), hearts: 1 };
    const world = stepStage(last, NOTHING, SPIKE);
    expect(world).toMatchObject({ status: "lost", hearts: 0, steps: 1 });
    // Lost where they were hurt: nothing puts them back.
    expect(world.player.x).toBe(7.5);
  });

  it("cannot be stepped once it is lost", () => {
    const last = { ...withPlayer(startStage(SPIKE), { x: 7.5 }), hearts: 1 };
    const world = stepStage(last, NOTHING, SPIKE);
    expect(world.status).toBe("lost");
    const over = world;
    // See "cannot be stepped once it is cleared".
    const attempt = () => {
      // @ts-expect-error — only a run that is still going on can be stepped
      stepStage(over, NOTHING, SPIKE);
    };
    expect(attempt).toBeTypeOf("function");
  });
});

describe("stepStage, the enemies", () => {
  const { enemy: pace } = STAGE_PHYSICS;
  const half = ENEMY_BOX.halfWidth;

  /** Where the only enemy is on each of the next `steps` steps. */
  function walk(stage: Stage, steps: number): StageEnemy[] {
    return worlds(startStage(stage), NOTHING, steps, stage).map(only);
  }

  /** A block at each end of a stretch of ground, and one enemy between them. */
  const PEN = stageOf(
    "...............G",
    "S...............",
    "..B.......E..B..",
    "################",
  );

  it("walks the way it faces, at its own pace, with its soles on the ground", () => {
    const [first, ...rest] = walk(PEN, 60);
    expect(first).toEqual({
      id: 0,
      x: 10.5 - pace * STAGE_STEP_SECONDS,
      y: 3,
      vy: 0,
      facing: "left",
    });
    expect(rest.at(-1)?.x).toBeCloseTo(10.5 - pace * 0.5, 9);
    expect(rest.every((enemy) => enemy.y === 3 && enemy.vy === 0)).toBe(true);
  });

  it("turns round at something solid, with its side against it, and walks back", () => {
    const seen = walk(PEN, 2400);
    const turnedAt = seen.findIndex((enemy) => enemy.facing === "right");
    expect(seen[turnedAt]?.x).toBeCloseTo(3 + half, 3);
    expect(seen[turnedAt]?.x).toBeGreaterThan(3 + half);
    expect(seen[turnedAt + 60]?.x).toBeCloseTo((seen[turnedAt]?.x ?? 0) + pace * 0.5, 9);
    // And at the other block, back again.
    const back = seen.findIndex((enemy, i) => i > turnedAt && enemy.facing === "left");
    expect(seen[back]?.x).toBeCloseTo(13 - half, 3);
    expect(seen[back]?.x).toBeLessThan(13 - half);
    expect(seen[back + 60]?.x).toBeCloseTo((seen[back]?.x ?? 0) - pace * 0.5, 9);
  });

  it("turns round at the sides of the stage as at walls", () => {
    // The player is up on a block, out of its way.
    const stage = stageOf("S..G....", "B.......", "........", "....E...", "########");
    const xs = walk(stage, 2400).map((enemy) => enemy.x);
    expect(Math.min(...xs)).toBeCloseTo(half, 3);
    expect(Math.max(...xs)).toBeCloseTo(8 - half, 3);
  });

  it("turns round at the end of what it stands on, before its side is over the edge, and never falls", () => {
    const stage = stageOf(
      "...............G",
      "S......E........",
      "....######......",
      "................",
      "################",
    );
    const seen = walk(stage, 2400);
    expect(seen.every((enemy) => enemy.y === 2)).toBe(true);
    const sides = seen.flatMap((enemy) => [enemy.x - half, enemy.x + half]);
    // It turns on the step that brings its side to within a twentieth of the end.
    const aStep = pace * STAGE_STEP_SECONDS;
    expect(Math.min(...sides)).toBeGreaterThan(4 + 0.05 - aStep);
    expect(Math.min(...sides)).toBeLessThan(4 + 0.05);
    expect(Math.max(...sides)).toBeLessThan(10 - 0.05 + aStep);
    expect(Math.max(...sides)).toBeGreaterThan(10 - 0.05);
  });

  it("turns round before a spike, and never has a side in its square", () => {
    const stage = stageOf(
      "...............G",
      "S...............",
      "...^....E...^...",
      "################",
    );
    const sides = walk(stage, 2400).flatMap((enemy) => [enemy.x - half, enemy.x + half]);
    const aStep = pace * STAGE_STEP_SECONDS;
    expect(Math.min(...sides)).toBeGreaterThan(4 + 0.05 - aStep);
    expect(Math.min(...sides)).toBeLessThan(4 + 0.05);
    expect(Math.max(...sides)).toBeLessThan(12 - 0.05 + aStep);
    expect(Math.max(...sides)).toBeGreaterThan(12 - 0.05);
  });

  it("falls from where it was put, picking up speed, and walks on where it lands", () => {
    const stage = stageOf(
      "...............G",
      "S.......E.......",
      "................",
      "................",
      "################",
    );
    const seen = walk(stage, 120);
    expect(seen[0]?.vy).toBeCloseTo(STAGE_PHYSICS.gravity * STAGE_STEP_SECONDS, 9);
    expect(seen[1]?.vy).toBeGreaterThan(seen[0]?.vy ?? 0);
    const landedAt = seen.findIndex((enemy) => enemy.y === 4);
    expect(landedAt).toBeGreaterThan(20);
    expect(seen[landedAt]?.vy).toBe(0);
    expect(seen.slice(landedAt).every((enemy) => enemy.y === 4)).toBe(true);
    // It walks as it falls, and it does not turn in the air for the want of ground under it.
    expect(seen.at(-1)?.facing).toBe("left");
    expect(seen.at(-1)?.x).toBeCloseTo(8.5 - pace, 9);
  });

  it("falls no faster than a player does, however far it falls", () => {
    const air = new Array<string>(12).fill("........");
    const tall = stageOf("S..G..E.", "B.......", ...air, "########");
    const speeds = walk(tall, 150).map((enemy) => enemy.vy);
    expect(Math.max(...speeds)).toBe(STAGE_PHYSICS.maxFall);
    expect(speeds.filter((vy) => vy === STAGE_PHYSICS.maxFall).length).toBeGreaterThan(5);
    expect(speeds.at(-1)).toBe(0);
  });

  it("is gone once it has fallen two squares below the stage, and nothing else changes for it", () => {
    const stage = stageOf("...G......", "S......E..", "###.......", "###.......");
    const seen = worlds(startStage(stage), NOTHING, 240, stage);
    const goneAt = seen.findIndex((world) => world.enemies.length === 0);
    const last = only(seen[goneAt - 1] ?? startStage(stage));
    const aStep = STAGE_PHYSICS.maxFall * STAGE_STEP_SECONDS;
    expect(last.y - ENEMY_BOX.height).toBeLessThanOrEqual(stage.height + 2);
    expect(last.y - ENEMY_BOX.height).toBeGreaterThan(stage.height + 2 - aStep);
    expect(seen.at(-1)).toMatchObject({ status: "playing", hearts: STAGE_HEARTS, enemies: [] });
  });

  it("walks through another enemy, and each keeps its own number", () => {
    const stage = stageOf(
      "...............G",
      "S...............",
      "..B...E...E..B..",
      "################",
    );
    const seen = worlds(startStage(stage), NOTHING, 2400, stage);
    const gaps = seen.map(({ enemies: [a, b] }) => (b?.x ?? 0) - (a?.x ?? 0));
    // The first sets off to the left and the second to the right. They come back through each other.
    expect(gaps[0]).toBeGreaterThan(4);
    expect(Math.min(...gaps)).toBeLessThan(-4);
    expect(seen.every(({ enemies }) => enemies.map((enemy) => enemy.id).join() === "0,1")).toBe(
      true,
    );
  });
});

describe("stepStage, meeting an enemy", () => {
  const { knockBack, knockUp, bounce, invincible, stun } = STAGE_PHYSICS;

  /** Flat ground with its top at y = 4, and one enemy on it, well to the right of the start. */
  const MEETING = stageOf(
    "...............G",
    "................",
    "................",
    "..S......E......",
    "################",
  );
  const GROUND = 4;
  /** The middle of the enemy's body, up from the ground. */
  const MIDDLE = GROUND - ENEMY_BOX.height / 2;
  const REACH = PLAYER_BOX.halfWidth + ENEMY_BOX.halfWidth;

  /** The player dropped from above the enemy, straight down. */
  function above(): PlayingWorld {
    return withPlayer(startStage(MEETING), { x: 9.5, y: GROUND - 1.5, grounded: false });
  }

  /** The world on the step the enemy is gone, and the one before. */
  function landing(
    world: PlayingWorld,
    input: StageInput,
  ): { before: PlayingWorld; on: PlayingWorld } {
    let before = world;
    for (let i = 0; i < 2000; i++) {
      const next = playing(stepStage(before, input, MEETING));
      if (next.enemies.length === 0) return { before, on: next };
      before = next;
    }
    throw new Error("the enemy is still there");
  }

  it("is gone when the player comes down on it, and throws the player up unhurt", () => {
    const { before, on } = landing(above(), NOTHING);
    expect(on).toMatchObject({ status: "playing", hearts: STAGE_HEARTS, enemies: [] });
    expect(on.player).toMatchObject({ vy: -bounce, grounded: false, stunned: 0, invincible: 0 });
    // On the step the soles come to the top of it, and not while they are still over it.
    const top = GROUND - ENEMY_BOX.height;
    expect(before.player.y).toBeLessThanOrEqual(top);
    expect(on.player.y).toBeGreaterThan(top);
    expect(only(before).x).toBeLessThan(9.5);
  });

  it("throws the player higher with the button held: the bounce is cut short like a jump", () => {
    const { on } = landing(above(), NOTHING);
    const letGo = riseOf(on.player.y, trail(on, NOTHING, 120, MEETING));
    const held = riseOf(on.player.y, trail(on, JUMP, 120, MEETING));
    expect(held).toBeGreaterThan(letGo + 1);
    expect(held).toBeLessThanOrEqual(bounce ** 2 / (2 * STAGE_PHYSICS.gravity));
    expect(letGo).toBeGreaterThan(0.3);
  });

  it("gives no jump off the ledge the player left on the way down: the bounce is the jump", () => {
    const { on } = landing(withPlayer(above(), { coyote: 1000 }), NOTHING);
    expect(on.player.coyote).toBe(0);
    const each = STAGE_PHYSICS.gravity * STAGE_STEP_SECONDS;
    expect(after(on, JUMP, 1, MEETING).player.vy).toBeCloseTo(-bounce + each, 9);
  });

  it("hurts a player who runs into it: a heart fewer, and thrown away from it", () => {
    const seen = worlds(startStage(MEETING), RIGHT, 240, MEETING);
    const at = seen.findIndex((world) => world.hearts < STAGE_HEARTS);
    const [before, hurt] = [seen[at - 1], seen[at]];
    expect(hurt).toMatchObject({ status: "playing", hearts: STAGE_HEARTS - 1 });
    expect(hurt?.player).toMatchObject({
      vx: -knockBack,
      vy: -knockUp,
      grounded: false,
      stunned: stun,
      invincible,
    });
    // On the step the two bodies overlap, and it is still there afterwards, walking.
    const gap = (world: PlayingWorld | undefined) =>
      world === undefined ? Number.NaN : only(world).x - world.player.x;
    expect(gap(before)).toBeGreaterThanOrEqual(REACH);
    expect(gap(hurt)).toBeLessThan(REACH);
    expect(only(seen[at + 1] ?? startStage(MEETING)).x).toBeLessThan(
      only(seen[at] ?? startStage(MEETING)).x,
    );
  });

  it("throws a player who came from the right to the right", () => {
    const stage = stageOf("...............G", "....E.....S.....", "################");
    const seen = worlds(startStage(stage), LEFT, 240, stage);
    const hurt = seen.find((world) => world.hearts < STAGE_HEARTS);
    expect(hurt?.player).toMatchObject({ vx: knockBack, vy: -knockUp });
  });

  it("hurts a player who stands still when it walks into them", () => {
    const waiting = withPlayer(startStage(MEETING), { x: 7 });
    const seen = worlds(waiting, NOTHING, 240, MEETING);
    const hurt = seen.find((world) => world.hearts < STAGE_HEARTS);
    expect(hurt?.player).toMatchObject({ x: 7, vx: -knockBack });
    expect(only(hurt ?? waiting).x - 7).toBeLessThan(REACH);
  });

  it("is come down on only by soles that were no lower than its middle: lower, it hurts", () => {
    const falling = { x: 9.5 - 0.5, vy: 5, grounded: false };
    const high = withPlayer(startStage(MEETING), { ...falling, y: MIDDLE - 0.05 });
    expect(after(high, NOTHING, 1, MEETING)).toMatchObject({ hearts: STAGE_HEARTS, enemies: [] });
    const low = withPlayer(startStage(MEETING), { ...falling, y: MIDDLE + 0.05 });
    const hurt = after(low, NOTHING, 1, MEETING);
    expect(hurt.hearts).toBe(STAGE_HEARTS - 1);
    expect(hurt.enemies).toHaveLength(1);
    // Away from it: it is to their right.
    expect(hurt.player.vx).toBe(-knockBack);
  });

  it("is not come down on by a player on the way up, however high their soles", () => {
    const rising = withPlayer(startStage(MEETING), {
      x: 9.5,
      y: MIDDLE - 0.05,
      vy: -5,
      grounded: false,
    });
    const next = after(rising, JUMP, 1, MEETING);
    expect(next.hearts).toBe(STAGE_HEARTS - 1);
    expect(next.enemies).toHaveLength(1);
  });

  it("does not hurt a player nothing can hurt, and is still come down on by one", () => {
    const beside = withPlayer(startStage(MEETING), { x: 9.5 - 0.5, invincible: 100 });
    const touched = after(beside, NOTHING, 1, MEETING);
    expect(touched).toMatchObject({ hearts: STAGE_HEARTS, player: { vx: 0, invincible: 99 } });
    expect(touched.enemies).toHaveLength(1);

    const { on } = landing(withPlayer(above(), { invincible: 100 }), NOTHING);
    expect(on.player.vy).toBe(-bounce);
  });

  it("takes one heart on a step, whatever touches the player on it", () => {
    // Between two enemies, and touching both. The first to be looked at is to the left.
    const two = stageOf("...............G", "..S....EE.......", "################");
    const between = withPlayer(startStage(two), { x: 8 });
    const hurt = after(between, NOTHING, 1, two);
    expect(hurt.hearts).toBe(STAGE_HEARTS - 1);
    expect(hurt.player.vx).toBe(knockBack);
    expect(hurt.enemies).toHaveLength(2);

    // In a spike, and touching an enemy.
    const both = stageOf("...............G", "..S...^E........", "################");
    const inIt = withPlayer(startStage(both), { x: 6.6 });
    expect(after(inIt, NOTHING, 1, both).hearts).toBe(STAGE_HEARTS - 1);
  });

  it("loses the run with no hearts, and not fewer, to a fall on the step something hurts", () => {
    // Both are under the stage: the player far enough to be out of it, the enemy not yet.
    const pit = stageOf("...G......", "S......E..", "###.......", "###.......");
    const start = startStage(pit);
    const under = {
      ...withPlayer(start, { x: 7.5, y: pit.height + 1.1 + PLAYER_BOX.height, grounded: false }),
      enemies: [{ ...only(start), y: pit.height + 1.5 }],
      hearts: 1,
    };
    const world = stepStage(under, NOTHING, pit);
    expect(world).toMatchObject({ status: "lost", hearts: 0 });
    // It was the enemy that took the heart: the throw shows.
    expect(world.player.invincible).toBe(invincible);
  });

  it("loses the run to the enemy that takes the last heart, and leaves that enemy where the step took it", () => {
    const last = { ...withPlayer(startStage(MEETING), { x: 9.5 - 0.5 }), hearts: 1 };
    const world = stepStage(last, NOTHING, MEETING);
    expect(world).toMatchObject({ status: "lost", hearts: 0 });
    expect(only(world).x).toBeCloseTo(9.5 - STAGE_PHYSICS.enemy * STAGE_STEP_SECONDS, 9);
  });

  it("does not touch a player who goes under what it walks on", () => {
    // The enemy is on blocks two squares over the player's head.
    const stage = stageOf(
      "...............G",
      "......E.........",
      "....BBBBB.......",
      "................",
      "................",
      "..S.............",
      "################",
    );
    const { world } = until(startStage(stage), RIGHT, stage, (player) => player.x > 12);
    expect(world.hearts).toBe(STAGE_HEARTS);
    expect(world.enemies).toHaveLength(1);
  });

  it("throws up a player who stands on a ledge when one falls past them: off the ground, as any other", () => {
    const ledge = stageOf(
      "...............G",
      "..S....E........",
      "######..........",
      "................",
      "################",
    );
    const start = startStage(ledge);
    // The player over the lip, and the enemy beside it with its middle already under their soles.
    const beside = {
      ...withPlayer(start, { x: 5.9 }),
      enemies: [{ ...only(start), x: 6.5, y: 2.5 }],
    };
    const on = after(beside, NOTHING, 1, ledge);
    expect(on.enemies).toEqual([]);
    expect(on.player).toMatchObject({ vy: -bounce, grounded: false, coyote: 0 });
    const each = STAGE_PHYSICS.gravity * STAGE_STEP_SECONDS;
    expect(after(on, JUMP, 1, ledge).player.vy).toBeCloseTo(-bounce + each, 9);
  });
});

describe("stepStage, the doors", () => {
  /** A door as tall as a player needs, with a wall on it that no jump gets over. */
  const GATE = stageOf(
    "........B......G",
    "........B.......",
    "........B.......",
    "........D.......",
    "..S.....D.......",
    "################",
  );

  /** A run that has been given these, at the start of a stage. */
  function having(stage: Stage, ...flags: TalkFlag[]): PlayingWorld {
    return { ...startStage(stage), flags };
  }

  /** The same stage with something else where its doors are. */
  function instead(stage: Stage, kind: StageTileKind): Stage {
    return { ...stage, tiles: stage.tiles.map((each) => (each === "door" ? kind : each)) };
  }

  it("hold up a player who starts on one: a run starts with every door shut", () => {
    const { player } = startStage(stageOf("......", ".S...G", "######", "######"));
    const onDoor = startStage(stageOf("......", ".S...G", "#D####", "######"));
    expect(player.grounded).toBe(true);
    expect(onDoor.player).toEqual(player);
  });

  it("are open for a run that has the key, and for no other", () => {
    expect(hasKey({ flags: [] })).toBe(false);
    expect(hasKey({ flags: ["flag-1", "flag-2"] })).toBe(false);
    expect(hasKey({ flags: ["key"] })).toBe(true);
    expect(hasKey({ flags: ["flag-2", "key"] })).toBe(true);
  });

  it.each([
    ["has been given nothing", []],
    ["has been given both marks", ["flag-1", "flag-2"]],
  ] satisfies [string, TalkFlag[]][])(
    "stop a player who %s, with their side against the door",
    (_label, flags) => {
      const against = after(having(GATE, ...flags), RIGHT, 200, GATE);
      expect(against.player.x).toBeCloseTo(8 - PLAYER_BOX.halfWidth, 3);
      expect(against.player.vx).toBe(0);
    },
  );

  it("are, while they are shut, what blocks are: step for step the same run", () => {
    const blocks = instead(GATE, "block");
    let [now, beside] = [having(GATE), having(blocks)];
    for (let i = 0; i < 600; i++) {
      const hopping = { ...RIGHT, jump: i % 60 < 30 };
      now = playing(stepStage(now, hopping, GATE));
      beside = playing(stepStage(beside, hopping, blocks));
      expect(now).toEqual(beside);
    }
  });

  it("are, once they are open, as if they were not there: step for step the same run", () => {
    const gone = instead(GATE, "empty");
    let [now, beside] = [having(GATE, "key"), having(gone, "key")];
    for (let i = 0; i < 200; i++) {
      now = playing(stepStage(now, RIGHT, GATE));
      beside = playing(stepStage(beside, RIGHT, gone));
      expect(now).toEqual(beside);
    }
    expect(now.player.x).toBeGreaterThan(9);
  });

  it("let a player by who was against one as the key was given", () => {
    const against = after(having(GATE), RIGHT, 200, GATE);
    const beyond = after({ ...against, flags: ["key"] }, RIGHT, 100, GATE);
    expect(beyond.player.x).toBeGreaterThan(9);
  });

  it("are stood on while they are shut, and drop whoever stands on them as they open", () => {
    const LID = stageOf("..S....G", "........", "##D#####", "##.#####");
    const standing = after(startStage(LID), NOTHING, 60, LID);
    expect(standing.player).toMatchObject({ x: 2.5, y: 2, grounded: true });
    const falling = after({ ...standing, flags: ["key"] }, NOTHING, 20, LID);
    expect(falling.player.grounded).toBe(false);
    expect(falling.player.y).toBeGreaterThan(2.5);
  });

  it("are nowhere to be put back to: one that was stood on may be open by then", () => {
    // Flat along the top, with two doors in it and nothing under them.
    const BRIDGE = stageOf(
      "...............G",
      "................",
      "..S.............",
      "######DD########",
    );
    const onIt = until(startStage(BRIDGE), RIGHT, BRIDGE, (player) => player.x > 7).world;
    expect(onIt.player.grounded).toBe(true);
    expect(onIt.safe).toEqual({ x: 5.5, y: 3 });

    // It opens under them. They are put back on the ground before it, and still have the key.
    const given: PlayingWorld = { ...onIt, flags: ["key"] };
    const back = until(given, NOTHING, BRIDGE, (player) => player.x < 6).world;
    expect(back.player).toMatchObject({ x: 5.5, y: 3, grounded: true });
    expect(back).toMatchObject({ hearts: STAGE_HEARTS - 1, flags: ["key"] });
    // And there they stay.
    expect(after(back, NOTHING, 400, BRIDGE).hearts).toBe(STAGE_HEARTS - 1);
  });

  it("turn an enemy round while they are shut, and let it by once they are open", () => {
    // The player is on a ledge, out of its way.
    const HALL = stageOf(
      "S..............G",
      "##..............",
      "................",
      "..D...E...B.....",
      "################",
    );
    const leftmost = (...flags: TalkFlag[]): number =>
      Math.min(...worlds(having(HALL, ...flags), NOTHING, 600, HALL).map((each) => only(each).x));
    // It sets off to the left. Its side comes to the door, or to the side of the stage.
    expect(leftmost()).toBeCloseTo(3 + ENEMY_BOX.halfWidth, 1);
    expect(leftmost("key")).toBeCloseTo(ENEMY_BOX.halfWidth, 1);
  });

  it("are ground to an enemy for as long as they are shut, and then a place to turn round at", () => {
    const TRAP = stageOf(
      "S..............G",
      "##..............",
      "................",
      ".......E........",
      "###DD###########",
    );
    const walk = (...flags: TalkFlag[]): StageEnemy[] =>
      worlds(having(TRAP, ...flags), NOTHING, 600, TRAP).map(only);
    expect(Math.min(...walk().map((enemy) => enemy.x))).toBeLessThan(1);
    const open = walk("key");
    expect(Math.min(...open.map((enemy) => enemy.x))).toBeGreaterThan(5);
    expect(new Set(open.map((enemy) => enemy.y))).toEqual(new Set([4]));
  });

  it("keep what the run has been given, the very list, while it is played and once it is over", () => {
    const flags = Object.freeze<TalkFlag[]>(["flag-2", "key"]);
    expect(after({ ...startStage(GATE), flags }, RIGHT, 50, GATE).flags).toBe(flags);

    const SHORT = stageOf("....", "S.G.", "####");
    const cleared = toTheEnd({ ...startStage(SHORT), flags }, RIGHT, SHORT);
    expect(cleared.status).toBe("cleared");
    expect(cleared.flags).toBe(flags);

    const PIT = stageOf("...G", "S...", "#...");
    const lost = toTheEnd({ ...startStage(PIT), flags }, RIGHT, PIT);
    expect(lost.status).toBe("lost");
    expect(lost.flags).toBe(flags);
  });
});

describe("stepStage, as a function", () => {
  /** Something of everything: a run, jumps of two lengths, a turn, a pit, a wall, stars, a spike and an enemy. */
  const COURSE = stageOf(
    "...............G",
    "................",
    "................",
    "....*...........",
    "................",
    "..S.*....B*.^.E.",
    "######..########",
    "######..########",
  );

  function inputAt(i: number): StageInput {
    return { left: i % 400 > 330, right: i % 400 <= 330, jump: i % 90 < 25 || i % 37 === 0 };
  }

  /**
   * The run after the steps from `from` to `to`, and every run that ended on
   * the way. One that ends is started again, as a screen starts it.
   */
  function played(
    world: PlayingWorld,
    from: number,
    to: number,
  ): { now: PlayingWorld; ended: AnyStageWorld[] } {
    let now = world;
    const ended: AnyStageWorld[] = [];
    for (let i = from; i < to; i++) {
      const next = stepStage(now, inputAt(i), COURSE);
      if (next.status === "playing") {
        now = next;
      } else {
        ended.push(next);
        now = startStage(COURSE);
      }
    }
    return { now, ended };
  }

  it("leaves the world, the input and the stage it was given as they were", () => {
    const world = frozen(played(startStage(COURSE), 0, 300).now);
    // By now there is something in every part of it to write over.
    expect(world.steps).toBe(300);
    expect(world.taken.length).toBeGreaterThan(0);
    expect(world.enemies.length).toBeGreaterThan(0);
    const written = JSON.stringify(world);
    const input = frozen({ left: false, right: true, jump: true });
    // Frozen all the way down: writing to any of them would throw.
    const next = stepStage(world, input, COURSE);
    expect(JSON.stringify(world)).toBe(written);
    expect(next).not.toBe(world);
    expect(next.player).not.toBe(world.player);
    expect(next.enemies).not.toBe(world.enemies);
    expect(next.enemies[0]).not.toBe(world.enemies[0]);
    expect(next.steps).toBe(301);
  });

  it("comes to the same worlds from the same inputs, however often it is asked", () => {
    const once = played(startStage(COURSE), 0, 6000);
    const twice = played(startStage(COURSE), 0, 6000);
    expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
    // And it has been somewhere: runs were lost on the way, with stars taken in them.
    expect(once.ended.length).toBeGreaterThan(2);
    expect(once.ended.every((world) => world.status === "lost" && world.hearts === 0)).toBe(true);
    expect(Math.max(...once.ended.map((world) => world.taken.length))).toBeGreaterThan(2);
  });

  it("works on a world that is plain data: written down and read back, it goes on the same", () => {
    const { now: half } = played(startStage(COURSE), 0, 500);
    const readBack = JSON.parse(JSON.stringify(half)) as PlayingWorld;
    expect(readBack).toEqual(half);
    expect(played(readBack, 500, 3000)).toEqual(played(half, 500, 3000));
    // The run that was read back went on, and ended, and others after it.
    expect(half.steps).toBe(500);
    expect(played(half, 500, 3000).ended.length).toBeGreaterThan(1);
  });
});
