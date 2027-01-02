/**
 * What is being said, laid over the top of the view: who says it, the words,
 * and under them the button that goes on, or the answers to a question. What
 * is given is shown in the same place, and nobody says it.
 *
 * The words are a script's, and a script is something somebody writes. So are
 * the names of the two who talk, in a work. They are put on the page as text
 * and in no other way: not as markup, not in an attribute, not in a style.
 * Whatever a line is made of, it is shown as the characters it is
 * (docs/05-roadmap.md, Step 18).
 */

import { memo } from "react";
import type { CSSProperties, Dispatch } from "react";

import type { TalkSpeaker } from "@mba/core";

import type { PlayEvent, Said } from "./model.js";
import { span } from "./Scene.js";

/** Under the tally, and as far from the sides of the view as the tally is. */
const place: CSSProperties = {
  position: "absolute",
  left: "0.5rem",
  top: "2.75rem",
};

const box: CSSProperties = {
  padding: "0.5rem 0.75rem",
  borderRadius: "0.75rem",
  border: "2px solid #333333",
  background: "#ffffff",
  color: "#222222",
  // To be read, however small the stage is.
  fontSize: "1rem",
};

const speaker: CSSProperties = { display: "block", fontSize: "0.875rem", fontWeight: "bold" };

/** A line with no space in it is broken where the balloon ends, and not left to stick out. */
const words: CSSProperties = { margin: "0 0 0.5rem", overflowWrap: "anywhere" };

const answers: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "0.5rem" };

const answer: CSSProperties = { textAlign: "left", overflowWrap: "anywhere" };

/** The answer the keys would give. */
const pickedOut: CSSProperties = {
  ...answer,
  outline: "3px solid #e07b39",
  outlineOffset: "1px",
};

/**
 * The balloon. Remembered, so that it is put together again when what is said
 * changes, and not for every frame that goes by while it is read.
 */
export const Balloon = memo(function Balloon({
  talk,
  names,
  across,
  dispatch,
}: {
  /** What is on show, or null while nobody talks. */
  talk: Said | null;
  /** What each of the two who talk is called. */
  names: Readonly<Record<TalkSpeaker, string>>;
  /** How wide the view under it is at its widest, in tiles. */
  across: number;
  dispatch: Dispatch<PlayEvent>;
}) {
  return (
    // On the page whether or not anybody is talking, so that what is put in it is read out.
    <div aria-live="polite" style={{ ...place, width: `calc(min(100%, ${span(across)}) - 1rem)` }}>
      {talk !== null && (
        <div data-balloon style={box}>
          {talk.phase === "given" ? (
            <p data-given style={words}>
              かぎをもらった！
            </p>
          ) : (
            <p style={words}>
              <span data-speaker style={speaker}>
                {names[talk.who]}
              </span>
              <span data-line>{talk.text}</span>
            </p>
          )}
          {talk.phase !== "asking" ? (
            <button type="button" onClick={() => dispatch({ kind: "went_on" })}>
              つぎへ
            </button>
          ) : (
            <div role="group" aria-label="こたえ" style={answers}>
              {/* The answers of a question never reorder, so an answer's place is a stable key. */}
              {talk.answers.map((text, at) => (
                <button
                  key={at}
                  type="button"
                  aria-current={at === talk.choice ? "true" : undefined}
                  style={at === talk.choice ? pickedOut : answer}
                  onClick={() => dispatch({ kind: "answered", answer: at })}
                >
                  {text}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});
