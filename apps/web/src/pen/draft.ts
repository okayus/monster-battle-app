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
import { fromDraft, isBlank, newPen, toDraft } from "./model.js";
import type { PenState } from "./model.js";

/**
 * Where the browser keeps it. There is one for a browser: the API has one
 * user so far, so there is nobody to keep another one for.
 */
const KEY = "mba:pen-draft";

/**
 * Why what is on the sheet would not be there after the page was closed: it
 * is too large to be kept, or the browser would not keep it.
 */
export type Unkept = "too_large" | "refused";

/** The editor as it was left, or a new one if nothing that can be opened was kept. */
export function startingPen(): PenState {
  const text = readKept(KEY);
  return (text === null ? null : fromDraft(text)) ?? newPen();
}

/**
 * Keeps the editor in the browser as it changes, and says why when it is not
 * kept.
 *
 * A drawing that is too large is not written, and what was kept before it
 * grew too large stays: that one can still be opened.
 */
export function useDraft(pen: PenState): Unkept | null {
  const draft = useMemo(() => toDraft(pen), [pen]);
  // The state the browser has: the one the page began with, then each one kept.
  const kept = useRef(pen);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    if (draft === null || kept.current === pen || isBlank(pen)) return;
    const written = keep(KEY, draft).ok;
    if (written) kept.current = pen;
    setRefused(false);
  }, [draft, pen]);

  if (draft === null) return "too_large";
  return refused ? "refused" : null;
}
