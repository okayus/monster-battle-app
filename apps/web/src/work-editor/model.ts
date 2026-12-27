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

import { WORK_LIMITS, checkWork } from "@mba/core";
import type {
  CastRole,
  KeptWork,
  StageSummary,
  TalkSpeaker,
  WorkCast,
  WorkDesign,
  WorkError,
} from "@mba/core";

export interface Arranging {
  /** The work that is being changed, by its id, or null for one that has not been kept yet. */
  id: string | null;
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
    id: null,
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
  /** The work was kept, under this id: from here on it is that work that is changed. */
  | { kind: "kept"; id: string }
  /** A work that was kept was opened, in place of the one in hand. */
  | { kind: "opened"; work: KeptWork }
  | { kind: "started_anew" };

/** Whether there is room for another stage. */
export function canAddStage({ stages }: Pick<Arranging, "stages">): boolean {
  return stages.length < WORK_LIMITS.maxStages;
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
    case "kept":
      return event.id === state.id ? state : { ...state, id: event.id };
    case "opened": {
      const { id, name, cast, stages } = event.work;
      return {
        id,
        name,
        skins: cast.skins,
        names: { me: cast.names.me ?? "", friend: cast.names.friend ?? "" },
        stages,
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
    stageIds: stages.map((stage) => stage.id),
  };
}

/** Why the work cannot be kept as it is, or null when it can: by the rules the server checks by. */
export function whyNotKept(state: Arranging): WorkError["kind"] | null {
  const checked = checkWork(toDesign(state));
  return checked.ok ? null : checked.error.kind;
}
