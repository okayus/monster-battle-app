/**
 * What the tests of maps that are made share: a map written down in letters,
 * kept through the API the way the map editor would keep it, a work that
 * such maps are lined up in, and where things are on the screens a map is
 * painted and walked on.
 */

import { expect } from "@playwright/test";
import type { APIRequestContext, Locator, Page } from "@playwright/test";

import { OPPONENTS, setRetired } from "./helpers.js";
import type { MonsterView, Opponent, Position } from "./helpers.js";
import { work, workEditor } from "./work-helpers.js";

/** What each letter of a map is. Where a player comes in and the way out are on a path. */
const LETTERS: Record<string, string> = {
  ".": "path",
  g: "grass",
  T: "tree",
  w: "water",
  "@": "path",
  ">": "path",
};

export interface MapDesign {
  name: string;
  width: number;
  height: number;
  tiles: string[];
  spawn: Position;
  exit?: Position;
  encounters: { speciesId: string; weight: number }[];
}

/**
 * A map as it is sent to be kept, from one that is written down in letters:
 * a string a row, a letter a tile. `@` is where a player comes in, `>` is the
 * way out, and a map may be without one.
 */
export function mapOf(
  name: string,
  rows: readonly string[],
  speciesIds: readonly string[] = [],
): MapDesign {
  const tiles: string[] = [];
  let spawn: Position | undefined;
  let exit: Position | undefined;
  rows.forEach((row, y) => {
    [...row].forEach((letter, x) => {
      const kind = LETTERS[letter];
      if (kind === undefined) throw new Error(`a map has no tile "${letter}"`);
      if (letter === "@") spawn = { x, y };
      if (letter === ">") exit = { x, y };
      tiles.push(kind);
    });
  });
  if (spawn === undefined) throw new Error(`the map ${name} has nowhere to come in`);
  return {
    name,
    width: rows[0]?.length ?? 0,
    height: rows.length,
    tiles,
    spawn,
    exit,
    encounters: speciesIds.map((speciesId) => ({ speciesId, weight: 1 })),
  };
}

async function made(request: APIRequestContext, at: string, data: unknown): Promise<string> {
  const response = await request.post(at, { data });
  if (response.status() !== 201) {
    throw new Error(`POST ${at}: ${response.status()} ${await response.text()}`);
  }
  return ((await response.json()) as { id: string }).id;
}

/** Keeps a map that is written down in letters (`mapOf`), and returns its id. */
export async function makeMap(
  request: APIRequestContext,
  name: string,
  rows: readonly string[],
  speciesIds: readonly string[] = [],
): Promise<string> {
  return made(request, "/api/maps", mapOf(name, rows, speciesIds));
}

/**
 * Keeps a work of maps, and returns its id. Whoever plays is drawn as they
 * are dressed, and given the monster everybody begins the game with, unless
 * it says otherwise: `me` is a skin, and `partnerId` a species.
 */
export async function makeMapWork(
  request: APIRequestContext,
  name: string,
  mapIds: readonly string[],
  { me, partnerId }: { me?: string; partnerId?: string } = {},
): Promise<string> {
  return made(request, "/api/works", {
    name,
    places: { kind: "maps", mapIds, ...(partnerId === undefined ? {} : { partnerId }) },
    cast: { skins: me === undefined ? {} : { me }, names: {} },
  });
}

/** A map the player made, as the server keeps it. */
export async function keptMap(
  request: APIRequestContext,
  id: string,
): Promise<MapDesign & { id: string; mine: boolean }> {
  const response = await request.get(`/api/maps/${id}/design`);
  expect(response.ok(), `GET /api/maps/${id}/design`).toBe(true);
  return (await response.json()) as MapDesign & { id: string; mine: boolean };
}

/** The maps the player made, the one that was kept last first. */
export async function ownMaps(request: APIRequestContext): Promise<{ id: string; name: string }[]> {
  const response = await request.get("/api/maps");
  expect(response.ok(), "GET /api/maps").toBe(true);
  return (await response.json()) as { id: string; name: string }[];
}

// ---------------------------------------------------------------------------
// Being in a work, as the server has it
// ---------------------------------------------------------------------------

export interface Play {
  /** Which of the work's maps the player is on, counted from 0. */
  place: number;
  position: Position;
  count: number;
  map: { name: string };
  partner: MonsterView;
}

/** Opens a work the way its screen does, and returns where the player is in it. The first time, this begins it. */
export async function play(request: APIRequestContext, workId: string): Promise<Play> {
  const response = await request.post(`/api/works/${workId}/play`);
  expect(response.ok(), `POST /api/works/${workId}/play`).toBe(true);
  return (await response.json()) as Play;
}

/** Puts the player on a tile of the map they are on, the way walking there would have. */
export async function standIn(
  request: APIRequestContext,
  workId: string,
  place: number,
  position: Position,
): Promise<void> {
  const response = await request.put(`/api/works/${workId}/save`, { data: { place, position } });
  expect(response.ok(), `PUT /api/works/${workId}/save to (${position.x}, ${position.y})`).toBe(
    true,
  );
}

/** Takes the player through the way they are standing on. */
export async function travelIn(request: APIRequestContext, workId: string): Promise<void> {
  const response = await request.post(`/api/works/${workId}/travel`);
  expect(response.ok(), `POST /api/works/${workId}/travel`).toBe(true);
}

// ---------------------------------------------------------------------------
// Who lives in the grass
// ---------------------------------------------------------------------------

interface Wild {
  speciesId: string;
  name: string;
  moveId: string;
}

const RUN = Date.now().toString(36);
const wilds = new Map<Opponent, Wild>();
let wildsMade = 0;

/**
 * A kind of monster whose battles go one way (`OPPONENTS`), to put into the
 * grass of a map. Made through the admin API the first time it is asked for:
 * what a map may have in its grass in this skewer is what comes with the
 * game, and a species without an owner is that.
 */
export async function wild(request: APIRequestContext, opponent: Opponent): Promise<Wild> {
  const known = wilds.get(opponent);
  if (known !== undefined) return known;

  const { name: kind, power, ...stats } = OPPONENTS[opponent];
  wildsMade += 1;
  const name = `のはらの${kind}-${RUN}-${wildsMade}`;
  const moveId = await made(request, "/api/admin/moves", { name: `${name}の技`, power });
  const speciesId = await made(request, "/api/admin/species", {
    name,
    ...stats,
    skinId: "species-moss",
    moveIds: [moveId],
  });
  const one = { speciesId, name, moveId };
  wilds.set(opponent, one);
  return one;
}

/** Retires what `wild` made: a species before the move it knows. A map somebody made does not stand in the way. */
export async function retireWilds(request: APIRequestContext): Promise<void> {
  for (const one of wilds.values()) {
    await setRetired(request, "species", one.speciesId, true);
    await setRetired(request, "moves", one.moveId, true);
  }
  wilds.clear();
}

// ---------------------------------------------------------------------------
// The map editor
// ---------------------------------------------------------------------------

export function mapEditor(page: Page): Locator {
  return page.getByRole("region", { name: "マップエディタ" });
}

/** The tile of the map that is being painted at a place. A tile is called by where it is. */
export function tile(page: Page, x: number, y: number): Locator {
  return mapEditor(page)
    .getByRole("group", { name: "タイル" })
    .locator(`button[aria-label^="${x},${y} "]`);
}

export function brush(page: Page, name: string): Locator {
  return mapEditor(page)
    .getByRole("group", { name: "ふで" })
    .getByRole("button", { name, exact: true });
}

/** Presses one tile with a brush. */
export async function paint(page: Page, name: string, x: number, y: number): Promise<void> {
  await brush(page, name).click();
  await tile(page, x, y).click();
}

/** The button that keeps the map, whatever it says at the moment. */
export function keepMap(page: Page): Locator {
  return mapEditor(page).getByRole("button", { name: /^保存/ });
}

/** What the editor says it has in hand: a new map, or one that is kept. */
export function inHand(page: Page): Locator {
  return mapEditor(page).locator("[data-which]");
}

/** The button that keeps what is in hand as a map of its own, and leaves the one it was kept as alone. */
export function keepAsAnother(page: Page): Locator {
  return mapEditor(page).getByRole("button", { name: "べつのマップとして保存" });
}

/** What says that the map was kept. */
export function mapKeptSaid(page: Page): Locator {
  return mapEditor(page).getByRole("status");
}

/** The maps the player kept, as the editor lists them. */
export function ownList(page: Page): Locator {
  return mapEditor(page).getByRole("region", { name: "じぶんのマップ" });
}

/**
 * A kept map in the editor's list, found by what it is called. Not by where
 * it is in the list: two maps kept in the same second lie in the order of
 * their names.
 */
export function listed(page: Page, name: string): Locator {
  return ownList(page).getByText(name, { exact: true });
}

/** The button that opens a kept map in the editor, found by what the map is called. */
export function opening(page: Page, name: string): Locator {
  return ownList(page)
    .getByRole("listitem")
    .filter({ has: page.locator("[data-map-name]", { hasText: new RegExp(`^${name}$`) }) })
    .getByRole("button", { name: /ばんめを開く$/ });
}

/** Where it is chosen how often a monster turns up in the grass, found by what the monster is called. */
export function meeting(page: Page, name: string): Locator {
  return mapEditor(page)
    .getByRole("region", { name: "草むらに出るモンスター" })
    .getByRole("combobox", { name, exact: true });
}

// ---------------------------------------------------------------------------
// The work editor, for a work of maps
// ---------------------------------------------------------------------------

/** The button that says which of the two a work is. */
export function kindOf(page: Page, name: "ステージをならべる" | "マップをならべる"): Locator {
  return workEditor(page)
    .getByRole("group", { name: "さくひんのしゅるい" })
    .getByRole("button", { name });
}

/** The names of the maps of the work in the editor, in the order they lie. */
export function mapOrder(page: Page): Locator {
  return workEditor(page).getByRole("list", { name: "ならぶ順" }).locator("[data-map-name]");
}

/** The button that puts a map into the work, after the ones that are in. */
export function addingMap(page: Page, name: string): Locator {
  return workEditor(page)
    .getByRole("list", { name: "入れられるマップ" })
    .getByRole("button", { name: `＋${name}`, exact: true });
}

// ---------------------------------------------------------------------------
// A work of maps that is being played
// ---------------------------------------------------------------------------

/** What says which map of the work this is. */
export function whichMap(page: Page): Locator {
  return work(page).getByRole("heading", { name: /^\d+／\d+ / });
}

/** The monster the player has in the work. */
export function partner(page: Page): Locator {
  return work(page).getByRole("region", { name: "なかま" });
}

/** The button that looks for a monster in the grass the player stands in. */
export function search(page: Page): Locator {
  return work(page).getByRole("button", { name: "草むらを調べる" });
}

/** A battle, in a work or out of one. */
export function battle(page: Page): Locator {
  return page.getByRole("region", { name: "バトル" });
}

/** Uses the first move until the battle is over, and says how it ended. */
export async function fight(page: Page): Promise<string> {
  const moves = battle(page).getByRole("group", { name: "技" }).getByRole("button");
  const over = battle(page).getByText(/^(勝った！|負けてしまった…)/);
  // Every hit does at least 1, so this is more turns than these battles take.
  for (let turn = 0; turn < 40 && (await over.count()) === 0; turn++) {
    await moves.first().click();
    await expect(moves.first().or(over).first()).toBeEnabled();
  }
  return (await over.textContent()) ?? "";
}

/** What says that the way the player stands on leads out of the game. */
export function cleared(page: Page): Locator {
  return work(page).locator("[data-cleared]");
}

/** Waits until the screen shows the player at a place of a map that is so many tiles wide. */
export async function expectIn(page: Page, x: number, y: number, width: number): Promise<void> {
  await expect(work(page).getByText("現在地:")).toContainText(`(${x}, ${y})`);
  // The text and the marker are drawn from the same state; this checks that
  // the marker really is on that tile and not merely that the text says so.
  await expect
    .poll(async () => {
      const at = await work(page)
        .locator("[data-tile]")
        .evaluateAll((tiles) => tiles.findIndex((one) => one.querySelector("[data-player]")));
      return [at % width, Math.floor(at / width)];
    })
    .toEqual([x, y]);
}

/** Waits until the server has the step the player took. */
export async function expectKept(page: Page): Promise<void> {
  await expect(work(page).getByRole("status").filter({ hasText: "保存" })).toHaveText("保存済み");
}

/** Walks a tile at a time, each step once the one before is on the screen, and returns where that ends. */
export async function walkIn(
  page: Page,
  from: Position,
  steps: readonly ("ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight")[],
  width: number,
): Promise<Position> {
  const at = { ...from };
  for (const key of steps) {
    if (key === "ArrowUp") at.y -= 1;
    if (key === "ArrowDown") at.y += 1;
    if (key === "ArrowLeft") at.x -= 1;
    if (key === "ArrowRight") at.x += 1;
    await page.keyboard.press(key);
    await expect(work(page).getByText("現在地:")).toContainText(`(${at.x}, ${at.y})`);
  }
  await expectIn(page, at.x, at.y, width);
  return at;
}
