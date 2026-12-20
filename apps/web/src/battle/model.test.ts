import { describe, expect, it } from "vitest";

import type { BattleView, TurnOutcome } from "@mba/core";
import { RIGS, poseAt } from "@mba/sprite";

import type { ApiError } from "../api.js";
import {
  BLOW_MS,
  FLINCH_MS,
  IMPACT_MS,
  STRIKE_MS,
  fight,
  isBehind,
  isGoingOn,
  namesOf,
  opened,
  stanceOf,
} from "./model.js";
import type { Fight } from "./model.js";

const BITE = { id: "bite", name: "かじる", power: 6 };

function battle(overrides: Partial<BattleView> = {}): BattleView {
  return {
    id: "battle-1",
    turn: 0,
    status: "ongoing",
    player: {
      name: "モリダマ",
      skinId: "species-moss",
      level: 2,
      hp: 24,
      maxHp: 26,
      moves: [BITE],
    },
    enemy: { name: "ヌマダマ", skinId: "species-drop", level: 1, hp: 20, maxHp: 20 },
    ...overrides,
  };
}

/** What the server says after one exchange of blows. */
function exchange(before: BattleView): TurnOutcome {
  return {
    battle: {
      ...before,
      turn: before.turn + 1,
      player: { ...before.player, hp: before.player.hp - 4 },
      enemy: { ...before.enemy, hp: before.enemy.hp - 6 },
    },
    events: [
      { kind: "attack", by: "player", move: "かじる", damage: 6 },
      { kind: "attack", by: "enemy", move: "ぶつかる", damage: 4 },
    ],
  };
}

const STALE: ApiError = { kind: "stale_turn", status: 400 };

function sent(state: Fight): Fight {
  return fight(state, { kind: "move_sent" });
}

// ---------------------------------------------------------------------------

describe("opening a battle", () => {
  it("starts with the battle as the server described it, and nothing else", () => {
    const view = battle();
    expect(opened(view)).toEqual({
      battle: view,
      log: [],
      waiting: false,
      refused: null,
      acted: null,
    });
  });
});

describe("the names in the log", () => {
  it("mark the enemy as wild, so a fight between two of a kind can be followed", () => {
    const twins = battle({ enemy: { ...battle().enemy, name: "モリダマ" } });
    expect(namesOf(twins)).toEqual({ player: "モリダマ", enemy: "やせいの モリダマ" });
  });
});

describe("sending a move", () => {
  it("waits for the answer", () => {
    expect(sent(opened(battle())).waiting).toBe(true);
  });

  it("takes down the refusal that was showing", () => {
    const refused = fight(sent(opened(battle())), { kind: "turn_refused", error: STALE });
    expect(refused.refused).toEqual(STALE);
    expect(sent(refused).refused).toBeNull();
  });

  it("leaves the battle and the log alone", () => {
    const before = fight(sent(opened(battle())), {
      kind: "turn_played",
      outcome: exchange(battle()),
      atMs: 0,
    });
    const after = sent(before);
    expect(after.battle).toBe(before.battle);
    expect(after.log).toBe(before.log);
  });
});

describe("a turn the server played", () => {
  const first = exchange(battle());
  const afterOne = () =>
    fight(sent(opened(battle())), { kind: "turn_played", outcome: first, atMs: 0 });

  it("shows the battle as the server now describes it, and stops waiting", () => {
    const state = afterOne();
    expect(state.battle).toBe(first.battle);
    expect(state.waiting).toBe(false);
    expect(state.refused).toBeNull();
  });

  it("says what happened, in the order it happened", () => {
    expect(afterOne().log).toEqual([
      "モリダマ の かじる！ やせいの ヌマダマ に 6 のダメージ",
      "やせいの ヌマダマ の ぶつかる！ モリダマ に 4 のダメージ",
    ]);
  });

  it("adds to what was said before, at the end", () => {
    const second: TurnOutcome = {
      battle: { ...first.battle, turn: 2, status: "won", enemy: { ...first.battle.enemy, hp: 0 } },
      events: [
        { kind: "attack", by: "player", move: "かじる", damage: 14 },
        { kind: "fainted", who: "enemy" },
        { kind: "exp_gained", amount: 9 },
      ],
    };
    const state = fight(sent(afterOne()), { kind: "turn_played", outcome: second, atMs: 0 });
    expect(state.log).toEqual([
      "モリダマ の かじる！ やせいの ヌマダマ に 6 のダメージ",
      "やせいの ヌマダマ の ぶつかる！ モリダマ に 4 のダメージ",
      "モリダマ の かじる！ やせいの ヌマダマ に 14 のダメージ",
      "やせいの ヌマダマ は たおれた",
      "モリダマ は 経験値を 9 手に入れた",
    ]);
    expect(isGoingOn(state)).toBe(false);
  });

  it("does not change the state it was given", () => {
    const before = sent(opened(battle()));
    const copy = structuredClone(before);
    fight(before, { kind: "turn_played", outcome: first, atMs: 0 });
    expect(before).toEqual(copy);
  });
});

describe("a turn the server refused", () => {
  const refused = () =>
    fight(sent(opened(battle())), { kind: "turn_refused", error: { kind: "network" } });

  it("says why, stops waiting, and leaves the battle and the log as they were", () => {
    const before = opened(battle());
    const state = fight(sent(before), { kind: "turn_refused", error: { kind: "network" } });
    expect(state).toEqual({ ...before, refused: { kind: "network" } });
  });

  it("leaves the moves there to be chosen again", () => {
    expect(isGoingOn(refused())).toBe(true);
    expect(refused().waiting).toBe(false);
  });

  it("means the screen is behind only when the server says the turn was already played", () => {
    expect(isBehind(STALE)).toBe(true);
    expect(isBehind({ kind: "network" })).toBe(false);
    expect(isBehind({ kind: "unknown_move", status: 400 })).toBe(false);
    expect(isBehind({ kind: "battle_over", status: 400 })).toBe(false);
  });
});

describe("catching up with the server", () => {
  it("takes the battle as it is now, and keeps what this screen saw and why it was refused", () => {
    const played = fight(sent(opened(battle())), {
      kind: "turn_played",
      outcome: exchange(battle()),
      atMs: 0,
    });
    const refused = fight(sent(played), { kind: "turn_refused", error: STALE });

    // Two more turns were played somewhere else.
    const now = battle({ turn: 3, status: "won", enemy: { ...battle().enemy, hp: 0 } });
    const state = fight(refused, { kind: "caught_up", battle: now });

    expect(state.battle).toBe(now);
    expect(state.log).toEqual(played.log);
    expect(state.refused).toEqual(STALE);
    expect(isGoingOn(state)).toBe(false);
  });
});

describe("whether there are moves to choose from", () => {
  it("is yes while the battle is going on, and no once it is won or lost", () => {
    expect(isGoingOn(opened(battle()))).toBe(true);
    expect(isGoingOn(opened(battle({ status: "won" })))).toBe(false);
    expect(isGoingOn(opened(battle({ status: "lost" })))).toBe(false);
  });
});

describe("what the figures are doing", () => {
  /** When the screen was told of the turn. Not 0, so a time cannot pass for a time since. */
  const TOLD = 5000;
  /** When the second blow of a turn begins. */
  const SECOND = TOLD + BLOW_MS;

  const exchanged = () =>
    fight(sent(opened(battle())), {
      kind: "turn_played",
      outcome: exchange(battle()),
      atMs: TOLD,
    });

  /** A turn in which the player's blow ends the battle. */
  function finishing(before: BattleView): TurnOutcome {
    return {
      battle: { ...before, turn: before.turn + 1, status: "won" },
      events: [
        { kind: "attack", by: "player", move: "かじる", damage: 20 },
        { kind: "fainted", who: "enemy" },
        { kind: "exp_gained", amount: 9 },
      ],
    };
  }

  it("stand, by the clock, in a battle nobody has played a move in yet", () => {
    const state = opened(battle());
    expect(stanceOf(state, "player", 1234)).toEqual({ kind: "standing", forMs: 1234 });
    expect(stanceOf(state, "enemy", 1234)).toEqual({ kind: "standing", forMs: 1234 });
  });

  it("go on standing while a move is on its way", () => {
    const state = sent(opened(battle()));
    expect(stanceOf(state, "player", 1234)).toEqual({ kind: "standing", forMs: 1234 });
  });

  it("has the one who struck first strike from the moment the screen is told", () => {
    const state = exchanged();
    expect(stanceOf(state, "player", TOLD)).toEqual({ kind: "striking", phase: 0 });
    expect(stanceOf(state, "player", TOLD + STRIKE_MS / 2)).toEqual({
      kind: "striking",
      phase: 0.5,
    });
  });

  it("has the one struck go on standing until the blow lands, and flinch from then", () => {
    const state = exchanged();
    expect(stanceOf(state, "enemy", TOLD + IMPACT_MS - 1)).toEqual({
      kind: "standing",
      forMs: TOLD + IMPACT_MS - 1,
    });
    expect(stanceOf(state, "enemy", TOLD + IMPACT_MS)).toEqual({ kind: "flinching", phase: 0 });
    expect(stanceOf(state, "enemy", TOLD + IMPACT_MS + FLINCH_MS / 4)).toEqual({
      kind: "flinching",
      phase: 0.25,
    });
  });

  it("stands the striker up again when the strike is over, and counts its standing from there", () => {
    const state = exchanged();
    const last = stanceOf(state, "player", TOLD + STRIKE_MS - 1);
    expect(last.kind).toBe("striking");
    expect(stanceOf(state, "player", TOLD + STRIKE_MS)).toEqual({ kind: "standing", forMs: 0 });
    expect(stanceOf(state, "player", TOLD + STRIKE_MS + 100)).toEqual({
      kind: "standing",
      forMs: 100,
    });
  });

  it("starts the second blow when the first one is got over, with the two the other way round", () => {
    const state = exchanged();
    // The end of the first blow: the one struck has just got over it.
    const before = stanceOf(state, "enemy", SECOND - 1);
    expect(before.kind).toBe("flinching");

    expect(stanceOf(state, "enemy", SECOND)).toEqual({ kind: "striking", phase: 0 });
    expect(stanceOf(state, "player", SECOND + IMPACT_MS)).toEqual({ kind: "flinching", phase: 0 });
    // Between its own strike and the answer to it, the player stands.
    expect(stanceOf(state, "player", SECOND)).toEqual({
      kind: "standing",
      forMs: BLOW_MS - STRIKE_MS,
    });
  });

  it("leaves both standing when every blow of the turn has been shown, each from when it came to rest", () => {
    const state = exchanged();
    const end = SECOND + BLOW_MS;
    expect(stanceOf(state, "player", end)).toEqual({ kind: "standing", forMs: 0 });
    expect(stanceOf(state, "enemy", end)).toEqual({
      kind: "standing",
      forMs: BLOW_MS - STRIKE_MS,
    });
    expect(stanceOf(state, "player", end + 60_000).kind).toBe("standing");
  });

  it("takes no time for what is not a blow: fainting and experience are not acted out", () => {
    const state = fight(sent(opened(battle())), {
      kind: "turn_played",
      outcome: finishing(battle()),
      atMs: TOLD,
    });
    // One blow, and then nothing more to wait for.
    expect(stanceOf(state, "player", TOLD + BLOW_MS)).toEqual({
      kind: "standing",
      forMs: BLOW_MS - STRIKE_MS,
    });
  });

  it("keeps the one brought down on its feet until it has taken the blow, and down from then on", () => {
    const state = fight(sent(opened(battle())), {
      kind: "turn_played",
      outcome: finishing(battle()),
      atMs: TOLD,
    });
    expect(stanceOf(state, "enemy", TOLD).kind).toBe("standing");
    expect(stanceOf(state, "enemy", TOLD + IMPACT_MS).kind).toBe("flinching");
    expect(stanceOf(state, "enemy", TOLD + BLOW_MS - 1).kind).toBe("flinching");
    expect(stanceOf(state, "enemy", TOLD + BLOW_MS)).toEqual({ kind: "down" });
    expect(stanceOf(state, "enemy", TOLD + 60_000)).toEqual({ kind: "down" });
    // The one who won is not.
    expect(stanceOf(state, "player", TOLD + 60_000).kind).toBe("standing");
  });

  it("shows who is down in a battle that was over when it was opened", () => {
    const won = opened(battle({ status: "won" }));
    expect(stanceOf(won, "enemy", 1234)).toEqual({ kind: "down" });
    expect(stanceOf(won, "player", 1234)).toEqual({ kind: "standing", forMs: 1234 });

    const lost = opened(battle({ status: "lost" }));
    expect(stanceOf(lost, "player", 1234)).toEqual({ kind: "down" });
    expect(stanceOf(lost, "enemy", 1234)).toEqual({ kind: "standing", forMs: 1234 });
  });

  it("drops the turn before when the next one is played, shown to its end or not", () => {
    const first = exchanged();
    const second = fight(sent(first), {
      kind: "turn_played",
      outcome: exchange(first.battle),
      // The player's strike of the first turn is not over yet.
      atMs: TOLD + 100,
    });
    expect(stanceOf(second, "player", TOLD + 100)).toEqual({ kind: "striking", phase: 0 });
    expect(stanceOf(second, "enemy", TOLD + 100 + IMPACT_MS)).toEqual({
      kind: "flinching",
      phase: 0,
    });
    // Two blows and no more: the first turn's are not shown again after them.
    expect(stanceOf(second, "player", TOLD + 100 + 2 * BLOW_MS).kind).toBe("standing");
  });

  it("keeps acting out the turn this screen played while it waits, is refused, or catches up", () => {
    const played = exchanged();
    const at = TOLD + STRIKE_MS / 2;
    const striking = { kind: "striking", phase: 0.5 };
    expect(stanceOf(sent(played), "player", at)).toEqual(striking);

    const refused = fight(sent(played), { kind: "turn_refused", error: STALE });
    expect(stanceOf(refused, "player", at)).toEqual(striking);

    const caughtUp = fight(refused, { kind: "caught_up", battle: battle({ turn: 3 }) });
    expect(stanceOf(caughtUp, "player", at)).toEqual(striking);
  });

  it("lands a blow when the strike reaches furthest, whichever rig strikes it", () => {
    for (const rig of Object.values(RIGS)) {
      const root = rig.parts.find((part) => part.parent === null);
      if (root === undefined) throw new Error("the rig has no part that carries the rest");
      const [x, y] = root.pivot;
      // How far forward the part that carries the rest is, a hundred times through the strike.
      const reach = Array.from({ length: 101 }, (_, i) => {
        const [a = 1, , c = 0, , e = 0] = poseAt(rig, "attack", i / 100).get(root.slot) ?? [];
        return a * x + c * y + e;
      });
      const furthest = reach.indexOf(Math.max(...reach)) / 100;
      expect(Math.abs(furthest - IMPACT_MS / STRIKE_MS)).toBeLessThan(0.05);
    }
  });

  it("shows a frame from just before the screen was told as it was: still standing", () => {
    // A frame's time is when the frame began, which can be before the answer arrived in it.
    const state = exchanged();
    expect(stanceOf(state, "player", TOLD - 5)).toEqual({ kind: "standing", forMs: TOLD - 5 });
  });
});
