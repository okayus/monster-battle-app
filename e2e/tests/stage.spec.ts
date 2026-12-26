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
import type { Locator, Page } from "@playwright/test";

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

const RUN = Date.now().toString(36);

/**
 * The sample stage as it should be drawn, one letter a square: `#` is ground,
 * `B` a block, `*` a star, `^` a spike and `.` nothing. `S` is the square a
 * run starts in, `G` the one with the flag and `E` one an enemy starts in,
 * and none of the three is drawn as a square.
 */
const SAMPLE = [
  //         1         2         3         4         5         6
  // 0123456789012345678901234567890123456789012345678901234567890123
  "................................................................", //  0
  "................................................................", //  1
  "................................................................", //  2
  "........................................................**......", //  3
  "................................................................", //  4
  "................................................................", //  5
  ".............................................................G..", //  6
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

/** Half the width of the body that stands on the ground, in tiles. The picture is wider. */
const HALF_BODY = 0.3;

function stage(page: Page): Locator {
  return page.getByRole("region", { name: "ステージ" });
}

function figure(page: Page): Locator {
  return stage(page).locator("[data-player]");
}

type Pad = "左へ" | "右へ" | "ジャンプ";

/**
 * The middle of a button on screen, once all three are inside the window.
 *
 * In a window 720 tall they are below its bottom edge. A mouse or a finger
 * sent to a place outside the window presses nothing, and nothing says so.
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

/** What the screen shows in one frame. Lengths are in tiles, to the nearest 32nd of one. */
interface Seen {
  /** The middle of the figure across, from the left edge of the stage. */
  x: number;
  /** The bottom edge of the figure, from the top edge of the stage. For a look in dots, the soles. */
  y: number;
  /** How far the stage has scrolled: from its left edge to the view's. */
  camera: number;
  /** How many tiles the view has room for across. */
  across: number;
  /** How many tiles across the whole stage is. */
  width: number;
  status: string;
  /** How many whole hearts the tally shows. */
  hearts: number;
  /** How many stars the tally says were taken. */
  stars: number;
  /** The enemies that are drawn, each by its number: the middle across, and the bottom edge of its picture. */
  enemies: { id: number; x: number; y: number }[];
  /** Whether the figure is drawn fainter than it is drawn at first. */
  faint: boolean;
}

/**
 * What the screen shows in every frame the page draws for a while, and in one
 * frame at least.
 *
 * Read inside the page, frame by frame, for the reason `framesOf` gives: a
 * jump is over in two thirds of a second.
 */
async function watch(page: Page, ms: number): Promise<Seen[]> {
  return page.evaluate(
    (ms) =>
      new Promise<Seen[]>((resolve, reject) => {
        const frames: Seen[] = [];
        const start = performance.now();
        const look = (now: number): void => {
          const world = document.querySelector("[data-world]");
          const view = document.querySelector("[data-view]");
          const player = document.querySelector("[data-player]");
          const tile = document.querySelector("[data-tile]");
          if (!world || !view || !player || !tile) {
            reject(new Error("the stage is not on the page"));
            return;
          }
          const side = tile.getBoundingClientRect().width;
          // Adding 0 makes a zero that was rounded up from below it a plain zero.
          const tiles = (px: number): number => Math.round((px / side) * 32) / 32 + 0;
          const stage = world.getBoundingClientRect();
          const body = player.getBoundingClientRect();
          // What is inside the border is what shows the stage.
          const inside = view.getBoundingClientRect().left + view.clientLeft;
          const text = (selector: string): string =>
            document.querySelector(`[aria-label="ステージ"] ${selector}`)?.textContent ?? "";
          frames.push({
            x: tiles(body.left + body.width / 2 - stage.left),
            y: tiles(body.bottom - stage.top),
            camera: tiles(inside - stage.left),
            across: view.clientWidth / side,
            width: tiles(stage.width),
            status: text('[role="status"]'),
            hearts: text("[data-hearts]").split("♥").length - 1,
            stars: Number(/(\d+)\//.exec(text("[data-stars]"))?.[1] ?? Number.NaN),
            enemies: Array.from(world.querySelectorAll<HTMLElement>("[data-enemy]"), (enemy) => {
              const box = enemy.getBoundingClientRect();
              return {
                id: Number(enemy.dataset.enemy),
                x: tiles(box.left + box.width / 2 - stage.left),
                y: tiles(box.bottom - stage.top),
              };
            }),
            faint: getComputedStyle(player).opacity !== "1",
          });
          if (now - start < ms) requestAnimationFrame(look);
          else resolve(frames);
        };
        requestAnimationFrame(look);
      }),
    ms,
  );
}

/** What the screen shows now: in the next frame the page draws. */
async function seen(page: Page): Promise<Seen> {
  const [frame] = await watch(page, 0);
  if (frame === undefined) throw new Error("the page drew no frame");
  return frame;
}

/** Where the player is now. */
async function place(page: Page): Promise<{ x: number; y: number }> {
  const { x, y } = await seen(page);
  return { x, y };
}

/** Waits until the player is where they were a moment ago, and says where that is. */
async function atRest(page: Page): Promise<Seen> {
  let before = await seen(page);
  await expect
    .poll(async () => {
      const [first, ...rest] = await watch(page, 150);
      const last = rest.at(-1);
      if (first === undefined || last === undefined) return "one frame";
      before = last;
      return first.x === last.x && first.y === last.y ? "still" : "moving";
    })
    .toBe("still");
  return before;
}

/** The squares that are drawn, as rows of letters like `SAMPLE`'s. None before the stage is on the page. */
async function picture(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const world = document.querySelector("[data-world]");
    const first = world?.querySelector("[data-tile]");
    if (!world || !first) return [];
    const origin = world.getBoundingClientRect();
    const side = first.getBoundingClientRect().width;
    const rows = Array.from({ length: Math.round(origin.height / side) }, () =>
      Array.from({ length: Math.round(origin.width / side) }, () => "."),
    );
    const letters: Record<string, string> = { ground: "#", block: "B", star: "*", spike: "^" };
    for (const tile of Array.from(world.querySelectorAll<HTMLElement>("[data-tile]"))) {
      const box = tile.getBoundingClientRect();
      const row = rows[Math.round((box.top - origin.top) / side)];
      const column = Math.round((box.left - origin.left) / side);
      // A square of a kind the picture has no letter for, or outside the stage, shows as a mismatch.
      if (row === undefined || column < 0 || column >= row.length)
        return ["a square is off the stage"];
      row[column] = letters[tile.dataset.tile ?? ""] ?? "?";
    }
    return rows.map((row) => row.join(""));
  });
}

/**
 * Plays the stage until what the screen shows is what `done` is waiting for,
 * the way someone would who has not played it before: by looking. Right is
 * held all the way, and is still held at the end. The jump button goes down
 * when the square ahead has nothing to stand on or something to run into,
 * when there are spikes within two tiles ahead, and when an enemy is three
 * tiles ahead or nearer. It comes up once the player is on the way down.
 *
 * A pit forgives a jump that is late, and spikes and enemies do not: those
 * two are looked for further ahead.
 *
 * It looks as often as it gets an answer, and how often that is changes how
 * the run goes, not whether it gets there (docs/05, Step 17).
 */
async function playUntil(page: Page, done: (now: Seen) => boolean): Promise<Seen> {
  const rows = await picture(page);
  const width = rows[0]?.length ?? 0;
  const letter = (column: number, row: number): string => rows[row]?.[column] ?? ".";
  // The sides of the stage are walls. A star and a spike are in the way of nothing.
  const solid = (column: number, row: number): boolean =>
    column < 0 || column >= width || "#B".includes(letter(column, row));

  const giveUpAt = Date.now() + 60_000;
  await page.keyboard.down("ArrowRight");
  let jumping = false;
  let before: Seen | null = null;
  let now = await seen(page);
  while (!done(now)) {
    if (Date.now() > giveUpAt || now.status !== "") {
      throw new Error(
        `the player is at (${now.x}, ${now.y}) with ${now.hearts} hearts and "${now.status}", ` +
          "and not where the test was waiting for them to be",
      );
    }
    const row = Math.round(now.y);
    const standing =
      Math.abs(now.y - row) < 0.02 &&
      (solid(Math.floor(now.x - HALF_BODY), row) || solid(Math.floor(now.x + HALF_BODY), row));
    if (jumping && before !== null && now.y > before.y) {
      await page.keyboard.up("Space");
      jumping = false;
    } else if (!jumping && standing) {
      const { x, y } = now;
      const ahead = Math.floor(x + HALF_BODY + 0.6);
      const spikesAhead = [0.6, 1.2, 1.8].some(
        (reach) => letter(Math.floor(x + HALF_BODY + reach), row - 1) === "^",
      );
      const enemyAhead = now.enemies.some(
        (enemy) => enemy.x > x && enemy.x - x < 3 && Math.abs(enemy.y - y) < 1.5,
      );
      if (
        !solid(ahead, row) ||
        solid(ahead, row - 1) ||
        solid(ahead, row - 2) ||
        spikesAhead ||
        enemyAhead
      ) {
        await page.keyboard.down("Space");
        jumping = true;
      }
    }
    before = now;
    now = await seen(page);
  }
  if (jumping) await page.keyboard.up("Space");
  return now;
}

/**
 * Runs and jumps as far as the blocks the first enemy turns at, and stops
 * against them with right still held. The enemy does not come that far, and
 * the player is at the same place every time: `AT_THE_BLOCKS`.
 */
async function toTheBlocks(page: Page): Promise<void> {
  // Over the spikes and on the way down. From there to the blocks it is flat.
  await playUntil(page, (now) => now.x > 21);
  expect((await atRest(page)).x).toBeCloseTo(AT_THE_BLOCKS, 1);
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
      .getByRole("link", { name: "ステージ" })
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
    // A key that stayed down would run them into the pit, and out of it, and in again.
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

  test("falls into a pit, and is put back on the ground before it", async ({ page }) => {
    await page.keyboard.down("ArrowRight");
    // Below the ground the player is in the pit. The key is let go there, so
    // that they stay where they are put.
    await expect.poll(async () => (await seen(page)).y, { intervals: [0] }).toBeGreaterThan(10);
    await page.keyboard.up("ArrowRight");

    // The middle of the last square with ground under it: not the lip they
    // fell from, and not the start.
    await expect.poll(() => place(page)).toEqual({ x: 9.5, y: 10 });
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

    await page.keyboard.press("Space", { delay: 100 });
    // Scrolling by key is animated, so a scroll that is coming has started
    // well within this, and not at once (see map.spec.ts).
    await page.waitForTimeout(500);
    expect(await scrolled()).toBe(0);

    // The map walks with this key, and here it scrolls. It also shows that
    // the page can scroll.
    await page.keyboard.press("ArrowDown");
    await expect.poll(scrolled).toBeGreaterThan(0);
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

  test("starts with every heart and no star, and takes each star it goes through once", async ({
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
    expect(await atRest(page)).toMatchObject({ stars: 2, hearts: HEARTS });
    // What was taken is no longer drawn, and nothing else has gone.
    expect(await drawnIn(page, 9, 0, 16)).toBe("..............**");

    // Back through the squares they were in: there is nothing to take twice.
    await page.keyboard.down("ArrowLeft");
    await expect.poll(async () => (await seen(page)).x).toBeLessThan(3.5);
    await page.keyboard.up("ArrowLeft");
    expect((await atRest(page)).stars).toBe(2);
  });

  test("loses a heart to the spikes, is thrown back from them, and blinks until it can be hurt again", async ({
    page,
  }) => {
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
    // Faint and plain by turns, and at the end plain for good.
    expect(new Set(frames.map((frame) => frame.faint)).size).toBe(2);
    await expect
      .poll(async () => (await watch(page, 300)).some((frame) => frame.faint))
      .toBe(false);
    // One heart went, and not one for every step in the spikes.
    expect((await seen(page)).hearts).toBe(HEARTS - 1);
  });

  test("walks an enemy to the end of its ground and back, turned the way it is walking", async ({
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
              reject(new Error("the first enemy is not on the page"));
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

    // The dots of the monster, and not the square they are drawn in: the
    // lowest of them is on the ground, though the picture has two rows under it.
    await expect.poll(() => edgesOf('[data-enemy="0"] svg rect')).toMatchObject({ bottom: 10 });

    await page.route("**/api/skins/species-moss", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    const answered = page.waitForResponse("**/api/skins/species-moss");
    await page.reload();
    await answered;
    await expect(stage(page).locator("[data-enemy]")).toHaveCount(2);
    await expect(stage(page).locator("[data-enemy] svg")).toHaveCount(0);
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
    await page.keyboard.down("ArrowRight");
    await expect.poll(async () => (await seen(page)).status, { timeout: 15_000 }).toBe("やられた…");
    await page.keyboard.up("ArrowRight");
    await keepPicture(page, "stage-14-lost", true);
    await expect(stage(page).getByRole("img", { name: "ハート 0" })).toHaveText("♡♡♡");
    expect((await seen(page)).stars).toBe(2);

    await stage(page).getByRole("button", { name: "もういちど" }).click();
    await expect
      .poll(() => seen(page))
      .toMatchObject({ ...START, status: "", hearts: HEARTS, stars: 0 });
    expect(await drawnIn(page, 9, 0, 16)).toBe("....**........**");
  });
});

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
