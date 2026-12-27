/**
 * The pen editor: a character or a monster drawn in lines, or painted in
 * dots, one part of a rig at a time.
 *
 * The state lives in the caller and everything done to it is a pure function
 * from `model.ts`; this component decides when to call them and what to draw.
 * It is the dot editor's arrangement (`editor/SkinEditor.tsx`), for the other
 * kind of skin.
 *
 * Nothing in here is a defence. What the editor keeps to — whole numbers on
 * the canvas, a drawing small enough to store — is there so the user is not
 * handed a 400 they could have avoided. The server checks everything again
 * in `parseSkin`, and that check is the only one that counts.
 */

import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";

import { CLIP_IDS, RIGS, SKIN_SPEC, phaseAt, poseAt } from "@mba/sprite";
import type { ClipId, RenderableLineSkin, RigId } from "@mba/sprite";
import { Sprite, useFrameTime } from "@mba/sprite-react";

import { keepSkin } from "../api.js";
import type { ApiError } from "../api.js";
import { WhichSkin } from "../editor/WhichSkin.js";
import { keptUnder } from "../keeping.js";
import type { Saved } from "../keeping.js";
import type { Unkept } from "./draft.js";
import {
  WIDTHS,
  canRedo,
  canUndo,
  clearPart,
  draw,
  drawBrush,
  drawn,
  eraseAt,
  fullness,
  goOver,
  isBlank,
  newPen,
  pickColour,
  pickTool,
  pickWidth,
  redo,
  rename,
  selectPart,
  shortcutOf,
  toSkin,
  toolInHand,
  undo,
  whyNotSaved,
} from "./model.js";
import type { PenState, Tool } from "./model.js";
import { CLIP_NAMES, RIG_NAMES, RIG_PART_NAMES, TOOL_NAMES, colourName } from "./names.js";
import { Sheet } from "./Sheet.js";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "failed"; error: ApiError };

const TOOLS: readonly Tool[] = ["pen", "fill", "dots", "eraser"];

/** The rigs there are to draw to, in the order they are offered. */
const RIG_CHOICES: readonly RigId[] = ["humanoid", "creature"];

const columns: CSSProperties = {
  display: "flex",
  gap: "2rem",
  flexWrap: "wrap",
  alignItems: "flex-start",
};
const stack: CSSProperties = { display: "grid", gap: "0.75rem", justifyItems: "start" };
const row: CSSProperties = {
  display: "flex",
  gap: "0.5rem",
  flexWrap: "wrap",
  alignItems: "center",
};

// The <svg> has a viewBox and no size of its own, so it fills this box.
const previewBox: CSSProperties = {
  width: "12rem",
  height: "12rem",
  border: "1px solid #888",
  background: "#ffffff",
  lineHeight: 0,
};

function choice(selected: boolean): CSSProperties {
  return {
    font: "inherit",
    padding: "0.25rem 0.75rem",
    cursor: "pointer",
    background: selected ? "#111" : "#f0f0f0",
    color: selected ? "#fff" : "#111",
    border: "1px solid #888",
  };
}

function swatch(hex: string, selected: boolean): CSSProperties {
  return {
    width: "2rem",
    height: "2rem",
    padding: 0,
    cursor: "pointer",
    background: hex,
    border: "1px solid #888",
    outline: selected ? "3px solid #111" : "none",
    outlineOffset: "2px",
  };
}

/** A dot as wide as the line it stands for, at the size the sheet is usually shown. */
function nib(width: number): CSSProperties {
  return {
    display: "inline-block",
    width: `${width / 2}px`,
    height: `${width / 2}px`,
    borderRadius: "50%",
    background: "currentColor",
    verticalAlign: "middle",
  };
}

/**
 * The whole character, moving the way it will once it is saved, or still.
 *
 * The clock is in here, so that a frame going by redraws this and nothing
 * else: not the sheet, and not the line under the pen.
 */
function Finished({ drawing, clip }: { drawing: RenderableLineSkin; clip: ClipId | null }) {
  const nowMs = useFrameTime(clip !== null);
  if (clip === null) return <Sprite skin={drawing} />;
  const rig = RIGS[drawing.rig];
  // The preview has nothing to walk on, so the walk goes by the clock here.
  return <Sprite skin={drawing} pose={poseAt(rig, clip, phaseAt(rig.clips[clip], nowMs))} />;
}

export function PenEditor({
  state,
  onChange,
  unkept,
  onSaved,
}: {
  state: PenState;
  /** Applies one operation from `model.ts` to the state. */
  onChange: (operation: (state: PenState) => PenState) => void;
  /** Why the drawing would not be there after the page was closed, or null when it would. */
  unkept: Unkept | null;
  onSaved: (saved: Saved) => void;
}) {
  const [showOthers, setShowOthers] = useState(true);
  /** The movement the finished picture is shown in, or null for none. It is not part of the drawing. */
  const [clip, setClip] = useState<ClipId | null>("walk");
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  /**
   * The rig a new drawing was asked for, while that waits to be asked again.
   * Starting over throws the drawing away, so it takes two presses.
   */
  const [startingOver, setStartingOver] = useState<RigId | null>(null);

  const drawing = useMemo(() => drawn(state), [state]);
  const full = useMemo(() => fullness(state), [state]);
  const blocked = whyNotSaved(state);
  const canSave = blocked === null && save.kind !== "saving";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A field being typed in has an undo of its own.
      if (event.target instanceof HTMLInputElement && event.target.type === "text") return;
      const shortcut = shortcutOf(event);
      if (shortcut === null) return;
      event.preventDefault();
      onChange(shortcut === "undo" ? undo : redo);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onChange]);

  /**
   * Starts a new drawing to a rig. The parts of one rig are not the parts of
   * another, so nothing drawn can be carried over.
   */
  const startOver = (rig: RigId) => {
    // Nothing drawn is nothing to lose, and nothing to ask about.
    if (isBlank(state)) onChange(() => newPen(rig));
    else setStartingOver(rig);
  };

  /** Saves what is drawn in the place of a skin, or as a new one. */
  const onSave = async (from: string | null) => {
    setSave({ kind: "saving" });
    const { keeping } = state;
    const skin = toSkin(state);
    const result = await keepSkin(from, skin);
    if (!result.ok) {
      setSave({ kind: "failed", error: result.error });
      return;
    }
    setSave({ kind: "idle" });
    const { id } = result.value;
    onChange((s) => keptUnder(s, keeping, id));
    onSaved({ id, from, name: skin.name });
  };

  return (
    <section aria-label="ペンエディタ">
      <h2>ペンエディタ</h2>
      <WhichSkin keeping={state.keeping} />

      <div style={columns}>
        <div style={stack}>
          <div style={row}>
            <div style={row} role="group" aria-label="かたち">
              {RIG_CHOICES.map((rig) => (
                <button
                  key={rig}
                  type="button"
                  aria-pressed={state.rig === rig}
                  style={choice(state.rig === rig)}
                  onClick={() => {
                    if (rig !== state.rig) startOver(rig);
                  }}
                >
                  {RIG_NAMES[rig]}
                </button>
              ))}
            </div>
            {startingOver === null ? (
              <button type="button" onClick={() => setStartingOver(state.rig)}>
                新しく描く
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onChange(() => newPen(startingOver));
                    setStartingOver(null);
                  }}
                >
                  本当に全部消す
                </button>
                <button type="button" onClick={() => setStartingOver(null)}>
                  やめる
                </button>
              </>
            )}
          </div>

          <div style={row} role="group" aria-label="パーツ">
            {state.parts.map(({ slot }) => (
              <button
                key={slot}
                type="button"
                aria-pressed={state.slot === slot}
                style={choice(state.slot === slot)}
                onClick={() => onChange((s) => selectPart(s, slot))}
              >
                {RIG_PART_NAMES[slot]}
              </button>
            ))}
          </div>

          <Sheet
            drawing={drawing}
            slot={state.slot}
            showOthers={showOthers}
            tool={toolInHand(state)}
            colour={state.colour}
            width={state.width}
            onDraw={(line) => onChange((s) => draw(s, line))}
            onBrush={(points, widths) => onChange((s) => drawBrush(s, points, widths))}
            onDots={(cells) => onChange((s) => goOver(s, cells))}
            onErase={(x, y, reach) => onChange((s) => eraseAt(s, x, y, reach))}
          />

          <div style={row}>
            <button type="button" disabled={!canUndo(state)} onClick={() => onChange(undo)}>
              もどす
            </button>
            <button type="button" disabled={!canRedo(state)} onClick={() => onChange(redo)}>
              やりなおす
            </button>
            <label>
              <input
                type="checkbox"
                checked={showOthers}
                onChange={(event) => setShowOthers(event.target.checked)}
              />{" "}
              ほかのパーツを透かして見る
            </label>
          </div>

          <div style={row}>
            <button type="button" onClick={() => onChange(clearPart)}>
              このパーツを消す
            </button>
          </div>

          <form
            style={row}
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave) void onSave(state.keeping.id);
            }}
          >
            <input
              aria-label="スキンの名前"
              placeholder="スキンの名前"
              value={state.name}
              maxLength={SKIN_SPEC.maxNameLength}
              onChange={(event) => {
                const name = event.target.value;
                onChange((s) => rename(s, name));
              }}
            />
            <button type="submit" disabled={!canSave}>
              {save.kind === "saving" ? "保存中…" : "保存"}
            </button>
            {state.keeping.id !== null && (
              <button type="button" disabled={!canSave} onClick={() => void onSave(null)}>
                べつのスキンとして保存
              </button>
            )}
          </form>
          {save.kind === "failed" && <p role="alert">保存できなかった（{save.error.kind}）</p>}
          {blocked === "too_large" && (
            <p role="alert">描いたものが多すぎて保存できない。いくつか消すと保存できる。</p>
          )}
          {unkept === "too_large" && (
            <p role="alert">
              描いたものが多すぎて、いまの絵を覚えておけない。ページを閉じると、多すぎになる前の絵に戻る。
            </p>
          )}
          {unkept === "refused" && (
            <p role="alert">
              このブラウザは、いまの絵を覚えておけない。ページを閉じると、残らない。
            </p>
          )}
        </div>

        <div style={stack}>
          <div style={row} role="group" aria-label="どうぐ">
            {TOOLS.map((tool) => (
              <button
                key={tool}
                type="button"
                aria-pressed={toolInHand(state) === tool}
                style={choice(toolInHand(state) === tool)}
                onClick={() => onChange((s) => pickTool(s, tool))}
              >
                {TOOL_NAMES[tool]}
              </button>
            ))}
          </div>

          <div style={row} role="group" aria-label="太さ">
            {WIDTHS.map((width) => (
              <button
                key={width}
                type="button"
                aria-label={`太さ${width}`}
                aria-pressed={state.width === width}
                style={{ ...choice(state.width === width), minWidth: "3rem", minHeight: "3rem" }}
                onClick={() => onChange((s) => pickWidth(s, width))}
              >
                <span style={nib(width)} />
              </button>
            ))}
          </div>

          <div style={row} role="group" aria-label="色">
            {state.palette.map((entry, i) => (
              <button
                key={entry.id}
                type="button"
                aria-label={colourName(entry.id)}
                aria-pressed={state.colour === i + 1}
                data-colour={entry.id}
                style={swatch(entry.hex, state.colour === i + 1)}
                onClick={() => onChange((s) => pickColour(s, i + 1))}
              />
            ))}
          </div>

          <div>
            <p style={{ margin: 0 }}>できあがり</p>
            <div style={previewBox} data-preview>
              <Finished drawing={drawing} clip={clip} />
            </div>
            <div style={{ ...row, marginTop: "0.5rem" }} role="group" aria-label="うごき">
              <button
                type="button"
                aria-pressed={clip === null}
                style={choice(clip === null)}
                onClick={() => setClip(null)}
              >
                うごかさない
              </button>
              {CLIP_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={clip === id}
                  style={choice(clip === id)}
                  onClick={() => setClip(id)}
                >
                  {CLIP_NAMES[id]}
                </button>
              ))}
            </div>
          </div>

          <p style={{ margin: 0 }} data-fullness>
            描いた量{Math.ceil(full * 100)}%（100%まで保存できる）
          </p>
        </div>
      </div>
    </section>
  );
}
