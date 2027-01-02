import { describe, expect, it } from "vitest";

import { SAMPLE_STAGE_ID } from "@mba/core";

import { hrefs, parseRoute } from "./route.js";

describe("parseRoute", () => {
  it.each([
    ["no hash at all", ""],
    ["the root", "#/"],
    ["something it does not know", "#/nowhere"],
  ])("shows the map for %s", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows the editor", () => {
    expect(parseRoute("#/editor")).toEqual({ screen: "editor", skinId: null });
  });

  it("shows the editor with a saved skin", () => {
    const id = "170c2cb0-cf69-4cf2-ba79-38159de1ec3b";
    expect(parseRoute(`#/skins/${id}`)).toEqual({ screen: "editor", skinId: id });
  });

  it.each([
    ["a path that climbs out", "#/skins/../../admin"],
    ["an empty id", "#/skins/"],
    ["an id with a query", "#/skins/abc?x=1"],
    ["uppercase, which no id contains", "#/skins/ABC"],
    ["an id longer than any id", `#/skins/${"a".repeat(65)}`],
  ])("does not take %s for a skin id", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows the pen editor", () => {
    expect(parseRoute("#/pen")).toEqual({ screen: "pen", skinId: null });
  });

  it("shows the pen editor with a saved skin", () => {
    const id = "170c2cb0-cf69-4cf2-ba79-38159de1ec3b";
    expect(parseRoute(`#/pen/${id}`)).toEqual({ screen: "pen", skinId: id });
  });

  it.each([
    ["a path that climbs out", "#/pen/../../admin"],
    ["an empty id", "#/pen/"],
    ["an id with a query", "#/pen/abc?x=1"],
    ["something after the id", "#/pen/abc/def"],
    ["an id longer than any id", `#/pen/${"a".repeat(65)}`],
    ["a longer word that starts the same way", "#/pencil"],
  ])("does not take %s for the pen editor", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows what the player made", () => {
    expect(parseRoute(hrefs.made)).toEqual({ screen: "made" });
    expect(parseRoute(hrefs.people)).toEqual({ screen: "people" });
    expect(parseRoute("#/made/anything")).toEqual({ screen: "map" });
  });

  it("shows the dressing screen", () => {
    expect(parseRoute("#/look")).toEqual({ screen: "look" });
  });

  it("does not take a longer path that starts the same way for it", () => {
    expect(parseRoute("#/look/anything")).toEqual({ screen: "map" });
  });

  it("shows the player's monsters", () => {
    expect(parseRoute("#/monsters")).toEqual({ screen: "monsters" });
  });

  it.each([
    ["a longer path that starts the same way", "#/monsters/abc"],
    ["one monster's id, which has no screen of its own", "#/monsters/4da4a65e"],
    ["the singular", "#/monster"],
  ])("does not take %s for the monsters screen", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows the stage that comes with the game", () => {
    expect(parseRoute("#/stage")).toEqual({ screen: "stage", stageId: SAMPLE_STAGE_ID });
  });

  it("shows a stage that was made", () => {
    const id = "9d1c2a44-0f6e-4b7a-8a55-3f0c1f5f2b10";
    expect(parseRoute(`#/stages/${id}`)).toEqual({ screen: "stage", stageId: id });
  });

  it.each([
    ["a longer path that starts the same way", "#/stage/abc"],
    ["the plural with no id", "#/stages"],
    ["an empty id", "#/stages/"],
    // In letters an id is made of, so that the dots and the strokes are what is refused.
    ["a path that climbs out", "#/stages/../../cafe"],
    ["something after the id", "#/stages/abc/edit"],
    ["an id longer than any id", `#/stages/${"a".repeat(65)}`],
    // Its letters are not all ones an id is made of, so it has the one address.
    ["the id of the stage that comes with the game", `#/stages/${SAMPLE_STAGE_ID}`],
  ])("does not take %s for a stage", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows the stage editor", () => {
    expect(parseRoute("#/stage-editor")).toEqual({ screen: "stageEditor" });
  });

  it.each([
    ["a longer path that starts the same way", "#/stage-editor/abc"],
    ["a longer word that starts the same way", "#/stage-editors"],
  ])("does not take %s for the stage editor", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows the works there are, one of them, and the editor they are made in", () => {
    const id = "0c9f7c1e-6d1b-4a55-9a5e-1f2d3c4b5a69";
    expect(parseRoute("#/works")).toEqual({ screen: "works" });
    expect(parseRoute(`#/works/${id}`)).toEqual({ screen: "work", workId: id });
    expect(parseRoute("#/work-editor")).toEqual({ screen: "workEditor" });
  });

  it.each([
    ["an empty id", "#/works/"],
    ["a path that climbs out", "#/works/../../cafe"],
    ["something after the id", "#/works/abc/edit"],
    ["an id longer than any id", `#/works/${"a".repeat(65)}`],
    ["the singular", "#/work"],
    ["a longer path that starts the same way", "#/work-editor/abc"],
  ])("does not take %s for a work", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows a battle", () => {
    const id = "53ebc5e6-e3cb-48a9-9bc0-11a896fc57bc";
    expect(parseRoute(`#/battles/${id}`)).toEqual({ screen: "battle", battleId: id });
  });

  it.each([
    ["a path that climbs out", "#/battles/../../admin"],
    ["an empty id", "#/battles/"],
    ["something after the id", "#/battles/abc/turn"],
  ])("does not take %s for a battle id", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows a battle in a work, and knows which work to lead back to", () => {
    const [work, battle] = [
      "0c9f7c1e-6d1b-4a55-9a5e-1f2d3c4b5a69",
      "53ebc5e6-e3cb-48a9-9bc0-11a896fc57bc",
    ];
    expect(parseRoute(`#/works/${work}/battles/${battle}`)).toEqual({
      screen: "battle",
      battleId: battle,
      workId: work,
    });
    // A battle in the game that comes with the app says nothing of a work.
    expect(parseRoute(`#/battles/${battle}`)).not.toHaveProperty("workId");
  });

  it.each([
    ["no battle id", "#/works/abc/battles/"],
    ["no work id", "#/works//battles/abc"],
    ["a work id that climbs out", "#/works/../battles/abc"],
    ["a battle id that climbs out", "#/works/abc/battles/../../cafe"],
    ["something after the battle id", "#/works/abc/battles/def/turn"],
    ["another word between the two", "#/works/abc/fights/def"],
    ["a battle id longer than any id", `#/works/abc/battles/${"a".repeat(65)}`],
  ])("does not take %s for a battle in a work", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows the map editor", () => {
    expect(parseRoute("#/map-editor")).toEqual({ screen: "mapEditor" });
  });

  it.each([
    ["a longer path that starts the same way", "#/map-editor/abc"],
    ["a longer word that starts the same way", "#/map-editors"],
    ["a shorter word", "#/map"],
  ])("does not take %s for the map editor", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("shows the monster editor", () => {
    expect(parseRoute("#/monster-editor")).toEqual({ screen: "monsterEditor" });
    // The monsters the player owns are at an address that begins the same.
    expect(parseRoute("#/monsters")).toEqual({ screen: "monsters" });
  });

  it.each([
    ["a longer path that starts the same way", "#/monster-editor/abc"],
    ["a longer word that starts the same way", "#/monster-editors"],
    ["a shorter word", "#/monster"],
  ])("does not take %s for the monster editor", (_label, hash) => {
    expect(parseRoute(hash)).toEqual({ screen: "map" });
  });

  it("round-trips every link the app can produce", () => {
    expect(parseRoute(hrefs.map)).toEqual({ screen: "map" });
    expect(parseRoute(hrefs.monsters)).toEqual({ screen: "monsters" });
    expect(parseRoute(hrefs.stage)).toEqual({ screen: "stage", stageId: SAMPLE_STAGE_ID });
    expect(hrefs.stageOf(SAMPLE_STAGE_ID)).toBe(hrefs.stage);
    expect(parseRoute(hrefs.stageOf("abc-123"))).toEqual({ screen: "stage", stageId: "abc-123" });
    expect(parseRoute(hrefs.stageEditor)).toEqual({ screen: "stageEditor" });
    expect(parseRoute(hrefs.works)).toEqual({ screen: "works" });
    expect(parseRoute(hrefs.work("abc-123"))).toEqual({ screen: "work", workId: "abc-123" });
    expect(parseRoute(hrefs.workEditor)).toEqual({ screen: "workEditor" });
    expect(parseRoute(hrefs.look)).toEqual({ screen: "look" });
    expect(parseRoute(hrefs.editor)).toEqual({ screen: "editor", skinId: null });
    expect(parseRoute(hrefs.skin("abc-123"))).toEqual({ screen: "editor", skinId: "abc-123" });
    expect(parseRoute(hrefs.pen)).toEqual({ screen: "pen", skinId: null });
    expect(parseRoute(hrefs.drawn("abc-123"))).toEqual({ screen: "pen", skinId: "abc-123" });
    expect(parseRoute(hrefs.battle("abc-123"))).toEqual({ screen: "battle", battleId: "abc-123" });
    expect(parseRoute(hrefs.workBattle("abc-123", "def-456"))).toEqual({
      screen: "battle",
      battleId: "def-456",
      workId: "abc-123",
    });
    expect(parseRoute(hrefs.mapEditor)).toEqual({ screen: "mapEditor" });
    expect(parseRoute(hrefs.monsterEditor)).toEqual({ screen: "monsterEditor" });
  });
});
