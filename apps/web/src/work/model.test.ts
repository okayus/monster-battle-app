import { describe, expect, it } from "vitest";

import { BEGINNING, startedOver, wentOn } from "./model.js";

describe("playing a work", () => {
  it("begins at the first stage, with nothing given", () => {
    expect(BEGINNING).toMatchObject({ at: 0, entered: [] });
  });

  it("goes on to the next stage with the marks that were given, and without the key", () => {
    const second = wentOn(BEGINNING, ["flag-2", "key"]);
    expect(second).toMatchObject({ at: 1, entered: ["flag-2"] });
    // What was given two stages ago is still there: a run is handed it, and hands it on.
    const third = wentOn(second, [...second.entered, "flag-1", "key"]);
    expect(third).toMatchObject({ at: 2, entered: ["flag-2", "flag-1"] });
  });

  it("starts over at the first stage with nothing, wherever it had got to", () => {
    const third = wentOn(wentOn(BEGINNING, ["flag-1"]), ["flag-1"]);
    expect(startedOver(third)).toMatchObject({ at: 0, entered: [] });
  });

  it("numbers every run through a stage anew, also where the stage is the same one", () => {
    const first = BEGINNING;
    const second = wentOn(first, []);
    // A work with one stage goes from it back to it.
    const again = startedOver(first);
    const andAgain = startedOver(again);
    const onceMore = startedOver(second);
    expect(new Set([first, second].map((place) => place.run)).size).toBe(2);
    expect(new Set([first, again, andAgain].map((place) => place.run)).size).toBe(3);
    expect(new Set([first, second, onceMore].map((place) => place.run)).size).toBe(3);
  });
});
