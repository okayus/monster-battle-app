/**
 * The stage: running and jumping, in the look that is worn, among stars,
 * spikes and enemies.
 *
 * The page says where the player is in no other way than by drawing them. So
 * the tests read places off the screen: where the figure is, against where
 * the stage is. A place is the middle of the player across and their soles,
 * in tiles, with x across and y down.
 *
 * How high a jump goes and how many steps a ledge forgives are for the unit
 * tests to say, which count steps. These wait for things to happen, and do
 * not count on how long that takes: the machine they run on is not always as
 * fast.
 */

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  DEFAULT_LOOK,
  changesIn,
  drawPerson,
  drawStrokes,
  failOnPageErrors,
  framesOf,
  keepPicture,
  swingsIn,
  turnIn,
  wear,
} from "./helpers.js";
import {
  HALF_BODY,
  atRest,
  figure,
  getTheKey,
  picture,
  playUntil,
  seen,
  stage,
  watch,
} from "./stage-helpers.js";

const RUN = Date.now().toString(36);

/**
 * The sample stage as it should be drawn, one letter a square: `#` is ground,
 * `B` a block, `*` a star, `^` a spike, `D` a door that is shut and `.`
 * nothing. `S` is the square a run starts in, `G` the one with the flag and
 * `E` one an enemy starts in, and none of the three is drawn as a square.
 */
const SAMPLE = [
  //         1         2         3         4         5         6
  // 0123456789012345678901234567890123456789012345678901234567890123
  "................................................................", //  0
  "................................................................", //  1
  "................................................................", //  2
  "........................................................**.B....", //  3
  "...........................................................B....", //  4
  "...........................................................D....", //  5
  "...........................................................D.G..", //  6
  "..................**................................############", //  7
  "..................................**...............#############", //  8
  "..S.**........**..^^....BB..E...######....E.......##############", //  9
  "##########..##########################...#######################", // 10
  "##########..##########################...#######################", // 11
];

/** Where a run starts: the middle of the square `S`, with the soles on the ground under it. */
const START = { x: 2.5, y: 10 };

/** How many hearts a run starts with, and how many stars the sample has. */
const HEARTS = 3;
const STARS = 10;

/** Where the spikes begin to hurt: a little inside the left edge of the first of them. */
const SPIKES = 18.12;

/**
 * The first enemy walks between the blocks and the step up. Its body is 0.8
 * tiles wide, so its middle goes from 0.4 past the one to 0.4 short of the
 * other.
 */
const PEN = { from: 26.4, to: 31.6 };

/** Where the player's middle is when the blocks stop them: half a body short of the blocks' left side. */
const AT_THE_BLOCKS = 23.7;

/** How many tiles the view shows across, in a window with room for it. */
const VIEW = 16;

type Pad = "左へ" | "右へ" | "ジャンプ";

/**
 * The middle of a button on screen, once all three are inside the window.
 *
 * The page scrolls to them as it opens, and may have been scrolled since. A
 * mouse or a finger sent to a place outside the window presses nothing, and
 * nothing says so.
 */
async function middleOf(page: Page, name: Pad): Promise<{ x: number; y: number }> {
  const pads = stage(page).getByRole("group", { name: "そうさ" });
  // To the middle, as `drawLines` does. Brought no further than the edge of
  // the window, they end on its bottom edge, give or take a part of a pixel.
  await pads.evaluate((element) => element.scrollIntoView({ block: "center", inline: "center" }));
  const box = await pads.getByRole("button", { name }).boundingBox();
  const view = page.viewportSize();
  if (box === null || view === null) throw new Error(`the button ${name} is not on screen`);
  if (
    box.x < 0 ||
    box.y < 0 ||
    box.x + box.width > view.width ||
    box.y + box.height > view.height
  ) {
    throw new Error(
      `the button ${name} is not wholly inside the window: it is at (${box.x}, ${box.y}), ` +
        `${box.width} by ${box.height}, in a window ${view.width} by ${view.height}`,
    );
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Runs and jumps as far as the blocks the first enemy turns at, and stops
 * against them with right still held. The enemy does not come that far, and
 * the player is at the same place every time: `AT_THE_BLOCKS`.
 */
async function toTheBlocks(page: Page): Promise<void> {
  // Over the spikes and on the way down. From there to the blocks it is flat.
  await playUntil(page, (now) => now.x > 21);
  const there = await atRest(page);
  // What the tests that start here take for granted: nothing on the way hurt them.
  expect({ x: Math.round(there.x * 10) / 10, hearts: there.hearts }).toEqual({
    x: AT_THE_BLOCKS,
    hearts: HEARTS,
  });
}

/** Waits until the first enemy is walking one way and its middle is between two places. */
async function firstEnemyWalking(
  page: Page,
  way: "left" | "right",
  from: number,
  to: number,
): Promise<void> {
  let before = await seen(page);
  await expect
    .poll(
      async () => {
        const now = await seen(page);
        const was = before.enemies.find((enemy) => enemy.id === 0)?.x ?? Number.NaN;
        const is = now.enemies.find((enemy) => enemy.id === 0)?.x ?? Number.NaN;
        before = now;
        return (way === "left" ? is < was : is > was) && is > from && is < to;
      },
      // It walks its stretch there and back in six seconds.
      { intervals: [0], timeout: 15_000 },
    )
    .toBe(true);
}

/** The squares in one row of the stage that are drawn now, from one column up to another. */
async function drawnIn(page: Page, row: number, from: number, to: number): Promise<string> {
  return (await picture(page))[row]?.slice(from, to) ?? "";
}

test.describe("the stage", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg rect").first()).toBeAttached();
  });

  test("opens from the links to the screens, with the squares of the stage drawn", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "画面" })
      .getByRole("link", { name: "ステージ", exact: true })
      .click();

    // Every square that is not empty is drawn where the picture has it, and no other.
    await expect.poll(() => picture(page)).toEqual(SAMPLE.map((row) => row.replace(/[SGE]/g, ".")));
    // Nothing has been cleared, so there is nothing to start over.
    await expect(stage(page).getByRole("button", { name: "もういちど" })).toHaveCount(0);

    // The link that was clicked still has the focus, and the keys are the
    // stage's all the same: on a link, the space bar would scroll the page.
    const watching = watch(page, 400);
    await page.keyboard.press("Space", { delay: 100 });
    const heights = (await watching).map((frame) => frame.y);
    expect(Math.min(...heights)).toBeLessThan(START.y - 0.5);
  });

  test("runs while a key is held, stops when it is let go, and is stopped by the edge of the stage", async ({
    page,
  }) => {
    await page.keyboard.down("KeyD");
    await expect.poll(async () => (await seen(page)).x).toBeGreaterThan(4);
    await page.keyboard.up("KeyD");
    // A key that stayed down would run them into the pit.
    await atRest(page);

    // The other way, with the key beside it: back past the start, and still
    // against the edge of the stage with the key down.
    await page.keyboard.down("KeyA");
    await expect.poll(async () => (await seen(page)).x).toBeLessThan(1);
    const against = await atRest(page);
    await page.keyboard.up("KeyA");
    // The side of the body is at the edge. Its middle is half a body in.
    expect(against.x).toBeCloseTo(HALF_BODY, 1);
  });

  test("jumps higher the longer the key is held", async ({ page }) => {
    const rise = async (key: string, heldMs: number): Promise<number> => {
      const watching = watch(page, 1200);
      await page.keyboard.press(key, { delay: heldMs });
      const frames = await watching;
      return START.y - Math.min(...frames.map((frame) => frame.y));
    };

    const tapped = await rise("KeyW", 60);
    const held = await rise("Space", 600);
    expect(tapped).toBeGreaterThan(0.3);
    expect(held - tapped).toBeGreaterThan(0.5);
  });

  test("falls into a pit, is put back on the ground before it, and runs again once the key goes down again", async ({
    page,
  }) => {
    await page.keyboard.down("ArrowRight");
    // Below the ground the player is in the pit.
    await expect.poll(async () => (await seen(page)).y, { intervals: [0] }).toBeGreaterThan(10);

    // The middle of the last square with ground under it: not the lip they
    // fell from, and not the start. The key is down all the while, and does
    // not take them over the edge again.
    await expect.poll(async () => (await seen(page)).hearts).toBe(HEARTS - 1);
    const { x, y, hearts } = await atRest(page);
    expect({ x, y, hearts }).toEqual({ x: 9.5, y: 10, hearts: HEARTS - 1 });

    await page.keyboard.up("ArrowRight");
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(10);
    await page.keyboard.up("ArrowRight");
  });

  test("is played with the buttons on screen, each held for as long as the mouse is down on it", async ({
    page,
  }) => {
    const right = await middleOf(page, "右へ");
    const left = await middleOf(page, "左へ");

    await page.mouse.move(right.x, right.y);
    await page.mouse.down();
    await expect.poll(async () => (await seen(page)).x).toBeGreaterThan(4);
    await page.mouse.up();
    const stopped = await atRest(page);

    await page.mouse.move(left.x, left.y);
    await page.mouse.down();
    await expect.poll(async () => (await seen(page)).x).toBeLessThan(stopped.x - 0.5);
    // A mouse that leaves a button with its own button down has let go of it:
    // the player stops short of the edge of the stage.
    await page.mouse.move(left.x, left.y - 200);
    const letGo = await atRest(page);
    expect(letGo.x).toBeGreaterThan(HALF_BODY + 0.5);
    await page.mouse.up();
  });

  test("follows the player with the view, and stops at the left end of the stage", async ({
    page,
  }) => {
    // How far into the view the player is kept: four tenths of the way across.
    const lead = Math.round(VIEW * 0.4 * 32) / 32;

    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).camera).toBeGreaterThan(2);
    await page.keyboard.up("ArrowRight");

    // In every frame, with the player speeding up and slowing down, so that
    // they are at every part of a dot: the figure does not tremble against
    // the view. At a steady run they move a whole number of dots a frame.
    const watching = watch(page, 900);
    for (const key of ["ArrowLeft", "ArrowRight", "ArrowLeft"]) {
      await page.keyboard.press(key, { delay: 150 });
    }
    const leads = (await watching)
      .filter((frame) => frame.camera > 0)
      .map((frame) => frame.x - frame.camera);
    expect([...new Set(leads)]).toEqual([lead]);

    // Back at the left end the view stays, and the player walks on in it.
    await page.keyboard.down("ArrowLeft");
    await expect.poll(async () => (await seen(page)).x).toBeLessThan(2);
    await page.keyboard.up("ArrowLeft");
    expect((await seen(page)).camera).toBe(0);
  });

  test("shows as much of the stage as the window has room for, and keeps the player as far into it", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 400, height: 800 });
    await expect.poll(async () => (await seen(page)).across).toBeLessThan(13);
    const { across } = await seen(page);

    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).camera).toBeGreaterThan(1);
    await page.keyboard.up("ArrowRight");
    const narrow = await atRest(page);
    // Four tenths of the way across what there is to see, and not of 16 tiles:
    // that far in, the player would be over half way, with less ahead than behind.
    expect((narrow.x - narrow.camera) / across).toBeCloseTo(0.4, 1);

    // A window made wide again shows 16 tiles again, and the player is kept
    // four tenths of the way across those.
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(async () => (await seen(page)).across).toBe(VIEW);
    const wide = await seen(page);
    expect(wide.camera).toBe(Math.max(0, wide.x - Math.round(VIEW * 0.4 * 32) / 32));
  });

  test("lets go of every key when the window loses the keyboard", async ({ page }) => {
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x).toBeGreaterThan(3.5);
    // The key is still down. A headless browser never loses the keyboard, so
    // the event is sent by hand: what this shows is that the stage hears it.
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await atRest(page);
    await page.keyboard.up("ArrowRight");
  });

  test("does not scroll the page with the space bar, and leaves the keys it has no use for to the page", async ({
    page,
  }) => {
    // Short enough that the page is taller than the window.
    await page.setViewportSize({ width: 900, height: 360 });
    const scrolled = () => page.evaluate(() => window.scrollY);
    // The page has scrolled to the stage as it opened.
    const opened = await scrolled();

    await page.keyboard.press("Space", { delay: 100 });
    // Scrolling by key is animated, so a scroll that is coming has started
    // well within this, and not at once (see map.spec.ts).
    await page.waitForTimeout(500);
    expect(await scrolled()).toBe(opened);

    // The map walks with this key, and here it scrolls. It also shows that
    // the page can scroll.
    await page.keyboard.press("ArrowDown");
    await expect.poll(scrolled).toBeGreaterThan(opened);
  });

  test("is played as a plain box when the look cannot be loaded", async ({ page }) => {
    await page.route("**/api/appearance", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    const answered = page.waitForResponse("**/api/appearance");
    await page.reload();
    await answered;
    await expect(figure(page)).toBeAttached();

    // The box is as big as the body, which is smaller than a picture, and
    // stands where the body does.
    const edges = await page.evaluate(() => {
      const world = document.querySelector("[data-world]");
      const player = document.querySelector("[data-player]");
      const tile = document.querySelector("[data-tile]");
      if (!world || !player || !tile) return null;
      const [origin, box] = [world.getBoundingClientRect(), player.getBoundingClientRect()];
      const side = tile.getBoundingClientRect().width;
      const tiles = (px: number): number => Math.round((px / side) * 10) / 10;
      return {
        left: tiles(box.left - origin.left),
        right: tiles(box.right - origin.left),
        top: tiles(box.top - origin.top),
        bottom: tiles(box.bottom - origin.top),
      };
    });
    // Half a body to each side of 2.5, and 1.6 tiles up from the ground at 10.
    expect(edges).toEqual({ left: 2.2, right: 2.8, top: 8.4, bottom: 10 });
  });

  test("is cleared at the flag, with the view at the right end of the stage, and starts over from the button", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    // The door before the flag is shut to whoever comes without the key.
    await getTheKey(page);
    const there = await playUntil(page, (now) => now.status === "クリア！");
    await page.keyboard.up("ArrowRight");
    // Nothing moves once the stage is cleared, and getting here again for a
    // picture would be a second run to the goal.
    await keepPicture(page, "stage-06-cleared", true);

    // The run ended as the side of the body reached the square the flag is drawn in.
    const flag = await stage(page)
      .locator("[data-goal]")
      .evaluate((goal) => {
        const world = document.querySelector("[data-world]");
        const box = goal.getBoundingClientRect();
        return (box.left - (world?.getBoundingClientRect().left ?? Number.NaN)) / box.width;
      });
    expect(Math.abs(there.x + HALF_BODY - flag)).toBeLessThan(0.2);
    // The view has stopped with the right end of the stage at its right edge.
    expect(there.camera).toBe(there.width - VIEW);

    // On a button that has the focus, the space bar presses it. It is the
    // jump key too, and the stage leaves this press to the button.
    await stage(page).getByRole("button", { name: "もういちど" }).focus();
    await page.keyboard.press("Space");
    await expect.poll(() => seen(page)).toMatchObject({ ...START, status: "" });
  });

  test("starts with every heart and no star, and takes the stars it goes through", async ({
    page,
  }) => {
    await expect(stage(page).getByRole("img", { name: `ハート ${HEARTS}` })).toHaveText("♥♥♥");
    await expect(stage(page).getByRole("img", { name: `ほし 0／${STARS}` })).toHaveText(
      `★ 0/${STARS}`,
    );

    // The two stars in the way to the first pit.
    await page.keyboard.down("ArrowRight");
    // Looked at in every frame: the pit is four tiles further on.
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(6.5);
    await page.keyboard.up("ArrowRight");
    expect((await atRest(page)).stars).toBe(2);
    // What was taken is no longer drawn, and nothing else has gone.
    expect(await drawnIn(page, 9, 0, 16)).toBe("..............**");
  });

  test("loses a heart to the spikes, is thrown back from them, and blinks", async ({ page }) => {
    // Over the first pit, and to a stop short of the spikes.
    await playUntil(page, (now) => now.x > 15);
    await page.keyboard.up("ArrowRight");
    expect((await atRest(page)).hearts).toBe(HEARTS);
    await keepPicture(stage(page).locator("[data-view]"), "stage-11-stars-and-spikes");

    // Into them at a run, with no jump.
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).hearts, { intervals: [0] }).toBe(HEARTS - 1);
    await page.keyboard.up("ArrowRight");

    const frames = await watch(page, 500);
    // Back the way they came, further than a body is wide.
    expect(Math.min(...frames.map((frame) => frame.x))).toBeLessThan(SPIKES - HALF_BODY - 0.6);
    // Faint and plain by turns, for as long as nothing can hurt them.
    expect(new Set(frames.map((frame) => frame.faint)).size).toBe(2);
  });

  test("walks an enemy up to what is in its way and back, turned the way it is walking", async ({
    page,
  }) => {
    // Nobody is near it. In every frame until it has turned round once:
    // where it is, and which way its picture is turned.
    const walk = await page.evaluate(
      () =>
        new Promise<{ x: number; turnedOver: boolean }[]>((resolve, reject) => {
          const frames: { x: number; turnedOver: boolean }[] = [];
          const start = performance.now();
          const look = (now: number): void => {
            const world = document.querySelector("[data-world]");
            const enemy = document.querySelector('[data-enemy="0"]');
            const inner = enemy?.firstElementChild;
            const tile = document.querySelector("[data-tile]");
            if (!world || !enemy || !inner || !tile) {
              // Its picture may still be on its way.
              if (now - start > 8000) reject(new Error("the first enemy is not on the page"));
              else requestAnimationFrame(look);
              return;
            }
            const side = tile.getBoundingClientRect().width;
            const box = enemy.getBoundingClientRect();
            const x =
              Math.round(
                ((box.left + box.width / 2 - world.getBoundingClientRect().left) / side) * 32,
              ) / 32;
            // Turned over, the picture's own x runs to the left: the first number is -1.
            frames.push({
              x,
              turnedOver: getComputedStyle(inner).transform.startsWith("matrix(-1"),
            });
            const [first, last] = [frames[0], frames.at(-1)];
            const xs = frames.map((frame) => frame.x);
            const [lowest, highest] = [Math.min(...xs), Math.max(...xs)];
            // Half a tile from one end of what it has walked and half a tile back from the other: it has turned.
            const turned =
              first !== undefined &&
              last !== undefined &&
              ((first.x - lowest > 0.5 && last.x - lowest > 0.5) ||
                (highest - first.x > 0.5 && highest - last.x > 0.5));
            if (turned || now - start > 8000) resolve(frames);
            else requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }),
    );
    const [first, last] = [walk[0], walk.at(-1)];
    if (first === undefined || last === undefined) throw new Error("the page drew no frame");
    const xs = walk.map((frame) => frame.x);

    // It set off to the left, so the first end it comes to is the blocks. A
    // page that was slow to open may see it turn at the step up instead.
    const wentLeft = first.x > last.x || Math.min(...xs) < first.x - 0.5;
    const turnedAt = wentLeft ? Math.min(...xs) : Math.max(...xs);
    expect(turnedAt).toBeCloseTo(wentLeft ? PEN.from : PEN.to, 1);
    // Its picture faces right as it is drawn, and is turned over while it walks left.
    expect({ before: first.turnedOver, after: last.turnedOver }).toEqual({
      before: wentLeft,
      after: !wentLeft,
    });
  });

  test("draws an enemy in the picture of a monster, standing on the ground, and as a plain box when that cannot be loaded", async ({
    page,
  }) => {
    /** The edges of the first enemy, or of what is drawn in it, in tiles from the corner of the stage. */
    const edgesOf = (selector: string) =>
      page.evaluate((selector) => {
        const world = document.querySelector("[data-world]");
        const tile = document.querySelector("[data-tile]");
        const parts = Array.from(document.querySelectorAll(selector));
        if (!world || !tile || parts.length === 0) return null;
        const origin = world.getBoundingClientRect();
        const side = tile.getBoundingClientRect().width;
        const boxes = parts.map((part) => part.getBoundingClientRect());
        const tiles = (px: number): number => Math.round((px / side) * 10) / 10;
        const left = Math.min(...boxes.map((box) => box.left));
        const right = Math.max(...boxes.map((box) => box.right));
        const top = Math.min(...boxes.map((box) => box.top));
        const bottom = Math.max(...boxes.map((box) => box.bottom));
        return {
          width: tiles(right - left),
          height: tiles(bottom - top),
          bottom: tiles(bottom - origin.top),
        };
      }, selector);

    await expect(stage(page).locator('[data-enemy="0"] svg rect').first()).toBeAttached();
    // The dots of the monster, and not the square they are drawn in: the
    // lowest of them is on the ground, though the picture has two rows under it.
    expect(await edgesOf('[data-enemy="0"] svg rect')).toMatchObject({ bottom: 10 });

    await page.route("**/api/skins/species-moss", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    const answered = page.waitForResponse("**/api/skins/species-moss");
    await page.reload();
    await answered;
    await expect(stage(page).locator("[data-enemy]")).toHaveCount(2);
    // As big as an enemy's body, on the ground.
    expect(await edgesOf('[data-enemy="0"]')).toEqual({ width: 0.8, height: 0.8, bottom: 10 });
  });

  test("comes down on an enemy: the enemy is gone, no heart is lost, and the player goes up again", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await toTheBlocks(page);
    await keepPicture(stage(page).locator("[data-view]"), "stage-12-an-enemy");

    // A whole jump from against the blocks comes down 3.9 tiles on, two
    // thirds of a second later. The enemy is under it then if it is coming
    // this way and is between 27.6 and 29.2 as the button goes down.
    await firstEnemyWalking(page, "left", 28.4, 28.95);
    await page.keyboard.down("Space");
    const frames = await watch(page, 1300);
    await page.keyboard.up("Space");
    await page.keyboard.up("ArrowRight");

    const gone = frames.findIndex((frame) => frame.enemies.every((enemy) => enemy.id !== 0));
    expect(gone).toBeGreaterThan(-1);
    expect(frames.at(-1)?.hearts).toBe(HEARTS);
    // With the button still down, they leave it as high again as a small jump.
    const from = frames[gone]?.y ?? Number.NaN;
    expect(from - Math.min(...frames.slice(gone).map((frame) => frame.y))).toBeGreaterThan(1);
  });

  test("loses a heart to an enemy it runs into, is thrown back from it, and leaves it walking", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await toTheBlocks(page);

    // The same jump, with the enemy walking away beyond where it comes down:
    // the player lands behind it and runs into its back.
    await firstEnemyWalking(page, "right", 27.5, 30.8);
    await page.keyboard.down("Space");
    // How far right they were seen with every heart: the enemy was further on.
    let reached = 0;
    await expect
      .poll(
        async () => {
          const now = await seen(page);
          if (now.hearts === HEARTS) reached = Math.max(reached, now.x);
          return now.hearts;
        },
        { intervals: [0] },
      )
      .toBe(HEARTS - 1);
    await page.keyboard.up("Space");
    await page.keyboard.up("ArrowRight");

    const frames = await watch(page, 400);
    await keepPicture(stage(page).locator("[data-view]"), "stage-13-hurt");
    // Away from the enemy, back past where they had got to.
    expect(Math.min(...frames.map((frame) => frame.x))).toBeLessThan(reached - 0.5);
    expect(frames.at(-1)?.enemies.map((enemy) => enemy.id)).toContain(0);
  });

  test("is lost when the last heart goes, and starts over with every heart and every star back", async ({
    page,
  }) => {
    // Right, and no jump: through the two stars and into the first pit, three times.
    for (let left = HEARTS - 1; left >= 0; left--) {
      await page.keyboard.down("ArrowRight");
      await expect.poll(async () => (await seen(page)).hearts, { intervals: [0] }).toBe(left);
      await page.keyboard.up("ArrowRight");
    }
    await expect.poll(async () => (await seen(page)).status).toBe("やられた…");
    await keepPicture(page, "stage-14-lost", true);
    await expect(stage(page).getByRole("img", { name: "ハート 0" })).toHaveText("♡♡♡");

    await stage(page).getByRole("button", { name: "もういちど" }).click();
    await expect.poll(() => seen(page)).toMatchObject({ ...START, status: "", hearts: HEARTS });
    // The two stars that were taken on the way to the pit are there again.
    expect(await drawnIn(page, 9, 0, 16)).toBe("....**........**");
  });
});

for (const { like, width, height, side } of [
  { like: "a tablet's", width: 1180, height: 700, side: 32 },
  // Too low for all twelve rows as they are drawn elsewhere, and the buttons under them.
  // There is room for tiles of 22.75 pixels, and they are drawn as large as whole ones go.
  { like: "a phone's", width: 667, height: 375, side: 20 },
]) {
  test.describe(`the stage, in a window as low as ${like} on its side`, () => {
    test.use({ viewport: { width, height } });

    test("is opened with the view and the buttons under it in the window, from the top of a page and from the bottom", async ({
      page,
      request,
    }) => {
      failOnPageErrors(page);
      await wear(request, DEFAULT_LOOK);
      /** How much of the two is past an edge of the window. */
      const outside = async (): Promise<number> => {
        const view = await stage(page).locator("[data-view]").boundingBox();
        const pads = await stage(page).getByRole("group", { name: "そうさ" }).boundingBox();
        if (view === null || pads === null) return Number.NaN;
        return Math.max(0, -view.y) + Math.max(0, pads.y + pads.height - height);
      };

      await page.goto("/#/stage");
      await expect.poll(outside).toBe(0);
      // Every tile is as large, and the words over them are as large as anywhere.
      const tile = await stage(page).locator("[data-tile]").first().boundingBox();
      expect({ width: tile?.width, height: tile?.height }).toEqual({ width: side, height: side });
      await expect(stage(page).locator("[data-stars]")).toHaveCSS("font-size", "16px");

      // The list of the stages is under the stage. The one it leads to is opened from down there.
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await expect.poll(outside).toBeGreaterThan(0);
      await page.evaluate(() => {
        window.location.hash = "#/monsters";
      });
      await expect(page.getByRole("region", { name: "なかま" })).toBeVisible();
      await page.evaluate(() => {
        window.location.hash = "#/stage";
      });
      await expect.poll(outside).toBe(0);
    });
  });
}

test.describe("the stage, with fingers", () => {
  test.use({ hasTouch: true });

  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg rect").first()).toBeAttached();
  });

  test("holds a button for as long as a finger is on it, and two buttons with two fingers", async ({
    page,
  }) => {
    const right = { ...(await middleOf(page, "右へ")), id: 1 };
    const left = { ...(await middleOf(page, "左へ")), id: 1 };
    const jump = { ...(await middleOf(page, "ジャンプ")), id: 2 };

    // Playwright has one finger, which taps. Fingers that stay down are sent
    // over the protocol it drives the browser by, as the pen is in `drawWithPen`.
    const browser = await page.context().newCDPSession(page);
    try {
      await browser.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [right] });
      await expect.poll(async () => (await seen(page)).x).toBeGreaterThan(4);
      await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await atRest(page);

      // Two fingers come down together, to the left, where there is no pit.
      const watching = watch(page, 400);
      await browser.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [left, jump],
      });
      const frames = await watching;
      await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      const [first, last] = [frames[0], frames.at(-1)];
      expect({
        jumped: Math.min(...frames.map((frame) => frame.y)) < START.y - 1,
        ran: (last?.x ?? Number.NaN) < (first?.x ?? Number.NaN) - 0.2,
      }).toEqual({ jumped: true, ran: true });
    } finally {
      await browser.detach();
    }
  });

  test("goes over to the other button with a finger that slides onto it, and holds that one when the finger wanders off", async ({
    page,
  }) => {
    const right = { ...(await middleOf(page, "右へ")), id: 1 };
    const left = { ...(await middleOf(page, "左へ")), id: 1 };
    const browser = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", at?: typeof right) =>
      browser.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: at === undefined ? [] : [at],
      });
    try {
      await send("touchStart", right);
      await expect.poll(async () => (await seen(page)).x).toBeGreaterThan(4);
      await send("touchMove", left);
      const { x } = await seen(page);
      await expect.poll(async () => (await seen(page)).x).toBeLessThan(x - 0.5);

      // Above the buttons, where there is none: they run on as far as the edge of the stage.
      await send("touchMove", { ...left, y: left.y - 100 });
      const against = await atRest(page);
      expect(against.x).toBeCloseTo(HALF_BODY, 1);

      // Up, and the button is let go: nothing is held when another goes down.
      await send("touchEnd");
      await send("touchStart", right);
      await expect.poll(async () => (await seen(page)).x).toBeGreaterThan(2);
      await send("touchEnd");
      await atRest(page);
    } finally {
      await browser.detach();
    }
  });
});

test.describe("the stage, in a look drawn in lines", () => {
  let lines = "";
  const leg = '[data-player] g[data-part="leg-l"]';
  const arm = '[data-player] g[data-part="arm-l"]';
  const body = '[data-player] g[data-part="body"]';

  test.beforeAll(async ({ request }) => {
    // One line on the body, all of it to the right of the middle of the picture.
    const toTheRight = { kind: "line", colour: 1, width: 32, points: [640, 500, 840, 500] };
    lines = await drawStrokes(
      request,
      `ステージのせん-${RUN}`,
      [{ id: "line", hex: "#26323b" }],
      "humanoid",
      [toTheRight],
    );
  });

  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, { skinId: lines, parts: {}, colours: [{ id: "line", hex: "#cc3344" }] });
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg path")).toHaveCount(1);
  });

  // The tests after these find the player by the rects of a dot skin.
  test.afterEach(async ({ request }) => {
    await wear(request, DEFAULT_LOOK);
  });

  test("is drawn in the colours it is worn in, standing on the line its rig stands on", async ({
    page,
  }) => {
    await expect(figure(page).locator("svg path")).toHaveCSS("stroke", "rgb(204, 51, 68)");

    // A person is drawn with their soles at 952 of 1024, and the picture is two
    // tiles tall: its bottom edge hangs that much below the ground they stand on.
    expect((await seen(page)).y).toBeCloseTo(START.y + 2 * (1 - 952 / 1024), 1);
  });

  test("breathes while it stands, swings its legs while it runs, and holds its arms up in the air", async ({
    page,
  }) => {
    // Standing: the body moves, and the legs hang as they were drawn.
    const standing = await framesOf(page, [leg, body], 400);
    expect(standing.every(([at]) => turnIn(at ?? null) === 0)).toBe(true);
    expect(new Set(standing.map(([, at]) => at)).size).toBeGreaterThan(2);

    // Running: a leg swings one way and then the other, as the ground goes by.
    await page.keyboard.down("ArrowRight");
    const running = (await framesOf(page, [leg], 700)).map(([at]) => turnIn(at ?? null));
    expect(swingsIn(running)).toMatch(/\+-|-\+/);

    // In the air: the arm is held up, further round than a stride ever takes
    // it. A stride turns it by 18 degrees.
    const watching = framesOf(page, [arm], 500);
    await page.keyboard.down("Space");
    const jumping = (await watching).map(([at]) => Math.abs(turnIn(at ?? null)));
    await page.keyboard.up("Space");
    await page.keyboard.up("ArrowRight");
    expect(Math.max(...jumping)).toBeGreaterThan(100);
  });

  test("changes nothing from frame to frame but where things are and how the parts are turned", async ({
    page,
  }) => {
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).camera).toBeGreaterThan(0);
    // Running, with the view following. Nothing is put in or taken out, and
    // no square and no line is drawn again.
    const changes = await changesIn(stage(page).locator("[data-view]"), 400);
    await page.keyboard.up("ArrowRight");
    expect(changes).toEqual(["attributes:DIV:style", "attributes:g:transform"]);
  });

  test("is turned over when it faces left: what was drawn on the right is on the left", async ({
    page,
  }) => {
    /** How far the middle of the line is to the right of the middle of the figure, in pixels. */
    const lineFromMiddle = async (): Promise<number> => {
      const [whole, line] = await Promise.all([
        figure(page).boundingBox(),
        figure(page).locator("svg path").boundingBox(),
      ]);
      if (whole === null || line === null) throw new Error("the figure is not on screen");
      return line.x + line.width / 2 - (whole.x + whole.width / 2);
    };

    expect(await lineFromMiddle()).toBeGreaterThan(5);

    await page.keyboard.press("ArrowLeft", { delay: 100 });
    await atRest(page);
    expect(await lineFromMiddle()).toBeLessThan(-5);
  });
});

/**
 * Pictures of the stage, for someone to look at after the run (`keepPicture`).
 *
 * These say nothing about what a picture holds, so no line of them can be
 * broken, and none is counted among those that can. Each waits for a moment,
 * reading places as the tests above do, and keeps what the page shows then.
 * If the moment has passed by the time the picture is taken, that is a
 * picture of something else, and nothing has failed.
 */
test.describe("pictures of the stage", () => {
  test.beforeEach(({ page }) => {
    failOnPageErrors(page);
  });

  // The tests after these find the player by the rects of a dot skin.
  test.afterEach(async ({ request }) => {
    await wear(request, DEFAULT_LOOK);
  });

  test("in the look that is worn at first: the window, the page, a run, a jump and a narrow window", async ({
    page,
    request,
  }) => {
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg rect").first()).toBeAttached();
    const view = stage(page).locator("[data-view]");

    // As the page opens, in the window the tests run in: first what is in
    // sight without scrolling, then all of it.
    await keepPicture(page, "stage-01-window");
    await keepPicture(page, "stage-02-page", true);

    // The view stays where it is while what is in it moves, so it is the
    // view that a picture is taken of. The first pit is six tiles further on.
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(4);
    await keepPicture(view, "stage-03-running");
    await page.keyboard.up("ArrowRight");
    await atRest(page);

    await page.keyboard.down("Space");
    await expect
      .poll(async () => (await seen(page)).y, { intervals: [0] })
      .toBeLessThan(START.y - 1.5);
    await keepPicture(view, "stage-04-in-the-air");
    await page.keyboard.up("Space");
    await atRest(page);

    await page.setViewportSize({ width: 400, height: 800 });
    await expect.poll(async () => (await seen(page)).across).toBeLessThan(13);
    await keepPicture(page, "stage-05-narrow-window", true);
  });

  test("in a look drawn in lines: standing, running, in the air and facing left", async ({
    page,
    request,
  }) => {
    const person = await drawPerson(request, `ステージのひと-${RUN}`);
    await wear(request, { skinId: person, parts: {}, colours: [] });
    await page.goto("/#/stage");
    await expect(figure(page).locator("svg path").first()).toBeAttached();
    const view = stage(page).locator("[data-view]");

    await keepPicture(view, "stage-07-lines-standing");

    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).x, { intervals: [0] }).toBeGreaterThan(4);
    await keepPicture(view, "stage-08-lines-running");
    await page.keyboard.up("ArrowRight");
    await atRest(page);

    await page.keyboard.down("Space");
    await expect
      .poll(async () => (await seen(page)).y, { intervals: [0] })
      .toBeLessThan(START.y - 1.5);
    await keepPicture(view, "stage-09-lines-in-the-air");
    await page.keyboard.up("Space");
    await atRest(page);

    await page.keyboard.press("ArrowLeft", { delay: 100 });
    await atRest(page);
    await keepPicture(view, "stage-10-lines-facing-left");
  });
});
