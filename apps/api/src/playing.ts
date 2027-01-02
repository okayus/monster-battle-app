/**
 * Beginning a work of maps, and going on with it.
 *
 * A player has a monster of their own in each such work. They are given it
 * when they first open the work, and what becomes of it after that, what it
 * earns and what it loses, stays in that work. How strong the monsters of a
 * work are is up to whoever made it. Were the one monster taken from work to
 * work, a work with something weak and well paid in its grass would be where
 * everybody went to grow theirs for all the others (docs/05-roadmap.md,
 * Step 20).
 *
 * Opening a work is therefore a request that can change something, and is
 * not a GET: the first time, it is what gives the monster. Every time, it
 * answers with all a screen needs to begin: where the player is, the map
 * they are on, and the monster.
 */

import { err, ok, viewMonster } from "@mba/core";
import type { OwnedMonster, Result, WorkPlay } from "@mba/core";

import type { UserId } from "./auth.js";
import { ongoingBattleOf } from "./battles.js";
import { partnerOf, partnerSpeciesOf } from "./monsters.js";
import { unchanged } from "./runtime.js";
import type { Decision, World } from "./runtime.js";
import { whereIn } from "./work-saves.js";
import type { NotWalked, Standing } from "./work-saves.js";

export interface Opened {
  play: WorkPlay;
  /** False when the player had begun this work before, and is going on with it. */
  isNew: boolean;
}

/** There is no monster to give: the species it would be of is gone. A fault here, not in the request. */
export type PlayError = NotWalked | { kind: "no_monster" };

/** The map as it is sent: without its id, which nothing in the browser asks by. */
function playOf(
  { mapIds, place, map, position }: Standing,
  partner: WorkPlay["partner"],
): WorkPlay {
  const { id: _id, ...ground } = map;
  return { place, position, count: mapIds.length, map: ground, partner };
}

/**
 * Opens a work for whoever is asking: gives them their monster in it if they
 * have none yet, and says where they are.
 */
export function beginPlay(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  workId: string,
): Result<Decision<Opened>, PlayError> {
  const here = whereIn(read, userId, workId);
  if (!here.ok) return here;

  const theirs = partnerOf(read, userId, workId);
  if (theirs !== undefined) {
    // A monster in the middle of a battle says which, so that a screen can
    // lead back to it. What is sent is a view, as for `GET /api/monsters`.
    const battleId = ongoingBattleOf(read, theirs.id)?.id ?? null;
    return ok(unchanged({ play: playOf(here.value, viewMonster(theirs, battleId)), isNew: false }));
  }

  const species = partnerSpeciesOf(read, workId);
  if (species === undefined) return err({ kind: "no_monster" });

  // As it will be once it is written: it has earned nothing and lost nothing.
  const id = newId();
  const fresh: OwnedMonster = { id, species, nickname: null, exp: 0, damage: 0 };
  return ok({
    answer: { play: playOf(here.value, viewMonster(fresh, null)), isNew: true },
    changes: [{ kind: "partner_given", id, userId, workId, speciesId: species.id }],
  });
}
