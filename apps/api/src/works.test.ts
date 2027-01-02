import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { CAST_ROLES, SAMPLE_STAGE_ID, WORK_LIMITS, checkWork } from "@mba/core";
import type { KeptWork, Listed, WorkDesign } from "@mba/core";
import { workMaps, workStages, works } from "@mba/db";

import { LOCAL_USER_ID } from "./auth.js";
import { OTHER, counted, giveAway, keep, send, setup, smallStage, stagesIn } from "./testing.js";
import type { TestApp as App } from "./testing.js";
import { changeWork, makeWork } from "./works.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Db = ReturnType<typeof setup>["db"];

/** Four skins that ship with the game: what a work can point at without anything being drawn. */
const [MOSS, DROP, ROCK, PLAYER] = [
  "species-moss",
  "species-drop",
  "species-rock",
  "player-default",
] as const;

const keepStage = (app: App, name: string) => keep(app, "/api/stages", smallStage(name));
const keepWork = (app: App, work: WorkDesign) => keep(app, "/api/works", work);

async function readWork(app: App, id: string): Promise<KeptWork> {
  const res = await app.request(`/api/works/${id}`);
  if (res.status !== 200) throw new Error(`expected 200, got ${res.status}`);
  return (await res.json()) as KeptWork;
}

/** A work with everything there is to say about one, over these stages. */
function workOf(stageIds: readonly string[], overrides: Partial<WorkDesign> = {}): WorkDesign {
  return {
    name: "はじめてのぼうけん",
    cast: {
      skins: { me: ROCK, enemy: DROP, friend: MOSS },
      names: { me: "ぼく", friend: "はかせ" },
    },
    places: { kind: "stages", stageIds },
    ...overrides,
  };
}

const NOBODY: WorkDesign["cast"] = { skins: {}, names: {} };

/** Everything the three tables hold, to be compared with what they held before. */
function kept(db: Db) {
  return {
    works: db.select().from(works).all(),
    stages: db.select().from(workStages).all(),
    maps: db.select().from(workMaps).all(),
  };
}

/** The stages of a work, in the order they are played. */
const stagesOf = async (app: App, id: string) => stagesIn(await readWork(app, id));

/** A clock that says a second later every time it is asked. */
function ticking(from: Date): () => Date {
  let asked = 0;
  return () => new Date(from.getTime() + 1000 * asked++);
}

const THEN = new Date("2026-12-27T09:00:00Z");

// ---------------------------------------------------------------------------

describe("POST /api/works", () => {
  it("keeps a work, and says where to find it", async () => {
    const { app } = setup();
    const [hill, river] = [await keepStage(app, "やま"), await keepStage(app, "かわ")];
    const res = await send(app, "POST", "/api/works", workOf([river, hill]));

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(res.headers.get("Location")).toBe(`/api/works/${id}`);

    // The stages come back in the order they were put in, each with what it is called.
    expect(await readWork(app, id)).toEqual({
      id,
      name: "はじめてのぼうけん",
      mine: true,
      cast: {
        skins: { me: ROCK, enemy: DROP, friend: MOSS },
        names: { me: "ぼく", friend: "はかせ" },
      },
      places: {
        kind: "stages",
        stages: [
          { id: river, name: "かわ" },
          { id: hill, name: "やま" },
        ],
      },
    });
  });

  it("keeps ids and names and nothing else, stamped with the time it was kept", async () => {
    const { app, db } = setup({ now: () => THEN });
    const hill = await keepStage(app, "やま");
    const id = await keepWork(app, workOf([hill]));

    expect(kept(db)).toEqual({
      works: [
        {
          id,
          ownerId: LOCAL_USER_ID,
          name: "はじめてのぼうけん",
          meSkinId: ROCK,
          meName: "ぼく",
          enemySkinId: DROP,
          friendSkinId: MOSS,
          friendName: "はかせ",
          partnerSpeciesId: null,
          updatedAt: THEN,
          putAwayAt: null,
        },
      ],
      stages: [{ workId: id, position: 0, stageId: hill }],
      maps: [],
    });
  });

  it("keeps a work that says nothing of its cast, and says nothing of it back", async () => {
    const { app } = setup();
    const id = await keepWork(app, workOf([await keepStage(app, "やま")], { cast: NOBODY }));
    expect((await readWork(app, id)).cast).toEqual({ skins: {}, names: {} });
  });

  it.each(CAST_ROLES)(
    "keeps a picture for %s alone, and mixes it up with nobody's",
    async (role) => {
      const { app } = setup();
      const cast = { skins: { [role]: PLAYER }, names: {} };
      const id = await keepWork(app, workOf([await keepStage(app, "やま")], { cast }));
      expect((await readWork(app, id)).cast).toEqual(cast);
    },
  );

  it.each(["me", "friend"])("keeps a name for %s alone", async (who) => {
    const { app } = setup();
    // As it was typed: it is text, and nothing else.
    const cast = { skins: {}, names: { [who]: " <b>&'\\" } };
    const id = await keepWork(app, workOf([await keepStage(app, "やま")], { cast }));
    expect((await readWork(app, id)).cast).toEqual(cast);
  });

  it("keeps the same stage at as many places as it was put", async () => {
    const { app } = setup();
    const [hill, river] = [await keepStage(app, "やま"), await keepStage(app, "かわ")];
    const id = await keepWork(app, workOf([hill, river, hill, hill]));
    expect((await stagesOf(app, id)).map((stage) => stage.name)).toEqual([
      "やま",
      "かわ",
      "やま",
      "やま",
    ]);
  });

  it("keeps two works made of the same things apart", async () => {
    const { app } = setup();
    const hill = await keepStage(app, "やま");
    const first = await keepWork(app, workOf([hill]));
    const second = await keepWork(app, workOf([hill, hill], { name: "にばんめ" }));
    expect(await stagesOf(app, first)).toHaveLength(1);
    expect(await stagesOf(app, second)).toHaveLength(2);
  });

  it("keeps nothing the body carried beside the work, and decides the owner and the id itself", async () => {
    const { app, db } = setup({ newId: () => "the-only-id" });
    const hill = await keepStage(app, "やま");
    const work = workOf([hill]);
    const id = await keep(app, "/api/works", {
      ...work,
      id: "evil",
      ownerId: "evil",
      mine: "evil",
      cast: {
        skins: { ...work.cast.skins, evil: "evil" },
        names: { ...work.cast.names, enemy: "evil" },
        evil: "evil",
      },
    });

    expect(id).toBe("the-only-id");
    expect(JSON.stringify(kept(db))).not.toContain("evil");
    expect(kept(db).works.map((row) => row.ownerId)).toEqual([LOCAL_USER_ID]);
  });

  it("lets a work point at a skin that has been retired: a picture is there for whoever asks for it by id", async () => {
    const { app } = setup();
    const hill = await keepStage(app, "やま");
    const drawn = await keep(app, "/api/skins", {
      ...((await (await app.request(`/api/skins/${PLAYER}/source`)).json()) as object),
      name: "かいたえ",
    });
    const retired = await send(app, "PUT", `/api/admin/skins/${drawn}/retired`, { retired: true });
    expect(retired.status).toBe(200);

    const id = await keepWork(app, workOf([hill], { cast: { skins: { me: drawn }, names: {} } }));
    expect((await readWork(app, id)).cast.skins).toEqual({ me: drawn });
    expect((await app.request(`/api/skins/${drawn}`)).status).toBe(200);
  });

  describe("keeps the largest work there can be: the limit on the body is not what stops one", () => {
    it.each<[string, (text: string) => string]>([
      ["written as it is", (text) => text],
      // The same characters, as a client may send them: six bytes each.
      ["with every character of its names escaped", (text) => text.replaceAll("ん", "\\u3093")],
    ])("%s", async (_label, written) => {
      const { app } = setup();
      const hill = await keepStage(app, "やま");
      const drawn = await keep(
        app,
        "/api/skins",
        await (await app.request(`/api/skins/${PLAYER}/source`)).json(),
      );
      const long = "ん".repeat(WORK_LIMITS.maxCastNameLength);
      const largest: WorkDesign = {
        name: "ん".repeat(WORK_LIMITS.maxNameLength),
        cast: {
          skins: { me: drawn, enemy: drawn, friend: drawn },
          names: { me: long, friend: long },
        },
        places: {
          kind: "stages",
          stageIds: new Array<string>(WORK_LIMITS.maxStages).fill(hill),
        },
      };
      expect(checkWork(largest).ok).toBe(true);

      const body = written(JSON.stringify(largest));
      const length = new TextEncoder().encode(body).length;
      const res = await send(app, "POST", "/api/works", body, { "Content-Length": `${length}` });
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      expect(await readWork(app, id)).toMatchObject({ name: largest.name, cast: largest.cast });
    });
  });
});

/** What a work may be refused for, however it is sent. `hill` is the id of a stage that is there. */
const REFUSED: [string, (hill: string) => unknown, Record<string, unknown>][] = [
  ["a name that is only spaces", (hill) => workOf([hill], { name: "  " }), { kind: "bad_name" }],
  [
    "a friend who is called nothing",
    (hill) => workOf([hill], { cast: { skins: {}, names: { friend: "" } } }),
    { kind: "bad_cast_name", who: "friend" },
  ],
  [
    "a work with no stage",
    () => workOf([]),
    { kind: "bad_stage_count", got: 0, min: 1, max: WORK_LIMITS.maxStages },
  ],
  [
    "a stage more than a work may have",
    (hill) => workOf(new Array<string>(WORK_LIMITS.maxStages + 1).fill(hill)),
    {
      kind: "bad_stage_count",
      got: WORK_LIMITS.maxStages + 1,
      min: 1,
      max: WORK_LIMITS.maxStages,
    },
  ],
  [
    "a stage that is not there, after one that is",
    (hill) => workOf([hill, "nowhere"]),
    { kind: "unknown_stage", stageId: "nowhere" },
  ],
  [
    "the stage that comes with the game, which is not a row to point at",
    (hill) => workOf([hill, SAMPLE_STAGE_ID]),
    { kind: "unknown_stage", stageId: SAMPLE_STAGE_ID },
  ],
  ...CAST_ROLES.map((role): (typeof REFUSED)[number] => [
    `a skin that is not there, for ${role}`,
    (hill) => workOf([hill], { cast: { skins: { [role]: "nothing" }, names: {} } }),
    { kind: "unknown_skin", skinId: "nothing" },
  ]),
  [
    "a cast that is not there",
    (hill) => ({ ...workOf([hill]), cast: undefined }),
    { kind: "malformed", at: "$.cast" },
  ],
  [
    "a skin that is a number",
    (hill) => ({ ...workOf([hill]), cast: { skins: { enemy: 1 }, names: {} } }),
    { kind: "malformed", at: "$.cast.skins.enemy" },
  ],
  // Nobody chosen is said by leaving them out. There is one way to say it.
  [
    "nobody, as null",
    (hill) => ({ ...workOf([hill]), cast: { skins: { me: null }, names: {} } }),
    { kind: "malformed", at: "$.cast.skins.me" },
  ],
  [
    "stages that are not a list of ids",
    (hill) => ({ ...workOf([hill]), places: { kind: "stages", stageIds: [{ id: hill }] } }),
    { kind: "malformed", at: "$.places.stageIds[0]" },
  ],
  [
    "a work that does not say where it is played",
    (hill) => ({ ...workOf([hill]), places: undefined }),
    { kind: "malformed", at: "$.places" },
  ],
  [
    "a work that is of neither stages nor maps",
    (hill) => ({ ...workOf([hill]), places: { kind: "rooms", stageIds: [hill] } }),
    { kind: "malformed", at: "$.places.kind" },
  ],
  // The way a work was sent before there were two kinds of it.
  [
    "stages beside the work, and not in it",
    (hill) => ({ ...workOf([hill]), places: undefined, stageIds: [hill] }),
    { kind: "malformed", at: "$.places" },
  ],
  ["a body that is not JSON", () => "{ not json", { kind: "bad_json" }],
];

describe.each(["POST", "PUT"])("a %s of a work", (method) => {
  it.each(REFUSED)("rejects with 400, and changes nothing, for %s", async (_label, body, error) => {
    const { app, db } = setup();
    const hill = await keepStage(app, "やま");
    const id = await keepWork(app, workOf([hill], { name: "まえからある" }));
    const before = kept(db);

    const path = method === "POST" ? "/api/works" : `/api/works/${id}`;
    const res = await send(app, method, path, body(hill));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(kept(db)).toEqual(before);
  });

  it("answers 413 for a body over the limit, without parsing it", async () => {
    const max = 4 * 1024;
    const { app, db } = setup();
    const hill = await keepStage(app, "やま");
    const id = await keepWork(app, workOf([hill]));
    const before = kept(db);

    const oversized = JSON.stringify({ ...workOf([hill], { name: "x" }), junk: "x".repeat(max) });
    const path = method === "POST" ? "/api/works" : `/api/works/${id}`;
    const headers = { "Content-Length": String(oversized.length) };
    const res = await send(app, method, path, oversized, headers);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: { kind: "body_too_large", max } });
    expect(kept(db)).toEqual(before);
  });
});

describe("PUT /api/works/:id", () => {
  it("writes over the work: its name, its cast and its stages are what was sent, and nothing of before is left", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const [hill, river, town] = [
      await keepStage(app, "やま"),
      await keepStage(app, "かわ"),
      await keepStage(app, "まち"),
    ];
    const id = await keepWork(app, workOf([hill, river, town]));
    const other = await keepWork(app, workOf([hill, river], { name: "べつのさくひん" }));
    const untouched = await readWork(app, other);
    const [madeAt] = kept(db).works.map((row) => row.updatedAt);

    const res = await send(
      app,
      "PUT",
      `/api/works/${id}`,
      workOf([town, hill], {
        name: "なおした",
        cast: { skins: { friend: PLAYER }, names: { me: "わたし" } },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id });
    expect(await readWork(app, id)).toEqual({
      id,
      name: "なおした",
      mine: true,
      cast: { skins: { friend: PLAYER }, names: { me: "わたし" } },
      places: {
        kind: "stages",
        stages: [
          { id: town, name: "まち" },
          { id: hill, name: "やま" },
        ],
      },
    });

    const [row] = db.select().from(works).where(eq(works.id, id)).all();
    expect(row?.ownerId).toBe(LOCAL_USER_ID);
    expect(row?.updatedAt.getTime()).toBeGreaterThan(madeAt?.getTime() ?? Number.NaN);
    // The one beside it, over the same stages, is as it was.
    expect(await readWork(app, other)).toEqual(untouched);
  });

  it("is safe to send again: the work is what it was after the first", async () => {
    const { app } = setup();
    const hill = await keepStage(app, "やま");
    const id = await keepWork(app, workOf([hill]));
    const next = workOf([hill, hill], { name: "なおした" });
    await send(app, "PUT", `/api/works/${id}`, next);
    const once = await readWork(app, id);
    await send(app, "PUT", `/api/works/${id}`, next);
    expect(await readWork(app, id)).toEqual(once);
  });

  it("answers 404 for a work that is not there, whatever was sent, and does not make one", async () => {
    const { app, db } = setup();
    const hill = await keepStage(app, "やま");
    for (const body of [workOf([hill]), "{ not json"]) {
      const res = await send(app, "PUT", "/api/works/nowhere", body);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: { kind: "not_found" } });
    }
    expect(kept(db).works).toEqual([]);
  });

  it("answers 403 for a work that is somebody else's, whatever was sent, and leaves it as it was", async () => {
    const { app, db } = setup();
    const hill = await keepStage(app, "やま");
    const id = await keepWork(app, workOf([hill]));
    giveAway(db, "works", id);
    const before = kept(db);

    for (const body of [workOf([hill], { name: "とった" }), "{ not json"]) {
      const res = await send(app, "PUT", `/api/works/${id}`, body);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: { kind: "forbidden" } });
    }
    expect(kept(db)).toEqual(before);
  });
});

describe("GET /api/works/:id", () => {
  it("answers 404 for a work that is not there", async () => {
    const { app } = setup();
    const res = await app.request("/api/works/nowhere");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });
  });

  it("hands out somebody else's work as it does one's own, and says that it is not", async () => {
    const { app, db } = setup();
    const id = await keepWork(app, workOf([await keepStage(app, "やま")]));
    const mine = await readWork(app, id);
    giveAway(db, "works", id);
    expect(await readWork(app, id)).toEqual({ ...mine, mine: false });
    // Whose it is instead is not said.
    expect(JSON.stringify(await readWork(app, id))).not.toContain(OTHER);
  });
});

describe("GET /api/works", () => {
  const list = async (app: App) => (await (await app.request("/api/works")).json()) as Listed[];

  it("is empty where nothing was put together: no work comes with the game", async () => {
    const { app } = setup();
    expect(await list(app)).toEqual([]);
  });

  it("lists every work by name, the last one worked on first, and says who made it", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const hill = await keepStage(app, "やま");
    const first = await keepWork(app, workOf([hill], { name: "いちばんめ" }));
    const second = await keepWork(app, workOf([hill], { name: "にばんめ" }));
    const third = await keepWork(app, workOf([hill], { name: "さんばんめ" }));
    expect((await list(app)).map((work) => work.id)).toEqual([third, second, first]);

    await send(app, "PUT", `/api/works/${first}`, workOf([hill], { name: "なおした" }));
    giveAway(db, "works", third);
    expect(await list(app)).toEqual([
      { id: first, name: "なおした", mine: true, maker: "プレイヤー" },
      { id: third, name: "さんばんめ", mine: false, maker: "べつのひと" },
      { id: second, name: "にばんめ", mine: true, maker: "プレイヤー" },
    ]);
  });

  it("lists works that were kept in the same second by name", async () => {
    const { app } = setup({ now: () => THEN, newId: counted() });
    const hill = await keepStage(app, "やま");
    for (const name of ["う", "あ", "い"]) await keepWork(app, workOf([hill], { name }));
    expect((await list(app)).map((work) => work.name)).toEqual(["あ", "い", "う"]);
  });
});

describe("keeping a work, as a decision", () => {
  it("is one change, under an id the world gave, for whoever asked", async () => {
    const { app, db } = setup();
    const work = workOf([await keepStage(app, "やま")]);
    expect(makeWork({ read: db, newId: () => "a-work" }, LOCAL_USER_ID, work)).toEqual({
      ok: true,
      value: {
        answer: { id: "a-work" },
        changes: [{ kind: "work_made", id: "a-work", ownerId: LOCAL_USER_ID, work }],
      },
    });
  });

  it("is a refusal and no change for one that points at nothing, and uses up no id", () => {
    const { db } = setup();
    let asked = 0;
    const world = { read: db, newId: () => `work-${asked++}` };
    expect(makeWork(world, LOCAL_USER_ID, workOf(["nowhere"]))).toEqual({
      ok: false,
      error: { kind: "unknown_stage", stageId: "nowhere" },
    });
    expect(asked).toBe(0);
  });

  it("asks whose a work is before it looks at what was sent", async () => {
    const { app, db } = setup();
    const id = await keepWork(app, workOf([await keepStage(app, "やま")]));
    const unread = { ok: false, error: { kind: "bad_json" } } as const;
    expect(changeWork({ read: db }, LOCAL_USER_ID, id, unread)).toEqual(unread);
    giveAway(db, "works", id);
    expect(changeWork({ read: db }, LOCAL_USER_ID, id, unread)).toEqual({
      ok: false,
      error: { kind: "forbidden" },
    });
  });
});
