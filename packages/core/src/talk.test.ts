import { describe, expect, it } from "vitest";

import { TALK_LIMITS, answerTalk, compileTalk, nextTalk, startTalk } from "./index.js";
import type {
  Talk,
  TalkAnswer,
  TalkAsking,
  TalkLine,
  TalkOp,
  TalkOver,
  TalkSaying,
  TalkSpeaker,
} from "./index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function say(text: string, who: TalkSpeaker = "friend"): TalkLine {
  return { kind: "say", who, text };
}

function ask(text: string, ...answers: TalkAnswer[]): TalkLine {
  return { kind: "ask", who: "friend", text, answers };
}

function answer(text: string, ...after: TalkLine[]): TalkAnswer {
  return { text, after };
}

/** Frozen all the way down, so that a reading that wrote to what it was handed would throw. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const inner of Object.values(value)) frozen(inner);
    Object.freeze(value);
  }
  return value;
}

/**
 * What is shown from the first line to the end of the talk, each question
 * answered by the next of `picks`: a line as its text, and a question as its
 * text and its answers. It gives up after more looks than any talk can take.
 */
function heard(ops: readonly TalkOp[], picks: readonly number[] = []): string[] {
  const shown: string[] = [];
  const left = [...picks];
  let talk: Talk = startTalk(ops);
  for (let looks = 0; talk.phase !== "over"; looks++) {
    if (looks > ops.length) throw new Error("the talk did not end");
    if (talk.phase === "saying") {
      shown.push(talk.text);
      talk = nextTalk(ops, talk);
    } else {
      shown.push(`${talk.text} [${talk.answers.join("|")}]`);
      const pick = left.shift();
      if (pick === undefined) throw new Error(`nothing to answer "${talk.text}" with`);
      talk = answerTalk(ops, talk, pick);
    }
  }
  if (left.length > 0) throw new Error("the talk ended before every answer was given");
  return shown;
}

/** A line, then a question whose two answers have lines of their own, then a line under the question. */
const KEY = frozen([
  say("やあ"),
  ask(
    "ほしい？",
    answer("ほしい", say("どうぞ"), say("ありがとう", "me")),
    answer("いらない", say("そう？")),
  ),
  say("またね"),
]);

/** A question inside an answer, inside an answer: as deep as questions go. */
const DEEP = frozen([
  ask(
    "一つめ？",
    answer(
      "はい",
      ask(
        "二つめ？",
        answer("はい", ask("三つめ？", answer("はい", say("ぜんぶ はい")), answer("いいえ"))),
        answer("いいえ", say("二つめで いいえ")),
      ),
      say("一つめの あと"),
    ),
    answer("いいえ"),
  ),
  say("おわり"),
]);

// ---------------------------------------------------------------------------

describe("a script laid out flat", () => {
  it("is nothing for a script with nothing in it", () => {
    expect(compileTalk([])).toEqual([]);
  });

  it("has the lines that are only said in the order they are written, one entry each", () => {
    expect(compileTalk([say("一"), say("二", "me"), say("三")])).toEqual([
      { op: "say", who: "friend", text: "一" },
      { op: "say", who: "me", text: "二" },
      { op: "say", who: "friend", text: "三" },
    ]);
  });

  it("has a question before the lines of its answers, each run of them ending in a jump to what is under the question", () => {
    expect(compileTalk(KEY)).toEqual([
      /* 0 */ { op: "say", who: "friend", text: "やあ" },
      /* 1 */ {
        op: "ask",
        who: "friend",
        text: "ほしい？",
        answers: [
          { text: "ほしい", to: 2 },
          { text: "いらない", to: 5 },
        ],
      },
      /* 2 */ { op: "say", who: "friend", text: "どうぞ" },
      /* 3 */ { op: "say", who: "me", text: "ありがとう" },
      /* 4 */ { op: "jump", to: 7 },
      /* 5 */ { op: "say", who: "friend", text: "そう？" },
      /* 6 */ { op: "jump", to: 7 },
      /* 7 */ { op: "say", who: "friend", text: "またね" },
    ]);
  });

  it("sends an answer with no lines under it straight to what is under the question", () => {
    expect(compileTalk([ask("？", answer("あ"), answer("い")), say("した")])).toEqual([
      {
        op: "ask",
        who: "friend",
        text: "？",
        answers: [
          { text: "あ", to: 1 },
          { text: "い", to: 2 },
        ],
      },
      { op: "jump", to: 3 },
      { op: "jump", to: 3 },
      { op: "say", who: "friend", text: "した" },
    ]);
  });

  it("jumps out of a question that is the last thing in a script to the end of the list", () => {
    const ops = compileTalk([ask("？", answer("あ", say("a")), answer("い"))]);
    expect(ops).toHaveLength(4);
    expect(ops.filter((op) => op.op === "jump")).toEqual([
      { op: "jump", to: 4 },
      { op: "jump", to: 4 },
    ]);
  });

  it("only ever jumps forwards, and never past the end of the list", () => {
    for (const script of [KEY, DEEP]) {
      const ops = compileTalk(script);
      ops.forEach((op, at) => {
        const landings =
          op.op === "jump" ? [op.to] : op.op === "ask" ? op.answers.map((each) => each.to) : [];
        for (const to of landings) {
          expect(to).toBeGreaterThan(at);
          expect(to).toBeLessThanOrEqual(ops.length);
        }
      });
    }
  });

  it("is one entry for each line and each answer: a jump for every answer", () => {
    // Three lines and a question with two answers, three lines under them: 7 lines, counted as the limit counts.
    expect(compileTalk(KEY)).toHaveLength(8);
  });

  it("leaves the script as it was", () => {
    // `KEY` is frozen all the way down: writing to it would have thrown.
    expect(() => compileTalk(KEY)).not.toThrow();
  });
});

describe("reading a script", () => {
  it("starts at the first line, with who says it", () => {
    expect(startTalk(compileTalk(KEY))).toEqual({
      phase: "saying",
      at: 0,
      who: "friend",
      text: "やあ",
    });
  });

  it("is over as it starts for a script with nothing in it", () => {
    expect(startTalk(compileTalk([]))).toEqual({ phase: "over" });
  });

  it("shows the only line of a script that has one, and is over after it", () => {
    const ops = compileTalk([say("これだけ")]);
    const only = startTalk(ops);
    expect(only).toEqual({ phase: "saying", at: 0, who: "friend", text: "これだけ" });
    if (only.phase !== "saying") throw new Error("expected a line");
    expect(nextTalk(ops, only)).toEqual({ phase: "over" });
  });

  it("goes on a line at a time, and is over after the last", () => {
    const ops = compileTalk([say("一"), say("二", "me")]);
    const first = startTalk(ops);
    if (first.phase !== "saying") throw new Error("expected a line");
    const second = nextTalk(ops, first);
    expect(second).toEqual({ phase: "saying", at: 1, who: "me", text: "二" });
    if (second.phase !== "saying") throw new Error("expected a line");
    expect(nextTalk(ops, second)).toEqual({ phase: "over" });
  });

  it("waits at a question with what there is to answer, in the order the script has it", () => {
    const ops = compileTalk(KEY);
    const first = startTalk(ops);
    if (first.phase !== "saying") throw new Error("expected a line");
    expect(nextTalk(ops, first)).toEqual({
      phase: "asking",
      at: 1,
      who: "friend",
      text: "ほしい？",
      answers: ["ほしい", "いらない"],
    });
  });

  it("goes on from an answer with the lines under it, and then with what is under the question", () => {
    const ops = compileTalk(KEY);
    expect(heard(ops, [0])).toEqual([
      "やあ",
      "ほしい？ [ほしい|いらない]",
      "どうぞ",
      "ありがとう",
      "またね",
    ]);
    expect(heard(ops, [1])).toEqual(["やあ", "ほしい？ [ほしい|いらない]", "そう？", "またね"]);
  });

  it("goes on from an answer with nothing under it with what is under the question", () => {
    const ops = compileTalk([ask("？", answer("あ"), answer("い", say("い！"))), say("した")]);
    expect(heard(ops, [0])).toEqual(["？ [あ|い]", "した"]);
    expect(heard(ops, [1])).toEqual(["？ [あ|い]", "い！", "した"]);
  });

  it("is over after a question that is the last thing in the script, whatever was answered", () => {
    const ops = compileTalk([ask("？", answer("あ", say("a")), answer("い"))]);
    expect(heard(ops, [0])).toEqual(["？ [あ|い]", "a"]);
    expect(heard(ops, [1])).toEqual(["？ [あ|い]"]);
  });

  it("reads a question inside an answer, and comes back out of each in turn", () => {
    const ops = compileTalk(DEEP);
    expect(heard(ops, [0, 0, 0])).toEqual([
      "一つめ？ [はい|いいえ]",
      "二つめ？ [はい|いいえ]",
      "三つめ？ [はい|いいえ]",
      "ぜんぶ はい",
      "一つめの あと",
      "おわり",
    ]);
    expect(heard(ops, [0, 0, 1])).toEqual([
      "一つめ？ [はい|いいえ]",
      "二つめ？ [はい|いいえ]",
      "三つめ？ [はい|いいえ]",
      "一つめの あと",
      "おわり",
    ]);
    expect(heard(ops, [0, 1])).toEqual([
      "一つめ？ [はい|いいえ]",
      "二つめ？ [はい|いいえ]",
      "二つめで いいえ",
      "一つめの あと",
      "おわり",
    ]);
    expect(heard(ops, [1])).toEqual(["一つめ？ [はい|いいえ]", "おわり"]);
  });

  it("starts at a question, when that is the first thing in the script", () => {
    expect(startTalk(compileTalk(DEEP))).toMatchObject({ phase: "asking", at: 0 });
  });

  it("has the player ask a question that is the player's", () => {
    const ops = compileTalk([
      { kind: "ask", who: "me", text: "いい？", answers: [answer("はい"), answer("いいえ")] },
    ]);
    expect(startTalk(ops)).toEqual({
      phase: "asking",
      at: 0,
      who: "me",
      text: "いい？",
      answers: ["はい", "いいえ"],
    });
  });

  it.each([-1, 2, 0.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "stays where it is for an answer that is not there (%s): the very object",
    (place) => {
      const ops = compileTalk(KEY);
      const question = nextTalk(ops, { phase: "saying", at: 0, who: "friend", text: "やあ" });
      if (question.phase !== "asking") throw new Error("expected a question");
      expect(answerTalk(ops, question, place)).toBe(question);
    },
  );

  it("says the same thing however often it is asked, and writes to nothing it was handed", () => {
    // Frozen all the way down, the list and the talk: a reading that kept something in either would throw.
    const ops = frozen(compileTalk(KEY));
    const question = frozen(nextTalk(ops, { phase: "saying", at: 0, who: "friend", text: "やあ" }));
    if (question.phase !== "asking") throw new Error("expected a question");
    expect(answerTalk(ops, question, 1)).toEqual(answerTalk(ops, question, 1));
    expect(heard(ops, [0])).toEqual(heard(ops, [0]));
    expect(heard(ops, [1])).toEqual(heard(ops, [1]));
  });

  it("goes by where the reading is and by nothing else the talk says", () => {
    const ops = compileTalk(KEY);
    // What the line is said to be is not what is read from: the place is.
    const claimed: TalkSaying = { phase: "saying", at: 2, who: "me", text: "ちがう" };
    expect(nextTalk(ops, claimed)).toEqual({
      phase: "saying",
      at: 3,
      who: "me",
      text: "ありがとう",
    });
  });

  it("is over for a place that is not in the list", () => {
    const ops = compileTalk(KEY);
    for (const at of [7, 99, -5, 0.5, Number.NaN]) {
      expect(nextTalk(ops, { phase: "saying", at, who: "friend", text: "" })).toEqual({
        phase: "over",
      });
    }
  });

  it("stays where it is when what is at the question's place is not a question", () => {
    const ops = compileTalk(KEY);
    const claimed: TalkAsking = {
      phase: "asking",
      at: 0,
      who: "friend",
      text: "",
      answers: ["あ"],
    };
    expect(answerTalk(ops, claimed, 0)).toBe(claimed);
  });

  it("ends for a list that jumps backwards, which `compileTalk` never makes", () => {
    const round: TalkOp[] = [
      { op: "jump", to: 2 },
      { op: "say", who: "friend", text: "ここには こない" },
      { op: "jump", to: 0 },
    ];
    expect(startTalk(round)).toEqual({ phase: "over" });
  });

  it("ends whatever is answered, in no more looks than the list is long", () => {
    // Every way through three questions with three answers each, as deep as questions go.
    const three = (depth: number): TalkLine =>
      ask(
        `${depth}？`,
        ...[0, 1, 2].map((each) =>
          answer(`${each}`, ...(depth < TALK_LIMITS.maxDepth ? [three(depth + 1)] : [say("そこ")])),
        ),
      );
    const ops = compileTalk([three(1), say("おわり")]);
    const ways: number[][] = [];
    for (const a of [0, 1, 2])
      for (const b of [0, 1, 2]) for (const c of [0, 1, 2]) ways.push([a, b, c]);
    expect(ways).toHaveLength(27);
    for (const picks of ways) {
      // `heard` throws for a talk that takes more looks than the list has entries.
      expect(heard(ops, picks)).toEqual([
        "1？ [0|1|2]",
        "2？ [0|1|2]",
        "3？ [0|1|2]",
        "そこ",
        "おわり",
      ]);
    }
  });
});

describe("the phase of a talk", () => {
  const ops = compileTalk(KEY);

  it("is in its type: only a line is gone on from, and only a question is answered", () => {
    // Nothing in this function runs. It is here for `tsc`, which fails on a
    // `@ts-expect-error` with nothing to suppress: if a talk that is over
    // could be gone on from, or a line answered, the build stops here.
    const attempts = (
      saying: TalkSaying,
      asking: TalkAsking,
      over: TalkOver,
      whichever: Talk,
    ): void => {
      nextTalk(ops, saying);
      answerTalk(ops, asking, 0);
      // @ts-expect-error — a talk that is over has no next line
      nextTalk(ops, over);
      // @ts-expect-error — a talk that is over has nothing to answer
      answerTalk(ops, over, 0);
      // @ts-expect-error — a question is answered, not gone on from
      nextTalk(ops, asking);
      // @ts-expect-error — a line has no answers to pick from
      answerTalk(ops, saying, 0);
      // @ts-expect-error — a talk has to be looked at before it is gone on from
      nextTalk(ops, whichever);
      // @ts-expect-error — and before it is answered
      answerTalk(ops, whichever, 0);
    };
    expect(attempts).toBeTypeOf("function");
  });

  it("is told apart by looking: what comes back is one of the three", () => {
    const talk = startTalk(ops);
    // Narrowed by `phase`, each branch has what that phase has and no more.
    const seen =
      talk.phase === "saying"
        ? talk.text
        : talk.phase === "asking"
          ? talk.answers.join()
          : "nothing";
    expect(seen).toBe("やあ");
  });
});
