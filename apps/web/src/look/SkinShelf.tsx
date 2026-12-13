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

const wornHanger: CSSProperties = {
  ...hanger,
  outline: "3px solid #3f7bd6",
  outlineOffset: "-3px",
};

// The <svg> has a viewBox and no size of its own, so it fills this box.
const picture: CSSProperties = { width: "4rem", height: "4rem", lineHeight: 0 };

export function SkinShelf({
  skins,
  drawings,
  wornId,
  onWear,
}: {
  skins: readonly WearableSkin[];
  /** The render-ready form of every skin in `skins`, by id. */
  drawings: ReadonlyMap<string, RenderableSkin>;
  /** The skin the look on screen wears. */
  wornId: string;
  onWear: (skinId: string) => void;
}) {
  return (
    <ul style={shelf} data-shelf>
      {skins.map((skin) => {
        const drawing = drawings.get(skin.id);
        const worn = skin.id === wornId;
        return (
          <li key={skin.id}>
            <button
              type="button"
              style={worn ? wornHanger : hanger}
              aria-pressed={worn}
              data-skin-id={skin.id}
              onClick={() => onWear(skin.id)}
            >
              <span style={picture}>{drawing !== undefined && <Sprite skin={drawing} />}</span>
              {nameOf(skin)}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
