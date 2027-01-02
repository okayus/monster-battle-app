import { and, eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { WORK_LIMITS, viewMonster } from "@mba/core";
import type {
  BattleView,
  KeptWork,
  MapDesign,
  MonsterView,
  SaveData,
  TurnOutcome,
  WorkDesign,
  WorkPlay,
  WorkSave,
} from "@mba/core";
import { battles, maps, ownedMonsters, workMaps, workSaves, workStages, works } from "@mba/db";

import { LOCAL_USER_ID } from "./auth.js";
import { START_MAP_ID } from "./maps.js";
import { findSpecies } from "./monsters.js";
import { beginPlay } from "./playing.js";
import {
  OTHER,
  another,
  as,
  firstTile,
  giveAway,
  keep,
  mapsIn,
  ofMaps,
  ofStages,
  rolls,
  send,
  setup,
  smallMap,
  smallMonster,
  smallMove,
  smallStage,
  stagesIn,
} from "./testing.js";
import type { Asked } from "./testing.js";
import { saveInWork, travelInWork } from "./work-saves.js";

// ---------------------------------------------------------------------------
// Helpers
//
// The map these tests line up (testing.ts), for reading the coordinates:
//
//   @ . g >      @ (0,0) where a player comes in, > (3,0) the way out
//   T w . .      g (2,0) grass, T (0,1) a tree, w (1,1) water
//
// The battles are the ones of growth.test.ts. The player's monster in a work
// is a moss (24 health); "bite" has power 6.
//
// THE WIN. Rolls 0, 1, 0, 0 and then 0 for ever, on a map where only drops
// live: four turns, and the moss is left on 12 of 24, with 9 experience.
//
// THE LOSS. Rolls 0.9, 0, 0.999, 1 and then 1 for ever, on a map where only
// rocks live: the moss bumps, and faints on the sixth turn.
// ---------------------------------------------------------------------------

type Game = ReturnType<typeof setup>;
type Db = Game["db"];

const WIN = [0, 1, 0, 0];
const LOSS = [0.9, 0, 0.999, 1];
const DROP_IS_WORTH = 9;
const LEFT_AFTER_THE_WIN = 12;

const SPAWN = { x: 0, y: 0 };
const GRASS = { x: 2, y: 0 };
const EXIT = { x: 3, y: 0 };
const TREE = { x: 0, y: 1 };

const NOBODY: WorkDesign["cast"] = { skins: {}, names: {} };

const keepMap = (app: Asked, map: MapDesign) => keep(app, "/api/maps", map);

/** A map where only this species lives. */
const homeOf = (app: Asked, speciesId: string, name = "すみか") =>
  keepMap(app, smallMap(name, { encounters: [{ speciesId, weight: 1 }] }));

function workOf(mapIds: readonly string[], overrides: Partial<WorkDesign> = {}): WorkDesign {
  return { name: "ぼうけん", cast: NOBODY, places: ofMaps(mapIds), ...overrides };
}

const keepWork = (app: Asked, mapIds: readonly string[]) => keep(app, "/api/works", workOf(mapIds));

/** A work of so many of the small map, each under a name that says which it is. */
async function corridor(app: Asked, count: number): Promise<{ id: string; mapIds: string[] }> {
  const mapIds: string[] = [];
  for (let n = 1; n <= count; n++) mapIds.push(await keepMap(app, smallMap(`マップ${n}`)));
  return { id: await keepWork(app, mapIds), mapIds };
}

async function readWork(app: Asked, id: string): Promise<KeptWork> {
  const res = await app.request(`/api/works/${id}`);
  if (res.status !== 200) throw new Error(`expected 200, got ${res.status}`);
  return (await res.json()) as KeptWork;
}

const play = (app: Asked, workId: string) =>
  app.request(`/api/works/${workId}/play`, { method: "POST" });

/** Opens a work, for the first time or again, and says where the player is in it. */
async function open(app: Asked, workId: string): Promise<WorkPlay> {
  const res = await play(app, workId);
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`opening a work: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as WorkPlay;
}

const put = (app: Asked, workId: string, save: unknown) =>
  send(app, "PUT", `/api/works/${workId}/save`, save);

/** Walks to a tile of the map the player is on. It has to be one that can be walked to. */
async function walk(app: Asked, workId: string, save: WorkSave): Promise<void> {
  const res = await put(app, workId, save);
  if (res.status !== 200) throw new Error(`walking: ${res.status} ${await res.text()}`);
}

const travel = (app: Asked, workId: string, body?: unknown) =>
  body === undefined
    ? app.request(`/api/works/${workId}/travel`, { method: "POST" })
    : send(app, "POST", `/api/works/${workId}/travel`, body);

/** Goes on to the next map of a corridor, from wherever the player is on this one. */
async function goOn(app: Asked, workId: string, place: number): Promise<void> {
  await walk(app, workId, { place, position: EXIT });
  const res = await travel(app, workId);
  if (res.status !== 200) throw new Error(`going on: ${res.status} ${await res.text()}`);
}

const search = (app: Asked, workId: string) =>
  app.request(`/api/works/${workId}/battles`, { method: "POST" });

async function begin(app: Asked, workId: string): Promise<BattleView> {
  const res = await search(app, workId);
  if (res.status !== 201) throw new Error(`expected a new battle, got ${res.status}`);
  return (await res.json()) as BattleView;
}

/** Plays the same move until the battle ends, and hands back the turn that ended it. */
async function playOut(app: Asked, start: BattleView, moveId = "bite"): Promise<TurnOutcome> {
  let battle = start;
  for (let n = 0; n < 100; n++) {
    const res = await send(app, "POST", `/api/battles/${battle.id}/turn`, {
      moveId,
      turn: battle.turn,
    });
    if (res.status !== 200) throw new Error(`turn ${battle.turn} was refused: ${res.status}`);
    const outcome = (await res.json()) as TurnOutcome;
    if (outcome.battle.status !== "ongoing") return outcome;
    battle = outcome.battle;
  }
  throw new Error("the battle did not end");
}

async function refusal(res: Response | Promise<Response>) {
  const answered = await res;
  return { status: answered.status, error: ((await answered.json()) as { error: unknown }).error };
}

/** Everything that is kept of anybody playing a work. */
function played(db: Db) {
  return {
    saves: db.select().from(workSaves).all(),
    monsters: db.select().from(ownedMonsters).where(isNotNull(ownedMonsters.workId)).all(),
  };
}

/** What is stored of the monster a player has in a work. */
function partnerRow(db: Db, workId: string, userId: string = LOCAL_USER_ID) {
  const row = db
    .select()
    .from(ownedMonsters)
    .where(and(eq(ownedMonsters.userId, userId), eq(ownedMonsters.workId, workId)))
    .get();
  if (row === undefined) throw new Error("the player has no monster in this work");
  return row;
}

/** What is stored of the monster they have in the game that comes with the app. */
function worldMonster(db: Db) {
  const rows = db.select().from(ownedMonsters).where(eq(ownedMonsters.userId, LOCAL_USER_ID)).all();
  const row = rows.find((each) => each.workId === null);
  if (row === undefined) throw new Error("the player has no monster");
  return { id: row.id, exp: row.exp, damage: row.damage };
}

const worldSave = async (app: Asked) => (await (await app.request("/api/save")).json()) as SaveData;

/** A work of maps that gives whoever plays it this monster. */
function withPartner(mapIds: readonly string[], partnerId: string): WorkDesign {
  return workOf(mapIds, { places: { kind: "maps", mapIds, partnerId } });
}

/** The monster a work is stored to give, or null where its maker chose none. */
function partnerOfWork(db: Db, workId: string): string | null | undefined {
  return db.select({ id: works.partnerSpeciesId }).from(works).where(eq(works.id, workId)).get()
    ?.id;
}

/** Takes a species of the game's own out of use, the way the admin screen would: first off the map it is on. */
async function retireSpecies(app: Asked, speciesId: string): Promise<void> {
  const all = (await (await app.request("/api/admin/maps")).json()) as {
    id: string;
    retired: boolean;
    encounters: { speciesId: string }[];
  }[];
  for (const { id, retired: _retired, ...map } of all) {
    if (!map.encounters.some((each) => each.speciesId === speciesId)) continue;
    const without = map.encounters.filter((each) => each.speciesId !== speciesId);
    const res = await send(app, "PUT", `/api/admin/maps/${id}`, { ...map, encounters: without });
    if (res.status !== 200) throw new Error(`taking it off a map: ${await res.text()}`);
  }
  const res = await send(app, "PUT", `/api/admin/species/${speciesId}/retired`, { retired: true });
  if (res.status !== 200) throw new Error(`retiring a species: ${await res.text()}`);
}

const THEN = new Date("2027-01-02T09:00:00Z");

// ---------------------------------------------------------------------------

describe("a work of maps", () => {
  it("is kept with its maps in the order they lie, each with what it is called", async () => {
    const { app, db } = setup();
    const [field, cave] = [
      await keepMap(app, smallMap("はらっぱ")),
      await keepMap(app, smallMap("どうくつ")),
    ];
    // Not the same read from either end, so that an order turned round would show.
    const id = await keepWork(app, [cave, field, field]);

    expect(await readWork(app, id)).toEqual({
      id,
      name: "ぼうけん",
      mine: true,
      cast: NOBODY,
      places: {
        kind: "maps",
        maps: [
          { id: cave, name: "どうくつ" },
          { id: field, name: "はらっぱ" },
          { id: field, name: "はらっぱ" },
        ],
      },
    });
    expect(db.select().from(workMaps).all()).toEqual([
      { workId: id, position: 0, mapId: cave },
      { workId: id, position: 1, mapId: field },
      { workId: id, position: 2, mapId: field },
    ]);
    expect(db.select().from(workStages).all()).toEqual([]);
  });

  it("can have a map in it that was put away: what is put away is only off the lists", async () => {
    const { app, db } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    db.update(maps).set({ putAwayAt: THEN }).where(eq(maps.id, field)).run();
    const id = await keepWork(app, [field]);
    expect(mapsIn(await readWork(app, id))).toEqual([{ id: field, name: "はらっぱ" }]);
  });

  it("keeps as many maps as a work may have", async () => {
    const { app } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    const id = await keepWork(app, new Array<string>(WORK_LIMITS.maxMaps).fill(field));
    expect(mapsIn(await readWork(app, id))).toHaveLength(WORK_LIMITS.maxMaps);
  });

  it("takes a work at its word for which kind it is: stages beside its maps are not kept", async () => {
    const { app, db } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    const hill = await keep(app, "/api/stages", smallStage("やま"));
    const id = await keep(app, "/api/works", {
      ...workOf([field]),
      places: { kind: "maps", mapIds: [field], stageIds: [hill] },
    });
    expect((await readWork(app, id)).places).toEqual({
      kind: "maps",
      maps: [{ id: field, name: "はらっぱ" }],
    });
    expect(db.select().from(workStages).all()).toEqual([]);
  });

  it("is written over as a work of stages, and back, with nothing of the other kind left in it", async () => {
    const { app, db } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    const hill = await keep(app, "/api/stages", smallStage("やま"));
    const id = await keepWork(app, [field, field]);

    const staged = { ...workOf([]), places: ofStages([hill]) };
    expect((await send(app, "PUT", `/api/works/${id}`, staged)).status).toBe(200);
    expect(stagesIn(await readWork(app, id))).toEqual([{ id: hill, name: "やま" }]);
    expect(db.select().from(workMaps).all()).toEqual([]);

    expect((await send(app, "PUT", `/api/works/${id}`, workOf([field]))).status).toBe(200);
    expect(mapsIn(await readWork(app, id))).toEqual([{ id: field, name: "はらっぱ" }]);
    expect(db.select().from(workStages).all()).toEqual([]);
    expect(db.select().from(workMaps).all()).toHaveLength(1);
  });

  it("keeps the monster whoever plays it is given, and says it back", async () => {
    const { app, db } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    const id = await keep(app, "/api/works", withPartner([field], "drop"));

    expect((await readWork(app, id)).places).toEqual({
      kind: "maps",
      maps: [{ id: field, name: "はらっぱ" }],
      partnerId: "drop",
    });
    expect(partnerOfWork(db, id)).toBe("drop");
    // One that says nothing of it is kept with none, and says nothing of it back.
    const plain = await keepWork(app, [field]);
    expect(partnerOfWork(db, plain)).toBeNull();
    expect((await readWork(app, plain)).places).not.toHaveProperty("partnerId");
  });

  it("is written over with another monster, and with none", async () => {
    const { app, db } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    const id = await keep(app, "/api/works", withPartner([field], "drop"));

    expect((await send(app, "PUT", `/api/works/${id}`, withPartner([field], "rock"))).status).toBe(
      200,
    );
    expect(partnerOfWork(db, id)).toBe("rock");
    expect((await send(app, "PUT", `/api/works/${id}`, workOf([field]))).status).toBe(200);
    expect(partnerOfWork(db, id)).toBeNull();
  });

  it("has no monster to give as a work of stages, whatever was sent with it", async () => {
    const { app, db } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    const hill = await keep(app, "/api/stages", smallStage("やま"));
    const id = await keep(app, "/api/works", withPartner([field], "drop"));

    const staged = {
      ...workOf([]),
      places: { kind: "stages", stageIds: [hill], partnerId: "rock" },
    };
    expect((await send(app, "PUT", `/api/works/${id}`, staged)).status).toBe(200);
    expect(partnerOfWork(db, id)).toBeNull();
    expect((await readWork(app, id)).places).toEqual({
      kind: "stages",
      stages: [{ id: hill, name: "やま" }],
    });
    expect(partnerOfWork(db, await keep(app, "/api/works", staged))).toBeNull();
  });

  it("may give a monster its maker made, put away or not", async () => {
    const { app, db } = setup();
    const field = await keepMap(app, smallMap("はらっぱ"));
    const [out, away] = [
      await keep(app, "/api/species", smallMonster("だしてある")),
      await keep(app, "/api/species", smallMonster("しまった")),
    ];
    const put = await send(app, "PUT", `/api/species/${away}/put-away`, { putAway: true });
    expect(put.status).toBe(200);

    for (const partnerId of [out, away]) {
      const id = await keep(app, "/api/works", withPartner([field], partnerId));
      expect(partnerOfWork(db, id)).toBe(partnerId);
    }
  });

  /** What a work of maps may be refused for. `field` is the id of a map that is there, and the asker's. */
  type Why = Record<string, unknown>;
  const REFUSED: [
    string,
    (field: string, theirs: string) => unknown,
    Why | ((theirs: string) => Why),
  ][] = [
    [
      "a work with no map",
      () => workOf([]),
      { kind: "bad_map_count", got: 0, min: 1, max: WORK_LIMITS.maxMaps },
    ],
    [
      "a map more than a work may have",
      (field) => workOf(new Array<string>(WORK_LIMITS.maxMaps + 1).fill(field)),
      {
        kind: "bad_map_count",
        got: WORK_LIMITS.maxMaps + 1,
        min: 1,
        max: WORK_LIMITS.maxMaps,
      },
    ],
    [
      "a map that is not there, after one that is",
      (field) => workOf([field, "nowhere"]),
      { kind: "unknown_map", mapId: "nowhere" },
    ],
    [
      "a map that comes with the game: nobody made it",
      (field) => workOf([field, START_MAP_ID]),
      { kind: "not_own_map", mapId: START_MAP_ID },
    ],
    [
      "maps that are not a list of ids",
      (field) => ({ ...workOf([field]), places: { kind: "maps", mapIds: [{ id: field }] } }),
      { kind: "malformed", at: "$.places.mapIds[0]" },
    ],
    [
      "a work of maps that lists stages",
      (field) => ({ ...workOf([field]), places: { kind: "maps", stageIds: [field] } }),
      { kind: "malformed", at: "$.places.mapIds" },
    ],
    [
      "a monster to give that is not there",
      (field) => withPartner([field], "nobody"),
      { kind: "unknown_species", speciesId: "nobody" },
    ],
    [
      "a monster to give that is not an id",
      (field) => ({ ...workOf([field]), places: { kind: "maps", mapIds: [field], partnerId: 7 } }),
      { kind: "malformed", at: "$.places.partnerId" },
    ],
    [
      "a monster to give that somebody else made",
      (field, theirs) => withPartner([field], theirs),
      (theirs: string) => ({ kind: "not_own_species", speciesId: theirs }),
    ],
    [
      "a monster to give that was retired",
      (field) => withPartner([field], "rock"),
      { kind: "retired_species", speciesId: "rock" },
    ],
  ];

  describe.each(["POST", "PUT"])("sent with %s", (method) => {
    const kept = (db: Db) => ({
      works: db.select().from(works).all(),
      maps: db.select().from(workMaps).all(),
      stages: db.select().from(workStages).all(),
    });

    it.each(REFUSED)("is refused with 400, and changes nothing, for %s", async (_l, body, why) => {
      const { app, db } = setup();
      const field = await keepMap(app, smallMap("はらっぱ"));
      const id = await keep(app, "/api/works", withPartner([field], "drop"));
      // A monster somebody else made, and one of the game's that is out of use.
      const theirs = await keep(app, "/api/species", smallMonster("ひとの"));
      giveAway(db, "species", theirs);
      await retireSpecies(app, "rock");
      const before = kept(db);

      const path = method === "POST" ? "/api/works" : `/api/works/${id}`;
      const res = await send(app, method, path, body(field, theirs));
      expect(res.status).toBe(400);
      const error = typeof why === "function" ? why(theirs) : why;
      expect(await res.json()).toEqual({ error });
      expect(kept(db)).toEqual(before);
    });

    it("is refused for somebody else's map, which that somebody can line up themselves", async () => {
      const { app, db } = setup();
      another(db);
      const her = as(app, OTHER);
      const [mine, hers] = [
        await keepMap(app, smallMap("じぶんの")),
        await keepMap(her, smallMap("ひとの")),
      ];
      const id = await keepWork(app, [mine]);
      const before = kept(db);

      const path = method === "POST" ? "/api/works" : `/api/works/${id}`;
      const res = await send(app, method, path, workOf([mine, hers]));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "not_own_map", mapId: hers } });
      expect(kept(db)).toEqual(before);

      // And what is hers to line up is not what is mine.
      expect(await refusal(send(her, "POST", "/api/works", workOf([hers, mine])))).toEqual({
        status: 400,
        error: { kind: "not_own_map", mapId: mine },
      });
      expect((await send(her, "POST", "/api/works", workOf([hers]))).status).toBe(201);
    });
  });
});

describe("POST /api/works/:id/play", () => {
  it("opens a work where it begins, and gives the player a monster for it", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 2);

    const res = await play(app, id);
    expect(res.status).toBe(201);
    const opened = (await res.json()) as WorkPlay;

    const moss = findSpecies(db, "moss");
    if (moss === undefined) throw new Error("the seed has no moss");
    const given = partnerRow(db, id);
    const { exit: _exit, encounters: _encounters, ...ground } = smallMap("マップ1");
    expect(opened).toEqual({
      place: 0,
      position: SPAWN,
      count: 2,
      map: { ...ground, exit: EXIT },
      // As the species is: level 1, unhurt, and in no battle.
      partner: viewMonster(
        { id: given.id, species: moss, nickname: null, exp: 0, damage: 0 },
        null,
      ),
    });
    expect(opened.partner).toMatchObject({ level: 1, exp: 0, hp: 24, maxHp: 24, battleId: null });
  });

  it("gives the monster its maker chose for it, to whoever opens it", async () => {
    const { app, db } = setup();
    another(db);
    const her = as(app, OTHER);
    const move = await keep(app, "/api/moves", smallMove("ひっかく"));
    const monster = await keep(app, "/api/species", smallMonster("あいぼう", { moveIds: [move] }));
    const field = await keepMap(app, smallMap("はらっぱ"));
    const id = await keep(app, "/api/works", withPartner([field], monster));

    for (const who of [app, her]) {
      const res = await play(who, id);
      expect(res.status).toBe(201);
      // As its maker made it: its numbers, its picture, and the move it knows.
      expect(((await res.json()) as WorkPlay).partner).toMatchObject({
        name: "あいぼう",
        skinId: "species-rock",
        level: 1,
        hp: 17,
        maxHp: 17,
        attack: 4,
        defense: 3,
        moves: [{ id: move, name: "ひっかく", power: 9 }],
      });
    }
    expect(partnerRow(db, id).speciesId).toBe(monster);
    expect(partnerRow(db, id, OTHER).speciesId).toBe(monster);
  });

  it("leaves whoever began it with the monster they were given, when it is written over with another", async () => {
    const { app, db } = setup();
    another(db);
    const field = await keepMap(app, smallMap("はらっぱ"));
    const id = await keepWork(app, [field]);
    const mine = await open(app, id);
    expect(partnerRow(db, id).speciesId).toBe("moss");

    expect((await send(app, "PUT", `/api/works/${id}`, withPartner([field], "drop"))).status).toBe(
      200,
    );
    const again = await play(app, id);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(mine);
    expect(partnerRow(db, id).speciesId).toBe("moss");
    // Whoever comes to it after that is given the other.
    expect((await open(as(app, OTHER), id)).partner.skinId).toBe("species-drop");
    expect(partnerRow(db, id, OTHER).speciesId).toBe("drop");
  });

  it("goes on giving a monster that was put away, or taken out of use, since it was chosen", async () => {
    const { app, db } = setup();
    another(db);
    const field = await keepMap(app, smallMap("はらっぱ"));
    const own = await keep(app, "/api/species", smallMonster("しまう"));
    const [made, games] = [
      await keep(app, "/api/works", withPartner([field], own)),
      await keep(app, "/api/works", withPartner([field], "rock")),
    ];
    const put = await send(app, "PUT", `/api/species/${own}/put-away`, { putAway: true });
    expect(put.status).toBe(200);
    await retireSpecies(app, "rock");

    const her = as(app, OTHER);
    expect((await open(her, made)).partner.name).toBe("しまう");
    expect((await open(her, games)).partner.skinId).toBe("species-rock");
    expect(partnerRow(db, made, OTHER).speciesId).toBe(own);
    expect(partnerRow(db, games, OTHER).speciesId).toBe("rock");
    // And the work is kept again as it is: what it has, it may go on having.
    expect((await send(app, "PUT", `/api/works/${made}`, withPartner([field], own))).status).toBe(
      200,
    );
  });

  it("sends the map as it is walked on: not its id, and not who turns up on it", async () => {
    const { app } = setup();
    const { id, mapIds } = await corridor(app, 1);
    const opened = await open(app, id);
    expect(Object.keys(opened.map).sort()).toEqual(
      ["exit", "height", "name", "spawn", "tiles", "width"].sort(),
    );
    expect(JSON.stringify(opened)).not.toContain(mapIds[0]);
  });

  it("gives the monster once: opening the work again answers the same, and writes nothing", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 2);
    const first = await open(app, id);
    const before = played(db);
    expect(before.monsters).toHaveLength(1);

    const again = await play(app, id);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
    expect(played(db)).toEqual(before);
  });

  it("keeps the monster apart from the ones of the game that comes with the app", async () => {
    const { app, db } = setup();
    const list = async () => (await (await app.request("/api/monsters")).json()) as MonsterView[];
    const before = await list();
    expect(before).toHaveLength(1);

    const { id } = await corridor(app, 1);
    const { partner } = await open(app, id);
    expect(await list()).toEqual(before);
    expect(partner.id).not.toBe(before[0]?.id);
    expect(partnerRow(db, id)).toMatchObject({ id: partner.id, workId: id, speciesId: "moss" });
  });

  it("gives a monster a work, and a monster a player", async () => {
    const { app, db } = setup();
    another(db);
    const her = as(app, OTHER);
    const [first, second] = [await corridor(app, 1), await corridor(app, 1)];

    const mine = [await open(app, first.id), await open(app, second.id)];
    const hers = await open(her, first.id);
    const ids = [...mine, hers].map((opened) => opened.partner.id);
    expect(new Set(ids).size).toBe(3);
    expect(partnerRow(db, first.id, OTHER).id).toBe(hers.partner.id);
    expect(played(db).monsters).toHaveLength(3);
  });

  it("opens somebody else's work as it does one's own: a work is for everybody to play", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 1);
    giveAway(db, "works", id);
    expect((await play(app, id)).status).toBe(201);
    expect((await open(as(app, OTHER), id)).place).toBe(0);
  });

  it("answers 404 for a work that is not there, and gives nothing", async () => {
    const { app, db } = setup();
    expect(await refusal(play(app, "nowhere"))).toEqual({
      status: 404,
      error: { kind: "not_found" },
    });
    expect(played(db).monsters).toEqual([]);
  });

  it("answers 400 for a work of stages: nobody is anywhere in one, as far as the server knows", async () => {
    const { app, db } = setup();
    const hill = await keep(app, "/api/stages", smallStage("やま"));
    const id = await keep(app, "/api/works", { ...workOf([]), places: ofStages([hill]) });

    const asked = [play(app, id), put(app, id, { place: 0, position: SPAWN }), travel(app, id)];
    for (const res of [...asked, search(app, id)]) {
      expect(await refusal(res)).toEqual({ status: 400, error: { kind: "work_has_no_maps" } });
    }
    expect(played(db)).toEqual({ saves: [], monsters: [] });
  });

  it("says which battle the monster is in the middle of", async () => {
    const { app } = setup();
    const id = await keepWork(app, [await homeOf(app, "drop")]);
    await open(app, id);
    await walk(app, id, { place: 0, position: GRASS });
    const battle = await begin(app, id);
    expect((await open(app, id)).partner.battleId).toBe(battle.id);
  });

  it("is one change for somebody who opens a work for the first time, and none after that", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 1);
    const world = { read: db, newId: () => "a-monster" };

    const first = beginPlay(world, LOCAL_USER_ID, id);
    expect(first.ok && first.value.changes).toEqual([
      {
        kind: "partner_given",
        id: "a-monster",
        userId: LOCAL_USER_ID,
        workId: id,
        speciesId: "moss",
      },
    ]);
    expect(first.ok && first.value.answer.isNew).toBe(true);

    await open(app, id);
    let asked = 0;
    const again = beginPlay({ read: db, newId: () => `id-${asked++}` }, LOCAL_USER_ID, id);
    expect(again.ok && again.value.changes).toEqual([]);
    expect(again.ok && again.value.answer.isNew).toBe(false);
    expect(asked).toBe(0);
  });
});

describe("PUT /api/works/:id/save", () => {
  it("stores a position the player could have walked to, and says it back", async () => {
    const { app, db } = setup({ now: () => THEN });
    const { id } = await corridor(app, 2);
    const wanted = { place: 0, position: { x: 3, y: 1 } };

    const res = await put(app, id, wanted);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(wanted);
    expect(await open(app, id)).toMatchObject(wanted);
    expect(played(db).saves).toEqual([
      { userId: LOCAL_USER_ID, workId: id, place: 0, x: 3, y: 1, updatedAt: THEN },
    ]);
  });

  it("keeps one position a player and a work: saving again replaces it", async () => {
    const { app, db } = setup();
    another(db);
    const her = as(app, OTHER);
    const [first, second] = [await corridor(app, 1), await corridor(app, 1)];

    await walk(app, first.id, { place: 0, position: { x: 1, y: 0 } });
    await walk(app, first.id, { place: 0, position: GRASS });
    await walk(app, second.id, { place: 0, position: { x: 1, y: 0 } });
    await walk(her, first.id, { place: 0, position: EXIT });

    expect(played(db).saves).toHaveLength(3);
    expect((await open(app, first.id)).position).toEqual(GRASS);
    expect((await open(app, second.id)).position).toEqual({ x: 1, y: 0 });
    expect((await open(her, first.id)).position).toEqual(EXIT);
  });

  it("does not move the player in the game that comes with the app, and is not moved by it", async () => {
    const { app } = setup();
    const { id } = await corridor(app, 1);
    const home = await worldSave(app);

    await walk(app, id, { place: 0, position: GRASS });
    expect(await worldSave(app)).toEqual(home);

    const grass = { mapId: START_MAP_ID, position: firstTile("grass") };
    expect((await send(app, "PUT", "/api/save", grass)).status).toBe(200);
    expect((await open(app, id)).position).toEqual(GRASS);
  });

  it("measures the next walk from the position it stored", async () => {
    // Where a player comes in is walled off from the rest:   @ T g >
    //                                                        T w . .
    const { app } = setup();
    const walled = smallMap("かべ", {
      tiles: ["path", "tree", "grass", "path", "tree", "water", "path", "path"],
    });
    const id = await keepWork(app, [await keepMap(app, walled)]);

    expect(await refusal(put(app, id, { place: 0, position: GRASS }))).toMatchObject({
      status: 400,
      error: { kind: "unreachable", position: GRASS },
    });
    expect((await open(app, id)).position).toEqual(SPAWN);
  });

  it("measures a walk from where the player is, and not from where the map is come in on", async () => {
    // The same wall. Somebody who is beyond it can walk on that side of it, and not back.
    const { app, db } = setup();
    const walled = smallMap("かべ", {
      tiles: ["path", "tree", "grass", "path", "tree", "water", "path", "path"],
    });
    const id = await keepWork(app, [await keepMap(app, walled)]);
    db.insert(workSaves)
      .values({ userId: LOCAL_USER_ID, workId: id, place: 0, ...GRASS, updatedAt: THEN })
      .run();

    expect((await put(app, id, { place: 0, position: EXIT })).status).toBe(200);
    expect(await refusal(put(app, id, { place: 0, position: SPAWN }))).toMatchObject({
      status: 400,
      error: { kind: "unreachable", position: SPAWN },
    });
  });

  it.each<[string, unknown, (mapId: string) => Record<string, unknown>]>([
    [
      "a tile that cannot be stood on",
      { place: 0, position: TREE },
      (mapId) => ({ kind: "cannot_stand", mapId, position: TREE }),
    ],
    [
      "a tile off the map",
      { place: 0, position: { x: 4, y: 0 } },
      (mapId) => ({ kind: "cannot_stand", mapId, position: { x: 4, y: 0 } }),
    ],
    [
      "another map of the work: that takes a way out",
      { place: 1, position: SPAWN },
      () => ({ kind: "wrong_place", place: 1, current: 0 }),
    ],
    [
      "a map the work does not have",
      { place: -1, position: SPAWN },
      () => ({ kind: "wrong_place", place: -1, current: 0 }),
    ],
    [
      "a position between two tiles",
      { place: 0, position: { x: 1.5, y: 0 } },
      () => ({ kind: "malformed", at: "$.position.x" }),
    ],
    [
      "a position with no map to be on",
      { position: SPAWN },
      () => ({ kind: "malformed", at: "$.place" }),
    ],
    [
      "a place between two maps",
      { place: 0.5, position: SPAWN },
      () => ({ kind: "malformed", at: "$.place" }),
    ],
    ["a body that is not JSON", "{ not json", () => ({ kind: "bad_json" })],
  ])("rejects with 400, and stores nothing, for %s", async (_label, body, error) => {
    const { app, db } = setup();
    const { id, mapIds } = await corridor(app, 2);
    await walk(app, id, { place: 0, position: { x: 1, y: 0 } });
    const before = played(db);

    expect(await refusal(put(app, id, body))).toEqual({
      status: 400,
      error: error(mapIds[0] ?? ""),
    });
    expect(played(db)).toEqual(before);
  });

  it("answers 404 for a work that is not there", async () => {
    const { app } = setup();
    expect(await refusal(put(app, "nowhere", { place: 0, position: SPAWN }))).toEqual({
      status: 404,
      error: { kind: "not_found" },
    });
  });

  it("answers 413 for a body over the limit, without parsing it", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 1);
    const oversized = JSON.stringify({ place: 0, position: SPAWN, junk: "x".repeat(1024) });
    const res = await send(app, "PUT", `/api/works/${id}/save`, oversized, {
      "Content-Length": String(oversized.length),
    });
    expect(res.status).toBe(413);
    expect(played(db).saves).toEqual([]);
  });

  it("is one change, rebuilt from what was checked", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 1);
    const wanted = { place: 0, position: { ...GRASS, evil: "evil" }, evil: "evil" };
    const decided = saveInWork({ read: db }, LOCAL_USER_ID, id, wanted);
    const at = { place: 0, position: wanted.position };
    expect(decided).toEqual({
      ok: true,
      value: {
        answer: at,
        changes: [{ kind: "work_player_placed", userId: LOCAL_USER_ID, workId: id, at }],
      },
    });
    expect(decided.ok && Object.keys(decided.value.answer)).toEqual(["place", "position"]);
  });
});

describe("POST /api/works/:id/travel", () => {
  it("takes the player on, from the way out of one map to where the next is come in on", async () => {
    const { app } = setup();
    const { id } = await corridor(app, 3);
    await walk(app, id, { place: 0, position: EXIT });

    const res = await travel(app, id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ cleared: false });
    expect(await open(app, id)).toMatchObject({
      place: 1,
      position: SPAWN,
      count: 3,
      map: { name: "マップ2" },
    });
  });

  it("takes the player back, from where a map is come in on to the way out of the one before", async () => {
    const { app } = setup();
    const { id } = await corridor(app, 3);
    await goOn(app, id, 0);
    await goOn(app, id, 1);
    expect(await open(app, id)).toMatchObject({ place: 2, position: SPAWN });

    expect(await (await travel(app, id)).json()).toEqual({ cleared: false });
    expect(await open(app, id)).toMatchObject({
      place: 1,
      position: EXIT,
      map: { name: "マップ2" },
    });
  });

  it("has no way back from the first map", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 2);
    expect(await refusal(travel(app, id))).toEqual({
      status: 400,
      error: { kind: "no_exit_here" },
    });
    expect(played(db).saves).toEqual([]);
  });

  it("goes nowhere from a tile that is no way out", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 2);
    await goOn(app, id, 0);
    await walk(app, id, { place: 1, position: GRASS });
    const before = played(db);

    expect(await refusal(travel(app, id))).toEqual({
      status: 400,
      error: { kind: "no_exit_here" },
    });
    expect(played(db)).toEqual(before);
  });

  it("says that the work is cleared on the last way out of all, and leaves the player standing there", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 2);
    await goOn(app, id, 0);
    await walk(app, id, { place: 1, position: EXIT });
    const before = played(db);

    // As often as it is asked: nothing is written down about it.
    for (let n = 0; n < 2; n++) {
      const res = await travel(app, id);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ cleared: true });
    }
    expect(played(db)).toEqual(before);
    expect(await open(app, id)).toMatchObject({ place: 1, position: EXIT });
  });

  it("makes the way out of an only map the end of the work", async () => {
    const { app } = setup();
    const { id } = await corridor(app, 1);
    await walk(app, id, { place: 0, position: EXIT });
    expect(await (await travel(app, id)).json()).toEqual({ cleared: true });
  });

  it("goes no further from a map without a way out", async () => {
    const { app } = setup();
    const end = await keepMap(app, smallMap("いきどまり", { exit: undefined }));
    const id = await keepWork(app, [end, end]);
    await walk(app, id, { place: 0, position: EXIT });
    expect(await refusal(travel(app, id))).toEqual({
      status: 400,
      error: { kind: "no_exit_here" },
    });
  });

  it("decides where to from its own record: a body that names somewhere else changes nothing", async () => {
    const { app } = setup();
    const { id } = await corridor(app, 3);
    await walk(app, id, { place: 0, position: EXIT });
    const res = await travel(app, id, { place: 2, position: GRASS, to: 2, cleared: true });
    expect(await res.json()).toEqual({ cleared: false });
    expect(await open(app, id)).toMatchObject({ place: 1, position: SPAWN });
  });

  it("takes each player through for themselves", async () => {
    const { app, db } = setup();
    another(db);
    const her = as(app, OTHER);
    const { id } = await corridor(app, 2);
    await goOn(app, id, 0);
    expect(await open(app, id)).toMatchObject({ place: 1 });
    expect(await open(her, id)).toMatchObject({ place: 0, position: SPAWN });
  });

  it("answers 404 for a work that is not there", async () => {
    const { app } = setup();
    expect(await refusal(travel(app, "nowhere"))).toEqual({
      status: 404,
      error: { kind: "not_found" },
    });
  });

  it("is one change on the way on, and none at the end", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 2);
    await walk(app, id, { place: 0, position: EXIT });
    expect(travelInWork({ read: db }, LOCAL_USER_ID, id)).toEqual({
      ok: true,
      value: {
        answer: { cleared: false },
        changes: [
          {
            kind: "work_player_placed",
            userId: LOCAL_USER_ID,
            workId: id,
            at: { place: 1, position: SPAWN },
          },
        ],
      },
    });

    await goOn(app, id, 0);
    await walk(app, id, { place: 1, position: EXIT });
    expect(travelInWork({ read: db }, LOCAL_USER_ID, id)).toEqual({
      ok: true,
      value: { answer: { cleared: true }, changes: [] },
    });
  });
});

describe("where a player is in a work that was written over since", () => {
  it("is where the work begins, once the work has fewer maps than the one they were on", async () => {
    const { app } = setup();
    const { id, mapIds } = await corridor(app, 3);
    await goOn(app, id, 0);
    await goOn(app, id, 1);
    await walk(app, id, { place: 2, position: GRASS });

    const shorter = workOf(mapIds.slice(0, 2));
    expect((await send(app, "PUT", `/api/works/${id}`, shorter)).status).toBe(200);
    expect(await open(app, id)).toMatchObject({ place: 0, position: SPAWN, count: 2 });
    // And it is from there that the next walk is measured.
    expect((await put(app, id, { place: 0, position: GRASS })).status).toBe(200);
  });

  it("is where the map is come in on, once another map lies there with a tree where they stood", async () => {
    const { app } = setup();
    const { id, mapIds } = await corridor(app, 2);
    await goOn(app, id, 0);
    await walk(app, id, { place: 1, position: { x: 2, y: 1 } });

    // The same map with a tree at (2,1), and come in on at (3,1).
    const wooded = await keepMap(
      app,
      smallMap("もり", {
        tiles: ["path", "path", "grass", "path", "tree", "water", "tree", "path"],
        spawn: { x: 3, y: 1 },
      }),
    );
    const changed = workOf([mapIds[0] ?? "", wooded]);
    expect((await send(app, "PUT", `/api/works/${id}`, changed)).status).toBe(200);
    expect(await open(app, id)).toMatchObject({
      place: 1,
      position: { x: 3, y: 1 },
      map: { name: "もり" },
    });
  });

  it("is where they stood, on another map that can be stood on there", async () => {
    const { app } = setup();
    const { id } = await corridor(app, 1);
    await walk(app, id, { place: 0, position: { x: 2, y: 1 } });

    const other = await keepMap(app, smallMap("べつの"));
    expect((await send(app, "PUT", `/api/works/${id}`, workOf([other]))).status).toBe(200);
    expect(await open(app, id)).toMatchObject({
      place: 0,
      position: { x: 2, y: 1 },
      map: { name: "べつの" },
    });
  });

  it("lands where the map before is come in on, once that map has no way out to come back to", async () => {
    const { app } = setup();
    const { id, mapIds } = await corridor(app, 2);
    await goOn(app, id, 0);

    const end = await keepMap(
      app,
      smallMap("いきどまり", { exit: undefined, spawn: { x: 1, y: 0 } }),
    );
    const changed = workOf([end, mapIds[1] ?? ""]);
    expect((await send(app, "PUT", `/api/works/${id}`, changed)).status).toBe(200);

    expect(await (await travel(app, id)).json()).toEqual({ cleared: false });
    expect(await open(app, id)).toMatchObject({ place: 0, position: { x: 1, y: 0 } });
  });
});

describe("POST /api/works/:id/battles", () => {
  /** A work of one map where only this species lives, opened, with the player in its grass. */
  async function inGrass(game: Game, speciesId: string): Promise<string> {
    const id = await keepWork(game.app, [await homeOf(game.app, speciesId)]);
    await open(game.app, id);
    await walk(game.app, id, { place: 0, position: GRASS });
    return id;
  }

  it("begins a battle in the grass the player is standing in, for their monster in the work", async () => {
    const game = setup({ random: rolls(...WIN) });
    const id = await inGrass(game, "drop");

    const res = await search(game.app, id);
    expect(res.status).toBe(201);
    const battle = (await res.json()) as BattleView;
    expect(res.headers.get("Location")).toBe(`/api/battles/${battle.id}`);
    expect(battle).toMatchObject({
      turn: 0,
      status: "ongoing",
      player: { level: 1, hp: 24, maxHp: 24 },
      enemy: { skinId: "species-drop", level: 1 },
    });

    // It is the work's monster that is in it, and not the one of the game.
    const row = game.db.select().from(battles).where(eq(battles.id, battle.id)).get();
    expect(row?.monsterId).toBe(partnerRow(game.db, id).id);
    expect(row?.monsterId).not.toBe(worldMonster(game.db).id);
    // And it is read and played where every battle is.
    expect(await (await game.app.request(`/api/battles/${battle.id}`)).json()).toEqual(battle);
  });

  it("is fought by and against the monsters somebody made, as they were made", async () => {
    const game = setup({ random: rolls(0) });
    const { app } = game;
    const move = await keep(app, "/api/moves", smallMove("ひっかく"));
    const partner = await keep(app, "/api/species", smallMonster("あいぼう", { moveIds: [move] }));
    const wild = await keep(
      app,
      "/api/species",
      smallMonster("やせいの", { maxHp: 31, skinId: "species-drop" }),
    );
    const id = await keep(app, "/api/works", withPartner([await homeOf(app, wild)], partner));
    await open(app, id);
    await walk(app, id, { place: 0, position: GRASS });

    const battle = await begin(app, id);
    expect(battle).toMatchObject({
      player: {
        name: "あいぼう",
        skinId: "species-rock",
        hp: 17,
        maxHp: 17,
        moves: [{ id: move, name: "ひっかく", power: 9 }],
      },
      enemy: { name: "やせいの", skinId: "species-drop" },
    });
    expect(battle.enemy.maxHp).toBeGreaterThanOrEqual(31);
    // The move somebody made is one that can be used.
    const turn = await send(app, "POST", `/api/battles/${battle.id}/turn`, {
      moveId: move,
      turn: 0,
    });
    expect(turn.status).toBe(200);
    expect(((await turn.json()) as TurnOutcome).battle.enemy.hp).toBeLessThan(battle.enemy.hp);
  });

  it("meets what lives on the map the player is on, and not on another of the work", async () => {
    const game = setup({ random: rolls(0) });
    const { app } = game;
    const id = await keepWork(app, [await homeOf(app, "drop"), await homeOf(app, "rock")]);
    await open(app, id);
    await goOn(app, id, 0);
    await walk(app, id, { place: 1, position: GRASS });
    expect((await begin(app, id)).enemy.skinId).toBe("species-rock");
  });

  it.each<[string, { x: number; y: number }]>([
    ["where it is come in on", SPAWN],
    ["on its way out", EXIT],
  ])("begins none %s: there is no grass there", async (_label, position) => {
    const game = setup();
    const id = await inGrass(game, "drop");
    await walk(game.app, id, { place: 0, position });
    expect(await refusal(search(game.app, id))).toEqual({
      status: 400,
      error: { kind: "no_encounters_here" },
    });
    expect(game.db.select().from(battles).all()).toEqual([]);
  });

  it("begins none in grass that nothing lives in", async () => {
    const game = setup();
    const { app } = game;
    const id = await keepWork(app, [await keepMap(app, smallMap("しずか", { encounters: [] }))]);
    await open(app, id);
    await walk(app, id, { place: 0, position: GRASS });
    expect(await refusal(search(app, id))).toEqual({
      status: 400,
      error: { kind: "no_encounters_here" },
    });
  });

  it("begins none for somebody who has not opened the work: they have no monster in it", async () => {
    const game = setup();
    const { app } = game;
    const id = await keepWork(app, [await homeOf(app, "drop")]);
    await walk(app, id, { place: 0, position: GRASS });
    expect(await refusal(search(app, id))).toEqual({ status: 400, error: { kind: "no_monster" } });
    expect(game.db.select().from(battles).all()).toEqual([]);
  });

  it("gives back the battle that is not over, instead of starting another", async () => {
    const game = setup();
    const id = await inGrass(game, "drop");
    const first = await begin(game.app, id);

    const again = await search(game.app, id);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
    expect(game.db.select().from(battles).all()).toHaveLength(1);
  });

  it("is a battle beside the one in the game that comes with the app: each has its own monster", async () => {
    const game = setup();
    const { app } = game;
    const id = await inGrass(game, "drop");
    const grass = { mapId: START_MAP_ID, position: firstTile("grass") };
    expect((await send(app, "PUT", "/api/save", grass)).status).toBe(200);

    const inWorld = await app.request("/api/battles", { method: "POST" });
    const inWork = await search(app, id);
    expect([inWorld.status, inWork.status]).toEqual([201, 201]);
    const rows = game.db.select().from(battles).all();
    expect(new Set(rows.map((row) => row.monsterId)).size).toBe(2);
  });

  it("answers 404 for a work that is not there", async () => {
    const { app } = setup();
    expect(await refusal(search(app, "nowhere"))).toEqual({
      status: 404,
      error: { kind: "not_found" },
    });
  });

  describe("once the battle is over", () => {
    it("leaves what was won with the monster of the work, and nothing with the one of the game", async () => {
      const game = setup({ random: rolls(...WIN) });
      const id = await inGrass(game, "drop");
      const before = worldMonster(game.db);

      const end = await playOut(game.app, await begin(game.app, id));
      expect(end.battle.status).toBe("won");
      expect(partnerRow(game.db, id)).toMatchObject({
        exp: DROP_IS_WORTH,
        damage: 24 - LEFT_AFTER_THE_WIN,
      });
      expect(worldMonster(game.db)).toEqual(before);
      expect(await open(game.app, id)).toMatchObject({
        position: GRASS,
        partner: { exp: DROP_IS_WORTH, hp: LEFT_AFTER_THE_WIN, maxHp: 24, battleId: null },
      });
    });

    it("keeps what was won in one work out of another", async () => {
      const game = setup({ random: rolls(...WIN) });
      const { app } = game;
      const id = await inGrass(game, "drop");
      const other = await keepWork(app, [await homeOf(app, "drop")]);
      await playOut(app, await begin(app, id));
      expect((await open(app, other)).partner).toMatchObject({ exp: 0, hp: 24 });
    });

    it("puts a player who lost back where the work begins, with the monster restored", async () => {
      const game = setup({ random: rolls(...LOSS) });
      const { app, db } = game;
      // The first map is come in on at (1,0), so that "where the work begins" is not (0,0).
      const first = await keepMap(app, smallMap("はじまり", { spawn: { x: 1, y: 0 } }));
      const id = await keepWork(app, [first, await homeOf(app, "rock")]);
      await open(app, id);
      await goOn(app, id, 0);
      await walk(app, id, { place: 1, position: GRASS });
      db.update(ownedMonsters)
        .set({ exp: 7, damage: 3 })
        .where(eq(ownedMonsters.id, partnerRow(db, id).id))
        .run();

      const end = await playOut(app, await begin(app, id), "bump");
      expect(end.battle.status).toBe("lost");
      expect(partnerRow(db, id)).toMatchObject({ exp: 7, damage: 0 });
      expect(await open(app, id)).toMatchObject({
        place: 0,
        position: { x: 1, y: 0 },
        partner: { exp: 7, hp: 24 },
      });
      // The position is the server's, and an ordinary one: the next step is measured from it.
      expect((await put(app, id, { place: 0, position: GRASS })).status).toBe(200);
    });

    it("leaves a player who lost in a work where they were in the game that comes with the app", async () => {
      const game = setup({ random: rolls(...LOSS) });
      const { app } = game;
      const grass = { mapId: START_MAP_ID, position: firstTile("grass") };
      expect((await send(app, "PUT", "/api/save", grass)).status).toBe(200);
      const id = await inGrass(game, "rock");

      const end = await playOut(app, await begin(app, id), "bump");
      expect(end.battle.status).toBe("lost");
      expect(await worldSave(app)).toEqual(grass);
    });

    it("leaves a player who lost in the game that comes with the app where they were in a work", async () => {
      const game = setup({ random: rolls(...LOSS) });
      const { app } = game;
      const id = await inGrass(game, "drop");
      const grass = { mapId: START_MAP_ID, position: firstTile("grass") };
      expect((await send(app, "PUT", "/api/save", grass)).status).toBe(200);

      const res = await app.request("/api/battles", { method: "POST" });
      const end = await playOut(app, (await res.json()) as BattleView, "bump");
      expect(end.battle.status).toBe("lost");
      expect(await worldSave(app)).not.toEqual(grass);
      expect(await open(app, id)).toMatchObject({ place: 0, position: GRASS });
    });

    it("has nowhere to put a player back to in a work that is one of stages by then, and ends all the same", async () => {
      const game = setup({ random: rolls(...LOSS) });
      const { app, db } = game;
      const id = await inGrass(game, "rock");
      const battle = await begin(app, id);
      const hill = await keep(app, "/api/stages", smallStage("やま"));
      const staged = { ...workOf([]), places: ofStages([hill]) };
      expect((await send(app, "PUT", `/api/works/${id}`, staged)).status).toBe(200);
      const before = played(db).saves;

      const end = await playOut(app, battle, "bump");
      expect(end.battle.status).toBe("lost");
      expect(partnerRow(db, id).damage).toBe(0);
      expect(played(db).saves).toEqual(before);
    });
  });
});

describe("the monster a player has in a work", () => {
  it("is one: the table holds no second for the same player and work", async () => {
    const { app, db } = setup();
    const { id } = await corridor(app, 1);
    await open(app, id);
    const second = {
      id: "another",
      userId: LOCAL_USER_ID,
      speciesId: "moss",
      createdAt: THEN,
      workId: id,
    };
    expect(() => db.insert(ownedMonsters).values(second).run()).toThrow(/UNIQUE/);

    // Another player may have one in the same work, and the same player in another.
    another(db);
    db.insert(ownedMonsters)
      .values({ ...second, userId: OTHER })
      .run();
    const { id: other } = await corridor(app, 1);
    db.insert(ownedMonsters)
      .values({ ...second, id: "a-third", workId: other })
      .run();
    // And in the game that comes with the app, as many as there are.
    db.insert(ownedMonsters)
      .values({ ...second, id: "a-fourth", workId: null })
      .run();
    expect(db.select().from(ownedMonsters).all()).toHaveLength(5);
  });
});
