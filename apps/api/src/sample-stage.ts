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
 * One letter a square: `.` is empty, `#` ground, `B` a block, `*` a star and
 * `^` a spike. `S` is the square the run starts in, `G` the one it ends at,
 * `E` one an enemy starts in and `F` the one the friend stands in, and all
 * four are empty.
 *
 * A stage is not kept like this. It is only easier to draw one this way than
 * as a list of names.
 */
const PICTURE = [
  "................................................................",
  "................................................................",
  "................................................................",
  "........................................................**......",
  "................................................................",
  "................................................................",
  ".............................................................G..",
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
};

/**
 * What the friend says: a line, a question whose two answers go different
 * ways, and a line that both come back to. Whoever plays the stage first
 * hears how a talk goes, and what there is on the way.
 */
const SCRIPT: readonly TalkLine[] = [
  { kind: "say", who: "friend", text: "やあ。よく来たね。" },
  {
    kind: "ask",
    who: "friend",
    text: "この先へ、行くの？",
    answers: [
      {
        text: "行く",
        after: [
          {
            kind: "say",
            who: "friend",
            text: "てきは、上から踏むと消えるよ。とげには、気をつけて。",
          },
          { kind: "say", who: "me", text: "ありがとう。行ってくる！" },
        ],
      },
      {
        text: "まだ行かない",
        after: [{ kind: "say", who: "friend", text: "そう？ じゃあ、また話しかけてね。" }],
      },
    ],
  },
  { kind: "say", who: "friend", text: "はたのところが、ゴールだよ。" },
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
  id: SAMPLE_STAGE_ID,
  name: "みほんのステージ",
  ...drawn(PICTURE),
};
