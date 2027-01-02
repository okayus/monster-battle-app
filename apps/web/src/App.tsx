/**
 * Player-facing SPA shell.
 *
 * Three screens are planned (docs/01-architecture.md):
 *   game     — tile map + turn-based battle
 *   settings — account / preferences, and the entry point to the skin editor
 *   editor   — the dot-art editor that produces a skin
 *
 * Thirteen slices are wired up so far: the map you can walk on, battles
 * against what lives in the grass, the monsters you own, a stage you run and
 * jump through and the editor that makes one, the editor that paints a map,
 * the editor that makes a monster and its moves, the two editors that produce
 * a skin — one paints dots, one draws lines — choosing what to wear, the
 * works that drawings are put together into with stages or with maps, the
 * list of all that was made, and who plays. See docs/05-roadmap.md for the
 * order they were built in.
 *
 * The screens themselves are in Screens.tsx. This is what is around them, and
 * what comes before them: knowing who plays.
 */

import { useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

import type { People } from "@mba/core";

import { fetchPeople } from "./api.js";
import { useSettled } from "./loaded.js";
import { mustPick, myName } from "./people/model.js";
import { PeopleScreen } from "./people/PeopleScreen.js";
import { hrefs, parseRoute } from "./route.js";
import type { Route } from "./route.js";
import { Screens } from "./Screens.js";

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
  // What somebody called a thing may be long, with nowhere in it to break a
  // line. It is broken where the line ends, and the page is no wider for it.
  overflowWrap: "anywhere",
};

/** Onto another line where the window is narrow, and a name of a screen is never broken in two. */
const nav: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "0 1.5rem",
  whiteSpace: "nowrap",
};

export function App() {
  const [checking] = useState(checkHealth);
  const health = useSettled(checking) ?? "...";
  const route = useRoute();
  // Whose the screens are has to be known before there is one: the first
  // thing the pen editor does is to look for what this person left in it.
  const [asking, setAsking] = useState(fetchPeople);
  const answer = useSettled(asking);
  // What was changed on this page since that was asked.
  const [since, setSince] = useState<People | null>(null);
  const people = since ?? (answer?.ok === true ? answer.value : null);
  const asked = people !== null && mustPick(people);

  return (
    <main style={page}>
      <h1>Monster Battle</h1>
      <Nav route={route} who={people === null || asked ? null : myName(people)} />
      <p>
        API 疎通: <strong>{health}</strong>
      </p>

      {answer?.ok === false && (
        <p role="alert">
          だれが使うかを読み込めなかった（{answer.error.kind}）{" "}
          <button type="button" onClick={() => setAsking(fetchPeople())}>
            もういちど読み込む
          </button>
        </p>
      )}
      {people !== null &&
        (asked ? (
          <PeopleScreen people={people} first onChange={setSince} />
        ) : (
          <Screens route={route} people={people} onPeople={setSince} />
        ))}
    </main>
  );
}

function Nav({
  route,
  who,
}: {
  route: Route;
  /** What whoever plays is called. Null while nobody knows. */
  who: string | null;
}) {
  const inWorks =
    route.screen === "works" ||
    route.screen === "work" ||
    route.screen === "workEditor" ||
    // A battle in a work is a part of playing that work.
    (route.screen === "battle" && route.workId !== undefined);
  return (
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
      <a href={hrefs.mapEditor} aria-current={route.screen === "mapEditor" ? "page" : undefined}>
        マップエディタ
      </a>
      <a
        href={hrefs.monsterEditor}
        aria-current={route.screen === "monsterEditor" ? "page" : undefined}
      >
        モンスターエディタ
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
      <a href={hrefs.people} aria-current={route.screen === "people" ? "page" : undefined}>
        つかう人{who === null ? "" : `: ${who}`}
      </a>
    </nav>
  );
}
