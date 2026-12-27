/**
 * The stage that comes with the game.
 *
 * It is code and not a row in the database, because it changes when the game
 * is deployed. Seeding puts a row in only where there is none, so a sample
 * that was seeded would stay as it was first written, whatever was changed
 * here afterwards (docs/05-roadmap.md, Step 17).
 *
 * It is read the way a stage that was made is read, by an id (stages.ts).
 */

import { SAMPLE_STAGE_ID } from "@mba/core";
import type { KeptStage, Position, Stage, StageTileKind, TalkLine } from "@mba/core";

/**
 * One letter a square: `.` is empty, `#` ground, `B` a block, `*` a star,
 * `^` a spike and `D` a door. `S` is the square the run starts in, `G` the
 * one it ends at, `E` one an enemy starts in and `F` the one the friend
 * stands in, and all four are empty.
 *
 * The door before the goal has blocks on it that reach higher than a jump:
 * the way to the goal is through it.
 *
 * A stage is not kept like this. It is only easier to draw one this way than
 * as a list of names.
 */
const PICTURE = [
  "................................................................",
  "................................................................",
  "................................................................",
  "........................................................**.B....",
  "...........................................................B....",
  "...........................................................D....",
  "...........................................................D.G..",
  "..................**................................############",
  "..................................**...............#############",
  "..S.**.F......**..^^....BB..E...######....E.......##############",
  "##########..##########################...#######################",
  "##########..##########################...#######################",
];

const KIND_OF: Readonly<Record<string, StageTileKind>> = {
  "#": "ground",
  B: "block",
  "*": "star",
  "^": "spike",
  D: "door",
};

/**
 * What the friend says: something of every kind a script can have. To a
 * player who has no key yet, a line, a question whose first answer is the one
 * that gets the key, and a line that both answers come back to. To one who
 * has it, where it is for.
 */
const SCRIPT: readonly TalkLine[] = [
  {
    kind: "if",
    flag: "key",
    yes: [
      { kind: "say", who: "friend", text: "かぎは、もうわたしたよ。とびらは、開いているはず。" },
    ],
    no: [
      { kind: "say", who: "friend", text: "やあ。よく来たね。" },
      {
        kind: "ask",
        who: "friend",
        text: "ゴールの前のとびらは、かぎが無いと開かないんだ。かぎ、いる？",
        answers: [
          {
            text: "いる",
            after: [
              { kind: "say", who: "friend", text: "じゃあ、これをどうぞ。" },
              { kind: "give", flag: "key" },
              { kind: "say", who: "me", text: "ありがとう。行ってくる！" },
            ],
          },
          {
            text: "いらない",
            after: [{ kind: "say", who: "friend", text: "そう？ じゃあ、また話しかけてね。" }],
          },
        ],
      },
      {
        kind: "say",
        who: "friend",
        text: "てきは、上から踏むと消えるよ。とげには、気をつけて。",
      },
    ],
  },
];

function drawn(picture: readonly string[]): Stage {
  const width = picture[0]?.length ?? 0;
  const letters = picture.flatMap((row) => [...row]);
  const squareAt = (index: number): Position => ({
    x: index % width,
    y: Math.floor(index / width),
  });
  return {
    width,
    height: picture.length,
    tiles: letters.map((letter) => KIND_OF[letter] ?? "empty"),
    start: squareAt(letters.indexOf("S")),
    goal: squareAt(letters.indexOf("G")),
    // In the order they are read in, which is the order they are numbered in.
    enemies: letters.flatMap((letter, index) => (letter === "E" ? [squareAt(index)] : [])),
    friend: { at: squareAt(letters.indexOf("F")), script: SCRIPT },
  };
}

export const SAMPLE_STAGE: KeptStage = {
  // Nobody made it, so it is nobody's to mend.
  mine: false,
  id: SAMPLE_STAGE_ID,
  name: "みほんのステージ",
  ...drawn(PICTURE),
};
