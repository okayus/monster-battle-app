import { describe, expect, it } from "vitest";

import { MOVE_LIMITS, SPECIES_LIMITS } from "@mba/core";
import type { OfferedMove, OfferedSpecies } from "@mba/core";

import {
  STATS,
  canToggle,
  newMonster,
  newMove,
  shaped,
  toInput,
  toMove,
  whyMoveNotKept,
  whyNotKept,
} from "./model.js";
import type { ShapeEvent, Shaping } from "./model.js";

/** The state after each of these has happened to it, in order. */
function after(state: Shaping, ...events: ShapeEvent[]): Shaping {
  return events.reduce(shaped, state);
}

/** A monster with all that it takes to be kept: a drawing, and a move. */
function ready(): Shaping {
  return after(
    newMonster(),
    { kind: "drawn_in", skinId: "skin-1" },
    { kind: "move_toggled", moveId: "bite" },
  );
}

const OWN: OfferedSpecies = {
  id: "species-1",
  name: "つちのこ",
  maxHp: 31,
  attack: 7,
  defense: 9,
  skinId: "skin-9",
  moves: [
    { id: "bite", name: "かじる", power: 6 },
    { id: "gone", name: "きえたわざ", power: 3 },
    { id: "roll", name: "ころがる", power: 8 },
  ],
  mine: true,
};

const MOVE: OfferedMove = { id: "move-7", name: "ひっかく", power: 12, mine: true };

describe("a new monster", () => {
  it("is nobody's yet, and has a name", () => {
    const state = newMonster();
    expect(state.keeping.id).toBeNull();
    expect(state.name.trim()).not.toBe("");
    expect(state.moveIds).toEqual([]);
    expect(state.leftOut).toBe(0);
  });

  it("cannot be kept until it has a drawing, and then until it knows a move", () => {
    const state = newMonster();
    expect(whyNotKept(state)).toBe("no_picture");

    const drawn = shaped(state, { kind: "drawn_in", skinId: "skin-1" });
    expect(whyNotKept(drawn)).toBe("bad_move_count");

    expect(whyNotKept(shaped(drawn, { kind: "move_toggled", moveId: "bite" }))).toBeNull();
  });

  it("is sent as it is, with its name without the spaces round it", () => {
    const state = after(
      ready(),
      { kind: "named", name: "  つちのこ " },
      { kind: "stat_set", stat: "maxHp", value: 31 },
      { kind: "stat_set", stat: "attack", value: 7 },
      { kind: "stat_set", stat: "defense", value: 9 },
      { kind: "move_toggled", moveId: "roll" },
    );
    expect(toInput(state)).toEqual({
      name: "つちのこ",
      maxHp: 31,
      attack: 7,
      defense: 9,
      skinId: "skin-1",
      moveIds: ["bite", "roll"],
    });
  });
});

describe("what it is called and drawn in", () => {
  it("holds the name to as many characters as a monster may have", () => {
    const long = "あ".repeat(SPECIES_LIMITS.maxNameLength + 5);
    const state = shaped(ready(), { kind: "named", name: long });
    expect(state.name).toBe("あ".repeat(SPECIES_LIMITS.maxNameLength));
    expect(whyNotKept(state)).toBeNull();
  });

  it("cannot be kept with a name of nothing but spaces", () => {
    expect(whyNotKept(shaped(ready(), { kind: "named", name: "   " }))).toBe("bad_name");
  });

  it("is drawn in the drawing that was chosen last", () => {
    const state = after(ready(), { kind: "drawn_in", skinId: "skin-2" });
    expect(state.skinId).toBe("skin-2");
  });

  it("is the very same state when the drawing it has is chosen again", () => {
    const state = ready();
    expect(shaped(state, { kind: "drawn_in", skinId: "skin-1" })).toBe(state);
  });

  it("is drawn in the new one once its drawing was mended, and not in another's", () => {
    const state = ready();
    const mended = shaped(state, { kind: "mended", from: "skin-1", to: "skin-5" });
    expect(mended).toEqual({ ...state, skinId: "skin-5" });
    // A drawing it does not have is nothing to it: the very same state.
    expect(shaped(state, { kind: "mended", from: "skin-2", to: "skin-5" })).toBe(state);
    expect(
      shaped(newMonster(), { kind: "mended", from: "skin-1", to: "skin-5" }).skinId,
    ).toBeNull();
  });
});

describe("the three numbers", () => {
  it.each(STATS)("sets %s, and leaves the other two", (stat) => {
    const before = ready();
    const state = shaped(before, { kind: "stat_set", stat, value: 123 });
    expect(state[stat]).toBe(123);
    for (const other of STATS.filter((each) => each !== stat)) {
      expect(state[other]).toBe(before[other]);
    }
  });

  it.each([
    { typed: SPECIES_LIMITS.maxStat, held: SPECIES_LIMITS.maxStat },
    { typed: SPECIES_LIMITS.maxStat + 1, held: SPECIES_LIMITS.maxStat },
    { typed: 12.9, held: 12 },
    { typed: -3, held: 0 },
    { typed: Number.NaN, held: 0 },
    { typed: Number.POSITIVE_INFINITY, held: 0 },
  ])("holds $typed to $held", ({ typed, held }) => {
    expect(shaped(ready(), { kind: "stat_set", stat: "attack", value: typed }).attack).toBe(held);
  });

  it("cannot be kept while one of them is nothing, as an emptied field says", () => {
    const state = shaped(ready(), { kind: "stat_set", stat: "defense", value: 0 });
    expect(whyNotKept(state)).toBe("bad_stat");
    expect(whyNotKept(shaped(state, { kind: "stat_set", stat: "defense", value: 1 }))).toBeNull();
  });

  it("is the very same state when a number is set to what it is", () => {
    const state = ready();
    expect(shaped(state, { kind: "stat_set", stat: "maxHp", value: state.maxHp })).toBe(state);
  });
});

describe("the moves it knows", () => {
  it("knows a move that is ticked, after the ones it knew, and not one that is unticked", () => {
    const state = after(
      ready(),
      { kind: "move_toggled", moveId: "roll" },
      { kind: "move_toggled", moveId: "tackle" },
    );
    expect(state.moveIds).toEqual(["bite", "roll", "tackle"]);
    expect(shaped(state, { kind: "move_toggled", moveId: "roll" }).moveIds).toEqual([
      "bite",
      "tackle",
    ]);
  });

  it("knows no more than a monster may", () => {
    const full = after(
      ready(),
      ...["b", "c", "d"].map((moveId): ShapeEvent => ({ kind: "move_toggled", moveId })),
    );
    expect(full.moveIds).toHaveLength(SPECIES_LIMITS.maxMoves);
    expect(canToggle(full, "e")).toBe(false);
    // The very same state: nothing was ticked.
    expect(shaped(full, { kind: "move_toggled", moveId: "e" })).toBe(full);
    // One that it knows can still be unticked, and then there is room again.
    expect(canToggle(full, "c")).toBe(true);
    const fewer = shaped(full, { kind: "move_toggled", moveId: "c" });
    expect(fewer.moveIds).toEqual(["bite", "b", "d"]);
    expect(canToggle(fewer, "e")).toBe(true);
  });

  it("cannot be kept once its last move is unticked", () => {
    const state = shaped(ready(), { kind: "move_toggled", moveId: "bite" });
    expect(state.moveIds).toEqual([]);
    expect(whyNotKept(state)).toBe("bad_move_count");
  });
});

describe("opening one of the player's own", () => {
  it("has everything the monster has, and is that monster from here on", () => {
    const state = shaped(ready(), {
      kind: "opened",
      species: OWN,
      offered: ["roll", "bite", "gone", "other"],
    });
    expect(state).toEqual({
      keeping: { id: "species-1" },
      name: "つちのこ",
      skinId: "skin-9",
      maxHp: 31,
      attack: 7,
      defense: 9,
      moveIds: ["bite", "gone", "roll"],
      leftOut: 0,
      move: newMove(),
    });
    expect(whyNotKept(state)).toBeNull();
  });

  it("leaves out the moves that are not there to choose any more, and counts them", () => {
    const state = shaped(ready(), { kind: "opened", species: OWN, offered: ["bite", "roll"] });
    expect(state.moveIds).toEqual(["bite", "roll"]);
    expect(state.leftOut).toBe(1);
  });

  it("counts none for the one that is opened after it", () => {
    const one = shaped(ready(), { kind: "opened", species: OWN, offered: ["bite"] });
    expect(one.leftOut).toBe(2);
    const next = shaped(one, { kind: "opened", species: OWN, offered: ["bite", "gone", "roll"] });
    expect(next.leftOut).toBe(0);
  });

  it("leaves the move in the small form as it is", () => {
    const typing = after(ready(), { kind: "move_named", name: "とっしん" });
    const state = shaped(typing, { kind: "opened", species: OWN, offered: ["bite"] });
    expect(state.move).toBe(typing.move);
  });
});

describe("the moves there are to choose, once they are known", () => {
  const knowing = (...ids: string[]) =>
    after(ready(), ...ids.map((moveId): ShapeEvent => ({ kind: "move_toggled", moveId })));

  it("leave out of what the monster knows whatever is not among them, and say how many that is", () => {
    // It knows "bite" to begin with, and is given two more.
    const state = shaped(knowing("gone", "roll"), {
      kind: "held_to",
      offered: ["roll", "bump", "bite"],
    });
    expect(state.moveIds).toEqual(["bite", "roll"]);
    expect(state.leftOut).toBe(1);
    expect(toInput(state).moveIds).toEqual(["bite", "roll"]);
  });

  it("are the very state where every move it knows is among them", () => {
    const state = knowing("roll");
    expect(shaped(state, { kind: "held_to", offered: ["roll", "bump", "bite"] })).toBe(state);
    const none = newMonster();
    expect(shaped(none, { kind: "held_to", offered: [] })).toBe(none);
  });

  it("add to what was left out when the monster was opened", () => {
    const opened = shaped(ready(), { kind: "opened", species: OWN, offered: ["bite", "roll"] });
    expect(opened.leftOut).toBe(1);
    const held = shaped(opened, { kind: "held_to", offered: ["roll"] });
    expect(held.moveIds).toEqual(["roll"]);
    expect(held.leftOut).toBe(2);
  });

  it("leave a monster that cannot be kept, where it knew nothing else", () => {
    const state = shaped(ready(), { kind: "held_to", offered: ["bump"] });
    expect(state.moveIds).toEqual([]);
    expect(whyNotKept(state)).toBe("bad_move_count");
  });

  it("leave the monster the one it was, and the move in the small form as it is", () => {
    const typing = after(
      shaped(ready(), { kind: "opened", species: OWN, offered: ["bite", "gone", "roll"] }),
      { kind: "move_named", name: "とっしん" },
    );
    const held = shaped(typing, { kind: "held_to", offered: ["bite"] });
    expect(held.keeping).toBe(typing.keeping);
    expect(held.move).toBe(typing.move);
  });
});

describe("once it is kept", () => {
  it("is the monster of that id from here on", () => {
    const state = ready();
    const kept = shaped(state, { kind: "kept", saved: state.keeping, id: "species-4" });
    expect(kept.keeping).toEqual({ id: "species-4" });
    expect(kept.name).toBe(state.name);
  });

  it("stays as it is when something else is in hand by the time the answer comes", () => {
    const sent = ready();
    const other = shaped(sent, { kind: "opened", species: OWN, offered: [] });
    expect(shaped(other, { kind: "kept", saved: sent.keeping, id: "species-4" })).toBe(other);
  });

  it("begins again as a new one", () => {
    const state = after(
      ready(),
      { kind: "move_named", name: "とっしん" },
      { kind: "started_anew" },
    );
    expect(state).toEqual(newMonster());
  });
});

describe("the small form a move is made in", () => {
  it("begins with no name, so that nothing is kept by a press alone", () => {
    expect(newMove().keeping.id).toBeNull();
    expect(whyMoveNotKept(newMove())).toBe("bad_name");
  });

  it("holds the name and the power to what a move may have", () => {
    const long = "わ".repeat(MOVE_LIMITS.maxNameLength + 3);
    const state = after(
      ready(),
      { kind: "move_named", name: long },
      { kind: "move_power_set", power: MOVE_LIMITS.maxPower + 1 },
    );
    expect(state.move.name).toBe("わ".repeat(MOVE_LIMITS.maxNameLength));
    expect(state.move.power).toBe(MOVE_LIMITS.maxPower);
    expect(whyMoveNotKept(state.move)).toBeNull();
  });

  it("is sent with its name without the spaces round it", () => {
    const state = after(
      ready(),
      { kind: "move_named", name: " とっしん  " },
      { kind: "move_power_set", power: 9 },
    );
    expect(toMove(state.move)).toEqual({ name: "とっしん", power: 9 });
  });

  it("cannot be kept with a power of nothing, as an emptied field says", () => {
    const state = after(
      ready(),
      { kind: "move_named", name: "とっしん" },
      { kind: "move_power_set", power: Number.NaN },
    );
    expect(state.move.power).toBe(0);
    expect(whyMoveNotKept(state.move)).toBe("bad_power");
  });

  it("is the very same state when the power is set to what it is", () => {
    const state = ready();
    expect(shaped(state, { kind: "move_power_set", power: state.move.power })).toBe(state);
  });

  it("opens one of the player's own moves, to be written over", () => {
    const state = shaped(ready(), { kind: "move_opened", move: MOVE });
    expect(state.move).toEqual({ keeping: { id: "move-7" }, name: "ひっかく", power: 12 });
    // The monster is as it was.
    expect(state.moveIds).toEqual(["bite"]);
  });

  it("has the monster know a move that was new, and is emptied for the next", () => {
    const typing = after(ready(), { kind: "move_named", name: "とっしん" });
    const state = shaped(typing, { kind: "move_kept", saved: typing.move.keeping, id: "move-8" });
    expect(state.moveIds).toEqual(["bite", "move-8"]);
    expect(state.move).toEqual(newMove());
  });

  it("does not have a monster that knows as many as it may, know another", () => {
    const full = after(
      ready(),
      ...["b", "c", "d"].map((moveId): ShapeEvent => ({ kind: "move_toggled", moveId })),
      { kind: "move_named", name: "とっしん" },
    );
    const state = shaped(full, { kind: "move_kept", saved: full.move.keeping, id: "move-8" });
    expect(state.moveIds).toEqual(full.moveIds);
    expect(state.move).toEqual(newMove());
  });

  it("leaves what the monster knows as it is when a move was written over", () => {
    const mending = after(ready(), { kind: "move_opened", move: MOVE });
    const state = shaped(mending, { kind: "move_kept", saved: mending.move.keeping, id: "move-7" });
    expect(state.moveIds).toEqual(["bite"]);
    expect(state.move).toEqual(newMove());
  });

  it("keeps what is in the form by the time the answer comes, where that is something else", () => {
    const sent = after(ready(), { kind: "move_named", name: "とっしん" });
    const other = shaped(sent, { kind: "move_opened", move: MOVE });
    const state = shaped(other, { kind: "move_kept", saved: sent.move.keeping, id: "move-8" });
    expect(state.move).toBe(other.move);
    // The move that was kept was a new one, and the monster knows it all the same.
    expect(state.moveIds).toEqual(["bite", "move-8"]);
  });

  it("is emptied when the move in it is left", () => {
    const state = after(ready(), { kind: "move_opened", move: MOVE }, { kind: "move_left" });
    expect(state.move).toEqual(newMove());
  });
});
