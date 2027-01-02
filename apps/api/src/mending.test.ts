import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import type { CastRole, KeptWork, MadeThings, SkinSummary, WorkDesign } from "@mba/core";
import { appearances, skins, species, stages, workStages, works } from "@mba/db";
import type { Appearance, PaletteEntry } from "@mba/sprite";

import { LOCAL_USER_ID } from "./auth.js";
import { mendSkin, mendStage } from "./mending.js";
import {
  OTHER,
  another,
  dots,
  giveAway,
  keep,
  lines,
  ofStages,
  send,
  setup,
  smallMonster,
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

const INK: PaletteEntry[] = [{ id: "line", hex: "#26323b" }];
const BLUE: PaletteEntry[] = [{ id: "line", hex: "#3b7dd8" }];

const draw = (app: TestApp, skin: unknown) => keep(app, "/api/skins", skin);
const mend = (app: TestApp, id: string, skin: unknown) => keep(app, `/api/skins/${id}/mends`, skin);
const makeStage = (app: TestApp, name: string) => keep(app, "/api/stages", smallStage(name));
const mendStageOf = (app: TestApp, id: string, name: string) =>
  keep(app, `/api/stages/${id}/mends`, smallStage(name));

function makeWork(
  app: TestApp,
  stageIds: string[],
  cast: WorkDesign["cast"]["skins"] = {},
): Promise<string> {
  return keep(app, "/api/works", {
    name: "ぼうけん",
    places: ofStages(stageIds),
    cast: { skins: cast, names: {} },
  });
}

async function readWork(app: TestApp, id: string): Promise<KeptWork> {
  return (await (await app.request(`/api/works/${id}`)).json()) as KeptWork;
}

async function wear(app: TestApp, look: Appearance): Promise<void> {
  const res = await send(app, "PUT", "/api/appearance", look);
  if (res.status !== 200) throw new Error(`choosing a look: ${await res.text()}`);
}

async function worn(app: TestApp): Promise<Appearance> {
  return (await (await app.request("/api/appearance")).json()) as Appearance;
}

/** The recipe as it is written down, whatever can be worn of it. */
function storedLook(db: Db, userId: string) {
  const row = db.select().from(appearances).where(eq(appearances.userId, userId)).get();
  if (row === undefined) return undefined;
  return {
    skinId: row.skinId,
    parts: JSON.parse(row.partOverrides) as unknown,
    colours: JSON.parse(row.colourOverrides) as unknown,
  };
}

async function namesOffered(app: TestApp, path: string): Promise<{ id: string; name: string }[]> {
  const all = (await (await app.request(path)).json()) as { id: string; name: string }[];
  return all.map(({ id, name }) => ({ id, name }));
}

/** Everything a mend could write to. */
function everything(db: Db) {
  return {
    skins: db.select().from(skins).all(),
    stages: db.select().from(stages).all(),
    works: db.select().from(works).all(),
    workStages: db.select().from(workStages).all(),
    looks: db.select().from(appearances).all(),
    species: db.select().from(species).all(),
  };
}

// ---------------------------------------------------------------------------

describe("POST /api/skins/:id/mends", () => {
  it("keeps what was drawn as a new skin, and puts the old one away", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const old = await draw(app, lines("いぬ", INK));
    const before = db.select().from(skins).where(eq(skins.id, old)).get();
    const res = await send(app, "POST", `/api/skins/${old}/mends`, lines("いぬ", BLUE));

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(id).not.toBe(old);
    expect(res.headers.get("Location")).toBe(`/api/skins/${id}`);

    // The new one is what is offered. The old one is as it was drawn, and is still there.
    const offered = await namesOffered(app, "/api/skins");
    expect(offered).toContainEqual({ id, name: "いぬ" });
    expect(offered.map((each) => each.id)).not.toContain(old);
    expect(db.select().from(skins).where(eq(skins.id, old)).get()).toEqual({
      ...before,
      putAwayAt: new Date(THEN.getTime() + 1000),
    });
    const made = (await (await app.request("/api/made")).json()) as MadeThings;
    expect(made.skins.map((each) => [each.id, each.putAway])).toEqual([
      [id, false],
      [old, true],
    ]);
  });

  it("puts the new one wherever the works of its maker had the old one", async () => {
    const { app } = setup();
    const hill = await makeStage(app, "やま");
    const [old, another] = [
      await draw(app, lines("いぬ", INK)),
      await draw(app, lines("ねこ", INK)),
    ];
    const alone: [CastRole, string][] = [];
    for (const role of ["me", "enemy", "friend"] as const) {
      alone.push([role, await makeWork(app, [hill], { [role]: old })]);
    }
    const twice = await makeWork(app, [hill], { me: old, enemy: another, friend: old });
    const without = await makeWork(app, [hill], { enemy: another });
    const id = await mend(app, old, lines("いぬ", BLUE));

    for (const [role, workId] of alone) {
      expect((await readWork(app, workId)).cast.skins).toEqual({ [role]: id });
    }
    expect((await readWork(app, twice)).cast.skins).toEqual({ me: id, enemy: another, friend: id });
    expect((await readWork(app, without)).cast.skins).toEqual({ enemy: another });
  });

  it("leaves the works of everybody else with the old one", async () => {
    const { app, db } = setup();
    const hill = await makeStage(app, "やま");
    const old = await draw(app, lines("いぬ", INK));
    const theirs = await makeWork(app, [hill], { me: old, enemy: old, friend: old });
    giveAway(db, "works", theirs);
    await mend(app, old, lines("いぬ", BLUE));
    expect((await readWork(app, theirs)).cast.skins).toEqual({ me: old, enemy: old, friend: old });
    // And what they show can still be drawn.
    expect((await app.request(`/api/skins/${old}`)).status).toBe(200);
  });

  it("does not make a work any newer than it was", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const old = await draw(app, lines("いぬ", INK));
    const id = await makeWork(app, [await makeStage(app, "やま")], { me: old });
    const at = () => db.select({ at: works.updatedAt }).from(works).where(eq(works.id, id)).get();
    const before = at();
    await mend(app, old, lines("いぬ", BLUE));
    expect(at()).toEqual(before);
  });

  it("goes on from the new one when that is mended in its turn", async () => {
    const { app } = setup();
    const first = await draw(app, lines("いぬ", INK));
    const id = await makeWork(app, [await makeStage(app, "やま")], { enemy: first });
    const second = await mend(app, first, lines("いぬ", BLUE));
    const third = await mend(app, second, lines("いぬ", INK));
    expect((await readWork(app, id)).cast.skins).toEqual({ enemy: third });

    // One that was put away can be gone back to, and mended. It takes the place of nothing by then.
    const fourth = await mend(app, first, lines("まえのいぬ", INK));
    expect((await readWork(app, id)).cast.skins).toEqual({ enemy: third });
    const offered = (await namesOffered(app, "/api/skins")).map((each) => each.id);
    expect(offered).toContain(third);
    expect(offered).toContain(fourth);
    expect(offered).not.toContain(first);
    expect(offered).not.toContain(second);
  });

  it("leaves the time alone that something was put away at before", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const old = await draw(app, lines("いぬ", INK));
    await send(app, "PUT", `/api/skins/${old}/put-away`, { putAway: true });
    const at = () => db.select({ at: skins.putAwayAt }).from(skins).where(eq(skins.id, old)).get();
    const before = at();
    await mend(app, old, lines("いぬ", BLUE));
    expect(at()).toEqual(before);
  });

  it("leaves a species drawn in the old one as it is, and the old one on the admin's list for it", async () => {
    const { app, db } = setup();
    const ids = async () =>
      ((await (await app.request("/api/admin/skins")).json()) as SkinSummary[]).map((s) => s.id);
    const [monster, dog] = [
      await draw(app, lines("かいじゅう", INK)),
      await draw(app, lines("いぬ", INK)),
    ];
    db.update(species).set({ skinId: monster }).where(eq(species.id, "moss")).run();
    const [newMonster, newDog] = [
      await mend(app, monster, lines("かいじゅう", BLUE)),
      await mend(app, dog, lines("いぬ", BLUE)),
    ];
    expect(db.select().from(species).where(eq(species.id, "moss")).get()?.skinId).toBe(monster);
    // The form a species is edited in has to have what the species has. Nothing asks for the old dog.
    const listed = await ids();
    expect(listed).toContain(monster);
    expect(listed).toContain(newMonster);
    expect(listed).toContain(newDog);
    expect(listed).not.toContain(dog);
  });

  it("draws the monsters its maker made in the new one, makes them no newer, and leaves everybody else's", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const row = (id: string) => db.select().from(species).where(eq(species.id, id)).get();
    const [monster, dog] = [
      await draw(app, lines("かいじゅう", INK)),
      await draw(app, lines("いぬ", INK)),
    ];
    const [mine, other, theirs] = [
      await keep(app, "/api/species", smallMonster("じぶんの", { skinId: monster })),
      await keep(app, "/api/species", smallMonster("べつのえ", { skinId: dog })),
      await keep(app, "/api/species", smallMonster("ひとの", { skinId: monster })),
    ];
    giveAway(db, "species", theirs);
    const before = { mine: row(mine), other: row(other), theirs: row(theirs) };
    expect(before.mine?.updatedAt).toBeInstanceOf(Date);

    const to = await mend(app, monster, lines("かいじゅう", BLUE));
    // Only what it is drawn in: as old as it was, and everything else as it was.
    expect(row(mine)).toEqual({ ...before.mine, skinId: to });
    expect(row(other)).toEqual(before.other);
    expect(row(theirs)).toEqual(before.theirs);
  });

  it("answers 404 for one that is not there and 403 for one that is not theirs, before it looks at what was sent", async () => {
    const { app, db } = setup();
    const theirs = await draw(app, lines("ひとの", INK));
    giveAway(db, "skins", theirs);
    const before = everything(db);
    for (const [id, status, kind] of [
      ["nowhere", 404, "not_found"],
      [theirs, 403, "forbidden"],
      // Nobody's: it ships with the game.
      ["species-moss", 403, "forbidden"],
    ] as const) {
      for (const body of [lines("いぬ", BLUE), "{", { formatVersion: 9 }]) {
        const res = await send(app, "POST", `/api/skins/${id}/mends`, body);
        expect(res.status).toBe(status);
        expect(await res.json()).toEqual({ error: { kind } });
      }
    }
    expect(everything(db)).toEqual(before);
  });

  it("refuses what may not be kept as a new skin either, and changes nothing", async () => {
    const { app, db } = setup();
    const old = await draw(app, lines("いぬ", INK));
    await wear(app, { skinId: old, parts: {}, colours: [] });
    await makeWork(app, [await makeStage(app, "やま")], { me: old });
    const before = everything(db);
    const path = `/api/skins/${old}/mends`;
    const bad = await send(app, "POST", path, "{");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: { kind: "bad_json" } });
    const red = lines("いぬ", [{ id: "line", hex: "red;" }]);
    const refused = await send(app, "POST", path, red);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { kind: "bad_hex" } });
    const long = "x".repeat(70_000);
    const large = await send(app, "POST", path, long, { "Content-Length": String(long.length) });
    expect(large.status).toBe(413);
    expect(everything(db)).toEqual(before);
  });
});

describe("a look, once one of its skins was mended", () => {
  const HAIR = [
    { id: "hair", hex: "#5a3921" },
    { id: "ribbon", hex: "#cc3344" },
  ];
  const COAT = [{ id: "coat", hex: "#2f3a56" }];

  it("is worn in the new one, with the colours that were chosen for it", async () => {
    const { app } = setup();
    const old = await draw(app, lines("いぬ", INK));
    const colours = [{ id: "line", hex: "#cc3344" }];
    await wear(app, { skinId: old, parts: {}, colours });
    const id = await mend(app, old, lines("いぬ", BLUE));
    expect(await worn(app)).toEqual({ skinId: id, parts: {}, colours });
  });

  it("has the part it took from it, from the new one", async () => {
    const { app } = setup();
    const coat = await draw(app, dots("うわぎ", COAT, { shirt: 1 }));
    const wig = await draw(app, dots("かつら", HAIR, { hair: 1 }));
    await wear(app, { skinId: coat, parts: { hair: wig, shoes: wig }, colours: [] });
    const newWig = await mend(app, wig, dots("かつら", HAIR, { hair: 2 }));
    expect(await worn(app)).toEqual({
      skinId: coat,
      parts: { hair: newWig, shoes: newWig },
      colours: [],
    });
  });

  it("loses a colour that nothing is painted with any more, and keeps the others", async () => {
    const { app } = setup();
    const coat = await draw(app, dots("うわぎ", COAT, { shirt: 1 }));
    const wig = await draw(app, dots("かつら", HAIR, { hair: 1, shoes: 2 }));
    const [red, green, blue] = [
      { id: "coat", hex: "#aa0000" },
      { id: "hair", hex: "#00aa00" },
      { id: "ribbon", hex: "#0000aa" },
    ];
    await wear(app, {
      skinId: coat,
      parts: { hair: wig, shoes: wig },
      colours: [red, green, blue],
    });
    // The ribbon is gone from what is worn. It is still in the palette, and on no part.
    const newWig = await mend(app, wig, dots("かつら", HAIR, { hair: 1 }));
    expect(await worn(app)).toEqual({
      skinId: coat,
      parts: { hair: newWig, shoes: newWig },
      colours: [red, green],
    });
  });

  it("loses the parts that do not go onto what the worn skin has become", async () => {
    const { app } = setup();
    const coat = await draw(app, dots("うわぎ", COAT, { shirt: 1 }));
    const wig = await draw(app, dots("かつら", HAIR, { hair: 1 }));
    await wear(app, {
      skinId: coat,
      parts: { hair: wig },
      colours: [{ id: "hair", hex: "#00aa00" }],
    });
    // Drawn over in lines. Parts in dots do not go onto it.
    const id = await mend(app, coat, lines("うわぎ", INK));
    expect(await worn(app)).toEqual({ skinId: id, parts: {}, colours: [] });
    // What it comes to is a recipe that could have been chosen.
    await wear(app, await worn(app));
  });

  it("keeps naming a skin that was retired, which may be brought back", async () => {
    const { app, db } = setup();
    const coat = await draw(app, dots("うわぎ", COAT, { shirt: 1 }));
    const wig = await draw(app, dots("かつら", HAIR, { hair: 1 }));
    const look: Appearance = {
      skinId: coat,
      parts: { hair: wig },
      colours: [{ id: "hair", hex: "#00aa00" }],
    };
    await wear(app, look);
    const retire = (id: string, retired: boolean) =>
      send(app, "PUT", `/api/admin/skins/${id}/retired`, { retired });
    expect((await retire(coat, true)).status).toBe(200);
    const newWig = await mend(app, wig, dots("かつら", HAIR, { hair: 1 }));
    expect(storedLook(db, LOCAL_USER_ID)).toEqual({ ...look, parts: { hair: newWig } });
    await retire(coat, false);
    expect(await worn(app)).toEqual({ ...look, parts: { hair: newWig } });
  });

  it("is written once more only if it had the old one in it", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const [dog, cat] = [await draw(app, lines("いぬ", INK)), await draw(app, lines("ねこ", INK))];
    await wear(app, { skinId: cat, parts: {}, colours: [] });
    const before = db.select().from(appearances).all();
    await mend(app, dog, lines("いぬ", BLUE));
    expect(db.select().from(appearances).all()).toEqual(before);
  });

  it("is the maker's own: everybody else goes on wearing the old one", async () => {
    const { app, db } = setup();
    const old = await draw(app, lines("いぬ", INK));
    another(db);
    db.insert(appearances)
      .values({
        userId: OTHER,
        skinId: old,
        partOverrides: "{}",
        colourOverrides: "[]",
        updatedAt: THEN,
      })
      .run();
    await mend(app, old, lines("いぬ", BLUE));
    expect(storedLook(db, OTHER)).toEqual({ skinId: old, parts: {}, colours: [] });
    expect(storedLook(db, LOCAL_USER_ID)).toBeUndefined();
  });
});

describe("POST /api/stages/:id/mends", () => {
  it("keeps what was made as a new stage, and puts the old one away", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const old = await makeStage(app, "やま");
    const before = db.select().from(stages).where(eq(stages.id, old)).get();
    const res = await send(app, "POST", `/api/stages/${old}/mends`, smallStage("たかいやま"));

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(res.headers.get("Location")).toBe(`/api/stages/${id}`);
    expect((await namesOffered(app, "/api/stages")).slice(1)).toEqual([{ id, name: "たかいやま" }]);
    expect(db.select().from(stages).where(eq(stages.id, old)).get()).toEqual({
      ...before,
      putAwayAt: new Date(THEN.getTime() + 1000),
    });
  });

  it("puts the new one wherever the works of its maker had the old one, and in nobody else's", async () => {
    const { app, db } = setup();
    const [old, river] = [await makeStage(app, "やま"), await makeStage(app, "かわ")];
    const mine = await makeWork(app, [old, river, old]);
    const without = await makeWork(app, [river]);
    const theirs = await makeWork(app, [river, old]);
    giveAway(db, "works", theirs);
    const id = await mendStageOf(app, old, "たかいやま");

    const names = async (workId: string) =>
      stagesIn(await readWork(app, workId)).map((s) => s.name);
    expect(stagesIn(await readWork(app, mine)).map((s) => s.id)).toEqual([id, river, id]);
    expect(await names(mine)).toEqual(["たかいやま", "かわ", "たかいやま"]);
    expect(await names(without)).toEqual(["かわ"]);
    expect(await names(theirs)).toEqual(["かわ", "やま"]);
  });

  it("answers 404 for one that is not there and 403 for one that is not theirs, before it looks at what was sent", async () => {
    const { app, db } = setup();
    const theirs = await makeStage(app, "ひとの");
    giveAway(db, "stages", theirs);
    const before = everything(db);
    for (const [id, status, kind] of [
      ["nowhere", 404, "not_found"],
      // It is not a row: there is nothing to put away.
      ["sample", 404, "not_found"],
      [theirs, 403, "forbidden"],
    ] as const) {
      for (const body of [smallStage("やま"), "{", {}]) {
        const res = await send(app, "POST", `/api/stages/${id}/mends`, body);
        expect(res.status).toBe(status);
        expect(await res.json()).toEqual({ error: { kind } });
      }
    }
    expect(everything(db)).toEqual(before);
  });

  it("refuses what may not be kept as a new stage either, and changes nothing", async () => {
    const { app, db } = setup();
    const old = await makeStage(app, "やま");
    await makeWork(app, [old]);
    const before = everything(db);
    const path = `/api/stages/${old}/mends`;
    for (const [body, kind] of [
      ["{", "bad_json"],
      [{}, "malformed"],
      [smallStage(" "), "bad_name"],
      [{ ...smallStage("やま"), goal: { x: 9, y: 9 } }, "bad_goal"],
    ] as const) {
      const res = await send(app, "POST", path, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { kind } });
    }
    const long = "x".repeat(50_000);
    const large = await send(app, "POST", path, long, { "Content-Length": String(long.length) });
    expect(large.status).toBe(413);
    expect(everything(db)).toEqual(before);
  });
});

describe("mending, as a decision", () => {
  it("is a list of changes that begins with the new one, for whoever asked", async () => {
    const { app, db } = setup();
    const world = { read: db, newId: () => "the-new-one" };
    const skin = await draw(app, lines("いぬ", INK));
    await wear(app, { skinId: skin, parts: {}, colours: [] });
    const [ownerId, to] = [LOCAL_USER_ID, "the-new-one"];
    const drawn = lines("いぬ", BLUE);
    expect(mendSkin(world, LOCAL_USER_ID, skin, { ok: true, value: drawn })).toEqual({
      ok: true,
      value: {
        answer: { id: to },
        changes: [
          { kind: "skin_drawn", id: to, ownerId, skin: drawn },
          { kind: "works_repointed", ownerId, what: "skins", from: skin, to },
          { kind: "species_redrawn", ownerId, from: skin, to },
          {
            kind: "look_chosen",
            userId: LOCAL_USER_ID,
            appearance: { skinId: to, parts: {}, colours: [] },
          },
          { kind: "put_away_set", what: "skins", id: skin, putAway: true },
        ],
      },
    });

    const stage = await makeStage(app, "やま");
    const made = smallStage("たかいやま");
    expect(mendStage(world, LOCAL_USER_ID, stage, { ok: true, value: made })).toEqual({
      ok: true,
      value: {
        answer: { id: to },
        changes: [
          { kind: "stage_made", id: to, ownerId, stage: made },
          { kind: "works_repointed", ownerId, what: "stages", from: stage, to },
          { kind: "put_away_set", what: "stages", id: stage, putAway: true },
        ],
      },
    });
  });

  it("uses up no id for one that is refused", () => {
    const { db } = setup();
    let asked = 0;
    const world = { read: db, newId: () => `id-${asked++}` };
    expect(mendSkin(world, LOCAL_USER_ID, "nowhere", { ok: true, value: {} }).ok).toBe(false);
    expect(
      mendStage(world, LOCAL_USER_ID, "nowhere", { ok: true, value: smallStage("やま") }).ok,
    ).toBe(false);
    expect(asked).toBe(0);
  });
});
