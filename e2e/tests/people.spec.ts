/**
 * Who plays: picking somebody, adding somebody, and what each of them has to
 * themselves.
 *
 * Whose is whose, route by route, is for the tests of the API to say. These
 * go through the screens: that nobody is asked anything while one person
 * plays, that a browser is asked once there are two and remembers, and that
 * what is on screen is read again for whoever it is now.
 *
 * Nobody who was added can be removed. They are there for the tests after
 * these, which is why every browser of theirs says who it is used by
 * (playwright.config.ts).
 */

import { expect, test } from "@playwright/test";
import type { APIRequestContext, Browser, Locator, Page } from "@playwright/test";

import { editor as stageEditor, put, square } from "./editor-helpers.js";
import { drawLines, drawPerson, drawStrokes, failOnPageErrors, keepPicture } from "./helpers.js";
import type { PaletteEntry } from "./helpers.js";
import { makeStage, makeWork, work, workList } from "./work-helpers.js";
import { ADDRESS, FIRST, NOBODY, usedBy } from "./who.js";

/** Makes this run's names unique, and leaves room beside it: a name is no longer than 12 letters. */
const RUN = Date.now().toString(36).slice(-6);

const INK: PaletteEntry[] = [{ id: "line", hex: "#26323b" }];

const FLAT = ["............", "............", "..S......G..", "############"];

interface People {
  people: { id: string; name: string }[];
  me: string;
  picked: boolean;
}

async function everybody(request: APIRequestContext): Promise<People> {
  return (await (await request.get("/api/people")).json()) as People;
}

/** Adds somebody through the API, and returns their id. */
async function add(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.post("/api/people", { data: { name } });
  expect(response.ok(), `POST /api/people ${name}`).toBe(true);
  return ((await response.json()) as { id: string }).id;
}

/** Opens a page of a browser that somebody else uses, and runs `body` with it. */
async function inBrowserOf(
  browser: Browser,
  who: string | null,
  body: (page: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext({
    baseURL: ADDRESS,
    storageState: who === null ? NOBODY : usedBy(who),
  });
  const page = await context.newPage();
  failOnPageErrors(page);
  await body(page);
  await context.close();
}

/** The link that says who plays, and leads to where that is changed. */
function whoPlays(page: Page): Locator {
  return page.getByRole("navigation").getByRole("link", { name: /^つかう人/ });
}

function people(page: Page): Locator {
  return page.getByRole("region", { name: "つかう人" });
}

/** A button with somebody's name on it. */
function named(page: Page, name: string): Locator {
  return people(page).getByRole("list").getByRole("button", { name, exact: true });
}

/** Has somebody else use this browser from here on, by the screen that is for it. */
async function become(page: Page, name: string): Promise<void> {
  await whoPlays(page).click();
  await named(page, name).click();
  await people(page)
    .getByRole("button", { name: `${name}に替わる` })
    .click();
  await expect(whoPlays(page)).toHaveText(`つかう人: ${name}`);
}

test.beforeEach(({ page }) => failOnPageErrors(page));

test.describe("a browser nobody was picked in", () => {
  test.use({ storageState: NOBODY });

  test("is asked nothing while one person plays, nor in the middle of adding a second", async ({
    page,
    request,
  }) => {
    test.skip((await everybody(request)).people.length > 1, "others are there from another run");
    await page.goto("/#/stage-editor");
    await expect(whoPlays(page)).toHaveText("つかう人: プレイヤー");
    await put(page, "ブロック", [5, 5]);

    await whoPlays(page).click();
    await people(page).getByLabel("足す人のなまえ").fill(`ひとりめ${RUN}`);
    await people(page).getByRole("button", { name: "足す" }).click();
    await expect(named(page, `ひとりめ${RUN}`)).toBeVisible();
    await expect(people(page).getByLabel("足す人のなまえ")).toHaveValue("");
    // Whoever added them goes on being who they were, with what they had in hand.
    await expect(people(page).getByRole("heading", { name: "つかう人" })).toBeVisible();
    await page.getByRole("navigation").getByRole("link", { name: "ステージエディタ" }).click();
    await expect(square(page, 5, 5)).toHaveAccessibleName(/ブロック/);
    await page.reload();
    await expect(whoPlays(page)).toHaveText("つかう人: プレイヤー");
    await expect(stageEditor(page)).toBeVisible();
  });

  test("is asked before anything is shown, once there are two, and goes on to where it was going", async ({
    page,
    context,
    request,
  }) => {
    const name = `さくら${RUN}`;
    const id = await add(request, name);
    await page.goto("/#/monsters");
    await expect(people(page).getByRole("heading", { name: "だれが使う？" })).toBeVisible();
    await expect(page.getByRole("region")).toHaveCount(1);
    await expect(people(page).getByLabel("自分のなまえ")).toHaveCount(0);
    // Nobody's name is up there while it is not known who it is.
    await expect(whoPlays(page)).toHaveText("つかう人");
    await named(page, name).click();

    // The same address, with their own first monster.
    await expect(whoPlays(page)).toHaveText(`つかう人: ${name}`);
    await expect(page).toHaveURL(/#\/monsters$/);
    await expect(page.getByRole("region", { name: "なかま" }).getByRole("listitem")).toHaveCount(1);
    expect((await everybody(context.request)).me).toBe(id);

    // It is asked once, and never again: not after a reload, and not in another tab.
    await page.reload();
    await expect(whoPlays(page)).toHaveText(`つかう人: ${name}`);
    const tab = await context.newPage();
    await tab.goto("/#/people");
    await expect(people(tab).locator("[aria-current=true]")).toHaveText(
      `${name}（いま使っている）`,
    );
  });

  test("can have somebody added who is not on the list yet, and goes on asking", async ({
    page,
    request,
  }) => {
    const [one, two] = [`はな${RUN}`, `みお${RUN}`];
    await add(request, one);
    await page.goto("/#/");
    await people(page).getByLabel("足す人のなまえ").fill(two);
    await people(page).getByRole("button", { name: "足す" }).click();
    await expect(named(page, two)).toBeVisible();
    await expect(people(page).getByRole("heading", { name: "だれが使う？" })).toBeVisible();
    await named(page, two).click();
    await expect(whoPlays(page)).toHaveText(`つかう人: ${two}`);
    await expect(page.getByRole("region", { name: "マップ" })).toBeVisible();
  });
});

test("a browser that names somebody who is not there is asked again", async ({
  browser,
  request,
}) => {
  await add(request, `ゆい${RUN}`);
  await inBrowserOf(browser, "somebody-who-is-gone", async (page) => {
    await page.goto("/#/");
    await expect(people(page).getByRole("heading", { name: "だれが使う？" })).toBeVisible();
  });
});

test("somebody else takes over once it was asked twice, and what is unsaved waits for whoever made it", async ({
  page,
  request,
}) => {
  const name = `りん${RUN}`;
  await add(request, name);
  const mine = (await everybody(request)).people.find((each) => each.id === FIRST)?.name ?? "";
  await page.goto("/#/stage-editor");
  await put(page, "ブロック", [5, 5]);
  await expect(square(page, 5, 5)).toHaveAccessibleName(/ブロック/);

  await whoPlays(page).click();
  await expect(people(page)).toContainText("人ごとに、このブラウザに残る。");
  await named(page, name).click();
  await people(page).getByRole("button", { name: "やめる" }).click();
  await expect(whoPlays(page)).not.toHaveText(`つかう人: ${name}`);
  await page.getByRole("navigation").getByRole("link", { name: "ステージエディタ" }).click();
  await expect(square(page, 5, 5)).toHaveAccessibleName(/ブロック/);

  await become(page, name);
  await page.getByRole("navigation").getByRole("link", { name: "ステージエディタ" }).click();
  await expect(square(page, 5, 5)).not.toHaveAccessibleName(/ブロック/);

  await become(page, mine);
  await page.getByRole("navigation").getByRole("link", { name: "ステージエディタ" }).click();
  await expect(square(page, 5, 5)).toHaveAccessibleName(/ブロック/);
});

test("each has a drawing in progress and a look of their own", async ({
  page,
  browser,
  request,
}) => {
  const name = `あおい${RUN}`;
  const id = await add(request, name);
  const mine = (await everybody(request)).people.find((each) => each.id === FIRST)?.name ?? "";
  const pen = page.getByRole("region", { name: "ペンエディタ" });
  const sheet = pen.getByRole("img", { name: "キャンバス" });
  const lines = pen.locator("[data-drawing] path");
  await page.goto("/#/pen");
  await drawLines(page, sheet, [
    [
      [0.3, 0.3],
      [0.7, 0.3],
    ],
  ]);
  await expect(lines).toHaveCount(1);

  await become(page, name);
  await page.getByRole("navigation").getByRole("link", { name: "ペンエディタ" }).click();
  await expect(sheet).toBeVisible();
  await expect(lines).toHaveCount(0);
  for (const y of [0.4, 0.5]) {
    await drawLines(page, sheet, [
      [
        [0.3, y],
        [0.7, y],
      ],
    ]);
  }
  await expect(lines).toHaveCount(2);

  await become(page, mine);
  await page.getByRole("navigation").getByRole("link", { name: "ペンエディタ" }).click();
  await expect(lines).toHaveCount(1);
  await become(page, name);
  await page.getByRole("navigation").getByRole("link", { name: "ペンエディタ" }).click();
  await expect(lines).toHaveCount(2);

  // Dressed by the screen in one browser, and as they were in the other.
  await page.getByRole("navigation").getByRole("link", { name: "きがえ" }).click();
  const closet = page.getByRole("region", { name: "きがえ" });
  await closet.getByLabel("着るスキン").selectOption("species-moss");
  await closet.getByRole("button", { name: "この見た目にする" }).click();
  await expect(closet.getByRole("status")).toHaveText("保存した");
  const look = async (of: Page) =>
    ((await (await of.context().request.get("/api/appearance")).json()) as { skinId: string })
      .skinId;
  expect(await look(page)).toBe("species-moss");
  await inBrowserOf(browser, FIRST, async (other) => {
    expect(await look(other)).not.toBe("species-moss");
  });
  expect((await everybody(page.context().request)).me).toBe(id);
});

test("what somebody made is on everybody's lists with their name, and only theirs to change", async ({
  page,
  browser,
  request,
}) => {
  const name = `こはる${RUN}`;
  const id = await add(request, name);
  const things = { skin: `きつね-${RUN}`, stage: `もり-${RUN}`, work: `もりのきつね-${RUN}` };
  let address = "";
  let drawn = "";
  await inBrowserOf(browser, id, async (theirs) => {
    const asThem = theirs.context().request;
    drawn = await drawStrokes(asThem, things.skin, INK, "creature");
    const stage = await makeStage(asThem, things.stage, FLAT);
    address = `/#/works/${await makeWork(asThem, things.work, [stage], { skins: { friend: drawn } })}`;
    await theirs.goto(address);
    await expect(theirs.getByRole("button", { name: "このさくひんをなおす" })).toBeVisible();
    // Their own have no name after them: there is nobody else to tell them from.
    await theirs.goto("/#/works");
    await expect(
      workList(theirs).getByRole("link", { name: things.work, exact: true }),
    ).toBeVisible();
  });

  await page.goto("/#/works");
  await workList(page)
    .getByRole("link", { name: `${things.work}（${name}）`, exact: true })
    .click();
  await expect(work(page).getByRole("heading", { name: things.work })).toBeVisible();
  await expect(page.getByRole("button", { name: "このさくひんをなおす" })).toHaveCount(0);
  await page.goto("/#/stage");
  await expect(
    page
      .getByRole("region", { name: "ステージの一覧" })
      .getByRole("link", { name: `${things.stage}（${name}）`, exact: true }),
  ).toBeVisible();
  await page.goto("/#/look");
  await expect(
    page.getByRole("region", { name: "きがえ" }).locator(`[data-shelf] [data-skin-id="${drawn}"]`),
  ).toHaveText(`${things.skin}（${name}）`);
  await page.goto("/#/work-editor");
  const maker = page.getByRole("region", { name: "さくひんエディタ" });
  await maker.getByRole("button", { name: `＋${things.stage}（${name}）`, exact: true }).click();
  await expect(maker.locator("[data-stage-name]")).toHaveText([things.stage]);
  await page.goto("/#/made");
  await expect(page.getByRole("region", { name: "ステージ", exact: true })).toBeVisible();
  await expect(page.getByText(things.stage)).toHaveCount(0);

  // Opened by somebody else, a drawing is where a new one begins, and that one is theirs.
  await page.goto(`/#/pen/${drawn}`);
  await page.getByRole("button", { name: "このスキンをエディタで開く" }).click();
  await page
    .getByRole("region", { name: "ペンエディタ" })
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await expect(page).not.toHaveURL(new RegExp(`${drawn}$`));
  await expect(page.getByRole("button", { name: "このスキンをなおす" })).toBeVisible();
  await page.goto(address);
  await expect(work(page)).toBeVisible();
});

test("somebody goes by another name, wherever theirs is", async ({ page, browser, request }) => {
  const [before, after] = [`めい${RUN}`, `めいめい${RUN}`];
  const id = await add(request, before);
  await inBrowserOf(browser, id, async (theirs) => {
    const asThem = theirs.context().request;
    await makeStage(asThem, `にわ-${RUN}`, FLAT);
    await theirs.goto("/#/people");
    const field = people(theirs).getByLabel("自分のなまえ");
    const change = people(theirs).getByRole("button", { name: "変える" });
    await expect(field).toHaveValue(before);
    await expect(change).toBeDisabled();
    await field.fill(after);
    await field.press("Enter");
    await expect(whoPlays(theirs)).toHaveText(`つかう人: ${after}`);
    await expect(change).toBeDisabled();
  });
  await page.goto("/#/stage");
  await expect(
    page.getByRole("link", { name: `にわ-${RUN}（${after}）`, exact: true }),
  ).toBeVisible();
});

test("a name is somebody's once, and is not nothing", async ({ page, request }) => {
  const name = `ひな${RUN}`;
  await add(request, name);
  const count = (await everybody(request)).people.length;
  await page.goto("/#/people");
  const field = people(page).getByLabel("足す人のなまえ");
  const send = people(page).getByRole("button", { name: "足す" });
  await expect(send).toBeDisabled();
  await field.fill("   ");
  await expect(send).toBeDisabled();
  await field.fill(` ${name}`);
  await send.click();
  await expect(people(page).getByRole("alert")).toHaveText(
    "足せなかった（その名前の人は、もういる）",
  );
  // What was typed is still there, to be made another name of.
  await expect(field).toHaveValue(` ${name}`);
  expect((await everybody(request)).people).toHaveLength(count);
  await field.fill(`${name}2`);
  await send.click();
  await expect(people(page).getByRole("alert")).toHaveCount(0);
  await expect(named(page, `${name}2`)).toBeVisible();
});

test("says so when nobody could be picked, and when nobody knows who plays", async ({
  page,
  request,
}) => {
  const name = `えま${RUN}`;
  await add(request, name);
  await page.goto("/#/people");
  const before = await whoPlays(page).textContent();
  await page.route("**/api/me", (route) =>
    route.fulfill({ status: 400, json: { error: { kind: "unknown_person" } } }),
  );
  await named(page, name).click();
  await people(page)
    .getByRole("button", { name: `${name}に替わる` })
    .click();
  await expect(people(page).getByRole("alert")).toHaveText("替われなかった（unknown_person）");
  await expect(whoPlays(page)).toHaveText(before ?? "");

  let broken = true;
  await page.route("**/api/people", (route) =>
    broken ? route.fulfill({ status: 500, json: { error: { kind: "broken" } } }) : route.continue(),
  );
  await page.goto("/#/pen");
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("だれが使うかを読み込めなかった（broken）");
  // Nothing is opened that could be somebody else's.
  await expect(page.getByRole("region", { name: "ペンエディタ" })).toHaveCount(0);
  broken = false;
  await page.getByRole("button", { name: "もういちど読み込む" }).click();
  await expect(page.getByRole("region", { name: "ペンエディタ" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("the admin screens are for the one who was there first", async ({
  page,
  browser,
  request,
}) => {
  const id = await add(request, `そら${RUN}`);
  await page.goto("/admin/");
  await expect(page.getByRole("list", { name: "種族の一覧" })).toBeVisible();
  await inBrowserOf(browser, id, async (theirs) => {
    await theirs.goto("/admin/");
    await expect(theirs.getByRole("alert").first()).toHaveText(
      "管理者ではないので、この画面は使えない。",
    );
  });
});

/** Pictures of who plays, for someone to look at after the run (`keepPicture`). */
test("pictures of being asked, of the screen for it, and of lists with names on them", async ({
  page,
  browser,
  request,
}) => {
  const id = await add(request, `おとうと${RUN}`);
  await inBrowserOf(browser, null, async (nobody) => {
    await nobody.goto("/#/");
    await expect(people(nobody)).toBeVisible();
    await keepPicture(nobody, "people-01-asked");
  });
  await inBrowserOf(browser, id, async (theirs) => {
    const asThem = theirs.context().request;
    const hero = await drawPerson(asThem, `ひと-${RUN}`);
    const stage = await makeStage(asThem, `かわ-${RUN}`, FLAT);
    await makeWork(asThem, `かわのひと-${RUN}`, [stage], { skins: { me: hero } });
    await theirs.goto("/#/people");
    await expect(people(theirs)).toBeVisible();
    await keepPicture(theirs, "people-02-screen");
  });
  await page.goto("/#/works");
  await expect(workList(page).getByRole("listitem").first()).toBeVisible();
  await keepPicture(page, "people-03-works");
  await page.setViewportSize({ width: 400, height: 800 });
  await page.goto("/#/people");
  await expect(people(page)).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(400);
  await keepPicture(page, "people-04-narrow-window");
});
