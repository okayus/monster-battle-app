import { describe, expect, it } from "vitest";

import { PERSON_LIMITS } from "@mba/core";
import type { People } from "@mba/core";

import { isName, mustPick, myName, unsaid, withMyName, withPerson } from "./model.js";

const DAD = { id: "local", name: "おとうさん" };
const SAKURA = { id: "a1", name: "さくら" };

const people = (...all: People["people"]): People => ({ people: all, me: "local", picked: false });

describe("whether it has to be said who plays", () => {
  it("has not while there is one who does", () => {
    expect(mustPick(people(DAD))).toBe(false);
  });

  it("has once there is another, until somebody was picked in this browser", () => {
    expect(mustPick(people(DAD, SAKURA))).toBe(true);
    expect(mustPick({ ...people(DAD, SAKURA), picked: true })).toBe(false);
  });

  it("goes without saying for the only one there is, and for nobody after that", () => {
    expect(unsaid(people(DAD))).toBe(true);
    expect(unsaid({ ...people(DAD), picked: true })).toBe(false);
    expect(unsaid(people(DAD, SAKURA))).toBe(false);
  });
});

describe("whoever plays", () => {
  it("is called by the name that goes with their id", () => {
    expect(myName(people(SAKURA, DAD))).toBe("おとうさん");
    expect(myName({ ...people(DAD, SAKURA), me: "a1" })).toBe("さくら");
  });

  it("goes by another name, and nobody else does", () => {
    const all = { ...people(DAD, SAKURA), me: "a1", picked: true };
    expect(withMyName(all, "さっちゃん")).toEqual({
      people: [DAD, { id: "a1", name: "さっちゃん" }],
      me: "a1",
      picked: true,
    });
  });

  it("stays who they are when somebody is added, who comes last", () => {
    const all = { ...people(DAD), picked: true };
    expect(withPerson(all, SAKURA)).toEqual({ people: [DAD, SAKURA], me: "local", picked: true });
  });
});

describe("what would do for a name", () => {
  it("is something other than spaces, no longer than fits", () => {
    expect(["さくら", " さくら ", "x".repeat(PERSON_LIMITS.maxNameLength)].map(isName)).toEqual([
      true,
      true,
      true,
    ]);
    expect(["", "  ", "x".repeat(PERSON_LIMITS.maxNameLength + 1)].map(isName)).toEqual([
      false,
      false,
      false,
    ]);
  });
});
