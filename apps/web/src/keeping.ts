/**
 * Where what is in hand in an editor is kept.
 *
 * Every editor may have something in hand that the server has already,
 * under an id, or something it has not. That says what "保存" does: it keeps
 * this in the place of what is there, or it keeps something new.
 *
 * It is an object, and not the id alone, for the time between a save and its
 * answer. Something else may be in hand by then, and the answer is not about
 * that. One of these is made when something is begun or opened, and goes
 * along through every change that is made to it: the same object means the
 * same thing in hand.
 */

export interface Keeping {
  /** The id it is kept under, or null while it is kept nowhere. */
  readonly id: string | null;
}

/** What a save came to: it is kept under `id`, in the place of `from` where there was one. */
export interface Saved {
  id: string;
  from: string | null;
  name: string;
}

/**
 * The editor once a save has come back: what was saved is kept under this id
 * from here on. An editor that has something else in hand by now stays as it
 * is.
 */
export function keptUnder<S extends { readonly keeping: Keeping }>(
  state: S,
  saved: Keeping,
  id: string,
): S {
  return state.keeping === saved ? { ...state, keeping: { id } } : state;
}

/**
 * What a screen that stays where it is after a save has to say about it: the
 * map editor and the monster editor, which go on with what was kept, and the
 * dressing screen. `sent` is what went to the server, as text.
 */
export type SaveState<E> =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; sent: string }
  | { kind: "failed"; error: E };

/** What is sent to be kept, as the text it is told apart by. */
export function asSent(body: unknown): string {
  return JSON.stringify(body);
}

/**
 * Whether "保存した" holds of what is in hand, which is given as a save would
 * send it now. It was said of what was sent. So it holds for as long as a
 * save would send the same again, and not of anything that was changed since:
 * after the answer came, or while it was on its way.
 */
export function isAsSaved(save: SaveState<unknown>, inHand: unknown): boolean {
  return save.kind === "saved" && save.sent === asSent(inHand);
}
