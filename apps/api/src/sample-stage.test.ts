import { describe, expect, it } from "vitest";

import {
  PLAYER_BOX,
  SAMPLE_STAGE_ID,
  STAGE_TILE_KINDS,
  checkStage,
  startStage,
  stepStage,
} from "@mba/core";
import type { AnyStageWorld, Stage, StageInput } from "@mba/core";

import { SAMPLE_STAGE } from "./sample-stage.js";

const stage = SAMPLE_STAGE;

function kindAt(x: number, y: number): string | undefined {
  if (x < 0 || y < 0 || x >= stage.width || y >= stage.height) return undefined;
  return stage.tiles[y * stage.width + x];
}

/** What the player would run into or stand on. Past the sides is wall, as in the game. */
function solid(x: number, y: number): boolean {
  if (x < 0 || x >= stage.width) return true;
  const kind = kindAt(x, y);
  return kind === "ground" || kind === "block";
}

/**
 * Someone who plays without thinking: they run right, and jump when the
 * square ahead has nothing to stand on or something to run into, when there
 * are spikes within two squares ahead, and when an enemy is three squares
 * ahead or nearer. The button stays down until they are on their way down,
 * so every jump is a whole one.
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
      const spikes = [0.6, 1.2, 1.8].some(
        (reach) => kindAt(Math.floor(x + PLAYER_BOX.halfWidth + reach), under - 1) === "spike",
      );
      const enemy = world.enemies.some(
        (enemy) => enemy.x > x && enemy.x - x < 3 && Math.abs(enemy.y - y) < 1.5,
      );
      jump =
        !solid(ahead, under) ||
        solid(ahead, under - 1) ||
        solid(ahead, under - 2) ||
        spikes ||
        enemy;
    }
    const input: StageInput = { left: false, right: true, jump };
    world = stepStage(world, input, of);
  }
  return world;
}

/** The world after the player has stood where they started for this many seconds. */
function waited(seconds: number): AnyStageWorld[] {
  const worlds: AnyStageWorld[] = [startStage(stage)];
  const nothing: StageInput = { left: false, right: false, jump: false };
  for (let i = 0; i < seconds * 120; i++) {
    const world = worlds.at(-1);
    if (world?.status !== "playing") break;
    worlds.push(stepStage(world, nothing, stage));
  }
  return worlds;
}

describe("the sample stage", () => {
  it("is a whole stage: as many squares as its width and height say, every one of a kind there is", () => {
    expect(stage.width).toBe(64);
    expect(stage.height).toBe(12);
    expect(stage.tiles).toHaveLength(stage.width * stage.height);
    for (const kind of stage.tiles) expect(STAGE_TILE_KINDS).toContain(kind);
    for (const kind of STAGE_TILE_KINDS) expect(stage.tiles).toContain(kind);
  });

  it("is read by the id that is kept for it, and has a name", () => {
    expect(stage.id).toBe(SAMPLE_STAGE_ID);
    expect(stage.name).toBe("みほんのステージ");
  });

  it("keeps to the rules a stage that somebody makes is held to", () => {
    const { id: _id, ...design } = stage;
    expect(checkStage(design).ok).toBe(true);
  });

  it("is wider than the screen shows at once, so that it scrolls", () => {
    // The screen shows sixteen squares across at its widest.
    expect(stage.width).toBeGreaterThan(16 * 2);
  });

  it("starts on the ground near its left end, in a square with room for the player", () => {
    expect(stage.start).toEqual({ x: 2, y: 9 });
    expect(kindAt(stage.start.x, stage.start.y)).toBe("empty");
    expect(kindAt(stage.start.x, stage.start.y - 1)).toBe("empty");
    expect(startStage(stage).player.grounded).toBe(true);
  });

  it("ends near its right end, in a square the player can get into, standing on what is under it", () => {
    expect(stage.goal).toEqual({ x: 61, y: 6 });
    expect(kindAt(stage.goal.x, stage.goal.y)).toBe("empty");
    expect(kindAt(stage.goal.x, stage.goal.y - 1)).toBe("empty");
    expect(solid(stage.goal.x, stage.goal.y + 1)).toBe(true);
  });

  it("has ten stars, none of them inside something, and spikes that stand on the ground", () => {
    const kinds = stage.tiles.map((kind, at) => ({
      kind,
      x: at % stage.width,
      y: Math.floor(at / stage.width),
    }));
    expect(kinds.filter(({ kind }) => kind === "star")).toHaveLength(10);
    const spikes = kinds.filter(({ kind }) => kind === "spike");
    expect(spikes.map(({ x, y }) => [x, y])).toEqual([
      [18, 9],
      [19, 9],
    ]);
    for (const { x, y } of spikes) expect(solid(x, y + 1)).toBe(true);
  });

  it("has two enemies, each in an empty square with ground under it, numbered from the left", () => {
    expect(stage.enemies).toEqual([
      { x: 28, y: 9 },
      { x: 42, y: 9 },
    ]);
    for (const { x, y } of stage.enemies) {
      expect(kindAt(x, y)).toBe("empty");
      expect(solid(x, y + 1)).toBe(true);
    }
    expect(startStage(stage).enemies.map(({ id, facing }) => [id, facing])).toEqual([
      [0, "left"],
      [1, "right"],
    ]);
  });

  it("keeps each enemy to its own stretch of ground, away from where the run starts, for as long as nobody comes", () => {
    // The first between the blocks and the step up, the second between the pit and the stairs.
    const stretches = [
      { from: 26, to: 32 },
      { from: 41, to: 50 },
    ];
    const worlds = waited(60);
    expect(worlds).toHaveLength(60 * 120 + 1);
    for (const world of worlds) {
      expect(world.hearts).toBe(3);
      expect(world.enemies).toHaveLength(2);
      for (const enemy of world.enemies) {
        const stretch = stretches[enemy.id];
        expect(enemy.x - 0.4).toBeGreaterThanOrEqual(stretch?.from ?? Number.NaN);
        expect(enemy.x + 0.4).toBeLessThanOrEqual((stretch?.to ?? Number.NaN) + 0.06);
        expect(enemy.y).toBe(10);
      }
    }
    // And each walks all of it: to both of its ends.
    for (const [id, stretch] of stretches.entries()) {
      const places = worlds.map((world) => world.enemies[id]?.x ?? Number.NaN);
      expect(Math.min(...places) - 0.4).toBeLessThan(stretch.from + 0.1);
      expect(Math.max(...places) + 0.4).toBeGreaterThan(stretch.to - 0.1);
    }
  });

  it("can be finished by someone who runs right and jumps at what is in the way, without a fall or a hurt", () => {
    const world = played(stage, 30, true);
    expect(world.status).toBe("cleared");
    // In well under the half minute allowed: nothing sent them back.
    expect(world.steps).toBeLessThan(10 * 120);
    expect(world.safe.x).toBeGreaterThan(50);
    expect(world.hearts).toBe(3);
    // They take the stars that are on their way, and not the two that want a jump of their own.
    expect(world.taken).toHaveLength(8);
  });

  it("cannot be finished without jumping: the first pit takes every heart", () => {
    const world = played(stage, 30, false);
    expect(world.status).toBe("lost");
    expect(world.player.x).toBeLessThan(12);
    expect(world.safe).toEqual({ x: 9.5, y: 10 });
    // On the way they walked through the two stars before it.
    expect(world.taken).toHaveLength(2);
  });
});
