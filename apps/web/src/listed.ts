/** What something on a list that everybody is shown is called there. */

import type { Listed, WearableSkin } from "@mba/core";

/**
 * Its name, and whoever made it after it. Not for the player's own, nor for
 * what comes with the game: while one person plays there is nobody to name.
 */
export function called({ name, mine, maker }: Pick<Listed, "name" | "mine" | "maker">): string {
  return mine || maker === null ? name : `${name}（${maker}）`;
}

/**
 * What a skin is called: the same, and that it is the player's own is said as
 * well. The skins that come with the game are nobody's, and are on that list
 * from the start.
 */
export function nameOf(skin: WearableSkin): string {
  return skin.mine ? `${skin.name}（自分で描いた）` : called(skin);
}
