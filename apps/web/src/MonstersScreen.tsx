/**
 * The monsters screen: what the player owns in the game that comes with the
 * app, and what has become of it. Each is drawn by `MonsterCard`.
 *
 * The monster a player has in a work somebody made is not among these. It is
 * that work's, and is shown there.
 */

import { useState } from "react";
import type { CSSProperties } from "react";

import { ok } from "@mba/core";
import type { MonsterView, Result } from "@mba/core";

import { fetchMonsters, fetchSkin } from "./api.js";
import type { ApiError } from "./api.js";
import { Loaded } from "./loaded.js";
import { MonsterCard } from "./MonsterCard.js";
import type { Picture } from "./MonsterSprite.js";
import { hrefs } from "./route.js";

/** A monster, and its picture on the way. */
interface Owned {
  monster: MonsterView;
  picture: Picture;
}

async function load(): Promise<Result<Owned[], ApiError>> {
  const monsters = await fetchMonsters();
  if (!monsters.ok) return monsters;
  // The pictures are asked for here, as soon as it is known which skins they
  // are, and not by the sprites that will show them.
  return ok(monsters.value.map((monster) => ({ monster, picture: fetchSkin(monster.skinId) })));
}

export function MonstersScreen() {
  const [loading] = useState(load);

  return (
    <Loaded
      from={loading}
      waiting={<p>読み込み中…</p>}
      failed={(error) => (
        <section aria-label="なかま">
          <p role="alert">なかまを読み込めなかった（{error.kind}）</p>
        </section>
      )}
    >
      {(owned) => <Monsters owned={owned} />}
    </Loaded>
  );
}

function Monsters({ owned }: { owned: Owned[] }) {
  return (
    <section aria-label="なかま">
      <h2>なかま</h2>
      {owned.length === 0 ? (
        <p>なかまは まだいない。</p>
      ) : (
        <ul style={list} aria-label="なかまの一覧">
          {owned.map(({ monster, picture }) => (
            <li key={monster.id} style={card}>
              <MonsterCard
                monster={monster}
                picture={picture}
                health={`${monster.name}の HP`}
                battleHref={monster.battleId === null ? null : hrefs.battle(monster.battleId)}
              />
            </li>
          ))}
        </ul>
      )}
      <p>
        バトルに勝つと経験値が入る。減った HP は次のバトルに持ち越す。
        <br />
        負けると げんきになり、はじまりの場所に戻される。
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------

const list: CSSProperties = {
  listStyle: "none",
  padding: 0,
  margin: 0,
  display: "grid",
  gap: "1rem",
};

const card: CSSProperties = { display: "flex", gap: "1rem", alignItems: "flex-start" };
