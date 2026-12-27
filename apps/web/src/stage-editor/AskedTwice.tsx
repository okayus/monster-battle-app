/** A button for what cannot be taken back: pressed, it asks once more. */

import { useState } from "react";

export function AskedTwice({
  of,
  label,
  really,
  onYes,
}: {
  /**
   * What is asked about, as it is. Once it is another value it has changed, or
   * something else is in its place, and nobody has been asked about that: the
   * button is back to what it was at first.
   */
  of: object;
  /** What the button says at first, and what the one that does it says. */
  label: string;
  really: string;
  onYes: () => void;
}) {
  const [asked, setAsked] = useState<object | null>(null);
  if (asked === null) {
    return (
      <button type="button" onClick={() => setAsked(of)}>
        {label}
      </button>
    );
  }
  return (
    <>
      {/* Where the button was: pressed twice in a row, it asks and is told no. */}
      <button type="button" onClick={() => setAsked(null)}>
        やめる
      </button>
      <button type="button" onClick={onYes}>
        {really}
      </button>
    </>
  );
}
