/**
 * Drizzle schema. Only the tables the slices built so far need are defined
 * here; the full data model (master data, saves, owned monsters) is specified
 * in docs/03-data-model.md and gets added as each slice is implemented.
 *
 * Rule of thumb encoded here: the database stores *identifiers and numbers*.
 * Artwork is never stored as a blob — a look is a recipe (which skin, which
 * variants, which colours), and that recipe is a handful of bytes.
 */

import { sql } from "drizzle-orm";
import { integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * When a row was retired, or null while it is in use.
 *
 * Skins and master data are never deleted (docs/03-data-model.md §削除しない):
 * saves, looks and owned monsters refer to them, and a row that vanished would
 * leave those pointing at nothing. Retiring keeps the row and sets this. What
 * "retired" then means — left out of lists, fallen back from — is decided by
 * the code that reads, not here.
 */
const retiredAt = () => integer("retired_at", { mode: "timestamp" });

/**
 * When whoever made something put it away, or null while it is out.
 *
 * All that this changes is that the lists leave it out. Whatever points at it
 * still does, and still shows it. Retiring is the admin's, and what was
 * wearing something retired falls back: the two are not the same, and a skin
 * has a column for each (docs/03-data-model.md §しまう).
 */
const putAwayAt = () => integer("put_away_at", { mode: "timestamp" });

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  /**
   * Whether this user may use the admin API. Who the user *is* and what they
   * *may do* are separate questions: the first is answered per request (and
   * will change when real authentication arrives), the second is a fact about
   * the user, kept here.
   */
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

/**
 * A skin, stored twice on purpose (docs/03-data-model.md):
 *
 *   source      the editable truth — run-length cells, what the editor reads back
 *   renderable  merged rectangles, derived from `source` once, at write time
 *
 * Both are JSON text, and this package deliberately does not know their shape.
 * The API turns untrusted input into a Skin (`parseSkin`) before it gets here
 * and serializes on the way in, so the database layer needs no dependency on
 * `@mba/sprite` — and has no way to hand out a skin that skipped validation.
 *
 * `ownerId` null means the skin ships with the game instead of belonging to a
 * player.
 */
export const skins = sqliteTable("skins", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").references(() => users.id),
  name: text("name").notNull(),
  formatVersion: integer("format_version").notNull(),
  source: text("source").notNull(),
  renderable: text("renderable").notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  retiredAt: retiredAt(),
  putAwayAt: putAwayAt(),
});

// Named *Row, not Skin: `Skin` is the validated shape in @mba/sprite, and a
// database row is a different thing (text columns, nullable owner).
export type SkinRow = typeof skins.$inferSelect;
export type NewSkinRow = typeof skins.$inferInsert;

/**
 * A map (docs/03-data-model.md): one that comes with the game, which is
 * master data and edited from the admin screen, or one that somebody made.
 *
 * `tiles` is a JSON array of tile kind names, row-major, `width * height` long.
 * Not an image: the same array answers "what is drawn here" and "can I walk
 * here", and later "can something attack me here".
 *
 * As with skins, this package stores the text without knowing its shape. The
 * tile kinds and the movement rules live in `@mba/core`.
 *
 * `ownerId` null means the map comes with the game, as it does for a skin.
 * Those are joined by the exits in `map_exits`, which say where they lead. A
 * map that was made has none of those. It has, at most, the one way out
 * below, and where that leads follows from where the map is in a work
 * (`work_maps`).
 *
 * What was made is not changed once it is kept, as a stage is not: a map
 * that is mended is a new row. So the time it has is the one it was kept
 * at, and a map that comes with the game has none.
 */
export const maps = sqliteTable("maps", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").references(() => users.id),
  name: text("name").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  tiles: text("tiles").notNull(),
  /** Where a player with no save starts. On a map that was made, where they come in. */
  spawnX: integer("spawn_x").notNull(),
  spawnY: integer("spawn_y").notNull(),
  /** The way out of a map that was made, if its maker put one down. Both, or neither. */
  exitX: integer("exit_x"),
  exitY: integer("exit_y"),
  createdAt: integer("created_at", { mode: "timestamp" }),
  retiredAt: retiredAt(),
  putAwayAt: putAwayAt(),
});

export type MapRow = typeof maps.$inferSelect;
export type NewMapRow = typeof maps.$inferInsert;

/**
 * The ways out of a map: a player who steps onto (x, y) of one map can go to
 * (to_x, to_y) of another. Master data, edited with the map it leaves from.
 *
 * The tile an exit is on is its key, so a tile has at most one. Both ends are
 * real references to maps. Whether the tile on the far side can be stood on is
 * not something a table can say; the API checks it on the way in.
 */
export const mapExits = sqliteTable(
  "map_exits",
  {
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id),
    x: integer("x").notNull(),
    y: integer("y").notNull(),
    toMapId: text("to_map_id")
      .notNull()
      .references(() => maps.id),
    toX: integer("to_x").notNull(),
    toY: integer("to_y").notNull(),
  },
  (table) => [primaryKey({ columns: [table.mapId, table.x, table.y] })],
);

/**
 * Where each player is. One row per user: the user is the primary key, so
 * saving again replaces the row instead of adding another.
 */
export const saves = sqliteTable("saves", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id),
  mapId: text("map_id")
    .notNull()
    .references(() => maps.id),
  x: integer("x").notNull(),
  y: integer("y").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export type SaveRow = typeof saves.$inferSelect;
export type NewSaveRow = typeof saves.$inferInsert;

/**
 * What each player looks like — as a recipe, never as a picture
 * (docs/03-data-model.md): which skin is worn, which slots are taken from
 * another skin, and which colours are worn in place of the drawn ones.
 *
 * One row per user, like `saves`. `skinId` is a real reference. The two
 * override columns are JSON text whose shape this package does not know, as
 * with skins: the API validates a recipe (`parseAppearance`), and checks that
 * what it names exists, before it gets here.
 */
export const appearances = sqliteTable("appearances", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id),
  skinId: text("skin_id")
    .notNull()
    .references(() => skins.id),
  /** JSON object: slot → the id of the skin that slot is taken from. */
  partOverrides: text("part_overrides").notNull(),
  /** JSON array of `{ id, hex }`: the colours worn instead of the drawn ones. */
  colourOverrides: text("colour_overrides").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export type AppearanceRow = typeof appearances.$inferSelect;

// ---------------------------------------------------------------------------
// Monsters — the ones that come with the game, which are master data and
// edited from the admin screen, and the ones somebody made
// ---------------------------------------------------------------------------

/**
 * When whoever made a monster or a move last wrote over it. Those are
 * written over, as a work is: they are a name, some numbers and what they
 * point at, and nothing is lost by it. One that comes with the game has no
 * such time.
 */
const madeAt = () => integer("updated_at", { mode: "timestamp" });

/**
 * A move. What it does in a battle is decided by `@mba/core`, from `power`.
 *
 * `ownerId` null means the move comes with the game, as it does for a skin
 * and a map. One that somebody made is theirs alone to give a monster.
 */
export const moves = sqliteTable("moves", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").references(() => users.id),
  name: text("name").notNull(),
  power: integer("power").notNull(),
  updatedAt: madeAt(),
  retiredAt: retiredAt(),
  putAwayAt: putAwayAt(),
});

export type MoveRow = typeof moves.$inferSelect;

/**
 * A kind of monster. What it looks like is a reference to a skin, never the
 * art itself — the same skins players draw.
 *
 * `ownerId` null means the species comes with the game. One that somebody
 * made is theirs alone to put in the grass of a map, and to give to whoever
 * plays a work: its maker writes over it, and nobody else's game is to
 * change under them for that (docs/05-roadmap.md, Step 20).
 */
export const species = sqliteTable("species", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").references(() => users.id),
  name: text("name").notNull(),
  maxHp: integer("max_hp").notNull(),
  attack: integer("attack").notNull(),
  defense: integer("defense").notNull(),
  skinId: text("skin_id")
    .notNull()
    .references(() => skins.id),
  updatedAt: madeAt(),
  retiredAt: retiredAt(),
  putAwayAt: putAwayAt(),
});

export type SpeciesRow = typeof species.$inferSelect;

/** Which moves each species knows. The pair is the key, so a move is listed once. */
export const speciesMoves = sqliteTable(
  "species_moves",
  {
    speciesId: text("species_id")
      .notNull()
      .references(() => species.id),
    moveId: text("move_id")
      .notNull()
      .references(() => moves.id),
  },
  (table) => [primaryKey({ columns: [table.speciesId, table.moveId] })],
);

/**
 * Which species turn up on which map, and how often relative to each other.
 * A weight, not a percentage: adding a species to a map does not mean
 * re-balancing every other row so that they still add up to 100.
 */
export const mapEncounters = sqliteTable(
  "map_encounters",
  {
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id),
    speciesId: text("species_id")
      .notNull()
      .references(() => species.id),
    weight: integer("weight").notNull(),
  },
  (table) => [primaryKey({ columns: [table.mapId, table.speciesId] })],
);

// ---------------------------------------------------------------------------
// Monsters — what belongs to a player
// ---------------------------------------------------------------------------

/**
 * A monster a player owns: which species it is, and what has become of it.
 *
 * What has become of it is two numbers, and neither is the one a screen
 * shows. The level is not stored: it follows from `exp`. The health is not
 * stored: it is the most the monster can have at its level, less `damage`
 * (docs/03-data-model.md). Both rules are in `@mba/core`.
 *
 * Stored this way round, zero means something for both — a monster that has
 * earned nothing and lost nothing — so the columns could be added to rows
 * that already existed without deciding anything for them.
 */
export const ownedMonsters = sqliteTable(
  "owned_monsters",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    speciesId: text("species_id")
      .notNull()
      .references(() => species.id),
    nickname: text("nickname"),
    /** Experience earned so far. */
    exp: integer("exp").notNull().default(0),
    /** Health lost and not yet got back. */
    damage: integer("damage").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    /**
     * The work this monster is the player's monster in, or null for one of
     * the game that comes with the app. What it earns in a work stays in
     * that work: how strong the monsters there are is up to whoever made it,
     * and nobody else's game is to be thrown off by it
     * (docs/05-roadmap.md, Step 20).
     */
    workId: text("work_id").references(() => works.id),
  },
  (table) => [
    // One monster a player, in a work. "The monster they have there" then
    // means one thing, whoever writes the row. SQLite counts every null as
    // different from every other, so the monsters of the game that comes
    // with the app are not held to this: a player may have any number.
    uniqueIndex("owned_monsters_one_per_work").on(table.userId, table.workId),
  ],
);

export type OwnedMonsterRow = typeof ownedMonsters.$inferSelect;
export type NewOwnedMonsterRow = typeof ownedMonsters.$inferInsert;

/**
 * A battle in progress, or one that has ended.
 *
 * `state` is the whole battle as JSON (both sides' health, the turn count),
 * and it is the only copy: the browser is shown a view of it and sends back
 * nothing but the move it chose. `status` repeats one field of that state as a
 * column so that "the battles still going on" can be asked in SQL — and, as
 * of the index below, so that the database can hold a rule about them.
 */
export const battles = sqliteTable(
  "battles",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    /**
     * The monster fighting it. What a battle leaves behind is written to that
     * monster when the battle ends, so which monster it is gets settled when
     * the battle starts. Null only on battles begun before monsters kept
     * anything from one battle to the next; those end the way they began.
     */
    monsterId: text("monster_id").references(() => ownedMonsters.id),
    status: text("status").notNull(),
    state: text("state").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [
    // A monster is in one battle at a time. Its health carries over from one
    // battle to the next, and that only means something if the battles come
    // one after another: started side by side, each would begin from the same
    // health. Said here, as the shape of the table, and not only in the route
    // that starts battles, so it holds whoever writes the row.
    //
    // Only battles still going on are held to it. Finished ones pile up, as
    // many per monster as it has fought.
    uniqueIndex("battles_one_ongoing_per_monster")
      .on(table.monsterId)
      .where(sql`${table.status} = 'ongoing'`),
  ],
);

export type BattleRow = typeof battles.$inferSelect;

// ---------------------------------------------------------------------------
// Stages — what a player makes to run and jump through
// ---------------------------------------------------------------------------

/**
 * A stage somebody made (docs/03-data-model.md §面).
 *
 * `tiles` is a JSON array of the names of the kinds of square, row-major,
 * `width * height` long, as a map's is. `enemies` is a JSON array of the
 * squares the enemies start in. A stage has one start and one goal, so those
 * are columns. As with maps, this package stores the text without knowing
 * its shape: the kinds of square and the rules live in `@mba/core`.
 *
 * `friend` is a JSON object, or null on a stage with nobody to talk to: the
 * square they stand in and everything they say. The two are one column
 * because one is never there without the other.
 *
 * What was drawn is not changed once it is kept, so there is no
 * `updated_at`: a stage that is mended is a new row, and the old one is put
 * away. The stage that comes with the game is not a row here. It is code, in
 * the API.
 */
export const stages = sqliteTable("stages", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  tiles: text("tiles").notNull(),
  startX: integer("start_x").notNull(),
  startY: integer("start_y").notNull(),
  goalX: integer("goal_x").notNull(),
  goalY: integer("goal_y").notNull(),
  enemies: text("enemies").notNull(),
  friend: text("friend"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  putAwayAt: putAwayAt(),
});

export type StageRow = typeof stages.$inferSelect;
export type NewStageRow = typeof stages.$inferInsert;

// ---------------------------------------------------------------------------
// Works — drawings and stages put together into a game of one's own
// ---------------------------------------------------------------------------

/**
 * A work somebody made (docs/03-data-model.md §作品): what it is called, who
 * plays the three parts, and where it is played: in `work_stages` the stages
 * in order, or in `work_maps` the maps. A work has rows in one of the two
 * and never in both, so which kind of work it is needs no column.
 *
 * A work points and copies nothing. A part is the id of a skin, and null
 * where nobody was chosen for it: then the player is in the look they wear,
 * and an enemy and a friend are drawn as they are on a stage by itself. The
 * two who speak can have a name, and are called what they always are where
 * it is null.
 *
 * Its owner writes over it, so what it has is the time that was last done.
 */
export const works = sqliteTable("works", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  meSkinId: text("me_skin_id").references(() => skins.id),
  meName: text("me_name"),
  enemySkinId: text("enemy_skin_id").references(() => skins.id),
  friendSkinId: text("friend_skin_id").references(() => skins.id),
  friendName: text("friend_name"),
  /**
   * The species of the monster a player is given when they begin a work of
   * maps, or null where its maker chose none: then it is the one everybody
   * begins the game with. A work of stages has nobody to give.
   */
  partnerSpeciesId: text("partner_species_id").references(() => species.id),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  putAwayAt: putAwayAt(),
});

/** Which stage is played at which place of a work, from 0. One stage may be at several. */
export const workStages = sqliteTable(
  "work_stages",
  {
    workId: text("work_id")
      .notNull()
      .references(() => works.id),
    position: integer("position").notNull(),
    stageId: text("stage_id")
      .notNull()
      .references(() => stages.id),
  },
  (table) => [primaryKey({ columns: [table.workId, table.position] })],
);

/**
 * Which map lies at which place of a work, from 0. One map may be at
 * several. There are no exits to keep: the way out of the map at one place
 * leads to the map at the next.
 */
export const workMaps = sqliteTable(
  "work_maps",
  {
    workId: text("work_id")
      .notNull()
      .references(() => works.id),
    position: integer("position").notNull(),
    mapId: text("map_id")
      .notNull()
      .references(() => maps.id),
  },
  (table) => [primaryKey({ columns: [table.workId, table.position] })],
);

/**
 * Where each player is in each work of maps: one row a player and a work, as
 * `saves` has one a player for the game that comes with the app.
 *
 * `place` is which of the work's maps they are on, and not the id of one:
 * the same map may lie at two places, and a map that was mended is another
 * row at the same place. A work is written over by its maker, so a row here
 * can come to say a place the work no longer has, or a tile that is a tree
 * now. That is put right where it is read, as it is for `saves`.
 */
export const workSaves = sqliteTable(
  "work_saves",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    workId: text("work_id")
      .notNull()
      .references(() => works.id),
    place: integer("place").notNull(),
    x: integer("x").notNull(),
    y: integer("y").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.workId] })],
);

export type WorkRow = typeof works.$inferSelect;
export type NewWorkRow = typeof works.$inferInsert;
