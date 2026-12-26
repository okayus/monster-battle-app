/**
 * The stage: running and jumping, in the look that is worn.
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
 * `B` a block and `.` nothing. `S` is the square a run starts in and `G` the
 * one with the flag, and neither is drawn as a square.
 */
const SAMPLE = [
  //         1         2         3         4
  // 012345678901234567890123456789012345678901234567
  "................................................", //  0
  "................................................", //  1
  "................................................", //  2
  "................................................", //  3
  "................................................", //  4
  "................................................", //  5
  ".............................................G..", //  6
  ".................BB.....................########", //  7
  ".......................................#########", //  8
  "..S..................BB...............##########", //  9
  "##########..###################...##############", // 10
  "##########..###################...##############", // 11
];

/** Where a run starts: the middle of the square `S`, with the soles on the ground under it. */
const START = { x: 2.5, y: 10 };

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
          frames.push({
            x: tiles(body.left + body.width / 2 - stage.left),
            y: tiles(body.bottom - stage.top),
            camera: tiles(inside - stage.left),
            across: view.clientWidth / side,
            width: tiles(stage.width),
            status:
              document.querySelector('[aria-label="ステージ"] [role="status"]')?.textContent ?? "",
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
    const letters: Record<string, string> = { ground: "#", block: "B" };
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
 * Plays the stage to its goal, the way someone would who has not played it
 * before: by looking. Right is held all the way. The jump button goes down
 * when the square ahead has nothing to stand on, or something to run into,
 * and comes up once the player is on the way down.
 *
 * It looks as often as it gets an answer, and it does not matter how often
 * that is. The same rule, looking between once a frame and once in half a
 * second, finishes the stage every time (docs/05, Step 17).
 */
async function playToTheGoal(page: Page): Promise<void> {
  const rows = await picture(page);
  const width = rows[0]?.length ?? 0;
  // The sides of the stage are walls.
  const solid = (column: number, row: number): boolean =>
    column < 0 || column >= width || (rows[row]?.[column] ?? ".") !== ".";

  const giveUpAt = Date.now() + 60_000;
  await page.keyboard.down("ArrowRight");
  let jumping = false;
  let before: Seen | null = null;
  let now = await seen(page);
  while (now.status !== "クリア！") {
    if (Date.now() > giveUpAt) {
      throw new Error(`a minute in, the player is at (${now.x}, ${now.y}) and not at the goal`);
    }
    const row = Math.round(now.y);
    const standing =
      Math.abs(now.y - row) < 0.02 &&
      (solid(Math.floor(now.x - HALF_BODY), row) || solid(Math.floor(now.x + HALF_BODY), row));
    if (jumping && before !== null && now.y > before.y) {
      await page.keyboard.up("Space");
      jumping = false;
    } else if (!jumping && standing) {
      const ahead = Math.floor(now.x + HALF_BODY + 0.6);
      if (!solid(ahead, row) || solid(ahead, row - 1) || solid(ahead, row - 2)) {
        await page.keyboard.down("Space");
        jumping = true;
      }
    }
    before = now;
    now = await seen(page);
  }
  if (jumping) await page.keyboard.up("Space");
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
    await expect.poll(() => picture(page)).toEqual(SAMPLE.map((row) => row.replace(/[SG]/g, ".")));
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
    await playToTheGoal(page);
    const there = await seen(page);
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
