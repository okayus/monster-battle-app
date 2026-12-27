/**
 * The pen editor's drawing in progress, kept in the browser while the page is
 * closed (docs/02-sprite-format.md §ペンエディタ).
 *
 * What is kept, and what is made of it when it is read back, is in
 * `model.ts` (`toDraft`, `fromDraft`). This is when: read once as the page
 * opens, and written whenever the editor changes.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { keep, readKept } from "../kept.js";
import { draftKey, fromDraft, newPen, toDraft } from "./model.js";
import type { PenState } from "./model.js";

/**
 * Why what is on the sheet would not be there after the page was closed: it
 * is too large to be kept, or the browser would not keep it.
 */
export type Unkept = "too_large" | "refused";

/** The editor as whoever draws left it, or a new one if nothing that can be opened was kept. */
export function startingPen(me: string): PenState {
  const text = readKept(draftKey(me));
  return (text === null ? null : fromDraft(text)) ?? newPen();
}

/**
 * Keeps the editor in the browser as it changes, and says why when it is not
 * kept.
 *
 * A drawing that is too large is not written, and what was kept before it
 * grew too large stays: that one can still be opened.
 */
export function useDraft(pen: PenState, me: string): Unkept | null {
  const draft = useMemo(() => toDraft(pen), [pen]);
  // The state the browser has: the one the page began with, then each one kept.
  const kept = useRef(pen);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    if (draft === null || kept.current === pen) return;
    const written = keep(draftKey(me), draft).ok;
    if (written) kept.current = pen;
    setRefused(!written);
  }, [draft, pen, me]);

  if (draft === null) return "too_large";
  return refused ? "refused" : null;
}
