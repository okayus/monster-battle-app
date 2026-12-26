import { describe, expect, it } from "vitest";

import { keep, readKept } from "./kept.js";

/** The two things a browser's storage is asked to do here. */
interface Store {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

/** A storage that keeps what it is given, as a browser's does. */
function keeping(): Store {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => {
      kept.set(key, value);
    },
  };
}

function refusing(): never {
  throw new Error("the browser says no");
}

/**
 * Runs `body` in a page whose storage is what `storage` hands over. The tests
 * run where there is no page, so `window` is put there, and taken away again.
 */
function inPage<T>(storage: () => Store, body: () => T): T {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      get localStorage() {
        return storage();
      },
    },
  });
  try {
    return body();
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
}

describe("what the browser keeps", () => {
  it("is read back under the key it was kept under, and under no other", () => {
    const storage = keeping();
    inPage(
      () => storage,
      () => {
        expect(readKept("a")).toBeNull();
        expect(keep("a", "first")).toEqual({ ok: true, value: null });
        expect(readKept("a")).toBe("first");
        expect(readKept("b")).toBeNull();
      },
    );
  });

  it("takes the place of what was kept under the same key before", () => {
    const storage = keeping();
    inPage(
      () => storage,
      () => {
        keep("a", "first");
        keep("a", "second");
        expect(readKept("a")).toBe("second");
      },
    );
  });

  it("is nothing, and is said not to be written, where the browser hands no storage over", () => {
    inPage(refusing, () => {
      expect(readKept("a")).toBeNull();
      expect(keep("a", "first")).toEqual({ ok: false, error: "refused" });
    });
  });

  it("is said not to be written where the storage takes nothing more, and what was there stays", () => {
    const storage = keeping();
    storage.setItem("a", "first");
    inPage(
      () => ({ ...storage, setItem: refusing }),
      () => {
        expect(keep("a", "second")).toEqual({ ok: false, error: "refused" });
        expect(readKept("a")).toBe("first");
      },
    );
  });

  it("is nothing where the storage cannot be read", () => {
    inPage(
      () => ({ ...keeping(), getItem: refusing }),
      () => {
        expect(readKept("a")).toBeNull();
      },
    );
  });
});
