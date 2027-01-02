import { eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { MOVE_LIMITS, SPECIES_LIMITS } from "@mba/core";
import type {
  AdminMove,
  AdminSpecies,
  KeptMap,
  MoveInput,
  OfferedMove,
  OfferedSpecies,
  SkinSummary,
  SpeciesInput,
} from "@mba/core";
import { moves, species, speciesMoves } from "@mba/db";

import { LOCAL_USER_ID } from "./auth.js";
import { changeMove, changeSpecies, makeMove, makeSpecies } from "./made-monsters.js";
import { findSpecies } from "./monsters.js";
import {
  OTHER,
  another,
  as,
  counted,
  giveAway,
  keep,
  lines,
  send,
  setup,
  smallMap,
  smallMonster,
  smallMove,
  starter,
} from "./testing.js";
import type { Asked } from "./testing.js";

// ---------------------------------------------------------------------------
// Helpers
//
// What comes with the game (seed.ts): the moves bump (5), bite (6) and fling
// (7), and the species rock, drop and moss. By name the moves come as bite,
// fling, bump, and the species as rock, drop, moss.
// ---------------------------------------------------------------------------

type Db = ReturnType<typeof setup>["db"];

const GAME_MOVES = ["bite", "fling", "bump"];
const GAME_SPECIES = ["rock", "drop", "moss"];

const keepMove = (app: Asked, move: MoveInput) => keep(app, "/api/moves", move);
const keepMonster = (app: Asked, monster: SpeciesInput) => keep(app, "/api/species", monster);

const offeredMoves = async (app: Asked) =>
  (await (await app.request("/api/moves")).json()) as OfferedMove[];

const offered = async (app: Asked) =>
  (await (await app.request("/api/species")).json()) as OfferedSpecies[];

const idsOf = (all: readonly { id: string }[]) => all.map((each) => each.id);

/** The monsters and the moves somebody made, and which of those monsters know what, to be compared with what there was before. */
function made(db: Db) {
  const kinds = db.select().from(species).where(isNotNull(species.ownerId)).all();
  const ids = new Set(kinds.map((row) => row.id));
  const known = db.select().from(speciesMoves).all();
  return {
    species: kinds,
    moves: db.select().from(moves).where(isNotNull(moves.ownerId)).all(),
    known: known.filter((row) => ids.has(row.speciesId)),
  };
}

/** The moves a monster knows, as the table has them, in an order that is the same every time. */
function knownBy(db: Db, speciesId: string): string[] {
  const rows = db.select().from(speciesMoves).where(eq(speciesMoves.speciesId, speciesId)).all();
  return rows.map((row) => row.moveId).sort();
}

const monsterRow = (db: Db, id: string) => made(db).species.find((row) => row.id === id);
const moveRow = (db: Db, id: string) => made(db).moves.find((row) => row.id === id);

/** Everything there is of the two kinds, whoever's it is. */
function everything(db: Db) {
  return {
    species: db.select().from(species).all(),
    moves: db.select().from(moves).all(),
    known: db.select().from(speciesMoves).all(),
  };
}

const putAway = (app: Asked, what: "species" | "moves" | "skins", id: string) =>
  send(app, "PUT", `/api/${what}/${id}/put-away`, { putAway: true });

const retire = (app: Asked, what: "species" | "moves" | "skins", id: string) =>
  send(app, "PUT", `/api/admin/${what}/${id}/retired`, { retired: true });

/** A move of the game's own that no species knows, made the way the admin screen would. */
async function spareMove(app: Asked, name: string): Promise<string> {
  const res = await send(app, "POST", "/api/admin/moves", { name, power: 3 });
  if (res.status !== 201) throw new Error(`creating a move: ${await res.text()}`);
  return ((await res.json()) as AdminMove).id;
}

/** A species of the game's own that is on no map, made the same way. */
async function spareSpecies(app: Asked, name: string): Promise<string> {
  const res = await send(app, "POST", "/api/admin/species", smallMonster(name));
  if (res.status !== 201) throw new Error(`creating a species: ${await res.text()}`);
  return ((await res.json()) as AdminSpecies).id;
}

async function refusal(res: Response | Promise<Response>) {
  const answered = await res;
  return { status: answered.status, error: ((await answered.json()) as { error: unknown }).error };
}

/** A clock that says a second later every time it is asked. */
function ticking(from: Date): () => Date {
  let asked = 0;
  return () => new Date(from.getTime() + 1000 * asked++);
}

const THEN = new Date("2027-01-02T09:00:00Z");

const INK = [{ id: "line", hex: "#26323b" }];

// ---------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------

describe("GET /api/moves", () => {
  it("lists the moves that come with the game, by name, and says that none is the asker's", async () => {
    const { app } = setup();
    const res = await app.request("/api/moves");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { id: "bite", name: "かじる", power: 6, mine: false },
      { id: "fling", name: "はねとばす", power: 7, mine: false },
      { id: "bump", name: "ぶつかる", power: 5, mine: false },
    ]);
  });

  it("lists the asker's own before the game's, by name, and says that they are theirs", async () => {
    const { app } = setup({ newId: counted() });
    // Kept in the order that is neither the one of their names nor of their ids.
    const late = await keepMove(app, smallMove("んがー"));
    const early = await keepMove(app, smallMove("あたっく", { power: 12 }));

    const all = await offeredMoves(app);
    expect(idsOf(all)).toEqual([early, late, ...GAME_MOVES]);
    expect(all.map((each) => each.mine)).toEqual([true, true, false, false, false]);
    expect(all[0]).toEqual({ id: early, name: "あたっく", power: 12, mine: true });
  });

  it("leaves out somebody else's, one that was put away, and one of the game's that was retired", async () => {
    const { app, db } = setup();
    const theirs = await keepMove(app, smallMove("ひとの"));
    giveAway(db, "moves", theirs);
    const away = await keepMove(app, smallMove("しまった"));
    const spare = await spareMove(app, "すてる");
    const kept = await keepMove(app, smallMove("のこる"));
    // Before anything is done to them, all of the asker's own and of the game's are there.
    expect(idsOf(await offeredMoves(app))).toEqual([away, kept, "bite", spare, "fling", "bump"]);

    expect((await putAway(app, "moves", away)).status).toBe(200);
    expect((await retire(app, "moves", spare)).status).toBe(200);
    expect(idsOf(await offeredMoves(app))).toEqual([kept, ...GAME_MOVES]);
    // Somebody else is offered theirs, and none of the asker's.
    expect(idsOf(await offeredMoves(as(app, OTHER)))).toEqual([theirs, ...GAME_MOVES]);
  });
});

/** Bodies `POST` and `PUT` refuse, and what they say of each. */
const REFUSED_MOVES: [string, unknown, unknown][] = [
  ["a name that is only spaces", smallMove("   "), { kind: "bad_name" }],
  [
    "a name longer than a move may have",
    smallMove("あ".repeat(MOVE_LIMITS.maxNameLength + 1)),
    { kind: "bad_name" },
  ],
  ["a power of nothing", smallMove("よわい", { power: 0 }), { kind: "bad_power", power: 0 }],
  [
    "a power over the most there is",
    smallMove("つよい", { power: MOVE_LIMITS.maxPower + 1 }),
    { kind: "bad_power", power: MOVE_LIMITS.maxPower + 1 },
  ],
  [
    "a power that is no whole number",
    smallMove("はんぶん", { power: 1.5 }),
    { kind: "bad_power", power: 1.5 },
  ],
  ["a power that is a word", { name: "ことば", power: "9" }, { kind: "malformed", at: "$.power" }],
  ["no name", { power: 9 }, { kind: "malformed", at: "$.name" }],
  ["a body that is not JSON", "{ not json", { kind: "bad_json" }],
];

describe("POST /api/moves", () => {
  it("keeps a move as a row of its maker's, stamped with the time it was kept", async () => {
    const { app, db } = setup({ now: () => THEN });
    const res = await send(app, "POST", "/api/moves", smallMove("ひっかく", { power: 12 }));
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(made(db).moves).toEqual([
      {
        id,
        ownerId: LOCAL_USER_ID,
        name: "ひっかく",
        power: 12,
        updatedAt: THEN,
        retiredAt: null,
        putAwayAt: null,
      },
    ]);
  });

  it("keeps the most a move may be", async () => {
    const { app, db } = setup();
    const name = "あ".repeat(MOVE_LIMITS.maxNameLength);
    await keepMove(app, smallMove(name, { power: MOVE_LIMITS.maxPower }));
    expect(made(db).moves).toMatchObject([{ name, power: MOVE_LIMITS.maxPower }]);
  });

  it("keeps it for whoever asked", async () => {
    const { app, db } = setup();
    another(db);
    const id = await keepMove(as(app, OTHER), smallMove("ひとの"));
    expect(made(db).moves).toMatchObject([{ id, ownerId: OTHER }]);
  });

  it("keeps nothing the body carried beside the move, and decides the owner and the id itself", async () => {
    const { app, db } = setup();
    another(db);
    const body = {
      ...smallMove("ひっかく"),
      id: "bite",
      ownerId: OTHER,
      retiredAt: 1,
      putAwayAt: 1,
    };
    const id = await keep(app, "/api/moves", body);

    expect(id).not.toBe("bite");
    expect(made(db).moves).toMatchObject([
      { id, ownerId: LOCAL_USER_ID, retiredAt: null, putAwayAt: null },
    ]);
    // The move of the game's that it named is as it was.
    expect(db.select().from(moves).where(eq(moves.id, "bite")).get()).toMatchObject({
      name: "かじる",
      power: 6,
      ownerId: null,
    });
  });

  it.each(REFUSED_MOVES)(
    "rejects with 400, and keeps nothing, for %s",
    async (_label, body, error) => {
      const { app, db } = setup();
      const before = everything(db);
      expect(await refusal(send(app, "POST", "/api/moves", body))).toEqual({ status: 400, error });
      expect(everything(db)).toEqual(before);
    },
  );

  it("answers 413 for a body over the limit, without parsing it", async () => {
    const max = 1024;
    const { app, db } = setup();
    const oversized = JSON.stringify({ ...smallMove("おおきい"), junk: "x".repeat(max) });
    const headers = { "Content-Length": String(oversized.length) };
    const res = await send(app, "POST", "/api/moves", oversized, headers);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: { kind: "body_too_large", max } });
    expect(made(db).moves).toEqual([]);
  });
});

describe("PUT /api/moves/:id", () => {
  it("writes over a move of the asker's own, which is as old as that from then on", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const id = await keepMove(app, smallMove("ひっかく"));
    const other = await keepMove(app, smallMove("そのまま"));
    const [before, untouched] = [moveRow(db, id), moveRow(db, other)];
    expect(before?.updatedAt).toBeInstanceOf(Date);

    const res = await send(app, "PUT", `/api/moves/${id}`, smallMove("きりさく", { power: 30 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id });

    const after = moveRow(db, id);
    expect(after).toEqual({ ...before, name: "きりさく", power: 30, updatedAt: after?.updatedAt });
    expect(after?.updatedAt?.getTime()).toBeGreaterThan(before?.updatedAt?.getTime() ?? Infinity);
    // The other one is as it was, and there is no third.
    expect(moveRow(db, other)).toEqual(untouched);
    expect(made(db).moves).toHaveLength(2);
  });

  it("is the move every monster that knows it has, from then on", async () => {
    const { app } = setup();
    const move = await keepMove(app, smallMove("ひっかく"));
    const monster = await keepMonster(app, smallMonster("つちのこ", { moveIds: [move] }));
    await send(app, "PUT", `/api/moves/${move}`, smallMove("きりさく", { power: 30 }));

    const mine = (await offered(app)).find((each) => each.id === monster);
    expect(mine?.moves).toEqual([{ id: move, name: "きりさく", power: 30 }]);
  });

  it("answers 404 for one that is not there and 403 for one that is not the asker's, before it looks at what was sent", async () => {
    const { app, db } = setup();
    const theirs = await keepMove(app, smallMove("ひとの"));
    giveAway(db, "moves", theirs);
    const before = everything(db);

    for (const body of [smallMove("とる"), smallMove("   "), "{ not json"]) {
      expect(await refusal(send(app, "PUT", "/api/moves/nowhere", body))).toEqual({
        status: 404,
        error: { kind: "not_found" },
      });
      expect(await refusal(send(app, "PUT", `/api/moves/${theirs}`, body))).toEqual({
        status: 403,
        error: { kind: "forbidden" },
      });
      // One that comes with the game is nobody's. Whoever asks here is the admin, and it is not theirs by this path either.
      expect(await refusal(send(app, "PUT", "/api/moves/bite", body))).toEqual({
        status: 403,
        error: { kind: "forbidden" },
      });
    }
    expect(everything(db)).toEqual(before);
  });

  it.each(REFUSED_MOVES)(
    "rejects with 400, and leaves the move as it was, for %s",
    async (_label, body, error) => {
      const { app, db } = setup();
      const id = await keepMove(app, smallMove("ひっかく"));
      const before = everything(db);
      expect(await refusal(send(app, "PUT", `/api/moves/${id}`, body))).toEqual({
        status: 400,
        error,
      });
      expect(everything(db)).toEqual(before);
    },
  );
});

// ---------------------------------------------------------------------------
// Monsters
// ---------------------------------------------------------------------------

describe("GET /api/species", () => {
  it("lists the monsters that come with the game, by name, each with what it is like in a battle", async () => {
    const { app, db } = setup();
    const res = await app.request("/api/species");
    expect(res.status).toBe(200);
    const all = (await res.json()) as OfferedSpecies[];

    // By what they are called, which is not the order of their ids.
    expect(idsOf(all)).toEqual(GAME_SPECIES);
    expect(all.map((each) => each.name)).toEqual([...all.map((each) => each.name)].sort());
    expect(all).toEqual(GAME_SPECIES.map((id) => ({ ...findSpecies(db, id), mine: false })));
    expect(all[2]).toEqual({
      id: "moss",
      name: "モリダマ",
      maxHp: 24,
      attack: 9,
      defense: 9,
      skinId: "species-moss",
      moves: [
        { id: "bite", name: "かじる", power: 6 },
        { id: "bump", name: "ぶつかる", power: 5 },
      ],
      mine: false,
    });
  });

  it("lists the asker's own before the game's, by name, and says that they are theirs", async () => {
    const { app } = setup({ newId: counted() });
    const late = await keepMonster(app, smallMonster("ンゴロ"));
    const early = await keepMonster(app, smallMonster("アリクイ"));

    const all = await offered(app);
    expect(idsOf(all)).toEqual([early, late, ...GAME_SPECIES]);
    expect(all.map((each) => each.mine)).toEqual([true, true, false, false, false]);
    expect(all[0]).toEqual({
      id: early,
      name: "アリクイ",
      maxHp: 17,
      attack: 4,
      defense: 3,
      skinId: "species-rock",
      moves: [{ id: "bite", name: "かじる", power: 6 }],
      mine: true,
    });
  });

  it("leaves out somebody else's, one that was put away, and one of the game's that was retired", async () => {
    const { app, db } = setup();
    const theirs = await keepMonster(app, smallMonster("ひとの"));
    giveAway(db, "species", theirs);
    const away = await keepMonster(app, smallMonster("しまった"));
    const spare = await spareSpecies(app, "すてる");
    const kept = await keepMonster(app, smallMonster("のこる"));
    expect(idsOf(await offered(app))).toEqual([away, kept, spare, ...GAME_SPECIES]);

    expect((await putAway(app, "species", away)).status).toBe(200);
    expect((await retire(app, "species", spare)).status).toBe(200);
    expect(idsOf(await offered(app))).toEqual([kept, ...GAME_SPECIES]);
    expect(idsOf(await offered(as(app, OTHER)))).toEqual([theirs, ...GAME_SPECIES]);
  });

  it("offers what a map is kept with, and leaves out what a map is refused for", async () => {
    const { app, db } = setup();
    const own = await keepMonster(app, smallMonster("じぶんの"));
    const theirs = await keepMonster(app, smallMonster("ひとの"));
    giveAway(db, "species", theirs);
    const spare = await spareSpecies(app, "すてる");
    expect((await retire(app, "species", spare)).status).toBe(200);

    const all = await offered(app);
    expect(idsOf(all)).toEqual([own, ...GAME_SPECIES]);
    // Everything on the list at once, which a map may have.
    const encounters = all.map((each) => ({ speciesId: each.id, weight: 1 }));
    expect((await send(app, "POST", "/api/maps", smallMap("みんな", { encounters }))).status).toBe(
      201,
    );
    // And what is off it, which a map may not.
    for (const speciesId of [theirs, spare]) {
      const map = smallMap("だめ", { encounters: [{ speciesId, weight: 1 }] });
      expect((await send(app, "POST", "/api/maps", map)).status).toBe(400);
    }
  });
});

/** Bodies `POST` and `PUT` refuse whatever is in the database, and what they say of each. */
const REFUSED_MONSTERS: [string, unknown, unknown][] = [
  ["a name that is only spaces", smallMonster("   "), { kind: "bad_name" }],
  [
    "a name longer than a monster may have",
    smallMonster("あ".repeat(SPECIES_LIMITS.maxNameLength + 1)),
    { kind: "bad_name" },
  ],
  [
    "no health at all",
    smallMonster("よわい", { maxHp: 0 }),
    { kind: "bad_stat", stat: "maxHp", value: 0 },
  ],
  [
    "an attack over the most there is",
    smallMonster("つよい", { attack: SPECIES_LIMITS.maxStat + 1 }),
    { kind: "bad_stat", stat: "attack", value: SPECIES_LIMITS.maxStat + 1 },
  ],
  [
    "a defense that is no whole number",
    smallMonster("はんぶん", { defense: 2.5 }),
    { kind: "bad_stat", stat: "defense", value: 2.5 },
  ],
  ["no move", smallMonster("なにもしない", { moveIds: [] }), { kind: "bad_move_count", got: 0 }],
  [
    "more moves than a monster may know",
    smallMonster("ものしり", { moveIds: ["bite", "bump", "fling", "a", "b"] }),
    { kind: "bad_move_count", got: 5 },
  ],
  [
    "the same move twice",
    smallMonster("くりかえし", { moveIds: ["bite", "bump", "bite"] }),
    { kind: "duplicate_move", moveId: "bite" },
  ],
  [
    "a skin that is not there",
    smallMonster("すがたなし", { skinId: "nowhere" }),
    { kind: "unknown_skin", skinId: "nowhere" },
  ],
  [
    "a move that is not there, after one that is",
    smallMonster("しらない", { moveIds: ["bite", "nothing"] }),
    { kind: "unknown_move", moveId: "nothing" },
  ],
  [
    "moves that are no list",
    { ...smallMonster("へん"), moveIds: "bite" },
    { kind: "malformed", at: "$.moveIds" },
  ],
  [
    "a number that is a word",
    { ...smallMonster("へん"), maxHp: "17" },
    { kind: "malformed", at: "$.maxHp" },
  ],
  ["a body that is not JSON", "{ not json", { kind: "bad_json" }],
];

describe("POST /api/species", () => {
  it("keeps a monster as a row of its maker's, stamped with the time it was kept, and the moves it knows beside it", async () => {
    const { app, db } = setup({ now: () => THEN });
    const own = await keepMove(app, smallMove("ひっかく"));
    const design = smallMonster("つちのこ", { moveIds: ["bite", own] });
    const res = await send(app, "POST", "/api/species", design);

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const kept = made(db);
    expect(kept.species).toEqual([
      {
        id,
        ownerId: LOCAL_USER_ID,
        name: "つちのこ",
        maxHp: 17,
        attack: 4,
        defense: 3,
        skinId: "species-rock",
        updatedAt: THEN,
        retiredAt: null,
        putAwayAt: null,
      },
    ]);
    expect(knownBy(db, id)).toEqual(["bite", own].sort());
    expect(kept.known).toHaveLength(2);
  });

  it("keeps the most a monster may be", async () => {
    const { app, db } = setup();
    const most = SPECIES_LIMITS.maxStat;
    const design = smallMonster("あ".repeat(SPECIES_LIMITS.maxNameLength), {
      maxHp: most,
      attack: most,
      defense: most,
      moveIds: ["bite", "bump", "fling", await keepMove(app, smallMove("よっつめ"))],
    });
    const id = await keepMonster(app, design);
    expect(made(db).species).toMatchObject([{ id, maxHp: most, attack: most, defense: most }]);
    expect(made(db).known).toHaveLength(SPECIES_LIMITS.maxMoves);
  });

  it("keeps it for whoever asked", async () => {
    const { app, db } = setup();
    another(db);
    const id = await keepMonster(as(app, OTHER), smallMonster("ひとの"));
    expect(made(db).species).toMatchObject([{ id, ownerId: OTHER }]);
  });

  it("keeps nothing the body carried beside the monster, and decides the owner and the id itself", async () => {
    const { app, db } = setup();
    another(db);
    const body = { ...smallMonster("つちのこ"), id: "moss", ownerId: OTHER, retiredAt: 1 };
    const id = await keep(app, "/api/species", body);

    expect(id).not.toBe("moss");
    expect(made(db).species).toMatchObject([{ id, ownerId: LOCAL_USER_ID, retiredAt: null }]);
    expect(findSpecies(db, "moss")).toMatchObject({ name: "モリダマ", maxHp: 24 });
  });

  it("may be drawn in any skin there is: somebody else's, one that was put away, and one that was retired", async () => {
    const { app, db } = setup();
    const [theirs, away, gone] = [
      await keep(app, "/api/skins", lines("ひとの", INK)),
      await keep(app, "/api/skins", lines("しまった", INK)),
      await keep(app, "/api/skins", lines("はずした", INK)),
    ];
    giveAway(db, "skins", theirs);
    expect((await putAway(app, "skins", away)).status).toBe(200);
    expect((await retire(app, "skins", gone)).status).toBe(200);

    for (const skinId of [theirs, away, gone]) {
      const id = await keepMonster(app, smallMonster("どれでも", { skinId }));
      expect(monsterRow(db, id)?.skinId).toBe(skinId);
    }
  });

  it("may know the asker's own moves, put away or not, beside the game's", async () => {
    const { app, db } = setup();
    const [out, away] = [
      await keepMove(app, smallMove("だしてある")),
      await keepMove(app, smallMove("しまった")),
    ];
    expect((await putAway(app, "moves", away)).status).toBe(200);

    const id = await keepMonster(app, smallMonster("ものしり", { moveIds: [out, away, "bump"] }));
    expect(knownBy(db, id)).toEqual([out, away, "bump"].sort());
    // What it knows is said whether or not the move is still on the list.
    const mine = (await offered(app)).find((each) => each.id === id);
    expect(mine?.moves.map((move) => move.name).sort()).toEqual(
      ["だしてある", "しまった", "ぶつかる"].sort(),
    );
  });

  it("may not know a move somebody else made, nor one of the game's that was retired", async () => {
    const { app, db } = setup();
    const theirs = await keepMove(app, smallMove("ひとの"));
    giveAway(db, "moves", theirs);
    const spare = await spareMove(app, "すてる");
    expect((await retire(app, "moves", spare)).status).toBe(200);
    const before = everything(db);

    expect(
      await refusal(
        send(app, "POST", "/api/species", smallMonster("ぬすむ", { moveIds: ["bite", theirs] })),
      ),
    ).toEqual({ status: 400, error: { kind: "not_own_move", moveId: theirs } });
    expect(
      await refusal(
        send(app, "POST", "/api/species", smallMonster("ふるい", { moveIds: [spare, "bite"] })),
      ),
    ).toEqual({ status: 400, error: { kind: "retired_move", moveId: spare } });
    expect(everything(db)).toEqual(before);
    // Whoever made that move may have a monster know it.
    another(db);
    await keepMonster(as(app, OTHER), smallMonster("ひとの", { moveIds: [theirs] }));
  });

  it.each(REFUSED_MONSTERS)(
    "rejects with 400, and keeps nothing, for %s",
    async (_label, body, error) => {
      const { app, db } = setup();
      const before = everything(db);
      expect(await refusal(send(app, "POST", "/api/species", body))).toEqual({
        status: 400,
        error,
      });
      expect(everything(db)).toEqual(before);
    },
  );

  it("answers 413 for a body over the limit, without parsing it", async () => {
    const max = 4 * 1024;
    const { app, db } = setup();
    const oversized = JSON.stringify({ ...smallMonster("おおきい"), junk: "x".repeat(max) });
    const headers = { "Content-Length": String(oversized.length) };
    const res = await send(app, "POST", "/api/species", oversized, headers);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: { kind: "body_too_large", max } });
    expect(made(db).species).toEqual([]);
  });
});

describe("PUT /api/species/:id", () => {
  it("writes over a monster of the asker's own and the moves it knows, which is as old as that from then on", async () => {
    const { app, db } = setup({ now: ticking(THEN) });
    const id = await keepMonster(app, smallMonster("つちのこ", { moveIds: ["bite", "bump"] }));
    const other = await keepMonster(app, smallMonster("そのまま"));
    const [before, untouched] = [monsterRow(db, id), monsterRow(db, other)];
    expect(before?.updatedAt).toBeInstanceOf(Date);

    const design: SpeciesInput = {
      name: "おおつちのこ",
      maxHp: 40,
      attack: 9,
      defense: 8,
      skinId: "species-drop",
      moveIds: ["fling"],
    };
    const res = await send(app, "PUT", `/api/species/${id}`, design);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id });

    const { moveIds: _moveIds, ...columns } = design;
    const after = monsterRow(db, id);
    expect(after).toEqual({ ...before, ...columns, updatedAt: after?.updatedAt });
    expect(after?.updatedAt?.getTime()).toBeGreaterThan(before?.updatedAt?.getTime() ?? Infinity);
    expect(monsterRow(db, other)).toEqual(untouched);
    expect(made(db).species).toHaveLength(2);
    // The moves are replaced, not added to: one that is left out is not known any more.
    expect(knownBy(db, id)).toEqual(["fling"]);
    expect(knownBy(db, other)).toEqual(["bite"]);
  });

  it("answers 404 for one that is not there and 403 for one that is not the asker's, before it looks at what was sent", async () => {
    const { app, db } = setup();
    const theirs = await keepMonster(app, smallMonster("ひとの"));
    giveAway(db, "species", theirs);
    const before = everything(db);

    for (const body of [smallMonster("とる"), smallMonster("   "), "{ not json"]) {
      expect(await refusal(send(app, "PUT", "/api/species/nowhere", body))).toEqual({
        status: 404,
        error: { kind: "not_found" },
      });
      expect(await refusal(send(app, "PUT", `/api/species/${theirs}`, body))).toEqual({
        status: 403,
        error: { kind: "forbidden" },
      });
      // One that comes with the game is nobody's. Whoever asks here is the admin, and it is not theirs by this path either.
      expect(await refusal(send(app, "PUT", "/api/species/moss", body))).toEqual({
        status: 403,
        error: { kind: "forbidden" },
      });
    }
    expect(everything(db)).toEqual(before);
  });

  it.each(REFUSED_MONSTERS)(
    "rejects with 400, and leaves the monster as it was, for %s",
    async (_label, body, error) => {
      const { app, db } = setup();
      const id = await keepMonster(app, smallMonster("つちのこ"));
      const before = everything(db);
      expect(await refusal(send(app, "PUT", `/api/species/${id}`, body))).toEqual({
        status: 400,
        error,
      });
      expect(everything(db)).toEqual(before);
    },
  );

  it("may not come to know a move somebody else made", async () => {
    const { app, db } = setup();
    const id = await keepMonster(app, smallMonster("つちのこ"));
    const theirs = await keepMove(app, smallMove("ひとの"));
    giveAway(db, "moves", theirs);
    const before = everything(db);

    expect(
      await refusal(
        send(app, "PUT", `/api/species/${id}`, smallMonster("つちのこ", { moveIds: [theirs] })),
      ),
    ).toEqual({ status: 400, error: { kind: "not_own_move", moveId: theirs } });
    expect(everything(db)).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// What was made, and the rest
// ---------------------------------------------------------------------------

describe("a monster and a move that somebody made, to the admin API", () => {
  it("are on none of its lists", async () => {
    const { app } = setup();
    await keepMove(app, smallMove("ひっかく"));
    await keepMonster(app, smallMonster("つちのこ"));

    const kinds = (await (await app.request("/api/admin/species")).json()) as AdminSpecies[];
    const known = (await (await app.request("/api/admin/moves")).json()) as AdminMove[];
    expect(idsOf(kinds)).toEqual(GAME_SPECIES);
    expect(idsOf(known)).toEqual(GAME_MOVES);
  });

  it("are not there to be written over, nor to be retired", async () => {
    const { app, db } = setup();
    const move = await keepMove(app, smallMove("ひっかく"));
    const monster = await keepMonster(app, smallMonster("つちのこ"));
    const before = everything(db);
    const missing = { status: 404, error: { kind: "not_found" } };

    expect(await refusal(send(app, "PUT", `/api/admin/moves/${move}`, smallMove("とる")))).toEqual(
      missing,
    );
    expect(
      await refusal(send(app, "PUT", `/api/admin/species/${monster}`, smallMonster("とる"))),
    ).toEqual(missing);
    expect(await refusal(retire(app, "moves", move))).toEqual(missing);
    expect(await refusal(retire(app, "species", monster))).toEqual(missing);
    expect(everything(db)).toEqual(before);
  });

  it("are nothing that something of the game's may point at", async () => {
    const { app, db } = setup();
    const move = await keepMove(app, smallMove("ひっかく"));
    const monster = await keepMonster(app, smallMonster("つちのこ"));
    const before = everything(db);

    expect(
      await refusal(
        send(app, "POST", "/api/admin/species", smallMonster("うんえいの", { moveIds: [move] })),
      ),
    ).toEqual({ status: 400, error: { kind: "unknown_move", moveId: move } });

    const { id: _id, ...ground } = starter();
    const map = { ...ground, exits: [], encounters: [{ speciesId: monster, weight: 1 }] };
    expect(await refusal(send(app, "POST", "/api/admin/maps", map))).toEqual({
      status: 400,
      error: { kind: "unknown_species", speciesId: monster },
    });
    expect(everything(db)).toEqual(before);
  });

  it("do not stand in the way of retiring what they point at, and go on pointing at it", async () => {
    const { app } = setup();
    const spare = await spareMove(app, "すてる");
    const skin = await keep(app, "/api/skins", lines("かいじゅう", INK));
    const monster = await keepMonster(
      app,
      smallMonster("つちのこ", { skinId: skin, moveIds: [spare] }),
    );

    expect((await retire(app, "moves", spare)).status).toBe(200);
    expect((await retire(app, "skins", skin)).status).toBe(200);

    const mine = (await offered(app)).find((each) => each.id === monster);
    expect(mine).toMatchObject({ skinId: skin, moves: [{ id: spare, name: "すてる", power: 3 }] });
    // What it is drawn in is handed out by its id as before.
    expect((await app.request(`/api/skins/${skin}`)).status).toBe(200);
  });

  it("do not keep a skin that was put away on the admin's list of skins", async () => {
    const { app } = setup();
    const skin = await keep(app, "/api/skins", lines("かいじゅう", INK));
    await keepMonster(app, smallMonster("つちのこ", { skinId: skin }));
    const listed = async () =>
      idsOf((await (await app.request("/api/admin/skins")).json()) as SkinSummary[]);
    expect(await listed()).toContain(skin);

    expect((await putAway(app, "skins", skin)).status).toBe(200);
    expect(await listed()).not.toContain(skin);
  });
});

describe("a monster and a move that are put away", () => {
  it("are still what points at them has: a monster on its map, a move with its monster", async () => {
    const { app } = setup();
    const move = await keepMove(app, smallMove("ひっかく"));
    const monster = await keepMonster(app, smallMonster("つちのこ", { moveIds: [move] }));
    const home = smallMap("すみか", { encounters: [{ speciesId: monster, weight: 2 }] });
    const map = await keep(app, "/api/maps", home);
    expect((await putAway(app, "moves", move)).status).toBe(200);

    const mine = (await offered(app)).find((each) => each.id === monster);
    expect(mine?.moves).toEqual([{ id: move, name: "ひっかく", power: 9 }]);

    expect((await putAway(app, "species", monster)).status).toBe(200);
    const kept = (await (await app.request(`/api/maps/${map}/design`)).json()) as KeptMap;
    expect(kept.encounters).toEqual([{ speciesId: monster, weight: 2 }]);
    // And may be pointed at by its id once more: it is only off the lists.
    await keep(app, "/api/maps", home);
  });
});

describe("keeping a monster and a move, as decisions", () => {
  it("is one change each, under an id the world gave, for whoever asked", () => {
    const { db } = setup();
    const world = { read: db, newId: () => "the-new-one" };
    const [ownerId, id] = [LOCAL_USER_ID, "the-new-one"];

    const move = smallMove("ひっかく");
    expect(makeMove(world, ownerId, move)).toEqual({
      ok: true,
      value: { answer: { id }, changes: [{ kind: "move_made", id, ownerId, move }] },
    });
    const monster = smallMonster("つちのこ");
    expect(makeSpecies(world, ownerId, monster)).toEqual({
      ok: true,
      value: { answer: { id }, changes: [{ kind: "species_made", id, ownerId, species: monster }] },
    });
  });

  it("is one change each when one is written over, under the id it had", async () => {
    const { app, db } = setup();
    const world = { read: db };
    const move = await keepMove(app, smallMove("ひっかく"));
    const monster = await keepMonster(app, smallMonster("つちのこ"));

    const stronger = smallMove("きりさく", { power: 30 });
    expect(changeMove(world, LOCAL_USER_ID, move, { ok: true, value: stronger })).toEqual({
      ok: true,
      value: {
        answer: { id: move },
        changes: [{ kind: "move_changed", id: move, move: stronger }],
      },
    });
    const bigger = smallMonster("おおつちのこ", { maxHp: 40 });
    expect(changeSpecies(world, LOCAL_USER_ID, monster, { ok: true, value: bigger })).toEqual({
      ok: true,
      value: {
        answer: { id: monster },
        changes: [{ kind: "species_changed", id: monster, species: bigger }],
      },
    });
  });

  it("uses up no id for one that is refused", () => {
    const { db } = setup();
    let asked = 0;
    const world = {
      read: db,
      newId: () => {
        asked += 1;
        return `id-${asked}`;
      },
    };
    expect(makeMove(world, LOCAL_USER_ID, smallMove("   ")).ok).toBe(false);
    expect(makeSpecies(world, LOCAL_USER_ID, smallMonster("しらない", { moveIds: ["x"] })).ok).toBe(
      false,
    );
    expect(asked).toBe(0);
  });
});
