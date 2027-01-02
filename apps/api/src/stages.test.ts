import { describe, expect, it } from "vitest";

import { SAMPLE_STAGE_ID, STAGE_LIMITS, TALK_LIMITS, checkStage } from "@mba/core";
import type { Position, StageDesign, StageTileKind, TalkLine } from "@mba/core";
import { stages } from "@mba/db";

import { LOCAL_USER_ID } from "./auth.js";
import { SAMPLE_STAGE } from "./sample-stage.js";
import { makeStage } from "./stages.js";
import { giveAway, setup } from "./testing.js";
import type { TestApp as App } from "./testing.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const KIND_OF: Readonly<Record<string, StageTileKind>> = {
  "#": "ground",
  B: "block",
  "*": "star",
  "^": "spike",
  D: "door",
};

/**
 * A stage from a picture, one letter a square, as the one that comes with
 * the game is drawn: `S` is where the run starts, `G` where it ends and `E`
 * where an enemy starts.
 */
function drawn(name: string, picture: readonly string[]): StageDesign {
  const width = picture[0]?.length ?? 0;
  const letters = picture.flatMap((row) => [...row]);
  const squareAt = (index: number): Position => ({
    x: index % width,
    y: Math.floor(index / width),
  });
  return {
    name,
    width,
    height: picture.length,
    tiles: letters.map((letter) => KIND_OF[letter] ?? "empty"),
    start: squareAt(letters.indexOf("S")),
    goal: squareAt(letters.indexOf("G")),
    enemies: letters.flatMap((letter, index) => (letter === "E" ? [squareAt(index)] : [])),
  };
}

/** Seven squares by four: a block, a star and a spike over flat ground, with one enemy. */
function hill(name = "やま"): StageDesign {
  return drawn(name, ["B...*..", ".......", ".S.E^G.", "#######"]);
}

/** A script with a line of each kind, and lines inside lines. */
const SCRIPT: readonly TalkLine[] = [
  {
    kind: "if",
    flag: "key",
    yes: [{ kind: "say", who: "friend", text: "とびらは あいたよ" }],
    no: [
      {
        kind: "ask",
        who: "friend",
        text: "かぎが いる？",
        answers: [
          { text: "いる", after: [{ kind: "give", flag: "key" }] },
          { text: "いらない", after: [{ kind: "say", who: "me", text: "またあとで" }] },
        ],
      },
    ],
  },
];

/** The hill with a friend on it, between the start and the enemy, who says this. */
function withFriend(script: readonly TalkLine[] = SCRIPT): StageDesign {
  return { ...hill(), friend: { at: { x: 2, y: 2 }, script } };
}

function say(text: string): TalkLine {
  return { kind: "say", who: "friend", text };
}

/** Choices inside one another, `levels` of them, with a line in the innermost. */
function choices(levels: number): TalkLine {
  let line = say("ここまで");
  for (let i = 0; i < levels; i++) line = { kind: "if", flag: "key", yes: [line], no: [] };
  return line;
}

function post(app: App, body: unknown, headers: Record<string, string> = {}) {
  return app.request("/api/stages", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Keeps a stage that is expected to be accepted, and returns its new id. */
async function keep(app: App, body: unknown): Promise<string> {
  const res = await post(app, body);
  if (res.status !== 201) throw new Error(`expected 201, got ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

type Db = ReturnType<typeof setup>["db"];

function kept(db: Db) {
  return db.select().from(stages).all();
}

/** A clock that says a second later every time it is asked. */
function ticking(from: Date): () => Date {
  let asked = 0;
  return () => new Date(from.getTime() + 1000 * asked++);
}

const THEN = new Date("2026-12-01T09:00:00Z");

// ---------------------------------------------------------------------------

describe("POST /api/stages", () => {
  it("keeps a stage that can be played, and says where to find it", async () => {
    const { app } = setup();
    const res = await post(app, hill());

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(res.headers.get("Location")).toBe(`/api/stages/${id}`);

    const read = await app.request(`/api/stages/${id}`);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({ id, mine: true, ...hill() });
  });

  it("keeps the stage it checked, column by column, stamped with the time it was kept", async () => {
    const { app, db } = setup({ now: () => THEN });
    const id = await keep(app, hill());

    expect(kept(db)).toEqual([
      {
        id,
        ownerId: LOCAL_USER_ID,
        name: "やま",
        width: 7,
        height: 4,
        tiles: JSON.stringify(hill().tiles),
        startX: 1,
        startY: 2,
        goalX: 5,
        goalY: 2,
        enemies: JSON.stringify([{ x: 3, y: 2 }]),
        friend: null,
        createdAt: THEN,
        putAwayAt: null,
      },
    ]);
  });

  it("keeps the friend on a stage with everything they say, and gives them back as they were", async () => {
    const { app, db } = setup();
    const id = await keep(app, withFriend());

    expect(await (await app.request(`/api/stages/${id}`)).json()).toEqual({
      id,
      mine: true,
      ...withFriend(),
    });
    expect(kept(db).map((row) => row.friend)).toEqual([
      JSON.stringify({ at: { x: 2, y: 2 }, script: SCRIPT }),
    ]);
  });

  it("keeps what a line says as it was typed, whatever it looks like: it is text, and nothing else", async () => {
    const { app } = setup();
    const typed = `  <b onclick="alert(1)">やあ</b> & 'ねえ' \\ </script> `;
    const id = await keep(app, withFriend([say(typed)]));
    const read = (await (await app.request(`/api/stages/${id}`)).json()) as StageDesign;
    expect(read.friend?.script).toEqual([say(typed)]);
  });

  it("keeps nothing the body carried beside the stage", async () => {
    const { app, db } = setup();
    const hostile = {
      ...hill(),
      evil: "<script>alert(1)</script>",
      start: { ...hill().start, onload: "alert(1)" },
      enemies: [{ x: 3, y: 2, d: "M0 0" }],
    };
    const id = await keep(app, hostile);

    const stored = JSON.stringify(kept(db));
    expect(stored).not.toContain("evil");
    expect(stored).not.toContain("script");
    expect(stored).not.toContain("onload");
    expect(stored).not.toContain("M0 0");
    expect(await (await app.request(`/api/stages/${id}`)).json()).toEqual({
      id,
      mine: true,
      ...hill(),
    });
  });

  it("keeps a door as it keeps any square, whether or not there is a way to open it", async () => {
    const { app } = setup();
    const gate = drawn("もん", ["..B..", "..D..", "S.D.G", "#####"]);
    const id = await keep(app, gate);
    const read = (await (await app.request(`/api/stages/${id}`)).json()) as StageDesign;
    expect(read).toEqual({ id, mine: true, ...gate });
    expect(read.tiles.filter((kind) => kind === "door")).toHaveLength(2);
  });

  it("keeps nothing the body carried beside the friend, or inside a line", async () => {
    const { app, db } = setup();
    const answers = [
      { text: "はい", after: [] },
      { text: "いいえ", after: [] },
    ];
    const script: TalkLine[] = [
      say("やあ"),
      { kind: "ask", who: "me", text: "なに？", answers },
      { kind: "give", flag: "key" },
      { kind: "if", flag: "key", yes: [], no: [] },
    ];
    const hostile = {
      ...hill(),
      friend: {
        at: { x: 2, y: 2, evil: 1 },
        skin: "evil",
        script: script.map((line) => ({
          ...line,
          style: "evil",
          ...(line.kind === "ask"
            ? { answers: answers.map((each) => ({ ...each, href: "evil" })) }
            : {}),
        })),
      },
    };
    const id = await keep(app, hostile);

    expect(JSON.stringify(kept(db))).not.toContain("evil");
    expect(await (await app.request(`/api/stages/${id}`)).json()).toEqual({
      id,
      mine: true,
      ...withFriend(script),
    });
  });

  it("decides the owner and the id on the server, whatever the body claims", async () => {
    const ids = ["the-first-stage", "the-second-stage"];
    const { app, db } = setup({ newId: () => ids.shift() ?? "none-left" });
    const claimed = { ...hill(), id: "chosen-by-the-client", ownerId: "someone-else" };

    expect(await keep(app, claimed)).toBe("the-first-stage");
    expect(await keep(app, hill("かわ"))).toBe("the-second-stage");
    expect(kept(db).map((row) => [row.id, row.ownerId])).toEqual([
      ["the-first-stage", LOCAL_USER_ID],
      ["the-second-stage", LOCAL_USER_ID],
    ]);
  });

  it("keeps a stage again as another stage: the one before is left as it was", async () => {
    const { app } = setup();
    const first = await keep(app, hill());
    const second = await keep(app, { ...hill(), goal: { x: 6, y: 2 } });

    expect(second).not.toBe(first);
    expect(await (await app.request(`/api/stages/${first}`)).json()).toEqual({
      id: first,
      mine: true,
      ...hill(),
    });
  });

  describe("keeps the largest stage there can be: the limit on the body is not what stops a stage", () => {
    const { maxWidth: width, maxHeight: height, maxEnemies, maxNameLength } = STAGE_LIMITS;
    // Ground wherever nothing has to be empty: its name is the longest a square has.
    const tiles = new Array<StageTileKind>(width * height).fill("ground");
    const enemies: Position[] = [];
    for (let x = 0; x < maxEnemies; x++) enemies.push({ x: width - 1 - x, y: height - 1 });
    const start = { x: 0, y: 1 };
    const goal = { x: 2, y: 0 };
    const at = { x: width - 1, y: height - 2 };
    for (const { x, y } of [...enemies, start, { x: 0, y: 0 }, goal, at])
      tiles[y * width + x] = "empty";
    // Every one says something: no other kind of line takes as much room for each that is counted.
    const line = say("ん".repeat(TALK_LIMITS.maxTextLength));
    const largest = {
      name: "ん".repeat(maxNameLength),
      width,
      height,
      tiles,
      start,
      goal,
      enemies,
      friend: { at, script: new Array<TalkLine>(TALK_LIMITS.maxLines).fill(line) },
    };

    it.each<[string, string]>([
      ["written as it is", JSON.stringify(largest)],
      // The same characters, as a client may send them: six bytes each.
      [
        "with every character of its texts escaped",
        JSON.stringify(largest).replaceAll("ん", "\\u3093"),
      ],
    ])("%s", async (_label, body) => {
      expect(checkStage(largest).ok).toBe(true);
      const { app } = setup();
      const length = new TextEncoder().encode(body).length;
      const res = await post(app, body, { "Content-Length": String(length) });
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      expect(await (await app.request(`/api/stages/${id}`)).json()).toEqual({
        id,
        mine: true,
        ...largest,
      });
    });
  });

  describe("rejects with 400, and keeps nothing", () => {
    const at = (x: number, y: number): Position => ({ x, y });

    it.each<[string, Partial<StageDesign>, Record<string, unknown>]>([
      ["a name that is only spaces", { name: "   " }, { kind: "bad_name" }],
      ["no width", { width: 0 }, { kind: "bad_size", width: 0, height: 4 }],
      [
        "a square too few",
        { tiles: hill().tiles.slice(1) },
        { kind: "bad_tile_count", got: 27, expected: 28 },
      ],
      ["a start in the ground", { start: at(1, 3) }, { kind: "bad_start", start: at(1, 3) }],
      ["a goal where the run starts", { goal: at(1, 2) }, { kind: "bad_goal", goal: at(1, 2) }],
      [
        "an enemy more than a stage may have",
        { enemies: new Array<Position>(STAGE_LIMITS.maxEnemies + 1).fill(at(3, 2)) },
        {
          kind: "too_many_enemies",
          got: STAGE_LIMITS.maxEnemies + 1,
          max: STAGE_LIMITS.maxEnemies,
        },
      ],
      ["an enemy on the goal", { enemies: [at(5, 2)] }, { kind: "bad_enemy", at: at(5, 2) }],
      [
        "two enemies in one square",
        { enemies: [at(3, 2), at(3, 2)] },
        { kind: "duplicate_enemy", at: at(3, 2) },
      ],
      [
        "a friend where an enemy starts",
        { friend: { at: at(3, 2), script: SCRIPT } },
        { kind: "bad_friend", at: at(3, 2) },
      ],
      [
        "a line that says nothing",
        withFriend([say("やあ"), say("  ")]),
        { kind: "bad_talk_text", line: 2 },
      ],
      [
        "a line more than a script may have",
        withFriend(new Array<TalkLine>(TALK_LIMITS.maxLines + 1).fill(say("やあ"))),
        { kind: "too_many_talk_lines", max: TALK_LIMITS.maxLines },
      ],
      [
        "a choice inside as many others as there may be",
        withFriend([choices(TALK_LIMITS.maxDepth + 1)]),
        { kind: "talk_too_deep", max: TALK_LIMITS.maxDepth },
      ],
      [
        "a question with one answer",
        withFriend([
          {
            kind: "ask",
            who: "friend",
            text: "いいよね？",
            answers: [{ text: "はい", after: [] }],
          },
        ]),
        { kind: "bad_talk_answers", line: 1, got: 1 },
      ],
    ])("%s", async (_label, patch, error) => {
      const { app, db } = setup();
      const res = await post(app, { ...hill(), ...patch });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
      expect(kept(db)).toEqual([]);
    });

    it.each<[string, Record<string, unknown>, string]>([
      [
        "a square of a kind there is not",
        { tiles: hill().tiles.map((kind, i) => (i === 3 ? "lava" : kind)) },
        "$.tiles[3]",
      ],
      ["a stage with no goal", { goal: undefined }, "$.goal"],
      ["a start that is not two numbers", { start: { x: "1", y: 2 } }, "$.start.x"],
      ["enemies that are not a list", { enemies: { x: 3, y: 2 } }, "$.enemies"],
      ["a width that is a word", { width: "7" }, "$.width"],
      ["a friend who is nothing", { friend: null }, "$.friend"],
      ["a friend without a script", { friend: { at: at(2, 2) } }, "$.friend.script"],
      [
        "a line of a kind there is not",
        { friend: { at: at(2, 2), script: [say("やあ"), { kind: "sing", text: "ら" }] } },
        "$.friend.script[1].kind",
      ],
      [
        "a line said by somebody there is not",
        { friend: { at: at(2, 2), script: [{ kind: "say", who: "enemy", text: "やあ" }] } },
        "$.friend.script[0].who",
      ],
      [
        "a line whose text is not text",
        { friend: { at: at(2, 2), script: [{ kind: "say", who: "me", text: ["やあ"] }] } },
        "$.friend.script[0].text",
      ],
      [
        "something given that there is not",
        { friend: { at: at(2, 2), script: [{ kind: "give", flag: "sword" }] } },
        "$.friend.script[0].flag",
      ],
      [
        "an answer that does not say what comes after it",
        {
          friend: {
            at: at(2, 2),
            script: [{ kind: "ask", who: "me", text: "いい？", answers: [{ text: "はい" }] }],
          },
        },
        "$.friend.script[0].answers[0].after",
      ],
    ])("%s", async (_label, patch, where) => {
      const { app, db } = setup();
      const res = await post(app, { ...hill(), ...patch });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "malformed", at: where } });
      expect(kept(db)).toEqual([]);
    });

    it("a script as deep as fits in a body: it is not followed all the way down", async () => {
      const { app, db } = setup();
      const [open, close] = [`{"kind":"if","flag":"key","no":[],"yes":[`, "]}"];
      const nested = (levels: number): string =>
        JSON.stringify(withFriend([])).replace(
          `"script":[]`,
          `"script":[${open.repeat(levels)}${close.repeat(levels)}]`,
        );
      // Each level is as long as the next. One more, and the body would be over the limit.
      const room = 48 * 1024 - nested(0).length;
      const deepest = nested(Math.floor(room / (open.length + close.length)));

      const res = await post(app, deepest, { "Content-Length": String(deepest.length) });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: { kind: "malformed", at: `$.friend.script[0]${".yes[0]".repeat(4)}.kind` },
      });
      expect(kept(db)).toEqual([]);
    });

    it("a JSON body that is not a stage", async () => {
      const { app } = setup();
      const res = await post(app, "null");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "malformed", at: "$" } });
    });

    it("a body that is not JSON", async () => {
      const { app, db } = setup();
      const res = await post(app, "{ not json");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "bad_json" } });
      expect(kept(db)).toEqual([]);
    });
  });

  it("answers 413 for a body over the limit, without parsing it", async () => {
    const max = 48 * 1024;
    const oversized = JSON.stringify({ ...hill(), junk: "x".repeat(max) });

    const { app, db } = setup();
    const res = await post(app, oversized, { "Content-Length": String(oversized.length) });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: { kind: "body_too_large", max } });
    expect(kept(db)).toEqual([]);
  });
});

describe("keeping a stage, as a decision", () => {
  it("is one change, under an id the world gave, for whoever asked", () => {
    const decided = makeStage({ newId: () => "a-stage" }, LOCAL_USER_ID, hill());
    expect(decided).toEqual({
      ok: true,
      value: {
        answer: { id: "a-stage" },
        changes: [{ kind: "stage_made", id: "a-stage", ownerId: LOCAL_USER_ID, stage: hill() }],
      },
    });
  });

  it("is a refusal and no change for a stage that cannot be played, and uses up no id", () => {
    let asked = 0;
    const decided = makeStage(
      { newId: () => `stage-${asked++}` },
      LOCAL_USER_ID,
      hill("x".repeat(STAGE_LIMITS.maxNameLength + 1)),
    );
    expect(decided).toEqual({ ok: false, error: { kind: "bad_name" } });
    expect(asked).toBe(0);
  });
});

describe("GET /api/stages", () => {
  /** As it is on every list, whoever asks: nobody made it. */
  const SAMPLE = { id: SAMPLE_STAGE_ID, name: "みほんのステージ", mine: false, maker: null };

  it("lists the stage that comes with the game by its name, and says that nobody made it", async () => {
    const { app } = setup();
    const res = await app.request("/api/stages");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([SAMPLE]);
  });

  it("lists the stages that were made after it, the newest first, and says who made each", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const first = await keep(app, hill("いちばんめ"));
    const second = await keep(app, hill("にばんめ"));
    const third = await keep(app, hill("さんばんめ"));
    giveAway(db, "stages", second);

    expect(await (await app.request("/api/stages")).json()).toEqual([
      SAMPLE,
      { id: third, name: "さんばんめ", mine: true, maker: "プレイヤー" },
      { id: second, name: "にばんめ", mine: false, maker: "べつのひと" },
      { id: first, name: "いちばんめ", mine: true, maker: "プレイヤー" },
    ]);
  });

  it("lists stages that were kept in the same second by name", async () => {
    const { app } = setup({ now: () => THEN });
    const later = await keep(app, hill("b"));
    const earlier = await keep(app, hill("a"));

    expect(await (await app.request("/api/stages")).json()).toEqual([
      SAMPLE,
      { id: earlier, name: "a", mine: true, maker: "プレイヤー" },
      { id: later, name: "b", mine: true, maker: "プレイヤー" },
    ]);
  });
});

describe("GET /api/stages/:id", () => {
  it("answers the id that is kept for it with the stage that comes with the game", async () => {
    const { app } = setup();
    const res = await app.request(`/api/stages/${SAMPLE_STAGE_ID}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SAMPLE_STAGE);
  });

  it("answers with no friend for a stage that was kept before one could be on it", async () => {
    const { app, db } = setup();
    const { name, width, height, tiles, start, goal, enemies } = hill();
    // The row as it was written then, without a word about a friend.
    db.insert(stages)
      .values({
        id: "an-old-one",
        ownerId: LOCAL_USER_ID,
        name,
        width,
        height,
        tiles: JSON.stringify(tiles),
        startX: start.x,
        startY: start.y,
        goalX: goal.x,
        goalY: goal.y,
        enemies: JSON.stringify(enemies),
        createdAt: THEN,
      })
      .run();
    const res = await app.request("/api/stages/an-old-one");
    expect(await res.json()).toEqual({ id: "an-old-one", mine: true, ...hill() });
  });

  it("answers 404 for a stage that does not exist", async () => {
    const { app } = setup();
    const res = await app.request("/api/stages/no-such-stage");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });
  });
});
