/** What the speakers of a script are called on screen, and what it can give. */

import type { TalkFlag, TalkSpeaker } from "@mba/core";

/** A Record, so a speaker added cannot go unnamed. */
export const SPEAKER_NAMES: Record<TalkSpeaker, string> = {
  friend: "ともだち",
  me: "じぶん",
};

/** A Record, so a flag added cannot go unnamed. */
export const FLAG_NAMES: Record<TalkFlag, string> = {
  key: "かぎ",
  "flag-1": "しるし 1",
  "flag-2": "しるし 2",
};
