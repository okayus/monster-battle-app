/** Says over an editor what saving does: to a new skin, or to one that is there. The two editors share it. */

import { hrefs } from "../route.js";
import type { Keeping } from "../keeping.js";

export function WhichSkin({ keeping }: { keeping: Keeping }) {
  if (keeping.id === null) return <p data-which>あたらしいスキンを描いている。</p>;
  return (
    <>
      <p data-which>保存してあるスキンを、なおしている。</p>
      <p>
        保存すると、着ているときも、自分のさくひんの中でも、なおした絵に替わる。前の絵は、
        <a href={hrefs.made}>つくったもの</a>にしまわれる。
      </p>
    </>
  );
}
