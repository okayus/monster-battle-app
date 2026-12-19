/**
 * The pen editor, driven the way a person would: a mouse on the sheet, typing
 * in the fields — and what is drawn there, worn.
 *
 * The sheet is addressed in fractions of its width and height (`drawLines`),
 * and a stroke is stored in units of the canvas: a line through (0.5, 0.25)
 * passes through (512, 256). What has been drawn is read off the page as
 * `<path>` elements: one for each stroke, in the group of the part it is on.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  DEFAULT_LOOK,
  RIG_SLOTS,
  drawBars,
  drawLines,
  drawStrokes,
  failOnPageErrors,
  wear,
  worn,
} from "./helpers.js";
import type { PaletteEntry, Spot } from "./helpers.js";

const RUN = Date.now().toString(36);

/** The sheet is this many units across and down, whatever its size on screen. */
const CANVAS = 1024;

/** The stroke of a test skin is drawn in `line`. `skin` is in the palette, and on no stroke. */
const LINE_PALETTE: PaletteEntry[] = [
  { id: "line", hex: "#26323b" },
  { id: "skin", hex: "#f2c9a5" },
];

const DOT_PALETTE: PaletteEntry[] = [
  { id: "skin", hex: "#e8b98a" },
  { id: "shirt", hex: "#3f7bd6" },
  { id: "pants", hex: "#2f3a56" },
  { id: "shoes", hex: "#7a4a2a" },
  { id: "hair", hex: "#5a3921" },
];

const ACROSS: Spot[] = [
  [0.3, 0.5],
  [0.5, 0.55],
  [0.7, 0.5],
];
const HIGHER: Spot[] = [
  [0.3, 0.25],
  [0.7, 0.25],
];
const TRIANGLE: Spot[] = [
  [0.4, 0.2],
  [0.6, 0.2],
  [0.5, 0.35],
];

function editor(page: Page): Locator {
  return page.getByRole("region", { name: "ペンエディタ" });
}

/** What the pointer draws on. */
function sheet(page: Page): Locator {
  return editor(page).getByRole("img", { name: "キャンバス" });
}

/** The strokes on the part being drawn on. */
function strokes(page: Page): Locator {
  return editor(page).locator("[data-drawing] path");
}

/** The strokes of one part in the picture of the whole character. */
function finished(page: Page, slot: string): Locator {
  return editor(page).locator(`[data-preview] g[data-part="${slot}"] path`);
}

function choice(page: Page, group: string, name: string): Locator {
  return editor(page)
    .getByRole("group", { name: group })
    .getByRole("button", { name, exact: true });
}

function saveButton(page: Page): Locator {
  return editor(page).getByRole("button", { name: "保存", exact: true });
}

/** Where a stroke begins and ends, on the canvas: the first and the last point of its `d`. */
async function endsOf(path: Locator): Promise<{ from: Spot; to: Spot }> {
  const d = (await path.getAttribute("d")) ?? "";
  const numbers = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  return {
    from: [numbers[0] ?? NaN, numbers[1] ?? NaN],
    to: [numbers.at(-2) ?? NaN, numbers.at(-1) ?? NaN],
  };
}

/**
 * How far a point of a stroke can be from where the mouse was, in units of
 * the canvas: a pixel of the screen, and the rounding to a whole number.
 */
async function slackOf(page: Page): Promise<number> {
  const box = await sheet(page).boundingBox();
  if (box === null) throw new Error("the sheet is not on screen");
  return CANVAS / box.width + 1;
}

function wardrobe(page: Page): Locator {
  return page.getByRole("region", { name: "きがえ" });
}

test.describe("the pen editor", () => {
  test.beforeEach(async ({ page }) => {
    failOnPageErrors(page);
    await page.goto("/#/pen");
    await expect(sheet(page)).toBeVisible();
  });

  test("starts empty, on the body, and saves only a drawing that has a name", async ({ page }) => {
    await expect(choice(page, "パーツ", "からだ")).toHaveAttribute("aria-pressed", "true");
    await expect(choice(page, "どうぐ", "ペン")).toHaveAttribute("aria-pressed", "true");
    await expect(strokes(page)).toHaveCount(0);
    await expect(saveButton(page)).toBeDisabled();

    // A name alone is not enough: there is nothing to wear.
    await editor(page).getByLabel("スキンの名前").fill("なまえだけ");
    await expect(saveButton(page)).toBeDisabled();

    await drawLines(page, sheet(page), [ACROSS]);
    await expect(strokes(page)).toHaveCount(1);
    await expect(saveButton(page)).toBeEnabled();

    // And a drawing alone is not enough either.
    await editor(page).getByLabel("スキンの名前").fill("");
    await expect(saveButton(page)).toBeDisabled();
  });

  test("draws a line where the pointer went, in the colour and width in hand", async ({ page }) => {
    await choice(page, "色", "あか").click();
    await choice(page, "太さ", "太さ32").click();
    await drawLines(page, sheet(page), [ACROSS]);

    await expect(strokes(page)).toHaveCount(1);
    await expect(strokes(page)).toHaveAttribute("stroke", /--c-color-1/);
    await expect(strokes(page)).toHaveAttribute("stroke-width", "32");
    await expect(strokes(page)).toHaveAttribute("fill", "none");
    // From where the mouse went down to where it came up, in units of the canvas.
    const { from, to } = await endsOf(strokes(page));
    const slack = await slackOf(page);
    expect(Math.abs(from[0] - 0.3 * CANVAS)).toBeLessThanOrEqual(slack);
    expect(Math.abs(from[1] - 0.5 * CANVAS)).toBeLessThanOrEqual(slack);
    expect(Math.abs(to[0] - 0.7 * CANVAS)).toBeLessThanOrEqual(slack);
    expect(Math.abs(to[1] - 0.5 * CANVAS)).toBeLessThanOrEqual(slack);
    // The line under the pointer is gone once it has become a stroke.
    await expect(sheet(page).locator("path")).toHaveCount(0);

    // The picture of the whole character is the same stroke, drawn again.
    await expect(finished(page, "body")).toHaveCount(1);
    expect(await finished(page, "body").getAttribute("d")).toBe(
      await strokes(page).getAttribute("d"),
    );
  });

  test("fills the inside of a line, with no outline", async ({ page }) => {
    await choice(page, "どうぐ", "ぬる").click();
    await choice(page, "色", "きいろ").click();
    await drawLines(page, sheet(page), [TRIANGLE]);

    await expect(strokes(page)).toHaveCount(1);
    await expect(strokes(page)).toHaveAttribute("fill", /--c-color-2/);
    await expect(strokes(page)).not.toHaveAttribute("stroke");
    // Closed back to where it began.
    expect(await strokes(page).getAttribute("d")).toMatch(/Z$/);

    // Two points have no inside: nothing is drawn, and there is nothing to take back.
    await drawLines(page, sheet(page), [HIGHER]);
    await expect(strokes(page)).toHaveCount(1);
  });

  test("draws each part on its own, with the others showing through", async ({ page }) => {
    await drawLines(page, sheet(page), [ACROSS]);
    await expect(strokes(page)).toHaveCount(1);

    // The head starts empty, and the body is visible behind it.
    await choice(page, "パーツ", "あたま").click();
    await expect(strokes(page)).toHaveCount(0);
    const ghost = editor(page).locator("[data-ghost]");
    await expect(ghost.locator("path")).toHaveCount(1);

    await drawLines(page, sheet(page), [HIGHER]);
    await expect(strokes(page)).toHaveCount(1);
    // The whole character has both, each in its own part, back to front.
    await expect(finished(page, "body")).toHaveCount(1);
    await expect(finished(page, "head")).toHaveCount(1);
    expect(
      await editor(page)
        .locator("[data-preview] g[data-part]")
        .evaluateAll((groups) => groups.map((group) => (group as SVGGElement).dataset.part)),
    ).toEqual([...RIG_SLOTS]);

    const showOthers = editor(page).getByLabel("ほかのパーツを透かして見る");
    await showOthers.uncheck();
    await expect(ghost).toHaveCount(0);
    await showOthers.check();
    await expect(ghost).toHaveCount(1);

    // Drawing the head did nothing to the body.
    await choice(page, "パーツ", "からだ").click();
    await expect(strokes(page)).toHaveCount(1);
    await expect(ghost.locator("path")).toHaveCount(1);
  });

  test("erases the stroke it touches, whole, and leaves the others", async ({ page }) => {
    await drawLines(page, sheet(page), [ACROSS, HIGHER]);
    await expect(strokes(page)).toHaveCount(2);

    await choice(page, "どうぐ", "けしゴム").click();
    // Nowhere near either line.
    await drawLines(page, sheet(page), [[[0.5, 0.85]]]);
    await expect(strokes(page)).toHaveCount(2);
    // On the upper one.
    await drawLines(page, sheet(page), [[[0.5, 0.25]]]);
    await expect(strokes(page)).toHaveCount(1);
    // The one that is left is the lower one.
    const { from } = await endsOf(strokes(page));
    expect(Math.abs(from[1] - 0.5 * CANVAS)).toBeLessThanOrEqual(await slackOf(page));

    // Picking a colour puts the eraser down.
    await choice(page, "色", "あか").click();
    await expect(choice(page, "どうぐ", "ペン")).toHaveAttribute("aria-pressed", "true");

    // The other way to take something off: everything on this part, at once.
    await editor(page).getByRole("button", { name: "このパーツを消す" }).click();
    await expect(strokes(page)).toHaveCount(0);
  });

  test("takes back and puts back, with the keyboard and with the buttons", async ({ page }) => {
    const undo = editor(page).getByRole("button", { name: "もどす", exact: true });
    const redo = editor(page).getByRole("button", { name: "やりなおす", exact: true });
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();

    await drawLines(page, sheet(page), [ACROSS, HIGHER]);
    await expect(strokes(page)).toHaveCount(2);

    await page.keyboard.press("Control+z");
    await expect(strokes(page)).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(strokes(page)).toHaveCount(0);
    await expect(undo).toBeDisabled();

    await page.keyboard.press("Control+y");
    await expect(strokes(page)).toHaveCount(1);
    await page.keyboard.press("Control+Shift+z");
    await expect(strokes(page)).toHaveCount(2);
    await expect(redo).toBeDisabled();

    await undo.click();
    await expect(strokes(page)).toHaveCount(1);
    await redo.click();
    await expect(strokes(page)).toHaveCount(2);

    // In the name field the keys belong to the typing, not to the drawing.
    await editor(page).getByLabel("スキンの名前").fill("なまえ");
    await page.keyboard.press("Control+z");
    await expect(strokes(page)).toHaveCount(2);

    // Something new drawn after taking back leaves nothing to put back.
    await undo.click();
    await expect(redo).toBeEnabled();
    await drawLines(page, sheet(page), [TRIANGLE]);
    await expect(strokes(page)).toHaveCount(2);
    await expect(redo).toBeDisabled();
  });

  test("keeps the drawing while another screen is open", async ({ page }) => {
    await drawLines(page, sheet(page), [ACROSS]);
    await page.getByRole("navigation").getByRole("link", { name: "マップ" }).click();
    await expect(page.getByRole("region", { name: "マップ" })).toBeVisible();
    await page.getByRole("navigation").getByRole("link", { name: "ペンエディタ" }).click();
    await expect(strokes(page)).toHaveCount(1);
  });

  test("saves, shows the server's copy, and opens it again", async ({ page, request }) => {
    await drawLines(page, sheet(page), [ACROSS]);
    await choice(page, "パーツ", "あたま").click();
    await choice(page, "どうぐ", "ぬる").click();
    await drawLines(page, sheet(page), [TRIANGLE]);
    const drawnHead = await finished(page, "head").getAttribute("d");

    await editor(page).getByLabel("スキンの名前").fill("テストの線");
    await saveButton(page).click();
    await expect(page).toHaveURL(/#\/pen\/[0-9a-f-]+$/);
    const id = page.url().split("#/pen/")[1] ?? "";

    // What the server stored is what was drawn: strokes of whole numbers on
    // the canvas, on the parts they were drawn on.
    const source = (await (await request.get(`/api/skins/${id}/source`)).json()) as {
      formatVersion: number;
      name: string;
      rig: string;
      parts: { slot: string; strokes: { kind: string; points: number[] }[] }[];
    };
    expect(source.formatVersion).toBe(2);
    expect(source.name).toBe("テストの線");
    expect(source.rig).toBe("humanoid");
    expect(
      source.parts.map((one) => `${one.slot}:${one.strokes.map((each) => each.kind).join()}`),
    ).toEqual(["leg-l:", "leg-r:", "body:line", "arm-l:", "arm-r:", "head:fill"]);
    const points = source.parts.flatMap((one) => one.strokes.flatMap((each) => each.points));
    expect(points.length).toBeGreaterThanOrEqual(10);
    expect(points.every((n) => Number.isInteger(n) && n >= 0 && n <= CANVAS)).toBe(true);

    // The saved view is drawn from the server's answer, and is the same picture.
    const saved = page.getByRole("region", { name: "保存されたスキン" });
    await expect(saved.locator("svg path")).toHaveCount(2);
    expect(await saved.locator('g[data-part="head"] path').getAttribute("d")).toBe(drawnHead);

    // Starting over takes two presses…
    await editor(page).getByRole("button", { name: "新しく描く" }).click();
    await expect(finished(page, "head")).toHaveCount(1);
    await editor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(editor(page).locator("[data-preview] path")).toHaveCount(0);
    await expect(editor(page).getByLabel("スキンの名前")).toHaveValue("");
    await expect(choice(page, "パーツ", "からだ")).toHaveAttribute("aria-pressed", "true");

    // …and the saved skin comes back as it was drawn.
    await saved.getByRole("button", { name: "このスキンをエディタで開く" }).click();
    await expect(editor(page).getByLabel("スキンの名前")).toHaveValue("テストの線");
    await expect(strokes(page)).toHaveCount(1);
    await expect(finished(page, "head")).toHaveAttribute("d", drawnHead ?? "");
  });
});

test.describe("a skin drawn in lines", () => {
  let lines = "";
  let dots = "";
  let otherDots = "";
  const linesName = `せんのスキン-${RUN}`;
  const dotsName = `ドットのスキン-${RUN}`;

  test.beforeAll(async ({ request }) => {
    lines = await drawStrokes(request, linesName, LINE_PALETTE);
    dots = await drawBars(request, dotsName, DOT_PALETTE, 0);
    otherDots = await drawBars(request, `ドットのスキン2-${RUN}`, DOT_PALETTE, 8);
  });

  test.beforeEach(({ page }) => {
    failOnPageErrors(page);
  });

  // The tests after these find the player by the rects of a dot skin.
  test.afterEach(async ({ request }) => {
    await wear(request, DEFAULT_LOOK);
  });

  test("opens in the editor that draws its kind, whichever editor it was asked from", async ({
    page,
  }) => {
    const saved = page.getByRole("region", { name: "保存されたスキン" });
    const open = saved.getByRole("button", { name: "このスキンをエディタで開く" });

    // Lines, asked for beside the dot editor: the pen editor opens it.
    await page.goto(`/#/skins/${lines}`);
    await expect(saved.locator("svg path")).toHaveCount(1);
    await open.click();
    await expect(page).toHaveURL(new RegExp(`#/pen/${lines}$`));
    await expect(editor(page).getByLabel("スキンの名前")).toHaveValue(linesName);
    await expect(strokes(page)).toHaveCount(1);

    // Dots, asked for beside the pen editor: the dot editor opens it.
    await page.goto(`/#/pen/${dots}`);
    await expect(saved.locator("svg rect").first()).toBeAttached();
    await open.click();
    await expect(page).toHaveURL(new RegExp(`#/skins/${dots}$`));
    const dotEditor = page.getByRole("region", { name: "スキンエディタ" });
    await expect(dotEditor.getByLabel("スキンの名前")).toHaveValue(dotsName);
  });

  test("is worn whole: colours can be changed, parts cannot", async ({ page, request }) => {
    await wear(request, { skinId: dots, parts: { hair: otherDots }, colours: [] });
    await page.goto("/#/look");
    const preview = wardrobe(page).locator("[data-look]");
    await expect(preview.locator("svg rect").first()).toBeAttached();
    const parts = wardrobe(page).getByRole("group", { name: "パーツ" });
    const recipe = wardrobe(page).locator("[data-recipe]");

    // On a dot skin, the parts of another dot skin are offered and those of a line skin are not.
    await expect(parts.getByLabel("かみ")).toHaveValue(otherDots);
    await expect(parts.getByLabel("かみ").locator(`option[value="${lines}"]`)).toHaveCount(0);

    await wardrobe(page).getByLabel("着るスキン").selectOption(lines);
    await expect(preview.locator("svg path")).toHaveCount(1);
    await expect(preview.locator("svg rect")).toHaveCount(0);
    await expect(preview.locator("g[data-part]")).toHaveCount(RIG_SLOTS.length);
    // No part to choose, and none in what would be sent: the hair chosen for
    // the dot skin does not go onto this one.
    await expect(parts.locator("select")).toHaveCount(0);
    await expect(parts).toContainText("まるごと着る");
    await expect(recipe).toHaveText(JSON.stringify({ skinId: lines, parts: {}, colours: [] }));

    // It is still there for the dot skin, when that is put back on.
    await wardrobe(page).getByLabel("着るスキン").selectOption(dots);
    await expect(parts.getByLabel("かみ")).toHaveValue(otherDots);
    await wardrobe(page).getByLabel("着るスキン").selectOption(lines);

    // A colour is changed by name, as on a dot skin. "skin" is on no stroke, so it is not offered.
    const colours = wardrobe(page).getByRole("group", { name: "色" });
    await expect(colours.getByLabel("skin の色")).toHaveCount(0);
    await colours.getByLabel("line の色").fill("#cc3344");
    await expect(preview.locator("svg path")).toHaveCSS("stroke", "rgb(204, 51, 68)");

    await wardrobe(page).getByRole("button", { name: "この見た目にする" }).click();
    await expect(wardrobe(page).getByRole("status")).toHaveText("保存した");
    const look = { skinId: lines, parts: {}, colours: [{ id: "line", hex: "#cc3344" }] };
    expect(await worn(request)).toEqual(look);
  });

  test("shows on the map in the colours it is worn in, and after a reload", async ({
    page,
    request,
  }) => {
    await wear(request, { skinId: lines, parts: {}, colours: [{ id: "line", hex: "#cc3344" }] });

    await page.goto("/");
    const player = page.getByRole("region", { name: "マップ" }).locator("[data-player]");
    await expect(player.locator("svg path")).toHaveCount(1);
    await expect(player.locator("svg rect")).toHaveCount(0);
    await expect(player.locator("svg path")).toHaveCSS("stroke", "rgb(204, 51, 68)");
    await page.reload();
    await expect(player.locator("svg path")).toHaveCount(1);
    await expect(page.locator("[data-tile] > [data-player]")).toHaveCount(1);
  });

  test("has a picture among the skins to wear, and can be found by its shape", async ({ page }) => {
    await page.goto("/#/look");
    const picture = wardrobe(page).locator(`[data-shelf] [data-skin-id="${lines}"]`);
    await expect(picture.locator("svg path")).toHaveCount(1);

    // Until something is drawn on the pad, no picture says how alike it is.
    const likeness = wardrobe(page).locator(`[data-shelf] li:has([data-skin-id="${lines}"])`);
    await expect(likeness.locator("[data-likeness]")).toHaveCount(0);
    // One line across, which is all this skin is.
    const pad = wardrobe(page).getByRole("img", { name: "探す形を描く欄" });
    await drawLines(page, pad, [
      [
        [0.1, 0.5],
        [0.9, 0.5],
      ],
    ]);
    await expect(likeness.locator("[data-likeness]")).toHaveText(/^近さ [01]\.\d\d$/);

    await picture.click();
    await expect(wardrobe(page).getByLabel("着るスキン")).toHaveValue(lines);
  });
});
