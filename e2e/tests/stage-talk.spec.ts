/**
 * Talking to the friend on a stage: what is said, a line at a time, and what
 * stands still while it is.
 *
 * Which line follows which is for the unit tests to say, which read every
 * way through a script. These walk up to the friend and talk, and wait for
 * what is said to be on the page.
 *
 * E begins a talk, and goes on with it as well. Where a test is about
 * something else, E is what gets it there.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  DEFAULT_LOOK,
  drawStrokes,
  failOnPageErrors,
  framesOf,
  keepPicture,
  turnIn,
  wear,
} from "./helpers.js";
import { atRest, figure, seen, stage, watch } from "./stage-helpers.js";

/** Makes this run's names unique, so a run against a server that is still up from the last one works. */
const RUN = Date.now().toString(36);

/** Where the friend of the sample stage stands: the middle of their square across, and the ground under them. */
const FRIEND = { x: 7.5, y: 10 };

/** How near the player's middle has to be to the friend's to talk to them, in tiles across. */
const REACH = 1.7;

/** The shirt a friend wears over the one in the picture. */
const FRIENDS_SHIRT = "#e07b39";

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

/** What stands over the friend's head while there is somebody near enough to talk to them. */
function mark(page: Page): Locator {
  return stage(page).locator("[data-callout]");
}

/** The button on screen that talks to whoever is near. */
function talkButton(page: Page): Locator {
  return stage(page).getByRole("button", { name: "はなす" });
}

/** The button under a line, which goes on from it. */
function onButton(page: Page): Locator {
  return balloon(page).getByRole("button", { name: "つぎへ" });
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

/** Presses E, which begins a talk and goes on with it, so many times. */
async function pressE(page: Page, times: number): Promise<void> {
  for (let n = 0; n < times; n++) await page.keyboard.press("KeyE");
}

/** Opens the sample stage, and waits for the player and the friend to be drawn in their pictures. */
async function openStage(page: Page): Promise<void> {
  await page.goto("/#/stage");
  await expect(figure(page).locator("svg rect").first()).toBeAttached();
  await expect(stage(page).locator("[data-friend] svg rect").first()).toBeAttached();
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
  if (Math.abs(there.x - FRIEND.x) >= REACH) {
    throw new Error(`the player stopped at ${there.x}, out of the friend's reach`);
  }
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

/** As much as a script may say at once: a question of sixty characters, and three answers of thirty. */
function longest(): unknown[] {
  const full = (from: string, length: number): string => from.repeat(length).slice(0, length);
  return [
    {
      kind: "ask",
      who: "friend",
      text: full("ながいしつもん、", 60),
      answers: [
        { text: full("ひとつめのこたえ、", 30), after: [] },
        { text: full("ふたつめのこたえ、", 30), after: [] },
        { text: full("みっつめのこたえ、", 30), after: [] },
      ],
    },
  ];
}

/** The balloon against the view, in pixels: how big each is, and how far the balloon is inside three of its edges. */
async function balloonIn(page: Page): Promise<{
  window: number;
  view: string;
  balloon: string;
  insideLeft: number;
  insideRight: number;
  insideBottom: number;
}> {
  return page.evaluate(() => {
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
}

/** Makes the window as narrow as a phone's, and waits for the stage to have measured it. */
async function narrow(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 800 });
  await expect.poll(async () => (await seen(page)).across).toBeLessThan(13);
}

test.describe("the friend on the stage", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await openStage(page);
  });

  test("is drawn standing on the ground, in other colours than the player", async ({ page }) => {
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
    expect(await shirt("[data-friend]")).toBe(FRIENDS_SHIRT);
    expect(await shirt("[data-player]")).not.toBe(FRIENDS_SHIRT);
  });

  test("is turned to the player, whichever side the player is on", async ({ page }) => {
    const turned = () =>
      stage(page)
        .locator("[data-friend] > div")
        .first()
        .evaluate((element) => getComputedStyle(element).transform);
    // The player is to their left, and they are turned over to face that way.
    expect(await turned()).toBe("matrix(-1, 0, 0, 1, 0, 0)");

    // Past them, they are as they were drawn.
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(8);
    await page.keyboard.up("ArrowRight");
    await atRest(page);
    expect(await turned()).toBe("none");
  });

  test("says nothing to a player who is far away: the button that talks is dim, and does nothing", async ({
    page,
  }) => {
    // A run starts five tiles from the friend.
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(mark(page)).toBeHidden();

    await page.keyboard.press("KeyE");
    // Forced: a button that says it is turned off is not one a test would press.
    await talkButton(page).click({ force: true });
    await expect(balloon(page)).toHaveCount(0);
  });

  test("shows that a player within reach can talk to them, until the two do", async ({ page }) => {
    await toTheFriend(page);
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "false");
    await expect(mark(page)).toBeVisible();

    await pressE(page, 1);
    await said(page, "ともだち", HELLO);
    await expect(talkButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(mark(page)).toBeHidden();
  });

  test("is said to be there: in what the stage is, in how it is played, and beside the way to the editor", async ({
    page,
  }) => {
    await expect(stage(page).locator("[data-view]")).toHaveAccessibleName(/、ともだち 1 にん$/);
    await expect(stage(page).locator("[data-how-to-talk]")).toContainText("E キーか「はなす」");
    // The editor has no friend to open yet.
    await expect(page.locator("[data-no-friend]")).toHaveText(
      "ともだちは、まだエディタで開けない。開いたステージには、いない。",
    );
  });
});

test.describe("talking to the friend", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await openStage(page);
    await toTheFriend(page);
  });

  test("shows who speaks and what they say, a line at a time, by the keys", async ({ page }) => {
    await page.keyboard.press("KeyE");
    await said(page, "ともだち", HELLO);
    await page.keyboard.press("Space");
    await said(page, "ともだち", QUESTION);
    // The first answer is picked out as the question comes up. There are two lines under it.
    await page.keyboard.press("KeyE");
    await said(page, "ともだち", AFTER_GO);
    await page.keyboard.press("KeyE");
    await said(page, "じぶん", THANKS);
    // Under the question there is one more, and after it the talk is over.
    await page.keyboard.press("Enter");
    await said(page, "ともだち", LAST);
    await page.keyboard.press("KeyE");
    await expect(balloon(page)).toHaveCount(0);
  });

  test("gives the answer that is picked out, and the arrow keys pick another", async ({ page }) => {
    await pressE(page, 2);
    await expect(answers(page)).toHaveText([GO, STAY]);
    await pickedOut(page, GO);
    await page.keyboard.press("ArrowRight");
    await pickedOut(page, STAY);
    await pressE(page, 1);
    await said(page, "ともだち", AFTER_STAY);
  });

  test("is done with the buttons on screen as well", async ({ page }) => {
    await talkButton(page).click();
    await said(page, "ともだち", HELLO);
    await onButton(page).click();
    await said(page, "ともだち", QUESTION);
    // Whichever answer is picked out, the one that is pressed is the answer.
    await pickedOut(page, GO);
    await answers(page).filter({ hasText: STAY }).click();
    await said(page, "ともだち", AFTER_STAY);
  });

  test("hears the keys while the button that talks has the focus", async ({ page }) => {
    await talkButton(page).click();
    await expect(talkButton(page)).toBeFocused();
    await page.keyboard.press("Space");
    await said(page, "ともだち", QUESTION);
  });

  test("goes on by one line for a key on the button under a line, which keeps the focus", async ({
    page,
  }) => {
    // Three lines are left. The space bar and Enter press the button that has
    // the focus: they go on once, and not once more for the stage.
    await pressE(page, 3);
    await said(page, "ともだち", AFTER_GO);
    await onButton(page).focus();
    await page.keyboard.press("Space");
    await said(page, "じぶん", THANKS);
    await expect(onButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await said(page, "ともだち", LAST);
  });

  test("leaves a key to the answer that has the focus, whichever is picked out", async ({
    page,
  }) => {
    await pressE(page, 2);
    await pickedOut(page, GO);
    await answers(page).filter({ hasText: STAY }).focus();
    await page.keyboard.press("Enter");
    await said(page, "ともだち", AFTER_STAY);

    // To the end of this talk, and to the question in another.
    await pressE(page, 4);
    await pickedOut(page, GO);
    await answers(page).filter({ hasText: STAY }).focus();
    await page.keyboard.press("Space");
    await said(page, "ともだち", AFTER_STAY);
  });

  test("leaves Enter to a link that has the focus: the link is followed", async ({ page }) => {
    await page
      .getByRole("region", { name: "ステージの一覧" })
      .getByRole("link", { name: "ステージエディタ" })
      .focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/stage-editor$/);
  });

  test("stops the world for as long as it goes on", async ({ page }) => {
    await pressE(page, 1);
    await said(page, "ともだち", HELLO);
    await page.keyboard.down("ArrowRight");
    const during = await watch(page, 500);
    await page.keyboard.up("ArrowRight");
    // One place for the player and one for each enemy, in every frame.
    const places = during.map(({ x, y, enemies }) => JSON.stringify({ x, y, enemies }));
    expect(new Set(places).size).toBe(1);

    // The first enemy walks its stretch all the time, out of sight to the right.
    await pressE(page, 5);
    await expect(balloon(page)).toHaveCount(0);
    const after = await watch(page, 300);
    expect(new Set(after.map(({ enemies }) => enemies[0]?.x)).size).toBeGreaterThan(1);
  });

  test("does not jump with the key that ends it, until that is let go and pressed again", async ({
    page,
  }) => {
    await pressE(page, 5);
    await said(page, "ともだち", LAST);

    // The space bar goes down on the last line, and stays down.
    await page.keyboard.down("Space");
    await expect(balloon(page)).toHaveCount(0);
    const held = await watch(page, 600);
    expect(Math.min(...held.map((frame) => frame.y))).toBe(FRIEND.y);

    await page.keyboard.up("Space");
    const watching = watch(page, 600);
    await page.keyboard.press("Space", { delay: 100 });
    expect(Math.min(...(await watching).map((frame) => frame.y))).toBeLessThan(FRIEND.y - 0.5);
  });

  test("is read out: the balloon goes into a place that is on the page before anybody speaks", async ({
    page,
  }) => {
    const readOut = stage(page).locator('[aria-live="polite"]');
    await expect(readOut).toHaveText("");
    await pressE(page, 1);
    await expect(readOut).toContainText(HELLO);
  });
});

test.describe("a stage as the server has it, and its friend", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  test("says nothing of a friend where there is none, and has no button to talk with", async ({
    page,
  }) => {
    await withScript(page, null);
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg rect").first()).toBeAttached();

    await expect(talkButton(page)).toHaveCount(0);
    await expect(stage(page).locator("[data-how-to-talk]")).toHaveCount(0);
    await expect(page.locator("[data-no-friend]")).toHaveCount(0);
  });

  test("shows what is said as the characters it is, whatever it is made of", async ({ page }) => {
    const tags = '<img src="x" onerror="document.title=1"><b>ふとい</b> &amp; <script>1</script>';
    const quotes = 'x" style="color:red" onclick="alert(1)';
    await withScript(page, [
      {
        kind: "ask",
        who: "friend",
        text: tags,
        answers: [
          { text: quotes, after: [] },
          { text: tags, after: [] },
        ],
      },
    ]);
    await openStage(page);
    await toTheFriend(page);
    await pressE(page, 1);

    // Read as markup, there would be fewer characters: none of the tags, and one for `&amp;`.
    await said(page, "ともだち", tags);
    await expect(answers(page)).toHaveText([quotes, tags]);
  });

  test("draws the friend as a plain box when their picture cannot be loaded", async ({ page }) => {
    // The picture a new player wears is the friend's as well, so both are plain.
    await page.route("**/api/skins/player-default", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await page.goto("/#/stage");
    await expect(stage(page).locator("[data-friend]")).toBeAttached();
    // As big as a body, in the middle of their square, on the ground.
    expect(await drawnAt(page, "[data-friend]")).toEqual({
      x: FRIEND.x,
      bottom: FRIEND.y,
      width: 0.6,
      height: 1.6,
    });
  });
});

test.describe("the room there is for a talk", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  test("keeps the balloon inside the view, however much is said at once, in a wide window and a narrow one", async ({
    page,
  }) => {
    await withScript(page, longest());
    await openStage(page);
    await toTheFriend(page);
    await pressE(page, 1);
    await expect(answers(page)).toHaveCount(3);

    // As far inside the view at the right as at the left, but for the line round the view.
    const wide = await balloonIn(page);
    expect(wide.insideRight - wide.insideLeft, JSON.stringify(wide)).toBe(2);
    await narrow(page, 400);
    const small = await balloonIn(page);
    expect(small.insideRight - small.insideLeft, JSON.stringify(small)).toBe(2);
    // Any taller, it would lie over the buttons under the view.
    expect(small.insideBottom, JSON.stringify(small)).toBeGreaterThanOrEqual(0);
  });

  test("breaks a line and an answer that have no space in them where the balloon ends", async ({
    page,
  }) => {
    const line = "W".repeat(60);
    const button = "W".repeat(30);
    await withScript(page, [
      {
        kind: "ask",
        who: "friend",
        text: line,
        answers: [
          { text: "はい", after: [] },
          { text: "いいえ", after: [] },
        ],
      },
      {
        kind: "ask",
        who: "friend",
        text: "つぎ？",
        answers: [
          { text: button, after: [] },
          { text: "いいえ", after: [] },
        ],
      },
    ]);
    await openStage(page);
    await narrow(page, 400);
    await toTheFriend(page);

    /** How far what is in the balloon sticks out of it on the right, in pixels. */
    const sticksOut = () =>
      balloon(page).evaluate((element) => element.scrollWidth - element.clientWidth);
    await pressE(page, 1);
    await said(page, "ともだち", line);
    expect(await sticksOut()).toBe(0);
    await pressE(page, 1);
    await expect(answers(page).first()).toHaveText(button);
    expect(await sticksOut()).toBe(0);
  });

  test("has the word on every button in one piece where the window is too narrow for all four side by side", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await openStage(page);
    /** How many lines the word on each of the stage's own buttons takes up. */
    const lines = await stage(page)
      .locator("[data-pad]")
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const words = document.createRange();
          words.selectNodeContents(button);
          return words.getClientRects().length;
        }),
      );
    expect(lines).toEqual([1, 1, 1, 1]);
  });
});

test.describe("a talk, in a look drawn in lines", () => {
  let lines = "";

  test.beforeAll(async ({ request }) => {
    lines = await drawStrokes(request, `かいわのせん-${RUN}`, [{ id: "line", hex: "#26323b" }]);
  });

  // The tests after these find the player by the rects of a dot skin.
  test.afterEach(async ({ request }) => {
    await wear(request, DEFAULT_LOOK);
  });

  test("has the player stand and breathe, whatever they were doing when it began", async ({
    page,
    request,
  }) => {
    failOnPageErrors(page);
    await wear(request, { skinId: lines, parts: {}, colours: [] });
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg path")).toHaveCount(1);

    // Talked to on the run, in the middle of a stride.
    await page.keyboard.down("ArrowRight");
    await expect
      .poll(async () => (await seen(page)).x, { intervals: [0] })
      .toBeGreaterThan(FRIEND.x - REACH + 0.2);
    await pressE(page, 1);
    await page.keyboard.up("ArrowRight");
    await said(page, "ともだち", HELLO);

    const part = (slot: string): string => `[data-player] g[data-part="${slot}"]`;
    const talking = await framesOf(page, [part("leg-l"), part("body")], 400);
    expect({
      legsHang: talking.every(([leg]) => turnIn(leg ?? null) === 0),
      breathes: new Set(talking.map(([, body]) => body)).size > 2,
    }).toEqual({ legsHang: true, breathes: true });
  });
});

/**
 * Pictures of a talk, for someone to look at after the run (`keepPicture`),
 * and beside them how big the longest balloon came out, in numbers.
 *
 * These say nothing about what a picture holds, so no line of them can be
 * broken, and none is counted among those that can.
 */
test.describe("pictures of a talk", () => {
  test("near the friend, a line, a question, and the longest there can be in a wide window and a narrow one", async ({
    page,
    request,
  }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await openStage(page);
    await toTheFriend(page);
    await keepPicture(stage(page), "stage-talk-01-within-reach");
    await pressE(page, 1);
    await said(page, "ともだち", HELLO);
    await keepPicture(stage(page), "stage-talk-02-a-line");
    await pressE(page, 1);
    await said(page, "ともだち", QUESTION);
    await page.keyboard.press("ArrowRight");
    await pickedOut(page, STAY);
    await keepPicture(stage(page), "stage-talk-03-a-question");

    await withScript(page, longest());
    await page.reload();
    await expect(stage(page).locator("[data-friend] svg rect").first()).toBeAttached();
    await toTheFriend(page);
    await pressE(page, 1);
    await expect(answers(page)).toHaveCount(3);
    const wide = await balloonIn(page);
    await keepPicture(stage(page), "stage-talk-04-the-longest");
    await narrow(page, 400);
    const small = await balloonIn(page);
    await keepPicture(page, "stage-talk-05-the-longest-narrow", true);

    const pictures = join(test.info().project.outputDir, "pictures");
    await mkdir(pictures, { recursive: true });
    await writeFile(
      join(pictures, "stage-talk-sizes.json"),
      `${JSON.stringify({ wide, narrow: small }, null, 2)}\n`,
    );
  });
});
