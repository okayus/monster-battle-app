import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { FIRST_PERSON_ID, PERSON_LIMITS } from "@mba/core";
import type {
  AdminMap,
  BattleView,
  Listed,
  MadeThings,
  MonsterView,
  People,
  SaveData,
} from "@mba/core";
import { ownedMonsters, skins, users } from "@mba/db";

import { LOCAL_USER_ID, ensureLocalUser } from "./auth.js";
import { START_MAP_ID } from "./maps.js";
import { addPerson, renamePerson } from "./people.js";
import { seed } from "./seed.js";
import {
  as,
  counted,
  createMap,
  firstTile,
  keep,
  lines,
  ofStages,
  send,
  setStarterExits,
  setup,
  smallStage,
  starter,
} from "./testing.js";
import type { Asked } from "./testing.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const add = (app: Asked, name: string) => keep(app, "/api/people", { name });

/** What a browser gets that asks who plays. */
async function people(app: Asked): Promise<People> {
  const res = await app.request("/api/people");
  expect(res.status).toBe(200);
  return (await res.json()) as People;
}

/** The game with a second person in it: how each of the two asks it. */
async function two(options: Parameters<typeof setup>[0] = {}) {
  const { app, db } = setup(options);
  const id = await add(app, "さくら");
  return { app, db, id, her: as(app, id) };
}

const ask = async <T>(app: Asked, path: string): Promise<T> =>
  (await (await app.request(path)).json()) as T;

const INK = [{ id: "line", hex: "#26323b" }];

// ---------------------------------------------------------------------------

describe("GET /api/people", () => {
  it("is the one who is there from the start, who is meant though nobody picked them", async () => {
    const { app } = setup();
    expect(await people(app)).toEqual({
      people: [{ id: FIRST_PERSON_ID, name: "プレイヤー" }],
      me: FIRST_PERSON_ID,
      picked: false,
    });
  });

  it("lists whoever was there first first", async () => {
    // Later than the first person, who was put in as the game was set up.
    let at = Date.now() + 10_000;
    const { app } = setup({ now: () => new Date((at += 1000)) });
    const [b, a] = [await add(app, "b"), await add(app, "a")];
    expect((await people(app)).people.map((each) => each.id)).toEqual([FIRST_PERSON_ID, b, a]);
  });

  it("lists those who were added in the same second by name", async () => {
    const later = new Date(Date.now() + 10_000);
    const { app } = setup({ now: () => later, newId: counted() });
    for (const name of ["う", "あ", "い"]) await add(app, name);
    expect((await people(app)).people.map((each) => each.name)).toEqual([
      "プレイヤー",
      "あ",
      "い",
      "う",
    ]);
  });

  it("says who was picked in the browser that asks", async () => {
    const { app, id, her } = await two();
    expect(await people(her)).toMatchObject({ me: id, picked: true });
    // It is that browser's, and nobody else's.
    expect(await people(app)).toMatchObject({ me: FIRST_PERSON_ID, picked: false });
  });

  it("tells the first person who was picked from the one who is meant for want of another", async () => {
    const { app } = setup();
    expect(await people(as(app, FIRST_PERSON_ID))).toMatchObject({
      me: FIRST_PERSON_ID,
      picked: true,
    });
  });

  it.each(["nobody-at-all", "", "%", "' OR 1=1 --", "x".repeat(4000)])(
    "takes a browser that sends %j for one where nobody was picked",
    async (sent) => {
      const { app } = await two();
      expect(await people(as(app, sent))).toMatchObject({ me: FIRST_PERSON_ID, picked: false });
    },
  );
});

describe("PUT /api/me", () => {
  const pick = (app: Asked, body: unknown) => send(app, "PUT", "/api/me", body);

  it("has the browser say so from here on, for as long as a browser keeps it", async () => {
    const { app, id } = await two();
    const res = await pick(app, { id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id });

    const [kept, ...attributes] = (res.headers.get("Set-Cookie") ?? "").split("; ");
    expect(kept).toBe(`mba-user=${id}`);
    // Not `Secure`: at home the app is opened over plain HTTP, and it would not be sent back.
    expect(attributes.sort()).toEqual(["HttpOnly", "Max-Age=34560000", "Path=/", "SameSite=Lax"]);

    const answer = await app.request("/api/people", { headers: { Cookie: kept ?? "" } });
    expect(await answer.json()).toMatchObject({ me: id, picked: true });
  });

  it("goes from one to another, and back", async () => {
    const { app, id, her } = await two();
    const back = await pick(her, { id: FIRST_PERSON_ID });
    expect(back.headers.get("Set-Cookie")).toContain(`mba-user=${FIRST_PERSON_ID};`);
    const again = await pick(as(app, FIRST_PERSON_ID), { id });
    expect(again.headers.get("Set-Cookie")).toContain(`mba-user=${id};`);
  });

  it("refuses somebody who is not there, and leaves the browser as it was", async () => {
    const { app } = setup();
    const res = await pick(app, { id: "nobody-at-all" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { kind: "unknown_person" } });
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it.each([
    [{}, "$.id"],
    [{ id: 3 }, "$.id"],
    ["[", undefined],
  ])("refuses %j, which picks nobody", async (body, at) => {
    const { app } = setup();
    const res = await pick(app, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: at === undefined ? { kind: "bad_json" } : { kind: "malformed", at },
    });
  });
});

describe("POST /api/people", () => {
  const post = (app: Asked, body: unknown) => send(app, "POST", "/api/people", body);

  it("adds somebody, who is on the list and is not picked by it", async () => {
    const { app } = setup();
    const res = await post(app, { name: "さくら" });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(res.headers.get("Set-Cookie")).toBeNull();
    expect(await people(app)).toMatchObject({ me: FIRST_PERSON_ID, picked: false });
    expect((await people(app)).people).toContainEqual({ id, name: "さくら" });
  });

  it("gives them the monster everybody begins with, as new as theirs was", async () => {
    const { app, her } = await two();
    const mine = await ask<MonsterView[]>(app, "/api/monsters");
    const hers = await ask<MonsterView[]>(her, "/api/monsters");
    expect(hers).toHaveLength(1);
    expect(hers[0]?.id).not.toBe(mine[0]?.id);
    // Nothing else is different while nobody has played.
    expect({ ...hers[0], id: "" }).toEqual({ ...mine[0], id: "" });
  });

  it("gives them that one even if its species was retired since", async () => {
    const { app } = setup();
    const [first] = await ask<MonsterView[]>(app, "/api/monsters");
    // Off the map first: a species that can still be met is not retired.
    const [map] = await ask<AdminMap[]>(app, "/api/admin/maps");
    await send(app, "PUT", `/api/admin/maps/${START_MAP_ID}`, { ...map, encounters: [] });
    const retired = await send(app, "PUT", "/api/admin/species/moss/retired", { retired: true });
    expect(retired.status).toBe(200);

    const hers = await ask<MonsterView[]>(as(app, await add(app, "さくら")), "/api/monsters");
    expect(hers.map((each) => each.name)).toEqual([first?.name]);
  });

  it("adds nobody without one", async () => {
    // The second id is for the monster, and is the one the first person's has.
    const ids = ["a-person"];
    const { app, db } = setup({ newId: () => ids.shift() ?? "" });
    ids.push(db.select().from(ownedMonsters).get()?.id ?? "");
    expect((await post(app, { name: "さくら" })).status).toBe(500);
    expect((await people(app)).people).toHaveLength(1);
  });

  it.each(["", "   ", "x".repeat(PERSON_LIMITS.maxNameLength + 1)])(
    "refuses %j, which is no name",
    async (name) => {
      const { app } = setup();
      const res = await post(app, { name });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "bad_name" } });
      expect((await people(app)).people).toHaveLength(1);
    },
  );

  it("takes a name that is as long as one may be", async () => {
    const { app } = setup();
    expect((await post(app, { name: "x".repeat(PERSON_LIMITS.maxNameLength) })).status).toBe(201);
  });

  it.each(["さくら", " さくら", "さくら  ", "プレイヤー"])(
    "refuses %j, which somebody has: the two could not be told apart",
    async (name) => {
      const { app } = await two();
      const res = await post(app, { name });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "name_taken" } });
      expect((await people(app)).people).toHaveLength(2);
    },
  );

  it("makes nobody an admin, whatever is sent along", async () => {
    const { app, db } = setup();
    const id = await keep(app, "/api/people", { name: "さくら", isAdmin: true, id: "local" });
    expect(id).not.toBe(FIRST_PERSON_ID);
    expect(db.select().from(users).where(eq(users.id, id)).get()?.isAdmin).toBe(false);
  });

  it("is one change, under ids the world gave", () => {
    const { db } = setup();
    expect(addPerson({ read: db, newId: counted() }, { name: "さくら" })).toEqual({
      ok: true,
      value: {
        answer: { id: "id-0" },
        changes: [
          { kind: "person_added", id: "id-0", person: { name: "さくら" }, monsterId: "id-1" },
        ],
      },
    });
  });
});

describe("PUT /api/me/name", () => {
  const rename = (app: Asked, name: unknown) => send(app, "PUT", "/api/me/name", { name });
  const names = async (app: Asked) => (await people(app)).people.map((each) => each.name);

  it("has whoever asks go by another name, and nobody else", async () => {
    const { app, her } = await two({ now: () => new Date(Date.now() + 10_000) });
    const res = await rename(her, "さっちゃん");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "さっちゃん" });
    expect(await names(app)).toEqual(["プレイヤー", "さっちゃん"]);

    expect((await rename(app, "おとうさん")).status).toBe(200);
    expect(await names(app)).toEqual(["おとうさん", "さっちゃん"]);
  });

  it("changes nobody but them, whatever is sent along", async () => {
    const { app, id } = await two({ now: () => new Date(Date.now() + 10_000) });
    await send(app, "PUT", "/api/me/name", { name: "おとうさん", id, userId: id });
    expect(await names(app)).toEqual(["おとうさん", "さくら"]);
  });

  it("takes the name they have already, and not one somebody else has", async () => {
    const { app, her } = await two();
    expect((await rename(her, "さくら")).status).toBe(200);
    const res = await rename(her, "プレイヤー");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { kind: "name_taken" } });
    expect((await rename(app, "さくら")).status).toBe(400);
  });

  it.each([
    ["", { kind: "bad_name" }],
    [" ", { kind: "bad_name" }],
    ["x".repeat(PERSON_LIMITS.maxNameLength + 1), { kind: "bad_name" }],
    [undefined, { kind: "malformed", at: "$.name" }],
  ])("refuses %j", async (name, error) => {
    const { app } = setup();
    const res = await rename(app, name);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(await names(app)).toEqual(["プレイヤー"]);
  });

  it("stays through the next time the app is started", async () => {
    const { app, db } = setup();
    await rename(app, "おとうさん");
    ensureLocalUser(db);
    expect(seed(db).ok).toBe(true);
    expect(await names(app)).toEqual(["おとうさん"]);
  });

  it("is one change, for whoever asked", () => {
    const { db } = setup();
    expect(renamePerson({ read: db }, LOCAL_USER_ID, { name: "おとうさん" })).toEqual({
      ok: true,
      value: {
        answer: { name: "おとうさん" },
        changes: [
          { kind: "person_renamed", userId: LOCAL_USER_ID, person: { name: "おとうさん" } },
        ],
      },
    });
  });
});

describe("what somebody has is their own", () => {
  const save = (app: Asked) => ask<SaveData>(app, "/api/save");

  it("where they are, and where an exit takes them", async () => {
    const { app, her } = await two();
    const start = await save(app);
    expect(await save(her)).toEqual(start);
    const door = starter().spawn;
    const { spawn, tiles, width, height } = starter();
    const elsewhere = await createMap(app, {
      name: "となり",
      width,
      height,
      tiles: [...tiles],
      spawn,
      encounters: [],
      exits: [],
    });
    const step = { x: door.x + 1, y: door.y };
    const walked = await send(her, "PUT", "/api/save", { mapId: START_MAP_ID, position: step });
    expect(walked.status).toBe(200);
    expect((await save(her)).position).toEqual(step);
    expect(await save(app)).toEqual(start);

    await setStarterExits(app, [{ at: step, to: { mapId: elsewhere, position: spawn } }]);
    expect((await her.request("/api/travel", { method: "POST" })).status).toBe(200);
    expect((await save(her)).mapId).toBe(elsewhere);
    expect(await save(app)).toEqual(start);
  });

  it("what they wear", async () => {
    const { app, her } = await two();
    const before = await ask(app, "/api/appearance");
    const look = { skinId: "species-moss", parts: {}, colours: [] };
    expect((await send(her, "PUT", "/api/appearance", look)).status).toBe(200);
    expect(await ask(her, "/api/appearance")).toEqual(look);
    expect(await ask(app, "/api/appearance")).toEqual(before);
  });

  it("the battle they are in", async () => {
    const { app, her } = await two();
    const inGrass = { mapId: START_MAP_ID, position: firstTile("grass") };
    for (const each of [app, her]) await send(each, "PUT", "/api/save", inGrass);
    const begin = async (each: Asked) =>
      (await (await each.request("/api/battles", { method: "POST" })).json()) as BattleView;
    const hers = await begin(her);
    // Nobody has to wait for somebody else's to be over.
    const mine = await begin(app);
    expect(mine.id).not.toBe(hers.id);

    const path = `/api/battles/${hers.id}`;
    expect((await her.request(path)).status).toBe(200);
    expect((await app.request(path)).status).toBe(404);
    const turn = { moveId: "bump", turn: hers.turn };
    expect((await send(app, "POST", `${path}/turn`, turn)).status).toBe(404);
    expect((await send(her, "POST", `${path}/turn`, turn)).status).toBe(200);
  });

  /** Makes one of each, and returns their ids. */
  async function makeSome(app: Asked, name: string) {
    const skin = await keep(app, "/api/skins", lines(name, INK));
    const stage = await keep(app, "/api/stages", smallStage(name));
    const cast = { skins: { enemy: skin }, names: {} };
    const work = await keep(app, "/api/works", { name, cast, places: ofStages([stage]) });
    return { skins: skin, stages: stage, works: work };
  }
  const KINDS = ["skins", "stages", "works"] as const;

  it("what they made: it is on the lists of everybody, with their name", async () => {
    const { app, her } = await two();
    const hers = await makeSome(her, "ぼうけん");
    for (const what of KINDS) {
      const thing = { id: hers[what], name: "ぼうけん", maker: "さくら" };
      expect(await ask<Listed[]>(her, `/api/${what}`)).toContainEqual({ ...thing, mine: true });
      expect(await ask<Listed[]>(app, `/api/${what}`)).toContainEqual({ ...thing, mine: false });
      expect((await ask<MadeThings>(her, "/api/made"))[what]).toHaveLength(1);
      expect((await ask<MadeThings>(app, "/api/made"))[what]).toEqual([]);
    }
    for (const what of ["stages", "works"] as const) {
      const path = `/api/${what}/${hers[what]}`;
      expect(await ask(her, path)).toMatchObject({ mine: true });
      expect(await ask(app, path)).toMatchObject({ mine: false });
    }
  });

  it("the name on a list is the one its maker goes by now", async () => {
    const { app, her } = await two();
    await makeSome(her, "ぼうけん");
    await send(her, "PUT", "/api/me/name", { name: "さっちゃん" });
    for (const what of KINDS) {
      const made = (await ask<Listed[]>(app, `/api/${what}`)).filter((each) => each.maker !== null);
      expect(made.map((each) => each.maker)).toEqual(["さっちゃん"]);
    }
  });

  /** Everything that changes something that was made. */
  const changesTo = (ids: Awaited<ReturnType<typeof makeSome>>) =>
    [
      ["PUT", `/api/skins/${ids.skins}/put-away`, { putAway: true }],
      ["PUT", `/api/stages/${ids.stages}/put-away`, { putAway: true }],
      ["PUT", `/api/works/${ids.works}/put-away`, { putAway: true }],
      ["POST", `/api/skins/${ids.skins}/mends`, lines("なおした", INK)],
      ["POST", `/api/stages/${ids.stages}/mends`, smallStage("なおした")],
      [
        "PUT",
        `/api/works/${ids.works}`,
        { name: "なおした", cast: { skins: {}, names: {} }, places: ofStages([ids.stages]) },
      ],
    ] as const;

  it.each([0, 1, 2, 3, 4, 5])(
    "what they made is only theirs to change, the one who was there first or not (%i)",
    async (i) => {
      const { app, her } = await two();
      const everybody: [Asked, Asked][] = [
        [her, app],
        [app, her],
      ];
      for (const [maker, other] of everybody) {
        const change = changesTo(await makeSome(maker, "ぼうけん"))[i];
        if (change === undefined) throw new Error("there is no such change");
        const [method, path, body] = change;
        const refused = await send(other, method, path, body);
        expect(refused.status).toBe(403);
        expect(await refused.json()).toEqual({ error: { kind: "forbidden" } });
        expect((await send(maker, method, path, body)).ok).toBe(true);
      }
    },
  );

  it("mending changes their own look and works, and not those of somebody who has the same", async () => {
    const { app, her } = await two();
    const old = await keep(her, "/api/skins", lines("いぬ", INK));
    const works: string[] = [];
    for (const each of [her, app]) {
      const stage = await keep(each, "/api/stages", smallStage("はら"));
      const cast = { skins: { friend: old }, names: {} };
      const places = ofStages([stage]);
      works.push(await keep(each, "/api/works", { name: "さんぽ", cast, places }));
      await send(each, "PUT", "/api/appearance", { skinId: old, parts: {}, colours: [] });
    }
    const mended = await keep(her, `/api/skins/${old}/mends`, lines("いぬ", INK));

    const drawnIn = async (id: string | undefined) =>
      (await ask<{ cast: { skins: { friend?: string } } }>(app, `/api/works/${id}`)).cast.skins;
    expect(await drawnIn(works[0])).toEqual({ friend: mended });
    expect(await drawnIn(works[1])).toEqual({ friend: old });
    expect(await ask(her, "/api/appearance")).toMatchObject({ skinId: mended });
    expect(await ask(app, "/api/appearance")).toMatchObject({ skinId: old });
  });

  it("nobody but the first is let into the admin API", async () => {
    const { app, her } = await two();
    expect((await app.request("/api/admin/species")).status).toBe(200);
    const res = await her.request("/api/admin/species");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { kind: "forbidden" } });
  });

  it("no id of anybody is in an answer, but for the list they are picked from", async () => {
    const { app, id, her } = await two({ newId: () => crypto.randomUUID() });
    await makeSome(her, "ぼうけん");
    for (const path of ["made", "skins", "stages", "works", "monsters", "save", "appearance"]) {
      const text = await (await her.request(`/api/${path}`)).text();
      expect(text).not.toContain(id);
      expect(text).not.toContain(`"${FIRST_PERSON_ID}"`);
    }
    expect(await (await app.request("/api/people")).text()).toContain(id);
  });
});

describe("a drawing of somebody else's", () => {
  it("is stored as theirs: whose it is was not asked of the body", async () => {
    const { db, id, her } = await two();
    const drawn = await keep(her, "/api/skins", { ...lines("いぬ", INK), ownerId: LOCAL_USER_ID });
    expect(db.select().from(skins).where(eq(skins.id, drawn)).get()?.ownerId).toBe(id);
  });
});
