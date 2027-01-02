/**
 * What a player made, afterwards: a drawing, a stage and a map are mended, a
 * monster and a move are opened to be written over, and what is not wanted
 * any more is put away.
 *
 * What a mend writes down is for the tests of the API to say, and so is who
 * may. These go through the screens: that saving over a drawing changes the
 * works and the monsters it is in and what is worn, that an editor knows
 * which one it has in hand, and that nothing that is put away is lost.
 *
 * Everybody in this run is one player, so the list of what they made has
 * what the tests before made too. Everything here is found by its name.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { KEPT, editor as stageEditor, keep, put, rows } from "./editor-helpers.js";
import {
  DEFAULT_LOOK,
  drawBars,
  drawLines,
  drawPerson,
  drawStrokes,
  failOnPageErrors,
  keepPicture,
  wear,
  worn,
} from "./helpers.js";
import type { PaletteEntry, Spot } from "./helpers.js";
import {
  addingMap,
  battle,
  expectIn,
  inHand,
  keepMap,
  keptMap,
  kindOf,
  listed,
  makeMap,
  makeMapWork,
  mapEditor,
  mapKeptSaid,
  mapOrder,
  meeting,
  ownMaps,
  paint,
  partner,
  play,
  search,
  standIn,
  whichMap,
} from "./map-helpers.js";
import {
  drawing,
  keepMonster,
  keptMonster,
  keptSaid,
  knows,
  makeMonster,
  makeMove,
  monsterEditor,
  monsterName,
  monstersCalled,
  moveForm,
  moveNamed,
  movesCalled,
  openMonsterEditor,
  stat,
} from "./monster-helpers.js";
import { stage } from "./stage-helpers.js";
import {
  castOf,
  keepWork,
  makeStage,
  makeWork,
  openWork,
  order,
  work,
  workEditor,
  workList,
} from "./work-helpers.js";

/** Makes this run's names unique, so a run against a server that is still up from the last one works. */
const RUN = Date.now().toString(36);

const INK: PaletteEntry[] = [{ id: "line", hex: "#26323b" }];

const BARS: PaletteEntry[] = [
  { id: "skin", hex: "#e8b98a" },
  { id: "shirt", hex: "#3f7bd6" },
  { id: "pants", hex: "#2f3a56" },
  { id: "shoes", hex: "#7a4a2a" },
  { id: "hair", hex: "#5a3921" },
];

/** Flat ground, with the flag near the end of it and one enemy where the player does not go. */
const FLAT = [
  "................", // 0
  "................", // 1
  "................", // 2
  "..S........G.^E^", // 3
  "################", // 4
];

/** A line across the sheet, above the one that `drawStrokes` puts there. */
const HIGHER: Spot[] = [
  [0.3, 0.3],
  [0.7, 0.3],
];

/** The list of what a player made, for one who made nothing: as the server says it. */
const NOTHING_MADE = { skins: [], stages: [], works: [], maps: [], species: [], moves: [] };

type Kind = "絵" | "ステージ" | "さくひん" | "マップ" | "モンスター" | "わざ";

function made(page: Page): Locator {
  return page.getByRole("region", { name: "つくったもの" });
}

/** The part of the list that is of one kind. */
function kind(page: Page, name: Kind): Locator {
  return made(page).getByRole("region", { name, exact: true });
}

/** The things of one kind that have a name, put away or not: what is put away is there once it is opened. */
function things(page: Page, of: Kind, name: string): Locator {
  return kind(page, of)
    .getByRole("listitem")
    .filter({ has: page.getByText(name, { exact: true }) });
}

function putAway(page: Page, of: Kind): Locator {
  return kind(page, of).locator("details");
}

/** Opens the list of what the player made, and waits for it. */
async function openMade(page: Page): Promise<void> {
  await page.goto("/#/made");
  await expect(kind(page, "絵")).toBeVisible();
}

function penEditor(page: Page): Locator {
  return page.getByRole("region", { name: "ペンエディタ" });
}

/** Which one an editor says it has in hand: a new one, or one that is saved. */
function which(editor: Locator): Locator {
  return editor.locator("[data-which]");
}

const MENDING = /を、なおしている。$/;
const NEW = /^あたらしい/;

async function drawHigher(page: Page): Promise<void> {
  await drawLines(page, penEditor(page).getByRole("img", { name: "キャンバス" }), [HIGHER]);
}

const saveDrawing = (page: Page) =>
  penEditor(page).getByRole("button", { name: "保存", exact: true }).click();

/** The id at the end of the address, once it is another one than this. */
async function nextId(page: Page, at: "pen" | "skins" | "stages", old: string): Promise<string> {
  const address = new RegExp(`#/${at}/(?!${old}$)([0-9a-f-]{36})$`);
  await expect(page).toHaveURL(address);
  return address.exec(page.url())?.[1] ?? "";
}

test.describe("mending a drawing", () => {
  test.beforeEach(({ page }) => failOnPageErrors(page));

  // The tests after these find the player by the default look.
  test.afterEach(async ({ request }) => {
    await wear(request, DEFAULT_LOOK);
  });

  test("changes it in the works it is in, and in what is worn", async ({ page, request }) => {
    const name = `いぬ-${RUN}`;
    const old = await drawStrokes(request, name, INK, "creature");
    const hill = await makeStage(request, `やま-${RUN}`, FLAT);
    const game = await makeWork(request, `いぬのぼうけん-${RUN}`, [hill], {
      skins: { enemy: old },
    });
    await wear(request, { skinId: old, parts: {}, colours: [{ id: "line", hex: "#cc3344" }] });
    await openWork(page, game);
    await expect(work(page).locator("[data-enemy] svg path")).toHaveCount(1);

    await openMade(page);
    const dog = things(page, "絵", name);
    await expect(dog.locator("svg path")).toHaveCount(1);
    await dog.getByRole("button", { name: "なおす" }).click();
    await expect(page).toHaveURL(new RegExp(`#/pen/${old}$`));
    await expect(which(penEditor(page))).toHaveText(MENDING);
    await expect(penEditor(page).getByLabel("スキンの名前")).toHaveValue(name);
    await drawHigher(page);
    await saveDrawing(page);

    // It is another skin, and the one the player wears, in the colour that was chosen.
    const id = await nextId(page, "pen", old);
    await expect
      .poll(() => worn(request))
      .toEqual({ skinId: id, parts: {}, colours: [{ id: "line", hex: "#cc3344" }] });
    // The enemy in the work is drawn in it.
    await openWork(page, game);
    await expect(work(page).locator("[data-enemy] svg path")).toHaveCount(2);
    // On the list it is in the old one's place, and the old one is put away.
    const asked: string[] = [];
    page.on("request", (sent) => asked.push(new URL(sent.url()).pathname));
    await openMade(page);
    await expect(things(page, "絵", name)).toHaveCount(1);
    await expect(things(page, "絵", name).locator("svg path")).toHaveCount(2);
    // There can be a good many of those, and nothing is asked about them before somebody looks.
    expect(asked).toContain(`/api/skins/${id}`);
    expect(asked).not.toContain(`/api/skins/${old}`);
    await putAway(page, "絵").locator("summary").click();
    await expect(things(page, "絵", name)).toHaveCount(2);
    await expect(things(page, "絵", name).last().locator("svg path")).toHaveCount(1);
  });

  test("changes it in the monsters its maker made, and in the one that is in the making", async ({
    page,
    request,
  }) => {
    const [name, monster] = [`かいじゅうのえ-${RUN}`, `えのかわるこ-${RUN}`];
    const old = await drawStrokes(request, name, INK, "creature");
    const id = await makeMonster(request, monster, { skinId: old });
    const goTo = (link: string) =>
      page.getByRole("navigation").getByRole("link", { name: link, exact: true }).click();

    await openMonsterEditor(page);
    await keptMonster(page, monster)
      .getByRole("button", { name: /ばんめをなおす$/ })
      .click();
    await expect(drawing(page).locator("[data-portrait] svg path")).toHaveCount(1);

    // From here on the page is not loaded again: the monster stays in the editor.
    await goTo("つくったもの");
    await things(page, "絵", name).getByRole("button", { name: "なおす" }).click();
    await drawHigher(page);
    await saveDrawing(page);
    const next = await nextId(page, "pen", old);

    await goTo("モンスターエディタ");
    await expect(which(monsterEditor(page))).toHaveText(MENDING);
    // The one in hand is drawn in the new one, and so is the one on the list, which is the server's.
    await expect(drawing(page).locator("[data-portrait] svg path")).toHaveCount(2);
    await expect(keptMonster(page, monster).locator("svg path")).toHaveCount(2);
    expect(await monstersCalled(request, monster)).toMatchObject([{ id, skinId: next }]);
    // Kept from here, it is not drawn in the old one again.
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    expect(await monstersCalled(request, monster)).toMatchObject([{ id, skinId: next }]);
  });

  test("goes on with the one that was just saved, until a new one is begun", async ({ page }) => {
    const name = `つづき-${RUN}`;
    await page.goto("/#/pen");
    await expect(which(penEditor(page))).toHaveText(NEW);
    await drawHigher(page);
    await penEditor(page).getByLabel("スキンの名前").fill(name);
    await saveDrawing(page);
    const first = await nextId(page, "pen", "");
    await expect(which(penEditor(page))).toHaveText(MENDING);

    await drawLines(page, penEditor(page).getByRole("img", { name: "キャンバス" }), [
      [
        [0.4, 0.5],
        [0.6, 0.5],
      ],
    ]);
    await saveDrawing(page);
    await nextId(page, "pen", first);
    await openMade(page);
    await expect(things(page, "絵", name)).toHaveCount(1);
    await expect(things(page, "絵", name).locator("svg path")).toHaveCount(2);

    // Begun anew, the next one that is saved is one more.
    await page.getByRole("navigation").getByRole("link", { name: "ペンエディタ" }).click();
    await penEditor(page).getByRole("button", { name: "新しく描く" }).click();
    await penEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(which(penEditor(page))).toHaveText(NEW);
    await drawHigher(page);
    await penEditor(page).getByLabel("スキンの名前").fill(name);
    await saveDrawing(page);
    await nextId(page, "pen", "");
    await openMade(page);
    await expect(things(page, "絵", name)).toHaveCount(2);
  });

  test("is still that once the page was closed and opened again", async ({ page, request }) => {
    const name = `とじる-${RUN}`;
    const old = await drawStrokes(request, name, INK);
    await page.goto(`/#/pen/${old}`);
    await page.getByRole("button", { name: "このスキンをなおす" }).click();
    await expect(which(penEditor(page))).toHaveText(MENDING);
    await drawHigher(page);

    await page.goto("/#/pen");
    await page.reload();
    await expect(which(penEditor(page))).toHaveText(MENDING);
    await saveDrawing(page);
    await nextId(page, "pen", old);
    await openMade(page);
    await expect(things(page, "絵", name)).toHaveCount(1);
  });

  test("leaves it as it is, where what was drawn is saved as another one", async ({
    page,
    request,
  }) => {
    const name = `もと-${RUN}`;
    const old = await drawStrokes(request, name, INK);
    const hill = await makeStage(request, `はら-${RUN}`, FLAT);
    const game = await makeWork(request, `もとのまま-${RUN}`, [hill], { skins: { enemy: old } });
    await page.goto(`/#/pen/${old}`);
    await page.getByRole("button", { name: "このスキンをなおす" }).click();
    await drawHigher(page);
    await penEditor(page).getByLabel("スキンの名前").fill(`べつの-${RUN}`);
    await penEditor(page).getByRole("button", { name: "べつのスキンとして保存" }).click();
    await nextId(page, "pen", old);

    await openMade(page);
    await expect(things(page, "絵", name).locator("svg path")).toHaveCount(1);
    await expect(things(page, "絵", `べつの-${RUN}`).locator("svg path")).toHaveCount(2);
    await openWork(page, game);
    await expect(work(page).locator("[data-enemy] svg path")).toHaveCount(1);
  });

  test("is done to one in dots in the dot editor", async ({ page, request }) => {
    const name = `ドット-${RUN}`;
    const old = await drawBars(request, name, BARS, 2);
    await openMade(page);
    await things(page, "絵", name).getByRole("button", { name: "なおす" }).click();
    await expect(page).toHaveURL(new RegExp(`#/skins/${old}$`));
    const editor = page.getByRole("region", { name: "スキンエディタ" });
    await expect(which(editor)).toHaveText(MENDING);
    await editor.getByRole("button", { name: "このパーツを消す" }).click();
    await editor.getByRole("button", { name: "保存", exact: true }).click();

    const id = await nextId(page, "skins", old);
    await expect(which(editor)).toHaveText(MENDING);
    const saved = page.getByRole("region", { name: "保存されたスキン" });
    // The body was cleared, and the four other bars are there.
    await expect(saved.locator("svg rect")).toHaveCount(4);
    const offered = async () => {
      const all = (await (await request.get("/api/skins")).json()) as {
        id: string;
        name: string;
      }[];
      return all.filter((skin) => skin.name === name).map((skin) => skin.id);
    };
    expect(await offered()).toEqual([id]);
    // Saved once more, it is this one that is mended, and not the one before it again.
    await editor.getByRole("button", { name: "保存", exact: true }).click();
    const next = await nextId(page, "skins", id);
    expect(await offered()).toEqual([next]);
  });

  test("is for whoever drew it: anybody else's is opened to begin a new one from", async ({
    page,
    request,
  }) => {
    const name = `ひとの-${RUN}`;
    const theirs = await drawStrokes(request, name, INK);
    // There is one player in this run. What they made is said to be nobody's of theirs.
    await page.route("**/api/made", (route) => route.fulfill({ json: NOTHING_MADE }));
    await page.goto(`/#/pen/${theirs}`);
    await page.getByRole("button", { name: "このスキンをエディタで開く" }).click();
    await expect(penEditor(page).getByLabel("スキンの名前")).toHaveValue(name);
    await expect(which(penEditor(page))).toHaveText(NEW);
    await expect(
      penEditor(page).getByRole("button", { name: "べつのスキンとして保存" }),
    ).toHaveCount(0);
    await saveDrawing(page);
    await nextId(page, "pen", theirs);
    const all = (await (await request.get("/api/skins")).json()) as { name: string }[];
    expect(all.filter((skin) => skin.name === name)).toHaveLength(2);
  });

  test("can be opened as well when nobody can say whose it is", async ({ page, request }) => {
    const drawn = await drawStrokes(request, `だれの-${RUN}`, INK);
    await page.route("**/api/made", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await page.goto(`/#/pen/${drawn}`);
    await page.getByRole("button", { name: "このスキンをエディタで開く" }).click();
    await expect(which(penEditor(page))).toHaveText(NEW);
  });

  test("says so when it cannot be, and what was drawn can still be saved as another one", async ({
    page,
    request,
  }) => {
    const old = await drawStrokes(request, `きえた-${RUN}`, INK);
    await page.route("**/api/skins/*/mends", (route) =>
      route.fulfill({ status: 404, json: { error: { kind: "not_found" } } }),
    );
    await page.goto(`/#/pen/${old}`);
    await page.getByRole("button", { name: "このスキンをなおす" }).click();
    await drawHigher(page);
    await saveDrawing(page);
    await expect(penEditor(page).getByRole("alert")).toHaveText("保存できなかった（not_found）");
    await expect(which(penEditor(page))).toHaveText(MENDING);
    await penEditor(page).getByRole("button", { name: "べつのスキンとして保存" }).click();
    await nextId(page, "pen", old);
  });
});

test.describe("mending a stage", () => {
  test.beforeEach(({ page }) => failOnPageErrors(page));

  test("changes it in the works it is in, every time it is in one", async ({ page, request }) => {
    const [hillName, riverName] = [`なおすやま-${RUN}`, `かわ-${RUN}`];
    const hill = await makeStage(request, hillName, FLAT);
    const river = await makeStage(request, riverName, FLAT);
    const game = await makeWork(request, `やまとかわ-${RUN}`, [hill, river, hill]);

    await page.goto(`/#/stages/${hill}`);
    await page.getByRole("button", { name: "このステージをなおす" }).click();
    await expect(which(stageEditor(page))).toHaveText(MENDING);
    await put(page, "ほし", [6, 3]);
    await stageEditor(page).getByLabel("なまえ").fill(`たかいやま-${RUN}`);
    await keep(page).click();

    const id = await nextId(page, "stages", hill);
    // What is on screen came back from the server.
    await expect(stage(page).locator("[data-stars]")).toHaveAccessibleName("ほし 0／1");
    const list = page.getByRole("region", { name: "ステージの一覧" });
    await expect(list.locator(`a[href="#/stages/${id}"]`)).toHaveText(`たかいやま-${RUN}`);
    await expect(list.getByRole("link", { name: hillName, exact: true })).toHaveCount(0);

    await openWork(page, game);
    const stages = page.getByRole("region", { name: "このさくひんのステージ" });
    await expect(stages.getByRole("listitem")).toHaveText([
      `たかいやま-${RUN}`,
      riverName,
      `たかいやま-${RUN}`,
    ]);
    await expect(stage(page).locator("[data-stars]")).toHaveAccessibleName("ほし 0／1");
  });

  test("changes it in the work that is in the making, too", async ({ page, request }) => {
    const [hillName, riverName] = [`いえ-${RUN}`, `みち-${RUN}`];
    const hill = await makeStage(request, hillName, FLAT);
    const river = await makeStage(request, riverName, FLAT);
    const dog = await drawStrokes(request, `ねこ-${RUN}`, INK);
    const game = await makeWork(request, `いえとみち-${RUN}`, [hill, river], {
      skins: { friend: dog },
    });
    const goTo = (name: string) =>
      page.getByRole("navigation").getByRole("link", { name, exact: true }).click();

    await openWork(page, game);
    await page.getByRole("button", { name: "このさくひんをなおす" }).click();
    await expect(order(page)).toHaveText([hillName, riverName]);

    // From here on the page is not loaded again: the work stays in the editor.
    await goTo("つくったもの");
    await things(page, "ステージ", hillName).getByRole("button", { name: "なおす" }).click();
    await put(page, "ブロック", [5, 1]);
    await stageEditor(page).getByLabel("なまえ").fill(`おおきいいえ-${RUN}`);
    await keep(page).click();
    const house = await nextId(page, "stages", hill);
    await goTo("つくったもの");
    await things(page, "絵", `ねこ-${RUN}`).getByRole("button", { name: "なおす" }).click();
    await drawHigher(page);
    await saveDrawing(page);
    const cat = await nextId(page, "pen", dog);

    await page.goto("/#/work-editor");
    await expect(which(workEditor(page))).toHaveText(MENDING);
    await expect(order(page)).toHaveText([`おおきいいえ-${RUN}`, riverName]);
    await expect(castOf(page, "ともだち").locator("svg path")).toHaveCount(2);
    await keepWork(page).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${game}$`));
    const kept = (await (await request.get(`/api/works/${game}`)).json()) as {
      places: { stages: { id: string }[] };
      cast: { skins: Record<string, string> };
    };
    expect(kept.places.stages.map((each) => each.id)).toEqual([house, river]);
    expect(kept.cast.skins).toEqual({ friend: cat });
  });

  test("goes on with the one that was just kept, until a new one is begun", async ({ page }) => {
    const name = `つづくステージ-${RUN}`;
    const nav = page.getByRole("navigation");
    await page.goto("/#/stage-editor");
    await expect(which(stageEditor(page))).toHaveText(NEW);
    await stageEditor(page).getByLabel("なまえ").fill(name);
    await keep(page).click();
    await expect(page).toHaveURL(KEPT);
    const first = KEPT.exec(page.url())?.[1] ?? "";

    await nav.getByRole("link", { name: "ステージエディタ" }).click();
    await expect(which(stageEditor(page))).toHaveText(MENDING);
    await put(page, "ブロック", [5, 5]);
    await keep(page).click();
    const second = await nextId(page, "stages", first);

    // As another one, and the one in hand from then on is that other one.
    await nav.getByRole("link", { name: "ステージエディタ" }).click();
    await stageEditor(page).getByRole("button", { name: "べつのステージとして保存" }).click();
    await nextId(page, "stages", second);
    await openMade(page);
    await expect(things(page, "ステージ", name)).toHaveCount(2);

    await nav.getByRole("link", { name: "ステージエディタ" }).click();
    await stageEditor(page).getByRole("button", { name: "新しく作る" }).click();
    await stageEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(which(stageEditor(page))).toHaveText(NEW);
    await stageEditor(page).getByLabel("なまえ").fill(name);
    await keep(page).click();
    await expect(page).toHaveURL(KEPT);
    await openMade(page);
    await expect(things(page, "ステージ", name)).toHaveCount(3);
  });

  test("puts it in the editor in place of what is there, as the list says it will", async ({
    page,
    request,
  }) => {
    const name = `のはら-${RUN}`;
    await makeStage(request, name, FLAT);
    await page.goto("/#/stage-editor");
    await stageEditor(page).getByLabel("なまえ").fill("まだ保存していない");
    await page.getByRole("navigation").getByRole("link", { name: "つくったもの" }).click();

    await expect(made(page)).toContainText("いまそのエディタにあるものは、置きかわる。");
    await things(page, "ステージ", name).getByRole("button", { name: "なおす" }).click();
    await expect(stageEditor(page).getByLabel("なまえ")).toHaveValue(name);
  });

  test("does not take what comes back late for what is in the editor by then", async ({ page }) => {
    const name = `おそい-${RUN}`;
    let letThrough: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      letThrough = resolve;
    });
    await page.route("**/api/stages", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await page.goto("/#/stage-editor");
    await stageEditor(page).getByLabel("なまえ").fill(name);
    await keep(page).click();
    await stageEditor(page).getByRole("button", { name: "新しく作る" }).click();
    await stageEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    letThrough();
    await expect(page).toHaveURL(KEPT);

    // Kept now, this one is a stage of its own, and not in the place of the one before.
    await page.getByRole("navigation").getByRole("link", { name: "ステージエディタ" }).click();
    await expect(which(stageEditor(page))).toHaveText(NEW);
    await expect.poll(() => rows(page, 9, 10)).toEqual(["..S..........................G.."]);
  });
});

test.describe("mending a map", () => {
  test.beforeEach(({ page }) => failOnPageErrors(page));

  /** A map of two rows: in at the top left, grass in the middle, out at the top right. */
  const MEADOW = ["@.g.>", "....."];

  test("changes it in the works it is in, and leaves whoever plays where they were", async ({
    page,
    request,
  }) => {
    const [before, after, cave] = [`なおすのはら-${RUN}`, `ぬれたのはら-${RUN}`, `おく-${RUN}`];
    const field = await makeMap(request, before, MEADOW);
    const game = await makeMapWork(request, `のはらとおく-${RUN}`, [
      field,
      await makeMap(request, cave, ["@....", "..g.>"]),
    ]);
    await play(request, game);
    await standIn(request, game, 0, { x: 3, y: 0 });

    await openMade(page);
    await things(page, "マップ", before).getByRole("button", { name: "なおす" }).click();
    await expect(inHand(page)).toHaveText(MENDING);
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue(before);
    await paint(page, "みず", 1, 1);
    await mapEditor(page).getByLabel("なまえ").fill(after);
    await keepMap(page).click();
    await expect(mapKeptSaid(page)).toHaveText("保存した。");
    // The list is the server's: the one that was mended is not on it any more.
    await expect(listed(page, after)).toHaveCount(1);
    await expect(listed(page, before)).toHaveCount(0);

    await openWork(page, game);
    await expect(whichMap(page)).toHaveText(`1／2 ${after}`);
    await expectIn(page, 3, 0, 5);
    await expect(
      work(page)
        .locator("[data-tile]")
        .nth(5 + 1),
    ).toHaveAttribute("data-tile", "water");

    // The one before is put away, and not gone.
    await openMade(page);
    await expect(
      things(page, "マップ", after).getByRole("button", { name: "しまう" }),
    ).toBeVisible();
    await expect(things(page, "マップ", before)).toHaveCount(0);
    await putAway(page, "マップ").locator("summary").click();
    await expect(
      things(page, "マップ", before).getByRole("button", { name: "もどす" }),
    ).toBeVisible();
    expect(await keptMap(request, field)).toMatchObject({ name: before });
  });

  test("changes it in the work that is in the making, too", async ({ page, request }) => {
    const [before, after, cave] = [`みずうみ-${RUN}`, `おおきいみずうみ-${RUN}`, `はやし-${RUN}`];
    const lake = await makeMap(request, before, MEADOW);
    const wood = await makeMap(request, cave, ["@....", "..g.>"]);
    const game = await makeMapWork(request, `みずうみとはやし-${RUN}`, [lake, wood, lake]);
    const goTo = (name: string) =>
      page.getByRole("navigation").getByRole("link", { name, exact: true }).click();

    await openWork(page, game);
    await page.getByRole("button", { name: "このさくひんをなおす" }).click();
    await expect(mapOrder(page)).toHaveText([before, cave, before]);

    // From here on the page is not loaded again: the work stays in the editor.
    await goTo("つくったもの");
    await things(page, "マップ", before).getByRole("button", { name: "なおす" }).click();
    await mapEditor(page).getByLabel("なまえ").fill(after);
    await keepMap(page).click();
    await expect(mapKeptSaid(page)).toHaveText("保存した。");
    const mended = (await ownMaps(request)).find((map) => map.name === after)?.id;

    await page.goto("/#/work-editor");
    await expect(which(workEditor(page))).toHaveText(MENDING);
    await expect(mapOrder(page)).toHaveText([after, cave, after]);
    // The one before is not among what can be put in, and the mended one is.
    await expect(addingMap(page, after)).toBeVisible();
    await expect(addingMap(page, before)).toHaveCount(0);
    await keepWork(page).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${game}$`));
    const kept = (await (await request.get(`/api/works/${game}`)).json()) as {
      places: { maps: { id: string }[] };
    };
    expect(kept.places.maps.map((each) => each.id)).toEqual([mended, wood, mended]);
  });
});

test.describe("a monster and a move, from the list of what was made", () => {
  test.beforeEach(({ page }) => failOnPageErrors(page));

  const goTo = (page: Page, link: string) =>
    page.getByRole("navigation").getByRole("link", { name: link, exact: true }).click();

  test("opens a monster in the monster editor, in place of what is in hand, to be kept as the same one", async ({
    page,
    request,
  }) => {
    const [name, next, tail] = [`ひらくこ-${RUN}`, `ひらいたこ-${RUN}`, `ひらくしっぽ-${RUN}`];
    const tailId = await makeMove(request, tail, 8);
    const id = await makeMonster(request, name, { maxHp: 27, moveIds: [tailId] });
    await openMonsterEditor(page);
    await monsterName(page).fill("まだ保存していない");

    await goTo(page, "つくったもの");
    await things(page, "モンスター", name).getByRole("button", { name: "なおす" }).click();
    await expect(page).toHaveURL(/#\/monster-editor$/);
    await expect(which(monsterEditor(page))).toHaveText(MENDING);
    await expect(monsterName(page)).toHaveValue(name);
    await expect(stat(page, "HP")).toHaveValue("27");
    await expect(knows(page, tail)).toBeChecked();
    await expect(knows(page, "かじる")).not.toBeChecked();

    await monsterName(page).fill(next);
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    expect(await monstersCalled(request, name)).toEqual([]);
    expect(await monstersCalled(request, next)).toMatchObject([{ id, maxHp: 27 }]);
  });

  test("opens a move in the small form of the monster editor, and leaves the monster in hand as it is", async ({
    page,
    request,
  }) => {
    const name = `ひらくわざ-${RUN}`;
    const id = await makeMove(request, name, 6);
    await openMonsterEditor(page);
    await monsterName(page).fill("つくりかけのこ");

    await goTo(page, "つくったもの");
    await things(page, "わざ", name).getByRole("button", { name: "なおす" }).click();
    await expect(page).toHaveURL(/#\/monster-editor$/);
    const form = moveForm(page);
    await expect(form.getByRole("heading")).toHaveText("わざをなおす");
    await expect(form.getByLabel("わざのなまえ")).toHaveValue(name);
    await expect(form.getByLabel("いりょく")).toHaveValue("6");
    await expect(which(monsterEditor(page))).toHaveText(NEW);
    await expect(monsterName(page)).toHaveValue("つくりかけのこ");

    await form.getByLabel("いりょく").fill("16");
    await form.getByRole("button", { name: "わざを書きかえる" }).click();
    await expect(moveNamed(page, name)).toContainText("（いりょく 16）");
    expect(await movesCalled(request, name)).toMatchObject([{ id, power: 16 }]);
  });

  test("says so when one is no longer there to open, and when the list it is on cannot be read", async ({
    page,
    request,
  }) => {
    const [monster, move] = [`いないこ-${RUN}`, `ないわざ-${RUN}`];
    await makeMonster(request, monster);
    await makeMove(request, move);
    await openMade(page);
    const said = made(page).getByRole("alert");

    // Gone from the lists since the page was opened.
    await page.route("**/api/species", (route) => route.fulfill({ json: [] }));
    await things(page, "モンスター", monster).getByRole("button", { name: "なおす" }).click();
    await expect(said).toHaveText("開けなかった（not_found）");
    await page.route("**/api/moves", (route) => route.fulfill({ json: [] }));
    await things(page, "わざ", move).getByRole("button", { name: "しまう" }).click();
    await expect(said).toHaveCount(0);
    await putAway(page, "わざ").locator("summary").click();
    await things(page, "わざ", move).getByRole("button", { name: "もどす" }).click();
    await things(page, "わざ", move).getByRole("button", { name: "なおす" }).click();
    await expect(said).toHaveText("開けなかった（not_found）");

    await page.unroute("**/api/moves");
    await page.route("**/api/moves", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await things(page, "モンスター", monster).getByRole("button", { name: "なおす" }).click();
    await expect(said).toHaveText("開けなかった（broken）");
    await expect(page).toHaveURL(/#\/made$/);
  });
});

test.describe("putting away", () => {
  test.beforeEach(({ page }) => failOnPageErrors(page));

  test.afterEach(async ({ request }) => {
    await wear(request, DEFAULT_LOOK);
  });

  test("takes a stage off the lists, and leaves it in the work that has it", async ({
    page,
    request,
  }) => {
    const name = `しまうステージ-${RUN}`;
    const hill = await makeStage(request, name, FLAT);
    const game = await makeWork(request, `しまってもあそべる-${RUN}`, [hill]);
    await openMade(page);
    await things(page, "ステージ", name).getByRole("button", { name: "しまう" }).click();
    await expect(things(page, "ステージ", name)).toHaveCount(0);

    await page.goto("/#/stage");
    const list = page.getByRole("region", { name: "ステージの一覧" });
    await expect(list.getByRole("link", { name: "みほんのステージ" })).toBeVisible();
    await expect(list.getByRole("link", { name, exact: true })).toHaveCount(0);
    await openWork(page, game);
    await expect(work(page).getByRole("heading", { name: `1／1 ${name}` })).toBeVisible();

    // Brought out, it is back where it was.
    await openMade(page);
    await putAway(page, "ステージ").locator("summary").click();
    const away = putAway(page, "ステージ")
      .getByRole("listitem")
      .filter({ has: page.getByText(name, { exact: true }) });
    await expect(away.getByRole("button", { name: "なおす" })).toHaveCount(0);
    await away.getByRole("button", { name: "もどす" }).click();
    await expect(away).toHaveCount(0);
    await expect(
      things(page, "ステージ", name).getByRole("button", { name: "しまう" }),
    ).toBeVisible();
    await page.goto("/#/stage");
    await expect(list.getByRole("link", { name, exact: true })).toBeVisible();
  });

  test("takes a map off the lists, and leaves it in the work that has it", async ({
    page,
    request,
  }) => {
    const [name, stays] = [`しまうマップ-${RUN}`, `のこるマップ-${RUN}`];
    const meadow = await makeMap(request, name, ["@.g.>", "....."]);
    await makeMap(request, stays, ["@.g.>", "....."]);
    const game = await makeMapWork(request, `しまってもあるける-${RUN}`, [meadow]);
    await openMade(page);
    await things(page, "マップ", name).getByRole("button", { name: "しまう" }).click();
    await expect(things(page, "マップ", name)).toHaveCount(0);

    // Nowhere a map is chosen has it. The one beside it is there, so the lists are.
    await page.goto("/#/map-editor");
    await expect(listed(page, stays)).toHaveCount(1);
    await expect(listed(page, name)).toHaveCount(0);
    await page.goto("/#/work-editor");
    await kindOf(page, "マップをならべる").click();
    await expect(addingMap(page, stays)).toBeVisible();
    await expect(addingMap(page, name)).toHaveCount(0);
    // The work is walked as before.
    await openWork(page, game);
    await expect(whichMap(page)).toHaveText(`1／1 ${name}`);

    // Brought out, it is back where it was.
    await openMade(page);
    await putAway(page, "マップ").locator("summary").click();
    const away = putAway(page, "マップ")
      .getByRole("listitem")
      .filter({ has: page.getByText(name, { exact: true }) });
    await expect(away.getByRole("button", { name: "なおす" })).toHaveCount(0);
    await away.getByRole("button", { name: "もどす" }).click();
    await expect(away).toHaveCount(0);
    await expect(
      things(page, "マップ", name).getByRole("button", { name: "しまう" }),
    ).toBeVisible();
    await page.goto("/#/map-editor");
    await expect(listed(page, name)).toHaveCount(1);
  });

  test("takes a work off the list of works", async ({ page, request }) => {
    const name = `しまうさくひん-${RUN}`;
    const game = await makeWork(request, name, [await makeStage(request, `のはら-${RUN}`, FLAT)]);
    await page.goto("/#/works");
    await expect(workList(page).getByRole("link", { name, exact: true })).toBeVisible();
    await page.getByRole("navigation").getByRole("link", { name: "つくったもの" }).click();
    const thing = things(page, "さくひん", name);
    await expect(thing.getByRole("link", { name })).toHaveAttribute("href", `#/works/${game}`);
    await thing.getByRole("button", { name: "しまう" }).click();
    await expect(thing).toHaveCount(0);
    await page.goto("/#/works");
    await expect(
      workList(page).getByRole("list").or(workList(page).locator("[data-none]")),
    ).toBeVisible();
    await expect(workList(page).getByRole("link", { name, exact: true })).toHaveCount(0);
  });

  test("leaves a drawing on whoever wears it, and among what they can choose", async ({
    page,
    request,
  }) => {
    const name = `きているえ-${RUN}`;
    const hero = await drawStrokes(request, name, INK);
    await wear(request, { skinId: hero, parts: {}, colours: [] });
    await openMade(page);
    await things(page, "絵", name).getByRole("button", { name: "しまう" }).click();
    await expect(things(page, "絵", name)).toHaveCount(0);

    await page.goto("/#/look");
    const wardrobe = page.getByRole("region", { name: "きがえ" });
    const choice = wardrobe.getByLabel("着るスキン");
    await expect(choice).toHaveValue(hero);
    await expect(choice.locator("option:checked")).toHaveText("いまは一覧に無い絵");
    await expect(wardrobe.locator("[data-look] svg path")).toHaveCount(1);
    // On the shelf of pictures it is the one that is chosen, and it can be gone back to.
    const onShelf = wardrobe.locator(`[data-shelf] [data-skin-id="${hero}"]`);
    await expect(onShelf).toHaveAttribute("aria-pressed", "true");
    await choice.selectOption("player-default");
    await expect(onShelf).toHaveAttribute("aria-pressed", "false");
    await onShelf.click();
    await expect(choice).toHaveValue(hero);
  });

  test("takes a monster off what there is to choose, and leaves it where it is met and given", async ({
    page,
    request,
  }) => {
    const name = `しまうモンスター-${RUN}`;
    const id = await makeMonster(request, name);
    const meadow = await makeMap(request, `しまうこののはら-${RUN}`, ["@.g.>", "....."], [id]);
    const game = await makeMapWork(request, `しまうこのさくひん-${RUN}`, [meadow], {
      partnerId: id,
    });
    await openMade(page);
    await things(page, "モンスター", name).getByRole("button", { name: "しまう" }).click();
    await expect(things(page, "モンスター", name)).toHaveCount(0);

    // Nowhere a monster is chosen has it.
    await page.goto("/#/map-editor");
    await expect(meeting(page, "モリダマ")).toBeVisible();
    await expect(meeting(page, name)).toHaveCount(0);
    await openMonsterEditor(page);
    await expect(keptMonster(page, name)).toHaveCount(0);
    // The work gives it, and the grass of its map has it, as before.
    await play(request, game);
    await standIn(request, game, 0, { x: 2, y: 0 });
    await openWork(page, game);
    await expect(partner(page).getByText(name, { exact: true })).toBeVisible();
    await search(page).click();
    await expect(battle(page).getByRole("group", { name: "あいて" })).toContainText(name);

    // Brought out, it is back where it was.
    await openMade(page);
    await putAway(page, "モンスター").locator("summary").click();
    const away = putAway(page, "モンスター")
      .getByRole("listitem")
      .filter({ has: page.getByText(name, { exact: true }) });
    await expect(away.getByRole("button", { name: "なおす" })).toHaveCount(0);
    await away.getByRole("button", { name: "もどす" }).click();
    await expect(away).toHaveCount(0);
    await expect(
      things(page, "モンスター", name).getByRole("button", { name: "しまう" }),
    ).toBeVisible();
    await page.goto("/#/map-editor");
    await expect(meeting(page, name)).toBeVisible();
  });

  test("takes a move off the moves there are to choose, and leaves it with the monster that knows it", async ({
    page,
    request,
  }) => {
    const [name, monster] = [`しまうわざ-${RUN}`, `しまうわざのこ-${RUN}`];
    const id = await makeMove(request, name, 7);
    await makeMonster(request, monster, { moveIds: [id, "bump"] });
    await openMade(page);
    await things(page, "わざ", name).getByRole("button", { name: "しまう" }).click();
    await expect(things(page, "わざ", name)).toHaveCount(0);

    await openMonsterEditor(page);
    await expect(moveNamed(page, "かじる")).toHaveCount(1);
    await expect(moveNamed(page, name)).toHaveCount(0);
    const [kept] = await monstersCalled(request, monster);
    expect(kept?.moves.map((move) => move.id).sort()).toEqual([id, "bump"].sort());
  });

  test("says so when it could not be done, and leaves the thing where it was", async ({
    page,
    request,
  }) => {
    const name = `しまえない-${RUN}`;
    await makeStage(request, name, FLAT);
    await page.route("**/api/stages/*/put-away", (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await page.route(/\/api\/stages\/[0-9a-f-]{36}$/, (route) =>
      route.fulfill({ status: 500, json: { error: { kind: "broken" } } }),
    );
    await openMade(page);
    const thing = things(page, "ステージ", name);
    await thing.getByRole("button", { name: "しまう" }).click();
    await expect(made(page).getByRole("alert")).toHaveText("しまえなかった（broken）");
    await expect(thing).toBeVisible();
    await thing.getByRole("button", { name: "なおす" }).click();
    await expect(made(page).getByRole("alert")).toHaveText("開けなかった（broken）");
    await expect(page).toHaveURL(/#\/made$/);
  });

  test("has nothing to show at first, and says where each is made", async ({ page }) => {
    await page.route("**/api/made", (route) => route.fulfill({ json: NOTHING_MADE }));
    await openMade(page);
    await expect(made(page).locator("[data-none]")).toHaveCount(6);
    await expect(made(page).getByRole("link", { name: "さくひんエディタ" })).toHaveAttribute(
      "href",
      "#/work-editor",
    );
    await expect(made(page).getByRole("link", { name: "マップエディタ" })).toHaveAttribute(
      "href",
      "#/map-editor",
    );
    // A monster and a move are made in the same editor.
    const toMonsters = made(page).getByRole("link", { name: "モンスターエディタ" });
    await expect(toMonsters).toHaveCount(2);
    for (const link of await toMonsters.all()) {
      await expect(link).toHaveAttribute("href", "#/monster-editor");
    }
    await expect(made(page).locator("details")).toHaveCount(0);
  });
});

/** Pictures of the list, for someone to look at after the run (`keepPicture`). */
test.describe("pictures of what a player made", () => {
  test("the list, what is put away, an editor that is mending, and in a narrow window", async ({
    page,
    request,
  }) => {
    failOnPageErrors(page);
    const hero = await drawPerson(request, `みほんのひと-${RUN}`);
    const before = await drawStrokes(request, `まえのひと-${RUN}`, INK);
    const away = await request.put(`/api/skins/${before}/put-away`, { data: { putAway: true } });
    expect(away.ok(), "PUT /api/skins/:id/put-away").toBe(true);
    const hill = await makeStage(request, `みほんのやま-${RUN}`, FLAT);
    await makeWork(request, `みほんのさくひん-${RUN}`, [hill], { skins: { me: hero } });
    await openMade(page);
    await expect(things(page, "絵", `みほんのひと-${RUN}`).locator("svg")).toBeAttached();
    await keepPicture(page, "made-01-list");
    await putAway(page, "絵").locator("summary").click();
    await keepPicture(page, "made-02-put-away", true);
    await things(page, "絵", `みほんのひと-${RUN}`).getByRole("button", { name: "なおす" }).click();
    await expect(which(penEditor(page))).toHaveText(MENDING);
    await expect(page.getByRole("button", { name: "このスキンをなおす" })).toBeVisible();
    await keepPicture(page, "made-03-mending", true);

    await page.setViewportSize({ width: 400, height: 800 });
    await openMade(page);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(400);
    await keepPicture(page, "made-04-narrow-window");
  });
});
