/**
 * What a figure that can walk is doing at one moment, and the pose that puts
 * it in.
 *
 * A screen says which of the two it is, from whatever it knows: the map from
 * the steps the player took (`map/model.ts`). This file turns the answer into
 * a pose, so that a screen never has to know what a rig's clips are called or
 * how long they are.
 */

import { phaseAt, poseAt } from "@mba/sprite";
import type { Pose, Rig } from "@mba/sprite";

export type Stance =
  /** Standing, and for how long. */
  | { kind: "standing"; forMs: number }
  /** Walking, and how far through a stride: 0 at its start, 1 at its end. */
  | { kind: "walking"; phase: number };

/** The pose of a figure drawn to `rig`, in that stance. */
export function poseIn(rig: Rig, stance: Stance): Pose {
  if (stance.kind === "walking") return poseAt(rig, "walk", stance.phase);
  // Standing goes by the clock. A figure breathes at its own pace, whatever
  // else is going on.
  return poseAt(rig, "idle", phaseAt(rig.clips.idle, stance.forMs));
}
