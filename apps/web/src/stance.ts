/**
 * What a figure is doing at one moment, and the pose that puts it in.
 *
 * A screen says which it is, from whatever it knows: the map from the steps
 * the player took (`map/model.ts`), a battle from the blows of the turn it was
 * last told about (`battle/model.ts`). This file turns the answer into a
 * pose, so that a screen never has to know what a rig's clips are called or
 * how long they are.
 */

import { phaseAt, poseAt } from "@mba/sprite";
import type { ClipId, Pose, Rig } from "@mba/sprite";

export type Stance =
  /** Standing, and for how long. */
  | { kind: "standing"; forMs: number }
  /** Walking, and how far through a stride: 0 at its start, 1 at its end. */
  | { kind: "walking"; phase: number }
  /** Striking a blow, and how far through it. */
  | { kind: "striking"; phase: number }
  /** Taking a blow, and how far through it. */
  | { kind: "flinching"; phase: number }
  /** Brought down, and not getting up. */
  | { kind: "down" };

/**
 * The clip for each thing a figure does once and is done with. A Record, so
 * a stance added above has to be given a clip here, or a case below.
 */
const CLIP_OF: Readonly<Record<Exclude<Stance["kind"], "standing" | "down">, ClipId>> = {
  walking: "attack",
  striking: "attack",
  flinching: "hurt",
};

/**
 * The pose of a figure drawn to `rig`, in that stance. None for one that is
 * down: it is drawn as it was drawn, and does not even breathe.
 */
export function poseIn(rig: Rig, stance: Stance): Pose | undefined {
  switch (stance.kind) {
    case "standing":
      // Standing goes by the clock. A figure breathes at its own pace, whatever
      // else is going on.
      return poseAt(rig, "idle", phaseAt(rig.clips.idle, stance.forMs));
    case "down":
      return undefined;
    default:
      return poseAt(rig, CLIP_OF[stance.kind], stance.phase);
  }
}
