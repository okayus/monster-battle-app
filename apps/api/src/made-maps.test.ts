import { eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { MAP_LIMITS, checkMadeMap } from "@mba/core";
import type { AdminMap, KeptMap, MapDesign, MapSummary, OfferedSpecies, TileKind } from "@mba/core";
import { mapEncounters, mapExits, maps } from "@mba/db";

import { LOCAL_USER_ID } from "./auth.js";
import { makeMap } from "./made-maps.js";
import { START_MAP_ID } from "./maps.js";
import { OTHER, another, as, counted, keep, send, setup, smallMap, starter } from "./testing.js";
import type { Asked } from "./testing.js";

// ---------------------------------------------------------------------------
// Helpers
//
// The map these tests keep (testing.ts):
//
//   @ . g >      @ (0,0) where a player comes in, > (3,0) the way out
//   T w . .      T (0,1) a tree, w (1,1) water
// ---------------------------------------------------------------------------

type Db = ReturnType<typeof setup>["db"];

const keepMap = (app: Asked, map: MapDesign) => keep(app, "/api/maps", map);

async function readDesign(app: Asked, id: string): Promise<KeptMap> {
  const res = await app.request(`/api/maps/${id}/design`);
  if (res.status !== 200) throw new Error(`expected 200, got ${res.status}`);
  return (await res.json()) as KeptMap;
}

const list = async (app: Asked) => (await (await app.request("/api/maps")).json()) as MapSummary[];

const offered = async (app: Asked) =>
  (await (await app.request("/api/species")).json()) as OfferedSpecies[];

/** Has the map the game begins on stop listing the rock: nothing of the game's has it turn up after that. */
async function unlistRock(app: Asked): Promise<void> {
  const start = ((await (await app.request("/api/admin/maps")).json()) as AdminMap[])[0];
  if (start === undefined) throw new Error("there is no starter map");
  const { id: _id, retired: _retired, ...input } = start;
  const encounters = start.encounters.filter((each) => each.speciesId !== "rock");
  const res = await send(app, "PUT", `/api/admin/maps/${START_MAP_ID}`, { ...input, encounters });
  if (res.status !== 200) throw new Error(`expected 200, got ${res.status}`);
}

const retireRock = (app: Asked) =>
  send(app, "PUT", "/api/admin/species/rock/retired", { retired: true });

/** The maps somebody made, and who turns up on them, to be compared with what there was before. */
function kept(db: Db) {
  const made = db.select().from(maps).where(isNotNull(maps.ownerId)).all();
  const ids = new Set(made.map((row) => row.id));
  const listed = db.select().from(mapEncounters).all();
  return { maps: made, encounters: listed.filter((row) => ids.has(row.mapId)) };
}

/** Hands a map over to somebody else, as if they had made it. */
function giveMapAway(db: Db, id: string): void {
  another(db);
  db.update(maps).set({ ownerId: OTHER }).where(eq(maps.id, id)).run();
}

/** A clock that says a second later every time it is asked. */
function ticking(from: Date): () => Date {
  let asked = 0;
  return () => new Date(from.getTime() + 1000 * asked++);
}

const THEN = new Date("2027-01-02T09:00:00Z");

// ---------------------------------------------------------------------------

describe("POST /api/maps", () => {
  it("keeps a map, and says where to find it", async () => {
    const { app } = setup();
    const design = smallMap("はらっぱ");
    const res = await send(app, "POST", "/api/maps", design);

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(res.headers.get("Location")).toBe(`/api/maps/${id}/design`);
    expect(await readDesign(app, id)).toEqual({ id, mine: true, ...design });
  });

  it("keeps it as a row of its maker's, stamped with the time it was kept, and who turns up beside it", async () => {
    const { app, db } = setup({ now: () => THEN });
    const encounters = [
      { speciesId: "rock", weight: 6 },
      { speciesId: "drop", weight: 1 },
    ];
    const id = await keepMap(app, smallMap("はらっぱ", { encounters }));

    expect(kept(db)).toEqual({
      maps: [
        {
          id,
          ownerId: LOCAL_USER_ID,
          name: "はらっぱ",
          width: 4,
          height: 2,
          tiles: JSON.stringify(smallMap("").tiles),
          spawnX: 0,
          spawnY: 0,
          exitX: 3,
          exitY: 0,
          createdAt: THEN,
          retiredAt: null,
          putAwayAt: null,
        },
      ],
      encounters: [
        { mapId: id, speciesId: "rock", weight: 6 },
        { mapId: id, speciesId: "drop", weight: 1 },
      ],
    });
    // It has no exit of the kind the game's own maps have: it says nowhere that it leads.
    expect(db.select().from(mapExits).all()).toEqual([]);
    // Who turns up comes back in the order of their ids, as it does for the game's maps.
    expect((await readDesign(app, id)).encounters).toEqual([
      { speciesId: "drop", weight: 1 },
      { speciesId: "rock", weight: 6 },
    ]);
  });

  it("keeps a map with no way out, and says nothing of one back", async () => {
    const { app, db } = setup();
    const id = await keepMap(app, smallMap("いきどまり", { exit: undefined }));
    expect(kept(db).maps).toMatchObject([{ exitX: null, exitY: null }]);
    expect(await readDesign(app, id)).not.toHaveProperty("exit");
  });

  it("keeps a map that nothing lives on", async () => {
    const { app } = setup();
    const id = await keepMap(app, smallMap("しずか", { encounters: [] }));
    expect((await readDesign(app, id)).encounters).toEqual([]);
  });

  it("keeps two maps that are the same apart", async () => {
    const { app } = setup();
    const first = await keepMap(app, smallMap("おなじ"));
    const second = await keepMap(app, smallMap("おなじ"));
    expect(second).not.toBe(first);
    expect(await list(app)).toHaveLength(2);
  });

  it("keeps nothing the body carried beside the map, and decides the owner and the id itself", async () => {
    const { app, db } = setup({ newId: () => "the-only-id" });
    const id = await keep(app, "/api/maps", {
      ...smallMap("はらっぱ"),
      id: "evil",
      ownerId: "evil",
      mine: "evil",
      retired: "evil",
      exits: [{ at: { x: 1, y: 0 }, to: { mapId: START_MAP_ID, position: { x: 1, y: 1 } } }],
      spawn: { x: 0, y: 0, evil: "evil" },
      encounters: [{ speciesId: "moss", weight: 1, evil: "evil" }],
    });

    expect(id).toBe("the-only-id");
    expect(JSON.stringify(kept(db))).not.toContain("evil");
    expect(kept(db).maps.map((row) => row.ownerId)).toEqual([LOCAL_USER_ID]);
    expect(db.select().from(mapExits).all()).toEqual([]);
  });

  describe("keeps the largest map there can be: the limit on the body is not what stops one", () => {
    it.each<[string, (text: string) => string]>([
      ["written as it is", (text) => text],
      // The same characters, as a client may send them: six bytes each.
      ["with every character of its name escaped", (text) => text.replaceAll("ん", "\\u3093")],
    ])("%s", async (_label, written) => {
      const { app } = setup();
      const { maxWidth, maxHeight, maxNameLength, maxWeight } = MAP_LIMITS;
      const largest: MapDesign = {
        name: "ん".repeat(maxNameLength),
        width: maxWidth,
        height: maxHeight,
        // The longest name a tile has.
        tiles: new Array<TileKind>(maxWidth * maxHeight).fill("grass"),
        spawn: { x: 0, y: 0 },
        exit: { x: maxWidth - 1, y: maxHeight - 1 },
        encounters: ["drop", "moss", "rock"].map((speciesId) => ({ speciesId, weight: maxWeight })),
      };
      expect(checkMadeMap(largest).ok).toBe(true);

      const body = written(JSON.stringify(largest));
      const length = new TextEncoder().encode(body).length;
      const res = await send(app, "POST", "/api/maps", body, { "Content-Length": `${length}` });
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      expect(await readDesign(app, id)).toMatchObject({ name: largest.name, exit: largest.exit });
    });
  });
});

/** What a map may be refused for. */
const REFUSED: [string, unknown, Record<string, unknown>][] = [
  ["a name that is only spaces", smallMap("  "), { kind: "bad_name" }],
  [
    "a map wider than a map may be",
    smallMap("ひろい", { width: MAP_LIMITS.maxWidth + 1 }),
    { kind: "bad_size", width: MAP_LIMITS.maxWidth + 1, height: 2 },
  ],
  [
    "fewer tiles than its size comes to",
    smallMap("たりない", { tiles: ["path"] }),
    { kind: "bad_tile_count", got: 1, expected: 8 },
  ],
  [
    "a place to come in on a tree",
    smallMap("き", { spawn: { x: 0, y: 1 } }),
    { kind: "bad_spawn", spawn: { x: 0, y: 1 } },
  ],
  [
    "a way out in the water",
    smallMap("みず", { exit: { x: 1, y: 1 } }),
    { kind: "bad_exit", at: { x: 1, y: 1 } },
  ],
  [
    "a way out where a player comes in",
    smallMap("おなじ", { exit: { x: 0, y: 0 } }),
    { kind: "bad_exit", at: { x: 0, y: 0 } },
  ],
  [
    "a monster that turns up no times in however many",
    smallMap("ぜろ", { encounters: [{ speciesId: "moss", weight: 0 }] }),
    { kind: "bad_weight", speciesId: "moss", weight: 0 },
  ],
  [
    "a monster that is listed twice",
    smallMap("にかい", {
      encounters: [
        { speciesId: "moss", weight: 1 },
        { speciesId: "moss", weight: 2 },
      ],
    }),
    { kind: "duplicate_encounter", speciesId: "moss" },
  ],
  [
    "a monster that is not there, after one that is",
    smallMap("いない", {
      encounters: [
        { speciesId: "moss", weight: 1 },
        { speciesId: "nobody", weight: 1 },
      ],
    }),
    { kind: "unknown_species", speciesId: "nobody" },
  ],
  [
    "a tile that is not a kind of tile",
    { ...smallMap("へん"), tiles: ["path", "lava"] },
    { kind: "malformed", at: "$.tiles[1]" },
  ],
  [
    "a way out that is a list of them",
    { ...smallMap("へん"), exit: [{ x: 3, y: 0 }] },
    { kind: "malformed", at: "$.exit" },
  ],
  // No way out is said by leaving it out. There is one way to say it.
  ["no way out, as null", { ...smallMap("へん"), exit: null }, { kind: "malformed", at: "$.exit" }],
  [
    "nobody to turn up, by leaving the list out",
    { ...smallMap("へん"), encounters: undefined },
    { kind: "malformed", at: "$.encounters" },
  ],
  ["a body that is not JSON", "{ not json", { kind: "bad_json" }],
];

describe("a POST of a map", () => {
  it.each(REFUSED)("rejects with 400, and keeps nothing, for %s", async (_label, body, error) => {
    const { app, db } = setup();
    await keepMap(app, smallMap("まえからある"));
    const before = kept(db);

    const res = await send(app, "POST", "/api/maps", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(kept(db)).toEqual(before);
  });

  it("rejects a monster that was retired: nothing new may have it turn up", async () => {
    const { app, db } = setup();
    await unlistRock(app);
    expect((await retireRock(app)).status).toBe(200);

    const res = await send(
      app,
      "POST",
      "/api/maps",
      smallMap("いわ", { encounters: [{ speciesId: "rock", weight: 1 }] }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { kind: "retired_species", speciesId: "rock" } });
    expect(kept(db).maps).toEqual([]);
  });

  it("answers 413 for a body over the limit, without parsing it", async () => {
    const max = 64 * 1024;
    const { app, db } = setup();
    const oversized = JSON.stringify({ ...smallMap("おおきい"), junk: "x".repeat(max) });
    const headers = { "Content-Length": String(oversized.length) };
    const res = await send(app, "POST", "/api/maps", oversized, headers);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: { kind: "body_too_large", max } });
    expect(kept(db).maps).toEqual([]);
  });
});

describe("GET /api/maps", () => {
  it("is empty where nothing was made: the maps that come with the game are not among them", async () => {
    const { app, db } = setup();
    expect(db.select().from(maps).all().length).toBeGreaterThan(0);
    expect(await list(app)).toEqual([]);
  });

  it("lists the maps of whoever asks by name, the newest first, and nobody else's", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const first = await keepMap(app, smallMap("いちばんめ"));
    const second = await keepMap(app, smallMap("にばんめ"));
    const third = await keepMap(app, smallMap("さんばんめ"));
    expect(await list(app)).toEqual([
      { id: third, name: "さんばんめ" },
      { id: second, name: "にばんめ" },
      { id: first, name: "いちばんめ" },
    ]);

    giveMapAway(db, second);
    expect((await list(app)).map((map) => map.id)).toEqual([third, first]);
    expect(await list(as(app, OTHER))).toEqual([{ id: second, name: "にばんめ" }]);
  });

  it("lists maps that were kept in the same second by name", async () => {
    const { app } = setup({ now: () => THEN, newId: counted() });
    for (const name of ["う", "あ", "い"]) await keepMap(app, smallMap(name));
    expect((await list(app)).map((map) => map.name)).toEqual(["あ", "い", "う"]);
  });

  it("leaves out a map that was put away", async () => {
    const { app, db } = setup();
    const id = await keepMap(app, smallMap("しまった"));
    const out = await keepMap(app, smallMap("だしてある"));
    db.update(maps).set({ putAwayAt: THEN }).where(eq(maps.id, id)).run();
    expect((await list(app)).map((map) => map.id)).toEqual([out]);
    // It is still there for whoever asks for it by id.
    expect((await readDesign(app, id)).name).toBe("しまった");
  });
});

describe("GET /api/maps/:id/design", () => {
  it("answers 404 for a map that is not there", async () => {
    const { app } = setup();
    const res = await app.request("/api/maps/nowhere/design");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });
  });

  it("answers 404 for a map that comes with the game: nobody made it", async () => {
    const { app } = setup();
    expect((await app.request(`/api/maps/${START_MAP_ID}`)).status).toBe(200);
    const res = await app.request(`/api/maps/${START_MAP_ID}/design`);
    expect(res.status).toBe(404);
  });

  it("hands out somebody else's map as it does one's own, and says that it is not", async () => {
    const { app, db } = setup();
    const id = await keepMap(app, smallMap("はらっぱ"));
    const mine = await readDesign(app, id);
    giveMapAway(db, id);
    expect(await readDesign(app, id)).toEqual({ ...mine, mine: false });
    expect(await readDesign(as(app, OTHER), id)).toEqual(mine);
    // Whose it is instead is not said.
    expect(JSON.stringify(await readDesign(app, id))).not.toContain(OTHER);
  });
});

describe("a map somebody made, and the game that comes with the app", () => {
  it("is not a map the game is walked on", async () => {
    const { app } = setup();
    const id = await keepMap(app, smallMap("はらっぱ"));
    const res = await app.request(`/api/maps/${id}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });

    // And a save cannot say that the player is on it.
    const save = await send(app, "PUT", "/api/save", { mapId: id, position: { x: 0, y: 0 } });
    expect(save.status).toBe(400);
    expect(await save.json()).toEqual({ error: { kind: "unknown_map", mapId: id } });
  });

  it("is not on the admin's list, and is not the admin's to change or to retire", async () => {
    const { app, db } = setup();
    const id = await keepMap(app, smallMap("はらっぱ"));
    const before = kept(db);

    const all = (await (await app.request("/api/admin/maps")).json()) as AdminMap[];
    expect(all.map((map) => map.id)).toEqual([START_MAP_ID]);

    const { exit: _exit, ...ground } = smallMap("とった");
    const replaced = await send(app, "PUT", `/api/admin/maps/${id}`, { ...ground, exits: [] });
    expect(replaced.status).toBe(404);
    for (const retired of [true, false]) {
      const res = await send(app, "PUT", `/api/admin/maps/${id}/retired`, { retired });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: { kind: "not_found" } });
    }
    expect(kept(db)).toEqual(before);
  });

  it("is nowhere an exit of the game's maps can lead", async () => {
    const { app, db } = setup();
    const id = await keepMap(app, smallMap("はらっぱ"));
    const { spawn } = starter();
    const start = ((await (await app.request("/api/admin/maps")).json()) as AdminMap[])[0];
    if (start === undefined) throw new Error("there is no starter map");
    const { id: _id, retired: _retired, ...input } = start;

    const exits = [{ at: spawn, to: { mapId: id, position: { x: 0, y: 0 } } }];
    const res = await send(app, "PUT", `/api/admin/maps/${START_MAP_ID}`, { ...input, exits });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { kind: "unknown_map", mapId: id } });
    expect(db.select().from(mapExits).all()).toEqual([]);
  });

  it("does not stand in the way of retiring a monster that turns up on it, and goes on having it", async () => {
    const { app } = setup();
    // Nothing of the game's lists the rock any more. A map somebody made does.
    await unlistRock(app);
    const rocky = [{ speciesId: "rock", weight: 1 }];
    const id = await keepMap(app, smallMap("いわば", { encounters: rocky }));

    expect((await retireRock(app)).status).toBe(200);
    expect((await readDesign(app, id)).encounters).toEqual(rocky);
  });
});

describe("GET /api/species", () => {
  it("lists the monsters there are to put in the grass, by name, with what each is drawn in", async () => {
    const { app } = setup();
    const res = await app.request("/api/species");
    expect(res.status).toBe(200);
    const all = (await res.json()) as OfferedSpecies[];
    // By what they are called, which is not the order of their ids.
    expect(all.map((each) => each.id)).toEqual(["rock", "drop", "moss"]);
    expect(all.map((each) => each.name)).toEqual([...all.map((each) => each.name)].sort());
    expect(all[2]).toEqual({ id: "moss", name: "モリダマ", skinId: "species-moss", mine: false });
  });

  it("says no more of a monster than that: not what it is like in a battle", async () => {
    const { app } = setup();
    for (const each of await offered(app)) {
      expect(Object.keys(each).sort()).toEqual(["id", "mine", "name", "skinId"]);
    }
  });

  it("offers what a map is kept with, and leaves out what a map is refused for", async () => {
    const { app } = setup();
    await unlistRock(app);
    expect((await retireRock(app)).status).toBe(200);

    const all = await offered(app);
    expect(all.map((each) => each.id)).toEqual(["drop", "moss"]);
    // Everything on the list at once, which a map may have.
    const encounters = all.map((each) => ({ speciesId: each.id, weight: 1 }));
    expect((await send(app, "POST", "/api/maps", smallMap("みんな", { encounters }))).status).toBe(
      201,
    );
    // And what is off it, which a map may not.
    const rocky = smallMap("いわ", { encounters: [{ speciesId: "rock", weight: 1 }] });
    expect((await send(app, "POST", "/api/maps", rocky)).status).toBe(400);
  });
});

describe("keeping a map, as a decision", () => {
  it("is one change, under an id the world gave, for whoever asked", () => {
    const { db } = setup();
    const map = smallMap("はらっぱ");
    expect(makeMap({ read: db, newId: () => "a-map" }, LOCAL_USER_ID, map)).toEqual({
      ok: true,
      value: {
        answer: { id: "a-map" },
        changes: [{ kind: "map_made", id: "a-map", ownerId: LOCAL_USER_ID, map }],
      },
    });
  });

  it("is a refusal and no change for one that lists nobody there is, and uses up no id", () => {
    const { db } = setup();
    let asked = 0;
    const world = { read: db, newId: () => `map-${asked++}` };
    const map = smallMap("いない", { encounters: [{ speciesId: "nobody", weight: 1 }] });
    expect(makeMap(world, LOCAL_USER_ID, map)).toEqual({
      ok: false,
      error: { kind: "unknown_species", speciesId: "nobody" },
    });
    expect(asked).toBe(0);
  });
});
