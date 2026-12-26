/**
 * Not a test of anything: a measurement, kept in the history and taken out
 * again once it has been read (docs/05-roadmap.md, Step 17).
 *
 * How long the frames of a stage are while a number of enemies walk on it.
 * The stage is drawn in the editor and tried, which is the same view a kept
 * stage is played in. The numbers go to the log of the run.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { DEFAULT_LOOK, failOnPageErrors, wear } from "./helpers.js";
import { stage } from "./stage-helpers.js";

/** How many columns of the stage the editor shows at once in a window this wide. */
const VIEW = 16;

/** How long the frames are watched for. */
const WATCHED_MS = 5_000;

function editor(page: Page): Locator {
  return page.getByRole("region", { name: "ステージエディタ" });
}

function brush(page: Page, name: string): Locator {
  return editor(page)
    .getByRole("group", { name: "ふで" })
    .getByRole("button", { name, exact: true });
}

function square(page: Page, x: number, y: number): Locator {
  return editor(page)
    .getByRole("group", { name: "ます" })
    .getByRole("button", { name: new RegExp(`^${x},${y} `) });
}

/** The squares the enemies are put in: in the air over the ground, from the fifth column on. */
function places(count: number): [x: number, y: number][] {
  const squares: [number, number][] = [];
  for (let y = 8; y >= 5; y--) {
    for (let x = 4; x <= 28; x++) squares.push([x, y]);
  }
  return squares.slice(0, count);
}

function middle(sorted: readonly number[], share: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? Number.NaN;
}

for (const count of [0, 10, 30, 100]) {
  test(`measures the frames of a stage with ${count} enemies walking on it`, async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage-editor");
    await expect(editor(page).locator("[data-player] svg rect").first()).toBeAttached();

    // A wall beside the start: an enemy that walked into the player would end the run.
    await brush(page, "ブロック").click();
    await square(page, 3, 8).click();
    await square(page, 3, 9).click();

    await brush(page, "てき").click();
    const all = places(count);
    for (const [x, y] of all.filter(([x]) => x < VIEW)) await square(page, x, y).click();
    if (all.some(([x]) => x >= VIEW)) {
      await editor(page).getByRole("slider", { name: "見るところ" }).press("End");
      for (const [x, y] of all.filter(([x]) => x >= VIEW)) await square(page, x, y).click();
    }
    await expect(editor(page).locator("[data-enemies]")).toHaveText(`てき ${count}／100`);

    await editor(page).getByRole("button", { name: "ためす" }).click();
    await expect(stage(page).locator("[data-enemy]")).toHaveCount(count);
    // They are put down in the air. Watching starts once they have landed and walk.
    await page.waitForTimeout(2_000);

    const browser = await page.context().newCDPSession(page);
    await browser.send("Performance.enable");
    const spent = async (): Promise<Record<string, number>> => {
      const { metrics } = await browser.send("Performance.getMetrics");
      return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    };
    const before = await spent();
    const gaps = await page.evaluate(
      (ms) =>
        new Promise<number[]>((resolve) => {
          const gaps: number[] = [];
          let last: number | undefined;
          let until: number | undefined;
          requestAnimationFrame(function tick(now) {
            if (last !== undefined) gaps.push(now - last);
            last = now;
            until ??= now + ms;
            if (now < until) requestAnimationFrame(tick);
            else resolve(gaps);
          });
        }),
      WATCHED_MS,
    );
    const after = await spent();

    const sorted = [...gaps].sort((a, b) => a - b);
    const each = (name: string): string =>
      ((((after[name] ?? 0) - (before[name] ?? 0)) * 1000) / gaps.length).toFixed(2);
    const cores = await page.evaluate(() => navigator.hardwareConcurrency);
    console.log(
      `MEASURED enemies=${count} frames=${gaps.length}` +
        ` mean=${(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length).toFixed(2)}` +
        ` p50=${middle(sorted, 0.5).toFixed(2)} p95=${middle(sorted, 0.95).toFixed(2)}` +
        ` p99=${middle(sorted, 0.99).toFixed(2)} max=${(sorted.at(-1) ?? Number.NaN).toFixed(2)}` +
        ` over20=${gaps.filter((gap) => gap > 20).length} over34=${gaps.filter((gap) => gap > 34).length}` +
        ` script=${each("ScriptDuration")} layout=${each("LayoutDuration")}` +
        ` style=${each("RecalcStyleDuration")} task=${each("TaskDuration")} cores=${cores}`,
    );

    // What was watched was a stage being played, with every enemy still on it.
    await expect(stage(page).getByRole("status")).toHaveText("");
    await expect(stage(page).locator("[data-enemy]")).toHaveCount(count);
  });
}
