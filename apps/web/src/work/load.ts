/**
 * Getting a work from the server into something that can be played.
 *
 * A work of stages is played in the browser. All of it is asked for when the
 * work is opened, so nothing is waited for between one stage and the next,
 * and a work that has begun can be played to its end whatever happens to the
 * network.
 *
 * A work of maps is played on the server's record: where the player is in it
 * is the server's to say, and the first thing asked (`playWork`). What is
 * opened here is the map they are on. The next one is asked for when they
 * come onto it.
 */

import { ok } from "@mba/core";
import type { KeptStage, KeptWork, Result, WorkPlay } from "@mba/core";

import { fetchStage, fetchWork, playWork } from "../api.js";
import type { ApiError } from "../api.js";
import { remember } from "../loaded.js";
import { fetchAsDrawn, fetchWornLook } from "../look/load.js";
import type { WornLook } from "../look/load.js";
import { startCast } from "../stage/cast.js";
import type { Cast } from "../stage/cast.js";

/** A work of stages, with every stage it has. */
export interface OpenedStages {
  kind: "stages";
  work: KeptWork;
  /** In the order they are played: a stage that comes up twice is here twice. */
  stages: readonly KeptStage[];
  /** Asked for beside the stages, and still on its way for all that playing cares. */
  cast: Cast;
}

/** A work of maps, where the player is in it. */
export interface OpenedMaps {
  kind: "maps";
  work: KeptWork;
  play: WorkPlay;
  /** What the player is drawn in, asked for beside the map. Walking waits for no picture. */
  wearing: Promise<Result<WornLook, ApiError>>;
}

export type OpenedWork = OpenedStages | OpenedMaps;

export async function openWork(id: string): Promise<Result<OpenedWork, ApiError>> {
  const work = await fetchWork(id);
  if (!work.ok) return work;
  const { places, cast } = work.value;

  if (places.kind === "maps") {
    // Of those a work may draw, a map has whoever plays on it and nobody else.
    const { me } = cast.skins;
    const wearing = remember(me === undefined ? fetchWornLook() : fetchAsDrawn(me));
    const play = await playWork(id);
    if (!play.ok) return play;
    return ok({ kind: "maps", work: work.value, play: play.value, wearing });
  }

  const drawn = startCast(cast);
  // Each stage once, however often it comes up.
  const ids = [...new Set(places.stages.map((stage) => stage.id))];
  const fetched = await Promise.all(ids.map((stageId) => fetchStage(stageId)));
  const byId = new Map<string, KeptStage>();
  for (const stage of fetched) {
    // A work with a stage missing is not the work.
    if (!stage.ok) return stage;
    byId.set(stage.value.id, stage.value);
  }
  const stages = places.stages.flatMap((stage) => byId.get(stage.id) ?? []);
  return ok({ kind: "stages", work: work.value, stages, cast: drawn });
}
