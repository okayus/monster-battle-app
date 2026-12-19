/**
 * The sheet that is drawn on: one part of the rig at a time, with a pen, a
 * mouse or a finger.
 *
 * Four layers, from the bottom: where the parts go (the rig's guides), the
 * other parts drawn faintly, the part being drawn on, and the surface that
 * takes the pointer and shows the line under it. What has been drawn is put
 * there by `<Sprite>`, the component that draws the skin once it is saved. The
 * line under the pen is not a stroke yet, and is drawn here.
 *
 * Nothing here is a picture or markup: the guides and the line are elements
 * made from numbers, the same way a sprite's are (docs/02-sprite-format.md).
 */

import { useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";

import { RIGS, pathD, poseAt } from "@mba/sprite";
import type { RenderableLineSkin, RigGuide, RigSlot } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import { lineTo } from "./model.js";
import type { Tool } from "./model.js";

const frame: CSSProperties = {
  position: "relative",
  width: "min(32rem, 100%)",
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

/**
 * The top layer: it takes the pointer, and draws the line the pen is making.
 *
 * That line is kept here and nowhere above. It changes as often as the pen
 * reports, and everything above only needs to hear of it once: when the pen
 * is lifted. So a move redraws this one element, not the drawing under it.
 */
function Surface({
  canvasSize,
  tool,
  paint,
  width,
  onDraw,
  onErase,
}: {
  canvasSize: number;
  tool: Tool;
  paint: string;
  width: number;
  onDraw: (line: readonly number[]) => void;
  onErase: (x: number, y: number, reach: number) => void;
}) {
  const [line, setLine] = useState<readonly number[] | null>(null);
  // The line as of the last pointer event. `line` is the same thing one render
  // later, and lifting the pen must not lose the moves in between.
  const latest = useRef<readonly number[] | null>(null);
  /** The pointer that is drawing. A second finger put down meanwhile is not. */
  const drawing = useRef<number | null>(null);
  const penSeen = useRef(false);

  const erase = (box: DOMRect, clientX: number, clientY: number) => {
    const scale = canvasSize / box.width;
    onErase((clientX - box.left) * scale, (clientY - box.top) * scale, ERASER_REACH_PX * scale);
  };

  /** The line, carried on through each of these places in turn. */
  const carriedOn = (
    from: readonly number[],
    box: DOMRect,
    places: readonly { clientX: number; clientY: number }[],
  ) => {
    let next = from;
    for (const { clientX, clientY } of places) {
      const x = ((clientX - box.left) / box.width) * canvasSize;
      const y = ((clientY - box.top) / box.height) * canvasSize;
      next = lineTo(next, x, y, canvasSize);
    }
    return next;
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
    if (tool === "eraser") {
      erase(box, event.clientX, event.clientY);
      return;
    }
    latest.current = carriedOn([], box, [event]);
    setLine(latest.current);
  };

  const move = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerId !== drawing.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (tool === "eraser") {
      erase(box, event.clientX, event.clientY);
      return;
    }
    if (latest.current === null) return;
    // A pen reports faster than the screen is drawn. The browser hands over
    // one move a frame and keeps the ones in between here, where it can.
    const native = event.nativeEvent;
    const between =
      typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    latest.current = carriedOn(latest.current, box, between.length > 0 ? between : [native]);
    setLine(latest.current);
  };

  const lift = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerId !== drawing.current) return;
    drawing.current = null;
    const done = latest.current;
    latest.current = null;
    setLine(null);
    if (done !== null) onDraw(done);
  };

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
      {line !== null && tool === "fill" && (
        <path
          d={pathD(line, true)}
          fill={paint}
          fillOpacity={0.45}
          stroke={paint}
          strokeWidth={2}
        />
      )}
      {line !== null && tool !== "fill" && (
        <path
          d={pathD(line, false)}
          fill="none"
          stroke={paint}
          strokeWidth={width}
          strokeLinecap="round"
          strokeLinejoin="round"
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
  /** The eraser is on a point, in canvas units, reaching this far around it. */
  onErase: (x: number, y: number, reach: number) => void;
}) {
  const rig = RIGS[drawing.rig];
  const others = { ...drawing, parts: drawing.parts.filter((part) => part.slot !== slot) };
  const current = { ...drawing, parts: drawing.parts.filter((part) => part.slot === slot) };
  // The guide of the part being drawn on goes last, on top of its neighbours'.
  const guides = [...rig.parts].sort((a, b) => Number(a.slot === slot) - Number(b.slot === slot));
  const pivot = rig.parts.find((part) => part.slot === slot)?.pivot;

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
        <Sprite skin={current} pose={poseAt(rig, "idle", 0)} />
      </div>
      <Surface
        canvasSize={rig.canvasSize}
        tool={tool}
        paint={drawing.palette[colour - 1]?.hex ?? "magenta"}
        width={width}
        onDraw={onDraw}
        onErase={onErase}
      />
    </div>
  );
}
