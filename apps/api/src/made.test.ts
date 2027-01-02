import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { MADE, SAMPLE_STAGE_ID } from "@mba/core";
import type { KeptMap, KeptStage, KeptWork, Made, MadeThings, WorkPlay } from "@mba/core";
import { appearances, mapEncounters, maps, skins, stages, workMaps, works } from "@mba/db";
import type { Appearance } from "@mba/sprite";

import { LOCAL_USER_ID } from "./auth.js";
import { MADE_TABLES, setPutAway } from "./made.js";
import { START_MAP_ID } from "./maps.js";
import {
  counted,
  giveAway,
  keep,
  lines,
  mapsIn,
  ofMaps,
  ofStages,
  send,
  setup,
  smallMap,
  smallMonster,
  smallMove,
  smallStage,
  stagesIn,
} from "./testing.js";
import type { TestApp } from "./testing.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Db = ReturnType<typeof setup>["db"];

const THEN = new Date("2026-12-27T09:00:00Z");

/** A clock that says a second later every time it is asked. */
function ticking(from: Date): () => Date {
  let asked = 0;
  return () => new Date(from.getTime() + 1000 * asked++);
}

const INK = [{ id: "line", hex: "#26323b" }];

const drawing = (app: TestApp, name: string) => keep(app, "/api/skins", lines(name, INK));
const stage = (app: TestApp, name: string) => keep(app, "/api/stages", smallStage(name));

/** A work of one stage, which is made for it. */
async function work(app: TestApp, name: string): Promise<string> {
  const places = ofStages([await stage(app, `${name}の面`)]);
  return keep(app, "/api/works", { name, places, cast: { skins: {}, names: {} } });
}

/** Makes one of each kind, by the name the API has for it. */
const make: Record<Made, (app: TestApp, name: string) => Promise<string>> = {
  skins: drawing,
  stages: stage,
  works: work,
  maps: (app, name) => keep(app, "/api/maps", smallMap(name)),
  species: (app, name) => keep(app, "/api/species", smallMonster(name)),
  moves: (app, name) => keep(app, "/api/moves", smallMove(name)),
};

/**
 * The kinds that are read one at a time, by an id, and where. A monster and a
 * move are not: what goes on showing one of those is in made-monsters.test.ts.
 */
const READ_BY_ID = {
  skins: (id: string) => `/api/skins/${id}`,
  stages: (id: string) => `/api/stages/${id}`,
  works: (id: string) => `/api/works/${id}`,
  // The other path is for the maps that come with the game.
  maps: (id: string) => `/api/maps/${id}/design`,
} as const satisfies Partial<Record<Made, (id: string) => string>>;

const NOTHING: MadeThings = {
  skins: [],
  stages: [],
  works: [],
  maps: [],
  species: [],
  moves: [],
};

const putAway = (app: TestApp, what: Made, id: string, is = true) =>
  send(app, "PUT", `/api/${what}/${id}/put-away`, { putAway: is });

async function listMade(app: TestApp): Promise<MadeThings> {
  const res = await app.request("/api/made");
  expect(res.status).toBe(200);
  return (await res.json()) as MadeThings;
}

/** The ids on the list that is chosen from: everybody's for some kinds, and the asker's own beside the game's for others. */
async function offered(app: TestApp, what: Made): Promise<string[]> {
  const all = (await (await app.request(`/api/${what}`)).json()) as { id: string }[];
  return all.map((each) => each.id);
}

function putAwayAt(db: Db, what: Made, id: string): Date | null | undefined {
  const table = MADE_TABLES[what];
  return db.select({ at: table.putAwayAt }).from(table).where(eq(table.id, id)).get()?.at;
}

// ---------------------------------------------------------------------------

describe("GET /api/made", () => {
  it("is an empty list of each kind for whoever made nothing: what ships with the game is nobody's", async () => {
    const { app } = setup();
    expect(await listMade(app)).toEqual(NOTHING);
  });

  it("lists what the one who asks made, each kind with the last one first", async () => {
    const { app } = setup({ now: ticking(THEN) });
    const first = await drawing(app, "いぬ");
    const second = await drawing(app, "ねこ");
    const hill = await stage(app, "やま");
    const game = await keep(app, "/api/works", {
      name: "ぼうけん",
      places: ofStages([hill]),
      cast: { skins: {}, names: {} },
    });
    const bite = await make.moves(app, "ひっかく");
    const beast = await make.species(app, "つちのこ");
    const field = await make.maps(app, "のはら");
    expect(await listMade(app)).toEqual({
      skins: [
        { id: second, name: "ねこ", keptAt: "2026-12-27T09:00:01.000Z", putAway: false },
        { id: first, name: "いぬ", keptAt: "2026-12-27T09:00:00.000Z", putAway: false },
      ],
      stages: [{ id: hill, name: "やま", keptAt: "2026-12-27T09:00:02.000Z", putAway: false }],
      works: [{ id: game, name: "ぼうけん", keptAt: "2026-12-27T09:00:03.000Z", putAway: false }],
      maps: [{ id: field, name: "のはら", keptAt: "2026-12-27T09:00:06.000Z", putAway: false }],
      species: [
        { id: beast, name: "つちのこ", keptAt: "2026-12-27T09:00:05.000Z", putAway: false },
      ],
      moves: [{ id: bite, name: "ひっかく", keptAt: "2026-12-27T09:00:04.000Z", putAway: false }],
    });
  });

  it.each(["species", "moves"] as const)(
    "puts one of the %s where it belongs by the time it was last written over",
    async (what) => {
      const { app } = setup({ now: ticking(THEN) });
      const older = await make[what](app, "まえから");
      const newer = await make[what](app, "あとから");
      const body = what === "species" ? smallMonster("なおした") : smallMove("なおした");
      expect((await send(app, "PUT", `/api/${what}/${older}`, body)).status).toBe(200);
      expect((await listMade(app))[what].map((each) => each.id)).toEqual([older, newer]);
    },
  );

  it("puts a work where it belongs by the time it was last changed", async () => {
    const { app } = setup({ now: ticking(THEN) });
    const older = await work(app, "まえから");
    const newer = await work(app, "あとから");
    const changed = (await (await app.request(`/api/works/${older}`)).json()) as KeptWork;
    await send(app, "PUT", `/api/works/${older}`, {
      name: "なおした",
      cast: changed.cast,
      places: ofStages(stagesIn(changed).map((each) => each.id)),
    });
    expect((await listMade(app)).works.map((each) => each.id)).toEqual([older, newer]);
  });

  it("lists things that were kept in the same second by name", async () => {
    const { app } = setup({ now: () => THEN, newId: counted() });
    for (const name of ["う", "あ", "い"]) await stage(app, name);
    expect((await listMade(app)).stages.map((each) => each.name)).toEqual(["あ", "い", "う"]);
  });

  it.each(MADE)("leaves out %s that somebody else made", async (what) => {
    const { app, db } = setup();
    const mine = await make[what](app, "わたしの");
    const theirs = await make[what](app, "ひとの");
    giveAway(db, what, theirs);
    expect((await listMade(app))[what].map((each) => each.id)).toEqual([mine]);
  });
});

describe.each(MADE)("PUT /api/%s/:id/put-away", (what) => {
  it("takes it off the list everybody chooses from, and marks it among what was made", async () => {
    const { app, db } = setup({ now: () => THEN });
    const [one, two] = [await make[what](app, "ひとつめ"), await make[what](app, "ふたつめ")];
    const res = await putAway(app, what, one);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: one, putAway: true });
    const ids = await offered(app, what);
    expect(ids).toContain(two);
    expect(ids).not.toContain(one);
    const made = (await listMade(app))[what];
    expect(made.find((each) => each.id === one)?.putAway).toBe(true);
    expect(made.find((each) => each.id === two)?.putAway).toBe(false);
    expect(putAwayAt(db, what, one)).toEqual(THEN);
    expect(putAwayAt(db, what, two)).toBeNull();
  });

  it("puts it back on the list", async () => {
    const { app, db } = setup();
    const id = await make[what](app, "もどす");
    await putAway(app, what, id);
    const res = await putAway(app, what, id, false);
    expect(await res.json()).toEqual({ id, putAway: false });
    expect(await offered(app, what)).toContain(id);
    expect((await listMade(app))[what][0]?.putAway).toBe(false);
    expect(putAwayAt(db, what, id)).toBeNull();
  });

  it("is the same request however often it is sent: the time does not move", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const id = await make[what](app, "なんども");
    await putAway(app, what, id);
    const at = putAwayAt(db, what, id);
    expect(at).toBeInstanceOf(Date);
    expect((await putAway(app, what, id)).status).toBe(200);
    expect(putAwayAt(db, what, id)).toEqual(at);

    expect(setPutAway({ read: db }, LOCAL_USER_ID, what, id, true)).toEqual({
      ok: true,
      value: { answer: undefined, changes: [] },
    });
    expect(setPutAway({ read: db }, LOCAL_USER_ID, what, id, false)).toEqual({
      ok: true,
      value: { answer: undefined, changes: [{ kind: "put_away_set", what, id, putAway: false }] },
    });
  });

  it("answers 404 for one that is not there, and 403 for somebody else's, and leaves it out", async () => {
    const { app, db } = setup();
    const missing = await putAway(app, what, "nowhere");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: { kind: "not_found" } });

    const id = await make[what](app, "ひとの");
    giveAway(db, what, id);
    const res = await putAway(app, what, id);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { kind: "forbidden" } });
    expect(putAwayAt(db, what, id)).toBeNull();
  });

  it("refuses a body that does not say yes or no, and one that is too large", async () => {
    const { app, db } = setup();
    const id = await make[what](app, "へんな");
    const path = `/api/${what}/${id}/put-away`;
    const bad = await send(app, "PUT", path, "{");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { kind: "bad_json" } });
    for (const said of [{ putAway: "yes" }, { putAway: 1 }, { putAway: null }, {}]) {
      const res = await send(app, "PUT", path, said);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "malformed", at: "$.putAway" } });
    }
    const long = JSON.stringify({ putAway: true, more: "x".repeat(2000) });
    const res = await send(app, "PUT", path, long, { "Content-Length": String(long.length) });
    expect(res.status).toBe(413);
    expect(putAwayAt(db, what, id)).toBeNull();
  });
});

describe.each(Object.entries(READ_BY_ID) as [keyof typeof READ_BY_ID, (id: string) => string][])(
  "one of the %s that is put away",
  (what, at) => {
    it("goes on being read by its id", async () => {
      const { app } = setup();
      const id = await make[what](app, "しまう");
      const before = await (await app.request(at(id))).text();
      await putAway(app, what, id);
      const res = await app.request(at(id));
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(before);
    });
  },
);

describe("what comes with the game", () => {
  it("is nobody's to put away", async () => {
    const { app, db } = setup();
    // What ships with the game is a row with no owner, and the sample stage is not a row.
    expect((await putAway(app, "skins", "species-moss")).status).toBe(403);
    expect((await putAway(app, "maps", START_MAP_ID)).status).toBe(403);
    expect((await putAway(app, "species", "moss")).status).toBe(403);
    expect((await putAway(app, "moves", "bite")).status).toBe(403);
    expect((await putAway(app, "stages", SAMPLE_STAGE_ID)).status).toBe(404);
    expect(putAwayAt(db, "maps", START_MAP_ID)).toBeNull();
    expect(putAwayAt(db, "species", "moss")).toBeNull();
    expect(putAwayAt(db, "moves", "bite")).toBeNull();
  });

  it("is not said to be anybody's, and a stage says whether it is the asker's", async () => {
    const { app, db } = setup();
    const read = async (id: string) =>
      ((await (await app.request(`/api/stages/${id}`)).json()) as KeptStage).mine;
    const id = await stage(app, "やま");
    expect(await read(SAMPLE_STAGE_ID)).toBe(false);
    expect(await read(id)).toBe(true);
    giveAway(db, "stages", id);
    expect(await read(id)).toBe(false);
  });
});

describe("what points at something that is put away", () => {
  it("is a work that still has all of it, and can be kept again as it is", async () => {
    const { app } = setup();
    const [hero, hill] = [await drawing(app, "しゅやく"), await stage(app, "やま")];
    const design = {
      name: "ぼうけん",
      places: ofStages([hill]),
      cast: { skins: { me: hero }, names: {} },
    };
    const id = await keep(app, "/api/works", design);
    await putAway(app, "skins", hero);
    await putAway(app, "stages", hill);

    const kept = (await (await app.request(`/api/works/${id}`)).json()) as KeptWork;
    expect(kept.cast.skins).toEqual({ me: hero });
    expect(stagesIn(kept)).toEqual([{ id: hill, name: "やま" }]);
    expect((await send(app, "PUT", `/api/works/${id}`, design)).status).toBe(200);
    expect(await keep(app, "/api/works", design)).not.toBe(id);
  });

  it("is a work of maps that is still walked on, and can be kept again as it is", async () => {
    const { app, db } = setup();
    const field = await make.maps(app, "のはら");
    const design = { name: "たび", places: ofMaps([field]), cast: { skins: {}, names: {} } };
    const id = await keep(app, "/api/works", design);
    const before = {
      maps: db.select().from(maps).all(),
      workMaps: db.select().from(workMaps).all(),
      meets: db.select().from(mapEncounters).all(),
    };
    await putAway(app, "maps", field);

    expect(db.select().from(workMaps).all()).toEqual(before.workMaps);
    expect(db.select().from(mapEncounters).all()).toEqual(before.meets);
    const kept = (await (await app.request(`/api/works/${id}`)).json()) as KeptWork;
    expect(mapsIn(kept)).toEqual([{ id: field, name: "のはら" }]);
    const played = await app.request(`/api/works/${id}/play`, { method: "POST" });
    expect(played.status).toBe(201);
    expect(((await played.json()) as WorkPlay).map.name).toBe("のはら");
    // Its maker opens it as it was, and may line it up again: it is still theirs.
    const opened = await app.request(`/api/maps/${field}/design`);
    expect(((await opened.json()) as KeptMap).encounters).toEqual([
      { speciesId: "moss", weight: 1 },
    ]);
    expect((await send(app, "PUT", `/api/works/${id}`, design)).status).toBe(200);
    expect(await keep(app, "/api/works", design)).not.toBe(id);
  });

  it("is a look that is still worn, and can be chosen again as it is", async () => {
    const { app, db } = setup();
    const hero = await drawing(app, "きている");
    const look: Appearance = { skinId: hero, parts: {}, colours: [{ id: "line", hex: "#cc3344" }] };
    expect((await send(app, "PUT", "/api/appearance", look)).status).toBe(200);
    const before = db.select().from(appearances).all();
    await putAway(app, "skins", hero);

    expect(await (await app.request("/api/appearance")).json()).toEqual(look);
    expect(db.select().from(appearances).all()).toEqual(before);
    expect((await send(app, "PUT", "/api/appearance", look)).status).toBe(200);
  });

  it("is not changed by it: one row of the one table is", async () => {
    const { app, db } = setup({ now: () => THEN });
    const id = await work(app, "ぼうけん");
    const all = () => ({
      skins: db.select().from(skins).all(),
      stages: db.select().from(stages).all(),
      works: db.select().from(works).all(),
    });
    const before = all();
    await putAway(app, "works", id);
    expect(all()).toEqual({
      ...before,
      works: before.works.map((row) => ({ ...row, putAwayAt: THEN })),
    });
  });
});
