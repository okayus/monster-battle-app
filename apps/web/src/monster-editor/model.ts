/**
 * Making a monster: everything the monster editor knows, and every way it
 * changes, as pure functions.
 *
 * A monster is a name, a drawing by its id, three numbers and the moves it
 * knows, by their ids. A move is a name and a number, and is made in the
 * same editor, in a small form beside the monster: a monster with no move
 * has no turn to take, so whoever makes their first monster makes a move as
 * well, or gives it one that comes with the game.
 *
 * The editor holds to what a monster may be, as the other editors do: a
 * number stays within its limits, and a fifth move is not ticked. All that
 * can be missing is a name, a drawing and a first move. None of this is a
 * defence. What is sent is checked again by the server, and that check is
 * the one that counts.
 *
 * Nothing of this is kept in the browser between visits. A monster in the
 * making is a name and three numbers (docs/05-roadmap.md, Step 20).
 */

import { MOVE_LIMITS, SPECIES_LIMITS, checkMove, checkSpecies } from "@mba/core";
import type {
  MoveError,
  MoveInput,
  OfferedMove,
  OfferedSpecies,
  SpeciesError,
  SpeciesInput,
} from "@mba/core";

import { keptUnder } from "../keeping.js";
import type { Keeping } from "../keeping.js";

/** The three numbers a monster has at level 1, in the order the editor shows them. */
export const STATS = ["maxHp", "attack", "defense"] as const;
export type Stat = (typeof STATS)[number];

/** A move in the making, in the small form. */
export interface MoveForm {
  /** The move that is being changed, or none for one that has not been kept. */
  keeping: Keeping;
  name: string;
  power: number;
}

export interface Shaping {
  /** The monster that is being changed, or none for one that has not been kept. */
  keeping: Keeping;
  name: string;
  /** The drawing it is drawn in, or null while none is chosen. */
  skinId: string | null;
  maxHp: number;
  attack: number;
  defense: number;
  /** The moves it knows, in the order they were chosen. */
  moveIds: readonly string[];
  /** How many moves the monster knew are not there to choose any more, and were left out. */
  leftOut: number;
  move: MoveForm;
}

/** A move to begin from. It has no name: one is typed before it is kept. */
export function newMove(): MoveForm {
  return { keeping: { id: null }, name: "", power: 5 };
}

/** A monster to begin from: with a name, as a new map has one, and about as strong as the ones the game begins with. */
export function newMonster(): Shaping {
  return {
    keeping: { id: null },
    name: "あたらしいモンスター",
    skinId: null,
    maxHp: 20,
    attack: 6,
    defense: 4,
    moveIds: [],
    leftOut: 0,
    move: newMove(),
  };
}

export type ShapeEvent =
  | { kind: "named"; name: string }
  | { kind: "drawn_in"; skinId: string }
  | { kind: "stat_set"; stat: Stat; value: number }
  /** A move was ticked, or unticked. */
  | { kind: "move_toggled"; moveId: string }
  /**
   * One of the player's own monsters was opened, in place of the one in
   * hand. `offered` are the moves there are to choose: what it knows and is
   * not among them is left out.
   */
  | { kind: "opened"; species: OfferedSpecies; offered: readonly string[] }
  /**
   * The moves there are to choose were read. The monster in hand may be older
   * than that: given a move that was put away while another screen was
   * looked at.
   */
  | { kind: "held_to"; offered: readonly string[] }
  /** What was in hand as this has been kept, under this id: from here on it is that monster that is changed. */
  | { kind: "kept"; saved: Keeping; id: string }
  | { kind: "started_anew" }
  /** A drawing was mended: the new one is under another id. */
  | { kind: "mended"; from: string; to: string }
  | { kind: "move_named"; name: string }
  | { kind: "move_power_set"; power: number }
  /** One of the player's own moves was opened in the small form. */
  | { kind: "move_opened"; move: OfferedMove }
  /** The move that was in the small form as this has been kept, under this id. */
  | { kind: "move_kept"; saved: Keeping; id: string }
  /** The small form was emptied, for a new move. */
  | { kind: "move_left" };

/** A whole number from nothing up to the most there may be. Nothing is what an emptied field says. */
function within(value: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(0, Math.trunc(value))) : 0;
}

/** Whether a move's box may be pressed: to untick it, or because there is room for another. */
export function canToggle({ moveIds }: Pick<Shaping, "moveIds">, moveId: string): boolean {
  return moveIds.includes(moveId) || moveIds.length < SPECIES_LIMITS.maxMoves;
}

/** The next state. When nothing changes it is the state it was given, the very object. */
export function shaped(state: Shaping, event: ShapeEvent): Shaping {
  switch (event.kind) {
    case "named":
      return { ...state, name: event.name.slice(0, SPECIES_LIMITS.maxNameLength) };
    case "drawn_in":
      return state.skinId === event.skinId ? state : { ...state, skinId: event.skinId };
    case "stat_set": {
      const value = within(event.value, SPECIES_LIMITS.maxStat);
      return state[event.stat] === value ? state : { ...state, [event.stat]: value };
    }
    case "move_toggled": {
      const { moveId } = event;
      if (state.moveIds.includes(moveId)) {
        return { ...state, moveIds: state.moveIds.filter((id) => id !== moveId) };
      }
      if (!canToggle(state, moveId)) return state;
      return { ...state, moveIds: [...state.moveIds, moveId] };
    }
    case "opened": {
      const { id, name, skinId, maxHp, attack, defense, moves } = event.species;
      const moveIds = moves.map((move) => move.id).filter((known) => event.offered.includes(known));
      return {
        keeping: { id },
        name,
        skinId,
        maxHp,
        attack,
        defense,
        moveIds,
        leftOut: moves.length - moveIds.length,
        // The small form is another thing in hand, and stays.
        move: state.move,
      };
    }
    case "held_to": {
      const moveIds = state.moveIds.filter((known) => event.offered.includes(known));
      const gone = state.moveIds.length - moveIds.length;
      return gone === 0 ? state : { ...state, moveIds, leftOut: state.leftOut + gone };
    }
    case "kept":
      return keptUnder(state, event.saved, event.id);
    case "started_anew":
      return newMonster();
    case "mended":
      // The server has seen to the monsters that are kept. Kept as it was, this one would put the old drawing back.
      return state.skinId === event.from ? { ...state, skinId: event.to } : state;
    case "move_named":
      return {
        ...state,
        move: { ...state.move, name: event.name.slice(0, MOVE_LIMITS.maxNameLength) },
      };
    case "move_power_set": {
      const power = within(event.power, MOVE_LIMITS.maxPower);
      return state.move.power === power ? state : { ...state, move: { ...state.move, power } };
    }
    case "move_opened": {
      const { id, name, power } = event.move;
      return { ...state, move: { keeping: { id }, name, power } };
    }
    case "move_kept": {
      // A move that was new is one the monster in hand knows from here on,
      // where it has room: that is what it was made for. Its id is one the
      // server has just made up, so the monster cannot know it already. One
      // that was written over is known by whoever knew it.
      const learnt = event.saved.id === null && state.moveIds.length < SPECIES_LIMITS.maxMoves;
      return {
        ...state,
        moveIds: learnt ? [...state.moveIds, event.id] : state.moveIds,
        // The form is emptied for the next one, unless something else is in it by now.
        move: state.move.keeping === event.saved ? newMove() : state.move,
      };
    }
    case "move_left":
      return { ...state, move: newMove() };
  }
}

/** The monster as it would be sent to be kept, with its name without the spaces round it. */
export function toInput({ name, skinId, maxHp, attack, defense, moveIds }: Shaping): SpeciesInput {
  return { name: name.trim(), maxHp, attack, defense, skinId: skinId ?? "", moveIds: [...moveIds] };
}

/**
 * Why the monster cannot be kept as it is, or null when it can: that no
 * drawing is chosen, and then the rules the server checks by.
 */
export function whyNotKept(state: Shaping): SpeciesError["kind"] | "no_picture" | null {
  if (state.skinId === null) return "no_picture";
  const checked = checkSpecies(toInput(state));
  return checked.ok ? null : checked.error.kind;
}

/** The move in the small form as it would be sent. */
export function toMove({ name, power }: MoveForm): MoveInput {
  return { name: name.trim(), power };
}

/** Why the move in the small form cannot be kept as it is, or null when it can. */
export function whyMoveNotKept(form: MoveForm): MoveError["kind"] | null {
  const checked = checkMove(toMove(form));
  return checked.ok ? null : checked.error.kind;
}
