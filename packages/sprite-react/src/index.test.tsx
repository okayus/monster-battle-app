import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  CELLS_PER_FRAME,
  PART_SLOTS,
  RIGS,
  SKIN_SPEC,
  packFrame,
  parseSkin,
  pathD,
  poseAt,
  toRenderable,
  transformOf,
} from "@mba/sprite";
import type {
  DotSkin,
  PartSlot,
  Pose,
  RenderableLineSkin,
  RenderableSkin,
  RenderableStroke,
} from "@mba/sprite";

import { Sprite } from "./index.js";

// ---------------------------------------------------------------------------
// A hand-drawn sample skin
//
// Written as ASCII so the art is reviewable in the diff. Each row is one
// canvas row; each character is a palette index via LEGEND, and `.` is
// transparent. This is the shape the editor will produce numerically.
// ---------------------------------------------------------------------------

const LEGEND: Record<string, number> = { ".": 0, s: 1, h: 2, t: 3, p: 4, o: 5 };

const PALETTE = [
  { id: "skin", hex: "#e8b98a" },
  { id: "hair", hex: "#5a3921" },
  { id: "shirt", hex: "#3f7bd6" },
  { id: "pants", hex: "#2f3a56" },
  { id: "shoes", hex: "#7a4a2a" },
];

const ART: Record<PartSlot, string[]> = {
  body: [
    "................",
    "................",
    ".....ssssss.....",
    ".....ssssss.....",
    ".....ssssss.....",
    "......ssss......",
    "....s......s....",
    "....s......s....",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
  ],
  shirt: [
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    ".....tttttt.....",
    ".....tttttt.....",
    ".....tttttt.....",
    ".....tttttt.....",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
  ],
  pants: [
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    ".....pppppp.....",
    ".....pp..pp.....",
    ".....pp..pp.....",
    ".....pp..pp.....",
    "................",
    "................",
  ],
  shoes: [
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "....ooo..ooo....",
    "................",
  ],
  hair: [
    "................",
    "......hhhh......",
    ".....hhhhhh.....",
    ".....h....h.....",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
    "................",
  ],
};

function gridFromArt(rows: string[]): number[] {
  const grid = new Array<number>(CELLS_PER_FRAME).fill(0);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      grid[y * SKIN_SPEC.canvasSize + x] = LEGEND[row[x] ?? "."] ?? 0;
    }
  });
  return grid;
}

/** The sample as it would arrive from the editor — plain JSON, no types. */
function sampleInput(): unknown {
  return {
    formatVersion: 1,
    name: "sample",
    palette: PALETTE.map((entry) => ({ ...entry })),
    parts: PART_SLOTS.map((slot) => ({
      slot,
      frames: [packFrame(gridFromArt(ART[slot]), 120)],
    })),
  };
}

function sampleSkin(): DotSkin {
  const result = parseSkin(sampleInput());
  if (!result.ok) throw new Error(`sample skin is invalid: ${JSON.stringify(result.error)}`);
  if (result.value.formatVersion !== 1) throw new Error("a dot skin went in");
  return result.value;
}

function markupOf(skin: RenderableSkin, frame?: number): string {
  return renderToStaticMarkup(<Sprite skin={skin} frame={frame} />);
}

/**
 * Two parts that animate on different clocks. The body flips every 100 ms
 * between a rect at x=0 and one at x=1; the hair holds each of its two frames
 * for 300 ms, at x=10 and x=11.
 */
const TWO_CLOCKS: RenderableSkin = {
  formatVersion: 1,
  palette: [{ id: "skin", hex: "#e8b98a" }],
  parts: [
    {
      slot: "body",
      frames: [
        { durationMs: 100, rects: [[0, 0, 1, 1, 1]] },
        { durationMs: 100, rects: [[1, 0, 1, 1, 1]] },
      ],
    },
    {
      slot: "hair",
      frames: [
        { durationMs: 300, rects: [[10, 0, 1, 1, 1]] },
        { durationMs: 300, rects: [[11, 0, 1, 1, 1]] },
      ],
    },
  ],
};

/** The x of each rect drawn, in part order. */
function xsAt(elapsedMs: number): string[] {
  const markup = renderToStaticMarkup(<Sprite skin={TWO_CLOCKS} elapsedMs={elapsedMs} />);
  return [...markup.matchAll(/<rect x="(\d+)"/g)].map((m) => m[1] ?? "");
}

// ---------------------------------------------------------------------------

describe("Sprite", () => {
  it("draws the hand-drawn sample skin", () => {
    const markup = markupOf(toRenderable(sampleSkin()));

    expect(markup).toContain("<svg");
    expect(markup).toContain('viewBox="0 0 16 16"');
    expect(markup).toContain('shape-rendering="crispEdges"');
    expect(markup.match(/<rect /g)?.length ?? 0).toBeGreaterThan(0);
  });

  it("keeps the parts in back-to-front draw order", () => {
    const markup = markupOf(toRenderable(sampleSkin()));
    const drawn = [...markup.matchAll(/data-part="([a-z]+)"/g)].map((m) => m[1]);
    expect(drawn).toEqual([...PART_SLOTS]);
  });

  it("addresses colours through CSS variables, so a recolour needs no new skin", () => {
    const markup = markupOf(toRenderable(sampleSkin()));
    for (const entry of PALETTE) {
      expect(markup).toContain(`fill="var(--c-${entry.id}, ${entry.hex})"`);
    }
  });

  it("wears other colours by setting those variables, without touching what is drawn", () => {
    const skin = toRenderable(sampleSkin());
    const worn = renderToStaticMarkup(
      <Sprite
        skin={skin}
        colours={[
          { id: "hair", hex: "#cc3344" },
          { id: "shoes", hex: "#101010" },
        ]}
      />,
    );

    expect(worn).toContain('style="--c-hair:#cc3344;--c-shoes:#101010"');
    // Every cell still asks for its variable and still carries the colour it
    // was drawn in: with the two variables taken away, this is the same sprite.
    expect(worn.replace(' style="--c-hair:#cc3344;--c-shoes:#101010"', "")).toBe(markupOf(skin));
  });

  it("sets no variables when no colours are worn", () => {
    const skin = toRenderable(sampleSkin());
    expect(markupOf(skin)).not.toContain("style=");
    expect(renderToStaticMarkup(<Sprite skin={skin} colours={[]} />)).toBe(markupOf(skin));
  });

  it("emits only svg, g and rect — there is nowhere for markup to appear", () => {
    const markup = markupOf(toRenderable(sampleSkin()));
    const tags = new Set([...markup.matchAll(/<([a-zA-Z-]+)/g)].map((m) => m[1]));
    expect([...tags].sort()).toEqual(["g", "rect", "svg"]);
  });

  it("merges the art into far fewer rects than painted cells", () => {
    const renderable = toRenderable(sampleSkin());
    const painted = PART_SLOTS.reduce(
      (sum, slot) => sum + gridFromArt(ART[slot]).filter((index) => index !== 0).length,
      0,
    );
    const rects = renderable.parts.reduce(
      (sum, part) => sum + (part.frames[0]?.rects.length ?? 0),
      0,
    );
    expect(rects).toBeLessThan(painted / 2);
  });

  it("wraps the frame index per part rather than running off the end", () => {
    const skin = toRenderable(sampleSkin());
    const first = markupOf(skin, 0);
    expect(markupOf(skin, 7)).toBe(first);
    expect(markupOf(skin, 1_000)).toBe(first);
  });

  it("makes a corrupt palette index obvious instead of drawing it silently", () => {
    // parseSkin rejects this, so it can only come from corrupt storage.
    const corrupt: RenderableSkin = {
      formatVersion: 1,
      palette: [{ id: "skin", hex: "#e8b98a" }],
      parts: [{ slot: "body", frames: [{ durationMs: 100, rects: [[0, 0, 4, 4, 9]] }] }],
    };
    expect(markupOf(corrupt)).toContain('fill="magenta"');
  });

  it("renders nothing for a part with no frames", () => {
    const empty: RenderableSkin = {
      formatVersion: 1,
      palette: [{ id: "skin", hex: "#e8b98a" }],
      parts: [{ slot: "body", frames: [] }],
    };
    expect(markupOf(empty)).not.toContain("<rect");
  });

  it("plays each part on its own clock when it is given a time", () => {
    expect(xsAt(0)).toEqual(["0", "10"]);
    expect(xsAt(100)).toEqual(["1", "10"]);
    expect(xsAt(200)).toEqual(["0", "10"]);
    expect(xsAt(300)).toEqual(["1", "11"]);
    // Both loops have come back round: the body every 200 ms, the hair every 600.
    expect(xsAt(600)).toEqual(["0", "10"]);
  });

  it("prefers the time over the frame number when it has both", () => {
    const byTime = renderToStaticMarkup(<Sprite skin={TWO_CLOCKS} frame={0} elapsedMs={100} />);
    expect([...byTime.matchAll(/<rect x="(\d+)"/g)].map((m) => m[1])).toEqual(["1", "10"]);
  });

  it("still goes by the frame number when there is no time", () => {
    const byFrame = renderToStaticMarkup(<Sprite skin={TWO_CLOCKS} frame={1} />);
    expect([...byFrame.matchAll(/<rect x="(\d+)"/g)].map((m) => m[1])).toEqual(["1", "11"]);
  });
});

// ---------------------------------------------------------------------------
// A skin drawn in lines
// ---------------------------------------------------------------------------

const BELLY = { kind: "fill", colour: 2, points: [200, 400, 800, 400, 500, 900] } as const;
const MOUTH = { kind: "line", colour: 1, width: 16, points: [400, 600, 600, 600] } as const;

/** A creature with a filled body and a line for a mouth. Its third part has nothing on it. */
const LINES: RenderableLineSkin = {
  formatVersion: 2,
  rig: "creature",
  palette: [
    { id: "line", hex: "#26323b" },
    { id: "skin", hex: "#f2c9a5" },
  ],
  parts: [
    { slot: "body", strokes: [BELLY] },
    { slot: "face", strokes: [MOUTH] },
    { slot: "top", strokes: [] },
  ],
};

describe("Sprite, for a skin drawn in lines", () => {
  it("draws on the rig's canvas, without snapping the edges to dots", () => {
    const size = RIGS.creature.canvasSize;
    const markup = markupOf(LINES);
    expect(markup).toContain(`viewBox="0 0 ${size} ${size}"`);
    expect(markup).not.toContain("shape-rendering");
  });

  it("gives every part of the rig a group, back to front, drawn on or not", () => {
    const groups = [...markupOf(LINES).matchAll(/data-part="([a-z-]+)"/g)].map((m) => m[1]);
    expect(groups).toEqual(RIGS.creature.parts.map((part) => part.slot));
  });

  it("draws a line as a stroked path with round ends", () => {
    const markup = markupOf(LINES);
    expect(markup).toContain(`d="${pathD(MOUTH.points, false)}"`);
    expect(markup).toContain('fill="none"');
    expect(markup).toContain('stroke-width="16"');
    expect(markup).toContain('stroke-linecap="round"');
    expect(markup).toContain('stroke-linejoin="round"');
  });

  it("draws a fill as a closed path, painted inside and with no outline", () => {
    const filled: RenderableLineSkin = { ...LINES, parts: [{ slot: "body", strokes: [BELLY] }] };
    const markup = markupOf(filled);
    expect(markup).toContain(`d="${pathD(BELLY.points, true)}"`);
    expect(markup).not.toContain("stroke");
  });

  it("addresses colours through CSS variables, as a dot skin does", () => {
    const markup = markupOf(LINES);
    expect(markup).toContain('stroke="var(--c-line, #26323b)"');
    expect(markup).toContain('fill="var(--c-skin, #f2c9a5)"');
  });

  it("wears other colours by setting those variables, without touching what is drawn", () => {
    const red = [{ id: "line", hex: "#cc3344" }];
    const worn = renderToStaticMarkup(<Sprite skin={LINES} colours={red} />);
    expect(worn).toContain('style="--c-line:#cc3344"');
    expect(worn.replace(' style="--c-line:#cc3344"', "")).toBe(markupOf(LINES));
  });

  it("emits only svg, g and path — there is nowhere for markup to appear", () => {
    const tags = new Set([...markupOf(LINES).matchAll(/<([a-zA-Z-]+)/g)].map((m) => m[1]));
    expect([...tags].sort()).toEqual(["g", "path", "svg"]);
  });

  it("makes a corrupt colour number obvious instead of drawing it silently", () => {
    const stray: RenderableStroke = { ...MOUTH, colour: 9 };
    const corrupt: RenderableLineSkin = { ...LINES, parts: [{ slot: "body", strokes: [stray] }] };
    expect(markupOf(corrupt)).toContain('stroke="magenta"');
  });
});

describe("Sprite, for a skin with dots painted on its rig", () => {
  /** Dots as they are stored to be drawn: merged into rectangles, in canvas units. */
  const SPOTS: RenderableStroke = {
    kind: "dots",
    colour: 2,
    rects: [
      [64, 96, 128, 32],
      [0, 0, 32, 32],
    ],
  };
  /** The creature again, with dots on its body between the fill and a line. */
  const DOTTED: RenderableLineSkin = {
    ...LINES,
    parts: [
      { slot: "body", strokes: [BELLY, SPOTS, MOUTH] },
      { slot: "face", strokes: [] },
      { slot: "top", strokes: [] },
    ],
  };
  const rectsIn = (markup: string) => [...markup.matchAll(/<rect [^>]*>/g)].map((m) => m[0]);

  it("draws each rectangle of dots as a rect, where it is and in the colour of its stroke", () => {
    const rects = rectsIn(markupOf(DOTTED));
    expect(rects).toHaveLength(2);
    expect(rects[0]).toContain('x="64" y="96" width="128" height="32"');
    expect(rects[1]).toContain('x="0" y="0" width="32" height="32"');
    for (const rect of rects) expect(rect).toContain('fill="var(--c-skin, #f2c9a5)"');
  });

  it("keeps the edges of the dots hard, and of nothing else", () => {
    const markup = markupOf(DOTTED);
    for (const rect of rectsIn(markup)) expect(rect).toContain('shape-rendering="crispEdges"');
    // Not on the sprite as a whole: the lines on it are still drawn smooth.
    expect(markup.match(/shape-rendering/g)).toHaveLength(2);
  });

  it("draws the strokes of a part in the order they were made, dots among them", () => {
    const markup = markupOf(DOTTED);
    const fill = markup.indexOf(`d="${pathD(BELLY.points, true)}"`);
    const dots = markup.indexOf("<rect ");
    const line = markup.indexOf(`d="${pathD(MOUTH.points, false)}"`);
    expect(fill).toBeGreaterThan(-1);
    expect(dots).toBeGreaterThan(fill);
    expect(line).toBeGreaterThan(markup.lastIndexOf("<rect "));
  });

  it("puts the dots in the group of their part, so that they move with it", () => {
    const hopping = poseAt(RIGS.creature, "walk", 0.3);
    const markup = renderToStaticMarkup(<Sprite skin={DOTTED} pose={hopping} />);
    const body = markup.indexOf('<g data-part="body"');
    const face = markup.indexOf('<g data-part="face"');
    expect(markup.indexOf("<rect ")).toBeGreaterThan(body);
    expect(markup.lastIndexOf("<rect ")).toBeLessThan(face);
    // A group for each part and no other: nothing between a dot and its part's transform.
    expect(markup.match(/<g[ >]/g)).toHaveLength(DOTTED.parts.length);
  });

  it("emits only svg, g, path and rect — there is nowhere for markup to appear", () => {
    const tags = new Set([...markupOf(DOTTED).matchAll(/<([a-zA-Z-]+)/g)].map((m) => m[1]));
    expect([...tags].sort()).toEqual(["g", "path", "rect", "svg"]);
  });

  it("makes a corrupt colour number obvious instead of drawing it silently", () => {
    const stray: RenderableStroke = { ...SPOTS, colour: 9 };
    const corrupt: RenderableLineSkin = { ...LINES, parts: [{ slot: "body", strokes: [stray] }] };
    expect(rectsIn(markupOf(corrupt))[0]).toContain('fill="magenta"');
  });
});

describe("Sprite, for a skin with a brush on its rig", () => {
  /** A brush as it is stored to be drawn: the ring round it, in canvas units. */
  const SWEEP: RenderableStroke = {
    kind: "brush",
    colour: 1,
    outline: [300, 500, 500, 440, 700, 500, 500, 560],
  };
  /** The creature again, with a brush on its body between the fill and a line. */
  const BRUSHED: RenderableLineSkin = {
    ...LINES,
    parts: [
      { slot: "body", strokes: [BELLY, SWEEP, MOUTH] },
      { slot: "face", strokes: [] },
      { slot: "top", strokes: [] },
    ],
  };
  const RING = 'd="M300 500L500 440L700 500L500 560Z"';
  /** The one path that is the brush. */
  const brushIn = (markup: string) =>
    [...markup.matchAll(/<path [^>]*>/g)].map((m) => m[0]).filter((path) => path.includes(RING));

  it("draws a brush as its outline: a closed path with straight edges", () => {
    expect(brushIn(markupOf(BRUSHED))).toHaveLength(1);
  });

  it("paints a brush inside, in the colour of its stroke, and draws no line round it", () => {
    const [brush] = brushIn(markupOf(BRUSHED));
    expect(brush).toContain('fill="var(--c-line, #26323b)"');
    expect(brush).not.toContain("stroke");
  });

  it("paints the places the outline goes round more than once, and says so on the brush alone", () => {
    const markup = markupOf(BRUSHED);
    expect(brushIn(markup)[0]).toContain('fill-rule="nonzero"');
    expect(markup.match(/fill-rule/g)).toHaveLength(1);
  });

  it("draws the strokes of a part in the order they were made, a brush among them", () => {
    const markup = markupOf(BRUSHED);
    const fill = markup.indexOf(`d="${pathD(BELLY.points, true)}"`);
    const brush = markup.indexOf(RING);
    const line = markup.indexOf(`d="${pathD(MOUTH.points, false)}"`);
    expect(fill).toBeGreaterThan(-1);
    expect(brush).toBeGreaterThan(fill);
    expect(line).toBeGreaterThan(brush);
  });

  it("puts a brush in the group of its part, so that it moves with it", () => {
    const hopping = poseAt(RIGS.creature, "walk", 0.3);
    const markup = renderToStaticMarkup(<Sprite skin={BRUSHED} pose={hopping} />);
    expect(markup.indexOf(RING)).toBeGreaterThan(markup.indexOf('<g data-part="body"'));
    expect(markup.indexOf(RING)).toBeLessThan(markup.indexOf('<g data-part="face"'));
    // A group for each part and no other: nothing between a brush and its part's transform.
    expect(markup.match(/<g[ >]/g)).toHaveLength(BRUSHED.parts.length);
  });

  it("emits only svg, g and path — there is nowhere for markup to appear", () => {
    const tags = new Set([...markupOf(BRUSHED).matchAll(/<([a-zA-Z-]+)/g)].map((m) => m[1]));
    expect([...tags].sort()).toEqual(["g", "path", "svg"]);
  });

  it("makes a corrupt colour number obvious instead of drawing it silently", () => {
    const stray: RenderableStroke = { ...SWEEP, colour: 9 };
    const corrupt: RenderableLineSkin = { ...LINES, parts: [{ slot: "body", strokes: [stray] }] };
    expect(brushIn(markupOf(corrupt))[0]).toContain('fill="magenta"');
  });
});

describe("Sprite, for a skin drawn in lines that is given a pose", () => {
  // Part-way through the hop: the body is off the ground and turned, and carries the rest.
  const HOPPING = poseAt(RIGS.creature, "walk", 0.3);

  it("puts every part where the pose says, as a transform on its group", () => {
    const markup = renderToStaticMarkup(<Sprite skin={LINES} pose={HOPPING} />);
    for (const { slot } of LINES.parts) {
      const at = HOPPING.get(slot);
      if (at === undefined) throw new Error(`the pose has no ${slot}`);
      expect(markup).toContain(`<g data-part="${slot}" transform="${transformOf(at)}">`);
    }
    // And the pose is one that moves something.
    expect(markup).not.toContain('transform="matrix(1 0 0 1 0 0)"');
  });

  it("changes nothing else: without the transforms, it is the drawing as it stands", () => {
    const markup = renderToStaticMarkup(<Sprite skin={LINES} pose={HOPPING} />);
    expect(markup.replaceAll(/ transform="[^"]*"/g, "")).toBe(markupOf(LINES));
  });

  it("has no transform anywhere when it is given no pose", () => {
    expect(markupOf(LINES)).not.toContain("transform");
  });

  it("leaves a part the pose does not have where it was drawn", () => {
    const onlyTheFace: Pose = new Map([["face", [1, 0, 0, 1, 0, -20]]]);
    const markup = renderToStaticMarkup(<Sprite skin={LINES} pose={onlyTheFace} />);
    expect(markup).toContain('<g data-part="face" transform="matrix(1 0 0 1 0 -20)">');
    expect(markup).toContain('<g data-part="body">');
    expect(markup).toContain('<g data-part="top">');
  });

  it("does not pose a skin painted in dots: it has frames, and no rig", () => {
    const dots = toRenderable(sampleSkin());
    expect(renderToStaticMarkup(<Sprite skin={dots} pose={HOPPING} />)).toBe(markupOf(dots));
  });
});
