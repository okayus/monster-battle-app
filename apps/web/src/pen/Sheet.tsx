/**
 * The sheet that is drawn on: one part of the rig at a time, with a pen, a
 * mouse or a finger.
 *
 * Four layers, from the bottom: where the parts go (the rig's guides, and
 * the grid of the dots while the pointer works a square at a time), the other
 * parts drawn faintly, the part being drawn on, and the surface that takes
 * the pointer and shows what is under it. What has been drawn is put there by `<Sprite>`, the
 * component that draws the skin once it is saved. The line, the brush or the
 * dots under the pen are not a stroke yet, and are drawn here.
 *
 * Nothing here is a picture or markup: the guides, the grid, the line, the
 * outlines of the brush and the dots are elements made from numbers, the same
 * way a sprite's are (docs/02-sprite-format.md).
 */

import { useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";

import { LINE_SPEC, RIGS, pathD } from "@mba/sprite";
import type { RenderableLineSkin, RigGuide, RigSlot } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import { outlinesInPieces, saysHowHard, trailFor, trailTo } from "./model.js";
import type { Tool, Trail } from "./model.js";

const frame: CSSProperties = {
  position: "relative",
  // Up to this wide, and as wide as the window has room for beside the page's
  // own edges. Not a share of the column it is in: that is as wide as its
  // widest row of buttons, and a monster has fewer parts than a person.
  width: "min(32rem, 100vw - 5rem)",
  maxWidth: "100%",
  aspectRatio: "1",
  border: "1px solid #888",
  background: "#ffffff",
};

// Each layer's <svg> has a viewBox and no size of its own, so it fills this box.
const layer: CSSProperties = {
  position: "absolute",
  inset: 0,
  // The layers are only there to be looked at; the pointer belongs to the surface.
  pointerEvents: "none",
  lineHeight: 0,
};

const ghostLayer: CSSProperties = { ...layer, opacity: 0.35 };

const surface: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  // A finger on the sheet draws; it does not scroll the page.
  touchAction: "none",
  // And a drag that leaves the sheet does not select the text around it.
  userSelect: "none",
};

/** How near the eraser has to come to a stroke, in pixels of the screen. */
const ERASER_REACH_PX = 10;

const GUIDE = "#e9edf0";
const GUIDE_OF_THIS_PART = "#cfe1f5";
const GRID = "#d3dae0";
const PIVOT = "#6f9fd8";
/** How large the mark on a part's pivot is, in canvas units. */
const PIVOT_RADIUS = 12;

/** Where one part goes, as the shape the rig gives for it. */
function Guide({ guide, paint }: { guide: RigGuide; paint: string }) {
  if (guide.shape === "ellipse") {
    return <ellipse cx={guide.cx} cy={guide.cy} rx={guide.rx} ry={guide.ry} fill={paint} />;
  }
  if (guide.shape === "box") {
    return (
      <rect x={guide.x} y={guide.y} width={guide.w} height={guide.h} rx={guide.r} fill={paint} />
    );
  }
  return (
    <line
      x1={guide.x1}
      y1={guide.y1}
      x2={guide.x2}
      y2={guide.y2}
      stroke={paint}
      strokeWidth={guide.r * 2}
      strokeLinecap="round"
    />
  );
}

/** The grid the dots are on: where one dot ends and the next begins. */
function Grid({ canvasSize, dotSize }: { canvasSize: number; dotSize: number }) {
  const between = Array.from({ length: LINE_SPEC.dotsPerSide - 1 }, (_, i) => (i + 1) * dotSize);
  return (
    <g data-grid stroke={GRID} strokeWidth={2}>
      {between.map((at) => (
        <line key={`x${at}`} x1={at} y1={0} x2={at} y2={canvasSize} />
      ))}
      {between.map((at) => (
        <line key={`y${at}`} x1={0} y1={at} x2={canvasSize} y2={at} />
      ))}
    </g>
  );
}

/**
 * The dots the pointer has been on since it went down, as squares of the
 * grid. Under the dot pen they are in the colour they will be. Under the
 * eraser they are marked as about to go: what is there is cleared when the
 * eraser is lifted.
 */
function DotsUnderPen({
  cells,
  dotSize,
  paint,
  clearing,
}: {
  cells: readonly number[];
  dotSize: number;
  paint: string;
  clearing: boolean;
}) {
  const squares = Array.from({ length: Math.floor(cells.length / 2) }, (_, i) => (
    <rect
      key={i}
      x={(cells[2 * i] ?? 0) * dotSize}
      y={(cells[2 * i + 1] ?? 0) * dotSize}
      width={dotSize}
      height={dotSize}
    />
  ));
  if (clearing) {
    return (
      <g data-under-pen fill="#ffffff" fillOpacity={0.7} stroke="#888" strokeWidth={2}>
        {squares}
      </g>
    );
  }
  return (
    <g data-under-pen fill={paint} shapeRendering="crispEdges">
      {squares}
    </g>
  );
}

/** What is under the pen: the trail it is leaving, and what shows it. */
interface UnderPen {
  trail: Trail;
  /** The outlines that show a brush, as `outlinesInPieces` makes them. None for any other trail. */
  pieces: readonly (readonly number[])[];
}

/**
 * The top layer: it takes the pointer, and draws the trail the pen is
 * leaving: a line, a brush, or the dots it has been on.
 *
 * The trail is kept here and nowhere above. It changes as often as the pen
 * reports, and everything above only needs to hear of it once: when the pen
 * is lifted. So a move redraws this one element, not the drawing under it.
 */
function Surface({
  canvasSize,
  dotSize,
  tool,
  paint,
  width,
  clearsDots,
  onDraw,
  onBrush,
  onDots,
  onErase,
}: {
  canvasSize: number;
  /** How wide a dot is, in canvas units. */
  dotSize: number;
  tool: Tool;
  paint: string;
  width: number;
  /** Whether the part being drawn on has dots for the eraser to clear. */
  clearsDots: boolean;
  onDraw: (line: readonly number[]) => void;
  onBrush: (points: readonly number[], widths: readonly number[]) => void;
  onDots: (cells: readonly number[]) => void;
  onErase: (x: number, y: number, reach: number) => void;
}) {
  const [under, setUnder] = useState<UnderPen | null>(null);
  // What is under the pen as of the last pointer event. `under` is the same
  // thing one render later, and lifting the pen must not lose the moves in
  // between.
  const latest = useRef<UnderPen | null>(null);
  /** The pointer that is drawing. A second finger put down meanwhile is not. */
  const drawing = useRef<number | null>(null);
  const penSeen = useRef(false);

  const erase = (box: DOMRect, clientX: number, clientY: number) => {
    const scale = canvasSize / box.width;
    onErase((clientX - box.left) * scale, (clientY - box.top) * scale, ERASER_REACH_PX * scale);
  };

  /** What is under the pen, with its trail carried on through each of these places in turn. */
  const carriedOn = (
    from: UnderPen,
    box: DOMRect,
    places: readonly { clientX: number; clientY: number; pressure: number }[],
  ): UnderPen => {
    let trail = from.trail;
    for (const { clientX, clientY, pressure } of places) {
      const x = ((clientX - box.left) / box.width) * canvasSize;
      const y = ((clientY - box.top) / box.height) * canvasSize;
      trail = trailTo(trail, x, y, canvasSize, pressure, width);
    }
    if (trail === from.trail) return from;
    if (trail.kind !== "brush") return { trail, pieces: from.pieces };
    // Once for all the places of a move, not once for each of them.
    return { trail, pieces: outlinesInPieces(trail.points, trail.widths, from.pieces) };
  };

  const down = (event: PointerEvent<SVGSVGElement>) => {
    // The primary button, a finger, or a pen's tip.
    if (event.button !== 0 || drawing.current !== null) return;
    if (event.pointerType === "pen") penSeen.current = true;
    // Once a pen has drawn here, a touch is the hand that holds it.
    if (event.pointerType === "touch" && penSeen.current) return;
    // Captured, the pointer keeps reporting here until it is lifted — also
    // from outside the sheet.
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = event.pointerId;

    const box = event.currentTarget.getBoundingClientRect();
    if (tool === "eraser") erase(box, event.clientX, event.clientY);
    const begun = trailFor(tool, clearsDots, saysHowHard(event.pointerType));
    if (begun === null) return;
    latest.current = carriedOn({ trail: begun, pieces: [] }, box, [event]);
    setUnder(latest.current);
  };

  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerId !== drawing.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (tool === "eraser") erase(box, event.clientX, event.clientY);
    if (latest.current === null) return;
    // A pen reports faster than the screen is drawn. The browser hands over
    // one move a frame and keeps the ones in between here, where it can.
    const native = event.nativeEvent;
    const between =
      typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    latest.current = carriedOn(latest.current, box, between.length > 0 ? between : [native]);
    setUnder(latest.current);
  };

  const lift = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerId !== drawing.current) return;
    drawing.current = null;
    const done = latest.current?.trail;
    latest.current = null;
    setUnder(null);
    if (done === undefined) return;
    if (done.kind === "dots") onDots(done.cells);
    else if (done.kind === "brush") onBrush(done.points, done.widths);
    else onDraw(done.points);
  };

  const trail = under?.trail;

  return (
    <svg
      style={{ ...surface, cursor: tool === "eraser" ? "cell" : "crosshair" }}
      viewBox={`0 0 ${canvasSize} ${canvasSize}`}
      role="img"
      aria-label="キャンバス"
      data-sheet
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={lift}
      onPointerCancel={lift}
    >
      {trail?.kind === "line" && tool === "fill" && (
        <path
          d={pathD(trail.points, true)}
          fill={paint}
          fillOpacity={0.45}
          stroke={paint}
          strokeWidth={2}
        />
      )}
      {trail?.kind === "line" && tool === "pen" && (
        <path
          d={pathD(trail.points, false)}
          fill="none"
          stroke={paint}
          strokeWidth={width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {/* A brush is shown as it will be drawn: as outlines, filled wherever they go round. */}
      {trail?.kind === "brush" &&
        tool === "pen" &&
        under?.pieces.map((outline, i) => (
          <path key={i} d={pathD(outline, true, "straight")} fill={paint} fillRule="nonzero" />
        ))}
      {trail?.kind === "dots" && (
        <DotsUnderPen
          cells={trail.cells}
          dotSize={dotSize}
          paint={paint}
          clearing={tool === "eraser"}
        />
      )}
    </svg>
  );
}

export function Sheet({
  drawing,
  slot,
  showOthers,
  tool,
  colour,
  width,
  onDraw,
  onBrush,
  onDots,
  onErase,
}: {
  /** The whole drawing, as `<Sprite>` takes it. */
  drawing: RenderableLineSkin;
  /** The part being drawn on. */
  slot: RigSlot;
  /** Whether the other parts are drawn faintly behind it. */
  showOthers: boolean;
  tool: Tool;
  /** The palette number being drawn with. */
  colour: number;
  width: number;
  /** The pen was lifted: the line it drew, as `lineTo` built it. */
  onDraw: (line: readonly number[]) => void;
  /** A pen that says how hard it is pressed was lifted: the line it drew, and how wide at each point. */
  onBrush: (points: readonly number[], widths: readonly number[]) => void;
  /** The dot pen or the eraser was lifted: the dots it went over, as `dotsTo` built them. */
  onDots: (cells: readonly number[]) => void;
  /** The eraser is on a point, in canvas units, reaching this far around it. */
  onErase: (x: number, y: number, reach: number) => void;
}) {
  const rig = RIGS[drawing.rig];
  const others = { ...drawing, parts: drawing.parts.filter((part) => part.slot !== slot) };
  const current = { ...drawing, parts: drawing.parts.filter((part) => part.slot === slot) };
  // The guide of the part being drawn on goes last, on top of its neighbours'.
  const guides = [...rig.parts].sort((a, b) => Number(a.slot === slot) - Number(b.slot === slot));
  const pivot = rig.parts.find((part) => part.slot === slot)?.pivot;
  const dotSize = rig.canvasSize / LINE_SPEC.dotsPerSide;
  const hasDots = current.parts.some((part) => part.strokes.some((each) => each.kind === "dots"));
  // The grid is there whenever a pointer put down now would go by its squares.
  // Whether it says how hard it is pressed makes no difference to that.
  const bySquares = trailFor(tool, hasDots, false)?.kind === "dots";

  return (
    <div style={frame}>
      <svg style={layer} viewBox={`0 0 ${rig.canvasSize} ${rig.canvasSize}`} data-guides>
        {guides.map((part) => (
          <Guide
            key={part.slot}
            guide={part.guide}
            paint={part.slot === slot ? GUIDE_OF_THIS_PART : GUIDE}
          />
        ))}
        {bySquares && <Grid canvasSize={rig.canvasSize} dotSize={dotSize} />}
        {/* Where the part being drawn on turns when the character moves. */}
        {pivot !== undefined && (
          <circle
            data-pivot
            cx={pivot[0]}
            cy={pivot[1]}
            r={PIVOT_RADIUS}
            fill="none"
            stroke={PIVOT}
            strokeWidth={4}
          />
        )}
      </svg>
      {showOthers && (
        <div style={ghostLayer} data-ghost>
          <Sprite skin={others} />
        </div>
      )}
      <div style={layer} data-drawing>
        <Sprite skin={current} />
      </div>
      <Surface
        canvasSize={rig.canvasSize}
        dotSize={dotSize}
        tool={tool}
        paint={drawing.palette[colour - 1]?.hex ?? "magenta"}
        width={width}
        clearsDots={hasDots}
        onDraw={onDraw}
        onBrush={onBrush}
        onDots={onDots}
        onErase={onErase}
      />
    </div>
  );
}
