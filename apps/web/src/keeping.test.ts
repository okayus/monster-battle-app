import { describe, expect, it } from "vitest";

import { asSent, isAsSaved, keptUnder } from "./keeping.js";
import type { Keeping, SaveState } from "./keeping.js";

interface Editor {
  keeping: Keeping;
  drawn: string;
}

describe("keptUnder", () => {
  it("is the editor with what it has in hand under the id it was saved under", () => {
    const sent: Editor = { keeping: { id: null }, drawn: "いぬ" };
    // Something was drawn on it before the answer was there. It is the same drawing.
    const since: Editor = { ...sent, drawn: "いぬと ねこ" };
    expect(keptUnder(since, sent.keeping, "a")).toEqual({
      keeping: { id: "a" },
      drawn: "いぬと ねこ",
    });
  });

  it("goes on from the id it was under to the one it is under now", () => {
    const sent: Editor = { keeping: { id: "a" }, drawn: "いぬ" };
    const once = keptUnder(sent, sent.keeping, "b");
    expect(keptUnder(once, once.keeping, "c").keeping).toEqual({ id: "c" });
    // An answer that is late is about the one that was sent, and that one has moved on.
    expect(keptUnder(once, sent.keeping, "d")).toBe(once);
  });

  it("leaves an editor alone that has something else in hand, even if that is kept nowhere either", () => {
    const sent: Editor = { keeping: { id: null }, drawn: "いぬ" };
    const other: Editor = { keeping: { id: null }, drawn: "" };
    expect(keptUnder(other, sent.keeping, "a")).toBe(other);
  });
});

describe("isAsSaved", () => {
  const sent = { name: "のはら", tiles: ["path", "grass"], spawn: { x: 0, y: 0 } };
  const saved: SaveState<string> = { kind: "saved", sent: asSent(sent) };

  it("holds of what was sent, and of the same put together again", () => {
    expect(isAsSaved(saved, sent)).toBe(true);
    expect(isAsSaved(saved, { ...sent, tiles: [...sent.tiles], spawn: { ...sent.spawn } })).toBe(
      true,
    );
  });

  it("does not hold of what was changed since, until it is as it was sent again", () => {
    expect(isAsSaved(saved, { ...sent, name: "のはら2" })).toBe(false);
    expect(isAsSaved(saved, { ...sent, tiles: ["path", "water"] })).toBe(false);
    expect(isAsSaved(saved, { ...sent, spawn: { x: 1, y: 0 } })).toBe(false);
    expect(isAsSaved(saved, { ...sent, name: "のはら" })).toBe(true);
  });

  it("does not hold before there is an answer, or when the answer was that it could not be kept", () => {
    const others: SaveState<string>[] = [
      { kind: "idle" },
      { kind: "saving" },
      { kind: "failed", error: "broken" },
    ];
    for (const save of others) expect(isAsSaved(save, sent), save.kind).toBe(false);
  });
});
