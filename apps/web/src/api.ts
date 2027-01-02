/**
 * The player SPA's calls to the API.
 *
 * Every function here returns a `Result` and never rejects. A failed request
 * is an ordinary outcome for a UI — offline, a validation error, a skin that
 * does not exist — so it is a value the caller has to handle, not an exception
 * it might forget to catch.
 *
 * Paths are relative (`/api/...`). The browser only ever talks to its own
 * origin: Vite proxies /api in development and Hono serves both in production,
 * so there is no base URL to configure and no CORS (docs/01-architecture.md).
 */

import { err, ok } from "@mba/core";
import type {
  BattleView,
  GameMap,
  KeptMap,
  KeptStage,
  KeptWork,
  Listed,
  Made,
  MadeThings,
  MapDesign,
  MapSummary,
  MonsterView,
  MoveInput,
  OfferedMove,
  OfferedSpecies,
  People,
  Result,
  SaveData,
  SpeciesInput,
  StageDesign,
  TurnOutcome,
  WearableSkin,
  WorkDesign,
  WorkPlay,
  WorkSave,
  WorkTravel,
} from "@mba/core";
import type { Appearance, RenderableSkin, Skin } from "@mba/sprite";

/**
 * Why a call failed. `kind` is the API's own machine-readable `error.kind`
 * when the server answered with one (docs/04-api-design.md). Otherwise it is
 * one of two kinds that only exist on this side: `network` (no answer at all)
 * and `unexpected_response` (an answer that was not the API's JSON).
 */
export interface ApiError {
  kind: string;
  /** HTTP status, when there was a response. */
  status?: number;
}

/** Digs `error.kind` out of an error body, if the body has that shape. */
function kindOf(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null || !("error" in body)) return undefined;
  const error = body.error;
  if (typeof error !== "object" || error === null || !("kind" in error)) return undefined;
  return typeof error.kind === "string" ? error.kind : undefined;
}

async function request<T>(path: string, init?: RequestInit): Promise<Result<T, ApiError>> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    return err({ kind: "network" });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return err({ kind: "unexpected_response", status: response.status });
  }

  if (!response.ok) {
    return err({ kind: kindOf(body) ?? "unexpected_response", status: response.status });
  }
  // A cast, not a check: this is the app's own server answering 2xx. Trust runs
  // one way across this boundary — the server validates what the browser sends,
  // and the browser believes what the server stored.
  return ok(body as T);
}

/** Everybody who plays, and which of them this browser is used by. */
export function fetchPeople(): Promise<Result<People, ApiError>> {
  return request("/api/people");
}

/** Adds somebody who plays. Nobody else is called what they are, or the server refuses. */
export function addPerson(name: string): Promise<Result<{ id: string }, ApiError>> {
  return request("/api/people", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

/**
 * Has the browser say from here on that it is used by this person. It is the
 * browser that keeps that, in a cookie no script can read, and it goes with
 * every request made after this one.
 */
export function pickPerson(id: string): Promise<Result<{ id: string }, ApiError>> {
  return request("/api/me", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

/** Has the player go by another name. */
export function renameMe(name: string): Promise<Result<{ name: string }, ApiError>> {
  return request("/api/me/name", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

/**
 * Keeps a skin, and returns the id it is kept under: as a new skin, or in the
 * place of the one that has the id it is given. That one is not drawn over.
 * What comes back is a new id either way, and the server has put the old one
 * away. It refuses to for a skin that somebody else drew.
 */
export function keepSkin(
  from: string | null,
  skin: Skin,
): Promise<Result<{ id: string }, ApiError>> {
  return request(from === null ? "/api/skins" : `/api/skins/${encodeURIComponent(from)}/mends`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(skin),
  });
}

/** Fetches the render-ready form of a saved skin. */
export function fetchSkin(id: string): Promise<Result<RenderableSkin, ApiError>> {
  // The id can come from the address bar, so it is escaped rather than assumed
  // to be a single path segment.
  return request(`/api/skins/${encodeURIComponent(id)}`);
}

/**
 * Fetches the editable form of a saved skin, to open it in the editor. Only
 * the editor asks for this; a screen that just draws a skin uses `fetchSkin`.
 */
export function fetchSkinSource(id: string): Promise<Result<Skin, ApiError>> {
  return request(`/api/skins/${encodeURIComponent(id)}/source`);
}

/** Every skin there is, by name: what there is to wear. The drawings are fetched one by one. */
export function fetchSkins(): Promise<Result<WearableSkin[], ApiError>> {
  return request("/api/skins");
}

/**
 * What the player looks like, as a recipe. The server answers with the default
 * look if nothing was ever chosen, so there is no "no look" to handle here.
 */
export function fetchAppearance(): Promise<Result<Appearance, ApiError>> {
  return request("/api/appearance");
}

/**
 * Replaces the player's look. Only the recipe is sent — ids and colours, never
 * a drawing — and the answer is the recipe as the server wrote it down.
 */
export function putAppearance(appearance: Appearance): Promise<Result<Appearance, ApiError>> {
  return request("/api/appearance", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(appearance),
  });
}

/** Where the player is. The server answers with the starting point if nothing was ever saved. */
export function fetchSave(): Promise<Result<SaveData, ApiError>> {
  return request("/api/save");
}

/** Stores where the player is. The server refuses anywhere a player cannot stand. */
export function putSave(save: SaveData): Promise<Result<SaveData, ApiError>> {
  return request("/api/save", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(save),
    // Lets the request finish even if the page is closed right after the last step.
    keepalive: true,
  });
}

/** A map of the game that comes with the app. A map somebody made is not read here (`fetchMapDesign`). */
export function fetchMap(id: string): Promise<Result<GameMap, ApiError>> {
  return request(`/api/maps/${encodeURIComponent(id)}`);
}

/** The maps the player made, by name, the newest first: what there is to line up in a work of theirs. */
export function fetchOwnMaps(): Promise<Result<MapSummary[], ApiError>> {
  return request("/api/maps");
}

/** A map somebody made, as it was kept: its tiles, and who turns up in its grass. */
export function fetchMapDesign(id: string): Promise<Result<KeptMap, ApiError>> {
  return request(`/api/maps/${encodeURIComponent(id)}/design`);
}

/**
 * Keeps a map, and returns the id it is kept under: a new one, as for a stage
 * (`keepStage`). Kept in the place of one of the player's own, it is there
 * wherever their works had that one.
 */
export function keepMap(
  from: string | null,
  map: MapDesign,
): Promise<Result<{ id: string }, ApiError>> {
  return request(from === null ? "/api/maps" : `/api/maps/${encodeURIComponent(from)}/mends`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(map),
  });
}

/**
 * The monsters there are to put in the grass of a map, and to give to whoever
 * plays a work: the player's own first, and then the ones that come with the
 * game.
 */
export function fetchOffered(): Promise<Result<OfferedSpecies[], ApiError>> {
  return request("/api/species");
}

/**
 * Keeps a monster that was made, and returns the id it is kept under: as a
 * new one, or in place of the one that has the id it is given. The server
 * refuses to replace anybody else's, and the ones that come with the game.
 */
export function keepSpecies(
  id: string | null,
  species: SpeciesInput,
): Promise<Result<{ id: string }, ApiError>> {
  return request(id === null ? "/api/species" : `/api/species/${encodeURIComponent(id)}`, {
    method: id === null ? "POST" : "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(species),
  });
}

/** The moves there are to give a monster: the player's own first, and then the ones that come with the game. */
export function fetchMoves(): Promise<Result<OfferedMove[], ApiError>> {
  return request("/api/moves");
}

/** Keeps a move that was made, as `keepSpecies` keeps a monster. */
export function keepMove(
  id: string | null,
  move: MoveInput,
): Promise<Result<{ id: string }, ApiError>> {
  return request(id === null ? "/api/moves" : `/api/moves/${encodeURIComponent(id)}`, {
    method: id === null ? "POST" : "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(move),
  });
}

/** Every stage there is, by name: what there is to play. The squares are fetched one stage at a time. */
export function fetchStages(): Promise<Result<Listed[], ApiError>> {
  return request("/api/stages");
}

/** A stage: its squares, and what is put on it. */
export function fetchStage(id: string): Promise<Result<KeptStage, ApiError>> {
  return request(`/api/stages/${encodeURIComponent(id)}`);
}

/** Keeps a stage, and returns the id it is kept under: a new one, as for a skin (`keepSkin`). */
export function keepStage(
  from: string | null,
  stage: StageDesign,
): Promise<Result<{ id: string }, ApiError>> {
  return request(from === null ? "/api/stages" : `/api/stages/${encodeURIComponent(from)}/mends`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(stage),
  });
}

/** Every work there is, by name, the last one worked on first. */
export function fetchWorks(): Promise<Result<Listed[], ApiError>> {
  return request("/api/works");
}

/** A work: who is in it, and its stages by name. Each stage and each picture is fetched by its own id. */
export function fetchWork(id: string): Promise<Result<KeptWork, ApiError>> {
  return request(`/api/works/${encodeURIComponent(id)}`);
}

/**
 * Keeps a work that was put together, and returns the id it is kept under: as
 * a new work, or in place of the one that has the id it is given. The server
 * refuses to replace somebody else's.
 */
export function keepWork(
  id: string | null,
  work: WorkDesign,
): Promise<Result<{ id: string }, ApiError>> {
  return request(id === null ? "/api/works" : `/api/works/${encodeURIComponent(id)}`, {
    method: id === null ? "POST" : "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(work),
  });
}

/**
 * Opens a work of maps: where the player is in it, the map they are on, and
 * their monster there. It is a POST, because the first time it is what gives
 * them that monster.
 */
export function playWork(id: string): Promise<Result<WorkPlay, ApiError>> {
  return request(`/api/works/${encodeURIComponent(id)}/play`, { method: "POST" });
}

/** Stores where the player is in a work. The server refuses anywhere they cannot have walked to. */
export function putWorkSave(id: string, save: WorkSave): Promise<Result<WorkSave, ApiError>> {
  return request(`/api/works/${encodeURIComponent(id)}/save`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(save),
    // Lets the request finish even if the page is closed right after the last step.
    keepalive: true,
  });
}

/**
 * Goes through the way out the server has the player on, in a work. As in
 * the game that comes with the app there is nothing to send. The answer says
 * whether that was the end of the work, and no more: where the player is now
 * is asked by opening the work again.
 */
export function travelInWork(id: string): Promise<Result<WorkTravel, ApiError>> {
  return request(`/api/works/${encodeURIComponent(id)}/travel`, { method: "POST" });
}

/** Starts a battle on the tile the server has the player on in a work, for their monster there. */
export function startWorkBattle(id: string): Promise<Result<BattleView, ApiError>> {
  return request(`/api/works/${encodeURIComponent(id)}/battles`, { method: "POST" });
}

/** Everything the player made, by name, whether or not it is put away. */
export function fetchMade(): Promise<Result<MadeThings, ApiError>> {
  return request("/api/made");
}

/** Takes something the player made off the lists, or puts it back on them. */
export function setPutAway(
  what: Made,
  id: string,
  putAway: boolean,
): Promise<Result<{ id: string; putAway: boolean }, ApiError>> {
  return request(`/api/${what}/${encodeURIComponent(id)}/put-away`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ putAway }),
  });
}

/**
 * Goes through the exit the server has the player standing on. Like starting
 * a battle, there is nothing to send: which exit and where it leads are both
 * the server's to say. The answer is where the player is now.
 */
export function travelThroughExit(): Promise<Result<SaveData, ApiError>> {
  return request("/api/travel", { method: "POST" });
}

/**
 * The player's monsters, the one that fights first. Each arrives with its
 * level and its health already worked out: the rules for that are the
 * server's, and this side only shows the answer.
 */
export function fetchMonsters(): Promise<Result<MonsterView[], ApiError>> {
  return request("/api/monsters");
}

/**
 * Starts a battle on the tile the server has the player on. There is nothing
 * to send: where the player is and who turns up are both the server's to say.
 */
export function startBattle(): Promise<Result<BattleView, ApiError>> {
  return request("/api/battles", { method: "POST" });
}

export function fetchBattle(id: string): Promise<Result<BattleView, ApiError>> {
  return request(`/api/battles/${encodeURIComponent(id)}`);
}

/**
 * Plays one turn. The move is the only thing the browser decides; `turn` is
 * the count it was last shown, so that a request sent twice is refused the
 * second time instead of playing two turns.
 */
export function playTurn(
  id: string,
  moveId: string,
  turn: number,
): Promise<Result<TurnOutcome, ApiError>> {
  return request(`/api/battles/${encodeURIComponent(id)}/turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ moveId, turn }),
  });
}
