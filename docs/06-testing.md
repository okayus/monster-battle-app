# 06. テストと CI

## 2 つのコマンド

```sh
docker build --target check .
docker compose -f docker-compose.e2e.yml up --build --exit-code-from e2e
```

1 つ目は**型・lint・整形・単体テスト**。2 つ目は**本番イメージを立てて、ブラウザで操作する**。
どちらも終了コードが結果で、CI が走らせるのもこの 2 行だけ（下の「CI」）。

| | 何を確かめるか | かかる時間 |
|---|---|---|
| `check` | コードとして正しいか。動かさずに分かること全部 | ソースを変えた後は 30 秒〜2 分。何も変えていなければ 1 秒 |
| e2e | 配るものが、ブラウザから操作して動くか | テストだけを変えた後は約 30 秒。アプリを変えた後は 1〜3 分 |

時間に幅があるのは、ソースが変わると依存のダウンロードからやり直すため（下の「今は入れていないもの」）。
テストそのものは、単体が数秒、画面が 35 秒ほど。

- **どちらも開発用のコンテナに触れない。** ポートを公開せず、compose のプロジェクト名も別にしてあるので、
  `docker compose up` したまま走らせられる。開発用の DB も読まない
- 2 つ目の後片付けは `docker compose -f docker-compose.e2e.yml down`。残るのは止まったコンテナだけなので、急がない
- **書いている最中は、今までどおり dev コンテナで回す**（`docker compose exec dev pnpm test` など）。速いのはそちら。
  2 つのコマンドは「これが通れば CI も通る」を確かめるためのもの

`check` は Dockerfile のステージで、検査 1 つが `RUN` 1 つになっている。落ちたときは、どの検査かがビルドの出力に名前で出る。
dev コンテナで同じ検査を回すのとの違いは、**まっさらな状態から始めること**。lockfile どおりに入れ直した依存と、
コピーしたばかりのソースだけを使うので、「自分の dev コンテナにたまたま入っているもの」に頼った結果にならない。

## テストは 2 段ある

| 段 | 道具 | 相手 | 件数 |
|---|---|---|---|
| 単体・API | Vitest | 純粋関数と、インメモリの SQLite を渡した API（`app.request()`） | 1,331 |
| 画面 | Playwright と Chromium | 本番イメージのコンテナ | 101 |

**規則は下の段で、組み立ては上の段で確かめる。** ダメージの式、スキンの検証、マップの規則は、単体テストが決め打ちの入力で
隅まで見ている。画面のテストはそれをやり直さない。見るのは部品がつながっていること——ボタンを押すとリクエストが飛び、
DB に入り、リロードしても残っていること。

**画面の規則も、下の段に下ろしてある。** 「出口は、乗った 1 歩が保存されてから、1 歩につき 1 回だけ頼む」
「草むらは、サーバがその位置を知ってから調べられる」「遅れているのは `stale_turn` のときだけ」は、画面の状態を
1 つの値にして、次の状態を返す純粋な関数に書いてある（`apps/web/src/map/model.ts`・`battle/model.ts`。
[docs/01](01-architecture.md) §画面の組み立て）。ブラウザ無しで、数ミリ秒で試せる。画面のテストだけが守っていた頃は、
壊して確かめるのに 1 回 2 分かかった。

**だから、画面のテストは乱数を決め打ちしない。** 本番イメージの API は本物の `Math.random` を引く。誰が出るか・どれだけ効くか・
どちらが勝つかは毎回違うので、テストに書くのは「何が出ても成り立つこと」だけ（HP は減る一方で増えない、こちらの技は必ず当たる、
終わったときは片方が 0）。「この出目なら勝つ」を書くのは API のテストの仕事（[docs/04](04-api-design.md)）。

**勝った後・負けた後の画面を確かめたいときは、出目ではなく相手を決める。** 経験値が入る、HP を持ち越す、負けると
最初の場所に戻る、は勝ち負けが決まらないと確かめられない。テストは管理 API で、結果が 1 通りしかない相手を作る
（`e2e/tests/helpers.ts` の `arena()`）。乱数は本物のまま。

| 相手 | 能力値 | 何が出ても |
|---|---|---|
| 1 発で倒れる | HP 1 | こちらの 1 手目で勝つ。何も減らない |
| 1 回だけ殴り返す | HP 2、防御 999、攻撃 1 | こちらの技は 1 しか効かず、2 手で勝つ。その間に 1 だけ減る |
| 絶対に勝てない | HP・攻撃・防御・技の威力が 999 | 相手の 1 手目で負ける |

こちらが何レベルになっていても同じ結果になる数字を選んである。どの技も最低 1 は効く、という規則
（`calcDamage()`）が、ここで役に立つ。

## なぜ相手が本番イメージなのか

**開発サーバで通ることは、配るものが動くことを意味しない。** 開発時は Vite が 2 つと `tsx` が 1 つ、本番は Hono が 1 つ。
同じコードの、違う組み立て（[docs/01](01-architecture.md) §開発と本番で変わるところ）。Step 7 で見つかった不具合は、
どれも開発サーバでは起きなかった。

本番でだけ意味を持つ行を消して、確かめてある。`check` は通ったままで、画面のテストだけが落ちる。

| 消したもの | `check` | 画面のテスト |
|---|---|---|
| `apps/api/src/index.ts` の、`/admin/*` を配る行 | 通る | 管理画面を開く 8 本が落ちる |
| `apps/admin/vite.config.ts` の `base: "/admin/"` | 通る | 同じ 8 本が落ちる |

## 画面のテストの組み立て

```
docker-compose.e2e.yml
  server   Dockerfile の prod ステージ。DB は tmpfs に置く
  e2e      e2e/Dockerfile。Playwright・Chromium・テスト。server のネットワークに同居する
```

**ブラウザ入りの環境は、別のコンテナで、依存も別。** `e2e/` は pnpm ワークスペースの外にあり、自分の `package.json` と
lockfile を持つ。Docker のビルドコンテキストも別（アプリ側の `.dockerignore` が `e2e` を外している）。
テストの道具がアプリの依存グラフに入らず、開発用のイメージがブラウザを抱えずに済む。テストを直しても、アプリのイメージは作り直されない。

**テストもコード。** `e2e` のイメージは、ビルドの途中でテスト自身の型・lint・整形を検査する。通らなければイメージができない。

**DB は毎回、空から。** `server` の `/app/data` は tmpfs で、コンテナと一緒に消える。起動のたびにマイグレーションと種まきが走るので、
テストはいつも同じ最初の状態を相手にする。開発用の DB を借りないのは、このため。

**Chromium の版は、Playwright の版が決める。** `@playwright/test` は lockfile で固定してあり、それに対応するビルドのブラウザが
イメージに入る。ブラウザと、それを動かすライブラリがずれない。

### コンテナ同士の住所

テストは `server` のネットワークに同居して（`network_mode: service:server`）、`http://127.0.0.1:3000` を開く。

素直なやり方——別のコンテナから、サービス名で呼ぶ——は 2 回失敗した。どちらも、症状から原因までが遠い。

- **サービス名が `app` だと、Chromium はページを 1 つも開けない。** `.app` は TLD ごと HSTS のプリロードリストに載っていて、
  Chromium は `http://app:3000` を黙って https に書き換える。出るのは `ERR_SSL_PROTOCOL_ERROR` だけ。`.dev` も同じリストにある。
  コンテナの中のブラウザにとって、サービス名は実在の TLD と区別がつかない
- **ほかの名前にしても、15 回に 1 回ほど、リクエストが 5 秒止まった。** Playwright はホスト名を IPv4 と IPv6 で別々に引く。
  サービスには IPv6 のアドレスが無く、Docker の内蔵リゾルバはその問い合わせに自分で答えずに上流の DNS へ回す。
  上流の返事が遅いと、その間ずっと待つ

**住所を名前ではなく数字にすると、両方とも消える。** 引くものが無く、HSTS の対象にもならない。

## テストを書くときの決まり

`e2e/playwright.config.ts` と `e2e/tests/helpers.ts` に、理由と一緒に書いてある。

- **前提は API で作り、確かめたい操作だけを画面でする。** バトルのテストは草むらまで歩かず、`PUT /api/save` で立たせる。
  歩くことが壊れたときに、バトルのテストまで落ちないように。歩くことには歩くことのテストがある
- **1 本ずつ順に走らせる**（`workers: 1`）。ユーザーは 1 人、セーブは 1 つ、DB も 1 つ。並べて走らせると互いのプレイヤーを動かす
- **リトライしない**（`retries: 0`）。2 回目に通ったテストは、通っていない。直すか、消す
- **探すのは役割と名前で**（`getByRole("button", { name: "保存" })`）。役割を持たないもの（タイル、キャンバスのセル、スプライト）は
  `data-*` 属性で。クラス名では探さない
- **値を読むのは、待てる形で**（`expect(...)` に locator を渡すか、`expect.poll()`）。その場で 1 回だけ読むと、
  画面が追いつく前の値を読むことがある
- **作るものの名前は実行ごとに変える。** 管理画面のテストは種族とマップを作る。空の DB が相手なら要らないが、
  同じサーバに何度走らせても通るようにしてある（下の「1 本だけ走らせる」）
- **最初から入っているものを壊さない。** DB は全部のテストで 1 つ。retire のテストは、自分で作った技・種族・マップ・スキンだけを
  外す。最初から入っている種族を外すと、あとから走るバトルのテストに出てこなくなる
- **一覧の並びを当てにしない。** 「先頭にあるはず」ではなく、名前で選ぶ。ほかのテストが一覧に足すので、
  何が先頭に来るかは、どのテストが先に走ったかで変わる。空の DB からの 1 回目では通ってしまうので、
  同じサーバに続けて走らせて確かめる
- **本物のマウスでなぞるときは、なぞる範囲が画面に入っていること。** 画面の外にあるものは押せないので、
  なぞりが途中で切れて、何も言わずに少なく塗る。`stroke()` は始点を画面の中央に寄せ、終点が外なら落ちる。
  データが増えると画面の形は変わるので、これも同じサーバに続けて走らせると出てくる
- **キーを押すのは、画面が読み込み終わってから。** マップが出る前に押したキーは、聞いているものがまだ無いので、
  どこにも届かない。開いた直後に押すテストは、まずマップと現在地が出たことを待つ
- **期待する値が、たまたま最初からそうなっていないかを見る。** 「選ぶとこの値になる」を確かめるなら、
  選ぶ前に別の値にしておく。何が既定で入るかが、ほかのテストの残したものに左右されるときは特に
- **前提を作る補助関数も、API に断られうる。** 断られたら、その場で落とす（`expect(response.ok())`）。
  断られたまま先へ進むテストは、確かめたいことの前提が無いまま通ることがある。プレイヤーを別のマップに置くのは、
  保存ではなく、出口を開けて通す補助関数（`visit()`）で
- **ページが投げた例外は、テストの失敗にする**（`failOnPageErrors()`）。画面が見かけ上動いていても、誰も受けなかった例外は不具合
- **前のテストが残したものを、始める前に片づける。** バトルは途中で離れても残り、次に草むらを調べると同じバトルに戻る。
  HP は次のバトルに持ち越す。バトルを使うテストは、まず `rest()` を呼ぶ。決着のついていないバトルを終わらせ、
  最初のマップに戻し、HP を全快にする。全快にする手段はゲームに 1 つしか無い（負ける）ので、テストもそれを使う
- **数を決め打ちしない。前と後をサーバから読んで、比べる。** プレイヤーのモンスターは、テストをまたいで育つ。
  同じサーバに続けて走らせれば、回をまたいでも育つ。「レベル 1 のはず」「HP は 24 のはず」と書いたテストは、
  2 本目か 2 回目で落ちる
- **確かめたい値が、別の値とたまたま同じになっていないかを見る。** 無傷のモンスターでは、HP と最大 HP が同じ数になる。
  「HP を出している」ことを確かめるなら、先に 1 だけ減らしておく
- **マウスで線を引くときは、点を、形に要る数だけにする**（`drawLines()`）。ブラウザがページに渡すマウスの移動は
  1 フレームに 1 回なので、点 1 つにつき 60 分の 1 秒かかる。きがえの「描いて探す」のテストは、点を細かく刻んだ
  最初の版で 4.4 秒かかった。輪を 16 本の線にして、1.2 秒
- **順位は、名前を挙げたスキンの間でだけ比べる**（`look.spec.ts` の `firstOf()`）。ほかのテストが残したスキンは、
  どんな形か分からない。「丸を描いたら、丸いスキンが 1 位」とは書かず、「丸いスキンが、人型より前」と書く。
  比べる前に、何も描かないときの順がその逆であることも見る。もとからその順なら、何も確かめていない

## 書いたテストは、壊して確かめる

**通るテストが、何かを守っているとは限らない。**

「矢印キーでページがスクロールしない」のテストは、守っているはずの 1 行（`preventDefault()`）を消しても通った。
キーによるスクロールはアニメーションで、押した直後の位置は、これからスクロールする場合でも 0 だから。
今は、スクロールが始まっているはずの時間だけ待ってから見る。さらに、マップが使わないキー（PageDown）ではスクロールすることも見る。
これが無いと、「スクロールしなかった」が「そもそもキーでスクロールできない画面だった」と区別できない。

**「起きない」を確かめるテストは、こうなりやすい。** 起きるはずのことが起きる前に見ても、起きないことの確認にはならない。

もう 1 つ。「続けて歩いても最後の位置が残る」のテストは、守っているはずの仕組み（`saver.ts`）を壊しても通ることがあった。
保存が速すぎて、リクエストが重ならなかったため。今は最初の保存をテストの側で止めておき、その間に残りを歩く。
送られたリクエストが「最初の位置」と「最後の位置」の 2 本だけであることまで見る。

だから、テストを足したら、守っているはずのコードを壊して落ちることを見る。壊して確かめたものは次のとおり。

| 壊したもの | 落ちるテスト |
|---|---|
| 矢印キーの `preventDefault()` を消す | `does not scroll the page with the arrow keys` |
| 保存中に来た位置を捨てる | `keeps the last position of a burst of steps` ほか 1 本 |
| 位置を 1 つずつ、待たずに送る | `keeps the last position of a burst of steps` |
| マップを開いただけで位置を保存する | `saves each step, and starts from there after a reload` |
| ターンを断られた後、状態を取り直さない | `catches up when the turn was already played somewhere else` |
| スプライトを CSS 変数でなく色そのもので塗る | `tries parts and colours on without changing the drawing` |
| コマの長さの欄が、前のコマの値を出したままになる | `adds, times and removes frames` |
| 開始位置のタイルを木で塗れるようにする | `paints a map, keeps the spawn standable, and the game serves what was saved` |
| マップが、1 歩ごとに見た目を取り直す | `is fetched once, not again for every step` |
| マップの自分を、ただの丸のままにする | `starts as the default skin, drawn on the map where the marker was` ほか 4 本 |
| マップが、色を付けずに見た目を描く | `dyes a colour, and leaves the skin as it was drawn` ほか 1 本 |
| パーツの差し替えを無視して、全部を着ているスキンから組む | `takes a part from another skin, with the colours that part is painted in` ほか 2 本 |
| `<Sprite>` が、色の CSS 変数を付けない | `dyes a colour, and leaves the skin as it was drawn` ほか 4 本 |
| その見た目に無い色も、レシピに入れて送る | `sends only the colours that apply, and keeps the others for when they do again` |
| 選び直した後も「保存した」を出したままにする | `stops saying it is saved once something is changed` |
| パレットにある色を全部、色の欄に出す | `offers the colours the look is painted with, and no others` ほか 2 本 |
| サーバに断られても、何も出さない | `says so when the server refuses, and the look stays as it was` |
| レシピを保存せずに 200 を返す | `wears the skin chosen on the dressing screen, on the map and after a reload` ほか 5 本 |
| 断られても、retire の操作が何も出さない | `will not retire a move a species still knows, and does once the species gives it up` ほか 3 本 |
| retire できた後、一覧を取り直さない | 同上 ほか 3 本 |
| 断った理由から、誰が使っているかを抜く | 同上 ほか 2 本 |
| フォームが、retire 済みのものも選択肢に出す | 同上 ほか 1 本 |
| 一覧で、retire 済みに印を付けない | 同上 ほか 2 本 |
| 技の保存が、いつも新しく作る | `creates a move, changes it, and offers it to species` |
| きがえの一覧が、外したスキンを出し続ける | `takes a retired skin out of the wardrobe and off whoever wears it, and gives the look back` |
| 外したスキンを着た見た目を、そのまま返す | 同上 |
| プレイヤーの側から、外したマップが見え続ける | `sends a player on a retired map back to the start, and puts them back when it returns` |
| 種族が覚えている技でも外せる | `will not retire a move a species still knows, and does once the species gives it up` |
| retire 済みの技を覚えた種族でも戻せる | `says what has to come back first when a species still knows a retired move` |
| 最初のマップと既定のスキンも外せる | `will not retire what everything else falls back to` ほか 1 本 |
| 「サーバがその位置を知っている」を、保存の表示から読む | `asks to go through only once the step onto the exit has been saved` |
| 出口に着いただけで、通ってしまう | `does nothing on arriving on an exit, and goes back through it once stepped onto` |
| マップを移っている間も、キーで歩ける | `holds the player still while the server is taking them through` |
| マップに出口を描かない | `marks the way out, and takes the player through it when they step on it` |
| 出口を通れなかったとき、何も出さない | `says so when the server will not let the player through, and lets them walk on` |
| travel が、プレイヤーを動かさずに答える | `marks the way out, and takes the player through it when they step on it` ほか 6 本 |
| 出口が、立てないタイルに着いてもよい | `is set up from the admin screen: an exit put on a map is one a player can take` |
| 出口の筆が、押した瞬間とクリックの両方で効く | 同上 |
| 行き先のマップを選んでも、位置が前のまま | 同上 |
| 管理画面のタイルに、出口の印を付けない | 同上 |
| 木の上にも出口を置ける | 同上 |
| 勝っても、経験値を書かない | `writes a win to the monster, and says on the screen what was written` ほか 2 本 |
| バトルで減った HP を書かない | `takes into the next battle the health the last one left` ほか 2 本 |
| どのバトルも全快から始める | 同上 ほか 1 本 |
| 負けても、プレイヤーを動かさない | `restores the monster after a loss, puts the player back at the start, and says so` ほか 2 本 |
| 負けても、全快させない | 同上 ほか 8 本 |
| 勝ったときも、最初の場所に戻す | `writes a win to the monster, and says on the screen what was written` ほか 2 本 |
| 一覧が、どのバトルの途中かを言わない | `goes back to a battle that is not over, from the grass and from the monsters screen` ほか 5 本 |
| 草むらを調べると、途中のバトルの横で新しく始める | 同上 |
| バトルのログが、手に入れたものを出さない | `writes a win to the monster, and says on the screen what was written` ほか 1 本 |
| ログが言うレベルが 1 つ多い | `takes into the next battle the health the last one left` |
| バトル画面のレベルが、いつも 1 | 同上 |
| 負けた後も、勝った後と同じことを言う | `restores the monster after a loss, puts the player back at the start, and says so` |
| なかまの画面が、HP の代わりに最大 HP を出す | `lists the player's monster with the level and the health the server gives it` |
| なかまの画面の HP のバーが、いつも満タン | 同上 |
| なかまの画面のレベルが、いつも 1 | 同上 ほか 1 本 |
| なかまの画面に、バトルへ戻るリンクが無い | `goes back to a battle that is not over, from the grass and from the monsters screen` |
| 一覧を読めなくても、何も言わない | `says so when the monsters cannot be loaded` |
| 次のレベルまでの残りを、0 から数える | `lists the player's monster with the level and the health the server gives it` |
| きがえが、見た目が名指すスキンの絵しか取らない | `shows a picture of every skin, which tells two skins with one name apart` ほか 9 本 |
| 見た目が名指すスキンの絵を、一覧の分と合わせて 2 回頼む | `asks for every drawing once when it opens, and for none when a skin is chosen` |
| 絵を押したとき、`wear()` を通さずに id だけ替える | `wears the skin whose picture is pressed, the way choosing its name does` |
| 着ているスキンの絵に、印を付けない | 同上 ほか 1 本 |
| 絵を押すと、押した絵でなく、着ているスキンをもう一度着る | 同上 ほか 1 本 |
| どの絵も、着ているスキンの絵になる | `shows a picture of every skin, which tells two skins with one name apart` |
| 絵にも、見た目の色替えが効く | 同上 |
| 線を描いても、絵が一覧の順のまま | `puts the skins a drawing looks like first, and the list back when the lines are wiped` |
| ペンを動かしても、線が伸びない | 同上 |
| 「線を消す」が、消さない | 同上 |
| 描く欄が、縦と横を取り違える | 同上 |
| ボタンを離していても、描ける | 同上 |
| 絵の下に、近さを出さない | 同上 |
| ペンエディタの保存のボタンが、いつでも押せる | `starts empty, on the body, and saves only a drawing that has a name` |
| 太さのボタンが、どれもいちばん細い太さを選ぶ | `draws a line where the pointer went, in the colour and width in hand` |
| 色のボタンが、どれも最初の色を選ぶ | 同上 ほか 1 本 |
| ペンを離しても、引いている途中の線が残る | 同上 |
| 塗りを、閉じずに線として描く | `fills the inside of a line, with no outline` |
| 塗りを、内側ではなく輪郭で描く | 同上 |
| 「ほかのパーツを透かして見る」を外しても、透けたまま | `draws each part on its own, with the others showing through` |
| いま描いているパーツも、透かして出す | 同上 |
| パーツを選んでも、描く先が変わらない | 同上 ほか 1 本 |
| けしゴムが、シートの端まで届く | `erases the stroke it touches, whole, and leaves the others` |
| 「このパーツを消す」が、消さない | 同上 |
| 名前の欄で Ctrl+Z を押すと、線がもどる | `takes back and puts back, with the keyboard and with the buttons` |
| キーの「もどす」と「やりなおす」が逆 | 同上 |
| 描きかけの線の絵を、画面の切り替えより下で持つ | `keeps the drawing while another screen is open` ほか 1 本 |
| 保存しても、保存したスキンのアドレスへ行かない | `saves, shows the server's copy, and opens it again` |
| 「新しく描く」が、1 回押しただけで消す | 同上 |
| 線のスキンを、ドットのエディタのアドレスで開く | `opens in the editor that draws its kind, whichever editor it was asked from` |
| 線のスキンを、着ている色を付けずに描く | `is worn whole: colours can be changed, parts cannot` ほか 1 本 |
| 載せられないパーツも、レシピに入れて送る | 同上 |
| 線のスキンを着ていても、パーツの欄を出す | 同上 |
| マップが、線のスキンを描かない | `shows on the map in the colours it is worn in, and after a reload` |
| 線のスキンの輪郭を、空にする | `has a picture among the skins to wear, and can be found by its shape` |
| 完成図の動きのボタンが、選んでいない方を、選んだと示す | `shows the finished character walking, standing, or still` |
| 動く絵の時計が、進まない | 同上 ほか 2 本 |
| 完成図が、何を選んでも歩く | 同上 |
| 「うごかさない」の完成図に、何も動かさない姿勢を付ける | 同上 |
| どの部位も、最初の部位と同じところへ動かす | `marks the point the part being drawn on turns about` |
| 紙の上のパーツに、姿勢を付ける | 同上 |
| 回る中心の印を、どのパーツを描いていても、最初の部位の中心に出す | 同上 |
| 回る中心の印を、中心の横に出す | 同上 |
| 進めなかった 1 歩でも、歩く | `stands on the map, walks one stride for a step, and stands again` |
| キーの 1 歩に、押した時刻を渡さない | 同上 |
| 1 周を歩いたあと、歩きの途中の姿勢のまま止まる | 同上 |
| 着ている色を渡されない絵では、時計を回さない | `breathes where it is shown standing, by moving its parts and nothing else` |
| 動く絵に、フレームごとに別の class を付ける | 同上 |
| 棚の絵に、姿勢を付ける | 同上 |
| かたちのボタンが、選んでいない方を、選んだと示す | `offers another rig at one press, while nothing is drawn` |
| 何も描いていなくても、リグを替える前に聞き返す | 同上 ほか 2 本 |
| 回る中心の印を、どのリグで描いていても、ひとがたのものにする | 同上 |
| 描いてあっても、1 回押しただけでリグを替える | `asks before it throws a drawing away for another rig, and can be told not to` |
| 「やめる」が、何もしない | 同上 |
| 「やめる」が、描いたものを消す | 同上 |
| 聞き返しに答えても、頼んだリグではなく、いまのリグで描き直す | 同上 |
| 完成図が、こうげきを選んでも歩く | `shows the finished monster striking a blow, and taking one` |
| 完成図が、やられを選んでも立っている | 同上 |
| 保存したスキンを、どのリグで描いたものでも、ひとがたとして開く | `saves a monster, and opens it again on the rig it was drawn to` |
| 保存したスキンを、線を落として開く | 同上 ほか 2 本 |
| 管理画面が、ドットのスキンしか描かない | `draws a skin a player drew in lines, as it does one drawn in dots` |
| 管理画面の線のスキンに、姿勢を付ける | 同上 |
| バトルで、相手を裏返さない | `stands facing its opponent in a battle, and breathes` |
| バトルで、こちらも裏返す | 同上 |
| バトルで立っている絵が、息をしない | 同上 |
| 開いたばかりのバトルで、誰も打っていない攻撃を見せる | 同上 |
| 1 ターンの攻撃を、最初の 1 つしか見せない | `acts out a turn blow by blow: struck and taken, and then the answer` |
| 1 ターンの攻撃を、逆の順に見せる | 同上 |
| 倒れる側が、攻撃を受ける前に倒れる | `takes the blow that brings it down, and is still from then on` |
| 誰も倒れない | 同上 |
| バトルが終わると、勝った側も倒れる | 同上 |
| 倒れたかどうかを、ターンの出来事から読む | 同上 |
| ドットのペンを、動かさずに離すと、何も打たない | `paints a dot for each square of the grid the pointer went over` ほか 1 本 |
| ドットのペンを離すと、最後にいたマスだけを打つ | 同上 ほか 1 本 |
| 隣り合うドットを、1 つの矩形にまとめない | 同上 ほか 3 本 |
| 同じ色のドットを打っても、前のドットの線にまとめない | 同上 ほか 1 本 |
| 別の色で打ったマスを、前の色にも残す | `repaints a dot in another colour, and not in both` |
| ペンの下のマスを、通ったマス 2 つにつき 1 つだけ出す | `shows the dots the pointer has been on under it, and paints none until it is lifted` |
| ペンを離す前に、通ったマスを打つ | 同上 |
| 色を選ぶと、ペンに持ち替える | `keeps the dot pen in hand when a colour is picked, also after the eraser` ほか 2 本 |
| けしゴムを持っていても、描く道具の方を、持っていると示す | 同上 |
| けしゴムを、描く道具の代わりに持つ | 同上 |
| ドットを、後ろのマスから順に保存する | `saves dots as the dots they are, and opens them again to be painted on` |
| ドットの縁を、くっきり描かない | `is drawn on the map in the dots it was painted in, side by side as one` |
| ドットを、比べる輪郭に入れない | `can be found by its shape when it is painted in dots` |
| ドットのある部位では、ペンを持っていてもマス目を出す | `has the grid over it in the pen editor while the pointer goes by its squares` |
| マス目の線を、紙の端にも引く | 同上 |
| マス目を、ドットのペンのときにだけ出す | 同上 |
| けしゴムを持つと、ドットの無い部位でもマス目を出す | 同上 |
| けしゴムに、部位にドットがあることを伝えない | `has its dots rubbed out one at a time, where the eraser went` |
| けしゴムが、最初に置いたマスだけを消す | 同上 |
| けしゴムが何も消さなくても、もどせる 1 手を残す | 同上 |

| マップの中のコンポーネントが、見た目のリクエストを始める（Step 13 の途中。下） | `is fetched once, not again for every step` |

最後の行は、わざと壊したのではない。Step 13 で読み込みを React の `<Suspense>` に替えたとき、見た目のリクエストを
マップの中のコンポーネントが始める形にしてしまい、このテストが落ちた。React が描画をやり直すたびにリクエストも
始め直しになり、最初の 0.3 秒で同じ絵を 120 回ほど取りに行っていた。画面は正しく出ていたので、目では分からない。
「1 回だけ取る」を、リクエストを数えて確かめるテストがあったから見つかった。

`check` の方も同じように確かめてある。型エラー、lint 違反、整形されていない行、成り立たなくなった単体テストは、
それぞれ自分の `RUN` で落ちる。

**単体テストも同じ。** 検査を 1 つ外す、条件を 1 つ緩める、といった壊し方を 1 つずつ入れて、そのパッケージのテストを回す。
画面のテストと違って 1 回が数秒なので、検査の数だけ試せる。Step 9 では `parseAppearance()` の検査と
見た目の API の検査を 1 つずつ外して、どれも落ちることを見た。

**時計を見る単体テストは、1 件だけ。** 筆の輪郭を出す時間が、点の数の 2 乗で伸びないこと（`brushOutline()`。
[docs/05](05-roadmap.md) Step 16）。折り返す 1,600 点の線が、3 秒以内に終わるのを見る。手元で 0.09 秒、
CI で 0.3 秒ほど、守っているコードを壊すと手元で 10 秒。しきい値は、どちらからも遠いところに置いた。機械の速さで
結果が変わるテストなので、約束が時間そのもののときにだけ使う。

### Docker を動かせないところで壊すとき

Step 15 は、4 本とも Docker を動かせない環境で書いた。2 つのコマンドを回せるのは CI だけなので、壊した状態を
コミットにして push し、CI に落とさせた。上の表の、ペンエディタと線のスキンの 79 行がそれ。1 回に 2 分ほどかかるので、
1 つずつは壊せない。まとめて壊すときに決めたことが 7 つある。4 つめと 5 つめは 2 本めで、6 つめは 4 本めで、
最後の 1 つは Step 16 で足した。

- **1 つのコミットに入れる壊し方は、落ちる場所が重ならないものにする。** 画面のテストは、最初に合わなかった行で
  止まる。同じテストの前の方を壊すと、後ろの方の壊し方が見えなくなる。同じテストに当たる壊し方は、別のコミットに
  分けた（3 つのコミットに、10・8・11 通り）
- **どの壊し方で落ちたかは、落ちた行と、期待した値・実際の値から読む。** 「太さが 32 のはずが 8」は、太さのボタンの
  壊し方。テストが落ちたことだけを数えると、別の壊し方で落ちたテストを、守っている証拠に数えてしまう
- **単体テストを見る回は、`pnpm -r --no-bail` にする。** `check` の単体テストは、最初に落ちたパッケージで止まる。
  1 回めは `@mba/sprite-react` で止まり、`apps/api` と `apps/web` のテストは走らなかった。型・lint・整形は
  単体テストより前の `RUN` なので、単体テストに当てる壊し方は、型が通り、lint の警告を出さず、整形も崩さない形にする。
  4 本めでは、引数を 1 つ使わなくなる壊し方が lint の警告（`no-unused-vars`）で止まり、単体テストが走らなかった
- **テストの方も、壊せる形にする。** 画面のテストの中で、前の行と同じことを守っている行は、壊しても見えない。
  壊し方を並べてみて、それだけを落とす壊し方が無い行は外した。残した行は、1 本の中で、壊し方ごとに別の行が
  落ちる順に並べた。動きのテスト 4 本は、4 つのコミットで、どれも 1 本につき 4 つの別の行で落ちた。
  **確かめる行が多いテストは、分ける。** 1 回の CI で落とせるのは、1 本につき 1 行。3 本めのバトルのテストは、
  1 本に 11 行あったものを 3 本に分けた。分けたあとは、いちばん多い 1 本で 4 行
- **push は、前の push の CI が始まったのを見てから。** 数秒おきに 2 つ push したら、先のコミットには CI が
  走らなかった。走ったのは、あとから push した方だけ。同じ壊し方を、もう一度コミットにすることになった
- **テストの始まりを、壊したい処理で作らない。** ドットを画面で打ってから始めるテストは、打つ処理を壊すと、
  どれも最初の行で落ちて、同じコミットのほかの壊し方が見えなくなる。マス目のテストとけしゴムのテストは、
  API で保存してあるドットのスキンを、エディタで開いて始める
- **落ちるのを見たかどうかは、足した行ごとに数える。** CI のログから、落ちた行（`❯ src/…:行`）を拾って、足した
  `expect` の行ごとに、落ちた回を並べる。Step 16 では、3 つのコミットのあとで、20 行のうち 5 行が残っていた。
  2 行は、ほかの行を狙った壊し方の巻き添えでしか落ちていなかった。3 行は、1 回も落ちていなかった。
  うち 2 行は、並べるまで気付かなかった

最後のコミットで、ツリーを壊す前と同じに戻す（`git diff` が空であることを見る）。壊したコミットは履歴に残る。

**整形は、lockfile の版の oxfmt で見る。** 手元の版が違うと、手元で通った形が CI で落ちる。Step 16 では、手元が
0.55.0、lockfile が 0.60.0 で、更新の式が空の `for` の書き方が違った。同じ版が無いときは、前後の 2 つの版を当てて、
どちらも変えない形にする。

単体テストに当てた 7 通りは、表ではなくここに書く。`<Sprite>` が線のスキンを 16 単位のキャンバスに描く、
パレットに無い色番号を黒で描く、線の端を丸くしない。API が、パーツを載せられるかを着ているスキンだけで決める、
点の足りない塗りに 404 を返す、どのスキンも形式 1 として保存する。`look/shapes.ts` が、線を塗りつぶして
ライブラリに渡す。どれも、そのことを見ているテストが落ちた。

2 本めで単体テストに当てたのは 6 通り。`<Sprite>` が、どの部位も最初の部位と同じところへ動かす、姿勢を渡された
線のスキンに印の属性を付ける、姿勢を渡されたドットのスキンに印の属性を付ける、姿勢を渡されないときに何も動かさない
姿勢を付ける、姿勢に無い部位を顔と同じところへ動かす。`look/shapes.ts` が、線のスキンの輪郭を空にする。
最後の 1 つで、1 本めの回に走らなかった 2 本（線のスキンを輪郭で比べる）が落ちた。

3 本めで単体テストに当てたのは 4 通り。「ひとがた」のこうげきが、左へ踏みこむ。歩いている絵に、こうげきの姿勢を付ける。
攻撃を待って立っている時間を、前の動きの終わりからではなく、時計の 0 から数える。「いきもの」が、打たれて前へのけぞる。
2 つめは、マップの画面のテスト（1 歩で 1 周歩く）も落とした。

4 本めで単体テストに当てたのは 13 通り。`<Sprite>` が、ドットの縁をくっきり描かない、ドットの矩形を高さより広く
描かない、ドットを部位の中の別の `<g>` に包む、ドットを `<defs>` に入れる、部位のドットを線のあとに描く、
パレットに無い色番号のドットを描かない。形式が、マス目の 1 つ外のドットを受け取る、行の無い列を受け取る、
同じマスを 2 回受け取る、隣り合うドットを矩形にまとめない（落ちたのは、形式のテストと API のテスト）。
API が、描くための形を、スキンの元として保存する。`look/shapes.ts` が、ドットを輪郭に入れない、矩形の x を
数に直さずに書く。CI でしか走らないドットのテスト 14 本は、どれも、落ちるのを見た。

**`<g>` に包む壊し方は、最初の回では落ちなかった。** 「部位ごとの `<g>` のほかに `<g>` が無い」を見る行が、
属性のある `<g ` だけを数えていた。属性の無い `<g>` も数えるように直し、もう一度壊して、落ちることを見た。
そのとき、落ちるのを 1 回も見ていないテストが、ほかに 4 本残っていた。当てる壊し方がドットだけのものに
ならない、という理由で外していた。壊した `<Sprite>` のテスト 3 本のうち 1 本が守れていなかったので、
その 4 本も壊した。4 本とも落ちた。

Step 16 も、Docker を動かせない環境で書いた。単体テストに当てたのは 21 通りで、コミットは 5 つ（4・7・5・3・2 通り）。
`<Sprite>` が、筆の輪郭を曲線でつなぐ、筆のまわりに線を引く、筆の中に `<title>` を入れる、塗りにも `fill-rule` を
付ける、どの部位の筆も、部位の外の `<g>` にまとめて描く、筆に `fill-rule` を付けない、部位の筆を、ほかの線の
あとに描く、パレットに無い色番号の筆を描かない、筆を部位の中の別の `<g>` に包む、筆の中を塗らない、部位の筆を、
ほかの線より前に描く、筆のある部位の塗りを描かない。形式が、太さの数が点の数と違う筆を受け取る、点の無い筆の
輪郭を、点として読む、筆の輪郭を空にする。API が、描くための形を、スキンの元として保存する、筆を線のまま保存して、
読むたびに輪郭を出す、描くための形の代わりに、元の形を返す。`look/shapes.ts` が、筆を輪郭に入れない、輪郭を
数に直さずに書く、何を描いても、スキンを渡された順に返す。CI でしか走らない筆のテスト 14 本は、足した `expect` の
20 行と、断る入力の 2 行のどれもが、その行を狙った壊し方で落ちた。戻すコミットは 2 つある（4 つめのあとと、
5 つめのあと）。

ライブラリの要らない単体テストは、手元でも回せる。形式・ペンのモデル・きがえのモデル・ルートは、95 通りに
1 つずつ壊した。落ちなかった 5 つに、テストを足した。姿勢の関数・リグのデータ・歩きの規則は、67 通り。
落ちなかった 12 のうち、テストを足したのは 5 つで、6 つはコードの方が要らなかった（[docs/05](05-roadmap.md) Step 15）。
**落ちない壊し方を見たら、テストを足す前に、そのコードが要るかを見る。** バトルの絵の規則・姿勢の選び方・
こうげきとやられのデータは、47 通り。落ちなかった 2 つに、テストを足した。部位に打つドットの検査と変換・
ドットを打つ規則・道具の持ち方は、84 通り。直したのは 3 つで、1 つはテストを足し、1 つは状態の形を変え、
1 つは 2 重になっていた守りを外した。

**壊すと、落ちずに止まらなくなるテストがある。** 「線が入らなくなるまで線を足す」ループは、線を描けなくする
壊し方では終わらない。手元の実行は、そこで止まったままになった。ループには、回数の上限を付ける。

**型で言ったことは、型のテストで確かめる。** 「終わったバトルに技は出せない」「`parseSkin()` を通していないスキンは
保存できない」「ルートに渡る口では書けない」は、どれもコンパイルが通らないことで守られている
（[docs/04](04-api-design.md) §型だけのしるし）。通らないことを、テストに 1 行で書く。

```ts
// @ts-expect-error — only a battle that is still going on can be played
playTurn(over, "bump", FULL);
```

`@ts-expect-error` は、次の行がエラーでなければ、それ自体がエラーになる。型を緩めて渡せるようにすると、注釈が余って
`tsc` が落ちる。`check` の型の検査はテストのファイルも見るので、これで足りる。行は、呼ばれない関数の中に置く
（実行はしない。確かめたいのは、書けないこと）。壊して確かめるのも同じで、型を 1 つ緩めて `pnpm typecheck` を回す。

- **注釈は、エラーが出る行の真上に置く。** 整形で式が複数行に分かれると、エラーの出る行が動いて、注釈が外れる。
  オブジェクトの中のプロパティが原因なら、そのプロパティの真上に書く
- **しるしを足すキャストは、1 つずつ。** `as Resolved<Checked<T>>` は 2 つのしるしを一度に付けるので、検査を
  1 つ飛ばしても型が通ってしまう。見つけたのは「規則の検査を飛ばす」という壊し方が生き残ったとき
- **スプレッドは、型のしるしも写す。** `{ ...skin }` は、`skin` が `Parsed<Skin>` なら `Parsed<Skin>`。
  「写したものは渡せない」とは書けない

**判断は、書く前の一覧を見て確かめられる。** API の判断は、書かずに「何を変えるか」を値で返す
（[docs/04](04-api-design.md) §読む・決める・書く）。テストは判断を直接呼んで、返ってきた一覧を比べる。
勝ったターンは 2 つ、負けたターンは 3 つ、もうその状態なら 0。HTTP 越しのテストはそのまま残してあり、
こちらは「何が書かれたか」を DB から読んで確かめる。

**表は、全部の行を 1 行ずつ壊す。** エラーの `kind` とステータスの対応は、50 行の表が 1 つ（`refusals.ts`）。
各行の数字を別の数字に変えて API のテストを回し、どの行にも落ちるテストがあることを見た。最初は 6 行に無かった。
どれも「その `kind` で断られること」を HTTP 越しに見るテストが無かった行で、うち 1 つ（`no_start_map`）は
応答そのものにテストが無かった。表にしたことで、テストの無い応答が数えられるようになった。
行を 1 つ外すと型が通らないことは、CI で見た（Step 15。外したコミットは、型の検査で落ちる）。

**「途中で失敗しても半端に残らない」は、途中で失敗させて確かめる。** バトルの結果の書き戻しは、バトル・モンスター・
位置を 1 つのトランザクションで書く（[docs/04](04-api-design.md)）。これは、普通に通るテストをいくら足しても確かめられない。
全部うまく書けたときは、トランザクションがあっても無くても同じ結果になる。API のテストは、DB にトリガーを仕込んで
書き込みの 1 つを失敗させ、バトルが元のターンのまま残ること、同じターンをもう一度送れば 1 回だけ書かれることを見ている。
バトルの書き込みをトランザクションの外に出すと、落ちるのはこの 2 本だけで、ほかの 300 本は通る。

**テーブルの形で言った決まりは、テーブルに直接書いて確かめる。** 「1 体のモンスターが同時に入れるバトルは 1 つ」は
ユニークインデックスが持っている（[docs/03](03-data-model.md)）。ルートは、インデックスに当たる前に途中のバトルを
返すので、ルートのテストだけでは、インデックスが無くても通ってしまう。テストは行を直接入れて、DB が断ることを見る。
マイグレーションの SQL から `UNIQUE` を消すと、このテストが落ちる。

## 日々の操作

### 落ちたとき

出力に、落ちたテスト・期待した値と実際の値・テストのどの行かが出る。それで足りないときは、テスト用のコンテナに残っているものを取り出す。

```sh
docker compose -f docker-compose.e2e.yml cp e2e:/e2e/test-results e2e/
```

落ちたテストごとに 3 つある。通ったテストの分は残らない。

- `test-failed-1.png` … 落ちた瞬間の画面
- `error-context.md` … そのときのページの構造（役割と名前の木）
- `trace.zip` … そこまでの操作の記録。<https://trace.playwright.dev> に置くと、操作 1 つごとの画面と通信を見られる
  （ブラウザの中で開くだけで、どこにも送られない）

`e2e/test-results/` は git の管理外にしてある。

### 1 本だけ走らせる

```sh
docker compose -f docker-compose.e2e.yml run --rm --build e2e pnpm exec playwright test tests/map.spec.ts
docker compose -f docker-compose.e2e.yml run --rm --build e2e pnpm exec playwright test -g "arrow keys"
```

`server` は立ったままになるので、2 回目からは数秒で返る。DB も前の実行のまま。空に戻すのは `down`。
アプリの方を変えた後は、`--build` が `server` のイメージも作り直してコンテナを入れ替える（DB も空に戻る）。

`test.only` で絞ってもよいが、**消し忘れると残りのテストが黙って走らなくなる。** CI では `test.only` が残っているだけで失敗にしてある
（`forbidOnly`。`CI` という環境変数があるときだけ効く）。

### テストを整形する

`e2e` のイメージのビルドは、整形されていないテストで落ちる。直すのは dev コンテナの整形で。

```sh
docker compose exec dev pnpm exec vp fmt e2e/tests e2e/playwright.config.ts
```

`e2e/package.json` の oxfmt と oxlint は、vite-plus が中に持っているのと同じ版に固定してある。版がずれると、
片方で整形したものがもう片方で落ちる。**vite-plus を上げたら、ここも合わせる。**

### e2e の依存を変える

`e2e/package.json` を書き換えてから、lockfile を作り直す。

```sh
docker compose exec dev sh -c 'cd e2e && pnpm install --lockfile-only --ignore-workspace'
```

更新されるのは lockfile だけで、`node_modules` は作られない（入れるのはイメージのビルド）。
`--ignore-workspace` が要るのは、dev コンテナの中では `e2e/` が親のワークスペースの下に見えるため。

## CI

`.github/workflows/ci.yml`。main への push と pull request のたびに、2 つのジョブが上の 2 つのコマンドを 1 つずつ走らせる。

**ワークフローには、独自の手順が無い。** チェックアウトして、コマンドを 1 つ実行するだけ。Node も pnpm もブラウザも、
ランナーには入れない。どれを使うかは Dockerfile と lockfile が決める。CI にしか無い手順があると、CI でだけ落ちたときに
手元で調べようがない。ここでは、CI で落ちたものは、同じコマンドで手元でも落ちる。

- **アクションはコミットで固定する**（`actions/checkout@<コミット> # v7.0.1`）。タグは後から別のコードに付け替えられるが、コミットは変わらない
- **権限は読み取りだけ**（`permissions: contents: read`）。チェックアウトに使ったトークンも残さない（`persist-credentials: false`）。
  そのディレクトリは、直後に Docker のビルドコンテキストになる
- **ランナーは `ubuntu-latest`。** 要るのは Docker だけなので、ランナーの版で結果が変わらない
- **ジョブに時間の上限を付ける。** 付けないと、固まったジョブが 6 時間走る
- **ジョブは 2 つに分ける。** 互いの結果を待つ必要が無く、赤くなった方の名前で、壊れたものの種類が分かる

**ワークフローは手元では走らせられない。** 置く前に確かめられるのは書き方までで、それは actionlint で見る。

```sh
docker run --rm -v "$PWD:/repo:ro" --workdir /repo rhysd/actionlint:latest
```

中身を薄くしてあるのは、このためでもある。ワークフローが呼ぶ 2 つのコマンドの方は、クローンし直したリポジトリで、
キャッシュ無し・`CI=true` で通ることを手元で確かめられる。

## 今は入れていないもの

- **ビルドのキャッシュの工夫。** Dockerfile は `COPY . .` の後で `pnpm install` するので、ソースを 1 行変えると依存のダウンロードから
  やり直す。CI は毎回ベースイメージの取得から始める。どちらも正しく動いていて、遅いだけ。速くするのは最適化
- **CI からの持ち出し。** 落ちたときのスクリーンショットとトレースは、手元で同じコマンドを走らせて取る。
  CI でだけ落ちて手元で再現しない、ということが起きたら、そのとき足す
- **Chromium 以外のブラウザ。** 確かめたいのは配るものが動くかどうかで、ブラウザごとの違いではない
- **見た目の比較**（スクリーンショットの差分）。テストが見るのは構造と値
