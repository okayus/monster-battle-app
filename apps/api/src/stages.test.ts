import { describe, expect, it } from "vitest";

import { SAMPLE_STAGE_ID } from "@mba/core";

import { SAMPLE_STAGE } from "./sample-stage.js";
import { setup } from "./testing.js";

describe("GET /api/stages", () => {
  it("lists the stage that comes with the game, by its id and its name alone", async () => {
    const { app } = setup();
    const res = await app.request("/api/stages");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: SAMPLE_STAGE_ID, name: "みほんのステージ" }]);
  });
});

describe("GET /api/stages/:id", () => {
  it("answers the id that is kept for it with the stage that comes with the game", async () => {
    const { app } = setup();
    const res = await app.request(`/api/stages/${SAMPLE_STAGE_ID}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SAMPLE_STAGE);
  });

  it("answers 404 for a stage that does not exist", async () => {
    const { app } = setup();
    const res = await app.request("/api/stages/no-such-stage");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { kind: "not_found" } });
  });
});
