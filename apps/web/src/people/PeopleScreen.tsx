/**
 * Who plays: picking whose monsters, look and drawings these are, adding
 * somebody, and going by another name.
 *
 * It is a screen like the others, and it is what is shown in place of all of
 * them while it is not known who plays (`mustPick`). There is no password. It
 * keeps people out of each other's things by accident, and no more than that
 * (docs/05-roadmap.md, Step 19).
 */

import { useState } from "react";
import type { CSSProperties, FormEvent, ReactNode } from "react";

import { PERSON_LIMITS } from "@mba/core";
import type { People } from "@mba/core";

import { addPerson, pickPerson, renameMe } from "../api.js";
import type { ApiError } from "../api.js";
import { AskedTwice } from "../AskedTwice.js";
import { isName, myName, unsaid, withMyName, withPerson } from "./model.js";

/** What could not be done, and why. */
interface Failure {
  doing: "picking" | "adding" | "naming";
  error: ApiError;
}

const FAILED: Record<Failure["doing"], string> = {
  picking: "替われなかった",
  adding: "足せなかった",
  naming: "なまえを変えられなかった",
};

function explain({ kind }: ApiError): string {
  return kind === "name_taken" ? "その名前の人は、もういる" : kind;
}

const list: CSSProperties = {
  listStyle: "none",
  margin: "0.75rem 0",
  padding: 0,
  display: "flex",
  gap: "0.75rem",
  flexWrap: "wrap",
  wordBreak: "break-all",
};

/** The one thing to press on a page that has nothing else yet. */
const large: CSSProperties = { font: "inherit", fontSize: "1.25rem", padding: "0.5rem 1rem" };

export function PeopleScreen({
  people: all,
  first,
  onChange,
}: {
  people: People;
  /** Nothing was opened yet: it is asked who plays before anything is. */
  first: boolean;
  /** Somebody was added, or goes by another name. */
  onChange: (people: People) => void;
}) {
  const [failure, setFailure] = useState<Failure | null>(null);

  /** Tells what a request came to, and whether it was done. */
  const settled = (
    doing: Failure["doing"],
    result: { ok: true } | { ok: false; error: ApiError },
  ) => {
    setFailure(result.ok ? null : { doing, error: result.error });
    return result.ok;
  };

  // Everything on the page is somebody's: what is in the editors, what is on
  // its way to the server, what came from it. So it is all read again.
  const pick = async (id: string) => {
    if (settled("picking", await pickPerson(id))) window.location.reload();
  };

  const add = async (name: string): Promise<boolean> => {
    const alone = unsaid(all);
    if (alone && !settled("adding", await pickPerson(all.me))) return false;
    const added = await addPerson(name);
    if (added.ok) {
      onChange(withPerson({ ...all, picked: all.picked || alone }, { id: added.value.id, name }));
    } else if (alone) {
      onChange({ ...all, picked: true });
    }
    return settled("adding", added);
  };

  const rename = async (name: string): Promise<boolean> => {
    const named = await renameMe(name);
    if (named.ok) onChange(withMyName(all, named.value.name));
    return settled("naming", named);
  };

  return (
    <section aria-label="つかう人">
      <h2>{first ? "だれが使う？" : "つかう人"}</h2>
      <p>
        {first
          ? "自分のなまえを押すと、自分のなかまと見た目で始まる。このブラウザは、次からもその人が使う。"
          : "替わると、なかまも、見た目も、つくったものも、その人のものになる。保存していないステージと、スキンエディタの絵と、さくひんは消える。ペンエディタの描きかけは、人ごとに残る。"}
      </p>
      {failure !== null && (
        <p role="alert">
          {FAILED[failure.doing]}（{explain(failure.error)}）
        </p>
      )}
      <ul style={list} aria-label="なまえの一覧">
        {all.people.map(({ id, name }) => (
          <li key={id}>
            {first ? (
              <button type="button" style={large} onClick={() => void pick(id)}>
                {name}
              </button>
            ) : id === all.me ? (
              <strong aria-current="true">{name}（いま使っている）</strong>
            ) : (
              <AskedTwice
                of={all}
                label={name}
                really={`${name}に替わる`}
                onYes={() => void pick(id)}
              />
            )}
          </li>
        ))}
      </ul>

      <h3>人を足す</h3>
      <NameForm label="足す人のなまえ" button="足す" onSend={add} emptied>
        足した人は、はじめのモンスターを 1 体持って始まる。足した人は、外せない。
      </NameForm>

      {!first && (
        <>
          <h3>自分のなまえを変える</h3>
          <NameForm
            // Whoever goes by another name begins from that one.
            key={myName(all)}
            label="自分のなまえ"
            button="変える"
            from={myName(all)}
            onSend={rename}
          >
            さくひんやステージの一覧で、ほかの人に見えるなまえも変わる。
          </NameForm>
        </>
      )}
    </section>
  );
}

const row: CSSProperties = {
  display: "flex",
  gap: "0.5rem",
  flexWrap: "wrap",
  alignItems: "center",
};

/** A name to be typed, and the button that sends it. */
function NameForm({
  label,
  button,
  from = "",
  emptied = false,
  onSend,
  children,
}: {
  label: string;
  button: string;
  /** What is in it to begin with. Sending that again would change nothing. */
  from?: string;
  /** Once it was sent there is room for the next one. */
  emptied?: boolean;
  /** Sends it, and says whether that was done. */
  onSend: (name: string) => Promise<boolean>;
  children: ReactNode;
}) {
  const [typed, setTyped] = useState(from);
  const [sending, setSending] = useState(false);
  const ready = isName(typed) && typed.trim() !== from && !sending;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setSending(true);
    const done = await onSend(typed.trim());
    setSending(false);
    if (done && emptied) setTyped("");
  };

  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <div style={row}>
        <label>
          {label}{" "}
          <input
            value={typed}
            maxLength={PERSON_LIMITS.maxNameLength}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <button type="submit" disabled={!ready}>
          {button}
        </button>
      </div>
      <p>{children}</p>
    </form>
  );
}
