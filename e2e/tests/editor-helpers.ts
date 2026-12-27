/**
 * What the tests of the stage editor share: the brushes, the squares to
 * press, and keeping what was made. How a stage is read off the page is in
 * stage-helpers.ts, for the editor draws it as the stage screen does.
 */

import type { Locator, Page } from "@playwright/test";

import { layout } from "./stage-helpers.js";

export type Brush =
  | "けす"
  | "じめん"
  | "ブロック"
  | "ほし"
  | "とげ"
  | "とびら"
  | "スタート"
  | "ゴール"
  | "てき"
  | "ともだち";

export function editor(page: Page): Locator {
  return page.getByRole("region", { name: "ステージエディタ" });
}

/** The button of a brush. */
export function brush(page: Page, name: Brush): Locator {
  return editor(page)
    .getByRole("group", { name: "ふで" })
    .getByRole("button", { name, exact: true });
}

/** The squares to press: one over each square of the stage that is in view, row by row. */
export function squares(page: Page): Locator {
  return editor(page).getByRole("group", { name: "ます" }).getByRole("button");
}

/** The one over a column and a row of the stage. It is there only while that square is in view. */
export function square(page: Page, x: number, y: number): Locator {
  return editor(page)
    .getByRole("group", { name: "ます" })
    .getByRole("button", { name: new RegExp(`^${x},${y} `) });
}

/** Presses squares with a brush, one after another. */
export async function put(page: Page, name: Brush, ...at: [x: number, y: number][]): Promise<void> {
  await brush(page, name).click();
  for (const [x, y] of at) await square(page, x, y).click();
}

/** The rows of the stage as it is drawn now, from one up to another. */
export async function rows(page: Page, from: number, to: number): Promise<string[]> {
  return (await layout(page)).slice(from, to);
}

/** The button that keeps the stage, whatever it says at the moment. */
export function keep(page: Page): Locator {
  return editor(page).getByRole("button", { name: /^保存/ });
}

/** The address of a stage that was made. The id the server gave it is at its end. */
export const KEPT = /#\/stages\/([0-9a-f-]{36})$/;
