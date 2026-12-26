/**
 * What the browser keeps for this page while it is closed (`localStorage`).
 *
 * A browser can refuse to keep anything: storage turned off, no room left.
 * Reading then gives nothing, and writing says that it was not written.
 * Neither throws. That something was not kept is a thing to show, so it is a
 * value, as a request that failed is (`api.ts`).
 */

import { err, ok } from "@mba/core";
import type { Result } from "@mba/core";

/** What is kept under a key, or null when there is nothing there, or no reading it. */
export function readKept(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps a text under a key, in place of what was there. */
export function keep(key: string, text: string): Result<null, "refused"> {
  try {
    window.localStorage.setItem(key, text);
    return ok(null);
  } catch {
    return err("refused");
  }
}
