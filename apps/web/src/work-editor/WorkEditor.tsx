/**
 * The work editor: what a work is called, who is drawn in what, and which
 * stages are played, in what order.
 *
 * The state lives in the caller, and everything done to it is `arranged` in
 * `model.ts`. This file asks for what there is to choose from, once, when it
 * opens, and lays it out.
 *
 * The names of the cast are put on the page as the words of a script are: as
 * text and as the value of a text field, and in no other way. A stage is
 * called by its number wherever a name would have to go into an attribute.
 */

import { useMemo, useState } from "react";
import type { CSSProperties, Dispatch } from "react";

import { CAST_ROLES, SAMPLE_STAGE_ID, WORK_LIMITS } from "@mba/core";
import type { CastRole, Listed, TalkSpeaker } from "@mba/core";
import type { PaletteEntry, RenderableSkin } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import { AskedTwice } from "../AskedTwice.js";
import { fetchStages, keepWork } from "../api.js";
import type { ApiError } from "../api.js";
import { called, nameOf } from "../listed.js";
import { Loaded } from "../loaded.js";
import { fetchShelf } from "../look/load.js";
import type { Shelf } from "../look/load.js";
import { UNLISTED } from "../look/model.js";
import { SkinShelf } from "../look/SkinShelf.js";
import { NotKept } from "../NotKept.js";
import { hrefs } from "../route.js";
import { startCast, usePictures } from "../stage/cast.js";
import type { Cast, Pictures } from "../stage/cast.js";
import { SPEAKER_NAMES } from "../stage/names.js";
import type { Unkept } from "../useDraft.js";
import { canAddStage, toDesign, whyNotKept } from "./model.js";
import type { ArrangeEvent, Arranging } from "./model.js";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "failed"; error: ApiError };

const row: CSSProperties = {
  display: "flex",
  gap: "0.5rem",
  flexWrap: "wrap",
  alignItems: "center",
  margin: "0.75rem 0",
};

export function WorkEditor({
  state,
  dispatch,
  unkept,
  onSaved,
}: {
  state: Arranging;
  dispatch: Dispatch<ArrangeEvent>;
  /** Why the work would not be there after the page was closed, or null when it would. */
  unkept: Unkept | null;
  /** The work was kept under this id. */
  onSaved: (id: string) => void;
}) {
  // A picture that was chosen before may be on no list any more. It is asked for by its id beside the rest.
  const [shelf] = useState(() => fetchShelf(Object.values(state.skins)));
  // What those are drawn in for whom no picture is chosen, as on a stage played by itself.
  const [usual] = useState(() => startCast());
  const [stages] = useState(fetchStages);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const blocked = whyNotKept(state);

  const onSave = async () => {
    setSave({ kind: "saving" });
    const { keeping } = state;
    const result = await keepWork(keeping.id, toDesign(state));
    if (!result.ok) {
      setSave({ kind: "failed", error: result.error });
      return;
    }
    setSave({ kind: "idle" });
    dispatch({ kind: "kept", saved: keeping, id: result.value.id });
    onSaved(result.value.id);
  };

  return (
    <section aria-label="さくひんエディタ">
      <h2>さくひんエディタ</h2>
      <p data-which>
        {state.keeping.id === null
          ? "あたらしいさくひんを作っている。"
          : "保存してあるさくひんを、なおしている。"}
      </p>
      <p>
        <label>
          なまえ{" "}
          <input
            value={state.name}
            maxLength={WORK_LIMITS.maxNameLength}
            onChange={(event) => dispatch({ kind: "named", name: event.target.value })}
          />
        </label>
      </p>

      <section aria-label="だれが出るか">
        <h3>だれが出るか</h3>
        <Loaded
          from={shelf}
          waiting={<p>読み込み中…</p>}
          failed={(error) => <p role="alert">絵を読み込めなかった（{error.kind}）</p>}
        >
          {(loaded) => <Casting state={state} dispatch={dispatch} shelf={loaded} usual={usual} />}
        </Loaded>
      </section>

      <section aria-label="ならべるステージ">
        <h3>ならべるステージ</h3>
        <Order state={state} dispatch={dispatch} />
        <Loaded
          from={stages}
          waiting={<p>読み込み中…</p>}
          failed={(error) => <p role="alert">ステージを読み込めなかった（{error.kind}）</p>}
        >
          {(all) => <Addable state={state} dispatch={dispatch} stages={all} />}
        </Loaded>
      </section>

      <div style={row}>
        <button
          type="button"
          disabled={blocked !== null || save.kind === "saving"}
          onClick={() => void onSave()}
        >
          {save.kind === "saving" ? "保存中…" : "保存"}
        </button>
        <AskedTwice
          of={state}
          label="新しく作る"
          really="本当に全部消す"
          onYes={() => dispatch({ kind: "started_anew" })}
        />
      </div>
      {save.kind === "failed" && <p role="alert">保存できなかった（{save.error.kind}）</p>}
      {blocked === "bad_name" && <p data-blocked>なまえを入れると、保存できる。</p>}
      {blocked === "bad_stage_count" && <p data-blocked>ステージを 1 つ入れると、保存できる。</p>}
      {blocked === "bad_cast_name" && <p role="alert">このさくひんは保存できない（{blocked}）</p>}
      <NotKept what="さくひん" unkept={unkept} />
      <p>
        保存すると、さくひんの一覧に入って、だれでも遊べる。保存したあとも、なおして保存すれば、そのさくひんが変わる。
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------

/** Who each of the cast is, in words. A Record, so a part without a name is a type error. */
const ROLE_NAMES: Record<CastRole, string> = { ...SPEAKER_NAMES, enemy: "てき" };

/** What each is drawn in where no picture is chosen, in words. */
const USUAL: Record<CastRole, string> = {
  me: "遊ぶ人が着ている見た目",
  enemy: "いつものてき",
  friend: "いつものともだち",
};

/** The two who talk have a name to be called by. An enemy says nothing. */
function talks(role: CastRole): role is TalkSpeaker {
  return role !== "enemy";
}

const cards: CSSProperties = { display: "flex", gap: "1rem", flexWrap: "wrap" };

const card: CSSProperties = {
  display: "grid",
  gap: "0.375rem",
  justifyItems: "start",
  alignContent: "start",
  width: "13rem",
  padding: "0.75rem",
  border: "1px solid #888",
  wordBreak: "break-all",
};

/** The <svg> has a viewBox and no size of its own, so it fills this box. */
const portrait: CSSProperties = {
  width: "6rem",
  height: "6rem",
  lineHeight: 0,
  border: "1px solid #888",
  background: "#ffffff",
};

const input: CSSProperties = { font: "inherit", width: "100%", boxSizing: "border-box" };

const NO_COLOURS: readonly PaletteEntry[] = [];

/** What one of the cast looks like where no picture is chosen: as `pictures` has them on any stage. */
function usualLook(
  role: CastRole,
  { worn, enemySkin, friendSkin, friendColours }: Pictures,
): { skin: RenderableSkin | null; colours: readonly PaletteEntry[] } {
  switch (role) {
    case "me":
      return { skin: worn?.look ?? null, colours: worn?.appearance.colours ?? NO_COLOURS };
    case "enemy":
      return { skin: enemySkin, colours: NO_COLOURS };
    case "friend":
      return { skin: friendSkin, colours: friendColours };
  }
}

/** The three of the cast side by side, and under them the pictures there are for the one that is being drawn. */
function Casting({
  state: { skins, names },
  dispatch,
  shelf,
  usual,
}: {
  state: Arranging;
  dispatch: Dispatch<ArrangeEvent>;
  shelf: Shelf;
  /** Everybody as they are drawn where nobody chooses. */
  usual: Cast;
}) {
  const pictures = usePictures(usual);
  const [picking, setPicking] = useState<CastRole | null>(null);
  // What somebody has just drawn is what they look for, as in the list of stages.
  const newestFirst = useMemo(() => [...shelf.skins].reverse(), [shelf]);
  const listed = useMemo(() => new Map(shelf.skins.map((skin) => [skin.id, skin])), [shelf]);

  /** What the picture of one of the cast is called, or what they are drawn in without one. */
  const caption = (role: CastRole): string => {
    const id = skins[role];
    if (id === undefined) return USUAL[role];
    const skin = listed.get(id);
    return skin === undefined ? UNLISTED : nameOf(skin);
  };

  const picked = picking === null ? undefined : skins[picking];
  return (
    <>
      <div style={cards}>
        {CAST_ROLES.map((role) => {
          const id = skins[role];
          const { skin, colours } =
            id === undefined
              ? usualLook(role, pictures)
              : { skin: shelf.drawings.get(id) ?? null, colours: NO_COLOURS };
          return (
            <div key={role} role="group" aria-label={ROLE_NAMES[role]} style={card}>
              <strong>{ROLE_NAMES[role]}</strong>
              <span style={portrait} data-portrait={role}>
                {skin !== null && <Sprite skin={skin} colours={colours} />}
              </span>
              <span data-chosen>{caption(role)}</span>
              <button
                type="button"
                aria-expanded={picking === role}
                onClick={() => setPicking(picking === role ? null : role)}
              >
                絵をえらぶ
              </button>
              {talks(role) && (
                <label>
                  なまえ{" "}
                  <input
                    value={names[role]}
                    placeholder={SPEAKER_NAMES[role]}
                    maxLength={WORK_LIMITS.maxCastNameLength}
                    style={input}
                    onChange={(event) =>
                      dispatch({ kind: "cast_named", who: role, name: event.target.value })
                    }
                  />
                </label>
              )}
            </div>
          );
        })}
      </div>

      {picking !== null && (
        <section aria-label={`${ROLE_NAMES[picking]}の絵`}>
          <h4>{ROLE_NAMES[picking]}の絵</h4>
          <p>
            <button
              type="button"
              aria-pressed={picked === undefined}
              onClick={() => dispatch({ kind: "cast_picked", role: picking, skinId: null })}
            >
              {USUAL[picking]}にする
            </button>
          </p>
          <SkinShelf
            skins={newestFirst}
            drawings={shelf.drawings}
            chosenId={picked}
            onChoose={(skinId) => dispatch({ kind: "cast_picked", role: picking, skinId })}
          />
        </section>
      )}
      <p>
        絵は、ペンエディタとスキンエディタで描いて、保存すると、ここに出る。てきは、どのステージのてきも、この絵になる。なまえは、ふきだしに出る。
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------

/** The stages of the work in the order they are played, each with what can be done to it. */
function Order({
  state: { stages },
  dispatch,
}: {
  state: Arranging;
  dispatch: Dispatch<ArrangeEvent>;
}) {
  return (
    <>
      <p data-count>
        {stages.length}／{WORK_LIMITS.maxStages}
      </p>
      {stages.length > 0 && (
        <ol aria-label="遊ぶ順">
          {/* A stage has nothing to go by but its place: the same one can be here twice. */}
          {stages.map((stage, at) => (
            <li key={at}>
              <span data-stage-name>{stage.name}</span>{" "}
              <button
                type="button"
                aria-label={`${at + 1} ばんめをうえへ`}
                disabled={at === 0}
                onClick={() => dispatch({ kind: "stage_moved", at, by: -1 })}
              >
                ↑
              </button>{" "}
              <button
                type="button"
                aria-label={`${at + 1} ばんめをしたへ`}
                disabled={at === stages.length - 1}
                onClick={() => dispatch({ kind: "stage_moved", at, by: 1 })}
              >
                ↓
              </button>{" "}
              <button
                type="button"
                aria-label={`${at + 1} ばんめをはずす`}
                onClick={() => dispatch({ kind: "stage_removed", at })}
              >
                はずす
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

const plain: CSSProperties = {
  listStyle: "none",
  margin: 0,
  padding: 0,
  display: "flex",
  gap: "0.5rem",
  flexWrap: "wrap",
};

/**
 * The stages there are to put in, each a button that puts it after the ones
 * that are in. The stage that comes with the game is not among them: it is
 * not a row, so a work has no way to point at it.
 */
function Addable({
  state,
  dispatch,
  stages,
}: {
  state: Arranging;
  dispatch: Dispatch<ArrangeEvent>;
  stages: readonly Listed[];
}) {
  const made = stages.filter((stage) => stage.id !== SAMPLE_STAGE_ID);
  const room = canAddStage(state);
  return (
    <>
      <p>押したステージが、いちばん後ろに入る。</p>
      <ul aria-label="入れられるステージ" style={plain}>
        {made.map((stage) => (
          <li key={stage.id}>
            <button
              type="button"
              disabled={!room}
              onClick={() =>
                dispatch({ kind: "stage_added", stage: { id: stage.id, name: stage.name } })
              }
            >
              ＋{called(stage)}
            </button>
          </li>
        ))}
      </ul>
      {made.length === 0 && <p data-none>まだ、作ったステージが無い。</p>}
      <p>
        ステージは、<a href={hrefs.stageEditor}>ステージエディタ</a>
        で作って保存すると、ここに出る。「みほんのステージ」は入れられない。エディタで開いて保存すると、自分のステージになって、入れられる。
      </p>
    </>
  );
}
