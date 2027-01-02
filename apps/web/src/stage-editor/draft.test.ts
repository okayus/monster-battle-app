import { describe, expect, it } from "vitest";

import { STAGE_LIMITS, STAGE_TILE_KINDS, TALK_LIMITS } from "@mba/core";
import type { TalkLine } from "@mba/core";

import { VIEW_TILES } from "../stage/model.js";
import { STAGE_DRAFT } from "./draft.js";
import { BRUSHES, NEW_WIDTH, farthest, made, newStage, whyNotKept } from "./model.js";
import type { Brush, MakeEvent, Making } from "./model.js";
import { LINE_KINDS, linesIn } from "./script.js";
import type { Lines, ListPlace } from "./script.js";

const { toDraft, fromDraft } = STAGE_DRAFT;

/** Seeded PRNG. The property tests must fail reproducibly or they are noise. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SAVED_ID = "0a1b2c3d-0000-4000-8000-000000000001";

function after(state: Making, ...events: MakeEvent[]): Making {
  return events.reduce(made, state);
}

function press(brush: Brush, x: number, y: number): MakeEvent[] {
  return [
    { kind: "brush_picked", brush },
    { kind: "pressed", at: { x, y } },
  ];
}

/** A line of every kind, one inside another as deep as they go, and some that say nothing yet. */
const SCRIPT: Lines = [
  { kind: "say", who: "me", text: "だれ？" },
  {
    kind: "if",
    flag: "flag-1",
    yes: [{ kind: "say", who: "friend", text: "" }],
    no: [
      {
        kind: "ask",
        who: "friend",
        text: "ほしい？",
        answers: [
          { text: "うん", after: [{ kind: "give", flag: "key" }] },
          { text: " ", after: [{ kind: "if", flag: "key", yes: [], no: [] }] },
        ],
      },
    ],
  },
];

/** A stage that is being mended, with something of everything on it, and the view slid along. */
function busy(): Making {
  const state = after(
    newStage(),
    ...press("enemy", 12, 9),
    ...press("enemy", 9, 9),
    ...press("door", 14, 9),
    ...press("star", 5, 4),
    ...press("friend", 7, 9),
    { kind: "widened" },
    ...press("spike", 33, 9),
    { kind: "looked_at", from: 11 },
    { kind: "named", name: "  やま " },
  );
  const friend = { at: { x: 7, y: 9 }, script: SCRIPT };
  return { ...state, keeping: { id: SAVED_ID }, stage: { ...state.stage, friend } };
}

/** The editor that is opened on what was written out of one. */
function reopened(state: Making): Making | null {
  const text = toDraft(state);
  return text === null ? null : fromDraft(text);
}

/** What `busy()` is written out as, with some of it written over: of the editor, and of the stage. */
function written(over: Record<string, unknown>, stage: Record<string, unknown> = {}): string {
  const kept = JSON.parse(toDraft(busy()) ?? "") as Record<string, unknown>;
  return JSON.stringify({ ...kept, stage: { ...busy().stage, ...stage }, ...over });
}

/** `busy()` with the friend saying something else. */
function saying(script: unknown): string {
  return written({}, { friend: { at: { x: 7, y: 9 }, script } });
}

const say = (text: string): TalkLine => ({ kind: "say", who: "friend", text });

/** So many choices, one inside another. */
function nested(deep: number): unknown {
  let script: unknown = [];
  for (let n = 0; n < deep; n++) script = [{ kind: "if", flag: "key", yes: script, no: [] }];
  return script;
}

describe("the stage kept while the page is closed", () => {
  it("is the editor as it was left", () => {
    expect(reopened(busy())).toEqual(busy());
    expect(reopened(newStage())).toEqual(newStage());
  });

  it("is kept with no name, and with lines nobody has written yet", () => {
    const state = after(busy(), { kind: "named", name: "" });
    expect(whyNotKept(state)).toBe("bad_name");
    expect(reopened(state)).toEqual(state);
    expect(whyNotKept({ ...state, name: "やま" })).toBe("bad_talk_text");
  });

  it("shows as much of the stage as there is room for, and not what there was room for", () => {
    const narrow = after(busy(), { kind: "fitted", columns: 6 }, { kind: "looked_at", from: 34 });
    expect(narrow).toMatchObject({ across: 6, from: 34 });
    // Until it is measured the view is as wide as it gets, and does not look past the end.
    const width = NEW_WIDTH + 8;
    expect(reopened(narrow)).toMatchObject({ across: VIEW_TILES, from: width - VIEW_TILES });
  });

  it("is read back as it was written, whatever was done to it", () => {
    const rand = mulberry32(19);
    const upTo = (n: number) => Math.floor(rand() * n);
    const pick = <T>(from: readonly T[]): T => from[upTo(from.length)] as T;
    const list = (): ListPlace =>
      Array.from({ length: upTo(4) }, () => ({ line: upTo(3), under: pick([0, 1, "yes", "no"]) }));
    let scripted = 0;
    for (let round = 0; round < 80; round++) {
      let state = made(newStage(), { kind: "named", name: pick(["", " a ", "なまえ"]) });
      state = after(state, ...press("friend", 5, 5));
      for (let step = 0; step < 60; step++) {
        const at = { list: list(), line: upTo(3) };
        const events: MakeEvent[] = [
          { kind: "brush_picked", brush: pick(BRUSHES) },
          { kind: "pressed", at: { x: upTo(state.stage.width), y: upTo(state.stage.height) } },
          { kind: "looked_at", from: upTo(state.stage.width) },
          {
            kind: "script_edited",
            edit: { kind: "line_added", to: list(), what: pick(LINE_KINDS) },
          },
          { kind: "script_edited", edit: { kind: "answer_added", at } },
          {
            kind: "script_edited",
            edit: { kind: "text_typed", at, text: pick(["", " ", "やあ"]) },
          },
          {
            kind: "script_edited",
            edit: { kind: "speaker_picked", at, who: pick(["me", "friend"]) },
          },
          pick<MakeEvent>([{ kind: "widened" }, { kind: "narrowed" }]),
        ];
        state = made(state, pick(events));
      }
      scripted = Math.max(scripted, linesIn(state.stage.friend?.script ?? []));
      expect(reopened(state)).toEqual(state);
    }
    // There was something to read back.
    expect(scripted).toBeGreaterThan(10);
  });

  it("is as large as a stage and a script may be", () => {
    const { maxWidth, maxHeight } = STAGE_LIMITS;
    const stage = {
      width: maxWidth,
      height: maxHeight,
      tiles: Array.from({ length: maxWidth * maxHeight }, () => "empty" as const),
      start: { x: 0, y: 1 },
      goal: { x: 1, y: 0 },
      enemies: Array.from({ length: STAGE_LIMITS.maxEnemies }, (_, x) => ({ x: x + 2, y: 0 })),
      friend: {
        at: { x: 0, y: 2 },
        script: Array.from({ length: TALK_LIMITS.maxLines }, () =>
          say("あ".repeat(TALK_LIMITS.maxTextLength)),
        ),
      },
    };
    const state = { ...newStage(), stage };
    expect(whyNotKept(state)).toBeNull();
    expect(reopened(state)).toEqual(state);
  });

  const { stage } = busy();
  it.each([
    ["nothing", ""],
    ["half of it", (toDraft(busy()) ?? "").slice(0, 300)],
    ["not an object", "null"],
    ["a list", JSON.stringify([JSON.parse(written({}))])],
    ["no stage", written({ stage: undefined })],
    ["a stage that is a list", written({ stage: [] })],
    ["a width in words", written({}, { width: "40" })],
    ["another width than its squares have", written({}, { width: 39 })],
    ["a width that is too much", written({}, { width: 1e9 })],
    ["no squares", written({}, { tiles: null })],
    ["a square of no kind there is", written({}, { tiles: ["lava", ...stage.tiles.slice(1)] })],
    ["a start in the ground", written({}, { start: { x: 2, y: 11 } })],
    ["a start between two squares", written({}, { start: { x: 2.5, y: 9 } })],
    ["no goal", written({}, { goal: undefined })],
    ["a goal where the run starts", written({}, { goal: stage.start })],
    ["an enemy that is nowhere", written({}, { enemies: [{ x: 9 }] })],
    ["two enemies in a square", written({}, { enemies: [stage.enemies[0], stage.enemies[0]] })],
    ["a friend on the goal", written({}, { friend: { at: stage.goal, script: SCRIPT } })],
    ["a friend with nothing about them", written({}, { friend: null })],
    ["a script that is a text", saying("やあ")],
    ["a line of no kind there is", saying([{ kind: "shout", who: "friend", text: "やあ" }])],
    ["a line nobody says", saying([{ kind: "say", who: "enemy", text: "やあ" }])],
    ["a line that is a number", saying([{ kind: "say", who: "friend", text: 7 }])],
    ["a line that is too long", saying([say("あ".repeat(TALK_LIMITS.maxTextLength + 1))])],
    ["a mark there is none of", saying([{ kind: "give", flag: "flag-3" }])],
    ["a choice with one side", saying([{ kind: "if", flag: "key", yes: [] }])],
    [
      "a question with one answer",
      saying([{ ...say(""), kind: "ask", answers: [{ text: "はい", after: [] }] }]),
    ],
    [
      "an answer with nothing after it",
      saying([
        { ...say(""), kind: "ask", answers: [{ text: "はい" }, { text: "いいえ", after: [] }] },
      ]),
    ],
    [
      "more lines than a script may have",
      saying(Array.from({ length: TALK_LIMITS.maxLines + 1 }, () => say(""))),
    ],
    ["a script that goes too deep", saying(nested(TALK_LIMITS.maxDepth + 1))],
  ])("is not read out of text that holds %s", (_what, text) => {
    expect(fromDraft(text)).toBeNull();
  });

  it("is not read out of a script that goes down and down, and says so without falling over", () => {
    const deep = 200_000;
    const bottomless = `${'[{"kind":"if","flag":"key","no":[],"yes":'.repeat(deep)}[]${"}]".repeat(deep)}`;
    const text = saying("HERE").replace('"HERE"', bottomless);
    expect(fromDraft(text)).toBeNull();
    // As deep as a script may go, it is read.
    expect(fromDraft(saying(nested(TALK_LIMITS.maxDepth)))).not.toBeNull();
  });

  it.each<[Record<string, unknown>, Partial<Making>]>([
    [{ mending: undefined }, { keeping: { id: null } }],
    [{ mending: 7 }, { keeping: { id: null } }],
    [{ mending: "../skins/abc" }, { keeping: { id: null } }],
    [{ name: 7 }, { name: "" }],
    [{ name: "x".repeat(100) }, { name: "x".repeat(STAGE_LIMITS.maxNameLength) }],
    [{ brush: "lava" }, { brush: "ground" }],
    [{ brush: undefined }, { brush: "ground" }],
    [{ from: -5 }, { from: 0 }],
    [{ from: 1000 }, { from: 24 }],
    [{ from: "8" }, { from: 0 }],
  ])("takes %j for nothing, and opens the rest", (over, instead) => {
    expect(fromDraft(written(over))).toEqual({ ...busy(), ...instead });
  });

  it("is a stage that can be played, or none, whatever became of the text", () => {
    const rand = mulberry32(7);
    const upTo = (n: number) => Math.floor(rand() * n);
    const junk = [null, -1, 0, 0.5, 1e9, "", "say", "key", true, [], {}, [[]], { x: 1, y: 1 }];
    /** Something in here, however deep, is something else. */
    const spoiled = (value: unknown): unknown => {
      if (typeof value !== "object" || value === null || rand() < 0.15)
        return junk[upTo(junk.length)];
      const keys = Object.keys(value);
      if (keys.length === 0) return junk[upTo(junk.length)];
      const key = keys[upTo(keys.length)] ?? "";
      const inner = spoiled((value as Record<string, unknown>)[key]);
      const copy = structuredClone(value) as Record<string, unknown>;
      copy[key] = inner;
      return copy;
    };
    let opened = 0;
    for (let round = 0; round < 3000; round++) {
      const state = fromDraft(JSON.stringify(spoiled(JSON.parse(written({})))));
      if (state === null) continue;
      opened++;
      expect([null, "bad_name", "bad_talk_text"]).toContain(whyNotKept(state));
      expect(BRUSHES).toContain(state.brush);
      expect(state.from).toBeGreaterThanOrEqual(0);
      expect(state.from).toBeLessThanOrEqual(farthest(state));
      expect(state.stage.tiles.every((kind) => STAGE_TILE_KINDS.includes(kind))).toBe(true);
      expect(linesIn(state.stage.friend?.script ?? [])).toBeLessThanOrEqual(TALK_LIMITS.maxLines);
    }
    // Some of it did not matter, and some of it did.
    expect(opened).toBeGreaterThan(300);
    expect(opened).toBeLessThan(2700);
  });
});
