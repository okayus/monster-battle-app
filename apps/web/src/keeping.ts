/**
 * Where what is in hand in an editor is kept.
 *
 * All four editors may have something in hand that the server has already,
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
