/**
 * The monster editor: what a monster is called, what it is drawn in, how
 * strong it is and which moves it knows; the small form a move is made in;
 * and the monsters the player has kept. And what a monster that was made is
 * for: the grass of a map, and whoever plays a work.
 *
 * What an event does to the monster in hand is for the unit tests of the
 * editor's model, and what the server takes and refuses for the tests of the
 * API. These go through the screens: that what was typed and ticked is what
 * is kept, that a kept monster is written over and not made again, that a
 * move that was written over is another under the monsters that know it, and
 * that a monster its maker chose is the one that is met and the one that is
 * given.
 *
 * Everybody in this run is one player, so the lists have what the tests
 * before made too. Everything here is found by its name.
 */

import { expect, test } from "@playwright/test";
import type { APIRequestContext, Locator, Page } from "@playwright/test";

import {
  closeAndOpen,
  drawStrokes,
  failOnPageErrors,
  hold,
  holdPosts,
  keepPicture,
  leadMonster,
} from "./helpers.js";
import type { PaletteEntry } from "./helpers.js";
import {
  addingMap,
  battle,
  expectIn,
  expectKept,
  fight,
  keepMap,
  keptMap,
  kindOf,
  makeMap,
  makeMapWork,
  mapEditor,
  meeting,
  ownMaps,
  partner,
  play,
  search,
  standIn,
  walkIn,
} from "./map-helpers.js";
import {
  drawIn,
  drawing,
  keepMonster,
  keptMonster,
  keptSaid,
  knows,
  makeMonster,
  makeMove,
  makeMoveInForm,
  monsterEditor,
  monsterName,
  monstersCalled,
  moveCount,
  moveForm,
  moveNamed,
  movesCalled,
  openMonsterEditor,
  setPutAway,
  stat,
} from "./monster-helpers.js";
import { KEPT_WORK, keepWork, openWork, work, workEditor } from "./work-helpers.js";

/** Makes this run's names unique, so a run against a server that is still up from the last one works. */
const RUN = Date.now().toString(36);

const INK: PaletteEntry[] = [{ id: "line", hex: "#26323b" }];

/** In at the top left, grass in the middle, out at the top right. */
const FIELD_ROWS = [
  "@.g.>", // 0
  ".....", // 1
];
const WIDE = 5;
const FIELD_GRASS = { x: 2, y: 0 };

/** Which one the editor says it has in hand: a new one, or one that is kept. */
function which(page: Page): Locator {
  return monsterEditor(page).locator("[data-which]");
}

const NEW = "あたらしいモンスターを作っている。";
const MENDING = "保存してあるモンスターを、なおしている。";

/** What says why the monster in hand cannot be kept. */
function missing(page: Page): Locator {
  return monsterEditor(page).locator("[data-blocked]");
}

/** The button that opens a kept monster in the editor, found by what the monster is called. */
function opening(page: Page, name: string): Locator {
  return keptMonster(page, name).getByRole("button", { name: /ばんめをなおす$/ });
}

/** The button that opens one of the player's moves in the small form, found by what the move is called. */
function openingMove(page: Page, name: string): Locator {
  return moveNamed(page, name).getByRole("button", { name: /ばんめのわざをなおす$/ });
}

/** The part of the work editor the monster of whoever plays is chosen in. */
function firstPartner(page: Page): Locator {
  return workEditor(page).getByRole("region", { name: "さいしょのなかま" });
}

/** Where the monster of whoever plays a work is chosen. */
function partnerChoice(page: Page): Locator {
  return firstPartner(page).getByRole("combobox", {
    name: "遊ぶ人がもらうモンスター",
    exact: true,
  });
}

/** The work as the server keeps it. */
async function keptWork(
  request: APIRequestContext,
  id: string,
): Promise<{ places: { kind: string; partnerId?: string } }> {
  const response = await request.get(`/api/works/${id}`);
  expect(response.ok(), `GET /api/works/${id}`).toBe(true);
  return (await response.json()) as { places: { kind: string; partnerId?: string } };
}

test.describe("the monster editor", () => {
  test.beforeEach(async ({ page }) => {
    failOnPageErrors(page);
    await openMonsterEditor(page);
  });

  test("begins with a monster that cannot be kept yet, and says what is missing until nothing is", async ({
    page,
  }) => {
    await expect(which(page)).toHaveText(NEW);
    await expect(monsterName(page)).toHaveValue("あたらしいモンスター");
    await expect(stat(page, "HP")).toHaveValue("20");
    await expect(stat(page, "こうげき")).toHaveValue("6");
    await expect(stat(page, "ぼうぎょ")).toHaveValue("4");
    await expect(moveCount(page)).toHaveText("0／4");
    await expect(drawing(page).locator("[data-chosen]")).toHaveText("まだ、えらんでいない");
    await expect(drawing(page).locator("[data-portrait] svg")).toHaveCount(0);
    await expect(missing(page)).toHaveText("絵をえらぶと、保存できる。");
    await expect(keepMonster(page)).toBeDisabled();

    await drawIn(page, "species-moss");
    await expect(drawing(page).locator("[data-chosen]")).toHaveText("モリダマ");
    await expect(drawing(page).locator("[data-portrait] svg")).toBeAttached();
    await expect(missing(page)).toHaveText("わざを 1 つえらぶと、保存できる。");
    await expect(keepMonster(page)).toBeDisabled();

    await knows(page, "かじる").check();
    await expect(moveCount(page)).toHaveText("1／4");
    await expect(missing(page)).toHaveCount(0);
    await expect(keepMonster(page)).toBeEnabled();

    // A number that is over the most is held to it, and one that is nothing is said.
    await stat(page, "HP").fill("1000");
    await expect(stat(page, "HP")).toHaveValue("999");
    await expect(keepMonster(page)).toBeEnabled();
    await stat(page, "こうげき").fill("0");
    await expect(missing(page)).toHaveText(
      "HP・こうげき・ぼうぎょを、1 から 999 までにすると、保存できる。",
    );
    await expect(keepMonster(page)).toBeDisabled();
    await stat(page, "こうげき").fill("6");
    await monsterName(page).fill("  ");
    await expect(missing(page)).toHaveText("なまえを入れると、保存できる。");
    await expect(keepMonster(page)).toBeDisabled();
  });

  test("makes a move in the small form, and has the monster in hand know it", async ({
    page,
    request,
  }) => {
    const name = `ひっかく-${RUN}`;
    const form = moveForm(page);
    await expect(form.getByRole("button", { name: "わざを作る" })).toBeDisabled();
    await makeMoveInForm(page, name, 12);

    await expect(moveNamed(page, name)).toContainText(`${name}（いりょく 12）`);
    await expect(knows(page, name)).toBeChecked();
    await expect(moveCount(page)).toHaveText("1／4");
    // The form is emptied for the next one.
    await expect(form.getByLabel("わざのなまえ")).toHaveValue("");
    await expect(form.getByLabel("いりょく")).toHaveValue("5");
    expect(await movesCalled(request, name)).toMatchObject([{ name, power: 12, mine: true }]);

    // It is the player's to write over. One that comes with the game is not.
    await expect(openingMove(page, name)).toBeVisible();
    await expect(moveNamed(page, "かじる").getByRole("button")).toHaveCount(0);
  });

  test("does not make a move before the moves there are to choose are read", async ({ page }) => {
    const name = `はやすぎるわざ-${RUN}`;
    const letThrough = await hold(page, "GET", "**/api/moves");
    await page.reload();
    const make = moveForm(page).getByRole("button", { name: "わざを作る" });
    await moveForm(page).getByLabel("わざのなまえ").fill(name);
    // A move has all it needs. What is not there yet is the list the monster in hand is held to.
    await expect(moveForm(page).getByLabel("いりょく")).toHaveValue("5");
    await expect(make).toBeDisabled();
    letThrough();
    await expect(make).toBeEnabled();
    await make.click();
    await expect(knows(page, name)).toBeChecked();
    await expect(monsterEditor(page).locator("[data-left-out]")).toHaveCount(0);
  });

  test("keeps the monster as it was made, lists it among the player's own, and says where it can be used", async ({
    page,
    request,
  }) => {
    const [name, claw] = [`つちのこ-${RUN}`, `つめ-${RUN}`];
    await monsterName(page).fill(name);
    await drawIn(page, "species-drop");
    await stat(page, "HP").fill("31");
    await stat(page, "こうげき").fill("12");
    await stat(page, "ぼうぎょ").fill("7");
    await makeMoveInForm(page, claw, 11);
    await knows(page, "はねとばす").check();
    await expect(moveCount(page)).toHaveText("2／4");

    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    await expect(which(page)).toHaveText(MENDING);
    const kept = keptMonster(page, name);
    await expect(kept).toHaveCount(1);
    await expect(kept.locator("[data-stats]")).toHaveText("HP 31・こうげき 12・ぼうぎょ 7");
    await expect(kept.locator("svg")).toBeAttached();
    // The list is of what the player made. What comes with the game is not theirs to change.
    await expect(keptMonster(page, "ヌマダマ")).toHaveCount(0);

    const [clawId] = (await movesCalled(request, claw)).map((move) => move.id);
    const stored = await monstersCalled(request, name);
    expect(stored).toMatchObject([
      { name, maxHp: 31, attack: 12, defense: 7, skinId: "species-drop", mine: true },
    ]);
    expect(stored[0]?.moves.map((move) => move.id).sort()).toEqual([clawId, "fling"].sort());

    // A monster is not met by itself. Where it goes from here is said.
    const said = monsterEditor(page)
      .getByRole("paragraph")
      .filter({ has: page.getByRole("status") });
    await expect(said.getByRole("link", { name: "マップエディタ" })).toHaveAttribute(
      "href",
      "#/map-editor",
    );
    await expect(said.getByRole("link", { name: "さくひんエディタ" })).toHaveAttribute(
      "href",
      "#/work-editor",
    );
  });

  test("draws the monster in the drawing that was pressed last, in hand and on the list once it is kept", async ({
    page,
    request,
  }) => {
    const [name, lines] = [`えをかえるこ-${RUN}`, `せんのえ-${RUN}`];
    const drawn = await drawStrokes(request, lines, INK, "creature");
    await page.reload();
    const inHand = drawing(page).locator("[data-portrait]");
    await monsterName(page).fill(name);
    await knows(page, "かじる").check();

    // One in dots is squares, and one in lines is paths.
    await drawIn(page, "species-moss");
    await expect(inHand.locator("svg rect").first()).toBeAttached();
    await expect(inHand.locator("svg path")).toHaveCount(0);
    await expect(drawing(page).locator('[data-skin-id="species-moss"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    await expect(keptMonster(page, name).locator("svg rect").first()).toBeAttached();

    await drawIn(page, drawn);
    await expect(drawing(page).locator("[data-chosen]")).toHaveText(`${lines}（自分で描いた）`);
    await expect(inHand.locator("svg path")).toHaveCount(1);
    await expect(inHand.locator("svg rect")).toHaveCount(0);
    await expect(drawing(page).locator(`[data-skin-id="${drawn}"]`)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(drawing(page).locator('[data-skin-id="species-moss"]')).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    await expect(keptMonster(page, name).locator("svg path")).toHaveCount(1);
    await expect(keptMonster(page, name).locator("svg rect")).toHaveCount(0);
  });

  test("goes on with the monster that was just kept, until a new one is begun", async ({
    page,
    request,
  }) => {
    const name = `つづくモンスター-${RUN}`;
    await monsterName(page).fill(name);
    await drawIn(page, "species-rock");
    await knows(page, "ぶつかる").check();
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    const [first] = await monstersCalled(request, name);

    // Changed, it is not the monster that was said to be kept. Kept again, it is the same one.
    await stat(page, "HP").fill("44");
    await expect(keptSaid(page)).toHaveCount(0);
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    await expect(keptMonster(page, name)).toHaveCount(1);
    await expect(keptMonster(page, name).locator("[data-stats]")).toContainText("HP 44");
    expect(await monstersCalled(request, name)).toMatchObject([{ id: first?.id, maxHp: 44 }]);

    // Asked twice, and begun anew, the next one that is kept is one more.
    await monsterEditor(page).getByRole("button", { name: "新しく作る" }).click();
    await expect(monsterName(page)).toHaveValue(name);
    await monsterEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(which(page)).toHaveText(NEW);
    await expect(monsterName(page)).toHaveValue("あたらしいモンスター");
    await expect(drawing(page).locator("[data-chosen]")).toHaveText("まだ、えらんでいない");
    await expect(moveCount(page)).toHaveText("0／4");
    await monsterName(page).fill(name);
    await drawIn(page, "species-rock");
    await knows(page, "ぶつかる").check();
    await keepMonster(page).click();
    await expect(keptMonster(page, name)).toHaveCount(2);
    expect(await monstersCalled(request, name)).toHaveLength(2);
  });

  test("does not say a monster is kept that was changed while it was on its way", async ({
    page,
    request,
  }) => {
    const name = `とちゅうでかわる-${RUN}`;
    const letThrough = await holdPosts(page, "**/api/species");
    await monsterName(page).fill(name);
    await drawIn(page, "species-rock");
    await knows(page, "ぶつかる").check();
    await keepMonster(page).click();
    await stat(page, "HP").fill("44");
    letThrough();
    // The answer is there once the list has the monster, as it was sent.
    await expect(keptMonster(page, name)).toHaveCount(1);
    await expect(keptMonster(page, name).locator("[data-stats]")).not.toContainText("HP 44");
    await expect(keptSaid(page)).toHaveCount(0);

    // What was changed since is kept by the next save, as the same monster.
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    await expect(keptMonster(page, name).locator("[data-stats]")).toContainText("HP 44");
    expect(await monstersCalled(request, name)).toMatchObject([{ maxHp: 44 }]);
    // Typing in the form of a move is not a change to the monster.
    await moveForm(page).getByLabel("わざのなまえ").fill("まだ作っていないわざ");
    await expect(keptSaid(page)).toHaveText("保存した。");
  });

  test("opens a kept monster in place of what is in hand, and keeps it as the same monster", async ({
    page,
    request,
  }) => {
    const [name, next, tail] = [`もとのこ-${RUN}`, `なおしたこ-${RUN}`, `しっぽ-${RUN}`];
    const tailId = await makeMove(request, tail, 8);
    const id = await makeMonster(request, name, {
      maxHp: 23,
      attack: 9,
      defense: 5,
      skinId: "species-drop",
      moveIds: [tailId, "bump"],
    });
    await page.reload();
    await monsterName(page).fill("まだ保存していない");

    await opening(page, name).click();
    await expect(which(page)).toHaveText(MENDING);
    await expect(monsterName(page)).toHaveValue(name);
    await expect(stat(page, "HP")).toHaveValue("23");
    await expect(stat(page, "こうげき")).toHaveValue("9");
    await expect(stat(page, "ぼうぎょ")).toHaveValue("5");
    await expect(drawing(page).locator("[data-chosen]")).toHaveText("ヌマダマ");
    await expect(knows(page, tail)).toBeChecked();
    await expect(knows(page, "ぶつかる")).toBeChecked();
    await expect(knows(page, "かじる")).not.toBeChecked();
    await expect(moveCount(page)).toHaveText("2／4");

    await monsterName(page).fill(next);
    await knows(page, "ぶつかる").uncheck();
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    await expect(keptMonster(page, next)).toHaveCount(1);
    await expect(keptMonster(page, name)).toHaveCount(0);
    expect(await monstersCalled(request, name)).toEqual([]);
    expect(await monstersCalled(request, next)).toMatchObject([
      { id, maxHp: 23, skinId: "species-drop", moves: [{ id: tailId }] },
    ]);
  });

  test("writes over a move of the player's own, for every monster that knows it", async ({
    page,
    request,
  }) => {
    const [name, renamed, monster] = [`かむ-${RUN}`, `つよくかむ-${RUN}`, `かむこ-${RUN}`];
    const id = await makeMove(request, name, 8);
    await makeMonster(request, monster, { moveIds: [id] });
    await page.reload();
    const form = moveForm(page);

    // Opened and left, it is as it was.
    await openingMove(page, name).click();
    await expect(form.getByRole("heading")).toHaveText("わざをなおす");
    await expect(form.getByLabel("わざのなまえ")).toHaveValue(name);
    await expect(form.getByLabel("いりょく")).toHaveValue("8");
    await form.getByLabel("いりょく").fill("99");
    await form.getByRole("button", { name: "やめる" }).click();
    await expect(form.getByRole("heading")).toHaveText("わざを作る");
    await expect(form.getByLabel("わざのなまえ")).toHaveValue("");
    await expect(form.getByRole("button", { name: "やめる" })).toHaveCount(0);
    expect(await movesCalled(request, name)).toMatchObject([{ id, power: 8 }]);

    await openingMove(page, name).click();
    await form.getByLabel("わざのなまえ").fill(renamed);
    await form.getByLabel("いりょく").fill("15");
    await form.getByRole("button", { name: "わざを書きかえる" }).click();
    await expect(moveNamed(page, renamed)).toContainText("（いりょく 15）");
    await expect(moveNamed(page, name)).toHaveCount(0);
    await expect(form.getByRole("heading")).toHaveText("わざを作る");
    // It was written over for whoever knew it. The monster in hand is not one of those.
    await expect(knows(page, renamed)).not.toBeChecked();
    await expect(moveCount(page)).toHaveText("0／4");

    expect(await movesCalled(request, renamed)).toMatchObject([{ id, power: 15 }]);
    expect((await monstersCalled(request, monster))[0]?.moves).toEqual([
      { id, name: renamed, power: 15 },
    ]);
  });

  test("lets a monster know four moves and no more", async ({ page, request }) => {
    const [fourth, fifth, sixth] = [`よっつめ-${RUN}`, `いつつめ-${RUN}`, `むっつめ-${RUN}`];
    await makeMove(request, fourth);
    await makeMove(request, fifth);
    await page.reload();
    for (const name of ["かじる", "はねとばす", "ぶつかる", fourth])
      await knows(page, name).check();
    await expect(moveCount(page)).toHaveText("4／4");
    await expect(knows(page, fifth)).toBeDisabled();
    // One that is made now is there to choose, and is not known: there is no room.
    await makeMoveInForm(page, sixth, 3);
    await expect(knows(page, sixth)).not.toBeChecked();
    await expect(knows(page, sixth)).toBeDisabled();
    await expect(moveCount(page)).toHaveText("4／4");

    // One it knows can be given up, and then there is room for another.
    await expect(knows(page, fourth)).toBeEnabled();
    await knows(page, fourth).uncheck();
    await expect(moveCount(page)).toHaveText("3／4");
    await knows(page, fifth).check();
    await expect(knows(page, fifth)).toBeChecked();
  });

  test("leaves out of a monster that is opened the moves there are no longer to choose, and says how many", async ({
    page,
    request,
  }) => {
    const [staying, going, name] = [
      `のこるわざ-${RUN}`,
      `しまうわざ-${RUN}`,
      `わざのへるこ-${RUN}`,
    ];
    const stayingId = await makeMove(request, staying);
    const goingId = await makeMove(request, going);
    await makeMonster(request, name, { moveIds: [stayingId, goingId] });
    await setPutAway(request, "moves", goingId, true);
    await page.reload();
    const leftOut = monsterEditor(page).locator("[data-left-out]");
    await expect(moveNamed(page, staying)).toHaveCount(1);
    await expect(moveNamed(page, going)).toHaveCount(0);
    await expect(leftOut).toHaveCount(0);
    // The monster goes on knowing what was put away, until it is kept again.
    expect((await monstersCalled(request, name))[0]?.moves).toHaveLength(2);

    await opening(page, name).click();
    await expect(knows(page, staying)).toBeChecked();
    await expect(moveCount(page)).toHaveText("1／4");
    await expect(leftOut).toContainText("1 つは、いまは選べないので、はずした。");
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    expect((await monstersCalled(request, name))[0]?.moves.map((move) => move.id)).toEqual([
      stayingId,
    ]);
  });

  test("leaves out of the monster in hand a move that was put away while another screen was looked at", async ({
    page,
    request,
  }) => {
    const [staying, going, name] = [
      `てもとにのこるわざ-${RUN}`,
      `あとでしまうわざ-${RUN}`,
      `てもとのこ-${RUN}`,
    ];
    const stayingId = await makeMove(request, staying);
    const goingId = await makeMove(request, going);
    await page.reload();
    await monsterName(page).fill(name);
    await drawIn(page, "species-drop");
    await knows(page, staying).check();
    await knows(page, going).check();
    const leftOut = monsterEditor(page).locator("[data-left-out]");
    await expect(moveCount(page)).toHaveText("2／4");
    await expect(leftOut).toHaveCount(0);

    await setPutAway(request, "moves", goingId, true);
    await page
      .getByRole("navigation", { name: "画面" })
      .getByRole("link", { name: "なかま" })
      .click();
    await expect(monsterEditor(page)).toHaveCount(0);
    await page.goBack();
    // The list is read again, and the monster is held to it: there is no box left to untick the move by.
    await expect(knows(page, staying)).toBeChecked();
    await expect(moveNamed(page, going)).toHaveCount(0);
    await expect(moveCount(page)).toHaveText("1／4");
    await expect(leftOut).toContainText("1 つは、いまは選べないので、はずした。");
    await expect(monsterName(page)).toHaveValue(name);

    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    expect((await monstersCalled(request, name))[0]?.moves.map((move) => move.id)).toEqual([
      stayingId,
    ]);
  });

  test("goes on drawing a monster in a drawing that is off the lists, and says that it is", async ({
    page,
    request,
  }) => {
    const name = `しまったえのこ-${RUN}`;
    const drawn = await drawStrokes(request, `しまうえ-${RUN}`, INK, "creature");
    const id = await makeMonster(request, name, { skinId: drawn });
    await setPutAway(request, "skins", drawn, true);
    await page.reload();

    await opening(page, name).click();
    await expect(drawing(page).locator("[data-chosen]")).toHaveText("いまは一覧に無い絵");
    await expect(drawing(page).locator("[data-portrait] svg path")).toHaveCount(1);
    await expect(keptMonster(page, name).locator("svg path")).toHaveCount(1);
    // Kept as it is, it is drawn as it was.
    await stat(page, "HP").fill("18");
    await keepMonster(page).click();
    await expect(keptSaid(page)).toHaveText("保存した。");
    expect(await monstersCalled(request, name)).toMatchObject([{ id, maxHp: 18, skinId: drawn }]);
  });

  test("says so when a move or a monster could not be kept, and leaves what was typed", async ({
    page,
  }) => {
    const broken = { status: 500, json: { error: { kind: "broken" } } };
    for (const at of ["**/api/moves", "**/api/species"]) {
      await page.route(at, (route) =>
        route.request().method() === "POST" ? route.fulfill(broken) : route.continue(),
      );
    }
    const form = moveForm(page);
    await form.getByLabel("わざのなまえ").fill("のこるなまえ");
    await form.getByRole("button", { name: "わざを作る" }).click();
    await expect(form.getByRole("alert")).toHaveText("わざを保存できなかった（broken）");
    await expect(form.getByLabel("わざのなまえ")).toHaveValue("のこるなまえ");
    await expect(moveNamed(page, "のこるなまえ")).toHaveCount(0);

    await monsterName(page).fill("のこるモンスター");
    await drawIn(page, "species-moss");
    await knows(page, "かじる").check();
    await keepMonster(page).click();
    await expect(
      monsterEditor(page)
        .getByRole("alert")
        .filter({ hasText: /^保存できなかった/ }),
    ).toHaveText("保存できなかった（broken）");
    await expect(which(page)).toHaveText(NEW);
    await expect(monsterName(page)).toHaveValue("のこるモンスター");
    await expect(keepMonster(page)).toBeEnabled();
    await expect(keptMonster(page, "のこるモンスター")).toHaveCount(0);
  });

  test("keeps the monster in hand while another screen is looked at", async ({ page }) => {
    await monsterName(page).fill("つくりかけ");
    await stat(page, "ぼうぎょ").fill("33");
    await knows(page, "はねとばす").check();
    await page
      .getByRole("navigation", { name: "画面" })
      .getByRole("link", { name: "なかま" })
      .click();
    await expect(monsterEditor(page)).toHaveCount(0);
    await page.goBack();
    await expect(monsterName(page)).toHaveValue("つくりかけ");
    await expect(stat(page, "ぼうぎょ")).toHaveValue("33");
    await expect(knows(page, "はねとばす")).toBeChecked();
  });

  test("shows what a monster and a move are called as text, whatever they look like", async ({
    page,
    request,
  }) => {
    const name = `<b>&amp;</b><i>-${RUN}`;
    const moveId = await makeMove(request, name, 4);
    await makeMonster(request, name, { moveIds: [moveId] });
    await page.reload();
    await expect(keptMonster(page, name)).toHaveCount(1);
    await expect(moveNamed(page, name)).toHaveCount(1);
    await expect(monsterEditor(page).locator("b, i")).toHaveCount(0);

    await page.goto("/#/map-editor");
    await expect(meeting(page, name)).toBeVisible();
    await expect(mapEditor(page).locator("b, i")).toHaveCount(0);

    await page.goto("/#/work-editor");
    await kindOf(page, "マップをならべる").click();
    const choice = partnerChoice(page)
      .locator("option")
      .filter({ hasText: `&amp;</b><i>-${RUN}` });
    await expect(choice).toHaveText(`${name}（自分で作った）`);
    await partnerChoice(page).selectOption({ label: `${name}（自分で作った）` });
    await expect(firstPartner(page).locator("[data-partner] svg")).toBeAttached();
    await expect(workEditor(page).locator("b, i")).toHaveCount(0);

    await page.goto("/#/made");
    const list = page.getByRole("region", { name: "つくったもの" });
    for (const kind of ["モンスター", "わざ"]) {
      await expect(
        list.getByRole("region", { name: kind, exact: true }).getByText(name, { exact: true }),
      ).toHaveCount(1);
    }
    await expect(list.locator("b, i")).toHaveCount(0);
  });
});

test.describe("a monster that was made", () => {
  test.beforeEach(({ page }) => failOnPageErrors(page));

  test("is there to put in the grass of a map, marked as the player's own", async ({
    page,
    request,
  }) => {
    const [name, mapName] = [`くさむらのこ-${RUN}`, `じぶんのこのはら-${RUN}`];
    const id = await makeMonster(request, name);
    await page.goto("/#/map-editor");
    const meetings = mapEditor(page)
      .getByRole("region", { name: "草むらに出るモンスター" })
      .getByRole("listitem");
    const own = meetings.filter({ has: page.getByRole("combobox", { name, exact: true }) });
    await expect(own.locator("[data-mine]")).toHaveText("自分で作った");
    const theGames = meetings.filter({
      has: page.getByRole("combobox", { name: "モリダマ", exact: true }),
    });
    await expect(theGames).toHaveCount(1);
    await expect(theGames.locator("[data-mine]")).toHaveCount(0);
    await expect(mapEditor(page).getByRole("link", { name: "モンスターエディタ" })).toHaveAttribute(
      "href",
      "#/monster-editor",
    );

    await mapEditor(page).getByLabel("なまえ").fill(mapName);
    await meeting(page, name).selectOption({ label: "よく" });
    await keepMap(page).click();
    await expect(mapEditor(page).getByRole("status")).toHaveText("保存した。");
    const kept = (await ownMaps(request)).find((map) => map.name === mapName);
    expect((await keptMap(request, kept?.id ?? "")).encounters).toEqual([
      { speciesId: id, weight: 6 },
    ]);
  });

  test("turns up in the grass of a map that has it, and fights with the move its maker gave it", async ({
    page,
    request,
  }) => {
    const [name, poke] = [`であうこ-${RUN}`, `つつく-${RUN}`];
    const pokeId = await makeMove(request, poke, 1);
    // Too hard to hurt for more than 1 a hit, with 2 health: it answers the first hit, and faints at the second.
    const weak = await makeMonster(request, name, {
      maxHp: 2,
      attack: 1,
      defense: 999,
      moveIds: [pokeId],
    });
    const meadow = await makeMap(request, `であうのはら-${RUN}`, FIELD_ROWS, [weak]);
    const id = await makeMapWork(request, `であうさくひん-${RUN}`, [meadow]);
    await play(request, id);
    await standIn(request, id, 0, FIELD_GRASS);

    await openWork(page, id);
    await search(page).click();
    await expect(battle(page).getByRole("group", { name: "あいて" })).toContainText(name);
    expect(await fight(page)).toContain("勝った！");
    await expect(battle(page).getByRole("list", { name: "ログ" })).toContainText(
      `${name} の ${poke}！`,
    );
  });

  test("is given to whoever plays a work, as its maker chose in the work editor", async ({
    page,
    request,
  }) => {
    const [heroName, claw, weakName, meadowName] = [
      `もらうこ-${RUN}`,
      `するどいつめ-${RUN}`,
      `あいてのこ-${RUN}`,
      `もらうのはら-${RUN}`,
    ];
    const clawId = await makeMove(request, claw, 12);
    const hero = await makeMonster(request, heroName, {
      maxHp: 50,
      attack: 50,
      defense: 50,
      skinId: "species-drop",
      moveIds: [clawId],
    });
    const lines = await drawStrokes(request, `あいてのえ-${RUN}`, INK, "creature");
    const weak = await makeMonster(request, weakName, {
      maxHp: 1,
      attack: 1,
      defense: 1,
      skinId: lines,
    });
    await makeMap(request, meadowName, FIELD_ROWS, [weak]);
    const usual = await leadMonster(request);

    await page.goto("/#/work-editor");
    await workEditor(page).getByLabel("なまえ").first().fill(`もらうさくひん-${RUN}`);
    // A work of stages has nobody to give.
    await expect(firstPartner(page)).toHaveCount(0);
    await kindOf(page, "マップをならべる").click();
    await addingMap(page, meadowName).click();
    await expect(partnerChoice(page)).toHaveValue("");
    await expect(partnerChoice(page).locator("option:checked")).toHaveText(
      "えらばない（はじめのモンスター）",
    );
    await expect(firstPartner(page).locator("[data-partner]")).toHaveCount(0);
    await expect(
      firstPartner(page).getByRole("link", { name: "モンスターエディタ" }),
    ).toHaveAttribute("href", "#/monster-editor");
    // The picture beside the choice is of whoever is chosen: one in lines, and then one in dots.
    const picture = firstPartner(page).locator("[data-partner]");
    await partnerChoice(page).selectOption({ label: `${weakName}（自分で作った）` });
    await expect(picture.locator("svg path")).toHaveCount(1);
    await partnerChoice(page).selectOption({ label: `${heroName}（自分で作った）` });
    await expect(partnerChoice(page)).toHaveValue(hero);
    await expect(picture.locator("svg rect").first()).toBeAttached();
    await expect(picture.locator("svg path")).toHaveCount(0);

    await keepWork(page).click();
    await expect(page).toHaveURL(KEPT_WORK);
    const id = KEPT_WORK.exec(page.url())?.[1] ?? "";
    expect((await keptWork(request, id)).places).toMatchObject({ kind: "maps", partnerId: hero });

    // Whoever plays has that monster, as it was made.
    const mine = partner(page);
    await expect(mine.getByText(heroName, { exact: true })).toBeVisible();
    await expect(mine.locator("[data-level]")).toHaveText("Lv 1");
    await expect(mine.getByRole("progressbar", { name: "なかまの HP" })).toHaveAttribute(
      "max",
      "50",
    );
    // And fights with the move it was given.
    await expectIn(page, 0, 0, WIDE);
    await walkIn(page, { x: 0, y: 0 }, ["ArrowRight", "ArrowRight"], WIDE);
    await expectKept(page);
    await search(page).click();
    await expect(battle(page).getByRole("group", { name: "こちら" })).toContainText(heroName);
    await expect(battle(page).getByRole("group", { name: "技" }).getByRole("button")).toHaveText([
      `${claw}（威力 12）`,
    ]);
    expect(await fight(page)).toContain("勝った！");
    // The monster of the game that comes with the app was not in it.
    expect(await leadMonster(request)).toEqual(usual);
  });

  test("stays with whoever began a work, when its maker chooses another for those who come after", async ({
    page,
    request,
  }) => {
    const [firstName, workName] = [`さきのこ-${RUN}`, `かえるさくひん-${RUN}`];
    const first = await makeMonster(request, firstName, { maxHp: 31 });
    const field = await makeMap(request, `かえるのはら-${RUN}`, FIELD_ROWS);
    const id = await makeMapWork(request, workName, [field], { partnerId: first });
    await openWork(page, id);
    await expect(partner(page).getByText(firstName, { exact: true })).toBeVisible();

    // Opened in the editor, it has the monster its maker chose.
    await work(page).getByRole("button", { name: "このさくひんをなおす" }).click();
    await expect(page).toHaveURL(/#\/work-editor$/);
    await expect(partnerChoice(page)).toHaveValue(first);
    await expect(partnerChoice(page).locator("option:checked")).toHaveText(
      `${firstName}（自分で作った）`,
    );
    await partnerChoice(page).selectOption({ label: "えらばない（はじめのモンスター）" });
    await expect(firstPartner(page).locator("[data-partner]")).toHaveCount(0);
    await keepWork(page).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
    expect((await keptWork(request, id)).places).not.toHaveProperty("partnerId");

    // The player had begun. Their monster is the one they were given then.
    await expect(partner(page).getByText(firstName, { exact: true })).toBeVisible();
    expect((await play(request, id)).partner).toMatchObject({ name: firstName, maxHp: 31 });
  });

  test("stays the work's when it is put away, and the work editor says that it is on no list", async ({
    page,
    request,
  }) => {
    const heroName = `しまったなかま-${RUN}`;
    const hero = await makeMonster(request, heroName);
    const field = await makeMap(request, `しまうのはら-${RUN}`, FIELD_ROWS);
    const id = await makeMapWork(request, `しまったなかまのさくひん-${RUN}`, [field], {
      partnerId: hero,
    });
    await setPutAway(request, "species", hero, true);

    // It is given all the same: a work goes on as it was made.
    await openWork(page, id);
    await expect(partner(page).getByText(heroName, { exact: true })).toBeVisible();

    await work(page).getByRole("button", { name: "このさくひんをなおす" }).click();
    await expect(partnerChoice(page)).toHaveValue(hero);
    await expect(partnerChoice(page).locator("option:checked")).toHaveText(
      "いまは一覧に無いモンスター",
    );
    await expect(firstPartner(page).locator("[data-partner-unlisted]")).toBeVisible();
    await expect(partnerChoice(page).locator("option").filter({ hasText: heroName })).toHaveCount(
      0,
    );
    // Kept as it is, it is still that monster's.
    await keepWork(page).click();
    await expect(page).toHaveURL(new RegExp(`#/works/${id}$`));
    expect((await keptWork(request, id)).places).toMatchObject({ partnerId: hero });
  });

  test("is still chosen in a work in the making once the page was closed and opened again", async ({
    page,
    request,
  }) => {
    const heroName = `おぼえているなかま-${RUN}`;
    const hero = await makeMonster(request, heroName);
    await page.goto("/#/work-editor");
    await kindOf(page, "マップをならべる").click();
    await partnerChoice(page).selectOption({ label: `${heroName}（自分で作った）` });

    await closeAndOpen(page);
    await expect(partnerChoice(page)).toHaveValue(hero);
    await expect(firstPartner(page).locator("[data-partner] svg")).toBeAttached();
  });
});

/** Pictures of the screens a monster is made and chosen on, for someone to look at after the run (`keepPicture`). */
test.describe("pictures of the monster editor", () => {
  test("a monster in hand, the monster of a work, and in a narrow window", async ({
    page,
    request,
  }) => {
    failOnPageErrors(page);
    // As long as a name may be, and with nowhere in it to break a line.
    const long = `${"W".repeat(31 - RUN.length)}-${RUN}`;
    const longMove = await makeMove(request, long, 999);
    const longMonster = await makeMonster(request, long, {
      maxHp: 999,
      attack: 999,
      defense: 999,
      moveIds: [longMove],
    });
    await makeMap(request, long, FIELD_ROWS, [longMonster]);
    const claw = await makeMove(request, `みほんのつめ-${RUN}`, 14);
    await makeMonster(request, `みほんのこ-${RUN}`, {
      maxHp: 26,
      attack: 11,
      defense: 8,
      skinId: "species-drop",
      moveIds: [claw, "bump"],
    });
    try {
      await openMonsterEditor(page);
      await opening(page, `みほんのこ-${RUN}`).click();
      await expect(drawing(page).locator("[data-portrait] svg")).toBeAttached();
      await expect(keptMonster(page, long).locator("svg")).toBeAttached();
      await keepPicture(page, "monsters-01-editor", true);

      await page.goto("/#/work-editor");
      await kindOf(page, "マップをならべる").click();
      await partnerChoice(page).selectOption({ label: `みほんのこ-${RUN}（自分で作った）` });
      await expect(firstPartner(page).locator("[data-partner] svg")).toBeAttached();
      await keepPicture(page, "monsters-02-partner", true);

      await page.setViewportSize({ width: 400, height: 800 });
      const fits = () =>
        expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
          .toBeLessThanOrEqual(400);
      await fits();
      await addingMap(page, long).click();
      await partnerChoice(page).selectOption({ label: `${long}（自分で作った）` });
      await fits();
      await page.goto("/#/map-editor");
      await expect(meeting(page, long)).toBeVisible();
      await expect(
        mapEditor(page).locator("[data-map-name]").filter({ hasText: long }),
      ).toHaveCount(1);
      await fits();
      await openMonsterEditor(page);
      await opening(page, long).click();
      await expect(knows(page, long)).toBeChecked();
      await fits();
      await keepPicture(page, "monsters-03-narrow-window", true);
    } finally {
      // The long one is not left where the screens after this are measured.
      await setPutAway(request, "species", longMonster, true);
      await setPutAway(request, "moves", longMove, true);
    }
  });
});
