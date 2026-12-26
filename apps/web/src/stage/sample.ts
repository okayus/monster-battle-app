/**
 * The stage that comes with the game.
 *
 * It is code and not a row in the database, because it changes when the game
 * is deployed. Seeding puts a row in only where there is none, so a sample
 * that was seeded would stay as it was first written, whatever was changed
 * here afterwards (docs/05-roadmap.md, Step 17).
 */

import type { Position, Stage, StageTileKind } from "@mba/core";

/**
 * One letter a square: `.` is empty, `#` ground, `B` a block. `S` is the
 * square the run starts in and `G` the one it ends at, and both are empty.
 *
 * A stage is not kept like this. It is only easier to draw one this way than
 * as a list of names.
 */
const PICTURE = [
  "................................................",
  "................................................",
  "................................................",
  "................................................",
  "................................................",
  "................................................",
  ".............................................G..",
  ".................BB.....................########",
  ".......................................#########",
  "..S..................BB...............##########",
  "##########..###################...##############",
  "##########..###################...##############",
];

const KIND_OF: Readonly<Record<string, StageTileKind>> = { "#": "ground", B: "block" };

function drawn(picture: readonly string[]): Stage {
  const width = picture[0]?.length ?? 0;
  const letters = picture.flatMap((row) => [...row]);
  const squareOf = (letter: string): Position => {
    const index = letters.indexOf(letter);
    return { x: index % width, y: Math.floor(index / width) };
  };
  return {
    width,
    height: picture.length,
    tiles: letters.map((letter) => KIND_OF[letter] ?? "empty"),
    start: squareOf("S"),
    goal: squareOf("G"),
  };
}

export const SAMPLE_STAGE: Stage = drawn(PICTURE);
