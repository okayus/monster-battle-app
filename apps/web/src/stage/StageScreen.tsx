/**
 * A stage: squares seen from the side, and a player who runs and jumps on
 * them, in the look they are wearing. Enemies walk on it, and there are stars
 * to take and spikes to keep out of.
 *
 * Nothing is asked of the server while a stage is played, and nothing is told
 * to it when the stage is cleared. Every step is taken here, by `stepStage`
 * in `@mba/core`.
 *
 * What the screen knows and how that changes is in `model.ts`, as pure
 * functions. This file draws the state, and does what a pure function
 * cannot: it listens for the frames, the keys and the buttons.
 *
 * A frame changes where the camera is, where the figures are and how the
 * player is posed, and nothing else is put together again for it. The squares
 * are put together once, for the stage, and the stars and the tally when one
 * of their numbers changes.
 */

import { memo, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { CSSProperties, Dispatch } from "react";

import { ENEMY_BOX, STAGE_HEARTS } from "@mba/core";
import type {
  Position,
  Result,
  Stage,
  StageEnemy,
  StagePlayer,
  StageStatus,
  StageTileKind,
} from "@mba/core";
import { RIGS } from "@mba/sprite";
import type { RenderableSkin } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import { fetchSkin } from "../api.js";
import type { ApiError } from "../api.js";
import { remember, useSettled } from "../loaded.js";
import { fetchWornLook } from "../look/load.js";
import type { WornLook } from "../look/load.js";
import { poseIn } from "../stance.js";
import {
  BUTTONS,
  ENEMY_TILES,
  FIGURE_TILES,
  begun,
  boxOf,
  cameraOf,
  controlOf,
  cornerOf,
  faint,
  play,
  soleOf,
  stanceOf,
  starsLeft,
  widestView,
} from "./model.js";
import type { Control, PlayEvent } from "./model.js";
import { SAMPLE_STAGE } from "./sample.js";

/**
 * The picture every enemy is drawn in: one of the monsters that come with the
 * game. A stage does not say what its enemies look like (docs/05-roadmap.md,
 * Step 17).
 */
const ENEMY_SKIN_ID = "species-moss";

export function StageScreen() {
  // The stage is in code, so the two pictures are all there is to ask for.
  // As on the map, playing does not wait for them.
  const [wearing] = useState(() => remember(fetchWornLook()));
  const [enemyPicture] = useState(() => remember(fetchSkin(ENEMY_SKIN_ID)));
  return <StageView stage={SAMPLE_STAGE} wearing={wearing} enemyPicture={enemyPicture} />;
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

/**
 * A Record, so a kind without a look is a type error. Null is a square that
 * is not drawn among the squares: one with nothing in it, and a star, which
 * goes when it is taken (`Stars`).
 */
const SQUARE_LOOKS: Record<StageTileKind, CSSProperties | null> = {
  empty: null,
  ground: { background: "#8a5a3c" },
  block: { background: "#d9a05b", border: "2px solid #8a5a3c", boxSizing: "border-box" },
  star: null,
  // Three points, in the lower part of the square. They are drawn a little
  // taller than the part that hurts (`SPIKE` in `@mba/core`).
  spike: {
    background: "#5b6470",
    clipPath: "polygon(0% 100%, 16.7% 40%, 33.3% 100%, 50% 40%, 66.7% 100%, 83.3% 40%, 100% 100%)",
  },
};

/** Grass, on ground that has no ground and no block on top of it. A star or a spike there covers nothing. */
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
        const above = stage.tiles[i - stage.width];
        const open = kind === "ground" && above !== "ground" && above !== "block";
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

/** A star with five points, cut out of its square. */
const star: CSSProperties = {
  background: "#f5c518",
  clipPath:
    "polygon(50% 5%, 61.2% 34.6%, 92.8% 36.1%, 68.1% 55.9%, 76.5% 86.4%, 50% 69%, 23.5% 86.4%, 31.9% 55.9%, 7.2% 36.1%, 38.8% 34.6%)",
};

/**
 * The stars that have not been taken. Remembered: the list of those that
 * were taken is the same list until another one is, so this is put together
 * again for a star and not for a frame.
 */
const Stars = memo(function Stars({ stage, taken }: { stage: Stage; taken: readonly number[] }) {
  return (
    <>
      {starsLeft(stage, taken)
        .slice(0, 0)
        .map((at) => (
          <div
            key={at}
            data-tile="star"
            style={{
              ...placedAt(at % stage.width, Math.floor(at / stage.width)),
              width: rem(1),
              height: rem(1),
              ...star,
            }}
          />
        ))}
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
 *
 * While nothing can hurt them they blink, and that is the one thing that
 * says so.
 */
function Figure({
  worn,
  sole,
  player,
  nowMs,
}: {
  worn: WornLook | null;
  /** How far down the picture the figure stands (`soleOf`). */
  sole: number;
  player: StagePlayer;
  /** The time of the frame being drawn: what a figure that stands breathes by. */
  nowMs: number;
}) {
  const opacity = faint(player) ? 0.4 : 1;
  if (worn === null) {
    const box = boxOf(player);
    return (
      <div
        data-player
        style={{
          ...placedAt(box.x, box.y),
          width: rem(box.width),
          height: rem(box.height),
          opacity,
          ...plain,
        }}
      />
    );
  }

  const skin = worn.look;
  const corner = cornerOf(player, sole);
  return (
    <div
      data-player
      style={{
        ...placedAt(corner.x, corner.y),
        width: rem(FIGURE_TILES),
        height: rem(FIGURE_TILES),
        lineHeight: 0,
        opacity,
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

/** The box that stands in for an enemy's picture. */
const plainEnemy: CSSProperties = {
  background: "#5b3a8c",
  border: "2px solid #ffffff",
  boxSizing: "border-box",
};

/** An enemy's picture. Remembered: it has one pose, so a frame only moves it. */
const EnemyPicture = memo(function EnemyPicture({ skin }: { skin: RenderableSkin }) {
  return <Sprite skin={skin} />;
});

/**
 * An enemy, where the world has it: in the picture all of them share, or as a
 * plain box as big as its body until that has loaded, and for good if it
 * cannot be. One that was come down on is no longer in the world, so it is
 * no longer here.
 */
function Enemy({
  enemy,
  picture,
  sole,
}: {
  enemy: StageEnemy;
  picture: RenderableSkin | null;
  sole: number;
}) {
  if (picture === null) {
    const box = boxOf(enemy, ENEMY_BOX);
    return (
      <div
        data-enemy={enemy.id}
        style={{
          ...placedAt(box.x, box.y),
          width: rem(box.width),
          height: rem(box.height),
          ...plainEnemy,
        }}
      />
    );
  }

  const corner = cornerOf(enemy, sole, ENEMY_TILES);
  return (
    <div
      data-enemy={enemy.id}
      style={{
        ...placedAt(corner.x, corner.y),
        width: rem(ENEMY_TILES),
        height: rem(ENEMY_TILES),
        lineHeight: 0,
      }}
    >
      {/* Turned over as the player is: a picture faces right as it is drawn. */}
      <div style={enemy.facing === "left" ? turnedOver : asDrawn}>
        <EnemyPicture skin={picture} />
      </div>
    </div>
  );
}

const tally: CSSProperties = {
  position: "absolute",
  left: "0.5rem",
  top: "0.5rem",
  margin: 0,
  padding: "0.125rem 0.5rem",
  display: "flex",
  gap: "0.75rem",
  borderRadius: "0.5rem",
  background: "rgba(0, 0, 0, 0.55)",
  color: "#ffffff",
  // The stage under it is not pressed, but nothing should stop a finger either.
  pointerEvents: "none",
};

/**
 * The hearts that are left and the stars that were taken, over the top left
 * corner of the view. Remembered, so that it is put together again when one
 * of its numbers changes and not for every frame.
 *
 * It is beside the view and not in it: the view is one picture to a screen
 * reader, and these are words.
 */
const Tally = memo(function Tally({
  hearts,
  taken,
  stars,
}: {
  hearts: number;
  taken: number;
  /** How many stars the stage has. */
  stars: number;
}) {
  return (
    <p style={tally}>
      <span data-hearts role="img" aria-label={`ハート ${hearts}`} style={{ color: "#ff6b6b" }}>
        {"♥".repeat(hearts)}
        {"♡".repeat(Math.max(0, STAGE_HEARTS - hearts))}
      </span>
      <span data-stars role="img" aria-label={`ほし ${taken}／${stars}`}>
        <span style={{ color: "#ffd84d" }}>★</span> {taken}/{stars}
      </span>
    </p>
  );
});

/**
 * What is said when a run is over. A Record, so a way for a run to end that
 * has nothing to say is a type error.
 */
const ENDINGS: Record<StageStatus, string> = {
  playing: "",
  cleared: "クリア！",
  lost: "やられた…",
};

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
  enemyPicture,
}: {
  stage: Stage;
  /** What the player looks like, on its way or already here. */
  wearing: Promise<Result<WornLook, ApiError>>;
  /** What every enemy looks like, likewise. */
  enemyPicture: Promise<Result<RenderableSkin, ApiError>>;
}) {
  const [state, dispatch] = useReducer(play, stage, begun);
  const look = useSettled(wearing);
  const worn = look?.ok ? look.value : null;
  const drawing = useSettled(enemyPicture);
  const enemySkin = drawing?.ok ? drawing.value : null;
  // Where a picture stands is read off the picture, once for each picture and not for each frame.
  const sole = useMemo(() => (worn === null ? 1 : soleOf(worn.look)), [worn]);
  const enemySole = useMemo(() => (enemySkin === null ? 1 : soleOf(enemySkin)), [enemySkin]);
  const stars = useMemo(() => starsLeft(stage, []).length, [stage]);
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

  const { player, status } = state.world;

  return (
    <section aria-label="ステージ">
      <h2>みほんのステージ</h2>

      {/* The view starts at the left edge of this, so the tally is over its corner. */}
      <div style={{ position: "relative" }}>
        <div
          ref={view}
          data-view
          role="img"
          aria-label="みほんのステージ。地面とブロックと穴、ほしととげとてきがあって、右のはしにゴールのはたがある"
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
            <Stars stage={stage} taken={state.world.taken} />
            <Goal at={stage.goal} />
            {state.world.enemies.map((enemy) => (
              <Enemy key={enemy.id} enemy={enemy} picture={enemySkin} sole={enemySole} />
            ))}
            <Figure worn={worn} sole={sole} player={player} nowMs={state.frameMs ?? 0} />
          </div>
        </div>
        <Tally hearts={state.world.hearts} taken={state.world.taken.length} stars={stars} />
      </div>

      <Buttons across={widestView(stage)} dispatch={dispatch} />

      <p>
        <span role="status">{ENDINGS[status]}</span>{" "}
        {status !== "playing" && (
          <button type="button" onClick={() => dispatch({ kind: "started_over" })}>
            もういちど
          </button>
        )}
      </p>
      <p>矢印キーか A・D で走る。スペースか上矢印か W でジャンプ。長く押すと高く跳ぶ。</p>
      <p>画面のボタンでも遊べる。ほしは、ふれると取れる。てきは、上から踏むと消える。</p>
      <p>
        てきに横から当たるか、とげにふれるか、穴に落ちると、ハートが 1
        つ減る。穴からは、落ちる前にいた足場に戻る。 ハートが無くなると、やりなおし。
      </p>
    </section>
  );
}
