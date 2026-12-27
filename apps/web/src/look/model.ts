/**
 * Choosing a look: every change to the recipe, as a pure function.
 *
 * The screen holds an `Appearance` and calls these; nothing here fetches or
 * draws. The same split as the editor's `model.ts`, for the same reason — what
 * a choice does to the recipe can be tested without a browser.
 *
 * None of this is a defence. The server checks every recipe it is sent
 * (`parseAppearance`, then that what it names exists); these functions only
 * keep the screen from sending something it could have known would be refused.
 */

import type { WearableSkin } from "@mba/core";
import { PART_SLOTS, coloursOf, partsFit, skinsNamedBy } from "@mba/sprite";
import type { Appearance, PaletteEntry, PartSlot, RenderableSkin } from "@mba/sprite";

/** What a skin is called that somebody chose, and that is not on the list any more. */
export const UNLISTED = "いまは一覧に無い絵";

/**
 * What there is to choose from: the skins on the list, and after them those
 * the look has and the list has not. A skin that was put away goes on being
 * worn, and what is worn has to be among what can be chosen.
 */
export function choices(skins: readonly WearableSkin[], appearance: Appearance): WearableSkin[] {
  const listed = new Set(skins.map((skin) => skin.id));
  const others = skinsNamedBy(appearance).filter((id) => !listed.has(id));
  return [...skins, ...others.map((id) => ({ id, name: UNLISTED, mine: false, maker: null }))];
}

/**
 * Wears a different skin. Parts taken from other skins stay as they are, and
 * so do the colours: "hair, in red" is about hair, not about one skin.
 */
export function wear(appearance: Appearance, skinId: string): Appearance {
  const parts: Appearance["parts"] = {};
  for (const slot of PART_SLOTS) {
    const from = appearance.parts[slot];
    // A slot that was taken from the skin now being worn is no longer a swap.
    if (from !== undefined && from !== skinId) parts[slot] = from;
  }
  return { ...appearance, skinId, parts };
}

/** Takes one slot from another skin — or, with null, from the worn skin again. */
export function takePart(
  appearance: Appearance,
  slot: PartSlot,
  skinId: string | null,
): Appearance {
  const parts: Appearance["parts"] = {};
  for (const each of PART_SLOTS) {
    const from = each === slot ? (skinId ?? undefined) : appearance.parts[each];
    if (from !== undefined && from !== appearance.skinId) parts[each] = from;
  }
  return { ...appearance, parts };
}

/**
 * The skins a part can be taken from: every other skin whose parts go onto
 * the one that is worn. For a skin that is worn whole — one drawn in lines —
 * there are none.
 */
export function swappable<T extends { id: string }>(
  skins: readonly T[],
  wornId: string,
  drawings: ReadonlyMap<string, RenderableSkin>,
): T[] {
  const worn = drawings.get(wornId);
  if (worn === undefined) return [];
  return skins.filter((skin) => {
    const drawing = drawings.get(skin.id);
    return skin.id !== wornId && drawing !== undefined && partsFit(worn, drawing);
  });
}

/**
 * The recipe without the parts that do not go onto the worn skin.
 *
 * A part chosen for one skin stays in the recipe on screen while other skins
 * are tried on, the way a colour does (`trimmed`). The server refuses a part
 * that does not fit, so those are left out on the way out.
 */
export function fitting(
  appearance: Appearance,
  drawings: ReadonlyMap<string, RenderableSkin>,
): Appearance {
  const worn = drawings.get(appearance.skinId);
  if (worn === undefined) return appearance;
  const parts: Appearance["parts"] = {};
  for (const slot of PART_SLOTS) {
    const from = appearance.parts[slot];
    if (from === undefined) continue;
    const drawing = drawings.get(from);
    // A skin there is no drawing of here is left in, for the server to refuse.
    if (drawing === undefined || partsFit(worn, drawing)) parts[slot] = from;
  }
  return { ...appearance, parts };
}

/** The colour worn for an id, if one was chosen. */
export function colourWorn(colours: readonly PaletteEntry[], id: string): string | undefined {
  return colours.find((entry) => entry.id === id)?.hex;
}

/** The list with one colour set: replaced where the id is already there, added where not. */
export function withColour(
  colours: readonly PaletteEntry[],
  id: string,
  hex: string,
): PaletteEntry[] {
  if (colours.some((entry) => entry.id === id)) {
    return colours.map((entry) => (entry.id === id ? { id, hex } : entry));
  }
  return [...colours, { id, hex }];
}

/** Wears a colour in place of the drawn one, wherever that id is painted. */
export function dye(appearance: Appearance, id: string, hex: string): Appearance {
  return { ...appearance, colours: withColour(appearance.colours, id, hex) };
}

/** Back to the colours as they were drawn. */
export function undye(appearance: Appearance): Appearance {
  return { ...appearance, colours: [] };
}

/**
 * The recipe as it is sent: without the colours this look is not painted with.
 *
 * A colour chosen for one skin stays in the recipe on screen while other skins
 * are tried on, so that going back finds it still there. The server refuses a
 * colour the look does not have, so those are left out on the way out.
 */
export function trimmed(appearance: Appearance, look: RenderableSkin): Appearance {
  const painted = new Set(coloursOf(look).map((entry) => entry.id));
  return { ...appearance, colours: appearance.colours.filter((entry) => painted.has(entry.id)) };
}

// ---------------------------------------------------------------------------
// Finding a skin by drawing it
// ---------------------------------------------------------------------------

/**
 * Where the pen is on the pad. The unit is the pad's own and does not matter:
 * only the shape the points make is ever read.
 */
export type Point = readonly [x: number, y: number];

/** One line: where the pen went from being put down to being lifted. */
export type Line = readonly Point[];

/** The pen is put down: a new line begins there. */
export function penDown(lines: readonly Line[], at: Point): readonly Line[] {
  return [...lines, [at]];
}

/**
 * The pen moves while it is down: the line being drawn — the last one — goes
 * on to there.
 *
 * Staying on the same point adds nothing, and hands back the very lines it
 * was given, so the screen has nothing to work out again.
 */
export function penMoved(lines: readonly Line[], to: Point): readonly Line[] {
  const drawing = lines.at(-1);
  if (drawing === undefined) return lines;
  const last = drawing.at(-1);
  if (last !== undefined && last[0] === to[0] && last[1] === to[1]) return lines;
  return [...lines.slice(0, -1), [...drawing, to]];
}

/**
 * The list, with the skins named in `nearestFirst` in front, in that order.
 *
 * A skin that is not named comes after them, where the list had it. With
 * nothing named this is the list as it was: no drawing, no reordering.
 *
 * The order is not kept anywhere. It is worked out from the lines each time
 * they change, so it cannot disagree with them.
 */
export function inOrderOf<T extends { id: string }>(
  skins: readonly T[],
  nearestFirst: readonly string[],
): T[] {
  const places = new Map(nearestFirst.map((id, place) => [id, place] as const));
  const placeOf = (skin: T) => places.get(skin.id) ?? nearestFirst.length;
  // The sort is stable: skins that share a place keep the list's order.
  return [...skins].sort((a, b) => placeOf(a) - placeOf(b));
}
