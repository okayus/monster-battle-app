/**
 * The pen editor, driven the way a person would: a mouse or a pen on the
 * sheet, typing in the fields — and what is drawn there, worn and fought with.
 *
 * The sheet is addressed in fractions of its width and height (`drawLines`),
 * and a stroke is stored in units of the canvas: a line through (0.5, 0.25)
 * passes through (512, 256). What has been drawn is read off the page as
 * `<path>` elements: one for each stroke, in the group of the part it is on.
 * Dots are read off it as `<rect>` elements: one for each rectangle the dots
 * of a stroke were merged into.
 */

import { expect, test } from "@playwright/test";
import type { APIRequestContext, Locator, Page } from "@playwright/test";

import {
  CREATURE_SLOTS,
  DEFAULT_LOOK,
  POND_GRASS,
  RIG_SLOTS,
  arena,
  closeArenas,
  drawBars,
  drawLines,
  drawStrokes,
  drawWithPen,
  dressSpecies,
  failOnPageErrors,
  rest,
  standAt,
  visit,
  wear,
  worn,
} from "./helpers.js";
import type { Opponent, PaletteEntry, Press, Spot } from "./helpers.js";

const RUN = Date.now().toString(36);

/** The sheet is this many units across and down, whatever its size on screen. */
const CANVAS = 1024;

/** A rig's canvas has this many dots across and down, and a dot is this many units wide. */
const DOTS = 32;
const DOT = CANVAS / DOTS;

/** The species of the monster a new player is given. */
const STARTER_SPECIES = "moss";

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
/**
 * Straight across with a pen: lightly at both ends, and hard in the middle.
 * A quarter and three quarters are the same number however coarsely the
 * browser keeps a pressure, and make whole, even widths of the widest nib:
 * 22 and 50 of 64.
 */
const SWELL: Press[] = [
  [0.3, 0.5, 0.25],
  [0.5, 0.5, 0.75],
  [0.7, 0.5, 0.25],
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

/** The dots on the part being drawn on, as the rectangles they are merged into. */
function paintedDots(page: Page): Locator {
  return editor(page).locator("[data-drawing] rect");
}

/** The middle of a dot, as a place on the sheet: where a pointer on that dot would be. */
function dotAt(column: number, row: number): Spot {
  return [(column + 0.5) / DOTS, (row + 0.5) / DOTS];
}

/**
 * What each rectangle of dots is, as `colour:column,row,across,down`: the
 * palette name its paint asks for, and where it is, counted in dots.
 */
async function placesOf(rects: Locator): Promise<string[]> {
  return rects.evaluateAll(
    (all, unit) =>
      all.map((rect) => {
        const colour = /--c-([a-z0-9-]+)/.exec(rect.getAttribute("fill") ?? "")?.[1] ?? "?";
        const place = ["x", "y", "width", "height"].map(
          (name) => Number(rect.getAttribute(name)) / unit,
        );
        return `${colour}:${place.join()}`;
      }),
    DOT,
  );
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

/** The buttons that choose the part to draw on: one for each part of the rig in hand. */
function partButtons(page: Page): Locator {
  return editor(page).getByRole("group", { name: "パーツ" }).getByRole("button");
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

/** How far the inside of a path reaches across the canvas and down it, in its units. */
async function reachOf(path: Locator): Promise<{ across: number; down: number }> {
  return path.evaluate((element) => {
    const box = (element as SVGGraphicsElement).getBBox();
    return { across: box.width, down: box.height };
  });
}

/** How far around the pointer the eraser reaches, in units of the canvas: ten pixels of the screen. */
async function eraserReach(page: Page): Promise<number> {
  const box = await sheet(page).boundingBox();
  if (box === null) throw new Error("the sheet is not on screen");
  return (10 * CANVAS) / box.width;
}

/** What is pressed in each group of the editor's buttons, by what a button is called. */
async function pressed(page: Page): Promise<string[]> {
  return editor(page)
    .locator('button[aria-pressed="true"]')
    .evaluateAll((all) =>
      all.map((button) => button.getAttribute("aria-label") ?? button.textContent ?? ""),
    );
}

/** Where the browser keeps the drawing in progress. */
const KEPT = "mba:pen-draft";

/** A skin has this much room, in bytes of JSON. */
const ROOM = 64 * 1024;

type Line = { kind: "line"; colour: number; width: number; points: number[] };

/** The skin a drawing in progress is kept as: a person, with these lines on the body. */
function keptSkin(body: readonly Line[], palette: readonly PaletteEntry[]): object {
  const parts = RIG_SLOTS.map((slot) => ({ slot, strokes: slot === "body" ? body : [] }));
  return { formatVersion: 2, name: "-", rig: "humanoid", palette, parts };
}

/**
 * Has the browser keep a drawing in progress, the way the editor does: the
 * skin, and beside it the name typed so far and what is in hand. The page
 * finds it when it is opened next.
 */
async function keep(
  page: Page,
  body: readonly Line[],
  palette: readonly PaletteEntry[] = LINE_PALETTE,
): Promise<void> {
  const text = JSON.stringify({
    name: "",
    skin: keptSkin(body, palette),
    slot: "body",
    tool: "pen",
    erasing: false,
    colour: 1,
    width: 16,
  });
  await page.evaluate(({ key, kept }) => window.localStorage.setItem(key, kept), {
    key: KEPT,
    kept: text,
  });
}

/** As many lines as a skin has room for, the last one as long as still fits. */
function linesToTheBrim(): Line[] {
  const zigzag = (count: number, y: number): Line => ({
    kind: "line",
    colour: 1,
    width: 16,
    points: Array.from({ length: count }, (_, i) => [i, i % 2 === 0 ? y : y + 40]).flat(),
  });
  const fits = (lines: readonly Line[]) =>
    new TextEncoder().encode(JSON.stringify(keptSkin(lines, LINE_PALETTE))).length <= ROOM;
  const lines: Line[] = [];
  for (let y = 100; fits([...lines, zigzag(500, y)]); y += 50) lines.push(zigzag(500, y));
  let last = 0;
  while (fits([...lines, zigzag(last + 1, 950)])) last += 1;
  if (last > 0) lines.push(zigzag(last, 950));
  return lines;
}

/**
 * Loads the page again, as for someone who closed it and came back.
 *
 * The editor has the browser keep the drawing in an effect, after a change.
 * A frame and a task later, every effect of the change before has run.
 */
async function reopen(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done))),
  );
  await page.reload();
  await sheet(page).waitFor();
}

function wardrobe(page: Page): Locator {
  return page.getByRole("region", { name: "きがえ" });
}

/**
 * The `transform` of each of some elements, in every frame the page draws for
 * a while: null where an element has none, or is not there.
 *
 * Read inside the page, frame by frame. A stride is over in half a second,
 * and a question asked from out here now and then could miss all of it.
 */
async function framesOf(
  page: Page,
  selectors: readonly string[],
  ms: number,
): Promise<(string | null)[][]> {
  return page.evaluate(
    ({ selectors, ms }: { selectors: string[]; ms: number }) =>
      new Promise<(string | null)[][]>((resolve) => {
        const frames: (string | null)[][] = [];
        const start = performance.now();
        const look = (now: number): void => {
          frames.push(
            selectors.map(
              (selector) => document.querySelector(selector)?.getAttribute("transform") ?? null,
            ),
          );
          if (now - start < ms) requestAnimationFrame(look);
          else resolve(frames);
        };
        requestAnimationFrame(look);
      }),
    { selectors: [...selectors], ms },
  );
}

/** The six numbers of a `transform` that `framesOf` read. No transform moves nothing. */
function matrixIn(transform: string | null): number[] {
  if (transform === null) return [1, 0, 0, 1, 0, 0];
  return transform.slice("matrix(".length, -1).split(" ").map(Number);
}

/** How far a transform turns what it moves, in degrees, clockwise. */
function turnIn(transform: string | null): number {
  const [a = 1, b = 0] = matrixIn(transform);
  return (Math.atan2(b, a) * 180) / Math.PI;
}

/** Where a transform puts a point of the canvas. */
function movedBy(transform: string | null, [x, y]: Spot): Spot {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = matrixIn(transform);
  return [a * x + c * y + e, b * x + d * y + f];
}

/** The swings in a run of turns, in the order they came: "+" clockwise, "-" the other way. */
function swingsIn(turns: readonly number[]): string {
  let swings = "";
  for (const turn of turns) {
    if (Math.abs(turn) < 5) continue;
    const way = turn > 0 ? "+" : "-";
    if (!swings.endsWith(way)) swings += way;
  }
  return swings;
}

/** What a monster's body turns about: the ground under it. */
const MONSTER_FOOT: Spot = [512, 922];

/**
 * What a figure drawn to the monster's rig is seen doing in one frame, from
 * where its body is. A blow struck takes the body far forward, and a blow
 * taken tips it back. Nothing else that rig does comes near either.
 */
function doing(body: string | null): "strikes" | "flinches" | null {
  if (movedBy(body, MONSTER_FOOT)[0] - MONSTER_FOOT[0] > 50) return "strikes";
  if (turnIn(body) < -5) return "flinches";
  return null;
}

function fight(page: Page): Locator {
  return page.getByRole("region", { name: "バトル" });
}

function moves(page: Page): Locator {
  return fight(page).getByRole("group", { name: "技" }).getByRole("button");
}

/** The body of each of the two monsters in a battle: the player's, and then the one it fights. */
const BODIES = ["こちら", "あいて"].map(
  (side) => `[role="group"][aria-label="${side}"] g[data-part="body"]`,
);

/** What changes in an element and under it over a while, as `kind:tag:attribute`, each once. */
async function changesIn(element: Locator, ms: number): Promise<string[]> {
  return element.evaluate(
    (root, ms) =>
      new Promise<string[]>((resolve) => {
        const seen = new Set<string>();
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            const tag = record.target instanceof Element ? record.target.tagName : "#text";
            seen.add(`${record.type}:${tag}:${record.attributeName ?? ""}`);
          }
        });
        observer.observe(root, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
        setTimeout(() => {
          observer.disconnect();
          resolve([...seen].sort());
        }, ms);
      }),
    ms,
  );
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

  test("draws a line as wide at each place as the pen was pressed there", async ({ page }) => {
    await choice(page, "色", "あか").click();
    await choice(page, "太さ", "太さ64").click();
    await drawWithPen(page, sheet(page), SWELL);

    await expect(strokes(page)).toHaveCount(1);
    // An outline that is filled in, and not a line of one width.
    expect(await strokes(page).getAttribute("stroke-width")).toBeNull();
    await expect(strokes(page)).toHaveAttribute("fill", /--c-color-1/);
    const { across, down } = await reachOf(strokes(page));
    // Pressed three quarters of the way in the middle: 50 of the 64 in hand.
    expect(down).toBe(50);
    // A quarter of the way at both ends: 22 wide there, so 11 past each end of where the pen went.
    expect(Math.abs(across - 0.4 * CANVAS - 22)).toBeLessThanOrEqual(2 * (await slackOf(page)));
  });

  test("shows the line under the pen as it will be drawn, and draws none until it is lifted", async ({
    page,
  }) => {
    await choice(page, "色", "あか").click();
    await choice(page, "太さ", "太さ64").click();
    let shown = "";
    await drawWithPen(page, sheet(page), SWELL, async () => {
      const under = sheet(page).locator("path");
      await expect(under).toHaveCount(1);
      await expect(under).toHaveAttribute("fill", "#e2553f");
      shown = (await under.getAttribute("d")) ?? "";
      await expect(strokes(page)).toHaveCount(0);
    });
    // Three points have none to thin out: the stroke is the outline that was under the pen.
    await expect(strokes(page)).toHaveAttribute("d", shown);
  });

  test("draws a line of one width with a pen, with the narrowest width in hand", async ({
    page,
  }) => {
    await choice(page, "太さ", "太さ8").click();
    await drawWithPen(page, sheet(page), SWELL);
    await expect(strokes(page)).toHaveCount(1);
    // However it is pressed, the pen draws no narrower and no wider than that: a line.
    await expect(strokes(page)).toHaveAttribute("stroke-width", "8");
  });

  test("saves a line drawn with a pen as its points, and how wide it is at each", async ({
    page,
    request,
  }) => {
    await choice(page, "太さ", "太さ64").click();
    await drawWithPen(page, sheet(page), SWELL);
    await editor(page).getByLabel("スキンの名前").fill("テストの筆");
    await saveButton(page).click();
    await expect(page).toHaveURL(/#\/pen\/[0-9a-f-]+$/);
    const id = page.url().split("#/pen/")[1] ?? "";

    const source = (await (await request.get(`/api/skins/${id}/source`)).json()) as {
      parts: { slot: string; strokes: { kind: string; widths?: number[] }[] }[];
    };
    const body = source.parts.find((part) => part.slot === "body")?.strokes ?? [];
    // Widths in whole units of the canvas, and not what the pen reported.
    expect(body.map((stroke) => [stroke.kind, stroke.widths])).toEqual([["brush", [22, 50, 22]]]);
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

  test("paints a dot for each square of the grid the pointer went over", async ({ page }) => {
    await choice(page, "どうぐ", "ドット").click();
    // A press with no drag is one dot.
    await drawLines(page, sheet(page), [[dotAt(10, 20)]]);
    await expect.poll(() => placesOf(paintedDots(page))).toEqual(["line:10,20,1,1"]);

    // Two reports of the mouse, three dots apart: the dots between them are painted as well.
    // They join the stroke the first dot is in, whose rectangles are read row by row.
    await drawLines(page, sheet(page), [[dotAt(4, 8), dotAt(7, 8)]]);
    const both = ["line:4,8,4,1", "line:10,20,1,1"];
    await expect.poll(() => placesOf(paintedDots(page))).toEqual(both);
  });

  test("repaints a dot in another colour, and not in both", async ({ page }) => {
    await choice(page, "どうぐ", "ドット").click();
    await drawLines(page, sheet(page), [[dotAt(5, 8)]]);
    await choice(page, "色", "きいろ").click();
    await drawLines(page, sheet(page), [[dotAt(5, 8)]]);
    // The dot is the new colour, and is not the old one underneath as well.
    await expect.poll(() => placesOf(paintedDots(page))).toEqual(["color-2:5,8,1,1"]);
  });

  test("shows the dots the pointer has been on under it, and paints none until it is lifted", async ({
    page,
  }) => {
    await choice(page, "どうぐ", "ドット").click();
    await sheet(page).evaluate((element) => element.scrollIntoView({ block: "center" }));
    const box = await sheet(page).boundingBox();
    if (box === null) throw new Error("the sheet is not on screen");
    const y = box.y + box.height * dotAt(4, 12)[1];
    await page.mouse.move(box.x + box.width * dotAt(4, 12)[0], y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * dotAt(6, 12)[0], y);
    await expect(sheet(page).locator("[data-under-pen] rect")).toHaveCount(3);
    await expect(paintedDots(page)).toHaveCount(0);
    await page.mouse.up();
  });

  test("keeps the dot pen in hand when a colour is picked, also after the eraser", async ({
    page,
  }) => {
    const dotPen = choice(page, "どうぐ", "ドット");
    const eraser = choice(page, "どうぐ", "けしゴム");
    await dotPen.click();
    await choice(page, "色", "あか").click();
    await expect(dotPen).toHaveAttribute("aria-pressed", "true");

    // The eraser is taken up beside the dot pen, and not in its place…
    await eraser.click();
    await expect(eraser).toHaveAttribute("aria-pressed", "true");
    // …so picking a colour puts the eraser down for the dot pen again.
    await choice(page, "色", "きいろ").click();
    await expect(dotPen).toHaveAttribute("aria-pressed", "true");
  });

  test("saves dots as the dots they are, and opens them again to be painted on", async ({
    page,
    request,
  }) => {
    await drawLines(page, sheet(page), [ACROSS]);
    await choice(page, "どうぐ", "ドット").click();
    await drawLines(page, sheet(page), [[dotAt(4, 8), dotAt(7, 8)]]);

    await editor(page).getByLabel("スキンの名前").fill("テストのドット");
    await saveButton(page).click();
    await expect(page).toHaveURL(/#\/pen\/[0-9a-f-]+$/);
    const id = page.url().split("#/pen/")[1] ?? "";

    // What the server stored is the line, and after it the dots, by column and row.
    const source = (await (await request.get(`/api/skins/${id}/source`)).json()) as {
      parts: { slot: string; strokes: { kind: string }[] }[];
    };
    const body = source.parts.find((one) => one.slot === "body");
    expect(body?.strokes).toEqual([
      expect.objectContaining({ kind: "line" }),
      { kind: "dots", colour: 1, cells: [4, 8, 5, 8, 6, 8, 7, 8] },
    ]);

    // Opened again from the server's copy, they are dots still: one more beside them joins them.
    await editor(page).getByRole("button", { name: "新しく描く" }).click();
    await editor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(paintedDots(page)).toHaveCount(0);
    const saved = page.getByRole("region", { name: "保存されたスキン" });
    await saved.getByRole("button", { name: "このスキンをエディタで開く" }).click();
    await expect(paintedDots(page).first()).toBeAttached();
    await choice(page, "どうぐ", "ドット").click();
    await drawLines(page, sheet(page), [[dotAt(8, 8)]]);
    await expect.poll(() => placesOf(paintedDots(page))).toEqual(["line:4,8,5,1"]);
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

  test("shows the finished character walking, standing, or still", async ({ page }) => {
    await drawLines(page, sheet(page), [ACROSS]);
    const leg = '[data-preview] g[data-part="leg-l"]';
    const body = '[data-preview] g[data-part="body"]';

    // It walks until told otherwise: a leg swings one way, and then the other.
    await expect(choice(page, "うごき", "あるく")).toHaveAttribute("aria-pressed", "true");
    const walking = (await framesOf(page, [leg], 1000)).map(([at]) => turnIn(at ?? null));
    expect(swingsIn(walking)).toMatch(/\+-|-\+/);

    // Standing, it breathes: the body moves, and the legs hang as they were drawn.
    await choice(page, "うごき", "とまる").click();
    await expect(choice(page, "うごき", "とまる")).toHaveAttribute("aria-pressed", "true");
    const standing = await framesOf(page, [leg, body], 400);
    expect(standing.every(([at]) => turnIn(at ?? null) === 0)).toBe(true);
    expect(new Set(standing.map(([, at]) => at)).size).toBeGreaterThan(2);

    // Still, no part is moved: the picture is the drawing as it stands.
    await choice(page, "うごき", "うごかさない").click();
    await expect(editor(page).locator("[data-preview] g[data-part]")).toHaveCount(RIG_SLOTS.length);
    await expect(editor(page).locator("[data-preview] g[transform]")).toHaveCount(0);
  });

  test("marks the point the part being drawn on turns about", async ({ page }) => {
    const mark = editor(page).locator("[data-guides] [data-pivot]");
    const pivotOf = async (): Promise<Spot> => [
      Number(await mark.getAttribute("cx")),
      Number(await mark.getAttribute("cy")),
    ];
    const body = await pivotOf();

    await choice(page, "パーツ", "うで（左）").click();
    await expect(mark).toHaveCount(1);
    const arm = await pivotOf();
    expect(arm).not.toEqual(body);

    // The sheet stays as it is drawn on, while the picture beside it walks:
    // the part under the pen, and the five that show through.
    const onTheSheet = editor(page).locator("[data-drawing] g, [data-ghost] g");
    await expect(onTheSheet).toHaveCount(RIG_SLOTS.length);
    await expect(editor(page).locator("[data-drawing] g[transform]")).toHaveCount(0);
    await expect(editor(page).locator("[data-ghost] g[transform]")).toHaveCount(0);

    // While the character walks, the arm goes round that point and the body
    // carries the point along: the arm and the body put it in the same place,
    // in every frame. A point further down the arm, they do not.
    const frames = await framesOf(
      page,
      ['[data-preview] g[data-part="arm-l"]', '[data-preview] g[data-part="body"]'],
      800,
    );
    const hand: Spot = [arm[0], arm[1] + 100];
    let pivotApart = 0;
    let handApart = 0;
    for (const [byArm = null, byBody = null] of frames) {
      const [px, py] = movedBy(byArm, arm);
      const [qx, qy] = movedBy(byBody, arm);
      pivotApart = Math.max(pivotApart, Math.hypot(px - qx, py - qy));
      const [hx, hy] = movedBy(byArm, hand);
      const [ix, iy] = movedBy(byBody, hand);
      handApart = Math.max(handApart, Math.hypot(hx - ix, hy - iy));
    }
    expect(pivotApart).toBeLessThan(0.5);
    expect(handApart).toBeGreaterThan(10);
  });

  test("offers another rig at one press, while nothing is drawn", async ({ page }) => {
    await expect(choice(page, "かたち", "ひとがた")).toHaveAttribute("aria-pressed", "true");

    // Nothing is drawn, so there is nothing to ask about: the sheet is the
    // other rig's at once.
    await choice(page, "かたち", "いきもの").click();
    await expect(partButtons(page)).toHaveText(["からだ", "かお", "つの・みみ"]);
    // A monster's body turns about the ground under it. A person's does not.
    const mark = editor(page).locator("[data-guides] [data-pivot]");
    await expect(mark).toHaveAttribute("cy", String(MONSTER_FOOT[1]));
  });

  test("asks before it throws a drawing away for another rig, and can be told not to", async ({
    page,
  }) => {
    const sure = editor(page).getByRole("button", { name: "本当に全部消す" });
    await drawLines(page, sheet(page), [ACROSS]);
    await expect(strokes(page)).toHaveCount(1);

    // There is something to lose now, so asking for the other rig only asks back.
    await choice(page, "かたち", "いきもの").click();
    await expect(partButtons(page)).toHaveCount(RIG_SLOTS.length);
    await editor(page).getByRole("button", { name: "やめる" }).click();
    await expect(sure).toHaveCount(0);
    await expect(strokes(page)).toHaveCount(1);

    // Asked again and told to go on, it starts a drawing on the rig asked for.
    await choice(page, "かたち", "いきもの").click();
    await sure.click();
    await expect(partButtons(page)).toHaveText(["からだ", "かお", "つの・みみ"]);
  });

  test("shows the finished monster striking a blow, and taking one", async ({ page }) => {
    await choice(page, "かたち", "いきもの").click();
    await drawLines(page, sheet(page), [ACROSS]);
    const body = '[data-preview] g[data-part="body"]';

    await choice(page, "うごき", "こうげき").click();
    const striking = (await framesOf(page, [body], 800)).map(([at]) => doing(at ?? null));
    expect(striking).toContain("strikes");

    await choice(page, "うごき", "やられ").click();
    const flinching = (await framesOf(page, [body], 800)).map(([at]) => doing(at ?? null));
    expect(flinching).toContain("flinches");
  });

  test("saves a monster, and opens it again on the rig it was drawn to", async ({ page }) => {
    await choice(page, "かたち", "いきもの").click();
    await drawLines(page, sheet(page), [ACROSS]);
    await choice(page, "パーツ", "つの・みみ").click();
    await drawLines(page, sheet(page), [HIGHER]);
    await editor(page).getByLabel("スキンの名前").fill("テストのいきもの");
    await saveButton(page).click();
    await expect(page).toHaveURL(/#\/pen\/[0-9a-f-]+$/);

    // With an empty sheet for a person in its place, the monster is opened
    // again from the server's copy.
    await editor(page).getByRole("button", { name: "新しく描く" }).click();
    await editor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await choice(page, "かたち", "ひとがた").click();
    const saved = page.getByRole("region", { name: "保存されたスキン" });
    await saved.getByRole("button", { name: "このスキンをエディタで開く" }).click();
    await expect(choice(page, "かたち", "いきもの")).toHaveAttribute("aria-pressed", "true");
    await expect(finished(page, "top")).toHaveCount(1);
  });

  test("keeps the drawing while another screen is open", async ({ page }) => {
    await drawLines(page, sheet(page), [ACROSS]);
    await page.getByRole("navigation").getByRole("link", { name: "マップ" }).click();
    await expect(page.getByRole("region", { name: "マップ" })).toBeVisible();
    await page.getByRole("navigation").getByRole("link", { name: "ペンエディタ" }).click();
    await expect(strokes(page)).toHaveCount(1);
  });

  test("is there when the page is opened again: the drawing, its name, and what was in hand", async ({
    page,
  }) => {
    await choice(page, "パーツ", "あたま").click();
    await choice(page, "太さ", "太さ32").click();
    await choice(page, "どうぐ", "ぬる").click();
    await choice(page, "色", "あか").click();
    await drawLines(page, sheet(page), [TRIANGLE]);
    await editor(page).getByLabel("スキンの名前").fill("テストの描きかけ");

    await reopen(page);
    await expect(finished(page, "head")).toHaveCount(1);
    await expect(editor(page).getByLabel("スキンの名前")).toHaveValue("テストの描きかけ");
    // The movement the finished picture is shown in is not part of the drawing.
    await expect
      .poll(() => pressed(page))
      .toEqual(["ひとがた", "あたま", "ぬる", "太さ32", "あか", "あるく"]);
  });

  test("is not there again once a new drawing was begun in its place", async ({ page }) => {
    await drawLines(page, sheet(page), [ACROSS]);
    await editor(page).getByRole("button", { name: "新しく描く" }).click();
    await editor(page).getByRole("button", { name: "本当に全部消す" }).click();

    await reopen(page);
    await expect(strokes(page)).toHaveCount(0);
  });

  test("opens on what the browser kept only if that is a drawing", async ({ page }) => {
    const line: Line = { kind: "line", colour: 1, width: 16, points: [300, 500, 700, 500] };
    await keep(page, [line]);
    await reopen(page);
    await expect(strokes(page)).toHaveCount(1);

    // The same line, in a colour that is not written the way a skin's are. It
    // would be put in the page's CSS as it is.
    await keep(page, [line], [{ id: "line", hex: "red" }]);
    await reopen(page);
    await expect(strokes(page)).toHaveCount(0);
  });

  test("opens, and says the drawing is not kept, in a browser that keeps nothing", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get: () => {
          throw new DOMException("denied", "SecurityError");
        },
      });
    });
    await page.reload();
    await sheet(page).waitFor();

    await drawLines(page, sheet(page), [ACROSS]);
    await expect(
      editor(page)
        .getByRole("alert")
        .filter({ hasText: "このブラウザは、いまの絵を覚えておけない" }),
    ).toBeVisible();
  });

  test("says a drawing is too large to be kept, and has the one from before when opened again", async ({
    page,
  }) => {
    const lines = linesToTheBrim();
    await keep(page, lines);
    await reopen(page);

    // One line more than there is room for.
    await drawLines(page, sheet(page), [ACROSS]);
    await expect(
      editor(page).getByRole("alert").filter({ hasText: "多すぎて、いまの絵を覚えておけない" }),
    ).toBeVisible();

    await reopen(page);
    await expect(strokes(page)).toHaveCount(lines.length);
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
  let monster = "";
  let dotted = "";
  let brushed = "";
  let dots = "";
  let otherDots = "";
  const linesName = `せんのスキン-${RUN}`;
  const dotsName = `ドットのスキン-${RUN}`;

  test.beforeAll(async ({ request }) => {
    lines = await drawStrokes(request, linesName, LINE_PALETTE);
    monster = await drawStrokes(request, `せんのいきもの-${RUN}`, LINE_PALETTE, "creature");
    // A row of eight dots across the body, in the palette's second colour, and no line.
    const cells = [12, 13, 14, 15, 16, 17, 18, 19].flatMap((column) => [column, 16]);
    const row = { kind: "dots", colour: 2, cells };
    dotted = await drawStrokes(request, `リグのドット-${RUN}`, LINE_PALETTE, "humanoid", [row]);
    // A line across the body that is 8 wide where it begins, and 64 wide where it ends.
    const taper = { kind: "brush", colour: 1, points: [300, 500, 700, 500], widths: [8, 64] };
    brushed = await drawStrokes(request, `リグのふで-${RUN}`, LINE_PALETTE, "humanoid", [taper]);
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

  test.afterAll(async ({ request }) => {
    await closeArenas(request);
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

  test("stands on the map, walks one stride for a step, and stands again", async ({
    page,
    request,
  }) => {
    await wear(request, { skinId: lines, parts: {}, colours: [] });
    await standAt(request, 2, 1);
    await page.goto("/");
    const map = page.getByRole("region", { name: "マップ" });
    const leg = '[data-player] g[data-part="leg-l"]';
    const body = '[data-player] g[data-part="body"]';
    await expect(map.locator(body)).toHaveAttribute("transform", /^matrix\(/);

    // Standing, it breathes: the body moves, and the legs hang as they were drawn.
    const standing = await framesOf(page, [leg, body], 400);
    expect(standing.every(([at]) => turnIn(at ?? null) === 0)).toBe(true);
    expect(new Set(standing.map(([, at]) => at)).size).toBeGreaterThan(2);

    // One step is one stride: the leg swings one way, then the other, and
    // comes to rest. Watching starts before the key goes down.
    const watching = framesOf(page, [leg], 1500);
    await page.keyboard.press("ArrowRight");
    const turns = (await watching).map(([at]) => turnIn(at ?? null));
    await expect(map.getByText("現在地:")).toContainText("(3, 1)");
    expect(swingsIn(turns)).toBe("+-");
    expect(turns[turns.length - 1]).toBe(0);

    // A step into a tree goes nowhere, and is no stride.
    const blocked = framesOf(page, [leg], 600);
    await page.keyboard.press("ArrowUp");
    expect((await blocked).every(([at]) => turnIn(at ?? null) === 0)).toBe(true);
  });

  test("breathes where it is shown standing, by moving its parts and nothing else", async ({
    page,
    request,
  }) => {
    await wear(request, { skinId: lines, parts: {}, colours: [] });

    await page.goto("/#/look");
    const preview = wardrobe(page).locator("[data-look] svg");
    await expect(preview.locator("g[transform]")).toHaveCount(RIG_SLOTS.length);
    // The strokes are not drawn again for each frame, and nothing is taken
    // out or put in: the transform of a part is all that changes.
    expect(await changesIn(preview, 500)).toEqual(["attributes:g:transform"]);
    // The pictures to choose from stay as they are. There can be many of them.
    const picture = wardrobe(page).locator(`[data-shelf] [data-skin-id="${lines}"]`);
    await expect(picture.locator("svg path")).toHaveCount(1);
    await expect(picture.locator("g[transform]")).toHaveCount(0);

    // Under the editor, where the server's copy is shown.
    await page.goto(`/#/pen/${lines}`);
    const saved = page.getByRole("region", { name: "保存されたスキン" }).locator("svg");
    await expect(saved.locator("g[transform]")).toHaveCount(RIG_SLOTS.length);
    expect(await changesIn(saved, 300)).toEqual(["attributes:g:transform"]);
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

  test("is drawn on the map in the dots it was painted in, side by side as one", async ({
    page,
    request,
  }) => {
    await wear(request, { skinId: dotted, parts: {}, colours: [] });
    await page.goto("/");
    const player = page.getByRole("region", { name: "マップ" }).locator("[data-player]");
    const row = player.locator('g[data-part="body"] rect');
    // One rectangle for the row of eight dots: they were merged when the skin was saved.
    await expect.poll(() => placesOf(row)).toEqual(["skin:12,16,8,1"]);
    await expect(row).toHaveAttribute("shape-rendering", "crispEdges");
  });

  test("can be found by its shape when it is painted in dots", async ({ page }) => {
    await page.goto("/#/look");
    const likeness = wardrobe(page).locator(`[data-shelf] li:has([data-skin-id="${dotted}"])`);
    await expect(likeness).toBeVisible();
    const pad = wardrobe(page).getByRole("img", { name: "探す形を描く欄" });
    await drawLines(page, pad, [
      [
        [0.1, 0.5],
        [0.9, 0.5],
      ],
    ]);
    await expect(likeness.locator("[data-likeness]")).toHaveText(/^近さ [01]\.\d\d$/);
  });

  /** The skin painted in dots, opened in the pen editor from the server's copy of it. */
  async function openDotted(page: Page): Promise<void> {
    await page.goto(`/#/pen/${dotted}`);
    const saved = page.getByRole("region", { name: "保存されたスキン" });
    await saved.getByRole("button", { name: "このスキンをエディタで開く" }).click();
    await expect(paintedDots(page).first()).toBeAttached();
  }

  test("has the grid over it in the pen editor while the pointer goes by its squares", async ({
    page,
  }) => {
    await openDotted(page);
    const grid = editor(page).locator("[data-guides] [data-grid]");
    // Not with the pen in hand, though the part being drawn on has dots.
    await expect(grid).toHaveCount(0);
    // With the dot pen: a line between each two dots, across and down.
    await choice(page, "どうぐ", "ドット").click();
    await expect(grid.locator("line")).toHaveCount(2 * (DOTS - 1));
    // With the eraser, on a part that has dots for it to clear, and on no other.
    await choice(page, "どうぐ", "けしゴム").click();
    await expect(grid).toHaveCount(1);
    await choice(page, "パーツ", "あたま").click();
    await expect(grid).toHaveCount(0);
  });

  test("has its dots rubbed out one at a time, where the eraser went", async ({ page }) => {
    await openDotted(page);
    await choice(page, "どうぐ", "けしゴム").click();
    // The eraser clears the dot it is on, and no other.
    await drawLines(page, sheet(page), [[dotAt(19, 16)]]);
    await expect.poll(() => placesOf(paintedDots(page))).toEqual(["skin:12,16,7,1"]);
    // Dragged over two, it clears both. Where there is no dot, it clears nothing…
    await drawLines(page, sheet(page), [[dotAt(17, 16), dotAt(18, 16)], [dotAt(4, 4)]]);
    await expect.poll(() => placesOf(paintedDots(page))).toEqual(["skin:12,16,5,1"]);
    // …and leaves nothing to take back: one step back is the lift that cleared two.
    await page.keyboard.press("Control+z");
    await expect.poll(() => placesOf(paintedDots(page))).toEqual(["skin:12,16,7,1"]);
  });

  test("has its brush rubbed out where the eraser is on its width, and not where it is only near", async ({
    page,
  }) => {
    await page.goto(`/#/pen/${brushed}`);
    const saved = page.getByRole("region", { name: "保存されたスキン" });
    await saved.getByRole("button", { name: "このスキンをエディタで開く" }).click();
    await expect(strokes(page)).toHaveCount(1);
    await choice(page, "どうぐ", "けしゴム").click();

    // 20 further below the middle of the line than the eraser reaches. Near its narrow end
    // the line is 7 to a side, and near its wide end 29.
    const below = (500 + (await eraserReach(page)) + 20) / CANVAS;
    await drawLines(page, sheet(page), [[[340 / CANVAS, below]]]);
    await expect(strokes(page)).toHaveCount(1);
    await drawLines(page, sheet(page), [[[660 / CANVAS, below]]]);
    await expect(strokes(page)).toHaveCount(0);
  });

  /**
   * Into a battle between two monsters drawn in lines, the way a player gets
   * there. The player's species and the opponent's are given the monster's
   * look for as long as it takes to begin: a battle keeps the looks it began
   * with.
   */
  async function startFight(
    page: Page,
    request: APIRequestContext,
    opponent: Opponent,
  ): Promise<void> {
    await rest(request);
    const { mapId, speciesId } = await arena(request, opponent);
    const mine = await dressSpecies(request, STARTER_SPECIES, monster);
    const theirs = await dressSpecies(request, speciesId, monster);
    try {
      await visit(request, mapId, POND_GRASS);
      await page.goto("/");
      await page.getByRole("button", { name: "草むらを調べる" }).click();
      await expect(page).toHaveURL(/#\/battles\/[0-9a-f-]+$/);
    } finally {
      await dressSpecies(request, STARTER_SPECIES, mine);
      await dressSpecies(request, speciesId, theirs);
    }
    for (const body of BODIES) await expect(page.locator(body)).toBeAttached();
  }

  test("stands facing its opponent in a battle, and breathes", async ({ page, request }) => {
    await startFight(page, request, "scratcher");

    // The one on the right is turned over, picture and movement both, so that
    // the two face each other.
    const boxes = fight(page).locator("div:has(> svg)");
    const turned = await boxes.evaluateAll((all) => all.map((box) => box.style.transform));
    expect(turned).toEqual(["", "scaleX(-1)"]);

    // Until a move is chosen both stand and breathe, and do nothing else.
    const standing = await framesOf(page, BODIES, 400);
    const distinct = BODIES.map((_, side) => new Set(standing.map((frame) => frame[side])).size);
    expect(Math.min(...distinct)).toBeGreaterThan(2);
    expect(standing.flat().filter((body) => doing(body) !== null)).toEqual([]);
  });

  test("acts out a turn blow by blow: struck and taken, and then the answer", async ({
    page,
    request,
  }) => {
    // An opponent that takes one blow and answers it.
    await startFight(page, request, "scratcher");

    // Watching starts before the move is chosen.
    const watching = framesOf(page, BODIES, 2200);
    await moves(page).first().click();
    const turn = await watching;
    const firstSeen = (side: number, what: "strikes" | "flinches"): number =>
      turn.findIndex((frame) => doing(frame[side] ?? null) === what);
    const order = [
      firstSeen(0, "strikes"),
      firstSeen(1, "flinches"),
      firstSeen(1, "strikes"),
      firstSeen(0, "flinches"),
    ];
    expect(Math.min(...order)).toBeGreaterThanOrEqual(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test("takes the blow that brings it down, and is still from then on", async ({
    page,
    request,
  }) => {
    // An opponent that falls to the first blow.
    await startFight(page, request, "pushover");
    const me = fight(page).getByRole("group", { name: "こちら" });
    const them = fight(page).getByRole("group", { name: "あいて" });

    const watching = framesOf(page, BODIES, 1600);
    await moves(page).first().click();
    const end = await watching;
    await expect(fight(page).getByRole("status")).toHaveText("勝った！");
    expect(end.some((frame) => doing(frame[1] ?? null) === "flinches")).toBe(true);
    // It is still drawn, and no part of it is moved. The one that won goes on breathing.
    const parts = CREATURE_SLOTS.length;
    await expect(them.locator("g[data-part]:not([transform])")).toHaveCount(parts);
    await expect(me.locator("g[data-part][transform]")).toHaveCount(parts);

    // A battle opened after it was over shows the same.
    await page.reload();
    await expect(them.locator("g[data-part]:not([transform])")).toHaveCount(parts);
  });
});
