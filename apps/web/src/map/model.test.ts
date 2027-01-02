import { describe, expect, it } from "vitest";

import { waysOf } from "@mba/core";
import type { Direction, GameMap, MadeMap, Position } from "@mba/core";

import type { ApiError } from "../api.js";
import {
  STRIDE_MS,
  arrived,
  atEnd,
  canSearch,
  exitRefused,
  hasMoved,
  inGrass,
  isStored,
  leaving,
  onExit,
  stanceAt,
  tileUnder,
  walk,
  wantsExit,
} from "./model.js";
import type { Walk } from "./model.js";

// ---------------------------------------------------------------------------
// A map small enough to read:
//
//        0123
//      0 .gT.      . path   g grass   T tree
//      1 .E..      E a path tile with an exit on it
// ---------------------------------------------------------------------------

const EXIT: Position = { x: 1, y: 1 };

const MAP: GameMap = {
  id: "here",
  name: "ここ",
  width: 4,
  height: 2,
  tiles: ["path", "grass", "tree", "path", "path", "path", "path", "path"],
  spawn: { x: 0, y: 0 },
  exits: [{ at: EXIT, to: { mapId: "there", position: { x: 0, y: 0 } } }],
};

const REFUSED: ApiError = { kind: "no_exit_here", status: 400 };

function at(x: number, y: number): Walk {
  return arrived(MAP, { x, y });
}

function stepped(state: Walk, ...dirs: Direction[]): Walk {
  return dirs.reduce((now, dir) => walk(now, { kind: "stepped", dir, atMs: 0 }), state);
}

/** One step to the right or back to the left, whichever is free, at a time on the clock. */
function steppedAt(state: Walk, atMs: number): Walk {
  const dir = state.position.x === 0 ? "right" : "left";
  return walk(state, { kind: "stepped", dir, atMs });
}

/** The save for the position on screen has come back. */
function confirmed(state: Walk): Walk {
  return walk(state, { kind: "position_confirmed", at: state.position });
}

// ---------------------------------------------------------------------------

describe("arriving", () => {
  it("puts the player where the server said, with nothing going on", () => {
    const start = { x: 0, y: 0 };
    const state = arrived(MAP, start);
    expect(state.position).toBe(start);
    expect(state.confirmed).toBe(start);
    expect(state).toMatchObject({
      saving: null,
      search: { kind: "idle" },
      travel: { kind: "idle" },
      asked: null,
    });
  });

  it("is not moving: there is nothing to save, and the server already has the position", () => {
    const state = at(0, 0);
    expect(hasMoved(state)).toBe(false);
    expect(isStored(state)).toBe(true);
  });
});

describe("stepping", () => {
  it("moves the player one tile", () => {
    expect(stepped(at(0, 0), "right").position).toEqual({ x: 1, y: 0 });
    expect(stepped(at(0, 0), "down").position).toEqual({ x: 0, y: 1 });
    expect(stepped(at(0, 0), "right", "down", "left", "up").position).toEqual({ x: 0, y: 0 });
  });

  it("gives back the very state it was given when a tree or the edge is in the way", () => {
    const beside = at(1, 0);
    // (2,0) is a tree, and up is off the top.
    expect(walk(beside, { kind: "stepped", dir: "right", atMs: 0 })).toBe(beside);
    expect(walk(beside, { kind: "stepped", dir: "up", atMs: 0 })).toBe(beside);

    const corner = at(3, 1);
    expect(walk(corner, { kind: "stepped", dir: "right", atMs: 0 })).toBe(corner);
    expect(walk(corner, { kind: "stepped", dir: "down", atMs: 0 })).toBe(corner);
  });

  it("does not change the state it was given", () => {
    const before = at(0, 0);
    const copy = structuredClone(before);
    stepped(before, "right");
    expect(before).toEqual(copy);
  });

  it("counts as having moved, also when it leads back onto the tile the player started on", () => {
    expect(hasMoved(stepped(at(0, 0), "right"))).toBe(true);

    const back = stepped(at(0, 0), "right", "left");
    expect(back.position).toEqual(back.start);
    // The same tile, and still something the server has to be told.
    expect(hasMoved(back)).toBe(true);
  });

  it("leaves the save status and the server's position as they were", () => {
    const saved = walk(at(0, 0), { kind: "save_reported", status: { kind: "saved" } });
    const next = stepped(saved, "right");
    expect(next.saving).toEqual({ kind: "saved" });
    expect(next.confirmed).toBe(saved.confirmed);
  });
});

describe("whether the server has the position on screen", () => {
  it("is no until the save for that position comes back", () => {
    const moved = stepped(at(0, 0), "right");
    expect(isStored(moved)).toBe(false);
    expect(isStored(confirmed(moved))).toBe(true);
  });

  it("is still no when the save that came back was for an earlier step", () => {
    const first = stepped(at(0, 0), "down");
    const second = stepped(first, "right");
    // The burst of steps: the request for the first one returns while the
    // player is already on the second.
    const answered = walk(second, { kind: "position_confirmed", at: first.position });
    expect(answered.confirmed).toBe(first.position);
    expect(isStored(answered)).toBe(false);
    expect(isStored(confirmed(answered))).toBe(true);
  });

  it("is not read off the save status, which is about the step before", () => {
    const saved = walk(confirmed(stepped(at(0, 0), "down")), {
      kind: "save_reported",
      status: { kind: "saved" },
    });
    expect(isStored(saved)).toBe(true);

    // One more step. Nothing has been reported about it yet, so the status
    // still says "saved" — and the server does not have this position.
    const further = stepped(saved, "right");
    expect(further.saving).toEqual({ kind: "saved" });
    expect(isStored(further)).toBe(false);
  });

  it("records what the saver reports, and nothing else changes", () => {
    const before = stepped(at(0, 0), "right");
    for (const status of [
      { kind: "saving" },
      { kind: "saved" },
      { kind: "failed", error: { kind: "network" } },
    ] as const) {
      const after = walk(before, { kind: "save_reported", status });
      expect(after).toEqual({ ...before, saving: status });
    }
  });
});

describe("searching the grass", () => {
  /** In the grass at (1,0), with the server knowing it. */
  const inTheGrass = () => confirmed(stepped(at(0, 0), "right"));

  it("knows what the player is standing on", () => {
    expect(tileUnder(at(0, 0))).toBe("path");
    expect(inGrass(at(0, 0))).toBe(false);
    expect(tileUnder(inTheGrass())).toBe("grass");
    expect(inGrass(inTheGrass())).toBe(true);
  });

  it("is possible in grass the server knows the player is in", () => {
    expect(canSearch(inTheGrass())).toBe(true);
  });

  it("is not possible anywhere else", () => {
    expect(canSearch(at(0, 0))).toBe(false);
    expect(canSearch(confirmed(stepped(at(0, 0), "down")))).toBe(false);
  });

  it("waits for the step into the grass to be saved: the server starts the battle from what it has stored", () => {
    const justStepped = stepped(at(0, 0), "right");
    expect(inGrass(justStepped)).toBe(true);
    expect(canSearch(justStepped)).toBe(false);
  });

  it("is not possible twice at once, and is again after a refusal", () => {
    const searching = walk(inTheGrass(), { kind: "search_started" });
    expect(searching.search).toEqual({ kind: "asking" });
    expect(canSearch(searching)).toBe(false);

    const refused = walk(searching, { kind: "search_failed", error: REFUSED });
    expect(refused.search).toEqual({ kind: "failed", error: REFUSED });
    expect(canSearch(refused)).toBe(true);
  });

  it("can be done on the grass a player arrived on", () => {
    expect(canSearch(at(1, 0))).toBe(true);
  });
});

describe("going through an exit", () => {
  /** Stepped onto the exit from (0,1), and the server has that step. */
  const onTheExit = () => confirmed(stepped(at(0, 1), "right"));

  it("knows when the player is on one", () => {
    expect(onExit(at(0, 1))).toBe(false);
    expect(onExit(onTheExit())).toBe(true);
  });

  it("is asked for once the step onto it has been saved, and not before", () => {
    const justStepped = stepped(at(0, 1), "right");
    expect(onExit(justStepped)).toBe(true);
    expect(wantsExit(justStepped)).toBe(false);
    expect(wantsExit(confirmed(justStepped))).toBe(true);
  });

  it("is not asked for on any other tile", () => {
    expect(wantsExit(confirmed(stepped(at(0, 0), "right")))).toBe(false);
  });

  it("is not asked for by arriving on one: an exit is taken by stepping onto it", () => {
    const arrivedOnIt = arrived(MAP, EXIT);
    expect(onExit(arrivedOnIt)).toBe(true);
    expect(isStored(arrivedOnIt)).toBe(true);
    expect(wantsExit(arrivedOnIt)).toBe(false);
  });

  it("is asked for after stepping off the exit one arrived on, and back onto it", () => {
    const back = stepped(arrived(MAP, EXIT), "right", "left");
    expect(back.position).toEqual(EXIT);
    expect(wantsExit(back)).toBe(false);
    expect(wantsExit(confirmed(back))).toBe(true);
  });

  it("is asked for once: asking makes it stop wanting to", () => {
    const asked = walk(onTheExit(), { kind: "travel_started" });
    expect(asked.asked).toBe(asked.position);
    expect(wantsExit(asked)).toBe(false);
  });

  it("holds the player still while the server is taking them through", () => {
    const going = walk(onTheExit(), { kind: "travel_started" });
    expect(leaving(going)).toBe(true);
    for (const dir of ["up", "down", "left", "right"] as const) {
      expect(walk(going, { kind: "stepped", dir, atMs: 0 })).toBe(going);
    }
  });

  it("is not on the way anywhere before it was asked for, or after it was refused", () => {
    expect(leaving(onTheExit())).toBe(false);
    const refused = walk(walk(onTheExit(), { kind: "travel_started" }), {
      kind: "travel_failed",
      error: REFUSED,
    });
    expect(leaving(refused)).toBe(false);
  });

  describe("when the server refuses", () => {
    const refused = () =>
      walk(walk(onTheExit(), { kind: "travel_started" }), {
        kind: "travel_failed",
        error: REFUSED,
      });

    it("says why, for as long as the player stands on that exit", () => {
      expect(exitRefused(refused())).toEqual(REFUSED);
      expect(exitRefused(stepped(refused(), "right"))).toBeNull();
    });

    it("has nothing to say when nothing was refused", () => {
      expect(exitRefused(onTheExit())).toBeNull();
      expect(exitRefused(walk(onTheExit(), { kind: "travel_started" }))).toBeNull();
    });

    it("does not ask again for the same step", () => {
      expect(wantsExit(refused())).toBe(false);
      // Nor when something else happens while the player stands there.
      const later = walk(refused(), { kind: "save_reported", status: { kind: "saved" } });
      expect(wantsExit(later)).toBe(false);
    });

    it("lets the player walk on, and asks again when they step back onto it", () => {
      const off = stepped(refused(), "right");
      expect(off.position).toEqual({ x: 2, y: 1 });
      expect(wantsExit(confirmed(off))).toBe(false);

      const on = stepped(confirmed(off), "left");
      expect(wantsExit(on)).toBe(false);
      expect(wantsExit(confirmed(on))).toBe(true);
    });
  });

  describe("when the way leads out of the game", () => {
    const ended = () =>
      walk(walk(onTheExit(), { kind: "travel_started" }), { kind: "travel_ended" });

    it("says so, for as long as the player stands on it", () => {
      expect(atEnd(ended())).toBe(true);
      expect(atEnd(stepped(ended(), "right"))).toBe(false);
    });

    it("has nothing to say before the server said so, or when it refused", () => {
      expect(atEnd(onTheExit())).toBe(false);
      expect(atEnd(walk(onTheExit(), { kind: "travel_started" }))).toBe(false);
      const refused = walk(walk(onTheExit(), { kind: "travel_started" }), {
        kind: "travel_failed",
        error: REFUSED,
      });
      expect(atEnd(refused)).toBe(false);
      expect(exitRefused(ended())).toBeNull();
    });

    it("leaves the player where they were, free to walk on", () => {
      expect(leaving(ended())).toBe(false);
      expect(ended().position).toEqual(EXIT);
      expect(stepped(ended(), "right").position).toEqual({ x: 2, y: 1 });
    });

    it("does not ask again for the same step, and asks again for the next one onto it", () => {
      expect(wantsExit(ended())).toBe(false);
      const back = confirmed(stepped(confirmed(stepped(ended(), "right")), "left"));
      expect(wantsExit(back)).toBe(true);
    });
  });
});

describe("a map somebody made", () => {
  // The same tiles, come in on at (0,1) and left at (1,1).
  const MADE: MadeMap = {
    name: "つくった",
    width: MAP.width,
    height: MAP.height,
    tiles: MAP.tiles,
    spawn: { x: 0, y: 1 },
    exit: EXIT,
  };
  /** Walked on as the `place`-th of three. */
  const lying = (place: number, start: Position): Walk =>
    arrived({ ...MADE, exits: waysOf(MADE, place, 3) }, start);

  it("is walked on as a map of the game is, with the ways its place in a work gives it", () => {
    const state = confirmed(stepped(lying(1, MADE.spawn), "right"));
    expect(onExit(state)).toBe(true);
    expect(wantsExit(state)).toBe(true);
    expect(tileUnder(stepped(lying(1, { x: 0, y: 0 }), "right"))).toBe("grass");
  });

  it("has a way back where it is come in on, and none on the first map", () => {
    expect(onExit(lying(1, MADE.spawn))).toBe(true);
    expect(onExit(lying(0, MADE.spawn))).toBe(false);
    // Coming in is not stepping onto it: nobody is sent straight back.
    expect(wantsExit(lying(1, MADE.spawn))).toBe(false);
  });
});

describe("what the figure is doing", () => {
  // The clock does not start at nought, and nothing here may count on it.
  const T = 5000;

  it("stands until a step is taken", () => {
    const state = at(0, 0);
    expect(stanceAt(state, 0)).toEqual({ kind: "standing", forMs: 0 });
    expect(stanceAt(state, T)).toEqual({ kind: "standing", forMs: T });
  });

  it("walks one stride for one step, from its start to its end", () => {
    const state = steppedAt(at(0, 0), T);
    expect(stanceAt(state, T)).toEqual({ kind: "walking", phase: 0 });
    expect(stanceAt(state, T + STRIDE_MS / 4)).toEqual({ kind: "walking", phase: 0.25 });
    expect(stanceAt(state, T + STRIDE_MS - 1).kind).toBe("walking");
  });

  it("stands again once the stride is over, and counts the standing from there", () => {
    const state = steppedAt(at(0, 0), T);
    expect(stanceAt(state, T + STRIDE_MS)).toEqual({ kind: "standing", forMs: 0 });
    expect(stanceAt(state, T + STRIDE_MS + 700)).toEqual({ kind: "standing", forMs: 700 });
  });

  it("does not walk for a step that went nowhere", () => {
    const beside = at(1, 0);
    // (2,0) is a tree.
    const blocked = walk(beside, { kind: "stepped", dir: "right", atMs: T });
    expect(stanceAt(blocked, T + 10)).toEqual({ kind: "standing", forMs: T + 10 });
  });

  it("does not walk for a step taken while the server is taking the player through an exit", () => {
    const going = walk(confirmed(stepped(at(0, 1), "right")), { kind: "travel_started" });
    const after = walk(going, { kind: "stepped", dir: "right", atMs: T });
    // Still standing, since the end of the stride that took it onto the exit.
    expect(stanceAt(after, T + 10)).toEqual({ kind: "standing", forMs: T + 10 - STRIDE_MS });
  });

  it("keeps the swing it had when the next step comes before the stride is over", () => {
    const first = steppedAt(at(0, 0), T);
    const second = steppedAt(first, T + STRIDE_MS / 2);
    // Half a stride in, and it goes on from there. It does not start again.
    expect(stanceAt(second, T + STRIDE_MS / 2)).toEqual({ kind: "walking", phase: 0.5 });
    expect(stanceAt(second, T + (STRIDE_MS * 3) / 4)).toEqual({ kind: "walking", phase: 0.75 });
  });

  it("is no longer on a stride for a step taken during it", () => {
    const first = steppedAt(at(0, 0), T);
    const second = steppedAt(first, T + STRIDE_MS / 2);
    expect(stanceAt(second, T + STRIDE_MS - 1).kind).toBe("walking");
    expect(stanceAt(second, T + STRIDE_MS)).toEqual({ kind: "standing", forMs: 0 });
  });

  it("walks stride after stride while steps keep coming: the first after one starts the next", () => {
    let state = at(0, 0);
    // A key held down: a step every 70 ms, the last of them at 1680.
    for (let atMs = 0; atMs <= 1680; atMs += 70) state = steppedAt(state, T + atMs);
    // The steps at 0, 490, 980 and 1470 each found the stride before them
    // over, and started the next: 10 ms late each time, and at rest meanwhile.
    const last = T + 3 * (STRIDE_MS + 10);
    expect(stanceAt(state, last)).toEqual({ kind: "walking", phase: 0 });
    expect(stanceAt(state, last + STRIDE_MS / 2)).toEqual({ kind: "walking", phase: 0.5 });
    // The key is let go, and the stride it was in is walked to its end.
    expect(stanceAt(state, last + STRIDE_MS - 1).kind).toBe("walking");
    expect(stanceAt(state, last + STRIDE_MS)).toEqual({ kind: "standing", forMs: 0 });
  });

  it("starts a new stride, from its start, for a step taken after the stride is over", () => {
    const first = steppedAt(at(0, 0), T);
    const later = T + STRIDE_MS + 300;
    const second = steppedAt(first, later);
    expect(stanceAt(second, later)).toEqual({ kind: "walking", phase: 0 });
    expect(stanceAt(second, later + STRIDE_MS / 4)).toEqual({ kind: "walking", phase: 0.25 });
    expect(stanceAt(second, later + STRIDE_MS)).toEqual({ kind: "standing", forMs: 0 });
  });

  it("starts a new stride for a step taken at the very moment the last one ended", () => {
    const first = steppedAt(at(0, 0), T);
    const second = steppedAt(first, T + STRIDE_MS);
    expect(stanceAt(second, T + STRIDE_MS)).toEqual({ kind: "walking", phase: 0 });
    expect(stanceAt(second, T + STRIDE_MS * 2)).toEqual({ kind: "standing", forMs: 0 });
  });

  it("is at the start of the stride for a frame drawn by a time just before the step's own", () => {
    const state = steppedAt(at(0, 0), T);
    expect(stanceAt(state, T - 8)).toEqual({ kind: "walking", phase: 0 });
  });

  it("changes nothing in the state when a stride ends: only the time has passed", () => {
    const state = steppedAt(at(0, 0), T);
    const copy = structuredClone(state);
    stanceAt(state, T + STRIDE_MS * 2);
    expect(state).toEqual(copy);
  });
});
