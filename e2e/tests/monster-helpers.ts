/**
 * What the tests of monsters and moves that are made share: one of each,
 * kept through the API the way the monster editor would keep it, what the
 * server says there is to choose, and where things are in the monster editor.
 */

import { expect } from "@playwright/test";
import type { APIRequestContext, Locator, Page } from "@playwright/test";

export interface MoveDesign {
  name: string;
  power: number;
}

export interface MonsterDesign {
  name: string;
  maxHp: number;
  attack: number;
  defense: number;
  skinId: string;
  moveIds: string[];
}

/** A move as the server offers it: one of the game's, or one the player asking made. */
export interface OfferedMove extends MoveDesign {
  id: string;
  mine: boolean;
}

/** A monster as the server offers it, with the moves it knows. */
export interface OfferedMonster extends Omit<MonsterDesign, "moveIds"> {
  id: string;
  moves: { id: string; name: string; power: number }[];
  mine: boolean;
}

async function made(request: APIRequestContext, at: string, data: unknown): Promise<string> {
  const response = await request.post(at, { data });
  if (response.status() !== 201) {
    throw new Error(`POST ${at}: ${response.status()} ${await response.text()}`);
  }
  return ((await response.json()) as { id: string }).id;
}

/** Keeps a move of the player's own, and returns its id. */
export async function makeMove(
  request: APIRequestContext,
  name: string,
  power = 9,
): Promise<string> {
  return made(request, "/api/moves", { name, power });
}

/**
 * Keeps a monster of the player's own, and returns its id. It is small and
 * drawn as one of the game's, and knows one of the game's moves, unless it
 * says otherwise.
 */
export async function makeMonster(
  request: APIRequestContext,
  name: string,
  overrides: Partial<Omit<MonsterDesign, "name">> = {},
): Promise<string> {
  return made(request, "/api/species", {
    name,
    maxHp: 17,
    attack: 4,
    defense: 3,
    skinId: "species-rock",
    moveIds: ["bite"],
    ...overrides,
  });
}

/** The moves there are for the player to give a monster, as the server lists them. */
export async function offeredMoves(request: APIRequestContext): Promise<OfferedMove[]> {
  const response = await request.get("/api/moves");
  expect(response.ok(), "GET /api/moves").toBe(true);
  return (await response.json()) as OfferedMove[];
}

/** The monsters there are for the player to choose, as the server lists them. */
export async function offeredMonsters(request: APIRequestContext): Promise<OfferedMonster[]> {
  const response = await request.get("/api/species");
  expect(response.ok(), "GET /api/species").toBe(true);
  return (await response.json()) as OfferedMonster[];
}

/** The monsters the player made that are called so, as the server has them. */
export async function monstersCalled(
  request: APIRequestContext,
  name: string,
): Promise<OfferedMonster[]> {
  return (await offeredMonsters(request)).filter((each) => each.mine && each.name === name);
}

/** The moves the player made that are called so, as the server has them. */
export async function movesCalled(
  request: APIRequestContext,
  name: string,
): Promise<OfferedMove[]> {
  return (await offeredMoves(request)).filter((each) => each.mine && each.name === name);
}

/** Puts something the player made away, or brings it out again, the way the list of what they made would. */
export async function setPutAway(
  request: APIRequestContext,
  kind: "species" | "moves" | "skins" | "maps",
  id: string,
  putAway: boolean,
): Promise<void> {
  const response = await request.put(`/api/${kind}/${id}/put-away`, { data: { putAway } });
  expect(response.ok(), `PUT /api/${kind}/${id}/put-away`).toBe(true);
}

// ---------------------------------------------------------------------------
// The monster editor
// ---------------------------------------------------------------------------

export function monsterEditor(page: Page): Locator {
  return page.getByRole("region", { name: "モンスターエディタ" });
}

/** Opens the monster editor, and waits for what there is to choose in it. */
export async function openMonsterEditor(page: Page): Promise<void> {
  await page.goto("/#/monster-editor");
  await expect(moveList(page).getByRole("checkbox").first()).toBeVisible();
  await expect(ownMonsters(page).locator("[data-none], ol")).toBeVisible();
}

/** What the monster in hand is called. The move in the small form has a name of its own. */
export function monsterName(page: Page): Locator {
  return monsterEditor(page).getByRole("textbox", { name: "なまえ", exact: true });
}

/** One of the three numbers of the monster in hand. */
export function stat(page: Page, name: "HP" | "こうげき" | "ぼうぎょ"): Locator {
  return monsterEditor(page)
    .getByRole("region", { name: "つよさ" })
    .getByRole("spinbutton", { name, exact: true });
}

/** The part of the editor the monster's drawing is chosen in. */
export function drawing(page: Page): Locator {
  return monsterEditor(page).getByRole("region", { name: "絵", exact: true });
}

/** Draws the monster in hand in a skin from the shelf, by the id of the skin. */
export async function drawIn(page: Page, skinId: string): Promise<void> {
  const open = drawing(page).getByRole("button", { name: "絵をえらぶ" });
  if ((await open.getAttribute("aria-expanded")) !== "true") await open.click();
  await drawing(page).locator(`[data-skin-id="${skinId}"]`).click();
}

/** The moves there are to choose, each with its box. */
export function moveList(page: Page): Locator {
  return monsterEditor(page).getByRole("list", { name: "えらべるわざ" });
}

/**
 * A move in the list, found by what it is called. Not by where it is: the
 * player's own come first, and a run leaves its moves behind for the next.
 */
export function moveNamed(page: Page, name: string): Locator {
  return moveList(page)
    .getByRole("listitem")
    .filter({
      has: page.locator("[data-move-name]", { hasText: new RegExp(`^${escaped(name)}$`) }),
    });
}

/** The box that says whether the monster in hand knows a move. */
export function knows(page: Page, name: string): Locator {
  return moveNamed(page, name).getByRole("checkbox");
}

/** How many moves the monster in hand knows, of how many it may. */
export function moveCount(page: Page): Locator {
  return monsterEditor(page).locator("[data-count]");
}

/** The small form a move is made and written over in. */
export function moveForm(page: Page): Locator {
  return monsterEditor(page).getByRole("region", { name: "わざを作る" });
}

/** Makes a move in the small form, and waits for it to be in the list. */
export async function makeMoveInForm(page: Page, name: string, power: number): Promise<void> {
  await moveForm(page).getByLabel("わざのなまえ").fill(name);
  await moveForm(page).getByLabel("いりょく").fill(String(power));
  await moveForm(page).getByRole("button", { name: "わざを作る" }).click();
  await expect(moveNamed(page, name)).toHaveCount(1);
}

/** The button that keeps the monster, whatever it says at the moment. */
export function keepMonster(page: Page): Locator {
  return monsterEditor(page).getByRole("button", { name: /^保存/ });
}

/** What says that the monster was kept. */
export function keptSaid(page: Page): Locator {
  return monsterEditor(page).getByRole("status");
}

/** The monsters the player kept, as the editor lists them. */
export function ownMonsters(page: Page): Locator {
  return monsterEditor(page).getByRole("region", { name: "じぶんのモンスター" });
}

/** A kept monster in the editor's list, found by what it is called. */
export function keptMonster(page: Page, name: string): Locator {
  return ownMonsters(page)
    .getByRole("listitem")
    .filter({
      has: page.locator("[data-monster-name]", { hasText: new RegExp(`^${escaped(name)}$`) }),
    });
}

/** A name as a pattern that matches that name and nothing else. */
function escaped(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
