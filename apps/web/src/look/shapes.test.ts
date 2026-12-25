import { describe, expect, it } from "vitest";

import { brushOutline, pathD } from "@mba/sprite";
import type {
  DotRect,
  Rect,
  RenderableDotSkin,
  RenderableLineSkin,
  RenderableSkin,
  RenderableStroke,
} from "@mba/sprite";

import type { Line, Point } from "./model.js";
import { likenesses, outlineMarkup, shapesOf } from "./shapes.js";

/**
 * A one-part skin from rows of text: `#` is painted, anything else is not.
 * Each run of `#` in a row becomes one rectangle, in the palette's `colour`-th
 * colour.
 */
function skinOf(rows: readonly string[], colour = 1): RenderableDotSkin {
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

/** A skin drawn in lines, with these strokes on its body and nothing anywhere else. */
function linesOf(strokes: RenderableStroke[]): RenderableLineSkin {
  return {
    formatVersion: 2,
    rig: "creature",
    palette: [
      { id: "a", hex: "#336699" },
      { id: "b", hex: "#cc3344" },
    ],
    parts: [
      { slot: "body", strokes },
      { slot: "face", strokes: [] },
      { slot: "top", strokes: [] },
    ],
  };
}

/** The points of a circle, as a stroke holds them. */
function circle(cx: number, cy: number, r: number): number[] {
  return Array.from({ length: 16 }, (_, i) => {
    const angle = (i / 16) * Math.PI * 2;
    return [Math.round(cx + Math.cos(angle) * r), Math.round(cy + Math.sin(angle) * r)];
  }).flat();
}

/**
 * The rectangles of a ring painted in dots, two dots thick, as large as the
 * ring drawn with the pen: every dot of a 32 by 32 grid whose middle is
 * between 11 and 13 dots from the middle of the canvas.
 */
function ringOfDots(): DotRect[] {
  const rects: DotRect[] = [];
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const away = Math.hypot(x + 0.5 - 16, y + 0.5 - 16);
      if (away >= 11 && away < 13) rects.push([x * 32, y * 32, 32, 32]);
    }
  }
  return rects;
}

/** A ring drawn with the pen, a disc filled in, and one line straight down. */
const HOOP = linesOf([{ kind: "line", colour: 1, width: 32, points: circle(512, 512, 380) }]);
const DISC = linesOf([{ kind: "fill", colour: 1, points: circle(512, 512, 380) }]);
const MAST = linesOf([{ kind: "line", colour: 1, width: 32, points: [512, 60, 512, 960] }]);
/** And a ring painted in dots. */
const BEADS = linesOf([{ kind: "dots", colour: 1, rects: ringOfDots() }]);
/** And one drawn with a brush as wide as the pen: the ring round it, as it is stored to be drawn. */
const BAND = linesOf([
  {
    kind: "brush",
    colour: 1,
    outline: brushOutline(circle(512, 512, 380), new Array<number>(16).fill(32)),
  },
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
    const skin: RenderableDotSkin = {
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
    const skin: RenderableDotSkin = {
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
    expect(outlineMarkup(linesOf([]))).toBe('<svg viewBox="0 0 1024 1024"></svg>');
  });

  it("writes one path for each stroke of a skin drawn in lines, on the rig's canvas", () => {
    const triangle = [100, 100, 900, 100, 500, 800];
    const dash: RenderableStroke = { kind: "line", colour: 1, width: 16, points: [10, 20, 30, 40] };
    const dot: RenderableStroke = { kind: "line", colour: 1, width: 64, points: [5, 6] };
    const skin: RenderableLineSkin = {
      ...linesOf([]),
      parts: [
        { slot: "body", strokes: [{ kind: "fill", colour: 2, points: triangle }] },
        { slot: "face", strokes: [dash] },
        { slot: "top", strokes: [dot] },
      ],
    };
    // A fill is filled, with no outline. A line is stroked at its width, and not filled.
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 1024 1024">' +
        `<path d="${pathD(triangle, true)}"/>` +
        '<path d="M10 20L30 40" fill="none" stroke="#000" stroke-width="16"/>' +
        '<path d="M5 6l0.01 0" fill="none" stroke="#000" stroke-width="64"/>' +
        "</svg>",
    );
  });

  it("writes one rect for each rectangle of dots painted on a rig, among the paths", () => {
    const skin = linesOf([
      { kind: "line", colour: 1, width: 16, points: [10, 20, 30, 40] },
      {
        kind: "dots",
        colour: 2,
        rects: [
          [64, 96, 128, 32],
          [0, 0, 32, 32],
        ],
      },
    ]);
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 1024 1024">' +
        '<path d="M10 20L30 40" fill="none" stroke="#000" stroke-width="16"/>' +
        '<rect x="64" y="96" width="128" height="32"/>' +
        '<rect x="0" y="0" width="32" height="32"/>' +
        "</svg>",
    );
  });

  it("writes a brush as one path round its outline, with straight edges, filled as a fill is", () => {
    const skin = linesOf([
      { kind: "line", colour: 1, width: 16, points: [10, 20, 30, 40] },
      { kind: "brush", colour: 2, outline: [300, 500, 500, 440, 700, 500, 500, 560] },
    ]);
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 1024 1024">' +
        '<path d="M10 20L30 40" fill="none" stroke="#000" stroke-width="16"/>' +
        '<path d="M300 500L500 440L700 500L500 560Z"/>' +
        "</svg>",
    );
  });

  it("is the same for a skin drawn in lines of other colours", () => {
    const inOne = linesOf([{ kind: "line", colour: 1, width: 16, points: [1, 2, 3, 4] }]);
    const inTwo = linesOf([{ kind: "line", colour: 2, width: 16, points: [1, 2, 3, 4] }]);
    expect(outlineMarkup(inTwo)).toBe(outlineMarkup(inOne));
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
    const skin: RenderableDotSkin = {
      ...BALL,
      parts: [{ slot: "body", frames: [{ durationMs: 120, rects: [hostile] }] }],
    };
    expect(outlineMarkup(skin)).toBe(
      '<svg viewBox="0 0 16 16"><rect x="NaN" y="NaN" width="2" height="NaN"/></svg>',
    );
  });
});

describe("outlineMarkup, handed strokes that lie about their type", () => {
  it("still writes numerals and nothing else", () => {
    const hostile = [
      { kind: "line", colour: 1, width: '16"/><script>alert(1)</script>', points: [1, 2, 3, 4] },
      { kind: "line", colour: 1, width: 16, points: ['1"/><image href="x"/>', "2", {}, null] },
      { kind: "fill", colour: 1, points: ['"><b>', 1, 2, 3, 4, 5] },
    ] as unknown as RenderableStroke[];
    const markup = outlineMarkup(linesOf(hostile));

    expect(markup).not.toContain("script");
    expect(markup).not.toContain("image");
    // Three paths, and in each attribute only what a number can be written with.
    const stroked = ' fill="none" stroke="#000" stroke-width="[A-Za-z0-9.+-]+"';
    const path = `<path d="[A-Za-z0-9 .+-]*"(${stroked})?/>`;
    expect(markup).toMatch(new RegExp(`^<svg viewBox="0 0 1024 1024">(${path}){3}</svg>$`));
  });

  it("writes the outline of a brush as numerals too", () => {
    const hostile = [
      { kind: "brush", colour: 1, outline: ['1"/><script>alert(1)</script>', "2", {}, null, 5, 6] },
    ] as unknown as RenderableStroke[];
    expect(outlineMarkup(linesOf(hostile))).toBe(
      '<svg viewBox="0 0 1024 1024"><path d="MNaN 2LNaN 0L5 6Z"/></svg>',
    );
  });

  it("writes the rectangles of dots as numerals too", () => {
    const hostile = [
      { kind: "dots", colour: 1, rects: [['1"/><script>alert(1)</script>', "2", {}, null]] },
    ] as unknown as RenderableStroke[];
    expect(outlineMarkup(linesOf(hostile))).toBe(
      '<svg viewBox="0 0 1024 1024"><rect x="NaN" y="2" width="NaN" height="0"/></svg>',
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

  it("compares a skin drawn in lines by its outline, as it does a dot skin", () => {
    const drawn = shapesOf(
      new Map<string, RenderableSkin>([
        ["hoop", HOOP],
        ["mast", MAST],
        ["table", TABLE],
      ]),
    );
    expect(idsOf(likenesses(drawn, A_RING))[0]).toBe("hoop");
    expect(idsOf(likenesses(drawn, A_STROKE_DOWN))[0]).toBe("mast");
    expect(idsOf(likenesses(drawn, A_TABLE))[0]).toBe("table");
  });

  it("compares dots painted on a rig by their outline too", () => {
    const drawn = shapesOf(
      new Map<string, RenderableSkin>([
        ["beads", BEADS],
        ["mast", MAST],
        ["table", TABLE],
      ]),
    );
    expect(idsOf(likenesses(drawn, A_RING))[0]).toBe("beads");
    expect(idsOf(likenesses(drawn, A_STROKE_DOWN))[0]).toBe("mast");
  });

  it("compares a brush by its outline too", () => {
    const drawn = shapesOf(
      new Map<string, RenderableSkin>([
        ["band", BAND],
        ["mast", MAST],
        ["table", TABLE],
      ]),
    );
    expect(idsOf(likenesses(drawn, A_RING))[0]).toBe("band");
    expect(idsOf(likenesses(drawn, A_STROKE_DOWN))[0]).toBe("mast");
  });

  it("takes a filled shape for its outline: a disc is as round as a ring", () => {
    const drawn = shapesOf(
      new Map<string, RenderableSkin>([
        ["disc", DISC],
        ["pole", POLE],
        ["table", TABLE],
      ]),
    );
    expect(idsOf(likenesses(drawn, A_RING))[0]).toBe("disc");
  });

  it("has nothing to say about an empty set of skins", () => {
    expect(likenesses(shapesOf(new Map()), A_RING)).toEqual([]);
  });
});
