/**
 * A square to draw on. What is drawn is a list of lines, each a list of
 * points; the screen above keeps them and decides what they are for.
 *
 * Nothing here is sent anywhere, and nothing is a picture: the lines on the
 * pad are `<polyline>` elements made from the numbers, the same way a sprite's
 * rectangles are (docs/02-sprite-format.md).
 */

import type { CSSProperties, PointerEvent } from "react";

import type { Line, Point } from "./model.js";

/** The pad's own unit: it is this many across and down, however large it is on screen. */
const SIZE = 100;

const pad: CSSProperties = {
  display: "block",
  width: "10rem",
  height: "10rem",
  background: "#ffffff",
  border: "1px solid #888",
  cursor: "crosshair",
  // A finger on the pad draws; it does not scroll the page.
  touchAction: "none",
  // And a drag that leaves the pad does not select the text around it.
  userSelect: "none",
};

/** Where on the pad the pointer is, in the pad's unit. A pointer dragged off the edge stays on it. */
function pointOf(event: PointerEvent<SVGSVGElement>): Point {
  const box = event.currentTarget.getBoundingClientRect();
  const along = (at: number, start: number, length: number) =>
    Math.round(Math.min(1, Math.max(0, (at - start) / length)) * SIZE);
  return [along(event.clientX, box.left, box.width), along(event.clientY, box.top, box.height)];
}

/** A line as `points`. One point is written twice: a dot, where a lone point would draw nothing. */
function pointsOf(line: Line): string {
  const [first] = line;
  const shown = line.length === 1 && first !== undefined ? [first, first] : line;
  return shown.map(([x, y]) => `${x},${y}`).join(" ");
}

export function SketchPad({
  label,
  lines,
  onPenDown,
  onPenMoved,
}: {
  /** What the pad is for, for someone who cannot see it. */
  label: string;
  lines: readonly Line[];
  onPenDown: (at: Point) => void;
  onPenMoved: (to: Point) => void;
}) {
  const start = (event: PointerEvent<SVGSVGElement>) => {
    // The primary button, a finger, or a pen's tip.
    if (event.button !== 0) return;
    // Captured, the pointer keeps reporting here until it is lifted — also
    // from outside the pad. That is what "the pen is down" means below.
    event.currentTarget.setPointerCapture(event.pointerId);
    onPenDown(pointOf(event));
  };

  const carryOn = (event: PointerEvent<SVGSVGElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    onPenMoved(pointOf(event));
  };

  return (
    <svg
      style={pad}
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      role="img"
      aria-label={label}
      data-pad
      onPointerDown={start}
      onPointerMove={carryOn}
    >
      {/* Lines are only ever added at the end, so a line's position is a stable key. */}
      {lines.map((line, i) => (
        <polyline
          key={i}
          points={pointsOf(line)}
          fill="none"
          stroke="#222222"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}
