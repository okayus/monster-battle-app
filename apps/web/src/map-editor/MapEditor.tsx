/**
 * The map editor: a map painted a tile at a time, who turns up in its grass,
 * and the maps the player has kept.
 *
 * The state lives in the caller, and everything done to it is `paint` in
 * `model.ts`. This file asks for what there is to choose from, once, when it
 * opens, decides when to say what happened, and draws.
 *
 * A map is not played by itself. It is lined up in a work, in the work
 * editor, and walked on there: so keeping one leads nowhere, and says where
 * to go next. What is in hand stays in hand, and is mended by what is kept
 * next.
 *
 * What a map and a monster are called is put on the page as text, and as the
 * value of a text field, and in no other way. A tile is called by where it
 * is, and a kept map by its number.
 */

import { useState } from "react";
import type { CSSProperties, Dispatch, PointerEvent } from "react";

import { MAP_LIMITS, ok } from "@mba/core";
import type { KeptMap, MapSummary, OfferedSpecies, Position, Result } from "@mba/core";

import { AskedTwice } from "../AskedTwice.js";
import { fetchMapDesign, fetchOffered, fetchOwnMaps, fetchSkin, keepMap } from "../api.js";
import type { ApiError } from "../api.js";
import type { Saved } from "../keeping.js";
import { Loaded, useSettled } from "../loaded.js";
import { DOOR, DOT, TILE_COLOURS, TILE_NAMES } from "../map/tiles.js";
import { MonsterSprite } from "../MonsterSprite.js";
import type { Picture } from "../MonsterSprite.js";
import { NotKept } from "../NotKept.js";
import { hrefs } from "../route.js";
import type { Unkept } from "../useDraft.js";
import {
  BRUSHES,
  FREQUENCIES,
  grassIsEmpty,
  markAt,
  strokes,
  toDesign,
  whyNotKept,
} from "./model.js";
import type { Brush, Frequency, PaintEvent, Painting } from "./model.js";

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "failed"; error: ApiError };

/** A monster there is to choose, and its picture on the way. */
interface Offered {
  species: OfferedSpecies;
  picture: Picture;
}

async function loadOffered(): Promise<Result<Offered[], ApiError>> {
  const offered = await fetchOffered();
  if (!offered.ok) return offered;
  // The pictures are asked for here, as soon as it is known which skins they are.
  return ok(offered.value.map((species) => ({ species, picture: fetchSkin(species.skinId) })));
}

/** The ids of the monsters there are to choose. */
function idsOf(offered: readonly Offered[]): string[] {
  return offered.map(({ species }) => species.id);
}

export function MapEditor({
  state,
  dispatch,
  unkept,
  onSaved,
}: {
  state: Painting;
  dispatch: Dispatch<PaintEvent>;
  /** Why the map would not be there after the page was closed, or null when it would. */
  unkept: Unkept | null;
  /** The map was kept, as a new map or in the place of one. */
  onSaved: (saved: Saved) => void;
}) {
  const [offered] = useState(() => {
    const asked = loadOffered();
    // The map in hand may be older than this list: painted before a monster
    // was put away, or left in the browser some days ago.
    void asked.then((all) => {
      if (all.ok) dispatch({ kind: "held_to", offered: idsOf(all.value) });
    });
    return asked;
  });
  const [kept, setKept] = useState(fetchOwnMaps);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const blocked = whyNotKept(state);
  const canSave = blocked === null && save.kind !== "saving";
  // A map that is opened is held to the monsters there are to choose, so none is opened before they are known.
  const known = useSettled(offered);
  const choosable = known?.ok === true ? idsOf(known.value) : null;

  /** Keeps what is painted in the place of a map, or as a new one. */
  const onSave = async (from: string | null) => {
    setSave({ kind: "saving" });
    const { keeping } = state;
    const design = toDesign(state);
    const result = await keepMap(from, design);
    if (!result.ok) {
      setSave({ kind: "failed", error: result.error });
      return;
    }
    const { id } = result.value;
    setSave({ kind: "saved" });
    // Not through `tell`: that it is kept is what "保存した" says.
    dispatch({ kind: "kept", saved: keeping, id });
    // The list is the server's: what it shows after this is what came back out of the database.
    setKept(fetchOwnMaps());
    onSaved({ id, from, name: design.name });
  };

  /** Says to the model what happened, and takes back "保存した": it was said of the map as it was. */
  const tell = (event: PaintEvent) => {
    setSave((now) => (now.kind === "saved" ? { kind: "idle" } : now));
    dispatch(event);
  };

  return (
    <section aria-label="マップエディタ">
      <h2>マップエディタ</h2>
      <p data-which>
        {state.keeping.id === null
          ? "あたらしいマップを作っている。"
          : "保存してあるマップを、なおしている。"}
      </p>
      <p>
        <label>
          なまえ{" "}
          <input
            value={state.name}
            maxLength={MAP_LIMITS.maxNameLength}
            onChange={(event) => tell({ kind: "named", name: event.target.value })}
          />
        </label>
      </p>

      <Tiles state={state} tell={tell} />

      <section aria-label="草むらに出るモンスター">
        <h3>草むらに出るモンスター</h3>
        <Loaded
          from={offered}
          waiting={<p>読み込み中…</p>}
          failed={(error) => <p role="alert">モンスターを読み込めなかった（{error.kind}）</p>}
        >
          {(all) => <Meetings state={state} tell={tell} offered={all} />}
        </Loaded>
      </section>

      <div style={row}>
        <button type="button" disabled={!canSave} onClick={() => void onSave(state.keeping.id)}>
          {save.kind === "saving" ? "保存中…" : "保存"}
        </button>
        {state.keeping.id !== null && (
          <button type="button" disabled={!canSave} onClick={() => void onSave(null)}>
            べつのマップとして保存
          </button>
        )}
        <AskedTwice
          of={state}
          label="新しく作る"
          really="本当に全部消す"
          onYes={() => tell({ kind: "started_anew" })}
        />
      </div>
      {save.kind === "saved" && (
        <p>
          <span role="status">保存した。</span> <a href={hrefs.workEditor}>さくひんエディタ</a>
          で、さくひんに入れると、歩ける。
        </p>
      )}
      {save.kind === "failed" && <p role="alert">保存できなかった（{save.error.kind}）</p>}
      {blocked === "bad_name" && <p data-blocked>なまえを入れると、保存できる。</p>}
      {blocked !== null && blocked !== "bad_name" && (
        <p role="alert">このマップは保存できない（{blocked}）</p>
      )}
      <NotKept what="マップ" unkept={unkept} />
      <p>
        保存すると、じぶんのマップに入る。保存してあるマップをなおして保存すると、それを並べているじぶんのさくひんでも、なおしたマップになる。マップは、さくひんエディタで、さくひんに並べて歩く。
      </p>

      <section aria-label="じぶんのマップ">
        <h3>じぶんのマップ</h3>
        <Loaded
          from={kept}
          waiting={<p>読み込み中…</p>}
          failed={(error) => <p role="alert">マップを読み込めなかった（{error.kind}）</p>}
        >
          {(maps) => (
            <Kept
              maps={maps}
              onOpen={
                choosable === null
                  ? null
                  : (map) => tell({ kind: "opened", map, offered: choosable })
              }
            />
          )}
        </Loaded>
      </section>
    </section>
  );
}

// ---------------------------------------------------------------------------

/** What each brush does, in words. A Record, so a brush without a name is a type error. */
const BRUSH_NAMES: Record<Brush, string> = { ...TILE_NAMES, spawn: "はじまり", exit: "でぐち" };

/** What is on a tile besides what it is made of, in words, after the name of the tile. */
const MARK_NAMES = { spawn: "・はじまり", exit: "・でぐち" } as const;

const row: CSSProperties = {
  display: "flex",
  gap: "0.5rem",
  flexWrap: "wrap",
  alignItems: "center",
  margin: "0.75rem 0",
};

const swatch: CSSProperties = {
  display: "inline-grid",
  placeItems: "center",
  width: "1rem",
  height: "1rem",
};

/** A little of what each brush puts down, on its button. */
function Swatch({ brush }: { brush: Brush }) {
  if (brush === "spawn" || brush === "exit") {
    return (
      <span aria-hidden="true" style={{ ...swatch, background: TILE_COLOURS.path }}>
        <span style={brush === "spawn" ? DOT : DOOR} />
      </span>
    );
  }
  return <span aria-hidden="true" style={{ ...swatch, background: TILE_COLOURS[brush] }} />;
}

/** The brush in hand is the dark one, as it is in the stage editor. */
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

/** How wide a tile is, where the window has room for a row of them. Where it has not, they are all narrower. */
const CELL = "2rem";

const cell: CSSProperties = {
  // As wide as its column, and as tall as that is wide.
  aspectRatio: "1",
  display: "grid",
  placeItems: "center",
  padding: 0,
  // The lines are inside the square, so a tile is exactly as big as the one that is walked on.
  boxSizing: "border-box",
  border: "solid rgba(0, 0, 0, 0.15)",
  borderWidth: "0 1px 1px 0",
  borderRadius: 0,
  cursor: "crosshair",
};

/** The brushes, and the map with a button over each of its tiles. */
function Tiles({ state, tell }: { state: Painting; tell: (event: PaintEvent) => void }) {
  const { map, brush } = state;
  const press = (at: Position) => tell({ kind: "pressed", at });

  // What a tile is made of is painted in a stroke: it starts on the press and
  // goes on while the pointer is drawn across. Where a player comes in and
  // the way out are put down by a click, once.
  const startStroke = (at: Position) => (event: PointerEvent<HTMLButtonElement>) => {
    // A touch pointer is captured by the element it lands on. Released, it
    // fires pointerenter on the tiles it is drawn across, as a mouse does.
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
      <div style={row} role="group" aria-label="ふで">
        {BRUSHES.map((each) => (
          <button
            key={each}
            type="button"
            aria-pressed={brush === each}
            style={brushStyle(brush === each)}
            onClick={() => tell({ kind: "brush_picked", brush: each })}
          >
            <Swatch brush={each} />
            {BRUSH_NAMES[each]}
          </button>
        ))}
      </div>

      <div
        role="group"
        aria-label="タイル"
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${map.width}, minmax(0, ${CELL}))`,
          width: "fit-content",
          border: "1px solid #888",
          // Without this a finger drawn across the tiles scrolls the page.
          touchAction: "none",
        }}
      >
        {/* The grid never reorders, so a tile's position is a stable key. */}
        {map.tiles.map((kind, index) => {
          const at = { x: index % map.width, y: Math.floor(index / map.width) };
          const mark = markAt(map, at);
          return (
            <button
              key={index}
              type="button"
              data-tile={kind}
              data-mark={mark ?? undefined}
              aria-label={`${at.x},${at.y} ${TILE_NAMES[kind]}${mark === null ? "" : MARK_NAMES[mark]}`}
              style={{ ...cell, background: TILE_COLOURS[kind] }}
              onPointerDown={startStroke(at)}
              onPointerEnter={continueStroke(at)}
              // A key pressed on a tile arrives as a click, and so does the
              // press that puts a thing down.
              onClick={() => press(at)}
            >
              {mark !== null && <span style={mark === "spawn" ? DOT : DOOR} />}
            </button>
          );
        })}
      </div>
      <p data-size>
        よこ {map.width} ます、たて {map.height} ます。
        {map.exit === undefined && "でぐちが無い。このマップから先へは、進めない。"}
      </p>
      <p>
        ふでを選んで、ますを押す。みち・くさむら・き・みずは、押したままなぞると、続けてぬれる。き
        と みず は、通れない。
      </p>
      <p>
        はじまりは、歩きはじめるところ。でぐちは、つぎのマップへ進むところで、さいごのマップではゴールになる。どちらも、通れるますに置ける。でぐちは、もう一度押すと消える。
      </p>
      <p>はじまりと でぐちのますは、き や みず でぬれない。先に、別のますに移す。</p>
    </>
  );
}

// ---------------------------------------------------------------------------

/** How often a monster turns up, in words. A Record, so a step without a name is a type error. */
const FREQUENCY_NAMES: Record<Frequency, string> = {
  rare: "たまに",
  usual: "ふつう",
  often: "よく",
};

/** What the choice is kept as in the page while a monster does not turn up at all. */
const NEVER = "never";

const species: CSSProperties = {
  listStyle: "none",
  margin: "0.75rem 0",
  padding: 0,
  display: "flex",
  gap: "1rem",
  flexWrap: "wrap",
};

const card: CSSProperties = { display: "grid", gap: "0.25rem", justifyItems: "start" };

/** The monsters there are to choose, each with how often it turns up. */
function Meetings({
  state,
  tell,
  offered,
}: {
  state: Painting;
  tell: (event: PaintEvent) => void;
  offered: readonly Offered[];
}) {
  return (
    <>
      <ul style={species}>
        {offered.map(({ species: each, picture }) => (
          <li key={each.id} style={card}>
            <MonsterSprite picture={picture} size="4rem" />
            <label>
              {each.name}{" "}
              <select
                value={state.meets[each.id] ?? NEVER}
                onChange={(event) => {
                  const picked = FREQUENCIES.find((step) => step === event.target.value);
                  tell({ kind: "meeting_picked", speciesId: each.id, frequency: picked ?? null });
                }}
              >
                <option value={NEVER}>でない</option>
                {FREQUENCIES.map((step) => (
                  <option key={step} value={step}>
                    {FREQUENCY_NAMES[step]}
                  </option>
                ))}
              </select>
            </label>
            {/* Outside the label: the choice is called what the monster is called, and no more. */}
            {each.mine && <small data-mine>自分で作った</small>}
          </li>
        ))}
      </ul>
      {offered.length === 0 && <p data-none>選べるモンスターが、いない。</p>}
      <p>
        モンスターは、<a href={hrefs.monsterEditor}>モンスターエディタ</a>
        で作って保存すると、ここに出る。
      </p>
      {grassIsEmpty(state) && (
        <p data-empty-grass>だれも選んでいないので、草むらを調べても、なにも出ない。</p>
      )}
      {state.leftOut > 0 && (
        <p data-left-out>
          草むらに出していたモンスターのうち、{state.leftOut}{" "}
          しゅるいは、いまは選べないので、はずした。
        </p>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

const list: CSSProperties = { margin: "0.75rem 0", paddingLeft: "1.5rem" };

/** The maps the player kept, the newest first, each to be opened and mended. */
function Kept({
  maps,
  onOpen,
}: {
  maps: readonly MapSummary[];
  /** Null while a map cannot be opened yet. */
  onOpen: ((map: KeptMap) => void) | null;
}) {
  const [failure, setFailure] = useState<ApiError | null>(null);

  const open = async (id: string) => {
    setFailure(null);
    const map = await fetchMapDesign(id);
    if (!map.ok) setFailure(map.error);
    else onOpen?.(map.value);
  };

  if (maps.length === 0) return <p data-none>まだ、保存したマップが無い。</p>;
  return (
    <>
      {failure !== null && <p role="alert">開けなかった（{failure.kind}）</p>}
      <ol style={list} aria-label="保存したマップ">
        {/* Two maps may have one name, so each is called by its number where a name cannot go. */}
        {maps.map((map, at) => (
          <li key={map.id}>
            <span data-map-name>{map.name}</span>{" "}
            <button
              type="button"
              aria-label={`${at + 1} ばんめを開く`}
              disabled={onOpen === null}
              onClick={() => void open(map.id)}
            >
              開く
            </button>
          </li>
        ))}
      </ol>
      <p>
        「開く」と、そのマップを、なおせる。いまエディタにあるマップは、置きかわる。もとのマップを残したいときは、「べつのマップとして保存」を押す。
      </p>
    </>
  );
}
