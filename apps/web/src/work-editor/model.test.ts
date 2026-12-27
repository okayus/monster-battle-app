import { describe, expect, it } from "vitest";

import { WORK_LIMITS } from "@mba/core";
import type { KeptWork, StageSummary } from "@mba/core";

import { arranged, canAddStage, newWork, toDesign, whyNotKept } from "./model.js";
import type { ArrangeEvent, Arranging } from "./model.js";

const HILL: StageSummary = { id: "stage-hill", name: "やま" };
const RIVER: StageSummary = { id: "stage-river", name: "かわ" };
const TOWN: StageSummary = { id: "stage-town", name: "まち" };

/** The state after each of these has happened, in order. */
function through(state: Arranging, ...events: ArrangeEvent[]): Arranging {
  return events.reduce(arranged, state);
}

const add = (stage: StageSummary): ArrangeEvent => ({ kind: "stage_added", stage });
const names = (state: Arranging) => state.stages.map((stage) => stage.name);

/** A work with the three stages in it, in this order. */
const THREE = through(newWork(), add(HILL), add(RIVER), add(TOWN));

const KEPT: KeptWork = {
  id: "work-1",
  name: "はじめてのぼうけん",
  mine: true,
  cast: { skins: { enemy: "skin-1" }, names: { friend: "はかせ" } },
  stages: [RIVER, HILL],
};

// ---------------------------------------------------------------------------

describe("a new work", () => {
  it("has a name and nothing else, and wants for a stage before it can be kept", () => {
    const state = newWork();
    expect(state.id).toBeNull();
    expect(whyNotKept(state)).toBe("bad_stage_count");
    expect(whyNotKept(arranged(state, add(HILL)))).toBeNull();
  });
});

describe("names", () => {
  it("are what is typed, and no longer than they may be", () => {
    const { maxNameLength, maxCastNameLength } = WORK_LIMITS;
    const state = through(
      THREE,
      { kind: "named", name: "あ".repeat(maxNameLength + 5) },
      { kind: "cast_named", who: "me", name: "い".repeat(maxCastNameLength + 5) },
    );
    expect(state.name).toHaveLength(maxNameLength);
    expect(state.names.me).toHaveLength(maxCastNameLength);
    expect(state.names.friend).toBe("");
    expect(whyNotKept(state)).toBeNull();
  });

  it("are sent without the spaces round them, and a cast name with nothing in it is not sent", () => {
    const state = through(
      THREE,
      { kind: "named", name: "  ぼうけん " },
      { kind: "cast_named", who: "me", name: " ぼく " },
      { kind: "cast_named", who: "friend", name: "   " },
    );
    expect(toDesign(state)).toMatchObject({ name: "ぼうけん", cast: { names: { me: "ぼく" } } });
    expect(toDesign(state).cast.names.friend).toBeUndefined();
    expect(whyNotKept(state)).toBeNull();
  });

  it("of nothing but spaces are no name for a work", () => {
    expect(whyNotKept(arranged(THREE, { kind: "named", name: "  " }))).toBe("bad_name");
  });
});

describe("the cast", () => {
  it("is drawn in the pictures that were picked, each in their own", () => {
    const state = through(
      THREE,
      { kind: "cast_picked", role: "enemy", skinId: "skin-1" },
      { kind: "cast_picked", role: "me", skinId: "skin-2" },
      { kind: "cast_picked", role: "enemy", skinId: "skin-3" },
    );
    expect(toDesign(state).cast.skins).toEqual({ enemy: "skin-3", me: "skin-2" });
  });

  it("goes back to what it is drawn in where nobody chooses, which is not sent", () => {
    const state = through(
      THREE,
      { kind: "cast_picked", role: "enemy", skinId: "skin-1" },
      { kind: "cast_picked", role: "enemy", skinId: null },
    );
    expect(JSON.parse(JSON.stringify(toDesign(state).cast))).toEqual({ skins: {}, names: {} });
  });

  it("is the state it was when what is picked is what it has", () => {
    const state = arranged(THREE, { kind: "cast_picked", role: "me", skinId: "skin-1" });
    expect(arranged(state, { kind: "cast_picked", role: "me", skinId: "skin-1" })).toBe(state);
    expect(arranged(state, { kind: "cast_picked", role: "friend", skinId: null })).toBe(state);
  });
});

describe("the stages", () => {
  it("go in after the ones that are in, the same one as often as it is added", () => {
    const state = through(THREE, add(HILL));
    expect(names(state)).toEqual(["やま", "かわ", "まち", "やま"]);
    expect(toDesign(state).stageIds).toEqual([HILL.id, RIVER.id, TOWN.id, HILL.id]);
  });

  it("keep of what a list says of a stage its id and its name", () => {
    const listed = { ...HILL, mine: true, by: "だれか" };
    expect(arranged(newWork(), add(listed)).stages).toEqual([HILL]);
  });

  it("are no more than there may be", () => {
    const full = through(newWork(), ...new Array(WORK_LIMITS.maxStages).fill(add(HILL)));
    expect(full.stages).toHaveLength(WORK_LIMITS.maxStages);
    expect(canAddStage(full)).toBe(false);
    expect(arranged(full, add(RIVER))).toBe(full);
    expect(whyNotKept(full)).toBeNull();
    // With one taken out there is room again.
    expect(canAddStage(arranged(full, { kind: "stage_removed", at: 0 }))).toBe(true);
  });

  it("change places with the one before and the one after, and no further than the ends", () => {
    expect(names(arranged(THREE, { kind: "stage_moved", at: 2, by: -1 }))).toEqual([
      "やま",
      "まち",
      "かわ",
    ]);
    expect(names(arranged(THREE, { kind: "stage_moved", at: 0, by: 1 }))).toEqual([
      "かわ",
      "やま",
      "まち",
    ]);
    for (const [at, by] of [
      [0, -1],
      [2, 1],
      [3, -1],
      [-1, 1],
    ] as const) {
      expect(arranged(THREE, { kind: "stage_moved", at, by })).toBe(THREE);
    }
  });

  it("are taken out by their place: of two that are the same, the one that was pressed", () => {
    const twice = through(newWork(), add(HILL), add(RIVER), add(HILL), add(TOWN));
    expect(names(arranged(twice, { kind: "stage_removed", at: 2 }))).toEqual([
      "やま",
      "かわ",
      "まち",
    ]);
    expect(arranged(twice, { kind: "stage_removed", at: 4 })).toBe(twice);
  });
});

describe("a work that is kept", () => {
  it("is opened as it was kept, in place of the one in hand, and is sent back as it was", () => {
    const state = arranged(through(THREE, { kind: "cast_picked", role: "me", skinId: "skin-9" }), {
      kind: "opened",
      work: KEPT,
    });
    expect(state.id).toBe("work-1");
    expect(names(state)).toEqual(["かわ", "やま"]);
    expect(JSON.parse(JSON.stringify(toDesign(state)))).toEqual({
      name: KEPT.name,
      cast: KEPT.cast,
      stageIds: [RIVER.id, HILL.id],
    });
  });

  it("is the one that is changed from then on, from the moment it is kept for the first time", () => {
    const state = arranged(THREE, { kind: "kept", id: "work-2" });
    expect(state).toEqual({ ...THREE, id: "work-2" });
    expect(arranged(state, { kind: "kept", id: "work-2" })).toBe(state);
  });

  it("is let go of when a new one is begun", () => {
    const state = arranged(arranged(THREE, { kind: "opened", work: KEPT }), {
      kind: "started_anew",
    });
    expect(state).toEqual(newWork());
  });
});
