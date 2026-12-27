/**
 * Every skin there is to choose from, as a picture with its name under it.
 *
 * Pressing one chooses it, and what that means is the caller's. On the
 * dressing screen it is worn, as it is when it is picked from the "着るスキン"
 * list. In the work editor one of the cast is drawn in it.
 *
 * The pictures are the skins as they were drawn. A colour chosen for the look
 * is not tried on here, and a skin with several frames shows its first: there
 * is no clock per picture.
 *
 * The order is the caller's. This draws the skins as they come, and under each
 * one how much it is like the drawing, where the caller has one to compare.
 */

import type { CSSProperties } from "react";

import type { WearableSkin } from "@mba/core";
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

const chosenHanger: CSSProperties = {
  ...hanger,
  outline: "3px solid #3f7bd6",
  outlineOffset: "-3px",
};

// The <svg> has a viewBox and no size of its own, so it fills this box.
const picture: CSSProperties = { width: "4rem", height: "4rem", lineHeight: 0 };

const likenessNote: CSSProperties = { display: "block", textAlign: "center", lineHeight: 1.4 };

/** For a shelf nothing is compared with. */
const NOT_COMPARED: ReadonlyMap<string, number> = new Map();

export function SkinShelf({
  skins,
  drawings,
  chosenId,
  likeness = NOT_COMPARED,
  onChoose,
}: {
  /** In the order they are to be shown. */
  skins: readonly WearableSkin[];
  /** The render-ready form of every skin in `skins`, by id. */
  drawings: ReadonlyMap<string, RenderableSkin>;
  /** The one that is chosen now, which may be none of these. */
  chosenId: string | undefined;
  /** How much each skin is like the drawing, by id, from 0 to 1. Empty when nothing is drawn. */
  likeness?: ReadonlyMap<string, number>;
  onChoose: (skinId: string) => void;
}) {
  return (
    <ul style={shelf} data-shelf>
      {skins.map((skin) => {
        const drawing = drawings.get(skin.id);
        const chosen = skin.id === chosenId;
        const score = likeness.get(skin.id);
        return (
          <li key={skin.id}>
            <button
              type="button"
              style={chosen ? chosenHanger : hanger}
              aria-pressed={chosen}
              data-skin-id={skin.id}
              onClick={() => onChoose(skin.id)}
            >
              <span style={picture}>{drawing !== undefined && <Sprite skin={drawing} />}</span>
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
