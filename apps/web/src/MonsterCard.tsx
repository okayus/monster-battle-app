/**
 * A monster, and what has become of it: its picture, its level, its health
 * and what it knows.
 *
 * Everything on it is what the server said. A monster arrives with its level
 * and its health already worked out, and there is no growth curve on this
 * side to work them out with: the card draws the numbers it was given.
 *
 * A monster in the middle of a battle links to it. The health shown beside
 * the link is what it went in with; what it has left is the battle's to say.
 */

import type { CSSProperties } from "react";

import type { MonsterView } from "@mba/core";

import { describeProgress } from "./monster-text.js";
import { MonsterSprite } from "./MonsterSprite.js";
import type { Picture } from "./MonsterSprite.js";

const facts: CSSProperties = { display: "grid", gap: "0.25rem", justifyItems: "start" };

export function MonsterCard({
  monster,
  picture,
  health,
  battleHref,
}: {
  monster: MonsterView;
  picture: Picture;
  /** What its health is called, for whoever cannot see the bar. It goes into an attribute (CLAUDE.md). */
  health: string;
  /** Where the battle it is in the middle of is played, or null while it is in none. */
  battleHref: string | null;
}) {
  return (
    <>
      <MonsterSprite picture={picture} />
      <div style={facts}>
        <span>
          <strong>{monster.name}</strong> <span data-level>Lv {monster.level}</span>
        </span>
        <progress value={monster.hp} max={monster.maxHp} aria-label={health} />
        <span data-hp>
          HP {monster.hp} / {monster.maxHp}
        </span>
        <span data-exp>{describeProgress(monster)}</span>
        <span>
          攻撃 {monster.attack} / 防御 {monster.defense}
        </span>
        <span>
          技: {monster.moves.map((move) => `${move.name}（威力 ${move.power}）`).join("・")}
        </span>
        {battleHref !== null && <a href={battleHref}>バトルの途中。つづきへ</a>}
      </div>
    </>
  );
}
