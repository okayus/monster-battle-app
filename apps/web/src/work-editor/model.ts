/**
 * Putting a work together: everything the work editor knows, and every way it
 * changes, as pure functions.
 *
 * A work is ids and names, so this is a small file. What is chosen is chosen
 * from lists the server handed out, and the editor holds to how many stages
 * there may be and how long a name may be. All that can be missing is a name
 * and a first stage. None of this is a defence: a work that is sent is checked
 * again by the server, and that check is the one that counts.
 */

import { CAST_ROLES, TALK_SPEAKERS, WORK_LIMITS, checkWork } from "@mba/core";
import type {
  CastRole,
  KeptWork,
  StageSummary,
  TalkSpeaker,
  WorkCast,
  WorkDesign,
  WorkError,
} from "@mba/core";

import { idIn, isRecord, listIn, recordIn } from "../draft.js";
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
  /** In the order they are played. */
  stages: readonly StageSummary[];
}

/** A work to begin from: with a name, as a new stage has one, and nothing chosen. */
export function newWork(): Arranging {
  return {
    keeping: { id: null },
    name: "あたらしいさくひん",
    skins: {},
    names: { me: "", friend: "" },
    stages: [],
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
  /** A drawing or a stage was mended: the new one is under another id, and may have another name. */
  | { kind: "mended"; what: "skins" | "stages"; from: string; to: string; name: string }
  /** What was in hand as this has been kept, under this id: from here on it is that work that is changed. */
  | { kind: "kept"; saved: Keeping; id: string }
  /** A work that was kept was opened, in place of the one in hand. */
  | { kind: "opened"; work: KeptWork }
  | { kind: "started_anew" };

/** Whether there is room for another stage. */
export function canAddStage({ stages }: Pick<Arranging, "stages">): boolean {
  return stages.length < WORK_LIMITS.maxStages;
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
      const { at, by } = event;
      const [stage, other] = [state.stages[at], state.stages[at + by]];
      if (stage === undefined || other === undefined) return state;
      const stages = state.stages.slice();
      stages[at] = other;
      stages[at + by] = stage;
      return { ...state, stages };
    }
    case "stage_removed":
      if (state.stages[event.at] === undefined) return state;
      return { ...state, stages: state.stages.filter((_, i) => i !== event.at) };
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
        stages: places.kind === "stages" ? places.stages : [],
      };
    }
    case "started_anew":
      return newWork();
  }
}

/** The work as it would be sent to be kept, with every name without the spaces round it. */
export function toDesign({ name, skins, names, stages }: Arranging): WorkDesign {
  const called = (who: TalkSpeaker): string | undefined => names[who].trim() || undefined;
  return {
    name: name.trim(),
    cast: { skins, names: { me: called("me"), friend: called("friend") } },
    places: { kind: "stages", stageIds: stages.map((stage) => stage.id) },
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
function toDraft({ keeping, name, skins, names, stages }: Arranging): string {
  return JSON.stringify({ changing: keeping.id, name, skins, names, stages });
}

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
 */
function fromDraft(text: string): Arranging | null {
  const kept = recordIn(text);
  if (kept === null) return null;
  const { changing, name, skins, names } = kept;
  const stages = listIn(kept.stages, summaryIn);
  if (typeof name !== "string" || !isRecord(skins) || !isRecord(names) || stages === null) {
    return null;
  }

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
  return state;
}

export const WORK_DRAFT: Drafted<Arranging> = { of: "work", anew: newWork, toDraft, fromDraft };
