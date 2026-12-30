/**
 * A stage as it is drawn: its squares, the doors, the stars, the flag, the
 * friend, the enemies and the player, seen through a view that shows a part
 * of it.
 *
 * Two screens draw a stage, and both draw it with this: the one a stage is
 * played on, and the editor one is made in. What the editor shows is then
 * what will be played, because it is the same picture.
 *
 * Nothing here knows how a stage changes. It is handed where everything is
 * and puts it there.
 */

import { memo, useMemo } from "react";
import type { CSSProperties, Ref } from "react";

import { ENEMY_BOX, hasKey } from "@mba/core";
import type {
  AnyStageWorld,
  Facing,
  Position,
  Stage,
  StageEnemy,
  StageFriend,
  StagePlayer,
  StageTileKind,
} from "@mba/core";
import { RIGS } from "@mba/sprite";
import type { PaletteEntry, RenderableSkin } from "@mba/sprite";
import { Sprite } from "@mba/sprite-react";

import type { WornLook } from "../look/load.js";
import { poseIn } from "../stance.js";
import type { Pictures } from "./cast.js";
import {
  ENEMY_TILES,
  FIGURE_TILES,
  boxOf,
  cornerOf,
  faint,
  friendPlace,
  mayBeSeen,
  soleOf,
  stanceOf,
  starsLeft,
  strideOf,
} from "./model.js";

/**
 * So many tiles, as a length. Every length on the stage is written by this,
 * from a number, and a tile is twice as wide as its text is high. That is two
 * rem, as on the map, unless whoever puts the stage on the page makes the
 * text in it smaller, and all of the stage with it (`StageView`).
 *
 * What has a length from here must not set a text size of its own. A tile
 * that is a custom property would not mind, and costs a frame with many
 * enemies in view a quarter more (docs/05-roadmap.md, Step 19).
 */
export function span(tiles: number): string {
  return `${tiles * 2}em`;
}

/** Something that moves about the stage, with its top left corner this many tiles from the stage's. */
function placedAt(x: number, y: number): CSSProperties {
  return {
    position: "absolute",
    left: 0,
    top: 0,
    transform: `translate3d(${span(x)}, ${span(y)}, 0)`,
  };
}

/**
 * A square of the stage, that stays where it is. Not moved there as the rest
 * is: where a tile is not a whole number of pixels, a browser draws the edges
 * of what is moved between two of them, and the sky shows as a line between
 * one square and the next. What is laid out has its edges on whole pixels.
 */
function squareAt(x: number, y: number): CSSProperties {
  return { position: "absolute", left: span(x), top: span(y), width: span(1), height: span(1) };
}

/**
 * A Record, so a kind without a look is a type error. Null is a square that
 * is not drawn among the squares: one with nothing in it, a star, which goes
 * when it is taken (`Stars`), and a door, which opens (`Doors`).
 */
export const SQUARE_LOOKS: Record<StageTileKind, CSSProperties | null> = {
  empty: null,
  ground: { background: "#8a5a3c" },
  block: { background: "#d9a05b", border: "2px solid #8a5a3c", boxSizing: "border-box" },
  star: null,
  // Three points, in the lower part of the square. They are drawn a little
  // taller than the part that hurts (`SPIKE` in `@mba/core`).
  spike: {
    background: "#5b6470",
    clipPath: "polygon(0% 100%, 16.7% 40%, 33.3% 100%, 50% 40%, 66.7% 100%, 83.3% 40%, 100% 100%)",
  },
  door: null,
};

/** Grass, on ground that has no ground and no block on top of it. A star or a spike there covers nothing. */
export const GRASS: CSSProperties = { boxShadow: "inset 0 0.375rem 0 #5aa64b" };

/**
 * The squares of a stage. Remembered: a stage does not change while it is
 * played, so nothing here is put together again when a frame goes by.
 */
const Squares = memo(function Squares({ stage }: { stage: Stage }) {
  return (
    <>
      {/* The squares never reorder, so a square's place is a stable key. */}
      {stage.tiles.map((kind, i) => {
        const look = SQUARE_LOOKS[kind];
        if (look === null) return null;
        const above = stage.tiles[i - stage.width];
        const open = kind === "ground" && above !== "ground" && above !== "block";
        return (
          <div
            key={i}
            data-tile={kind}
            style={{
              ...squareAt(i % stage.width, Math.floor(i / stage.width)),
              ...look,
              ...(open ? GRASS : undefined),
            }}
          />
        );
      })}
    </>
  );
});

/** A door that is shut: boards between two posts, and a lock in the middle of them. */
export const DOOR: CSSProperties = {
  background: [
    "radial-gradient(circle at 50% 50%, #3b2413 0 9%, #f0b429 10% 24%, transparent 25%)",
    "linear-gradient(90deg, #5b3820 0 12%, #a5673a 12% 49%, #5b3820 49% 51%, #a5673a 51% 88%, #5b3820 88%)",
  ].join(", "),
};

/** The same door open: the posts still stand, and what is between them can be walked through. */
const OPEN_DOOR: CSSProperties = {
  background: "linear-gradient(90deg, #5b3820 0 12%, rgba(59, 36, 19, 0.2) 12% 88%, #5b3820 88%)",
};

/**
 * The doors of a stage, all of them open or all of them shut. Remembered:
 * put together again when they open, and not for a frame.
 */
const Doors = memo(function Doors({ stage, open }: { stage: Stage; open: boolean }) {
  return (
    <>
      {stage.tiles.map((kind, i) =>
        kind === "door" ? (
          <div
            key={i}
            data-tile="door"
            data-open={open}
            style={{
              ...squareAt(i % stage.width, Math.floor(i / stage.width)),
              ...(open ? OPEN_DOOR : DOOR),
            }}
          />
        ) : null,
      )}
    </>
  );
});

/** A star with five points, cut out of its square. */
export const STAR: CSSProperties = {
  background: "#f5c518",
  clipPath:
    "polygon(50% 5%, 61.2% 34.6%, 92.8% 36.1%, 68.1% 55.9%, 76.5% 86.4%, 50% 69%, 23.5% 86.4%, 31.9% 55.9%, 7.2% 36.1%, 38.8% 34.6%)",
};

/**
 * The stars that have not been taken. Remembered: the list of those that
 * were taken is the same list until another one is, so this is put together
 * again for a star and not for a frame.
 */
const Stars = memo(function Stars({ stage, taken }: { stage: Stage; taken: readonly number[] }) {
  return (
    <>
      {starsLeft(stage, taken).map((at) => (
        <div
          key={at}
          data-tile="star"
          style={{
            ...squareAt(at % stage.width, Math.floor(at / stage.width)),
            ...STAR,
          }}
        />
      ))}
    </>
  );
});

const pole: CSSProperties = {
  position: "absolute",
  left: "45%",
  top: 0,
  width: "10%",
  height: "100%",
  background: "#4a3520",
};

const flag: CSSProperties = {
  position: "absolute",
  left: "55%",
  top: "5%",
  width: "40%",
  height: "40%",
  background: "#e8463c",
};

/** Where the stage ends, drawn in its square: a flag on a pole. */
const Goal = memo(function Goal({ at }: { at: Position }) {
  return (
    <div data-goal style={squareAt(at.x, at.y)}>
      <div style={pole} />
      <div style={flag} />
    </div>
  );
});

/** The box that stands in for the picture. */
export const PLAIN_PLAYER: CSSProperties = {
  background: "#e8463c",
  border: "2px solid #ffffff",
  boxSizing: "border-box",
};

// The <svg> has a viewBox and no size of its own, so it fills this.
const asDrawn: CSSProperties = { width: "100%", height: "100%" };
/** Facing left: the whole picture turned over, and every movement with it (see `Rig`). */
const turnedOver: CSSProperties = { ...asDrawn, transform: "scaleX(-1)" };

/**
 * The player, where the world has them: in what they are wearing, or as a
 * plain box until that has loaded, and for good if it cannot be. As on the
 * map, a missing picture is not worth stopping a run for.
 *
 * While nothing can hurt them they blink, and that is the one thing that
 * says so.
 */
function Figure({
  worn,
  sole,
  player,
  nowMs,
  talking,
}: {
  worn: WornLook | null;
  /** How far down the picture the figure stands (`soleOf`). */
  sole: number;
  player: StagePlayer;
  /** The time of the frame being drawn: what a figure that stands breathes by. */
  nowMs: number;
  /** Whether the player and the friend are talking: the figure stands for as long as they are. */
  talking: boolean;
}) {
  const opacity = faint(player) ? 0.4 : 1;
  if (worn === null) {
    const box = boxOf(player);
    return (
      <div
        data-player
        style={{
          ...placedAt(box.x, box.y),
          width: span(box.width),
          height: span(box.height),
          opacity,
          ...PLAIN_PLAYER,
        }}
      />
    );
  }

  const skin = worn.look;
  const corner = cornerOf(player, sole);
  return (
    <div
      data-player
      style={{
        ...placedAt(corner.x, corner.y),
        width: span(FIGURE_TILES),
        height: span(FIGURE_TILES),
        lineHeight: 0,
        opacity,
      }}
    >
      <div style={player.facing === "left" ? turnedOver : asDrawn}>
        {skin.formatVersion === 2 ? (
          <Sprite
            skin={skin}
            colours={worn.appearance.colours}
            pose={poseIn(RIGS[skin.rig], stanceOf(player, nowMs, talking))}
          />
        ) : (
          // Dots have frames and no pose: they play, and slide.
          <Sprite skin={skin} colours={worn.appearance.colours} elapsedMs={nowMs} />
        )}
      </div>
    </div>
  );
}

/** The box that stands in for an enemy's picture. */
export const PLAIN_ENEMY: CSSProperties = {
  background: "#5b3a8c",
  border: "2px solid #ffffff",
  boxSizing: "border-box",
};

/**
 * An enemy's picture, with its legs where they are at this point of a stride.
 * Remembered: one that has not moved, and one whose legs nobody sees, is not
 * put together again. Dots have no legs to move, and slide.
 */
const EnemyPicture = memo(function EnemyPicture({
  skin,
  phase,
}: {
  skin: RenderableSkin;
  phase: number;
}) {
  if (skin.formatVersion !== 2) return <Sprite skin={skin} />;
  return <Sprite skin={skin} pose={poseIn(RIGS[skin.rig], { kind: "walking", phase })} />;
});

/**
 * Every enemy is drawn on a layer of its own, which the browser then moves
 * without drawing it again. It is told as well that nothing an enemy is made
 * of changes anything outside its box. With a hundred enemies in dots in
 * view, that is what keeps a frame within its sixtieth of a second
 * (docs/05-roadmap.md, Step 19).
 */
const ownLayer: CSSProperties = { willChange: "transform", contain: "strict" };

/**
 * An enemy, where the world has it: in the picture all of them share, or as a
 * plain box as big as its body until that has loaded, and for good if it
 * cannot be. One that was come down on is no longer in the world, so it is
 * no longer here.
 */
function Enemy({
  enemy,
  picture,
  sole,
  seen,
}: {
  enemy: StageEnemy;
  picture: RenderableSkin | null;
  sole: number;
  /** Whether it may be in view. The legs of one that is not are left as they are drawn at the start of a stride. */
  seen: boolean;
}) {
  if (picture === null) {
    const box = boxOf(enemy, ENEMY_BOX);
    return (
      <div
        data-enemy={enemy.id}
        style={{
          ...placedAt(box.x, box.y),
          width: span(box.width),
          height: span(box.height),
          ...PLAIN_ENEMY,
        }}
      />
    );
  }

  const corner = cornerOf(enemy, sole, ENEMY_TILES);
  return (
    <div
      data-enemy={enemy.id}
      style={{
        ...placedAt(corner.x, corner.y),
        width: span(ENEMY_TILES),
        height: span(ENEMY_TILES),
        lineHeight: 0,
        ...ownLayer,
      }}
    >
      {/* Turned over as the player is: a picture faces right as it is drawn. */}
      <div style={enemy.facing === "left" ? turnedOver : asDrawn}>
        {/* Dots are handed the same number every time, so that nothing is put together again for them. */}
        <EnemyPicture
          skin={picture}
          phase={seen && picture.formatVersion === 2 ? strideOf(enemy) : 0}
        />
      </div>
    </div>
  );
}

/** The box that stands in for the friend's picture. */
export const PLAIN_FRIEND: CSSProperties = {
  background: "#e07b39",
  border: "2px solid #ffffff",
  boxSizing: "border-box",
};

/** Over the friend's head while the player is within reach of them: there is something to hear. */
const callout: CSSProperties = {
  position: "absolute",
  left: "50%",
  bottom: "100%",
  transform: "translateX(-50%)",
  padding: "0 0.5rem",
  borderRadius: "0.75rem",
  border: "2px solid #333333",
  background: "#ffffff",
  color: "#333333",
  fontSize: "1rem",
  fontWeight: "bold",
  lineHeight: "1.25rem",
};

/** The same with nobody near. It keeps its place, so going past the friend puts nothing in and takes nothing out. */
const unseen: CSSProperties = { ...callout, visibility: "hidden" };

/** The friend's picture. Remembered: it has one pose, and it does not play. */
const FriendPicture = memo(function FriendPicture({
  skin,
  colours,
}: {
  skin: RenderableSkin;
  colours: readonly PaletteEntry[];
}) {
  return <Sprite skin={skin} colours={colours} />;
});

/**
 * The friend, where the stage has them, turned to the player: in their
 * picture, or as a plain box until that has loaded, and for good if it cannot
 * be.
 *
 * Remembered: they do not move. A frame changes nothing about them, until
 * the player goes past them or comes within reach.
 */
const Friend = memo(function Friend({
  friend,
  picture,
  colours,
  sole,
  facing,
  within,
}: {
  friend: StageFriend;
  picture: RenderableSkin | null;
  /** Worn over the picture's own. */
  colours: readonly PaletteEntry[];
  sole: number;
  facing: Facing;
  /** Whether the player could talk to them now. */
  within: boolean;
}) {
  const place = friendPlace(friend);
  // In the picture, and so not said to a screen reader: the button that talks says the same.
  const mark = (
    <div data-callout style={within ? callout : unseen}>
      …
    </div>
  );

  if (picture === null) {
    const box = boxOf(place);
    return (
      <div
        data-friend
        style={{
          ...placedAt(box.x, box.y),
          width: span(box.width),
          height: span(box.height),
          ...PLAIN_FRIEND,
        }}
      >
        {mark}
      </div>
    );
  }

  const corner = cornerOf(place, sole);
  return (
    <div
      data-friend
      style={{
        ...placedAt(corner.x, corner.y),
        width: span(FIGURE_TILES),
        height: span(FIGURE_TILES),
        lineHeight: 0,
      }}
    >
      <div style={facing === "left" ? turnedOver : asDrawn}>
        <FriendPicture skin={picture} colours={colours} />
      </div>
      {mark}
    </div>
  );
});

/** How wide the line round the view is, in pixels. Whatever is laid over the view starts inside it. */
export const VIEW_BORDER_PX = 1;

/**
 * The view, and in it the part of the stage that is `camera` tiles in from
 * the stage's left edge.
 *
 * It is one picture to a screen reader, and `about` is what the picture is of.
 * Words and buttons go beside it, not in it.
 */
export function Scene({
  stage,
  world,
  camera,
  across,
  about,
  pictures: { worn, enemySkin, friendSkin, friendColours },
  within = false,
  talking = false,
  nowMs,
  view,
  inside,
}: {
  stage: Stage;
  /** Where everything on the stage is right now. */
  world: Pick<AnyStageWorld, "player" | "taken" | "enemies" | "flags">;
  /** How far the stage has scrolled: the tiles between its left edge and the view's. */
  camera: number;
  /** How wide the view is where there is room for it, in tiles. */
  across: number;
  about: string;
  /** What everybody looks like. */
  pictures: Pictures;
  /** Whether the player could talk to the friend now: a mark over the friend says so. */
  within?: boolean;
  /** Whether the two are talking. */
  talking?: boolean;
  /** The time of the frame being drawn: what a figure that stands breathes by. */
  nowMs: number;
  /** For whoever measures how much of the stage fits: the view, and the whole stage inside it. */
  view?: Ref<HTMLDivElement>;
  inside?: Ref<HTMLDivElement>;
}) {
  // Where a picture stands is read off the picture, once for each picture and not for each frame.
  const sole = useMemo(() => (worn === null ? 1 : soleOf(worn.look)), [worn]);
  const enemySole = useMemo(() => (enemySkin === null ? 1 : soleOf(enemySkin)), [enemySkin]);
  const friendSole = useMemo(() => (friendSkin === null ? 1 : soleOf(friendSkin)), [friendSkin]);
  const { friend } = stage;

  return (
    <div
      ref={view}
      data-view
      role="img"
      aria-label={about}
      style={{
        position: "relative",
        overflow: "hidden",
        width: span(across),
        maxWidth: "100%",
        height: span(stage.height),
        background: "#bfe3f5",
        border: `${VIEW_BORDER_PX}px solid #888`,
      }}
    >
      <div
        ref={inside}
        data-world
        style={{
          ...placedAt(-camera, 0),
          width: span(stage.width),
          height: span(stage.height),
        }}
      >
        <Squares stage={stage} />
        <Doors stage={stage} open={hasKey(world)} />
        <Stars stage={stage} taken={world.taken} />
        <Goal at={stage.goal} />
        {/* Behind the enemies and the player: both go past in front of them. */}
        {friend !== undefined && (
          <Friend
            friend={friend}
            picture={friendSkin}
            colours={friendColours}
            sole={friendSole}
            facing={world.player.x < friendPlace(friend).x ? "left" : "right"}
            within={within}
          />
        )}
        {world.enemies.map((enemy) => (
          <Enemy
            key={enemy.id}
            enemy={enemy}
            picture={enemySkin}
            sole={enemySole}
            seen={mayBeSeen(enemy, camera, across)}
          />
        ))}
        <Figure worn={worn} sole={sole} player={world.player} nowMs={nowMs} talking={talking} />
      </div>
    </div>
  );
}
