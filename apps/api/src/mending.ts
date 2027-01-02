/**
 * Mending a drawing, a stage or a map.
 *
 * None of them is ever drawn over. What comes of mending one is kept as a
 * new one, which takes the place of the old one wherever whoever mended it
 * had it: in their works, in what they wear, and in the monsters they made.
 * The old one is put away. All of that is written in one go (runtime.ts), so
 * there is no moment at which a work shows half of it.
 *
 * What is other people's goes on showing the old one. They chose a picture,
 * and nobody asked them about another (docs/05-roadmap.md, Step 19). A
 * species of the game's own that is drawn in it is the admin's to change, and
 * stays as well.
 */

import { checkStage, ok } from "@mba/core";
import type { MapDesign, Result, StageDesign, StageError } from "@mba/core";
import { parseSkin, toRenderable } from "@mba/sprite";
import type { SkinError } from "@mba/sprite";

import { lookAfterMending } from "./appearance.js";
import type { UserId } from "./auth.js";
import type { BodyError } from "./http.js";
import { acceptMadeMap } from "./made-maps.js";
import type { MadeMapRefusal } from "./made-maps.js";
import { puttingAway, theirOwn } from "./made.js";
import type { NotTheirs } from "./made.js";
import type { Decision, World } from "./runtime.js";

/** What was mended, under the id of the new one. */
type Mended = Decision<{ id: string }>;

/**
 * Keeps a skin somebody drew over one of theirs.
 *
 * As with a work that is changed, whether it is theirs comes before anything
 * is said about the body, and what goes on from here is what `parseSkin`
 * rebuilt.
 */
export function mendSkin(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  id: string,
  body: Result<unknown, BodyError>,
): Result<Mended, NotTheirs | BodyError | SkinError> {
  const old = theirOwn(read, userId, "skins", id);
  if (!old.ok) return old;
  if (!body.ok) return body;
  const skin = parseSkin(body.value);
  if (!skin.ok) return skin;

  const to = newId();
  const drawing = toRenderable(skin.value);
  const look = lookAfterMending(read, userId, old.value.id, { id: to, drawing });
  return ok({
    answer: { id: to },
    changes: [
      // First, for what comes after points at it.
      { kind: "skin_drawn", id: to, ownerId: userId, skin: skin.value },
      { kind: "works_repointed", ownerId: userId, what: "skins", from: old.value.id, to },
      { kind: "species_redrawn", ownerId: userId, from: old.value.id, to },
      ...(look === undefined ? [] : [{ kind: "look_chosen" as const, userId, appearance: look }]),
      ...puttingAway("skins", old.value, true),
    ],
  });
}

/** Keeps a stage somebody made out of one of theirs. */
export function mendStage(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  id: string,
  body: Result<StageDesign, BodyError>,
): Result<Mended, NotTheirs | BodyError | StageError> {
  const old = theirOwn(read, userId, "stages", id);
  if (!old.ok) return old;
  if (!body.ok) return body;
  const stage = checkStage(body.value);
  if (!stage.ok) return stage;

  const to = newId();
  return ok({
    answer: { id: to },
    changes: [
      { kind: "stage_made", id: to, ownerId: userId, stage: stage.value },
      { kind: "works_repointed", ownerId: userId, what: "stages", from: old.value.id, to },
      ...puttingAway("stages", old.value, true),
    ],
  });
}

/**
 * Keeps a map somebody made out of one of theirs.
 *
 * It is held to what a new map is held to, who turns up on it as well. So a
 * map that is opened with a monster in its grass that there is no longer to
 * choose is refused as it is, and the editor leaves such a one out.
 *
 * Whoever is playing a work that had the old one in it is on the new one
 * from here on: where they are is which of the work's maps, and not a map by
 * its id. If they stood where nobody can stand any more, they are where the
 * new one is come in on (work-saves.ts).
 */
export function mendMap(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  id: string,
  body: Result<MapDesign, BodyError>,
): Result<Mended, NotTheirs | BodyError | MadeMapRefusal> {
  const old = theirOwn(read, userId, "maps", id);
  if (!old.ok) return old;
  if (!body.ok) return body;
  const map = acceptMadeMap(read, userId, body.value);
  if (!map.ok) return map;

  const to = newId();
  return ok({
    answer: { id: to },
    changes: [
      { kind: "map_made", id: to, ownerId: userId, map: map.value },
      { kind: "works_repointed", ownerId: userId, what: "maps", from: old.value.id, to },
      ...puttingAway("maps", old.value, true),
    ],
  });
}
