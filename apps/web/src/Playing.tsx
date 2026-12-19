/**
 * A skin or a look, moving.
 *
 * A skin drawn in dots moves if it has more than one frame anywhere. A skin
 * drawn in lines always moves: its rig gives it a way to stand and a way to
 * walk, and it breathes even when it stands.
 *
 * The clock lives in here, so that whatever is around the sprite does not
 * re-render every time a frame goes by.
 */

import { RIGS } from "@mba/sprite";
import type { PaletteEntry, RenderableSkin } from "@mba/sprite";
import { Sprite, useElapsedMs, useFrameTime } from "@mba/sprite-react";

import { poseIn } from "./stance.js";
import type { Stance } from "./stance.js";

/** What a figure does when nobody says otherwise: it stands. */
function standing(nowMs: number): Stance {
  return { kind: "standing", forMs: nowMs };
}

export function Playing({
  skin,
  colours,
  stanceAt = standing,
}: {
  skin: RenderableSkin;
  /** Colours worn in place of the drawn ones (see `<Sprite colours>`). */
  colours?: readonly PaletteEntry[];
  /**
   * What the figure is doing at a time on the clock the frames are drawn by,
   * which is the one `performance.now()` reads. Asked once for every frame.
   * Only a skin drawn in lines can take a stance; a dot skin plays its frames.
   */
  stanceAt?: (nowMs: number) => Stance;
}) {
  const animated = skin.formatVersion === 1 && skin.parts.some((part) => part.frames.length > 1);
  // A still image has no use for a clock, so it is not given one.
  const elapsedMs = useElapsedMs(animated);
  const nowMs = useFrameTime(skin.formatVersion === 2);

  if (skin.formatVersion === 2) {
    const pose = poseIn(RIGS[skin.rig], stanceAt(nowMs));
    return <Sprite skin={skin} colours={colours} pose={pose} className={`t${Math.floor(nowMs)}`} />;
  }
  return <Sprite skin={skin} colours={colours} elapsedMs={animated ? elapsedMs : undefined} />;
}
