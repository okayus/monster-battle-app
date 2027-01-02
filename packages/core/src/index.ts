/**
 * Pure domain logic — no I/O, no framework, no DOM. Shared by the API and the
 * browser so that a move or a battle resolves identically on both sides.
 *
 * Convention (same as the rest of this workspace): no hand-written `class`
 * declarations, and fallible functions return a `Result` value instead of
 * throwing, so failures stay values you can pattern-match.
 *
 * See docs/01-architecture.md for why this package may not import anything.
 */

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

// ---------------------------------------------------------------------------
// Maps and movement
// ---------------------------------------------------------------------------

/**
 * Tile kinds a map is built from. The names themselves are the stored tile
 * ids: a map holds these strings, not numbers that would only mean something
 * next to this array (and would silently change meaning if it were reordered).
 */
export const TILE_KINDS = ["path", "grass", "tree", "water"] as const;
export type TileKind = (typeof TILE_KINDS)[number];

/**
 * Whether each kind can be walked on. Derived from the kind, never stored: a
 * map that could mark one particular tree as walkable would need rules of its
 * own to keep that sane.
 *
 * A Record rather than a list of walkable kinds, so that adding a kind without
 * deciding this is a type error.
 */
const WALKABLE: Record<TileKind, boolean> = {
  path: true,
  grass: true,
  tree: false,
  water: false,
};

export function isWalkable(kind: TileKind): boolean {
  return WALKABLE[kind];
}

export interface Position {
  x: number;
  y: number;
}

export type Direction = "up" | "down" | "left" | "right";

/** One step in each direction. y grows downwards, like rows on a screen. */
const DELTAS: Record<Direction, Position> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * The grid that the movement rules read.
 *
 * `tiles` is flat and row-major: `width * height` entries, with the tile at
 * (x, y) stored at `tiles[y * width + x]`.
 *
 * Flat rather than an array of rows, because rows can disagree about their
 * length and a flat array cannot. With `width` stated once, a ragged map has
 * no way to be written down.
 */
export interface TileMap {
  width: number;
  height: number;
  tiles: readonly TileKind[];
}

/**
 * A way out of a map: a player who steps onto `at` can go to `to`.
 *
 * One way only. A door that can be walked through in both directions is two
 * exits, one on each map.
 */
export interface MapExit {
  at: Position;
  to: { mapId: string; position: Position };
}

/** Master data for one map: the grid, plus what it takes to put a player on it. */
export interface GameMap extends TileMap {
  id: string;
  name: string;
  /** Where a player with no save starts. Always a tile that can be stood on. */
  spawn: Position;
  /** The ways out of this map. At most one per tile. */
  exits: MapExit[];
}

/** Where a player is. This is what `/api/save` reads and writes. */
export interface SaveData {
  mapId: string;
  position: Position;
}

/**
 * The tile at a position, or undefined if the position is not on the map.
 *
 * The bounds check is what keeps a flat array honest. Without it, x = width
 * would quietly read the first tile of the next row, and a player could walk
 * off the right edge and reappear on the left.
 */
export function tileAt(map: TileMap, at: Position): TileKind | undefined {
  if (!Number.isInteger(at.x) || !Number.isInteger(at.y)) return undefined;
  if (at.x < 0 || at.y < 0 || at.x >= map.width || at.y >= map.height) return undefined;
  return map.tiles[at.y * map.width + at.x];
}

/**
 * Whether a player may be at this position: it is on the map, and the tile
 * there is walkable. The API asks this before it stores a position, and
 * `step` asks it before it moves — the same rule, which is the point of
 * keeping it here.
 */
export function canStandOn(map: TileMap, at: Position): boolean {
  const kind = tileAt(map, at);
  return kind !== undefined && isWalkable(kind);
}

/**
 * The exit on the tile at this position, if there is one. The browser asks
 * this to know when the player is standing on a way out; the server asks it,
 * about the position it has stored, before it lets anyone through.
 */
export function exitAt(map: Pick<GameMap, "exits">, at: Position): MapExit | undefined {
  return map.exits.find((exit) => exit.at.x === at.x && exit.at.y === at.y);
}

/**
 * Applies one step of movement. Returns the new position, or `from` itself —
 * the same object — when the way is blocked by a tile or by the edge of the
 * map, so a caller can tell "did not move" with `===`.
 */
export function step(from: Position, dir: Direction, map: TileMap): Position {
  const delta = DELTAS[dir];
  const to = { x: from.x + delta.x, y: from.y + delta.y };
  return canStandOn(map, to) ? to : from;
}

const DIRECTIONS: readonly Direction[] = ["up", "down", "left", "right"];

/**
 * Whether a player standing on `from` could walk to `to`: both can be stood
 * on, and some chain of steps leads from the one to the other.
 *
 * The server asks this before it stores a position
 * (docs/04-api-design.md). It does not ask how many steps the walk takes, or
 * how long it took — only whether there is one. A row of trees with no gap in
 * it is then a wall for a request as well, and not just for the arrow keys.
 *
 * Every step is taken with `step`, the function a player moves with, so "can
 * walk there" cannot come to mean something walking does not do.
 */
export function canWalkTo(map: TileMap, from: Position, to: Position): boolean {
  if (!canStandOn(map, from) || !canStandOn(map, to)) return false;

  const indexOf = (at: Position) => at.y * map.width + at.x;
  const goal = indexOf(to);

  // A flood fill outwards from `from`. Each tile is visited once at most, and
  // a map has a few hundred of them (MAP_LIMITS).
  const reached = new Set([indexOf(from)]);
  const frontier = [from];
  for (let at = frontier.pop(); at !== undefined; at = frontier.pop()) {
    if (indexOf(at) === goal) return true;
    for (const dir of DIRECTIONS) {
      const next = step(at, dir, map);
      if (reached.has(indexOf(next))) continue;
      reached.add(indexOf(next));
      frontier.push(next);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Randomness
//
// Nothing in this package draws a random number. Every function that needs one
// takes it as an argument — a "roll" in [0, 1), the range Math.random() gives —
// and the caller decides where it comes from. On the server that is the real
// generator; in a test it is whatever number makes the case under test happen.
// ---------------------------------------------------------------------------

/**
 * Pulls a roll back into [0, 1]. A roll from outside that range (or NaN) can
 * then skew a result, but it cannot break one.
 */
function clamp01(roll: number): number {
  if (!(roll > 0)) return 0; // also catches NaN
  return roll > 1 ? 1 : roll;
}

/** Picks one of `items`, each equally likely. Undefined only when there are none. */
function pick<T>(items: readonly T[], roll: number): T | undefined {
  const index = Math.floor(clamp01(roll) * items.length);
  return items[Math.min(items.length - 1, index)];
}

export interface Weighted<T> {
  value: T;
  weight: number;
}

/**
 * Picks one entry, each with a chance proportional to its weight. Entries with
 * no weight (zero, negative, not a number) are never picked; undefined when
 * that leaves nothing to pick from.
 */
export function pickWeighted<T>(entries: readonly Weighted<T>[], roll: number): T | undefined {
  const weightOf = (entry: Weighted<T>) =>
    Number.isFinite(entry.weight) && entry.weight > 0 ? entry.weight : 0;

  let total = 0;
  for (const entry of entries) total += weightOf(entry);
  if (total === 0) return undefined;

  // Lay every weight end to end; the roll is a point on that line.
  let remaining = clamp01(roll) * total;
  let last: T | undefined;
  for (const entry of entries) {
    const weight = weightOf(entry);
    if (weight === 0) continue;
    if (remaining < weight) return entry.value;
    remaining -= weight;
    last = entry.value;
  }
  // The very end of the line (a roll of exactly 1) belongs to the last entry.
  return last;
}

// ---------------------------------------------------------------------------
// Encounters
// ---------------------------------------------------------------------------

/**
 * Whether wild monsters live on each kind of tile. Like walkability, this is
 * derived from the kind and not stored on the map, so the same tile array
 * answers "what is drawn here", "can I walk here" and "can I be attacked here".
 */
const WILD: Record<TileKind, boolean> = {
  path: false,
  grass: true,
  tree: false,
  water: false,
};

export function hasWildMonsters(kind: TileKind): boolean {
  return WILD[kind];
}

// ---------------------------------------------------------------------------
// Monsters (master data lives in the DB; these are the runtime shapes)
// ---------------------------------------------------------------------------

export interface Move {
  id: string;
  name: string;
  power: number;
}

/**
 * Immutable master data for a monster kind. The three numbers are what a
 * monster of this kind has at level 1; `statAt` says what they grow into.
 */
export interface Species {
  id: string;
  name: string;
  maxHp: number;
  attack: number;
  defense: number;
  /** Which skin to draw. The art itself is never part of master data. */
  skinId: string;
  moves: Move[];
}

/**
 * A monster a player owns: a species, and what has become of it — which is
 * two numbers, and neither of them is one a screen shows. Its level and its
 * health are worked out from these each time they are needed (`grown`).
 */
export interface OwnedMonster {
  id: string;
  species: Species;
  nickname: string | null;
  /** Experience earned so far. */
  exp: number;
  /** Health lost and not yet got back. */
  damage: number;
}

// ---------------------------------------------------------------------------
// Growth
//
// How a monster's stored numbers become the ones on screen. The curve is here,
// in code, and not in the database: it is the author's to change, with a
// deploy, and it then holds for every monster at once. Nothing derived from it
// is stored, so there is nothing to go back and correct when it changes.
// ---------------------------------------------------------------------------

export const GROWTH = {
  /** The level a monster stops at. */
  maxLevel: 50,
} as const;

/** The experience at which a level begins. Level 1 begins with none. */
export function expToReach(level: number): number {
  const levelsUp = level - 1;
  return 10 * levelsUp * levelsUp;
}

/**
 * The level of a monster with this much experience: always at least 1, never
 * more than the top level, whatever number it is handed. "A level is 1 or
 * more" is therefore not something anyone has to check — there is no stored
 * level that could be 0.
 */
export function levelOf(exp: number): number {
  let level = 1;
  // Counting up, with whole numbers only. NaN is not >= anything, so it stays at 1.
  while (level < GROWTH.maxLevel && exp >= expToReach(level + 1)) level++;
  return level;
}

/** One of a species' numbers as it is at a level: a tenth of it more for each level gained. */
export function statAt(base: number, level: number): number {
  return base + Math.floor((base * (level - 1)) / 10);
}

/** A monster's numbers as they are right now. */
export interface Grown {
  level: number;
  maxHp: number;
  hp: number;
  attack: number;
  defense: number;
}

/**
 * Works out what a stored monster is right now.
 *
 * Health is what is left of the most it could be, and it is held to both
 * ends. It cannot exceed the maximum, because it is the maximum less
 * something. And outside a battle it is never 0: a lost battle ends with the
 * monster restored (`settle`), so the only way down to nothing is a species
 * whose health was lowered, by an edit, below the damage one of its monsters
 * had already taken — and that monster is left standing, on 1.
 */
export function grown(monster: Pick<OwnedMonster, "species" | "exp" | "damage">): Grown {
  const level = levelOf(monster.exp);
  const maxHp = statAt(monster.species.maxHp, level);
  const left = maxHp - monster.damage;
  return {
    level,
    maxHp,
    // Written this way round so that NaN, too, comes out as 1.
    hp: left >= 1 ? Math.min(maxHp, left) : 1,
    attack: statAt(monster.species.attack, level),
    defense: statAt(monster.species.defense, level),
  };
}

/** A player's monster as the screens need it. */
export interface MonsterView {
  id: string;
  name: string;
  skinId: string;
  level: number;
  exp: number;
  /** The experience at which the next level begins, or null at the top level. */
  nextLevelAt: number | null;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  moves: Move[];
  /**
   * The battle this monster is in the middle of, or null. While there is one,
   * the health above is what it went in with: what it has left is in the
   * battle, and comes back here when the battle ends.
   */
  battleId: string | null;
}

/** Fresh copies, so that what is handed out cannot be used to edit what it came from. */
function copyMoves(moves: readonly Move[]): Move[] {
  return moves.map((move) => ({ id: move.id, name: move.name, power: move.power }));
}

export function viewMonster(monster: OwnedMonster, battleId: string | null): MonsterView {
  const now = grown(monster);
  return {
    id: monster.id,
    name: monster.nickname ?? monster.species.name,
    skinId: monster.species.skinId,
    level: now.level,
    exp: monster.exp,
    nextLevelAt: now.level < GROWTH.maxLevel ? expToReach(now.level + 1) : null,
    hp: now.hp,
    maxHp: now.maxHp,
    attack: now.attack,
    defense: now.defense,
    moves: copyMoves(monster.species.moves),
    battleId,
  };
}

// ---------------------------------------------------------------------------
// Battle
// ---------------------------------------------------------------------------

/**
 * One side of a battle.
 *
 * A snapshot, taken when the battle starts: the numbers are copied out of the
 * species instead of referring to it. A battle in progress therefore keeps the
 * stats it began with, even if the master data is edited halfway through.
 */
export interface Combatant {
  name: string;
  skinId: string;
  /** Shown beside the name. The numbers below are already the ones for this level. */
  level: number;
  maxHp: number;
  hp: number;
  attack: number;
  defense: number;
  moves: Move[];
}

/** A wild monster: its species as it is at level 1, at full health. */
export function wildCombatant(species: Species): Combatant {
  return {
    name: species.name,
    skinId: species.skinId,
    level: 1,
    maxHp: species.maxHp,
    hp: species.maxHp,
    attack: species.attack,
    defense: species.defense,
    moves: copyMoves(species.moves),
  };
}

/**
 * A player's monster as it goes into a battle: grown to its level, and with
 * the health it has left — not the health it could have. What one battle
 * took, the next one starts without.
 */
export function combatantOf(monster: OwnedMonster): Combatant {
  const now = grown(monster);
  return {
    name: monster.nickname ?? monster.species.name,
    skinId: monster.species.skinId,
    level: now.level,
    maxHp: now.maxHp,
    hp: now.hp,
    attack: now.attack,
    defense: now.defense,
    moves: copyMoves(monster.species.moves),
  };
}

/** The weakest a hit can land, as a fraction of the strongest. */
const MIN_SPREAD = 0.85;

/**
 * Damage for one attack.
 *
 * Pure: `variance` is a roll the caller drew. 0 gives the weakest hit (85% of
 * the full damage) and anything just under 1 gives the strongest.
 */
export function calcDamage(
  attacker: Pick<Combatant, "attack">,
  defender: Pick<Combatant, "defense">,
  move: Pick<Move, "power">,
  variance: number,
): number {
  // A defense of zero would divide by zero, so anything below 1 counts as 1.
  const base = (move.power * attacker.attack) / Math.max(1, defender.defense);
  const spread = MIN_SPREAD + (1 - MIN_SPREAD) * clamp01(variance);
  const damage = Math.floor(base * spread);
  // Every hit lands for at least 1, which is what guarantees a battle ends.
  // Written this way round so that NaN, too, comes out as 1.
  return damage >= 1 ? damage : 1;
}

export type Side = "player" | "enemy";

export type BattleStatus = "ongoing" | "won" | "lost";

/**
 * A battle at one stage of its life. The stage is in the type.
 *
 * That is what lets the rules below say, in their signatures, which stage they
 * are for: `playTurn` takes a battle that is still going on, `settle` one that
 * is over. Handing either the wrong one is not a mistake to be caught and
 * reported while the program runs — it does not compile.
 */
export interface Battle<S extends BattleStatus> {
  /**
   * How many turns have been played. The client sends this back with each
   * move, which is how the server tells a move for *this* turn from the same
   * request arriving twice.
   */
  turn: number;
  status: S;
  player: Combatant;
  enemy: Combatant;
}

export type OngoingBattle = Battle<"ongoing">;
export type FinishedBattle = Battle<"won"> | Battle<"lost">;

/**
 * A battle at whatever stage it happens to be: what is stored, and what is
 * read back. To do anything with one that depends on the stage, look at
 * `status` first — after `if (state.status !== "ongoing") …`, the compiler
 * knows which of the two it is holding, and so that check is made exactly
 * once, where the battle comes in.
 */
export type BattleState = OngoingBattle | FinishedBattle;

export function startBattle(player: Combatant, enemy: Combatant): OngoingBattle {
  return { turn: 0, status: "ongoing", player, enemy };
}

/** Every random number one turn can need. Each is a roll in [0, 1). */
export interface TurnRolls {
  /** How hard the player's attack lands. */
  playerVariance: number;
  /** Which of its moves the enemy uses. */
  enemyMove: number;
  /** How hard the enemy's attack lands. */
  enemyVariance: number;
}

/**
 * What happened during a turn, in order. The screen turns these into text.
 *
 * The first two come out of the turn itself (`playTurn`). The last two come
 * after a turn that won the battle, out of what the win left the player's
 * monster with (`settle`).
 */
export type BattleEvent =
  | { kind: "attack"; by: Side; move: string; damage: number }
  | { kind: "fainted"; who: Side }
  | { kind: "exp_gained"; amount: number }
  | { kind: "level_up"; level: number };

/**
 * The one way a turn can be refused. "The battle is over" is not among them:
 * a battle that is over cannot be passed to `playTurn` at all.
 */
export type BattleError = { kind: "unknown_move"; moveId: string };

function hit(target: Combatant, damage: number): Combatant {
  return { ...target, hp: Math.max(0, target.hp - damage) };
}

/**
 * Plays one turn: the player's move, then — if it is still standing — the
 * enemy's reply. Returns a new state; the one passed in is not changed.
 *
 * This is the whole judgement of a battle, and it lives here so that the
 * server can run it. The browser never decides how much damage was done or who
 * won; it sends a move id and is told what happened.
 */
export function playTurn(
  state: OngoingBattle,
  moveId: string,
  rolls: TurnRolls,
): Result<{ state: BattleState; events: BattleEvent[] }, BattleError> {
  const move = state.player.moves.find((candidate) => candidate.id === moveId);
  if (move === undefined) return err({ kind: "unknown_move", moveId });

  const turn = state.turn + 1;
  const events: BattleEvent[] = [];

  const dealt = calcDamage(state.player, state.enemy, move, rolls.playerVariance);
  const enemy = hit(state.enemy, dealt);
  events.push({ kind: "attack", by: "player", move: move.name, damage: dealt });
  if (enemy.hp === 0) {
    events.push({ kind: "fainted", who: "enemy" });
    return ok({ state: { turn, status: "won", player: state.player, enemy }, events });
  }

  // An enemy with no moves has nothing to answer with, and the turn just ends.
  const reply = pick(enemy.moves, rolls.enemyMove);
  if (reply === undefined) {
    return ok({ state: { turn, status: "ongoing", player: state.player, enemy }, events });
  }

  const taken = calcDamage(enemy, state.player, reply, rolls.enemyVariance);
  const player = hit(state.player, taken);
  events.push({ kind: "attack", by: "enemy", move: reply.name, damage: taken });
  if (player.hp === 0) {
    events.push({ kind: "fainted", who: "player" });
    return ok({ state: { turn, status: "lost", player, enemy }, events });
  }

  return ok({ state: { turn, status: "ongoing", player, enemy }, events });
}

// ---------------------------------------------------------------------------
// What a battle leaves behind
// ---------------------------------------------------------------------------

/**
 * The experience a win is worth: more for an enemy that was sturdier and hit
 * harder. Worked out from the numbers the enemy fought with — the snapshot in
 * the battle — so no species has to say what beating it is worth, and an edit
 * to the species halfway through a battle does not change what that battle
 * pays.
 */
export function expFor(enemy: Pick<Combatant, "maxHp" | "attack" | "defense">): number {
  const worth = Math.floor((enemy.maxHp + enemy.attack + enemy.defense) / 4);
  // Written this way round so that NaN, too, comes out as 1.
  return worth >= 1 ? worth : 1;
}

/** What a finished battle leaves its monster with, and what there is to tell the player. */
export interface Settlement {
  /** The two numbers to store. */
  exp: number;
  damage: number;
  /** In the order they happened. Appended to the events of the turn that ended the battle. */
  events: BattleEvent[];
}

/**
 * What becomes of the player's monster when a battle is over. Only a battle
 * that is over can be settled: while one is still going there is nothing to
 * settle yet, and no way to ask.
 *
 * Won: it earns experience, and keeps the damage it took. What it has left is
 * what it starts its next battle with.
 *
 * Lost: it earns nothing, and is restored to full health. This is the only
 * way health comes back. (Where the *player* ends up after losing is not a
 * rule about monsters, and is decided by whoever calls this.)
 *
 * Pure, like `playTurn`: it returns the numbers to store and changes nothing.
 * The caller writes them down in the same breath as the battle itself, so a
 * battle cannot be over without having been settled, or settled twice.
 */
export function settle(monster: Pick<OwnedMonster, "exp">, state: FinishedBattle): Settlement {
  if (state.status === "lost") return { exp: monster.exp, damage: 0, events: [] };

  // Experience stops where the top level begins, so the stored number has a
  // ceiling too. A win never takes any away, even from a monster that is
  // somehow already past it.
  const most = expToReach(GROWTH.maxLevel);
  const exp = Math.max(monster.exp, Math.min(most, monster.exp + expFor(state.enemy)));

  const events: BattleEvent[] = [];
  if (exp > monster.exp) events.push({ kind: "exp_gained", amount: exp - monster.exp });
  const level = levelOf(exp);
  if (level > levelOf(monster.exp)) events.push({ kind: "level_up", level });

  // The damage is counted against the health the monster went in with a
  // maximum of. If the win took it up a level, that maximum has just grown,
  // and the health it has left grows by as much.
  return { exp, damage: state.player.maxHp - state.player.hp, events };
}

// ---------------------------------------------------------------------------
// What the browser is shown
// ---------------------------------------------------------------------------

export interface CombatantView {
  name: string;
  skinId: string;
  level: number;
  hp: number;
  maxHp: number;
}

/**
 * A battle as the screen needs it — which is less than the server knows.
 * Attack, defense and the enemy's moves stay behind: nothing on the screen
 * shows them, and what is not sent cannot be read out of a network tab.
 */
export interface BattleView {
  id: string;
  turn: number;
  status: BattleStatus;
  player: CombatantView & { moves: Move[] };
  enemy: CombatantView;
}

function viewCombatant(combatant: Combatant): CombatantView {
  return {
    name: combatant.name,
    skinId: combatant.skinId,
    level: combatant.level,
    hp: combatant.hp,
    maxHp: combatant.maxHp,
  };
}

export function viewBattle(id: string, state: BattleState): BattleView {
  return {
    id,
    turn: state.turn,
    status: state.status,
    player: { ...viewCombatant(state.player), moves: copyMoves(state.player.moves) },
    enemy: viewCombatant(state.enemy),
  };
}

/** What `POST /api/battles/:id/turn` answers with. */
export interface TurnOutcome {
  battle: BattleView;
  events: BattleEvent[];
}

// ---------------------------------------------------------------------------
// Master data rules
//
// What the admin API asks before it stores a move, a species or a map. The split is
// the one docs/04-api-design.md draws: whether a field is a number at all is
// a question of shape, answered by the API with a schema; whether that number
// makes sense in the game is a rule, and the rules are here, where the admin
// screen can read the same limits it is about to be held to.
// ---------------------------------------------------------------------------

declare const checked: unique symbol;

/**
 * A value that satisfies the game's rules: what one of the `check…` functions
 * below handed back, and nothing else.
 *
 * To the running program it is the value itself. The mark exists only in the
 * type, and only a cast can put it there — and the casts are the last lines
 * of those functions. So a function that asks for a `Checked<SpeciesInput>`
 * cannot be handed one that merely has the right shape: that is a type error.
 *
 * It is the second of the three checks a piece of master data goes through
 * (shape, rules, references: docs/04-api-design.md). The first has no mark,
 * because a body of the wrong shape does not get to be a `SpeciesInput` at
 * all. The third is marked by the API, which is the one that can look things
 * up (`Resolved`). Whatever stores master data asks for the marks, so the
 * order of the checks is not something a caller has to remember.
 */
export type Checked<T> = T & { readonly [checked]: true };

/** True for a name with something in it and no more than `max` characters. */
function isName(name: string, max: number): boolean {
  return name.trim().length > 0 && name.length <= max;
}

function isIntBetween(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

export const MOVE_LIMITS = {
  maxNameLength: 32,
  /** Upper bound for a move's power. The lower bound is 1. */
  maxPower: 999,
} as const;

/** What is submitted for a move: by an admin, for one of the game's, and by a player, for one of their own. */
export interface MoveInput {
  name: string;
  power: number;
}

export type MoveError = { kind: "bad_name" } | { kind: "bad_power"; power: number };

/** The rules a move has to satisfy. */
export function checkMove(input: MoveInput): Result<Checked<MoveInput>, MoveError> {
  if (!isName(input.name, MOVE_LIMITS.maxNameLength)) return err({ kind: "bad_name" });
  // A power of zero is not a weak move. Every hit lands for at least 1
  // (`calcDamage`), so it would be a move that does the same whoever uses it
  // on whomever — a number that says nothing.
  if (!isIntBetween(input.power, 1, MOVE_LIMITS.maxPower)) {
    return err({ kind: "bad_power", power: input.power });
  }
  return ok(input as Checked<MoveInput>);
}

export const SPECIES_LIMITS = {
  maxNameLength: 32,
  /** Upper bound for max HP, attack and defense. The lower bound is 1. */
  maxStat: 999,
  maxMoves: 4,
} as const;

/**
 * What is submitted for a species: by an admin, for one of the game's, and by
 * a player, for one of their own. Moves and the skin are named by id.
 */
export interface SpeciesInput {
  name: string;
  maxHp: number;
  attack: number;
  defense: number;
  skinId: string;
  moveIds: string[];
}

export type SpeciesError =
  | { kind: "bad_name" }
  | { kind: "bad_stat"; stat: "maxHp" | "attack" | "defense"; value: number }
  /** A species needs at least one move, or it has no turn to take. */
  | { kind: "bad_move_count"; got: number }
  | { kind: "duplicate_move"; moveId: string };

/**
 * The rules a species has to satisfy. Whether its skin and moves exist is not
 * decided here: that depends on what is in the database, which this package
 * cannot see.
 */
export function checkSpecies(input: SpeciesInput): Result<Checked<SpeciesInput>, SpeciesError> {
  if (!isName(input.name, SPECIES_LIMITS.maxNameLength)) return err({ kind: "bad_name" });

  for (const stat of ["maxHp", "attack", "defense"] as const) {
    // A stat of zero is not a weak monster, it is a broken one: zero health
    // has already fainted, and zero defense divides by zero.
    if (!isIntBetween(input[stat], 1, SPECIES_LIMITS.maxStat)) {
      return err({ kind: "bad_stat", stat, value: input[stat] });
    }
  }

  if (input.moveIds.length < 1 || input.moveIds.length > SPECIES_LIMITS.maxMoves) {
    return err({ kind: "bad_move_count", got: input.moveIds.length });
  }
  const seen = new Set<string>();
  for (const moveId of input.moveIds) {
    if (seen.has(moveId)) return err({ kind: "duplicate_move", moveId });
    seen.add(moveId);
  }
  return ok(input as Checked<SpeciesInput>);
}

export const MAP_LIMITS = {
  maxNameLength: 32,
  maxWidth: 32,
  maxHeight: 32,
  /** Upper bound for an encounter weight. The lower bound is 1. */
  maxWeight: 100,
  maxExits: 16,
} as const;

/** One line of "who turns up on this map": a species and its weight. */
export interface Encounter {
  speciesId: string;
  weight: number;
}

/** What an admin submits for a map. */
export interface MapInput {
  name: string;
  width: number;
  height: number;
  tiles: TileKind[];
  spawn: Position;
  encounters: Encounter[];
  exits: MapExit[];
}

/** A map as the admin screen edits it: the grid, who turns up on it, and whether it is in use. */
export interface AdminMap extends GameMap {
  encounters: Encounter[];
  retired: boolean;
}

export type MapError =
  | { kind: "bad_name" }
  | { kind: "bad_size"; width: number; height: number }
  | { kind: "bad_tile_count"; got: number; expected: number }
  /** The spawn has to be a tile a player can stand on, or a new game starts stuck. */
  | { kind: "bad_spawn"; spawn: Position }
  | { kind: "bad_weight"; speciesId: string; weight: number }
  | { kind: "duplicate_encounter"; speciesId: string }
  | { kind: "too_many_exits"; got: number; max: number }
  /**
   * An exit has to be on a tile a player can step onto, or nobody can take
   * it. On a map somebody made it is not where a player comes in, either.
   */
  | { kind: "bad_exit"; at: Position }
  /** Two exits on one tile would leave it to chance which one is taken. */
  | { kind: "duplicate_exit"; at: Position };

/**
 * What every map is held to, whoever made it: a name, a size, as many tiles
 * as that comes to, somewhere to start, and weights that say something.
 */
function groundError(
  input: TileMap & { name: string; spawn: Position; encounters: readonly Encounter[] },
): MapError | undefined {
  if (!isName(input.name, MAP_LIMITS.maxNameLength)) return { kind: "bad_name" };

  const { width, height } = input;
  if (
    !isIntBetween(width, 1, MAP_LIMITS.maxWidth) ||
    !isIntBetween(height, 1, MAP_LIMITS.maxHeight)
  ) {
    return { kind: "bad_size", width, height };
  }
  if (input.tiles.length !== width * height) {
    return { kind: "bad_tile_count", got: input.tiles.length, expected: width * height };
  }
  if (!canStandOn(input, input.spawn)) return { kind: "bad_spawn", spawn: input.spawn };

  const seen = new Set<string>();
  for (const { speciesId, weight } of input.encounters) {
    if (!isIntBetween(weight, 1, MAP_LIMITS.maxWeight)) {
      return { kind: "bad_weight", speciesId, weight };
    }
    if (seen.has(speciesId)) return { kind: "duplicate_encounter", speciesId };
    seen.add(speciesId);
  }
  return undefined;
}

/**
 * The rules a map has to satisfy. As with species, whether the species it
 * names exist is left to the caller — and so is where its exits lead: whether
 * the map on the other side exists, and whether the tile there can be stood
 * on, depends on that other map.
 */
export function checkMap(input: MapInput): Result<Checked<MapInput>, MapError> {
  const ground = groundError(input);
  if (ground !== undefined) return err(ground);

  if (input.exits.length > MAP_LIMITS.maxExits) {
    return err({ kind: "too_many_exits", got: input.exits.length, max: MAP_LIMITS.maxExits });
  }
  const taken = new Set<string>();
  for (const { at } of input.exits) {
    if (!canStandOn(input, at)) return err({ kind: "bad_exit", at });
    const tile = `${at.x},${at.y}`;
    if (taken.has(tile)) return err({ kind: "duplicate_exit", at });
    taken.add(tile);
  }
  return ok(input as Checked<MapInput>);
}

// ---------------------------------------------------------------------------
// Maps that are made
//
// A map somebody made is walked on as the ones that come with the game are,
// by the same `step`. What it does not have is exits that say where they
// lead. It has a place to start and, if its maker put one down, a way out,
// and where those lead follows from where the map is in the work it is lined
// up in (`waysOf`). So a map points at no other map: it is made by itself,
// and put before or after any other.
// ---------------------------------------------------------------------------

/** A map somebody made, as it is walked on. */
export interface MadeMap extends TileMap {
  name: string;
  /** Where a player comes in. Always a tile that can be stood on. */
  spawn: Position;
  /** The way out, on a map that has one: a tile that can be stood on, and not the one a player comes in on. */
  exit?: Position;
}

/** A map as it is made and kept: the map, and who turns up in its grass. */
export interface MapDesign extends MadeMap {
  encounters: Encounter[];
}

/** A map that was kept, as whoever made it opens it again. */
export interface KeptMap extends MapDesign {
  id: string;
  /** True if the player asking made it: it is theirs to mend. */
  mine: boolean;
}

/** A map by its name. The tiles stay out of a list. */
export interface MapSummary {
  id: string;
  name: string;
}

/**
 * A monster there is for a player to choose: to put in the grass of a map,
 * and to give to whoever plays a work. Those are the ones that come with the
 * game and are in use, and the ones the player asking made.
 *
 * It comes with what it is like in a battle. Whoever made one opens it from
 * this list to change it.
 */
export interface OfferedSpecies extends Species {
  /** True if the player asking made it: it is theirs to change. */
  mine: boolean;
}

/** A move there is for a player to give a monster of theirs, on the same terms. */
export interface OfferedMove extends Move {
  /** True if the player asking made it: it is theirs to change. */
  mine: boolean;
}

function samePlace(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

/**
 * The rules a map somebody made has to satisfy before it is kept: those of
 * any map, and of its way out, that a player can step onto it, and that it is
 * not where they come in. That tile is the way back (`waysOf`), and one tile
 * leads one way.
 */
export function checkMadeMap(input: MapDesign): Result<Checked<MapDesign>, MapError> {
  const ground = groundError(input);
  if (ground !== undefined) return err(ground);

  const { exit, spawn } = input;
  if (exit !== undefined && (!canStandOn(input, exit) || samePlace(exit, spawn))) {
    return err({ kind: "bad_exit", at: exit });
  }
  return ok(input as Checked<MapDesign>);
}

/** Where a way out of a map leads: back to the map before it, on to the next, or out of the work at its end. */
export type WayKind = "back" | "on" | "goal";

export interface Way {
  at: Position;
  leads: WayKind;
}

/**
 * The ways out of a map, as the `place`-th of the `count` maps of a work,
 * from 0.
 *
 * Where a player comes in is the way back, on every map but the first. The
 * way out leads on, and out of the work from the last map. The server asks
 * this about the position it has stored before it lets anyone through, and
 * the browser asks it to know what to draw and when to ask: the same answer,
 * which is the point of keeping it here.
 */
export function waysOf(map: Pick<MadeMap, "spawn" | "exit">, place: number, count: number): Way[] {
  const ways: Way[] = [];
  if (place > 0) ways.push({ at: map.spawn, leads: "back" });
  if (map.exit !== undefined) {
    ways.push({ at: map.exit, leads: place < count - 1 ? "on" : "goal" });
  }
  return ways;
}

/** The way out on the tile at this position, if there is one. */
export function wayAt(ways: readonly Way[], at: Position): Way | undefined {
  return ways.find((way) => samePlace(way.at, at));
}

/** A skin, as much of it as a list needs: enough to name it and say whose it is. */
export interface SkinSummary {
  id: string;
  name: string;
  /** Null for the skins that ship with the game. */
  ownerId: string | null;
  retired: boolean;
}

// ---------------------------------------------------------------------------
// Retiring
//
// Master data and skins are never deleted: saves, looks and owned monsters
// refer to them (docs/03-data-model.md). What can be done instead is to
// retire one — it stops being offered, and what already uses it keeps working
// as far as it can. These are the shapes the admin API speaks in.
// ---------------------------------------------------------------------------

/** A move as the admin screens list it. */
export interface AdminMove extends Move {
  retired: boolean;
}

/** A species as the admin screens list it. */
export interface AdminSpecies extends Species {
  retired: boolean;
}

/** Something that stands in the way of retiring or restoring, named so an admin can go and fix it. */
export interface MasterReference {
  kind: "species" | "move" | "map" | "skin";
  id: string;
  name: string;
}

export type RetireError =
  /** Master data that is still in use refers to it. `by` says which. */
  | { kind: "in_use"; by: MasterReference[] }
  /** It cannot come back while it refers to something that is retired. `on` says what. */
  | { kind: "depends_on_retired"; on: MasterReference[] }
  /** The game falls back to this one when something else is retired, so it has to stay. */
  | { kind: "protected" };

/**
 * Something somebody made, as the lists that everybody is shown have it.
 * Whose it is has been narrowed to what a list says of it: other users' ids
 * stay on the server.
 */
export interface Listed {
  id: string;
  name: string;
  /** True if the player asking made it. Nobody else can change it. */
  mine: boolean;
  /** What whoever made it is called. Null for what comes with the game. */
  maker: string | null;
}

/** A skin as a player's wardrobe lists it. */
export type WearableSkin = Listed;

// ---------------------------------------------------------------------------
// Stages
//
// A stage is seen from the side: a player runs along it and jumps. It is not a
// map, which is seen from above and walked a tile at a time.
//
// One function moves a stage on, by a step of a fixed length, and it reads
// neither a clock nor a random number. What was held down on each step decides
// everything, so a run can be replayed from its inputs, here or on a server.
// The world it works on is numbers, booleans and names and nothing else, so
// two worlds can be compared, and one can be written down as JSON.
// ---------------------------------------------------------------------------

/** What a square of a stage is made of. The names are the stored ids, as a map's are. */
export const STAGE_TILE_KINDS = ["empty", "ground", "block", "star", "spike", "door"] as const;
export type StageTileKind = (typeof STAGE_TILE_KINDS)[number];

/** Whether each kind stops a body. A Record, for the reason `WALKABLE` is one. */
const SOLID: Record<StageTileKind, boolean> = {
  empty: false,
  ground: true,
  block: true,
  // A star is taken by going through it, and a spike hurts whoever is in it.
  star: false,
  spike: false,
  // For as long as it is shut (`solidAt`).
  door: true,
};

/**
 * `tiles` is flat and row-major, like a map's and for the same reason: the
 * square at (x, y) is `tiles[y * width + x]`.
 *
 * Where a run starts and ends are positions beside the squares, not kinds of
 * square. A stage with two starts, or with none, then has no way to be
 * written down.
 */
export interface Stage {
  width: number;
  height: number;
  tiles: readonly StageTileKind[];
  /** The square the player starts in, with their soles on its bottom edge. */
  start: Position;
  /** The square that ends the run for a player who touches it. */
  goal: Position;
  /**
   * The square each enemy starts in, with its soles on the bottom edge. An
   * enemy is not a kind of square either: it walks away from where it was put.
   */
  enemies: readonly Position[];
  /**
   * Who stands on the stage to be talked to, on a stage that has somebody.
   * Not a kind of square, and nothing a step looks at: a friend does not
   * walk, is not run into, and does not hurt.
   */
  friend?: StageFriend;
}

/** Somebody on a stage who talks: where they stand, and what they say. */
export interface StageFriend {
  /** The square the friend stands in, with their soles on its bottom edge. */
  at: Position;
  /** What is said when the player talks to them. It is the friend's: a stage without one has none. */
  script: readonly TalkLine[];
}

/** What the square in a column and a row is made of. Outside the stage there is nothing. */
function kindAt(stage: Stage, column: number, row: number): StageTileKind {
  if (column < 0 || column >= stage.width || row < 0 || row >= stage.height) return "empty";
  return stage.tiles[row * stage.width + column] ?? "empty";
}

/**
 * Whether the square in a column and a row stops a body, with the doors of
 * the stage open or shut. All of them are one or the other.
 *
 * Past the left and the right edge everything does, so a stage has walls at
 * its sides. Above the top and below the bottom nothing does: a jump may
 * leave the picture, and a pit is a way out of the stage.
 */
function solidAt(stage: Stage, open: boolean, column: number, row: number): boolean {
  if (column < 0 || column >= stage.width) return true;
  const kind = kindAt(stage, column, row);
  return SOLID[kind] && !(open && kind === "door");
}

/** How long one step is. A screen draws a frame less often than this, and steps as often as it takes. */
export const STAGE_STEP_SECONDS = 1 / 120;

/**
 * How a player and an enemy move. Lengths are in tiles, times in seconds, and
 * the four counts in steps.
 *
 * They are here and not in a stage, so that a stage cannot be made easier or
 * harder by anything but its squares and what is put on them.
 */
export const STAGE_PHYSICS = {
  /** The fastest a player runs. */
  run: 7.5,
  /** How fast a run picks up, on the ground and in the air. */
  accel: 55,
  airAccel: 34,
  /** How fast a run dies away on the ground once nothing is held. Turning round adds it to `accel`. */
  friction: 60,
  gravity: 56,
  /** The speed a jump leaves the ground at. It rises `jump² / (2 × gravity)`: 3.3 tiles. */
  jump: 19.2,
  /** The speed a jump is cut down to when the button is let go on the way up. */
  cut: 7,
  maxFall: 24,
  /**
   * What `coyote` is on the ground. Each step off it takes one away, and a
   * jump is still taken while any is left: for 11 steps after a ledge.
   */
  coyote: 12,
  /**
   * What `buffer` is on the step the button goes down. Each step after takes
   * one away, and the jump is taken on the first of them that has ground to
   * take it from: up to 14 steps later.
   */
  buffer: 15,
  /** How fast an enemy walks. */
  enemy: 1.7,
  /**
   * The speed a player leaves an enemy at, having come down on it. Letting go
   * of the button cuts it as it cuts a jump, so it is higher with the button held.
   */
  bounce: 14.4,
  /** The speeds a player is thrown at by what hurts them: away from it, and up. */
  knockBack: 6.5,
  knockUp: 11,
  /**
   * What `stunned` is on the step a player is hurt. Each step after takes one
   * away, and while any is left the player neither steers nor jumps: for 36 steps.
   */
  stun: 36,
  /**
   * What `invincible` is on that step. Each step after takes one away, and
   * nothing hurts the player while any is left: again on the 156th step.
   */
  invincible: 156,
} as const;

/** The room a body takes up: `halfWidth` to each side of the middle, and `height` up from the soles. */
interface Box {
  readonly halfWidth: number;
  readonly height: number;
}

/**
 * The room a player takes up. One box for every player, whatever they wear,
 * so that a stage is as hard for one drawing as for another.
 */
export const PLAYER_BOX = { halfWidth: 0.3, height: 1.6 } as const;

/** The room an enemy takes up: one box for every enemy, for the reason a player has one. */
export const ENEMY_BOX = { halfWidth: 0.4, height: 0.8 } as const;

/** How many times a player can be hurt in one run: the hearts it starts with. */
export const STAGE_HEARTS = 3;

/**
 * How far inside its own edge a body is taken to end. A body that stands
 * exactly on the top of a square is then not also in that square, and one that
 * has been pushed out of a wall is not found in it again on the next step.
 */
const EDGE = 1e-4;

/**
 * The part of its square in which a spike hurts: from `top` of the way down
 * to the bottom, and not the outer `inset` at either side. What is in the
 * square's upper half, or only brushes its side, has not touched the points.
 */
const SPIKE = { inset: 0.12, top: 0.5 } as const;

/** How far past its own side an enemy looks at the ground it is about to walk onto. */
const LOOK_AHEAD = 0.05;

export type Facing = "left" | "right";

export interface StagePlayer {
  /** The middle of the body, in tiles from the left edge of the stage. */
  x: number;
  /** The soles, in tiles from the top edge. y grows downwards, as on a map. */
  y: number;
  /** Tiles a second. A positive `vy` is a fall. */
  vx: number;
  vy: number;
  /** Whether the last step ended with the soles on something. */
  grounded: boolean;
  facing: Facing;
  /** See `STAGE_PHYSICS.coyote`. */
  coyote: number;
  /** See `STAGE_PHYSICS.buffer`. */
  buffer: number;
  /** Whether the jump button was down on the last step. A jump is asked for by its going down. */
  held: boolean;
  /**
   * How far the player has gone along the ground, in tiles, either way. A
   * screen takes the place in a stride from it, so that the feet keep pace
   * with the ground whatever the speed.
   */
  walked: number;
  /** See `STAGE_PHYSICS.stun`. */
  stunned: number;
  /** See `STAGE_PHYSICS.invincible`. */
  invincible: number;
}

export interface StageEnemy {
  /**
   * Which of the stage's enemies this is: its place in `stage.enemies`. The
   * others come and go around it, and it is still told apart by this.
   */
  id: number;
  /** The middle of the body and the soles, as a player's. */
  x: number;
  y: number;
  vy: number;
  /** The way it is walking. */
  facing: Facing;
}

export type StageStatus = "playing" | "cleared" | "lost";

/** A run through a stage at one point of it. The status is in the type, as a battle's is. */
export interface StageWorld<S extends StageStatus> {
  status: S;
  /** How many steps have been taken. */
  steps: number;
  player: StagePlayer;
  /** Where a player who falls out of the stage is put back: the last place they stood. */
  safe: Position;
  /** How many more times the player can be hurt. A run with none left is lost. */
  hearts: number;
  /**
   * The stars taken so far, in the order they were taken: each is where its
   * square is in `stage.tiles`. How many have been taken is how long this is.
   */
  taken: readonly number[];
  /** The enemies that are still walking, in the order the stage has them. */
  enemies: readonly StageEnemy[];
  /**
   * What the run has been given in talks, in the order it was given. No step
   * gives anything or takes it away: a run has what it was given until it is
   * started over.
   */
  flags: readonly TalkFlag[];
}

export type PlayingWorld = StageWorld<"playing">;
export type ClearedWorld = StageWorld<"cleared">;
export type LostWorld = StageWorld<"lost">;

/** A run at whatever point it is. Look at `status` before stepping it, as with `BattleState`. */
export type AnyStageWorld = PlayingWorld | ClearedWorld | LostWorld;

/** Whether the run has been given the key. The doors of its stage, all of them, are then open. */
export function hasKey({ flags }: Pick<AnyStageWorld, "flags">): boolean {
  return flags.includes("key");
}

/** What is held down during a step. */
export interface StageInput {
  left: boolean;
  right: boolean;
  jump: boolean;
}

/**
 * A run at its beginning. `flags` is what it begins with: nothing, unless
 * the stage is played after another one, in a work (`carriedFlags`).
 */
export function startStage(stage: Stage, flags: readonly TalkFlag[] = []): PlayingWorld {
  const x = stage.start.x + 0.5;
  const y = stage.start.y + 1;
  return {
    status: "playing",
    steps: 0,
    player: {
      x,
      y,
      vx: 0,
      vy: 0,
      grounded: solidAt(stage, hasKey({ flags }), stage.start.x, stage.start.y + 1),
      facing: "right",
      coyote: 0,
      buffer: 0,
      held: false,
      walked: 0,
      stunned: 0,
      invincible: 0,
    },
    safe: { x, y },
    hearts: STAGE_HEARTS,
    taken: [],
    enemies: stage.enemies.map((square, id) => ({
      id,
      x: square.x + 0.5,
      y: square.y + 1,
      vy: 0,
      // Every other one sets off the other way, so that two put side by side part.
      facing: id % 2 === 0 ? "left" : "right",
    })),
    flags,
  };
}

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/**
 * A body after one step at its speed, stopped by whatever is solid: along the
 * ground first, then up or down. Whether it came to rest on something is
 * worked out here and nowhere else, on every step, by letting it fall.
 */
function carried(body: Body, box: Box, stage: Stage, open: boolean): Body & { grounded: boolean } {
  const { halfWidth, height } = box;
  let { x, y, vx, vy } = body;

  if (vx !== 0) {
    x += vx * STAGE_STEP_SECONDS;
    const top = Math.floor(y - height + EDGE);
    const bottom = Math.floor(y - EDGE);
    const column = Math.floor(vx > 0 ? x + halfWidth : x - halfWidth);
    for (let row = top; row <= bottom; row++) {
      if (!solidAt(stage, open, column, row)) continue;
      x = vx > 0 ? column - halfWidth - EDGE : column + 1 + halfWidth + EDGE;
      vx = 0;
      break;
    }
  }

  y += vy * STAGE_STEP_SECONDS;
  let grounded = false;
  const left = Math.floor(x - halfWidth + EDGE);
  const right = Math.floor(x + halfWidth - EDGE);
  const row = Math.floor(vy >= 0 ? y : y - height);
  for (let column = left; column <= right; column++) {
    if (!solidAt(stage, open, column, row)) continue;
    if (vy >= 0) {
      y = row;
      grounded = true;
    } else {
      y = row + 1 + height + EDGE;
    }
    vy = 0;
    break;
  }

  return { x, y, vx, vy, grounded };
}

/**
 * An enemy one step later. It walks the way it faces and turns round at
 * whatever would stop it or drop it: something solid, the end of what it
 * stands on, a spike. A door is solid to it for as long as it is to the
 * player. It knows nothing of the player.
 */
function walkedOn(enemy: StageEnemy, stage: Stage, open: boolean): StageEnemy {
  const P = STAGE_PHYSICS;
  const way = enemy.facing === "right" ? 1 : -1;
  const body = carried(
    {
      x: enemy.x,
      y: enemy.y,
      vx: way * P.enemy,
      vy: Math.min(P.maxFall, enemy.vy + P.gravity * STAGE_STEP_SECONDS),
    },
    ENEMY_BOX,
    stage,
    open,
  );

  // Stopped, it has walked into something. On the ground, it looks at the
  // square its front is about to be over. In the air it only falls.
  let turns = body.vx === 0;
  if (!turns && body.grounded) {
    const ahead = Math.floor(body.x + way * (ENEMY_BOX.halfWidth + LOOK_AHEAD));
    const under = Math.floor(body.y + EDGE);
    turns = !solidAt(stage, open, ahead, under) || kindAt(stage, ahead, under - 1) === "spike";
  }
  const back: Facing = enemy.facing === "right" ? "left" : "right";
  return { id: enemy.id, x: body.x, y: body.y, vy: body.vy, facing: turns ? back : enemy.facing };
}

/** A player and the hearts they have, while a step works out what has hurt them. */
interface Hurt {
  player: StagePlayer;
  hearts: number;
}

/**
 * After something has hurt the player: a heart fewer, and thrown away from it
 * and up. A player nothing can hurt yet comes back as they were, so whatever
 * hurts first on a step is all that hurts on it.
 */
function hurt({ player, hearts }: Hurt, away: -1 | 1): Hurt {
  if (player.invincible > 0) return { player, hearts };
  const P = STAGE_PHYSICS;
  return {
    hearts: hearts - 1,
    player: {
      ...player,
      vx: away * P.knockBack,
      vy: -P.knockUp,
      grounded: false,
      stunned: P.stun,
      invincible: P.invincible,
    },
  };
}

/**
 * The world one step later.
 *
 * It takes a run that is still going on: one that has been cleared or lost
 * has no next step, and handing it one does not compile. The world it is
 * given is left as it was, and the next one is a new value.
 *
 * How a jump feels is all in here. A screen says what is held and knows
 * nothing of the rest: that the height of a jump follows how long the button
 * is held, that a jump is still taken just after a ledge, and that one asked
 * for just before landing is taken on landing.
 *
 * Nothing is said of what happened on the step. A star that was taken, a
 * heart that was lost and an enemy that is gone are all read off the world.
 */
export function stepStage(world: PlayingWorld, input: StageInput, stage: Stage): AnyStageWorld {
  const P = STAGE_PHYSICS;
  const dt = STAGE_STEP_SECONDS;
  const was = world.player;
  const open = hasKey(world);

  // Thrown by what hurt them, a player steers nothing until it wears off.
  const stunned = was.stunned > 0;
  const want = stunned ? 0 : (input.right ? 1 : 0) - (input.left ? 1 : 0);
  let vx = was.vx;
  if (want !== 0) {
    const turning = was.grounded && was.vx * want < 0;
    const push = (was.grounded ? P.accel : P.airAccel) + (turning ? P.friction : 0);
    vx = Math.min(P.run, Math.max(-P.run, was.vx + want * push * dt));
  } else if (was.grounded) {
    const drag = P.friction * dt;
    vx = Math.abs(was.vx) <= drag ? 0 : was.vx - Math.sign(was.vx) * drag;
  }

  let coyote = was.grounded ? P.coyote : Math.max(0, was.coyote - 1);
  let buffer = input.jump && !was.held ? P.buffer : Math.max(0, was.buffer - 1);
  let vy = was.vy;
  if (buffer > 0 && coyote > 0 && !stunned) {
    vy = -P.jump;
    // Both are spent, so that one press is one jump and one ledge is one jump.
    buffer = 0;
    coyote = 0;
  }
  // Not while stunned: the button is not what threw them up.
  if (!input.jump && !stunned && vy < -P.cut) vy = -P.cut;
  vy = Math.min(P.maxFall, vy + P.gravity * dt);

  const body = carried({ x: was.x, y: was.y, vx, vy }, PLAYER_BOX, stage, open);
  const moved: StagePlayer = {
    ...body,
    facing: want > 0 ? "right" : want < 0 ? "left" : was.facing,
    coyote,
    buffer,
    held: input.jump,
    walked: body.grounded ? was.walked + Math.abs(body.vx) * dt : was.walked,
    stunned: Math.max(0, was.stunned - 1),
    invincible: Math.max(0, was.invincible - 1),
  };
  const steps = world.steps + 1;
  const { halfWidth, height } = PLAYER_BOX;

  // Somewhere to be put back to is a square with ground right under the
  // middle of the body. On the lip of a ledge the middle is already past it.
  // Not among spikes, and not where they were thrown or put back a moment ago.
  // Nor on a door, which may be open by the time they are put back.
  const middle = Math.floor(body.x);
  const under = Math.floor(body.y + EDGE);
  const standsOnIt =
    body.grounded &&
    moved.invincible === 0 &&
    solidAt(stage, true, middle, under) &&
    kindAt(stage, middle, under - 1) !== "spike";
  const safe = standsOnIt ? { x: middle + 0.5, y: body.y } : world.safe;

  const enemies = world.enemies
    .map((enemy) => walkedOn(enemy, stage, open))
    // One that has fallen out of the stage is gone. Nothing puts an enemy back.
    .filter((enemy) => enemy.y - ENEMY_BOX.height <= stage.height + 2);

  // The squares the body is in, and what they are made of.
  const squares: { column: number; row: number; kind: StageTileKind }[] = [];
  for (let row = Math.floor(body.y - height); row <= Math.floor(body.y - EDGE); row++) {
    for (
      let column = Math.floor(body.x - halfWidth);
      column <= Math.floor(body.x + halfWidth);
      column++
    ) {
      squares.push({ column, row, kind: kindAt(stage, column, row) });
    }
  }

  // The same list for as long as no star is taken, so that whoever draws the
  // stars can tell by looking at it whether there is anything to draw again.
  let taken = world.taken;
  for (const { column, row, kind } of squares) {
    const at = row * stage.width + column;
    if (kind === "star" && !taken.includes(at)) taken = [...taken, at];
  }

  const { flags } = world;
  const { goal } = stage;
  const touchesGoal =
    body.x + halfWidth > goal.x &&
    body.x - halfWidth < goal.x + 1 &&
    body.y > goal.y &&
    body.y - height < goal.y + 1;
  // Before anything can hurt: a run that reaches the goal is cleared, whatever else is there.
  if (touchesGoal) {
    const { hearts } = world;
    return { status: "cleared", steps, player: moved, safe, hearts, taken, enemies, flags };
  }

  let now: Hurt = { player: moved, hearts: world.hearts };

  for (const { column, row, kind } of squares) {
    const inThePoints =
      kind === "spike" &&
      body.x + halfWidth > column + SPIKE.inset &&
      body.x - halfWidth < column + 1 - SPIKE.inset &&
      body.y > row + SPIKE.top;
    if (!inThePoints) continue;
    // Back the way they came, or, standing still, back from the way they face.
    const { vx: along, facing } = now.player;
    now = hurt(now, along > 0 ? -1 : along < 0 ? 1 : facing === "right" ? -1 : 1);
  }

  const walking: StageEnemy[] = [];
  for (const enemy of enemies) {
    const { player } = now;
    const touching =
      Math.abs(player.x - enemy.x) < halfWidth + ENEMY_BOX.halfWidth &&
      player.y > enemy.y - ENEMY_BOX.height &&
      player.y - height < enemy.y;
    // Come down on, with the soles no lower than its middle when the step began: the enemy is gone.
    if (touching && vy > 0 && was.y <= enemy.y - ENEMY_BOX.height / 2) {
      // No jump off the ledge they left a moment ago: the bounce is the jump.
      now = {
        hearts: now.hearts,
        player: { ...player, vy: -P.bounce, grounded: false, coyote: 0 },
      };
      continue;
    }
    walking.push(enemy);
    if (touching) now = hurt(now, player.x < enemy.x ? -1 : 1);
  }

  // The head is more than a tile below the bottom of the stage. A fall costs
  // a heart whatever else is going on, and then it is back to where they last stood.
  const fell = body.y - height > stage.height + 1;
  const hearts = fell ? now.hearts - 1 : now.hearts;
  if (hearts <= 0) {
    const { player } = now;
    return { status: "lost", steps, player, safe, hearts: 0, taken, enemies: walking, flags };
  }
  const player: StagePlayer = fell
    ? {
        ...now.player,
        x: safe.x,
        y: safe.y,
        vx: 0,
        vy: 0,
        // On the ground: `safe` is only ever the top of a square that is solid.
        grounded: true,
        stunned: 0,
        invincible: P.invincible,
      }
    : now.player;
  return { status: "playing", steps, player, safe, hearts, taken, enemies: walking, flags };
}

// ---------------------------------------------------------------------------
// Talk
//
// What is said when a player talks to somebody: a script, and how one is read.
//
// A script is written as lines within lines. A question holds its answers,
// and each answer the lines that come after it. To be read, it is laid out
// flat first: a list in which every entry is something to show, something to
// give, or a jump to an entry further on. Where the reading has got to is
// then one number, and what comes next is a function of the list, that
// number, and what has been given so far.
//
// A jump only ever goes forwards. So a reading ends, whatever is answered:
// a script that goes round and round has no way to be written down.
//
// Nothing here knows what a stage is. Whoever reads a script says when a
// talk begins, and what stands still while it goes on. They keep what was
// given as well, and hand it back in the next time.
// ---------------------------------------------------------------------------

/** Who says a line. The names are the stored ids, as a square's kind is. */
export const TALK_SPEAKERS = ["friend", "me"] as const;
export type TalkSpeaker = (typeof TALK_SPEAKERS)[number];

/**
 * What a talk can leave behind it, by the stored id. The key is a thing the
 * player then has. The other two are marks: all they do is have a script say
 * something else from then on.
 */
export const TALK_FLAGS = ["key", "flag-1", "flag-2"] as const;
export type TalkFlag = (typeof TALK_FLAGS)[number];

/** One of the things there are to answer to a question, and what is said after it. */
export interface TalkAnswer {
  text: string;
  /** The lines that follow this answer. After them the talk goes on with what is under the question. */
  after: readonly TalkLine[];
}

/** A line of a script: something that is said, a question with its answers, something given, or a choice. */
export type TalkLine =
  | { kind: "say"; who: TalkSpeaker; text: string }
  | { kind: "ask"; who: TalkSpeaker; text: string; answers: readonly TalkAnswer[] }
  | { kind: "give"; flag: TalkFlag }
  /** `yes` is read where the flag has been given by the time the talk comes to it, and `no` where it has not. */
  | { kind: "if"; flag: TalkFlag; yes: readonly TalkLine[]; no: readonly TalkLine[] };

/**
 * An entry of a script that was laid out flat. `to` is a place in the list:
 * the entry an answer goes on from, or the one a jump lands on.
 */
export type TalkOp =
  | { op: "say"; who: TalkSpeaker; text: string }
  | {
      op: "ask";
      who: TalkSpeaker;
      text: string;
      answers: readonly { readonly text: string; readonly to: number }[];
    }
  | { op: "give"; flag: TalkFlag }
  /** A jump that is taken where the flag has not been given. */
  | { op: "unless"; flag: TalkFlag; to: number }
  | { op: "jump"; to: number };

/**
 * A script laid out flat, to be read by `startTalk` and what goes on from it.
 *
 * A question is followed by the lines of each of its answers in turn. Each
 * run of them ends in a jump over the rest, to whatever is under the
 * question. A choice is followed by its two runs of lines, and the first of
 * them ends in a jump over the second. The end of the list is the end of the
 * talk.
 *
 * What this returns is kept nowhere. It takes about a microsecond to make,
 * and a list that was kept would go on being read the old way after this
 * function had changed (docs/05-roadmap.md, Step 18).
 */
export function compileTalk(script: readonly TalkLine[]): readonly TalkOp[] {
  const ops: TalkOp[] = [];
  const lay = (lines: readonly TalkLine[]): void => {
    for (const line of lines) {
      switch (line.kind) {
        case "say":
          ops.push({ op: "say", who: line.who, text: line.text });
          break;
        case "give":
          ops.push({ op: "give", flag: line.flag });
          break;
        case "if": {
          const choice = { op: "unless" as const, flag: line.flag, to: 0 };
          ops.push(choice);
          lay(line.yes);
          const out = { op: "jump" as const, to: 0 };
          ops.push(out);
          choice.to = ops.length;
          lay(line.no);
          out.to = ops.length;
          break;
        }
        case "ask": {
          const answers: { text: string; to: number }[] = [];
          const ways: { op: "jump"; to: number }[] = [];
          ops.push({ op: "ask", who: line.who, text: line.text, answers });
          for (const answer of line.answers) {
            answers.push({ text: answer.text, to: ops.length });
            lay(answer.after);
            const out = { op: "jump" as const, to: 0 };
            ops.push(out);
            ways.push(out);
          }
          // Where they land is known once every answer has been laid out: after the last of them.
          for (const out of ways) out.to = ops.length;
          break;
        }
      }
    }
  };
  lay(script);
  return ops;
}

export type TalkPhase = "saying" | "asking" | "given" | "over";

/** A line is on show. The talk goes on from it when the player is ready. */
export interface TalkSaying {
  phase: "saying";
  /** Where the reading is: the place in the list of what is on show. */
  at: number;
  who: TalkSpeaker;
  text: string;
}

/** A question is on show, and the talk waits at it for one of its answers. */
export interface TalkAsking {
  phase: "asking";
  at: number;
  who: TalkSpeaker;
  text: string;
  /** What there is to answer, in the order the script has it. An answer is picked by its place here. */
  answers: readonly string[];
}

/**
 * The key has been given, and that is on show. A mark that is given is not
 * shown: it is between a script and itself.
 */
export interface TalkGiven {
  phase: "given";
  at: number;
  flag: "key";
}

/** Nothing is left to say. */
export interface TalkOver {
  phase: "over";
}

/**
 * A talk at one point of it. The phase is in the type, as a battle's status
 * is: only a question can be answered, only what is not one can be gone on
 * from, and a talk that is over can be neither.
 */
export type Talk = TalkSaying | TalkAsking | TalkGiven | TalkOver;

/** What a reading comes to: the talk as it then stands, and all that has been given by then. */
export interface TalkReading {
  talk: Talk;
  /** The very list that was handed in, for as long as nothing is added to it. */
  flags: readonly TalkFlag[];
}

/** From one place of the list to the first thing there is to show, and what is given on the way. */
function readTalk(ops: readonly TalkOp[], from: number, given: readonly TalkFlag[]): TalkReading {
  let at = from;
  let flags = given;
  // Every jump goes forwards, so no reading looks at more entries than there
  // are. A list that was not made by `compileTalk` is held to that as well.
  for (let looked = 0; looked < ops.length; looked++) {
    const op = ops[at];
    if (op === undefined) break;
    switch (op.op) {
      case "say":
        return { talk: { phase: "saying", at, who: op.who, text: op.text }, flags };
      case "ask": {
        const answers = op.answers.map((answer) => answer.text);
        return { talk: { phase: "asking", at, who: op.who, text: op.text, answers }, flags };
      }
      case "give":
        if (!flags.includes(op.flag)) flags = [...flags, op.flag];
        if (op.flag === "key") return { talk: { phase: "given", at, flag: op.flag }, flags };
        at += 1;
        break;
      case "unless":
        at = flags.includes(op.flag) ? at + 1 : op.to;
        break;
      case "jump":
        at = op.to;
        break;
    }
  }
  return { talk: { phase: "over" }, flags };
}

/**
 * The talk at the first thing there is to show. A script with nothing to
 * show is over as it begins, and may have given something all the same.
 */
export function startTalk(ops: readonly TalkOp[], flags: readonly TalkFlag[]): TalkReading {
  return readTalk(ops, 0, flags);
}

/** The talk after what is on show, which is not a question: at the next thing there is to show, or over. */
export function nextTalk(
  ops: readonly TalkOp[],
  talk: TalkSaying | TalkGiven,
  flags: readonly TalkFlag[],
): TalkReading {
  return readTalk(ops, talk.at + 1, flags);
}

/**
 * The talk after the question on show was answered, by an answer's place
 * among its answers. For a place with no answer in it the talk is where it
 * was: the value that was handed in, the very object.
 */
export function answerTalk(
  ops: readonly TalkOp[],
  talk: TalkAsking,
  answer: number,
  flags: readonly TalkFlag[],
): TalkReading {
  const op = ops[talk.at];
  const to = op?.op === "ask" ? op.answers[answer]?.to : undefined;
  return to === undefined ? { talk, flags } : readTalk(ops, to, flags);
}

export const TALK_LIMITS = {
  /** What a line or a question may be long: it is shown whole, in one balloon. */
  maxTextLength: 60,
  /**
   * What an answer may be long. It is a button, and as many as three of them
   * go under a question. With sixty characters on each, the balloon was taller
   * than the stage in a window as narrow as a phone's (docs/05-roadmap.md,
   * Step 18).
   */
  maxAnswerLength: 30,
  /**
   * How many lines a script may have, counting each answer as a line of its
   * own. Counted that way, the largest script there can be is about 13 KB;
   * counting only lines, it would be 34 KB.
   */
  maxLines: 60,
  /** How deep a question or a choice may be among others: one inside two others is the deepest. */
  maxDepth: 3,
  minAnswers: 2,
  maxAnswers: 3,
} as const;

/** What is wrong with a script. `line` counts lines as the limit does, from 1, in the order they are read. */
export type TalkError =
  /** A line or an answer that says nothing, or more than fits. What it is made of is not looked at. */
  | { kind: "bad_talk_text"; line: number }
  | { kind: "too_many_talk_lines"; max: number }
  | { kind: "talk_too_deep"; max: number }
  | { kind: "bad_talk_answers"; line: number; got: number };

/**
 * The first thing that is wrong with a script, in the order it is read, or
 * undefined for a script that may be kept.
 *
 * It stops at the first line too many and goes no deeper than the limit, so
 * what it does is bounded by the limits and not by what it was handed.
 */
function checkTalk(script: readonly TalkLine[]): TalkError | undefined {
  const { maxTextLength, maxAnswerLength, maxLines, maxDepth, minAnswers, maxAnswers } =
    TALK_LIMITS;
  let lines = 0;
  /** Counts a line or an answer. */
  const counted = (): TalkError | undefined => {
    lines++;
    return lines > maxLines ? { kind: "too_many_talk_lines", max: maxLines } : undefined;
  };
  /** Counts one that says something, and looks at what it says. */
  const said = (text: string, longest: number): TalkError | undefined =>
    counted() ?? (isName(text, longest) ? undefined : { kind: "bad_talk_text", line: lines });
  const read = (list: readonly TalkLine[], depth: number): TalkError | undefined => {
    for (const line of list) {
      const says = line.kind === "say" || line.kind === "ask";
      const wrong = says ? said(line.text, maxTextLength) : counted();
      if (wrong !== undefined) return wrong;
      if (line.kind === "say" || line.kind === "give") continue;

      if (depth >= maxDepth) return { kind: "talk_too_deep", max: maxDepth };
      if (line.kind === "if") {
        const inside = read(line.yes, depth + 1) ?? read(line.no, depth + 1);
        if (inside !== undefined) return inside;
        continue;
      }
      const got = line.answers.length;
      if (got < minAnswers || got > maxAnswers) {
        return { kind: "bad_talk_answers", line: lines, got };
      }
      for (const answer of line.answers) {
        const inside = said(answer.text, maxAnswerLength) ?? read(answer.after, depth + 1);
        if (inside !== undefined) return inside;
      }
    }
    return undefined;
  };
  return read(script, 0);
}

// ---------------------------------------------------------------------------
// Stages that are made
//
// What the API asks before it keeps a stage somebody made. The split is the
// one master data has: whether a square is one of the kinds there are is a
// question of shape, and whether the stage can be played is a rule, here.
//
// The rules ask for little: a stage that passes can be started, and nothing
// is in the way of the first step. Whether it can be finished is left to
// whoever made it, who can try it.
// ---------------------------------------------------------------------------

export const STAGE_LIMITS = {
  maxNameLength: 32,
  /** Twice the width of the stage that comes with the game. */
  maxWidth: 128,
  /** All of a stage's height is on screen at once: no taller than the view is wide. */
  maxHeight: 16,
  /** As many as were seen to move at once, before any of this was written (docs/05-roadmap.md, Step 17). */
  maxEnemies: 100,
} as const;

/** A stage as it is made and kept: the stage, and what it is called. */
export interface StageDesign extends Stage {
  name: string;
}

/**
 * The id the stage that comes with the game is read by. A stage that was made
 * is given a random id, and this is not one of those.
 */
export const SAMPLE_STAGE_ID = "sample";

/** A stage that can be read by its id: one that was made, or the one that comes with the game. */
export interface KeptStage extends StageDesign {
  id: string;
  /** True if the player asking made it: it is theirs to mend. */
  mine: boolean;
}

/** A stage by its name. The squares stay out of a list: whoever plays a stage asks for it by id. */
export interface StageSummary {
  id: string;
  name: string;
}

export type StageError =
  | { kind: "bad_name" }
  | { kind: "bad_size"; width: number; height: number }
  | { kind: "bad_tile_count"; got: number; expected: number }
  /** A run has to start in the stage, with nothing in the squares the player is in. */
  | { kind: "bad_start"; start: Position }
  /** The goal has to be in an empty square of the stage, and not where the run starts. */
  | { kind: "bad_goal"; goal: Position }
  | { kind: "too_many_enemies"; got: number; max: number }
  /** An enemy has to be in an empty square of the stage, and not where the run starts or ends. */
  | { kind: "bad_enemy"; at: Position }
  /** Two enemies in one square would walk as one. */
  | { kind: "duplicate_enemy"; at: Position }
  /** A friend has to be in an empty square of the stage, and not where the run starts or ends or an enemy starts. */
  | { kind: "bad_friend"; at: Position }
  /** What the friend says has to be a script that may be kept. */
  | TalkError;

/**
 * The squares a player is in when a run starts: the one they stand in and,
 * the body being taller than a square, the one above it. The upper one may be
 * above the top of the stage.
 */
export function startSquares(start: Position): Position[] {
  const squares: Position[] = [];
  for (let up = 0; up < Math.ceil(PLAYER_BOX.height); up++) {
    squares.push({ x: start.x, y: start.y - up });
  }
  return squares;
}

/**
 * The rules a stage has to satisfy before it is kept.
 *
 * What is put on a stage (the start, the goal, each enemy and the friend) is
 * in an empty square, and no two of them in the same one. So a run does not
 * start inside the ground, or already at the goal, or with an enemy in the
 * player.
 */
export function checkStage(input: StageDesign): Result<Checked<StageDesign>, StageError> {
  if (!isName(input.name, STAGE_LIMITS.maxNameLength)) return err({ kind: "bad_name" });

  const { width, height, start, goal } = input;
  if (
    !isIntBetween(width, 1, STAGE_LIMITS.maxWidth) ||
    !isIntBetween(height, 1, STAGE_LIMITS.maxHeight)
  ) {
    return err({ kind: "bad_size", width, height });
  }
  if (input.tiles.length !== width * height) {
    return err({ kind: "bad_tile_count", got: input.tiles.length, expected: width * height });
  }

  // A square of the stage, by whole numbers. Between two squares is nowhere.
  const inside = (at: Position): boolean =>
    isIntBetween(at.x, 0, width - 1) && isIntBetween(at.y, 0, height - 1);
  const empty = (at: Position): boolean => input.tiles[at.y * width + at.x] === "empty";
  const same = (a: Position, b: Position): boolean => a.x === b.x && a.y === b.y;

  if (!inside(start)) return err({ kind: "bad_start", start });
  // Above the top of the stage there is nothing, so a head may be there.
  const room = startSquares(start).filter((square) => square.y >= 0);
  if (!room.every(empty)) return err({ kind: "bad_start", start });

  if (!inside(goal) || !empty(goal) || room.some((square) => same(square, goal))) {
    return err({ kind: "bad_goal", goal });
  }

  if (input.enemies.length > STAGE_LIMITS.maxEnemies) {
    return err({
      kind: "too_many_enemies",
      got: input.enemies.length,
      max: STAGE_LIMITS.maxEnemies,
    });
  }
  const taken = new Set<number>();
  for (const at of input.enemies) {
    if (!inside(at) || !empty(at) || same(at, goal) || room.some((square) => same(square, at))) {
      return err({ kind: "bad_enemy", at });
    }
    const square = at.y * width + at.x;
    if (taken.has(square)) return err({ kind: "duplicate_enemy", at });
    taken.add(square);
  }

  const { friend } = input;
  if (friend !== undefined) {
    const { at } = friend;
    if (
      !inside(at) ||
      !empty(at) ||
      same(at, goal) ||
      room.some((square) => same(square, at)) ||
      taken.has(at.y * width + at.x)
    ) {
      return err({ kind: "bad_friend", at });
    }
    const wrong = checkTalk(friend.script);
    if (wrong !== undefined) return err(wrong);
  }
  return ok(input as Checked<StageDesign>);
}

// ---------------------------------------------------------------------------
// Works
//
// A work is a game of somebody's own, put together out of what was drawn and
// made: who is drawn in what, and where it is played. That is one of two
// things. Stages, seen from the side, are played one after another. Maps,
// seen from above, lie side by side, and are walked from one to the next and
// back.
//
// It holds nothing of what it is made of, only the ids. Whether there is
// anything behind an id is not something this file can look up. What is
// checked here is the rest: what the work and those in it are called, and how
// many stages or maps it has.
// ---------------------------------------------------------------------------

/** Who a work can have a picture for. Every enemy of every stage is drawn in the one. */
export const CAST_ROLES = ["me", "enemy", "friend"] as const;
export type CastRole = (typeof CAST_ROLES)[number];

/**
 * What the figures of a work are drawn in, and what those of them who talk
 * are called. Whoever is left out is as they are on a stage played by itself.
 */
export interface WorkCast {
  /** A skin for each, by its id. */
  skins: Readonly<Partial<Record<CastRole, string>>>;
  /** What is written over what they say. */
  names: Readonly<Partial<Record<TalkSpeaker, string>>>;
}

export const WORK_LIMITS = {
  maxNameLength: 32,
  /** A name over a line, in the balloon the line is in: a word or two. */
  maxCastNameLength: 12,
  minStages: 1,
  /** As many as were seen to be read at once in a thirtieth of a second (docs/05-roadmap.md, Step 19). */
  maxStages: 20,
  minMaps: 1,
  /** As many as there may be stages. One is read at a time, so nothing was measured for it. */
  maxMaps: 20,
} as const;

/** The two kinds of work there are, by what they are played on. */
export const WORK_KINDS = ["stages", "maps"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/**
 * Where a work is played, by id: its stages in the order they are played, or
 * its maps in the order they lie. Never both. Where a player is on a stage is
 * the browser's alone to know, and where they are on a map is the server's,
 * so a work that had both would have to take the browser's word for having
 * come through a stage (docs/05-roadmap.md, Step 20).
 *
 * The same stage, or the same map, may come up again.
 *
 * A work of maps can say which monster whoever plays it is given, by the id
 * of its species. Where it does not, that is the one everybody begins the
 * game with.
 */
export type WorkPlaces =
  | { kind: "stages"; stageIds: readonly string[] }
  | { kind: "maps"; mapIds: readonly string[]; partnerId?: string };

/** A work as it is made, and as it is sent to be kept. */
export interface WorkDesign {
  name: string;
  cast: WorkCast;
  places: WorkPlaces;
}

/**
 * The places of a work that was kept: each by its id, and by what it is
 * called. The monster of a work of maps is by its id alone, as its maker
 * chose it.
 */
export type KeptPlaces =
  | { kind: "stages"; stages: readonly StageSummary[] }
  | { kind: "maps"; maps: readonly MapSummary[]; partnerId?: string };

/** A work that was kept: what it is made of by id, and what each of its places is called. */
export interface KeptWork {
  id: string;
  name: string;
  /** True if the player asking made it. Nobody else can change it. */
  mine: boolean;
  cast: WorkCast;
  places: KeptPlaces;
}

export type WorkError =
  | { kind: "bad_name" }
  /** One of the two who talk is called nothing, or more than fits. */
  | { kind: "bad_cast_name"; who: TalkSpeaker }
  | { kind: "bad_stage_count"; got: number; min: number; max: number }
  | { kind: "bad_map_count"; got: number; min: number; max: number };

/** The rules a work has to satisfy before it is kept. What its ids stand for is not among them. */
export function checkWork(input: WorkDesign): Result<Checked<WorkDesign>, WorkError> {
  const { maxNameLength, maxCastNameLength } = WORK_LIMITS;
  if (!isName(input.name, maxNameLength)) return err({ kind: "bad_name" });
  for (const who of TALK_SPEAKERS) {
    const name = input.cast.names[who];
    if (name !== undefined && !isName(name, maxCastNameLength)) {
      return err({ kind: "bad_cast_name", who });
    }
  }
  const { places } = input;
  if (places.kind === "stages") {
    const { minStages: min, maxStages: max } = WORK_LIMITS;
    const got = places.stageIds.length;
    if (got < min || got > max) return err({ kind: "bad_stage_count", got, min, max });
  } else {
    const { minMaps: min, maxMaps: max } = WORK_LIMITS;
    const got = places.mapIds.length;
    if (got < min || got > max) return err({ kind: "bad_map_count", got, min, max });
  }
  return ok(input as Checked<WorkDesign>);
}

/**
 * What a run takes along from one stage of a work to the next: the marks, and
 * not the key. The doors of a stage are opened on that stage. With a key that
 * went along, the first one given would open every door after it.
 */
export function carriedFlags(flags: readonly TalkFlag[]): readonly TalkFlag[] {
  return flags.filter((flag) => flag !== "key");
}

/** Where a player is in a work of maps. This is what `/api/works/:id/save` is sent. */
export interface WorkSave {
  /** Which of the work's maps they are on, from 0. */
  place: number;
  position: Position;
}

/**
 * A work of maps as somebody plays it: where they are, the map that is on,
 * and the monster they have there. Each player has a monster of their own in
 * each such work, and what becomes of it stays in that work
 * (docs/05-roadmap.md, Step 20).
 */
export interface WorkPlay extends WorkSave {
  /** How many maps the work has. */
  count: number;
  map: MadeMap;
  partner: MonsterView;
}

/** What going through a way out came to: the player is on another map, or was on the last way out of all. */
export interface WorkTravel {
  cleared: boolean;
}

// ---------------------------------------------------------------------------
// What somebody made
//
// Drawings, stages and works are for everybody to see, and for whoever made
// them to mend and to put away. Maps, monsters and moves are their maker's
// alone to use, and to put away as well. A map is mended as a stage is. One
// that is put away is left out of the lists, and goes on being shown by
// whatever points at it.
// ---------------------------------------------------------------------------

/** What a player can make and put away, by the names the API has for it. */
export const MADE = ["skins", "stages", "works", "maps", "species", "moves"] as const;
export type Made = (typeof MADE)[number];

/** Something a player made, as the list of what they made shows it. */
export interface MadeThing {
  id: string;
  name: string;
  /** When it was kept, as an ISO 8601 time. A work, a monster and a move are written over: for those, when it was last. */
  keptAt: string;
  putAway: boolean;
}

/** Everything one player made, each kind with the one that was kept last first. */
export type MadeThings = Record<Made, MadeThing[]>;

// ---------------------------------------------------------------------------
// Who plays
//
// Everybody who plays has a name, and says which of them they are by picking
// it. There is no password (docs/05-roadmap.md, Step 19).
// ---------------------------------------------------------------------------

/** Whoever is there from the start. They are meant where nobody was picked. */
export const FIRST_PERSON_ID = "local";

export const PERSON_LIMITS = {
  /** A name goes beside the names of what its owner made: a word or two. */
  maxNameLength: 12,
} as const;

/** Somebody as they are added, and as they are named again. */
export interface PersonInput {
  name: string;
}

export interface Person {
  id: string;
  name: string;
}

/**
 * Everybody who plays, and which of them the browser that asks was told it is
 * used by. This is the one answer that has the ids of people in it.
 */
export interface People {
  /** The one who was there first is first. */
  people: readonly Person[];
  /** The id of whoever the server takes this browser to be used by. */
  me: string;
  /** False where nobody was picked yet, and the first person is meant for want of another. */
  picked: boolean;
}

export type PersonError = { kind: "bad_name" };

/** The rule for a name of somebody who plays. Whether another has it already is not among this file's to say. */
export function checkPerson(input: PersonInput): Result<Checked<PersonInput>, PersonError> {
  if (!isName(input.name, PERSON_LIMITS.maxNameLength)) return err({ kind: "bad_name" });
  return ok(input as Checked<PersonInput>);
}
