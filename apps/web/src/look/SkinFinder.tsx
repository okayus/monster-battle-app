/**
 * Choosing a skin by its picture: the pictures, and a pad to draw on that puts
 * them in the order of how much they look like the drawing.
 *
 * What is drawn is kept here and nowhere above. It is not part of the look,
 * and the rest of the dressing screen — the preview, and six lists naming
 * every skin — has no reason to be worked out again each time the pen moves.
 *
 * Only the lines are state. Which skins they look like, and so the order of
 * the pictures, is worked out from them on every render; it cannot disagree
 * with what is on the pad (docs/01-architecture.md).
 */

import { useMemo, useState } from "react";
import type { CSSProperties } from "react";

import type { WearableSkin } from "@mba/core";
import type { RenderableSkin } from "@mba/sprite";

import { inOrderOf, penDown, penMoved } from "./model.js";
import type { Line } from "./model.js";
import { likenesses, shapesOf } from "./shapes.js";
import { SketchPad } from "./SketchPad.js";
import { SkinShelf } from "./SkinShelf.js";

const finder: CSSProperties = { display: "flex", gap: "1.5rem", flexWrap: "wrap" };

const padColumn: CSSProperties = { display: "grid", gap: "0.5rem", alignContent: "start" };

const shelfColumn: CSSProperties = { flex: "1 1 20rem" };

export function SkinFinder({
  skins,
  drawings,
  wornId,
  onWear,
}: {
  /** In the order of the list of names: the order when nothing is drawn. */
  skins: readonly WearableSkin[];
  /** The render-ready form of every skin in `skins`, by id. */
  drawings: ReadonlyMap<string, RenderableSkin>;
  /** The skin the look on screen wears. */
  wornId: string;
  onWear: (skinId: string) => void;
}) {
  const [lines, setLines] = useState<readonly Line[]>([]);

  // The outlines are worked out once: the drawings do not change while the
  // screen is open. Which of them the lines look like is worked out again each
  // time a line changes.
  const shapes = useMemo(() => shapesOf(drawings), [drawings]);
  const alike = useMemo(() => likenesses(shapes, lines), [shapes, lines]);
  const likeness = useMemo(() => new Map(alike.map((each) => [each.id, each.score])), [alike]);
  const pictures = inOrderOf(
    skins,
    alike.map((each) => each.id),
  );

  return (
    <div style={finder}>
      <div style={padColumn}>
        <SketchPad
          label="探す形を描く欄"
          lines={lines}
          // The lines are changed from what they are now, not from what they
          // were when this was drawn: several moves can arrive before the
          // next render.
          onPenDown={(at) => setLines((now) => penDown(now, at))}
          onPenMoved={(to) => setLines((now) => penMoved(now, to))}
        />
        <button type="button" disabled={lines.length === 0} onClick={() => setLines([])}>
          線を消す
        </button>
      </div>
      <div style={shelfColumn}>
        <SkinShelf
          skins={pictures}
          drawings={drawings}
          chosenId={wornId}
          likeness={likeness}
          onChoose={onWear}
        />
      </div>
    </div>
  );
}
