import { describe, expect, it } from "vitest";

import { called, nameOf } from "./listed.js";

const MINE = { id: "a", name: "いぬ", mine: true, maker: "プレイヤー" };
const THEIRS = { id: "b", name: "ねこ", mine: false, maker: "さくら" };
const NOBODYS = { id: "c", name: "みほん", mine: false, maker: null };

describe("what something on a list is called", () => {
  it("is its name, and after it whoever made it, if that is somebody else", () => {
    expect([MINE, THEIRS, NOBODYS].map(called)).toEqual(["いぬ", "ねこ（さくら）", "みほん"]);
  });

  it("says of a skin that it is the player's as well: most on that list were nobody's to begin with", () => {
    expect([MINE, THEIRS, NOBODYS].map(nameOf)).toEqual([
      "いぬ（自分で描いた）",
      "ねこ（さくら）",
      "みほん",
    ]);
  });
});
