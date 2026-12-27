/**
 * A script being written: where its lines are, and every way they change, as
 * pure functions.
 *
 * A script is lines, some with lines of their own under them (`TalkLine` in
 * `@mba/core`). Whatever is done to one here, it keeps to the limits a script
 * has: how many lines, how deep, how many answers, how long a text. The one
 * thing that can be missing is words. A line that was just added says nothing
 * until somebody types it, and a stage is not kept with one of those. None of
 * this is a defence: the server checks the script it is sent.
 */

import { TALK_LIMITS } from "@mba/core";
import type { TalkAnswer, TalkFlag, TalkLine, TalkSpeaker } from "@mba/core";

/** The lines of a script, or of the part of one that goes on from an answer or from one side of a choice. */
export type Lines = readonly TalkLine[];

export type LineKind = TalkLine["kind"];

/** The kinds a line can be, in the order they are offered. */
export const LINE_KINDS: readonly LineKind[] = ["say", "ask", "give", "if"];

/** What a friend says who was just put on a stage: enough for the stage to be kept as it is. */
export const GREETING: Lines = [{ kind: "say", who: "friend", text: "こんにちは" }];

// ---------------------------------------------------------------------------
// Where things are
// ---------------------------------------------------------------------------

/**
 * Where a list of lines is, from the script inwards: the number of the line
 * to go into, and which of the lists under it to go on to. A question has a
 * list for each of its answers, by the answer's number, and a choice has one
 * for each side. The script itself is at [].
 */
export type ListPlace = readonly { line: number; under: number | "yes" | "no" }[];

/** Where a line is: the list it is in, and its number there. */
export interface LinePlace {
  list: ListPlace;
  line: number;
}

/** A list with one item changed: the very list, where there is no such item or nothing about it changes. */
function withItem<T>(list: readonly T[], at: number, change: (item: T) => T): readonly T[] {
  const was = list[at];
  if (was === undefined) return list;
  const is = change(was);
  return is === was ? list : list.map((item, i) => (i === at ? is : item));
}

/** A list with one item less, or the very list where there is no such item. */
function without<T>(list: readonly T[], at: number): readonly T[] {
  return list[at] === undefined ? list : list.filter((_, i) => i !== at);
}

/** A question with its answers changed. Any other line has none. */
function answersChanged(
  line: TalkLine,
  change: (answers: readonly TalkAnswer[]) => readonly TalkAnswer[],
): TalkLine {
  if (line.kind !== "ask") return line;
  const answers = change(line.answers);
  return answers === line.answers ? line : { ...line, answers };
}

/**
 * The script with one of its lists changed. Everything that is not on the way
 * to that list is the very object it was, and so is the script when nothing
 * changes.
 */
function listChanged(script: Lines, place: ListPlace, change: (lines: Lines) => Lines): Lines {
  const [step, ...rest] = place;
  if (step === undefined) return change(script);
  const { under } = step;
  return withItem(script, step.line, (line) => {
    if (typeof under === "number") {
      return answersChanged(line, (answers) =>
        withItem(answers, under, (answer) => {
          const after = listChanged(answer.after, rest, change);
          return after === answer.after ? answer : { ...answer, after };
        }),
      );
    }
    if (line.kind !== "if") return line;
    const side = listChanged(line[under], rest, change);
    if (side === line[under]) return line;
    return under === "yes" ? { ...line, yes: side } : { ...line, no: side };
  });
}

function lineChanged(script: Lines, at: LinePlace, change: (line: TalkLine) => TalkLine): Lines {
  return listChanged(script, at.list, (lines) => withItem(lines, at.line, change));
}

// ---------------------------------------------------------------------------
// What there is, and what there is room for
// ---------------------------------------------------------------------------

/** How many lines there are, as the limit counts them: with those under them, and each answer as one more. */
export function linesIn(lines: Lines): number {
  let count = 0;
  for (const line of lines) {
    count++;
    if (line.kind === "ask") {
      for (const answer of line.answers) count += 1 + linesIn(answer.after);
    }
    if (line.kind === "if") count += linesIn(line.yes) + linesIn(line.no);
  }
  return count;
}

/** Whether there are lines under a line: whoever takes it away takes those with it. */
export function hasLinesUnder(line: TalkLine): boolean {
  if (line.kind === "ask") return line.answers.some((answer) => answer.after.length > 0);
  return line.kind === "if" && line.yes.length + line.no.length > 0;
}

/** Whether a text is still to be typed. Spaces alone say nothing either. */
export function isBlank(text: string): boolean {
  return text.trim() === "";
}

/** A line as it is when it is added. What is to be said is left to be typed. */
function begun(kind: LineKind): TalkLine {
  switch (kind) {
    case "say":
      return { kind, who: "friend", text: "" };
    case "ask":
      return {
        kind,
        who: "friend",
        text: "",
        answers: [
          { text: "はい", after: [] },
          { text: "いいえ", after: [] },
        ],
      };
    case "give":
      return { kind, flag: "key" };
    case "if":
      return { kind, flag: "key", yes: [], no: [] };
  }
}

/**
 * Whether a line of a kind can be added to a list. There has to be room for
 * it in the script, with the answers a question begins with. And a question
 * or a choice can only be so many others deep.
 */
export function canAdd(script: Lines, to: ListPlace, kind: LineKind): boolean {
  const opensLists = kind === "ask" || kind === "if";
  if (opensLists && to.length >= TALK_LIMITS.maxDepth) return false;
  return linesIn(script) + linesIn([begun(kind)]) <= TALK_LIMITS.maxLines;
}

/** Whether a question with these answers can have one more. */
export function canAddAnswer(script: Lines, answers: readonly TalkAnswer[]): boolean {
  return answers.length < TALK_LIMITS.maxAnswers && linesIn(script) < TALK_LIMITS.maxLines;
}

/** Whether a question with these answers can do with one less. */
export function canRemoveAnswer(answers: readonly TalkAnswer[]): boolean {
  return answers.length > TALK_LIMITS.minAnswers;
}

// ---------------------------------------------------------------------------
// How a script changes
// ---------------------------------------------------------------------------

export type ScriptEdit =
  /** A line was added, at the end of a list. */
  | { kind: "line_added"; to: ListPlace; what: LineKind }
  /** A line was taken away, with whatever is under it. */
  | { kind: "line_removed"; at: LinePlace }
  /** A line changed places with the one before it in its list, or with the one after it. */
  | { kind: "line_moved"; at: LinePlace; by: -1 | 1 }
  /** What a line or a question says was typed. */
  | { kind: "text_typed"; at: LinePlace; text: string }
  | { kind: "speaker_picked"; at: LinePlace; who: TalkSpeaker }
  | { kind: "flag_picked"; at: LinePlace; flag: TalkFlag }
  | { kind: "answer_added"; at: LinePlace }
  | { kind: "answer_removed"; at: LinePlace; answer: number }
  | { kind: "answer_typed"; at: LinePlace; answer: number; text: string };

/** Something that is said, in other words: no more of them than fit, and the very thing when they are the same. */
function reworded<T extends { text: string }>(was: T, typed: string, longest: number): T {
  const text = typed.slice(0, longest);
  return text === was.text ? was : { ...was, text };
}

/**
 * The script after an edit. It is the very script when nothing changes: when
 * there is no room for more, when what was picked is what it was, or when
 * there is nothing at the place that was said.
 */
export function edited(script: Lines, edit: ScriptEdit): Lines {
  switch (edit.kind) {
    case "line_added": {
      if (!canAdd(script, edit.to, edit.what)) return script;
      return listChanged(script, edit.to, (lines) => [...lines, begun(edit.what)]);
    }
    case "line_removed":
      return listChanged(script, edit.at.list, (lines) => without(lines, edit.at.line));
    case "line_moved": {
      const [from, to] = [edit.at.line, edit.at.line + edit.by];
      return listChanged(script, edit.at.list, (lines) => {
        const [moved, other] = [lines[from], lines[to]];
        if (moved === undefined || other === undefined) return lines;
        return lines.map((line, i) => (i === from ? other : i === to ? moved : line));
      });
    }
    case "text_typed":
      return lineChanged(script, edit.at, (line) =>
        line.kind === "say" || line.kind === "ask"
          ? reworded(line, edit.text, TALK_LIMITS.maxTextLength)
          : line,
      );
    case "speaker_picked":
      return lineChanged(script, edit.at, (line) =>
        (line.kind === "say" || line.kind === "ask") && line.who !== edit.who
          ? { ...line, who: edit.who }
          : line,
      );
    case "flag_picked":
      return lineChanged(script, edit.at, (line) =>
        (line.kind === "give" || line.kind === "if") && line.flag !== edit.flag
          ? { ...line, flag: edit.flag }
          : line,
      );
    case "answer_added":
      return lineChanged(script, edit.at, (line) =>
        answersChanged(line, (answers) =>
          canAddAnswer(script, answers) ? [...answers, { text: "", after: [] }] : answers,
        ),
      );
    case "answer_removed":
      return lineChanged(script, edit.at, (line) =>
        answersChanged(line, (answers) =>
          canRemoveAnswer(answers) ? without(answers, edit.answer) : answers,
        ),
      );
    case "answer_typed":
      return lineChanged(script, edit.at, (line) =>
        answersChanged(line, (answers) =>
          withItem(answers, edit.answer, (answer) =>
            reworded(answer, edit.text, TALK_LIMITS.maxAnswerLength),
          ),
        ),
      );
  }
}
