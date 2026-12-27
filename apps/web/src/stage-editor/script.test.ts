import { describe, expect, it } from "vitest";

import { TALK_FLAGS, TALK_LIMITS, TALK_SPEAKERS, checkStage } from "@mba/core";
import type { TalkAnswer, TalkFlag, TalkLine, TalkSpeaker } from "@mba/core";

import { newStage, toDesign } from "./model.js";
import {
  GREETING,
  LINE_KINDS,
  canAdd,
  canAddAnswer,
  canRemoveAnswer,
  edited,
  hasLinesUnder,
  isBlank,
  linesIn,
} from "./script.js";
import type { LineKind, LinePlace, Lines, ListPlace, ScriptEdit } from "./script.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Frozen all the way down: a function that wrote to what it was handed would throw. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) frozen(inner);
  }
  return value;
}

function say(text: string, who: TalkSpeaker = "friend"): TalkLine {
  return { kind: "say", who, text };
}

function ask(text: string, ...answers: TalkAnswer[]): TalkLine {
  return { kind: "ask", who: "friend", text, answers };
}

function answer(text: string, ...after: TalkLine[]): TalkAnswer {
  return { text, after };
}

function give(flag: TalkFlag): TalkLine {
  return { kind: "give", flag };
}

function choice(flag: TalkFlag, yes: TalkLine[], no: TalkLine[]): TalkLine {
  return { kind: "if", flag, yes, no };
}

/** A script with a line of each kind, and one three lists in. */
const SCRIPT: Lines = frozen([
  say("やあ"),
  ask("なに？", answer("はい", say("どうぞ"), give("key")), answer("いいえ")),
  choice(
    "key",
    [say("あるね")],
    [ask("ほしい？", answer("うん", say("あとでね")), answer("ううん"))],
  ),
]);

/** Where a line is, by its number and the list it is in. The script's own list, when none is said. */
function at(line: number, ...list: ListPlace): LinePlace {
  return { list, line };
}

/** Where the lists of `SCRIPT` are that have lines in them. */
const AFTER_YES: ListPlace = [{ line: 1, under: 0 }];
const AFTER_NO: ListPlace = [{ line: 1, under: 1 }];
const WITH_KEY: ListPlace = [{ line: 2, under: "yes" }];
const WITHOUT_KEY: ListPlace = [{ line: 2, under: "no" }];
const DEEPEST: ListPlace = [...WITHOUT_KEY, { line: 0, under: 0 }];

/** The script after these, in order. */
function after(script: Lines, ...edits: ScriptEdit[]): Lines {
  return edits.reduce((now, edit) => frozen(edited(now, edit)), script);
}

/** Every list there is in a script, by where it is. */
function listsIn(lines: Lines, place: ListPlace = []): { place: ListPlace; lines: Lines }[] {
  return [
    { place, lines },
    ...lines.flatMap((line, i) => {
      if (line.kind === "ask") {
        return line.answers.flatMap((each, n) =>
          listsIn(each.after, [...place, { line: i, under: n }]),
        );
      }
      if (line.kind !== "if") return [];
      return [
        ...listsIn(line.yes, [...place, { line: i, under: "yes" }]),
        ...listsIn(line.no, [...place, { line: i, under: "no" }]),
      ];
    }),
  ];
}

/** The script with something said wherever nothing was typed yet. */
function filledIn(lines: Lines): TalkLine[] {
  const words = (text: string): string => (isBlank(text) ? "あ" : text);
  return lines.map((line) => {
    switch (line.kind) {
      case "say":
        return { ...line, text: words(line.text) };
      case "ask":
        return {
          ...line,
          text: words(line.text),
          answers: line.answers.map((each) => ({
            text: words(each.text),
            after: filledIn(each.after),
          })),
        };
      case "give":
        return line;
      case "if":
        return { ...line, yes: filledIn(line.yes), no: filledIn(line.no) };
    }
  });
}

/** What the server would say of a stage whose friend says this: null, when it would keep it. */
function refusal(script: Lines): string | null {
  const { name, stage } = newStage();
  const friend = { at: { x: 5, y: 9 }, script };
  const checked = checkStage(toDesign({ name, stage: { ...stage, friend } }));
  return checked.ok ? null : checked.error.kind;
}

/** So many lines that say something. */
function talk(lines: number): TalkLine[] {
  return Array.from({ length: lines }, (_, i) => say(`${i + 1} ぎょうめ`));
}

// ---------------------------------------------------------------------------

describe("what a friend says at first", () => {
  it("is something: a stage with a friend who was just put there would be kept", () => {
    expect(linesIn(GREETING)).toBe(1);
    expect(refusal(GREETING)).toBeNull();
  });
});

describe("adding a line", () => {
  it("offers every kind of line there is", () => {
    // A Record, so a kind added to a script is a type error here until it is in the list.
    const kinds: Record<LineKind, true> = { say: true, ask: true, give: true, if: true };
    expect([...LINE_KINDS].sort()).toEqual(Object.keys(kinds).sort());
  });

  it.each<[LineKind, TalkLine]>([
    ["say", say("")],
    ["ask", ask("", answer("はい"), answer("いいえ"))],
    ["give", give("key")],
    ["if", choice("key", [], [])],
  ])(
    "adds one of the kind that was asked for to the end, with its words left to type: %s",
    (kind, line) => {
      const next = after(SCRIPT, { kind: "line_added", to: [], what: kind });
      expect(next).toEqual([...SCRIPT, line]);
      // What was there is there still, the very lines.
      expect(next.slice(0, -1).every((each, i) => each === SCRIPT[i])).toBe(true);
    },
  );

  it("adds it to the list it was asked for: after an answer, on a side of a choice, and further in", () => {
    const added = (to: ListPlace): Lines => after(SCRIPT, { kind: "line_added", to, what: "say" });
    const [first, second, third] = SCRIPT;

    expect(added(AFTER_YES)).toEqual([
      first,
      ask("なに？", answer("はい", say("どうぞ"), give("key"), say("")), answer("いいえ")),
      third,
    ]);
    expect(added(AFTER_NO)).toEqual([
      first,
      ask("なに？", answer("はい", say("どうぞ"), give("key")), answer("いいえ", say(""))),
      third,
    ]);
    const inner = ask("ほしい？", answer("うん", say("あとでね")), answer("ううん"));
    expect(added(WITH_KEY)).toEqual([
      first,
      second,
      choice("key", [say("あるね"), say("")], [inner]),
    ]);
    expect(added(WITHOUT_KEY)).toEqual([
      first,
      second,
      choice("key", [say("あるね")], [inner, say("")]),
    ]);
    expect(added(DEEPEST)).toEqual([
      first,
      second,
      choice(
        "key",
        [say("あるね")],
        [ask("ほしい？", answer("うん", say("あとでね"), say("")), answer("ううん"))],
      ),
    ]);
  });

  it("goes on to as many lines as a script may have, with the answers of a question counted, and no further", () => {
    const { maxLines } = TALK_LIMITS;
    const adds = (script: Lines, kind: LineKind): boolean => {
      const next = edited(script, { kind: "line_added", to: [], what: kind });
      // What the buttons go by is what is done.
      expect(canAdd(script, [], kind)).toBe(next !== script);
      return next !== script;
    };
    // A question comes with two answers: three lines.
    expect(adds(frozen(talk(maxLines - 3)), "ask")).toBe(true);
    expect(adds(frozen(talk(maxLines - 2)), "ask")).toBe(false);
    for (const kind of ["say", "give", "if"] as const) {
      expect(adds(frozen(talk(maxLines - 1)), kind)).toBe(true);
      expect(adds(frozen(talk(maxLines)), kind)).toBe(false);
    }
  });

  it("counts the lines of the whole script, wherever the new one goes", () => {
    const full = frozen([choice("key", talk(TALK_LIMITS.maxLines - 1), [])]);
    expect(linesIn(full)).toBe(TALK_LIMITS.maxLines);
    expect(canAdd(full, [{ line: 0, under: "no" }], "say")).toBe(false);
  });

  it("puts a question or a choice as deep as one may be, and only what has no lines under it deeper", () => {
    let script: Lines = [];
    let place: ListPlace = [];
    for (let depth = 0; depth < TALK_LIMITS.maxDepth; depth++) {
      expect(canAdd(script, place, "ask")).toBe(true);
      script = after(script, { kind: "line_added", to: place, what: "if" });
      place = [...place, { line: 0, under: "yes" }];
    }
    for (const kind of ["ask", "if"] as const) {
      expect(canAdd(script, place, kind)).toBe(false);
      expect(edited(script, { kind: "line_added", to: place, what: kind })).toBe(script);
    }
    for (const what of ["say", "give"] as const) {
      const next = after(script, { kind: "line_added", to: place, what });
      expect(canAdd(script, place, what)).toBe(true);
      expect(linesIn(next)).toBe(TALK_LIMITS.maxDepth + 1);
      expect(refusal(filledIn(next))).toBeNull();
    }
  });
});

describe("taking a line away", () => {
  it("leaves the others as they were, in the script and in a list inside it", () => {
    const [first, second, third] = SCRIPT;
    const shorter = after(SCRIPT, { kind: "line_removed", at: at(0) });
    expect(shorter).toEqual([second, third]);
    expect(shorter[0]).toBe(second);

    expect(after(SCRIPT, { kind: "line_removed", at: at(0, ...AFTER_YES) })).toEqual([
      first,
      ask("なに？", answer("はい", give("key")), answer("いいえ")),
      third,
    ]);
  });

  it("takes everything under it along", () => {
    const [first, second] = SCRIPT;
    expect(after(SCRIPT, { kind: "line_removed", at: at(2) })).toEqual([first, second]);
  });

  it("can leave a script with nothing in it, which may be kept as well", () => {
    const nothing = after(GREETING, { kind: "line_removed", at: at(0) });
    expect(nothing).toEqual([]);
    expect(refusal(nothing)).toBeNull();
  });

  it.each<[string, TalkLine, boolean]>([
    ["a line that says something", say("やあ"), false],
    ["something that is given", give("key"), false],
    ["a question with nothing after its answers", ask("？", answer("a"), answer("b")), false],
    ["one with a line after the last of them", ask("？", answer("a"), answer("b", say("c"))), true],
    ["a choice with nothing on either side", choice("key", [], []), false],
    ["one with a line for whoever has it", choice("key", [say("a")], []), true],
    ["one with a line for whoever does not", choice("key", [], [say("a")]), true],
  ])("is known to take lines along or not: %s", (_label, line, more) => {
    expect(hasLinesUnder(line)).toBe(more);
  });
});

describe("moving a line", () => {
  const [first, second, third] = SCRIPT;

  it("changes it with the one before it, or the one after it", () => {
    expect(after(SCRIPT, { kind: "line_moved", at: at(1), by: -1 })).toEqual([
      second,
      first,
      third,
    ]);
    expect(after(SCRIPT, { kind: "line_moved", at: at(1), by: 1 })).toEqual([first, third, second]);
  });

  it("stays in its list", () => {
    const next = after(SCRIPT, { kind: "line_moved", at: at(1, ...AFTER_YES), by: -1 });
    expect(next).toEqual([
      first,
      ask("なに？", answer("はい", give("key"), say("どうぞ")), answer("いいえ")),
      third,
    ]);
  });

  it("is not news at the end of its list", () => {
    expect(edited(SCRIPT, { kind: "line_moved", at: at(0), by: -1 })).toBe(SCRIPT);
    expect(edited(SCRIPT, { kind: "line_moved", at: at(2), by: 1 })).toBe(SCRIPT);
  });
});

describe("what a line says", () => {
  it("is what was typed, spaces and all, in a line and in a question", () => {
    const next = after(
      SCRIPT,
      { kind: "text_typed", at: at(0), text: " やあ、 きみ " },
      { kind: "text_typed", at: at(0, ...WITHOUT_KEY), text: "いる？" },
    );
    expect(next[0]).toEqual(say(" やあ、 きみ "));
    expect(next[2]).toEqual(
      choice(
        "key",
        [say("あるね")],
        [ask("いる？", answer("うん", say("あとでね")), answer("ううん"))],
      ),
    );
    // A line nobody typed in is the very line.
    expect(next[1]).toBe(SCRIPT[1]);
  });

  it("is no longer than fits", () => {
    const { maxTextLength: max } = TALK_LIMITS;
    const next = after(SCRIPT, { kind: "text_typed", at: at(0), text: "あ".repeat(max + 5) });
    expect(next[0]).toEqual(say("あ".repeat(max)));
  });

  it("is said by whoever was picked", () => {
    const next = after(
      SCRIPT,
      { kind: "speaker_picked", at: at(0), who: "me" },
      { kind: "speaker_picked", at: at(1), who: "me" },
    );
    expect(next[0]).toEqual(say("やあ", "me"));
    expect(next[1]).toEqual({ ...SCRIPT[1], who: "me" });
  });

  it("is something to give, or to look for, of what was picked", () => {
    const next = after(
      SCRIPT,
      { kind: "flag_picked", at: at(1, ...AFTER_YES), flag: "flag-1" },
      { kind: "flag_picked", at: at(2), flag: "flag-2" },
    );
    expect(next[1]).toEqual(
      ask("なに？", answer("はい", say("どうぞ"), give("flag-1")), answer("いいえ")),
    );
    expect(next[2]).toEqual({ ...SCRIPT[2], flag: "flag-2" });
  });

  it("is not news when it is what it was", () => {
    expect(edited(SCRIPT, { kind: "text_typed", at: at(0), text: "やあ" })).toBe(SCRIPT);
    expect(edited(SCRIPT, { kind: "speaker_picked", at: at(0), who: "friend" })).toBe(SCRIPT);
    expect(edited(SCRIPT, { kind: "flag_picked", at: at(2), flag: "key" })).toBe(SCRIPT);
    // Nor is it in a list under a line, on either side of a choice or after an answer.
    expect(edited(SCRIPT, { kind: "text_typed", at: at(0, ...WITH_KEY), text: "あるね" })).toBe(
      SCRIPT,
    );
    expect(edited(SCRIPT, { kind: "text_typed", at: at(0, ...DEEPEST), text: "あとでね" })).toBe(
      SCRIPT,
    );
  });

  it.each(["", "  ", "　"])("is still to be typed while it is %j", (text) => {
    expect(isBlank(text)).toBe(true);
    // And a stage with it would not be kept.
    expect(refusal([say(text)])).toBe("bad_talk_text");
  });

  it("is there with a single letter", () => {
    expect(isBlank(" あ ")).toBe(false);
  });
});

describe("the answers of a question", () => {
  const answersOf = (script: Lines): readonly TalkAnswer[] => {
    const question = script[1];
    if (question?.kind !== "ask") throw new Error("the question is gone");
    return question.answers;
  };
  const more: ScriptEdit = { kind: "answer_added", at: at(1) };

  it("can be one more than there were, left to type, and no more than a question may have", () => {
    const three = after(SCRIPT, more);
    expect(answersOf(three)).toEqual([...answersOf(SCRIPT), answer("")]);
    expect(canAddAnswer(SCRIPT, answersOf(SCRIPT))).toBe(true);

    expect(answersOf(three)).toHaveLength(TALK_LIMITS.maxAnswers);
    expect(canAddAnswer(three, answersOf(three))).toBe(false);
    expect(edited(three, more)).toBe(three);
  });

  it("cannot be more in a script that is full: an answer is a line", () => {
    const question = ask("？", answer("a"), answer("b"));
    const almost = frozen([say("a"), question, ...talk(TALK_LIMITS.maxLines - 5)]);
    expect(linesIn(almost)).toBe(TALK_LIMITS.maxLines - 1);
    const full = after(almost, more);
    expect(answersOf(full)).toHaveLength(3);

    const already = frozen([say("a"), question, ...talk(TALK_LIMITS.maxLines - 4)]);
    expect(canAddAnswer(already, answersOf(already))).toBe(false);
    expect(edited(already, more)).toBe(already);
  });

  it("can be one less, with what comes after it, and no fewer than a question may have", () => {
    const three = after(SCRIPT, more);
    const fewer = after(three, { kind: "answer_removed", at: at(1), answer: 0 });
    expect(answersOf(fewer)).toEqual([answer("いいえ"), answer("")]);
    expect(canRemoveAnswer(answersOf(three))).toBe(true);

    expect(canRemoveAnswer(answersOf(fewer))).toBe(false);
    expect(edited(fewer, { kind: "answer_removed", at: at(1), answer: 0 })).toBe(fewer);
  });

  it("say what was typed, no longer than fits, and leave each other alone", () => {
    const { maxAnswerLength: max } = TALK_LIMITS;
    const long = "い".repeat(max + 5);
    const next = after(SCRIPT, { kind: "answer_typed", at: at(1), answer: 1, text: long });
    expect(answersOf(next)).toEqual([answersOf(SCRIPT)[0], answer("い".repeat(max))]);
    expect(answersOf(next)[0]).toBe(answersOf(SCRIPT)[0]);

    const same: ScriptEdit = { kind: "answer_typed", at: at(1), answer: 0, text: "はい" };
    expect(edited(SCRIPT, same)).toBe(SCRIPT);
  });
});

describe("a place with nothing in it, or with something else", () => {
  it.each<[string, ScriptEdit]>([
    ["a line past the end", { kind: "text_typed", at: at(3), text: "あ" }],
    ["a line before the first", { kind: "line_removed", at: at(-1) }],
    ["a line past the end that would go", { kind: "line_removed", at: at(3) }],
    ["a line past the end that would move", { kind: "line_moved", at: at(3), by: -1 }],
    [
      "a list under a line that has none",
      { kind: "line_added", to: [{ line: 0, under: 0 }], what: "say" },
    ],
    ["a side of a question", { kind: "line_added", to: [{ line: 1, under: "yes" }], what: "say" }],
    ["an answer of a choice", { kind: "line_added", to: [{ line: 2, under: 0 }], what: "say" }],
    ["an answer there is not", { kind: "line_added", to: [{ line: 1, under: 2 }], what: "say" }],
    [
      "the text of something that is given",
      { kind: "text_typed", at: at(1, ...AFTER_YES), text: "あ" },
    ],
    ["the speaker of a choice", { kind: "speaker_picked", at: at(2), who: "me" }],
    ["the flag of a line that says something", { kind: "flag_picked", at: at(0), flag: "flag-1" }],
    ["an answer to a line that asks nothing", { kind: "answer_added", at: at(0) }],
    [
      "the text of an answer there is not",
      { kind: "answer_typed", at: at(1), answer: 2, text: "あ" },
    ],
  ])("is left alone, and the script is the very one: %s", (_label, edit) => {
    expect(edited(SCRIPT, edit)).toBe(SCRIPT);
  });

  it("is left alone among the answers as well", () => {
    const three = after(SCRIPT, { kind: "answer_added", at: at(1) });
    expect(edited(three, { kind: "answer_removed", at: at(1), answer: 3 })).toBe(three);
  });
});

describe("counting lines", () => {
  it("counts those under a line, and each answer as one more", () => {
    expect(linesIn([])).toBe(0);
    // 1 for the line, 5 for the question with its two answers and two lines, 6 for the choice.
    expect(linesIn(SCRIPT)).toBe(12);
  });

  it("counts them as the server does", () => {
    const upTo = (lines: number): TalkLine[] => [...SCRIPT, ...talk(lines - linesIn(SCRIPT))];
    expect(refusal(upTo(TALK_LIMITS.maxLines))).toBeNull();
    expect(refusal(upTo(TALK_LIMITS.maxLines + 1))).toBe("too_many_talk_lines");
  });
});

describe("whatever is done", () => {
  /** A generator that gives the same numbers every time it is started from the same one. */
  function numbers(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it("the script would be kept, once there are words where there are none", () => {
    const next = numbers(18);
    const upTo = (n: number): number => Math.floor(next() * n);
    const pick = <T>(from: readonly [T, ...T[]] | readonly T[]): T => {
      const picked = from[upTo(from.length)];
      if (picked === undefined) throw new Error("there is nothing to pick from");
      return picked;
    };
    let script: Lines = GREETING;
    let longest = 0;
    let deepest = 0;
    const kinds = new Set<string>();
    for (let i = 0; i < 4000; i++) {
      const lists = listsIn(script);
      const { place, lines } = pick(lists);
      // Now and then before the first line, or past the last.
      const where = { list: place, line: upTo(lines.length + 2) - 1 };
      const text = "あ".repeat(upTo(70));
      const roll = next();
      const edit: ScriptEdit =
        roll < 0.4
          ? { kind: "line_added", to: place, what: pick(LINE_KINDS) }
          : roll < 0.5
            ? { kind: "line_removed", at: where }
            : roll < 0.6
              ? { kind: "line_moved", at: where, by: next() < 0.5 ? -1 : 1 }
              : roll < 0.7
                ? { kind: "text_typed", at: where, text }
                : roll < 0.75
                  ? { kind: "speaker_picked", at: where, who: pick(TALK_SPEAKERS) }
                  : roll < 0.8
                    ? { kind: "flag_picked", at: where, flag: pick(TALK_FLAGS) }
                    : roll < 0.9
                      ? { kind: "answer_added", at: where }
                      : roll < 0.95
                        ? { kind: "answer_removed", at: where, answer: upTo(5) - 1 }
                        : { kind: "answer_typed", at: where, answer: upTo(5) - 1, text };
      script = after(script, edit);

      const refused = refusal(filledIn(script));
      if (refused !== null) throw new Error(`after ${i} edits: ${refused}`);
      longest = Math.max(longest, linesIn(script));
      for (const list of listsIn(script)) {
        deepest = Math.max(deepest, list.place.length);
        for (const line of list.lines) kinds.add(line.kind);
      }
    }
    // It got somewhere: to the end of what a script may be, in both directions.
    expect(longest).toBe(TALK_LIMITS.maxLines);
    expect(deepest).toBe(TALK_LIMITS.maxDepth);
    expect(kinds.size).toBe(LINE_KINDS.length);
  });
});
