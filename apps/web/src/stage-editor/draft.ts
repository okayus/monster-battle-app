/**
 * The stage in the making, as the browser keeps it while the page is closed.
 *
 * It is read as anything from outside is. What comes out of here is held to
 * what the rest of the editor counts on: that the stage in hand can always be
 * played, and that its script has the shape of one. The rules are the ones a
 * stage is kept by (`checkStage`), and all that may be missing is words.
 */

import { STAGE_TILE_KINDS, TALK_FLAGS, TALK_LIMITS, TALK_SPEAKERS, checkStage } from "@mba/core";
import type { Position, Stage, StageFriend, TalkAnswer, TalkLine } from "@mba/core";

import { idIn, isRecord, listIn, oneOf, recordIn } from "../draft.js";
import type { Drafted } from "../draft.js";
import { BRUSHES, made, newStage } from "./model.js";
import type { Making } from "./model.js";
import { LINE_KINDS, isBlank } from "./script.js";
import type { Lines } from "./script.js";

/**
 * The editor as text: the stage and the name typed so far, which stage is
 * being mended, the brush in hand and where the view is. How much of the
 * stage fits is not kept. It is measured, and the window may be another.
 */
function toDraft({ keeping, name, stage, brush, from }: Making): string {
  return JSON.stringify({ mending: keeping.id, name, stage, brush, from });
}

function fromDraft(text: string): Making | null {
  const kept = recordIn(text);
  if (kept === null) return null;
  const { mending, name, stage, brush, from } = kept;
  const drawn = stageIn(stage);
  if (drawn === null) return null;

  // Through what takes the same from the screen, which keeps only what can be had there.
  let state = made(newStage(), {
    kind: "opened",
    design: { ...drawn, name: "" },
    id: idIn(mending),
  });
  if (typeof name === "string") state = made(state, { kind: "named", name });
  const inHand = oneOf(BRUSHES, brush);
  if (inHand !== null) state = made(state, { kind: "brush_picked", brush: inHand });
  return typeof from === "number" ? made(state, { kind: "looked_at", from }) : state;
}

export const STAGE_DRAFT: Drafted<Making> = { of: "stage", anew: newStage, toDraft, fromDraft };

/** What stands in for words nobody has typed yet, while the rest is checked. */
const UNSAID = "-";

/** The lines with something said in every one of them. */
function filledIn(lines: Lines): Lines {
  const said = (text: string): string => (isBlank(text) ? UNSAID : text);
  return lines.map((line) => {
    switch (line.kind) {
      case "say":
        return { ...line, text: said(line.text) };
      case "ask": {
        const answers = line.answers.map(({ text, after }) => ({
          text: said(text),
          after: filledIn(after),
        }));
        return { ...line, text: said(line.text), answers };
      }
      case "give":
        return line;
      case "if":
        return { ...line, yes: filledIn(line.yes), no: filledIn(line.no) };
    }
  });
}

/** A stage that can be played, or null. */
function stageIn(value: unknown): Stage | null {
  if (!isRecord(value)) return null;
  const { width, height } = value;
  const tiles = listIn(value.tiles, (kind) => oneOf(STAGE_TILE_KINDS, kind));
  const [start, goal] = [positionIn(value.start), positionIn(value.goal)];
  const enemies = listIn(value.enemies, positionIn);
  const friend = value.friend === undefined ? undefined : friendIn(value.friend);
  if (typeof width !== "number" || typeof height !== "number") return null;
  if (tiles === null || start === null || goal === null || enemies === null) return null;
  if (friend === null) return null;

  const stage: Stage = { width, height, tiles, start, goal, enemies, friend };
  const complete = friend && { at: friend.at, script: filledIn(friend.script) };
  return checkStage({ ...stage, name: UNSAID, friend: complete }).ok ? stage : null;
}

function positionIn(value: unknown): Position | null {
  if (!isRecord(value)) return null;
  const { x, y } = value;
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
}

function friendIn(value: unknown): StageFriend | null {
  if (!isRecord(value)) return null;
  const [at, script] = [positionIn(value.at), linesIn(value.script, 0)];
  return at === null || script === null ? null : { at, script };
}

/**
 * The lines of a script. No deeper than one may go: what is under that is not
 * looked at, however far down it goes.
 */
function linesIn(value: unknown, depth: number): Lines | null {
  if (depth > TALK_LIMITS.maxDepth) return null;
  return listIn(value, (line) => lineIn(line, depth));
}

function lineIn(value: unknown, depth: number): TalkLine | null {
  if (!isRecord(value)) return null;
  const { text } = value;
  const kind = oneOf(LINE_KINDS, value.kind);
  const [who, flag] = [oneOf(TALK_SPEAKERS, value.who), oneOf(TALK_FLAGS, value.flag)];
  switch (kind) {
    case null:
      return null;
    case "say":
      return who === null || typeof text !== "string" ? null : { kind, who, text };
    case "ask": {
      const answers = listIn(value.answers, (answer) => answerIn(answer, depth));
      if (who === null || typeof text !== "string" || answers === null) return null;
      return { kind, who, text, answers };
    }
    case "give":
      return flag === null ? null : { kind, flag };
    case "if": {
      const [yes, no] = [linesIn(value.yes, depth + 1), linesIn(value.no, depth + 1)];
      return flag === null || yes === null || no === null ? null : { kind, flag, yes, no };
    }
  }
}

function answerIn(value: unknown, depth: number): TalkAnswer | null {
  if (!isRecord(value)) return null;
  const { text } = value;
  const after = linesIn(value.after, depth + 1);
  return typeof text !== "string" || after === null ? null : { text, after };
}
