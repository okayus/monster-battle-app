import { describe, expect, it } from "vitest";

import { WORK_LIMITS } from "@mba/core";
import type { KeptWork, StageSummary } from "@mba/core";

import { WORK_DRAFT, arranged, canAddStage, newWork, toDesign, whyNotKept } from "./model.js";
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
  places: { kind: "stages", stages: [RIVER, HILL] },
};

// ---------------------------------------------------------------------------

describe("a new work", () => {
  it("has a name and nothing else, and wants for a stage before it can be kept", () => {
    const state = newWork();
    expect(state.keeping).toEqual({ id: null });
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
    expect(toDesign(state).places).toEqual({
      kind: "stages",
      stageIds: [HILL.id, RIVER.id, TOWN.id, HILL.id],
    });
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
    expect(state.keeping).toEqual({ id: "work-1" });
    expect(names(state)).toEqual(["かわ", "やま"]);
    expect(JSON.parse(JSON.stringify(toDesign(state)))).toEqual({
      name: KEPT.name,
      cast: KEPT.cast,
      places: { kind: "stages", stageIds: [RIVER.id, HILL.id] },
    });
  });

  it("is the one that is changed from then on, from the moment it is kept for the first time", () => {
    const state = arranged(THREE, { kind: "kept", saved: THREE.keeping, id: "work-2" });
    expect(state).toEqual({ ...THREE, keeping: { id: "work-2" } });
    const changed = through(state, add(HILL), { kind: "named", name: "ぼうけん" });
    expect(changed.keeping).toBe(state.keeping);
  });

  it("is not the one in hand, if another was begun or opened before the server had answered", () => {
    const answer: ArrangeEvent = { kind: "kept", saved: THREE.keeping, id: "work-2" };
    // Written down as "work-2", the next one to be kept would be written over it.
    const begun = arranged(THREE, { kind: "started_anew" });
    expect(arranged(begun, answer)).toBe(begun);
    const opened = arranged(THREE, { kind: "opened", work: KEPT });
    expect(arranged(opened, answer)).toBe(opened);
  });

  it("is let go of when a new one is begun", () => {
    const state = arranged(arranged(THREE, { kind: "opened", work: KEPT }), {
      kind: "started_anew",
    });
    expect(state).toEqual(newWork());
  });
});

describe("something that was mended while the work is in hand", () => {
  const mended = (what: "skins" | "stages", from: string): ArrangeEvent => ({
    kind: "mended",
    what,
    from,
    to: `${from}-mended`,
    name: "なおした",
  });

  it("is the new one wherever the work had the old one", () => {
    const state = through(
      THREE,
      add(HILL),
      { kind: "cast_picked", role: "me", skinId: "skin-1" },
      { kind: "cast_picked", role: "enemy", skinId: "skin-2" },
      { kind: "cast_picked", role: "friend", skinId: "skin-1" },
    );
    const after = through(state, mended("skins", "skin-1"), mended("stages", HILL.id));
    expect(after.skins).toEqual({ me: "skin-1-mended", enemy: "skin-2", friend: "skin-1-mended" });
    expect(after.stages).toEqual([
      { id: "stage-hill-mended", name: "なおした" },
      RIVER,
      TOWN,
      { id: "stage-hill-mended", name: "なおした" },
    ]);
    expect(after.keeping).toBe(state.keeping);
  });

  it("is nothing to a work that does not have it", () => {
    const state = arranged(THREE, { kind: "cast_picked", role: "me", skinId: "skin-1" });
    expect(arranged(state, mended("skins", "skin-2"))).toBe(state);
    expect(arranged(state, mended("stages", "stage-2"))).toBe(state);
    // An id is one of a skin or one of a stage, and not both.
    expect(arranged(state, mended("stages", "skin-1"))).toBe(state);
    expect(arranged(state, mended("skins", HILL.id))).toBe(state);
  });
});

describe("the work kept while the page is closed", () => {
  const { toDraft, fromDraft } = WORK_DRAFT;

  /** A work that is being changed, with something chosen of everything there is to choose. */
  const busy = through(
    newWork(),
    { kind: "opened", work: KEPT },
    { kind: "cast_picked", role: "me", skinId: "player-default" },
    { kind: "cast_named", who: "me", name: " ぼく" },
    { kind: "named", name: "" },
    add(HILL),
  );

  function reopened(state: Arranging): Arranging | null {
    const text = toDraft(state);
    return text === null ? null : fromDraft(text);
  }

  /** What `busy` is written out as, with some of it written over. */
  function written(over: Record<string, unknown>): string {
    return JSON.stringify({ ...JSON.parse(toDraft(busy) ?? ""), ...over });
  }

  it("is the editor as it was left, with a name still to be typed", () => {
    expect(busy).toMatchObject({ keeping: { id: "work-1" }, name: "" });
    expect(names(busy)).toEqual(["かわ", "やま", "やま"]);
    expect(reopened(busy)).toEqual(busy);
    expect(reopened(newWork())).toEqual(newWork());
  });

  it("holds as many stages as a work may have, and no more", () => {
    const { maxStages } = WORK_LIMITS;
    const full = Array.from({ length: maxStages }, () => HILL);
    expect(fromDraft(written({ stages: full }))?.stages).toEqual(full);
    expect(fromDraft(written({ stages: [...full, RIVER] }))?.stages).toEqual(full);
  });

  it.each([
    ["nothing", ""],
    ["half of it", (toDraft(busy) ?? "").slice(0, 40)],
    ["not an object", "null"],
    ["a list", JSON.stringify([busy])],
    ["nothing it asks for", "{}"],
    ["a name that is none", written({ name: 7 })],
    ["no cast", written({ skins: null })],
    ["no names", written({ names: "me" })],
    ["no list of stages", written({ stages: {} })],
    ["a stage without a name", written({ stages: [HILL, { id: "stage-river" }] })],
    ["a stage whose id is an address", written({ stages: [{ id: "../skins", name: "かわ" }] })],
  ])("is not read out of text that holds %s", (_what, text) => {
    expect(fromDraft(text)).toBeNull();
  });

  it.each<[Record<string, unknown>, Partial<Arranging>]>([
    [{ changing: undefined }, { keeping: { id: null } }],
    [{ changing: "a/b" }, { keeping: { id: null } }],
    [{ name: "x".repeat(100) }, { name: "x".repeat(WORK_LIMITS.maxNameLength) }],
    [{ skins: { me: "../a", enemy: 7, hero: "skin-2" } }, { skins: {} }],
    [{ names: { me: 7, friend: null } }, { names: { me: "", friend: "" } }],
    [
      { names: { me: "x".repeat(100), enemy: "てき" } },
      { names: { me: "x".repeat(WORK_LIMITS.maxCastNameLength), friend: "" } },
    ],
    [{ stages: [{ ...HILL, mine: true }] }, { stages: [HILL] }],
  ])("takes what is not to be had out of %j, and opens the rest", (over, instead) => {
    expect(fromDraft(written(over))).toEqual({ ...busy, ...instead });
  });
});
