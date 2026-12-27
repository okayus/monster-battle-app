import { describe, expect, it } from "vitest";

import { PART_SLOTS, parseAppearance } from "@mba/sprite";
import type { Appearance, RenderableSkin } from "@mba/sprite";

import {
  UNLISTED,
  choices,
  colourWorn,
  dye,
  fitting,
  inOrderOf,
  penDown,
  penMoved,
  swappable,
  takePart,
  trimmed,
  undye,
  wear,
  withColour,
} from "./model.js";
import type { Line } from "./model.js";

const PLAIN: Appearance = { skinId: "a", parts: {}, colours: [] };

/** A recipe is what these functions make. It has to be one the server would take. */
function expectSendable(appearance: Appearance): void {
  const parsed = parseAppearance(JSON.parse(JSON.stringify(appearance)));
  expect(parsed).toEqual({ ok: true, value: appearance });
}

describe("what there is to choose from", () => {
  const LISTED = [
    { id: "a", name: "いぬ", mine: true, maker: "プレイヤー" },
    { id: "b", name: "ねこ", mine: false, maker: null },
  ];

  it("is what is on the list, when everything that is worn is", () => {
    expect(choices(LISTED, { ...PLAIN, parts: { hair: "b" } })).toEqual(LISTED);
  });

  it("has what is worn and not on the list after the rest, each once", () => {
    const worn: Appearance = { ...PLAIN, skinId: "c", parts: { hair: "d", shoes: "d", body: "a" } };
    expect(choices(LISTED, worn)).toEqual([
      ...LISTED,
      { id: "c", name: UNLISTED, mine: false, maker: null },
      { id: "d", name: UNLISTED, mine: false, maker: null },
    ]);
  });
});

describe("wear", () => {
  it("changes the skin that is worn", () => {
    expect(wear(PLAIN, "b")).toEqual({ skinId: "b", parts: {}, colours: [] });
  });

  it("keeps the parts taken from other skins, and the colours", () => {
    const before: Appearance = {
      skinId: "a",
      parts: { hair: "c" },
      colours: [{ id: "hair", hex: "#cc3344" }],
    };
    expect(wear(before, "b")).toEqual({ ...before, skinId: "b" });
  });

  it("drops a swap that the new skin makes pointless", () => {
    const before: Appearance = { skinId: "a", parts: { hair: "b", shoes: "c" }, colours: [] };
    const after = wear(before, "b");
    expect(after).toEqual({ skinId: "b", parts: { shoes: "c" }, colours: [] });
    expectSendable(after);
  });

  it("does not change the recipe it was given", () => {
    const before: Appearance = { skinId: "a", parts: { hair: "b" }, colours: [] };
    wear(before, "b");
    expect(before).toEqual({ skinId: "a", parts: { hair: "b" }, colours: [] });
  });
});

describe("takePart", () => {
  it("takes one slot from another skin and leaves the others", () => {
    const before: Appearance = { skinId: "a", parts: { shoes: "c" }, colours: [] };
    const after = takePart(before, "hair", "b");
    expect(after).toEqual({ skinId: "a", parts: { shoes: "c", hair: "b" }, colours: [] });
    expectSendable(after);
  });

  it("replaces what the slot was taken from before", () => {
    const before: Appearance = { skinId: "a", parts: { hair: "b" }, colours: [] };
    expect(takePart(before, "hair", "c").parts).toEqual({ hair: "c" });
  });

  it("gives the slot back to the worn skin", () => {
    const before: Appearance = { skinId: "a", parts: { hair: "b", shoes: "c" }, colours: [] };
    expect(takePart(before, "hair", null).parts).toEqual({ shoes: "c" });
  });

  it("treats the worn skin's own part as no swap at all", () => {
    const after = takePart(PLAIN, "hair", "a");
    expect(after.parts).toEqual({});
    expectSendable(after);
  });

  it("writes the slots down in draw order, whatever order they were chosen in", () => {
    let look = PLAIN;
    for (const slot of [...PART_SLOTS].reverse()) look = takePart(look, slot, "b");
    expect(Object.keys(look.parts)).toEqual([...PART_SLOTS]);
    expectSendable(look);
  });
});

describe("colours", () => {
  it("adds a colour for an id that had none", () => {
    expect(dye(PLAIN, "hair", "#cc3344").colours).toEqual([{ id: "hair", hex: "#cc3344" }]);
  });

  it("replaces the colour of an id that had one, in place", () => {
    const dyed = dye(dye(dye(PLAIN, "hair", "#111111"), "shirt", "#222222"), "hair", "#333333");
    expect(dyed.colours).toEqual([
      { id: "hair", hex: "#333333" },
      { id: "shirt", hex: "#222222" },
    ]);
    expectSendable(dyed);
  });

  it("finds the colour worn for an id, and nothing for an id that was not chosen", () => {
    const colours = withColour([], "hair", "#cc3344");
    expect(colourWorn(colours, "hair")).toBe("#cc3344");
    expect(colourWorn(colours, "shirt")).toBeUndefined();
  });

  it("is not fooled by an id that every object has a property for", () => {
    expect(colourWorn([], "constructor")).toBeUndefined();
    expect(colourWorn(withColour([], "constructor", "#123456"), "constructor")).toBe("#123456");
  });

  it("goes back to the colours as drawn", () => {
    const dyed = dye(dye(PLAIN, "hair", "#111111"), "shirt", "#222222");
    expect(undye(dyed)).toEqual(PLAIN);
  });
});

describe("trimmed", () => {
  /** A look painted with "skin" and "hair". "shirt" is in the palette and on no cell. */
  const LOOK: RenderableSkin = {
    formatVersion: 1,
    palette: [
      { id: "skin", hex: "#e8b98a" },
      { id: "hair", hex: "#5a3921" },
      { id: "shirt", hex: "#3f7bd6" },
    ],
    parts: [
      { slot: "body", frames: [{ durationMs: 120, rects: [[0, 0, 1, 1, 1]] }] },
      { slot: "hair", frames: [{ durationMs: 120, rects: [[0, 1, 1, 1, 2]] }] },
    ],
  };

  it("keeps the colours the look is painted with", () => {
    const dyed = dye(dye(PLAIN, "hair", "#111111"), "skin", "#222222");
    expect(trimmed(dyed, LOOK)).toEqual(dyed);
  });

  it("leaves out a colour chosen for something this look does not have", () => {
    const dyed = dye(dye(dye(PLAIN, "hat", "#111111"), "hair", "#222222"), "shirt", "#333333");
    expect(trimmed(dyed, LOOK).colours).toEqual([{ id: "hair", hex: "#222222" }]);
  });

  it("does not touch the recipe on screen, so the colour is still there to go back to", () => {
    const dyed = dye(PLAIN, "hat", "#111111");
    trimmed(dyed, LOOK);
    expect(dyed.colours).toEqual([{ id: "hat", hex: "#111111" }]);
  });
});

describe("which parts go onto which skin", () => {
  const dots = (): RenderableSkin => ({
    formatVersion: 1,
    palette: [{ id: "skin", hex: "#e8b98a" }],
    parts: [{ slot: "body", frames: [{ durationMs: 120, rects: [[0, 0, 1, 1, 1]] }] }],
  });
  const LINES: RenderableSkin = {
    formatVersion: 2,
    rig: "creature",
    palette: [{ id: "line", hex: "#26323b" }],
    parts: [
      { slot: "body", strokes: [{ kind: "line", colour: 1, width: 16, points: [1, 1, 9, 9] }] },
      { slot: "face", strokes: [] },
      { slot: "top", strokes: [] },
    ],
  };
  const DRAWINGS = new Map<string, RenderableSkin>([
    ["a", dots()],
    ["b", dots()],
    ["c", dots()],
    ["lines", LINES],
  ]);
  const LIST = [{ id: "a" }, { id: "lines" }, { id: "b" }, { id: "c" }];

  it("offers a dot skin the parts of every other dot skin, in the list's order", () => {
    expect(swappable(LIST, "a", DRAWINGS)).toEqual([{ id: "b" }, { id: "c" }]);
  });

  it("offers a skin drawn in lines no parts at all: it is worn whole", () => {
    expect(swappable(LIST, "lines", DRAWINGS)).toEqual([]);
  });

  it("offers nothing when the worn skin has no drawing here", () => {
    expect(swappable(LIST, "gone", DRAWINGS)).toEqual([]);
  });

  it("sends a dot skin's parts as they were chosen", () => {
    const chosen: Appearance = { skinId: "a", parts: { hair: "b", shoes: "c" }, colours: [] };
    expect(fitting(chosen, DRAWINGS)).toEqual(chosen);
  });

  it("leaves out the parts chosen before a skin drawn in lines was put on", () => {
    const tried = wear({ skinId: "a", parts: { hair: "b", shoes: "c" }, colours: [] }, "lines");
    const sent = fitting(tried, DRAWINGS);
    expect(sent).toEqual({ skinId: "lines", parts: {}, colours: [] });
    expectSendable(sent);
    // On screen they are still there, for when a dot skin is put back on.
    expect(tried.parts).toEqual({ hair: "b", shoes: "c" });
  });

  it("leaves out a part taken from a skin drawn in lines", () => {
    const odd: Appearance = { skinId: "a", parts: { hair: "lines", shoes: "b" }, colours: [] };
    expect(fitting(odd, DRAWINGS).parts).toEqual({ shoes: "b" });
  });

  it("leaves a part in when there is no drawing to tell by, for the server to refuse", () => {
    const stale: Appearance = { skinId: "a", parts: { hair: "gone" }, colours: [] };
    expect(fitting(stale, DRAWINGS)).toEqual(stale);
    expect(fitting({ ...stale, skinId: "gone" }, DRAWINGS).parts).toEqual({ hair: "gone" });
  });
});

describe("penDown", () => {
  it("begins a line where the pen was put down", () => {
    expect(penDown([], [3, 4])).toEqual([[[3, 4]]]);
  });

  it("leaves the lines already drawn as they are", () => {
    const drawn: Line[] = [
      [
        [0, 0],
        [9, 9],
      ],
    ];
    expect(penDown(drawn, [3, 4])).toEqual([
      [
        [0, 0],
        [9, 9],
      ],
      [[3, 4]],
    ]);
    expect(drawn).toHaveLength(1);
  });
});

describe("penMoved", () => {
  it("carries the last line on to where the pen is", () => {
    const drawn: Line[] = [[[0, 0]], [[5, 5]]];
    expect(penMoved(drawn, [6, 7])).toEqual([
      [[0, 0]],
      [
        [5, 5],
        [6, 7],
      ],
    ]);
  });

  it("does not change the lines it was given", () => {
    const drawn: Line[] = [[[5, 5]]];
    penMoved(drawn, [6, 7]);
    expect(drawn).toEqual([[[5, 5]]]);
  });

  it("hands back the very same lines when the pen has not moved", () => {
    const drawn: Line[] = [
      [
        [5, 5],
        [6, 7],
      ],
    ];
    expect(penMoved(drawn, [6, 7])).toBe(drawn);
  });

  it("counts a move straight down, or straight across, as a move", () => {
    const drawn: Line[] = [[[5, 5]]];
    expect(penMoved(drawn, [5, 9])).toEqual([
      [
        [5, 5],
        [5, 9],
      ],
    ]);
    expect(penMoved(drawn, [9, 5])).toEqual([
      [
        [5, 5],
        [9, 5],
      ],
    ]);
  });

  it("adds a point the line has been through before, if it is not where the pen was last", () => {
    const drawn: Line[] = [
      [
        [5, 5],
        [6, 7],
      ],
    ];
    expect(penMoved(drawn, [5, 5])).toEqual([
      [
        [5, 5],
        [6, 7],
        [5, 5],
      ],
    ]);
  });

  it("does nothing when no line has been begun", () => {
    const nothing: Line[] = [];
    expect(penMoved(nothing, [1, 1])).toBe(nothing);
  });
});

describe("inOrderOf", () => {
  const LIST = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const ids = (skins: { id: string }[]) => skins.map((skin) => skin.id).join("");

  it("is the list as it was when nothing is named", () => {
    expect(ids(inOrderOf(LIST, []))).toBe("abcd");
  });

  it("puts the named skins in the order they are named", () => {
    expect(ids(inOrderOf(LIST, ["c", "a", "d", "b"]))).toBe("cadb");
  });

  it("leaves the skins that are not named behind the named ones, in the list's order", () => {
    expect(ids(inOrderOf(LIST, ["d", "b"]))).toBe("dbac");
  });

  it("takes no notice of a name that is not on the list", () => {
    expect(ids(inOrderOf(LIST, ["x", "c"]))).toBe("cabd");
  });

  it("hands back the skins themselves, and does not change the list", () => {
    const ordered = inOrderOf(LIST, ["d"]);
    expect(ordered[0]).toBe(LIST[3]);
    expect(ids(LIST)).toBe("abcd");
  });
});
