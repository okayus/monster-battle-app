/**
 * The map of the game that comes with the app.
 *
 * The walking is `MapView`'s, which knows nothing of whose map it is. This
 * file says what is asked of the server in this game: where the player is
 * when the screen opens, and the three requests a walk makes.
 *
 * Going to another map is not decided here either. The screen asks the server
 * to take the player through the exit they are on, waits for the answer, and
 * then loads whatever the server says is true now.
 */

import { useCallback, useMemo, useState } from "react";

import { ok } from "@mba/core";
import type { GameMap, Position, Result } from "@mba/core";

import { fetchMap, fetchSave, putSave, startBattle, travelThroughExit } from "../api.js";
import type { ApiError } from "../api.js";
import { Loaded, remember } from "../loaded.js";
import { fetchWornLook } from "../look/load.js";
import type { WornLook } from "../look/load.js";
import { hrefs } from "../route.js";
import { MapView } from "./MapView.js";
import type { Server } from "./MapView.js";

/** Where the player is, with the map that is on. */
interface Arrival {
  map: GameMap;
  start: Position;
}

/** The save says which map the player is on, so it is fetched first. */
async function arrive(): Promise<Result<Arrival, ApiError>> {
  const save = await fetchSave();
  if (!save.ok) return save;
  const map = await fetchMap(save.value.mapId);
  if (!map.ok) return map;
  return ok({ map: map.value, start: save.value.position });
}

/**
 * Everything one arrival asks the server for, started together.
 *
 * What the player looks like is asked for beside the map, not before it:
 * walking does not wait for a picture.
 *
 * Both requests are started here, by the screen, and handed down as promises
 * (loaded.tsx). Nothing further down makes one.
 */
function requests(count: number) {
  return { count, loading: remember(arrive()), worn: remember(fetchWornLook()) };
}

export function MapScreen() {
  /** `count` goes up by one each time the player has gone through an exit. */
  const [arrival, setArrival] = useState(() => requests(0));

  // After an exit, the screen is loaded the way it is loaded when it is
  // opened: the save, then the map it names. What is on screen after
  // travelling is therefore what a reload would show, by construction.
  //
  // The next arrival takes the screen only once its answer is in. Until
  // then the map the player left stays up, instead of giving way to
  // "loading".
  const onTravelled = useCallback(() => {
    const next = requests(arrival.count + 1);
    void next.loading.then(() => setArrival(next));
  }, [arrival.count]);

  return (
    <Loaded
      from={arrival.loading}
      waiting={<p>読み込み中…</p>}
      failed={(error) => <p role="alert">マップを読み込めなかった（{error.kind}）</p>}
    >
      {({ map, start }) => (
        // Keyed by arrival, so each one starts from a fresh position and
        // saver — also when an exit leads to another tile of the same map.
        <Arrived
          key={arrival.count}
          map={map}
          start={start}
          wearing={arrival.worn}
          onTravelled={onTravelled}
        />
      )}
    </Loaded>
  );
}

function Arrived({
  map,
  start,
  wearing,
  onTravelled,
}: Arrival & {
  /** What the player looks like, on its way or already here. */
  wearing: Promise<Result<WornLook, ApiError>>;
  /** Called once the server has taken the player through an exit. */
  onTravelled: () => void;
}) {
  const server = useMemo<Server>(
    () => ({
      save: (at) => putSave({ mapId: map.id, position: at }),
      travel: async () => {
        const result = await travelThroughExit();
        if (!result.ok) return result;
        onTravelled();
        return ok("moved");
      },
      search: async () => {
        const result = await startBattle();
        return result.ok ? ok(hrefs.battle(result.value.id)) : result;
      },
    }),
    [map.id, onTravelled],
  );

  return (
    <section aria-label="マップ">
      <h2>{map.name}</h2>
      <MapView map={map} about={map.name} start={start} wearing={wearing} server={server} />
    </section>
  );
}
