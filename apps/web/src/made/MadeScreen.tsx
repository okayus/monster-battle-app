/**
 * What the player made: their drawings, their stages, their works, their
 * maps, their monsters and their moves, to mend them and to put them away.
 *
 * Nothing is thrown away here. What is put away is off the lists, goes on
 * being shown by what has it in it, and can be brought out again
 * (docs/03-data-model.md §しまう). Every time a drawing, a stage or a map is
 * mended the one before is put away, so there can be a good many of them:
 * they are under a heading of their own, and their pictures are asked for
 * once it is opened.
 */

import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import { MADE } from "@mba/core";
import type {
  KeptMap,
  KeptStage,
  KeptWork,
  Made,
  MadeThing,
  MadeThings,
  OfferedMove,
  OfferedSpecies,
} from "@mba/core";
import type { Skin } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import {
  fetchMade,
  fetchMapDesign,
  fetchMoves,
  fetchOffered,
  fetchSkin,
  fetchSkinSource,
  fetchStage,
  fetchWork,
  setPutAway,
} from "../api.js";
import type { ApiError } from "../api.js";
import { Loaded, useSettled } from "../loaded.js";
import { hrefs } from "../route.js";
import { apart, whenKept, withPutAway } from "./model.js";

/** Where each is opened to be mended. Each goes to its editor. */
export interface Openers {
  onSkin: (id: string, skin: Skin, mine: boolean) => void;
  onStage: (stage: KeptStage) => void;
  onWork: (work: KeptWork) => void;
  /** With the monsters there are to choose: a map is opened with those in its grass that are among them. */
  onMap: (map: KeptMap, offered: readonly OfferedSpecies[]) => void;
  /** With the moves there are to choose: a monster is opened with those of its moves that are among them. */
  onMonster: (species: OfferedSpecies, moves: readonly OfferedMove[]) => void;
  onMove: (move: OfferedMove) => void;
}

export function MadeScreen(openers: Openers) {
  const [made] = useState(fetchMade);
  return (
    <section aria-label="つくったもの">
      <h2>つくったもの</h2>
      <p>「なおす」と、エディタで開く。いまそのエディタにあるものは、置きかわる。</p>
      <p>
        「しまう」と、一覧に出なくなる。それを使っているさくひんは、いままでどおり遊べる。消えないので、いつでも戻せる。
      </p>
      <Loaded
        from={made}
        waiting={<p>読み込み中…</p>}
        failed={(error) => <p role="alert">つくったものを読み込めなかった（{error.kind}）</p>}
      >
        {(first) => <Things first={first} {...openers} />}
      </Loaded>
    </section>
  );
}

// ---------------------------------------------------------------------------

/** What each is called, and what is said while there is none. */
const KINDS: Record<Made, { title: string; none: ReactNode }> = {
  skins: {
    title: "絵",
    none: (
      <>
        まだ、描いた絵が無い。絵は、<a href={hrefs.pen}>ペンエディタ</a>か
        <a href={hrefs.editor}>スキンエディタ</a>で描ける。
      </>
    ),
  },
  stages: {
    title: "ステージ",
    none: (
      <>
        まだ、作ったステージが無い。ステージは、<a href={hrefs.stageEditor}>ステージエディタ</a>
        で作れる。
      </>
    ),
  },
  works: {
    title: "さくひん",
    none: (
      <>
        まだ、作ったさくひんが無い。さくひんは、<a href={hrefs.workEditor}>さくひんエディタ</a>
        で作れる。
      </>
    ),
  },
  maps: {
    title: "マップ",
    none: (
      <>
        まだ、作ったマップが無い。マップは、<a href={hrefs.mapEditor}>マップエディタ</a>
        で作れる。
      </>
    ),
  },
  species: {
    title: "モンスター",
    none: (
      <>
        まだ、作ったモンスターが無い。モンスターは、
        <a href={hrefs.monsterEditor}>モンスターエディタ</a>で作れる。
      </>
    ),
  },
  moves: {
    title: "わざ",
    none: (
      <>
        まだ、作ったわざが無い。わざは、<a href={hrefs.monsterEditor}>モンスターエディタ</a>
        で作れる。
      </>
    ),
  },
};

/** The answer to a list that does not have what it was asked for: it is gone from it since the page was opened. */
const GONE: ApiError = { kind: "not_found" };

/** What could not be done, and why. */
interface Failure {
  doing: "opening" | "putting_away" | "bringing_out";
  error: ApiError;
}

const FAILED: Record<Failure["doing"], string> = {
  opening: "開けなかった",
  putting_away: "しまえなかった",
  bringing_out: "戻せなかった",
};

function Things({
  first,
  onSkin,
  onStage,
  onWork,
  onMap,
  onMonster,
  onMove,
}: Openers & { first: MadeThings }) {
  const [made, setMade] = useState(first);
  const [failure, setFailure] = useState<Failure | null>(null);
  // What is a day ago is told from when the page was opened.
  const [now] = useState(() => new Date());

  const open = async (what: Made, id: string) => {
    setFailure(null);
    const failed = (error: ApiError) => setFailure({ doing: "opening", error });
    if (what === "skins") {
      const skin = await fetchSkinSource(id);
      return skin.ok ? onSkin(id, skin.value, true) : failed(skin.error);
    }
    if (what === "stages") {
      const stage = await fetchStage(id);
      return stage.ok ? onStage(stage.value) : failed(stage.error);
    }
    if (what === "works") {
      const work = await fetchWork(id);
      return work.ok ? onWork(work.value) : failed(work.error);
    }
    if (what === "maps") {
      // Asked for side by side: neither answer is needed for the other request.
      const [map, choosable] = await Promise.all([fetchMapDesign(id), fetchOffered()]);
      if (!map.ok) return failed(map.error);
      return choosable.ok ? onMap(map.value, choosable.value) : failed(choosable.error);
    }
    // A monster and a move are not read one at a time. Each is on the list it is chosen from.
    const moves = await fetchMoves();
    if (!moves.ok) return failed(moves.error);
    if (what === "moves") {
      const move = moves.value.find((each) => each.id === id);
      return move === undefined ? failed(GONE) : onMove(move);
    }
    const monsters = await fetchOffered();
    if (!monsters.ok) return failed(monsters.error);
    const monster = monsters.value.find((each) => each.id === id);
    return monster === undefined ? failed(GONE) : onMonster(monster, moves.value);
  };

  const move = async (what: Made, id: string, putAway: boolean) => {
    setFailure(null);
    const result = await setPutAway(what, id, putAway);
    if (result.ok) setMade((all) => withPutAway(all, what, id, result.value.putAway));
    else {
      setFailure({ doing: putAway ? "putting_away" : "bringing_out", error: result.error });
    }
  };

  return (
    <>
      {failure !== null && (
        <p role="alert">
          {FAILED[failure.doing]}（{failure.error.kind}）
        </p>
      )}
      {MADE.map((what) => {
        const { title, none } = KINDS[what];
        const { out, away } = apart(made[what]);
        const things = (some: readonly MadeThing[]) =>
          some.map((thing) => (
            <Thing
              key={thing.id}
              what={what}
              thing={thing}
              now={now}
              onOpen={() => void open(what, thing.id)}
              onMove={(putAway) => void move(what, thing.id, putAway)}
            />
          ));
        return (
          <section key={what} aria-label={title}>
            <h3>{title}</h3>
            {out.length > 0 && <ul style={list}>{things(out)}</ul>}
            {made[what].length === 0 && <p data-none>{none}</p>}
            {away.length > 0 && <Away count={away.length}>{() => things(away)}</Away>}
          </section>
        );
      })}
    </>
  );
}

const list: CSSProperties = {
  listStyle: "none",
  margin: "0.75rem 0",
  padding: 0,
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(min(18rem, 100%), 1fr))",
  gap: "0.75rem",
};

/** What is put away, behind a heading to be opened. Nothing in it is put together before that. */
function Away({ count, children }: { count: number; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>しまってあるもの（{count}）</summary>
      {open && <ul style={list}>{children()}</ul>}
    </details>
  );
}

const item: CSSProperties = {
  display: "flex",
  gap: "0.75rem",
  alignItems: "center",
  padding: "0.5rem",
  border: "1px solid #888",
  wordBreak: "break-all",
};

// The <svg> has a viewBox and no size of its own, so it fills this box.
const picture: CSSProperties = { width: "4rem", height: "4rem", flex: "none", lineHeight: 0 };

const actions: CSSProperties = { display: "flex", gap: "0.5rem", flexWrap: "wrap" };

function Thing({
  what,
  thing: { id, name, keptAt, putAway },
  now,
  onOpen,
  onMove,
}: {
  what: Made;
  thing: MadeThing;
  now: Date;
  onOpen: () => void;
  /** It is to be put away, or to be brought out. */
  onMove: (putAway: boolean) => void;
}) {
  return (
    <li style={item}>
      {what === "skins" && <Picture id={id} />}
      <div>
        <Name what={what} id={id} name={name} />
        <br />
        <small>
          <time dateTime={keptAt}>{whenKept(new Date(keptAt), now)}</time>
        </small>
        <div style={actions}>
          {putAway ? (
            <button type="button" onClick={() => onMove(false)}>
              もどす
            </button>
          ) : (
            <>
              <button type="button" onClick={onOpen}>
                なおす
              </button>
              <button type="button" onClick={() => onMove(true)}>
                しまう
              </button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/** A stage and a work are played at an address of their own. A drawing is looked at right here, and the rest has a name. */
function Name({ what, id, name }: { what: Made; id: string; name: string }) {
  if (what === "stages") return <a href={hrefs.stageOf(id)}>{name}</a>;
  if (what === "works") return <a href={hrefs.work(id)}>{name}</a>;
  return <strong>{name}</strong>;
}

/** A drawing as it was drawn. Until it is here, and if it never comes, there is the room for it. */
function Picture({ id }: { id: string }) {
  const [asked] = useState(() => fetchSkin(id));
  const drawing = useSettled(asked);
  return <span style={picture}>{drawing?.ok === true && <Sprite skin={drawing.value} />}</span>;
}
