import { describe, expect, it } from "vitest";

import { RIGS, poseAt, poseInAir } from "@mba/sprite";
import type { Pose } from "@mba/sprite";

import { poseIn } from "./stance.js";

const RIG = RIGS.humanoid;

/** A pose as something two of can be compared: every part and its six numbers. */
function parts(pose: Pose | undefined): [string, readonly number[]][] {
  return [...(pose ?? [])].sort(([a], [b]) => a.localeCompare(b));
}

describe("poseIn", () => {
  it("is as far through the walk as the stride has got", () => {
    const pose = poseIn(RIG, { kind: "walking", phase: 0.25 });
    expect(parts(pose)).toEqual(parts(poseAt(RIG, "walk", 0.25)));
    // And that is not how it stands.
    expect(parts(pose)).not.toEqual(parts(poseAt(RIG, "idle", 0.25)));
  });

  it("is as far into standing as the time it has stood, at the pace of the rig's own clip", () => {
    const half = RIG.clips.idle.durationMs / 2;
    const pose = poseIn(RIG, { kind: "standing", forMs: half });
    expect(parts(pose)).toEqual(parts(poseAt(RIG, "idle", 0.5)));
    expect(parts(pose)).not.toEqual(parts(poseAt(RIG, "walk", 0.5)));
  });

  it("goes on standing: after one pass of the clip comes the next", () => {
    const { durationMs } = RIG.clips.idle;
    const pose = poseIn(RIG, { kind: "standing", forMs: durationMs * 3 + durationMs / 4 });
    expect(parts(pose)).toEqual(parts(poseAt(RIG, "idle", 0.25)));
  });

  it("starts both from rest", () => {
    const rest = parts(poseAt(RIG, "idle", 0));
    expect(parts(poseIn(RIG, { kind: "standing", forMs: 0 }))).toEqual(rest);
    expect(parts(poseIn(RIG, { kind: "walking", phase: 0 }))).toEqual(rest);
  });

  it("is as far through a blow as the one striking it has got", () => {
    const pose = poseIn(RIG, { kind: "striking", phase: 0.45 });
    expect(parts(pose)).toEqual(parts(poseAt(RIG, "attack", 0.45)));
    expect(parts(pose)).not.toEqual(parts(poseAt(RIG, "hurt", 0.45)));
  });

  it("is as far through a blow as the one taking it has got", () => {
    const pose = poseIn(RIG, { kind: "flinching", phase: 0.15 });
    expect(parts(pose)).toEqual(parts(poseAt(RIG, "hurt", 0.15)));
    expect(parts(pose)).not.toEqual(parts(poseAt(RIG, "attack", 0.15)));
  });

  it("is held in the air as the rig says, as far through as the rise or the fall has got", () => {
    const pose = poseIn(RIG, { kind: "airborne", phase: 0.25 });
    expect(parts(pose)).toEqual(parts(poseInAir(RIG, 0.25)));
    expect(parts(pose)).not.toEqual(parts(poseInAir(RIG, 0.75)));
    // And that is none of the clips: at the same place in the walk, the arms are down.
    expect(parts(pose)).not.toEqual(parts(poseAt(RIG, "walk", 0.25)));
  });

  it("has no pose for a figure that is down, which is not the same as standing at rest", () => {
    expect(poseIn(RIG, { kind: "down" })).toBeUndefined();
    expect(poseIn(RIG, { kind: "standing", forMs: 0 })).toBeDefined();
  });
});
