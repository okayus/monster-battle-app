/**
 * A work: stages one after another, with a cast that was drawn for it. It is
 * put together on one screen, kept, and played on another.
 *
 * Which works the server keeps is for the tests of the API to say, and what
 * a press in the editor does to a work for the unit tests of its model. These
 * go through the screens: that what is put together is what is played, that
 * one stage leads to the next, and that a work can be mended.
 *
 * The stages are as narrow as the view, and flat, so that a run through one
 * is over in two seconds. What can happen on a stage is in stage.spec.ts.
 */

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  DEFAULT_LOOK,
  closeAndOpen,
  drawBars,
  drawPerson,
  drawStrokes,
  failOnPageErrors,
  framesOf,
  keepNothing,
  keepPicture,
  setRetired,
  swingsIn,
  turnIn,
  wear,
} from "./helpers.js";
import { figure, pressE, seen, stage } from "./stage-helpers.js";
import {
  KEPT_WORK,
  adding,
  castOf,
  draw,
  keepWork,
  makeStage,
  makeWork,
  openWork,
  order,
  whichStage,
  work,
  workEditor,
  workList,
} from "./work-helpers.js";

/** Makes this run's names unique, so a run against a server that is still up from the last one works. */
const RUN = Date.now().toString(36);

const HILL = `やま-${RUN}`;
const RIVER = `かわ-${RUN}`;

/** Flat ground, with the friend beside the start and the flag a second's run away. */
const FLAT = [
  "................", // 0
  "................", // 1
  "................", // 2
  "..SF.......G....", // 3
  "################", // 4
];

/** The same with an enemy that walks where the player does not go. */
const PEN = [
  "................", // 0
  "................", // 1
  "................", // 2
  "..SF.....G.^..E^", // 3
  "################", // 4
];

const say = (text: string, who = "friend") => ({ kind: "say", who, text });

const TAKE_IT = "これをもっていってね。";
const AGAIN = "また会ったね。";
const FIRST_TIME = "はじめまして。";

/** On the first stage the friend gives a mark and the key. */
const GIVES = [say(TAKE_IT), { kind: "give", flag: "flag-1" }, { kind: "give", flag: "key" }];
/** How often E is pressed for all of that: the line, the key, and out. A mark is given without a word. */
const ALL_OF_IT = 3;
/** On the second they know whoever has the mark. */
const KNOWS = [{ kind: "if", flag: "flag-1", yes: [say(AGAIN)], no: [say(FIRST_TIME)] }];

let hill = "";
let river = "";

test.beforeAll(async ({ request }) => {
  hill = await makeStage(request, HILL, FLAT, GIVES);
  river = await makeStage(request, RIVER, FLAT, KNOWS);
});

test.beforeEach(async ({ page, request }) => {
  failOnPageErrors(page);
  await wear(request, DEFAULT_LOOK);
});

/** Waits for a line in the balloon: who says it, and what. */
async function said(page: Page, who: string, text: string): Promise<void> {
  await expect(stage(page).locator("[data-speaker]")).toHaveText(who);
  await expect(stage(page).locator("[data-line]")).toHaveText(text);
}

/** Runs to the flag. */
async function toTheGoal(page: Page): Promise<void> {
  await page.keyboard.down("ArrowRight");
  await expect(stage(page).getByRole("status")).toContainText("クリア！");
  await page.keyboard.up("ArrowRight");
}

function next(page: Page) {
  return stage(page).getByRole("button", { name: "つぎのステージへ" });
}

// ---------------------------------------------------------------------------

test.describe("a work", () => {
  test("is put together from drawings and stages, kept, and played from the first stage to the last goal", async ({
    page,
    request,
  }) => {
    const hero = await drawPerson(request, `しゅやく-${RUN}`);
    const beast = await drawStrokes(request, `いきもの-${RUN}`, [{ id: "b", hex: "#8a4fbf" }]);

    // From the links to the screens to where a work is made.
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "画面" })
      .getByRole("link", { name: "さくひん" })
      .click();
    await workList(page).getByRole("link", { name: "さくひんエディタ" }).click();
    await expect(workEditor(page).locator("[data-which]")).toHaveText(
      "あたらしいさくひんを作っている。",
    );

    const name = `ぼうけん-${RUN}`;
    await workEditor(page).getByLabel("なまえ").first().fill(name);
    await draw(page, "じぶん", hero);
    await draw(page, "てき", beast);
    // What was just drawn is what somebody looks for, so the newest come first: before the one
    // everybody has worn from the start. What the test before this one drew may be as new.
    const shelf = await workEditor(page)
      .locator("[data-skin-id]")
      .evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.skinId));
    const [heroAt, beastAt, oldAt] = [hero, beast, DEFAULT_LOOK.skinId].map((id) =>
      shelf.indexOf(id),
    );
    expect({ heroAt, beastAt, oldAt }).not.toMatchObject({ oldAt: -1 });
    expect(Math.min(heroAt ?? -1, beastAt ?? -1)).toBeGreaterThan(-1);
    expect(Math.max(heroAt ?? -1, beastAt ?? -1)).toBeLessThan(oldAt ?? -1);
    await castOf(page, "じぶん").getByLabel("なまえ").fill("ゆうしゃ");
    await castOf(page, "ともだち").getByLabel("なまえ").fill("はかせ");
    // In the wrong order, and put right.
    await adding(page, RIVER).click();
    await adding(page, HILL).click();
    await workEditor(page).getByRole("button", { name: "2 ばんめをうえへ" }).click();
    await expect(order(page)).toHaveText([HILL, RIVER]);
    await keepWork(page).click();

    // It is played as soon as it is kept, at an address of its own.
    await expect(page).toHaveURL(KEPT_WORK);
    await expect(work(page).getByRole("heading").first()).toHaveText(name);
    await expect(whichStage(page)).toHaveText(`1／2 ${HILL}`);
    // The player is drawn in the picture they were given, whatever whoever is playing wears.
    await expect(figure(page).locator('g[data-part="head"] path')).toHaveCount(3);

    await pressE(page, 1);
    await said(page, "はかせ", TAKE_IT);
    await pressE(page, ALL_OF_IT - 1);
    await expect(stage(page).locator("[data-key]")).toBeVisible();
    await toTheGoal(page);

    // Both what is said and where the button leads are of a stage with one more after it.
    await expect(stage(page).getByRole("status")).toHaveText("クリア！");
    await next(page).click();
    await expect(whichStage(page)).toHaveText(`2／2 ${RIVER}`);
    // It begins at its start, and nothing of the last run is left.
    expect((await seen(page)).x).toBeCloseTo(2.5, 1);
    await expect(stage(page).getByRole("status")).toHaveText("");

    // The mark came along. The key is of the stage it was given on.
    await expect(stage(page).locator("[data-key]")).toHaveCount(0);
    await pressE(page, 1);
    await said(page, "はかせ", AGAIN);
    await pressE(page, 1);
    await toTheGoal(page);

    await expect(stage(page).getByRole("status")).toHaveText("さいごまでクリア！");
    await expect(next(page)).toHaveCount(0);
    await stage(page).getByRole("button", { name: "さいしょから" }).click();
    await expect(whichStage(page)).toHaveText(`1／2 ${HILL}`);
  });

  test("begins a stage again with the marks it was entered with, and the whole of it with none", async ({
    page,
    request,
  }) => {
    // The second stage on both sides of the first, so that it can be entered with the mark and without.
    const id = await makeWork(request, `しるし-${RUN}`, [river, hill, river]);
    await openWork(page, id);
    await pressE(page, 1);
    await said(page, "ともだち", FIRST_TIME);
    await pressE(page, 1);
    await toTheGoal(page);
    await next(page).click();

    // What was given is given back by whoever begins the stage again.
    await pressE(page, ALL_OF_IT);
    await expect(stage(page).locator("[data-key]")).toBeVisible();
    await toTheGoal(page);
    await stage(page).getByRole("button", { name: "もういちど" }).click();
    await expect(stage(page).locator("[data-key]")).toHaveCount(0);
    await expect(whichStage(page)).toHaveText(`2／3 ${HILL}`);

    await pressE(page, ALL_OF_IT);
    await toTheGoal(page);
    await next(page).click();
    await expect(whichStage(page)).toHaveText(`3／3 ${RIVER}`);
    await toTheGoal(page);
    // The mark is what this stage was entered with, and is there each time it is begun.
    await stage(page).getByRole("button", { name: "もういちど" }).click();
    await pressE(page, 1);
    await said(page, "ともだち", AGAIN);
    await pressE(page, 1);

    await toTheGoal(page);
    await stage(page).getByRole("button", { name: "さいしょから" }).click();
    await expect(whichStage(page)).toHaveText(`1／3 ${RIVER}`);
    await pressE(page, 1);
    await said(page, "ともだち", FIRST_TIME);
  });

  test("says which of its stages is being played, also where one of them is in it twice", async ({
    page,
    request,
  }) => {
    await openWork(page, await makeWork(request, `にど-${RUN}`, [river, river]));
    const steps = work(page)
      .getByRole("region", { name: "このさくひんのステージ" })
      .getByRole("listitem");
    await expect(steps).toHaveText([RIVER, RIVER]);
    await expect(steps.nth(0)).toHaveAttribute("aria-current", "step");
    await expect(steps.nth(1)).not.toHaveAttribute("aria-current");

    await toTheGoal(page);
    await next(page).click();
    await expect(steps.nth(1)).toHaveAttribute("aria-current", "step");
    await expect(steps.nth(0)).not.toHaveAttribute("aria-current");
  });

  test("asks for each of its stages once, before it begins, and for nothing between them", async ({
    page,
    request,
  }) => {
    const id = await makeWork(request, `いちど-${RUN}`, [river, river]);
    const asked: string[] = [];
    page.on("request", (each) => {
      const { pathname } = new URL(each.url());
      if (pathname.startsWith("/api/stages/")) asked.push(pathname);
    });
    await openWork(page, id);
    expect(asked).toEqual([`/api/stages/${river}`]);

    // The network is gone from here on, and the work is played to its end.
    await page.route("**/api/**", (route) => route.abort());
    await toTheGoal(page);
    await next(page).click();
    await toTheGoal(page);
    await expect(stage(page).getByRole("status")).toHaveText("さいごまでクリア！");
    expect(asked).toEqual([`/api/stages/${river}`]);
  });
});

test.describe("the cast of a work", () => {
  test("is drawn in the pictures of the work, each as it was drawn", async ({ page, request }) => {
    const beast = await drawStrokes(
      request,
      `てきのえ-${RUN}`,
      [{ id: "b", hex: "#8a4fbf" }],
      "creature",
    );
    // The usual friend wears a shirt over the one in their picture. One who was drawn wears their own.
    const friend = await drawStrokes(request, `とものえ-${RUN}`, [{ id: "shirt", hex: "#0a7d55" }]);
    const pen = await makeStage(request, `さく-${RUN}`, PEN, KNOWS);
    const id = await makeWork(request, `はいやく-${RUN}`, [pen], {
      skins: { enemy: beast, friend },
    });
    await openWork(page, id);

    await expect(stage(page).locator("[data-enemy] svg path")).toHaveCSS(
      "stroke",
      "rgb(138, 79, 191)",
    );
    await expect(stage(page).locator("[data-friend] svg path")).toHaveCSS(
      "stroke",
      "rgb(10, 125, 85)",
    );
    // Nobody was drawn for the player: they are in what whoever is playing wears.
    await expect(figure(page).locator("svg rect").first()).toBeAttached();
  });

  test("walks on its legs when an enemy is drawn as a person, by the ground it covers", async ({
    page,
    request,
  }) => {
    const walker = await drawPerson(request, `あるくてき-${RUN}`);
    const pen = await makeStage(request, `あるくさく-${RUN}`, PEN, KNOWS);
    await openWork(
      page,
      await makeWork(request, `あるく-${RUN}`, [pen], { skins: { enemy: walker } }),
    );

    const leg = '[data-enemy] g[data-part="leg-l"]';
    await expect(page.locator(leg)).toBeAttached();
    const turns = (await framesOf(page, [leg], 1500)).map(([at]) => turnIn(at ?? null));
    expect(swingsIn(turns)).toMatch(/\+-|-\+/);

    // The world stands still while the two talk, and so do the legs.
    await pressE(page, 1);
    await said(page, "ともだち", FIRST_TIME);
    const still = (await framesOf(page, [leg], 400)).map(([at]) => at);
    expect(new Set(still).size).toBe(1);
  });

  test("shows what the names are as text, whatever they look like", async ({ page, request }) => {
    const id = await makeWork(request, `<i>もじ</i>-${RUN}`, [river], {
      names: { friend: "<b>&amp;</b>" },
    });
    await openWork(page, id);
    await expect(work(page).getByRole("heading").first()).toHaveText(`<i>もじ</i>-${RUN}`);
    await pressE(page, 1);
    await said(page, "<b>&amp;</b>", FIRST_TIME);
  });
});

test.describe("mending a work", () => {
  test("opens it in the editor as it was kept, and keeps it as the same work", async ({
    page,
    request,
  }) => {
    const colours = ["#aa3355", "#33aa55", "#3355aa", "#aa8833", "#8833aa"];
    const bars = await drawBars(
      request,
      `よこじま-${RUN}`,
      colours.map((hex, i) => ({ id: `c${i}`, hex })),
      4,
    );
    const before = `まえ-${RUN}`;
    const after = `あと-${RUN}`;
    const id = await makeWork(request, before, [hill, river], {
      skins: { enemy: bars },
      names: { friend: "はかせ" },
    });
    await openWork(page, id);
    await work(page).getByRole("button", { name: "このさくひんをなおす" }).click();

    await expect(page).toHaveURL(/#\/work-editor$/);
    await expect(workEditor(page).locator("[data-which]")).toHaveText(
      "保存してあるさくひんを、なおしている。",
    );
    await expect(workEditor(page).getByLabel("なまえ").first()).toHaveValue(before);
    await expect(castOf(page, "てき").locator("[data-chosen]")).toHaveText(
      `よこじま-${RUN}（自分で描いた）`,
    );
    await expect(castOf(page, "てき").locator('[data-portrait="enemy"] svg rect')).toHaveCount(5);
    await expect(castOf(page, "ともだち").getByLabel("なまえ")).toHaveValue("はかせ");
    await expect(order(page)).toHaveText([HILL, RIVER]);

    await workEditor(page).getByLabel("なまえ").first().fill(after);
    await workEditor(page).getByRole("button", { name: "1 ばんめをはずす" }).click();
    await draw(page, "てき", bars);
    await workEditor(page).getByRole("button", { name: "いつものてきにする" }).click();
    await keepWork(page).click();

    // The address is the one it had, and what is there is the work as it is now.
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
    await expect(work(page).getByRole("heading").first()).toHaveText(after);
    await expect(whichStage(page)).toHaveText(`1／1 ${RIVER}`);
    await work(page).getByRole("link", { name: "さくひんの一覧" }).click();
    await expect(workList(page).locator(`a[href="#/works/${id}"]`)).toHaveText(after);
    await expect(workList(page).getByRole("link", { name: before })).toHaveCount(0);

    // Mended once, it is the same work that the editor has in hand.
    await workList(page).getByRole("link", { name: "さくひんエディタ" }).click();
    await expect(workEditor(page).locator("[data-which]")).toHaveText(
      "保存してあるさくひんを、なおしている。",
    );
    // Until a new one is begun, which is asked about twice.
    await workEditor(page).getByRole("button", { name: "新しく作る" }).click();
    await workEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(workEditor(page).locator("[data-which]")).toHaveText(
      "あたらしいさくひんを作っている。",
    );
    await expect(order(page)).toHaveCount(0);
  });

  test("goes on with a picture that is on no list any more", async ({ page, request }) => {
    const old = await drawStrokes(request, `ふるいえ-${RUN}`, [{ id: "b", hex: "#8a4fbf" }]);
    const id = await makeWork(request, `ふるい-${RUN}`, [river], { skins: { enemy: old } });
    await setRetired(request, "skins", old, true);
    await openWork(page, id);
    await work(page).getByRole("button", { name: "このさくひんをなおす" }).click();

    const enemy = castOf(page, "てき");
    await expect(enemy.locator("[data-chosen]")).toHaveText("いまは一覧に無い絵");
    await expect(enemy.locator("svg path")).toHaveCSS("stroke", "rgb(138, 79, 191)");
    await keepWork(page).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
  });

  test("is not offered to whoever did not make it", async ({ page, request }) => {
    const id = await makeWork(request, `ひとの-${RUN}`, [river]);
    await page.route(`**/api/works/${id}`, async (route) => {
      const response = await route.fetch();
      const kept = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...kept, mine: false } });
    });
    await openWork(page, id);
    await expect(work(page).getByRole("button", { name: "このさくひんをなおす" })).toHaveCount(0);
    // It is played like any other.
    await toTheGoal(page);
  });
});

test.describe("the work editor", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/#/work-editor");
    await expect(castOf(page, "ともだち").locator("svg")).toBeAttached();
  });

  test("says what is missing before a work can be kept", async ({ page }) => {
    const missing = workEditor(page).locator("[data-blocked]");
    await expect(keepWork(page)).toBeDisabled();
    await expect(missing).toHaveText("ステージを 1 つ入れると、保存できる。");
    await adding(page, RIVER).click();
    await expect(missing).toHaveCount(0);
    await expect(keepWork(page)).toBeEnabled();
    await workEditor(page).getByLabel("なまえ").first().fill("  ");
    await expect(missing).toHaveText("なまえを入れると、保存できる。");
    await expect(keepWork(page)).toBeDisabled();
  });

  test("keeps the order of the stages, and lets nothing past either end of it", async ({
    page,
  }) => {
    const button = (name: string) => workEditor(page).getByRole("button", { name });
    await adding(page, HILL).click();
    await adding(page, RIVER).click();
    await adding(page, HILL).click();
    await expect(workEditor(page).locator("[data-count]")).toHaveText("3／20");
    await expect(button("1 ばんめをうえへ")).toBeDisabled();
    await expect(button("3 ばんめをしたへ")).toBeDisabled();

    await button("1 ばんめをしたへ").click();
    await expect(order(page)).toHaveText([RIVER, HILL, HILL]);
    await button("2 ばんめをはずす").click();
    await expect(order(page)).toHaveText([RIVER, HILL]);
  });

  test("has room for so many stages and no more", async ({ page }) => {
    for (let n = 0; n < 20; n++) await adding(page, RIVER).click();
    await expect(workEditor(page).locator("[data-count]")).toHaveText("20／20");
    await expect(adding(page, RIVER)).toBeDisabled();
    await workEditor(page).getByRole("button", { name: "20 ばんめをはずす" }).click();
    await expect(adding(page, RIVER)).toBeEnabled();
  });

  test("offers the stages that were made, and not the one that comes with the game", async ({
    page,
  }) => {
    await expect(adding(page, HILL)).toBeVisible();
    await expect(adding(page, "みほんのステージ")).toHaveCount(0);
  });

  test("keeps what was put together while another screen is looked at", async ({ page }) => {
    await workEditor(page).getByLabel("なまえ").first().fill("つくりかけ");
    await adding(page, HILL).click();
    await page
      .getByRole("navigation", { name: "画面" })
      .getByRole("link", { name: "なかま" })
      .click();
    await expect(workEditor(page)).toHaveCount(0);
    await page.goBack();
    await expect(workEditor(page).getByLabel("なまえ").first()).toHaveValue("つくりかけ");
    await expect(order(page)).toHaveText([HILL]);
  });

  test("is there when the page is opened again, and is kept as it was put together", async ({
    page,
    request,
  }) => {
    const beast = await drawStrokes(request, `とちゅう-${RUN}`, [{ id: "b", hex: "#8a4fbf" }]);
    // The drawings were asked for as the editor opened, before this one was there.
    await page.reload();
    const name = `とちゅう-${RUN}`;
    await workEditor(page).getByLabel("なまえ").first().fill(name);
    await draw(page, "てき", beast);
    await castOf(page, "ともだち").getByLabel("なまえ").fill("はかせ");
    await adding(page, RIVER).click();
    await adding(page, HILL).click();
    await expect(order(page)).toHaveText([RIVER, HILL]);

    await closeAndOpen(page);
    await expect(order(page)).toHaveText([RIVER, HILL]);
    await expect(workEditor(page).getByLabel("なまえ").first()).toHaveValue(name);
    await keepWork(page).click();
    await expect(page).toHaveURL(/#\/works\/[0-9a-f-]{36}$/);
    const id = page.url().split("/").at(-1) ?? "";
    const kept = await request.get(`/api/works/${id}`);
    expect(await kept.json()).toMatchObject({
      name,
      cast: { skins: { enemy: beast }, names: { friend: "はかせ" } },
      places: { kind: "stages", stages: [{ id: river }, { id: hill }] },
    });
  });

  test("opens, and says the work is not kept, in a browser that keeps nothing", async ({
    page,
  }) => {
    await keepNothing(page);
    await page.reload();
    await adding(page, HILL).click();
    await expect(workEditor(page).getByRole("alert")).toHaveText(
      "このブラウザは、いまのさくひんを覚えておけない。ページを閉じると、残らない。",
    );
  });

  test("says so when the work could not be kept, and leaves it as it was", async ({ page }) => {
    await page.route("**/api/works", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, json: { error: { kind: "broken" } } })
        : route.continue(),
    );
    await adding(page, HILL).click();
    await keepWork(page).click();
    await expect(workEditor(page).getByRole("alert")).toHaveText("保存できなかった（broken）");
    await expect(order(page)).toHaveText([HILL]);
    await expect(keepWork(page)).toBeEnabled();
  });

  test("waits for the answer before the work can be sent again", async ({ page }) => {
    let letThrough: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      letThrough = resolve;
    });
    await page.route("**/api/works", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await adding(page, HILL).click();
    await keepWork(page).click();
    await expect(keepWork(page)).toHaveText("保存中…");
    await expect(keepWork(page)).toBeDisabled();
    letThrough();
    await page.waitForURL(KEPT_WORK);
  });
});

test.describe("the works there are", () => {
  test("says so while there is none", async ({ page }) => {
    await page.route("**/api/works", (route) => route.fulfill({ json: [] }));
    await page.goto("/#/works");
    await expect(workList(page).locator("[data-none]")).toHaveText("まだ、さくひんが無い。");
  });

  test("leads to each of them, the one that was kept last first", async ({ page, request }) => {
    const [first, second] = [`さき-${RUN}`, `あとから-${RUN}`];
    const id = await makeWork(request, first, [river]);
    const other = await makeWork(request, second, [river]);
    await page.goto("/#/works");
    await expect(
      workList(page)
        .getByRole("listitem")
        .filter({ hasText: new RegExp(`^(${first}|${second})$`) }),
    ).toHaveText([second, first]);

    await workList(page).getByRole("link", { name: first }).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
    await expect(work(page).getByRole("heading").first()).toHaveText(first);

    // From one work to another by the address alone.
    await page.goto(`/#/works/${other}`);
    await expect(work(page).getByRole("heading").first()).toHaveText(second);
  });

  test("says so when the list, the work or one of its stages cannot be read", async ({
    page,
    request,
  }) => {
    const broken = { status: 500, json: { error: { kind: "broken" } } };
    await page.route("**/api/works", (route) => route.fulfill(broken));
    await page.goto("/#/works");
    await expect(workList(page).getByRole("alert")).toHaveText("一覧を読み込めなかった（broken）");

    await page.goto("/#/works/0000");
    await expect(work(page).getByRole("alert")).toHaveText(
      "さくひんを読み込めなかった（not_found）",
    );

    // A work with a stage missing is not the work: it does not begin.
    const id = await makeWork(request, `かけた-${RUN}`, [river, hill]);
    await page.route(`**/api/stages/${hill}`, (route) => route.fulfill(broken));
    await page.goto(`/#/works/${id}`);
    await expect(work(page).getByRole("alert")).toHaveText("さくひんを読み込めなかった（broken）");
    await expect(stage(page)).toHaveCount(0);
  });
});

/** Pictures of the screens of a work, for someone to look at after the run (`keepPicture`). */
test.describe("pictures of a work", () => {
  test("being put together, being played, cleared, and in a narrow window", async ({
    page,
    request,
  }) => {
    const hero = await drawPerson(request, `えのひと-${RUN}`);
    const beast = await drawStrokes(
      request,
      `えのいきもの-${RUN}`,
      [{ id: "b", hex: "#8a4fbf" }],
      "creature",
      [{ kind: "fill", colour: 1, points: [200, 900, 820, 900, 860, 500, 500, 260, 170, 520] }],
    );
    const pen = await makeStage(request, `えのさく-${RUN}`, PEN, GIVES);
    await page.goto("/#/work-editor");
    await draw(page, "じぶん", hero);
    await draw(page, "てき", beast);
    await castOf(page, "ともだち").getByLabel("なまえ").fill("はかせ");
    await adding(page, `えのさく-${RUN}`).click();
    await adding(page, RIVER).click();
    await keepPicture(page, "works-01-editor", true);

    await openWork(
      page,
      await makeWork(request, `えの-${RUN}`, [pen, river], {
        skins: { me: hero, enemy: beast },
        names: { friend: "はかせ" },
      }),
    );
    await expect(stage(page).locator("[data-enemy] svg path")).toBeAttached();
    await keepPicture(page, "works-02-first-stage", true);
    await pressE(page, 1);
    await keepPicture(stage(page), "works-03-a-name");
    await pressE(page, ALL_OF_IT - 1);
    await toTheGoal(page);
    await keepPicture(page, "works-04-cleared", true);

    await page.setViewportSize({ width: 400, height: 800 });
    for (const [at, name] of [
      ["/#/work-editor", "works-05-narrow-editor"],
      ["/#/works", "works-06-narrow-list"],
    ] as const) {
      await page.goto(at);
      await expect(page.locator('main ul, [aria-label^="さくひん"] li').first()).toBeAttached();
      // Nothing sticks out of the window.
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(400);
      await keepPicture(page, name, true);
    }
  });
});
