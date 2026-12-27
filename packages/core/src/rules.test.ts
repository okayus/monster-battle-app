import { describe, expect, it } from "vitest";

import {
  MAP_LIMITS,
  MOVE_LIMITS,
  SPECIES_LIMITS,
  STAGE_LIMITS,
  TALK_LIMITS,
  calcDamage,
  checkMap,
  checkMove,
  checkSpecies,
  checkStage,
  exitAt,
  startSquares,
  startStage,
  stepStage,
} from "./index.js";
import type {
  Checked,
  MapInput,
  MoveInput,
  Position,
  SpeciesInput,
  StageDesign,
  StageTileKind,
  TalkAnswer,
  TalkFlag,
  TalkLine,
  TileKind,
} from "./index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function speciesInput(overrides: Partial<SpeciesInput> = {}): SpeciesInput {
  return {
    name: "テスト",
    maxHp: 20,
    attack: 10,
    defense: 10,
    skinId: "skin-test",
    moveIds: ["bump", "bite"],
    ...overrides,
  };
}

/** A 3×2 map: a path along the top, a tree in the bottom-left corner. */
function mapInput(overrides: Partial<MapInput> = {}): MapInput {
  const tiles: TileKind[] = ["path", "path", "grass", "tree", "water", "path"];
  return {
    name: "テスト",
    width: 3,
    height: 2,
    tiles,
    spawn: { x: 0, y: 0 },
    encounters: [{ speciesId: "moss", weight: 5 }],
    exits: [{ at: { x: 1, y: 0 }, to: { mapId: "elsewhere", position: { x: 4, y: 4 } } }],
    ...overrides,
  };
}

/** An exit from a tile of the 3×2 fixture. Where it leads is not this package's to judge. */
function exitFrom(x: number, y: number) {
  return { at: { x, y }, to: { mapId: "elsewhere", position: { x: 0, y: 0 } } };
}

const STAGE_KIND_OF: Record<string, StageTileKind> = {
  "#": "ground",
  B: "block",
  "*": "star",
  "^": "spike",
  D: "door",
};

/**
 * A stage from a picture, one letter a square, as the stage tests draw one:
 * `#` is ground, `B` a block, `*` a star, `^` a spike, `D` a door and `.` nothing. Where
 * the run starts and ends and where the enemies are is not in the picture:
 * each test says, so that it can say somewhere the rules do not allow.
 */
function stageDesign(overrides: Partial<StageDesign> = {}, rows: string[] = STAGE): StageDesign {
  const width = rows[0]?.length ?? 0;
  return {
    name: "テスト",
    width,
    height: rows.length,
    tiles: rows.flatMap((row) => [...row]).map((letter) => STAGE_KIND_OF[letter] ?? "empty"),
    start: { x: 1, y: 2 },
    goal: { x: 5, y: 2 },
    enemies: [{ x: 3, y: 2 }],
    ...overrides,
  };
}

/** Seven squares by four: ground along the bottom, a block over the left end and a door over the right, a star and a spike. */
const STAGE = [
  //0123456
  "B...*.D", // 0
  ".......", // 1
  "....^..", // 2
  "#######", // 3
];

/** One row of nothing, as long as a stage may be: room for every enemy there may be. */
const LONGEST = [".".repeat(STAGE_LIMITS.maxWidth)];

// ---------------------------------------------------------------------------

describe("what the checks hand back", () => {
  /** Stand in for whatever stores master data: each asks for a value that was checked. */
  const keepMove = (move: Checked<MoveInput>): MoveInput => move;
  const keepSpecies = (kind: Checked<SpeciesInput>): SpeciesInput => kind;
  const keepMap = (map: Checked<MapInput>): MapInput => map;
  const keepStage = (stage: Checked<StageDesign>): StageDesign => stage;

  it("is marked as checked, and is the value that was handed in", () => {
    const move = { name: "ぶつかる", power: 5 };
    const kind = speciesInput();
    const map = mapInput();
    const stage = stageDesign();

    const moveOk = checkMove(move);
    const kindOk = checkSpecies(kind);
    const mapOk = checkMap(map);
    const stageOk = checkStage(stage);
    expect(moveOk.ok && keepMove(moveOk.value)).toBe(move);
    expect(kindOk.ok && keepSpecies(kindOk.value)).toBe(kind);
    expect(mapOk.ok && keepMap(mapOk.value)).toBe(map);
    expect(stageOk.ok && keepStage(stageOk.value)).toBe(stage);
  });

  it("is the only thing that is: the right shape alone is not enough", () => {
    // Nothing in this function runs. It is here for `tsc`, which fails on a
    // `@ts-expect-error` with nothing to suppress: if a value that skipped
    // its check could be passed where a checked one is asked for, the build
    // stops here.
    const attempts = (
      move: MoveInput,
      kind: SpeciesInput,
      map: MapInput,
      stage: StageDesign,
    ): void => {
      // @ts-expect-error — a move that was not checked
      keepMove(move);
      // @ts-expect-error — a species that was not checked
      keepSpecies(kind);
      // @ts-expect-error — a map that was not checked
      keepMap(map);
      // @ts-expect-error — a stage that was not checked
      keepStage(stage);
    };
    expect(attempts).toBeTypeOf("function");
  });
});

describe("checkMove", () => {
  it("accepts a move within the limits, and hands it back", () => {
    const input = { name: "ぶつかる", power: 5 };
    expect(checkMove(input)).toEqual({ ok: true, value: input });
  });

  it("accepts the limits themselves", () => {
    expect(checkMove({ name: "あ".repeat(MOVE_LIMITS.maxNameLength), power: 1 }).ok).toBe(true);
    expect(checkMove({ name: "あ", power: MOVE_LIMITS.maxPower }).ok).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["too long", "あ".repeat(MOVE_LIMITS.maxNameLength + 1)],
  ])("refuses a name that is %s", (_label, name) => {
    expect(checkMove({ name, power: 5 })).toEqual({ ok: false, error: { kind: "bad_name" } });
  });

  it.each([
    ["zero", 0],
    ["negative", -3],
    ["over the limit", MOVE_LIMITS.maxPower + 1],
    ["a fraction", 2.5],
    ["not a number", Number.NaN],
  ])("refuses a power that is %s", (_label, power) => {
    expect(checkMove({ name: "ぶつかる", power })).toEqual({
      ok: false,
      error: { kind: "bad_power", power },
    });
  });

  it("draws the lower limit where a move still means something", () => {
    // What the rule is protecting: at power 0 the stats stop mattering, because
    // every hit is rounded up to 1.
    const weak = { attack: 1 };
    const strong = { attack: 999 };
    const target = { defense: 1 };
    expect(calcDamage(strong, target, { power: 0 }, 1)).toBe(
      calcDamage(weak, target, { power: 0 }, 1),
    );
    expect(calcDamage(strong, target, { power: 1 }, 1)).toBeGreaterThan(
      calcDamage(weak, target, { power: 1 }, 1),
    );
  });
});

describe("checkSpecies", () => {
  it("accepts a species within every limit, and hands it back", () => {
    const input = speciesInput();
    expect(checkSpecies(input)).toEqual({ ok: true, value: input });
  });

  it("accepts the limits themselves", () => {
    const { maxStat, maxMoves, maxNameLength } = SPECIES_LIMITS;
    const atLimits = speciesInput({
      name: "x".repeat(maxNameLength),
      maxHp: maxStat,
      attack: 1,
      defense: maxStat,
      moveIds: Array.from({ length: maxMoves }, (_, i) => `move-${i}`),
    });
    expect(checkSpecies(atLimits).ok).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["nothing but spaces", "   "],
    ["too long", "x".repeat(SPECIES_LIMITS.maxNameLength + 1)],
  ])("rejects a name that is %s", (_label, name) => {
    expect(checkSpecies(speciesInput({ name }))).toEqual({
      ok: false,
      error: { kind: "bad_name" },
    });
  });

  it.each([
    ["maxHp", 0],
    ["maxHp", -5],
    ["attack", 0],
    ["defense", 0],
    ["attack", SPECIES_LIMITS.maxStat + 1],
    ["defense", 1.5],
    ["maxHp", Number.NaN],
  ] as const)("rejects %s = %s", (stat, value) => {
    expect(checkSpecies(speciesInput({ [stat]: value }))).toEqual({
      ok: false,
      error: { kind: "bad_stat", stat, value },
    });
  });

  it("rejects a species with no moves, since it would have no turn to take", () => {
    expect(checkSpecies(speciesInput({ moveIds: [] }))).toEqual({
      ok: false,
      error: { kind: "bad_move_count", got: 0 },
    });
  });

  it("rejects more moves than a monster can know", () => {
    const moveIds = Array.from({ length: SPECIES_LIMITS.maxMoves + 1 }, (_, i) => `move-${i}`);
    expect(checkSpecies(speciesInput({ moveIds }))).toEqual({
      ok: false,
      error: { kind: "bad_move_count", got: moveIds.length },
    });
  });

  it("rejects the same move listed twice", () => {
    expect(checkSpecies(speciesInput({ moveIds: ["bump", "bite", "bump"] }))).toEqual({
      ok: false,
      error: { kind: "duplicate_move", moveId: "bump" },
    });
  });
});

describe("exitAt", () => {
  const exits = [
    { at: { x: 1, y: 0 }, to: { mapId: "pond", position: { x: 0, y: 1 } } },
    { at: { x: 2, y: 1 }, to: { mapId: "cave", position: { x: 3, y: 3 } } },
  ];

  it("finds the exit on a tile", () => {
    expect(exitAt({ exits }, { x: 2, y: 1 })).toEqual(exits[1]);
  });

  it("finds nothing on a tile without one, or on a map with no way out", () => {
    expect(exitAt({ exits }, { x: 1, y: 1 })).toBeUndefined();
    expect(exitAt({ exits: [] }, { x: 1, y: 0 })).toBeUndefined();
  });

  it("goes by where the exit is, not by where it leads", () => {
    // (0, 1) is where the first exit arrives, on another map.
    expect(exitAt({ exits }, { x: 0, y: 1 })).toBeUndefined();
  });
});

describe("checkMap", () => {
  it("accepts a map within every limit, and hands it back", () => {
    const input = mapInput();
    expect(checkMap(input)).toEqual({ ok: true, value: input });
  });

  it("accepts the largest map allowed", () => {
    const { maxWidth, maxHeight } = MAP_LIMITS;
    const tiles = new Array<TileKind>(maxWidth * maxHeight).fill("path");
    expect(checkMap(mapInput({ width: maxWidth, height: maxHeight, tiles })).ok).toBe(true);
  });

  it("accepts a map nothing lives on", () => {
    expect(checkMap(mapInput({ encounters: [] })).ok).toBe(true);
  });

  it("accepts a map with no way out, and one with an exit on every tile that can be stood on", () => {
    expect(checkMap(mapInput({ exits: [] })).ok).toBe(true);
    // The fixture's walkable tiles: the top row, and the bottom-right corner.
    const everywhere = [exitFrom(0, 0), exitFrom(1, 0), exitFrom(2, 0), exitFrom(2, 1)];
    expect(checkMap(mapInput({ exits: everywhere })).ok).toBe(true);
  });

  it("leaves where an exit leads to the caller: any map id and any position pass here", () => {
    const exits = [{ at: { x: 1, y: 0 }, to: { mapId: "", position: { x: -5, y: 99 } } }];
    expect(checkMap(mapInput({ exits })).ok).toBe(true);
  });

  it.each([
    ["on a tree", 0, 1],
    ["in the water", 1, 1],
    ["off the map", 3, 0],
    ["between tiles", 0.5, 0],
  ])("rejects an exit %s, where nobody could step onto it", (_label, x, y) => {
    expect(checkMap(mapInput({ exits: [exitFrom(x, y)] }))).toEqual({
      ok: false,
      error: { kind: "bad_exit", at: { x, y } },
    });
  });

  it("rejects two exits on one tile", () => {
    expect(checkMap(mapInput({ exits: [exitFrom(1, 0), exitFrom(2, 0), exitFrom(1, 0)] }))).toEqual(
      {
        ok: false,
        error: { kind: "duplicate_exit", at: { x: 1, y: 0 } },
      },
    );
  });

  it("rejects more exits than a map may have", () => {
    const { maxWidth, maxExits } = MAP_LIMITS;
    // One long row of path, so there is room for one exit too many.
    const tiles = new Array<TileKind>(maxWidth).fill("path");
    const exits = Array.from({ length: maxExits + 1 }, (_, x) => exitFrom(x, 0));
    expect(checkMap(mapInput({ width: maxWidth, height: 1, tiles, exits }))).toEqual({
      ok: false,
      error: { kind: "too_many_exits", got: maxExits + 1, max: maxExits },
    });
    expect(
      checkMap(mapInput({ width: maxWidth, height: 1, tiles, exits: exits.slice(1) })).ok,
    ).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["too long", "x".repeat(MAP_LIMITS.maxNameLength + 1)],
  ])("rejects a name that is %s", (_label, name) => {
    expect(checkMap(mapInput({ name }))).toEqual({ ok: false, error: { kind: "bad_name" } });
  });

  it.each([
    ["no width", 0, 2],
    ["a negative height", 3, -1],
    ["too wide", MAP_LIMITS.maxWidth + 1, 2],
    ["too tall", 3, MAP_LIMITS.maxHeight + 1],
    ["a width between tiles", 2.5, 2],
  ])("rejects a size with %s", (_label, width, height) => {
    expect(checkMap(mapInput({ width, height }))).toEqual({
      ok: false,
      error: { kind: "bad_size", width, height },
    });
  });

  it("rejects tiles that do not fill the grid exactly", () => {
    const short = mapInput().tiles.slice(0, 5);
    expect(checkMap(mapInput({ tiles: short }))).toEqual({
      ok: false,
      error: { kind: "bad_tile_count", got: 5, expected: 6 },
    });
  });

  it.each([
    ["on a tree", { x: 0, y: 1 }],
    ["in the water", { x: 1, y: 1 }],
    ["off the map", { x: 3, y: 0 }],
    ["at a negative position", { x: -1, y: 0 }],
  ])("rejects a spawn %s, where a new game would start stuck", (_label, spawn) => {
    expect(checkMap(mapInput({ spawn }))).toEqual({
      ok: false,
      error: { kind: "bad_spawn", spawn },
    });
  });

  it("accepts a spawn in the grass: it is somewhere a player can stand", () => {
    expect(checkMap(mapInput({ spawn: { x: 2, y: 0 } })).ok).toBe(true);
  });

  it.each([
    ["zero", 0],
    ["negative", -3],
    ["over the limit", MAP_LIMITS.maxWeight + 1],
    ["a fraction", 2.5],
  ])("rejects an encounter weight that is %s", (_label, weight) => {
    expect(checkMap(mapInput({ encounters: [{ speciesId: "moss", weight }] }))).toEqual({
      ok: false,
      error: { kind: "bad_weight", speciesId: "moss", weight },
    });
  });

  it("rejects the same species listed twice on one map", () => {
    const encounters = [
      { speciesId: "moss", weight: 5 },
      { speciesId: "drop", weight: 3 },
      { speciesId: "moss", weight: 1 },
    ];
    expect(checkMap(mapInput({ encounters }))).toEqual({
      ok: false,
      error: { kind: "duplicate_encounter", speciesId: "moss" },
    });
  });
});

describe("startSquares", () => {
  it("is the square a run starts in and the one above it: the body is taller than a square", () => {
    expect(startSquares({ x: 3, y: 5 })).toEqual([
      { x: 3, y: 5 },
      { x: 3, y: 4 },
    ]);
  });

  it("says so of the top row as well, where the upper one is above the stage", () => {
    expect(startSquares({ x: 0, y: 0 })).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: -1 },
    ]);
  });

  it("is every square the player's body is in on the first step, and no other", () => {
    const stage = stageDesign();
    const { player } = stepStage(
      startStage(stage),
      { left: false, right: false, jump: false },
      stage,
    );
    const squares = new Set<string>();
    // The body as `stepStage` has it: 0.3 to each side of the middle, 1.6 up from the soles.
    for (const x of [player.x - 0.3, player.x + 0.3]) {
      for (const y of [player.y - 1.6, player.y - 1e-4]) {
        squares.add(`${Math.floor(x)},${Math.floor(y)}`);
      }
    }
    expect([...squares].sort()).toEqual(
      startSquares(stage.start)
        .map(({ x, y }) => `${x},${y}`)
        .sort(),
    );
  });
});

describe("checkStage", () => {
  const refused = (overrides: Partial<StageDesign>, rows?: string[]) => {
    const result = checkStage(stageDesign(overrides, rows));
    return result.ok ? "accepted" : result.error;
  };

  it("accepts a stage within every limit, and hands it back", () => {
    const input = stageDesign();
    expect(checkStage(input)).toEqual({ ok: true, value: input });
  });

  it("accepts the largest stage allowed, and the longest name", () => {
    const { maxWidth, maxHeight, maxNameLength } = STAGE_LIMITS;
    const rows = new Array<string>(maxHeight).fill(".".repeat(maxWidth));
    const corners = { start: { x: 0, y: maxHeight - 1 }, goal: { x: maxWidth - 1, y: 0 } };
    expect(refused({ ...corners, enemies: [], name: "あ".repeat(maxNameLength) }, rows)).toBe(
      "accepted",
    );
  });

  it("accepts the smallest stage there can be: a start and a goal side by side", () => {
    const smallest = { start: { x: 0, y: 0 }, goal: { x: 1, y: 0 }, enemies: [] };
    expect(refused(smallest, [".."])).toBe("accepted");
    // One square has room for the start and for nothing else.
    expect(refused({ ...smallest, goal: { x: 0, y: 0 } }, ["."])).toEqual({
      kind: "bad_goal",
      goal: { x: 0, y: 0 },
    });
  });

  it("accepts a stage that is taller than it is wide, down to its bottom row", () => {
    const rows = ["..", "..", "..", ".."];
    expect(
      refused({ start: { x: 0, y: 3 }, goal: { x: 1, y: 3 }, enemies: [{ x: 1, y: 2 }] }, rows),
    ).toBe("accepted");
  });

  it("accepts a stage with no enemy, and one with as many as there may be", () => {
    expect(refused({ enemies: [] })).toBe("accepted");
    const ends = { start: { x: 0, y: 0 }, goal: { x: STAGE_LIMITS.maxWidth - 1, y: 0 } };
    const enemies = Array.from({ length: STAGE_LIMITS.maxEnemies }, (_, i) => ({ x: i + 1, y: 0 }));
    expect(refused({ ...ends, enemies }, LONGEST)).toBe("accepted");
  });

  it("rejects one enemy more than that", () => {
    const { maxEnemies, maxWidth } = STAGE_LIMITS;
    const ends = { start: { x: 0, y: 0 }, goal: { x: maxWidth - 1, y: 0 } };
    const enemies = Array.from({ length: maxEnemies + 1 }, (_, i) => ({ x: i + 1, y: 0 }));
    expect(refused({ ...ends, enemies }, LONGEST)).toEqual({
      kind: "too_many_enemies",
      got: maxEnemies + 1,
      max: maxEnemies,
    });
  });

  it("does not ask whether the stage can be finished: a start over a pit and a goal in the sky pass", () => {
    const rows = ["...", "...", "..."];
    expect(
      refused({ start: { x: 0, y: 1 }, goal: { x: 2, y: 0 }, enemies: [{ x: 1, y: 1 }] }, rows),
    ).toBe("accepted");
  });

  it.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["too long", "あ".repeat(STAGE_LIMITS.maxNameLength + 1)],
  ])("rejects a name that is %s", (_label, name) => {
    expect(refused({ name })).toEqual({ kind: "bad_name" });
  });

  it.each([
    ["no width", 0, 4],
    ["no height", 7, 0],
    ["a negative height", 7, -1],
    ["too wide", STAGE_LIMITS.maxWidth + 1, 4],
    ["too tall", 7, STAGE_LIMITS.maxHeight + 1],
    ["a width between squares", 6.5, 4],
    ["a height between squares", 7, 3.5],
  ])("rejects a size with %s", (_label, width, height) => {
    expect(refused({ width, height })).toEqual({ kind: "bad_size", width, height });
  });

  it("rejects squares that do not fill the stage exactly", () => {
    const short = stageDesign().tiles.slice(0, 27);
    expect(refused({ tiles: short })).toEqual({ kind: "bad_tile_count", got: 27, expected: 28 });
    const long = [...stageDesign().tiles, "empty" as const];
    expect(refused({ tiles: long })).toEqual({ kind: "bad_tile_count", got: 29, expected: 28 });
  });

  it.each([
    // The squares are one long row to whoever counts along them: one past the
    // end of a row is the beginning of the next, which here has nothing in it.
    ["past the right edge", { x: 7, y: 1 }],
    ["past the left edge", { x: -1, y: 2 }],
    ["under the stage", { x: 1, y: 4 }],
    ["above the stage", { x: 1, y: -1 }],
    ["between two squares across", { x: 1.5, y: 2 }],
    ["between two squares down", { x: 1, y: 1.5 }],
    ["in the ground", { x: 1, y: 3 }],
    ["in a block", { x: 0, y: 0 }],
    ["on a star", { x: 4, y: 0 }],
    ["on a spike", { x: 4, y: 2 }],
    ["in a door", { x: 6, y: 0 }],
    ["with the head in a block", { x: 0, y: 1 }],
    ["with the head in a star", { x: 4, y: 1 }],
  ])("rejects a start %s", (_label, start) => {
    // Nothing else is near any of these, so the start is what is wrong.
    expect(refused({ start, goal: { x: 6, y: 1 }, enemies: [] })).toEqual({
      kind: "bad_start",
      start,
    });
  });

  it("accepts a start in the top row: the head is above the stage, where there is nothing", () => {
    expect(refused({ start: { x: 2, y: 0 } })).toBe("accepted");
  });

  it("accepts a start over a spike: only the squares the body is in have to be empty", () => {
    expect(refused({ start: { x: 4, y: 1 } }, ["B......", ".......", "....^..", "#######"])).toBe(
      "accepted",
    );
  });

  it.each([
    ["past the right edge", { x: 7, y: 1 }],
    ["past the left edge", { x: -1, y: 2 }],
    ["above the stage", { x: 5, y: -1 }],
    ["between two squares", { x: 5.5, y: 2 }],
    ["in the ground", { x: 5, y: 3 }],
    ["in a block", { x: 0, y: 0 }],
    ["on a star", { x: 4, y: 0 }],
    ["on a spike", { x: 4, y: 2 }],
    ["in a door", { x: 6, y: 0 }],
    ["where the run starts", { x: 1, y: 2 }],
    ["where the player's head is when the run starts", { x: 1, y: 1 }],
  ])("rejects a goal %s", (_label, goal) => {
    expect(refused({ goal })).toEqual({ kind: "bad_goal", goal });
  });

  it("accepts a goal right beside the start, and right over the player's head", () => {
    expect(refused({ goal: { x: 2, y: 2 } })).toBe("accepted");
    expect(refused({ goal: { x: 1, y: 0 } })).toBe("accepted");
  });

  it.each([
    ["past the right edge", { x: 7, y: 1 }],
    ["past the left edge", { x: -1, y: 2 }],
    ["under the stage", { x: 3, y: 4 }],
    ["between two squares", { x: 3, y: 2.5 }],
    ["in the ground", { x: 3, y: 3 }],
    ["in a block", { x: 0, y: 0 }],
    ["on a star", { x: 4, y: 0 }],
    ["on a spike", { x: 4, y: 2 }],
    ["in a door", { x: 6, y: 0 }],
    ["where the run starts", { x: 1, y: 2 }],
    ["where the player's head is when the run starts", { x: 1, y: 1 }],
    ["on the goal", { x: 5, y: 2 }],
  ])("rejects an enemy %s", (_label, at) => {
    // After one that is where it may be: every enemy is looked at.
    expect(refused({ enemies: [{ x: 3, y: 2 }, at] })).toEqual({ kind: "bad_enemy", at });
  });

  it("rejects two enemies in one square", () => {
    const enemies: Position[] = [
      { x: 3, y: 2 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
    ];
    expect(refused({ enemies })).toEqual({ kind: "duplicate_enemy", at: { x: 3, y: 2 } });
  });

  it("accepts enemies side by side, in the air, and right beside the start and the goal", () => {
    const enemies: Position[] = [
      { x: 2, y: 2 },
      { x: 3, y: 2 },
      { x: 3, y: 0 },
      { x: 6, y: 2 },
    ];
    expect(refused({ enemies })).toBe("accepted");
  });

  it("says what is wrong with the first thing that is, in the order a stage is read", () => {
    const wrong: Partial<StageDesign> = {
      name: "",
      width: 0,
      tiles: [],
      start: { x: -1, y: 0 },
      goal: { x: -1, y: 0 },
      enemies: [{ x: -1, y: 0 }],
    };
    expect(refused(wrong)).toEqual({ kind: "bad_name" });
    expect(refused({ ...wrong, name: "テスト" })).toEqual({
      kind: "bad_size",
      width: 0,
      height: 4,
    });
    expect(refused({ ...wrong, name: "テスト", width: 7 })).toEqual({
      kind: "bad_tile_count",
      got: 0,
      expected: 28,
    });
    const filled = { ...wrong, name: "テスト", width: 7, tiles: stageDesign().tiles };
    expect(refused(filled)).toEqual({ kind: "bad_start", start: { x: -1, y: 0 } });
    expect(refused({ ...filled, start: { x: 1, y: 2 } })).toEqual({
      kind: "bad_goal",
      goal: { x: -1, y: 0 },
    });
    expect(refused({ ...filled, start: { x: 1, y: 2 }, goal: { x: 5, y: 2 } })).toEqual({
      kind: "bad_enemy",
      at: { x: -1, y: 0 },
    });
  });
});

describe("checkStage, of a stage with a friend", () => {
  const say = (text: string): TalkLine => ({ kind: "say", who: "friend", text });
  const ask = (text: string, ...answers: TalkAnswer[]): TalkLine => ({
    kind: "ask",
    who: "me",
    text,
    answers,
  });
  const answer = (text: string, ...after: TalkLine[]): TalkAnswer => ({ text, after });
  const give = (flag: TalkFlag): TalkLine => ({ kind: "give", flag });
  const choose = (yes: TalkLine[], no: TalkLine[]): TalkLine => ({
    kind: "if",
    flag: "key",
    yes,
    no,
  });
  const says = (count: number, text = "あ"): TalkLine[] =>
    Array.from({ length: count }, () => say(text));

  /** An empty square of the fixture with nothing else in it: right of the goal. */
  const FREE = { x: 6, y: 2 };

  const refused = (at: Position, script: readonly TalkLine[] = [say("やあ")]) => {
    const result = checkStage(stageDesign({ friend: { at, script } }));
    return result.ok ? "accepted" : result.error;
  };
  const refusedScript = (...script: TalkLine[]) => refused(FREE, script);

  /** A line under the first answer of a question, which is under the first answer of another: `questions` deep. */
  const within = (questions: number, line: TalkLine): TalkLine =>
    questions === 0 ? line : ask("？", answer("あ", within(questions - 1, line)), answer("い"));
  const question = ask("？", answer("あ"), answer("い"));

  it("accepts a friend in an empty square, with something to say, and hands the stage back", () => {
    const input = stageDesign({ friend: { at: FREE, script: [say("やあ")] } });
    const result = checkStage(input);
    expect(result).toEqual({ ok: true, value: input });
    expect(result.ok && result.value).toBe(input);
  });

  it.each([
    ["past the right edge", { x: 7, y: 1 }],
    ["past the left edge", { x: -1, y: 2 }],
    ["under the stage", { x: 2, y: 4 }],
    ["above the stage", { x: 2, y: -1 }],
    ["between two squares", { x: 2.5, y: 2 }],
    ["in the ground", { x: 2, y: 3 }],
    ["in a block", { x: 0, y: 0 }],
    ["on a star", { x: 4, y: 0 }],
    ["on a spike", { x: 4, y: 2 }],
    ["in a door", { x: 6, y: 0 }],
    ["where the run starts", { x: 1, y: 2 }],
    ["where the player's head is when the run starts", { x: 1, y: 1 }],
    ["on the goal", { x: 5, y: 2 }],
    ["where an enemy starts", { x: 3, y: 2 }],
  ])("rejects a friend %s", (_label, at) => {
    expect(refused(at)).toEqual({ kind: "bad_friend", at });
  });

  it("accepts a friend right beside the start, an enemy and the goal, and in the air", () => {
    expect(refused({ x: 2, y: 2 })).toBe("accepted");
    expect(refused({ x: 4, y: 1 })).toBe("accepted");
    expect(refused({ x: 6, y: 2 })).toBe("accepted");
    expect(refused({ x: 3, y: 0 })).toBe("accepted");
  });

  it("looks at every enemy for the square the friend is in, not at the first alone", () => {
    const stage = stageDesign({
      enemies: [
        { x: 3, y: 2 },
        { x: 2, y: 2 },
      ],
      friend: { at: { x: 2, y: 2 }, script: [] },
    });
    const result = checkStage(stage);
    expect(result.ok ? "accepted" : result.error).toEqual({
      kind: "bad_friend",
      at: { x: 2, y: 2 },
    });
  });

  it("accepts a friend with nothing to say", () => {
    expect(refusedScript()).toBe("accepted");
  });

  it("accepts the largest script there can be: sixty lines counting the answers, each as long as it may be, three questions deep", () => {
    const { maxTextLength, maxAnswerLength, maxLines } = TALK_LIMITS;
    const full = "あ".repeat(maxTextLength);
    const whole = "い".repeat(maxAnswerLength);
    const three = (depth: number): TalkLine =>
      ask(
        full,
        answer(whole, ...(depth < 3 ? [three(depth + 1)] : [])),
        answer(whole),
        answer(whole),
      );
    // Three questions and their nine answers are twelve lines.
    expect(refusedScript(three(1), ...says(maxLines - 12, full))).toBe("accepted");
    expect(refusedScript(three(1), ...says(maxLines - 11, full))).toEqual({
      kind: "too_many_talk_lines",
      max: maxLines,
    });
  });

  it("rejects one line more than there may be, and looks at every line up to it", () => {
    const { maxLines } = TALK_LIMITS;
    expect(refusedScript(...says(maxLines))).toBe("accepted");
    expect(refusedScript(...says(maxLines + 1))).toEqual({
      kind: "too_many_talk_lines",
      max: maxLines,
    });
    // The last line there may be is looked at as the first is.
    expect(refusedScript(...says(maxLines - 1), say(""))).toEqual({
      kind: "bad_talk_text",
      line: maxLines,
    });
  });

  it("counts each answer as a line of its own", () => {
    const { maxLines } = TALK_LIMITS;
    const three = ask("？", answer("あ"), answer("い"), answer("う"));
    expect(refusedScript(...says(maxLines - 4), three)).toBe("accepted");
    expect(refusedScript(...says(maxLines - 3), three)).toEqual({
      kind: "too_many_talk_lines",
      max: maxLines,
    });
    // And the lines under an answer with the rest.
    const under = ask("？", answer("あ", ...says(maxLines - 3)), answer("い"));
    expect(refusedScript(under)).toBe("accepted");
    expect(refusedScript(under, say("もう 1 行"))).toEqual({
      kind: "too_many_talk_lines",
      max: maxLines,
    });
  });

  it.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["too long", "あ".repeat(TALK_LIMITS.maxTextLength + 1)],
  ])("rejects a line that is %s, and says which line", (_label, text) => {
    expect(refusedScript(say("やあ"), say(text))).toEqual({ kind: "bad_talk_text", line: 2 });
    expect(refusedScript(ask(text, answer("あ"), answer("い")))).toEqual({
      kind: "bad_talk_text",
      line: 1,
    });
  });

  it.each([
    ["empty", ""],
    ["only spaces", "   "],
    ["too long", "あ".repeat(TALK_LIMITS.maxAnswerLength + 1)],
  ])("rejects an answer that is %s, whichever of the answers it is", (_label, text) => {
    expect(refusedScript(ask("？", answer(text), answer("い")))).toEqual({
      kind: "bad_talk_text",
      line: 2,
    });
    expect(refusedScript(ask("？", answer("あ"), answer("い"), answer(text)))).toEqual({
      kind: "bad_talk_text",
      line: 4,
    });
  });

  it("looks at the lines under every answer, as deep as they go", () => {
    // 1 a line, 2 the question, 3 its first answer, 4 the line under that, 5 the second answer, 6 the line under it.
    expect(
      refusedScript(say("やあ"), ask("？", answer("あ", say("a")), answer("い", say("")))),
    ).toEqual({ kind: "bad_talk_text", line: 6 });
    // Three questions, each with its first answer, are six lines before it.
    expect(refusedScript(within(3, say(" ")))).toEqual({ kind: "bad_talk_text", line: 7 });
  });

  it("accepts a line as long as a line may be, counted as a name's length is, and whatever it is made of", () => {
    expect(refusedScript(say("あ".repeat(TALK_LIMITS.maxTextLength)))).toBe("accepted");
    expect(refusedScript(say("a".repeat(TALK_LIMITS.maxTextLength)))).toBe("accepted");
    // What a line is made of is not looked at: it is shown as the characters it is.
    expect(refusedScript(say('<img src="x" onerror="alert(1)">'), say("url(javascript:1)"))).toBe(
      "accepted",
    );
  });

  it("holds an answer to half of what a line may be: there may be three under a question", () => {
    expect(TALK_LIMITS.maxAnswerLength * 2).toBe(TALK_LIMITS.maxTextLength);
    const whole = "あ".repeat(TALK_LIMITS.maxAnswerLength);
    expect(refusedScript(ask("？", answer(whole), answer(whole), answer(whole)))).toBe("accepted");
    // The question over them may be as long as any line, and so may the lines under them.
    const full = "あ".repeat(TALK_LIMITS.maxTextLength);
    expect(refusedScript(ask(full, answer(whole, say(full)), answer("い")))).toBe("accepted");
  });

  it.each([
    ["none", 0],
    ["one", 1],
    ["four", 4],
  ])("rejects a question with %s answers", (_label, count) => {
    const answers = Array.from({ length: count }, (_, i) => answer(`こたえ ${i}`));
    expect(refusedScript(say("やあ"), ask("？", ...answers))).toEqual({
      kind: "bad_talk_answers",
      line: 2,
      got: count,
    });
  });

  it("accepts a question with two answers and with three", () => {
    expect(refusedScript(ask("？", answer("あ"), answer("い")))).toBe("accepted");
    expect(refusedScript(ask("？", answer("あ"), answer("い"), answer("う")))).toBe("accepted");
  });

  it("accepts a question inside the answers of two others, and rejects one inside three", () => {
    expect(refusedScript(within(2, question))).toBe("accepted");
    expect(refusedScript(within(3, question))).toEqual({
      kind: "talk_too_deep",
      max: TALK_LIMITS.maxDepth,
    });
    // A line that is only said may be where a question may not.
    expect(refusedScript(within(3, say("ここ")))).toBe("accepted");
  });

  it("counts a choice as deep as a question: accepted inside two of either, and rejected inside three", () => {
    const tooDeep = { kind: "talk_too_deep", max: TALK_LIMITS.maxDepth };
    for (const inner of [choose([], []), question]) {
      // On the one side of a choice and on the other, and in an answer.
      expect(refusedScript(choose([choose([inner], [])], []))).toBe("accepted");
      expect(refusedScript(choose([], [choose([], [inner])]))).toBe("accepted");
      expect(refusedScript(choose([], [ask("？", answer("あ"), answer("い", inner))]))).toBe(
        "accepted",
      );
      expect(refusedScript(choose([choose([], [choose([inner], [])])], []))).toEqual(tooDeep);
      expect(refusedScript(choose([], [choose([choose([], [inner])], [])]))).toEqual(tooDeep);
      expect(refusedScript(within(2, choose([inner], [])))).toEqual(tooDeep);
      expect(refusedScript(within(3, inner))).toEqual(tooDeep);
    }
    // Something may be given as deep as a line may be said.
    expect(refusedScript(within(3, give("key")))).toBe("accepted");
  });

  it("goes no deeper than that, however deep the script that was handed in goes", () => {
    // Deep enough to run out of stack, if every level of it were gone into.
    let asked: TalkLine = say("そこ");
    let chosen: TalkLine = say("そこ");
    for (let i = 0; i < 50_000; i++) {
      asked = ask("？", answer("あ", asked), answer("い"));
      chosen = choose([], [chosen]);
    }
    const tooDeep = { kind: "talk_too_deep", max: TALK_LIMITS.maxDepth };
    expect(refusedScript(asked)).toEqual(tooDeep);
    expect(refusedScript(chosen)).toEqual(tooDeep);
  });

  it("counts a choice, and whatever is given, as a line each, and the lines on both sides of the choice", () => {
    const { maxLines } = TALK_LIMITS;
    const tooMany = { kind: "too_many_talk_lines", max: maxLines };
    // Something given, a choice, a line on one side of it and something given on the other: four lines.
    const four = [give("key"), choose([say("あ")], [give("flag-1")])];
    expect(refusedScript(...four, ...says(maxLines - 4))).toBe("accepted");
    expect(refusedScript(...four, ...says(maxLines - 3))).toEqual(tooMany);

    expect(refusedScript(choose(says(maxLines - 1), []))).toBe("accepted");
    expect(refusedScript(choose(says(maxLines), []))).toEqual(tooMany);
    expect(refusedScript(choose([], says(maxLines)))).toEqual(tooMany);
    // The one too many may be one that says nothing.
    expect(refusedScript(...says(maxLines), give("flag-2"))).toEqual(tooMany);
    expect(refusedScript(...says(maxLines), choose([], []))).toEqual(tooMany);
  });

  it("looks at the lines on both sides of a choice, and says where they are among all the lines", () => {
    // 1 something given, 2 the choice, 3 its one side, 4 and 5 its other, 6 the line under it.
    const script = (yes: string, no: string, under: string) => [
      give("key"),
      choose([say(yes)], [say("い"), say(no)]),
      say(under),
    ];
    expect(refusedScript(...script("あ", "う", "え"))).toBe("accepted");
    expect(refusedScript(...script("", "", ""))).toEqual({ kind: "bad_talk_text", line: 3 });
    expect(refusedScript(...script("あ", "", ""))).toEqual({ kind: "bad_talk_text", line: 5 });
    expect(refusedScript(...script("あ", "う", ""))).toEqual({ kind: "bad_talk_text", line: 6 });
  });

  it("says what is wrong with the first thing that is, in the order a script is read", () => {
    // What a question says comes before how many answers it has, and that before what they say.
    expect(refusedScript(ask("", answer("")))).toEqual({ kind: "bad_talk_text", line: 1 });
    expect(refusedScript(ask("？", answer("")))).toEqual({
      kind: "bad_talk_answers",
      line: 1,
      got: 1,
    });
    // How deep a question is comes before how many answers it has.
    expect(refusedScript(within(3, ask("？")))).toEqual({
      kind: "talk_too_deep",
      max: TALK_LIMITS.maxDepth,
    });
    // A line before the one too many is what is wrong, when it is.
    expect(refusedScript(say(""), ...says(TALK_LIMITS.maxLines))).toEqual({
      kind: "bad_talk_text",
      line: 1,
    });
  });

  it("looks at the friend after the rest of the stage, and at where they stand before what they say", () => {
    const friend = { at: { x: 0, y: 0 }, script: [say("")] };
    expect(checkStage(stageDesign({ enemies: [{ x: -1, y: 0 }], friend }))).toEqual({
      ok: false,
      error: { kind: "bad_enemy", at: { x: -1, y: 0 } },
    });
    expect(checkStage(stageDesign({ friend }))).toEqual({
      ok: false,
      error: { kind: "bad_friend", at: { x: 0, y: 0 } },
    });
    expect(checkStage(stageDesign({ friend: { ...friend, at: FREE } }))).toEqual({
      ok: false,
      error: { kind: "bad_talk_text", line: 1 },
    });
  });
});
