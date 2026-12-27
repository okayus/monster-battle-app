import { describe, expect, it } from "vitest";

import { TALK_FLAGS, TALK_LIMITS, answerTalk, compileTalk, nextTalk, startTalk } from "./index.js";
import type {
  Talk,
  TalkAnswer,
  TalkAsking,
  TalkFlag,
  TalkGiven,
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

function give(flag: TalkFlag): TalkLine {
  return { kind: "give", flag };
}

function choose(flag: TalkFlag, yes: TalkLine[], no: TalkLine[]): TalkLine {
  return { kind: "if", flag, yes, no };
}

/** The readings of a run that has been given nothing, or what the test says, by the talk they come to. */
const first = (ops: readonly TalkOp[], flags: readonly TalkFlag[] = []): Talk =>
  startTalk(ops, flags).talk;
const next = (ops: readonly TalkOp[], talk: TalkSaying | TalkGiven): Talk =>
  nextTalk(ops, talk, []).talk;
const answered = (ops: readonly TalkOp[], talk: TalkAsking, place: number): Talk =>
  answerTalk(ops, talk, place, []).talk;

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
 * answered by the next of `picks`: a line as its text, a question as its
 * text and its answers, and the key as `KEY_SHOWN`. With it, what has been
 * given by the end, to a run that had `flags` as it began. It gives up after
 * more looks than any talk can take.
 */
function read(
  ops: readonly TalkOp[],
  picks: readonly number[] = [],
  flags: readonly TalkFlag[] = [],
): { shown: string[]; flags: readonly TalkFlag[] } {
  const shown: string[] = [];
  const left = [...picks];
  let now = startTalk(ops, flags);
  for (let looks = 0; now.talk.phase !== "over"; looks++) {
    if (looks > ops.length) throw new Error("the talk did not end");
    const { talk } = now;
    if (talk.phase === "asking") {
      shown.push(`${talk.text} [${talk.answers.join("|")}]`);
      const pick = left.shift();
      if (pick === undefined) throw new Error(`nothing to answer "${talk.text}" with`);
      now = answerTalk(ops, talk, pick, now.flags);
    } else {
      shown.push(talk.phase === "given" ? KEY_SHOWN : talk.text);
      now = nextTalk(ops, talk, now.flags);
    }
  }
  if (left.length > 0) throw new Error("the talk ended before every answer was given");
  return { shown, flags: now.flags };
}

const KEY_SHOWN = "(the key)";

/** What is shown alone. */
function heard(...given: Parameters<typeof read>): string[] {
  return read(...given).shown;
}

/** A line, then a question whose two answers have lines of their own, then a line under the question. */
const OFFER = frozen([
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

/** A choice by the key, with a question and the key itself on one side of it, and a line under both. */
const GIVING = frozen([
  choose(
    "key",
    [say("もう わたした")],
    [ask("かぎ、いる？", answer("いる", say("どうぞ"), give("key")), answer("いらない"))],
  ),
  say("またね"),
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
    expect(compileTalk(OFFER)).toEqual([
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

  it("has something that is given where the script has it, one entry each", () => {
    expect(compileTalk([give("flag-1"), say("どうぞ"), give("key")])).toEqual([
      { op: "give", flag: "flag-1" },
      { op: "say", who: "friend", text: "どうぞ" },
      { op: "give", flag: "key" },
    ]);
  });

  it("has a choice before its two runs of lines, and a jump over the second at the end of the first", () => {
    const script = [
      choose("flag-2", [say("二度め"), say("やあ")], [say("はじめて")]),
      say("またね"),
    ];
    expect(compileTalk(script)).toEqual([
      /* 0 */ { op: "unless", flag: "flag-2", to: 4 },
      /* 1 */ { op: "say", who: "friend", text: "二度め" },
      /* 2 */ { op: "say", who: "friend", text: "やあ" },
      /* 3 */ { op: "jump", to: 5 },
      /* 4 */ { op: "say", who: "friend", text: "はじめて" },
      /* 5 */ { op: "say", who: "friend", text: "またね" },
    ]);
  });

  it("sends a choice with nothing on one side straight to what is under it", () => {
    const under = say("した");
    expect(compileTalk([choose("key", [], [say("ない")]), under])).toMatchObject([
      { op: "unless", to: 2 },
      { op: "jump", to: 3 },
      { text: "ない" },
      { text: "した" },
    ]);
    expect(compileTalk([choose("key", [say("ある")], []), under])).toMatchObject([
      { op: "unless", to: 3 },
      { text: "ある" },
      { op: "jump", to: 3 },
      { text: "した" },
    ]);
  });

  it("only ever jumps forwards, and never past the end of the list", () => {
    for (const script of [OFFER, DEEP, GIVING]) {
      const ops = compileTalk(script);
      ops.forEach((op, at) => {
        const landings =
          op.op === "ask" ? op.answers.map((each) => each.to) : "to" in op ? [op.to] : [];
        for (const to of landings) {
          expect(to).toBeGreaterThan(at);
          expect(to).toBeLessThanOrEqual(ops.length);
        }
      });
    }
  });

  it("is one entry for each line and each answer: a jump for every answer", () => {
    // Three lines and a question with two answers, three lines under them: 7 lines, counted as the limit counts.
    expect(compileTalk(OFFER)).toHaveLength(8);
  });

  it("leaves the script as it was", () => {
    // `OFFER` is frozen all the way down: writing to it would have thrown.
    expect(() => compileTalk(OFFER)).not.toThrow();
  });
});

describe("reading a script", () => {
  it("starts at the first line, with who says it", () => {
    expect(first(compileTalk(OFFER))).toEqual({
      phase: "saying",
      at: 0,
      who: "friend",
      text: "やあ",
    });
  });

  it("is over as it starts for a script with nothing in it", () => {
    expect(first(compileTalk([]))).toEqual({ phase: "over" });
  });

  it("shows the only line of a script that has one, and is over after it", () => {
    const ops = compileTalk([say("これだけ")]);
    const only = first(ops);
    expect(only).toEqual({ phase: "saying", at: 0, who: "friend", text: "これだけ" });
    if (only.phase !== "saying") throw new Error("expected a line");
    expect(next(ops, only)).toEqual({ phase: "over" });
  });

  it("goes on a line at a time, and is over after the last", () => {
    const ops = compileTalk([say("一"), say("二", "me")]);
    const one = first(ops);
    if (one.phase !== "saying") throw new Error("expected a line");
    const second = next(ops, one);
    expect(second).toEqual({ phase: "saying", at: 1, who: "me", text: "二" });
    if (second.phase !== "saying") throw new Error("expected a line");
    expect(next(ops, second)).toEqual({ phase: "over" });
  });

  it("waits at a question with what there is to answer, in the order the script has it", () => {
    const ops = compileTalk(OFFER);
    const one = first(ops);
    if (one.phase !== "saying") throw new Error("expected a line");
    expect(next(ops, one)).toEqual({
      phase: "asking",
      at: 1,
      who: "friend",
      text: "ほしい？",
      answers: ["ほしい", "いらない"],
    });
  });

  it("goes on from an answer with the lines under it, and then with what is under the question", () => {
    const ops = compileTalk(OFFER);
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
    expect(first(compileTalk(DEEP))).toMatchObject({ phase: "asking", at: 0 });
  });

  it("has the player ask a question that is the player's", () => {
    const ops = compileTalk([
      { kind: "ask", who: "me", text: "いい？", answers: [answer("はい"), answer("いいえ")] },
    ]);
    expect(first(ops)).toEqual({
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
      const ops = compileTalk(OFFER);
      const question = next(ops, { phase: "saying", at: 0, who: "friend", text: "やあ" });
      if (question.phase !== "asking") throw new Error("expected a question");
      expect(answered(ops, question, place)).toBe(question);
    },
  );

  it("says the same thing however often it is asked, and writes to nothing it was handed", () => {
    // Frozen all the way down, the list and the talk: a reading that kept something in either would throw.
    const ops = frozen(compileTalk(OFFER));
    const question = frozen(next(ops, { phase: "saying", at: 0, who: "friend", text: "やあ" }));
    if (question.phase !== "asking") throw new Error("expected a question");
    expect(answered(ops, question, 1)).toEqual(answered(ops, question, 1));
    expect(heard(ops, [0])).toEqual(heard(ops, [0]));
    expect(heard(ops, [1])).toEqual(heard(ops, [1]));
  });

  it("shows the key as it is given, and goes on from it as from a line", () => {
    const ops = compileTalk([give("key"), say("ありがとう", "me")]);
    const { talk, flags } = startTalk(ops, []);
    expect(talk).toEqual({ phase: "given", at: 0, flag: "key" });
    expect(flags).toEqual(["key"]);
    if (talk.phase !== "given") throw new Error("expected the key");
    expect(nextTalk(ops, talk, flags)).toEqual({
      talk: { phase: "saying", at: 1, who: "me", text: "ありがとう" },
      flags: ["key"],
    });
  });

  it("shows no mark as it is given: what is on show is what comes after it", () => {
    const ops = compileTalk([give("flag-1"), give("flag-2"), say("やあ")]);
    expect(startTalk(ops, [])).toEqual({
      talk: { phase: "saying", at: 2, who: "friend", text: "やあ" },
      flags: ["flag-1", "flag-2"],
    });
  });

  it("is over as it begins for a script that says nothing, and what it gives is given all the same", () => {
    expect(startTalk(compileTalk([give("flag-2")]), ["key"])).toEqual({
      talk: { phase: "over" },
      flags: ["key", "flag-2"],
    });
  });

  it("gives nothing that is further on in the script than the talk has come", () => {
    const ops = compileTalk(GIVING);
    expect(read(ops, [0]).flags).toEqual(["key"]);
    expect(read(ops, [1]).flags).toEqual([]);
    // The line before the key is on show, and the key has not been given yet.
    const question = first(ops);
    if (question.phase !== "asking") throw new Error("expected a question");
    expect(answerTalk(ops, question, 0, [])).toMatchObject({ talk: { text: "どうぞ" }, flags: [] });
  });

  it("reads one side of a choice where the flag has been given, and the other where it has not", () => {
    const ops = compileTalk(GIVING);
    expect(heard(ops, [0])).toEqual([
      "かぎ、いる？ [いる|いらない]",
      "どうぞ",
      KEY_SHOWN,
      "またね",
    ]);
    expect(heard(ops, [1])).toEqual(["かぎ、いる？ [いる|いらない]", "またね"]);
    expect(heard(ops, [], ["key"])).toEqual(["もう わたした", "またね"]);
    // By the flag that is asked for, and not by any other.
    expect(heard(ops, [1], ["flag-1", "flag-2"])).toEqual([
      "かぎ、いる？ [いる|いらない]",
      "またね",
    ]);
  });

  it("goes by what has been given by the time it comes to a choice, in the same talk too", () => {
    const ops = compileTalk([
      choose("flag-1", [say("まえから")], [say("まだ")]),
      give("flag-1"),
      choose("flag-1", [say("いまは")], [say("ない")]),
    ]);
    expect(heard(ops)).toEqual(["まだ", "いまは"]);
    expect(heard(ops, [], ["flag-1"])).toEqual(["まえから", "いまは"]);
  });

  it("hands back the very list it was handed until something is added, and never writes to it", () => {
    const flags = frozen<TalkFlag[]>(["key"]);
    const ops = compileTalk([say("やあ"), give("key"), say("またね"), give("flag-1")]);
    expect(startTalk(ops, flags).flags).toBe(flags);
    // The key again: it is shown again, and nothing is added.
    const again = nextTalk(ops, { phase: "saying", at: 0, who: "friend", text: "やあ" }, flags);
    expect(again.talk).toEqual({ phase: "given", at: 1, flag: "key" });
    expect(again.flags).toBe(flags);
    const over = nextTalk(ops, { phase: "saying", at: 2, who: "friend", text: "またね" }, flags);
    expect(over).toEqual({ talk: { phase: "over" }, flags: ["key", "flag-1"] });
    expect(flags).toEqual(["key"]);
    // An answer that is not there gives nothing either.
    const asking: TalkAsking = { phase: "asking", at: 0, who: "me", text: "", answers: [] };
    expect(answerTalk(ops, asking, 0, flags).flags).toBe(flags);
  });

  it("goes by where the reading is and by nothing else the talk says", () => {
    const ops = compileTalk(OFFER);
    // What the line is said to be is not what is read from: the place is.
    const claimed: TalkSaying = { phase: "saying", at: 2, who: "me", text: "ちがう" };
    expect(next(ops, claimed)).toEqual({
      phase: "saying",
      at: 3,
      who: "me",
      text: "ありがとう",
    });
  });

  it("is over for a place that is not in the list", () => {
    const ops = compileTalk(OFFER);
    for (const at of [7, 99, -5, 0.5, Number.NaN]) {
      expect(next(ops, { phase: "saying", at, who: "friend", text: "" })).toEqual({
        phase: "over",
      });
    }
  });

  it("stays where it is when what is at the question's place is not a question", () => {
    const ops = compileTalk(OFFER);
    const claimed: TalkAsking = {
      phase: "asking",
      at: 0,
      who: "friend",
      text: "",
      answers: ["あ"],
    };
    expect(answered(ops, claimed, 0)).toBe(claimed);
  });

  it("ends for a list that jumps backwards, which `compileTalk` never makes", () => {
    const round: TalkOp[] = [
      { op: "jump", to: 2 },
      { op: "say", who: "friend", text: "ここには こない" },
      { op: "jump", to: 0 },
    ];
    expect(first(round)).toEqual({ phase: "over" });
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

describe("the list a script is laid out as", () => {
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

  /** What `read` returns, read off the script as it is written, and the answers that were given on the way. */
  function told(script: readonly TalkLine[], pick: () => number, had: readonly TalkFlag[]) {
    const shown: string[] = [];
    const picks: number[] = [];
    let flags = had;
    const go = (lines: readonly TalkLine[]): void => {
      for (const line of lines) {
        if (line.kind === "say") shown.push(line.text);
        if (line.kind === "give") {
          if (!flags.includes(line.flag)) flags = [...flags, line.flag];
          if (line.flag === "key") shown.push(KEY_SHOWN);
        }
        if (line.kind === "if") go(flags.includes(line.flag) ? line.yes : line.no);
        if (line.kind === "ask") {
          shown.push(`${line.text} [${line.answers.map((each) => each.text).join("|")}]`);
          const place = Math.floor(pick() * line.answers.length);
          picks.push(place);
          go(line.answers[place]?.after ?? []);
        }
      }
    };
    go(script);
    return { shown, flags, picks };
  }

  it("reads as the script is written: two thousand of them, of every kind of line, up to three deep", () => {
    const random = numbers(18);
    const upTo = (n: number): number => Math.floor(random() * n);
    const flag = (): TalkFlag => TALK_FLAGS[upTo(TALK_FLAGS.length)] ?? "key";
    let named = 0;
    const lines = (depth: number): TalkLine[] =>
      Array.from({ length: upTo(4) }, () => {
        const roll = upTo(depth < TALK_LIMITS.maxDepth ? 4 : 2);
        if (roll === 0) return say(`${named++}`);
        if (roll === 1) return give(flag());
        if (roll === 2) return choose(flag(), lines(depth + 1), lines(depth + 1));
        const answers = Array.from({ length: 2 + upTo(2) }, () =>
          answer(`${named++}`, ...lines(depth + 1)),
        );
        return ask(`${named++}`, ...answers);
      });

    const seen = { questions: 0, keys: 0, longest: 0 };
    for (let i = 0; i < 2000; i++) {
      const script = lines(0);
      const had = TALK_FLAGS.filter(() => random() < 0.3);
      const { shown, flags, picks } = told(script, random, had);
      expect(read(compileTalk(script), picks, had)).toEqual({ shown, flags });
      seen.questions += picks.length;
      seen.keys += shown.filter((each) => each === KEY_SHOWN).length;
      seen.longest = Math.max(seen.longest, shown.length);
    }
    // They were not all short, or all of one kind.
    expect(seen.questions).toBeGreaterThan(500);
    expect(seen.keys).toBeGreaterThan(300);
    expect(seen.longest).toBeGreaterThan(8);
  });
});

describe("the phase of a talk", () => {
  const ops = compileTalk(OFFER);

  it("is in its type: a line and the key are gone on from, and only a question is answered", () => {
    // Nothing in this function runs. It is here for `tsc`, which fails on a
    // `@ts-expect-error` with nothing to suppress: if a talk that is over
    // could be gone on from, or a line answered, the build stops here.
    const attempts = (
      saying: TalkSaying,
      asking: TalkAsking,
      given: TalkGiven,
      over: TalkOver,
      whichever: Talk,
    ): void => {
      nextTalk(ops, saying, []);
      nextTalk(ops, given, []);
      answerTalk(ops, asking, 0, []);
      // @ts-expect-error — a talk that is over has no next line
      nextTalk(ops, over, []);
      // @ts-expect-error — a talk that is over has nothing to answer
      answerTalk(ops, over, 0, []);
      // @ts-expect-error — a question is answered, not gone on from
      nextTalk(ops, asking, []);
      // @ts-expect-error — a line has no answers to pick from
      answerTalk(ops, saying, 0, []);
      // @ts-expect-error — nor has the key that is given
      answerTalk(ops, given, 0, []);
      // @ts-expect-error — a talk has to be looked at before it is gone on from
      nextTalk(ops, whichever, []);
      // @ts-expect-error — and before it is answered
      answerTalk(ops, whichever, 0, []);
      // @ts-expect-error — a mark is not shown as it is given: only the key is
      given.flag = "flag-1";
    };
    expect(attempts).toBeTypeOf("function");
  });

  it("is told apart by looking: what comes back is one of the four", () => {
    const { talk } = startTalk(ops, []);
    // Narrowed by `phase`, each branch has what that phase has and no more.
    const seen =
      talk.phase === "saying"
        ? talk.text
        : talk.phase === "asking"
          ? talk.answers.join()
          : talk.phase === "given"
            ? talk.flag
            : "nothing";
    expect(seen).toBe("やあ");
  });
});
