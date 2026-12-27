/**
 * The key and the door: what a talk gives, and what opens by it.
 *
 * Which line is said to whom is for the unit tests to say, and that a body is
 * stopped by a door that is shut. These watch the page say so.
 *
 * They are played on a stage of their own, as wide as the view, with the
 * friend beside the start and the door a few steps on. The way from the
 * friend of the sample stage to its flag is a run through all of it, and is
 * in stage.spec.ts.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { DEFAULT_LOOK, failOnPageErrors, keepPicture, wear } from "./helpers.js";
import { HALF_BODY, atRest, figure, picture, pressE, seen, stage } from "./stage-helpers.js";

/**
 * As `SAMPLE` in stage.spec.ts is written: `S` is where a run starts, `F`
 * where the friend stands and `G` where the flag is. The wall the door is in
 * is higher than a jump.
 */
const GATE = [
  "................", // 0
  "................", // 1
  "................", // 2
  "......B.........", // 3
  "......B.........", // 4
  "......D.........", // 5
  "..SF..D.......G.", // 6
  "################", // 7
];

/** Where the left side of the door is. */
const DOOR = 6;

/** The same stage with nothing where the door was: there is a gap in the wall. */
const GAP = GATE.map((row) => row.replace("D", "."));

/** What is drawn of a stage as squares: the start, the friend and the flag are not. */
const squaresOf = (rows: readonly string[]) => rows.map((row) => row.replace(/[SFG]/g, "."));
const SHUT = squaresOf(GATE);
const OPEN = SHUT.map((row) => row.replace("D", "d"));

const HERE = "はい、かぎ。";
const GO = "いってらっしゃい。";
const AGAIN = "もう、わたしたよ。";

const say = (text: string) => ({ kind: "say", who: "friend", text });

/** The key for whoever has none, and something else for whoever has it. A line, the key and a line; or two lines. */
const OFFER = [
  { kind: "if", flag: "key", yes: [say(AGAIN)], no: [say(HERE), { kind: "give", flag: "key" }] },
  say(GO),
];

/** A stage from a picture like `GATE`, with what its friend says, as the server would answer for it. */
function stageOf(rows: readonly string[], script: readonly unknown[] | null) {
  const names: Record<string, string> = { "#": "ground", B: "block", D: "door" };
  const width = rows[0]?.length ?? 0;
  const letters = rows.flatMap((row) => [...row]);
  const squareOf = (letter: string) => {
    const at = letters.indexOf(letter);
    return { x: at % width, y: Math.floor(at / width) };
  };
  return {
    id: "sample",
    name: "もん",
    width,
    height: rows.length,
    tiles: letters.map((letter) => names[letter] ?? "empty"),
    start: squareOf("S"),
    goal: squareOf("G"),
    enemies: [],
    ...(script === null ? {} : { friend: { at: squareOf("F"), script } }),
  };
}

/** Opens a stage in the sample's place, and waits for the player to be drawn. */
async function openStage(
  page: Page,
  rows: readonly string[] = GATE,
  script: readonly unknown[] | null = OFFER,
): Promise<void> {
  await page.route("**/api/stages/sample", (route) =>
    route.fulfill({ json: stageOf(rows, script) }),
  );
  await page.goto("/#/stage");
  await expect(figure(page).locator("svg rect").first()).toBeAttached();
}

function balloon(page: Page): Locator {
  return stage(page).locator("[data-balloon]");
}

/** Waits for a line of the friend's to be on show. */
async function said(page: Page, text: string): Promise<void> {
  await expect(balloon(page).locator("[data-line]")).toHaveText(text);
}

/** The key, among what the player has. */
function key(page: Page): Locator {
  return stage(page).locator("[data-key]");
}

test.describe("a door and its key", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  test("stops a player who has no key: the door is drawn shut, and they come no further", async ({
    page,
  }) => {
    await openStage(page);
    expect(await picture(page)).toEqual(SHUT);

    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x).toBeGreaterThan(DOOR - 1);
    const against = await atRest(page);
    await page.keyboard.up("ArrowRight");
    expect(against.x).toBeCloseTo(DOOR - HALF_BODY, 1);
  });

  test("gives the key in the middle of a talk: it is said in the balloon, and not by anybody", async ({
    page,
  }) => {
    await openStage(page);
    await pressE(page, 1);
    await said(page, HERE);

    await pressE(page, 1);
    await expect(balloon(page).locator("[data-given]")).toHaveText("かぎをもらった！");
    await expect(balloon(page).locator("[data-speaker]")).toHaveCount(0);
  });

  test("goes on from the key with the button under it", async ({ page }) => {
    await openStage(page);
    await pressE(page, 2);
    await balloon(page).getByRole("button", { name: "つぎへ" }).click();
    await said(page, GO);
  });

  test("has the key beside the hearts and the stars from when it is given, and not before", async ({
    page,
  }) => {
    await openStage(page);
    await pressE(page, 1);
    await said(page, HERE);
    await expect(key(page)).toHaveCount(0);

    await pressE(page, 1);
    await expect(key(page)).toHaveText("かぎ");
  });

  test("draws the door open as the key is given, while the two still talk", async ({ page }) => {
    await openStage(page);
    await pressE(page, 2);
    await expect(balloon(page)).toHaveCount(1);
    expect(await picture(page)).toEqual(OPEN);
  });

  test("lets a player who has the key through to the flag, and starts over with the door shut and no key", async ({
    page,
  }) => {
    await openStage(page);
    // Two lines and the key between them, and the talk is over.
    await pressE(page, 4);
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).status).toBe("クリア！");
    await page.keyboard.up("ArrowRight");

    await stage(page).getByRole("button", { name: "もういちど" }).click();
    await expect.poll(() => picture(page)).toEqual(SHUT);
    await expect(key(page)).toHaveCount(0);
  });

  test("has the friend say something else to a player who has the key", async ({ page }) => {
    await openStage(page);
    await pressE(page, 4);
    await expect(balloon(page)).toHaveCount(0);

    await pressE(page, 1);
    await said(page, AGAIN);
  });

  test("remembers a talk by a mark that nobody is shown, and that opens nothing", async ({
    page,
  }) => {
    await openStage(page, GATE, [
      {
        kind: "if",
        flag: "flag-1",
        yes: [say("また会ったね。")],
        no: [{ kind: "give", flag: "flag-1" }, say("はじめまして。")],
      },
    ]);
    // The mark is given before the line is on show.
    await pressE(page, 1);
    await said(page, "はじめまして。");
    expect(await picture(page)).toEqual(SHUT);
    await expect(key(page)).toHaveCount(0);

    await pressE(page, 2);
    await said(page, "また会ったね。");
  });
});

test.describe("what is said of the doors of a stage", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  test("is how many there are and how they open, on a stage that has any", async ({ page }) => {
    await openStage(page);
    await expect(stage(page).locator("[data-view]")).toHaveAccessibleName(
      /てき 0 ひき、とびら 2 ます、ともだち 1 にん$/,
    );
    await expect(stage(page).locator("[data-about-doors]")).toHaveText(
      "とびらは、通れない。かぎをもらうと、開いて、通れる。",
    );
  });

  test("is nothing on a stage that has none, and nothing is said to stay behind", async ({
    page,
  }) => {
    await openStage(page, GAP, null);
    await expect(stage(page).locator("[data-view]")).toHaveAccessibleName(/てき 0 ひき$/);
    await expect(stage(page).locator("[data-about-doors]")).toHaveCount(0);
    await expect(page.locator("[data-left-behind]")).toHaveCount(0);
  });

  test("is what is said of a friend with no door, too: neither can be opened in the editor", async ({
    page,
  }) => {
    await openStage(page, GAP);
    await expect(page.locator("[data-left-behind]")).toBeVisible();
  });

  test("is that they stay behind when the stage is opened in the editor, and so they do", async ({
    page,
  }) => {
    // There is no friend here, whose sake it could be said for.
    await openStage(page, GATE, null);
    await expect(page.locator("[data-left-behind]")).toBeVisible();
    await page.getByRole("button", { name: "このステージをエディタで開く" }).click();
    await expect(page.getByRole("region", { name: "ステージエディタ" })).toBeVisible();
    expect(await picture(page)).toEqual(squaresOf(GAP));
  });
});

/** Pictures of the door and the key, for someone to look at after the run (`keepPicture`). */
test.describe("pictures of a door", () => {
  test("shut, as the key is given, and with the player in it", async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await openStage(page);
    await keepPicture(stage(page), "stage-door-01-shut");
    await pressE(page, 2);
    await expect(key(page)).toBeVisible();
    await keepPicture(stage(page), "stage-door-02-the-key");
    await pressE(page, 2);
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(DOOR);
    await page.keyboard.up("ArrowRight");
    await atRest(page);
    await keepPicture(stage(page), "stage-door-03-open");
  });
});
