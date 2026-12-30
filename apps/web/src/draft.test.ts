import { describe, expect, it } from "vitest";

import { FIRST_PERSON_ID } from "@mba/core";

import { draftKey, idIn, listIn, oneOf, recordIn } from "./draft.js";

describe("where a draft is kept", () => {
  it("is where the pen's was for the first person, who had one before there was anybody else", () => {
    expect(draftKey("pen", FIRST_PERSON_ID)).toBe("mba:pen-draft");
  });

  it("is a place of its own for every editor and everybody", () => {
    const keys = (["pen", "dots", "stage", "work"] as const).flatMap((of) =>
      [FIRST_PERSON_ID, "0a1b", "2c3d"].map((me) => draftKey(of, me)),
    );
    expect(new Set(keys).size).toBe(12);
  });
});

describe("a text that was out of sight", () => {
  it("is read where it holds something with fields, and is nothing where it does not", () => {
    expect(recordIn('{"name":"a"}')).toEqual({ name: "a" });
    for (const text of ["", "{", "null", "7", '"name"', "undefined"]) {
      expect(recordIn(text), text).toBeNull();
    }
  });

  it("has an id only where there is something that looks like one", () => {
    const ids = ["0a1b-2c3d", "player-default", "a".repeat(64)];
    expect(ids.map(idIn)).toEqual(ids);
    const not = [
      "",
      "a".repeat(65),
      "../a",
      "a/b",
      "a b",
      "A",
      "あ",
      "a\n",
      7,
      null,
      undefined,
      {},
    ];
    expect(not.map(idIn)).toEqual(not.map(() => null));
  });

  it("has a list only where all of it can be read", () => {
    const digit = (value: unknown) => oneOf([1, 2, 3], value);
    expect(listIn([1, 3, 1], digit)).toEqual([1, 3, 1]);
    expect(listIn([], digit)).toEqual([]);
    for (const value of [[1, 4], [1, "2"], [null], "123", { length: 1, 0: 1 }, null, undefined]) {
      expect(listIn(value, digit)).toBeNull();
    }
  });
});
