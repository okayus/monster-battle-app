/**
 * Which skins a drawing looks like.
 *
 * The one file that knows sketch-svg-match. That library turns a picture into
 * a short vector describing its outline — 32×32 pixels, edges only, with
 * colour, size and position thrown away — and compares vectors. Every skin on
 * the dressing screen gets one here, and so does whatever is drawn on the pad.
 *
 * All of it happens in the browser. The lines are never sent anywhere, so
 * there is no new input for the server to distrust, and the API does not know
 * this exists (docs/05-roadmap.md, Step 14).
 *
 * The index is built when the screen opens and kept nowhere. Building it takes
 * about a tenth of a millisecond per skin; a stored one would be a second copy
 * that goes stale, silently, when the library changes how it describes a shape.
 */

import { createIndex, match } from "sketch-svg-match";
import type { SketchIndex } from "sketch-svg-match";

import { RIGS, SKIN_SPEC, pathD } from "@mba/sprite";
import type { DotRect, Rect, RenderableSkin, RenderableStroke } from "@mba/sprite";

import type { Line } from "./model.js";

/** The outlines of a set of skins, ready to be compared with a drawing. */
export type Shapes = SketchIndex;

/** How much one skin's outline is like a drawing: 1 is the same shape. */
export interface Likeness {
  id: string;
  score: number;
}

function rectMarkup([x, y, w, h]: Rect | DotRect): string {
  return `<rect x="${Number(x)}" y="${Number(y)}" width="${Number(w)}" height="${Number(h)}"/>`;
}

/**
 * One stroke as a `<path>`: a line stroked at its width, a fill filled, a
 * brush as its outline, filled. The `d` is `pathD`'s, the same text
 * `<Sprite>` puts on the page, which is made of numerals, spaces and command
 * letters whatever the points held. Dots are rectangles already, and are
 * written as a dot skin's are.
 */
function strokeMarkup(stroke: RenderableStroke): string {
  if (stroke.kind === "dots") return stroke.rects.map(rectMarkup).join("");
  if (stroke.kind === "brush") return `<path d="${pathD(stroke.outline, true, "straight")}"/>`;
  const d = pathD(stroke.points, stroke.kind === "fill");
  if (stroke.kind === "fill") return `<path d="${d}"/>`;
  return `<path d="${d}" fill="none" stroke="#000" stroke-width="${Number(stroke.width)}"/>`;
}

/**
 * A skin's outline as the markup the library reads, all in the same paint:
 * one `<rect>` for every rectangle of every part of a dot skin, and for a
 * skin drawn to a rig one `<path>` for every line, fill and brush and one
 * `<rect>` for every rectangle of its dots. A dot skin with several frames
 * is known by its first.
 *
 * This is the only place in the app that writes SVG as a string, and the
 * string never reaches the page. It goes to the library's own parser, which
 * turns it into a bitmap; the library reads SVG text or strokes and nothing
 * else, so the cells cannot be handed over as they are. What is on the page
 * is still drawn by `<Sprite>`, from the same numbers, as JSX
 * (docs/02-sprite-format.md).
 *
 * Only numbers go in, and each goes through `Number()` on the way, here or in
 * `pathD`. Whatever the response held comes out as a numeral, and a numeral
 * cannot close an attribute or open a tag.
 */
export function outlineMarkup(skin: RenderableSkin): string {
  if (skin.formatVersion === 2) {
    const size = Number(RIGS[skin.rig].canvasSize);
    const strokes = skin.parts.flatMap((part) => part.strokes);
    return `<svg viewBox="0 0 ${size} ${size}">${strokes.map(strokeMarkup).join("")}</svg>`;
  }
  const size = SKIN_SPEC.canvasSize;
  const rects = skin.parts.flatMap((part) => part.frames[0]?.rects ?? []);
  return `<svg viewBox="0 0 ${size} ${size}">${rects.map(rectMarkup).join("")}</svg>`;
}

/** Describes the outline of each of these skins. */
export function shapesOf(drawings: ReadonlyMap<string, RenderableSkin>): Shapes {
  return createIndex([...drawings].map(([id, skin]) => ({ id, svg: outlineMarkup(skin) })));
}

/**
 * How much each skin is like what was drawn, the most alike first. Empty when
 * nothing is drawn.
 */
export function likenesses(shapes: Shapes, lines: readonly Line[]): Likeness[] {
  // Left alone, the library hands back its best sixty. Every skin gets a place.
  const found = match(shapes, lines, { limit: shapes.ids.length });
  return [...found].sort((a, b) => shapes.ids.indexOf(a.id) - shapes.ids.indexOf(b.id));
}
