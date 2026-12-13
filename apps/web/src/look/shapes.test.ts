import { describe, expect, it } from "vitest";

import type { Rect, RenderableSkin } from "@mba/sprite";

import type { Line, Point } from "./model.js";
import { likenesses, outlineMarkup, shapesOf } from "./shapes.js";

/**
 * A one-part skin from rows of text: `#` is painted, anything else is not.
 * Each run of `#` in a row becomes one rectangle, in the palette's `colour`-th
 * colour.
 */
function skinOf(rows: readonly string[], colour = 1): RenderableSkin {
  const rects: Rect[] = [];
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/#+/g)) rects.push([run.index, y, run[0].length, 1, colour]);
  });
  return {
    formatVersion: 1,
    palette: [
      { id: "a", hex: "#336699" },
      { id: "b", hex: "#cc3344" },
    ],
    parts: [{ slot: "body", frames: [{ durationMs: 120, rects }] }],
  };
}

const BALL_ROWS = [
  "................",
  "................",
  ".....######.....",
  "...##########...",
  "..############..",
  "..############..",
  ".##############.",
  ".##############.",
  ".##############.",
  ".##############.",
  "..############..",
  "..############..",
  "...##########...",
  ".....######.....",
  "................",
  "................",
];

const BALL = skinOf(BALL_ROWS);

const POLE = skinOf([
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
  ".......##.......",
]);

const TABLE = skinOf([
  "................",
  "................",
  "................",
  "################",
  "################",
  "..##........##..",
  "..##........##..",
  "..##........##..",
  "..##........##..",
  "..##........##..",
  "..##........##..",
  "..##........##..",
  "..##........##..",
  "..##........##..",
  "................",
  "................",
]);

const SKINS = new Map([
  ["ball", BALL],
  ["pole", POLE],
  ["table", TABLE],
]);

/** A ring drawn in one line, on a pad 100 across. */
function ring(cx: number, cy: number, r: number): Line {
  return Array.from({ length: 25 }, (_, i): Point => {
    const angle = (i / 24) * Math.PI * 2;
    return [Math.round(cx + Math.cos(angle) * r), Math.round(cy + Math.sin(angle) * r)];
  });
}

const A_RING: Line[] = [ring(50, 50, 36)];
const A_STROKE_DOWN: Line[] = [
  [
    [50, 5],
    [51, 50],
    [50, 95],
  ],
];
const A_TABLE: Line[] = [
  [
    [5, 25],
    [95, 25],
  ],
  [
    [20, 25],
    [20, 85],
  ],
  [
    [80, 25],
    [80, 85],
  ],
];

const idsOf = (found: { id: string }[]) => found.map((each) => each.id);

describe("outlineMarkup", () => {
  it("writes one rect for each rectangle, with no colour in it", () => {
    const skin = skinOf(["##..#", ".###."]);
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 16 16">' +
        '<rect x="0" y="0" width="2" height="1"/>' +
        '<rect x="4" y="0" width="1" height="1"/>' +
        '<rect x="1" y="1" width="3" height="1"/>' +
        "</svg>",
    );
  });

  it("is the same for a skin painted in other colours", () => {
    expect(outlineMarkup(skinOf(["##..#"], 2))).toBe(outlineMarkup(skinOf(["##..#"], 1)));
  });

  it("puts every part into the one outline", () => {
    const skin: RenderableSkin = {
      ...BALL,
      parts: [
        { slot: "body", frames: [{ durationMs: 120, rects: [[0, 0, 1, 1, 1]] }] },
        { slot: "hair", frames: [{ durationMs: 120, rects: [[5, 6, 7, 8, 2]] }] },
      ],
    };
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 16 16">' +
        '<rect x="0" y="0" width="1" height="1"/>' +
        '<rect x="5" y="6" width="7" height="8"/>' +
        "</svg>",
    );
  });

  it("knows a skin by the first frame of each part", () => {
    const skin: RenderableSkin = {
      ...BALL,
      parts: [
        {
          slot: "body",
          frames: [
            { durationMs: 120, rects: [[1, 2, 3, 4, 1]] },
            { durationMs: 120, rects: [[9, 9, 9, 9, 1]] },
          ],
        },
      ],
    };
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 16 16"><rect x="1" y="2" width="3" height="4"/></svg>',
    );
  });

  it("writes an empty outline for a skin with nothing painted", () => {
    expect(outlineMarkup(skinOf([]))).toBe('<svg viewBox="0 0 16 16"></svg>');
  });

  it("cannot be made to write markup: what is not a number comes out as a numeral", () => {
    // A response is typed, not checked. This is one that lies about its type.
    const hostile = [
      '1"/><script>alert(1)</script><rect x="1',
      '"><image href="x"/>',
      "2",
      { toString: () => "<b>" },
      1,
    ] as unknown as Rect;
    const skin: RenderableSkin = {
      ...BALL,
      parts: [{ slot: "body", frames: [{ durationMs: 120, rects: [hostile] }] }],
    };
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 16 16"><rect x="NaN" y="NaN" width="2" height="NaN"/></svg>',
    );
  });
});

describe("likenesses", () => {
  const shapes = shapesOf(SKINS);

  it("puts the round skin first for a ring", () => {
    expect(idsOf(likenesses(shapes, A_RING))[0]).toBe("ball");
  });

  it("puts the thin skin first for one stroke down", () => {
    expect(idsOf(likenesses(shapes, A_STROKE_DOWN))[0]).toBe("pole");
  });

  it("puts the skin with a top and two legs first for three strokes that make one", () => {
    expect(idsOf(likenesses(shapes, A_TABLE))[0]).toBe("table");
  });

  it("gives every skin a place, the most alike first", () => {
    const found = likenesses(shapes, A_RING);
    expect(idsOf(found).sort()).toEqual(["ball", "pole", "table"]);
    const scores = found.map((each) => each.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    for (const score of scores) {
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    }
  });

  it("gives every skin a place when there are more than the library's sixty", () => {
    const many = new Map(Array.from({ length: 70 }, (_, i) => [`ball-${i}`, BALL] as const));
    expect(likenesses(shapesOf(many), A_RING)).toHaveLength(70);
  });

  it("says nothing when nothing is drawn", () => {
    expect(likenesses(shapes, [])).toEqual([]);
  });

  it("takes a single dot without complaint", () => {
    expect(likenesses(shapes, [[[50, 50]]])).toHaveLength(3);
  });

  it("does not look at colour", () => {
    const repainted = shapesOf(new Map([["ball", skinOf(BALL_ROWS, 2)]]));
    const [first] = likenesses(shapesOf(new Map([["ball", BALL]])), A_RING);
    const [second] = likenesses(repainted, A_RING);
    expect(second?.score).toBe(first?.score);
  });

  it("does not look at where on the pad, or how large, the drawing is", () => {
    const small = likenesses(shapes, [ring(20, 20, 9)]);
    expect(idsOf(small)[0]).toBe("ball");
  });

  it("has no likeness for a skin with nothing painted: there is no shape to compare", () => {
    const withBlank = shapesOf(new Map([...SKINS, ["blank", skinOf([])]]));
    expect(idsOf(likenesses(withBlank, A_RING)).sort()).toEqual(["ball", "pole", "table"]);
  });

  it("has nothing to say about an empty set of skins", () => {
    expect(likenesses(shapesOf(new Map()), A_RING)).toEqual([]);
  });
});
