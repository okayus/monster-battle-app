/**
 * The screens, for whoever plays: which one the address asks for, and what is
 * in hand in the editors while they go from one to another.
 *
 * All that is kept here is somebody's. The caller shows this once it knows
 * whose, and reads the page again for somebody else.
 */

import { useReducer, useState } from "react";
import type { CSSProperties } from "react";

import type { KeptMap, KeptStage, KeptWork, OfferedMove, OfferedSpecies, People } from "@mba/core";
import type { Skin } from "@mba/sprite";

import { BattleScreen } from "./battle/BattleScreen.js";
import type { Back } from "./battle/BattleScreen.js";
import { DOTS_DRAFT, fromSkin } from "./editor/model.js";
import { SkinEditor } from "./editor/SkinEditor.js";
import type { Saved } from "./keeping.js";
import { LookScreen } from "./look/LookScreen.js";
import { MadeScreen } from "./made/MadeScreen.js";
import { MAP_DRAFT } from "./map-editor/draft.js";
import { MapEditor } from "./map-editor/MapEditor.js";
import { paint } from "./map-editor/model.js";
import { MapScreen } from "./map/MapScreen.js";
import { newMonster, shaped } from "./monster-editor/model.js";
import { MonsterEditor } from "./monster-editor/MonsterEditor.js";
import { MonstersScreen } from "./MonstersScreen.js";
import { PEN_DRAFT, fromSkin as penFromSkin } from "./pen/model.js";
import { PenEditor } from "./pen/PenEditor.js";
import { PeopleScreen } from "./people/PeopleScreen.js";
import { hrefs } from "./route.js";
import type { Route } from "./route.js";
import { SavedSkin } from "./SavedSkin.js";
import { STAGE_DRAFT } from "./stage-editor/draft.js";
import { made } from "./stage-editor/model.js";
import { StageEditor } from "./stage-editor/StageEditor.js";
import { StageScreen } from "./stage/StageScreen.js";
import { asLeft, useDraft } from "./useDraft.js";
import { WORK_DRAFT, arranged } from "./work-editor/model.js";
import { WorkEditor } from "./work-editor/WorkEditor.js";
import { WorkScreen } from "./work/WorkScreen.js";
import { WorksScreen } from "./work/WorksScreen.js";

const columns: CSSProperties = { display: "flex", gap: "3rem", flexWrap: "wrap" };

/** Where a battle leads back to: the map it began on, or the work it is in. */
function backFrom(workId: string | undefined): Back {
  return workId === undefined
    ? { href: hrefs.map, label: "マップに戻る" }
    : { href: hrefs.work(workId), label: "さくひんに戻る" };
}

export function Screens({
  route,
  people,
  onPeople,
}: {
  route: Route;
  /** Everybody who plays, and which of them it is. */
  people: People;
  onPeople: (people: People) => void;
}) {
  // What is in hand in the editors is kept here, above the screens, so that
  // a look at the map does not throw it away. The browser keeps it as well,
  // so it is there after a reload.
  const { me } = people;
  const [editor, setEditor] = useState(() => asLeft(DOTS_DRAFT, me));
  const [pen, setPen] = useState(() => asLeft(PEN_DRAFT, me));
  const [making, tellMaking] = useReducer(made, me, () => asLeft(STAGE_DRAFT, me));
  const [arranging, tellArranging] = useReducer(arranged, me, () => asLeft(WORK_DRAFT, me));
  const [painting, tellPainting] = useReducer(paint, me, () => asLeft(MAP_DRAFT, me));
  // The monster in the making is kept for as long as the page is open, and no longer: it is a name and three numbers.
  const [shaping, tellShaping] = useReducer(shaped, undefined, newMonster);
  const unkept = {
    dots: useDraft(DOTS_DRAFT, editor, me),
    pen: useDraft(PEN_DRAFT, pen, me),
    stage: useDraft(STAGE_DRAFT, making, me),
    work: useDraft(WORK_DRAFT, arranging, me),
    map: useDraft(MAP_DRAFT, painting, me),
  };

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

  /** Opens one of the player's maps in the map editor, to be mended as a stage is. */
  const openMap = (map: KeptMap, offered: readonly OfferedSpecies[]) => {
    tellPainting({ kind: "opened", map, offered: offered.map((species) => species.id) });
    window.location.hash = hrefs.mapEditor;
  };

  /**
   * Opens one of the player's monsters in the monster editor in the same way.
   * A monster is written over as well.
   */
  const openMonster = (species: OfferedSpecies, moves: readonly OfferedMove[]) => {
    tellShaping({ kind: "opened", species, offered: moves.map((move) => move.id) });
    window.location.hash = hrefs.monsterEditor;
  };

  /** Opens one of the player's moves in the small form of the monster editor. The monster in hand stays. */
  const openMove = (move: OfferedMove) => {
    tellShaping({ kind: "move_opened", move });
    window.location.hash = hrefs.monsterEditor;
  };

  /**
   * What was mended is under another id from here on. The server has seen to
   * the works and the monsters it keeps, and this to the ones in the making.
   */
  const tellMended = (what: "skins" | "stages" | "maps", { id, from, name }: Saved) => {
    if (from === null) return;
    tellArranging({ kind: "mended", what, from, to: id, name });
    if (what === "skins") tellShaping({ kind: "mended", from, to: id });
  };

  return (
    <>
      {route.screen === "map" && <MapScreen />}

      {route.screen === "battle" && (
        <BattleScreen key={route.battleId} id={route.battleId} back={backFrom(route.workId)} />
      )}

      {route.screen === "monsters" && <MonstersScreen />}

      {route.screen === "works" && <WorksScreen />}

      {route.screen === "work" && (
        <WorkScreen key={route.workId} id={route.workId} onOpen={openWork} />
      )}

      {route.screen === "workEditor" && (
        <WorkEditor
          state={arranging}
          dispatch={tellArranging}
          unkept={unkept.work}
          // As with a stage: the address plays the work that came back out of the database.
          onSaved={(id) => {
            window.location.hash = hrefs.work(id);
          }}
        />
      )}

      {route.screen === "mapEditor" && (
        <MapEditor
          state={painting}
          dispatch={tellPainting}
          unkept={unkept.map}
          // A map is played in a work, so the editor stays where it is.
          onSaved={(saved) => tellMended("maps", saved)}
        />
      )}

      {route.screen === "monsterEditor" && <MonsterEditor state={shaping} dispatch={tellShaping} />}

      {route.screen === "made" && (
        <MadeScreen
          onSkin={open}
          onStage={openStage}
          onWork={openWork}
          onMap={openMap}
          onMonster={openMonster}
          onMove={openMove}
        />
      )}

      {route.screen === "stage" && (
        <StageScreen key={route.stageId} id={route.stageId} onOpen={openStage} />
      )}

      {route.screen === "stageEditor" && (
        <StageEditor
          state={making}
          dispatch={tellMaking}
          unkept={unkept.stage}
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
            unkept={unkept.dots}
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
            unkept={unkept.pen}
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

      {route.screen === "people" && (
        <PeopleScreen people={people} first={false} onChange={onPeople} />
      )}
    </>
  );
}
