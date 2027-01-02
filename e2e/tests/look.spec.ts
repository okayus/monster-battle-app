/**
 * What the player wears: chosen on the dressing screen, drawn on the map.
 *
 * The skins these tests wear are bars. Each part of a test skin is one row of
 * one colour, on a row that says which skin and which part it is, so "the hair
 * is the other skin's" can be read off the page as "the hair's bar is on that
 * row":
 *
 *            body  shirt  pants  shoes  hair
 *   skin A     0     1      2      3     4      y of the bar
 *   skin B     8     9     10     11    12
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  DEFAULT_LOOK,
  SLOTS,
  drawBars,
  drawLines,
  failOnPageErrors,
  hold,
  playerOnTheMap,
  rows,
  wear,
  worn,
} from "./helpers.js";
import type { PaletteEntry, Slot, Spot } from "./helpers.js";

/** A's colours, by the part each one paints. `spare` is in the palette and on no cell. */
const PALETTE_A: PaletteEntry[] = [
  { id: "skin", hex: "#e8b98a" },
  { id: "shirt", hex: "#3f7bd6" },
  { id: "pants", hex: "#2f3a56" },
  { id: "shoes", hex: "#7a4a2a" },
  { id: "hair", hex: "#5a3921" },
  { id: "spare", hex: "#00ff00" },
];

/** B paints its hair with a colour A does not have, and shares "skin" with A in another shade. */
const PALETTE_B: PaletteEntry[] = [
  { id: "skin", hex: "#c68642" },
  { id: "shirt", hex: "#ffffff" },
  { id: "pants", hex: "#111111" },
  { id: "shoes", hex: "#333333" },
  { id: "hat", hex: "#aa2200" },
];

const RUN = Date.now().toString(36);

function wardrobe(page: Page): Locator {
  return page.getByRole("region", { name: "きがえ" });
}

/** The colour a part's bar is actually painted in, after CSS has had its say. */
function fill(sprite: Locator, slot: Slot): Locator {
  return sprite.locator(`g[data-part="${slot}"] rect`).first();
}

const ROWS_A = { body: 0, shirt: 1, pants: 2, shoes: 3, hair: 4 };
const ROWS_B = { body: 8, shirt: 9, pants: 10, shoes: 11, hair: 12 };

/** The pictures to choose a skin from. */
function shelf(page: Page): Locator {
  return wardrobe(page).locator("[data-shelf]");
}

/** One skin's picture: a button, with the skin drawn on it. */
function picture(page: Page, skinId: string): Locator {
  return shelf(page).locator(`[data-skin-id="${skinId}"]`);
}

/** The skins in the order their pictures are on the page. */
async function shown(page: Page): Promise<string[]> {
  return shelf(page)
    .locator("[data-skin-id]")
    .evaluateAll((buttons) =>
      buttons.map((button) => (button as HTMLElement).dataset.skinId ?? ""),
    );
}

/**
 * Which of these skins has its picture first. Other tests leave skins behind,
 * of shapes these tests know nothing about, so a test says which skins it is
 * comparing and the rest are not looked at.
 */
async function firstOf(page: Page, ids: readonly string[]): Promise<string | undefined> {
  return (await shown(page)).find((id) => ids.includes(id));
}

function pad(page: Page): Locator {
  return wardrobe(page).getByRole("img", { name: "探す形を描く欄" });
}

/** The skins that ship with the game: one person, and three that are roughly round. */
const PERSON = "player-default";
const ROUND = "species-moss";
const SHIPPED = [PERSON, ROUND, "species-drop", "species-rock"];

/** A ring, as sixteen short straight lines. */
function ring(cx: number, cy: number, r: number): Spot[] {
  return Array.from({ length: 17 }, (_, i): Spot => {
    const angle = (i / 16) * Math.PI * 2;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  });
}

/** The outline of a test skin: five bars, one under another, are a wide flat block. */
const A_FLAT_BLOCK: Spot[][] = [
  [
    [0.05, 0.35],
    [0.95, 0.35],
    [0.95, 0.63],
    [0.05, 0.63],
    [0.05, 0.35],
  ],
];
const A_RING: Spot[][] = [ring(0.5, 0.5, 0.36)];
/** A head, a body, and two legs: four lines. */
const A_PERSON: Spot[][] = [
  ring(0.5, 0.22, 0.13),
  [
    [0.3, 0.4],
    [0.7, 0.4],
    [0.7, 0.68],
    [0.3, 0.68],
    [0.3, 0.4],
  ],
  [
    [0.42, 0.68],
    [0.4, 0.96],
  ],
  [
    [0.58, 0.68],
    [0.6, 0.96],
  ],
];

test.describe("what the player wears", () => {
  let a = "";
  let b = "";

  test.beforeAll(async ({ request }) => {
    a = await drawBars(request, `しましまA-${RUN}`, PALETTE_A, 0);
    b = await drawBars(request, `しましまB-${RUN}`, PALETTE_B, 8);
  });

  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  /** Opens the dressing screen and waits until the look that is worn has been drawn. */
  async function openWardrobe(page: Page): Promise<Locator> {
    await page.goto("/#/look");
    const preview = wardrobe(page).locator("[data-look]");
    await expect(preview.locator("svg rect").first()).toBeAttached();
    return preview;
  }

  async function save(page: Page): Promise<void> {
    await wardrobe(page).getByRole("button", { name: "この見た目にする" }).click();
    await expect(wardrobe(page).getByRole("status")).toHaveText("保存した");
  }

  test("starts as the default skin, drawn on the map where the marker was", async ({ page }) => {
    await page.goto("/");
    const player = await playerOnTheMap(page);

    // All five parts of the skin that ships with the game, each with something on it.
    await expect(player.locator("g[data-part]")).toHaveCount(SLOTS.length);
    for (const slot of SLOTS) {
      await expect(player.locator(`g[data-part="${slot}"] rect`).first()).toBeAttached();
    }
    // It is on a tile, like the marker it replaces: the map tests find the player this way.
    await expect(page.locator("[data-tile] > [data-player]")).toHaveCount(1);
  });

  test("is fetched once, not again for every step", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path === "/api/appearance" || path.startsWith("/api/skins/")) asked.push(path);
    });

    await page.goto("/");
    await playerOnTheMap(page);
    const map = page.getByRole("region", { name: "マップ" });
    for (const key of ["ArrowRight", "ArrowDown", "ArrowUp", "ArrowLeft"]) {
      await page.keyboard.press(key);
    }
    await expect(map.getByRole("status")).toHaveText("保存済み");
    // The marker is a new element on every tile; what it draws must not be.
    await playerOnTheMap(page);
    expect(asked).toEqual(["/api/appearance", "/api/skins/player-default"]);
  });

  test("wears the skin chosen on the dressing screen, on the map and after a reload", async ({
    page,
    request,
  }) => {
    // A saved skin says where it can be worn.
    await page.goto(`/#/skins/${a}`);
    await page
      .getByRole("region", { name: "保存されたスキン" })
      .getByRole("link", { name: "きがえ" })
      .click();
    await expect(page).toHaveURL(/#\/look$/);
    const preview = wardrobe(page).locator("[data-look]");
    await expect(preview.locator("svg rect").first()).toBeAttached();

    await wardrobe(page).getByLabel("着るスキン").selectOption(a);
    await expect.poll(() => rows(preview)).toEqual(ROWS_A);
    // Trying it on is not wearing it: nothing is stored until the button is pressed.
    expect(await worn(request)).toEqual(DEFAULT_LOOK);

    await save(page);
    expect(await worn(request)).toEqual({ skinId: a, parts: {}, colours: [] });

    await wardrobe(page).getByRole("link", { name: "マップ" }).click();
    expect(await rows(await playerOnTheMap(page))).toEqual(ROWS_A);
    await page.reload();
    expect(await rows(await playerOnTheMap(page))).toEqual(ROWS_A);

    // And the dressing screen opens on what is worn now.
    await openWardrobe(page);
    await expect(wardrobe(page).getByLabel("着るスキン")).toHaveValue(a);
  });

  test("stops saying it is saved once something is changed", async ({ page }) => {
    await openWardrobe(page);
    await wardrobe(page).getByLabel("着るスキン").selectOption(a);
    await save(page);
    await wardrobe(page).getByLabel("着るスキン").selectOption(b);
    await expect(wardrobe(page).getByRole("status")).toHaveText("");
  });

  test("does not say a look is saved that was changed while it was on its way", async ({
    page,
    request,
  }) => {
    await openWardrobe(page);
    const letThrough = await hold(page, "PUT", "**/api/appearance");
    const button = wardrobe(page).getByRole("button", { name: /^(この見た目にする|保存中…)$/ });
    await wardrobe(page).getByLabel("着るスキン").selectOption(a);
    await button.click();
    await expect(button).toHaveText("保存中…");
    await wardrobe(page).getByLabel("着るスキン").selectOption(b);
    letThrough();
    // The answer is there once the button can be pressed again.
    await expect(button).toHaveText("この見た目にする");
    await expect(wardrobe(page).getByRole("status")).toHaveText("");
    // What is worn is the look that was sent.
    expect((await worn(request)).skinId).toBe(a);

    // Chosen again, it is what was saved, and is said to be.
    await wardrobe(page).getByLabel("着るスキン").selectOption(a);
    await expect(wardrobe(page).getByRole("status")).toHaveText("保存した");
  });

  test("offers the colours the look is painted with, and no others", async ({ page, request }) => {
    await wear(request, { skinId: a, parts: {}, colours: [] });
    await openWardrobe(page);

    const colours = wardrobe(page).getByRole("group", { name: "色" });
    await expect(colours.locator('input[type="color"]')).toHaveCount(5);
    for (const id of ["skin", "shirt", "pants", "shoes", "hair"]) {
      await expect(colours.getByLabel(`${id} の色`)).toBeVisible();
    }
    // In A's palette, on none of its cells: there would be nothing to see.
    await expect(colours.getByLabel("spare の色")).toHaveCount(0);
  });

  test("dyes a colour, and leaves the skin as it was drawn", async ({ page, request }) => {
    await wear(request, { skinId: a, parts: {}, colours: [] });
    const skinsBefore = ((await (await request.get("/api/skins")).json()) as unknown[]).length;
    const preview = await openWardrobe(page);
    await expect(fill(preview, "hair")).toHaveCSS("fill", "rgb(90, 57, 33)");

    await wardrobe(page).getByLabel("hair の色").fill("#cc3344");
    await expect(fill(preview, "hair")).toHaveCSS("fill", "rgb(204, 51, 68)");
    // Only what is painted with that id changes.
    await expect(fill(preview, "shirt")).toHaveCSS("fill", "rgb(63, 123, 214)");
    // What will be sent is on the screen, and it is a colour, not a drawing.
    await expect(wardrobe(page).locator("[data-recipe]")).toHaveText(
      JSON.stringify({ skinId: a, parts: {}, colours: [{ id: "hair", hex: "#cc3344" }] }),
    );

    await save(page);
    expect((await worn(request)).colours).toEqual([{ id: "hair", hex: "#cc3344" }]);

    // The skin is still the one that was drawn, and it is still the only one.
    const stored = (await (await request.get(`/api/skins/${a}`)).json()) as {
      palette: PaletteEntry[];
    };
    expect(stored.palette).toEqual(PALETTE_A);
    expect(((await (await request.get("/api/skins")).json()) as unknown[]).length).toBe(
      skinsBefore,
    );

    await page.goto("/");
    await expect(fill(await playerOnTheMap(page), "hair")).toHaveCSS("fill", "rgb(204, 51, 68)");
    await page.reload();
    await expect(fill(await playerOnTheMap(page), "hair")).toHaveCSS("fill", "rgb(204, 51, 68)");

    // Back on the dressing screen the colour is the chosen one, until it is given up.
    const again = await openWardrobe(page);
    await expect(wardrobe(page).getByLabel("hair の色")).toHaveValue("#cc3344");
    await wardrobe(page).getByRole("button", { name: "描いた色に戻す" }).click();
    await expect(fill(again, "hair")).toHaveCSS("fill", "rgb(90, 57, 33)");
    await expect(wardrobe(page).getByRole("button", { name: "描いた色に戻す" })).toBeDisabled();
  });

  test("takes a part from another skin, with the colours that part is painted in", async ({
    page,
    request,
  }) => {
    await wear(request, { skinId: a, parts: {}, colours: [] });
    const preview = await openWardrobe(page);
    const parts = wardrobe(page).getByRole("group", { name: "パーツ" });
    const colours = wardrobe(page).getByRole("group", { name: "色" });

    await parts.getByLabel("かみ").selectOption(b);
    // B's hair, on B's row, over everything else of A's.
    await expect.poll(() => rows(preview)).toEqual({ ...ROWS_A, hair: ROWS_B.hair });
    await expect(fill(preview, "hair")).toHaveCSS("fill", "rgb(170, 34, 0)");

    // B's hair is painted with "hat". A's "hair" is not on anything any more.
    await expect(colours.getByLabel("hat の色")).toBeVisible();
    await expect(colours.getByLabel("hair の色")).toHaveCount(0);

    await colours.getByLabel("hat の色").fill("#101010");
    await expect(fill(preview, "hair")).toHaveCSS("fill", "rgb(16, 16, 16)");

    await save(page);
    expect(await worn(request)).toEqual({
      skinId: a,
      parts: { hair: b },
      colours: [{ id: "hat", hex: "#101010" }],
    });

    await page.goto("/");
    const player = await playerOnTheMap(page);
    expect(await rows(player)).toEqual({ ...ROWS_A, hair: ROWS_B.hair });
    await expect(fill(player, "hair")).toHaveCSS("fill", "rgb(16, 16, 16)");

    // The worn skin's own part is one choice away.
    await openWardrobe(page);
    await expect(parts.getByLabel("かみ")).toHaveValue(b);
    await parts.getByLabel("かみ").selectOption("");
    await expect.poll(() => rows(wardrobe(page).locator("[data-look]"))).toEqual(ROWS_A);
  });

  test("treats a colour as a role: it follows the id onto whichever skin's part has it", async ({
    page,
    request,
  }) => {
    await wear(request, { skinId: a, parts: {}, colours: [] });
    const preview = await openWardrobe(page);
    const parts = wardrobe(page).getByRole("group", { name: "パーツ" });

    // Both skins paint their body with "skin", each in its own shade.
    await expect(fill(preview, "body")).toHaveCSS("fill", "rgb(232, 185, 138)");
    await parts.getByLabel("からだ").selectOption(b);
    await expect(fill(preview, "body")).toHaveCSS("fill", "rgb(198, 134, 66)");

    // One choice of colour for "skin" …
    await wardrobe(page).getByLabel("skin の色").fill("#00aa00");
    await expect(fill(preview, "body")).toHaveCSS("fill", "rgb(0, 170, 0)");
    // … holds for the other skin's body as well.
    await parts.getByLabel("からだ").selectOption("");
    await expect.poll(() => rows(preview)).toEqual(ROWS_A);
    await expect(fill(preview, "body")).toHaveCSS("fill", "rgb(0, 170, 0)");
  });

  test("sends only the colours that apply, and keeps the others for when they do again", async ({
    page,
    request,
  }) => {
    await wear(request, { skinId: a, parts: {}, colours: [] });
    const preview = await openWardrobe(page);
    const parts = wardrobe(page).getByRole("group", { name: "パーツ" });

    await wardrobe(page).getByLabel("hair の色").fill("#cc3344");
    // With B's hair on, nothing is painted with A's "hair". The server would
    // refuse a recipe that still named it.
    await parts.getByLabel("かみ").selectOption(b);
    await expect(wardrobe(page).locator("[data-recipe]")).toHaveText(
      JSON.stringify({ skinId: a, parts: { hair: b }, colours: [] }),
    );
    await save(page);
    expect(await worn(request)).toEqual({ skinId: a, parts: { hair: b }, colours: [] });

    // The choice was only left out, not forgotten.
    await parts.getByLabel("かみ").selectOption("");
    await expect(fill(preview, "hair")).toHaveCSS("fill", "rgb(204, 51, 68)");
  });

  test("says so when the server refuses, and the look stays as it was", async ({
    page,
    request,
  }) => {
    await openWardrobe(page);
    await wardrobe(page).getByLabel("着るスキン").selectOption(a);

    // A skin that stopped existing between choosing it and saving.
    await page.route("**/api/appearance", async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: { kind: "unknown_skin", skinId: a } }),
      });
    });
    await wardrobe(page).getByRole("button", { name: "この見た目にする" }).click();

    await expect(wardrobe(page).getByRole("alert")).toHaveText("保存できなかった（unknown_skin）");
    await expect(wardrobe(page).getByRole("status")).toHaveText("");
    expect(await worn(request)).toEqual(DEFAULT_LOOK);
  });

  test("shows a picture of every skin, which tells two skins with one name apart", async ({
    page,
    request,
  }) => {
    const name = `ふたご-${RUN}`;
    const upper = await drawBars(request, name, PALETTE_A, 0);
    const lower = await drawBars(request, name, PALETTE_B, 8);
    const preview = await openWardrobe(page);

    // By name there is nothing to choose between them.
    await expect(shelf(page).getByRole("button", { name })).toHaveCount(2);
    // By picture there is: each is drawn as it was saved.
    expect(await rows(picture(page, upper))).toEqual(ROWS_A);
    expect(await rows(picture(page, lower))).toEqual(ROWS_B);

    // And in the colours it was saved in. Dyeing the look that is being tried
    // on dyes the look, not the pictures.
    await picture(page, upper).click();
    await wardrobe(page).getByLabel("hair の色").fill("#cc3344");
    await expect(fill(preview, "hair")).toHaveCSS("fill", "rgb(204, 51, 68)");
    await expect(fill(picture(page, upper), "hair")).toHaveCSS("fill", "rgb(90, 57, 33)");
    await expect(fill(picture(page, lower), "hair")).toHaveCSS("fill", "rgb(170, 34, 0)");

    // There is a picture for every skin the list of names offers, and each has been drawn.
    const listed = await wardrobe(page).getByLabel("着るスキン").locator("option").count();
    expect(listed).toBeGreaterThanOrEqual(SHIPPED.length + 4);
    await expect(shelf(page).getByRole("button")).toHaveCount(listed);
    await expect(shelf(page).locator("button svg")).toHaveCount(listed);
    for (const id of SHIPPED)
      await expect(picture(page, id).locator("rect").first()).toBeAttached();
  });

  test("wears the skin whose picture is pressed, the way choosing its name does", async ({
    page,
    request,
  }) => {
    const preview = await openWardrobe(page);
    const names = wardrobe(page).getByLabel("着るスキン");
    const recipe = wardrobe(page).locator("[data-recipe]");
    await expect(picture(page, PERSON)).toHaveAttribute("aria-pressed", "true");
    await expect(shelf(page).locator('[aria-pressed="true"]')).toHaveCount(1);

    await picture(page, a).click();
    await expect.poll(() => rows(preview)).toEqual(ROWS_A);
    await expect(picture(page, a)).toHaveAttribute("aria-pressed", "true");
    await expect(shelf(page).locator('[aria-pressed="true"]')).toHaveCount(1);
    // The names and the pictures are two ways to say one thing, and each follows the other.
    await expect(names).toHaveValue(a);
    await names.selectOption(b);
    await expect(picture(page, b)).toHaveAttribute("aria-pressed", "true");

    // Pressing a picture is the same change to the recipe as choosing the name:
    // B's hair on A is a swap, and putting on B itself makes that swap pointless.
    await names.selectOption(a);
    await wardrobe(page).getByRole("group", { name: "パーツ" }).getByLabel("かみ").selectOption(b);
    await expect(recipe).toContainText(`"parts":{"hair":"${b}"}`);
    await picture(page, b).click();
    await expect(recipe).toHaveText(JSON.stringify({ skinId: b, parts: {}, colours: [] }));
    await expect.poll(() => rows(preview)).toEqual(ROWS_B);

    // Trying it on is not wearing it, here either.
    expect(await worn(request)).toEqual(DEFAULT_LOOK);
    await save(page);
    expect(await worn(request)).toEqual({ skinId: b, parts: {}, colours: [] });
  });

  test("asks for every drawing once when it opens, and for none when a skin is chosen", async ({
    page,
  }) => {
    const asked: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/skins/")) asked.push(path);
    });

    const preview = await openWardrobe(page);
    const ids = await wardrobe(page)
      .getByLabel("着るスキン")
      .locator("option")
      .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
    expect([...asked].sort()).toEqual(ids.map((id) => `/api/skins/${id}`).sort());

    // Everything that can be chosen is already here.
    await picture(page, a).click();
    await wardrobe(page).getByLabel("着るスキン").selectOption(b);
    await wardrobe(page).getByRole("group", { name: "パーツ" }).getByLabel("かみ").selectOption(a);
    await expect.poll(() => rows(preview)).toEqual({ ...ROWS_B, hair: ROWS_A.hair });
    expect(asked).toHaveLength(ids.length);
  });

  test("puts the skins a drawing looks like first, and the list back when the lines are wiped", async ({
    page,
  }) => {
    await openWardrobe(page);
    // From here on, anything the page sends is written down.
    const sent: string[] = [];
    page.on("request", (request) => {
      sent.push(`${request.method()} ${new URL(request.url()).pathname}`);
    });
    const wipe = wardrobe(page).getByRole("button", { name: "線を消す" });
    const likeness = shelf(page).locator("[data-likeness]");

    // Until something is drawn, the pictures are in the order of the list of names.
    const listed = await shown(page);
    expect(listed).toEqual(
      await wardrobe(page)
        .getByLabel("着るスキン")
        .locator("option")
        .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value)),
    );
    // The skins that ship with the game were there before any test made one.
    expect(await firstOf(page, [...SHIPPED, a])).not.toBe(a);
    await expect(likeness).toHaveCount(0);
    await expect(wipe).toBeDisabled();

    // A wide flat block is what a skin of five bars looks like, and nothing that ships does.
    await drawLines(page, pad(page), A_FLAT_BLOCK);
    await expect.poll(() => firstOf(page, [...SHIPPED, a])).toBe(a);
    await expect(pad(page).locator("polyline")).toHaveCount(1);
    // With the button up the pen is up: crossing the pad draws nothing.
    const drawn = await pad(page).locator("polyline").getAttribute("points");
    const box = await pad(page).boundingBox();
    if (box === null) throw new Error("the pad is not on screen");
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.1);
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.9);
    await expect(wipe).toBeEnabled();
    expect(await pad(page).locator("polyline").getAttribute("points")).toBe(drawn);
    // Every picture says how alike it is, as a number from 0 to 1.
    await expect(likeness).toHaveCount(listed.length);
    await expect(likeness.first()).toHaveText(/^近さ [01]\.\d\d$/);

    // Wiped, the order is the list's again.
    await wipe.click();
    await expect(pad(page).locator("polyline")).toHaveCount(0);
    await expect(likeness).toHaveCount(0);
    expect(await shown(page)).toEqual(listed);

    // A ring: the round one is ahead of the person and of the bars.
    await drawLines(page, pad(page), A_RING);
    await expect.poll(() => firstOf(page, [PERSON, ROUND, a])).toBe(ROUND);

    // A head, a body and two legs, in four lines: now the person is ahead of
    // everything round. The order follows the lines as they are added.
    await wipe.click();
    await drawLines(page, pad(page), A_PERSON);
    await expect(pad(page).locator("polyline")).toHaveCount(4);
    await expect.poll(() => firstOf(page, [...SHIPPED, a])).toBe(PERSON);

    // The order is only an order: what is worn has not changed, and a picture
    // still wears its own skin wherever it has moved to.
    await expect(picture(page, PERSON)).toHaveAttribute("aria-pressed", "true");
    await picture(page, ROUND).click();
    await expect(wardrobe(page).getByLabel("着るスキン")).toHaveValue(ROUND);

    // The lines went nowhere. Comparing them, and putting the pictures in
    // order, is done in the page.
    expect(sent).toEqual([]);
  });
});
