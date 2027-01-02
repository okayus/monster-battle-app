/**
 * A monster's picture, by the id of the skin it is drawn in.
 *
 * For a picture that is chosen on the page it is shown on, where there was no
 * request to start it with: it is asked for when it is first shown
 * (`MonsterSprite` is handed a request that is under way already). The id it
 * is given first is the one it asks for, so whoever shows another picture in
 * the same place gives it a `key` that changes with the id.
 */

import { useState } from "react";

import { fetchSkin } from "./api.js";
import { MonsterSprite } from "./MonsterSprite.js";

export function Portrait({ skinId, size }: { skinId: string; size: string }) {
  // By its id: a drawing that is on no list any more is drawn all the same.
  const [picture] = useState(() => fetchSkin(skinId));
  return <MonsterSprite picture={picture} size={size} />;
}
