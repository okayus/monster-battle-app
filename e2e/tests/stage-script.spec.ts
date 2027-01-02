/**
 * Writing what the friend on a stage says: the friend put down in the stage
 * editor, the script under the stage, and what comes of the two when the
 * stage is tried, and when it is kept.
 *
 * What a script may be, and what each edit does to it, is for the unit tests
 * of the editor to say. These go through the screen: that a button adds what
 * it says to the list it is under, that what is typed is what the line says,
 * that what was written is what the friend says, and that it comes back from
 * the server as it was.
 */

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { KEPT, editor, keep, put, rows, square } from "./editor-helpers.js";
import { DEFAULT_LOOK, closeAndOpen, failOnPageErrors, keepPicture, wear } from "./helpers.js";
import { figure, layout, pressE, stage } from "./stage-helpers.js";

/** What the friend says, under the stage in the editor. It is there while there is a friend. */
function script(page: Page): Locator {
  return editor(page).getByRole("region", { name: "ともだちの台本" });
}

/** The lists of a question and of a choice, by what is written over them. */
type Under = "こたえ 1" | "こたえ 2" | "こたえ 3" | "あるとき" | "ないとき";

/** The way to a list: the number of the line to go into, from 0, and which list under it. The script's own is []. */
type Way = [line: number, under: Under][];

const nameOf = (under: Under): string => (under.startsWith("こたえ") ? `${under} のつづき` : under);

/** A list of the script, by the way to it. */
function list(page: Page, way: Way): Locator {
  const own = script(page).locator('ol[aria-label="台本"]');
  return way.reduce(
    (within, [line, under]) =>
      within
        .locator("> li")
        .nth(line)
        .locator(`> div > ol[aria-label="${nameOf(under)}"]`),
    own,
  );
}

/** A line of a list, by its number from 0. What is under it is in it as well, after its own row. */
function line(page: Page, at: number, way: Way = []): Locator {
  return list(page, way).locator("> li").nth(at);
}

/** The row of a line: what it is, what it says, and what can be done to it. */
function row(page: Page, at: number, way: Way = []): Locator {
  return line(page, at, way).locator("> div").first();
}

type Kind = "せりふ" | "しつもん" | "わたす" | "もし";

/** The button that adds a line of a kind to the end of a list. */
function adder(page: Page, kind: Kind, way: Way = []): Locator {
  return list(page, way)
    .locator('xpath=following-sibling::*[@role="group"][1]')
    .getByRole("button", { name: `＋${kind}`, exact: true });
}

/** The field with what a line says, or what one of its answers does. */
function words(page: Page, at: number, way: Way = [], label = "文"): Locator {
  return line(page, at, way).getByRole("textbox", { name: label, exact: true }).first();
}

/** Adds a line that says something to the end of a list, and says it. */
async function write(
  page: Page,
  kind: "せりふ" | "しつもん",
  text: string,
  way: Way = [],
): Promise<void> {
  const before = await list(page, way).locator("> li").count();
  await adder(page, kind, way).click();
  await words(page, before, way).fill(text);
}

/**
 * The script as the editor shows it: a row for each line, for each answer and
 * for each side of a choice, two spaces further in for every list it is in.
 */
async function written(page: Page): Promise<string[]> {
  return script(page).evaluate((section) => {
    const said = (part: Element | undefined): string =>
      Array.from(part?.querySelectorAll("strong, select, input") ?? [], (each) => {
        if (each instanceof HTMLSelectElement) return ` ${each.selectedOptions[0]?.text}`;
        return each instanceof HTMLInputElement ? `「${each.value}」` : each.textContent;
      }).join("");
    const outline: string[] = [];
    const read = (lines: Element, depth: number): void => {
      for (const item of Array.from(lines.children)) {
        const [own, ...under] = Array.from(item.children);
        outline.push("  ".repeat(depth) + said(own));
        for (const part of under) {
          const next = part.querySelector(":scope > ol");
          if (next === null) continue;
          const over = part.children[0];
          const name = over instanceof HTMLSpanElement ? over.textContent : `こたえ${said(over)}`;
          outline.push("  ".repeat(depth + 1) + name);
          read(next, depth + 2);
        }
      }
    };
    const own = section.querySelector('ol[aria-label="台本"]');
    if (own !== null) read(own, 0);
    return outline;
  });
}

const say = (text: string) => ({ kind: "say", who: "friend", text });

/** Opens the editor with a stage that somebody else has made: a friend beside the start, who says this. */
async function openWith(page: Page, lines: readonly unknown[]): Promise<void> {
  const [width, height] = [16, 8];
  await page.route("**/api/stages/sample", (route) =>
    route.fulfill({
      json: {
        id: "sample",
        name: "だれかのステージ",
        width,
        height,
        tiles: Array.from({ length: width * height }, (_, at) =>
          at < width * (height - 1) ? "empty" : "ground",
        ),
        start: { x: 2, y: 6 },
        goal: { x: 14, y: 6 },
        enemies: [],
        friend: { at: { x: 3, y: 6 }, script: lines },
      },
    }),
  );
  await page.goto("/#/stage");
  await page.getByRole("button", { name: "このステージをエディタで開く" }).click();
  await expect(script(page)).toBeVisible();
}

/** Opens the editor with the stage it begins with, and puts a friend beside the start. */
async function openNew(page: Page): Promise<void> {
  await page.goto("/#/stage-editor");
  await expect(editor(page).locator("[data-player] svg rect").first()).toBeAttached();
  await put(page, "ともだち", [3, 9]);
  await expect(script(page)).toBeVisible();
}

test.describe("the friend on a stage that is made", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await page.goto("/#/stage-editor");
    await expect(editor(page).locator("[data-player] svg rect").first()).toBeAttached();
  });

  test("is put where a square is pressed, with something to say, and goes where another is pressed", async ({
    page,
  }) => {
    // Nobody is there to say anything at first.
    await expect(script(page)).toHaveCount(0);

    await put(page, "ともだち", [6, 9]);
    await expect.poll(() => rows(page, 9, 10)).toEqual(["..S...F......................G.."]);
    await expect.poll(() => written(page)).toEqual(["せりふ ともだち「こんにちは」"]);

    await square(page, 8, 8).click();
    await expect
      .poll(() => rows(page, 8, 10))
      .toEqual(["........F.......................", "..S..........................G.."]);
  });

  test("is taken off, with everything they say, only when it is asked twice", async ({ page }) => {
    await put(page, "ともだち", [6, 9]);
    const off = script(page).getByRole("button", { name: "ともだちを消す" });
    await off.click();
    await script(page).getByRole("button", { name: "やめる" }).click();
    await expect(off).toBeVisible();

    await off.click();
    await script(page).getByRole("button", { name: "台本ごと消す" }).click();
    await expect(script(page)).toHaveCount(0);
    await expect.poll(() => rows(page, 9, 10)).toEqual(["..S..........................G.."]);
  });
});

test.describe("writing a script", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  test("goes on to the next line, which says what is typed next", async ({ page }) => {
    await openNew(page);
    await adder(page, "せりふ").click();
    // Nothing is pressed in between: the field that was added is the one that is typed in.
    await page.keyboard.type("ここは、もりだよ。");
    await expect
      .poll(() => written(page))
      .toEqual(["せりふ ともだち「こんにちは」", "せりふ ともだち「ここは、もりだよ。」"]);
    await expect(script(page).locator("[data-lines]")).toHaveText("2／60 行");
  });

  test("has a line said by whoever is picked, and gives what is picked", async ({ page }) => {
    await openNew(page);
    await row(page, 0).getByRole("combobox", { name: "話し手" }).selectOption("じぶん");
    await adder(page, "わたす").click();
    await row(page, 1).getByRole("combobox", { name: "わたすもの" }).selectOption("しるし 2");
    await adder(page, "もし").click();
    await row(page, 2).getByRole("combobox", { name: "あるか見るもの" }).selectOption("しるし 1");

    await expect
      .poll(() => written(page))
      .toEqual([
        "せりふ じぶん「こんにちは」",
        "わたす しるし 2",
        "もし しるし 1",
        "  あるとき",
        "  ないとき",
      ]);
  });

  test("goes on from each answer, and on each side of a choice, by the buttons that are there", async ({
    page,
  }) => {
    await openNew(page);
    await write(page, "しつもん", "かぎ、いる？");
    await words(page, 1, [], "こたえ 1").fill("いる");
    await adder(page, "わたす", [[1, "こたえ 1"]]).click();
    await write(page, "せりふ", "ざんねん。", [[1, "こたえ 2"]]);

    await adder(page, "もし").click();
    await write(page, "せりふ", "とびらが開くよ。", [[2, "あるとき"]]);
    await write(page, "しつもん", "ほんとうに？", [[2, "ないとき"]]);
    await write(page, "せりふ", "そうか。", [
      [2, "ないとき"],
      [0, "こたえ 1"],
    ]);

    await expect
      .poll(() => written(page))
      .toEqual([
        "せりふ ともだち「こんにちは」",
        "しつもん ともだち「かぎ、いる？」",
        "  こたえ「いる」",
        "    わたす かぎ",
        "  こたえ「いいえ」",
        "    せりふ ともだち「ざんねん。」",
        "もし かぎ",
        "  あるとき",
        "    せりふ ともだち「とびらが開くよ。」",
        "  ないとき",
        "    しつもん ともだち「ほんとうに？」",
        "      こたえ「はい」",
        "        せりふ ともだち「そうか。」",
        "      こたえ「いいえ」",
      ]);
  });

  test("has two answers or three to a question", async ({ page }) => {
    await openWith(page, [
      {
        kind: "ask",
        who: "friend",
        text: "どれ？",
        answers: [
          { text: "いぬ", after: [] },
          { text: "ねこ", after: [] },
        ],
      },
    ]);
    const more = line(page, 0).getByRole("button", { name: "＋こたえ" });
    const less = line(page, 0).locator("> div").nth(1).getByRole("button", { name: "けす" });
    await expect(less).toBeDisabled();

    await more.click();
    await page.keyboard.type("とり");
    await expect(more).toBeDisabled();
    // The first of the three goes, and the others are the first and the second.
    await less.click();
    await expect
      .poll(() => written(page))
      .toEqual(["しつもん ともだち「どれ？」", "  こたえ「ねこ」", "  こたえ「とり」"]);
  });

  test("moves a line past the one before it or after it, as far as its list goes", async ({
    page,
  }) => {
    await openWith(page, [say("いち"), say("に"), say("さん")]);
    const up = (at: number) => row(page, at).getByRole("button", { name: "うえへ" });
    const down = (at: number) => row(page, at).getByRole("button", { name: "したへ" });
    await expect(up(0)).toBeDisabled();
    await expect(down(2)).toBeDisabled();

    await up(2).click();
    await expect
      .poll(() => written(page))
      .toEqual(["いち", "さん", "に"].map((text) => `せりふ ともだち「${text}」`));
    await down(0).click();
    await expect
      .poll(() => written(page))
      .toEqual(["さん", "いち", "に"].map((text) => `せりふ ともだち「${text}」`));
  });

  test("takes a line away at once, and one with lines under it only when it is asked twice", async ({
    page,
  }) => {
    const choice = { kind: "if", flag: "key", yes: [say("あるね")], no: [] };
    await openWith(page, [say("いち"), choice, say("さん")]);
    const remove = (at: number) => row(page, at).getByRole("button", { name: "けす", exact: true });
    await remove(0).click();
    const rest = ["もし かぎ", "  あるとき", "    せりふ ともだち「あるね」", "  ないとき"];
    const last = "せりふ ともだち「さん」";
    await expect.poll(() => written(page)).toEqual([...rest, last]);

    await remove(0).click();
    await row(page, 0).getByRole("button", { name: "やめる" }).click();
    await expect(remove(0)).toBeVisible();
    await remove(0).click();
    await row(page, 0).getByRole("button", { name: "中の行もけす" }).click();
    await expect.poll(() => written(page)).toEqual([last]);
  });

  test("does not take a line away that nobody was asked about: one that came where it was", async ({
    page,
  }) => {
    const about = (text: string) => ({ kind: "if", flag: "key", yes: [say(text)], no: [] });
    await openWith(page, [about("いち"), about("に")]);
    await row(page, 0).getByRole("button", { name: "けす", exact: true }).click();
    const really = script(page).getByRole("button", { name: "中の行もけす" });
    await expect(really).toBeVisible();

    await row(page, 0).getByRole("button", { name: "したへ" }).click();
    await expect(really).toHaveCount(0);
  });

  test("says that a line has no words yet, and where, and does not keep the stage until it has", async ({
    page,
  }) => {
    await openNew(page);
    const missing = editor(page).locator("[data-blocked]");
    await adder(page, "せりふ").click();
    await expect(keep(page)).toBeDisabled();
    await expect(missing).toHaveText("台本に、まだ文のない行がある。文を入れると、保存できる。");
    await expect(script(page).locator('[aria-invalid="true"]')).toHaveCount(1);
    await expect(words(page, 1)).toHaveAttribute("aria-invalid", "true");

    await words(page, 1).fill("またね。");
    await expect(keep(page)).toBeEnabled();
    await expect(missing).toHaveCount(0);
  });

  test("has no buttons for more than a script may have", async ({ page }) => {
    // Three choices inside one another are as deep as they go. With them, and as many lines as there is room for:
    const within = (yes: unknown[]) => ({ kind: "if", flag: "key", yes, no: [] });
    const deep = within([within([within([say("ここまで")])])]);
    await openWith(page, [deep, ...Array.from({ length: 56 }, (_, at) => say(`${at + 1}`))]);
    await expect(script(page).locator("[data-lines]")).toHaveText("60／60 行");
    await expect(adder(page, "せりふ")).toBeDisabled();

    // Room for one, which a question with its two answers does not fit in.
    await row(page, 1).getByRole("button", { name: "けす", exact: true }).click();
    await expect(adder(page, "せりふ")).toBeEnabled();
    await expect(adder(page, "しつもん")).toBeDisabled();
    // A choice fits, and not where there are three around it.
    await expect(adder(page, "もし")).toBeEnabled();
    const deepest: Way = [
      [0, "あるとき"],
      [0, "あるとき"],
      [0, "あるとき"],
    ];
    await expect(adder(page, "せりふ", deepest)).toBeEnabled();
    await expect(adder(page, "もし", deepest)).toBeDisabled();
  });
});

test.describe("a stage with a script", () => {
  test.beforeEach(async ({ page, request }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
  });

  const balloon = (page: Page) => stage(page).locator("[data-balloon]");

  test("is tried with what was written: the friend says it, and what they give opens the door", async ({
    page,
  }) => {
    await openNew(page);
    await put(page, "とびら", [6, 9]);
    await words(page, 0).fill("これをどうぞ。");
    await adder(page, "わたす").click();

    await editor(page).getByRole("button", { name: "ためす" }).click();
    await expect(figure(page).locator("svg rect").first()).toBeAttached();
    expect(await rows(page, 9, 10)).toEqual(["..SF..D......................G.."]);
    await pressE(page, 1);
    await expect(balloon(page).locator("[data-line]")).toHaveText("これをどうぞ。");
    await pressE(page, 1);
    await expect.poll(() => rows(page, 9, 10)).toEqual(["..SF..d......................G.."]);
  });

  test("is kept with its friend and its doors, and opens again as it was written", async ({
    page,
  }) => {
    await openNew(page);
    await put(page, "とびら", [6, 9]);
    // It is text, whatever it looks like.
    await words(page, 0).fill('<b>やあ</b> & "きみ"');
    await write(page, "しつもん", "かぎ、いる？");
    await adder(page, "わたす", [[1, "こたえ 1"]]).click();
    await adder(page, "もし", [[1, "こたえ 2"]]).click();
    const all = await written(page);
    expect(all).toHaveLength(8);
    await keep(page).click();

    // What is on screen came back from the server.
    await expect(page).toHaveURL(KEPT);
    await expect(stage(page).locator("[data-view]")).toHaveAccessibleName(
      /とびら 1 ます、ともだち 1 にん$/,
    );
    await pressE(page, 1);
    await expect(balloon(page).locator("[data-line]")).toHaveText('<b>やあ</b> & "きみ"');

    // Another stage in the editor, so that the one that is opened is not the one that was drawn.
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.getByRole("button", { name: "このステージをなおす" }).click();
    await expect.poll(() => rows(page, 9, 10)).toEqual(["..SF..D......................G.."]);
    await expect.poll(() => written(page)).toEqual(all);
  });

  test("is there when the page is opened again, with the line nobody has written yet", async ({
    page,
  }) => {
    await openNew(page);
    await write(page, "しつもん", "かぎ、いる？");
    await adder(page, "もし", [[1, "こたえ 2"]]).click();
    await adder(page, "せりふ").click();
    const all = await written(page);
    expect(all).toHaveLength(8);

    await closeAndOpen(page);
    await expect.poll(() => written(page)).toEqual(all);
    await expect(keep(page)).toBeDisabled();
    await words(page, 2).fill("またね");
    await keep(page).click();
    await expect(page).toHaveURL(KEPT);
  });

  test("comes with the game, and opens in the editor with its friend and its doors", async ({
    page,
  }) => {
    await page.goto("/#/stage");
    await page.getByRole("button", { name: "このステージをエディタで開く" }).click();
    await expect(script(page)).toBeVisible();

    const drawn = await layout(page);
    expect(drawn.map((each) => each.indexOf("F")).filter((x) => x >= 0)).toEqual([7]);
    expect(drawn.map((each) => each.indexOf("D")).filter((x) => x >= 0)).toEqual([59, 59]);
    await expect(script(page).locator("[data-lines]")).toHaveText("11／60 行");
    expect((await written(page)).slice(0, 5)).toEqual([
      "もし かぎ",
      "  あるとき",
      "    せりふ ともだち「かぎは、もうわたしたよ。とびらは、開いているはず。」",
      "  ないとき",
      "    せりふ ともだち「やあ。よく来たね。」",
    ]);
  });
});

/** Pictures of a script being written, for someone to look at after the run (`keepPicture`). */
test.describe("pictures of a script", () => {
  test("a friend who was just put down, a line with no words, the sample's, and in a narrow window", async ({
    page,
    request,
  }) => {
    failOnPageErrors(page);
    await wear(request, DEFAULT_LOOK);
    await openNew(page);
    await expect(editor(page).locator("[data-friend] svg rect").first()).toBeAttached();
    await keepPicture(page, "stage-script-01-friend", true);
    await adder(page, "しつもん").click();
    await keepPicture(page, "stage-script-02-no-words", true);

    await page.goto("/#/stage");
    await page.getByRole("button", { name: "このステージをエディタで開く" }).click();
    await expect(script(page)).toBeVisible();
    await row(page, 0).getByRole("button", { name: "けす", exact: true }).click();
    await keepPicture(page, "stage-script-03-sample", true);

    await page.setViewportSize({ width: 400, height: 800 });
    // Nothing sticks out of the window, however deep a line is.
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(400);
    await keepPicture(page, "stage-script-04-narrow-window", true);
  });
});
