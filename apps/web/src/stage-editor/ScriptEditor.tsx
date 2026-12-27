/**
 * What the friend says, as a list of lines to write: each with what can be
 * done to it, and under a question or a choice the lists that go on from
 * there.
 *
 * What a line can be, and what there is room for, is `script.ts`'s to say.
 * This file lays the script out, and says what was done to it.
 *
 * What is typed goes into the value of a plain text field, and is put on the
 * page in no other way. What an answer says is not in the name of the list
 * under it either: that goes by the answer's number.
 */

import { useState } from "react";
import type { CSSProperties } from "react";

import { TALK_FLAGS, TALK_LIMITS, TALK_SPEAKERS } from "@mba/core";
import type { TalkLine } from "@mba/core";

import { FLAG_NAMES, SPEAKER_NAMES } from "../stage/names.js";
import { AskedTwice } from "./AskedTwice.js";
import {
  LINE_KINDS,
  canAdd,
  canAddAnswer,
  canRemoveAnswer,
  hasLinesUnder,
  isBlank,
  linesIn,
} from "./script.js";
import type { LineKind, LinePlace, Lines, ListPlace, ScriptEdit } from "./script.js";

/** What each kind of line is called. A Record, so a kind without a name is a type error. */
const KIND_NAMES: Record<LineKind, string> = {
  say: "せりふ",
  ask: "しつもん",
  give: "わたす",
  if: "もし",
};

/** The two sides of a choice, as they go on from the flag that is picked for it. */
const SIDES = [
  { side: "yes", name: "あるとき" },
  { side: "no", name: "ないとき" },
] as const;

const row: CSSProperties = {
  display: "flex",
  gap: "0.375rem",
  flexWrap: "wrap",
  alignItems: "center",
};

/** The lines of a list, one under the other, with room on the left for their numbers. */
const list: CSSProperties = {
  display: "grid",
  gap: "0.5rem",
  margin: "0.5rem 0",
  paddingLeft: "1.75rem",
};

/** A list under a line: further in, with a line down its side for as long as it goes on. */
const under: CSSProperties = {
  margin: "0.5rem 0 0 0.25rem",
  paddingLeft: "0.625rem",
  borderLeft: "2px solid #bbbbbb",
};

const field: CSSProperties = { font: "inherit", padding: "0.25rem 0.375rem" };

/** What is typed gets the room that is left, and a row of its own where there is little. */
const words: CSSProperties = { ...field, flex: "1 0 30rem", minWidth: 0 };

const missing: CSSProperties = { ...words, outline: "2px solid #c0392b" };

/** Everything a part of the list needs to know of the rest. */
interface Desk {
  /** The whole script: how much room there is left is the same everywhere in it. */
  script: Lines;
  /** The field that has just been added, by its key. */
  added: string | null;
  /** Says what was done, and the key of the field that comes of it, if one does. */
  send: (edit: ScriptEdit, adds?: string) => void;
}

/** Where a field is, as a text no other field has: a line's own, or that of one of its answers. */
function keyOf({ list, line }: LinePlace, answer?: number): string {
  const steps = list.flatMap((step) => [step.line, step.under]);
  return [...steps, line, ...(answer === undefined ? [] : [answer])].join(".");
}

export function ScriptEditor({
  script,
  onEdit,
}: {
  script: Lines;
  onEdit: (edit: ScriptEdit) => void;
}) {
  const [added, setAdded] = useState<string | null>(null);
  const send: Desk["send"] = (edit, adds) => {
    setAdded(adds ?? null);
    onEdit(edit);
  };

  return (
    <>
      <p>
        <span data-lines>
          {linesIn(script) + 1}／{TALK_LIMITS.maxLines} 行
        </span>
      </p>
      <List desk={{ script, added, send }} lines={script} place={[]} name="台本" />
    </>
  );
}

/** A list of lines, and under it the buttons that add one more to its end. */
function List({
  desk,
  lines,
  place,
  name,
}: {
  desk: Desk;
  lines: Lines;
  place: ListPlace;
  name: string;
}) {
  return (
    <>
      <ol aria-label={name} style={list}>
        {/* A line has nothing to go by but its place: what it says is typed a letter at a time. */}
        {lines.map((line, at) => (
          <li key={at}>
            <Line
              desk={desk}
              line={line}
              at={{ list: place, line: at }}
              last={at === lines.length - 1}
            />
          </li>
        ))}
      </ol>
      <div role="group" aria-label={`${name}に足す`} style={row}>
        {LINE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            disabled={!canAdd(desk.script, place, kind)}
            onClick={() =>
              desk.send(
                { kind: "line_added", to: place, what: kind },
                keyOf({ list: place, line: lines.length }),
              )
            }
          >
            ＋{KIND_NAMES[kind]}
          </button>
        ))}
      </div>
    </>
  );
}

/** One line, and under it the lists that go on from it. */
function Line({
  desk,
  line,
  at,
  last,
}: {
  desk: Desk;
  line: TalkLine;
  at: LinePlace;
  /** Whether it is the last in its list. */
  last: boolean;
}) {
  const { script, added, send } = desk;
  return (
    <>
      <div style={row}>
        <strong>{KIND_NAMES[line.kind]}</strong>
        {(line.kind === "say" || line.kind === "ask") && (
          <>
            <OneOf
              label="話し手"
              from={TALK_SPEAKERS}
              names={SPEAKER_NAMES}
              value={line.who}
              onPick={() => send({ kind: "speaker_picked", at, who: line.who })}
            />
            <Words
              label="文"
              text={line.text}
              longest={TALK_LIMITS.maxTextLength}
              added={added === keyOf(at)}
              onType={(text) => send({ kind: "text_typed", at, text })}
            />
          </>
        )}
        {(line.kind === "give" || line.kind === "if") && (
          <OneOf
            label={line.kind === "give" ? "わたすもの" : "あるか見るもの"}
            from={TALK_FLAGS}
            names={FLAG_NAMES}
            value={line.flag}
            onPick={(flag) => send({ kind: "flag_picked", at, flag })}
          />
        )}
        {/* Together, so that a narrow window does not put half of them on another row. */}
        <span style={row}>
          <button
            type="button"
            aria-label="うえへ"
            disabled={at.line === 0}
            onClick={() => send({ kind: "line_moved", at, by: 1 })}
          >
            ↑
          </button>
          <button
            type="button"
            aria-label="したへ"
            disabled={last}
            onClick={() => send({ kind: "line_moved", at, by: 1 })}
          >
            ↓
          </button>
          <Remove
            of={line}
            takesMore={hasLinesUnder(line)}
            onRemove={() => send({ kind: "line_removed", at })}
          />
        </span>
      </div>

      {line.kind === "ask" && (
        <>
          {line.answers.map((answer, n) => (
            <div key={n} style={under}>
              <div style={row}>
                <span>こたえ {n + 1}</span>
                <Words
                  label={`こたえ ${n + 1}`}
                  text={answer.text}
                  longest={TALK_LIMITS.maxAnswerLength}
                  added={added === keyOf(at, n)}
                  onType={(text) => send({ kind: "answer_typed", at, answer: 1, text })}
                />
                <Remove
                  of={answer}
                  takesMore={answer.after.length > 0}
                  disabled={!canRemoveAnswer(line.answers)}
                  onRemove={() => send({ kind: "answer_removed", at, answer: n })}
                />
              </div>
              <List
                desk={desk}
                lines={answer.after}
                place={[...at.list, { line: at.line, under: n }]}
                name={`こたえ ${n + 1} のつづき`}
              />
            </div>
          ))}
          <div style={under}>
            <button
              type="button"
              disabled={!canAddAnswer(script, line.answers)}
              onClick={() => send({ kind: "answer_added", at }, keyOf(at, line.answers.length))}
            >
              ＋こたえ
            </button>
          </div>
        </>
      )}

      {line.kind === "if" &&
        SIDES.map(({ side, name }) => (
          <div key={side} style={under}>
            <span>{name}</span>
            <List
              desk={desk}
              lines={line[side]}
              place={[...at.list, { line: at.line, under: side }]}
              name={name}
            />
          </div>
        ))}
    </>
  );
}

/** A choice of one from a list that does not change, by the names they go by. */
function OneOf<T extends string>({
  label,
  from,
  names,
  value,
  onPick,
}: {
  label: string;
  from: readonly T[];
  names: Record<T, string>;
  value: T;
  onPick: (value: T) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      style={field}
      onChange={(event) => {
        const picked = from.find((each) => each === event.target.value);
        if (picked !== undefined) onPick(picked);
      }}
    >
      {from.map((each) => (
        <option key={each} value={each}>
          {names[each]}
        </option>
      ))}
    </select>
  );
}

/** What a line or an answer says. While it says nothing it is marked: the stage cannot be kept like that. */
function Words({
  label,
  text,
  longest,
  added,
  onType,
}: {
  label: string;
  text: string;
  longest: number;
  /** Whether it has just been added: typing goes on in it, with no press in between. */
  added: boolean;
  onType: (text: string) => void;
}) {
  const blank = isBlank(text);
  return (
    <input
      type="text"
      aria-label={label}
      aria-invalid={!blank}
      placeholder={label}
      value={text}
      maxLength={longest}
      autoFocus={added}
      style={blank ? missing : words}
      onChange={(event) => onType(event.target.value)}
    />
  );
}

/** Takes a line or an answer away. It asks once more when there are lines under it, which go with it. */
function Remove({
  of,
  takesMore,
  disabled = false,
  onRemove,
}: {
  /** The line or the answer. */
  of: object;
  takesMore: boolean;
  disabled?: boolean;
  onRemove: () => void;
}) {
  if (takesMore && !disabled) {
    return <AskedTwice of={of} label="けす" really="中の行もけす" onYes={() => undefined} />;
  }
  return (
    <button type="button" disabled={disabled} onClick={onRemove}>
      けす
    </button>
  );
}
