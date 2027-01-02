import { describe, expect, it } from "vitest";

import type { MadeThing, MadeThings } from "@mba/core";

import { apart, whenKept, withPutAway } from "./model.js";

function thing(id: string, putAway = false): MadeThing {
  return { id, name: `${id} の名前`, keptAt: "2026-12-27T09:00:00.000Z", putAway };
}

describe("apart", () => {
  it("tells what is put away from what is not, and leaves each in the order it was in", () => {
    const [a, b, c, d] = [thing("a"), thing("b", true), thing("c"), thing("d", true)];
    expect(apart([a, b, c, d])).toEqual({ out: [a, c], away: [b, d] });
    expect(apart([])).toEqual({ out: [], away: [] });
  });
});

describe("withPutAway", () => {
  // The same id twice, as no two rows have it: that is what tells the kinds apart.
  const MADE: MadeThings = {
    skins: [thing("a"), thing("b")],
    stages: [thing("a")],
    works: [thing("c", true)],
    maps: [],
    species: [thing("a")],
    moves: [],
  };

  it("changes the one thing of the one kind", () => {
    expect(withPutAway(MADE, "skins", "a", true)).toEqual({
      ...MADE,
      skins: [thing("a", true), thing("b")],
    });
    expect(withPutAway(MADE, "works", "c", false)).toEqual({ ...MADE, works: [thing("c")] });
  });

  it("changes nothing for what is not there", () => {
    expect(withPutAway(MADE, "stages", "b", true)).toEqual(MADE);
  });
});

describe("whenKept", () => {
  /** By the clock of whoever runs the test, as the page goes by the clock of whoever looks. */
  const at = (year: number, month: number, day: number, hour: number, minute: number) =>
    new Date(year, month - 1, day, hour, minute);
  const NOW = at(2026, 12, 27, 0, 30);

  it.each<[string, Date, string]>([
    ["today", at(2026, 12, 27, 0, 5), "きょう 0:05"],
    // Not an hour ago, and yet the day before.
    ["the day before", at(2026, 12, 26, 23, 59), "きのう 23:59"],
    ["the start of the day before", at(2026, 12, 26, 0, 0), "きのう 0:00"],
    ["the day before that", at(2026, 12, 25, 23, 59), "12月25日 23:59"],
    ["this year", at(2026, 1, 1, 9, 30), "1月1日 9:30"],
    ["last year", at(2025, 12, 31, 9, 30), "2025年12月31日"],
  ])("says when, of %s", (_label, kept, said) => {
    expect(whenKept(kept, NOW)).toBe(said);
  });

  it("says the day before, where that was in the year before", () => {
    expect(whenKept(at(2025, 12, 31, 9, 30), at(2026, 1, 1, 9, 30))).toBe("きのう 9:30");
  });

  it("gives the day of a clock that is behind the server's", () => {
    expect(whenKept(at(2026, 12, 28, 0, 1), at(2026, 12, 27, 23, 59))).toBe("12月28日 0:01");
  });
});
