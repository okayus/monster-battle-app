/** What the tiles of a map look like, and what they are called: for walking on one, and for painting one. */

import type { CSSProperties } from "react";

import type { TileKind } from "@mba/core";

/** A Record, so a tile kind without a colour is a type error rather than a blank square. */
export const TILE_COLOURS: Record<TileKind, string> = {
  path: "#d9c79a",
  grass: "#7fbf6a",
  tree: "#2f6b3a",
  water: "#4a90d9",
};

export const TILE_NAMES: Record<TileKind, string> = {
  path: "みち",
  grass: "くさむら",
  tree: "き",
  water: "みず",
};

/** A player with no picture, and where one comes in on a map that is being painted: a plain dot. */
export const DOT: CSSProperties = {
  width: "60%",
  height: "60%",
  borderRadius: "50%",
  background: "#e8463c",
  border: "2px solid #ffffff",
  boxSizing: "border-box",
};

/** A way out, drawn on the tile it is on: a dark doorway. */
export const DOOR: CSSProperties = {
  width: "70%",
  height: "70%",
  background: "#3b2a1a",
  border: "2px solid #f2e3b3",
  boxSizing: "border-box",
};

/** The way out of the game: a flag on its pole, cut out of the square, as a goal is on a stage. */
export const FLAG: CSSProperties = {
  width: "70%",
  height: "70%",
  background: "#e8463c",
  clipPath: "polygon(15% 0%, 100% 25%, 30% 50%, 30% 100%, 15% 100%)",
};
