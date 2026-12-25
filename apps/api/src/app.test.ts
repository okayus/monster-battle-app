import { eq, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { skins } from "@mba/db";
import {
  CELLS_PER_FRAME,
  PART_SLOTS,
  RIGS,
  SKIN_SPEC,
  brushOutline,
  parseSkin,
  toRenderable,
} from "@mba/sprite";
import type { RenderableSkin, Skin } from "@mba/sprite";

import { LOCAL_USER_ID } from "./auth.js";
import { setup } from "./testing.js";
import type { TestApp as App } from "./testing.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A structurally valid payload, as it would arrive from the editor. */
function validInput(): Record<string, unknown> {
  return {
    formatVersion: 1,
    name: "fixture",
    palette: [
      { id: "skin", hex: "#e8b98a" },
      { id: "hair", hex: "#5a3921" },
    ],
    parts: PART_SLOTS.map((slot) => ({
      slot,
      frames: [
        {
          durationMs: 120,
          cells:
            slot === "body"
              ? [
                  [0, 100],
                  [1, 56],
                  [2, 100],
                ]
              : [[0, CELLS_PER_FRAME]],
        },
      ],
    })),
  };
}

/** Applies one mutation to an otherwise valid payload. */
function inputWith(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...validInput(), ...patch };
}

/** A line of two points in the first colour, and a triangle filled with the second. */
const MOUTH = { kind: "line", colour: 1, width: 16, points: [400, 600, 600, 600] };
const BELLY = { kind: "fill", colour: 2, points: [200, 400, 800, 400, 500, 900] };
/** Two dots side by side in the first colour, on the grid a rig's canvas has for them. */
const SPOTS = { kind: "dots", colour: 1, cells: [3, 4, 4, 4] };
/** A brush of three points in the first colour, pressed hardest in the middle. */
const SWEEP = {
  kind: "brush",
  colour: 1,
  points: [100, 100, 200, 150, 300, 100],
  widths: [8, 32, 8],
};

/** A valid skin drawn in lines, as it would arrive from the pen editor. */
function validLines(body: unknown[] = [BELLY, MOUTH]): Record<string, unknown> {
  return {
    formatVersion: 2,
    name: "drawn",
    rig: "humanoid",
    palette: [
      { id: "line", hex: "#26323b" },
      { id: "skin", hex: "#f2c9a5" },
    ],
    parts: RIGS.humanoid.parts.map(({ slot }) => ({ slot, strokes: slot === "body" ? body : [] })),
  };
}

/** What parseSkin makes of a payload — the value the API is expected to store. */
function parsed(input: unknown): Skin {
  const result = parseSkin(input);
  if (!result.ok) throw new Error(`fixture is invalid: ${JSON.stringify(result.error)}`);
  return result.value;
}

function post(app: App, body: unknown, headers: Record<string, string> = {}) {
  return app.request("/api/skins", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

type Db = ReturnType<typeof setup>["db"];

/**
 * The skins players have saved. The table is not empty to begin with — the
 * skins that ship with the game are in it, with no owner — so "nothing was
 * stored" has to mean "nothing with an owner".
 */
function savedByPlayers(db: Db) {
  return db.select().from(skins).where(isNotNull(skins.ownerId)).all();
}

function skinById(db: Db, id: string) {
  return db.select().from(skins).where(eq(skins.id, id)).get();
}

/** Saves a payload that is expected to be accepted, and returns its new id. */
async function save(app: App, body: unknown): Promise<string> {
  const res = await post(app, body);
  if (res.status !== 201) throw new Error(`expected 201, got ${res.status}`);
  const { id } = (await res.json()) as { id: string };
  return id;
}

// ---------------------------------------------------------------------------

describe("GET /api/health", () => {
  it("answers, and reports the migrations this boot applied", async () => {
    const { app, applied } = setup();
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", migrationsApplied: applied });
    expect(applied).toBeGreaterThan(0);
  });
});

describe("POST /api/skins", () => {
  it("stores a valid skin and says where to find it", async () => {
    const { app, db } = setup();
    const res = await post(app, validInput());

    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect(res.headers.get("Location")).toBe(`/api/skins/${id}`);

    const rows = savedByPlayers(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(id);
    expect(rows[0]?.name).toBe("fixture");
    expect(rows[0]?.formatVersion).toBe(1);
  });

  it("stores what parseSkin rebuilt and what toRenderable derived, not the request body", async () => {
    const { app, db } = setup();
    const hostile = inputWith({
      evil: "<script>alert(1)</script>",
      palette: [
        { id: "skin", hex: "#e8b98a", onload: "alert(1)" },
        { id: "hair", hex: "#5a3921" },
      ],
    });
    const id = await save(app, hostile);

    const row = skinById(db, id);
    const skin = parsed(hostile);
    expect(row?.source).toBe(JSON.stringify(skin));
    expect(row?.renderable).toBe(JSON.stringify(toRenderable(skin)));

    const stored = `${row?.source}${row?.renderable}`;
    expect(stored).not.toContain("evil");
    expect(stored).not.toContain("onload");
    expect(stored).not.toContain("script");
  });

  it("stores a skin drawn in lines the same way, under its own format version", async () => {
    const { app, db } = setup();
    const hostile = { ...validLines([{ ...MOUTH, d: "M0 0", onload: "alert(1)" }]), evil: "<svg>" };
    const id = await save(app, hostile);

    const row = skinById(db, id);
    const skin = parsed(validLines([MOUTH]));
    expect(row?.formatVersion).toBe(2);
    expect(row?.name).toBe("drawn");
    expect(row?.source).toBe(JSON.stringify(skin));
    expect(row?.renderable).toBe(JSON.stringify(toRenderable(skin)));

    const stored = `${row?.source}${row?.renderable}`;
    expect(stored).not.toContain("svg");
    expect(stored).not.toContain("onload");
    expect(stored).not.toContain("M0 0");
  });

  it("decides the owner on the server, whatever the body claims", async () => {
    const { app, db } = setup();
    const id = await save(app, inputWith({ ownerId: "someone-else", owner_id: "someone-else" }));
    expect(skinById(db, id)?.ownerId).toBe(LOCAL_USER_ID);
  });

  it("gives every skin its own id", async () => {
    const { app } = setup();
    const first = await save(app, validInput());
    const second = await save(app, validInput());
    expect(second).not.toBe(first);
  });

  it("takes each id from the app, not from the request", async () => {
    const ids = ["the-first-skin", "the-second-skin"];
    const { app, db } = setup({ newId: () => ids.shift() ?? "none-left" });

    expect(await save(app, inputWith({ id: "chosen-by-the-client" }))).toBe("the-first-skin");
    expect(await save(app, validInput())).toBe("the-second-skin");
    expect(skinById(db, "the-first-skin")?.ownerId).toBe(LOCAL_USER_ID);
    expect(skinById(db, "chosen-by-the-client")).toBeUndefined();
  });

  describe("rejects with 400, and stores nothing", () => {
    const palette = (...entries: Record<string, unknown>[]) => ({ palette: entries });

    /** The fixture, with these cells as the one frame of its body. */
    const bodyCells = (cells: [number, number][]) => ({
      parts: PART_SLOTS.map((slot) => ({
        slot,
        frames: [{ durationMs: 120, cells: slot === "body" ? cells : [[0, CELLS_PER_FRAME]] }],
      })),
    });

    it.each([
      [
        "a colour that could escape the fill attribute",
        palette({ id: "skin", hex: "url(#evil)" }),
        { kind: "bad_hex", hex: "url(#evil)" },
      ],
      [
        "a palette id that could escape the CSS variable name",
        palette({ id: "x;color:red", hex: "#123456" }),
        { kind: "bad_palette_id", id: "x;color:red" },
      ],
      [
        "the same palette id twice",
        palette({ id: "skin", hex: "#123456" }, { id: "skin", hex: "#654321" }),
        { kind: "duplicate_palette_id", id: "skin" },
      ],
      [
        "cells that do not add up to one canvas",
        bodyCells([[0, 100]]),
        { kind: "bad_cell_count", slot: "body", frame: 0, got: 100 },
      ],
      [
        "a cell painted in a colour the palette does not have",
        bodyCells([[9, CELLS_PER_FRAME]]),
        { kind: "bad_palette_index", slot: "body", frame: 0, index: 9 },
      ],
      [
        "a skin with a slot missing",
        { parts: (validInput().parts as unknown[]).slice(0, 4) },
        { kind: "missing_slot", slot: "hair" },
      ],
      [
        "an unknown format version",
        { formatVersion: 3 },
        { kind: "malformed", at: "$.formatVersion" },
      ],
    ])("%s", async (_label, patch, error) => {
      const { app, db } = setup();
      const res = await post(app, inputWith(patch));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
      expect(savedByPlayers(db)).toEqual([]);
    });

    it.each([
      [
        "a drawing to a rig there is not",
        { ...validLines(), rig: "dragon" },
        { kind: "malformed", at: "$.rig" },
      ],
      [
        "a stroke in a colour the palette does not have",
        validLines([{ ...MOUTH, colour: 3 }]),
        { kind: "bad_stroke_colour", slot: "body", stroke: 0, index: 3 },
      ],
      [
        "a fill that encloses nothing",
        validLines([MOUTH, { ...BELLY, points: [0, 0, 10, 10] }]),
        { kind: "bad_point_count", slot: "body", stroke: 1, got: 4 },
      ],
      [
        "a stroke that is a path instead of points",
        validLines([{ ...MOUTH, points: "M0 0L10 10" }]),
        { kind: "malformed", at: "$.parts[2].strokes[0].points" },
      ],
      [
        "a dot that is not on the grid",
        validLines([MOUTH, { ...SPOTS, cells: [3, 32] }]),
        { kind: "malformed", at: "$.parts[2].strokes[1].cells[1]" },
      ],
      [
        "a dot with no row",
        validLines([{ ...SPOTS, cells: [3, 4, 5] }]),
        { kind: "bad_point_count", slot: "body", stroke: 0, got: 3 },
      ],
      [
        "a dot that is on its part twice, in two colours",
        validLines([SPOTS, MOUTH, { ...SPOTS, colour: 2, cells: [9, 9, 4, 4] }]),
        { kind: "malformed", at: "$.parts[2].strokes[2].cells[2]" },
      ],
      [
        "a brush with a width missing",
        validLines([MOUTH, { ...SWEEP, widths: [8, 32] }]),
        { kind: "malformed", at: "$.parts[2].strokes[1].widths" },
      ],
      [
        "a brush that brings its outline instead of the line it was drawn as",
        validLines([{ kind: "brush", colour: 1, outline: [100, 96, 300, 96, 200, 166] }]),
        { kind: "malformed", at: "$.parts[2].strokes[0].points" },
      ],
      [
        "a drawing with a part missing",
        { ...validLines(), parts: (validLines().parts as unknown[]).slice(0, 5) },
        { kind: "missing_slot", slot: "head" },
      ],
    ])("%s", async (_label, body, error) => {
      const { app, db } = setup();
      const res = await post(app, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
      expect(savedByPlayers(db)).toEqual([]);
    });

    it("a body that is not JSON", async () => {
      const { app, db } = setup();
      const res = await post(app, "{ not json");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "bad_json" } });
      expect(savedByPlayers(db)).toEqual([]);
    });

    it("a body that fits the limit as it was sent, but not as it would be stored", async () => {
      // The other of the two size limits (docs/04-api-design.md). 1e20 is four
      // bytes on the wire and twenty-one once it has been read and written
      // out again, so this body passes the limit on what is *read* and then
      // meets the one on what is *stored* — which is `parseSkin`'s, and a 400.
      const padded = JSON.stringify(inputWith({ pad: [] })).replace(
        '"pad":[]',
        `"pad":[${new Array<string>(4000).fill("1e20").join(",")}]`,
      );
      expect(padded.length).toBeLessThan(SKIN_SPEC.maxBytes);

      const { app, db } = setup();
      const res = await post(app, padded);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: { kind: "too_large", max: SKIN_SPEC.maxBytes },
      });
      expect(savedByPlayers(db)).toEqual([]);
    });

    it("a JSON body that is not a skin", async () => {
      const { app } = setup();
      const res = await post(app, "null");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { kind: "malformed", at: "$" } });
    });
  });

  describe("answers 413 for a body over the limit, without parsing it", () => {
    const oversized = JSON.stringify({ junk: "x".repeat(SKIN_SPEC.maxBytes) });
    const tooLarge = { error: { kind: "body_too_large", max: SKIN_SPEC.maxBytes } };

    it("when the size is declared up front", async () => {
      const { app, db } = setup();
      const res = await post(app, oversized, { "Content-Length": String(oversized.length) });
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual(tooLarge);
      expect(savedByPlayers(db)).toEqual([]);
    });

    it("when the body is streamed with no declared size", async () => {
      const { app } = setup();
      const res = await post(app, oversized);
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual(tooLarge);
    });
  });
});

describe("GET /api/skins/:id", () => {
  it("returns the render-ready form of what was saved", async () => {
    const { app } = setup();
    const id = await save(app, validInput());

    const res = await app.request(`/api/skins/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(await res.json()).toEqual(toRenderable(parsed(validInput())));
  });

  it("serves the parts in draw order, however the editor sent them", async () => {
    const { app } = setup();
    const reversed = inputWith({ parts: [...(validInput().parts as unknown[])].reverse() });
    const id = await save(app, reversed);

    const res = await app.request(`/api/skins/${id}`);
    const body = (await res.json()) as RenderableSkin;
    expect(body.parts.map((part) => part.slot)).toEqual([...PART_SLOTS]);
  });

  it("returns a skin drawn in lines as its strokes: points, and no path", async () => {
    const { app } = setup();
    const id = await save(app, validLines());

    const res = await app.request(`/api/skins/${id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as RenderableSkin;
    expect(body).toEqual(toRenderable(parsed(validLines())));
    expect(body.parts.map((part) => part.slot)).toEqual(RIGS.humanoid.parts.map((p) => p.slot));
    expect(body.parts[2]).toEqual({ slot: "body", strokes: [BELLY, MOUTH] });
  });

  it("returns dots as the rectangles they are drawn as, merged once when they were saved", async () => {
    const { app, db } = setup();
    const id = await save(app, validLines([BELLY, SPOTS]));

    const body = (await (await app.request(`/api/skins/${id}`)).json()) as RenderableSkin;
    // A dot is 32 units wide on a canvas of 1024: two of them are one rectangle.
    const merged = { kind: "dots", colour: 1, rects: [[96, 128, 64, 32]] };
    expect(body.parts[2]).toEqual({ slot: "body", strokes: [BELLY, merged] });
    const skin = parsed(validLines([BELLY, SPOTS]));
    expect(skinById(db, id)?.renderable).toBe(JSON.stringify(toRenderable(skin)));
  });

  it("returns a brush as the outline it is drawn as, worked out once when it was saved", async () => {
    const { app, db } = setup();
    const id = await save(app, validLines([BELLY, SWEEP]));

    const body = (await (await app.request(`/api/skins/${id}`)).json()) as RenderableSkin;
    const outline = brushOutline(SWEEP.points, SWEEP.widths);
    expect(outline.length).toBeGreaterThan(6);
    expect(body.parts[2]).toEqual({
      slot: "body",
      strokes: [BELLY, { kind: "brush", colour: 1, outline }],
    });
    // The ring is what is kept to be drawn, and the line is what is kept to be edited.
    const row = skinById(db, id);
    const skin = parsed(validLines([BELLY, SWEEP]));
    expect(row?.renderable).toBe(JSON.stringify(toRenderable(skin)));
    expect(row?.renderable).not.toContain("widths");
    expect(row?.source).toBe(JSON.stringify(skin));
    expect(row?.source).not.toContain("outline");
  });

  it("answers 404 for an id that was never saved", async () => {
    const { app } = setup();
    const res = await app.request("/api/skins/no-such-skin");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });
  });
});

describe("GET /api/skins/:id/source", () => {
  it("returns the editable form: the skin as parseSkin rebuilt it", async () => {
    const { app } = setup();
    const id = await save(app, validInput());

    const res = await app.request(`/api/skins/${id}/source`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(await res.json()).toEqual(parsed(validInput()));
  });

  it("can be saved again as it is: what comes out is something parseSkin accepts", async () => {
    const { app } = setup();
    const first = await save(app, validInput());
    const source: unknown = await (await app.request(`/api/skins/${first}/source`)).json();

    const second = await save(app, source);
    expect(second).not.toBe(first);
    const again = await (await app.request(`/api/skins/${second}`)).json();
    expect(again).toEqual(toRenderable(parsed(validInput())));
  });

  it("returns a skin drawn in lines in a form that can be saved again as it is", async () => {
    const { app } = setup();
    const first = await save(app, validLines());
    const source: unknown = await (await app.request(`/api/skins/${first}/source`)).json();
    expect(source).toEqual(validLines());

    const second = await save(app, source);
    const again = await (await app.request(`/api/skins/${second}`)).json();
    expect(again).toEqual(toRenderable(parsed(validLines())));
  });

  it("returns dots as the dots that were painted, not as what they are drawn as", async () => {
    const { app } = setup();
    const id = await save(app, validLines([BELLY, SPOTS]));
    const source: unknown = await (await app.request(`/api/skins/${id}/source`)).json();
    expect(source).toEqual(validLines([BELLY, SPOTS]));
  });

  it("returns a brush as the points and widths that were drawn, not as its outline", async () => {
    const { app } = setup();
    const id = await save(app, validLines([BELLY, SWEEP]));
    const source: unknown = await (await app.request(`/api/skins/${id}/source`)).json();
    expect(source).toEqual(validLines([BELLY, SWEEP]));
  });

  it("never carries what the validator dropped", async () => {
    const { app } = setup();
    const id = await save(app, inputWith({ evil: "<script>alert(1)</script>" }));
    const text = await (await app.request(`/api/skins/${id}/source`)).text();
    expect(text).not.toContain("evil");
    expect(text).not.toContain("script");
  });

  it("serves the skins that ship with the game as well", async () => {
    const { app } = setup();
    const res = await app.request("/api/skins/species-moss/source");
    expect(res.status).toBe(200);
    expect(parseSkin(await res.json()).ok).toBe(true);
  });

  it("answers 404 for an id that was never saved", async () => {
    const { app } = setup();
    const res = await app.request("/api/skins/no-such-skin/source");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });
  });
});
