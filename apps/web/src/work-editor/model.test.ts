import { describe, expect, it } from "vitest";

import { WORK_LIMITS } from "@mba/core";
import type { KeptWork, MapSummary, StageSummary } from "@mba/core";

import {
  WORK_DRAFT,
  arranged,
  canAddMap,
  canAddStage,
  newWork,
  toDesign,
  whyNotKept,
} from "./model.js";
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

describe("a work of maps", () => {
  const FIELD: MapSummary = { id: "map-field", name: "はらっぱ" };
  const CAVE: MapSummary = { id: "map-cave", name: "どうくつ" };
  const LAKE: MapSummary = { id: "map-lake", name: "みずうみ" };

  const addMap = (map: MapSummary): ArrangeEvent => ({ kind: "map_added", map });
  const OF_MAPS: ArrangeEvent = { kind: "kind_picked", of: "maps" };
  const OF_STAGES: ArrangeEvent = { kind: "kind_picked", of: "stages" };
  const lying = (state: Arranging) => state.maps.map((map) => map.name);

  /** A work of the three maps, in this order, with the three stages still in the editor. */
  const WALKED = through(THREE, OF_MAPS, addMap(FIELD), addMap(CAVE), addMap(LAKE));

  it("wants for a map before it can be kept, whatever stages the editor has", () => {
    const state = arranged(THREE, OF_MAPS);
    expect(whyNotKept(THREE)).toBeNull();
    expect(whyNotKept(state)).toBe("bad_map_count");
    expect(whyNotKept(arranged(state, addMap(FIELD)))).toBeNull();
    // And the other way round: maps are no stages.
    expect(whyNotKept(through(newWork(), addMap(FIELD)))).toBe("bad_stage_count");
  });

  it("is sent with its maps in the order they lie, and with none of the stages", () => {
    const state = arranged(WALKED, addMap(FIELD));
    expect(toDesign(state).places).toEqual({
      kind: "maps",
      mapIds: [FIELD.id, CAVE.id, LAKE.id, FIELD.id],
    });
  });

  it("is sent with nobody in it but whoever plays, and has lost nothing of the others", () => {
    const cast = through(
      THREE,
      { kind: "cast_picked", role: "me", skinId: "skin-1" },
      { kind: "cast_picked", role: "enemy", skinId: "skin-2" },
      { kind: "cast_picked", role: "friend", skinId: "skin-3" },
      { kind: "cast_named", who: "me", name: "ぼく" },
      { kind: "cast_named", who: "friend", name: "はかせ" },
    );
    const walked = through(cast, OF_MAPS, addMap(FIELD));
    expect(JSON.parse(JSON.stringify(toDesign(walked))).cast).toEqual({
      skins: { me: "skin-1" },
      names: {},
    });
    // As a work of stages again, it is sent as it was before.
    expect(toDesign(arranged(walked, OF_STAGES))).toEqual(toDesign(cast));
  });

  it("is the very state when the kind that is picked is the one it has", () => {
    expect(arranged(WALKED, OF_MAPS)).toBe(WALKED);
    expect(arranged(THREE, OF_STAGES)).toBe(THREE);
  });

  it("keeps of what a list says of a map its id and its name", () => {
    const listed = { ...FIELD, mine: true, tiles: ["path"] };
    expect(through(newWork(), addMap(listed)).maps).toEqual([FIELD]);
  });

  it("has maps change places with their neighbours, and leaves the stages as they were", () => {
    const state = through(
      WALKED,
      { kind: "map_moved", at: 0, by: 1 },
      { kind: "map_moved", at: 2, by: -1 },
    );
    expect(lying(state)).toEqual(["どうくつ", "みずうみ", "はらっぱ"]);
    expect(state.stages).toBe(WALKED.stages);
    // The same the other way: what is done to the stages is nothing to the maps.
    expect(arranged(WALKED, { kind: "stage_moved", at: 0, by: 1 }).maps).toBe(WALKED.maps);
  });

  it("lets no map past either end, and is the very state then", () => {
    expect(arranged(WALKED, { kind: "map_moved", at: 0, by: -1 })).toBe(WALKED);
    expect(arranged(WALKED, { kind: "map_moved", at: 2, by: 1 })).toBe(WALKED);
    expect(arranged(WALKED, { kind: "map_moved", at: 7, by: -1 })).toBe(WALKED);
  });

  it("takes out the map at a place, and only that one of a map that is in twice", () => {
    const twice = arranged(WALKED, addMap(FIELD));
    expect(lying(arranged(twice, { kind: "map_removed", at: 0 }))).toEqual([
      "どうくつ",
      "みずうみ",
      "はらっぱ",
    ]);
    expect(arranged(twice, { kind: "map_removed", at: 4 })).toBe(twice);
  });

  it("has the new map wherever it had one that was mended, and is the very state where it had none", () => {
    const mended = (what: "skins" | "stages" | "maps", from: string): ArrangeEvent => ({
      kind: "mended",
      what,
      from,
      to: `${from}-mended`,
      name: "ひろいはらっぱ",
    });
    const twice = arranged(WALKED, addMap(FIELD));
    const after = arranged(twice, mended("maps", FIELD.id));
    expect(after.maps).toEqual([
      { id: "map-field-mended", name: "ひろいはらっぱ" },
      CAVE,
      LAKE,
      { id: "map-field-mended", name: "ひろいはらっぱ" },
    ]);
    // The stages it has beside them, and everything else, are as they were.
    expect(after).toEqual({ ...twice, maps: after.maps });
    expect(after.keeping).toBe(twice.keeping);

    expect(arranged(twice, mended("maps", "map-nowhere"))).toBe(twice);
    // An id is one of a map, of a stage or of a skin, and of one only.
    expect(arranged(twice, mended("stages", FIELD.id))).toBe(twice);
    expect(arranged(twice, mended("skins", FIELD.id))).toBe(twice);
    const staged = arranged(twice, { kind: "stage_added", stage: { id: "stage-1", name: "やま" } });
    expect(arranged(staged, mended("maps", "stage-1"))).toBe(staged);
  });

  it("has no more maps than there may be", () => {
    const { maxMaps } = WORK_LIMITS;
    const full = through(newWork(), OF_MAPS, ...new Array(maxMaps).fill(addMap(FIELD)));
    expect(full.maps).toHaveLength(maxMaps);
    expect(canAddMap(full)).toBe(false);
    expect(arranged(full, addMap(CAVE))).toBe(full);
    expect(whyNotKept(full)).toBeNull();
    expect(canAddMap(arranged(full, { kind: "map_removed", at: 0 }))).toBe(true);
  });

  it("is opened as it was kept, and is sent back as it was", () => {
    const kept: KeptWork = {
      id: "work-7",
      name: "もりのぼうけん",
      mine: true,
      cast: { skins: { me: "skin-1" }, names: {} },
      places: { kind: "maps", maps: [CAVE, FIELD] },
    };
    const state = arranged(WALKED, { kind: "opened", work: kept });
    expect(state).toMatchObject({ keeping: { id: "work-7" }, kind: "maps", stages: [] });
    expect(lying(state)).toEqual(["どうくつ", "はらっぱ"]);
    expect(JSON.parse(JSON.stringify(toDesign(state)))).toEqual({
      name: kept.name,
      cast: kept.cast,
      places: { kind: "maps", mapIds: [CAVE.id, FIELD.id] },
    });
    // A work of stages that is opened after it has none of these maps.
    expect(arranged(state, { kind: "opened", work: KEPT })).toMatchObject({
      kind: "stages",
      maps: [],
    });
  });

  describe("the monster whoever plays it is given", () => {
    const pick = (speciesId: string | null): ArrangeEvent => ({
      kind: "partner_picked",
      speciesId,
    });
    const MAP_IDS = [FIELD.id, CAVE.id, LAKE.id];
    const CHOSEN = arranged(WALKED, pick("species-7"));

    it("is nobody's choice in a new work, and nothing is sent of it then", () => {
      expect(newWork().partnerId).toBeNull();
      expect(toDesign(WALKED).places).toEqual({ kind: "maps", mapIds: MAP_IDS });
      expect(toDesign(WALKED).places).not.toHaveProperty("partnerId");
    });

    it("is sent by its id once one is picked, and not once none is again", () => {
      expect(CHOSEN.partnerId).toBe("species-7");
      expect(toDesign(CHOSEN).places).toEqual({
        kind: "maps",
        mapIds: MAP_IDS,
        partnerId: "species-7",
      });
      expect(toDesign(arranged(CHOSEN, pick("moss"))).places).toMatchObject({ partnerId: "moss" });
      expect(toDesign(arranged(CHOSEN, pick(null))).places).not.toHaveProperty("partnerId");
    });

    it("is the very state when the one that is picked is the one it has", () => {
      expect(arranged(CHOSEN, pick("species-7"))).toBe(CHOSEN);
      expect(arranged(WALKED, pick(null))).toBe(WALKED);
    });

    it("is not sent with a work of stages, and is there again when the work is one of maps again", () => {
      const staged = arranged(CHOSEN, OF_STAGES);
      expect(toDesign(staged).places).toEqual({
        kind: "stages",
        stageIds: [HILL.id, RIVER.id, TOWN.id],
      });
      expect(toDesign(arranged(staged, OF_MAPS)).places).toMatchObject({ partnerId: "species-7" });
    });

    it("is opened as it was kept, and is nobody's choice once a work without one is opened", () => {
      const kept: KeptWork = {
        id: "work-7",
        name: "もりのぼうけん",
        mine: true,
        cast: { skins: {}, names: {} },
        places: { kind: "maps", maps: [CAVE], partnerId: "species-9" },
      };
      const state = arranged(CHOSEN, { kind: "opened", work: kept });
      expect(state.partnerId).toBe("species-9");
      expect(toDesign(state).places).toEqual({
        kind: "maps",
        mapIds: [CAVE.id],
        partnerId: "species-9",
      });

      const plain: KeptWork = { ...kept, places: { kind: "maps", maps: [CAVE] } };
      expect(arranged(state, { kind: "opened", work: plain }).partnerId).toBeNull();
      expect(arranged(state, { kind: "opened", work: KEPT }).partnerId).toBeNull();
      expect(arranged(state, { kind: "started_anew" }).partnerId).toBeNull();
    });

    it("is kept while the page is closed", () => {
      const { toDraft, fromDraft } = WORK_DRAFT;
      expect(fromDraft(toDraft(CHOSEN) ?? "")).toEqual(CHOSEN);
      // Whichever kind the work is of by then.
      const staged = arranged(CHOSEN, OF_STAGES);
      expect(fromDraft(toDraft(staged) ?? "")).toEqual(staged);
    });

    it.each<[string, unknown]>([
      ["nothing of it, as before a work could give one", undefined],
      ["that none was chosen", null],
      ["a number", 7],
      ["an address", "../species"],
      ["a monster, and not its id", { id: "species-7" }],
    ])("is nobody's choice where the text kept says %s", (_what, partnerId) => {
      const { toDraft, fromDraft } = WORK_DRAFT;
      const text = JSON.stringify({ ...JSON.parse(toDraft(CHOSEN) ?? ""), partnerId });
      expect(fromDraft(text)).toEqual(WALKED);
    });
  });

  describe("kept while the page is closed", () => {
    const { toDraft, fromDraft } = WORK_DRAFT;
    const written = (over: Record<string, unknown>): string =>
      JSON.stringify({ ...JSON.parse(toDraft(WALKED) ?? ""), ...over });

    it("is the editor as it was left: which kind it is, and both of its lists", () => {
      expect(fromDraft(toDraft(WALKED) ?? "")).toEqual(WALKED);
      const back = arranged(WALKED, OF_STAGES);
      expect(fromDraft(toDraft(back) ?? "")).toEqual(back);
    });

    it("is a work of stages where the text says nothing of maps, as before there were any", () => {
      const { kind: _kind, maps: _maps, ...old } = JSON.parse(toDraft(THREE) ?? "");
      expect(fromDraft(JSON.stringify(old))).toEqual(THREE);
    });

    it.each([
      ["a kind there is none of", "pictures"],
      ["no kind", undefined],
      ["a number", 7],
    ])("is a work of stages for %s", (_what, kind) => {
      expect(fromDraft(written({ kind }))).toEqual(arranged(WALKED, OF_STAGES));
    });

    it("holds as many maps as a work may have, and no more", () => {
      const full = Array.from({ length: WORK_LIMITS.maxMaps }, () => FIELD);
      expect(fromDraft(written({ maps: full }))?.maps).toEqual(full);
      expect(fromDraft(written({ maps: [...full, CAVE] }))?.maps).toEqual(full);
    });

    it.each([
      ["maps that are no list", written({ maps: {} })],
      ["a map without a name", written({ maps: [FIELD, { id: "map-cave" }] })],
      ["a map whose id is an address", written({ maps: [{ id: "../maps", name: "はらっぱ" }] })],
    ])("is not read out of text that holds %s", (_what, text) => {
      expect(fromDraft(text)).toBeNull();
    });
  });
});
