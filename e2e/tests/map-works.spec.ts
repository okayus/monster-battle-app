/**
 * A work of maps: maps the player painted, one after another, walked on with
 * a monster that is the work's own.
 *
 * Which steps the server takes, where a way leads and what a battle comes to
 * are for the tests of the API. These go through the screens: that what is
 * lined up in the editor is what is walked through, that a way out leads to
 * the next map and the last one out of the game, and that a battle in the
 * grass is the work's, and leads back to it.
 *
 * Walking itself is the same view as on the map that comes with the game
 * (map.spec.ts, travel.spec.ts). Each test makes a work of its own: where the
 * player is in a work, and the monster they have there, are that work's, so
 * a new work is a new beginning.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  DEFAULT_LOOK,
  SLOTS,
  closeAndOpen,
  drawBars,
  failOnPageErrors,
  keepPicture,
  leadMonster,
  rows,
  wear,
} from "./helpers.js";
import {
  addingMap,
  cleared,
  expectIn,
  expectKept,
  kindOf,
  makeMap,
  makeMapWork,
  mapOrder,
  partner,
  play,
  retireWilds,
  standIn,
  travelIn,
  walkIn,
  whichMap,
  wild,
} from "./map-helpers.js";
import {
  KEPT_WORK,
  castOf,
  keepWork,
  makeStage,
  openWork,
  order,
  work,
  workEditor,
  workList,
} from "./work-helpers.js";

/** Makes this run's names unique, so a run against a server that is still up from the last one works. */
const RUN = Date.now().toString(36);

const FIELD = `のはら-${RUN}`;
const CAVE = `どうくつ-${RUN}`;

/** In at the top left, grass in the middle, out at the top right. */
const FIELD_ROWS = [
  "@.g.>", // 0
  ".....", // 1
];

/** In at the top left, grass in the middle of the row below, out at its end. */
const CAVE_ROWS = [
  "@....", // 0
  "..g.>", // 1
];

/** How wide both are. */
const WIDE = 5;

const FIELD_EXIT = { x: 4, y: 0 };
const CAVE_GRASS = { x: 2, y: 1 };

let field = "";
let cave = "";

function battle(page: Page): Locator {
  return page.getByRole("region", { name: "バトル" });
}

/** The button that looks for a monster in the grass the player stands in. */
function search(page: Page): Locator {
  return work(page).getByRole("button", { name: "草むらを調べる" });
}

/** Uses the first move until the battle is over, and says how it ended. */
async function fight(page: Page): Promise<string> {
  const moves = battle(page).getByRole("group", { name: "技" }).getByRole("button");
  const over = battle(page).getByText(/^(勝った！|負けてしまった…)/);
  // Every hit does at least 1, so this is more turns than these battles take.
  for (let turn = 0; turn < 40 && (await over.count()) === 0; turn++) {
    await moves.first().click();
    await expect(moves.first().or(over).first()).toBeEnabled();
  }
  return (await over.textContent()) ?? "";
}

test.beforeAll(async ({ request }) => {
  field = await makeMap(request, FIELD, FIELD_ROWS);
  cave = await makeMap(request, CAVE, CAVE_ROWS);
});

test.afterAll(async ({ request }) => {
  await retireWilds(request);
});

test.beforeEach(({ page }) => {
  failOnPageErrors(page);
});

test.describe("a work of maps", () => {
  test("is put together from the player's own maps, kept, and walked from where the first begins to the goal of the last", async ({
    page,
    request,
  }) => {
    const name = `あるくさくひん-${RUN}`;
    await page.goto("/#/work-editor");
    await workEditor(page).getByLabel("なまえ").first().fill(name);
    await kindOf(page, "マップをならべる").click();
    await addingMap(page, FIELD).click();
    await addingMap(page, CAVE).click();
    await expect(mapOrder(page)).toHaveText([FIELD, CAVE]);
    await keepWork(page).click();
    await expect(page).toHaveURL(KEPT_WORK);
    const id = KEPT_WORK.exec(page.url())?.[1] ?? "";

    expect(await (await request.get(`/api/works/${id}`)).json()).toMatchObject({
      name,
      cast: { skins: {}, names: {} },
      places: { kind: "maps", maps: [{ id: field }, { id: cave }] },
    });

    // The first map, where a player comes in. Its way out leads on, and is a door.
    await expect(whichMap(page)).toHaveText(`1／2 ${FIELD}`);
    await expectIn(page, 0, 0, WIDE);
    await expect(work(page).locator("[data-exit]")).toHaveAttribute("data-leads", "on");
    await expect(cleared(page)).toHaveCount(0);
    await walkIn(page, { x: 0, y: 0 }, ["ArrowRight", "ArrowRight", "ArrowRight"], WIDE);
    await page.keyboard.press("ArrowRight");

    // The second, and last. Its way out is the goal, and is a flag.
    await expect(whichMap(page)).toHaveText(`2／2 ${CAVE}`);
    await expectIn(page, 0, 0, WIDE);
    await walkIn(
      page,
      { x: 0, y: 0 },
      ["ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight"],
      WIDE,
    );
    await expect(work(page).locator('[data-exit][data-leads="goal"]')).toHaveCount(1);
    await expect(cleared(page)).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(cleared(page)).toHaveText("さいごまでクリア！");

    // The player is where they were, on the last map, and walks on.
    await expect(whichMap(page)).toHaveText(`2／2 ${CAVE}`);
    await walkIn(page, { x: 4, y: 1 }, ["ArrowLeft"], WIDE);
    await expect(cleared(page)).toHaveCount(0);
  });

  test("begins where the first map does, with a monster that is the work's own", async ({
    page,
    request,
  }) => {
    const name = `はじまるさくひん-${RUN}`;
    const id = await makeMapWork(request, name, [field, cave]);
    const before = (await (await request.get("/api/monsters")).json()) as unknown[];

    // From the list of works, as any work is opened.
    await page.goto("/#/works");
    await workList(page).getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
    await expect(work(page).getByRole("heading").first()).toHaveText(name);
    await expect(whichMap(page)).toHaveText(`1／2 ${FIELD}`);
    await expectIn(page, 0, 0, WIDE);

    const mine = partner(page);
    await expect(mine.locator("[data-level]")).toHaveText("Lv 1");
    const health = mine.getByRole("progressbar", { name: "なかまの HP" });
    await expect(health).toHaveAttribute("value", (await health.getAttribute("max")) ?? "");
    await expect(mine.locator("svg").first()).toBeAttached();
    // Which of the work's maps the player is on, among all of them.
    const steps = work(page).getByRole("region", { name: "このさくひんのマップ" });
    await expect(steps.getByRole("listitem")).toHaveText([FIELD, CAVE]);
    await expect(steps.locator('[aria-current="step"]')).toHaveText(FIELD);

    // The monsters of the game that comes with the app are as they were: this one is not among them.
    expect(await (await request.get("/api/monsters")).json()).toEqual(before);
  });

  test("remembers where the player walked to, for the next time it is opened", async ({
    page,
    request,
  }) => {
    const id = await makeMapWork(request, `おぼえるさくひん-${RUN}`, [field, cave]);
    await openWork(page, id);
    await walkIn(page, { x: 0, y: 0 }, ["ArrowDown", "ArrowRight"], WIDE);
    await expectKept(page);

    await page.reload();
    await expectIn(page, 1, 1, WIDE);
    expect(await play(request, id)).toMatchObject({ place: 0, position: { x: 1, y: 1 } });
  });

  test("leads back through where a map is come into, onto the way out of the one before", async ({
    page,
    request,
  }) => {
    const id = await makeMapWork(request, `もどるさくひん-${RUN}`, [field, cave]);
    await play(request, id);
    await standIn(request, id, 0, FIELD_EXIT);
    await travelIn(request, id);

    await openWork(page, id);
    await expect(whichMap(page)).toHaveText(`2／2 ${CAVE}`);
    await expectIn(page, 0, 0, WIDE);
    // Standing where they came in takes nobody back. Stepping onto it does.
    await walkIn(page, { x: 0, y: 0 }, ["ArrowRight"], WIDE);
    await expect(work(page).locator('[data-exit][data-leads="back"]')).toHaveCount(1);
    await expect(whichMap(page)).toHaveText(`2／2 ${CAVE}`);
    await page.keyboard.press("ArrowLeft");

    await expect(whichMap(page)).toHaveText(`1／2 ${FIELD}`);
    await expectIn(page, FIELD_EXIT.x, FIELD_EXIT.y, WIDE);
    expect(await play(request, id)).toMatchObject({ place: 0, position: FIELD_EXIT });
    // And on again, by stepping off the way out and onto it.
    await walkIn(page, FIELD_EXIT, ["ArrowLeft"], WIDE);
    await page.keyboard.press("ArrowRight");
    await expect(whichMap(page)).toHaveText(`2／2 ${CAVE}`);
  });

  test("says so when the map the player has come onto cannot be read", async ({
    page,
    request,
  }) => {
    const id = await makeMapWork(request, `よめないさくひん-${RUN}`, [field, cave]);
    await play(request, id);
    await standIn(request, id, 0, { x: 3, y: 0 });
    await openWork(page, id);
    await expectIn(page, 3, 0, WIDE);

    await page.route(`**/api/works/${id}/play`, (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await page.keyboard.press("ArrowRight");
    await expect(work(page).getByRole("alert")).toHaveText("マップを読み込めなかった（broken）");
    // The server has taken them on all the same, and a reload shows where to.
    await page.unroute(`**/api/works/${id}/play`);
    await page.reload();
    await expect(whichMap(page)).toHaveText(`2／2 ${CAVE}`);
  });

  test("draws the player as the work has them drawn, and as they are dressed where it does not say", async ({
    page,
    request,
  }) => {
    const palette = SLOTS.map((slot, i) => ({ id: slot, hex: `#${i + 1}0${i + 1}0${i + 1}0` }));
    const drawn = await drawBars(request, `さくひんのえ-${RUN}`, palette, 2);
    const dressed = await drawBars(request, `きているえ-${RUN}`, palette, 8);
    const barsFrom = (row: number) => Object.fromEntries(SLOTS.map((slot, i) => [slot, row + i]));
    await wear(request, { skinId: dressed, parts: {}, colours: [] });
    try {
      await openWork(page, await makeMapWork(request, `えのあるさくひん-${RUN}`, [field], drawn));
      await expect.poll(() => rows(work(page).locator("[data-player]"))).toEqual(barsFrom(2));

      await openWork(page, await makeMapWork(request, `えのないさくひん-${RUN}`, [field]));
      await expect.poll(() => rows(work(page).locator("[data-player]"))).toEqual(barsFrom(8));
    } finally {
      await wear(request, DEFAULT_LOOK);
    }
  });
});

test.describe("a battle in a work of maps", () => {
  test("is fought by the work's monster, at an address under the work, and leads back to where the player stood", async ({
    page,
    request,
  }) => {
    const weak = await wild(request, "pushover");
    const meadow = await makeMap(request, `よわいのはら-${RUN}`, FIELD_ROWS, [weak.speciesId]);
    const id = await makeMapWork(request, `かつさくひん-${RUN}`, [meadow]);
    await play(request, id);
    await standIn(request, id, 0, { x: 1, y: 0 });
    const usual = await leadMonster(request);

    await openWork(page, id);
    await expect(search(page)).toBeDisabled();
    await walkIn(page, { x: 1, y: 0 }, ["ArrowRight"], WIDE);
    await expectKept(page);
    await search(page).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}/battles/[0-9a-f-]{36}$`));
    // It is a part of playing the work.
    await expect(
      page.getByRole("navigation", { name: "画面" }).locator('[aria-current="page"]'),
    ).toHaveText("さくひん");
    await expect(battle(page).getByRole("group", { name: "あいて" })).toContainText(weak.name);

    expect(await fight(page)).toContain("勝った！");
    await expect(battle(page).getByRole("link", { name: "マップに戻る" })).toHaveCount(0);
    await battle(page).getByRole("link", { name: "さくひんに戻る" }).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
    await expectIn(page, 2, 0, WIDE);

    // What was won is the work's monster's, and on its card.
    const { partner: grown } = await play(request, id);
    expect(grown.exp).toBeGreaterThan(0);
    await expect(partner(page).locator("[data-exp]")).toContainText(`経験値 ${grown.exp}`);
    // The monster of the game that comes with the app was not in it.
    expect(await leadMonster(request)).toEqual(usual);
  });

  test("that is lost sends the player to where the first map begins, with the monster rested", async ({
    page,
    request,
  }) => {
    const strong = await wild(request, "crusher");
    const den = await makeMap(request, `つよいどうくつ-${RUN}`, CAVE_ROWS, [strong.speciesId]);
    const id = await makeMapWork(request, `まけるさくひん-${RUN}`, [field, den]);
    await play(request, id);
    await standIn(request, id, 0, FIELD_EXIT);
    await travelIn(request, id);
    await standIn(request, id, 1, CAVE_GRASS);

    await openWork(page, id);
    await expect(whichMap(page)).toHaveText(`2／2 つよいどうくつ-${RUN}`);
    await expectIn(page, CAVE_GRASS.x, CAVE_GRASS.y, WIDE);
    await search(page).click();
    expect(await fight(page)).toContain("負けてしまった…");
    await battle(page).getByRole("link", { name: "さくひんに戻る" }).click();

    await expect(whichMap(page)).toHaveText(`1／2 ${FIELD}`);
    await expectIn(page, 0, 0, WIDE);
    const health = partner(page).getByRole("progressbar", { name: "なかまの HP" });
    await expect(health).toHaveAttribute("value", (await health.getAttribute("max")) ?? "");
    expect(await play(request, id)).toMatchObject({ place: 0, position: { x: 0, y: 0 } });
  });

  test("that was left halfway is there to go back to, from the monster's card", async ({
    page,
    request,
  }) => {
    const hard = await wild(request, "scratcher");
    const meadow = await makeMap(request, `かたいのはら-${RUN}`, FIELD_ROWS, [hard.speciesId]);
    const id = await makeMapWork(request, `とちゅうのさくひん-${RUN}`, [meadow]);
    await play(request, id);
    await standIn(request, id, 0, { x: 2, y: 0 });
    await openWork(page, id);
    await expect(partner(page).getByRole("link")).toHaveCount(0);
    await search(page).click();
    await expect(battle(page).getByRole("group", { name: "技" })).toBeVisible();
    const address = page.url();

    // Left as it is, by the address of the work.
    await openWork(page, id);
    await partner(page).getByRole("link", { name: "バトルの途中。つづきへ" }).click();
    await expect(page).toHaveURL(address);
    expect(await fight(page)).toContain("勝った！");
    await battle(page).getByRole("link", { name: "さくひんに戻る" }).click();
    await expect(partner(page).getByRole("link")).toHaveCount(0);
  });
});

test.describe("mending a work of maps", () => {
  test("opens it in the editor as it was kept, and keeps it as the same work", async ({
    page,
    request,
  }) => {
    const id = await makeMapWork(request, `なおすさくひん-${RUN}`, [field, cave]);
    await openWork(page, id);
    await work(page).getByRole("button", { name: "このさくひんをなおす" }).click();
    await expect(page).toHaveURL(/#\/work-editor$/);
    await expect(kindOf(page, "マップをならべる")).toHaveAttribute("aria-pressed", "true");
    await expect(kindOf(page, "ステージをならべる")).toHaveAttribute("aria-pressed", "false");
    await expect(mapOrder(page)).toHaveText([FIELD, CAVE]);

    await workEditor(page).getByRole("button", { name: "1 ばんめをはずす" }).click();
    await expect(mapOrder(page)).toHaveText([CAVE]);
    await keepWork(page).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
    await expect(whichMap(page)).toHaveText(`1／1 ${CAVE}`);
  });

  test("is not offered to whoever did not make it", async ({ page, request }) => {
    const id = await makeMapWork(request, `ひとのさくひん-${RUN}`, [field]);
    await page.route(`**/api/works/${id}`, async (route) => {
      const response = await route.fetch();
      const kept = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...kept, mine: false } });
    });
    await openWork(page, id);
    await expect(whichMap(page)).toHaveText(`1／1 ${FIELD}`);
    await expect(work(page).getByRole("button", { name: "このさくひんをなおす" })).toHaveCount(0);
  });
});

test.describe("the work editor, for a work of maps", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/#/work-editor");
    await expect(castOf(page, "ともだち").locator("svg")).toBeAttached();
  });

  test("has nobody in the cast but whoever plays, and has lost nobody when the work is one of stages again", async ({
    page,
  }) => {
    await castOf(page, "ともだち").getByLabel("なまえ").fill("はかせ");
    await expect(workEditor(page).locator("[data-kind]")).toContainText("ステージ");
    await kindOf(page, "マップをならべる").click();
    await expect(workEditor(page).locator("[data-kind]")).toContainText("マップ");
    await expect(castOf(page, "じぶん").locator("svg")).toBeAttached();
    await expect(castOf(page, "てき")).toHaveCount(0);
    await expect(castOf(page, "ともだち")).toHaveCount(0);
    // On a map nobody talks, so nobody is called anything.
    await expect(castOf(page, "じぶん").getByLabel("なまえ")).toHaveCount(0);

    await kindOf(page, "ステージをならべる").click();
    await expect(castOf(page, "てき").locator("svg")).toBeAttached();
    await expect(castOf(page, "ともだち").getByLabel("なまえ")).toHaveValue("はかせ");
  });

  test("says that a map is missing, and keeps its list of maps apart from its list of stages", async ({
    page,
    request,
  }) => {
    const ground = `ゆか-${RUN}`;
    await makeStage(request, ground, ["..S.G...", "########"]);
    await page.reload();
    const missing = workEditor(page).locator("[data-blocked]");
    await workEditor(page)
      .getByRole("list", { name: "入れられるステージ" })
      .getByRole("button", { name: `＋${ground}`, exact: true })
      .click();
    await expect(keepWork(page)).toBeEnabled();

    // A work of maps with a stage and no map cannot be kept.
    await kindOf(page, "マップをならべる").click();
    await expect(missing).toHaveText("マップを 1 つ入れると、保存できる。");
    await expect(keepWork(page)).toBeDisabled();
    await addingMap(page, FIELD).click();
    await expect(missing).toHaveCount(0);
    await expect(keepWork(page)).toBeEnabled();

    // The stage is still in the other list, and the map is in this one.
    await kindOf(page, "ステージをならべる").click();
    await expect(order(page)).toHaveText([ground]);
    await kindOf(page, "マップをならべる").click();
    await expect(mapOrder(page)).toHaveText([FIELD]);
  });

  test("keeps the order of the maps, and lets nothing past either end of it", async ({ page }) => {
    const editor = workEditor(page);
    await kindOf(page, "マップをならべる").click();
    await addingMap(page, FIELD).click();
    await addingMap(page, CAVE).click();
    await addingMap(page, FIELD).click();
    await expect(mapOrder(page)).toHaveText([FIELD, CAVE, FIELD]);
    await expect(editor.locator("[data-count]")).toHaveText("3／20");

    await expect(editor.getByRole("button", { name: "1 ばんめをうえへ" })).toBeDisabled();
    await expect(editor.getByRole("button", { name: "3 ばんめをしたへ" })).toBeDisabled();
    await editor.getByRole("button", { name: "2 ばんめをうえへ" }).click();
    await expect(mapOrder(page)).toHaveText([CAVE, FIELD, FIELD]);
    await editor.getByRole("button", { name: "1 ばんめをしたへ" }).click();
    await expect(mapOrder(page)).toHaveText([FIELD, CAVE, FIELD]);
    // One of a map that is in twice goes, and the other stays.
    await editor.getByRole("button", { name: "3 ばんめをはずす" }).click();
    await expect(mapOrder(page)).toHaveText([FIELD, CAVE]);
  });

  test("is a work of maps still when the page is opened again", async ({ page }) => {
    await kindOf(page, "マップをならべる").click();
    await addingMap(page, CAVE).click();
    await addingMap(page, FIELD).click();

    await closeAndOpen(page);
    await expect(kindOf(page, "マップをならべる")).toHaveAttribute("aria-pressed", "true");
    await expect(mapOrder(page)).toHaveText([CAVE, FIELD]);
    await expect(castOf(page, "ともだち")).toHaveCount(0);
  });
});

/** Pictures of the screens of a work of maps, for someone to look at after the run (`keepPicture`). */
test.describe("pictures of a work of maps", () => {
  test("being put together, being walked, and in a narrow window", async ({ page, request }) => {
    const weak = await wild(request, "pushover");
    const wide = await makeMap(
      request,
      `えのマップ-${RUN}`,
      [
        "TTTTTTTTTTTT", // 0
        "T@...gggg..T", // 1
        "T....gggg..T", // 2
        "T..ww.....>T", // 3
        "TTTTTTTTTTTT", // 4
      ],
      [weak.speciesId],
    );
    await page.goto("/#/work-editor");
    await kindOf(page, "マップをならべる").click();
    await addingMap(page, `えのマップ-${RUN}`).click();
    await addingMap(page, FIELD).click();
    await keepPicture(page, "maps-03-work-editor", true);

    const id = await makeMapWork(request, `えのマップのさくひん-${RUN}`, [wide, field]);
    await openWork(page, id);
    await walkIn(page, { x: 1, y: 1 }, ["ArrowRight", "ArrowDown"], 12);
    await keepPicture(page, "maps-04-walking", true);

    await page.setViewportSize({ width: 400, height: 800 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(400);
    await keepPicture(page, "maps-05-narrow-walking", true);
  });
});
