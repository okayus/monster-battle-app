/**
 * A map being walked on: tiles drawn as a CSS grid, and a player who walks on
 * them.
 *
 * Movement is decided here, in the browser, by the same `step()` the server
 * has (`@mba/core`), so walking is instant and never waits for a request. The
 * server still has the last word on what is *stored*: every new position is
 * sent to be saved, and it refuses anywhere a player could not have walked to.
 *
 * Going to another map is the opposite. Nothing about it is decided here: the
 * view asks to be taken through the way out the player is on, and waits to be
 * replaced by whatever is true after that.
 *
 * Whose map it is, is not this file's to know. The map of the game that comes
 * with the app and a map of a work somebody made are walked on by the same
 * view, and differ in what they ask the server (`Server`).
 *
 * What the view knows and how that changes is in `model.ts`, as pure
 * functions. This file draws the state, and does the three things a pure
 * function cannot: listen for keys, send requests, and change the address.
 */

import { useEffect, useReducer, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

import type { Direction, Position, Result } from "@mba/core";

import type { ApiError } from "../api.js";
import { useSettled } from "../loaded.js";
import type { WornLook } from "../look/load.js";
import { Playing } from "../Playing.js";
import { createSaver } from "../saver.js";
import type { SaveStatus } from "../saver.js";
import type { Stance } from "../stance.js";
import {
  arrived,
  atEnd,
  canSearch,
  exitRefused,
  hasMoved,
  inGrass,
  leaving,
  stanceAt,
  walk,
  wantsExit,
} from "./model.js";
import type { Ground } from "./model.js";
import { DOOR, DOT, FLAG, TILE_COLOURS } from "./tiles.js";

/**
 * What a walk asks the server, in the game the map is of. None of these may
 * reject: a request that failed is an `err`, like everything in api.ts.
 */
export interface Server {
  /** Stores a position on the map that is being walked on. */
  save: (at: Position) => Promise<Result<unknown, ApiError>>;
  /**
   * Goes through the way out the server has the player on. There is nothing
   * to send: which way out and where it leads are both the server's to say.
   * "moved" is a player who is somewhere else now, and a view that is about
   * to be replaced. "ended" is a way that led out of the game, and a player
   * who is where they were.
   */
  travel: () => Promise<Result<"moved" | "ended", ApiError>>;
  /** Starts a battle where the server has the player, and says where it is played: an address. */
  search: () => Promise<Result<string, ApiError>>;
}

const KEYS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  w: "up",
  s: "down",
  a: "left",
  d: "right",
};

/** How wide a tile is, where the window has room for a row of them. Where it has not, they are all narrower. */
const TILE_SIZE = "2rem";

const tile: CSSProperties = {
  // As wide as its column, and as tall as that is wide.
  aspectRatio: "1",
  display: "grid",
  placeItems: "center",
};

// The <svg> has a viewBox and no size of its own, so it fills the tile.
const figure: CSSProperties = { width: "100%", height: "100%", lineHeight: 0 };

/**
 * The player, on the tile they stand on: drawn in what they are wearing, or as
 * a plain dot until that has loaded — and for good if it cannot be. A missing
 * picture is not worth stopping a walk for.
 */
function PlayerMarker({
  worn,
  stanceAt,
}: {
  worn: WornLook | null;
  /** Whether the player is walking or standing at a time on the clock (`stanceAt` in the model). */
  stanceAt: (nowMs: number) => Stance;
}) {
  if (worn === null) return <div data-player style={DOT} />;
  return (
    <div data-player style={figure}>
      <Playing skin={worn.look} colours={worn.appearance.colours} stanceAt={stanceAt} />
    </div>
  );
}

const controls: CSSProperties = { display: "flex", gap: "0.5rem", margin: "0.75rem 0" };

function saveText(status: SaveStatus<ApiError> | null): string {
  if (status === null) return "";
  if (status.kind === "saving") return "保存中…";
  if (status.kind === "saved") return "保存済み";
  return `保存できなかった（${status.error.kind}）`;
}

/**
 * The caller keys this by arrival, so each one starts from a fresh position
 * and saver — also when a way out leads to another tile of the same map.
 */
export function MapView({
  map,
  about,
  start,
  wearing,
  server,
  ended,
}: {
  map: Ground;
  /**
   * What the picture is of, for whoever cannot see it. It goes into an
   * attribute, so it is not a name that somebody who plays typed: a map of a
   * work is called by its number here (CLAUDE.md).
   */
  about: string;
  start: Position;
  /** What the player looks like, on its way or already here. */
  wearing: Promise<Result<WornLook, ApiError>>;
  server: Server;
  /** What is said to a player who stands on the way out of the game. */
  ended?: ReactNode;
}) {
  const [state, dispatch] = useReducer(walk, arrived(map, start));
  const { position } = state;

  // Read here and not in the marker, because the marker is a new element on
  // every tile the player steps onto. Null until it has loaded, and for good
  // if it could not be.
  const look = useSettled(wearing);
  const worn = look?.ok ? look.value : null;

  // One saver for the life of this view. It serialises the saves, so a burst
  // of steps cannot leave an older position stored last (see saver.ts).
  const [save] = useState(() =>
    createSaver(
      async (at: Position) => {
        const result = await server.save(at);
        if (result.ok) dispatch({ kind: "position_confirmed", at });
        return result;
      },
      (status) => dispatch({ kind: "save_reported", status }),
    ),
  );

  const moved = hasMoved(state);
  useEffect(() => {
    if (moved) save(position);
  }, [moved, position, save]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const dir = KEYS[event.key];
      if (dir === undefined) return;
      // Leave browser shortcuts alone (Alt+Left is "back", for one).
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault(); // otherwise the arrow keys scroll the page
      dispatch({ kind: "stepped", dir, atMs: performance.now() });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // When to ask is the model's to say (`wantsExit`). Saying "asked" first is
  // what makes it false again, so this runs once for each step onto an exit.
  const asking = wantsExit(state);
  const { travel } = server;
  useEffect(() => {
    if (!asking) return;
    dispatch({ kind: "travel_started" });
    void travel().then((result) => {
      if (!result.ok) dispatch({ kind: "travel_failed", error: result.error });
      else if (result.value === "ended") dispatch({ kind: "travel_ended" });
      // Moved: this view has done its part, and stays as it is until the
      // next one replaces it.
    });
  }, [asking, travel]);

  const searchGrass = async () => {
    dispatch({ kind: "search_started" });
    const result = await server.search();
    if (!result.ok) {
      dispatch({ kind: "search_failed", error: result.error });
      return;
    }
    // The battle has an address, like everything else worth coming back to.
    window.location.hash = result.value;
  };

  const move = (dir: Direction) => dispatch({ kind: "stepped", dir, atMs: performance.now() });

  const playerIndex = position.y * map.width + position.x;
  /** Which tiles have a way out, by their place in the grid, and where each leads if that is known. */
  const exits = new Map(map.exits.map((exit) => [exit.at.y * map.width + exit.at.x, exit.leads]));
  const grass = inGrass(state);
  const refused = exitRefused(state);

  return (
    <>
      <div
        role="img"
        aria-label={`${about}。現在地は (${position.x}, ${position.y})`}
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${map.width}, minmax(0, ${TILE_SIZE}))`,
          width: "fit-content",
          border: "1px solid #888",
        }}
      >
        {/* The grid never reorders, so a tile's position is a stable key. */}
        {map.tiles.map((kind, i) => (
          <div key={i} data-tile={kind} style={{ ...tile, background: TILE_COLOURS[kind] }}>
            {i === playerIndex ? (
              <PlayerMarker worn={worn} stanceAt={(nowMs) => stanceAt(state, nowMs)} />
            ) : (
              exits.has(i) && (
                <div
                  data-exit
                  data-leads={exits.get(i)}
                  style={exits.get(i) === "goal" ? FLAG : DOOR}
                />
              )
            )}
          </div>
        ))}
      </div>

      <div style={controls} role="group" aria-label="移動">
        <button type="button" aria-label="左へ" onClick={() => move("left")}>
          ←
        </button>
        <button type="button" aria-label="上へ" onClick={() => move("up")}>
          ↑
        </button>
        <button type="button" aria-label="下へ" onClick={() => move("down")}>
          ↓
        </button>
        <button type="button" aria-label="右へ" onClick={() => move("right")}>
          →
        </button>
      </div>

      <p>
        現在地: ({position.x}, {position.y}) <span role="status">{saveText(state.saving)}</span>
      </p>
      <p>
        <button type="button" disabled={!canSearch(state)} onClick={() => void searchGrass()}>
          {state.search.kind === "asking" ? "さがしている…" : "草むらを調べる"}
        </button>{" "}
        {grass ? "野生のモンスターがいそうだ。" : "草むらに入ると、野生のモンスターを探せる。"}
      </p>
      {state.search.kind === "failed" && (
        <p role="alert">バトルを始められなかった（{state.search.error.kind}）</p>
      )}
      {leaving(state) && <p data-travelling>となりのマップへ移っている…</p>}
      {/* Only while still on the exit: stepping off and on again is how to try again. */}
      {refused !== null && <p role="alert">出口を通れなかった（{refused.kind}）</p>}
      {atEnd(state) && ended}
      <p>
        矢印キーか WASD、または上のボタンで歩く。
        {map.exits.length > 0 && "暗い四角は出口。乗ると、つながった先へ移る。"}
      </p>
    </>
  );
}
