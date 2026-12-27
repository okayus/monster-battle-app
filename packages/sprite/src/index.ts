/**
 * Skin data format — shared by the editor, the API and both SPAs.
 *
 * The single most important property of this format: **a skin is numbers, not
 * markup.** A skin cannot contain a `<script>`, a `<foreignObject>` or an event
 * handler, because there is nowhere to put one. The API therefore never has to
 * sanitize anything; it only has to validate that the numbers are in range and
 * that the two string fields match a strict pattern.
 *
 * See docs/02-sprite-format.md for the reasoning and the full validation rules.
 */

/** Every fallible function in this package returns this instead of throwing. */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

// ---------------------------------------------------------------------------
// Skin specification
// ---------------------------------------------------------------------------

/**
 * Part slots, back to front. Every skin must supply exactly these slots so that
 * one player's hair composes correctly with another player's shirt.
 *
 * This is a contract, not a preference: parts are drawn on a shared canvas, so
 * a skin with a different slot set or canvas size would not line up.
 */
export const PART_SLOTS = ["body", "shirt", "pants", "shoes", "hair"] as const;
export type PartSlot = (typeof PART_SLOTS)[number];

/** Hard limits. The API rejects anything outside them; the editor prevents them. */
export const SKIN_SPEC = {
  /** Square canvas, one size only. Fixed so parts always share a coordinate space. */
  canvasSize: 16,
  maxFramesPerPart: 8,
  maxPaletteEntries: 32,
  /** Upper bound on the serialized payload the API will accept. */
  maxBytes: 64 * 1024,
  /**
   * `name` is rendered as text, never as markup, so it is not an injection
   * surface — but an unbounded string is still storage someone else pays for.
   */
  maxNameLength: 64,
  /** A frame that lingers for minutes is a typo, not an animation. */
  maxFrameDurationMs: 10_000,
  /** Palette ids become CSS custom property names (`--c-<id>`), so they are strict. */
  paletteIdPattern: /^[a-z0-9-]{1,32}$/,
  /** Palette colours land in a `fill` attribute, so only plain hex is allowed. */
  hexPattern: /^#[0-9a-fA-F]{6}$/,
} as const;

/**
 * Cells in one frame. Every frame's run lengths must add up to exactly this —
 * that single equality is what pins the canvas to 16×16.
 */
export const CELLS_PER_FRAME = SKIN_SPEC.canvasSize * SKIN_SPEC.canvasSize;

// ---------------------------------------------------------------------------
// Rig templates — the specification a line skin is drawn to
// ---------------------------------------------------------------------------

/**
 * Where a part belongs on the canvas, as a shape the editor shows faintly
 * under the pen. Numbers in canvas units and nothing else, like the rest of
 * what a skin is made of.
 */
export type RigGuide =
  | { shape: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { shape: "box"; x: number; y: number; w: number; h: number; r: number }
  /** A rounded bar from one point to another, `r` thick on each side. */
  | { shape: "limb"; x1: number; y1: number; x2: number; y2: number; r: number };

/** Every part a rig can have. A line skin names its parts with these. */
export type RigSlot = "leg-l" | "leg-r" | "body" | "arm-l" | "arm-r" | "head" | "face" | "top";

export interface RigPart {
  slot: RigSlot;
  guide: RigGuide;
  /** The point the part turns and stretches about, in canvas units. */
  pivot: readonly [x: number, y: number];
  /**
   * The part that carries this one: where that one goes, this one goes too.
   * Null for the part that carries the rest.
   */
  parent: RigSlot | null;
}

/**
 * The movements every rig has: standing, one stride, one blow struck and one
 * blow taken.
 */
export const CLIP_IDS = ["idle", "walk", "attack", "hurt"] as const;
export type ClipId = (typeof CLIP_IDS)[number];

/**
 * What a clip can change about a part: a turn about its pivot in degrees
 * (clockwise on screen), a shift in canvas units, and a stretch about the
 * pivot as a factor.
 */
export type Channel = "turn" | "dx" | "dy" | "sx" | "sy";

/**
 * How one channel changes through a clip: `at0, value0, at1, value1, …`. Each
 * `at` is a place in the clip, from 0 at the start to 1 at the end, and is
 * followed by the value there. Between two of them the value is eased.
 */
export type Keys = readonly number[];

/** How one part moves through a clip. A channel left out stays at rest. */
export type Track = Readonly<Partial<Record<Channel, Keys>>>;

/** How the parts move. A part left out does not move by itself. It still goes where its parent goes. */
export type Tracks = Readonly<Partial<Record<RigSlot, Track>>>;

export interface Clip {
  /** How long one pass takes when the clip is played against a clock. */
  durationMs: number;
  tracks: Tracks;
}

/**
 * What a line skin is drawn to: the canvas, the parts in the order they are
 * drawn, back to front, and how those parts move.
 *
 * It is to a line skin what `PART_SLOTS` and the 16×16 canvas are to a dot
 * skin. A drawing is only a list of strokes for each part; which parts there
 * are and where they sit comes from here, and that is why two people's
 * drawings to the same rig line up.
 *
 * The clips are here for the same reason. A movement belongs to the rig and
 * not to a skin: whoever draws the parts gets every movement, and two
 * people's drawings move alike. Every clip starts and ends at rest, with
 * nothing turned, shifted or stretched, so one can follow another without a
 * jump.
 *
 * The clips that go somewhere are written for a figure facing right: a blow
 * is struck towards +x and taken from there. Whoever shows a figure facing
 * left turns the whole picture over, and the movement with it.
 */
export interface Rig {
  /** Coordinates run from 0 to this on both axes, both ends included. */
  canvasSize: number;
  parts: readonly RigPart[];
  clips: Readonly<Record<ClipId, Clip>>;
  /**
   * How far down the canvas the ground is under a figure that stands. Whoever
   * puts a figure on something puts this line on it, and not the bottom of
   * the canvas.
   */
  sole: number;
  /**
   * How the parts are held off the ground, from 0 on the way up at full
   * speed, through 0.5 at the top, to 1 on the way down at full speed.
   *
   * It is not one of the clips. It does not start or end at rest, and no
   * clock plays it: whoever knows how fast the figure rises or falls says
   * where in it. And it does not lift the body. What throws a figure into the
   * air carries it there, and a posture that rose as well would rise twice.
   */
  air: Tracks;
}

export type RigId = "humanoid" | "creature";

/**
 * The rigs there are. They are code, not rows in the database: a rig changes
 * when the game is deployed, not while someone plays.
 */
export const RIGS: Readonly<Record<RigId, Rig>> = {
  humanoid: {
    canvasSize: 1024,
    // Arms, legs and head hang from the body, each from where it joins it.
    parts: [
      {
        slot: "leg-l",
        guide: { shape: "limb", x1: 456, y1: 707, x2: 445, y2: 922, r: 47 },
        pivot: [456, 681],
        parent: "body",
      },
      {
        slot: "leg-r",
        guide: { shape: "limb", x1: 568, y1: 707, x2: 579, y2: 922, r: 47 },
        pivot: [568, 681],
        parent: "body",
      },
      {
        slot: "body",
        guide: { shape: "box", x: 389, y: 415, w: 246, h: 282, r: 51 },
        pivot: [512, 676],
        parent: null,
      },
      {
        slot: "arm-l",
        guide: { shape: "limb", x1: 384, y1: 466, x2: 302, y2: 645, r: 37 },
        pivot: [394, 456],
        parent: "body",
      },
      {
        slot: "arm-r",
        guide: { shape: "limb", x1: 640, y1: 466, x2: 722, y2: 645, r: 37 },
        pivot: [630, 456],
        parent: "body",
      },
      {
        slot: "head",
        guide: { shape: "ellipse", cx: 512, cy: 251, rx: 164, ry: 159 },
        pivot: [512, 410],
        parent: "body",
      },
    ],
    clips: {
      // Breathing: the body sinks a little, and the head and arms sway.
      idle: {
        durationMs: 1800,
        tracks: {
          body: { dy: [0, 0, 0.5, 6, 1, 0] },
          head: { turn: [0, 0, 0.25, 1.2, 0.75, -1.2, 1, 0] },
          "arm-l": { turn: [0, 0, 0.25, -1.5, 0.75, 1.5, 1, 0] },
          "arm-r": { turn: [0, 0, 0.25, 1.5, 0.75, -1.5, 1, 0] },
        },
      },
      // One stride: each leg forward once and back once, the arms against them.
      walk: {
        durationMs: 640,
        tracks: {
          body: {
            dy: [0, 0, 0.25, -12, 0.5, 0, 0.75, -12, 1, 0],
            turn: [0, 0, 0.25, -1.5, 0.75, 1.5, 1, 0],
          },
          head: { turn: [0, 0, 0.25, 2, 0.75, -2, 1, 0] },
          "leg-l": { turn: [0, 0, 0.25, 22, 0.75, -22, 1, 0] },
          "leg-r": { turn: [0, 0, 0.25, -22, 0.75, 22, 1, 0] },
          "arm-l": { turn: [0, 0, 0.25, -18, 0.75, 18, 1, 0] },
          "arm-r": { turn: [0, 0, 0.25, 18, 0.75, -18, 1, 0] },
        },
      },
      // A blow: lean back with the arm raised, step in and bring it down.
      attack: {
        durationMs: 560,
        tracks: {
          body: {
            dx: [0, 0, 0.2, -20, 0.45, 61, 0.7, 20, 1, 0],
            turn: [0, 0, 0.2, -6, 0.45, 10, 1, 0],
          },
          head: { turn: [0, 0, 0.2, -5, 0.45, 6, 1, 0] },
          "arm-l": { turn: [0, 0, 0.45, 25, 1, 0] },
          "arm-r": { turn: [0, 0, 0.2, -150, 0.45, -40, 0.7, -20, 1, 0] },
        },
      },
      // A blow taken: knocked back with the arms thrown out, and swaying to a stop.
      hurt: {
        durationMs: 520,
        tracks: {
          body: {
            dx: [0, 0, 0.15, -36, 0.35, 20, 0.55, -12, 1, 0],
            turn: [0, 0, 0.15, -9, 0.5, 3, 1, 0],
          },
          head: { turn: [0, 0, 0.15, 12, 0.5, -4, 1, 0] },
          "arm-l": { turn: [0, 0, 0.15, 35, 1, 0] },
          "arm-r": { turn: [0, 0, 0.15, -35, 1, 0] },
        },
      },
    },
    // Inside the rounded ends of the legs' guides, which reach down to 969.
    sole: 952,
    // Arms thrown up on the way up and coming down with the fall, legs apart.
    air: {
      body: { sy: [0, 1.06, 0.5, 1, 1, 0.97] },
      head: { turn: [0, -3, 0.5, 0, 1, 4] },
      "arm-l": { turn: [0, 150, 0.5, 115, 1, 62] },
      "arm-r": { turn: [0, -150, 0.5, -115, 1, -62] },
      "leg-l": { turn: [0, 6, 0.5, 12, 1, 24] },
      "leg-r": { turn: [0, -6, 0.5, -12, 1, -24] },
    },
  },
  creature: {
    canvasSize: 1024,
    // The body turns and stretches about the ground under it, and carries the rest.
    parts: [
      {
        slot: "body",
        guide: { shape: "ellipse", cx: 512, cy: 645, rx: 307, ry: 276 },
        pivot: [512, 922],
        parent: null,
      },
      {
        slot: "face",
        guide: { shape: "ellipse", cx: 512, cy: 635, rx: 174, ry: 113 },
        pivot: [512, 635],
        parent: "body",
      },
      {
        slot: "top",
        guide: { shape: "limb", x1: 512, y1: 348, x2: 512, y2: 225, r: 77 },
        pivot: [512, 389],
        parent: "body",
      },
    ],
    clips: {
      // Breathing: the body flattens and widens a little, and the top sways.
      idle: {
        durationMs: 1600,
        tracks: {
          body: { sy: [0, 1, 0.5, 0.955, 1, 1], sx: [0, 1, 0.5, 1.03, 1, 1] },
          face: { dy: [0, 0, 0.5, 6, 1, 0] },
          top: { turn: [0, 0, 0.25, -4, 0.75, 4, 1, 0] },
        },
      },
      // One hop: crouch, stretch off the ground, and flatten on landing.
      walk: {
        durationMs: 560,
        tracks: {
          body: {
            dy: [0, 0, 0.1, 0, 0.4, -72, 0.75, 0, 1, 0],
            sy: [0, 1, 0.1, 0.92, 0.25, 1.08, 0.4, 1.04, 0.75, 0.9, 1, 1],
            sx: [0, 1, 0.1, 1.06, 0.25, 0.95, 0.75, 1.08, 1, 1],
            turn: [0, 0, 0.4, 5, 0.75, 0, 1, 0],
          },
          top: { turn: [0, 0, 0.4, -10, 0.75, 8, 1, 0] },
        },
      },
      // A blow: draw back and gather, then lunge, long and low.
      attack: {
        durationMs: 520,
        tracks: {
          body: {
            dx: [0, 0, 0.2, -31, 0.45, 92, 1, 0],
            sx: [0, 1, 0.2, 0.92, 0.45, 1.15, 1, 1],
            sy: [0, 1, 0.2, 1.06, 0.45, 0.9, 1, 1],
          },
          face: { dx: [0, 0, 0.45, 20, 1, 0] },
          top: { turn: [0, 0, 0.2, -14, 0.45, 16, 1, 0] },
        },
      },
      // A blow taken: knocked back and squashed, and swaying to a stop.
      hurt: {
        durationMs: 520,
        tracks: {
          body: {
            dx: [0, 0, 0.15, -41, 0.35, 26, 0.55, -12, 1, 0],
            turn: [0, 0, 0.15, -10, 0.5, 4, 1, 0],
            sy: [0, 1, 0.15, 0.93, 1, 1],
          },
          top: { turn: [0, 0, 0.15, 18, 0.5, -8, 1, 0] },
        },
      },
    },
    // The point the body turns and stretches about: stretched, it stays on the ground.
    sole: 922,
    // Long and thin on the way up, short and wide on the way down.
    air: {
      body: { sy: [0, 1.15, 0.5, 1.02, 1, 0.94], sx: [0, 0.9, 0.5, 0.99, 1, 1.05] },
      top: { turn: [0, -10, 0.5, 0, 1, 12] },
    },
  },
};

/** The limits a line skin has on top of those in `SKIN_SPEC`, which hold for both kinds. */
export const LINE_SPEC = {
  /** The widest a line may be, in canvas units: an eighth of the canvas. */
  maxStrokeWidth: 128,
  /**
   * How many dots there are across a rig's canvas, and as many down it. A part
   * can be painted in dots as well as drawn in lines, and every dot is a
   * square of this one grid, so that the dots of two parts line up the way
   * the cells of a dot skin do.
   */
  dotsPerSide: 32,
} as const;

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

export interface PaletteEntry {
  /** Matches SKIN_SPEC.paletteIdPattern. Becomes `var(--c-<id>)` on export. */
  id: string;
  /** Matches SKIN_SPEC.hexPattern. */
  hex: string;
}

/**
 * One animation frame. `cells` is a run-length encoded sequence of
 * `[paletteIndex, runLength]` pairs covering exactly canvasSize² cells, where
 * paletteIndex 0 means transparent and n means `palette[n - 1]`.
 *
 * Run-length rather than a flat array: pixel art is mostly flat colour, and a
 * per-cell array of numbers is roughly 60× larger once it is JSON.
 */
export interface Frame {
  durationMs: number;
  cells: ReadonlyArray<readonly [paletteIndex: number, runLength: number]>;
}

export interface Part {
  slot: PartSlot;
  frames: Frame[];
}

/** A skin drawn as dots: 16×16 cells a frame, on the five slots of `PART_SLOTS`. */
export interface DotSkin {
  formatVersion: 1;
  name: string;
  palette: PaletteEntry[];
  parts: Part[];
}

/**
 * One line, as the pen drew it and the editor thinned it out.
 *
 * `points` is `x0, y0, x1, y1, …`: whole numbers on the rig's canvas. `colour`
 * is a palette number as in a cell — n means `palette[n - 1]` — except that
 * there is no 0. A line that is not there is simply not in the list.
 *
 * A `fill` is the same kind of line, closed back to where it started, with
 * the inside painted and no outline. That is all filling is: nothing goes
 * looking for an enclosed area.
 *
 * `dots` is what the dot pen leaves: squares of the grid that
 * `LINE_SPEC.dotsPerSide` lays over the canvas, all in one colour. `cells` is
 * `x0, y0, x1, y1, …` as well, but it counts squares and not canvas units: 0
 * is the first column or row, and `dotsPerSide - 1` the last. It has another
 * name than `points` so that nothing reads the one as the other. A square is
 * one colour, so a part has each square at most once among all its `dots`.
 *
 * A `brush` is a line whose width changes along it, as a pen pressed harder
 * and softer draws it. `widths` has one width for each point, in canvas
 * units like `width`. It holds widths and not what the pen reported: how
 * hard a pen was pressed means nothing without the pen, and how that becomes
 * a width is the editor's to decide, and to change.
 *
 * Still numbers and nothing else. The `d` attribute that draws a line or a
 * fill is built from them by `pathD`, on the way to the screen. Dots are
 * drawn as rectangles, and have no `d`. A brush is drawn as the outline
 * `brushOutline` makes of it when the skin is saved.
 */
export type Stroke =
  | { kind: "line"; colour: number; width: number; points: readonly number[] }
  | { kind: "fill"; colour: number; points: readonly number[] }
  | { kind: "dots"; colour: number; cells: readonly number[] }
  | { kind: "brush"; colour: number; points: readonly number[]; widths: readonly number[] };

export interface LinePart {
  slot: RigSlot;
  strokes: readonly Stroke[];
}

/**
 * A skin drawn part by part to one of the `RIGS`: in lines, and in dots where
 * the dot pen was used.
 */
export interface LineSkin {
  formatVersion: 2;
  name: string;
  rig: RigId;
  palette: PaletteEntry[];
  /** Every part of the rig, in the rig's order. A part nothing is drawn on has no strokes. */
  parts: LinePart[];
}

/**
 * The editable source of truth: what gets stored and transferred. There are
 * two kinds, told apart by `formatVersion`, and neither turns into the other.
 */
export type Skin = DotSkin | LineSkin;

/**
 * Render-ready form, derived from a dot skin at write time so the read path
 * stays cheap. `[x, y, w, h, paletteIndex]` — the result of merging adjacent
 * cells of the same colour into rectangles.
 */
export type Rect = readonly [x: number, y: number, w: number, h: number, paletteIndex: number];

export interface RenderableFrame {
  durationMs: number;
  rects: Rect[];
}

export interface RenderableDotSkin {
  formatVersion: 1;
  palette: PaletteEntry[];
  parts: { slot: PartSlot; frames: RenderableFrame[] }[];
}

/**
 * A rectangle of dots as it is drawn: `[x, y, w, h]` in canvas units. Its
 * colour is its stroke's.
 */
export type DotRect = readonly [x: number, y: number, w: number, h: number];

/**
 * A stroke as it is drawn. A line and a fill are drawn from their points as
 * they are: turning points into a path takes one pass over them, so there is
 * no second form worth working out when the skin is saved. Dots are an
 * exception, for the reason the cells of a dot skin are: neighbours are
 * merged into rectangles once, when the skin is saved, and not on every read.
 *
 * A brush is the other exception. What is drawn is its outline: a closed
 * ring, `x0, y0, x1, y1, …`, joined by straight edges and filled. Working
 * that out is the heavy step, so it too is done once. The ring is whole
 * numbers, but not all of them are on the canvas: a wide line near the edge
 * reaches past it.
 *
 * The fields that are worked out have other names than the ones they are
 * worked out from (`rects` for `cells`, `outline` for `points`), so that a
 * stroke as it is stored cannot be drawn by mistake.
 */
export type RenderableStroke =
  | Exclude<Stroke, { kind: "dots" | "brush" }>
  | { kind: "dots"; colour: number; rects: readonly DotRect[] }
  | { kind: "brush"; colour: number; outline: readonly number[] };

export interface RenderableLinePart {
  slot: RigSlot;
  strokes: readonly RenderableStroke[];
}

/** A line skin as it is drawn: its strokes, part by part, without the name. */
export interface RenderableLineSkin {
  formatVersion: 2;
  rig: RigId;
  palette: PaletteEntry[];
  parts: RenderableLinePart[];
}

export type RenderableSkin = RenderableDotSkin | RenderableLineSkin;

// ---------------------------------------------------------------------------
// Cell grids — a frame with the run-length encoding undone
// ---------------------------------------------------------------------------

/**
 * One palette index per cell, row-major, `CELLS_PER_FRAME` long. 0 is transparent.
 *
 * This is the shape the editor paints into and the shape the rectangle merger
 * reads. It is never stored or transferred: `Frame` is the stored form, and
 * this expands to roughly 60× its size in JSON.
 */
export type CellGrid = readonly number[];

/** Reads a cell. Out of range counts as transparent, so callers stay total. */
function cellAt(grid: CellGrid, i: number): number {
  return grid[i] ?? 0;
}

/**
 * Undoes the run-length encoding.
 *
 * Runs past the end of the canvas are dropped rather than throwing: a Frame
 * that came through `parseSkin` sums to exactly CELLS_PER_FRAME, and one that
 * did not is a caller's bug, not untrusted input.
 */
export function expandFrame(frame: Frame): number[] {
  const grid = new Array<number>(CELLS_PER_FRAME).fill(0);
  let i = 0;
  for (const [paletteIndex, runLength] of frame.cells) {
    for (let n = 0; n < runLength && i < CELLS_PER_FRAME; n++) {
      grid[i] = paletteIndex;
      i++;
    }
  }
  return grid;
}

/**
 * Re-encodes a grid. The inverse of `expandFrame`, up to canonicalisation:
 * adjacent runs of the same colour always come back merged, so a Frame that
 * split one colour across two runs is not byte-identical after a round trip —
 * it draws identically, which is the property that matters.
 */
export function packFrame(grid: CellGrid, durationMs: number): Frame {
  const cells: [number, number][] = [];
  let i = 0;
  while (i < grid.length) {
    const paletteIndex = cellAt(grid, i);
    let runLength = 1;
    while (i + runLength < grid.length && cellAt(grid, i + runLength) === paletteIndex) {
      runLength++;
    }
    cells.push([paletteIndex, runLength]);
    i += runLength;
  }
  return { durationMs, cells };
}

/**
 * Merges same-coloured neighbours into rectangles, greedily: widen along the
 * row first, then deepen while the whole width still matches.
 *
 * Not the minimal rectangle cover — finding that is expensive, and this runs on
 * every save. For hand-drawn 16×16 art it removes the great majority of the
 * cells, which is the point. Transparent cells produce no rectangle at all.
 *
 * `size` is how many cells the grid has across, and down: 16 for a dot skin,
 * `LINE_SPEC.dotsPerSide` for the dots of a line skin.
 */
function toRects(grid: CellGrid, size: number): Rect[] {
  const rects: Rect[] = [];
  const taken = new Array<boolean>(size * size).fill(false);

  /** True if the `width` cells starting at `start` are all free and this colour. */
  const runIsFree = (start: number, width: number, paletteIndex: number): boolean => {
    for (let dx = 0; dx < width; dx++) {
      if (taken[start + dx] === true) return false;
      if (cellAt(grid, start + dx) !== paletteIndex) return false;
    }
    return true;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const head = y * size + x;
      if (taken[head] === true) continue;
      const paletteIndex = cellAt(grid, head);
      if (paletteIndex === 0) continue; // transparent: nothing to draw

      let w = 1;
      while (x + w < size && runIsFree(head + w, 1, paletteIndex)) w++;

      let h = 1;
      while (y + h < size && runIsFree(head + h * size, w, paletteIndex)) h++;

      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          taken[(y + dy) * size + x + dx] = true;
        }
      }
      rects.push([x, y, w, h, paletteIndex]);
    }
  }
  return rects;
}

// ---------------------------------------------------------------------------
// Lines — from points to a path
// ---------------------------------------------------------------------------

/** Two decimal places: a hundredth of a canvas unit is far below a screen pixel. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The `d` attribute of the `<path>` that draws these points: a smooth curve
 * through every one of them, closed back to the start if `closed`.
 *
 * This is the one function that writes a `d`, and a `d` is the only thing a
 * line skin turns into that is not a number. Every value it writes has been
 * through `Number()` or arithmetic first. So whatever the points held, what
 * comes out is the text of numbers, spaces and five command letters, and none
 * of those can close an attribute or open a tag (docs/02-sprite-format.md).
 *
 * Each stretch between two points is a cubic Bézier whose handles follow the
 * line from the point before to the point after (a Catmull-Rom spline). A
 * single point becomes a stroke too short to see, which a round line cap
 * turns into a dot.
 *
 * With `edges` straight, the points are joined by straight lines instead.
 * That is how the outline of a brush is drawn: its points were worked out to
 * be joined that way, and a curve through them would swing wide wherever a
 * long edge meets a short one.
 */
export function pathD(
  points: readonly number[],
  closed: boolean,
  edges: "smooth" | "straight" = "smooth",
): string {
  const count = Math.floor(points.length / 2);
  const x = (i: number) => Number(points[2 * i]);
  const y = (i: number) => Number(points[2 * i + 1]);
  if (count === 0) return "";
  if (edges === "straight") {
    let d = `M${x(0)} ${y(0)}`;
    for (let i = 1; i < count; i++) d += `L${x(i)} ${y(i)}`;
    return closed ? `${d}Z` : d;
  }
  if (count === 1) return `M${x(0)} ${y(0)}l0.01 0`;
  if (count === 2) return `M${x(0)} ${y(0)}L${x(1)} ${y(1)}`;

  // A closed line goes round; an open one stops at its ends.
  const at = (i: number) =>
    closed ? ((i % count) + count) % count : Math.min(count - 1, Math.max(0, i));

  let d = `M${x(0)} ${y(0)}`;
  const stretches = closed ? count : count - 1;
  for (let i = 0; i < stretches; i++) {
    const before = at(i - 1);
    const from = at(i);
    const to = at(i + 1);
    const after = at(i + 2);
    const c1x = round2(x(from) + (x(to) - x(before)) / 6);
    const c1y = round2(y(from) + (y(to) - y(before)) / 6);
    const c2x = round2(x(to) - (x(after) - x(from)) / 6);
    const c2y = round2(y(to) - (y(after) - y(from)) / 6);
    d += `C${c1x} ${c1y} ${c2x} ${c2y} ${x(to)} ${y(to)}`;
  }
  return closed ? `${d}Z` : d;
}

// ---------------------------------------------------------------------------
// Brushes — from a line with a width at every point to its outline
// ---------------------------------------------------------------------------

/** What bounds the outline of a brush: how near the shape it is, and how long. */
export const OUTLINE_SPEC = {
  /** How far the outline may be from the shape it stands for, in canvas units. */
  tolerance: 0.5,
  /** The most points an outline has: this many for each point of its line, */
  maxPerPoint: 8,
  /** and this many more for the line as a whole. */
  maxPerStroke: 32,
} as const;

/** How the curve through the points of a brush is cut into samples. */
const SAMPLING = {
  /** How long a piece of the curve one sample stands for at first, at most. */
  step: 16,
  /** The most samples a stretch between two points starts with. */
  maxSteps: 12,
  /**
   * How far the middle of the curve between two samples may be from the
   * middle of the straight line between them.
   */
  flat: 0.25,
  /** The most samples a stretch is cut into, however it bends. */
  maxSamples: 32,
} as const;

/** A circle of the shape: where the centre line is at one place, and half the width there. */
interface Circle {
  x: number;
  y: number;
  r: number;
}

/** The control points of a cubic Bézier: `x0, y0, x1, y1, x2, y2, x3, y3`. */
type Curve = readonly [number, number, number, number, number, number, number, number];

/**
 * The stretch from point `i` to the next, of a smooth curve through every
 * point.
 *
 * Like the curve `pathD` draws, but with each handle measured against how
 * far apart the points on either side of it are (a centripetal Catmull-Rom
 * spline). Points left by thinning are unevenly spaced: a long stretch, then
 * a short one. A handle that ignores that overshoots the short stretch and
 * curls into a small loop, and the outline of a wide line would have to go
 * all the way round it.
 */
function stretchOf(points: readonly number[], count: number, i: number): Curve {
  const at = (k: number) => Math.min(count - 1, Math.max(0, k));
  const x = (k: number) => points[2 * at(k)] ?? 0;
  const y = (k: number) => points[2 * at(k) + 1] ?? 0;
  // The square root of each distance is what makes the spline centripetal.
  const gap = (a: number, b: number) => Math.sqrt(Math.hypot(x(b) - x(a), y(b) - y(a)));

  /** The handle at point `p`, on its side towards `to`. `from` is the point on its other side. */
  const handle = (p: number, from: number, to: number): [x: number, y: number] => {
    const behind = gap(from, p);
    const ahead = gap(p, to);
    // The first and the last point have nothing on the other side, and set off straight.
    if (behind === 0) return [x(p) + (x(to) - x(p)) / 3, y(p) + (y(to) - y(p)) / 3];
    const a = behind * behind;
    const b = ahead * ahead;
    const own = 2 * a + 3 * behind * ahead + b;
    const all = 3 * behind * (behind + ahead);
    return [
      (a * x(to) - b * x(from) + own * x(p)) / all,
      (a * y(to) - b * y(from) + own * y(p)) / all,
    ];
  };

  const [c1x, c1y] = handle(i, i - 1, i + 1);
  const [c2x, c2y] = handle(i + 1, i + 2, i);
  return [x(i), y(i), c1x, c1y, c2x, c2y, x(i + 1), y(i + 1)];
}

/** Where a stretch is, a part `t` of the way along it. */
function along(curve: Curve, t: number): { t: number; x: number; y: number } {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = curve;
  const u = 1 - t;
  return {
    t,
    x: u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
    y: u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
  };
}

/**
 * The circles a brush is made of: one at each sample along the curve through
 * its points, as wide as the line is there. The width goes evenly from one
 * point to the next. `points` holds no point twice in a row.
 */
function circlesAlong(points: readonly number[], widths: readonly number[]): Circle[] {
  const count = points.length / 2;
  const circles: Circle[] = [];
  for (let i = 0; i < count - 1; i++) {
    const curve = stretchOf(points, count, i);
    const [x0, y0, x1, y1, x2, y2, x3, y3] = curve;
    const length =
      Math.hypot(x1 - x0, y1 - y0) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
    const steps = Math.min(SAMPLING.maxSteps, Math.max(1, Math.ceil(length / SAMPLING.step)));
    const samples = Array.from({ length: steps + 1 }, (_, k) => along(curve, k / steps));
    // Where the curve between two samples bends away from the straight line
    // between them, one more sample goes in the middle.
    let j = 0;
    while (j + 1 < samples.length && samples.length < SAMPLING.maxSamples) {
      const a = samples[j];
      const b = samples[j + 1];
      if (a === undefined || b === undefined) break;
      const middle = along(curve, (a.t + b.t) / 2);
      const off = Math.hypot(middle.x - (a.x + b.x) / 2, middle.y - (a.y + b.y) / 2);
      if (off > SAMPLING.flat) samples.splice(j + 1, 0, middle);
      else j++;
    }

    const from = widths[i] ?? 0;
    const to = widths[i + 1] ?? 0;
    for (const { t, x, y } of samples) {
      const before = circles.at(-1);
      // The first sample of a stretch is the last of the stretch before it.
      // Two circles in the same place are one: there is no way from one to
      // the other for an edge to follow.
      if (before !== undefined && before.x === x && before.y === y) continue;
      circles.push({ x, y, r: (from + (to - from) * t) / 2 });
    }
  }
  return circles;
}

/** The point of a circle that lies in the direction `angle` from its centre. */
function onCircle(into: number[], circle: Circle, angle: number): void {
  into.push(circle.x + circle.r * Math.cos(angle), circle.y + circle.r * Math.sin(angle));
}

/**
 * The points of an arc of a circle that starts in the direction `from` and
 * turns by `sweep`, without its two ends: as few as keep the straight edges
 * between them within `tolerance` of the circle.
 */
function arcOnto(
  into: number[],
  circle: Circle,
  from: number,
  sweep: number,
  tolerance: number,
): void {
  const step =
    circle.r <= tolerance
      ? Math.PI / 2
      : Math.min(Math.PI / 2, 2 * Math.acos(1 - tolerance / circle.r));
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / step));
  for (let k = 1; k < pieces; k++) onCircle(into, circle, from + (sweep * k) / pieces);
}

/** Two circles next to each other along a brush, and the two straight edges that touch both. */
interface Pair {
  from: Circle;
  to: Circle;
  /** Which way `to` is from `from`, as an angle. */
  heading: number;
  /** How far the edges lean from that way, because one circle is the bigger. */
  lean: number;
  /** How long the edges are, from circle to circle, or less than 0 if there are none. */
  length: number;
  /** The direction, from the centre of either circle, in which the left edge touches it. */
  left: number;
  /** The same for the right edge. */
  right: number;
}

function pairOf(from: Circle, to: Circle): Pair {
  const apart = Math.hypot(to.x - from.x, to.y - from.y);
  const steep = (to.r - from.r) / apart;
  // A circle inside the other has no edge that touches both. The lean stops
  // at a quarter turn, where the two edges come together: the ring goes
  // straight from the one circle to the other there, and back the same way.
  const lean = Math.asin(Math.min(1, Math.max(-1, steep)));
  const heading = Math.atan2(to.y - from.y, to.x - from.x);
  return {
    from,
    to,
    heading,
    lean,
    length: Math.abs(steep) < 1 ? apart * Math.cos(lean) : -1,
    // The left of the way the line goes is a quarter turn back: y points down.
    left: heading - Math.PI / 2 - lean,
    right: heading + Math.PI / 2 + lean,
  };
}

/**
 * One side of the ring at a circle, between the edge that comes in and the
 * edge that goes out. The edge that comes in touches the circle in the
 * direction `from`; the one that goes out, `sweep` further round. `outward`
 * is 1 on the side where turning further round goes round the outside of
 * the circle, and -1 on the other.
 *
 * On the outside the ring follows the circle. On the inside it cuts straight
 * across: the circle is painted anyway.
 *
 * Two edges that both touch the circle meet in a point when they are carried
 * on. Where that point is close enough to the circle on the outside, or on
 * both edges on the inside, it stands for the whole join. `room` is how much
 * of either edge this join may use, or less than 0 if one of them is not an
 * edge that touches the circle.
 */
function join(
  side: number[],
  circle: Circle,
  from: number,
  sweep: number,
  outward: 1 | -1,
  room: number,
  tolerance: number,
): void {
  const half = Math.abs(sweep) / 2;
  const outside = sweep * outward > 0;
  if (room >= 0 && half < Math.PI / 2) {
    // How far the meeting point is from the centre, and from where each edge touches.
    const reach = circle.r / Math.cos(half);
    const back = circle.r * Math.tan(half);
    if (outside ? reach - circle.r <= tolerance : back <= room) {
      onCircle(side, { x: circle.x, y: circle.y, r: reach }, from + sweep / 2);
      return;
    }
  }
  onCircle(side, circle, from);
  if (outside) arcOnto(side, circle, from, sweep, tolerance);
  onCircle(side, circle, from + sweep);
}

/**
 * The ring round a row of circles: up the left side of the line, round its
 * end, back down the right side, and round its start. Not whole numbers yet.
 *
 * Between two circles the shape is the two of them and the two straight
 * edges that touch both, or the bigger circle alone if the other is inside
 * it. So each side of the ring goes from circle to circle along those edges,
 * and at each circle from one edge to the next (`join`).
 *
 * Why one ring is enough, filled wherever it goes round a point: it goes
 * round a point once for each pair of circles whose shape holds the point,
 * less once for each circle in the middle that holds it. A circle in the
 * middle belongs to the pair before it and the pair after it, so there is
 * always one more pair than circles. That is only true while each side
 * turns, at a circle, by exactly as much as its two edges do, more than half
 * way round included. So the turn is added up from the angles, and not read
 * off the two directions, which would take the short way round.
 */
function ringAround(circles: readonly Circle[], tolerance: number): number[] {
  const ring: number[] = [];
  const first = circles[0];
  if (first === undefined) return ring;
  if (circles.length === 1) {
    onCircle(ring, first, 0);
    arcOnto(ring, first, 0, 2 * Math.PI, tolerance);
    return ring;
  }

  const pairs: Pair[] = [];
  let before = first;
  for (const circle of circles.slice(1)) {
    pairs.push(pairOf(before, circle));
    before = circle;
  }
  const start = pairs[0];
  if (start === undefined) return ring;

  // The left side is the ring itself. The right side is gathered apart, and
  // goes on the end of it the other way round.
  const right: number[] = [];
  onCircle(ring, start.from, start.left);
  onCircle(right, start.from, start.right);
  let into = start;
  for (const out of pairs.slice(1)) {
    const by = out.heading - into.heading;
    // The way the line turns here: the short way round.
    const turn = Math.atan2(Math.sin(by), Math.cos(by));
    const lean = out.lean - into.lean;
    // Each edge has a join at either end, and half of itself for each.
    const room = Math.min(into.length, out.length) / 2;
    join(ring, out.from, into.left, turn - lean, 1, room, tolerance);
    join(right, out.from, into.right, turn + lean, -1, room, tolerance);
    into = out;
  }
  onCircle(ring, into.to, into.left);
  // Round the end, from the left edge to the right one.
  arcOnto(ring, into.to, into.left, Math.PI + 2 * into.lean, tolerance);
  onCircle(right, into.to, into.right);
  for (let i = right.length - 2; i >= 0; i -= 2) ring.push(right[i] ?? 0, right[i + 1] ?? 0);
  // And round the start, from the right edge to the left one.
  arcOnto(ring, start.from, start.right, Math.PI - 2 * start.lean, tolerance);
  return ring;
}

/** How far a point is from the stretch between two others. */
function distanceToStretch(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const along = length2 === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / length2;
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/**
 * How many points of a ring are thinned together. Thinning cuts a stretch in
 * two at the point furthest from it. Where every cut leaves one long piece
 * and one short one, as on the ring of a line that turns back at every point,
 * the work is the square of the points. In a run it is the square of this
 * number at most, so the work for a ring grows with its length.
 */
const RUN = 64;

/**
 * A ring as whole numbers, with the points it can do without taken out: the
 * ones within `tolerance` of the straight line their neighbours make
 * (Ramer–Douglas–Peucker). It is thinned a run of `RUN` points at a time, and
 * the first point of every run is kept.
 */
function tidied(ring: readonly number[], tolerance: number): number[] {
  // Adding 0 turns the -0 that rounding can give into 0.
  const whole = ring.map((value) => Math.round(value) + 0);
  const count = whole.length / 2;
  const x = (i: number) => whole[2 * (i % count)] ?? 0;
  const y = (i: number) => whole[2 * (i % count) + 1] ?? 0;

  const keep = new Array<boolean>(count).fill(false);
  // Each entry is a stretch whose ends are kept and whose middle is undecided.
  // A ring has no ends to hold on to, so the last run ends on the first
  // point. A ring of one run goes all the way round, from the first point to
  // itself. That stretch has no length, and what is furthest from it is the
  // point furthest from the first: the ring is cut in two there.
  const undecided: [from: number, to: number][] = [];
  for (let from = 0; from < count; from += RUN) {
    keep[from] = true;
    undecided.push([from, Math.min(from + RUN, count)]);
  }
  for (let next = undecided.pop(); next !== undefined; next = undecided.pop()) {
    const [from, to] = next;
    let farthest = -1;
    let most = tolerance;
    for (let i = from + 1; i < to; i++) {
      const away = distanceToStretch(x(i), y(i), x(from), y(from), x(to), y(to));
      if (away > most) {
        most = away;
        farthest = i;
      }
    }
    if (farthest === -1) continue;
    keep[farthest] = true;
    undecided.push([from, farthest], [farthest, to]);
  }

  const kept: number[] = [];
  for (let i = 0; i < count; i++) {
    if (keep[i] === true) kept.push(x(i), y(i));
  }
  return kept;
}

/**
 * The outline of a brush: a closed ring of whole numbers, `x0, y0, x1, y1, …`,
 * to be joined by straight edges and filled wherever it goes round a point,
 * however many times.
 *
 * `points` is the centre line, as a line stroke has it, and `widths` has one
 * width for each point. The shape is every circle along the centre line: a
 * smooth curve through the points, with the width going evenly from one
 * point to the next. The outline stays within about a canvas unit of it.
 *
 * This is the heavy step of a line skin, and the reason a brush has a second
 * form: it runs when the skin is saved, and what is stored is the ring
 * (docs/02-sprite-format.md). It takes numbers and gives numbers, and
 * nothing in it knows what a skin is.
 *
 * The ring has at most `OUTLINE_SPEC.maxPerPoint` points for each point of
 * the line and `maxPerStroke` more. A line that turns back on itself at
 * every point would need more than that, and gets a rougher outline instead
 * of a longer one. That is what keeps the form that is drawn within a fixed
 * multiple of the form that is stored, whatever the points are.
 */
export function brushOutline(points: readonly number[], widths: readonly number[]): number[] {
  // Two points in the same place are one point, as wide as the wider.
  const centre: number[] = [];
  const wide: number[] = [];
  for (let i = 0; 2 * i + 1 < points.length; i++) {
    const x = points[2 * i] ?? 0;
    const y = points[2 * i + 1] ?? 0;
    const width = widths[i] ?? 0;
    const last = wide.length - 1;
    if (last >= 0 && centre[2 * last] === x && centre[2 * last + 1] === y) {
      wide[last] = Math.max(wide[last] ?? 0, width);
      continue;
    }
    centre.push(x, y);
    wide.push(width);
  }
  const count = wide.length;

  const circles =
    count === 1
      ? [{ x: centre[0] ?? 0, y: centre[1] ?? 0, r: (wide[0] ?? 0) / 2 }]
      : circlesAlong(centre, wide);
  const ring = ringAround(circles, OUTLINE_SPEC.tolerance);

  const most = OUTLINE_SPEC.maxPerPoint * count + OUTLINE_SPEC.maxPerStroke;
  let outline = tidied(ring, OUTLINE_SPEC.tolerance);
  // Twice as rough each time, on what the time before left. Rough enough, and
  // a run keeps its first point alone: each time leaves fewer points than the
  // last, down to the first point of the ring.
  for (let rougher = 2 * OUTLINE_SPEC.tolerance; outline.length / 2 > most; rougher *= 2) {
    outline = tidied(outline, rougher);
  }
  return outline;
}

// ---------------------------------------------------------------------------
// Motion — the pose a rig is in, part-way through a clip
// ---------------------------------------------------------------------------

/** An affine transform, as the six numbers SVG's `matrix()` takes, in its order. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/** Where every part of a rig is: the transform to draw each one with. */
export type Pose = ReadonlyMap<RigSlot, Matrix>;

/** What each channel is when nothing moves. */
const REST: Readonly<Record<Channel, number>> = { turn: 0, dx: 0, dy: 0, sx: 1, sy: 1 };

/** `inner`, and then `outer`: a part's own movement, carried by its parent's. */
function carried(outer: Matrix, inner: Matrix): Matrix {
  return [
    outer[0] * inner[0] + outer[2] * inner[1],
    outer[1] * inner[0] + outer[3] * inner[1],
    outer[0] * inner[2] + outer[2] * inner[3],
    outer[1] * inner[2] + outer[3] * inner[3],
    outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
    outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
  ];
}

/** A stretch about the pivot, then a turn about it, then a shift. */
function about(pivot: readonly [number, number], move: Readonly<Record<Channel, number>>): Matrix {
  const [px, py] = pivot;
  const angle = (move.turn * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const a = cos * move.sx;
  const b = sin * move.sx;
  const c = -sin * move.sy;
  const d = cos * move.sy;
  // The pivot is the one point that only the shift moves.
  return [a, b, c, d, px + move.dx - (a * px + c * py), py + move.dy - (b * px + d * py)];
}

/** A channel's value at a place in the clip: eased from the key before it to the key after. */
function valueAt(keys: Keys | undefined, phase: number, rest: number): number {
  if (keys === undefined) return rest;
  let atBefore: number | undefined;
  let before = rest;
  for (let i = 0; i + 1 < keys.length; i += 2) {
    const at = keys[i] ?? 0;
    const value = keys[i + 1] ?? rest;
    if (phase <= at) {
      if (atBefore === undefined) return value;
      // `phase` is past the key before and not past this one, so the two are apart.
      const along = (phase - atBefore) / (at - atBefore);
      // Slow out of one key and slow into the next: a limb that swings back
      // does not jerk as it turns round.
      const eased = (1 - Math.cos(Math.PI * along)) / 2;
      return before + (value - before) * eased;
    }
    atBefore = at;
    before = value;
  }
  return before;
}

/**
 * How far through a clip a clock has got, from 0 at the start of a pass up to
 * 1 at its end. The clip goes round: after a pass comes the next.
 *
 * For a movement that follows the clock, such as standing. A movement that
 * follows something else, such as the steps of a walk, is given its phase by
 * whoever knows that.
 */
export function phaseAt(clip: Clip, elapsedMs: number): number {
  const length = clip.durationMs;
  if (!(length > 0) || !Number.isFinite(elapsedMs)) return 0;
  return (((elapsedMs % length) + length) % length) / length;
}

/**
 * The pose a rig is in at `phase` of a clip: 0 is the start, 1 the end. A
 * phase before the start is taken for the start, and one after the end for
 * the end, because a channel keeps its first value before its first key and
 * its last value after its last.
 *
 * Like `frameAt`, it has no clock. The caller says where in the clip, from
 * whatever drives the movement, so the same function serves a figure that is
 * played, one that is stepped by hand, and a test.
 *
 * Each part gets one transform that already includes its parent's, so the
 * parts can stay side by side in the drawing, in the order they are drawn.
 */
export function poseAt(rig: Rig, clipId: ClipId, phase: number): Pose {
  return posed(rig, rig.clips[clipId].tracks, phase);
}

/**
 * The pose a rig is in off the ground: see `Rig.air` for what `phase` is. As
 * with `poseAt`, a phase outside 0 to 1 is taken for the nearer end.
 */
export function poseInAir(rig: Rig, phase: number): Pose {
  return posed(rig, rig.air, phase);
}

function posed(rig: Rig, tracks: Tracks, phase: number): Pose {
  // Not a number is not before any key, and would be read as after the last.
  const at = Number.isNaN(phase) ? 0 : phase;
  const pose = new Map<RigSlot, Matrix>();

  const place = (part: RigPart): Matrix => {
    const known = pose.get(part.slot);
    if (known !== undefined) return known;
    const track = tracks[part.slot];
    const own = about(part.pivot, {
      turn: valueAt(track?.turn, at, REST.turn),
      dx: valueAt(track?.dx, at, REST.dx),
      dy: valueAt(track?.dy, at, REST.dy),
      sx: valueAt(track?.sx, at, REST.sx),
      sy: valueAt(track?.sy, at, REST.sy),
    });
    const parent = rig.parts.find((one) => one.slot === part.parent);
    const placed = parent === undefined ? own : carried(place(parent), own);
    pose.set(part.slot, placed);
    return placed;
  };
  for (const part of rig.parts) place(part);
  return pose;
}

/** Four decimal places: enough for a turn to be smooth, and for a shift far more than enough. */
function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * A part's transform as the `transform` attribute of the `<g>` it is drawn
 * in. As with `pathD`, every value written has been through arithmetic, which
 * here is the rounding. So what comes out is the text of numbers between
 * `matrix(` and `)`, whatever went in.
 */
export function transformOf(matrix: Matrix): string {
  return `matrix(${matrix.map((value) => round4(value)).join(" ")})`;
}

// ---------------------------------------------------------------------------
// Validation — the trust boundary
// ---------------------------------------------------------------------------

declare const parsed: unique symbol;

/**
 * A value that came out of one of this package's `parse…` functions.
 *
 * To the running program it is the value itself. The mark exists only in the
 * type, and only a cast can put it there — and the two casts are the last
 * lines of `parseSkin` and `parseAppearance`. So a function that asks for a
 * `Parsed<Skin>` cannot be handed a request body, a `Skin` built by hand, or
 * one that came from anywhere but the boundary: that is a type error.
 *
 * "Nothing is stored that did not go through `parseSkin`" was a rule about
 * how callers behave. With this it is a fact about what compiles. And since
 * the mark stays on the value, nothing downstream needs to check again in
 * order to be sure.
 */
export type Parsed<T> = T & { readonly [parsed]: true };

export type SkinError =
  /** Wrong type or wrong shape. `at` is a path into the input, for the message. */
  | { kind: "malformed"; at: string }
  | { kind: "too_large"; bytes: number; max: number }
  | { kind: "too_many"; what: string; got: number; max: number }
  | { kind: "bad_cell_count"; slot: PartSlot; frame: number; got: number }
  | { kind: "bad_palette_id"; id: string }
  | { kind: "duplicate_palette_id"; id: string }
  | { kind: "bad_hex"; hex: string }
  | { kind: "bad_palette_index"; slot: PartSlot; frame: number; index: number }
  /** A stroke's colour is not in the palette. `stroke` is its place in the part. */
  | { kind: "bad_stroke_colour"; slot: RigSlot; stroke: number; index: number }
  /** `got` numbers do not make whole points, or whole dots, or too few of them to draw. */
  | { kind: "bad_point_count"; slot: RigSlot; stroke: number; got: number }
  | { kind: "missing_slot"; slot: PartSlot | RigSlot };

const PART_SLOT_SET: ReadonlySet<string> = new Set(PART_SLOTS);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/**
 * Validates untrusted input and returns a Skin. This is the only place user
 * input becomes a Skin, so it is also the security boundary — nothing
 * downstream re-checks.
 *
 * The returned Skin is rebuilt field by field rather than cast or spread, so
 * properties the caller did not ask about cannot ride along into storage.
 */
export function parseSkin(input: unknown): Result<Parsed<Skin>, SkinError> {
  // Size first, on the canonical serialization — that is what actually gets
  // stored, and it bounds every loop below.
  const json: string | undefined = safeStringify(input);
  if (json === undefined) return err({ kind: "malformed", at: "$" });
  const bytes = utf8ByteLength(json);
  if (bytes > SKIN_SPEC.maxBytes) {
    return err({ kind: "too_large", bytes, max: SKIN_SPEC.maxBytes });
  }

  if (!isObject(input)) return err({ kind: "malformed", at: "$" });
  // The version decides which of the two shapes the rest has to be.
  if (input.formatVersion !== 1 && input.formatVersion !== 2) {
    return err({ kind: "malformed", at: "$.formatVersion" });
  }

  const skin = input.formatVersion === 1 ? parseDotSkin(input) : parseLineSkin(input);
  if (!skin.ok) return skin;
  // The one place a Skin is marked as parsed.
  return ok(skin.value as Parsed<Skin>);
}

function parseName(raw: unknown): Result<string, SkinError> {
  if (typeof raw !== "string" || raw.length === 0) {
    return err({ kind: "malformed", at: "$.name" });
  }
  if (raw.length > SKIN_SPEC.maxNameLength) {
    return err({ kind: "too_many", what: "name", got: raw.length, max: SKIN_SPEC.maxNameLength });
  }
  return ok(raw);
}

function parseDotSkin(input: Record<string, unknown>): Result<DotSkin, SkinError> {
  const name = parseName(input.name);
  if (!name.ok) return name;

  const palette = parsePalette(input.palette);
  if (!palette.ok) return palette;

  const parts = parseParts(input.parts, palette.value.length);
  if (!parts.ok) return parts;

  return ok({ formatVersion: 1, name: name.value, palette: palette.value, parts: parts.value });
}

/** Not `in`: that would find "constructor" on the table as well. */
function isRigId(value: unknown): value is RigId {
  return typeof value === "string" && Object.hasOwn(RIGS, value);
}

function parseLineSkin(input: Record<string, unknown>): Result<LineSkin, SkinError> {
  const name = parseName(input.name);
  if (!name.ok) return name;

  const rig = input.rig;
  if (!isRigId(rig)) return err({ kind: "malformed", at: "$.rig" });

  const palette = parsePalette(input.palette);
  if (!palette.ok) return palette;

  const parts = parseLineParts(input.parts, RIGS[rig], palette.value.length);
  if (!parts.ok) return parts;

  return ok({
    formatVersion: 2,
    name: name.value,
    rig,
    palette: palette.value,
    parts: parts.value,
  });
}

/**
 * UTF-8 byte length, counted by hand rather than with `TextEncoder`.
 *
 * This package is imported by the API, both SPAs and the editor, and assumes
 * nothing beyond the language itself — no Node globals, no DOM. One small
 * function is a cheaper price than an ambient dependency in the one package
 * that everything else depends on.
 */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        // A surrogate pair is one code point, and four bytes rather than six.
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** `JSON.stringify` throws on cycles and BigInt, and returns undefined for undefined. */
function safeStringify(input: unknown): string | undefined {
  try {
    return JSON.stringify(input);
  } catch {
    return undefined;
  }
}

function parsePalette(raw: unknown): Result<PaletteEntry[], SkinError> {
  if (!Array.isArray(raw) || raw.length === 0) return err({ kind: "malformed", at: "$.palette" });
  if (raw.length > SKIN_SPEC.maxPaletteEntries) {
    return err({
      kind: "too_many",
      what: "palette",
      got: raw.length,
      max: SKIN_SPEC.maxPaletteEntries,
    });
  }

  const palette: PaletteEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const entry: unknown = raw[i];
    if (!isObject(entry)) return err({ kind: "malformed", at: `$.palette[${i}]` });

    const { id, hex } = entry;
    if (typeof id !== "string") return err({ kind: "malformed", at: `$.palette[${i}].id` });
    if (!SKIN_SPEC.paletteIdPattern.test(id)) return err({ kind: "bad_palette_id", id });
    // Ids address colours from outside the skin (`--c-<id>`), so a duplicate
    // would make "recolour the hair" ambiguous.
    if (seen.has(id)) return err({ kind: "duplicate_palette_id", id });

    if (typeof hex !== "string") return err({ kind: "malformed", at: `$.palette[${i}].hex` });
    if (!SKIN_SPEC.hexPattern.test(hex)) return err({ kind: "bad_hex", hex });

    seen.add(id);
    palette.push({ id, hex });
  }
  return ok(palette);
}

function parseParts(raw: unknown, paletteSize: number): Result<Part[], SkinError> {
  if (!Array.isArray(raw)) return err({ kind: "malformed", at: "$.parts" });
  if (raw.length > PART_SLOTS.length) {
    return err({ kind: "too_many", what: "parts", got: raw.length, max: PART_SLOTS.length });
  }

  const bySlot = new Map<PartSlot, Part>();
  for (let i = 0; i < raw.length; i++) {
    const part: unknown = raw[i];
    if (!isObject(part)) return err({ kind: "malformed", at: `$.parts[${i}]` });

    const slot = part.slot;
    if (typeof slot !== "string" || !PART_SLOT_SET.has(slot)) {
      return err({ kind: "malformed", at: `$.parts[${i}].slot` });
    }
    const known = slot as PartSlot;
    if (bySlot.has(known)) return err({ kind: "malformed", at: `$.parts[${i}].slot` });

    const frames = parseFrames(part.frames, known, paletteSize, `$.parts[${i}]`);
    if (!frames.ok) return frames;
    bySlot.set(known, { slot: known, frames: frames.value });
  }

  // Rebuilt in PART_SLOTS order, not the order they arrived in: the array order
  // *is* the draw order, so leaving it to the client would let a skin put its
  // hair behind the body.
  const parts: Part[] = [];
  for (const slot of PART_SLOTS) {
    const part = bySlot.get(slot);
    if (part === undefined) return err({ kind: "missing_slot", slot });
    parts.push(part);
  }
  return ok(parts);
}

function parseFrames(
  raw: unknown,
  slot: PartSlot,
  paletteSize: number,
  path: string,
): Result<Frame[], SkinError> {
  if (!Array.isArray(raw) || raw.length === 0) {
    return err({ kind: "malformed", at: `${path}.frames` });
  }
  if (raw.length > SKIN_SPEC.maxFramesPerPart) {
    return err({
      kind: "too_many",
      what: `${path}.frames`,
      got: raw.length,
      max: SKIN_SPEC.maxFramesPerPart,
    });
  }

  const frames: Frame[] = [];
  for (let f = 0; f < raw.length; f++) {
    const frame: unknown = raw[f];
    const at = `${path}.frames[${f}]`;
    if (!isObject(frame)) return err({ kind: "malformed", at });

    const durationMs = frame.durationMs;
    if (!isInt(durationMs) || durationMs <= 0 || durationMs > SKIN_SPEC.maxFrameDurationMs) {
      return err({ kind: "malformed", at: `${at}.durationMs` });
    }

    const cells = parseCells(frame.cells, slot, f, paletteSize, at);
    if (!cells.ok) return cells;
    frames.push({ durationMs, cells: cells.value });
  }
  return ok(frames);
}

function parseCells(
  raw: unknown,
  slot: PartSlot,
  frame: number,
  paletteSize: number,
  path: string,
): Result<[number, number][], SkinError> {
  if (!Array.isArray(raw)) return err({ kind: "malformed", at: `${path}.cells` });

  const cells: [number, number][] = [];
  let total = 0;
  for (let c = 0; c < raw.length; c++) {
    const run: unknown = raw[c];
    const at = `${path}.cells[${c}]`;
    if (!Array.isArray(run) || run.length !== 2) return err({ kind: "malformed", at });

    const [paletteIndex, runLength] = run as [unknown, unknown];
    if (!isInt(paletteIndex) || paletteIndex < 0) return err({ kind: "malformed", at: `${at}[0]` });
    // 0 is transparent and n is palette[n - 1], so paletteSize itself is in range.
    if (paletteIndex > paletteSize) {
      return err({ kind: "bad_palette_index", slot, frame, index: paletteIndex });
    }
    if (!isInt(runLength) || runLength <= 0) return err({ kind: "malformed", at: `${at}[1]` });

    total += runLength;
    cells.push([paletteIndex, runLength]);
  }

  // The one equality that pins the canvas to 16×16.
  if (total !== CELLS_PER_FRAME) return err({ kind: "bad_cell_count", slot, frame, got: total });
  return ok(cells);
}

function parseLineParts(
  raw: unknown,
  rig: Rig,
  paletteSize: number,
): Result<LinePart[], SkinError> {
  if (!Array.isArray(raw)) return err({ kind: "malformed", at: "$.parts" });
  if (raw.length > rig.parts.length) {
    return err({ kind: "too_many", what: "parts", got: raw.length, max: rig.parts.length });
  }

  const bySlot = new Map<RigSlot, LinePart>();
  for (let i = 0; i < raw.length; i++) {
    const part: unknown = raw[i];
    if (!isObject(part)) return err({ kind: "malformed", at: `$.parts[${i}]` });

    // A part of this rig, and not one that was already given.
    const slot = rig.parts.find((known) => known.slot === part.slot)?.slot;
    if (slot === undefined || bySlot.has(slot)) {
      return err({ kind: "malformed", at: `$.parts[${i}].slot` });
    }

    const strokes = parseStrokes(part.strokes, slot, rig.canvasSize, paletteSize, `$.parts[${i}]`);
    if (!strokes.ok) return strokes;
    bySlot.set(slot, { slot, strokes: strokes.value });
  }

  // Rebuilt in the rig's order, for the reason `parseParts` uses PART_SLOTS
  // order: the array order is the draw order, and that belongs to the rig.
  const parts: LinePart[] = [];
  for (const { slot } of rig.parts) {
    const part = bySlot.get(slot);
    if (part === undefined) return err({ kind: "missing_slot", slot });
    parts.push(part);
  }
  return ok(parts);
}

function parseStrokes(
  raw: unknown,
  slot: RigSlot,
  canvasSize: number,
  paletteSize: number,
  path: string,
): Result<Stroke[], SkinError> {
  if (!Array.isArray(raw)) return err({ kind: "malformed", at: `${path}.strokes` });

  const strokes: Stroke[] = [];
  // The squares of the grid that dots have been put on so far, on this part.
  const dotted = new Set<number>();
  for (let s = 0; s < raw.length; s++) {
    const stroke: unknown = raw[s];
    const at = `${path}.strokes[${s}]`;
    if (!isObject(stroke)) return err({ kind: "malformed", at });

    const kind = stroke.kind;
    if (kind !== "line" && kind !== "fill" && kind !== "dots" && kind !== "brush") {
      return err({ kind: "malformed", at: `${at}.kind` });
    }

    const colour = stroke.colour;
    if (!isInt(colour)) return err({ kind: "malformed", at: `${at}.colour` });
    // n is palette[n - 1], as for a cell, but there is no transparent line.
    if (colour < 1 || colour > paletteSize) {
      return err({ kind: "bad_stroke_colour", slot, stroke: s, index: colour });
    }

    if (kind === "dots") {
      const cells = parseDots(stroke.cells, `${at}.cells`);
      if (!cells.ok) return cells;
      // A column and a row for each dot, and at least one dot: a stroke that
      // paints nothing is simply not in the list.
      const count = cells.value.length;
      if (count % 2 !== 0 || count < 2) {
        return err({ kind: "bad_point_count", slot, stroke: s, got: count });
      }
      // A square is one colour, so it is on a part once. Under another dot it
      // would never show, and with it a part could hold more to draw than
      // the grid has squares.
      for (let c = 0; c < count; c += 2) {
        const x = cells.value[c] ?? 0;
        const y = cells.value[c + 1] ?? 0;
        const square = y * LINE_SPEC.dotsPerSide + x;
        if (dotted.has(square)) return err({ kind: "malformed", at: `${at}.cells[${c}]` });
        dotted.add(square);
      }
      strokes.push({ kind, colour, cells: cells.value });
      continue;
    }

    const points = parsePoints(stroke.points, canvasSize, `${at}.points`);
    if (!points.ok) return points;
    // A line can be a single point, which is a dot. A fill has to enclose something.
    const fewest = kind === "fill" ? 3 : 1;
    const got = points.value.length;
    if (got % 2 !== 0 || got < fewest * 2) {
      return err({ kind: "bad_point_count", slot, stroke: s, got });
    }

    if (kind === "fill") {
      strokes.push({ kind, colour, points: points.value });
      continue;
    }

    if (kind === "brush") {
      const widths = parseWidths(stroke.widths, `${at}.widths`);
      if (!widths.ok) return widths;
      // One width for each point. Without this, a width could be left over,
      // or a point could have none.
      if (widths.value.length !== got / 2) return err({ kind: "malformed", at: `${at}.widths` });
      strokes.push({ kind, colour, points: points.value, widths: widths.value });
      continue;
    }

    if (!isWidth(stroke.width)) return err({ kind: "malformed", at: `${at}.width` });
    strokes.push({ kind, colour, width: stroke.width, points: points.value });
  }
  return ok(strokes);
}

/** How wide a line can be: a whole number of canvas units, from 1 to `maxStrokeWidth`. */
function isWidth(value: unknown): value is number {
  return isInt(value) && value >= 1 && value <= LINE_SPEC.maxStrokeWidth;
}

function parseWidths(raw: unknown, path: string): Result<number[], SkinError> {
  if (!Array.isArray(raw)) return err({ kind: "malformed", at: path });

  const widths: number[] = [];
  for (let w = 0; w < raw.length; w++) {
    const value: unknown = raw[w];
    // The same limits as the one width of a line. These are what the outline
    // is worked out from, so a string here would be arithmetic on a string.
    if (!isWidth(value)) return err({ kind: "malformed", at: `${path}[${w}]` });
    widths.push(value);
  }
  return ok(widths);
}

function parsePoints(raw: unknown, canvasSize: number, path: string): Result<number[], SkinError> {
  if (!Array.isArray(raw)) return err({ kind: "malformed", at: path });

  const points: number[] = [];
  for (let p = 0; p < raw.length; p++) {
    const value: unknown = raw[p];
    // Whole numbers on the canvas. This is the check that keeps a string out
    // of what `pathD` reads.
    if (!isInt(value) || value < 0 || value > canvasSize) {
      return err({ kind: "malformed", at: `${path}[${p}]` });
    }
    points.push(value);
  }
  return ok(points);
}

function parseDots(raw: unknown, path: string): Result<number[], SkinError> {
  if (!Array.isArray(raw)) return err({ kind: "malformed", at: path });

  const cells: number[] = [];
  for (let c = 0; c < raw.length; c++) {
    const value: unknown = raw[c];
    // A column or a row of the grid, counted from 0. Whole numbers again:
    // they are multiplied into the `x` and `y` of a `<rect>`.
    if (!isInt(value) || value < 0 || value >= LINE_SPEC.dotsPerSide) {
      return err({ kind: "malformed", at: `${path}[${c}]` });
    }
    cells.push(value);
  }
  return ok(cells);
}

// ---------------------------------------------------------------------------
// Derivation — run once at write time, never on the read path
// ---------------------------------------------------------------------------

/** A line or a fill: a stroke that is drawn from its points, as they are. */
function isDrawnAsItIs(stroke: Stroke): stroke is Exclude<Stroke, { kind: "dots" | "brush" }> {
  return stroke.kind !== "dots" && stroke.kind !== "brush";
}

/**
 * The rectangles a stroke of dots is drawn as, in canvas units: its cells
 * with neighbours merged, the way `toRects` merges the cells of a dot skin.
 *
 * A cell that is not on the grid is left out rather than thrown on: cells
 * that came through `parseSkin` are all on it, and one that is not is a
 * caller's bug, not untrusted input.
 */
function dotRects(cells: readonly number[], rig: Rig): DotRect[] {
  const side = LINE_SPEC.dotsPerSide;
  const unit = rig.canvasSize / side;
  const grid = new Array<number>(side * side).fill(0);
  for (let i = 0; i < cells.length; i += 2) {
    const x = cells[i];
    const y = cells[i + 1];
    if (!isInt(x) || !isInt(y) || x < 0 || y < 0 || x >= side || y >= side) continue;
    grid[y * side + x] = 1;
  }
  const rects: DotRect[] = [];
  for (const [x, y, w, h] of toRects(grid, side)) {
    rects.push([x * unit, y * unit, w * unit, h * unit]);
  }
  return rects;
}

/**
 * The strokes of one part, as they are drawn. A part with only lines and
 * fills on it is drawn from the very list it has, so nothing is copied for it.
 */
function strokesAsDrawn(strokes: readonly Stroke[], rig: Rig): readonly RenderableStroke[] {
  if (strokes.every(isDrawnAsItIs)) return strokes;
  return strokes.map((stroke): RenderableStroke => {
    if (isDrawnAsItIs(stroke)) return stroke;
    if (stroke.kind === "brush") {
      const outline = brushOutline(stroke.points, stroke.widths);
      return { kind: "brush", colour: stroke.colour, outline };
    }
    return { kind: "dots", colour: stroke.colour, rects: dotRects(stroke.cells, rig) };
  });
}

/**
 * The form a skin is drawn from.
 *
 * For a dot skin this expands the run-length cells and merges same-coloured
 * neighbours into rects, which is the expensive step and the reason the result
 * is stored. For a line skin there is nothing to work out for its lines and
 * fills: they are the strokes, without the name. Its dots are merged into
 * rects as a dot skin's cells are, and its brushes are turned into their
 * outlines.
 */
export function toRenderable(skin: DotSkin): RenderableDotSkin;
export function toRenderable(skin: LineSkin): RenderableLineSkin;
export function toRenderable(skin: Skin): RenderableSkin;
export function toRenderable(skin: Skin): RenderableSkin {
  if (skin.formatVersion === 2) {
    const rig = RIGS[skin.rig];
    return {
      formatVersion: 2,
      rig: skin.rig,
      palette: skin.palette.map((entry) => ({ id: entry.id, hex: entry.hex })),
      parts: skin.parts.map((part) => ({
        slot: part.slot,
        strokes: strokesAsDrawn(part.strokes, rig),
      })),
    };
  }
  return {
    formatVersion: 1,
    palette: skin.palette.map((entry) => ({ id: entry.id, hex: entry.hex })),
    parts: skin.parts.map((part) => ({
      slot: part.slot,
      frames: part.frames.map((frame) => ({
        durationMs: frame.durationMs,
        rects: toRects(expandFrame(frame), SKIN_SPEC.canvasSize),
      })),
    })),
  };
}

// ---------------------------------------------------------------------------
// Appearances — how skins are worn
// ---------------------------------------------------------------------------

/**
 * What a character looks like, as a recipe over skins that already exist:
 * which skin is worn, which slots are taken from another skin instead, and
 * which colours are worn in place of the drawn ones.
 *
 * It holds identifiers and colours and nothing else. Dyeing the hair adds one
 * entry here; no skin is copied, and no drawing is stored a second time
 * (docs/03-data-model.md).
 */
export interface Appearance {
  /** The skin that is worn. Every slot comes from it unless `parts` says otherwise. */
  skinId: string;
  /** Slots drawn from another skin instead: slot → that skin's id. */
  parts: Partial<Record<PartSlot, string>>;
  /**
   * Colours worn in place of the drawn ones — a small palette laid over the
   * skins' own. An id here is a role ("hair"), not a place in one skin's
   * palette: it recolours every part of the look that was painted with that
   * id, whichever skin the part came from.
   *
   * A list of entries rather than an object keyed by id, like a skin's
   * palette. Ids are chosen by users, and "constructor" is a valid one; on an
   * object it would be found on every lookup, set or not.
   */
  colours: PaletteEntry[];
}

export const APPEARANCE_SPEC = {
  /** As many colours as a single skin can have. */
  maxColours: SKIN_SPEC.maxPaletteEntries,
  /** Skin ids are the server's own. This only bounds the string that is looked up. */
  maxSkinIdLength: 64,
} as const;

export type AppearanceError =
  /** Wrong type or wrong shape. `at` is a path into the input, as in `SkinError`. */
  | { kind: "malformed"; at: string }
  | { kind: "too_many"; what: string; got: number; max: number }
  | { kind: "bad_palette_id"; id: string }
  | { kind: "duplicate_palette_id"; id: string }
  | { kind: "bad_hex"; hex: string };

function isSkinId(value: unknown): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= APPEARANCE_SPEC.maxSkinIdLength
  );
}

/**
 * Validates untrusted input and returns an Appearance. The second trust
 * boundary in this package, and it is here for the same reason as the first:
 * a colour's id becomes the name of a CSS custom property and its hex becomes
 * that property's value, so both are held to exactly the patterns a skin's
 * palette is held to.
 *
 * What this cannot decide is whether the skins it names exist, or whether the
 * look has the colours it recolours. Both depend on what is stored, and are
 * the caller's to check.
 *
 * As with `parseSkin`, the result is rebuilt field by field, so nothing the
 * validator did not look at can ride along into storage.
 */
export function parseAppearance(input: unknown): Result<Parsed<Appearance>, AppearanceError> {
  if (!isObject(input)) return err({ kind: "malformed", at: "$" });

  const skinId = input.skinId;
  if (!isSkinId(skinId)) return err({ kind: "malformed", at: "$.skinId" });

  const rawParts = input.parts;
  if (!isObject(rawParts)) return err({ kind: "malformed", at: "$.parts" });
  for (const key of Object.keys(rawParts)) {
    if (!PART_SLOT_SET.has(key)) return err({ kind: "malformed", at: "$.parts" });
  }
  const parts: Partial<Record<PartSlot, string>> = {};
  for (const slot of PART_SLOTS) {
    const from = rawParts[slot];
    if (from === undefined) continue;
    if (!isSkinId(from)) return err({ kind: "malformed", at: `$.parts.${slot}` });
    // "The hair of the skin that is worn anyway" says nothing, so it is not
    // kept: one look has one way of being written down.
    if (from !== skinId) parts[slot] = from;
  }

  const rawColours = input.colours;
  if (!Array.isArray(rawColours)) return err({ kind: "malformed", at: "$.colours" });
  if (rawColours.length > APPEARANCE_SPEC.maxColours) {
    return err({
      kind: "too_many",
      what: "colours",
      got: rawColours.length,
      max: APPEARANCE_SPEC.maxColours,
    });
  }
  const colours: PaletteEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawColours.length; i++) {
    const entry: unknown = rawColours[i];
    if (!isObject(entry)) return err({ kind: "malformed", at: `$.colours[${i}]` });

    const { id, hex } = entry;
    if (typeof id !== "string") return err({ kind: "malformed", at: `$.colours[${i}].id` });
    if (!SKIN_SPEC.paletteIdPattern.test(id)) return err({ kind: "bad_palette_id", id });
    if (seen.has(id)) return err({ kind: "duplicate_palette_id", id });

    if (typeof hex !== "string") return err({ kind: "malformed", at: `$.colours[${i}].hex` });
    if (!SKIN_SPEC.hexPattern.test(hex)) return err({ kind: "bad_hex", hex });

    seen.add(id);
    colours.push({ id, hex });
  }

  const appearance: Appearance = { skinId, parts, colours };
  // The one place an Appearance is marked as parsed.
  return ok(appearance as Parsed<Appearance>);
}

/** The skins a recipe names, each once: the worn one first, then the parts' in draw order. */
export function skinsNamedBy(appearance: Pick<Appearance, "skinId" | "parts">): string[] {
  const ids = [appearance.skinId];
  for (const slot of PART_SLOTS) {
    const from = appearance.parts[slot];
    if (from !== undefined && !ids.includes(from)) ids.push(from);
  }
  return ids;
}

/**
 * Whether a part of `from` can be worn on `worn`.
 *
 * Parts line up only when both skins were drawn to the same specification
 * (docs/02-sprite-format.md §スキン規格). Today that means both are dot
 * skins: a line skin is worn whole, and gives no part to anything else. The
 * server refuses a recipe that asks for more, the dressing screen does not
 * offer it, and `composeAppearance` does not draw it. All three ask here.
 */
export function partsFit(worn: RenderableSkin, from: RenderableSkin): boolean {
  return worn.formatVersion === 1 && from.formatVersion === 1;
}

/**
 * Puts a look together: every slot from the worn skin, except the slots the
 * recipe takes from another.
 *
 * The result is an ordinary RenderableSkin, so whatever draws a skin draws a
 * look. Each part keeps its own frames and timings. The palettes of the skins
 * that contribute are laid end to end and the parts' colour numbers shifted to
 * match — which means the same id can appear twice, once per skin, each with
 * the colour that skin was drawn in.
 *
 * The recipe's colours are not applied here. They stay CSS variables, set
 * wherever the look is drawn, which is why a recolour never touches data.
 *
 * `skins` holds the render-ready form of the skins the recipe names. A slot
 * whose skin is missing, or whose skin's parts do not fit the worn one
 * (`partsFit`), falls back to the worn skin's own part. If the worn skin
 * itself is missing there is nothing to draw, and the answer is undefined.
 */
export function composeAppearance(
  appearance: Pick<Appearance, "skinId" | "parts">,
  skins: ReadonlyMap<string, RenderableSkin>,
): RenderableSkin | undefined {
  const worn = skins.get(appearance.skinId);
  if (worn === undefined) return undefined;
  // A line skin is worn whole: there is nothing to put together.
  if (worn.formatVersion !== 1) return worn;

  const palette: PaletteEntry[] = [];
  /** Where each contributing skin's palette starts in the combined one. */
  const offsets = new Map<RenderableDotSkin, number>();
  const parts: RenderableDotSkin["parts"] = [];

  // PART_SLOTS order, back to front: the draw order is part of the format, not
  // something a recipe gets to choose.
  for (const slot of PART_SLOTS) {
    const from = appearance.parts[slot];
    const named = from === undefined ? undefined : skins.get(from);
    const source = named !== undefined && named.formatVersion === 1 ? named : worn;
    const part = source.parts.find((candidate) => candidate.slot === slot);
    if (part === undefined) continue;

    let offset = offsets.get(source);
    if (offset === undefined) {
      offset = palette.length;
      offsets.set(source, offset);
      for (const entry of source.palette) palette.push({ id: entry.id, hex: entry.hex });
    }
    const shift = offset;
    parts.push({
      slot,
      frames: part.frames.map((frame) => ({
        durationMs: frame.durationMs,
        rects: frame.rects.map(([x, y, w, h, index]): Rect => [x, y, w, h, index + shift]),
      })),
    });
  }
  return { formatVersion: 1, palette, parts };
}

/**
 * The colours something is actually painted with, one entry per id: what a
 * recolour can name, and what a screen can offer to recolour.
 *
 * A palette entry no cell and no stroke uses is left out — recolouring it
 * would change nothing. Where two skins in a look share an id, the first
 * one's colour stands for it.
 */
export function coloursOf(skin: RenderableSkin): PaletteEntry[] {
  const used = new Set<number>();
  if (skin.formatVersion === 2) {
    for (const part of skin.parts) {
      for (const stroke of part.strokes) used.add(stroke.colour);
    }
  } else {
    for (const part of skin.parts) {
      for (const frame of part.frames) {
        for (const rect of frame.rects) used.add(rect[4]);
      }
    }
  }

  const colours: PaletteEntry[] = [];
  const seen = new Set<string>();
  skin.palette.forEach((entry, i) => {
    if (!used.has(i + 1) || seen.has(entry.id)) return;
    seen.add(entry.id);
    colours.push({ id: entry.id, hex: entry.hex });
  });
  return colours;
}

// ---------------------------------------------------------------------------
// Playback — which frame is on screen at a given time
// ---------------------------------------------------------------------------

/**
 * The index of the frame that is showing `elapsedMs` after a looping timeline
 * started.
 *
 * Takes anything with a `durationMs`, so it serves the editable frames and the
 * render-ready ones alike. Pure on purpose: the clock belongs to whoever is
 * drawing, and this only answers "given that time, which frame".
 *
 * Total for any input: an empty timeline, or one whose durations add up to
 * nothing, answers 0, and so does a time that is not a number.
 */
export function frameAt(
  frames: ReadonlyArray<{ readonly durationMs: number }>,
  elapsedMs: number,
): number {
  let total = 0;
  for (const frame of frames) total += Math.max(0, frame.durationMs);
  if (total <= 0 || !Number.isFinite(elapsedMs)) return 0;

  // Wrapped into [0, total), for times before the start as well as after it.
  let remaining = ((elapsedMs % total) + total) % total;
  for (let i = 0; i < frames.length; i++) {
    const duration = Math.max(0, frames[i]?.durationMs ?? 0);
    if (remaining < duration) return i;
    remaining -= duration;
  }
  // Only floating-point dust gets here; the end of the loop is the last frame.
  return frames.length - 1;
}
