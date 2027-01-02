/**
 * Getting a work from the server into something that can be played.
 *
 * All of it is asked for when the work is opened, so nothing is waited for
 * between one stage and the next, and a work that has begun can be played to
 * its end whatever happens to the network.
 */

import { err, ok } from "@mba/core";
import type { KeptStage, KeptWork, Result } from "@mba/core";

import { fetchStage, fetchWork } from "../api.js";
import type { ApiError } from "../api.js";
import { startCast } from "../stage/cast.js";
import type { Cast } from "../stage/cast.js";

export interface OpenedWork {
  work: KeptWork;
  /** In the order they are played: a stage that comes up twice is here twice. */
  stages: readonly KeptStage[];
  /** Asked for beside the stages, and still on its way for all that playing cares. */
  cast: Cast;
}

export async function openWork(id: string): Promise<Result<OpenedWork, ApiError>> {
  const work = await fetchWork(id);
  if (!work.ok) return work;
  const { places } = work.value;
  // A work of maps is not played by this screen yet.
  if (places.kind !== "stages") return err({ kind: "unexpected_response" });
  const cast = startCast(work.value.cast);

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
  return ok({ work: work.value, stages, cast });
}
