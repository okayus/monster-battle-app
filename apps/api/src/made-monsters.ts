/**
 * Monsters and moves that somebody made: how one is kept, how one is written
 * over, and what there is to choose from.
 *
 * They are rows of the tables the game's own species and moves are in, with
 * an owner on them (packages/db/src/schema.ts), as a map that was made is.
 * The admin API does not see them (retirement.ts): they are not master data,
 * and whoever made one changes it and puts it away themselves.
 *
 * Unlike a drawing, a stage or a map, a monster and a move are written over.
 * They are a name, some numbers and what they point at, so nothing is lost
 * by that. It is also why only their maker may point at them: with somebody
 * else's monster in the grass of a map, a game would play differently one day
 * without its maker having touched it (docs/05-roadmap.md, Step 20).
 *
 * So what a player may point at, among monsters and moves, is what they made
 * themselves and what comes with the game. `firstNotOffered` is that rule,
 * and everything that takes such an id from a player asks it: the moves of a
 * monster here, who turns up on a map (made-maps.ts) and the monster of a
 * work (works.ts).
 */

import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";

import { checkMove, checkSpecies, err, ok } from "@mba/core";
import type {
  Checked,
  MoveError,
  MoveInput,
  OfferedMove,
  OfferedSpecies,
  Result,
  SpeciesError,
  SpeciesInput,
} from "@mba/core";
import { moves, skins, species } from "@mba/db";
import type { Read } from "@mba/db";

import type { UserId } from "./auth.js";
import { resolved } from "./changes.js";
import type { Resolved } from "./changes.js";
import type { BodyError } from "./http.js";
import { theirOwn } from "./made.js";
import type { NotTheirs } from "./made.js";
import { findSpecies } from "./monsters.js";
import type { Decision, World } from "./runtime.js";

// ---------------------------------------------------------------------------
// What a player may point at
// ---------------------------------------------------------------------------

/** The tables behind the two names. They share the columns the rule needs. */
const OFFERED_TABLES = { species, moves } as const;

/** Why a player may not point at something: it is not there, it was retired, or it is somebody else's. */
type Why = "missing" | "retired" | "not_own";

/**
 * The first of these ids that whoever is asking may not point something of
 * theirs at, and why. Undefined if they may point at every one.
 *
 * What they made themselves they may, put away or not: putting something
 * away takes it off the lists and changes nothing else (made.ts). What comes
 * with the game they may while it is in use. Somebody else's they may not.
 */
function firstNotOffered(
  read: Read,
  userId: UserId,
  kind: keyof typeof OFFERED_TABLES,
  ids: readonly string[],
): { id: string; why: Why } | undefined {
  if (ids.length === 0) return undefined;
  const table = OFFERED_TABLES[kind];
  const rows = read
    .select({ id: table.id, ownerId: table.ownerId, retiredAt: table.retiredAt })
    .from(table)
    .where(inArray(table.id, [...ids]))
    .all();
  const found = new Map(rows.map((row) => [row.id, row]));
  for (const id of ids) {
    const row = found.get(id);
    if (row === undefined) return { id, why: "missing" };
    if (row.ownerId === userId) continue;
    if (row.ownerId !== null) return { id, why: "not_own" };
    if (row.retiredAt !== null) return { id, why: "retired" };
  }
  return undefined;
}

const SPECIES_KINDS = {
  missing: "unknown_species",
  retired: "retired_species",
  not_own: "not_own_species",
} as const satisfies Record<Why, string>;

const MOVE_KINDS = {
  missing: "unknown_move",
  retired: "retired_move",
  not_own: "not_own_move",
} as const satisfies Record<Why, string>;

/** A monster a player may not have on a map of theirs, or in a work of theirs. */
export interface SpeciesNotOffered {
  kind: (typeof SPECIES_KINDS)[Why];
  speciesId: string;
}

/** A move a player may not give a monster of theirs. */
export interface MoveNotOffered {
  kind: (typeof MOVE_KINDS)[Why];
  moveId: string;
}

/** The first of these monsters that whoever is asking may not point at, as a refusal says it. */
export function speciesNotOffered(
  read: Read,
  userId: UserId,
  ids: readonly string[],
): SpeciesNotOffered | undefined {
  const first = firstNotOffered(read, userId, "species", ids);
  return first === undefined ? undefined : { kind: SPECIES_KINDS[first.why], speciesId: first.id };
}

function moveNotOffered(
  read: Read,
  userId: UserId,
  ids: readonly string[],
): MoveNotOffered | undefined {
  const first = firstNotOffered(read, userId, "moves", ids);
  return first === undefined ? undefined : { kind: MOVE_KINDS[first.why], moveId: first.id };
}

// ---------------------------------------------------------------------------
// What there is to choose from
// ---------------------------------------------------------------------------

/** The asker's own before the game's, each in the order it came in. */
function ownFirst<T extends { mine: boolean }>(all: readonly T[]): T[] {
  return [...all.filter((each) => each.mine), ...all.filter((each) => !each.mine)];
}

/**
 * The moves there are for whoever is asking to give a monster: their own
 * that are not put away, then the game's that are in use, each by name.
 *
 * What is on this list is taken (`firstNotOffered`). What a player put away
 * is taken as well and is not on it: it is off the lists, and that is all.
 */
export function offeredMoves(read: Read, userId: UserId): OfferedMove[] {
  const rows = read
    .select({ id: moves.id, name: moves.name, power: moves.power, ownerId: moves.ownerId })
    .from(moves)
    .where(
      or(
        and(eq(moves.ownerId, userId), isNull(moves.putAwayAt)),
        and(isNull(moves.ownerId), isNull(moves.retiredAt)),
      ),
    )
    .orderBy(asc(moves.name), asc(moves.id))
    .all();
  return ownFirst(rows.map(({ ownerId, ...move }) => ({ ...move, mine: ownerId !== null })));
}

/**
 * The monsters there are for whoever is asking to put in the grass of a map,
 * and to give to whoever plays a work, on the same terms. Each comes with
 * what it is like in a battle: its maker opens it from this list to change
 * it.
 */
export function offeredSpecies(read: Read, userId: UserId): OfferedSpecies[] {
  const rows = read
    .select({ id: species.id, ownerId: species.ownerId })
    .from(species)
    .where(
      or(
        and(eq(species.ownerId, userId), isNull(species.putAwayAt)),
        and(isNull(species.ownerId), isNull(species.retiredAt)),
      ),
    )
    .orderBy(asc(species.name), asc(species.id))
    .all();

  const offered: OfferedSpecies[] = [];
  for (const { id, ownerId } of rows) {
    const found = findSpecies(read, id);
    if (found !== undefined) offered.push({ ...found, mine: ownerId !== null });
  }
  return ownFirst(offered);
}

// ---------------------------------------------------------------------------
// Keeping them
// ---------------------------------------------------------------------------

/** A monster or a move that was kept, under its id. */
type Kept = Decision<{ id: string }>;

/**
 * Keeps a move somebody made, as a new move. A move points at nothing, so
 * the rules are all there is to ask. The owner is whoever is asking; the body
 * has no say in it.
 */
export function makeMove(
  { newId }: Pick<World, "newId">,
  userId: UserId,
  input: MoveInput,
): Result<Kept, MoveError> {
  const checked = checkMove(input);
  if (!checked.ok) return checked;

  const id = newId();
  return ok({
    answer: { id },
    changes: [{ kind: "move_made", id, ownerId: userId, move: checked.value }],
  });
}

/**
 * Writes over a move, for whoever made it. Every monster that knows it has
 * the move as it is afterwards, and those are its maker's own.
 *
 * As with a work, whose it is comes before anything is said about the body.
 */
export function changeMove(
  { read }: Pick<World, "read">,
  userId: UserId,
  id: string,
  body: Result<MoveInput, BodyError>,
): Result<Kept, NotTheirs | BodyError | MoveError> {
  const own = theirOwn(read, userId, "moves", id);
  if (!own.ok) return own;
  if (!body.ok) return body;

  const checked = checkMove(body.value);
  if (!checked.ok) return checked;
  return ok({
    answer: { id },
    changes: [{ kind: "move_changed", id: own.value.id, move: checked.value }],
  });
}

export type MadeSpeciesRefusal =
  | SpeciesError
  /** There is no such skin. */
  | { kind: "unknown_skin"; skinId: string }
  | MoveNotOffered;

/** The rules, then what it points at: a monster that may be kept, or why it may not. */
function acceptMadeSpecies(
  read: Read,
  userId: UserId,
  input: SpeciesInput,
): Result<Resolved<Checked<SpeciesInput>>, MadeSpeciesRefusal> {
  const checked = checkSpecies(input);
  if (!checked.ok) return checked;

  // Any skin there is, whoever drew it and whether or not it is still on a
  // list, as for the cast of a work (works.ts). A drawing is never drawn
  // over, so nothing changes under a monster that is drawn in it.
  const skin = read.select({ id: skins.id }).from(skins).where(eq(skins.id, input.skinId)).get();
  if (skin === undefined) return err({ kind: "unknown_skin", skinId: input.skinId });

  const move = moveNotOffered(read, userId, input.moveIds);
  if (move !== undefined) return err(move);

  // Everything it names has been looked up. This is the line that says so.
  return ok(resolved(checked.value));
}

/** Keeps a monster somebody made, as a new one, with the moves it knows. */
export function makeSpecies(
  { read, newId }: Pick<World, "read" | "newId">,
  userId: UserId,
  input: SpeciesInput,
): Result<Kept, MadeSpeciesRefusal> {
  const accepted = acceptMadeSpecies(read, userId, input);
  if (!accepted.ok) return accepted;

  const id = newId();
  return ok({
    answer: { id },
    changes: [{ kind: "species_made", id, ownerId: userId, species: accepted.value }],
  });
}

/**
 * Writes over a monster, for whoever made it.
 *
 * Every monster of this kind that somebody already has is one of this kind
 * as it is afterwards: what a monster is like is read off its species each
 * time (docs/03-data-model.md). A battle that is going on has its numbers
 * written down, and goes on with those.
 */
export function changeSpecies(
  { read }: Pick<World, "read">,
  userId: UserId,
  id: string,
  body: Result<SpeciesInput, BodyError>,
): Result<Kept, NotTheirs | BodyError | MadeSpeciesRefusal> {
  const own = theirOwn(read, userId, "species", id);
  if (!own.ok) return own;
  if (!body.ok) return body;

  const accepted = acceptMadeSpecies(read, userId, body.value);
  if (!accepted.ok) return accepted;
  return ok({
    answer: { id },
    changes: [{ kind: "species_changed", id: own.value.id, species: accepted.value }],
  });
}
