/**
 * Getting a look from the server into something that can be drawn.
 *
 * The server hands out a recipe and, separately, each skin by id. Putting them
 * together happens here, in the browser, with the same `composeAppearance` the
 * server uses to check a recipe (docs/03-data-model.md): nothing composed is
 * ever stored or sent.
 */

import { err, ok } from "@mba/core";
import type { Result, WearableSkin } from "@mba/core";
import { composeAppearance, skinsNamedBy } from "@mba/sprite";
import type { Appearance, RenderableSkin } from "@mba/sprite";

import { fetchAppearance, fetchSkin, fetchSkins } from "../api.js";
import type { ApiError } from "../api.js";

/**
 * The render-ready form of each of these skins, fetched side by side. One that
 * cannot be fetched fails the lot: a look with a part missing is not the look.
 */
export async function fetchDrawings(
  ids: readonly string[],
): Promise<Result<Map<string, RenderableSkin>, ApiError>> {
  const unique = [...new Set(ids)];
  const fetched = await Promise.all(
    unique.map(async (id) => ({ id, result: await fetchSkin(id) })),
  );

  const drawings = new Map<string, RenderableSkin>();
  for (const { id, result } of fetched) {
    if (!result.ok) return result;
    drawings.set(id, result.value);
  }
  return ok(drawings);
}

/** A look that is ready to draw: the recipe, and the skins it names put together. */
export interface WornLook {
  appearance: Appearance;
  look: RenderableSkin;
}

/** What the player is wearing right now, as the server has it. */
export async function fetchWornLook(): Promise<Result<WornLook, ApiError>> {
  const appearance = await fetchAppearance();
  if (!appearance.ok) return appearance;

  const drawings = await fetchDrawings(skinsNamedBy(appearance.value));
  if (!drawings.ok) return drawings;

  const look = composeAppearance(appearance.value, drawings.value);
  // Every skin the recipe names was just fetched, so this cannot come back
  // empty. If it ever does, it is the same kind of failure as an answer that
  // was not the API's JSON.
  if (look === undefined) return err({ kind: "unexpected_response" });
  return ok({ appearance: appearance.value, look });
}

/** A skin worn as it was drawn, by somebody who is not dressed in what the player chose. */
export async function fetchAsDrawn(skinId: string): Promise<Result<WornLook, ApiError>> {
  const drawing = await fetchSkin(skinId);
  if (!drawing.ok) return drawing;
  return ok({ appearance: { skinId, parts: {}, colours: [] }, look: drawing.value });
}

/** Every skin there is to choose from, and what each of them looks like. */
export interface Shelf {
  skins: WearableSkin[];
  /** The render-ready form of every skin on the list, and of any that were asked for beside it. */
  drawings: ReadonlyMap<string, RenderableSkin>;
}

/**
 * Every skin on the list, with its drawing, and the drawings of `others`.
 * What somebody chose before may no longer be on the list, and is drawn all
 * the same.
 */
export async function fetchShelf(others: readonly string[]): Promise<Result<Shelf, ApiError>> {
  const skins = await fetchSkins();
  if (!skins.ok) return skins;
  const drawings = await fetchDrawings([...skins.value.map((skin) => skin.id), ...others]);
  if (!drawings.ok) return drawings;
  return ok({ skins: skins.value, drawings: drawings.value });
}

/** What the dressing screen opens with: what there is to wear, what it looks like, what is worn. */
export interface Closet {
  skins: WearableSkin[];
  appearance: Appearance;
  /** The render-ready form of every skin on the list, and of every skin the look names. */
  drawings: ReadonlyMap<string, RenderableSkin>;
}

/**
 * Everything the dressing screen shows, asked for once, when it opens.
 *
 * The list and the look do not wait for each other. The drawings wait for
 * both: the list carries names only, and each drawing is asked for by id
 * (docs/04-api-design.md), so which ones to ask for is not known before.
 *
 * Every skin on the list is drawn on that screen, so every one is fetched.
 * Choosing among them afterwards asks the server for nothing.
 *
 * The skins the look names are asked for by name as well. They are on the
 * list, unless one was retired between the two answers; then the look is
 * still drawn as the server gave it.
 */
export async function fetchCloset(): Promise<Result<Closet, ApiError>> {
  const [skins, appearance] = await Promise.all([fetchSkins(), fetchAppearance()]);
  if (!skins.ok) return skins;
  if (!appearance.ok) return appearance;

  const drawings = await fetchDrawings([
    ...skins.value.map((skin) => skin.id),
    ...skinsNamedBy(appearance.value),
  ]);
  if (!drawings.ok) return drawings;

  return ok({ skins: skins.value, appearance: appearance.value, drawings: drawings.value });
}
