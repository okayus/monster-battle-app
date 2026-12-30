/**
 * What the tests of a stage share, whichever screen it is on: the one it is
 * played on, or the editor it is made in. Both draw a stage the same way, so
 * both are read the same way.
 *
 * The page says where things are in no other way than by drawing them. So
 * places are read off the screen: where a figure is, against where the stage
 * is. A place is the middle of the player across and their soles, in tiles,
 * with x across and y down.
 */

import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** Half the width of the body that stands on the ground, in tiles. The picture is wider. */
export const HALF_BODY = 0.3;

/** Where the friend of the sample stage stands: the middle of their square across, and the ground under them. */
export const FRIEND = { x: 7.5, y: 10 };

/** How near the player's middle has to be to the friend's to talk to them, in tiles across. */
export const REACH = 1.7;

/** The stage that is being played. By its whole name: the editor's is called by a longer one. */
export function stage(page: Page): Locator {
  return page.getByRole("region", { name: "ステージ", exact: true });
}

export function figure(page: Page): Locator {
  return stage(page).locator("[data-player]");
}

/** What the screen shows in one frame. Lengths are in tiles, to the nearest 32nd of one. */
export interface Seen {
  /** The middle of the figure across, from the left edge of the stage. */
  x: number;
  /** The bottom edge of the figure, from the top edge of the stage. For a look in dots, the soles. */
  y: number;
  /** How far the stage has scrolled: from its left edge to the view's. */
  camera: number;
  /** How many tiles the view has room for across. */
  across: number;
  /** How many tiles across the whole stage is. */
  width: number;
  status: string;
  /** How many whole hearts the tally shows. */
  hearts: number;
  /** How many stars the tally says were taken. */
  stars: number;
  /** The enemies that are drawn, each by its number: the middle across, and the bottom edge of its picture. */
  enemies: { id: number; x: number; y: number }[];
  /** Whether the figure is drawn fainter than it is drawn at first. */
  faint: boolean;
}

/**
 * What the screen shows in every frame the page draws for a while, and in one
 * frame at least.
 *
 * Read inside the page, frame by frame, for the reason `framesOf` gives: a
 * jump is over in two thirds of a second.
 */
export async function watch(page: Page, ms: number): Promise<Seen[]> {
  return page.evaluate(
    (ms) =>
      new Promise<Seen[]>((resolve, reject) => {
        const frames: Seen[] = [];
        const start = performance.now();
        const look = (now: number): void => {
          const world = document.querySelector("[data-world]");
          const view = document.querySelector("[data-view]");
          const player = document.querySelector("[data-player]");
          const tile = document.querySelector("[data-tile]");
          if (!world || !view || !player || !tile) {
            reject(new Error("the stage is not on the page"));
            return;
          }
          const side = tile.getBoundingClientRect().width;
          // Adding 0 makes a zero that was rounded up from below it a plain zero.
          const tiles = (px: number): number => Math.round((px / side) * 32) / 32 + 0;
          const stage = world.getBoundingClientRect();
          const body = player.getBoundingClientRect();
          // What is inside the border is what shows the stage.
          const inside = view.getBoundingClientRect().left + view.clientLeft;
          const text = (selector: string): string =>
            document.querySelector(`[aria-label="ステージ"] ${selector}`)?.textContent ?? "";
          frames.push({
            x: tiles(body.left + body.width / 2 - stage.left),
            y: tiles(body.bottom - stage.top),
            camera: tiles(inside - stage.left),
            across: view.clientWidth / side,
            width: tiles(stage.width),
            status: text('[role="status"]'),
            hearts: text("[data-hearts]").split("♥").length - 1,
            stars: Number(/(\d+)\//.exec(text("[data-stars]"))?.[1] ?? Number.NaN),
            enemies: Array.from(world.querySelectorAll<HTMLElement>("[data-enemy]"), (enemy) => {
              const box = enemy.getBoundingClientRect();
              return {
                id: Number(enemy.dataset.enemy),
                x: tiles(box.left + box.width / 2 - stage.left),
                y: tiles(box.bottom - stage.top),
              };
            }),
            faint: getComputedStyle(player).opacity !== "1",
          });
          if (now - start < ms) requestAnimationFrame(look);
          else resolve(frames);
        };
        requestAnimationFrame(look);
      }),
    ms,
  );
}

/** What the screen shows now: in the next frame the page draws. */
export async function seen(page: Page): Promise<Seen> {
  const [frame] = await watch(page, 0);
  if (frame === undefined) throw new Error("the page drew no frame");
  return frame;
}

/** What the letters of a stage that is written down stand for. Any other letter is nothing, or somebody on it. */
const KINDS: Record<string, string> = {
  "#": "ground",
  B: "block",
  "*": "star",
  "^": "spike",
  D: "door",
};

/**
 * A stage from rows of letters, in the form it is sent to the server in:
 * `#` is ground, `B` a block, `*` a star, `^` a spike, `D` a door and `.`
 * nothing. A run starts at `S`, the flag is at `G`, an enemy sets off from
 * each `E`, and the friend stands at `F` with something to say, if there is
 * anything.
 */
export function designOf(
  name: string,
  rows: readonly string[],
  script: readonly unknown[] = [],
): Record<string, unknown> {
  const width = rows[0]?.length ?? 0;
  const letters = rows.flatMap((row) => [...row]);
  const squareAt = (index: number) => ({ x: index % width, y: Math.floor(index / width) });
  const friend = letters.indexOf("F");
  return {
    name,
    width,
    height: rows.length,
    tiles: letters.map((letter) => KINDS[letter] ?? "empty"),
    start: squareAt(letters.indexOf("S")),
    goal: squareAt(letters.indexOf("G")),
    enemies: letters.flatMap((letter, index) => (letter === "E" ? [squareAt(index)] : [])),
    ...(friend < 0 ? {} : { friend: { at: squareAt(friend), script } }),
  };
}

/** Waits until the player is where they were a moment ago, and says where that is. */
export async function atRest(page: Page): Promise<Seen> {
  let before = await seen(page);
  await expect
    .poll(async () => {
      const [first, ...rest] = await watch(page, 150);
      const last = rest.at(-1);
      if (first === undefined || last === undefined) return "one frame";
      before = last;
      return first.x === last.x && first.y === last.y ? "still" : "moving";
    })
    .toBe("still");
  return before;
}

/**
 * The squares that are drawn, as rows of letters like `SAMPLE`'s, with a `d`
 * for a door that is open. None before the stage is on the page.
 */
export async function picture(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const world = document.querySelector("[data-world]");
    const first = world?.querySelector("[data-tile]");
    if (!world || !first) return [];
    const origin = world.getBoundingClientRect();
    const side = first.getBoundingClientRect().width;
    const rows = Array.from({ length: Math.round(origin.height / side) }, () =>
      Array.from({ length: Math.round(origin.width / side) }, () => "."),
    );
    const letters: Record<string, string> = { ground: "#", block: "B", star: "*", spike: "^" };
    const letterOf = ({ tile = "", open }: DOMStringMap): string => {
      if (tile === "door") return open === "true" ? "d" : open === "false" ? "D" : "?";
      return letters[tile] ?? "?";
    };
    for (const tile of Array.from(world.querySelectorAll<HTMLElement>("[data-tile]"))) {
      const box = tile.getBoundingClientRect();
      const row = rows[Math.round((box.top - origin.top) / side)];
      const column = Math.round((box.left - origin.left) / side);
      // A square of a kind the picture has no letter for, or outside the stage, shows as a mismatch.
      if (row === undefined || column < 0 || column >= row.length)
        return ["a square is off the stage"];
      row[column] = letterOf(tile.dataset);
    }
    return rows.map((row) => row.join(""));
  });
}

/**
 * Runs right on the sample stage, from where a run starts until the player is
 * within reach of the friend, and stops there.
 */
export async function toTheFriend(page: Page): Promise<void> {
  await page.keyboard.down("ArrowRight");
  // A little inside their reach. The run dies away within half a tile of where the key comes up.
  await expect
    .poll(async () => (await seen(page)).x, { intervals: [0] })
    .toBeGreaterThan(FRIEND.x - REACH + 0.3);
  await page.keyboard.up("ArrowRight");
  const there = await atRest(page);
  if (Math.abs(there.x - FRIEND.x) >= REACH) {
    throw new Error(`the player stopped at ${there.x}, out of the friend's reach`);
  }
}

/** Presses E, which begins a talk and goes on with it, so many times. */
export async function pressE(page: Page, times: number): Promise<void> {
  for (let n = 0; n < times; n++) await page.keyboard.press("KeyE");
}

/**
 * Runs to the friend of the sample stage and has the key from them. The door
 * before the goal is open from then on.
 */
export async function getTheKey(page: Page): Promise<void> {
  await toTheFriend(page);
  // A line, the question, and by the answer that comes up picked out a line,
  // the key, a line, and one more under the question. The seventh ends the talk.
  await pressE(page, 7);
  await expect(stage(page).locator("[data-balloon]")).toHaveCount(0);
  await expect(stage(page).locator("[data-key]")).toBeVisible();
}

/**
 * Plays the stage until what the screen shows is what `done` is waiting for,
 * the way someone would who has not played it before: by looking. Right is
 * held all the way, and is still held at the end. The jump button goes down
 * when the square ahead has nothing to stand on or something to run into,
 * when there are spikes within two tiles ahead, and when an enemy is three
 * tiles ahead or nearer. It comes up once the player is on the way down.
 *
 * A pit forgives a jump that is late, and spikes and enemies do not: those
 * two are looked for further ahead.
 *
 * It looks as often as it gets an answer, and how often that is changes how
 * the run goes. Looking every tenth of a second or oftener, it gets there
 * every time (docs/05, Step 17).
 *
 * It takes a door for what it is when the playing begins, so whoever is to go
 * through one has the key by then.
 */
export async function playUntil(page: Page, done: (now: Seen) => boolean): Promise<Seen> {
  const rows = await picture(page);
  const width = rows[0]?.length ?? 0;
  const letter = (column: number, row: number): string => rows[row]?.[column] ?? ".";
  // The sides of the stage are walls. A star, a spike and an open door are in the way of nothing.
  const solid = (column: number, row: number): boolean =>
    column < 0 || column >= width || "#BD".includes(letter(column, row));

  const giveUpAt = Date.now() + 60_000;
  await page.keyboard.down("ArrowRight");
  let jumping = false;
  let before: Seen | null = null;
  let now = await seen(page);
  while (!done(now)) {
    if (Date.now() > giveUpAt || now.status !== "") {
      throw new Error(
        `the player is at (${now.x}, ${now.y}) with ${now.hearts} hearts and "${now.status}", ` +
          "and not where the test was waiting for them to be",
      );
    }
    const row = Math.round(now.y);
    const standing =
      Math.abs(now.y - row) < 0.02 &&
      (solid(Math.floor(now.x - HALF_BODY), row) || solid(Math.floor(now.x + HALF_BODY), row));
    if (jumping && before !== null && now.y > before.y) {
      await page.keyboard.up("Space");
      jumping = false;
    } else if (!jumping && standing) {
      const { x, y } = now;
      const ahead = Math.floor(x + HALF_BODY + 0.6);
      const spikesAhead = [0.6, 1.2, 1.8].some(
        (reach) => letter(Math.floor(x + HALF_BODY + reach), row - 1) === "^",
      );
      const enemyAhead = now.enemies.some(
        (enemy) => enemy.x > x && enemy.x - x < 3 && Math.abs(enemy.y - y) < 1.5,
      );
      if (
        !solid(ahead, row) ||
        solid(ahead, row - 1) ||
        solid(ahead, row - 2) ||
        spikesAhead ||
        enemyAhead
      ) {
        await page.keyboard.down("Space");
        jumping = true;
      }
    }
    before = now;
    now = await seen(page);
    // Put back out of a pit, they stand until the key goes down again.
    if (now.hearts < before.hearts) {
      await page.keyboard.up("ArrowRight");
      await page.keyboard.down("ArrowRight");
    }
  }
  if (jumping) await page.keyboard.up("Space");
  return now;
}

/**
 * The stage as it is drawn before anybody has moved: the squares as
 * `picture` has them, and over them `S` for the square the player stands in,
 * `G` for the flag's, `E` for each enemy's and `F` for the friend's. A square
 * that is drawn as something and has one of the four in it as well is a `!`:
 * on a stage that was made by its rules there is none.
 */
export async function layout(page: Page): Promise<string[]> {
  const rows = (await picture(page)).map((row) => [...row]);
  const things = await page.evaluate(() => {
    const world = document.querySelector("[data-world]");
    const first = world?.querySelector("[data-tile]");
    if (!world || !first) return [];
    const origin = world.getBoundingClientRect();
    const side = first.getBoundingClientRect().width;
    // The square a figure stands in: the one its middle is over, above the line its picture ends on.
    const squareOf = (element: Element, letter: string) => {
      const box = element.getBoundingClientRect();
      return {
        letter,
        column: Math.floor((box.left + box.width / 2 - origin.left) / side),
        row: Math.round((box.bottom - origin.top) / side) - 1,
      };
    };
    return [
      ...Array.from(world.querySelectorAll("[data-player]"), (it) => squareOf(it, "S")),
      ...Array.from(world.querySelectorAll("[data-goal]"), (it) => squareOf(it, "G")),
      ...Array.from(world.querySelectorAll("[data-enemy]"), (it) => squareOf(it, "E")),
      ...Array.from(world.querySelectorAll("[data-friend]"), (it) => squareOf(it, "F")),
    ];
  });
  for (const { letter, column, row } of things) {
    const squares = rows[row];
    if (squares === undefined || column < 0 || column >= squares.length) {
      return [`${letter} is off the stage`];
    }
    squares[column] = squares[column] === "." ? letter : "!";
  }
  return rows.map((row) => row.join(""));
}
