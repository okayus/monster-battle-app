/**
 * Player-facing SPA shell.
 *
 * Three screens are planned (docs/01-architecture.md):
 *   game     — tile map + turn-based battle
 *   settings — account / preferences, and the entry point to the skin editor
 *   editor   — the dot-art editor that produces a skin
 *
 * Ten slices are wired up so far: the map you can walk on, battles against
 * what lives in the grass, the monsters you own, a stage you run and jump
 * through and the editor that makes one, the two editors that produce a skin
 * — one paints dots, one draws lines — choosing what to wear, the works that
 * drawings and stages are put together into, and the list of all that was
 * made. See docs/05-roadmap.md for the order they were built in.
 */

import { useReducer, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

import type { KeptStage, KeptWork } from "@mba/core";
import type { Skin } from "@mba/sprite";

import { BattleScreen } from "./battle/BattleScreen.js";
import { fromSkin, newEditor } from "./editor/model.js";
import { SkinEditor } from "./editor/SkinEditor.js";
import type { Saved } from "./keeping.js";
import { useSettled } from "./loaded.js";
import { LookScreen } from "./look/LookScreen.js";
import { MadeScreen } from "./made/MadeScreen.js";
import { MapScreen } from "./map/MapScreen.js";
import { MonstersScreen } from "./MonstersScreen.js";
import { startingPen, useDraft } from "./pen/draft.js";
import { fromSkin as penFromSkin } from "./pen/model.js";
import { PenEditor } from "./pen/PenEditor.js";
import { hrefs, parseRoute } from "./route.js";
import type { Route } from "./route.js";
import { SavedSkin } from "./SavedSkin.js";
import { made, newStage } from "./stage-editor/model.js";
import { StageEditor } from "./stage-editor/StageEditor.js";
import { StageScreen } from "./stage/StageScreen.js";
import { arranged, newWork } from "./work-editor/model.js";
import { WorkEditor } from "./work-editor/WorkEditor.js";
import { WorkScreen } from "./work/WorkScreen.js";
import { WorksScreen } from "./work/WorksScreen.js";

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * The current screen, read from the URL (see route.ts). Subscribing to the
 * hash rather than copying it into state means the address bar and the screen
 * cannot disagree.
 */
function useRoute(): Route {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  return parseRoute(hash);
}

/**
 * Proves the Vite dev server's /api proxy reaches the Hono process. Like the
 * calls in api.ts it never rejects: not reaching the API is something to
 * show, so it is a value.
 */
function checkHealth(): Promise<string> {
  return fetch("/api/health")
    .then((r) => r.json())
    .then((body: { status: string }) => body.status)
    .catch((e: unknown) => `unreachable: ${String(e)}`);
}

const page: CSSProperties = {
  fontFamily: "ui-monospace, monospace",
  padding: "2rem",
  lineHeight: 1.8,
};

/** Onto another line where the window is narrow, and a name of a screen is never broken in two. */
const nav: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "0 1.5rem",
  whiteSpace: "nowrap",
};

const columns: CSSProperties = { display: "flex", gap: "3rem", flexWrap: "wrap" };

export function App() {
  const [checking] = useState(checkHealth);
  const health = useSettled(checking) ?? "...";
  const route = useRoute();
  // The drawings in progress are kept up here, above the screens, so that a
  // look at the map does not throw them away. The pen editor's is kept in the
  // browser as well, and is there after a reload. The dot editor's is not.
  const [editor, setEditor] = useState(newEditor);
  const [pen, setPen] = useState(startingPen);
  const unkept = useDraft(pen);
  // The stage in the making and the work in the making are up here for the
  // same reason. Neither is kept in the browser: a reload begins a new one.
  const [making, tellMaking] = useReducer(made, undefined, newStage);
  const [arranging, tellArranging] = useReducer(arranged, undefined, newWork);

  /**
   * Opens a saved skin in the editor that draws its kind, and goes there. A
   * skin is dots or lines for good, so there is only ever one editor for it.
   * The player's own is mended there. Out of anybody else's comes a new one.
   */
  const open = (id: string, skin: Skin, mine: boolean) => {
    const from = mine ? id : null;
    if (skin.formatVersion === 1) {
      setEditor(fromSkin(skin, from));
      window.location.hash = hrefs.skin(id);
    } else {
      setPen(penFromSkin(skin, from));
      window.location.hash = hrefs.drawn(id);
    }
  };

  /**
   * Opens a kept stage in the stage editor, in place of the one in the
   * making, and goes there: to be mended, or to begin a new one from, as with
   * a skin.
   */
  const openStage = (stage: KeptStage) => {
    tellMaking({ kind: "opened", design: stage, id: stage.mine ? stage.id : null });
    window.location.hash = hrefs.stageEditor;
  };

  /**
   * Opens a work in the work editor in the same way. A work is written over:
   * what is kept of it afterwards is the same work.
   */
  const openWork = (work: KeptWork) => {
    tellArranging({ kind: "opened", work });
    window.location.hash = hrefs.workEditor;
  };

  /**
   * What was mended is under another id from here on. The server has seen to
   * the works it keeps, and this to the one in the making.
   */
  const tellMended = (what: "skins" | "stages", { id, from, name }: Saved) => {
    if (from !== null) tellArranging({ kind: "mended", what, from, to: id, name });
  };

  const inWorks =
    route.screen === "works" || route.screen === "work" || route.screen === "workEditor";

  return (
    <main style={page}>
      <h1>Monster Battle</h1>
      <nav style={nav} aria-label="画面">
        <a href={hrefs.map} aria-current={route.screen === "map" ? "page" : undefined}>
          マップ
        </a>
        <a href={hrefs.monsters} aria-current={route.screen === "monsters" ? "page" : undefined}>
          なかま
        </a>
        {/* One link for the three screens a work has: the list leads to the other two. */}
        <a href={hrefs.works} aria-current={inWorks ? "page" : undefined}>
          さくひん
        </a>
        <a href={hrefs.made} aria-current={route.screen === "made" ? "page" : undefined}>
          つくったもの
        </a>
        <a href={hrefs.stage} aria-current={route.screen === "stage" ? "page" : undefined}>
          ステージ
        </a>
        <a
          href={hrefs.stageEditor}
          aria-current={route.screen === "stageEditor" ? "page" : undefined}
        >
          ステージエディタ
        </a>
        <a href={hrefs.look} aria-current={route.screen === "look" ? "page" : undefined}>
          きがえ
        </a>
        <a href={hrefs.editor} aria-current={route.screen === "editor" ? "page" : undefined}>
          スキンエディタ
        </a>
        <a href={hrefs.pen} aria-current={route.screen === "pen" ? "page" : undefined}>
          ペンエディタ
        </a>
      </nav>
      <p>
        API 疎通: <strong>{health}</strong>
      </p>

      {route.screen === "map" && <MapScreen />}

      {route.screen === "battle" && <BattleScreen key={route.battleId} id={route.battleId} />}

      {route.screen === "monsters" && <MonstersScreen />}

      {route.screen === "works" && <WorksScreen />}

      {route.screen === "work" && (
        <WorkScreen key={route.workId} id={route.workId} onOpen={openWork} />
      )}

      {route.screen === "workEditor" && (
        <WorkEditor
          state={arranging}
          dispatch={tellArranging}
          // As with a stage: the address plays the work that came back out of the database.
          onSaved={(id) => {
            window.location.hash = hrefs.work(id);
          }}
        />
      )}

      {route.screen === "made" && (
        <MadeScreen onSkin={open} onStage={openStage} onWork={openWork} />
      )}

      {route.screen === "stage" && (
        <StageScreen key={route.stageId} id={route.stageId} onOpen={openStage} />
      )}

      {route.screen === "stageEditor" && (
        <StageEditor
          state={making}
          dispatch={tellMaking}
          // As with a skin: the address shows the stage that came back out of the database.
          onSaved={(saved) => {
            tellMended("stages", saved);
            window.location.hash = hrefs.stageOf(saved.id);
          }}
        />
      )}

      {route.screen === "look" && <LookScreen />}

      {route.screen === "editor" && (
        <div style={columns}>
          <SkinEditor
            state={editor}
            onChange={setEditor}
            onSaved={(saved) => {
              tellMended("skins", saved);
              // Saving a skin navigates to its address. That address shows the
              // same skin after a reload, which is the evidence that it came
              // back out of the database and not out of memory.
              window.location.hash = hrefs.skin(saved.id);
            }}
          />
          {route.skinId !== null && (
            <SavedSkin key={route.skinId} id={route.skinId} onOpen={open} />
          )}
        </div>
      )}

      {route.screen === "pen" && (
        <div style={columns}>
          <PenEditor
            state={pen}
            onChange={setPen}
            unkept={unkept}
            // The same evidence as the dot editor's: the address shows what
            // came back out of the database.
            onSaved={(saved) => {
              tellMended("skins", saved);
              window.location.hash = hrefs.drawn(saved.id);
            }}
          />
          {route.skinId !== null && (
            <SavedSkin key={route.skinId} id={route.skinId} onOpen={open} />
          )}
        </div>
      )}
    </main>
  );
}
