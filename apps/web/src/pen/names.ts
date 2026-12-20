/** What the pen editor's rigs, parts, tools, colours and movements are called on screen. */

import type { ClipId, RigId, RigSlot } from "@mba/sprite";

import type { Tool } from "./model.js";

/** A Record, so a rig added cannot go unnamed. */
export const RIG_NAMES: Record<RigId, string> = {
  humanoid: "ひとがた",
  creature: "いきもの",
};

/** A Record, so a part added to a rig cannot go unnamed. */
export const RIG_PART_NAMES: Record<RigSlot, string> = {
  "leg-l": "あし（左）",
  "leg-r": "あし（右）",
  body: "からだ",
  "arm-l": "うで（左）",
  "arm-r": "うで（右）",
  head: "あたま",
  face: "かお",
  top: "つの・みみ",
};

export const TOOL_NAMES: Record<Tool, string> = {
  pen: "ペン",
  fill: "ぬる",
  dots: "ドット",
  eraser: "けしゴム",
};

/** A Record, so a clip added to the rigs cannot go unnamed. */
export const CLIP_NAMES: Record<ClipId, string> = {
  idle: "とまる",
  walk: "あるく",
  attack: "こうげき",
  hurt: "やられ",
};

/** The colours of `PEN_PALETTE`, by id. */
const COLOUR_NAMES: Readonly<Record<string, string>> = {
  line: "せん",
  skin: "はだ",
  hair: "かみ",
  shirt: "ふく",
  pants: "ズボン",
  shoes: "くつ",
  white: "しろ",
  "color-1": "あか",
  "color-2": "きいろ",
  "color-3": "みどり",
  "color-4": "むらさき",
  "color-5": "ももいろ",
};

/** What a colour is called. One the editor did not come with goes by its id. */
export function colourName(id: string): string {
  return Object.hasOwn(COLOUR_NAMES, id) ? (COLOUR_NAMES[id] ?? id) : id;
}
