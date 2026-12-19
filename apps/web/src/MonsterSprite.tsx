/**
 * A monster's picture, drawn by `<Sprite>` once it is here.
 *
 * It is handed the request, not the id of the skin. Whoever loaded the monster
 * started fetching its picture in the same breath — the battle screen and the
 * monsters screen each do, in the function that loads them — and this only
 * waits for it (loaded.tsx).
 *
 * If the picture cannot be fetched the box stays empty and whatever is showing
 * it carries on: a missing picture is not worth stopping a fight for, or a
 * list.
 */

import type { CSSProperties } from "react";

import type { Result } from "@mba/core";
import type { RenderableSkin } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import type { ApiError } from "./api.js";
import { useSettled } from "./loaded.js";
import { Playing } from "./Playing.js";
import type { Stance } from "./stance.js";

/** A skin's drawing, on its way or already here: what `fetchSkin` returns. */
export type Picture = Promise<Result<RenderableSkin, ApiError>>;

// The <svg> has a viewBox and no size of its own, so it fills this box.
function box(size: string, mirrored: boolean): CSSProperties {
  return {
    width: size,
    height: size,
    border: "1px solid #888",
    lineHeight: 0,
    flex: "none",
    transform: mirrored ? "scaleX(-1)" : undefined,
  };
}

/** Whoever stands is held at the start of the breath. */
function held(stanceAt: (nowMs: number) => Stance): (nowMs: number) => Stance {
  return (nowMs) => {
    const stance = stanceAt(nowMs);
    return stance.kind === "standing" ? { kind: "standing", forMs: 0 } : stance;
  };
}

export function MonsterSprite({
  picture,
  size = "8rem",
  stanceAt,
  mirrored = false,
}: {
  picture: Picture;
  size?: string;
  /**
   * What the monster is doing at a time (see `<Playing stanceAt>`). Left out,
   * the picture is still: a list of monsters does not move.
   */
  stanceAt?: (nowMs: number) => Stance;
  /**
   * Turns the whole box over, left to right: the picture, and with it every
   * movement. A figure strikes towards its right (see `Rig`), so the one on
   * the right of a fight is shown this way.
   */
  mirrored?: boolean;
}) {
  const skin = useSettled(picture);
  const moving = stanceAt !== undefined;
  return (
    <div style={box(size, mirrored)}>
      {skin?.ok && !moving && <Sprite skin={skin.value} />}
      {skin?.ok && moving && <Playing skin={skin.value} stanceAt={stanceAt && held(stanceAt)} />}
    </div>
  );
}
