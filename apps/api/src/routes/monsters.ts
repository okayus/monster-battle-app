/**
 * Monster routes — what the player owns.
 *
 *   GET /api/monsters   the player's monsters, the one they fight with first
 *
 * Whose monsters is decided by `getUserId(read, c)`, as everywhere. What is sent is
 * a view: the level and the health are worked out here, on the way out, from
 * the two numbers that are stored (`viewMonster` in `@mba/core`). The browser
 * is not sent the stored numbers to do that sum itself, and there is nowhere
 * for it to send a level or a health back to.
 *
 * A monster in the middle of a battle says which one. Its health here is what
 * it went in with; what it has left is in the battle until the battle ends.
 */

import { Hono } from "hono";

import { viewMonster } from "@mba/core";
import type { MonsterView } from "@mba/core";
import type { Read } from "@mba/db";

import { getUserId } from "../auth.js";
import { ongoingBattleOf } from "../battles.js";
import { monstersOf } from "../monsters.js";

export function monsterRoutes(read: Read) {
  const routes = new Hono();

  routes.get("/", (c) => {
    const owned: MonsterView[] = monstersOf(read, getUserId(read, c)).map((monster) =>
      viewMonster(monster, ongoingBattleOf(read, monster.id)?.id ?? null),
    );
    return c.json(owned);
  });

  return routes;
}
