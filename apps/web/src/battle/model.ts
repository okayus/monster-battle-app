/**
 * A battle as the screen follows it: what it was last told, what it has said
 * so far, and whether a move is on its way.
 *
 * Pure, like the other `model.ts` files: the screen holds one `Fight`, feeds
 * `fight` what happens, and draws what comes back. Nothing here sends a
 * request.
 *
 * And nothing here judges a battle. There is no damage formula on this side,
 * no check for "has someone fainted" and no sum of experience. Every number
 * in a `Fight` is one the server sent; this file only keeps them in order.
 *
 * What is this side's own is when the figures show it. The server plays a
 * turn in one go; `stanceOf` spreads its blows out over a second or so, one
 * after another, and that is a way of showing what happened, not a part of it.
 */

import type { BattleEvent, BattleView, Side, TurnOutcome } from "@mba/core";

import type { ApiError } from "../api.js";
import type { Stance } from "../stance.js";
import { describeEvent } from "./log.js";

export interface Fight {
  /** The battle as the server last described it. */
  battle: BattleView;
  /** This visit's turns, as text. Not stored anywhere: a reload starts it empty. */
  log: readonly string[];
  /** A move has been sent and not answered yet. */
  waiting: boolean;
  /** Why the last move was not played. It stays until another move is sent. */
  refused: ApiError | null;
  /**
   * The turn the figures are acting out: what happened in it, and when this
   * screen was told. Null until a move is played here, so a battle opened
   * halfway shows nobody striking.
   */
  acted: { events: readonly BattleEvent[]; atMs: number } | null;
}

/** A battle that has just been opened: nothing said yet, nothing on its way. */
export function opened(battle: BattleView): Fight {
  return { battle, log: [], waiting: false, refused: null, acted: null };
}

export type FightEvent =
  | { kind: "move_sent" }
  /**
   * The server played the turn. `atMs` is when the screen was told, on the
   * clock its frames are drawn by: the one `performance.now()` reads.
   */
  | { kind: "turn_played"; outcome: TurnOutcome; atMs: number }
  | { kind: "turn_refused"; error: ApiError }
  /** The battle, fetched again after the server said this screen was behind. */
  | { kind: "caught_up"; battle: BattleView };

/**
 * What to call each side in the log.
 *
 * A wild monster can be the same species as the player's, and then the log
 * would read as one monster hitting itself.
 */
export function namesOf(battle: BattleView): Record<Side, string> {
  return { player: battle.player.name, enemy: `やせいの ${battle.enemy.name}` };
}

export function fight(state: Fight, event: FightEvent): Fight {
  switch (event.kind) {
    case "move_sent":
      return { ...state, waiting: true, refused: null };
    case "turn_played": {
      const names = namesOf(state.battle);
      const said = event.outcome.events.map((happened) => describeEvent(happened, names));
      return {
        battle: event.outcome.battle,
        // Lines are only ever added at the end.
        log: [...state.log, ...said],
        waiting: false,
        refused: null,
        // The turn before is dropped, shown to its end or not: a player who
        // chooses faster than the figures move is not made to wait for them.
        acted: { events: event.outcome.events, atMs: event.atMs },
      };
    }
    case "turn_refused":
      return { ...state, waiting: false, refused: event.error };
    case "caught_up":
      // Only the battle. The log is what this screen saw happen, and the
      // turns played somewhere else are not among that.
      return { ...state, battle: event.battle };
  }
}

/**
 * Whether a refusal means this screen is behind — another tab played, or a
 * request went through twice. Then the server's version is the truth, and
 * the thing to do is to fetch it.
 */
export function isBehind(error: ApiError): boolean {
  return error.kind === "stale_turn";
}

/** Whether there are moves to choose from: the battle is still going on. */
export function isGoingOn(state: Fight): boolean {
  return state.battle.status === "ongoing";
}

// ---------------------------------------------------------------------------
// What the figures are doing
// ---------------------------------------------------------------------------

/** How long a figure takes to strike a blow. */
export const STRIKE_MS = 560;
/**
 * How far into a blow the one it lands on starts to flinch: about where the
 * strike reaches furthest.
 */
export const IMPACT_MS = 250;
/** How long a figure takes to get over a blow. */
export const FLINCH_MS = 520;
/**
 * One blow, from the first move of the one striking to the last of the one
 * struck. The next begins then.
 */
export const BLOW_MS = IMPACT_MS + FLINCH_MS;

/** Who the battle left on the ground, or null while it is going on. */
function fallenIn(battle: BattleView): Side | null {
  if (battle.status === "won") return "enemy";
  if (battle.status === "lost") return "player";
  return null;
}

/**
 * What one side's figure is doing, at a time on the clock `atMs` was read from.
 *
 * Nothing about it is kept. It is worked out from the blows of the turn and
 * the time, as often as it is asked: whether a figure is still striking is
 * not a thing the state can get wrong.
 */
export function stanceOf(state: Fight, side: Side, nowMs: number): Stance {
  // What this side has stood since: the end of the last thing it did in this
  // turn, or the start of the clock.
  let restedMs = 0;
  let blowMs = state.acted?.atMs ?? 0;
  for (const event of state.acted?.events ?? []) {
    if (event.kind !== "attack") continue;
    const striking = event.by === side;
    const fromMs = striking ? blowMs : blowMs + IMPACT_MS;
    const lengthMs = striking ? STRIKE_MS : FLINCH_MS;
    // The blows come in order, so this side has nothing to do before this one.
    if (nowMs < fromMs) return { kind: "standing", forMs: nowMs };
    if (nowMs < fromMs + lengthMs) {
      return { kind: striking ? "striking" : "flinching", phase: (nowMs - fromMs) / lengthMs };
    }
    restedMs = fromMs + lengthMs;
    blowMs += BLOW_MS;
  }
  // Every blow has been shown. Whoever the battle left on the ground has taken
  // the last of them by now, and stays down. Read from the battle and not from
  // the turn, so that a battle opened after it ended shows the same.
  const fainted = state.acted?.events.some(
    (event) => event.kind === "fainted" && event.who === side,
  );
  if (fainted && fallenIn(state.battle) !== null) return { kind: "down" };
  return { kind: "standing", forMs: nowMs - restedMs };
}
