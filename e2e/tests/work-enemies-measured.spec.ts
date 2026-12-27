/**
 * Not a test of anything: a measurement, kept in the history and taken out
 * again once it has been read (docs/05-roadmap.md, Step 19).
 *
 * How long the frames of a stage are while the enemies on it, all of them in
 * view, are drawn in a picture of the work: the usual one in dots, and
 * people drawn in 12, 60 and 240 lines whose legs move. The last is about as
 * large as a drawing can be sent. The numbers go to the log of the run.
 */

import { expect, test } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";

import { DEFAULT_LOOK, RIG_SLOTS, failOnPageErrors, wear } from "./helpers.js";
import { stage } from "./stage-helpers.js";
import { makeStage, makeWork, openWork } from "./work-helpers.js";

const WATCHED_MS = 3_000;

/** A person of this many lines, shared out over the parts of the rig. Each line has sixteen points and a width at each. */
async function drawLines(request: APIRequestContext, count: number): Promise<string> {
  const POINTS = 16;
  const at: Record<(typeof RIG_SLOTS)[number], [x: number, y: number]> = {
    "leg-l": [400, 700],
    "leg-r": [530, 700],
    body: [420, 430],
    "arm-l": [290, 460],
    "arm-r": [630, 460],
    head: [400, 120],
  };
  const lineOf = (n: number, [x, y]: [number, number]) => ({
    kind: "brush",
    colour: 1 + (n % 3),
    points: Array.from({ length: POINTS }, (_, i) => [
      x + ((i * 37 + n * 13) % 90),
      y + Math.round((i * 200) / POINTS) + (n % 20),
    ]).flat(),
    widths: Array.from({ length: POINTS }, (_, i) => 8 + ((i * 7 + n) % 32)),
  });
  const response = await request.post("/api/skins", {
    data: {
      formatVersion: 2,
      name: `はかる-${count}`,
      rig: "humanoid",
      palette: [
        { id: "a", hex: "#26323b" },
        { id: "b", hex: "#3b7dd8" },
        { id: "c", hex: "#f2c9a0" },
      ],
      parts: RIG_SLOTS.map((slot, part) => ({
        slot,
        strokes: Array.from({ length: count }, (_, n) => n)
          .filter((n) => n % RIG_SLOTS.length === part)
          .map((n) => lineOf(n, at[slot])),
      })),
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** A pen as wide as the view with so many enemies in it, and a wall between them and the player. */
function pen(count: number): string[] {
  const rows = Array.from({ length: 12 }, () => [..."................"]);
  let left = count;
  for (let y = 9; y >= 0; y--) {
    for (let x = 4; x <= 14 && left > 0; x++, left--) (rows[y] ?? [])[x] = "E";
  }
  for (const y of [8, 9]) {
    for (const x of [3, 15]) (rows[y] ?? [])[x] = "B";
  }
  (rows[9] ?? [])[1] = "S";
  (rows[0] ?? [])[0] = "G";
  const ground = Array.from({ length: 2 }, () => [..."################"]);
  return [...rows.slice(0, 10), ...ground].map((row) => row.join(""));
}

for (const lines of [0, 12, 60, 240]) {
  for (const count of [10, 30, 100]) {
    test(`measures ${count} enemies drawn in ${lines} lines`, async ({ page, request }) => {
      test.setTimeout(120_000);
      failOnPageErrors(page);
      await wear(request, DEFAULT_LOOK);
      const skins: Record<string, string> = {};
      if (lines > 0) skins.enemy = await drawLines(request, lines);
      const stageId = await makeStage(request, `はかる-${count}`, pen(count));
      await openWork(
        page,
        await makeWork(request, `はかる-${lines}-${count}`, [stageId], { skins }),
      );
      await expect(stage(page).locator("[data-enemy] svg")).toHaveCount(count, { timeout: 60_000 });
      await page.waitForTimeout(1_500);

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
      const share = (of: number) =>
        (sorted[Math.floor(sorted.length * of)] ?? Number.NaN).toFixed(1);
      const each = (name: string): string =>
        ((((after[name] ?? 0) - (before[name] ?? 0)) * 1000) / gaps.length).toFixed(2);
      const left = await stage(page).locator("[data-enemy]").count();
      const cores = await page.evaluate(() => navigator.hardwareConcurrency);
      console.log(
        `MEASURED lines=${lines} enemies=${count} left=${left} frames=${gaps.length}` +
          ` mean=${(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length).toFixed(2)}` +
          ` p50=${share(0.5)} p95=${share(0.95)} max=${(sorted.at(-1) ?? Number.NaN).toFixed(1)}` +
          ` over20=${gaps.filter((gap) => gap > 20).length} script=${each("ScriptDuration")}` +
          ` style=${each("RecalcStyleDuration")} layout=${each("LayoutDuration")}` +
          ` task=${each("TaskDuration")} cores=${cores}`,
      );
    });
  }
}
