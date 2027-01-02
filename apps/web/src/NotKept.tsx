import type { Unkept } from "./useDraft.js";

/** Says that what is in hand in an editor would not be there after the page was closed, and why. */
export function NotKept({ what, unkept }: { what: string; unkept: Unkept | null }) {
  switch (unkept) {
    case null:
      return null;
    case "too_large":
      return (
        <p role="alert">
          描いたものが多すぎて、いまの{what}を覚えておけない。ページを閉じると、多すぎになる前の
          {what}に戻る。
        </p>
      );
    case "refused":
      return (
        <p role="alert">
          このブラウザは、いまの{what}を覚えておけない。ページを閉じると、残らない。
        </p>
      );
  }
}
