/**
 * What the tests share.
 *
 * Preconditions are set through the API, not by clicking. A test about battles
 * should not fail because walking is broken; walking has tests of its own.
 */

import { join } from "node:path";

import { expect, test } from "@playwright/test";
import type { APIRequestContext, APIResponse, Locator, Page } from "@playwright/test";

export interface Position {
  x: number;
  y: number;
}

/** Puts the player somewhere, the way an earlier visit would have left them. */
export async function standAt(request: APIRequestContext, x: number, y: number): Promise<void> {
  const response = await request.put("/api/save", {
    data: { mapId: "start", position: { x, y } },
  });
  expect(response.ok(), `PUT /api/save to (${x}, ${y})`).toBe(true);
}

/** Where the server has the player. */
export async function storedPosition(request: APIRequestContext): Promise<Position> {
  const response = await request.get("/api/save");
  expect(response.ok(), "GET /api/save").toBe(true);
  const save = (await response.json()) as { position: Position };
  return save.position;
}

async function centreOf(locator: Locator): Promise<Position> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error("the element is not on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * A real mouse stroke: press on one element, drag to another, release. The
 * drag goes through enough points that nothing in between is skipped.
 *
 * The start of the stroke is brought to the middle of the window first.
 * Scrolled only as far as needed it can end up on the window's bottom edge,
 * and then the rest of the stroke is below it: a real mouse cannot press what
 * is not on screen, and the stroke would quietly paint less than it was asked
 * to. Where the stroke ends is checked for the same reason.
 */
export async function stroke(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.evaluate((element) => element.scrollIntoView({ block: "center", inline: "center" }));
  const start = await centreOf(from);
  const end = await centreOf(to);
  const view = page.viewportSize();
  if (view !== null && (end.x < 0 || end.y < 0 || end.x >= view.width || end.y >= view.height)) {
    throw new Error(`the stroke would end outside the window, at (${end.x}, ${end.y})`);
  }
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 32 });
  await page.mouse.up();
}

/** A point on an element, as fractions of its width and height from its top left corner. */
export type Spot = readonly [x: number, y: number];

/** Where an element is in the window, brought to the middle of it. Fails if it is not wholly inside. */
async function boxInWindow(
  page: Page,
  on: Locator,
): Promise<{ x: number; y: number; width: number; height: number }> {
  await on.evaluate((element) => element.scrollIntoView({ block: "center", inline: "center" }));
  const box = await on.boundingBox();
  if (box === null) throw new Error("the element is not on screen");
  const view = page.viewportSize();
  if (
    view !== null &&
    (box.x < 0 || box.y < 0 || box.x + box.width > view.width || box.y + box.height > view.height)
  ) {
    throw new Error("the element to draw on is not wholly inside the window");
  }
  return box;
}

/**
 * Draws on an element with a real mouse. Each line is one press, a drag
 * through its points, and a release.
 *
 * The mouse is moved once per point and not in smaller steps. The browser
 * hands a page one move per frame, so every move costs a sixtieth of a second:
 * a line is given as many points as its shape needs.
 *
 * The element is brought to the middle of the window first, and has to be
 * wholly inside it, for the reason `stroke` gives: a line that leaves the
 * window would quietly be drawn shorter than it was asked to be.
 */
export async function drawLines(
  page: Page,
  on: Locator,
  lines: readonly (readonly Spot[])[],
): Promise<void> {
  const box = await boxInWindow(page, on);
  for (const line of lines) {
    const [first, ...rest] = line.map(([x, y]) => ({
      x: box.x + box.width * x,
      y: box.y + box.height * y,
    }));
    if (first === undefined) continue;
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    for (const point of rest) await page.mouse.move(point.x, point.y);
    await page.mouse.up();
  }
}

/** A `Spot`, and how hard the pen is pressed there: from 0 to 1. */
export type Press = readonly [x: number, y: number, pressure: number];

/**
 * Draws one line on an element with a pen that says how hard it is pressed:
 * down on the first point, a drag through the others, and a lift.
 *
 * Playwright has a mouse and a finger, and no pen. So the browser is told
 * over the protocol Playwright drives it by: a mouse event whose pointer is a
 * pen, with a force. The page gets pointer events of the type `pen`, and
 * their `pressure` is that force.
 *
 * `whileDown` runs after the last point, before the pen is lifted: what is
 * under the pen can be looked at there. The element has to be wholly inside
 * the window, as for `drawLines`.
 */
export async function drawWithPen(
  page: Page,
  on: Locator,
  line: readonly Press[],
  whileDown: () => Promise<void> = async () => {},
): Promise<void> {
  const box = await boxInWindow(page, on);
  const [first, ...rest] = line.map(([x, y, force]) => ({
    x: box.x + box.width * x,
    y: box.y + box.height * y,
    force,
  }));
  if (first === undefined) return;
  const last = rest.at(-1) ?? first;

  const browser = await page.context().newCDPSession(page);
  /** One report from the pen: where it is, whether its tip is down, and how hard it is pressed. */
  const report = (
    type: "mouseMoved" | "mousePressed" | "mouseReleased",
    at: { x: number; y: number },
    down: boolean,
    force: number,
  ) =>
    browser.send("Input.dispatchMouseEvent", {
      type,
      x: at.x,
      y: at.y,
      pointerType: "pen",
      // A pen that only hovers has no button down, and is on no click.
      button: type === "mouseMoved" && !down ? "none" : "left",
      buttons: down ? 1 : 0,
      clickCount: type === "mouseMoved" && !down ? 0 : 1,
      force,
    });
  try {
    await report("mouseMoved", first, false, 0);
    await report("mousePressed", first, true, first.force);
    for (const place of rest) await report("mouseMoved", place, true, place.force);
    await whileDown();
    await report("mouseReleased", last, false, 0);
  } finally {
    await browser.detach();
  }
}

/**
 * Waits until an editor has had the browser keep what is in hand. It does that
 * in an effect, after a change. A frame and a task later, every effect of the
 * change before has run.
 */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done))),
  );
}

/** Loads the page again, as for someone who closed it and came back. */
export async function closeAndOpen(page: Page): Promise<void> {
  await settled(page);
  await page.reload();
}

/**
 * Holds every request of one kind to an address until the function that
 * comes back is called: for what a page does between asking and the answer.
 */
export async function hold(
  page: Page,
  method: "GET" | "POST" | "PUT",
  url: string,
): Promise<() => void> {
  let letThrough: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    letThrough = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() === method) await held;
    await route.continue();
  });
  return () => letThrough();
}

/** Holds every POST to an address: for what a page does between a save and its answer. */
export function holdPosts(page: Page, url: string): Promise<() => void> {
  return hold(page, "POST", url);
}

/** Has the browser keep nothing for the page, from the next time it is loaded on. */
export async function keepNothing(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("denied", "SecurityError");
      },
    });
  });
}

/**
 * Fails the test if the page throws while it runs: an exception nobody caught,
 * which the app would otherwise swallow and the test would never see.
 */
export function failOnPageErrors(page: Page): void {
  page.on("pageerror", (error) => {
    throw new Error(`the page threw: ${error.message}`);
  });
}

// ---------------------------------------------------------------------------
// Skins and looks
// ---------------------------------------------------------------------------

export const SLOTS = ["body", "shirt", "pants", "shoes", "hair"] as const;
export type Slot = (typeof SLOTS)[number];

export interface PaletteEntry {
  id: string;
  hex: string;
}

export interface Appearance {
  skinId: string;
  parts: Partial<Record<Slot, string>>;
  colours: PaletteEntry[];
}

/** What a player who never chose anything looks like. */
export const DEFAULT_LOOK: Appearance = { skinId: "player-default", parts: {}, colours: [] };

/**
 * Saves a skin made of bars through the API, the way the editor would, and
 * returns its id. Each part is one row of one colour: part n is painted with
 * the palette's n-th colour, on row `firstRow + n`. Which skin a part on the
 * page came from can then be read off as which row its bar is on.
 */
export async function drawBars(
  request: APIRequestContext,
  name: string,
  palette: PaletteEntry[],
  firstRow: number,
): Promise<string> {
  const response = await request.post("/api/skins", {
    data: {
      formatVersion: 1,
      name,
      palette,
      parts: SLOTS.map((slot, i) => ({
        slot,
        frames: [
          {
            durationMs: 120,
            cells: [
              [0, (firstRow + i) * 16],
              [i + 1, 16],
              [0, (15 - firstRow - i) * 16],
            ].filter(([, length]) => length !== 0),
          },
        ],
      })),
    },
  });
  expect(response.status(), `POST /api/skins (${name})`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** The parts of the rig a person is drawn to, back to front. */
export const RIG_SLOTS = ["leg-l", "leg-r", "body", "arm-l", "arm-r", "head"] as const;

/** The parts of the rig a monster is drawn to, back to front. */
export const CREATURE_SLOTS = ["body", "face", "top"] as const;

/** One line across the body, in the palette's first colour. */
const A_LINE_ACROSS = { kind: "line", colour: 1, width: 32, points: [300, 500, 700, 500] };

/**
 * Saves a skin drawn to a rig through the API, the way the pen editor would,
 * and returns its id. On the body, the strokes it is given: one line across,
 * unless others are asked for. Nothing on any other part.
 */
export async function drawStrokes(
  request: APIRequestContext,
  name: string,
  palette: PaletteEntry[],
  rig: "humanoid" | "creature" = "humanoid",
  body: readonly unknown[] = [A_LINE_ACROSS],
): Promise<string> {
  const slots = rig === "humanoid" ? RIG_SLOTS : CREATURE_SLOTS;
  const response = await request.post("/api/skins", {
    data: {
      formatVersion: 2,
      name,
      rig,
      palette,
      parts: slots.map((slot) => ({ slot, strokes: slot === "body" ? body : [] })),
    },
  });
  expect(response.status(), `POST /api/skins (${name})`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/**
 * Saves a person drawn on every part of the rig, and returns the skin's id.
 *
 * This one is for looking at. A test that reads a line draws that one line,
 * with `drawStrokes`. The eye and the mouth are to the right of the middle,
 * so that a picture shows which way the figure faces.
 */
export async function drawPerson(request: APIRequestContext, name: string): Promise<string> {
  const [ink, skin, shirt, trousers] = [1, 2, 3, 4];
  const strokes: Record<(typeof RIG_SLOTS)[number], unknown[]> = {
    "leg-l": [{ kind: "line", colour: trousers, width: 64, points: [456, 707, 445, 920] }],
    "leg-r": [{ kind: "line", colour: trousers, width: 64, points: [568, 707, 579, 920] }],
    body: [
      {
        kind: "fill",
        colour: shirt,
        points: [400, 425, 512, 420, 624, 425, 630, 560, 624, 690, 512, 695, 400, 690, 394, 560],
      },
    ],
    "arm-l": [{ kind: "line", colour: skin, width: 52, points: [384, 466, 302, 645] }],
    "arm-r": [{ kind: "line", colour: skin, width: 52, points: [640, 466, 722, 645] }],
    head: [
      {
        kind: "fill",
        colour: skin,
        points: [662, 251, 618, 356, 512, 399, 406, 356, 362, 251, 406, 146, 512, 103, 618, 146],
      },
      { kind: "line", colour: ink, width: 30, points: [585, 230] },
      { kind: "line", colour: ink, width: 12, points: [560, 315, 625, 305] },
    ],
  };
  const response = await request.post("/api/skins", {
    data: {
      formatVersion: 2,
      name,
      rig: "humanoid",
      palette: [
        { id: "ink", hex: "#26323b" },
        { id: "skin", hex: "#f2c9a0" },
        { id: "shirt", hex: "#3b7dd8" },
        { id: "trousers", hex: "#44546a" },
      ],
      parts: RIG_SLOTS.map((slot) => ({ slot, strokes: strokes[slot] })),
    },
  });
  expect(response.status(), `POST /api/skins (${name})`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Dresses the player, the way a visit to the dressing screen would have. */
export async function wear(request: APIRequestContext, appearance: Appearance): Promise<void> {
  const response = await request.put("/api/appearance", { data: appearance });
  expect(response.ok(), "PUT /api/appearance").toBe(true);
}

/** What the server says the player is wearing. */
export async function worn(request: APIRequestContext): Promise<Appearance> {
  const response = await request.get("/api/appearance");
  expect(response.ok(), "GET /api/appearance").toBe(true);
  return (await response.json()) as Appearance;
}

/** Which row each part's first rect is on, in draw order: what a sprite on the page is showing. */
export async function rows(sprite: Locator): Promise<Record<string, number>> {
  return sprite.locator("g[data-part]").evaluateAll((groups) => {
    const found: Record<string, number> = {};
    for (const group of groups) {
      const rect = group.querySelector("rect");
      found[(group as SVGGElement).dataset.part ?? ""] = Number(rect?.getAttribute("y"));
    }
    return found;
  });
}

/** The player on the map, once the look has replaced the plain marker. */
export async function playerOnTheMap(page: Page): Promise<Locator> {
  const player = page.getByRole("region", { name: "マップ" }).locator("[data-player]");
  await expect(player.locator("svg rect").first()).toBeAttached();
  return player;
}

// ---------------------------------------------------------------------------
// Maps and the ways between them
// ---------------------------------------------------------------------------

export interface MapExit {
  at: Position;
  to: { mapId: string; position: Position };
}

interface AdminMap {
  id: string;
  name: string;
  width: number;
  height: number;
  tiles: string[];
  spawn: Position;
  encounters: { speciesId: string; weight: number }[];
  exits: MapExit[];
  retired: boolean;
}

/**
 * Makes a small map through the admin API and returns its id:
 *
 *     . g w      (0,0) path   (1,0) grass   (2,0) water
 *     @ . T      (0,1) spawn  (1,1) path    (2,1) tree
 */
export async function createPond(
  request: APIRequestContext,
  name: string,
  options: { speciesIds?: string[]; exits?: MapExit[] } = {},
): Promise<string> {
  const response = await request.post("/api/admin/maps", {
    data: {
      name,
      width: 3,
      height: 2,
      tiles: ["path", "grass", "water", "path", "path", "tree"],
      spawn: { x: 0, y: 1 },
      encounters: (options.speciesIds ?? []).map((speciesId) => ({ speciesId, weight: 1 })),
      exits: options.exits ?? [],
    },
  });
  expect(response.status(), `POST a map (${name})`).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** Replaces the starter map's exits, and leaves the rest of it as it is. */
export async function setStarterExits(request: APIRequestContext, exits: MapExit[]): Promise<void> {
  const all = (await (await request.get("/api/admin/maps")).json()) as AdminMap[];
  const start = all.find((map) => map.id === "start");
  if (start === undefined) throw new Error("there is no starter map");
  const { id: _id, retired: _retired, ...input } = start;
  const response = await request.put("/api/admin/maps/start", { data: { ...input, exits } });
  expect(response.ok(), "PUT the starter map's exits").toBe(true);
}

/** The exits the starter map has right now. */
export async function starterExits(request: APIRequestContext): Promise<MapExit[]> {
  const all = (await (await request.get("/api/admin/maps")).json()) as AdminMap[];
  return all.find((map) => map.id === "start")?.exits ?? [];
}

/** Retires something through the admin API, or brings it back. */
export async function setRetired(
  request: APIRequestContext,
  kind: "species" | "moves" | "maps" | "skins",
  id: string,
  retired: boolean,
): Promise<void> {
  const response = await request.put(`/api/admin/${kind}/${id}/retired`, { data: { retired } });
  expect(response.ok(), `${retired ? "retiring" : "restoring"} ${kind}/${id}`).toBe(true);
}

/**
 * Takes the player to a position on another map the only way there is: an
 * exit on the starter map that leads there, a save onto that exit, and a trip
 * through it. The exit is taken away again, so the starter map is left as it
 * was for the next test.
 */
export async function visit(
  request: APIRequestContext,
  mapId: string,
  position: Position,
): Promise<void> {
  const door = { x: 1, y: 1 };
  await setStarterExits(request, [{ at: door, to: { mapId, position } }]);
  await standAt(request, door.x, door.y);
  const travelled = await request.post("/api/travel");
  expect(travelled.ok(), "POST /api/travel").toBe(true);
  await setStarterExits(request, []);
}

// ---------------------------------------------------------------------------
// Monsters, and battles a test can count on the outcome of
// ---------------------------------------------------------------------------

export interface MonsterView {
  id: string;
  name: string;
  level: number;
  exp: number;
  nextLevelAt: number | null;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  battleId: string | null;
}

interface AdminSpecies {
  id: string;
  name: string;
  maxHp: number;
  attack: number;
  defense: number;
  skinId: string;
  moves: { id: string }[];
}

/**
 * Gives a species another look through the admin API, and returns the one it
 * had. A battle keeps the looks its two monsters had when it began.
 */
export async function dressSpecies(
  request: APIRequestContext,
  speciesId: string,
  skinId: string,
): Promise<string> {
  const all = (await (await request.get("/api/admin/species")).json()) as AdminSpecies[];
  const kind = all.find((one) => one.id === speciesId);
  if (kind === undefined) throw new Error(`there is no species ${speciesId}`);
  const { name, maxHp, attack, defense, moves } = kind;
  const response = await request.put(`/api/admin/species/${speciesId}`, {
    data: { name, maxHp, attack, defense, skinId, moveIds: moves.map((move) => move.id) },
  });
  expect(response.ok(), `PUT the look of the species ${speciesId}`).toBe(true);
  return kind.skinId;
}

/** The monster the player fights with, as the server has it. */
export async function leadMonster(request: APIRequestContext): Promise<MonsterView> {
  const response = await request.get("/api/monsters");
  expect(response.ok(), "GET /api/monsters").toBe(true);
  const [first] = (await response.json()) as MonsterView[];
  if (first === undefined) throw new Error("the player has no monster");
  return first;
}

interface Battle {
  id: string;
  turn: number;
  status: "ongoing" | "won" | "lost";
  player: { moves: { id: string }[] };
}

/**
 * Plays the battle the player's monster is in to its end, through the API.
 * Does nothing if it is in none.
 *
 * A monster is in one battle at a time, and the server keeps a battle that was
 * left halfway. A test that wants a battle of its own therefore has to see
 * off whatever an earlier test left behind.
 */
export async function finishBattle(request: APIRequestContext): Promise<void> {
  const { battleId } = await leadMonster(request);
  if (battleId === null) return;

  let battle = (await (await request.get(`/api/battles/${battleId}`)).json()) as Battle;
  // Every hit does at least 1, so this is more turns than a battle can take.
  for (let turn = 0; turn < 2000 && battle.status === "ongoing"; turn++) {
    const response = await request.post(`/api/battles/${battle.id}/turn`, {
      data: { moveId: battle.player.moves[0]?.id, turn: battle.turn },
    });
    expect(response.ok(), `POST turn ${battle.turn}`).toBe(true);
    battle = ((await response.json()) as { battle: Battle }).battle;
  }
  expect(battle.status, "the battle was played to its end").not.toBe("ongoing");
}

/**
 * Wild monsters whose battles go one way. The server rolls real dice, so a
 * test cannot arrange a win by choosing the rolls; it arranges one by choosing
 * who is fought. Each of these comes out the same whatever is rolled, and
 * whatever level the player's monster has reached by the time the test runs.
 */
export const OPPONENTS = {
  /** Faints at the first hit, before it can answer. A win, with nothing lost. */
  pushover: { name: "よわダマ", maxHp: 1, attack: 1, defense: 1, power: 1 },
  /**
   * Too hard to hurt for more than 1 a hit, with 2 health: it takes one hit,
   * answers it for exactly 1, and faints at the second. A win, 1 health down.
   */
  scratcher: { name: "かたダマ", maxHp: 2, attack: 1, defense: 999, power: 1 },
  /** Cannot be brought down in time, and hits for thousands. A loss on the first turn. */
  crusher: { name: "つよダマ", maxHp: 999, attack: 999, defense: 999, power: 999 },
} as const;

export type Opponent = keyof typeof OPPONENTS;

/** Where the grass is on a pond made by `createPond`. */
export const POND_GRASS: Position = { x: 1, y: 0 };
/** Where a pond made by `arena` has its way back to the starter map. */
const POND_WAY_HOME: Position = { x: 0, y: 1 };

interface Arena {
  mapId: string;
  mapName: string;
  speciesId: string;
  speciesName: string;
  moveId: string;
}

const RUN = Date.now().toString(36);
const arenas = new Map<Opponent, Arena>();
/** How many arenas this run has made. Part of each name, so that one made again is not a namesake. */
let arenasMade = 0;

async function idOf(response: APIResponse, what: string): Promise<string> {
  expect(response.status(), what).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/**
 * A pond where only one kind of monster lives. Made the first time it is
 * asked for, and kept until `closeArenas`. Its spawn tile is a way back to the
 * starter map, so a test that leaves the player here can be followed by one
 * that starts at home.
 */
export async function arena(request: APIRequestContext, opponent: Opponent): Promise<Arena> {
  const known = arenas.get(opponent);
  if (known !== undefined) return known;

  const { name, power, ...stats } = OPPONENTS[opponent];
  arenasMade += 1;
  const tag = `${RUN}-${arenasMade}`;
  const speciesName = `${name}-${tag}`;
  const mapName = `${name}の池-${tag}`;
  const moveId = await idOf(
    await request.post("/api/admin/moves", { data: { name: `${name}の技-${tag}`, power } }),
    `POST a move for ${opponent}`,
  );
  const speciesId = await idOf(
    await request.post("/api/admin/species", {
      data: { name: speciesName, ...stats, skinId: "species-moss", moveIds: [moveId] },
    }),
    `POST the species ${opponent}`,
  );
  const mapId = await createPond(request, mapName, {
    speciesIds: [speciesId],
    exits: [{ at: POND_WAY_HOME, to: { mapId: "start", position: { x: 1, y: 1 } } }],
  });

  const made = { mapId, mapName, speciesId, speciesName, moveId };
  arenas.set(opponent, made);
  return made;
}

/** Brings the player back to the starter map from an arena, through its way home. */
export async function goHome(request: APIRequestContext): Promise<void> {
  const save = (await (await request.get("/api/save")).json()) as { mapId: string };
  if (save.mapId === "start") return;

  const stood = await request.put("/api/save", {
    data: { mapId: save.mapId, position: POND_WAY_HOME },
  });
  expect(stood.ok(), "standing on the pond's way home").toBe(true);
  const travelled = await request.post("/api/travel");
  expect(travelled.ok(), "going home").toBe(true);
}

/**
 * Leaves the player at home, in no battle, with a monster at full health: how
 * a test finds things on an empty database.
 *
 * The game has one way to get a monster's health back, which is to lose a
 * battle. So that is what this does, when there is health to get back.
 */
export async function rest(request: APIRequestContext): Promise<void> {
  await finishBattle(request);
  await goHome(request);
  const before = await leadMonster(request);
  if (before.hp === before.maxHp) return;

  await visit(request, (await arena(request, "crusher")).mapId, POND_GRASS);
  const started = await request.post("/api/battles");
  expect(started.status(), "starting a battle to lose").toBe(201);
  await finishBattle(request);

  const after = await leadMonster(request);
  expect(after.hp, "the monster's health after losing").toBe(after.maxHp);
}

/**
 * Retires what `arena` made, in the order that is allowed: a map before the
 * species that lives on it, a species before the move it knows. Retiring the
 * map a player is standing on brings them home.
 */
export async function closeArenas(request: APIRequestContext): Promise<void> {
  await finishBattle(request);
  for (const made of arenas.values()) {
    await setRetired(request, "maps", made.mapId, true);
    await setRetired(request, "species", made.speciesId, true);
    await setRetired(request, "moves", made.moveId, true);
  }
  arenas.clear();
}

// ---------------------------------------------------------------------------
// Figures that move
// ---------------------------------------------------------------------------

/**
 * The `transform` of each of some elements, in every frame the page draws for
 * a while: null where an element has none, or is not there.
 *
 * Read inside the page, frame by frame. A stride is over in half a second,
 * and a question asked from out here now and then could miss all of it.
 */
export async function framesOf(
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
export function matrixIn(transform: string | null): number[] {
  if (transform === null) return [1, 0, 0, 1, 0, 0];
  return transform.slice("matrix(".length, -1).split(" ").map(Number);
}

/** How far a transform turns what it moves, in degrees, clockwise. */
export function turnIn(transform: string | null): number {
  const [a = 1, b = 0] = matrixIn(transform);
  return (Math.atan2(b, a) * 180) / Math.PI;
}

/** The swings in a run of turns, in the order they came: "+" clockwise, "-" the other way. */
export function swingsIn(turns: readonly number[]): string {
  let swings = "";
  for (const turn of turns) {
    if (Math.abs(turn) < 5) continue;
    const way = turn > 0 ? "+" : "-";
    if (!swings.endsWith(way)) swings += way;
  }
  return swings;
}

/** What changes in an element and under it over a while, as `kind:tag:attribute`, each once. */
export async function changesIn(element: Locator, ms: number): Promise<string[]> {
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

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/**
 * Keeps a picture of the window, of the whole page (`whole`), or of one thing
 * on the page, for someone to look at after the run:
 * `test-results/pictures/<name>.png`, which is kept for a test that passes
 * too.
 *
 * Nothing compares a picture with anything. A test says what the screen
 * holds, and whether that looks right is for a person to see. The browser of
 * a run in CI is one nobody can watch, so the run keeps what it showed
 * (docs/06-testing.md).
 *
 * The thing on the page has to be one that stays where it is: a picture of
 * it is taken once it has stopped moving, and a figure that runs never does.
 */
export async function keepPicture(of: Page | Locator, name: string, whole = false): Promise<void> {
  const path = join(test.info().project.outputDir, "pictures", `${name}.png`);
  if ("goto" in of) await of.screenshot({ path, fullPage: whole });
  else await of.screenshot({ path });
}
