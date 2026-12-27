/**
 * Playing a work: which of its stages is being played, and what the run was
 * given on the ones before it, as pure functions.
 *
 * How a stage is played is `stage/model.ts`'s, which knows nothing of the
 * others. The two meet where one is cleared: what the run had been given by
 * then comes from there, and what of it goes along is `carriedFlags`'s to say,
 * in `@mba/core`. None of it is kept anywhere but in the screen. A work that
 * is left is begun again from its first stage.
 */

import { carriedFlags } from "@mba/core";
import type { TalkFlag } from "@mba/core";

export interface Place {
  /** Which stage, by its place in the work, from 0. */
  at: number;
  /** What the stage is begun with: what was given on the ones before it, and goes along. */
  entered: readonly TalkFlag[];
  /**
   * How many stages were begun before this one, counting each as often as it
   * was. No two runs in one work have the same number, so by it the screen
   * tells a stage that is begun anew from one that goes on, even where the
   * next stage is the same one again.
   */
  run: number;
}

/** A work about to be played: at its first stage, with nothing given. */
export const BEGINNING: Place = { at: 0, entered: [], run: 0 };

/** At the next stage, with what goes along of what the run had been given. */
export function wentOn({ at, run }: Place, flags: readonly TalkFlag[]): Place {
  return { at: at + 1, entered: carriedFlags(flags), run: run + 1 };
}

/** At the first stage again, with nothing. */
export function startedOver({ run }: Place): Place {
  return { ...BEGINNING, run: run + 1 };
}
