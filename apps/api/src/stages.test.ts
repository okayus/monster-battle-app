import { describe, expect, it } from "vitest";

import { SAMPLE_STAGE_ID, STAGE_LIMITS, checkStage } from "@mba/core";
import type { Position, StageDesign, StageTileKind } from "@mba/core";
import { stages } from "@mba/db";

import { LOCAL_USER_ID } from "./auth.js";
import { SAMPLE_STAGE } from "./sample-stage.js";
import { makeStage } from "./stages.js";
import { setup } from "./testing.js";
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
    expect(await read.json()).toEqual({ id, ...hill() });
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
        createdAt: THEN,
      },
    ]);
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
    expect(await (await app.request(`/api/stages/${id}`)).json()).toEqual({ id, ...hill() });
  });

  it("keeps a door as it keeps any square, whether or not there is a way to open it", async () => {
    const { app } = setup();
    const gate = drawn("もん", ["..B..", "..D..", "S.D.G", "#####"]);
    const id = await keep(app, gate);
    const read = (await (await app.request(`/api/stages/${id}`)).json()) as StageDesign;
    expect(read).toEqual({ id, ...gate });
    expect(read.tiles.filter((kind) => kind === "door")).toHaveLength(2);
  });

  it("keeps no friend yet: what the body says of one is dropped, and the stage is kept without", async () => {
    const { app, db } = setup();
    // One that would pass, and one that stands where nothing may: neither is looked at.
    for (const at of [
      { x: 2, y: 2 },
      { x: -1, y: 99 },
    ]) {
      const friend = { at, script: [{ kind: "say", who: "friend", text: "こんにちは" }] };
      const id = await keep(app, { ...hill(), friend });
      expect(await (await app.request(`/api/stages/${id}`)).json()).toEqual({ id, ...hill() });
    }
    expect(JSON.stringify(kept(db))).not.toContain("こんにちは");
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
      ...hill(),
    });
  });

  it("keeps the largest stage there can be: the limit on the body is not what stops a stage", async () => {
    const { maxWidth: width, maxHeight: height, maxEnemies, maxNameLength } = STAGE_LIMITS;
    // Ground wherever nothing has to be empty: its name is the longest a square has.
    const tiles = new Array<StageTileKind>(width * height).fill("ground");
    const enemies: Position[] = [];
    for (let x = 0; x < maxEnemies; x++) enemies.push({ x: width - 1 - x, y: height - 1 });
    const start = { x: 0, y: 1 };
    const goal = { x: 2, y: 0 };
    for (const { x, y } of [...enemies, start, { x: 0, y: 0 }, goal])
      tiles[y * width + x] = "empty";
    const largest = {
      name: "ん".repeat(maxNameLength),
      width,
      height,
      tiles,
      start,
      goal,
      enemies,
    };
    expect(checkStage(largest).ok).toBe(true);

    const { app } = setup();
    const id = await keep(app, largest);
    expect(await (await app.request(`/api/stages/${id}`)).json()).toEqual({ id, ...largest });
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
    ])("%s", async (_label, patch, where) => {
      const { app, db } = setup();
      const res = await post(app, { ...hill(), ...patch });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "malformed", at: where } });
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
    const max = 32 * 1024;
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
  it("lists the stage that comes with the game, by its id and its name alone", async () => {
    const { app } = setup();
    const res = await app.request("/api/stages");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: SAMPLE_STAGE_ID, name: "みほんのステージ" }]);
  });

  it("lists the stages that were made after it, the newest first", async () => {
    const { app } = setup({ now: ticking(THEN) });
    const first = await keep(app, hill("いちばんめ"));
    const second = await keep(app, hill("にばんめ"));
    const third = await keep(app, hill("さんばんめ"));

    expect(await (await app.request("/api/stages")).json()).toEqual([
      { id: SAMPLE_STAGE_ID, name: "みほんのステージ" },
      { id: third, name: "さんばんめ" },
      { id: second, name: "にばんめ" },
      { id: first, name: "いちばんめ" },
    ]);
  });

  it("lists stages that were kept in the same second by name", async () => {
    const { app } = setup({ now: () => THEN });
    const later = await keep(app, hill("b"));
    const earlier = await keep(app, hill("a"));

    expect(await (await app.request("/api/stages")).json()).toEqual([
      { id: SAMPLE_STAGE_ID, name: "みほんのステージ" },
      { id: earlier, name: "a" },
      { id: later, name: "b" },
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

  it("answers 404 for a stage that does not exist", async () => {
    const { app } = setup();
    const res = await app.request("/api/stages/no-such-stage");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });
  });
});
