/**
 * The work editor: what a work is called, who is drawn in what, and which
 * stages are played, or which maps are walked through, in what order, and
 * with which monster.
 *
 * The state lives in the caller, and everything done to it is `arranged` in
 * `model.ts`. This file asks for what there is to choose from, once, when it
 * opens, and lays it out.
 *
 * The names of the cast are put on the page as the words of a script are: as
 * text and as the value of a text field, and in no other way. A stage or a
 * map is called by its number wherever a name would have to go into an
 * attribute.
 */

import { useMemo, useState } from "react";
import type { CSSProperties, Dispatch, ReactNode } from "react";

import { CAST_ROLES, SAMPLE_STAGE_ID, WORK_KINDS, WORK_LIMITS } from "@mba/core";
import type { CastRole, OfferedSpecies, TalkSpeaker, WorkKind } from "@mba/core";
import type { PaletteEntry, RenderableSkin } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import { AskedTwice } from "../AskedTwice.js";
import { fetchOffered, fetchOwnMaps, fetchStages, keepWork } from "../api.js";
import type { ApiError } from "../api.js";
import { called, nameOf } from "../listed.js";
import { Loaded } from "../loaded.js";
import { fetchShelf } from "../look/load.js";
import type { Shelf } from "../look/load.js";
import { UNLISTED } from "../look/model.js";
import { SkinShelf } from "../look/SkinShelf.js";
import { NotKept } from "../NotKept.js";
import { Portrait } from "../Portrait.js";
import { hrefs } from "../route.js";
import { startCast, usePictures } from "../stage/cast.js";
import type { Cast, Pictures } from "../stage/cast.js";
import { SPEAKER_NAMES } from "../stage/names.js";
import type { Unkept } from "../useDraft.js";
import { canAddMap, canAddStage, toDesign, whyNotKept } from "./model.js";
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
  const [maps] = useState(fetchOwnMaps);
  const [offered] = useState(fetchOffered);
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

      <div style={row} role="group" aria-label="さくひんのしゅるい">
        {WORK_KINDS.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={state.kind === each}
            style={kindStyle(state.kind === each)}
            onClick={() => dispatch({ kind: "kind_picked", of: each })}
          >
            {KINDS[each].pick}
          </button>
        ))}
      </div>
      <p data-kind>{KINDS[state.kind].about}</p>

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

      {state.kind === "stages" ? (
        <section aria-label="ならべるステージ">
          <h3>ならべるステージ</h3>
          <Order
            names={state.stages.map((stage) => stage.name)}
            max={WORK_LIMITS.maxStages}
            of="stage"
            onMove={(at, by) => dispatch({ kind: "stage_moved", at, by })}
            onRemove={(at) => dispatch({ kind: "stage_removed", at })}
          />
          <Loaded
            from={stages}
            waiting={<p>読み込み中…</p>}
            failed={(error) => <p role="alert">ステージを読み込めなかった（{error.kind}）</p>}
          >
            {(all) => (
              <Addable
                of="stage"
                // The stage that comes with the game is not among them: it is
                // not a row, so a work has no way to point at it.
                items={all
                  .filter((stage) => stage.id !== SAMPLE_STAGE_ID)
                  .map((stage) => ({ id: stage.id, name: stage.name, label: called(stage) }))}
                room={canAddStage(state)}
                onAdd={(stage) => dispatch({ kind: "stage_added", stage })}
              >
                ステージは、<a href={hrefs.stageEditor}>ステージエディタ</a>
                で作って保存すると、ここに出る。「みほんのステージ」は入れられない。エディタで開いて保存すると、自分のステージになって、入れられる。
              </Addable>
            )}
          </Loaded>
        </section>
      ) : (
        <>
          <section aria-label="ならべるマップ">
            <h3>ならべるマップ</h3>
            <Order
              names={state.maps.map((map) => map.name)}
              max={WORK_LIMITS.maxMaps}
              of="map"
              onMove={(at, by) => dispatch({ kind: "map_moved", at, by })}
              onRemove={(at) => dispatch({ kind: "map_removed", at })}
            />
            <Loaded
              from={maps}
              waiting={<p>読み込み中…</p>}
              failed={(error) => <p role="alert">マップを読み込めなかった（{error.kind}）</p>}
            >
              {(own) => (
                <Addable
                  of="map"
                  items={own.map((map) => ({ ...map, label: map.name }))}
                  room={canAddMap(state)}
                  onAdd={(map) => dispatch({ kind: "map_added", map })}
                >
                  マップは、<a href={hrefs.mapEditor}>マップエディタ</a>
                  で作って保存すると、ここに出る。入れられるのは、自分で作ったマップだけ。
                </Addable>
              )}
            </Loaded>
            <p>
              1
              ばんめのマップから歩きはじめる。出口に乗ると、つぎのマップへ進む。さいごのマップの出口が、ゴール。
            </p>
          </section>
          <section aria-label="さいしょのなかま">
            <h3>さいしょのなかま</h3>
            <Loaded
              from={offered}
              waiting={<p>読み込み中…</p>}
              failed={(error) => <p role="alert">モンスターを読み込めなかった（{error.kind}）</p>}
            >
              {(all) => <Partner state={state} dispatch={dispatch} offered={all} />}
            </Loaded>
          </section>
        </>
      )}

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
      {blocked === "bad_map_count" && <p data-blocked>マップを 1 つ入れると、保存できる。</p>}
      {blocked === "bad_cast_name" && <p role="alert">このさくひんは保存できない（{blocked}）</p>}
      <NotKept what="さくひん" unkept={unkept} />
      <p>
        保存すると、さくひんの一覧に入って、だれでも遊べる。保存したあとも、なおして保存すれば、そのさくひんが変わる。
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------

/** What the choice is kept as in the page while nobody is chosen. No id is empty. */
const NOBODY = "";

/** What a monster is called that was chosen, and that is not on the list any more. */
const UNLISTED_MONSTER = "いまは一覧に無いモンスター";

/**
 * The monster whoever plays the work is given: one of the player's own, one
 * that comes with the game, or the one everybody begins the game with.
 *
 * One that was chosen stays chosen where it is on no list any more, as a
 * picture of the cast does. The server says whether the work may go on
 * having it: one of the player's own that was put away, it may.
 */
function Partner({
  state: { partnerId },
  dispatch,
  offered,
}: {
  state: Arranging;
  dispatch: Dispatch<ArrangeEvent>;
  offered: readonly OfferedSpecies[];
}) {
  const chosen = offered.find((each) => each.id === partnerId);
  const unlisted = partnerId !== null && chosen === undefined;
  return (
    <>
      <div style={row}>
        {chosen !== undefined && (
          <span data-partner>
            <Portrait key={chosen.skinId} skinId={chosen.skinId} size="4rem" />
          </span>
        )}
        <label style={choice}>
          遊ぶ人がもらうモンスター{" "}
          <select
            style={choice}
            value={partnerId ?? NOBODY}
            onChange={(event) => {
              const picked = event.target.value;
              dispatch({ kind: "partner_picked", speciesId: picked === NOBODY ? null : picked });
            }}
          >
            <option value={NOBODY}>えらばない（はじめのモンスター）</option>
            {unlisted && <option value={partnerId}>{UNLISTED_MONSTER}</option>}
            {/* What a monster is called is the text of its choice, and nothing else of it. */}
            {offered.map((each) => (
              <option key={each.id} value={each.id}>
                {each.mine ? `${each.name}（自分で作った）` : each.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {unlisted && (
        <p data-partner-unlisted>
          えらんであるモンスターは、いまは一覧に無い。保存できないときは、えらび直す。
        </p>
      )}
      <p>
        このさくひんを、はじめて遊ぶ人がもらう。もう遊びはじめた人のモンスターは、変わらない。モンスターは、
        <a href={hrefs.monsterEditor}>モンスターエディタ</a>で作れる。
      </p>
    </>
  );
}

// A choice is as wide as the longest name in it, and a name may be wider than
// the window. Neither the choice nor what it is labelled with is wider than
// the row they are in.
const choice: CSSProperties = { maxWidth: "100%" };

/** What each kind of work is, on the button that picks it and under the two. */
const KINDS: Record<WorkKind, { pick: string; about: string }> = {
  stages: {
    pick: "ステージをならべる",
    about: "よこから見たステージを、じゅんばんに遊ぶさくひん。",
  },
  maps: {
    pick: "マップをならべる",
    about: "うえから見たマップを歩いて、草むらでバトルするさくひん。",
  },
};

/** The kind the work is of is the dark one, as the brush in hand is in the editors. */
function kindStyle(selected: boolean): CSSProperties {
  return {
    font: "inherit",
    padding: "0.25rem 0.75rem",
    cursor: "pointer",
    background: selected ? "#111" : "#f0f0f0",
    color: selected ? "#fff" : "#111",
    border: "1px solid #888",
  };
}

/** Who is drawn in a work of each kind. On a map there is whoever plays, and nobody else. */
const DRAWN: Record<WorkKind, readonly CastRole[]> = { stages: CAST_ROLES, maps: ["me"] };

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

/** Those of the cast who are drawn side by side, and under them the pictures there are for the one that is being drawn. */
function Casting({
  state: { skins, names, kind },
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
  const [picked, setPicking] = useState<CastRole | null>(null);
  const drawn = DRAWN[kind];
  // Whoever was being drawn may not be in a work of the kind it is now.
  const picking = picked !== null && drawn.includes(picked) ? picked : null;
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

  const chosen = picking === null ? undefined : skins[picking];
  return (
    <>
      <div style={cards}>
        {drawn.map((role) => {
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
              {talks(role) && kind === "stages" && (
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
              aria-pressed={chosen === undefined}
              onClick={() => dispatch({ kind: "cast_picked", role: picking, skinId: null })}
            >
              {USUAL[picking]}にする
            </button>
          </p>
          <SkinShelf
            skins={newestFirst}
            drawings={shelf.drawings}
            chosenId={chosen}
            onChoose={(skinId) => dispatch({ kind: "cast_picked", role: picking, skinId })}
          />
        </section>
      )}
      <p>
        絵は、ペンエディタとスキンエディタで描いて、保存すると、ここに出る。
        {kind === "stages"
          ? "てきは、どのステージのてきも、この絵になる。なまえは、ふきだしに出る。"
          : "マップを歩くのは、じぶんだけ。"}
      </p>
    </>
  );
}

// ---------------------------------------------------------------------------

/** What the two lists are called, for whoever cannot see them, and what marks a name in each. */
const LISTS = {
  stage: { order: "遊ぶ順", addable: "入れられるステージ", none: "まだ、作ったステージが無い。" },
  map: { order: "ならぶ順", addable: "入れられるマップ", none: "まだ、作ったマップが無い。" },
} as const;

type Listable = keyof typeof LISTS;

/** The stages or the maps of the work in the order they come, each with what can be done to it. */
function Order({
  names,
  max,
  of,
  onMove,
  onRemove,
}: {
  names: readonly string[];
  /** How many there may be. */
  max: number;
  of: Listable;
  onMove: (at: number, by: -1 | 1) => void;
  onRemove: (at: number) => void;
}) {
  return (
    <>
      <p data-count>
        {names.length}／{max}
      </p>
      {names.length > 0 && (
        <ol aria-label={LISTS[of].order}>
          {/* One of them has nothing to go by but its place: the same one can be here twice. */}
          {names.map((name, at) => (
            <li key={at}>
              <span
                data-stage-name={of === "stage" ? "" : undefined}
                data-map-name={of === "map" ? "" : undefined}
              >
                {name}
              </span>{" "}
              <button
                type="button"
                aria-label={`${at + 1} ばんめをうえへ`}
                disabled={at === 0}
                onClick={() => onMove(at, -1)}
              >
                ↑
              </button>{" "}
              <button
                type="button"
                aria-label={`${at + 1} ばんめをしたへ`}
                disabled={at === names.length - 1}
                onClick={() => onMove(at, 1)}
              >
                ↓
              </button>{" "}
              <button
                type="button"
                aria-label={`${at + 1} ばんめをはずす`}
                onClick={() => onRemove(at)}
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

/** What there is to put in, each a button that puts it after the ones that are in. */
function Addable({
  of,
  items,
  room,
  onAdd,
  children,
}: {
  of: Listable;
  /** What there is, each with what its button says: its name, and whose it is where that is said. */
  items: readonly { id: string; name: string; label: string }[];
  /** Whether there is room for another. */
  room: boolean;
  onAdd: (item: { id: string; name: string }) => void;
  /** Where these are made, in a sentence. */
  children: ReactNode;
}) {
  return (
    <>
      <p>押したものが、いちばん後ろに入る。</p>
      <ul aria-label={LISTS[of].addable} style={plain}>
        {items.map(({ id, name, label }) => (
          <li key={id}>
            <button type="button" disabled={!room} onClick={() => onAdd({ id, name })}>
              ＋{label}
            </button>
          </li>
        ))}
      </ul>
      {items.length === 0 && <p data-none>{LISTS[of].none}</p>}
      <p>{children}</p>
    </>
  );
}
