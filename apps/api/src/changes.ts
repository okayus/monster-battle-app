/**
 * Everything a request can change, and the one function that changes it.
 *
 * A decision does not write (see runtime.ts). It returns a list of these —
 * what should be different afterwards, as plain values — and `commit` is what
 * turns the list into SQL. So there is one place in the API where a request
 * reaches `insert`, `update` or `delete`, and it is this file: a route is not
 * handed anything it could write with, and a decision has nothing to write
 * to.
 *
 * Being values, the changes can be looked at before they happen. A test can
 * ask a decision what it would do and compare the answer with `toEqual`, and
 * a decision that finds everything already as it should be says so by
 * returning none.
 *
 * Seeding at boot is not a request and does not come through here: "put it in
 * if it is missing" is a different rule from any of these (seed.ts).
 */

import { and, eq, inArray } from "drizzle-orm";

import type {
  BattleState,
  Checked,
  Made,
  MapDesign,
  MapInput,
  MoveInput,
  OngoingBattle,
  PersonInput,
  SaveData,
  SpeciesInput,
  StageDesign,
  WorkDesign,
  WorkPlaces,
  WorkSave,
} from "@mba/core";
import {
  appearances,
  battles,
  mapEncounters,
  mapExits,
  maps,
  moves,
  ownedMonsters,
  saves,
  skins,
  species,
  speciesMoves,
  stages,
  users,
  workMaps,
  workSaves,
  workStages,
  works,
} from "@mba/db";
import type { Tx } from "@mba/db";
import type { Appearance, Parsed, Skin } from "@mba/sprite";

import type { UserId } from "./auth.js";
import { MADE_TABLES } from "./made.js";
import type { OwnId } from "./made.js";
import { partnerRow, starterMonsterRow } from "./monsters.js";
import { RETIRABLE_TABLES } from "./retirement.js";
import type { Retirable } from "./retirement.js";
import { skinRow } from "./skins.js";
import { stageRow } from "./stages.js";

declare const looked: unique symbol;

/**
 * A value whose references have been looked up: everything it names is in
 * the database, and in use.
 *
 * Like the other marks (`UserId`, `Parsed`, `Checked`) it exists only in the
 * type. It is put there by `resolved()` below, and each call to that sits at
 * the end of the decision that did the looking — which is how the third of
 * the three checks (shape, rules, references: docs/04-api-design.md) gets to
 * be something a change can ask for. A change that takes a
 * `Resolved<Checked<SpeciesInput>>` cannot be given a body that was only
 * shape-checked: there is no way to write that down.
 */
export type Resolved<T> = T & { readonly [looked]: true };

/**
 * Says of a value that what it names has just been looked up.
 *
 * A function, and not a cast written out where it is needed, because a cast
 * to `Resolved<Checked<SpeciesInput>>` would add *both* marks to whatever it
 * was given — and so let a species that never saw `checkSpecies` through.
 * This adds the one mark and keeps what was there: hand it a value that was
 * checked and it gives back one that was checked and resolved; hand it one
 * that was not, and what comes back still is not.
 */
export function resolved<T>(value: T): Resolved<T> {
  return value as Resolved<T>;
}

export type Change =
  /**
   * The player is somewhere else now. Whether they may be there is not asked
   * here: whoever decided this had its own reason to believe so — a save
   * checked the walk, an exit was read off the map, a lost battle sends the
   * player to the starting point.
   */
  | { kind: "player_placed"; userId: UserId; at: SaveData }
  /**
   * The same of a player in a work of maps, where they are in that work and
   * nowhere else. Each work has its own record of where each player is.
   */
  | { kind: "work_player_placed"; userId: UserId; workId: string; at: WorkSave }
  /** A player began a work of maps, and has the monster they play it with. */
  | { kind: "partner_given"; id: string; userId: UserId; workId: string; speciesId: string }
  /** A battle has begun. It can only begin as one that is still going on. */
  | { kind: "battle_begun"; id: string; userId: UserId; monsterId: string; state: OngoingBattle }
  /** A turn was played: the battle is in this state now, at whatever stage that is. */
  | { kind: "battle_advanced"; id: string; state: BattleState }
  /** What a finished battle left its monster with: the two numbers that are stored. */
  | { kind: "monster_settled"; id: string; exp: number; damage: number }
  /** A player saved a drawing. It is a new skin: skins are never drawn over. */
  | { kind: "skin_drawn"; id: string; ownerId: UserId; skin: Parsed<Skin> }
  /** A player kept a stage they made. It is a new stage: stages are never drawn over. */
  | { kind: "stage_made"; id: string; ownerId: UserId; stage: Checked<StageDesign> }
  /** A player kept a map they made, with who turns up on it. It is a new map: those are never drawn over either. */
  | { kind: "map_made"; id: string; ownerId: UserId; map: Resolved<Checked<MapDesign>> }
  /** A player kept a work they put together, with its stages or its maps. */
  | { kind: "work_made"; id: string; ownerId: UserId; work: Resolved<Checked<WorkDesign>> }
  /** A player put one of their works together another way. */
  | { kind: "work_changed"; id: OwnId; work: Resolved<Checked<WorkDesign>> }
  /**
   * A player mended a drawing, a stage or a map of theirs: their works have
   * the new one wherever they had the old one. Nobody else's do.
   */
  | {
      kind: "works_repointed";
      ownerId: UserId;
      what: "skins" | "stages" | "maps";
      from: OwnId;
      to: string;
    }
  /** A player mended a drawing of theirs: the monsters they made are drawn in the new one. Nobody else's are. */
  | { kind: "species_redrawn"; ownerId: UserId; from: OwnId; to: string }
  /** A player kept a move they made. A move refers to nothing, so "checked" is all it need be. */
  | { kind: "move_made"; id: string; ownerId: UserId; move: Checked<MoveInput> }
  /** A player wrote over one of their moves. */
  | { kind: "move_changed"; id: OwnId; move: Checked<MoveInput> }
  /** A player kept a monster they made, together with the moves it knows. */
  | { kind: "species_made"; id: string; ownerId: UserId; species: Resolved<Checked<SpeciesInput>> }
  /** A player wrote over one of their monsters, and the moves it knows. */
  | { kind: "species_changed"; id: OwnId; species: Resolved<Checked<SpeciesInput>> }
  /** A player put something of theirs away, or brought it out again. */
  | { kind: "put_away_set"; what: Made; id: OwnId; putAway: boolean }
  /** A player chose what to wear: the recipe, replacing the one before. */
  | { kind: "look_chosen"; userId: UserId; appearance: Resolved<Parsed<Appearance>> }
  /** Somebody new plays, and has the monster everybody begins with. */
  | { kind: "person_added"; id: string; person: Checked<PersonInput>; monsterId: string }
  /** Somebody goes by another name. */
  | { kind: "person_renamed"; userId: UserId; person: Checked<PersonInput> }
  /** An admin created or replaced a move. A move refers to nothing, so "checked" is all it need be. */
  | { kind: "move_saved"; id: string; input: Checked<MoveInput> }
  /** An admin created or replaced a species, together with the moves it knows. */
  | { kind: "species_saved"; id: string; input: Resolved<Checked<SpeciesInput>> }
  /** An admin created or replaced a map, together with who turns up on it and its exits. */
  | { kind: "map_saved"; id: string; input: Resolved<Checked<MapInput>> }
  /** Something was retired, or brought back. The row stays either way: nothing is ever deleted. */
  | { kind: "retired_set"; what: Retirable; id: string; retired: boolean };

/**
 * A battle's state as its row holds it. `status` is one field of the state,
 * copied out into a column so that "the battles that are still going on" is
 * something SQL can ask (docs/03-data-model.md). Both are written from the
 * same value here, so the copy cannot come to disagree with what it was
 * copied from.
 */
function stored(state: BattleState) {
  return { status: state.status, state: JSON.stringify(state) };
}

/** What a species' own row says of it: everything but the moves it knows, and whose it is. */
function speciesColumns(input: SpeciesInput) {
  return {
    name: input.name,
    maxHp: input.maxHp,
    attack: input.attack,
    defense: input.defense,
    skinId: input.skinId,
  };
}

/**
 * A species and the moves it knows are one thing to the person editing them:
 * a species row with last time's moves still attached would be a state nobody
 * asked for. The moves are replaced, not merged, so unticking one in the form
 * is how it gets removed.
 *
 * (The rows of a link table are the one thing a request ever deletes. They say
 * "this species knows this move", and nothing refers to them. The species and
 * the move themselves stay: docs/03-data-model.md §削除しない.)
 */
function knowMoves(tx: Tx, id: string, moveIds: readonly string[]): void {
  tx.delete(speciesMoves).where(eq(speciesMoves.speciesId, id)).run();
  for (const moveId of moveIds) {
    tx.insert(speciesMoves).values({ speciesId: id, moveId }).run();
  }
}

/** A species of the game's own, created or replaced: the admin's write is the one that is both. */
function saveSpecies(tx: Tx, id: string, input: SpeciesInput): void {
  const row = speciesColumns(input);
  tx.insert(species)
    .values({ id, ...row })
    .onConflictDoUpdate({ target: species.id, set: row })
    .run();
  knowMoves(tx, id, input.moveIds);
}

/**
 * A map with its encounters and its exits, for the same reason a species is
 * saved with its moves: they are edited as one thing. Both lists are replaced,
 * so leaving a species or an exit out is how it goes away.
 */
function saveMap(tx: Tx, id: string, input: MapInput): void {
  const row = {
    name: input.name,
    width: input.width,
    height: input.height,
    tiles: JSON.stringify(input.tiles),
    spawnX: input.spawn.x,
    spawnY: input.spawn.y,
  };
  tx.insert(maps)
    .values({ id, ...row })
    .onConflictDoUpdate({ target: maps.id, set: row })
    .run();
  tx.delete(mapEncounters).where(eq(mapEncounters.mapId, id)).run();
  for (const { speciesId, weight } of input.encounters) {
    tx.insert(mapEncounters).values({ mapId: id, speciesId, weight }).run();
  }
  // Only the exits that leave this map. Exits that arrive here belong to
  // the maps they leave from.
  tx.delete(mapExits).where(eq(mapExits.mapId, id)).run();
  for (const { at, to } of input.exits) {
    tx.insert(mapExits)
      .values({
        mapId: id,
        x: at.x,
        y: at.y,
        toMapId: to.mapId,
        toX: to.position.x,
        toY: to.position.y,
      })
      .run();
  }
}

/**
 * A map somebody made, with who turns up on it. Always a new row: there is
 * nothing here that could write over one.
 */
function keepMap(
  tx: Tx,
  { id, ownerId, map }: Extract<Change, { kind: "map_made" }>,
  now: Date,
): void {
  tx.insert(maps)
    .values({
      id,
      ownerId,
      name: map.name,
      width: map.width,
      height: map.height,
      tiles: JSON.stringify(map.tiles),
      spawnX: map.spawn.x,
      spawnY: map.spawn.y,
      // Both, or neither.
      exitX: map.exit?.x ?? null,
      exitY: map.exit?.y ?? null,
      createdAt: now,
    })
    .run();
  for (const { speciesId, weight } of map.encounters) {
    tx.insert(mapEncounters).values({ mapId: id, speciesId, weight }).run();
  }
}

/**
 * What a work's own row says of it: everything but the stages or the maps it
 * is played on, and whose it is. The monster whoever plays it is given is on
 * the row, and only a work of maps has one.
 */
function workColumns(work: WorkDesign, now: Date) {
  const { skins: drawnIn, names } = work.cast;
  const { places } = work;
  return {
    name: work.name,
    meSkinId: drawnIn.me ?? null,
    meName: names.me ?? null,
    enemySkinId: drawnIn.enemy ?? null,
    friendSkinId: drawnIn.friend ?? null,
    friendName: names.friend ?? null,
    partnerSpeciesId: places.kind === "maps" ? (places.partnerId ?? null) : null,
    updatedAt: now,
  };
}

/**
 * The stages or the maps a work is made of, in their order, which are edited
 * as one thing with it as well. The list is replaced, so a stage that was
 * taken out of it, or put somewhere else, is so afterwards.
 *
 * Both lists are emptied, whichever of them is then filled. That is what
 * keeps a work in one of the two: one that was of stages and is of maps now
 * has no stage left in it.
 */
function lineUp(tx: Tx, workId: string, places: WorkPlaces): void {
  tx.delete(workStages).where(eq(workStages.workId, workId)).run();
  tx.delete(workMaps).where(eq(workMaps.workId, workId)).run();
  if (places.kind === "stages") {
    places.stageIds.forEach((stageId, position) => {
      tx.insert(workStages).values({ workId, position, stageId }).run();
    });
    return;
  }
  places.mapIds.forEach((mapId, position) => {
    tx.insert(workMaps).values({ workId, position, mapId }).run();
  });
}

/**
 * Puts one skin, or one stage, in the place of another in every work of one
 * player. The works are as old as they were: nobody changed what they are
 * made of.
 */
function repoint(
  tx: Tx,
  { ownerId, what, from, to }: Extract<Change, { kind: "works_repointed" }>,
): void {
  const theirs = tx.select({ id: works.id }).from(works).where(eq(works.ownerId, ownerId));
  if (what === "stages") {
    tx.update(workStages)
      .set({ stageId: to })
      .where(and(eq(workStages.stageId, from), inArray(workStages.workId, theirs)))
      .run();
    return;
  }
  if (what === "maps") {
    // Where each player is in a work is which of its maps, counted from the
    // first (work-saves.ts). Those rows are not touched: whoever is on the
    // old map is on the new one.
    tx.update(workMaps)
      .set({ mapId: to })
      .where(and(eq(workMaps.mapId, from), inArray(workMaps.workId, theirs)))
      .run();
    return;
  }
  // One of the three at a time: a work may have the skin for some of its cast and not for others.
  const cast = [
    { column: works.meSkinId, drawnIn: { meSkinId: to } },
    { column: works.enemySkinId, drawnIn: { enemySkinId: to } },
    { column: works.friendSkinId, drawnIn: { friendSkinId: to } },
  ];
  for (const { column, drawnIn } of cast) {
    tx.update(works)
      .set(drawnIn)
      .where(and(eq(works.ownerId, ownerId), eq(column, from)))
      .run();
  }
}

function apply(tx: Tx, change: Change, now: Date): void {
  switch (change.kind) {
    case "player_placed": {
      // One row per player, so this replaces.
      const { mapId, position } = change.at;
      const values = { mapId, x: position.x, y: position.y, updatedAt: now };
      tx.insert(saves)
        .values({ userId: change.userId, ...values })
        .onConflictDoUpdate({ target: saves.userId, set: values })
        .run();
      return;
    }
    case "work_player_placed": {
      // One row per player and work, so this replaces as well.
      const { place, position } = change.at;
      const values = { place, x: position.x, y: position.y, updatedAt: now };
      tx.insert(workSaves)
        .values({ userId: change.userId, workId: change.workId, ...values })
        .onConflictDoUpdate({ target: [workSaves.userId, workSaves.workId], set: values })
        .run();
      return;
    }
    case "partner_given":
      tx.insert(ownedMonsters).values(partnerRow(change, now)).run();
      return;
    case "battle_begun":
      tx.insert(battles)
        .values({
          id: change.id,
          userId: change.userId,
          monsterId: change.monsterId,
          ...stored(change.state),
          createdAt: now,
          updatedAt: now,
        })
        .run();
      return;
    case "battle_advanced":
      tx.update(battles)
        .set({ ...stored(change.state), updatedAt: now })
        .where(eq(battles.id, change.id))
        .run();
      return;
    case "monster_settled":
      tx.update(ownedMonsters)
        .set({ exp: change.exp, damage: change.damage })
        .where(eq(ownedMonsters.id, change.id))
        .run();
      return;
    case "skin_drawn":
      tx.insert(skins)
        .values(skinRow(change.id, change.ownerId, change.skin, now))
        .run();
      return;
    case "stage_made":
      tx.insert(stages)
        .values(stageRow(change.id, change.ownerId, change.stage, now))
        .run();
      return;
    case "map_made":
      return keepMap(tx, change, now);
    case "work_made":
      tx.insert(works)
        .values({ id: change.id, ownerId: change.ownerId, ...workColumns(change.work, now) })
        .run();
      return lineUp(tx, change.id, change.work.places);
    case "work_changed":
      tx.update(works).set(workColumns(change.work, now)).where(eq(works.id, change.id)).run();
      return lineUp(tx, change.id, change.work.places);
    case "works_repointed":
      return repoint(tx, change);
    case "species_redrawn":
      // As old as they were: nobody changed what they are like.
      tx.update(species)
        .set({ skinId: change.to })
        .where(and(eq(species.ownerId, change.ownerId), eq(species.skinId, change.from)))
        .run();
      return;
    case "move_made":
      tx.insert(moves)
        .values({
          id: change.id,
          ownerId: change.ownerId,
          name: change.move.name,
          power: change.move.power,
          updatedAt: now,
        })
        .run();
      return;
    case "move_changed":
      tx.update(moves)
        .set({ name: change.move.name, power: change.move.power, updatedAt: now })
        .where(eq(moves.id, change.id))
        .run();
      return;
    case "species_made":
      tx.insert(species)
        .values({
          id: change.id,
          ownerId: change.ownerId,
          ...speciesColumns(change.species),
          updatedAt: now,
        })
        .run();
      return knowMoves(tx, change.id, change.species.moveIds);
    case "species_changed":
      tx.update(species)
        .set({ ...speciesColumns(change.species), updatedAt: now })
        .where(eq(species.id, change.id))
        .run();
      return knowMoves(tx, change.id, change.species.moveIds);
    case "put_away_set": {
      const table = MADE_TABLES[change.what];
      tx.update(table)
        .set({ putAwayAt: change.putAway ? now : null })
        .where(eq(table.id, change.id))
        .run();
      return;
    }
    case "look_chosen": {
      // One row per user, so choosing again never adds a second.
      const { skinId, parts, colours } = change.appearance;
      const values = {
        skinId,
        partOverrides: JSON.stringify(parts),
        colourOverrides: JSON.stringify(colours),
        updatedAt: now,
      };
      tx.insert(appearances)
        .values({ userId: change.userId, ...values })
        .onConflictDoUpdate({ target: appearances.userId, set: values })
        .run();
      return;
    }
    case "person_added":
      // Not an admin: that is whoever was there first (auth.ts).
      tx.insert(users)
        .values({ id: change.id, displayName: change.person.name, isAdmin: false, createdAt: now })
        .run();
      tx.insert(ownedMonsters)
        .values(starterMonsterRow(change.monsterId, change.id, now))
        .run();
      return;
    case "person_renamed":
      tx.update(users)
        .set({ displayName: change.person.name })
        .where(eq(users.id, change.userId))
        .run();
      return;
    case "move_saved": {
      const row = { name: change.input.name, power: change.input.power };
      tx.insert(moves)
        .values({ id: change.id, ...row })
        .onConflictDoUpdate({ target: moves.id, set: row })
        .run();
      return;
    }
    case "species_saved":
      return saveSpecies(tx, change.id, change.input);
    case "map_saved":
      return saveMap(tx, change.id, change.input);
    case "retired_set": {
      const table = RETIRABLE_TABLES[change.what];
      tx.update(table)
        .set({ retiredAt: change.retired ? now : null })
        .where(eq(table.id, change.id))
        .run();
      return;
    }
    default:
      // Every kind is written above. A kind added to `Change` and not given
      // its SQL stops compiling on this line.
      return change satisfies never;
  }
}

/**
 * Writes the changes, in the order they were decided.
 *
 * It takes a transaction and nothing else, so it cannot be called outside
 * one: a list of changes is written whole or not at all. An empty list writes
 * nothing, which is what makes a request that asks for what is already true
 * safe to send again.
 *
 * `now` is the one moment the whole list is stamped with.
 */
export function commit(tx: Tx, changes: readonly Change[], now: Date): void {
  for (const change of changes) apply(tx, change, now);
}
