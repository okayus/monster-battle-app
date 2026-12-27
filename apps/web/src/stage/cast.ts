/**
 * Who is drawn in what on a stage, and what the two who talk are called.
 *
 * A stage does not say what anybody on it looks like. Played by itself it is
 * played by the player in what they are wearing, with one picture for every
 * enemy and one for every friend, both of them here. A work says otherwise,
 * for those it has a picture or a name for (docs/05-roadmap.md, Step 19).
 */

import type { Result, TalkSpeaker, WorkCast } from "@mba/core";
import type { PaletteEntry, RenderableSkin } from "@mba/sprite";

import { fetchSkin } from "../api.js";
import type { ApiError } from "../api.js";
import { remember, useSettled } from "../loaded.js";
import { fetchAsDrawn, fetchWornLook } from "../look/load.js";
import type { WornLook } from "../look/load.js";
import { SPEAKER_NAMES } from "./names.js";

/** The picture every enemy is drawn in where nobody says: one of the monsters that come with the game. */
const ENEMY_SKIN_ID = "species-moss";

/** The picture every friend is drawn in where nobody says: the one a new player wears, in other colours. */
const FRIEND_SKIN_ID = "player-default";

/**
 * The colours the friend wears over that picture's own. A player who has not
 * chosen a look is in the same one, and the two are told apart by these.
 */
const FRIEND_COLOURS: readonly PaletteEntry[] = [
  { id: "hair", hex: "#2b2622" },
  { id: "shirt", hex: "#e07b39" },
];

/** A picture somebody chose is worn as it was drawn. */
const AS_DRAWN: readonly PaletteEntry[] = [];

/** Everybody on a stage, each picture on its way or already here. */
export interface Cast {
  wearing: Promise<Result<WornLook, ApiError>>;
  enemyPicture: Promise<Result<RenderableSkin, ApiError>>;
  /** Asked for whether or not a stage has a friend on it. */
  friendPicture: Promise<Result<RenderableSkin, ApiError>>;
  /** Worn over the friend's picture's own. */
  friendColours: readonly PaletteEntry[];
  names: Readonly<Record<TalkSpeaker, string>>;
}

/** Nobody chosen and nobody named: a stage played by itself. */
export const NOBODY: WorkCast = { skins: {}, names: {} };

/** Asks for the pictures of a cast, side by side. Playing waits for none of them. */
export function startCast({ skins, names }: WorkCast = NOBODY): Cast {
  const { me, enemy = ENEMY_SKIN_ID, friend } = skins;
  return {
    wearing: remember(me === undefined ? fetchWornLook() : fetchAsDrawn(me)),
    enemyPicture: remember(fetchSkin(enemy)),
    friendPicture: remember(fetchSkin(friend ?? FRIEND_SKIN_ID)),
    friendColours: friend === undefined ? FRIEND_COLOURS : AS_DRAWN,
    names: { me: names.me ?? SPEAKER_NAMES.me, friend: names.friend ?? SPEAKER_NAMES.friend },
  };
}

/** What everybody looks like as far as it is known. Null is a picture that is not here, or cannot be: a plain box stands in for it. */
export interface Pictures {
  worn: WornLook | null;
  enemySkin: RenderableSkin | null;
  friendSkin: RenderableSkin | null;
  friendColours: readonly PaletteEntry[];
}

export function usePictures(cast: Cast): Pictures {
  const look = useSettled(cast.wearing);
  const enemy = useSettled(cast.enemyPicture);
  const friend = useSettled(cast.friendPicture);
  return {
    worn: look?.ok ? look.value : null,
    enemySkin: enemy?.ok ? enemy.value : null,
    friendSkin: friend?.ok ? friend.value : null,
    friendColours: cast.friendColours,
  };
}
