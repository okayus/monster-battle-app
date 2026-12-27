/**
 * Which stage is played: the one the address names, as the server has it.
 *
 * What a stage does while it is played is in stage.spec.ts, and how one is
 * made and kept in stage-editor.spec.ts.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { DEFAULT_LOOK, failOnPageErrors, wear } from "./helpers.js";
import { figure, stage } from "./stage-helpers.js";

/** What the stage that comes with the game is called. */
const SAMPLE = "みほんのステージ";

/** An address that is shaped like a stage's, of a stage that nobody made. */
const NOWHERE = "/#/stages/0000";

function list(page: Page): Locator {
  return page.getByRole("region", { name: "ステージの一覧" });
}

test.describe("the stages there are", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  test("shows the stage as the server has it, under the name it has there", async ({ page }) => {
    // The stage that comes with the game is the server's to say as well. What
    // it is called is not in the page: answered under another name, it is
    // shown under that one.
    await page.route("**/api/stages/sample", async (route) => {
      const response = await route.fetch();
      const kept = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...kept, name: "なまえをかえた" } });
    });
    await page.goto("/#/stage");

    await expect(stage(page).getByRole("heading")).toHaveText("なまえをかえた");
    await expect(stage(page).locator("[data-view]")).toHaveAccessibleName(
      "ステージ「なまえをかえた」。よこ 64 ます、たて 12 ます。ほし 10 こ、とげ 2 ます、てき 2 ひき、とびら 2 ます、ともだち 1 にん",
    );
    // The list is asked for apart from the stage, so it has the name the server has.
    await expect(list(page).getByRole("link", { name: SAMPLE })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("says so when there is no stage by the id in the address, and lists the stages all the same", async ({
    page,
  }) => {
    await page.goto(NOWHERE);

    await expect(stage(page).getByRole("alert")).toHaveText(
      "ステージを読み込めなかった（not_found）",
    );
    // The stage in the list is not the one the address names.
    await expect(list(page).getByRole("link", { name: SAMPLE })).not.toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("goes to the stage a link in the list names, and starts it", async ({ page }) => {
    await page.goto(NOWHERE);
    await list(page).getByRole("link", { name: SAMPLE }).click();

    await expect(page).toHaveURL(/#\/stage$/);
    // Another stage is asked for anew: what could not be read is gone.
    await expect(figure(page)).toBeAttached();
  });

  test("says so when the list cannot be read", async ({ page }) => {
    await page.route("**/api/stages", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await page.goto("/#/stage");

    await expect(list(page).getByRole("alert")).toHaveText("一覧を読み込めなかった（broken）");
  });

  test("leads from the list to where a stage is made", async ({ page }) => {
    await page.goto("/#/stage");
    await list(page).getByRole("link", { name: "ステージエディタ" }).click();

    await expect(page.getByRole("region", { name: "ステージエディタ" })).toBeVisible();
  });
});
