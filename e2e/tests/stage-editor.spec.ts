/**
 * The stage editor: a stage painted a square at a time, and tried on the spot.
 *
 * What a press on a square does to a stage, and what it may not do, is for
 * the unit tests of the editor's model to say. These go through the screen:
 * that the brush in hand is the one that paints, that a stroke paints what it
 * crosses, that the view slides and the stage grows, and that what was drawn
 * is what is played when it is tried.
 *
 * The editor draws the stage as a run through it begins, so it is read as the
 * stage screen is: off the picture.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { DEFAULT_LOOK, failOnPageErrors, keepPicture, stroke, wear } from "./helpers.js";
import { layout, seen, stage } from "./stage-helpers.js";

/**
 * The stage the editor begins with, one letter a square: `#` is ground and
 * `.` nothing. `S` is the square the run starts in and `G` the one with the
 * flag. In the tests below, `B` is a block, `*` a star, `^` a spike and `E`
 * an enemy.
 */
const NEW = [
  //         1         2         3
  // 01234567890123456789012345678901
  "................................", //  0
  "................................", //  1
  "................................", //  2
  "................................", //  3
  "................................", //  4
  "................................", //  5
  "................................", //  6
  "................................", //  7
  "................................", //  8
  "..S..........................G..", //  9
  "################################", // 10
  "################################", // 11
];

/** How wide and how tall that stage is, in squares. */
const WIDTH = 32;
const HEIGHT = 12;

/** How many columns the editor shows in a window with room for them, and how many are added or taken at a time. */
const VIEW = 16;
const STEP = 8;

/**
 * A window as wide as a phone held upright. The page then has room for ten
 * squares to the pixel, and the line round the view takes two pixels of it:
 * nine columns fit, and ten would stick out.
 */
const NARROW = 400;

type Brush = "けす" | "じめん" | "ブロック" | "ほし" | "とげ" | "スタート" | "ゴール" | "てき";

function editor(page: Page): Locator {
  return page.getByRole("region", { name: "ステージエディタ" });
}

/** The button of a brush. */
function brush(page: Page, name: Brush): Locator {
  return editor(page)
    .getByRole("group", { name: "ふで" })
    .getByRole("button", { name, exact: true });
}

/** The squares to press: one over each square of the stage that is in view, row by row. */
function squares(page: Page): Locator {
  return editor(page).getByRole("group", { name: "ます" }).getByRole("button");
}

/** The one over a column and a row of the stage. It is there only while that square is in view. */
function square(page: Page, x: number, y: number): Locator {
  return editor(page)
    .getByRole("group", { name: "ます" })
    .getByRole("button", { name: new RegExp(`^${x},${y} `) });
}

/** The slider that says which part of the stage is in view. */
function slider(page: Page): Locator {
  return editor(page).getByRole("slider", { name: "見るところ" });
}

/** Where something is in the window and how big it is, to a tenth of a pixel. */
async function placeOf(
  locator: Locator,
): Promise<[x: number, y: number, wide: number, high: number]> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("it is not on screen");
  const tenths = (px: number): number => Math.round(px * 10) / 10;
  return [tenths(box.x), tenths(box.y), tenths(box.width), tenths(box.height)];
}

/** Presses squares with a brush, one after another. */
async function put(page: Page, name: Brush, ...at: [x: number, y: number][]): Promise<void> {
  await brush(page, name).click();
  for (const [x, y] of at) await square(page, x, y).click();
}

/** The rows of the stage as it is drawn now, from one up to another. */
async function rows(page: Page, from: number, to: number): Promise<string[]> {
  return (await layout(page)).slice(from, to);
}

/** How many columns of squares there are to press. */
async function columns(page: Page): Promise<number> {
  return (await squares(page).count()) / HEIGHT;
}

test.describe("the stage editor", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage-editor");
    await expect(editor(page).locator("[data-player] svg rect").first()).toBeAttached();
  });

  test("opens from the links to the screens, with a stage that is ready to be drawn on", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "画面" })
      .getByRole("link", { name: "ステージエディタ" })
      .click();

    // Flat ground, with the player standing at one end of it and the flag at the other.
    await expect.poll(() => layout(page)).toEqual(NEW);
  });

  test("marks the brush in hand", async ({ page }) => {
    await brush(page, "ほし").click();
    await expect(brush(page, "ほし")).toHaveAttribute("aria-pressed", "true");
    await expect(brush(page, "じめん")).toHaveAttribute("aria-pressed", "false");
  });

  test("paints the square that is pressed with the brush in hand, and rubs it out again", async ({
    page,
  }) => {
    await put(page, "ブロック", [5, 5]);
    await put(page, "ほし", [6, 5]);
    await put(page, "とげ", [7, 9]);
    await expect
      .poll(async () => [...(await rows(page, 5, 6)), ...(await rows(page, 9, 10))])
      .toEqual([".....B*.........................", "..S....^.....................G.."]);

    // A block, and a square of the ground the stage began with.
    await put(page, "けす", [5, 5], [8, 10]);
    await expect
      .poll(async () => [...(await rows(page, 5, 6)), ...(await rows(page, 10, 11))])
      .toEqual(["......*.........................", "########.#######################"]);
  });

  test("paints every square the pointer is drawn across, and none once it is let go", async ({
    page,
  }) => {
    await brush(page, "ブロック").click();
    await stroke(page, square(page, 3, 4), square(page, 6, 4));
    await expect.poll(() => rows(page, 4, 5)).toEqual(["...BBBB........................."]);

    // On along the row with nothing pressed, over three more squares.
    const [x, y, wide, high] = await placeOf(square(page, 9, 4));
    await page.mouse.move(x + wide / 2, y + high / 2, { steps: 12 });
    // Something to wait for: a star, further along still.
    await put(page, "ほし", [12, 4]);
    await expect.poll(() => rows(page, 4, 5)).toEqual(["...BBBB.....*..................."]);
  });

  test("moves the start and the flag to the squares that are pressed, and makes room for them", async ({
    page,
  }) => {
    // Two blocks, one on the other, and the start into the lower one.
    await put(page, "ブロック", [10, 9], [10, 8]);
    await put(page, "スタート", [10, 9]);
    await expect
      .poll(() => rows(page, 8, 10))
      .toEqual(["................................", "..........S..................G.."]);

    // The flag into the ground.
    await put(page, "ゴール", [12, 10]);
    await expect
      .poll(() => rows(page, 9, 11))
      .toEqual(["..........S.....................", "############G###################"]);
  });

  test("puts an enemy down where it is pressed, and takes it away when it is pressed again", async ({
    page,
  }) => {
    await put(page, "てき", [7, 9]);
    await expect.poll(() => rows(page, 9, 10)).toEqual(["..S....E.....................G.."]);
    await expect(editor(page).locator("[data-enemies]")).toHaveText("てき 1／100");

    await square(page, 7, 9).click();
    await expect.poll(() => rows(page, 9, 10)).toEqual(["..S..........................G.."]);
  });

  test("slides along the stage, with the squares to press over the squares that are drawn", async ({
    page,
  }) => {
    // To the right end, as a key does it.
    await slider(page).press("End");

    await expect.poll(async () => (await seen(page)).camera).toBe(WIDTH - VIEW);
    await expect(editor(page).locator("[data-columns]")).toHaveText("17〜32 れつめ");
    // The squares to press are those of the part in view: the last is the stage's bottom right corner.
    await expect(squares(page).last()).toHaveAccessibleName("31,11 じめん");

    // And each is right over the square it stands for.
    await put(page, "ブロック", [20, 5]);
    const block = editor(page).locator('[data-tile="block"]');
    await expect(block).toHaveCount(1);
    expect(await placeOf(square(page, 20, 5))).toEqual(await placeOf(block));
  });

  test("makes the stage wider at its right end, and narrower again", async ({ page }) => {
    const narrower = editor(page).getByRole("button", { name: "せばめる" });
    // The flag is in the part that would go.
    await expect(narrower).toBeDisabled();

    await editor(page).getByRole("button", { name: "ひろげる" }).click();
    await expect(editor(page).locator("[data-width]")).toHaveText(`はば ${WIDTH + STEP} ます`);
    // Eight more columns, with ground under them as under the rest.
    await expect
      .poll(() => rows(page, 8, 11))
      .toEqual([
        "........................................",
        "..S..........................G..........",
        "########################################",
      ]);
    // And the view has gone to them.
    await expect.poll(async () => (await seen(page)).camera).toBe(WIDTH + STEP - VIEW);

    await narrower.click();
    await expect.poll(() => layout(page)).toEqual(NEW);
  });

  test("shows as many columns as a narrow window has room for, and still gets to the right end", async ({
    page,
  }) => {
    await page.setViewportSize({ width: NARROW, height: 800 });
    // Fewer squares to press, and the picture under them is as wide as they are.
    await expect.poll(() => columns(page)).toBeLessThan(VIEW);
    expect((await seen(page)).across).toBe(await columns(page));

    // As far along as the view goes, the last column of the stage is in it …
    await slider(page).press("End");
    await expect(squares(page).last()).toHaveAccessibleName("31,11 じめん");
    // … and inside the editor, which is as wide as the page lets it be: nothing is cut off.
    const [left, , wide] = await placeOf(squares(page).last());
    const [edge, , room] = await placeOf(editor(page));
    expect(left + wide).toBeLessThanOrEqual(edge + room);
  });

  test("tries the stage as it is drawn, and comes back to it as it was", async ({ page }) => {
    await put(page, "ほし", [4, 9]);
    await put(page, "ゴール", [8, 9]);
    await editor(page).getByRole("textbox", { name: "なまえ" }).fill("やま");
    const drawn = ["..S.*...G......................."];
    await expect.poll(() => rows(page, 9, 10)).toEqual(drawn);

    await editor(page).getByRole("button", { name: "ためす" }).click();
    await expect(stage(page).getByRole("heading")).toHaveText("「やま」を、ためしている");
    // The stage that is played is the one that was drawn: it has the one star.
    await expect(stage(page).locator("[data-stars]")).toHaveAccessibleName("ほし 0／1");

    // The star is on the way to the flag, and the flag is where it was put.
    await page.keyboard.down("ArrowRight");
    await expect
      .poll(async () => {
        const now = await seen(page);
        return { stars: now.stars, status: now.status };
      })
      .toEqual({ stars: 1, status: "クリア！" });
    await page.keyboard.up("ArrowRight");

    // Nothing that happened in the run is in the stage: the star is there, and the player at the start.
    await editor(page).getByRole("button", { name: "エディタにもどる" }).click();
    await expect.poll(() => rows(page, 9, 10)).toEqual(drawn);
  });

  test("keeps what is being made while another screen is looked at", async ({ page }) => {
    await put(page, "ブロック", [5, 5]);
    const drawn = [".....B.........................."];
    await expect.poll(() => rows(page, 5, 6)).toEqual(drawn);

    const screens = page.getByRole("navigation", { name: "画面" });
    await screens.getByRole("link", { name: "マップ" }).click();
    await expect(page.getByRole("region", { name: "マップ" })).toBeVisible();
    await screens.getByRole("link", { name: "ステージエディタ" }).click();

    await expect.poll(() => rows(page, 5, 6)).toEqual(drawn);
  });

  test("starts anew only when it is asked twice", async ({ page }) => {
    await put(page, "ブロック", [5, 5]);
    const drawn = [".....B.........................."];
    const anew = editor(page).getByRole("button", { name: "新しく作る" });
    const really = editor(page).getByRole("button", { name: "本当に全部消す" });

    // Asked once and then told no: the stage is as it was.
    await anew.click();
    await editor(page).getByRole("button", { name: "やめる" }).click();
    await expect(anew).toBeVisible();
    await expect.poll(() => rows(page, 5, 6)).toEqual(drawn);

    await anew.click();
    await really.click();
    await expect.poll(() => layout(page)).toEqual(NEW);
    // And it will ask again the next time.
    await expect(really).toHaveCount(0);
  });
});

test.describe("pictures of the stage editor", () => {
  test("as it opens, with a stage drawn in it, while that is tried, and in a narrow window", async ({
    page,
    request,
  }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage-editor");
    await expect(editor(page).locator("[data-player] svg rect").first()).toBeAttached();

    await keepPicture(page, "stage-editor-01-window");
    await keepPicture(page, "stage-editor-02-page", true);

    // A pit, two blocks to stand on, stars over them, spikes, and two enemies.
    await put(page, "けす", [6, 10], [6, 11], [7, 10], [7, 11]);
    await put(page, "ブロック", [9, 7], [10, 7]);
    await put(page, "ほし", [9, 5], [10, 5], [4, 8]);
    await put(page, "とげ", [12, 9]);
    await put(page, "てき", [14, 9], [9, 6]);
    await expect(editor(page).locator("[data-enemy] svg rect").first()).toBeAttached();
    await keepPicture(page, "stage-editor-03-drawn", true);

    await editor(page).getByRole("button", { name: "ためす" }).click();
    await expect(stage(page).locator("[data-player] svg rect").first()).toBeAttached();
    await keepPicture(page, "stage-editor-04-trying", true);

    await editor(page).getByRole("button", { name: "エディタにもどる" }).click();
    await page.setViewportSize({ width: NARROW, height: 800 });
    await expect.poll(() => columns(page)).toBeLessThan(VIEW);
    await keepPicture(page, "stage-editor-05-narrow-window", true);
  });
});
