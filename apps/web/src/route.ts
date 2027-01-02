/**
 * Which screen the URL asks for.
 *
 * The address bar is the only place the current screen is stored. There is no
 * router library and no "current screen" in React state: the hash is parsed
 * into a `Route` here, and `App` renders whatever that says. Links are plain
 * `<a href>`, so back, forward and reload work without any code.
 *
 *   #/              the map (and anything unrecognised)
 *   #/battles/<id>  a battle
 *   #/monsters      the monsters the player owns
 *   #/works         the works there are to play
 *   #/works/<id>    a work being played
 *   #/works/<id>/battles/<id>   a battle in a work of maps
 *   #/work-editor   the work editor
 *   #/map-editor    the map editor
 *   #/monster-editor   the monster editor
 *   #/made          what the player made, to mend it and to put it away
 *   #/stage         the stage that comes with the game, to run and jump through
 *   #/stages/<id>   a stage that was made
 *   #/stage-editor  the stage editor
 *   #/look          choosing what to wear
 *   #/editor        the skin editor
 *   #/skins/<id>    the skin editor, showing a saved skin
 *   #/pen           the pen editor
 *   #/pen/<id>      the pen editor, showing a saved skin
 *   #/people        who plays, to be somebody else or to add somebody
 */

import { SAMPLE_STAGE_ID } from "@mba/core";

export type Route =
  | { screen: "map" }
  /** `workId` is there for a battle in a work: it says where the way back leads, and nothing else. */
  | { screen: "battle"; battleId: string; workId?: string }
  | { screen: "monsters" }
  | { screen: "works" }
  | { screen: "work"; workId: string }
  | { screen: "workEditor" }
  | { screen: "mapEditor" }
  | { screen: "monsterEditor" }
  | { screen: "made" }
  | { screen: "stage"; stageId: string }
  | { screen: "stageEditor" }
  | { screen: "look" }
  | { screen: "editor"; skinId: string | null }
  | { screen: "pen"; skinId: string | null }
  | { screen: "people" };

/**
 * Only admits the characters an id is made of, so whatever else someone types
 * into the address bar never reaches a request.
 */
const SKIN_HASH = /^#\/skins\/([0-9a-f-]{1,64})$/;
const PEN_HASH = /^#\/pen\/([0-9a-f-]{1,64})$/;
const BATTLE_HASH = /^#\/battles\/([0-9a-f-]{1,64})$/;
const STAGE_HASH = /^#\/stages\/([0-9a-f-]{1,64})$/;
const WORK_HASH = /^#\/works\/([0-9a-f-]{1,64})$/;
const WORK_BATTLE_HASH = /^#\/works\/([0-9a-f-]{1,64})\/battles\/([0-9a-f-]{1,64})$/;

export function parseRoute(hash: string): Route {
  if (hash === "#/editor") return { screen: "editor", skinId: null };
  if (hash === "#/pen") return { screen: "pen", skinId: null };
  if (hash === "#/look") return { screen: "look" };
  if (hash === "#/monsters") return { screen: "monsters" };
  if (hash === "#/works") return { screen: "works" };
  if (hash === "#/work-editor") return { screen: "workEditor" };
  if (hash === "#/map-editor") return { screen: "mapEditor" };
  if (hash === "#/monster-editor") return { screen: "monsterEditor" };
  if (hash === "#/made") return { screen: "made" };
  if (hash === "#/people") return { screen: "people" };
  // The stage that comes with the game has an address of its own, and an id
  // that none of the others can have.
  if (hash === "#/stage") return { screen: "stage", stageId: SAMPLE_STAGE_ID };
  if (hash === "#/stage-editor") return { screen: "stageEditor" };
  const skinId = SKIN_HASH.exec(hash)?.[1];
  if (skinId !== undefined) return { screen: "editor", skinId };
  const drawnId = PEN_HASH.exec(hash)?.[1];
  if (drawnId !== undefined) return { screen: "pen", skinId: drawnId };
  const battleId = BATTLE_HASH.exec(hash)?.[1];
  if (battleId !== undefined) return { screen: "battle", battleId };
  const stageId = STAGE_HASH.exec(hash)?.[1];
  if (stageId !== undefined) return { screen: "stage", stageId };
  const workId = WORK_HASH.exec(hash)?.[1];
  if (workId !== undefined) return { screen: "work", workId };
  const inWork = WORK_BATTLE_HASH.exec(hash);
  if (inWork?.[1] !== undefined && inWork[2] !== undefined) {
    return { screen: "battle", battleId: inWork[2], workId: inWork[1] };
  }
  return { screen: "map" };
}

/** The other direction: the hash for each place a link can go. */
export const hrefs = {
  map: "#/",
  monsters: "#/monsters",
  works: "#/works",
  work: (id: string) => `#/works/${id}`,
  workEditor: "#/work-editor",
  mapEditor: "#/map-editor",
  monsterEditor: "#/monster-editor",
  made: "#/made",
  stage: "#/stage",
  stageOf: (id: string) => (id === SAMPLE_STAGE_ID ? "#/stage" : `#/stages/${id}`),
  stageEditor: "#/stage-editor",
  look: "#/look",
  editor: "#/editor",
  skin: (id: string) => `#/skins/${id}`,
  pen: "#/pen",
  drawn: (id: string) => `#/pen/${id}`,
  battle: (id: string) => `#/battles/${id}`,
  workBattle: (workId: string, id: string) => `#/works/${workId}/battles/${id}`,
  people: "#/people",
} as const;
