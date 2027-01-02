/**
 * A work of maps being played: the map the player is on, walked on as the map
 * of the game that comes with the app is, and the monster they have in this
 * work.
 *
 * The walking is `MapView`'s. This file says what is asked of the server in a
 * work: the three requests a walk makes, each with the work in its address.
 * Where a way out leads is not decided here. The view asks to be taken
 * through it, and what is on screen after that is what opening the work again
 * answers with: what a reload would show, by construction.
 *
 * What a map is called is put on the page as text and in no other way. Where
 * something has to go into an attribute, a map is called by its number.
 */

import { useMemo, useState } from "react";
import type { CSSProperties } from "react";

import { ok, waysOf } from "@mba/core";
import type { KeptWork, Result, WorkPlay } from "@mba/core";

import { fetchSkin, playWork, putWorkSave, startWorkBattle, travelInWork } from "../api.js";
import type { ApiError } from "../api.js";
import { MapView } from "../map/MapView.js";
import type { Server } from "../map/MapView.js";
import { MonsterCard } from "../MonsterCard.js";
import type { Picture } from "../MonsterSprite.js";
import { hrefs } from "../route.js";
import type { OpenedMaps } from "./load.js";

/** Where the player is, as the server last said. `count` goes up by one each time they have come onto another map. */
interface Arrival {
  count: number;
  play: Result<WorkPlay, ApiError>;
}

/** The map that is being walked on is the one that stands out. */
const here: CSSProperties = { fontWeight: "bold" };

const partner: CSSProperties = { display: "flex", gap: "1rem", alignItems: "flex-start" };

export function MapWork({
  opened: { work, play: first, wearing },
  onOpen,
}: {
  opened: OpenedMaps;
  /** The work is to be opened in the work editor. */
  onOpen: (work: KeptWork) => void;
}) {
  const [arrival, setArrival] = useState<Arrival>({ count: 0, play: ok(first) });
  // The monster is the same one on every map of the work, so its picture is asked for once.
  const [picture] = useState<Picture>(() => fetchSkin(first.partner.skinId));
  const { play } = arrival;
  const place = play.ok ? play.value.place : null;

  const server = useMemo<Server | null>(() => {
    if (place === null) return null;
    return {
      save: (at) => putWorkSave(work.id, { place, position: at }),
      travel: async () => {
        const result = await travelInWork(work.id);
        if (!result.ok) return result;
        if (result.value.cleared) return ok("ended");
        // The map the player left stays up until the answer is in, instead of
        // giving way to "loading".
        const next = await playWork(work.id);
        setArrival((now) => ({ count: now.count + 1, play: next }));
        return ok("moved");
      },
      search: async () => {
        const result = await startWorkBattle(work.id);
        return result.ok ? ok(hrefs.workBattle(work.id, result.value.id)) : result;
      },
    };
  }, [work.id, place]);

  const maps = work.places.kind === "maps" ? work.places.maps : [];

  return (
    <section aria-label="さくひん">
      <h2>{work.name}</h2>
      {!play.ok && <p role="alert">マップを読み込めなかった（{play.error.kind}）</p>}
      {play.ok && server !== null && (
        <>
          <h3>
            {play.value.place + 1}／{play.value.count} {play.value.map.name}
          </h3>
          <MapView
            // Keyed by arrival, so each one starts from a fresh position and saver.
            key={arrival.count}
            map={{
              ...play.value.map,
              exits: waysOf(play.value.map, play.value.place, play.value.count),
            }}
            about={`${play.value.place + 1} ばんめのマップ`}
            start={play.value.position}
            wearing={wearing}
            server={server}
            ended={
              <p>
                <strong role="status" data-cleared>
                  さいごまでクリア！
                </strong>
              </p>
            }
          />
          <section aria-label="なかま">
            <h3>なかま</h3>
            <div style={partner}>
              <MonsterCard
                monster={play.value.partner}
                picture={picture}
                health="なかまの HP"
                battleHref={
                  play.value.partner.battleId === null
                    ? null
                    : hrefs.workBattle(work.id, play.value.partner.battleId)
                }
              />
            </div>
            <p>このさくひんの中だけの、なかま。ほかのさくひんや、マップの なかまとは、べつ。</p>
          </section>
        </>
      )}

      <section aria-label="このさくひんのマップ">
        <h3>このさくひんのマップ</h3>
        <ol>
          {/* The order is the work's and does not change here. The same map can be in it twice. */}
          {maps.map((each, at) => (
            <li
              key={at}
              aria-current={at === place ? "step" : undefined}
              style={at === place ? here : undefined}
            >
              {each.name}
            </li>
          ))}
        </ol>
        <p>
          出口に乗ると、つぎのマップへ進む。入ってきたところに乗ると、まえのマップへ戻る。さいごのマップの出口は、はたの絵で、乗るとクリア。
        </p>
        <p>バトルに負けると、さいしょのマップの、はじまりの場所に戻される。</p>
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
