import { describe, expect, it } from "vitest";

import {
  CAST_ROLES,
  TALK_FLAGS,
  TALK_SPEAKERS,
  WORK_LIMITS,
  carriedFlags,
  checkWork,
  compileTalk,
  startStage,
  startTalk,
} from "./index.js";
import type { Checked, Stage, WorkDesign, WorkPlaces } from "./index.js";

function stages(stageIds: readonly string[]): WorkPlaces {
  return { kind: "stages", stageIds };
}

function maps(mapIds: readonly string[]): WorkPlaces {
  return { kind: "maps", mapIds };
}

/** A work with a picture for each of its cast, a name for the two who talk, and three stages. */
function workDesign(overrides: Partial<WorkDesign> = {}): WorkDesign {
  return {
    name: "はじめてのぼうけん",
    cast: {
      skins: { me: "skin-1", enemy: "skin-2", friend: "skin-3" },
      names: { me: "ぼく", friend: "はかせ" },
    },
    places: { kind: "stages", stageIds: ["stage-1", "stage-2", "stage-3"] },
    ...overrides,
  };
}

function refused(overrides: Partial<WorkDesign>) {
  const result = checkWork(workDesign(overrides));
  return result.ok ? "accepted" : result.error;
}

// ---------------------------------------------------------------------------

describe("checkWork", () => {
  it("accepts a work within every limit, and hands it back", () => {
    const input = workDesign();
    const result = checkWork(input);
    expect(result.ok && result.value).toBe(input);
  });

  it("is the only thing that marks a work as checked", () => {
    const keep = (work: Checked<WorkDesign>): WorkDesign => work;
    // Nothing in this function runs. It is here for `tsc`: see rules.test.ts.
    const attempt = (work: WorkDesign): void => {
      // @ts-expect-error — a work that was not checked
      keep(work);
    };
    expect(attempt).toBeTypeOf("function");
  });

  it("accepts a work that says nothing about its cast: all of them are as they are without it", () => {
    expect(refused({ cast: { skins: {}, names: {} } })).toBe("accepted");
  });

  it("accepts the longest names, and no longer ones", () => {
    const { maxNameLength, maxCastNameLength } = WORK_LIMITS;
    const long = "あ".repeat(maxCastNameLength);
    expect(
      refused({
        name: "あ".repeat(maxNameLength),
        cast: { skins: {}, names: { me: long, friend: long } },
      }),
    ).toBe("accepted");

    expect(refused({ name: "あ".repeat(maxNameLength + 1) })).toEqual({ kind: "bad_name" });
    for (const who of TALK_SPEAKERS) {
      expect(refused({ cast: { skins: {}, names: { [who]: `${long}あ` } } })).toEqual({
        kind: "bad_cast_name",
        who,
      });
    }
  });

  it.each(["", "   ", "　"])("rejects %j as a name: there is nothing to see", (blank) => {
    expect(refused({ name: blank })).toEqual({ kind: "bad_name" });
    expect(refused({ cast: { skins: {}, names: { me: blank } } })).toEqual({
      kind: "bad_cast_name",
      who: "me",
    });
  });

  it("accepts one stage, and as many as there may be, the same one among them more than once", () => {
    expect(refused({ places: stages(["stage-1"]) })).toBe("accepted");
    expect(
      refused({ places: stages(new Array<string>(WORK_LIMITS.maxStages).fill("stage-1")) }),
    ).toBe("accepted");
  });

  it("rejects a work with no stage, and one with a stage too many", () => {
    const { minStages: min, maxStages: max } = WORK_LIMITS;
    expect(refused({ places: stages([]) })).toEqual({ kind: "bad_stage_count", got: 0, min, max });
    expect(refused({ places: stages(new Array<string>(max + 1).fill("stage-1")) })).toEqual({
      kind: "bad_stage_count",
      got: max + 1,
      min,
      max,
    });
  });

  it("accepts one map, and as many as there may be, the same one among them more than once", () => {
    expect(refused({ places: maps(["map-1"]) })).toBe("accepted");
    expect(refused({ places: maps(new Array<string>(WORK_LIMITS.maxMaps).fill("map-1")) })).toBe(
      "accepted",
    );
  });

  it("rejects a work with no map, and one with a map too many", () => {
    const { minMaps: min, maxMaps: max } = WORK_LIMITS;
    expect(refused({ places: maps([]) })).toEqual({ kind: "bad_map_count", got: 0, min, max });
    expect(refused({ places: maps(new Array<string>(max + 1).fill("map-1")) })).toEqual({
      kind: "bad_map_count",
      got: max + 1,
      min,
      max,
    });
  });

  it("is of stages or of maps, and has no way of being of both", () => {
    // Nothing in this function runs. It is here for `tsc`: see rules.test.ts.
    const attempt = (): WorkPlaces[] => [
      // @ts-expect-error — stages, with maps beside them
      { kind: "stages", stageIds: ["stage-1"], mapIds: ["map-1"] },
      // @ts-expect-error — maps, by the name the stages are listed under
      { kind: "maps", stageIds: ["stage-1"] },
    ];
    expect(attempt).toBeTypeOf("function");
  });

  it("does not look at what the ids are: that they stand for something is for whoever can look it up", () => {
    const nowhere = Object.fromEntries(CAST_ROLES.map((role) => [role, "no-such-skin"]));
    expect(
      refused({ cast: { skins: nowhere, names: {} }, places: stages(["no-such-stage"]) }),
    ).toBe("accepted");
    expect(refused({ places: maps(["no-such-map"]) })).toBe("accepted");
  });
});

describe("carriedFlags", () => {
  it("leaves the key behind and takes every mark along, in the order they were given", () => {
    expect(carriedFlags(["flag-2", "key", "flag-1"])).toEqual(["flag-2", "flag-1"]);
    expect(carriedFlags(TALK_FLAGS)).toEqual(TALK_FLAGS.filter((flag) => flag !== "key"));
    expect(carriedFlags(["key"])).toEqual([]);
    expect(carriedFlags([])).toEqual([]);
  });

  it("is what the next stage is begun with, and what a script there can go by", () => {
    const next: Stage = {
      width: 3,
      height: 1,
      tiles: ["empty", "empty", "empty"],
      start: { x: 0, y: 0 },
      goal: { x: 2, y: 0 },
      enemies: [],
      friend: {
        at: { x: 1, y: 0 },
        script: [
          {
            kind: "if",
            flag: "flag-1",
            yes: [{ kind: "say", who: "friend", text: "まえに あったね" }],
            no: [{ kind: "say", who: "friend", text: "はじめまして" }],
          },
        ],
      },
    };
    const script = compileTalk(next.friend?.script ?? []);
    const met = startStage(next, carriedFlags(["key", "flag-1"]));
    expect(startTalk(script, met.flags).talk).toMatchObject({ text: "まえに あったね" });
    expect(startTalk(script, startStage(next).flags).talk).toMatchObject({ text: "はじめまして" });
  });
});
