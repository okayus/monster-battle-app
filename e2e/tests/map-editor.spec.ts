/**
 * The map editor: a map painted a tile at a time, who turns up in its grass,
 * and the maps the player has kept.
 *
 * What a press does to a map is for the unit tests of the editor's model, and
 * which maps the server keeps for the tests of the API. These go through the
 * screen: that a stroke of a real mouse paints, that what was painted is what
 * is kept, that a kept map can be opened, to be mended or to make another
 * from, and that the browser has the map in hand after the page was closed.
 *
 * A map is walked on in a work. That is in map-works.spec.ts. What a mended
 * map does to the works it is in is in made.spec.ts, with the stages.
 */

import { expect, test } from "@playwright/test";
import type { APIRequestContext, Locator, Page } from "@playwright/test";

import {
  closeAndOpen,
  failOnPageErrors,
  holdPosts,
  keepNothing,
  keepPicture,
  setRetired,
  settled,
  stroke,
} from "./helpers.js";
import {
  brush,
  inHand,
  keepAsAnother,
  keepMap,
  keptMap,
  mapKeptSaid,
  listed,
  makeMap,
  mapEditor,
  mapOf,
  meeting,
  opening,
  ownList,
  ownMaps,
  paint,
  retireWilds,
  tile,
  wild,
} from "./map-helpers.js";
import { makeMonster, setPutAway } from "./monster-helpers.js";
import { workEditor } from "./work-helpers.js";

/** Makes this run's names unique, so a run against a server that is still up from the last one works. */
const RUN = Date.now().toString(36);

/** A map as small as the tests of one need: in at the left, grass in the middle, out at the right. */
const FIELD = [
  "@.g.>", // 0
  ".....", // 1
];

const NEW = "あたらしいマップを作っている。";
const MENDING = "保存してあるマップを、なおしている。";

function tiles(page: Page): Locator {
  return mapEditor(page).getByRole("group", { name: "タイル" }).getByRole("button");
}

/** The id of the map the player kept under a name. */
async function idOf(request: APIRequestContext, name: string): Promise<string> {
  const found = (await ownMaps(request)).find((map) => map.name === name);
  if (found === undefined) throw new Error(`no map is kept as ${name}`);
  return found.id;
}

test.describe("the map editor", () => {
  test.beforeEach(async ({ page }) => {
    failOnPageErrors(page);
    await page.goto("/#/map-editor");
    await expect(tiles(page)).toHaveCount(16 * 12);
  });

  test.afterAll(async ({ request }) => {
    await retireWilds(request);
  });

  test("begins with a map that can be kept: somewhere to come in, a way out, and nobody in the grass", async ({
    page,
  }) => {
    await expect(tile(page, 1, 1)).toHaveAttribute("data-mark", "spawn");
    await expect(tile(page, 14, 10)).toHaveAttribute("data-mark", "exit");
    await expect(mapEditor(page).locator("[data-mark]")).toHaveCount(2);
    for (const kind of ["path", "grass", "tree", "water"]) {
      expect(await mapEditor(page).locator(`[data-tile="${kind}"]`).count()).toBeGreaterThan(0);
    }
    await expect(mapEditor(page).locator("[data-empty-grass]")).toBeVisible();
    await expect(keepMap(page)).toBeEnabled();
  });

  test("paints every tile the mouse is drawn across while it is held down, and none once it is let go", async ({
    page,
  }) => {
    await brush(page, "みず").click();
    await stroke(page, tile(page, 2, 2), tile(page, 6, 2));
    for (const x of [2, 3, 4, 5, 6]) {
      await expect(tile(page, x, 2)).toHaveAttribute("data-tile", "water");
    }
    // The mouse is up now. Drawn further, it paints nothing.
    await tile(page, 9, 2).hover();
    await tile(page, 12, 2).hover();
    await expect(tile(page, 7, 2)).toHaveAttribute("data-tile", "path");
    await expect(tile(page, 9, 2)).toHaveAttribute("data-tile", "path");
    await expect(tile(page, 12, 2)).toHaveAttribute("data-tile", "path");
    // The row above and the row below are as they were.
    await expect(tile(page, 4, 1)).toHaveAttribute("data-tile", "path");
    await expect(tile(page, 4, 3)).toHaveAttribute("data-tile", "grass");
  });

  test("puts where a player comes in down with a press, and does not drag it along", async ({
    page,
  }) => {
    await paint(page, "はじまり", 3, 2);
    await expect(tile(page, 3, 2)).toHaveAttribute("data-mark", "spawn");
    await expect(tile(page, 1, 1)).not.toHaveAttribute("data-mark");
    await expect(tile(page, 3, 2)).toHaveAccessibleName("3,2 みち・はじまり");

    await stroke(page, tile(page, 6, 2), tile(page, 9, 2));
    await expect(tile(page, 3, 2)).toHaveAttribute("data-mark", "spawn");
    await expect(mapEditor(page).locator('[data-mark="spawn"]')).toHaveCount(1);
  });

  test("puts the way out down with a press, takes it away with another, and says a map without one leads nowhere", async ({
    page,
  }) => {
    const nowhere = mapEditor(page).getByText("でぐちが無い。このマップから先へは、進めない。");
    await paint(page, "でぐち", 12, 2);
    await expect(tile(page, 12, 2)).toHaveAttribute("data-mark", "exit");
    await expect(tile(page, 14, 10)).not.toHaveAttribute("data-mark");
    await expect(nowhere).toHaveCount(0);

    await tile(page, 12, 2).click();
    await expect(mapEditor(page).locator('[data-mark="exit"]')).toHaveCount(0);
    await expect(nowhere).toBeVisible();
    // It can be kept like that.
    await expect(keepMap(page)).toBeEnabled();
  });

  test("keeps the two on tiles that can be stood on", async ({ page }) => {
    // A tree is not painted over where a player comes in, and is beside it.
    await paint(page, "き", 1, 1);
    await expect(tile(page, 1, 1)).toHaveAttribute("data-tile", "path");
    await tile(page, 2, 1).click();
    await expect(tile(page, 2, 1)).toHaveAttribute("data-tile", "tree");
    // The way out is not put onto water, and is onto the path beside it.
    await paint(page, "でぐち", 10, 7);
    await expect(tile(page, 14, 10)).toHaveAttribute("data-mark", "exit");
    await tile(page, 9, 7).click();
    await expect(tile(page, 9, 7)).toHaveAttribute("data-mark", "exit");
  });

  test("keeps the map as it was painted, and lists it among the player's own", async ({
    page,
    request,
  }) => {
    const weak = await wild(request, "pushover");
    // Who there is to choose was asked for as the editor opened, before this one was there.
    await page.reload();
    const name = `ぬったマップ-${RUN}`;
    await mapEditor(page).getByLabel("なまえ").fill(name);
    await paint(page, "みず", 3, 8);
    await paint(page, "くさむら", 9, 9);
    await paint(page, "はじまり", 2, 2);
    await paint(page, "でぐち", 12, 2);
    await meeting(page, weak.name).selectOption({ label: "よく" });
    await expect(mapEditor(page).locator("[data-empty-grass]")).toHaveCount(0);

    await keepMap(page).click();
    await expect(mapEditor(page).getByRole("status")).toHaveText("保存した。");
    await expect(listed(page, name)).toHaveCount(1);

    const kept = await keptMap(request, await idOf(request, name));
    expect(kept).toMatchObject({
      name,
      mine: true,
      width: 16,
      height: 12,
      spawn: { x: 2, y: 2 },
      exit: { x: 12, y: 2 },
      encounters: [{ speciesId: weak.speciesId, weight: 6 }],
    });
    expect(kept.tiles[8 * 16 + 3]).toBe("water");
    expect(kept.tiles[9 * 16 + 9]).toBe("grass");
    expect(kept.tiles[0]).toBe("tree");
  });

  test("leads to the work editor once a map is kept, where the map is there to be put in", async ({
    page,
  }) => {
    const name = `ならべるマップ-${RUN}`;
    await mapEditor(page).getByLabel("なまえ").fill(name);
    await keepMap(page).click();
    await mapEditor(page).getByRole("link", { name: "さくひんエディタ" }).click();
    await workEditor(page).getByRole("button", { name: "マップをならべる" }).click();
    await expect(
      workEditor(page)
        .getByRole("list", { name: "入れられるマップ" })
        .getByRole("button", { name: `＋${name}`, exact: true }),
    ).toBeVisible();
  });

  test("takes back that the map is kept once it is another map", async ({ page }) => {
    await mapEditor(page).getByLabel("なまえ").fill(`かわるマップ-${RUN}`);
    await keepMap(page).click();
    const said = mapEditor(page).getByRole("status");
    await expect(said).toHaveText("保存した。");
    await paint(page, "みず", 3, 8);
    await expect(tile(page, 3, 8)).toHaveAttribute("data-tile", "water");
    await expect(said).toHaveCount(0);
  });

  test("goes on with the map that was just kept, until a new one is begun", async ({
    page,
    request,
  }) => {
    const name = `つづくマップ-${RUN}`;
    const called = async () => (await ownMaps(request)).filter((map) => map.name === name);
    await expect(inHand(page)).toHaveText(NEW);
    await expect(keepAsAnother(page)).toHaveCount(0);
    await mapEditor(page).getByLabel("なまえ").fill(name);
    await keepMap(page).click();
    await expect(mapKeptSaid(page)).toHaveText("保存した。");
    await expect(inHand(page)).toHaveText(MENDING);
    const [first] = await called();

    // Kept again, it is the map that was kept that is mended: there is still one of that name.
    await paint(page, "みず", 3, 8);
    await keepMap(page).click();
    await expect(mapKeptSaid(page)).toHaveText("保存した。");
    await expect(listed(page, name)).toHaveCount(1);
    const [second, ...others] = await called();
    expect(others).toEqual([]);
    expect(second?.id).not.toBe(first?.id);
    expect((await keptMap(request, second?.id ?? "")).tiles[8 * 16 + 3]).toBe("water");

    // As another one, and the one in hand from then on is that other one.
    await keepAsAnother(page).click();
    await expect(listed(page, name)).toHaveCount(2);
    await paint(page, "くさむら", 4, 8);
    await keepMap(page).click();
    await expect(mapKeptSaid(page)).toHaveText("保存した。");
    const both = await called();
    expect(both).toHaveLength(2);
    expect(both.map((map) => map.id)).toContain(second?.id);
    expect((await keptMap(request, second?.id ?? "")).tiles[8 * 16 + 4]).toBe("path");

    await mapEditor(page).getByRole("button", { name: "新しく作る" }).click();
    await mapEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(inHand(page)).toHaveText(NEW);
    await expect(keepAsAnother(page)).toHaveCount(0);
    await mapEditor(page).getByLabel("なまえ").fill(name);
    await keepMap(page).click();
    await expect(listed(page, name)).toHaveCount(3);
  });

  test("does not say a map is kept that was painted on while it was on its way", async ({
    page,
    request,
  }) => {
    const name = `とちゅうでぬる-${RUN}`;
    const letThrough = await holdPosts(page, "**/api/maps");
    await mapEditor(page).getByLabel("なまえ").fill(name);
    await keepMap(page).click();
    await paint(page, "みず", 3, 8);
    letThrough();
    // The answer is there: it is that map that is in hand from here on.
    await expect(inHand(page)).toHaveText(MENDING);
    await expect(mapKeptSaid(page)).toHaveCount(0);
    expect((await keptMap(request, await idOf(request, name))).tiles[8 * 16 + 3]).toBe("path");

    // What was painted since is kept by the next save, in the place of the same map.
    await keepMap(page).click();
    await expect(mapKeptSaid(page)).toHaveText("保存した。");
    expect((await ownMaps(request)).filter((map) => map.name === name)).toHaveLength(1);
    expect((await keptMap(request, await idOf(request, name))).tiles[8 * 16 + 3]).toBe("water");
  });

  test("does not take what comes back late for what is in the editor by then", async ({ page }) => {
    const name = `おそいマップ-${RUN}`;
    const letThrough = await holdPosts(page, "**/api/maps");
    await mapEditor(page).getByLabel("なまえ").fill(name);
    await keepMap(page).click();
    await mapEditor(page).getByRole("button", { name: "新しく作る" }).click();
    await mapEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    letThrough();
    // The answer is there once the list has the map.
    await expect(listed(page, name)).toHaveCount(1);
    // It was about the map before. This one is new, and nobody said it was kept.
    await expect(inHand(page)).toHaveText(NEW);
    await expect(mapKeptSaid(page)).toHaveCount(0);
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue("あたらしいマップ");
  });

  test("says why a map cannot be kept", async ({ page }) => {
    const missing = mapEditor(page).locator("[data-blocked]");
    await expect(missing).toHaveCount(0);
    await mapEditor(page).getByLabel("なまえ").fill("  ");
    await expect(missing).toHaveText("なまえを入れると、保存できる。");
    await expect(keepMap(page)).toBeDisabled();
  });

  test("says so when the map could not be kept, and leaves it as it was", async ({ page }) => {
    await page.route("**/api/maps", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, json: { error: { kind: "broken" } } })
        : route.continue(),
    );
    await paint(page, "みず", 3, 8);
    await keepMap(page).click();
    await expect(mapEditor(page).getByRole("alert")).toHaveText("保存できなかった（broken）");
    await expect(tile(page, 3, 8)).toHaveAttribute("data-tile", "water");
    await expect(keepMap(page)).toBeEnabled();
  });

  test("opens a kept map to make another from, and leaves the one that was opened as it was", async ({
    page,
    request,
  }) => {
    const weak = await wild(request, "pushover");
    const [first, second] = [`もとのマップ-${RUN}`, `つぎのマップ-${RUN}`];
    const id = await makeMap(request, first, FIELD, [weak.speciesId]);
    await page.reload();
    await paint(page, "みず", 3, 8);

    await opening(page, first).click();
    // The one that was in hand has given way to it, at the size it was kept.
    await expect(tiles(page)).toHaveCount(5 * 2);
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue(first);
    await expect(tile(page, 0, 0)).toHaveAttribute("data-mark", "spawn");
    await expect(tile(page, 4, 0)).toHaveAttribute("data-mark", "exit");
    await expect(tile(page, 2, 0)).toHaveAttribute("data-tile", "grass");
    await expect(meeting(page, weak.name)).toHaveValue("rare");

    await mapEditor(page).getByLabel("なまえ").fill(second);
    await paint(page, "みず", 1, 1);
    await mapEditor(page).getByRole("button", { name: "べつのマップとして保存" }).click();
    await expect(listed(page, second)).toHaveCount(1);
    await expect(listed(page, first)).toHaveCount(1);

    expect((await keptMap(request, await idOf(request, second))).tiles[5 + 1]).toBe("water");
    expect(await idOf(request, first)).toBe(id);
    expect(await keptMap(request, id)).toMatchObject({
      name: first,
      tiles: mapOf(first, FIELD).tiles,
    });
  });

  test("leaves out of a map that is opened the monsters there are no longer to choose, and says how many", async ({
    page,
    request,
  }) => {
    const [weak, strong] = [await wild(request, "pushover"), await wild(request, "crusher")];
    const name = `いなくなった-${RUN}`;
    await makeMap(request, name, FIELD, [weak.speciesId, strong.speciesId]);
    await setRetired(request, "species", strong.speciesId, true);
    try {
      await page.reload();
      const leftOut = mapEditor(page).locator("[data-left-out]");
      await expect(meeting(page, weak.name)).toBeVisible();
      await expect(meeting(page, strong.name)).toHaveCount(0);
      await expect(leftOut).toHaveCount(0);

      await opening(page, name).click();
      await expect(meeting(page, weak.name)).toHaveValue("rare");
      await expect(leftOut).toContainText("1 しゅるいは、いまは選べないので、はずした。");
      // What is kept from here is a map without the one that was left out.
      const next = `のこった-${RUN}`;
      await mapEditor(page).getByLabel("なまえ").fill(next);
      await keepMap(page).click();
      await expect(listed(page, next)).toHaveCount(1);
      expect((await keptMap(request, await idOf(request, next))).encounters).toEqual([
        { speciesId: weak.speciesId, weight: 1 },
      ]);
    } finally {
      await setRetired(request, "species", strong.speciesId, false);
    }
  });

  test("leaves out of the map in hand the monsters there are no longer to choose, once it is opened again", async ({
    page,
    request,
  }) => {
    const [monster, name] = [`いなくなるこ-${RUN}`, `るすのあいだに-${RUN}`];
    const id = await makeMonster(request, monster);
    // Who there is to choose was asked for as the editor opened, before this one was there.
    await page.reload();
    await meeting(page, monster).selectOption({ label: "よく" });
    await meeting(page, "モリダマ").selectOption({ label: "たまに" });
    const leftOut = mapEditor(page).locator("[data-left-out]");
    await expect(leftOut).toHaveCount(0);

    await setPutAway(request, "species", id, true);
    try {
      // The map the browser kept is from before the monster was put away.
      await closeAndOpen(page);
      await expect(meeting(page, "モリダマ")).toHaveValue("rare");
      await expect(meeting(page, monster)).toHaveCount(0);
      await expect(leftOut).toContainText("1 しゅるいは、いまは選べないので、はずした。");
      // What is kept from here is a map without the one that was left out.
      await mapEditor(page).getByLabel("なまえ").fill(name);
      await keepMap(page).click();
      await expect(listed(page, name)).toHaveCount(1);
      expect((await keptMap(request, await idOf(request, name))).encounters).toEqual([
        { speciesId: "moss", weight: 1 },
      ]);
    } finally {
      await setPutAway(request, "species", id, false);
    }
  });

  test("asks twice before a new map is begun, and begins one", async ({ page }) => {
    await paint(page, "みず", 3, 8);
    await mapEditor(page).getByLabel("なまえ").fill("けすマップ");
    await mapEditor(page).getByRole("button", { name: "新しく作る" }).click();
    await expect(tile(page, 3, 8)).toHaveAttribute("data-tile", "water");
    await mapEditor(page).getByRole("button", { name: "本当に全部消す" }).click();
    await expect(tile(page, 3, 8)).toHaveAttribute("data-tile", "path");
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue("あたらしいマップ");
  });

  test("keeps what was painted while another screen is looked at", async ({ page }) => {
    await paint(page, "みず", 3, 8);
    await mapEditor(page).getByLabel("なまえ").fill("ぬりかけ");
    await page
      .getByRole("navigation", { name: "画面" })
      .getByRole("link", { name: "なかま" })
      .click();
    await expect(mapEditor(page)).toHaveCount(0);
    await page.goBack();
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue("ぬりかけ");
    await expect(tile(page, 3, 8)).toHaveAttribute("data-tile", "water");
  });

  test("is there when the page is opened again: the map, its name, the brush, who turns up and which map it is", async ({
    page,
    request,
  }) => {
    const weak = await wild(request, "pushover");
    const [name, next] = [`ひらいたまま-${RUN}`, `とじてもなおせる-${RUN}`];
    await makeMap(request, name, FIELD, [weak.speciesId]);
    await page.reload();
    await opening(page, name).click();
    await expect(inHand(page)).toHaveText(MENDING);
    await paint(page, "みず", 1, 1);
    await mapEditor(page).getByLabel("なまえ").fill("  まだ途中");
    await meeting(page, weak.name).selectOption({ label: "よく" });

    await closeAndOpen(page);
    await expect(tiles(page)).toHaveCount(5 * 2);
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue("  まだ途中");
    await expect(brush(page, "みず")).toHaveAttribute("aria-pressed", "true");
    await expect(tile(page, 1, 1)).toHaveAttribute("data-tile", "water");
    await expect(tile(page, 0, 0)).toHaveAttribute("data-mark", "spawn");
    await expect(tile(page, 4, 0)).toHaveAttribute("data-mark", "exit");
    await expect(meeting(page, weak.name)).toHaveValue("often");
    await expect(mapEditor(page).locator("[data-left-out]")).toHaveCount(0);

    // It is the map that was opened still: kept now, it is that one that is mended.
    await expect(inHand(page)).toHaveText(MENDING);
    await mapEditor(page).getByLabel("なまえ").fill(next);
    await keepMap(page).click();
    await expect(listed(page, next)).toHaveCount(1);
    await expect(listed(page, name)).toHaveCount(0);
  });

  test("opens on what the browser kept only if that can be kept", async ({ page }) => {
    /** Has the browser keep a map as the editor does, with a player coming in on this tile of its top row. */
    const keepComingInAt = async (x: number): Promise<string> => {
      const { width, height, tiles: all, exit } = mapOf("-", ["@.w.>", "....."]);
      const map = { width, height, tiles: all, spawn: { x, y: 0 }, exit };
      const text = JSON.stringify({
        mending: null,
        name: "とっておいた",
        map,
        meets: {},
        brush: "water",
      });
      await page.evaluate((kept) => window.localStorage.setItem("mba:map-draft", kept), text);
      return text;
    };
    await keepComingInAt(1);
    await page.reload();
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue("とっておいた");
    await expect(tiles(page)).toHaveCount(5 * 2);
    await expect(tile(page, 1, 0)).toHaveAttribute("data-mark", "spawn");
    await expect(brush(page, "みず")).toHaveAttribute("aria-pressed", "true");

    // The same with the player coming in on the water. Nobody could walk from there.
    const text = await keepComingInAt(2);
    await page.reload();
    await expect(mapEditor(page).getByLabel("なまえ")).toHaveValue("あたらしいマップ");
    await expect(tiles(page)).toHaveCount(16 * 12);
    // Nothing was painted, so nothing is written over it.
    await settled(page);
    expect(await page.evaluate(() => window.localStorage.getItem("mba:map-draft"))).toBe(text);
  });

  test("opens, and says the map is not kept, in a browser that keeps nothing", async ({ page }) => {
    await keepNothing(page);
    await page.reload();
    await paint(page, "みず", 3, 8);
    await expect(mapEditor(page).getByRole("alert")).toHaveText(
      "このブラウザは、いまのマップを覚えておけない。ページを閉じると、残らない。",
    );
  });

  test("shows what a map is called as text, whatever it looks like", async ({ page, request }) => {
    const name = `<b>&amp;</b><i>-${RUN}`;
    await makeMap(request, name, FIELD);
    await page.reload();
    await expect(listed(page, name)).toHaveCount(1);
    await expect(ownList(page).locator("b, i")).toHaveCount(0);

    await page.goto("/#/work-editor");
    await workEditor(page).getByRole("button", { name: "マップをならべる" }).click();
    const adding = workEditor(page)
      .getByRole("list", { name: "入れられるマップ" })
      .getByRole("button")
      .filter({ hasText: `&amp;</b><i>-${RUN}` });
    await expect(adding).toHaveText(`＋${name}`);
    await adding.click();
    await expect(
      workEditor(page).getByRole("list", { name: "ならぶ順" }).locator("[data-map-name]"),
    ).toHaveText([name]);
    await expect(workEditor(page).locator("b, i")).toHaveCount(0);
  });

  test("shows the whole map in a window narrower than it is, with every tile still square", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const box = async (of: Locator) => {
      const found = await of.boundingBox();
      if (found === null) throw new Error("the tile is not on the page");
      return found;
    };
    await expect
      .poll(async () => {
        const last = await box(tile(page, 15, 0));
        return last.x + last.width;
      })
      .toBeLessThanOrEqual(390);
    const one = await box(tile(page, 0, 0));
    expect(one.x).toBeGreaterThanOrEqual(0);
    expect(one.height).toBeCloseTo(one.width, 1);
    // Nothing else sticks out of the window either.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await keepPicture(page, "maps-02-narrow-editor", true);
  });

  test("a picture of it, for someone to look at after the run", async ({ page, request }) => {
    const weak = await wild(request, "pushover");
    await page.reload();
    await brush(page, "くさむら").click();
    await stroke(page, tile(page, 9, 3), tile(page, 12, 3));
    await meeting(page, weak.name).selectOption({ label: "ふつう" });
    await keepPicture(page, "maps-01-editor", true);
  });
});
