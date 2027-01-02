/**
 * The monster editor: what a monster is called, what it is drawn in, how
 * strong it is and which moves it knows; the small form a move is made in;
 * and the monsters the player has kept.
 *
 * The state lives in the caller, and everything done to it is `shaped` in
 * `model.ts`. This file asks for what there is to choose from when it opens,
 * and again once something was kept, says what happened, and lays it out.
 * "保存した" is said of the monster as it was sent, and of no other
 * (`isAsSaved`).
 *
 * A monster is not met by itself. It is put in the grass of a map, in the map
 * editor, or given to whoever plays a work, in the work editor: so keeping
 * one leads nowhere, and says where to go next.
 *
 * What a monster and a move are called is put on the page as text, and as
 * the value of a text field, and in no other way. Where a name would have to
 * go into an attribute, a move and a kept monster are called by their number.
 */

import { useMemo, useState } from "react";
import type { CSSProperties, Dispatch } from "react";

import { MOVE_LIMITS, SPECIES_LIMITS } from "@mba/core";
import type { OfferedMove, OfferedSpecies } from "@mba/core";

import { AskedTwice } from "../AskedTwice.js";
import { fetchMoves, fetchOffered, keepMove, keepSpecies } from "../api.js";
import type { ApiError } from "../api.js";
import { asSent, isAsSaved } from "../keeping.js";
import type { SaveState } from "../keeping.js";
import { nameOf } from "../listed.js";
import { Loaded, remember, useSettled } from "../loaded.js";
import { fetchShelf } from "../look/load.js";
import type { Shelf } from "../look/load.js";
import { UNLISTED } from "../look/model.js";
import { SkinShelf } from "../look/SkinShelf.js";
import { Portrait } from "../Portrait.js";
import { hrefs } from "../route.js";
import { STATS, canToggle, toInput, toMove, whyMoveNotKept, whyNotKept } from "./model.js";
import type { ShapeEvent, Shaping, Stat } from "./model.js";

const row: CSSProperties = {
  display: "flex",
  gap: "0.5rem",
  flexWrap: "wrap",
  alignItems: "center",
  margin: "0.75rem 0",
};

/** Asks again, and shows the answer once it is in: what is on the page stays there until then. */
function asked<T>(ask: () => Promise<T>, show: (answer: Promise<T>) => void): void {
  const answer = remember(ask());
  void answer.then(() => show(answer));
}

export function MonsterEditor({
  state,
  dispatch,
}: {
  state: Shaping;
  dispatch: Dispatch<ShapeEvent>;
}) {
  const [shelf] = useState(() => fetchShelf([]));
  const [moves, setMoves] = useState(() => {
    const asked = fetchMoves();
    // The monster in hand may be older than this list: given a move that was
    // put away while another screen was looked at.
    void asked.then((all) => {
      if (all.ok) dispatch({ kind: "held_to", offered: all.value.map((move) => move.id) });
    });
    return asked;
  });
  const [monsters, setMonsters] = useState(fetchOffered);
  const [save, setSave] = useState<SaveState<ApiError>>({ kind: "idle" });
  const [moveSave, setMoveSave] = useState<SaveState<ApiError>>({ kind: "idle" });
  const blocked = whyNotKept(state);
  // A monster that is opened is held to the moves there are to choose, so none is opened before they are known.
  const known = useSettled(moves);
  const choosable = known?.ok === true ? known.value.map((move) => move.id) : null;

  const onSave = async () => {
    setSave({ kind: "saving" });
    const { keeping } = state;
    const input = toInput(state);
    const result = await keepSpecies(keeping.id, input);
    if (!result.ok) {
      setSave({ kind: "failed", error: result.error });
      return;
    }
    // Of what was sent. What was changed since is not kept, and is not said to be.
    setSave({ kind: "saved", sent: asSent(input) });
    dispatch({ kind: "kept", saved: keeping, id: result.value.id });
    // The list is the server's: what it shows after this is what came back out of the database.
    asked(fetchOffered, setMonsters);
  };

  const onKeepMove = async () => {
    setMoveSave({ kind: "saving" });
    const { keeping } = state.move;
    const result = await keepMove(keeping.id, toMove(state.move));
    if (!result.ok) {
      setMoveSave({ kind: "failed", error: result.error });
      return;
    }
    setMoveSave({ kind: "idle" });
    dispatch({ kind: "move_kept", saved: keeping, id: result.value.id });
    // The monsters are not asked for again: what is shown of one here has none of its moves in it,
    // and a move that was written over has the id it had.
    asked(fetchMoves, setMoves);
  };

  return (
    <section aria-label="モンスターエディタ">
      <h2>モンスターエディタ</h2>
      <p data-which>
        {state.keeping.id === null
          ? "あたらしいモンスターを作っている。"
          : "保存してあるモンスターを、なおしている。"}
      </p>
      <p>
        <label>
          なまえ{" "}
          <input
            value={state.name}
            maxLength={SPECIES_LIMITS.maxNameLength}
            onChange={(event) => dispatch({ kind: "named", name: event.target.value })}
          />
        </label>
      </p>

      <section aria-label="絵">
        <h3>絵</h3>
        <Loaded
          from={shelf}
          waiting={<p>読み込み中…</p>}
          failed={(error) => <p role="alert">絵を読み込めなかった（{error.kind}）</p>}
        >
          {(loaded) => <Drawing state={state} tell={dispatch} shelf={loaded} />}
        </Loaded>
      </section>

      <section aria-label="つよさ">
        <h3>つよさ</h3>
        <div style={row}>
          {STATS.map((stat) => (
            <label key={stat}>
              {STAT_NAMES[stat]}{" "}
              <input
                type="number"
                min={1}
                max={SPECIES_LIMITS.maxStat}
                value={state[stat]}
                style={number}
                onChange={(event) =>
                  dispatch({ kind: "stat_set", stat, value: Number(event.target.value) })
                }
              />
            </label>
          ))}
        </div>
        <p>
          レベル 1 のときの数。どれも 1 から {SPECIES_LIMITS.maxStat}{" "}
          まで。レベルが上がると、ふえる。
        </p>
      </section>

      <section aria-label="おぼえるわざ">
        <h3>おぼえるわざ</h3>
        <Loaded
          from={moves}
          waiting={<p>読み込み中…</p>}
          failed={(error) => <p role="alert">わざを読み込めなかった（{error.kind}）</p>}
        >
          {(all) => <Moves state={state} tell={dispatch} moves={all} />}
        </Loaded>

        <section aria-label="わざを作る">
          <h4>{state.move.keeping.id === null ? "わざを作る" : "わざをなおす"}</h4>
          <div style={row}>
            <label>
              わざのなまえ{" "}
              <input
                value={state.move.name}
                maxLength={MOVE_LIMITS.maxNameLength}
                onChange={(event) => dispatch({ kind: "move_named", name: event.target.value })}
              />
            </label>
            <label>
              いりょく{" "}
              <input
                type="number"
                min={1}
                max={MOVE_LIMITS.maxPower}
                value={state.move.power}
                style={number}
                onChange={(event) =>
                  dispatch({ kind: "move_power_set", power: Number(event.target.value) })
                }
              />
            </label>
            <button
              type="button"
              // Not before the list is read: a move made earlier than that would be
              // one the monster knows and the list has not, and be left out.
              disabled={
                whyMoveNotKept(state.move) !== null ||
                moveSave.kind === "saving" ||
                known === undefined
              }
              onClick={() => void onKeepMove()}
            >
              {state.move.keeping.id === null ? "わざを作る" : "わざを書きかえる"}
            </button>
            {state.move.keeping.id !== null && (
              <button type="button" onClick={() => dispatch({ kind: "move_left" })}>
                やめる
              </button>
            )}
          </div>
          {moveSave.kind === "failed" && (
            <p role="alert">わざを保存できなかった（{moveSave.error.kind}）</p>
          )}
          <p>
            作ったわざは、上の一覧に出て、自分のモンスターにおぼえさせられる。「なおす」で書きかえると、そのわざをおぼえているモンスターのわざも、変わる。
          </p>
        </section>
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
      {isAsSaved(save, toInput(state)) && (
        <p>
          <span role="status">保存した。</span> <a href={hrefs.mapEditor}>マップエディタ</a>
          で、草むらに出せる。<a href={hrefs.workEditor}>さくひんエディタ</a>
          で、さくひんのなかまにできる。
        </p>
      )}
      {save.kind === "failed" && <p role="alert">保存できなかった（{save.error.kind}）</p>}
      {blocked !== null && <p data-blocked>{BLOCKED[blocked]}</p>}
      <p>
        保存すると、じぶんのモンスターに入る。保存したあとも、なおして保存すれば、そのモンスターが変わる。
      </p>

      <section aria-label="じぶんのモンスター">
        <h3>じぶんのモンスター</h3>
        <Loaded
          from={monsters}
          waiting={<p>読み込み中…</p>}
          failed={(error) => <p role="alert">モンスターを読み込めなかった（{error.kind}）</p>}
        >
          {(all) => (
            <Kept
              monsters={all.filter((each) => each.mine)}
              onOpen={
                choosable === null
                  ? null
                  : (species) => dispatch({ kind: "opened", species, offered: choosable })
              }
            />
          )}
        </Loaded>
      </section>
    </section>
  );
}

// ---------------------------------------------------------------------------

/** What each of the three numbers is called. A Record, so a number without a name is a type error. */
const STAT_NAMES: Record<Stat, string> = { maxHp: "HP", attack: "こうげき", defense: "ぼうぎょ" };

/** What is missing, in words, for each reason a monster cannot be kept. */
const BLOCKED: Record<NonNullable<ReturnType<typeof whyNotKept>>, string> = {
  bad_name: "なまえを入れると、保存できる。",
  no_picture: "絵をえらぶと、保存できる。",
  bad_stat: `HP・こうげき・ぼうぎょを、1 から ${SPECIES_LIMITS.maxStat} までにすると、保存できる。`,
  bad_move_count: "わざを 1 つえらぶと、保存できる。",
  // The editor does not tick a move twice. Said all the same, so that there is a line for every reason.
  duplicate_move: "おなじわざが 2 つある。",
};

const number: CSSProperties = { font: "inherit", width: "5rem" };

const empty: CSSProperties = {
  width: "6rem",
  height: "6rem",
  border: "1px dashed #888",
  boxSizing: "border-box",
};

/** What the monster is drawn in, and under it the drawings there are, once they are asked for. */
function Drawing({
  state: { skinId },
  tell,
  shelf,
}: {
  state: Shaping;
  tell: (event: ShapeEvent) => void;
  shelf: Shelf;
}) {
  const [picking, setPicking] = useState(false);
  // What somebody has just drawn is what they look for, as in the work editor.
  const newestFirst = useMemo(() => [...shelf.skins].reverse(), [shelf]);
  const chosen = shelf.skins.find((skin) => skin.id === skinId);
  return (
    <>
      <div style={row}>
        {skinId === null ? (
          <span style={empty} data-portrait />
        ) : (
          <span data-portrait>
            <Portrait key={skinId} skinId={skinId} size="6rem" />
          </span>
        )}
        <span data-chosen>
          {skinId === null
            ? "まだ、えらんでいない"
            : chosen === undefined
              ? UNLISTED
              : nameOf(chosen)}
        </span>
        <button type="button" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          絵をえらぶ
        </button>
      </div>
      {picking && (
        <SkinShelf
          skins={newestFirst}
          drawings={shelf.drawings}
          chosenId={skinId ?? undefined}
          onChoose={(id) => tell({ kind: "drawn_in", skinId: id })}
        />
      )}
      <p>
        絵は、ペンエディタとスキンエディタで描いて、保存すると、ここに出る。自分の絵をなおすと、その絵のモンスターも、なおした絵になる。
      </p>
    </>
  );
}

const plain: CSSProperties = { listStyle: "none", margin: "0.75rem 0", padding: 0 };

/** The moves there are to choose, each with a box to tick, and the player's own to be opened in the small form. */
function Moves({
  state,
  tell,
  moves,
}: {
  state: Shaping;
  tell: (event: ShapeEvent) => void;
  moves: readonly OfferedMove[];
}) {
  return (
    <>
      <p data-count>
        {state.moveIds.length}／{SPECIES_LIMITS.maxMoves}
      </p>
      <ul style={plain} aria-label="えらべるわざ">
        {/* Two moves may have one name, so each is called by its number where a name cannot go. */}
        {moves.map((move, at) => (
          <li key={move.id}>
            <label>
              <input
                type="checkbox"
                checked={state.moveIds.includes(move.id)}
                disabled={!canToggle(state, move.id)}
                onChange={() => tell({ kind: "move_toggled", moveId: move.id })}
              />{" "}
              <span data-move-name>{move.name}</span>（いりょく {move.power}）
            </label>{" "}
            {move.mine && (
              <button
                type="button"
                aria-label={`${at + 1} ばんめのわざをなおす`}
                onClick={() => tell({ kind: "move_opened", move })}
              >
                なおす
              </button>
            )}
          </li>
        ))}
      </ul>
      {moves.length === 0 && <p data-none>えらべるわざが、無い。下で作れる。</p>}
      {state.leftOut > 0 && (
        <p data-left-out>
          おぼえさせていたわざのうち、{state.leftOut} つは、いまは選べないので、はずした。
        </p>
      )}
      <p>1 つから {SPECIES_LIMITS.maxMoves} つまで、おぼえさせられる。</p>
    </>
  );
}

// ---------------------------------------------------------------------------

const list: CSSProperties = { margin: "0.75rem 0", paddingLeft: "1.5rem" };

const kept: CSSProperties = { display: "flex", gap: "0.5rem", alignItems: "center" };

// Where the window is narrow it is the name that gives way, and the button is as wide as its word.
const opener: CSSProperties = { flex: "none" };

/** The monsters the player kept, each to be opened and changed. */
function Kept({
  monsters,
  onOpen,
}: {
  monsters: readonly OfferedSpecies[];
  /** Null while a monster cannot be opened yet. */
  onOpen: ((species: OfferedSpecies) => void) | null;
}) {
  if (monsters.length === 0) return <p data-none>まだ、保存したモンスターが無い。</p>;
  return (
    <>
      <ol style={list} aria-label="保存したモンスター">
        {/* Two monsters may have one name, so each is called by its number where a name cannot go. */}
        {monsters.map((species, at) => (
          <li key={species.id}>
            <span style={kept}>
              <Portrait key={species.skinId} skinId={species.skinId} size="3rem" />
              <span>
                <span data-monster-name>{species.name}</span>
                <br />
                <small data-stats>
                  HP {species.maxHp}・こうげき {species.attack}・ぼうぎょ {species.defense}
                </small>
              </span>
              <button
                type="button"
                style={opener}
                aria-label={`${at + 1} ばんめをなおす`}
                disabled={onOpen === null}
                onClick={() => onOpen?.(species)}
              >
                なおす
              </button>
            </span>
          </li>
        ))}
      </ol>
      <p>
        「なおす」と、そのモンスターをエディタで開く。いまエディタにあるモンスターは、置きかわる。保存すると、そのモンスターが変わる。
      </p>
    </>
  );
}
