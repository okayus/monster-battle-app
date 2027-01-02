/**
 * What the tests of a work share: something to put in one, kept through the
 * API the way the editors would keep it, and where things are on the screens
 * a work is made and played on.
 */

import { expect } from "@playwright/test";
import type { APIRequestContext, Locator, Page } from "@playwright/test";

import { designOf } from "./stage-helpers.js";

/** Those of a work who can be drawn in a picture of its own, as the editor calls them. */
export type Role = "じぶん" | "てき" | "ともだち";

/** The address of a work that was kept. The id the server gave it is at its end. */
export const KEPT_WORK = /#\/works\/([0-9a-f-]{36})$/;

async function made(request: APIRequestContext, at: string, data: unknown): Promise<string> {
  const response = await request.post(at, { data });
  if (response.status() !== 201) {
    throw new Error(`POST ${at}: ${response.status()} ${await response.text()}`);
  }
  return ((await response.json()) as { id: string }).id;
}

/** Keeps a stage that is written down in letters (`designOf`), and returns its id. */
export async function makeStage(
  request: APIRequestContext,
  name: string,
  rows: readonly string[],
  script: readonly unknown[] = [],
): Promise<string> {
  return made(request, "/api/stages", designOf(name, rows, script));
}

/** Keeps a work, and returns its id. Nobody in it is drawn or called otherwise than usual, unless it says so. */
export async function makeWork(
  request: APIRequestContext,
  name: string,
  stageIds: readonly string[],
  cast: { skins?: Record<string, string>; names?: Record<string, string> } = {},
): Promise<string> {
  return made(request, "/api/works", {
    name,
    places: { kind: "stages", stageIds },
    cast: { skins: {}, names: {}, ...cast },
  });
}

/** A work that is being played: the stage, and what there is round it. */
export function work(page: Page): Locator {
  return page.getByRole("region", { name: "さくひん", exact: true });
}

/** What says which stage of the work this is. */
export function whichStage(page: Page): Locator {
  return work(page).getByRole("heading", { name: /^\d+／\d+ / });
}

/** The works there are to play. */
export function workList(page: Page): Locator {
  return page.getByRole("region", { name: "さくひんの一覧" });
}

export function workEditor(page: Page): Locator {
  return page.getByRole("region", { name: "さくひんエディタ" });
}

/** The box of one of the cast in the editor: their picture, and what they are called. */
export function castOf(page: Page, role: Role): Locator {
  return workEditor(page).getByRole("group", { name: role, exact: true });
}

/** Gives one of the cast a picture from the shelf, by the id of the skin. */
export async function draw(page: Page, role: Role, skinId: string): Promise<void> {
  const open = castOf(page, role).getByRole("button", { name: "絵をえらぶ" });
  if ((await open.getAttribute("aria-expanded")) !== "true") await open.click();
  await workEditor(page)
    .getByRole("region", { name: `${role}の絵` })
    .locator(`[data-skin-id="${skinId}"]`)
    .click();
}

/** The names of the stages of the work in the editor, in the order they are played. */
export function order(page: Page): Locator {
  return workEditor(page).getByRole("list", { name: "遊ぶ順" }).locator("[data-stage-name]");
}

/** The button that puts a stage into the work, after the ones that are in. */
export function adding(page: Page, name: string): Locator {
  return workEditor(page)
    .getByRole("list", { name: "入れられるステージ" })
    .getByRole("button", { name: `＋${name}`, exact: true });
}

/** The button that keeps the work, whatever it says at the moment. */
export function keepWork(page: Page): Locator {
  return workEditor(page).getByRole("button", { name: /^保存/ });
}

/** Opens a work, and waits for the player of its first stage to be drawn. */
export async function openWork(page: Page, id: string): Promise<void> {
  await page.goto(`/#/works/${id}`);
  await expect(work(page).locator("[data-player] svg")).toBeAttached();
}
