/**
 * A stage: squares seen from the side, and a player who runs and jumps on
 * them, in the look they are wearing.
 *
 * Nothing is asked of the server while a stage is played, and nothing is told
 * to it when the stage is cleared. Every step is taken here, by `stepStage`
 * in `@mba/core`.
 *
 * What the screen knows and how that changes is in `model.ts`, as pure
 * functions. This file draws the state, and does what a pure function
 * cannot: it listens for the frames, the keys and the buttons.
 *
 * A frame changes where the camera is, where the figure is and how it is
 * posed, and nothing else is put together again for it. The squares are put
 * together once, for the stage.
 */

import { memo, useEffect, useReducer, useRef, useState } from "react";
import type { CSSProperties, Dispatch } from "react";

import type { Position, Result, Stage, StagePlayer, StageTileKind } from "@mba/core";
import { RIGS } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import type { ApiError } from "../api.js";
import { remember, useSettled } from "../loaded.js";
import { fetchWornLook } from "../look/load.js";
import type { WornLook } from "../look/load.js";
import { poseIn } from "../stance.js";
import {
  BUTTONS,
  FIGURE_TILES,
  begun,
  boxOf,
  cameraOf,
  cleared,
  controlOf,
  cornerOf,
  play,
  soleOf,
  stanceOf,
  widestView,
} from "./model.js";
import type { Control, PlayEvent } from "./model.js";
import { SAMPLE_STAGE } from "./sample.js";

export function StageScreen() {
  // The stage is in code, so the look is all there is to ask for. As on the
  // map, playing does not wait for it.
  const [wearing] = useState(() => remember(fetchWornLook()));
  return <StageView stage={SAMPLE_STAGE} wearing={wearing} />;
}

// ---------------------------------------------------------------------------

/** A tile is two rem across, as on the map. Every length on the stage is written by this, from a number. */
function rem(tiles: number): string {
  return `${tiles * 2}rem`;
}

/** Something in the stage, with its top left corner this many tiles from the stage's. */
function placedAt(x: number, y: number): CSSProperties {
  return {
    position: "absolute",
    left: 0,
    top: 0,
    transform: `translate3d(${rem(x)}, ${rem(y)}, 0)`,
  };
}

/** A Record, so a kind without a look is a type error. Null is a square with nothing in it. */
const SQUARE_LOOKS: Record<StageTileKind, CSSProperties | null> = {
  empty: null,
  ground: { background: "#8a5a3c" },
  block: { background: "#d9a05b", border: "2px solid #8a5a3c", boxSizing: "border-box" },
};

/** Grass, on ground that has nothing on top of it. */
const GRASS: CSSProperties = { boxShadow: "inset 0 0.375rem 0 #5aa64b" };

/**
 * The squares of a stage. Remembered: a stage does not change while it is
 * played, so nothing here is put together again when a frame goes by.
 */
const Squares = memo(function Squares({ stage }: { stage: Stage }) {
  return (
    <>
      {/* The squares never reorder, so a square's place is a stable key. */}
      {stage.tiles.map((kind, i) => {
        const look = SQUARE_LOOKS[kind];
        if (look === null) return null;
        const open = kind === "ground" && (stage.tiles[i - stage.width] ?? "empty") === "empty";
        return (
          <div
            key={i}
            data-tile={kind}
            style={{
              ...placedAt(i % stage.width, Math.floor(i / stage.width)),
              width: rem(1),
              height: rem(1),
              ...look,
              ...(open ? GRASS : undefined),
            }}
          />
        );
      })}
    </>
  );
});

const pole: CSSProperties = {
  position: "absolute",
  left: "45%",
  top: 0,
  width: "10%",
  height: "100%",
  background: "#4a3520",
};

const flag: CSSProperties = {
  position: "absolute",
  left: "55%",
  top: "5%",
  width: "40%",
  height: "40%",
  background: "#e8463c",
};

/** Where the stage ends, drawn in its square: a flag on a pole. */
const Goal = memo(function Goal({ at }: { at: Position }) {
  return (
    <div data-goal style={{ ...placedAt(at.x, at.y), width: rem(1), height: rem(1) }}>
      <div style={pole} />
      <div style={flag} />
    </div>
  );
});

/** The box that stands in for the picture. */
const plain: CSSProperties = {
  background: "#e8463c",
  border: "2px solid #ffffff",
  boxSizing: "border-box",
};

// The <svg> has a viewBox and no size of its own, so it fills this.
const asDrawn: CSSProperties = { width: "100%", height: "100%" };
/** Facing left: the whole picture turned over, and every movement with it (see `Rig`). */
const turnedOver: CSSProperties = { ...asDrawn, transform: "scaleX(-1)" };

/**
 * The player, where the world has them: in what they are wearing, or as a
 * plain box until that has loaded, and for good if it cannot be. As on the
 * map, a missing picture is not worth stopping a run for.
 */
function Figure({
  worn,
  player,
  nowMs,
}: {
  worn: WornLook | null;
  player: StagePlayer;
  /** The time of the frame being drawn: what a figure that stands breathes by. */
  nowMs: number;
}) {
  if (worn === null) {
    const box = boxOf(player);
    return (
      <div
        data-player
        style={{
          ...placedAt(box.x, box.y),
          width: rem(box.width),
          height: rem(box.height),
          ...plain,
        }}
      />
    );
  }

  const skin = worn.look;
  const corner = cornerOf(player, soleOf(skin));
  return (
    <div
      data-player
      style={{
        ...placedAt(corner.x, corner.y),
        width: rem(FIGURE_TILES),
        height: rem(FIGURE_TILES),
        lineHeight: 0,
      }}
    >
      <div style={player.facing === "left" ? turnedOver : asDrawn}>
        {skin.formatVersion === 2 ? (
          <Sprite
            skin={skin}
            colours={worn.appearance.colours}
            pose={poseIn(RIGS[skin.rig], stanceOf(player, nowMs))}
          />
        ) : (
          // Dots have frames and no pose: they play, and slide.
          <Sprite skin={skin} colours={worn.appearance.colours} elapsedMs={nowMs} />
        )}
      </div>
    </div>
  );
}

const pads: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  gap: "1rem",
  margin: "0.75rem 0",
  maxWidth: "100%",
};

const sideBySide: CSSProperties = { display: "flex", gap: "0.5rem" };

const pad: CSSProperties = {
  minWidth: "4rem",
  height: "4rem",
  fontSize: "1.25rem",
  // A finger that rests on a button holds it down. It does not scroll the
  // page, zoom it, or select the label.
  touchAction: "none",
  userSelect: "none",
};

/**
 * The buttons on screen, under the view and as wide as it: each is held down
 * for as long as a finger or the mouse is down on it. Remembered, so that
 * they are not put together again for every frame.
 */
const Buttons = memo(function Buttons({
  across,
  dispatch,
}: {
  /** How wide the view above is at its widest, in tiles. */
  across: number;
  dispatch: Dispatch<PlayEvent>;
}) {
  const button = (control: Control, label: string, face: string) => {
    const by = BUTTONS[control];
    const letGo = () => dispatch({ kind: "let_go", by });
    return (
      <button
        type="button"
        data-pad={control}
        aria-label={label}
        style={pad}
        onPointerDown={() => dispatch({ kind: "held", by })}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        // A mouse that leaves with its button down lets go somewhere else, where nobody is listening.
        onPointerLeave={letGo}
        // A long press is a hold, and not a request for a menu.
        onContextMenu={(event) => event.preventDefault()}
      >
        {face}
      </button>
    );
  };
  return (
    <div style={{ ...pads, width: rem(across) }} role="group" aria-label="そうさ">
      <div style={sideBySide}>
        {button("left", "左へ", "←")}
        {button("right", "右へ", "→")}
      </div>
      {button("jump", "ジャンプ", "ジャンプ")}
    </div>
  );
});

function StageView({
  stage,
  wearing,
}: {
  stage: Stage;
  /** What the player looks like, on its way or already here. */
  wearing: Promise<Result<WornLook, ApiError>>;
}) {
  const [state, dispatch] = useReducer(play, stage, begun);
  const look = useSettled(wearing);
  const worn = look?.ok ? look.value : null;
  const view = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);

  // The clock. Each frame the browser is about to draw is one event, with the
  // time the browser gives it; how far the world moves for it is the model's.
  useEffect(() => {
    let frame = requestAnimationFrame(function tick(atMs) {
      dispatch({ kind: "frame", atMs });
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // How much of the stage fits across is the page's to say. It changes with
  // the window, and a tile changes size with the text.
  useEffect(() => {
    const [frame, inside] = [view.current, world.current];
    if (frame === null || inside === null) return;
    const watching = new ResizeObserver(() => {
      // The world is as wide as all of its tiles, so the two widths say how many fit.
      const tiles = (frame.clientWidth / inside.offsetWidth) * stage.width;
      dispatch({ kind: "resized", tiles });
    });
    // Watching starts with a first look, so there is no measuring apart from this.
    watching.observe(frame);
    watching.observe(inside);
    return () => watching.disconnect();
  }, [stage]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (controlOf(event.code) === undefined) return;
      // Leave browser shortcuts alone (Alt+Left is "back", for one).
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // The space bar presses the button that has the focus, and that is the
      // button's to hear. Not so for the stage's own: a key does what they do.
      const on = event.target;
      if (event.code === "Space" && on instanceof HTMLButtonElement && !("pad" in on.dataset)) {
        return;
      }
      event.preventDefault(); // otherwise the arrows and the space bar scroll the page
      dispatch({ kind: "held", by: event.code });
    };
    const onKeyUp = (event: KeyboardEvent) => dispatch({ kind: "let_go", by: event.code });
    // A key let go while another window has the keyboard is never heard of.
    const onBlur = () => dispatch({ kind: "all_let_go" });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const { player } = state.world;
  const done = cleared(state);

  return (
    <section aria-label="ステージ">
      <h2>みほんのステージ</h2>

      <div
        ref={view}
        data-view
        role="img"
        aria-label="みほんのステージ。地面とブロックと穴があって、右のはしにゴールのはたがある"
        style={{
          position: "relative",
          overflow: "hidden",
          width: rem(widestView(stage)),
          maxWidth: "100%",
          height: rem(stage.height),
          background: "#bfe3f5",
          border: "1px solid #888",
        }}
      >
        <div
          ref={world}
          data-world
          style={{
            ...placedAt(-cameraOf(player, stage, state.viewTiles), 0),
            width: rem(stage.width),
            height: rem(stage.height),
          }}
        >
          <Squares stage={stage} />
          <Goal at={stage.goal} />
          <Figure worn={worn} player={player} nowMs={state.frameMs ?? 0} />
        </div>
      </div>

      <Buttons across={widestView(stage)} dispatch={dispatch} />

      <p>
        <span role="status">{done ? "クリア！" : ""}</span>{" "}
        {done && (
          <button type="button" onClick={() => dispatch({ kind: "started_over" })}>
            もういちど
          </button>
        )}
      </p>
      <p>矢印キーか A・D で走る。スペースか上矢印か W でジャンプ。長く押すと高く跳ぶ。</p>
      <p>画面のボタンでも遊べる。穴に落ちると、落ちる前にいた足場に戻る。</p>
    </section>
  );
}
