/**
 * A stage: squares seen from the side, and a player who runs and jumps on
 * them, in the look they are wearing. Enemies walk on it, and there are stars
 * to take and spikes to keep out of. A friend may stand on it, to be talked
 * to, and there may be doors, which open by a key the friend gives.
 *
 * Which stage is the address's to say, and the stage is the server's: the one
 * that comes with the game is read from it like any other. Once it is here,
 * nothing is asked of the server while it is played, and nothing is told to
 * it when the stage is cleared. Every step is taken here, by `stepStage` in
 * `@mba/core`.
 *
 * What the screen knows and how that changes is in `model.ts`, as pure
 * functions. This file does what a pure function cannot: it listens for the
 * frames, the keys and the buttons. The stage itself is drawn by `Scene`, and
 * what is said by `Balloon`.
 *
 * A frame changes where the camera is, where the figures are and how the
 * player is posed, and nothing else is put together again for it. The squares
 * are put together once, for the stage, and the stars and the tally when one
 * of their numbers changes.
 */

import { memo, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { CSSProperties, Dispatch } from "react";

import { STAGE_HEARTS, hasKey } from "@mba/core";
import type { KeptStage, Result, Stage, StageStatus, StageSummary } from "@mba/core";
import type { RenderableSkin } from "@mba/sprite";

import { fetchSkin, fetchStage, fetchStages } from "../api.js";
import type { ApiError } from "../api.js";
import { Loaded, remember, useSettled } from "../loaded.js";
import { fetchWornLook } from "../look/load.js";
import type { WornLook } from "../look/load.js";
import { hrefs } from "../route.js";
import { Balloon } from "./Balloon.js";
import {
  BUTTONS,
  begun,
  cameraOf,
  canTalk,
  describeStage,
  hears,
  play,
  starsLeft,
  widestView,
} from "./model.js";
import type { Control, PlayEvent } from "./model.js";
import { Scene, rem } from "./Scene.js";

/**
 * The picture every enemy is drawn in: one of the monsters that come with the
 * game. A stage does not say what its enemies look like (docs/05-roadmap.md,
 * Step 17).
 */
export const ENEMY_SKIN_ID = "species-moss";

/**
 * The picture every friend is drawn in: the one a new player wears, in other
 * colours (`FRIEND_COLOURS`). A stage does not say what its friend looks like
 * either (docs/05-roadmap.md, Step 18).
 */
export const FRIEND_SKIN_ID = "player-default";

/**
 * The caller keys this by `id`, so another stage is a fresh mount with
 * requests of its own, and a run that starts at the stage's start.
 */
export function StageScreen({
  id,
  onOpen,
}: {
  id: string;
  /** The stage that is shown is to be opened in the stage editor. */
  onOpen: (stage: KeptStage) => void;
}) {
  // Everything the screen shows is asked for here, side by side. Playing
  // waits for the stage. As on the map, it does not wait for the pictures.
  const [stage] = useState(() => fetchStage(id));
  const [wearing] = useState(() => remember(fetchWornLook()));
  const [enemyPicture] = useState(() => remember(fetchSkin(ENEMY_SKIN_ID)));
  const [friendPicture] = useState(() => remember(fetchSkin(FRIEND_SKIN_ID)));
  const [stages] = useState(fetchStages);
  return (
    <>
      <Loaded
        from={stage}
        waiting={<p>読み込み中…</p>}
        failed={(error) => (
          <section aria-label="ステージ">
            <p role="alert">ステージを読み込めなかった（{error.kind}）</p>
          </section>
        )}
      >
        {(kept) => (
          <>
            <StageView
              stage={kept}
              title={kept.name}
              about={describeStage(kept)}
              wearing={wearing}
              enemyPicture={enemyPicture}
              friendPicture={friendPicture}
            />
            <p>
              {/* What is played is what is drawn on: a stage has no other form to ask for. */}
              <button type="button" onClick={() => onOpen(kept)}>
                このステージをエディタで開く
              </button>
            </p>
            <p>開くと、いまエディタにあるステージは置きかわる。保存すると新しいステージになる。</p>
            {/* The editor has no way to put either on a stage yet (docs/05-roadmap.md, Step 18). */}
            {(kept.friend !== undefined || kept.tiles.length > 0) && (
              <p data-left-behind>
                ともだちと、とびらは、まだエディタで開けない。開いたステージには、どちらもない。
              </p>
            )}
          </>
        )}
      </Loaded>
      <StageList from={stages} showing={id} />
    </>
  );
}

/**
 * The stages there are to play, each a link to its address. It is under the
 * stage, so a longer list does not push the stage down the page.
 */
function StageList({
  from,
  showing,
}: {
  from: Promise<Result<StageSummary[], ApiError>>;
  /** The id of the stage this screen is showing. */
  showing: string;
}) {
  return (
    <section aria-label="ステージの一覧">
      <h2>ステージの一覧</h2>
      <Loaded
        from={from}
        waiting={<p>読み込み中…</p>}
        failed={(error) => <p role="alert">一覧を読み込めなかった（{error.kind}）</p>}
      >
        {(stages) => (
          <ul>
            {stages.map((each) => (
              <li key={each.id}>
                <a
                  href={hrefs.stageOf(each.id)}
                  aria-current={each.id === showing ? "page" : undefined}
                >
                  {each.name}
                </a>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      <p>
        ステージは、<a href={hrefs.stageEditor}>ステージエディタ</a>で作れる。
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------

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
 * The hearts that are left, the stars that were taken and the key, once there
 * is one, over the top left corner of the view. Remembered, so that it is put
 * together again when one of them changes and not for every frame.
 *
 * It is beside the view and not in it: the view is one picture to a screen
 * reader, and these are words.
 */
const Tally = memo(function Tally({
  hearts,
  taken,
  stars,
  keyed,
}: {
  hearts: number;
  taken: number;
  /** How many stars the stage has. */
  stars: number;
  /** Whether the player has the key. */
  keyed: boolean;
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
      {keyed && (
        <span data-key style={{ color: "#ffd84d" }}>
          かぎ
        </span>
      )}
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
  // Where there is no room for the four of them side by side, the thumb's two go under the others.
  flexWrap: "wrap",
  justifyContent: "space-between",
  gap: "0.5rem 1rem",
  margin: "0.75rem 0",
  maxWidth: "100%",
};

const sideBySide: CSSProperties = { display: "flex", gap: "0.5rem" };

/** The two on the right, and still on the right when they are under the others. */
const onTheRight: CSSProperties = { ...sideBySide, marginLeft: "auto" };

const pad: CSSProperties = {
  minWidth: "4rem",
  height: "4rem",
  padding: "0 0.125rem",
  fontSize: "1.25rem",
  // A finger that rests on a button holds it down. It does not scroll the
  // page, zoom it, or select the label.
  touchAction: "none",
  userSelect: "none",
};

/** The button that talks, while there is nobody within reach to talk to. */
const dim: CSSProperties = { ...pad, opacity: 0.45 };

/**
 * The buttons on screen, under the view and as wide as it: each is held down
 * for as long as a finger or the mouse is down on it. Remembered, so that
 * they are not put together again for every frame.
 *
 * The one that talks is pressed, not held, and is there on a stage that has
 * a friend. It is dim while nobody is within reach, and not turned off: a
 * button that is turned off while it has the focus takes the keys with it.
 */
const Buttons = memo(function Buttons({
  across,
  dispatch,
  talk,
}: {
  /** How wide the view above is at its widest, in tiles. */
  across: number;
  dispatch: Dispatch<PlayEvent>;
  /** Whether a talk could begin now, or null on a stage with nobody to talk to. */
  talk: boolean | null;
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
      <div style={onTheRight}>
        {talk !== null && (
          <button
            type="button"
            // One of the stage's own, so that the keys stay the stage's while it has the focus.
            data-pad="talk"
            aria-disabled={!talk}
            style={talk ? pad : dim}
            onClick={() => dispatch({ kind: "talked" })}
          >
            はなす
          </button>
        )}
        {button("jump", "ジャンプ", "ジャンプ")}
      </div>
    </div>
  );
});

/**
 * A stage being played, from its start. Whoever puts this on the page says
 * which stage, and starts the requests for the three pictures.
 */
export function StageView({
  stage,
  title,
  about,
  wearing,
  enemyPicture,
  friendPicture,
}: {
  stage: Stage;
  /** What the stage is called, over the view. */
  title: string;
  /** What the view shows, for whoever cannot see it. */
  about: string;
  /** What the player looks like, on its way or already here. */
  wearing: Promise<Result<WornLook, ApiError>>;
  /** What every enemy looks like, likewise. */
  enemyPicture: Promise<Result<RenderableSkin, ApiError>>;
  /** What a friend looks like, likewise: asked for whether or not the stage has one. */
  friendPicture: Promise<Result<RenderableSkin, ApiError>>;
}) {
  const [state, dispatch] = useReducer(play, stage, begun);
  const look = useSettled(wearing);
  const worn = look?.ok ? look.value : null;
  const drawing = useSettled(enemyPicture);
  const enemySkin = drawing?.ok ? drawing.value : null;
  const portrait = useSettled(friendPicture);
  const friendSkin = portrait?.ok ? portrait.value : null;
  const stars = useMemo(() => starsLeft(stage, []).length, [stage]);
  const hasDoors = useMemo(() => stage.tiles.includes("door"), [stage]);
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
      if (!hears(event.code)) return;
      // Leave browser shortcuts alone (Alt+Left is "back", for one).
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      // The space bar and Enter press the button that has the focus, and
      // Enter follows the link that has it: those are theirs to hear. Not so
      // for the stage's own buttons: a key does what they do.
      const on = event.target;
      const presses = event.code === "Space" || event.code === "Enter";
      if (presses && on instanceof HTMLButtonElement && !("pad" in on.dataset)) return;
      if (event.code === "Enter" && on instanceof HTMLAnchorElement) return;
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
  const within = canTalk(state);

  return (
    <section aria-label="ステージ">
      <h2>{title}</h2>

      {/* The view starts at the left edge of this, so the tally is over its corner. */}
      <div style={{ position: "relative" }}>
        <Scene
          stage={stage}
          world={state.world}
          camera={cameraOf(player, stage, state.viewTiles)}
          across={widestView(stage)}
          about={about}
          worn={worn}
          enemySkin={enemySkin}
          friendSkin={friendSkin}
          within={within}
          talking={state.talk !== null}
          nowMs={state.frameMs ?? 0}
          view={view}
          inside={world}
        />
        <Tally
          hearts={state.world.hearts}
          taken={state.world.taken.length}
          stars={stars}
          keyed={hasKey(state.world) || stars >= 0}
        />
        <Balloon talk={state.talk} across={widestView(stage)} dispatch={dispatch} />
      </div>

      <Buttons
        across={widestView(stage)}
        dispatch={dispatch}
        talk={stage.friend === undefined ? null : within}
      />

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
        つ減る。穴からは、落ちる前にいた足場に戻る。ハートが無くなると、やりなおし。
      </p>
      {stage.friend !== undefined && (
        <p data-how-to-talk>
          ともだちの近くで E キーか「はなす」を押すと、話せる。スペースか Enter
          か「つぎへ」で次へ進む。こたえは、左右のキーで選んでスペースで決めるか、ボタンを押す。
        </p>
      )}
      {hasDoors && <p data-about-doors>とびらは、通れない。かぎをもらうと、開いて、通れる。</p>}
    </section>
  );
}
