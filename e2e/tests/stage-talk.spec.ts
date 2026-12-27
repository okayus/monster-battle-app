/**
 * Talking to the friend on a stage: what is said, a line at a time, and what
 * stands still while it is.
 *
 * Which line follows which is for the unit tests to say, which read every
 * way through a script. These walk up to the friend and talk, and wait for
 * what is said to be on the page.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { DEFAULT_LOOK, failOnPageErrors, keepPicture, wear } from "./helpers.js";
import { atRest, figure, seen, stage, watch } from "./stage-helpers.js";

/** Where the friend of the sample stage stands: the middle of their square across, and the ground under them. */
const FRIEND = { x: 7.5, y: 10 };

/** How near the player's middle has to be to the friend's to talk to them, in tiles across. */
const REACH = 1.7;

/** What the friend of the sample stage says, in the order a talk comes to it. */
const HELLO = "やあ。よく来たね。";
const QUESTION = "この先へ、行くの？";
const GO = "行く";
const STAY = "まだ行かない";
const AFTER_GO = "てきは、上から踏むと消えるよ。とげには、気をつけて。";
const THANKS = "ありがとう。行ってくる！";
const AFTER_STAY = "そう？ じゃあ、また話しかけてね。";
const LAST = "はたのところが、ゴールだよ。";

type Speaker = "ともだち" | "じぶん";

function balloon(page: Page): Locator {
  return stage(page).locator("[data-balloon]");
}

/** The button on screen that talks to whoever is near. */
function talkButton(page: Page): Locator {
  return stage(page).getByRole("button", { name: "はなす" });
}

/** The answers to the question on show, as buttons, in the order they are in. */
function answers(page: Page): Locator {
  return balloon(page).getByRole("group", { name: "こたえ" }).getByRole("button");
}

/** Waits for a line to be on show: who says it, and what. */
async function said(page: Page, who: Speaker, text: string): Promise<void> {
  await expect(balloon(page).locator("[data-speaker]")).toHaveText(who);
  await expect(balloon(page).locator("[data-line]")).toHaveText(text);
}

/** Waits for the answer that is picked out to be the one that says this. */
async function pickedOut(page: Page, text: string): Promise<void> {
  await expect(balloon(page).locator('button[aria-current="true"]')).toHaveText(text);
}

/**
 * Runs right from where a run starts until the player is within reach of the
 * friend, and stops there.
 */
async function toTheFriend(page: Page): Promise<void> {
  await page.keyboard.down("ArrowRight");
  // A little inside their reach. The run dies away within half a tile of where the key comes up.
  await expect
    .poll(async () => (await seen(page)).x, { intervals: [0] })
    .toBeGreaterThan(FRIEND.x - REACH + 0.3);
  await page.keyboard.up("ArrowRight");
  const there = await atRest(page);
  expect(Math.abs(there.x - FRIEND.x)).toBeLessThan(REACH);
}

/** Where something on the stage is drawn, in tiles: its middle across, its bottom edge, and how big it is. */
async function drawnAt(
  page: Page,
  selector: string,
): Promise<{ x: number; bottom: number; width: number; height: number }> {
  return page.evaluate((selector) => {
    const world = document.querySelector("[data-world]");
    const tile = document.querySelector("[data-tile]");
    const thing = document.querySelector(selector);
    if (!world || !tile || !thing) throw new Error(`${selector} is not on the stage`);
    const origin = world.getBoundingClientRect();
    const side = tile.getBoundingClientRect().width;
    const box = thing.getBoundingClientRect();
    const tiles = (px: number): number => Math.round((px / side) * 10) / 10;
    return {
      x: tiles(box.left + box.width / 2 - origin.left),
      bottom: tiles(box.bottom - origin.top),
      width: tiles(box.width),
      height: tiles(box.height),
    };
  }, selector);
}

/** Answers for the sample stage with another script for its friend, or with no friend at all. */
async function withScript(page: Page, script: unknown[] | null): Promise<void> {
  await page.route("**/api/stages/sample", async (route) => {
    const response = await route.fetch();
    const kept = (await response.json()) as { friend: { at: unknown } };
    const { friend, ...rest } = kept;
    await route.fulfill({
      response,
      json: script === null ? rest : { ...rest, friend: { at: friend.at, script } },
    });
  });
}

test.describe("talking to the friend on the stage", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg rect").first()).toBeAttached();
    await expect(stage(page).locator("[data-friend] svg rect").first()).toBeAttached();
  });

  test("draws the friend standing on the ground, in other colours than the player, and turned to them", async ({
    page,
  }) => {
    // As big as the player's picture, in the middle of their square, on the ground.
    expect(await drawnAt(page, "[data-friend]")).toEqual({
      x: FRIEND.x,
      bottom: FRIEND.y,
      width: 2,
      height: 2,
    });

    // The same picture as the player's, with the shirt in another colour.
    const shirt = (of: string) =>
      page.evaluate(
        (of) =>
          getComputedStyle(document.querySelector(`${of} svg`) ?? document.body)
            .getPropertyValue("--c-shirt")
            .trim(),
        of,
      );
    expect(await shirt("[data-friend]")).toBe("#e07b39");
    expect(await shirt("[data-player]")).not.toBe("#e07b39");

    // The player is to their left, and they are turned over to face that way.
    const turned = () =>
      stage(page)
        .locator("[data-friend] > div")
        .first()
        .evaluate((element) => getComputedStyle(element).transform);
    expect(await turned()).toBe("matrix(-1, 0, 0, 1, 0, 0)");

    // Past them, they are as they were drawn.
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(8);
    await page.keyboard.up("ArrowRight");
    await atRest(page);
    expect(await turned()).toBe("none");
  });

  test("says nothing from far away, and from near says a line at a time, by the keys", async ({
    page,
  }) => {
    // A run starts five tiles from the friend. The button that talks is dim,
    // and neither it nor the key begins anything.
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(stage(page).locator("[data-within-reach]")).toHaveCount(0);
    await page.keyboard.press("KeyE");
    // Forced: a button that says it is turned off is not one a test would press.
    await talkButton(page).click({ force: true });
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(balloon(page)).toHaveCount(0);

    await toTheFriend(page);
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "false");
    await expect(stage(page).locator("[data-within-reach]")).toBeVisible();

    await page.keyboard.press("KeyE");
    await said(page, "ともだち", HELLO);
    // While the two talk there is nobody to begin a talk with, and the mark is gone.
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(stage(page).locator("[data-within-reach]")).toHaveCount(0);

    // On to the question. Its first answer is picked out, and right and left pick another.
    await page.keyboard.press("Space");
    await said(page, "ともだち", QUESTION);
    await expect(answers(page)).toHaveText([GO, STAY]);
    await pickedOut(page, GO);
    await page.keyboard.press("ArrowRight");
    await pickedOut(page, STAY);
    await page.keyboard.press("ArrowRight");
    await pickedOut(page, STAY);
    await page.keyboard.press("KeyA");
    await pickedOut(page, GO);
    await page.keyboard.press("KeyD");
    await pickedOut(page, STAY);

    // Answered with the one that is picked out: what is under it, and then what is under the question.
    await page.keyboard.press("Space");
    await said(page, "ともだち", AFTER_STAY);
    await page.keyboard.press("Enter");
    await said(page, "ともだち", LAST);
    // After the last line the talk is over, and the friend can be talked to again.
    await page.keyboard.press("KeyE");
    await expect(balloon(page)).toHaveCount(0);
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "false");

    // Again, the other way: the first answer has two lines under it, the second of them the player's.
    await page.keyboard.press("KeyE");
    await said(page, "ともだち", HELLO);
    await page.keyboard.press("KeyE");
    await said(page, "ともだち", QUESTION);
    await page.keyboard.press("KeyE");
    await said(page, "ともだち", AFTER_GO);
    await page.keyboard.press("Space");
    await said(page, "じぶん", THANKS);
    await page.keyboard.press("Space");
    await said(page, "ともだち", LAST);
    await page.keyboard.press("Space");
    await expect(balloon(page)).toHaveCount(0);
  });

  test("talks by the buttons on screen, and a key pressed on the button under a line goes on by one line", async ({
    page,
  }) => {
    await toTheFriend(page);

    await talkButton(page).click();
    await said(page, "ともだち", HELLO);
    await balloon(page).getByRole("button", { name: "つぎへ" }).click();
    await said(page, "ともだち", QUESTION);
    // Whichever answer is picked out, the one that is pressed is the answer.
    await pickedOut(page, GO);
    await answers(page).filter({ hasText: STAY }).click();
    await said(page, "ともだち", AFTER_STAY);
    await balloon(page).getByRole("button", { name: "つぎへ" }).click();
    await said(page, "ともだち", LAST);
    await balloon(page).getByRole("button", { name: "つぎへ" }).click();
    await expect(balloon(page)).toHaveCount(0);

    // The button that talks has the focus now. The keys are the stage's all the same.
    await talkButton(page).click();
    await said(page, "ともだち", HELLO);
    await page.keyboard.press("Space");
    await said(page, "ともだち", QUESTION);
    await answers(page).filter({ hasText: GO }).click();
    await said(page, "ともだち", AFTER_GO);

    // The button under the line has the focus once it is pressed, and the
    // space bar and Enter press it: once each, and not once for the button
    // and once more for the stage.
    await balloon(page).getByRole("button", { name: "つぎへ" }).click();
    await said(page, "じぶん", THANKS);
    await expect(balloon(page).getByRole("button", { name: "つぎへ" })).toBeFocused();
    await page.keyboard.press("Enter");
    await said(page, "ともだち", LAST);
    await page.keyboard.press("Space");
    await expect(balloon(page)).toHaveCount(0);
  });

  test("leaves a key to the answer that has the focus: that one is the answer, whichever is picked out", async ({
    page,
  }) => {
    await toTheFriend(page);
    await page.keyboard.press("KeyE");
    await page.keyboard.press("Space");
    await said(page, "ともだち", QUESTION);
    await pickedOut(page, GO);

    // Enter presses the button that has the focus. For the stage, it would give the answer that is picked out.
    await answers(page).filter({ hasText: STAY }).focus();
    await page.keyboard.press("Enter");
    await said(page, "ともだち", AFTER_STAY);
    await page.keyboard.press("Space");
    await page.keyboard.press("Space");
    await expect(balloon(page)).toHaveCount(0);

    // And so does the space bar.
    await page.keyboard.press("KeyE");
    await page.keyboard.press("Space");
    await pickedOut(page, GO);
    await answers(page).filter({ hasText: STAY }).focus();
    await page.keyboard.press("Space");
    await said(page, "ともだち", AFTER_STAY);
  });

  test("leaves Enter to a link that has the focus: the link is followed", async ({ page }) => {
    const link = page
      .getByRole("region", { name: "ステージの一覧" })
      .getByRole("link", { name: "ステージエディタ" });
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/stage-editor$/);
  });

  test("stands still while the two talk: the player, with a key held, and the enemies", async ({
    page,
  }) => {
    await toTheFriend(page);
    // The first enemy walks its stretch all the time, out of sight to the right.
    const walking = await watch(page, 300);
    expect(new Set(walking.map((frame) => frame.enemies[0]?.x)).size).toBeGreaterThan(1);

    await page.keyboard.press("KeyE");
    await said(page, "ともだち", HELLO);
    await page.keyboard.down("ArrowRight");
    const frames = await watch(page, 500);
    await page.keyboard.up("ArrowRight");
    expect(frames.length).toBeGreaterThan(5);
    // One place for the player and one for each enemy, in every frame.
    expect(new Set(frames.map((frame) => `${frame.x},${frame.y}`)).size).toBe(1);
    expect(new Set(frames.map((frame) => JSON.stringify(frame.enemies))).size).toBe(1);

    // To the end of the talk, and the enemies walk again.
    await page.keyboard.press("Space");
    await answers(page).filter({ hasText: STAY }).click();
    await page.keyboard.press("Space");
    await page.keyboard.press("Space");
    await expect(balloon(page)).toHaveCount(0);
    const after = await watch(page, 300);
    expect(new Set(after.map((frame) => frame.enemies[0]?.x)).size).toBeGreaterThan(1);
  });

  test("does not jump with the key that ends the talk, until it is let go and pressed again", async ({
    page,
  }) => {
    await toTheFriend(page);
    await page.keyboard.press("KeyE");
    await page.keyboard.press("Space");
    await answers(page).filter({ hasText: STAY }).click();
    await page.keyboard.press("Space");
    await said(page, "ともだち", LAST);

    // The space bar goes down on the last line and stays down.
    await page.keyboard.down("Space");
    await expect(balloon(page)).toHaveCount(0);
    const held = await watch(page, 600);
    expect(Math.min(...held.map((frame) => frame.y))).toBe(FRIEND.y);

    // Let go and pressed again, it jumps.
    await page.keyboard.up("Space");
    const watching = watch(page, 600);
    await page.keyboard.press("Space", { delay: 100 });
    expect(Math.min(...(await watching).map((frame) => frame.y))).toBeLessThan(FRIEND.y - 0.5);
  });

  test("says what the stage is with its friend, and how to talk to them", async ({ page }) => {
    await expect(stage(page).locator("[data-view]")).toHaveAccessibleName(/、ともだち 1 にん$/);
    await expect(stage(page).locator("[data-how-to-talk]")).toContainText("E キーか「はなす」");
    // What is said is read out as it comes: the balloon is put into a place that is there from the start.
    await expect(stage(page).locator('[aria-live="polite"]')).toHaveCount(1);
    await toTheFriend(page);
    await page.keyboard.press("KeyE");
    await expect(stage(page).locator('[aria-live="polite"] [data-line]')).toHaveText(HELLO);
    // The editor has no friend to open yet, and the page says so beside the button that opens it.
    await expect(page.locator("[data-no-friend]")).toHaveText(
      "ともだちは、まだエディタで開けない。開いたステージには、いない。",
    );
  });
});

test.describe("what a friend says, as the server has it", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  test("shows a line and an answer as the characters they are, whatever they are made of", async ({
    page,
  }) => {
    const tags = '<img src="x" onerror="document.title=1"><b>ふとい</b> &amp; <script>1</script>';
    const style = 'x" style="color:red" onclick="alert(1)';
    await withScript(page, [
      {
        kind: "ask",
        who: "friend",
        text: tags,
        answers: [
          { text: style, after: [] },
          { text: tags, after: [] },
        ],
      },
    ]);
    await page.goto("/#/stage");
    await expect(stage(page).locator("[data-friend] svg rect").first()).toBeAttached();
    await toTheFriend(page);
    await page.keyboard.press("KeyE");

    // Character for character, and nothing in the balloon that the script did not put there as text.
    await said(page, "ともだち", tags);
    await expect(answers(page)).toHaveText([style, tags]);
    await expect(balloon(page).locator("img, b, script, [onclick], [onerror]")).toHaveCount(0);
    await expect(answers(page).first()).not.toHaveCSS("color", "rgb(255, 0, 0)");
    expect(await page.title()).not.toBe("1");
  });

  test("has nobody to talk to on a stage without a friend: no button, no mark, and no use for the key", async ({
    page,
  }) => {
    await withScript(page, null);
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg rect").first()).toBeAttached();

    await expect(stage(page).locator("[data-friend]")).toHaveCount(0);
    await expect(talkButton(page)).toHaveCount(0);
    await expect(stage(page).locator("[data-how-to-talk]")).toHaveCount(0);
    await expect(page.locator("[data-no-friend]")).toHaveCount(0);
    await expect(stage(page).locator("[data-view]")).toHaveAccessibleName(/てき 2 ひき$/);

    // Where the friend would have been.
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(6);
    await page.keyboard.up("ArrowRight");
    await atRest(page);
    await page.keyboard.press("KeyE");
    await expect(balloon(page)).toHaveCount(0);
  });

  test("begins no talk with a friend who has nothing to say", async ({ page }) => {
    await withScript(page, []);
    await page.goto("/#/stage");
    await expect(stage(page).locator("[data-friend] svg rect").first()).toBeAttached();
    await toTheFriend(page);

    // They are there to be talked to, and the world goes on when they are.
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "false");
    await page.keyboard.press("KeyE");
    await talkButton(page).click();
    await expect(balloon(page)).toHaveCount(0);
    const frames = await watch(page, 300);
    expect(new Set(frames.map((frame) => frame.enemies[0]?.x)).size).toBeGreaterThan(1);
  });

  test("draws the friend as a plain box when their picture cannot be loaded, and talks all the same", async ({
    page,
  }) => {
    // The picture a new player wears is the friend's as well, so both are plain.
    await page.route("**/api/skins/player-default", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await page.goto("/#/stage");
    await expect(stage(page).locator("[data-friend]")).toBeAttached();
    await expect(stage(page).locator("[data-friend] svg")).toHaveCount(0);

    // As big as a body, in the middle of their square, on the ground.
    expect(await drawnAt(page, "[data-friend]")).toEqual({
      x: FRIEND.x,
      bottom: FRIEND.y,
      width: 0.6,
      height: 1.6,
    });

    await toTheFriend(page);
    await page.keyboard.press("KeyE");
    await said(page, "ともだち", HELLO);
  });
});

/**
 * Pictures of a talk, for someone to look at after the run (`keepPicture`),
 * and beside them how big the balloon came out, in numbers.
 *
 * Whether a balloon is easy to read is for a person to say. Whether it stays
 * inside the view from side to side is said here.
 */
test.describe("pictures of a talk", () => {
  test("near the friend, a line, a question, and the longest there can be in a wide window and a narrow one", async ({
    page,
    request,
  }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage");
    await expect(stage(page).locator("[data-friend] svg rect").first()).toBeAttached();

    await toTheFriend(page);
    await keepPicture(stage(page), "stage-talk-01-within-reach");
    await page.keyboard.press("KeyE");
    await said(page, "ともだち", HELLO);
    await keepPicture(stage(page), "stage-talk-02-a-line");
    await page.keyboard.press("Space");
    await said(page, "ともだち", QUESTION);
    await page.keyboard.press("ArrowRight");
    await pickedOut(page, STAY);
    await keepPicture(stage(page), "stage-talk-03-a-question");

    // As much as a script may say at once: a question of sixty characters, and three answers of sixty.
    const full = (from: string): string => from.repeat(60).slice(0, 60);
    await withScript(page, [
      {
        kind: "ask",
        who: "friend",
        text: full("ながいしつもん、"),
        answers: [
          { text: full("ひとつめのこたえ、"), after: [] },
          { text: full("ふたつめのこたえ、"), after: [] },
          { text: full("みっつめのこたえ、"), after: [] },
        ],
      },
    ]);
    await page.reload();
    await expect(stage(page).locator("[data-friend] svg rect").first()).toBeAttached();
    await toTheFriend(page);
    await page.keyboard.press("KeyE");
    await expect(answers(page)).toHaveCount(3);

    /** The balloon against the view, in pixels: how big each is, and how far the balloon is inside each edge. */
    const measured = () =>
      page.evaluate(() => {
        const view = document.querySelector("[data-view]")?.getBoundingClientRect();
        const said = document.querySelector("[data-balloon]")?.getBoundingClientRect();
        if (!view || !said) throw new Error("the balloon is not on the page");
        const whole = (px: number): number => Math.round(px);
        return {
          window: window.innerWidth,
          view: `${whole(view.width)} x ${whole(view.height)}`,
          balloon: `${whole(said.width)} x ${whole(said.height)}`,
          insideLeft: whole(said.left - view.left),
          insideRight: whole(view.right - said.right),
          insideBottom: whole(view.bottom - said.bottom),
        };
      });

    const wide = await measured();
    await keepPicture(stage(page), "stage-talk-04-the-longest");
    await page.setViewportSize({ width: 400, height: 800 });
    await expect.poll(async () => (await seen(page)).across).toBeLessThan(13);
    const narrow = await measured();
    await keepPicture(page, "stage-talk-05-the-longest-narrow", true);

    const pictures = join(test.info().project.outputDir, "pictures");
    await mkdir(pictures, { recursive: true });
    await writeFile(
      join(pictures, "stage-talk-sizes.json"),
      `${JSON.stringify({ wide, narrow }, null, 2)}\n`,
    );

    // In either window the balloon is inside the view at both sides, about as far at the one as at the other.
    for (const each of [wide, narrow]) {
      expect(each.insideLeft).toBeGreaterThan(0);
      expect(each.insideRight).toBeGreaterThanOrEqual(each.insideLeft);
      expect(each.insideRight).toBeLessThanOrEqual(each.insideLeft + 4);
    }
  });
});
