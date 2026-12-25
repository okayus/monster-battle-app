/**
 * React renderer for skins.
 *
 * Lives in its own package, separate from `@mba/sprite`, for one reason: the
 * API must validate skins without pulling React into its dependency graph.
 * `@mba/sprite` is pure and is imported by everything; this package is imported
 * only by the two browser apps.
 *
 * The renderer builds `<rect>` and `<path>` elements from numbers. It never
 * parses or injects markup, which is why user-authored skins are safe to
 * display.
 */

import { memo, useEffect, useState } from "react";
import type { CSSProperties } from "react";

import { RIGS, frameAt, pathD, transformOf } from "@mba/sprite";
import type {
  PaletteEntry,
  Pose,
  RenderableLineSkin,
  RenderableSkin,
  RenderableStroke,
} from "@mba/sprite";

function fillOf(palette: PaletteEntry[], index: number): string {
  const entry = palette[index - 1];
  if (!entry) return "magenta"; // out of range = corrupt data; make it obvious
  // A CSS variable with the authored colour as fallback, so a colour can be
  // overridden from outside without touching data.
  return `var(--c-${entry.id}, ${entry.hex})`;
}

/**
 * The other half of `fillOf`: `--c-<id>: <hex>` for each colour to be worn in
 * place of the drawn one. Both halves are in this file, so the name a cell
 * asks for and the name a recolour sets cannot drift apart.
 */
function variablesOf(colours: readonly PaletteEntry[] | undefined): CSSProperties | undefined {
  if (colours === undefined || colours.length === 0) return undefined;
  const variables: Record<string, string> = {};
  for (const { id, hex } of colours) variables[`--c-${id}`] = hex;
  // Custom properties are valid CSS; React's types just do not list them.
  return variables as CSSProperties;
}

export interface SpriteProps {
  skin: RenderableSkin;
  /** Animation frame of a dot skin. Each part wraps around its own frame count. */
  frame?: number;
  /**
   * Time since the animation started, in milliseconds. When given, each part
   * of a dot skin shows the frame its own timeline has reached by then (every
   * frame carries its own duration), and `frame` is ignored.
   *
   * A number rather than a "playing" switch: the clock stays with the caller,
   * so the same component can be played, paused on a frame, or rendered on a
   * server, where there is no clock at all.
   */
  elapsedMs?: number;
  /**
   * Colours to wear in place of the drawn ones, by palette id. They are set as
   * CSS variables on the `<svg>`; every cell and every stroke already asks
   * for `var(--c-<id>, <the colour it was drawn in>)`, so the skin's data is
   * not touched and the same skin can be on screen twice in different colours.
   *
   * Like `skin`, this is drawn as given. Whatever reaches it from a user has
   * been through `parseAppearance` on the server first.
   */
  colours?: readonly PaletteEntry[];
  /**
   * Where each part of a line skin is, as `poseAt` gives it. Left out, the
   * parts are where they were drawn. A dot skin has frames and no pose.
   *
   * A pose and not a clip, for the reason `elapsedMs` is a number and not a
   * switch: what drives the movement stays with the caller.
   */
  pose?: Pose;
  className?: string;
  /**
   * Canvas size of a dot skin, in user units. Must match what the skin was
   * authored at. A line skin's canvas is its rig's.
   */
  size?: number;
}

/**
 * Milliseconds since `playing` turned true, refreshed about every `tickMs`.
 * Zero while it is false. Pass the result to `<Sprite elapsedMs>`.
 */
export function useElapsedMs(playing: boolean, tickMs = 50): number {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    const timer = setInterval(() => setElapsed(performance.now() - start), tickMs);
    return () => {
      clearInterval(timer);
      setElapsed(0);
    };
  }, [playing, tickMs]);

  return playing ? elapsed : 0;
}

/**
 * The time of the frame being drawn, refreshed for every frame the browser
 * draws while `running`. It is on the clock `performance.now()` reads, so it
 * can be compared with a time an event handler took from there.
 *
 * For a pose, which changes for as long as a figure moves. `useElapsedMs`
 * ticks more slowly, which is enough for frames that each last a while.
 */
export function useFrameTime(running: boolean): number {
  const [now, setNow] = useState(() => performance.now());

  useEffect(() => {
    if (!running) return;
    let frame = requestAnimationFrame(function tick(at) {
      setNow(at);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [running]);

  return now;
}

/**
 * One stroke, as what draws it: a `<path>` for a line, a fill or a brush, and
 * a `<rect>` for each rectangle of dots. The `d` of a path comes from `pathD`,
 * which writes numbers and nothing else, and it goes in as an attribute:
 * there is no string here that the browser reads as markup.
 */
function StrokeShape({ stroke, paint }: { stroke: RenderableStroke; paint: string }) {
  if (stroke.kind === "dots") {
    // Hard edges, as on a dot skin: softened, two dots side by side show the
    // paper between them, most of all once their part is turned.
    return (
      <>
        {stroke.rects.map(([x, y, width, height], i) => (
          <rect
            key={i}
            x={x}
            y={y}
            width={width}
            height={height}
            fill={paint}
            shapeRendering="crispEdges"
          />
        ))}
      </>
    );
  }
  if (stroke.kind === "fill") {
    return <path d={pathD(stroke.points, true)} fill={paint} fillRule="nonzero" />;
  }
  if (stroke.kind === "brush") {
    // The outline goes round some places more than once: inside a sharp bend,
    // and where the line crosses itself. Those are painted like the rest.
    // Under the other fill rule they would be holes, and the rule is one an
    // element takes from what it is inside of, so it is said here.
    return (
      <path
        d={pathD(stroke.outline, true, "straight")}
        fill={paint}
        stroke={paint}
        fillRule="nonzero"
      >
        <title>brush</title>
      </path>
    );
  }
  return (
    <path
      d={pathD(stroke.points, false)}
      fill="none"
      stroke={paint}
      strokeWidth={stroke.width}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

/**
 * The strokes of one part.
 *
 * Remembered, because a figure that moves is rendered again for every frame,
 * and all that changes from one to the next is the transform of the `<g>`
 * around this. The strokes are the same arrays as long as the skin is the
 * same skin, so they are worked out once.
 */
const Strokes = memo(function Strokes({
  strokes,
  palette,
}: {
  strokes: readonly RenderableStroke[];
  palette: PaletteEntry[];
}) {
  return (
    <>
      {/* A stroke has no name of its own, and what draws it keeps nothing between renders. */}
      {strokes.map((stroke, i) => (
        <StrokeShape key={i} stroke={stroke} paint={fillOf(palette, stroke.colour)} />
      ))}
    </>
  );
});

/**
 * A line skin: a `<g>` for each part, back to front. In it, a `<path>` for
 * each line, fill and brush, and `<rect>`s for the dots.
 */
function LineSprite({
  skin,
  colours,
  pose,
  className,
}: {
  skin: RenderableLineSkin;
  colours?: readonly PaletteEntry[];
  pose?: Pose;
  className?: string;
}) {
  const size = RIGS[skin.rig].canvasSize;
  const isBrush = (stroke: RenderableStroke) => stroke.kind === "brush";
  const brushes = skin.parts.flatMap((part) => part.strokes.filter(isBrush));
  return (
    <svg
      className={className}
      style={variablesOf(colours)}
      viewBox={`0 0 ${size} ${size}`}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {skin.parts.map((part) => {
        const at = pose?.get(part.slot);
        return (
          <g
            key={part.slot}
            data-part={part.slot}
            transform={at === undefined ? undefined : transformOf(at)}
          >
            <Strokes
              strokes={part.strokes.filter((stroke) => !isBrush(stroke))}
              palette={skin.palette}
            />
          </g>
        );
      })}
      {brushes.length > 0 && (
        <g>
          <Strokes strokes={brushes} palette={skin.palette} />
        </g>
      )}
    </svg>
  );
}

export function Sprite({
  skin,
  frame = 0,
  elapsedMs,
  colours,
  pose,
  className,
  size = 16,
}: SpriteProps) {
  if (skin.formatVersion === 2) {
    return <LineSprite skin={skin} colours={colours} pose={pose} className={className} />;
  }
  return (
    <svg
      className={className}
      style={variablesOf(colours)}
      viewBox={`0 0 ${size} ${size}`}
      // Without this the edges of each dot get antialiased when scaled up.
      shapeRendering="crispEdges"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      {skin.parts.map((part) => {
        const frames = part.frames;
        if (frames.length === 0) return null;
        const current =
          frames[elapsedMs === undefined ? frame % frames.length : frameAt(frames, elapsedMs)];
        if (!current) return null;
        return (
          <g key={part.slot} data-part={part.slot}>
            {/* Static data, so an index key is fine — nothing reorders. */}
            {current.rects.map(([x, y, w, h, ci], i) => (
              <rect key={i} x={x} y={y} width={w} height={h} fill={fillOf(skin.palette, ci)} />
            ))}
          </g>
        );
      })}
    </svg>
  );
}
