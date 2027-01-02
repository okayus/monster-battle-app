/**
 * Putting a work together: everything the work editor knows, and every way it
 * changes, as pure functions.
 *
 * A work is ids and names, so this is a small file. What is chosen is chosen
 * from lists the server handed out, and the editor holds to how many stages
 * or maps there may be and how long a name may be. All that can be missing is
 * a name and a first stage, or a first map. None of this is a defence: a work
 * that is sent is checked again by the server, and that check is the one that
 * counts.
 *
 * A work is of stages or of maps, and the editor has a list of each. Only
 * the one of its kind is sent. The other is kept here while the work is in
 * hand, so that somebody who changes their mind, and back, has lost nothing.
 * The monster whoever plays a work of maps is given is kept in the same way.
 */

import { CAST_ROLES, TALK_SPEAKERS, WORK_KINDS, WORK_LIMITS, checkWork } from "@mba/core";
import type {
  CastRole,
  KeptWork,
  MapSummary,
  StageSummary,
  TalkSpeaker,
  WorkCast,
  WorkDesign,
  WorkError,
  WorkKind,
} from "@mba/core";

import { idIn, isRecord, listIn, oneOf, recordIn } from "../draft.js";
import type { Drafted } from "../draft.js";
import { keptUnder } from "../keeping.js";
import type { Keeping } from "../keeping.js";

export interface Arranging {
  /** The work that is being changed, or none for one that has not been kept. */
  keeping: Keeping;
  name: string;
  skins: WorkCast["skins"];
  /** As they are typed. With nothing typed, the two who talk are called what they are called anywhere. */
  names: Readonly<Record<TalkSpeaker, string>>;
  /** Which of the two the work is: the list that is sent when it is kept. */
  kind: WorkKind;
  /** In the order they are played. */
  stages: readonly StageSummary[];
  /** In the order they lie, from the one a player begins on. */
  maps: readonly MapSummary[];
  /**
   * The monster whoever plays a work of maps is given, by its id, or null for
   * the one everybody begins the game with. It stays as it was chosen where
   * it is on no list any more, as a picture of the cast does.
   */
  partnerId: string | null;
}

/** A work to begin from: with a name, as a new stage has one, and nothing chosen. */
export function newWork(): Arranging {
  return {
    keeping: { id: null },
    name: "あたらしいさくひん",
    skins: {},
    names: { me: "", friend: "" },
    kind: "stages",
    stages: [],
    maps: [],
    partnerId: null,
  };
}

export type ArrangeEvent =
  | { kind: "named"; name: string }
  /** A picture was chosen for one of the cast, or null for the one they have where nobody chooses. */
  | { kind: "cast_picked"; role: CastRole; skinId: string | null }
  | { kind: "cast_named"; who: TalkSpeaker; name: string }
  | { kind: "stage_added"; stage: StageSummary }
  /** A stage changed places with the one before it or after it. */
  | { kind: "stage_moved"; at: number; by: -1 | 1 }
  | { kind: "stage_removed"; at: number }
  /** The work is to be of stages, or of maps. */
  | { kind: "kind_picked"; of: WorkKind }
  | { kind: "map_added"; map: MapSummary }
  /** A map changed places with the one before it or after it. */
  | { kind: "map_moved"; at: number; by: -1 | 1 }
  | { kind: "map_removed"; at: number }
  /** A monster was chosen for whoever plays, or null for the one everybody begins with. */
  | { kind: "partner_picked"; speciesId: string | null }
  /** A drawing, a stage or a map was mended: the new one is under another id, and may have another name. */
  | { kind: "mended"; what: "skins" | "stages" | "maps"; from: string; to: string; name: string }
  /** What was in hand as this has been kept, under this id: from here on it is that work that is changed. */
  | { kind: "kept"; saved: Keeping; id: string }
  /** A work that was kept was opened, in place of the one in hand. */
  | { kind: "opened"; work: KeptWork }
  | { kind: "started_anew" };

/** Whether there is room for another stage. */
export function canAddStage({ stages }: Pick<Arranging, "stages">): boolean {
  return stages.length < WORK_LIMITS.maxStages;
}

/** Whether there is room for another map. */
export function canAddMap({ maps }: Pick<Arranging, "maps">): boolean {
  return maps.length < WORK_LIMITS.maxMaps;
}

/** A list with two neighbours having changed places, or the list it was given where there are no two. */
function swapped<T>(list: readonly T[], at: number, by: -1 | 1): readonly T[] {
  const [one, other] = [list[at], list[at + by]];
  if (one === undefined || other === undefined) return list;
  const next = list.slice();
  next[at] = other;
  next[at + by] = one;
  return next;
}

/** A list without what was at a place in it, or the list it was given where nothing was. */
function without<T>(list: readonly T[], at: number): readonly T[] {
  return list[at] === undefined ? list : list.filter((_, i) => i !== at);
}

/**
 * The work in hand with the new one wherever it had the one that was mended,
 * as the server has seen to in the works that are kept. Kept as it was, this
 * one would put the old one back.
 */
function mended(
  state: Arranging,
  { what, from, to, name }: Extract<ArrangeEvent, { kind: "mended" }>,
): Arranging {
  if (what === "stages") {
    if (!state.stages.some((stage) => stage.id === from)) return state;
    const stages = state.stages.map((stage) => (stage.id === from ? { id: to, name } : stage));
    return { ...state, stages };
  }
  if (what === "maps") {
    if (!state.maps.some((map) => map.id === from)) return state;
    const maps = state.maps.map((map) => (map.id === from ? { id: to, name } : map));
    return { ...state, maps };
  }
  const roles = CAST_ROLES.filter((role) => state.skins[role] === from);
  if (roles.length === 0) return state;
  const skins = { ...state.skins };
  for (const role of roles) skins[role] = to;
  return { ...state, skins };
}

/** The next state. When nothing changes it is the state it was given, the very object. */
export function arranged(state: Arranging, event: ArrangeEvent): Arranging {
  switch (event.kind) {
    case "named":
      return { ...state, name: event.name.slice(0, WORK_LIMITS.maxNameLength) };
    case "cast_picked": {
      const { role, skinId } = event;
      if ((state.skins[role] ?? null) === skinId) return state;
      return { ...state, skins: { ...state.skins, [role]: skinId ?? undefined } };
    }
    case "cast_named": {
      const name = event.name.slice(0, WORK_LIMITS.maxCastNameLength);
      return { ...state, names: { ...state.names, [event.who]: name } };
    }
    case "stage_added": {
      if (!canAddStage(state)) return state;
      // The two that are kept of it, and nothing else a list may come to say of a stage.
      const { id, name } = event.stage;
      return { ...state, stages: [...state.stages, { id, name }] };
    }
    case "stage_moved": {
      const stages = swapped(state.stages, event.at, event.by);
      return stages === state.stages ? state : { ...state, stages };
    }
    case "stage_removed": {
      const stages = without(state.stages, event.at);
      return stages === state.stages ? state : { ...state, stages };
    }
    case "kind_picked":
      return state.kind === event.of ? state : { ...state, kind: event.of };
    case "map_added": {
      if (!canAddMap(state)) return state;
      const { id, name } = event.map;
      return { ...state, maps: [...state.maps, { id, name }] };
    }
    case "map_moved": {
      const maps = swapped(state.maps, event.at, event.by);
      return maps === state.maps ? state : { ...state, maps };
    }
    case "map_removed": {
      const maps = without(state.maps, event.at);
      return maps === state.maps ? state : { ...state, maps };
    }
    case "partner_picked":
      return state.partnerId === event.speciesId ? state : { ...state, partnerId: event.speciesId };
    case "mended":
      return mended(state, event);
    case "kept":
      return keptUnder(state, event.saved, event.id);
    case "opened": {
      const { id, name, cast, places } = event.work;
      return {
        keeping: { id },
        name,
        skins: cast.skins,
        names: { me: cast.names.me ?? "", friend: cast.names.friend ?? "" },
        kind: places.kind,
        stages: places.kind === "stages" ? places.stages : [],
        maps: places.kind === "maps" ? places.maps : [],
        partnerId: places.kind === "maps" ? (places.partnerId ?? null) : null,
      };
    }
    case "started_anew":
      return newWork();
  }
}

/**
 * The work as it would be sent to be kept, with every name without the
 * spaces round it.
 *
 * A work of maps is sent with nobody in it but whoever plays. On a map there
 * is no enemy to draw and nobody who talks, and what was chosen for them
 * while the work was one of stages stays here, in the editor.
 */
export function toDesign(state: Arranging): WorkDesign {
  const { name, skins, names, kind, stages, maps, partnerId } = state;
  if (kind === "maps") {
    const mapIds = maps.map((map) => map.id);
    return {
      name: name.trim(),
      cast: { skins: { me: skins.me }, names: {} },
      // Nobody chosen is said by leaving it out.
      places: partnerId === null ? { kind, mapIds } : { kind, mapIds, partnerId },
    };
  }
  const called = (who: TalkSpeaker): string | undefined => names[who].trim() || undefined;
  return {
    name: name.trim(),
    cast: { skins, names: { me: called("me"), friend: called("friend") } },
    places: { kind, stageIds: stages.map((stage) => stage.id) },
  };
}

/** Why the work cannot be kept as it is, or null when it can: by the rules the server checks by. */
export function whyNotKept(state: Arranging): WorkError["kind"] | null {
  const checked = checkWork(toDesign(state));
  return checked.ok ? null : checked.error.kind;
}

// ---------------------------------------------------------------------------
// Between visits
// ---------------------------------------------------------------------------

/** The editor as text: all there is in it, and which work is being changed. */
function toDraft(state: Arranging): string {
  const { keeping, name, skins, names, kind, stages, maps, partnerId } = state;
  return JSON.stringify({
    changing: keeping.id,
    name,
    skins,
    names,
    kind,
    stages,
    maps,
    partnerId,
  });
}

/** What a list says of a stage, or of a map: the two are the same two things. */
function summaryIn(value: unknown): StageSummary | null {
  if (!isRecord(value)) return null;
  const id = idIn(value.id);
  return id === null || typeof value.name !== "string" ? null : { id, name: value.name };
}

/**
 * The editor as `toDraft` wrote it out, or null if the text is not a work.
 *
 * It is read as anything from outside is. The ids go into the addresses of
 * requests, so each has to look like one. Whether there is anything behind
 * them is asked by the server when the work is kept, as it is of what was
 * chosen a minute ago. The rest goes through what takes it from the screen.
 *
 * What was written out before a work could be of maps says nothing of maps,
 * and is a work of stages. What was written out before a work could give a
 * monster says nothing of one, and gives the one everybody begins with.
 */
function fromDraft(text: string): Arranging | null {
  const kept = recordIn(text);
  if (kept === null) return null;
  const { changing, name, skins, names } = kept;
  const stages = listIn(kept.stages, summaryIn);
  const maps = kept.maps === undefined ? [] : listIn(kept.maps, summaryIn);
  if (typeof name !== "string" || !isRecord(skins) || !isRecord(names)) return null;
  if (stages === null || maps === null) return null;

  let state = arranged({ ...newWork(), keeping: { id: idIn(changing) } }, { kind: "named", name });
  for (const role of CAST_ROLES) {
    state = arranged(state, { kind: "cast_picked", role, skinId: idIn(skins[role]) });
  }
  for (const who of TALK_SPEAKERS) {
    const called = names[who];
    if (typeof called === "string")
      state = arranged(state, { kind: "cast_named", who, name: called });
  }
  for (const stage of stages) state = arranged(state, { kind: "stage_added", stage });
  for (const map of maps) state = arranged(state, { kind: "map_added", map });
  state = arranged(state, { kind: "partner_picked", speciesId: idIn(kept.partnerId) });
  return arranged(state, { kind: "kind_picked", of: oneOf(WORK_KINDS, kept.kind) ?? "stages" });
}

export const WORK_DRAFT: Drafted<Arranging> = { of: "work", anew: newWork, toDraft, fromDraft };
