/**
 * The stage editor: a stage painted a square at a time, tried on the spot
 * without being kept, and kept when it is ready.
 *
 * The state lives in the caller, and everything done to it is `made` in
 * `model.ts`. This file decides when to say what happened, and what to draw.
 * What it draws is the stage as a run through it begins, with the player, the
 * enemies and the friend where they are then: the picture the stage screen
 * draws on its first frame, by the same `Scene`. What the friend says is
 * written under it (`ScriptEditor.tsx`).
 *
 * Nothing in here is a defence. The editor only makes stages that can be
 * played, so that nobody is told afterwards that theirs cannot. A stage that
 * is kept is checked by the server, whatever was drawn here.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, Dispatch, PointerEvent } from "react";

import { STAGE_LIMITS, startStage } from "@mba/core";
import type { Position, Result } from "@mba/core";
import type { RenderableSkin } from "@mba/sprite";

import { createStage, fetchSkin } from "../api.js";
import type { ApiError } from "../api.js";
import { remember, useSettled } from "../loaded.js";
import { fetchWornLook } from "../look/load.js";
import type { WornLook } from "../look/load.js";
import {
  DOOR,
  PLAIN_ENEMY,
  PLAIN_FRIEND,
  PLAIN_PLAYER,
  SQUARE_LOOKS,
  STAR,
  Scene,
  VIEW_BORDER_PX,
  rem,
} from "../stage/Scene.js";
import { ENEMY_SKIN_ID, FRIEND_SKIN_ID, StageView } from "../stage/StageScreen.js";
import { AskedTwice } from "./AskedTwice.js";
import {
  BRUSHES,
  canNarrow,
  canWiden,
  farthest,
  squaresInView,
  strokes,
  toDesign,
  whatIsAt,
  whyNotKept,
} from "./model.js";
import type { Brush, MakeEvent, Making } from "./model.js";
import { ScriptEditor } from "./ScriptEditor.js";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "failed"; error: ApiError };

export function StageEditor({
  state,
  dispatch,
  onSaved,
}: {
  state: Making;
  dispatch: Dispatch<MakeEvent>;
  /** The stage was kept, as a new stage under this id. */
  onSaved: (id: string) => void;
}) {
  // The pictures are asked for once, here. Drawing and trying are both handed them.
  const [wearing] = useState(() => remember(fetchWornLook()));
  const [enemyPicture] = useState(() => remember(fetchSkin(ENEMY_SKIN_ID)));
  const [friendPicture] = useState(() => remember(fetchSkin(FRIEND_SKIN_ID)));
  const [trying, setTrying] = useState(false);
  // Up here and not with the drawing, so that a stage on its way is still on its way while it is tried.
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const called = state.name.trim() === "" ? "なまえのないステージ" : state.name.trim();

  const onSave = async () => {
    setSave({ kind: "saving" });
    const result = await createStage(toDesign(state));
    if (!result.ok) {
      setSave({ kind: "failed", error: result.error });
      return;
    }
    setSave({ kind: "idle" });
    onSaved(result.value.id);
  };

  return (
    <section aria-label="ステージエディタ">
      <h2>ステージエディタ</h2>
      {trying ? (
        <>
          <p>
            <button type="button" onClick={() => setTrying(false)}>
              エディタにもどる
            </button>{" "}
            保存はしていない。もどると、つづきから作れる。
          </p>
          {/* Put on the page when the trying begins, so every try is a run from the start. */}
          <StageView
            stage={{
              ...state.stage,
              friend: state.stage.friend && {
                ...state.stage.friend,
                script: [{ kind: "say", who: "friend", text: "こんにちは" }],
              },
            }}
            title={`「${called}」を、ためしている`}
            about={`ためしているステージ「${called}」`}
            wearing={wearing}
            enemyPicture={enemyPicture}
            friendPicture={friendPicture}
          />
        </>
      ) : (
        <Drawing
          state={state}
          dispatch={dispatch}
          about={`つくっているステージ「${called}」`}
          wearing={wearing}
          enemyPicture={enemyPicture}
          friendPicture={friendPicture}
          onTry={() => setTrying(true)}
          save={save}
          onSave={() => void onSave()}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

/** What each brush puts in a square, in words. A Record, so a brush without a name is a type error. */
const BRUSH_NAMES: Record<Brush, string> = {
  empty: "けす",
  ground: "じめん",
  block: "ブロック",
  star: "ほし",
  spike: "とげ",
  door: "とびら",
  start: "スタート",
  goal: "ゴール",
  enemy: "てき",
  friend: "ともだち",
};

/** What a square holds, in words: the name of the brush that put it there, or that nothing did. */
const HELD_NAMES: Record<Brush, string> = { ...BRUSH_NAMES, empty: "あき" };

const swatch: CSSProperties = { display: "inline-block", width: "1rem", height: "1rem" };

/** A little of what each brush paints, on its button. */
const SWATCHES: Record<Brush, CSSProperties> = {
  empty: { background: "#bfe3f5", border: "1px solid #888", boxSizing: "border-box" },
  ground: { ...SQUARE_LOOKS.ground },
  block: { ...SQUARE_LOOKS.block },
  star: STAR,
  spike: { ...SQUARE_LOOKS.spike },
  door: DOOR,
  start: PLAIN_PLAYER,
  // A flag on its pole, cut out of the square.
  goal: {
    background: "#e8463c",
    clipPath: "polygon(15% 0%, 100% 25%, 30% 50%, 30% 100%, 15% 100%)",
  },
  enemy: PLAIN_ENEMY,
  friend: PLAIN_FRIEND,
};

const row: CSSProperties = {
  display: "flex",
  gap: "0.5rem",
  flexWrap: "wrap",
  alignItems: "center",
  margin: "0.75rem 0",
};

/** The brush in hand is the dark one, as the tool in hand is in the pen editor. */
function brushStyle(selected: boolean): CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    font: "inherit",
    padding: "0.25rem 0.75rem",
    cursor: "pointer",
    background: selected ? "#111" : "#f0f0f0",
    color: selected ? "#fff" : "#111",
    border: "1px solid #888",
  };
}

/**
 * A square to press, over the square that is drawn: see-through, with a line
 * along two of its sides to aim by. Its neighbours draw the other two.
 */
const cell: CSSProperties = {
  width: rem(1),
  height: rem(1),
  padding: 0,
  // The lines are inside the square, so it is exactly as big as the one under it.
  boxSizing: "border-box",
  border: "solid rgba(0, 0, 0, 0.15)",
  borderWidth: "0 1px 1px 0",
  borderRadius: 0,
  background: "transparent",
  cursor: "crosshair",
};

/**
 * The stage being drawn: the brushes, the part of the stage that is in view
 * with a square to press over each of its squares, what is done to the whole
 * of it, and what the friend on it says.
 */
function Drawing({
  state,
  dispatch,
  about,
  wearing,
  enemyPicture,
  friendPicture,
  onTry,
  save,
  onSave,
}: {
  state: Making;
  dispatch: Dispatch<MakeEvent>;
  /** What the view shows, for whoever cannot see it. */
  about: string;
  wearing: Promise<Result<WornLook, ApiError>>;
  enemyPicture: Promise<Result<RenderableSkin, ApiError>>;
  friendPicture: Promise<Result<RenderableSkin, ApiError>>;
  onTry: () => void;
  save: SaveState;
  onSave: () => void;
}) {
  const look = useSettled(wearing);
  const worn = look?.ok ? look.value : null;
  const enemyDrawing = useSettled(enemyPicture);
  const enemySkin = enemyDrawing?.ok ? enemyDrawing.value : null;
  const friendDrawing = useSettled(friendPicture);
  const friendSkin = friendDrawing?.ok ? friendDrawing.value : null;
  const room = useRef<HTMLDivElement>(null);
  const whole = useRef<HTMLDivElement>(null);

  const { name, stage, brush, from, across } = state;
  // The stage as a run through it begins: nothing taken, nobody moved.
  const world = useMemo(() => startStage(stage), [stage]);
  // Asked again when the name or the stage changes, and not when the view is slid.
  const blocked = useMemo(() => whyNotKept({ name, stage }), [name, stage]);
  const canSave = blocked === null && save.kind !== "saving";

  // How many columns fit is the page's to say. It changes with the window,
  // and a square changes size with the text.
  const columns = stage.width;
  useEffect(() => {
    const [outer, inside] = [room.current, whole.current];
    if (outer === null || inside === null) return;
    const watching = new ResizeObserver(() => {
      // The whole stage is as wide as all of its columns, which says how wide one is.
      const side = inside.offsetWidth / columns;
      dispatch({ kind: "fitted", columns: (outer.clientWidth - 2 * VIEW_BORDER_PX) / side });
    });
    // Watching starts with a first look, so there is no measuring apart from this.
    watching.observe(outer);
    watching.observe(inside);
    return () => watching.disconnect();
  }, [columns, dispatch]);

  const press = (at: Position) => dispatch({ kind: "pressed", at });

  // What a square is made of is painted in a stroke: it starts on the press
  // and goes on while the pointer is drawn across. The start, the goal, an
  // enemy and the friend are put down by a click, once.
  const startStroke = (at: Position) => (event: PointerEvent<HTMLButtonElement>) => {
    // A touch pointer is captured by the element it lands on. Released, it
    // fires pointerenter on the squares it is drawn across, as a mouse does.
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (strokes(brush)) press(at);
  };
  const continueStroke = (at: Position) => (event: PointerEvent<HTMLButtonElement>) => {
    // `buttons` is 1 only while the primary button, or a finger, is down.
    if (strokes(brush) && event.buttons === 1) press(at);
  };

  return (
    <>
      <p>
        <label>
          なまえ{" "}
          <input
            value={state.name}
            maxLength={STAGE_LIMITS.maxNameLength}
            onChange={(event) => dispatch({ kind: "named", name: event.target.value })}
          />
        </label>
      </p>

      <div style={row} role="group" aria-label="ふで">
        {BRUSHES.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={brush === each}
            style={brushStyle(brush === each)}
            onClick={() => dispatch({ kind: "brush_picked", brush: each })}
          >
            <span aria-hidden="true" style={{ ...swatch, ...SWATCHES[each] }} />
            {BRUSH_NAMES[each]}
          </button>
        ))}
      </div>

      {/* As wide as the page lets it be: this is the room that is measured. */}
      <div ref={room} style={{ position: "relative" }}>
        <Scene
          stage={stage}
          world={world}
          camera={from}
          across={across}
          about={about}
          worn={worn}
          enemySkin={enemySkin}
          friendSkin={friendSkin}
          nowMs={0}
          inside={whole}
        />
        {/* Beside the picture and over it: the picture is one image to a screen reader, and these are buttons. */}
        <div
          role="group"
          aria-label="ます"
          style={{
            position: "absolute",
            left: VIEW_BORDER_PX,
            top: VIEW_BORDER_PX,
            display: "grid",
            gridTemplateColumns: `repeat(${across}, ${rem(1)})`,
            // Without this a finger drawn across the squares scrolls the page.
            touchAction: "none",
          }}
        >
          {squaresInView(state).map((at) => (
            <button
              key={`${at.x},${at.y}`}
              type="button"
              aria-label={`${at.x},${at.y} ${HELD_NAMES[whatIsAt(stage, at)]}`}
              style={cell}
              onPointerDown={startStroke(at)}
              onPointerEnter={continueStroke(at)}
              // A key pressed on a square arrives as a click, and so does the
              // press that puts a thing down.
              onClick={() => press(at)}
            />
          ))}
        </div>
      </div>

      <p>
        <label>
          見るところ{" "}
          <input
            type="range"
            min={0}
            max={farthest(state)}
            step={1}
            value={from}
            disabled={farthest(state) === 0}
            onChange={(event) => dispatch({ kind: "looked_at", from: event.target.valueAsNumber })}
          />
        </label>{" "}
        <span data-columns>
          {from + 1}〜{from + across} れつめ
        </span>
      </p>

      <div style={row}>
        <span data-width>はば {stage.width} ます</span>
        <button
          type="button"
          disabled={!canNarrow(stage)}
          onClick={() => dispatch({ kind: "narrowed" })}
        >
          せばめる
        </button>
        <button
          type="button"
          disabled={!canWiden(stage)}
          onClick={() => dispatch({ kind: "widened" })}
        >
          ひろげる
        </button>
        <span data-enemies>
          てき {stage.enemies.length}／{STAGE_LIMITS.maxEnemies}
        </span>
      </div>

      <div style={row}>
        <button type="button" onClick={onTry}>
          ためす
        </button>
        <button type="button" disabled={!canSave} onClick={onSave}>
          {save.kind === "saving" ? "保存中…" : "保存"}
        </button>
        <AskedTwice
          of={stage}
          label="新しく作る"
          really="本当に全部消す"
          onYes={() => dispatch({ kind: "started_anew" })}
        />
      </div>

      {save.kind === "failed" && <p role="alert">保存できなかった（{save.error.kind}）</p>}
      {blocked === "bad_name" && <p data-blocked>なまえを入れると、保存できる。</p>}
      {blocked === "bad_talk_text" && (
        <p data-blocked>台本に、まだ文のない行がある。文を入れると、保存できる。</p>
      )}
      {blocked !== null && blocked !== "bad_name" && blocked !== "bad_talk_text" && (
        <p role="alert">このステージは保存できない（{blocked}）</p>
      )}

      {stage.friend !== undefined && (
        <section aria-label="ともだちの台本">
          <h3>ともだちの台本</h3>
          <ScriptEditor
            script={stage.friend.script}
            onEdit={(edit) => dispatch({ kind: "script_edited", edit })}
          />
          <div style={row}>
            <AskedTwice
              of={stage.friend}
              label="ともだちを消す"
              really="台本ごと消す"
              onYes={() => undefined}
            />
          </div>
          <p>
            上の行から順に話す。「しつもん」は、選んだこたえのつづきへ進む。「わたす」は、かぎか、しるしをわたす。「もし」は、それがあるかどうかで分かれる。
          </p>
          <p>
            かぎをわたすと、とびらが開く。しるしは、画面に出ない。前に話したことを「もし」で見分けるのに使う。
          </p>
        </section>
      )}

      <p>
        ふでを選んで、ますを押す。けす・じめん・ブロック・ほし・とげ・とびらは、押したままなぞると、続けてぬれる。
      </p>
      <p>
        スタート・ゴール・ともだちは、押したますに移る。てきは、押すと置けて、もう一度押すと消える。
      </p>
      <p>スタート・ゴール・ともだちのますは、ぬれない。先に、別のますに移す。</p>
      <p>ともだちを置くと、話すことを書く台本が出る。とびらは、台本でかぎをわたすと開く。</p>
      <p>
        「せばめる」と「ひろげる」は、右のはしを 8
        れつずつ変える。スタート・ゴール・ともだちが右のはしにあると、せばめられない。
      </p>
      <p>「ためす」で、保存せずに、その場で遊べる。</p>
      <p>
        「保存」で、ステージの一覧に入る。保存したステージは、変わらない。直すときは、ステージの画面からエディタで開いて、新しいステージとして保存する。
      </p>
    </>
  );
}
