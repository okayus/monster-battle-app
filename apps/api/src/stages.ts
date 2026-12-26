/**
 * Stages: how they are read.
 *
 * A stage is read by its id, and this is the one way to. The stage that comes
 * with the game is code and not a row (sample-stage.ts). It is answered here,
 * under an id of its own, so whoever reads a stage does not have to know that
 * there are two places one can be.
 */

import { SAMPLE_STAGE_ID } from "@mba/core";
import type { KeptStage, StageSummary } from "@mba/core";

import { SAMPLE_STAGE } from "./sample-stage.js";

/** Every stage there is, by name. The one that comes with the game is first. */
export function listStages(): StageSummary[] {
  return [{ id: SAMPLE_STAGE.id, name: SAMPLE_STAGE.name }];
}

export function findStage(id: string): KeptStage | undefined {
  return id === SAMPLE_STAGE_ID ? { ...SAMPLE_STAGE, name: "" } : undefined;
}
