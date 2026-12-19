/**
 * Every skin there is to wear, as a picture with its name under it.
 *
 * Pressing one wears it. That is the change the "着るスキン" list makes, and
 * it goes through the same function: this is a second way to say which skin,
 * not a second kind of choice.
 *
 * The pictures are the skins as they were drawn. A colour chosen for the look
 * is not tried on here, and a skin with several frames shows its first: there
 * is no clock per picture.
 *
 * The order is the caller's. This draws the skins as they come, and under each
 * one how much it is like the drawing, when there is a drawing.
 */

import type { CSSProperties } from "react";

import type { WearableSkin } from "@mba/core";
import { RIGS, poseAt } from "@mba/sprite";
import type { RenderableSkin } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

/** What a skin is called on screen: its name, and whether the player drew it. */
export function nameOf(skin: WearableSkin): string {
  return skin.mine ? `${skin.name}（自分で描いた）` : skin.name;
}

const shelf: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(8rem, 1fr))",
  gap: "0.5rem",
};

const hanger: CSSProperties = {
  display: "grid",
  justifyItems: "center",
  gap: "0.25rem",
  width: "100%",
  padding: "0.5rem",
  font: "inherit",
  lineHeight: 1.3,
  wordBreak: "break-all",
  background: "#ffffff",
  border: "1px solid #888",
  cursor: "pointer",
};

const wornHanger: CSSProperties = {
  ...hanger,
  outline: "3px solid #3f7bd6",
  outlineOffset: "-3px",
};

// The <svg> has a viewBox and no size of its own, so it fills this box.
const picture: CSSProperties = { width: "4rem", height: "4rem", lineHeight: 0 };

const likenessNote: CSSProperties = { display: "block", textAlign: "center", lineHeight: 1.4 };

export function SkinShelf({
  skins,
  drawings,
  wornId,
  likeness,
  onWear,
}: {
  /** In the order they are to be shown. */
  skins: readonly WearableSkin[];
  /** The render-ready form of every skin in `skins`, by id. */
  drawings: ReadonlyMap<string, RenderableSkin>;
  /** The skin the look on screen wears. */
  wornId: string;
  /** How much each skin is like the drawing, by id, from 0 to 1. Empty when nothing is drawn. */
  likeness: ReadonlyMap<string, number>;
  onWear: (skinId: string) => void;
}) {
  return (
    <ul style={shelf} data-shelf>
      {skins.map((skin) => {
        const drawing = drawings.get(skin.id);
        const worn = skin.id === wornId;
        const score = likeness.get(skin.id);
        return (
          <li key={skin.id}>
            <button
              type="button"
              style={worn ? wornHanger : hanger}
              aria-pressed={worn}
              data-skin-id={skin.id}
              onClick={() => onWear(skin.id)}
            >
              <span style={picture}>{drawing !== undefined && <Sprite skin={drawing} pose={drawing.formatVersion === 2 ? poseAt(RIGS[drawing.rig], "idle", 0) : undefined} />}</span>
              {nameOf(skin)}
            </button>
            {/* Outside the button: the number is not part of what the button is called. */}
            {score !== undefined && (
              <small style={likenessNote} data-likeness>
                近さ {score.toFixed(2)}
              </small>
            )}
          </li>
        );
      })}
    </ul>
  );
}
