import { describe, expect, it } from "vitest";

import { PLAYER_BOX, STAGE_TILE_KINDS, startStage, stepStage } from "@mba/core";
import type { AnyStageWorld, Stage, StageInput } from "@mba/core";

import { VIEW_TILES } from "./model.js";
import { SAMPLE_STAGE } from "./sample.js";

const stage = SAMPLE_STAGE;

function kindAt(x: number, y: number): string | undefined {
  if (x < 0 || y < 0 || x >= stage.width || y >= stage.height) return undefined;
  return stage.tiles[y * stage.width + x];
}

/** What the player would run into or stand on. Past the sides is wall, as in the game. */
function solid(x: number, y: number): boolean {
  if (x < 0 || x >= stage.width) return true;
  const kind = kindAt(x, y);
  return kind !== undefined && kind !== "empty";
}

/**
 * Someone who plays without thinking: they run right, and jump when the
 * square ahead has nothing to stand on or something to run into. The button
 * stays down until they are on their way down, so every jump is a whole one.
 */
function played(of: Stage, seconds: number, jumps: boolean): AnyStageWorld {
  let world: AnyStageWorld = startStage(of);
  let jump = false;
  for (let i = 0; i < seconds * 120 && world.status === "playing"; i++) {
    const { x, y, vy, grounded } = world.player;
    if (jump && vy > 0) jump = false;
    if (jumps && !jump && grounded) {
      const ahead = Math.floor(x + PLAYER_BOX.halfWidth + 0.6);
      const under = Math.round(y);
      jump = !solid(ahead, under) || solid(ahead, under - 1) || solid(ahead, under - 2);
    }
    const input: StageInput = { left: false, right: true, jump };
    world = stepStage(world, input, of);
  }
  return world;
}

describe("the sample stage", () => {
  it("is a whole stage: as many squares as its width and height say, every one of a kind there is", () => {
    expect(stage.width).toBe(48);
    expect(stage.height).toBe(12);
    expect(stage.tiles).toHaveLength(stage.width * stage.height);
    for (const kind of stage.tiles) expect(STAGE_TILE_KINDS).toContain(kind);
    for (const kind of STAGE_TILE_KINDS) expect(stage.tiles).toContain(kind);
  });

  it("is wider than the screen shows at once, so that it scrolls", () => {
    expect(stage.width).toBeGreaterThan(VIEW_TILES * 2);
  });

  it("starts on the ground near its left end, in a square with room for the player", () => {
    expect(stage.start).toEqual({ x: 2, y: 9 });
    expect(kindAt(stage.start.x, stage.start.y)).toBe("empty");
    expect(kindAt(stage.start.x, stage.start.y - 1)).toBe("empty");
    expect(startStage(stage).player.grounded).toBe(true);
  });

  it("ends near its right end, in a square the player can get into, standing on what is under it", () => {
    expect(stage.goal).toEqual({ x: 45, y: 6 });
    expect(kindAt(stage.goal.x, stage.goal.y)).toBe("empty");
    expect(kindAt(stage.goal.x, stage.goal.y - 1)).toBe("empty");
    expect(solid(stage.goal.x, stage.goal.y + 1)).toBe(true);
  });

  it("can be finished by someone who runs right and jumps at what is in the way, without a fall", () => {
    const world = played(stage, 30, true);
    expect(world.status).toBe("cleared");
    // In well under the half minute allowed: nothing sent them back.
    expect(world.steps).toBeLessThan(8 * 120);
    expect(world.safe.x).toBeGreaterThan(40);
  });

  it("cannot be finished without jumping: the first pit sends them back, again and again", () => {
    const world = played(stage, 30, false);
    expect(world.status).toBe("playing");
    expect(world.player.x).toBeLessThan(12);
    expect(world.safe).toEqual({ x: 9.5, y: 10 });
  });
});
