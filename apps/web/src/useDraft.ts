/**
 * What is in hand in an editor, kept in the browser while the page is closed:
 * read once as the page opens, and written whenever it changes. What is kept
 * is in `draft.ts`.
 */

import { useEffect, useMemo, useRef, useState } from "react";

import { draftKey } from "./draft.js";
import type { Drafted } from "./draft.js";
import { keep, readKept } from "./kept.js";

/**
 * Why what is in hand would not be there after the page was closed: it is too
 * large to be kept, or the browser would not keep it.
 */
export type Unkept = "too_large" | "refused";

/** An editor as whoever uses it left it, or a new one if nothing that can be opened was kept. */
export function asLeft<S>({ of, anew, fromDraft }: Drafted<S>, me: string): S {
  const text = readKept(draftKey(of, me));
  return (text === null ? null : fromDraft(text)) ?? anew();
}

/**
 * Keeps what is in hand in the browser as it changes, and says why when it is
 * not kept.
 *
 * What is too large is not written, and what was kept before it grew too
 * large stays: that can still be opened.
 */
export function useDraft<S>({ of, toDraft }: Drafted<S>, state: S, me: string): Unkept | null {
  const draft = useMemo(() => toDraft(state), [toDraft, state]);
  // The text the browser has: of what the page began with, then each one kept.
  // A page that was only opened writes nothing over what another tab kept.
  const kept = useRef(draft);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    if (draft === null) return;
    const written = kept.current === draft || keep(draftKey(of, me), draft).ok;
    if (written) kept.current = draft;
    setRefused(!written);
  }, [draft, of, me]);

  if (draft === null) return "too_large";
  return refused ? "refused" : null;
}
