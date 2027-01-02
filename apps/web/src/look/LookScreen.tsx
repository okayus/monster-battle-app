/**
 * The dressing screen: which skin to wear, which parts to take from other
 * skins, and which colours to wear them in.
 *
 * What is being edited is a recipe (`Appearance`), a few dozen bytes of ids
 * and colours. Every choice is a pure function from `model.ts` applied to it,
 * and the preview is that recipe put together by `composeAppearance` — the
 * function the map uses to draw the player, and the one the server uses to
 * check what it is sent.
 *
 * The skin to wear can be chosen by name or by picture. The pictures can be
 * put in the order of how much they look like something drawn on a pad; that
 * changes which picture comes first and nothing else, and is not part of the
 * recipe (`shapes.ts`).
 *
 * "保存した" is said of the recipe as it was sent, and of no other
 * (`isAsSaved`).
 *
 * Nothing here is a defence. The server validates every recipe again.
 */

import { useState } from "react";
import type { CSSProperties } from "react";

import { PART_SLOTS, coloursOf, composeAppearance } from "@mba/sprite";
import type { Appearance } from "@mba/sprite";

import { putAppearance } from "../api.js";
import type { ApiError } from "../api.js";
import { PART_NAMES } from "../editor/names.js";
import { asSent, isAsSaved } from "../keeping.js";
import type { SaveState } from "../keeping.js";
import { nameOf } from "../listed.js";
import { Loaded } from "../loaded.js";
import { Playing } from "../Playing.js";
import { hrefs } from "../route.js";
import { fetchCloset } from "./load.js";
import type { Closet } from "./load.js";
import { colourWorn, dye, fitting, swappable, takePart, trimmed, undye, wear } from "./model.js";
import { SkinFinder } from "./SkinFinder.js";

export function LookScreen() {
  const [loading] = useState(fetchCloset);

  return (
    <Loaded
      from={loading}
      waiting={<p>読み込み中…</p>}
      failed={(error) => (
        <section aria-label="きがえ">
          <p role="alert">きがえを読み込めなかった（{error.kind}）</p>
        </section>
      )}
    >
      {({ skins, appearance, drawings }) => (
        <Wardrobe skins={skins} worn={appearance} drawings={drawings} />
      )}
    </Loaded>
  );
}

// ---------------------------------------------------------------------------

const columns: CSSProperties = {
  display: "flex",
  gap: "2rem",
  flexWrap: "wrap",
  alignItems: "flex-start",
};
const stack: CSSProperties = { display: "grid", gap: "0.75rem", justifyItems: "start" };
const row: CSSProperties = {
  display: "flex",
  gap: "0.75rem",
  flexWrap: "wrap",
  alignItems: "center",
};

// The <svg> has a viewBox and no size of its own, so it fills this box.
const box: CSSProperties = {
  width: "12rem",
  height: "12rem",
  border: "1px solid #888",
  background: "#ffffff",
  lineHeight: 0,
};

const recipe: CSSProperties = {
  margin: 0,
  padding: "0.5rem",
  background: "#f0f0f0",
  maxWidth: "24rem",
  whiteSpace: "pre-wrap",
  wordBreak: "break-all",
  lineHeight: 1.4,
};

const shelfBox: CSSProperties = { marginBottom: "1.5rem" };

const note: CSSProperties = { margin: "0.5rem 0 0" };

function Wardrobe({
  skins,
  worn,
  drawings,
}: {
  skins: Closet["skins"];
  /** The look as the server has it: what the screen opens on. */
  worn: Appearance;
  drawings: Closet["drawings"];
}) {
  const [appearance, setAppearance] = useState(worn);
  const [save, setSave] = useState<SaveState<ApiError>>({ kind: "idle" });

  // The drawing of every skin that can be chosen here arrived with the list of
  // them (load.ts). So a choice never has anything to wait for, and there is
  // nothing to fetch after the screen opens.
  const look = composeAppearance(appearance, drawings);
  const colours = look === undefined ? [] : coloursOf(look);
  const fits = fitting(appearance, drawings);
  const toSend = look === undefined ? fits : trimmed(fits, look);
  // A skin drawn in lines is worn whole: there is no part of it to replace.
  const wornWhole = drawings.get(appearance.skinId)?.formatVersion === 2;
  const partSkins = swappable(skins, appearance.skinId, drawings);

  const onSave = async () => {
    setSave({ kind: "saving" });
    const sent = toSend;
    const result = await putAppearance(sent);
    // Of what was sent. What was chosen since is not saved, and is not said to be.
    setSave(
      result.ok ? { kind: "saved", sent: asSent(sent) } : { kind: "failed", error: result.error },
    );
  };

  return (
    <section aria-label="きがえ">
      <h2>きがえ</h2>

      <fieldset style={shelfBox}>
        <legend>絵から選ぶ</legend>
        <SkinFinder
          skins={skins}
          drawings={drawings}
          wornId={appearance.skinId}
          onWear={(skinId) => setAppearance(wear(appearance, skinId))}
        />
        <p style={note}>
          絵を押すと、そのスキンを着る。下の「着るスキン」で選ぶのと同じ。絵は描いたときの色のまま。
        </p>
        <p style={note}>
          左の欄に形を描くと、輪郭が似ている順に並ぶ。比べるのは形だけで、色は見ない。線はこのブラウザの中で比べていて、どこにも送らない。
        </p>
      </fieldset>

      <div style={columns}>
        <div style={stack}>
          <div style={box} data-look>
            {look !== undefined && <Playing skin={look} colours={appearance.colours} />}
          </div>

          <div style={row}>
            <button
              type="button"
              disabled={look === undefined || save.kind === "saving"}
              onClick={() => void onSave()}
            >
              {save.kind === "saving" ? "保存中…" : "この見た目にする"}
            </button>
            <span role="status">{isAsSaved(save, toSend) ? "保存した" : ""}</span>
          </div>
          {save.kind === "failed" && <p role="alert">保存できなかった（{save.error.kind}）</p>}
          <p style={{ margin: 0 }}>
            保存すると、<a href={hrefs.map}>マップ</a>の自分がこの見た目になる。
          </p>
        </div>

        <div style={stack}>
          <label>
            着るスキン{" "}
            <select
              value={appearance.skinId}
              onChange={(event) => setAppearance(wear(appearance, event.target.value))}
            >
              {skins.map((skin) => (
                <option key={skin.id} value={skin.id}>
                  {nameOf(skin)}
                </option>
              ))}
            </select>
          </label>

          <fieldset>
            <legend>パーツ</legend>
            {wornWhole ? (
              <p style={{ margin: 0 }}>
                線で描いたスキンは、まるごと着る。パーツは取り替えられない。
              </p>
            ) : (
              <>
                <div style={stack}>
                  {PART_SLOTS.map((slot) => (
                    <label key={slot}>
                      {PART_NAMES[slot]}{" "}
                      <select
                        value={appearance.parts[slot] ?? ""}
                        onChange={(event) =>
                          setAppearance(takePart(appearance, slot, event.target.value || null))
                        }
                      >
                        <option value="">着ているスキンのもの</option>
                        {partSkins.map((skin) => (
                          <option key={skin.id} value={skin.id}>
                            {nameOf(skin)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                <p style={{ margin: "0.25rem 0 0" }}>
                  ドットのスキンは、どれも同じ大きさのキャンバスに描いてあるので、どれと取り替えても位置が合う。線で描いたスキンのパーツは、ここには出ない。
                </p>
              </>
            )}
          </fieldset>

          <fieldset>
            <legend>色</legend>
            <div style={row}>
              {colours.map((entry) => (
                <label key={entry.id}>
                  {entry.id}{" "}
                  <input
                    type="color"
                    aria-label={`${entry.id} の色`}
                    value={colourWorn(appearance.colours, entry.id) ?? entry.hex}
                    onChange={(event) =>
                      setAppearance(dye(appearance, entry.id, event.target.value))
                    }
                  />
                </label>
              ))}
              <button
                type="button"
                disabled={appearance.colours.length === 0}
                onClick={() => setAppearance(undye(appearance))}
              >
                描いた色に戻す
              </button>
            </div>
            <p style={{ margin: "0.25rem 0 0" }}>
              色は名前で決まる。hair を変えると、どのスキンのパーツでも hair
              で塗ったところが変わる。
            </p>
          </fieldset>

          <div>
            <p style={{ margin: 0 }}>
              <code>PUT /api/appearance</code> に送るのはこれだけ。絵は送らない。
            </p>
            <pre style={recipe} data-recipe>
              {JSON.stringify(toSend)}
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
