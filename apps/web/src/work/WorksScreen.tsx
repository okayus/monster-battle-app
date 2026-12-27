/** The works there are to play, each a link to its address. */

import { useState } from "react";

import { fetchWorks } from "../api.js";
import { called } from "../listed.js";
import { Loaded } from "../loaded.js";
import { hrefs } from "../route.js";

export function WorksScreen() {
  const [works] = useState(fetchWorks);
  return (
    <section aria-label="さくひんの一覧">
      <h2>さくひん</h2>
      <Loaded
        from={works}
        waiting={<p>読み込み中…</p>}
        failed={(error) => <p role="alert">一覧を読み込めなかった（{error.kind}）</p>}
      >
        {(all) =>
          all.length === 0 ? (
            <p data-none>まだ、さくひんが無い。</p>
          ) : (
            <ul>
              {all.map((work) => (
                <li key={work.id}>
                  <a href={hrefs.work(work.id)}>{called(work)}</a>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      <p>
        さくひんは、<a href={hrefs.workEditor}>さくひんエディタ</a>
        で作れる。描いた絵を、じぶん・てき・ともだちにして、作ったステージを並べる。
      </p>
    </section>
  );
}
