/**
 * Shared by the test files. Not a test itself — there is no `.test.` in the
 * name, so vitest does not try to run it, and nothing in `index.ts` imports
 * it, so it is not part of the build.
 */

import { eq } from "drizzle-orm";

import type {
  AdminMap,
  GameMap,
  KeptWork,
  Made,
  MapDesign,
  MapExit,
  MapInput,
  MapSummary,
  MoveInput,
  Position,
  SpeciesInput,
  StageDesign,
  StageSummary,
  TileKind,
  WorkPlaces,
} from "@mba/core";
import { createDb, runMigrations, users } from "@mba/db";
import { CELLS_PER_FRAME, PART_SLOTS, RIGS } from "@mba/sprite";
import type { DotSkin, LineSkin, PaletteEntry, PartSlot } from "@mba/sprite";

import { createApp } from "./app.js";
import { MADE_TABLES } from "./made.js";
import { START_MAP_ID, starterMap } from "./maps.js";
import type { Sources } from "./runtime.js";
import { seed } from "./seed.js";

/**
 * A fresh in-memory database per test, brought up the way a real boot does it:
 * the committed migration files, then the same seeding `index.ts` runs. The
 * SQL and the seed are therefore under test as well.
 *
 * `random` stands in for the server's random numbers. It is fixed by default,
 * so a test that does not care about them still gets the same result every run.
 * The clock and the ids are the real ones unless a test says what they are.
 */
export function setup(options: Partial<Sources> = {}) {
  const db = createDb(":memory:");
  const { applied } = runMigrations(db);
  const seeded = seed(db);
  if (!seeded.ok) throw new Error(`the seed data is invalid: ${JSON.stringify(seeded.error)}`);
  const sources: Sources = {
    random: options.random ?? (() => 0.5),
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => crypto.randomUUID()),
  };
  return { db, applied, app: createApp({ db, migrationsApplied: applied, ...sources }) };
}

export type TestApp = ReturnType<typeof setup>["app"];

/** All that a helper needs of the app: a way to ask it something. */
export type Asked = Pick<TestApp, "request">;

/** The app as a browser asks it in which somebody was picked. */
export function as(app: TestApp, userId: string): Asked {
  return {
    request: (path, init = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Cookie", `mba-user=${userId}`);
      return app.request(path, { ...init, headers });
    },
  };
}

/** The starter map, as the seed draws it. */
export function starter(): GameMap {
  const map = starterMap();
  if (!map.ok) throw new Error(`the starter map is invalid: ${JSON.stringify(map.error)}`);
  return map.value;
}

/** The first tile of a kind on the starter map, as a position. */
export function firstTile(kind: TileKind): Position {
  const map = starter();
  const i = map.tiles.indexOf(kind);
  if (i < 0) throw new Error(`the starter map has no ${kind}`);
  return { x: i % map.width, y: Math.floor(i / map.width) };
}

/** Rolls handed out in order; once they run out, the last one repeats. */
export function rolls(...values: number[]): () => number {
  let next = 0;
  return () => values[Math.min(next++, values.length - 1)] ?? 0;
}

/** Ids in the order they are asked for, so that what is in the order of its id says so. */
export function counted(): () => string {
  let asked = 0;
  return () => `id-${asked++}`;
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/** Makes a map the way the admin screen would, and returns its id. */
export async function createMap(app: TestApp, input: MapInput): Promise<string> {
  const res = await app.request("/api/admin/maps", json("POST", input));
  if (res.status !== 201) throw new Error(`creating a map: ${await res.text()}`);
  return ((await res.json()) as AdminMap).id;
}

/** Replaces the starter map's exits and leaves the rest of it as it is. */
export async function setStarterExits(app: TestApp, exits: MapExit[]): Promise<void> {
  const all = (await (await app.request("/api/admin/maps")).json()) as AdminMap[];
  const start = all.find((map) => map.id === START_MAP_ID);
  if (start === undefined) throw new Error("there is no starter map");
  const { id: _id, retired: _retired, ...input } = start;
  const res = await app.request(
    `/api/admin/maps/${START_MAP_ID}`,
    json("PUT", { ...input, exits }),
  );
  if (res.status !== 200) throw new Error(`editing the starter map: ${await res.text()}`);
}

/**
 * Takes the player to a position on another map — the only way there is: an
 * exit on the starter map that leads there, a save onto that exit, and a trip
 * through it. The exit is taken away again afterwards, so the starter map is
 * left as it was and nothing refers to the other map.
 */
export async function visit(app: TestApp, mapId: string, position: Position): Promise<void> {
  const door = starter().spawn;
  await setStarterExits(app, [{ at: door, to: { mapId, position } }]);

  const stood = await app.request(
    "/api/save",
    json("PUT", { mapId: START_MAP_ID, position: door }),
  );
  if (stood.status !== 200) throw new Error(`standing on the exit: ${await stood.text()}`);
  const travelled = await app.request("/api/travel", { method: "POST" });
  if (travelled.status !== 200) throw new Error(`going through: ${await travelled.text()}`);

  await setStarterExits(app, []);
}

// ---------------------------------------------------------------------------
// What players make
// ---------------------------------------------------------------------------

/** Sends JSON. A string is sent as it is, for a body that is not. */
export function send(
  app: Asked,
  method: string,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.request(path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Sends something that is expected to be kept as something new, and returns its id. */
export async function keep(app: Asked, path: string, body: unknown): Promise<string> {
  const res = await send(app, "POST", path, body);
  if (res.status !== 201) throw new Error(`POST ${path}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

/**
 * A skin in dots. `painted` says which of the colours a part is painted in,
 * counted from 1. A part that is not named has nothing on it.
 */
export function dots(
  name: string,
  palette: PaletteEntry[],
  painted: Partial<Record<PartSlot, number>>,
): DotSkin {
  return {
    formatVersion: 1,
    name,
    palette,
    parts: PART_SLOTS.map((slot) => ({
      slot,
      frames: [
        {
          durationMs: 120,
          cells:
            painted[slot] === undefined
              ? [[0, CELLS_PER_FRAME]]
              : [
                  [painted[slot], 16],
                  [0, CELLS_PER_FRAME - 16],
                ],
        },
      ],
    })),
  };
}

/** A skin with one line on it, in the first of these colours. */
export function lines(name: string, palette: PaletteEntry[]): LineSkin {
  const line = { kind: "line" as const, colour: 1, width: 16, points: [400, 600, 600, 600] };
  return {
    formatVersion: 2,
    name,
    rig: "humanoid",
    palette,
    parts: RIGS.humanoid.parts.map(({ slot }) => ({
      slot,
      strokes: slot === "body" ? [line] : [],
    })),
  };
}

/** Three squares by one, with room for the start and the goal: as little as a stage can be. */
export function smallStage(name: string): StageDesign {
  return {
    name,
    width: 3,
    height: 1,
    tiles: ["empty", "empty", "empty"],
    start: { x: 0, y: 0 },
    goal: { x: 2, y: 0 },
    enemies: [],
  };
}

/** Where a work of stages is played, as it is sent. */
export function ofStages(stageIds: readonly string[]): WorkPlaces {
  return { kind: "stages", stageIds };
}

/** Where a work of maps is played, as it is sent. */
export function ofMaps(mapIds: readonly string[]): WorkPlaces {
  return { kind: "maps", mapIds };
}

/** The stages of a work that is one of stages, in the order they are played. */
export function stagesIn({ places }: KeptWork): readonly StageSummary[] {
  if (places.kind !== "stages") throw new Error(`a work of ${places.kind}, not of stages`);
  return places.stages;
}

/** The maps of a work that is one of maps, in the order they lie. */
export function mapsIn({ places }: KeptWork): readonly MapSummary[] {
  if (places.kind !== "maps") throw new Error(`a work of ${places.kind}, not of maps`);
  return places.maps;
}

/**
 * A map of four tiles by two, as small as one can be with everything on it:
 * a path along the top from where it is come in on to the way out, with
 * grass on the way, and a tree and water under it.
 *
 *   @ . g >      @ (0,0) where a player comes in, > (3,0) the way out
 *   T w . .
 */
export function smallMap(name: string, overrides: Partial<MapDesign> = {}): MapDesign {
  return {
    name,
    width: 4,
    height: 2,
    tiles: ["path", "path", "grass", "path", "tree", "water", "path", "path"],
    spawn: { x: 0, y: 0 },
    exit: { x: 3, y: 0 },
    encounters: [{ speciesId: "moss", weight: 1 }],
    ...overrides,
  };
}

/** A move as somebody makes one: a name, and a power that is none of the game's own moves'. */
export function smallMove(name: string, overrides: Partial<MoveInput> = {}): MoveInput {
  return { name, power: 9, ...overrides };
}

/**
 * A monster as somebody makes one, with numbers that are none of the game's
 * own monsters': drawn in a skin that comes with the game, and knowing a move
 * that does.
 */
export function smallMonster(name: string, overrides: Partial<SpeciesInput> = {}): SpeciesInput {
  return {
    name,
    maxHp: 17,
    attack: 4,
    defense: 3,
    skinId: "species-rock",
    moveIds: ["bite"],
    ...overrides,
  };
}

type Db = ReturnType<typeof setup>["db"];

/** Somebody else who plays the game. */
export const OTHER = "somebody-else";

/** Puts that somebody in, unless they are there already. */
export function another(db: Db): void {
  db.insert(users)
    .values({ id: OTHER, displayName: "べつのひと", createdAt: new Date() })
    .onConflictDoNothing()
    .run();
}

/** Hands something that was made over to them, as if they had made it. */
export function giveAway(db: Db, what: Made, id: string): void {
  another(db);
  const table = MADE_TABLES[what];
  db.update(table).set({ ownerId: OTHER }).where(eq(table.id, id)).run();
}
