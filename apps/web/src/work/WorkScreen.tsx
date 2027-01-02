/**
 * A work being played.
 *
 * A work of stages is its stages one after another, from the first to the
 * last, in the pictures it was given. Everything it needs is asked for when
 * it opens (`load.ts`). A stage is played by the same `StageView` that plays
 * one by itself. All this screen adds is what comes after a stage that was
 * cleared.
 *
 * A work of maps is walked through, and is `MapWork.tsx`'s.
 */

import { useState } from "react";
import type { CSSProperties } from "react";

import type { KeptWork } from "@mba/core";

import { Loaded } from "../loaded.js";
import { hrefs } from "../route.js";
import { describeStage } from "../stage/model.js";
import { StageView } from "../stage/StageScreen.js";
import type { Onward } from "../stage/StageScreen.js";
import { openWork } from "./load.js";
import type { OpenedStages } from "./load.js";
import { MapWork } from "./MapWork.js";
import { BEGINNING, startedOver, wentOn } from "./model.js";

/** The caller keys this by `id`, so another work is a fresh mount, begun from its first stage. */
export function WorkScreen({
  id,
  onOpen,
}: {
  id: string;
  /** The work is to be opened in the work editor. */
  onOpen: (work: KeptWork) => void;
}) {
  const [opening] = useState(() => openWork(id));
  return (
    <Loaded
      from={opening}
      waiting={<p>読み込み中…</p>}
      failed={(error) => (
        <section aria-label="さくひん">
          <p role="alert">さくひんを読み込めなかった（{error.kind}）</p>
          <p>
            <a href={hrefs.works}>さくひんの一覧</a>
          </p>
        </section>
      )}
    >
      {(opened) =>
        opened.kind === "maps" ? (
          <MapWork opened={opened} onOpen={onOpen} />
        ) : (
          <Playthrough opened={opened} onOpen={onOpen} />
        )
      }
    </Loaded>
  );
}

/** The stage that is being played is the one that stands out. */
const here: CSSProperties = { fontWeight: "bold" };

function Playthrough({
  opened: { work, stages, cast },
  onOpen,
}: {
  opened: OpenedStages;
  onOpen: (work: KeptWork) => void;
}) {
  const [place, setPlace] = useState(BEGINNING);
  const stage = stages[place.at];
  // A work has a stage at the least, and nobody goes on from the last one.
  if (stage === undefined) return null;

  const last = place.at === stages.length - 1;
  const onward: Onward = last
    ? { cleared: "さいごまでクリア！", label: "さいしょから", go: () => setPlace(startedOver) }
    : {
        cleared: "クリア！",
        label: "つぎのステージへ",
        go: (flags) => setPlace((now) => wentOn(now, flags)),
      };

  return (
    <section aria-label="さくひん">
      <h2>{work.name}</h2>
      <StageView
        // Every run through a stage is one of its own, with nothing left over from the last.
        key={place.run}
        stage={stage}
        title={`${place.at + 1}／${stages.length} ${stage.name}`}
        about={describeStage(stage)}
        cast={cast}
        entered={place.entered}
        onward={onward}
      />
      <section aria-label="このさくひんのステージ">
        <h3>このさくひんのステージ</h3>
        <ol>
          {/* The order is the work's and does not change here. The same stage can be in it twice. */}
          {stages.map((each, at) => (
            <li
              key={at}
              aria-current={at === place.at ? "step" : undefined}
              style={at === place.at ? here : undefined}
            >
              {each.name}
            </li>
          ))}
        </ol>
        <p>ゴールすると、つぎのステージへ進める。もらったしるしは持っていき、かぎは置いていく。</p>
      </section>
      {work.mine && (
        <>
          <p>
            <button type="button" onClick={() => onOpen(work)}>
              このさくひんをなおす
            </button>
          </p>
          <p>
            さくひんエディタで開く。いまエディタにあるさくひんは置きかわる。保存すると、このさくひんが変わる。
          </p>
        </>
      )}
      <p>
        <a href={hrefs.works}>さくひんの一覧</a>
      </p>
    </section>
  );
}
