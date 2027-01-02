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
| 単体・API | Vitest | 純粋関数と、インメモリの SQLite を渡した API（`app.request()`） | 2,864 |
| 画面 | Playwright と Chromium | 本番イメージのコンテナ | 349 |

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
lint に設定ファイルは無く、oxlint の既定の規則が掛かる。リポジトリの中でそのまま掛けると、oxlint は上のフォルダの
`.oxlintrc.json` を拾い、既定のプラグインが外れて、別の結果になる。イメージの外で見るときは、`e2e/` を、リポジトリの外に
写して掛ける。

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
- **1 本ずつ順に走らせる**（`workers: 1`）。DB は 1 つで、ほとんどのテストは、同じ 1 人（最初の人）で走る。
  並べて走らせると互いのプレイヤーを動かす
- **どのブラウザも、だれが使うかを言ってから始まる**（`playwright.config.ts` の `storageState`）。
  最初の人の Cookie を、始めから入れてある。人を足すテスト（`people.spec.ts`）があり、足した人は外せない。
  そのあとに、何も言わないブラウザで開くと、どの画面でも「だれが使う？」が先に出る。
  同じサーバに 2 回めを走らせたときは、最初のテストからそうなる。何も選んでいないブラウザが要るテストは、
  自分で空にする（`tests/who.ts` の `NOBODY`）
- **ほかの人としてするときは、ブラウザをもう 1 つ開く**（`people.spec.ts` の `inBrowserOf()`）。Cookie は、
  ブラウザに 1 つ。そのブラウザのリクエスト（`page.context().request`）も、その人のものになる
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
- **ペンは、ブラウザに合成させる**（`drawWithPen()`）。Playwright が持っているのは、マウスと指。ペンは無い。
  ブラウザを動かしているプロトコルで、ペンとしてのマウスイベントを、筆圧を付けて送る
  （`Input.dispatchMouseEvent` の `pointerType: "pen"` と `force`）。ページには、種類が `pen` の pointer イベントが
  届く。Chromium だけの方法で、テストが走るのも Chromium だけ。筆圧は、ブラウザが単精度で持っても同じ値になる数から、
  太さが偶数になるものを選ぶ。0.25 と 0.75 は、太さ 64 を持って、ちょうど 22 と 50。奇数の太さは、半分が整数に
  ならないので、輪郭を整数に丸めたときの高さが、太さと 1 違うことがある
- **ページを開き直す前に、1 フレームと 1 タスク待つ**（`closeAndOpen()`）。エディタは、何か変わったあとの
  effect で、ブラウザに覚えさせる。待たずに読み直すと、覚える前のページを読み直すことがある。待つのは時間ではなく、
  ページの中の `requestAnimationFrame` と `setTimeout` が 1 回ずつ済むこと
- **ブラウザが覚えているものは、テストが置いてよい**（`pen.spec.ts` の `keep()` ほか）。
  上限いっぱいの絵をマウスで描くと、何分も掛かる。
  壊れた描きかけは、画面からは作れない。置く形は、エディタが書く形と同じにして、置いたものが開くことを先に見る。
  開かないことだけを見るテストは、何も読まれていなくても通る。ブラウザの保存場所は、テストごとに空で始まる
  （コンテキストが別）ので、片づけは要らない
- **順位は、名前を挙げたスキンの間でだけ比べる**（`look.spec.ts` の `firstOf()`）。ほかのテストが残したスキンは、
  どんな形か分からない。「丸を描いたら、丸いスキンが 1 位」とは書かず、「丸いスキンが、人型より前」と書く。
  比べる前に、何も描かないときの順がその逆であることも見る。もとからその順なら、何も確かめていない
- **押すものが、ウィンドウに入りきっていること**（`stage.spec.ts` の `middleOf()`）。1280×720 のウィンドウで、
  ステージのボタンは、真ん中が下のはしより外にあった（いまは、開いたときに、ページが送る）。
  外へ送ったマウスも指も、何も押さず、何も言わない。押す前に、
  ウィンドウの真ん中まで寄せて、入りきっていなければ落とす。`scrollIntoViewIfNeeded()` で寄せた回は、入りきらずに
  落ちた（近い方のはしまでしか寄らないと見ている）。上の「なぞる範囲」と同じ話で、こちらは、空の DB からの
  1 回めで出た
- **場所は、画面から読む**（`stage.spec.ts` の `watch()`）。ステージは、プレイヤーがどこにいるかを、描くことでしか
  言わない。テストは、絵の場所を、面の場所に対して、ますの数で読む。読むのは、ページの中で、フレームごと。
  ジャンプは 0.7 秒で終わるので、テストの側から 1 回ずつ尋ねていると、見逃す
- **動くものは、起きたことを待つ。時間を数えない。** 走らせるときは、位置が進むのを待つ。止まることは、
  少しの間、同じ場所にいるのを待つ（`atRest()`）。「0.5 秒走ったら、ここにいるはず」とは書かない。CI の機械は、
  回ごとに速さが違う。何歩でどこまで行くかは、単体テストが、歩数を数えて見る
- **速さが変わらない間は、見えない不具合がある。** ステージのプレイヤーは、走っている間、1 フレーム（1/60 秒）に
  4 ドットちょうど進む。ドットより細かい端数は、フレームをまたいで変わらない。絵と視点の丸め方が食い違う不具合は、
  端数が変わらない間は出ない。テストは、走り出すところと、止まるところのフレームを見る
- **指を置いたままにするのは、プロトコルで**（`Input.dispatchTouchEvent`）。Playwright の指は、たたくだけ。
  2 本を同時に置くのも、同じ呼び出しでできる。ペンと同じで、Chromium だけの方法
- **確かめる絵は、テストの中に、絵で書く。** ステージのます目は、1 ます 1 文字の行の並びで比べる。違ったときに、
  どのますが違うかが、そのまま出る。数えた数（地面が 113）では、どこが違うかが出ない
- **勝手に動くものには、場所と向きを待ってから、手を出す**（`stage.spec.ts` の `firstEnemyWalking()`）。てきは、
  ページを開いたときから歩いている。踏むテストは、てきが、こちらへ歩いていて、決まった幅の中にいるのを待ってから、
  跳ぶ。幅は、モデルで数えて決めた。ブロックの前から跳ぶと、0.7 秒後に、3.9 ます先に降りる。そこで踏めるのは、
  跳んだときに、てきが 27.6〜29.2 ますにいた場合。待つ幅は、その中の 28.4〜28.95 ます
- **始める場所は、遅れに依らない場所にする**（`toTheBlocks()`）。走って止まった場所は、キーを離すのが 1 フレーム
  遅れると、変わる。ブロックに押し当てて止まった場所は、変わらない。そこから跳ぶ
- **許さないものは、手前から見る**（`playUntil()`）。ゴールまで遊ぶボットは、穴を 0.6 ます先で見る。穴は、
  足場を出たあとも跳べるので、遅れても渡れる。とげとてきは、遅れると当たる。とげは 2 ます先まで、てきは 3 ます先まで見る
- **いる場所をサーバが持つものは、テストごとに作る**（`map-helpers.ts` の `makeMapWork()`）。マップの作品の中で
  どこにいるかと、そのなかまは、作品ごと、人ごとに残る。前のテストが歩いた作品を使うと、始まる場所が、
  前のテストで決まる。新しい作品は、いつも 1 枚めのはじまりから
- **返事を待つ間のことは、返事を止めて見る**（`helpers.ts` の `hold()`）。サーバは同じ機械にいて、数ミリ秒で返す。
  保存を押したあとの 1 手は、ふつうに書くと、返事のあとになる。決まったアドレスへのリクエストを、テストが放すまで
  止めて、その間に描き足し、放す。一覧が届く前のことを見るときは、`GET` を止める
- **「出ていない」は、返事が届いたことを、別のもので待ってから見る。** `toHaveCount(0)` は、返事が届く前にも通る。
  「保存した。」が出ないことを見るテストは、先に、持っているものの札が「保存してあるマップを、なおしている。」に
  変わるのを待つ。返事で変わるものが、そのエディタに無ければ、一覧に名前が出るのを待つ
- **`filter({ has })` に渡す locator は、絞る要素の中から始まるものにする。** エディタの枠から書いた locator を渡すと、
  一覧の行の中にエディタの枠は無いので、どの行にも当たらない。落ちずに、0 件になる。「無いこと」を見る行は、
  それで通ってしまう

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
| ペンが動くたびに、筆を線として渡す | `draws a line as wide at each place as the pen was pressed there` ほか 3 本 |
| 筆圧を言うペンの線を、いつも、太さ 1 つの線にする | 同上 ほか 2 本 |
| 筆を、いつも、パレットの最初の色にする | 同上 |
| いちばん強く押したペンが、太くなるはずの半分しか太くならない | 同上 ほか 1 本 |
| 筆が、強く押したあとは、細くならない | 同上 ほか 1 本 |
| ペンの下の筆を、出さない | `shows the line under the pen as it will be drawn, and draws none until it is lifted` |
| ペンの下の輪郭を、塗らない | 同上 |
| ペンがいちばん軽く引く太さを、選べるいちばん細い太さの半分にする | `draws a line of one width with a pen, with the narrowest width in hand` |
| エディタが、筆を、太さを付けずに送る | `saves a line drawn with a pen as its points, and how wide it is at each` |
| 保存したスキンをエディタで開くと、筆が無くなる | `has its brush rubbed out where the eraser is on its width, and not where it is only near` |
| けしゴムが、筆を、どこでもいちばん太いところの太さとして見る | 同上 |
| けしゴムが、筆を、太さの無い線として見る | 同上 |
| 描きかけを、読むのとは別のキーに書く | `is there when the page is opened again: the drawing, its name, and what was in hand` |
| 打ちかけの名前を、読み戻さない | 同上 |
| 手に持っているもの（パーツ、道具、色、太さ）を、書かない | 同上 |
| 何も描いていない絵を、書かない | `is not there again once a new drawing was begun in its place` |
| 描きかけの絵を、文書にあるのとは別のフィールドに書いて、そこから読む | `opens on what the browser kept only if that is a drawing` ほか 1 本 |
| `parseSkin()` が断った絵を、そのまま開く | 同上 |
| ブラウザが保存場所を渡さないときに、読む側が例外を投げる | `opens, and says the drawing is not kept, in a browser that keeps nothing` |
| ブラウザが保存を断ったことを、言わない | 同上 |
| 覚えておけないほど大きいことを、保存もできないときにしか言わない | `says a drawing is too large to be kept, and has the one from before when opened again` |
| 覚えておけないほど大きい絵で、前に覚えた絵を、空の文字列に書きかえる | 同上 |
| ブロックを、地面として描く | `opens from the links to the screens, with the squares of the stage drawn` |
| 「もういちど」を、クリアしていなくても出す | 同上 |
| フォーカスのあるリンクの上では、スペースをリンクに任せる | 同上 |
| 離したキーを、打つ文字で呼ぶ | `runs while a key is held, stops when it is let go, and is stopped by the edge of the stage` ほか 2 本 |
| 面の左のはしを、壁にしない | 同上 |
| 左の壁が、体の横ではなく、真ん中を止める | 同上 |
| W で跳ばない | `jumps higher the longer the key is held` |
| キーを離しても、ジャンプを切らない | 同上 |
| 穴に落ちたら、スタートに戻す | `falls into a pit, and is put back on the ground before it` |
| 「右へ」のボタンが、何も押さえない | `is played with the buttons on screen, each held for as long as the mouse is down on it` ほか 1 本 |
| ボタンを、ポインタが上がっても、外に出ても、離さない | 同上 ほか 1 本 |
| 「左へ」のボタンが、何も押さえない | 同上 |
| ボタンを、ポインタが外に出ても、離さない | 同上 |
| 視点が、動かない | `follows the player with the view, and stops at the left end of the stage` ほか 2 本 |
| 視点を、先に行く分を引いたあとで、ドットに丸める | 同上 |
| 視点が、面の左のはしで止まらない | 同上 |
| 狭いウィンドウでも、面を 16 ますの幅で出す | `shows as much of the stage as the window has room for, and keeps the player as far into it` |
| 面が何ます見えているかを、測らない | 同上 |
| 一度狭くなった視点が、広げても狭いまま | 同上 |
| ウィンドウがキーボードを失ったことを、聞かない | `lets go of every key when the window loses the keyboard` |
| 遊ぶキーを、ページにも渡す | `does not scroll the page with the space bar, and leaves the keys it has no use for to the page` |
| どのキーも、ステージが止める | 同上 |
| 見た目が届くまで、プレイヤーを描かない | `is played as a plain box when the look cannot be loaded` |
| 代わりの四角を、足の下に描く | 同上 |
| ゴールに触れても、クリアにしない（単独のコミットで） | `is cleared at the flag, with the view at the right end of the stage, and starts over from the button` |
| 旗を、ゴールの 1 ます右に描く | 同上 |
| 視点が、面の右のはしで止まらない | 同上 |
| フォーカスのあるボタンの上でも、スペースをステージが取る | 同上 |
| ボタンが、ポインタではなく、マウスを聞く | `holds a button for as long as a finger is on it, and two buttons with two fingers` |
| ボタンが、最初に置いた指しか聞かない | 同上 |
| 着ている色ではなく、保存したときの色で描く | `is drawn in the colours it is worn in, standing on the line its rig stands on` |
| どの絵も、絵の下のはしで立たせる | 同上 |
| 立っている絵を、時計で歩かせる | `breathes while it stands, swings its legs while it runs, and holds its arms up in the air` |
| 立っている絵が、息をしない | 同上 |
| 走っている絵が、脚を動かさない | 同上 |
| 宙にいる絵を、歩かせる | 同上 |
| ます目を、フレームごとに組み直す | `changes nothing from frame to frame but where things are and how the parts are turned` |
| 右を向いた絵を裏返して、左を向いた絵を裏返さない | `is turned over when it faces left: what was drawn on the right is on the left` |
| 左を向いた絵を、裏返さない | 同上 |
| ほしを、描かない | `opens from the links to the screens, with the squares of the stage drawn` |
| ハートを、2 つで始める | `starts with every heart and no star, and takes the stars it goes through` ほか 4 本 |
| ほしの総数を、1 つ少なく数える | 同上 |
| ほしを、取れない | 同上 |
| 取ったほしを、描いたままにする | 同上 |
| とげが、痛くない | `loses a heart to the spikes, is thrown back from them, and blinks` |
| 痛んでも、横へはね返さない | 同上 ほか 1 本 |
| 痛んだあと、点滅しない | 同上 |
| てきが、体の横ではなく、真ん中で壁に当たる | `walks an enemy up to what is in its way and back, turned the way it is walking` |
| てきの絵を、右へ歩くときに裏返す | 同上 |
| てきの絵に、何も描かない | `draws an enemy in the picture of a monster, standing on the ground, and as a plain box when that cannot be loaded` |
| ドットの絵を、絵の下のはしで立たせる | 同上 |
| 絵が届くまで、てきを描かない | 同上 |
| 代わりの箱を、てきの体より高く描く | 同上 |
| てきを上から踏んでも、横から当たったことになる | `comes down on an enemy: the enemy is gone, no heart is lost, and the player goes up again` |
| てきを踏むと、消えるが、ハートも減る | 同上 |
| てきを踏んでも、はね上がらない | 同上 |
| てきに横から当たっても、痛くない | `loses a heart to an enemy it runs into, is thrown back from it, and leaves it walking` |
| 横から当たったてきが、消える | 同上 |
| 最後のハートが、無くならない | `is lost when the last heart goes, and starts over with every heart and every star back` |
| やりなおしても、ハートが戻らない | 同上 |
| やりなおしても、取ったほしが戻らない | 同上 |
| エディタへのリンクが、ステージの画面に行く | `opens from the links to the screens, with a stage that is ready to be drawn on` ほか 1 本 |
| ふでのしるしが、最初のふでに付いたまま | `marks the brush in hand` |
| 選んでいない最初のふでにも、しるしが付いたまま | 同上 |
| とげのふでが、ほしを塗る | `paints the square that is pressed with the brush in hand, and rubs it out again` |
| けすのふでが、じめんを塗る | 同上 |
| なぞっても、押したますしか塗れない | `paints every square the pointer is drawn across, and none once it is let go` |
| 押していなくても、通ったますが塗れる（狙った行より前の行で落ちた。次の行で当て直した） | 同上 |
| なぞり始めたら、放しても、なぞり続ける | 同上 |
| スタートのふでが、ゴールを動かす | `moves the start and the flag to the squares that are pressed, and makes room for them` |
| ゴールのふでが、てきを置く | 同上 ほか 1 本 |
| エディタが、てきを描かない | `puts an enemy down where it is pressed, and takes it away when it is pressed again` |
| てきの数を、1 つ多く言う | 同上 |
| てきを、もう一度押しても消えない | 同上 |
| エディタの面の絵が、横に動かない | `slides along the stage, with the squares to press over the squares that are drawn` |
| 見えている列を、0 から数える | 同上 |
| 押すますが、面の左のはしに付いたまま | 同上 ほか 1 本 |
| 押すますが、面の絵のまわりの線の上から始まる | 同上 |
| 「せばめる」が、いつでも押せる | `makes the stage wider at its right end, and narrower again` |
| 面の幅を、1 ます少なく言う | 同上 |
| 足した列に、じめんが無い | 同上 |
| 広げても、見るところが動かない | 同上 |
| 「せばめる」が、広げる | 同上 |
| エディタが、ウィンドウの幅を測らない | `shows as many columns as a narrow window has room for, and still gets to the right end` |
| 狭いウィンドウでも、面の絵を 16 列の幅で出す | 同上 |
| 見るところが、広いウィンドウと同じ列で止まる | 同上 |
| 面の絵のまわりの線の分を、測った幅から引かない | 同上 |
| ためしている面の見出しが、なまえだけ | `tries the stage as it is drawn, and comes back to it as it was` |
| ためす面に、ほしが無い | 同上 |
| ためす面のゴールに、届かない | 同上 |
| ためすのから戻ると、新しい面になっている | 同上 |
| エディタを離れると、作りかけを捨てる | `keeps what is being made while another screen is looked at` |
| 「新しく作る」の「やめる」が、何もしない | `starts anew only when it is asked twice` |
| 「新しく作る」の「やめる」が、新しく作る | 同上 |
| 「本当に全部消す」が、消さない | 同上 |
| 「本当に全部消す」のあとも、聞いたままになる | 同上 |
| 面の見出しが、ページに書いてある名前 | `shows the stage as the server has it, under the name it has there` |
| 面の絵の説明に、面の名前が入らない | 同上 |
| 一覧のしるしが、出ている面に付かない | 同上 |
| 頼む面が、いつも見本 | `says so when there is no stage by the id in the address, and lists the stages all the same` |
| 一覧のしるしが、どの面にも付く | 同上 |
| API が、無い面を「禁止」と答える（狙ったのは API のテスト。画面も、言う理由が変わって落ちた） | 同上 |
| 一覧のリンクが、別のアドレスを指す | `goes to the stage a link in the list names, and starts it` |
| アドレスが変わっても、画面を作り直さない | 同上 |
| 一覧を読めなかったことを、`role="alert"` を付けずに言う | `says so when the list cannot be read` |
| 保存しても、エディタのまま | `keeps the stage as it was drawn, and shows it at an address of its own` |
| 送る面から、ほしが抜ける | 同上 |
| 送る面から、てきが抜ける | 同上 |
| API の一覧が、見本だけ | 同上 |
| 名前の無い面でも、「保存」が押せる | `does not keep a stage that has no name, and says what is missing` |
| 名前が無いと言う文に、しるし（`data-blocked`）が無い | 同上 |
| 2 文字の名前では「保存」が押せず、失敗したあとも押せない | 同上 ほか 1 本 |
| 名前が無いと言う文が、いつも出る | 同上 |
| 保存できなかったことを、`role="alert"` を付けずに言う | `says so when the stage could not be kept, and leaves it as it was drawn` |
| 保存できなかった面を、捨てる | 同上 |
| 保存している間も、ボタンが「保存」のまま | `waits for the answer before the stage can be sent again` |
| 保存している間も、「保存」が押せる | 同上 |
| 「このステージをなおす」（この表を書いたときは「このステージをエディタで開く」）を押しても、エディタへ行かない | `opens a kept stage in the editor, under its name, as it was kept` |
| 開いた面に、名前が入らない | 同上 |
| 開いた面に、てきがいない | 同上 |
| 一覧の下のリンクが、見本の面へ行く | `leads from the list to where a stage is made` |
| ともだちを、1 ます上に描く | `is drawn standing on the ground, in other colours than the player` ほか 1 本 |
| ともだちが、絵のままの色 | 同上 |
| プレイヤーが、ともだちの色を着る | 同上 |
| ともだちが、いつも右を向く | `is turned to the player, whichever side the player is on` |
| ともだちが、いつも左を向く | 同上 |
| 遠くても、「はなす」が薄くならない | `says nothing to a player who is far away: the button that talks is dim, and does nothing` |
| 遠くても、頭の上のしるしが出る | 同上 |
| 遠くからでも、会話が始まる | 同上 |
| 近くても、「はなす」が薄いまま | `shows that a player within reach can talk to them, until the two do` ほか 2 本 |
| 近くても、頭の上のしるしが出ない | 同上 |
| 話している間も、「はなす」が薄くならない | 同上 |
| 話している間も、しるしが出たまま | 同上 |
| ステージの説明が、ともだちを言わない | `is said to be there: in what the stage is, and in how it is played` ほか 1 本 |
| 話し方を、近くにいるときだけ言う | 同上 |
| E キーを、聞かない | `shows who speaks and what they say, a line at a time, by the keys` ほか、E キーで話しかける 10 本 |
| スペースで、次へ進まない | 同上 ほか 1 本 |
| プレイヤーのせりふも、「ともだち」が言う | 同上 |
| Enter で、次へ進まない | 同上 |
| 最後のせりふのあとも、ふきだしが消えない | 同上 ほか 2 本 |
| こたえが、逆の順に並ぶ | `gives the answer that is picked out, and the arrow keys pick another` ほか 3 本 |
| 選んでいないこたえに、しるしが付く | 同上 ほか 2 本 |
| しるしが、いつも最初のこたえに付く | 同上 |
| キーで答えると、いつも最初のこたえになる | 同上 |
| 「はなす」を押しても、何も起きない | `is done with the buttons on screen as well` ほか 1 本 |
| 「つぎへ」を押しても、何も起きない | 同上 ほか 1 本 |
| どのこたえを押しても、選んであるこたえになる | 同上 ほか 1 本 |
| 「はなす」を、薄くするだけでなく、押せなくする（`disabled`） | `hears the keys while the button that talks has the focus` |
| 「はなす」の上のスペースを、ボタンに任せる | 同上 ほか 1 本 |
| フォーカスのあるボタンの上のスペースを、ステージも取る | `goes on by one line for a key on the button under a line, which keeps the focus` ほか 1 本 |
| せりふが変わるたびに、ふきだしを作り直す | 同上 |
| フォーカスのあるボタンの上の Enter を、ステージも取る | 同上 ほか 1 本 |
| リンクの上の Enter を、ステージが取る | `leaves Enter to a link that has the focus: the link is followed` |
| 話している間も、世界が進む | `stops the world for as long as it goes on` |
| 会話が始まると、時計が止まったきりになる | 同上 ほか 1 本 |
| 話している間に押したキーが、会話のあとも押されている | `does not jump with the key that ends it, until that is let go and pressed again` |
| 会話のあとに離したキーが、押されたままになる | 同上 |
| 読み上げる場所が、ふきだしと一緒に出る | `is read out: the balloon goes into a place that is on the page before anybody speaks` |
| ふきだしを、読み上げない | 同上 |
| ともだちのいない面にも、「はなす」がある | `says nothing of a friend where there is none, and has no button to talk with` |
| ともだちのいない面でも、話し方を言う | 同上 |
| せりふを、マークアップとして入れる | `shows what is said as the characters it is, whatever it is made of` |
| こたえを、マークアップとして入れる | 同上 |
| 絵が届くまで、ともだちを描かない | `draws the friend as a plain box when their picture cannot be loaded` |
| ふきだしの幅が、ページの幅になる | `keeps the balloon inside the view, however much is said at once, in a wide window and a narrow one` |
| 狭いウィンドウでも、ふきだしの幅が変わらない | 同上 |
| 空白の無いせりふを、折らない | `breaks a line and an answer that have no space in them where the balloon ends` |
| 空白の無いこたえを、折らない | 同上 |
| 狭いウィンドウでも、4 つのボタンを 1 段に並べる | `has the word on every button in one piece where the window is too narrow for all four side by side` |
| 会話が始まっても、走っている姿勢のまま | `has the player stand and breathe, whatever they were doing when it began` |
| ふきだしが、面の絵の下のはしより下まで伸びる（こたえのボタンを高くする） | `keeps the balloon inside the view, however much is said at once, in a wide window and a narrow one` |
| かぎの次のせりふで、「つぎへ」を作り直す | `goes on by one line for a key on the button under a line, which keeps the focus` |
| とびらを、かぎが無くても、開いた絵で描く | `stops a player who has no key: the door is drawn shut, and they come no further` ほか 2 本 |
| 閉じたとびらを、通れる | 同上 |
| かぎをもらうときに、別のものの名前が出る | `gives the key in the middle of a talk: it is said in the balloon, and not by anybody` |
| かぎをもらうことを、ともだちのせりふとして見せる | 同上 |
| かぎの下の「つぎへ」を押しても、何も起きない | `goes on from the key with the button under it` ほか 1 本 |
| 札に、いつもかぎがある | `has the key beside the hearts and the stars from when it is given, and not before` ほか 1 本 |
| 札に、かぎが出ない | 同上 ほか 2 本 |
| かぎをもらうと、会話が終わる | `draws the door open as the key is given, while the two still talk` ほか 10 本 |
| 話し終わるまで、とびらを、閉じた絵で描く | 同上 |
| 開いたとびらを、閉じた絵で描く | 同上 |
| 開いたとびらが、まだ通れない | `lets a player who has the key through to the flag, and starts over with the door shut and no key` |
| やりなおしても、かぎが残る | 同上 |
| かぎを持っている人にも、同じせりふを言う | `has the friend say something else to a player who has the key` |
| しるしを、かぎとして見せる | `remembers a talk by a mark that nobody is shown, and that opens nothing` |
| しるしを、かぎとして札に出す | 同上 |
| しるしが、残らない | 同上 |
| ステージの説明が、とびらを言わない | `is how many there are and how they open, on a stage that has any` ほか 1 本 |
| とびらの説明を、とびらの無い面でだけ出す | 同上 |
| とびらの無い面の説明が、とびらを 0 ますと言う | `is nothing on a stage that has none` ほか 1 本 |
| とびらの無い面でも、とびらの説明を出す | 同上 |
| 新しい面に、もう、ともだちがいる | `is put where a square is pressed, with something to say, and goes where another is pressed` |
| ともだちが、押したますの 1 つ右に立つ | 同上 |
| 置いたばかりのともだちが、別のことを言う | 同上 |
| いるともだちが、別のますを押しても移らない | 同上 |
| 「やめる」を押すと、ともだちが消える | `is taken off, with everything they say, only when it is asked twice` |
| 「台本ごと消す」を押しても、ともだちが残る | 同上 |
| 台本だけが消えて、ともだちは立ったまま | 同上 |
| 足した行の欄に、フォーカスが移らない | `goes on to the next line, which says what is typed next` |
| 行の数を、1 つ多く言う | 同上 |
| 話し手を選んでも、変わらない | `has a line said by whoever is picked, and gives what is picked` |
| 「わたす」が、いつもしるし 1 をわたす | 同上 |
| 「もし」が、いつもしるし 2 を見る | 同上 |
| どのこたえに打っても、2 つめに入る | `goes on from each answer, and on each side of a choice, by the buttons that are there` |
| 「あるとき」と「ないとき」の名前が、逆に付く | 同上 |
| 「＋しつもん」で、せりふが足される | 同上 |
| こたえが 2 つのときも、「けす」が押せる | `has two answers or three to a question` |
| こたえが 3 つあっても、「＋こたえ」が押せる | 同上 |
| どのこたえの「けす」でも、最後のこたえが消える | 同上 |
| 足したこたえの欄に、フォーカスが移らない | 同上 |
| 最初の行でも、「うえへ」が押せる | `moves a line past the one before it or after it, as far as its list goes` |
| 最後の行でも、「したへ」が押せる | 同上 |
| 「うえへ」で、下へ行く | 同上 |
| 「したへ」で、上へ行く | 同上 |
| 下に行の無い行を消すときも、聞く | `takes a line away at once, and one with lines under it only when it is asked twice` |
| 「やめる」を押しても、聞いたまま | 同上 |
| 「中の行もけす」を押しても、行が残る | 同上 |
| 下に行のある行を、聞かずに消す | `does not take a line away that nobody was asked about: one that came where it was` |
| 一度聞くと、行が入れ替わっても、聞いたことになっている | 同上 |
| 文の無い行があっても、「保存」が押せる | `says that a line has no words yet, and where, and does not keep the stage until it has` |
| 文の無い行があることを、言わない | 同上 |
| どの行にも、文が無いという印が付く | 同上 |
| 文のある行に印が付いて、無い行に付かない | 同上 |
| ともだちのいる面では、「保存」が押せない | 同上 |
| ともだちがいる間、文の無い行があると言い続ける | 同上 |
| 行の数に、下の行を数えない | `has no buttons for more than a script may have` |
| 60 行あっても、「＋せりふ」が押せる | 同上 |
| 59 行で、もう足せない | 同上 |
| 「＋しつもん」が、1 行ぶんの空きで押せる | 同上 |
| 「＋もし」が、しつもんと同じだけの空きを求める | 同上 |
| いちばん深いところに、せりふも足せない | 同上 |
| 「もし」を、いくらでも深く足せる | 同上 |
| 「ためす」の面に、ともだちがいない | `is tried with what was written: the friend says it, and what they give opens the door` |
| 「ためす」の面に、とびらが無い | 同上 |
| 「ためす」の面のともだちが、初めのあいさつしか言わない | 同上 |
| 「＋わたす」で足した行が、しるしをわたす | 同上 |
| 「もし」の下に、「あるとき」しか出ない | `is kept with its friend and its doors, and opens again as it was written` |
| 保存しても、保存した面へ行かない | 同上 |
| 保存するときに、ともだちを送らない | 同上 |
| サーバが、ともだちを保存しない | 同上 |
| 打った文を、ふきだしがマークアップとして入れる | 同上 |
| エディタで開いた面に、ともだちがいない | 同上 |
| エディタで開いた面に、とびらが無い | 同上 |
| エディタで開いた面の台本が、1 行めだけになる | 同上 |
| 見本の面を開くと、ともだちがいない | `comes with the game, and opens in the editor with its friend and its doors` |
| 見本の面を開くと、ともだちが 1 ます右にいる | 同上 |
| 見本の面を開くと、とびらが無い | 同上 |
| 行の数に、こたえを数えない | 同上 |
| 「あるとき」の下に、「ないとき」の行が出る | 同上 |
| 狭いウィンドウでも、文の欄の幅が変わらない | `a friend who was just put down, a line with no words, the sample's, and in a narrow window` |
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
コミットにして push し、CI に落とさせた。上の表の、ペンエディタと線のスキンの 101 行がそれ。1 回に 2 分ほどかかるので、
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

**Step 19 は、1 通りずつ、手元で壊した。** Docker の無い環境でも、手元の node で API を立て、
手元の Chrome で画面のテストを走らせられるようになった。1 通りが数秒で、ほかの壊し方に隠れない。
リポジトリの写しを壊し方の数だけ作り、並べて当てた。117 通りで、どれもテストが落ちた。どの行で落ちたかも、
1 通りずつ見た。壊したコミットは、履歴に無い。上の表には、足していない。最初に落ちなかったのは 1 つ（ドットの
エディタが、保存したものの id を忘れる）。テストが 1 回しか保存していなかった。2 回保存して、
2 回めが同じスキンをなおしたことを見る形にした。

**動かして見つけたものを直したときは、本番イメージを壊した**（[docs/05](05-roadmap.md) Step 19）。Docker が動くところでは、
本番イメージに元のソースが入っているので、変えたファイルだけを重ねて、プレイヤー側を組み直し、壊し方の数だけサーバを
並べて立てる。リポジトリには触らない。26 通りを画面のテストに、26 通りを単体テストに当てた。上の表には、
足していない。最初に落ちなかったのは 3 つで、どれも、テストの方を直した。

- **もう一方の理由で通っていた。** 「線のスキンは、ドットのエディタで開かない」のテストが渡していたのは、部位の名前が
  違っていて、スキンとしても通らないものだった。形式の検査を外しても、`parseSkin()` が断る。先に、スキンとしては
  通ることを見てから、開かないことを見る
- **割り切れる大きさで見ていた。** 低いウィンドウで、ますの幅が 4px 刻みになること。高さ 390 では、刻みを外しても、
  たまたま 4 の倍数になる。高さ 375 に替えた
- **そのとおりになる前と後が、同じに見えた。** 開いただけのページが、ブラウザに書かないこと。読んだばかりのものを、
  そのまま書いても、中身は変わらない。読めない文字列を置いて開き、それが残っているのを見る

**Step 20 は、Docker の中で、1 通りずつ壊した。** 壊し方は、名前と、置きかえる文字列の組にして、一覧に並べる。
1 つ当てては、テストを走らせて、戻す。置きかえる文字列が、ちょうど 1 か所に無い壊し方と、ビルドの通らない壊し方は、
落ちた数に入れずに、別に数える。単体テストに当てるものは、開発コンテナで、狙ったテストのファイルだけを走らせる
（1 通りが数秒）。画面のテストに当てるものは、壊したコードを開発コンテナの中でビルドして、本番と同じ 1 つの
プロセスで、空の DB を相手に立て、e2e のイメージから、狙った spec だけを走らせる（1 通りが 30 秒ほど）。
2 本めの途中からは、壊す相手を、リポジトリの写しにした。壊している間も、元のツリーで、続きを書ける。
単体テストと型の検査に 369 通り、画面のテストに 136 通り。壊したコミットは、履歴に無い。上の表には、足していない。

画面のテストに当てた 136 通り（串ごとに 47・51・38）は、どれも、狙ったテストが落ちた。単体テストは、
最初に落ちなかったのが 7 つ。

- **同じ絞り込みが、2 か所にあった。** 管理画面のマップの一覧から、作ったマップを外すところ。片方を消しても、
  もう片方が外す。読み方を 1 つにした
- **前から読んでも、後ろから読んでも、同じ並びだった。** 作品のマップを、並べた順に読むこと。テストのマップを、
  逆から読むと違う並びにした
- **となりのますを見ていなかった**（2 つ）。ますの位置が同じかを、x だけ、y だけで比べる壊し方。同じ行のます、
  同じ列のますで見るテストを足した
- **起こらないことを見る条件だった。** 作ったばかりの技を、手元のモンスターが、もう覚えているか。id は、
  サーバがいま作ったものなので、覚えていることは無い。条件を消した
- **起こらないことを足す壊し方だった。** 自分の作ったモンスターと技でも、引退していたら、指すのを断る。
  管理 API は、作ったモンスターを引退させられないので、そういう行は無い。落ちないままなのは、この 1 つ
- **型を絞るだけの行は、テストでは落ちない。** マップの描きかけの、幅と高さが数であることを見る行。消しても、
  そのあとの `checkMadeMap()` が、同じものを断る。消すと、`tsc` が止まる。型の検査に当てて、落ちたと数えた

369 通りのうち 7 つは、型で言った決まり（作ったモンスターと技は、検査を通ったものしか書けない。書きかえる id は、
持ち主を確かめたもの。ほか）。どれも、型を緩めると `tsc` が止まる。

テストを書いている途中で見つけた不具合は、2 つ（[docs/05](05-roadmap.md) Step 20）。幅 400 のウィンドウで、
作品エディタのなかまの選択欄が、ページを横に広げていた。これは、書いたテストが落ちて、見つかった。
返事を待つ間に変えたものに、「保存した。」と出ていた。これは、そのテストを書こうとして、気づいた。
直したあとで、直す前の形に戻す壊し方を当てて、テストが落ちることを見た。同じ形のコードを探して、
きがえにも同じ不具合を見つけ、同じに直した。

**手元で通ることは、CI で通ることの代わりにはならない。** 手元の環境には、管理画面と、
形を比べるライブラリが無い。Playwright とブラウザの版も違う。その 3 つに触れるテスト（手元では落ちる 5 本と、
`admin.spec.ts`・`retire.spec.ts`・`serving.spec.ts`）は、CI だけが見る。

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

筆圧を拾うエディタは、画面のテストを壊した。12 通りで、コミットは 5 つ（2・2・5・2・1 通り。上の表の、
「ペンが動くたびに、筆を線として渡す」からの 12 行）。
足した 5 本の `expect` の 16 行は、どれも、その行を狙った壊し方で落ちた。落ちたテストは 5・4・5・3・2 本で、
足した 5 本のほかは、1 本も落ちていない。

- **壊し方と行の組を、push する前に全部決めた。** 行ごとに、狙う壊し方と、それを入れるコミットを並べる。
  1 本に 5 行あるテストがあるので、コミットは 5 つより減らない。足りない行は、出なかった
- **先に、1 本を組み直した。** ペンの下の輪郭を見るテストは、輪郭の高さ、幅、離したあとの線の本数を、別々の行で
  見ていた。6 行あり、並べると、コミットが 6 つ要った。「離したあとの線が、ペンの下の輪郭と同じ `d`」の 1 行にして、
  4 行にした
- **ペンの下は、離す前に見る。** `drawWithPen()` は、最後の点のあと、ペンを離す前に、渡した関数を呼ぶ
- **モデルを壊した回は、単体テストも落ちる。** 5 つのコミットで 1・12・18・6・3 件。手元で同じ壊し方を当てたときと、
  同じ件数だった。手元の実行は、Vitest ではなく、同じ書き方を受ける自作の小さな実行器

描きかけの保存も、画面のテストを壊した。10 通りで、コミットは 3 つ（4・4・2 通り。上の表の、
「描きかけを、読むのとは別のキーに書く」からの 10 行）。
足した 5 本の `expect` の 9 行は、どれも、その行を狙った壊し方で落ちた。落ちたテストは 4・5・2 本で、足した 5 本の
ほかは、1 本も落ちていない。単体テストは、同じ 3 つのコミットで 9・26・18 件落ちた。

- **例外でしか落とせない行は、`expect` にしない。** 保存場所を渡さないブラウザで開くテストには、紙が出ることを見る
  行があった。その行を落とす壊し方は、ページに例外を投げさせるものしか無い。例外は、その行より先にテストを落とす
  （`failOnPageErrors()`）。行は、待つだけの呼び出しにした。読む側が例外を投げる壊し方は、`the page threw: denied` で落ちた
- **置いたものが読まれなくなる壊し方は、置いて始めるテストを全部落とす。** 絵を別のフィールドに書く壊し方は、
  上限いっぱいの絵を置くテストも、最初の行で落とした。その行は、前のコミットで、その行を狙った壊し方で見てある。
  巻き添えになる行を、先に別のコミットで見ておく順にした

Step 17 の 1 本め（ステージ）も、画面のテストを壊した。39 通りで、コミットは 5 つ（12・13・9・5・1 通り。上の表の、
「ブロックを、地面として描く」からの 39 行）。16 本の、画面が何を見せるかを言う 40 行は、どれも、その行を狙った壊し方で落ちた。落ちたテストは
16・14・9・5・1 本で、前からある 111 本は、1 本も落ちていない。単体テストは、同じ 5 つのコミットで
21・8・11・5・7 件落ちる（手元の数。CI は、最初に落ちたパッケージで止まるので、7・1・4・5・4 件まで見えた。
そこまでは、手元と同じ）。

- **壊す前に、行を減らした。** 最初に通ったテストは、16 本に 80 行あり、いちばん多い 1 本に 11 行あった。そのままでは、
  コミットが 11 要る。壊し方を並べて、それだけを落とす壊し方が無い行を外した。前の行と同じことを守っている行
  （止まったあとの位置が、穴の手前）、型が守っている行（クリアしたあとは動かない）、数を決めている行（跳ぶ高さが
  3.3 ます）。残った 40 行は、いちばん多い 1 本で 4 行
- **待つだけの行は、数えない。** 「右へ走るのを待つ」は、それが起きなければ落ちるが、守っているのは、別の行と
  同じこと。視点が動かない壊し方は、視点を見るテストのほかに、動くのを待っている 2 本も落とした。巻き添えは、
  壊し方を決めるときに書き出して、その 2 本が見る行を、別のコミットに置いた
- **止まることを見る行は、補助関数の中で落ちる**（`atRest()`）。落ちた行は、どのテストでも同じ行になる。
  どの呼び出しで落ちたかは、ログの、呼び出した側の行から読む
- **モデルと物理の壊し方は、push の前に、手元で当てた。** テストの手順を、ブラウザ無しで、モデルに対してなぞる
  （押す、待つ、位置を読む）。当てられたのは 20 通り（物理とモデルの 19 と、離したキーの名前の 1 つ）。狙った行は、
  どれも、手元で落ちて、CI でも落ちた。残りの 19 通り（ボタン、フォーカス、スクロール、色、裏返し）は、
  コンポーネントの中の壊し方で、手元では当てられない
- **それでも、1 通りは隠れた。** 「ゴールに触れても、クリアにしない」は、同じコミットの「離したキーを、打つ文字で
  呼ぶ」に隠れた。ボットがスペースを離せなくなり、地面の上のブロックの前で止まって、ゴールまで行かなかった。
  テストは、同じ行で落ちる（1 分たっても着かない）。違うのは、エラーに出る位置で、ブロックの前（20.7, 10）。
  ゴールを通りすぎたなら、右のはし。
  手元でなぞったときにも、同じ位置が出ていた。行だけを見て、値を読まなかった。単独のコミットで当て直して、
  右のはし（47.7, 4.7）で止まるのを見た
- **CI は、並べて走らせた。** 前の push の CI が始まったのを見てから、次を push する。最初の 4 つのコミットは、
  6 分足らずで済んだ。1 回ずつ待つと、16 分（1 回が、3 分 14 秒から 5 分 12 秒）

Step 17 の 2 本め（ほし・とげ・てき）は、22 通りで、コミットは 4 つ（4・7・5・6 通り。上の表の、「ほしを、描かない」
からの 22 行）。足した 7 本の 24 行と、ブロックの前まで行く補助関数の 1 行（2 本が通る）と、ます目の絵の 1 行は、
どれも、その行を狙った壊し方で落ちた。落ちたテストは 8・7・6・6 本で、ほかは、1 本も落ちていない。当て直しは、
無かった。単体テストは、同じ 4 つのコミットで 10・27・23・22 件落ちる（手元の数。CI は、最初に落ちたパッケージで
止まるので、5・26・19・17 件まで見えた。そこまでは、手元と同じ）。

- **前提を見る行は、前提を崩す壊し方で落とす。** てきを踏むテストは、ブロックの前まで遊んでから始まる。途中で
  何にも当たっていないこと（ハートが 3 つ）を、補助関数の 1 行で見る。その行だけを落とす壊し方は、てきにも、
  踏むことにも無い。「ハートを、2 つで始める」が、その行を落とす。同じ壊し方が、5 本の、それぞれ別の行を落とした
  （始まりのハート、とげの手前のハート、ブロックの前のハートが 2 本、負けたときの空のハート）
- **ほかの壊し方を隠す壊し方は、同じコミットに入れない。** 「取ったほしを、描いたままにする」と、ほしはいつも
  全部描いてある。「やりなおしても、取ったほしが戻らない」は、やりなおしたあとに、ほしが全部描いてあることで見るので、
  通ってしまう。「ほしを、取れない」も、同じ行を隠す。落ちる場所が重ならなくても、起きる。壊し方を並べるときに、
  行ごとに、同じコミットのほかの壊し方のもとで、その行が落ちるかを見た
- **ページに例外を投げさせる壊し方は、避ける。** 「負けにしない」を、ハートが減り続ける形で書くと、ハートの字を
  数だけ並べるところが、負の数で例外を投げる（`String.prototype.repeat`）。テストは、狙った行より先に、例外で
  落ちることになる。試してはいない。最後の 1 つより減らない形にした
- **壊したあとで、整形を掛け直す。** 型と lint が通る形にするのは、前と同じ（使わなくなる引数や import を
  残さない。`away * 0` のように、使ったまま効かなくする）。今回は、22 通りのうち 3 通りで、1 行が長くなって、
  整形が変わった。壊し方を当てるスクリプトのあとに、整形と、型と、lint を回してから、コミットにする
- **なぞれる壊し方は、当てる前に、単体テストにも当てる。** 22 通りのうち 15 通り（物理とモデルの壊し方）を、
  push の前に、手元でなぞった。どれも、手元で落ちた行で、CI でも落ちた。そのとき、単体テストが 1 件も落ちない
  壊し方が 1 つあった（やりなおしても、取ったほしが戻らない）。単体テストを 1 件足した。画面のテストを壊す回が、
  単体テストの穴を見つけた
- **なぞるときは、読むたびの遅れを、乱数で入れる。** テストが画面を読んでから、次のキーが届くまでに、フレームが
  進む。遅れを 0〜6 フレームの乱数にして 2,000 回なぞると、20 回に 1 回落ちるテストが、CI に出す前に分かる。
  壊す前の、通るはずのテストに使った。3 つ直した（[docs/05](05-roadmap.md) Step 17）

Step 17 の 3 本め（面のエディタと、面の保存）は、3 回に分けて壊した。エディタは 35 通りで、コミットは 6 つ。
面をサーバから読むところは 11 通りで、3 つ。面の保存は 25 通りで、4 つ（上の表の、「保存しても、エディタのまま」
からの 16 行と、API のテスト 9 件）。当て直したのは、エディタの 1 行だけ（狙った行より前の行で落ちた）。

- **API を壊す壊し方は、画面から見えないものを選ぶ。** スタートの列と行を入れ替えて書く壊し方は、API のテストを
  落とすが、保存した面を読む画面の行も落とす。同じコミットに、その行を狙った壊し方があると、どちらで落ちたのかが
  分からなくなる。`Location` を変える、ボディの上限を変える、同じ秒の面の順を変える、のように、画面が使って
  いないところを壊す。画面の行を、API を壊して落とすとき（一覧を見本だけにする）は、落ちるはずの API のテストも、
  コミットのメッセージに書いておく
- **API のテストも、push の前に、手元で落とす。** SQLite のドライバを、node に入っているもの（`node:sqlite`）に
  差し替えると、API のテストが、ライブラリを足さずに走る（drizzle と Hono と zod は、隣のプロジェクトのものを読む）。
  面の保存の 4 つのコミットで、手元で落ちた件数（3・3・2・3 件）と、CI の Vitest で落ちた件数は、同じだった。
  落ちたテストも、同じ
- **壊し方は、型の表が許す値で書く。** 断り方のステータスを 422 に変える壊し方は、型が通らない（表が許すのは、
  5 つの数だけ）。403 に変えた。型で落ちるコミットは、テストまで届かない
- **通ったことのないテストは、壊す前に、通るのを見る。** 面の保存のテストは、最初の CI で、1 本が、準備の途中で
  時間切れになった（エディタに出ていないますを押していた）。見る行は、1 行も走っていない。そのまま壊していたら、
  その 1 本の 4 行は、どの壊し方でも、同じ準備の行で落ちていた

Step 18 の 1 本め（会話）は、51 通りで、コミットは 5 つ（10・15・14・7・5 通り。上の表の、「ともだちを、1 ます上に描く」
からの 51 行。3 本めで、エディタで開けないものが無くなり、それを言う行を見ていた 2 行は、表から外した）。
足した 22 本の 54 行のうち、53 行が、その行を狙った壊し方で落ちた。1 行は、6 つめのコミットで、
単独で当て直した。落ちたテストは 24・20・17・12・10 本（写真を撮るだけの 1 本も、4 回落ちた）。単体テストは、
同じ 5 つのコミットで 1・15・10・5・2 件落ちる。手元の数と、CI の数は、同じだった。

- **待つだけの補助関数も、巻き添えになる。** 隠れたのは、「こたえのボタンの上のスペースは、そのこたえのもの」を見る行。
  同じコミットに、「選んでいないこたえに、しるしが付く」があった。それが狙うのは、別のテストの 1 行。隠れた方の
  テストも、始まりで、同じ補助関数（`pickedOut()`）を使って、選んであるこたえを待っていて、そこで落ちた。壊し方を
  コミットに分けるときは、狙う行だけでなく、壊すものを読む補助関数を呼ぶテストを、全部書き出す
- **始める手順を壊すのは、1 回だけにする。** 22 本のうち 11 本は、E キーで話しかけてから、行を見る。「E キーを、聞かない」は、
  その 11 本を、話しかけたところで落とす。同じコミットには、E キーより前の行か、E キーを使わないテストの行を狙う壊し方だけを
  入れた
- **1 つの壊し方で、2 本の行を落としてよい。** 3 つの壊し方が、2 本のテストの 1 行ずつを狙った（ともだちの場所。
  ボタンの上の Enter とスペース）。54 行に、51 通り。どちらの行も、同じ原因で落ちたことを、期待した値と実際の値から読む
- **`disabled` にする壊し方は、フォーカスの行で落ちた。** 「はなす」を `aria-disabled` にしてある理由
  （[docs/05](05-roadmap.md) Step 18）は、手元の Chrome で見たもの。CI の Chromium でも、`disabled` にすると、
  フォーカスが外れて、その行が落ちる
- **リポジトリの中で掛けた lint は、`e2e` のイメージの lint と違う。** 上の「画面のテストの組み立て」。1 回めの push は、
  手元の lint が何も言わなかった `unicorn(no-thenable)` で落ちた

Step 18 の 2 本め（かぎと、とびら）は、26 通りで、コミットは 4 つ（10・10・4・2 通り。上の表の、「ふきだしが、面の絵の
下のはしより下まで伸びる」からの 26 行。同じ理由で、4 行を外した）。足した 12 本の 26 行と、会話のテストの 2 行が、
その行を狙った壊し方で落ちた。落ちたテストは 16・11・5・12 本で、当て直しは無かった。単体テストは、同じ 4 つの
コミットで 15・15・11・12 件落ちる（手元の数。CI は、最初に落ちた `@mba/core` で止まって、9・8・5・5 件。そこまでは、
手元と同じ）。

- **見る面は、テストが自分で持つ。** 見本の面では、ともだちからとびらまで 52 ますある。テストは、ともだちの隣から始まって、
  とびらまで 4 ますの面を、サーバの代わりに返す（`page.route()`）。見本の面を最後まで遊ぶのは、前からあるクリアのテスト
  1 本だけ
- **2 つの理由で出るものは、片方ずつの面で見る。** 「エディタで開けない」の 1 行は、ともだちか、とびらがあると出る。
  見本の面には両方あるので、片方を見なくなっても、出たまま。ともだちだけの面と、とびらだけの面を用意した。
  この穴は、壊し方を並べているときに見つかった

Step 18 の 3 本め（台本を書ける）は、59 通り（上の表の、「新しい面に、もう、ともだちがいる」からの 59 行）。
**手元にブラウザがあれば、CI に落とさせなくてよい。** Docker は動かなくても、Chrome はある。画面を esbuild でまとめて、
API（インメモリの SQLite）と同じポートで配り、`e2e/tests` を、そのまま、手元の Chrome に掛けた。1 通りは 7 秒ほどで、
5 つ並べると、59 通りが 90 秒で終わる。

- **1 つずつ壊せるので、上の 7 つの決めごとのほとんどが要らない。** 壊し方をコミットに分けることも、隠れた行を数える
  ことも無い。1 通りにつき、狙った 1 本だけを走らせて、止まった行が、狙った行かを見る。足した 15 本の 51 行は、どれも、
  その行を狙った壊し方で止まった。表の、この 59 行には、「ほか N 本」を書いていない。数えていない
- **手元と CI が同じ行で落ちることは、1 回、確かめた。** 12 通りを 1 つのコミットに入れて、両方で回した。どちらも
  17 本が、同じ行で落ちた（台本の 15 本と、会話の 1 本と、エディタの 1 本）。単体テストも、同じ 2 件が落ちた。
  次のコミットで戻した
- **合否を決めるのは、今も CI。** 手元の Chrome と Playwright は、lockfile の版ではない。管理画面と、形を比べる
  ライブラリは入れていないので、それを使うテストは回らない。イメージの組み立ても、見ていない。道具は、リポジトリに
  入れていない

ライブラリの要らない単体テストは、手元でも回せる。形式・ペンのモデル・きがえのモデル・ルートは、
95 通りに 1 つずつ壊した。落ちなかった 5 つに、テストを足した。姿勢の関数・リグのデータ・歩きの規則は、
67 通り。落ちなかった 12 のうち、テストを足したのは 5 つで、6 つはコードの方が要らなかった
（[docs/05](05-roadmap.md) Step 15）。**落ちない壊し方を見たら、テストを足す前に、
そのコードが要るかを見る。** バトルの絵の規則・姿勢の選び方・こうげきとやられのデータは、47 通り。
落ちなかった 2 つに、テストを足した。部位に打つドットの検査と変換・ドットを打つ規則・道具の持ち方は、84 通り。
直したのは 3 つで、1 つはテストを足し、1 つは状態の形を変え、1 つは 2 重になっていた守りを外した。
筆圧を太さに直す関数・太さも見る間引き・ペンの下の輪郭・けしゴムの当たり方は、90 通り。落ちなかったのは 7 つ。
5 つにテストを足し、1 つはコードを外し（点が無いことを 2 回見ていた）、1 つは壊し方の方を外した（モデルが
持っていない値を使う式で、言いたい壊し方になっていなかった）。壊し方を 2 つ足して当て直すと、
足した 1 つが落ちなかった（間引きの誤差を半分にする）。テストの点を、誤差とちょうど同じだけ外れたところに
置き直した。90 通りとも落ちる。ステージの物理とモデルは、187 通り。最初に落ちなかったのは 22（物理に 19、
モデルに 3）。テストを 10 件足して、13 が落ちるようになった。残りの 9 つは、人が遊んで変える数（走る速さ、
重力、箱の大きさ）を変える壊し方で、落とさない（[docs/05](05-roadmap.md) Step 17）。
ほし・とげ・てきを足したあとは、354 通り（物理に 225、モデルに 129）。落ちないのは 17 で、どれも、
数を変える壊し方（てきの速さ、はね上がる速さ、痛まない歩数、ほか）。面の保存と読み出し（API）は、39 通り。
39 通りとも落ちる。エディタが面を開くところと、保存できない理由は、14 通り。14 通りとも落ちる。
会話（`@mba/core` に 37、画面のモデルに 37、見本の面に 3、エディタと API に 1 つずつ）は、79 通り。
落ちなかったのは 2 つ（しつもんを、いつも、ともだちが言う。1 行だけの台本を、読まない）。テストを 2 件足して、
79 通りとも落ちる。台本を書くところ（台本の関数に 63、エディタのモデルに 29、画面のモデルに 7、API に 16）は、
115 通り。落ちなかったのは 1 つ（「もし」の片側で何も変わらないときに、新しい台本を返す）。その場合を足して、
115 通りとも落ちる。作品と、なおすことと、使う人は、195 通り（`@mba/core` と API に 126、画面のモデルに 69）。
落ちないのは 1 つで、人の名前の長さの上限の値を変える壊し方。テストは、上限そのものを読んでいる。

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

**表は、全部の行を 1 行ずつ壊す。** エラーの `kind` とステータスの対応は、68 行の表が 1 つ（`refusals.ts`）。
各行の数字を別の数字に変えて API のテストを回し、どの行にも落ちるテストがあることを見た。
最初は 6 行に無かった。どれも「その `kind` で断られること」を HTTP 越しに見るテストが無かった行で、
うち 1 つ（`no_start_map`）は応答そのものにテストが無かった。表にしたことで、
テストの無い応答が数えられるようになった。行を 1 つ外すと型が通らないことは、CI で見た（Step 15。
外したコミットは、型の検査で落ちる）。Step 18 で足した 5 行（ともだちと台本の `kind`）は、
`POST /api/stages` が台本を受け取るようになった 3 本めで、同じに壊して、どれも落ちた。
Step 19 で足した 5 行も、Step 20 で足した 6 行も、同じ。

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

CI の実行では、同じディレクトリが、アーティファクト（`e2e-test-results`）に入っている（下の「CI」）。

```sh
gh run download <実行の番号> -n e2e-test-results -D <置き場所>
```

### 画面を、写真で見る

テストが頼んだ写真は、通っても残る（`test-results/pictures/`）。撮るのは `helpers.ts` の `keepPicture()` で、
ウィンドウ・ページぜんたい・ページの中の 1 つを、名前を付けて残す。上のコマンドで、落ちたときのものと一緒に出てくる。

- **写真は、何とも比べない。** テストが言うのは、画面に何があるか。それが、それらしく見えるかは、人が見る。
  跳んでいる絵が、跳んでいるように見えるかどうかを、テストは言えない
- **撮るだけのテストは、数えない。** `stage.spec.ts` の最後の 2 本は、その瞬間を待って、撮るだけ。
  壊して落ちる行が無いので、上の表にも、守っている行の数にも入れない。瞬間を逃した写真は、別のものの写真で、
  失敗ではない。`stage-editor.spec.ts` と `stage-talk.spec.ts` と `stage-door.spec.ts` の最後の 1 本も、同じ。
  `stage-script.spec.ts` と、Step 19 の 3 つ（`works`・`made`・`people`）の最後の 1 本は、写真のほかに、
  狭いウィンドウで横にはみ出さないことを 1 行で見る
- **動いているものを、撮る相手にしない。** ページの中の 1 つを撮るときは、止まるのを待ってから撮られる。走っている絵は、
  止まらない。撮るのは、その絵が入っている枠（ステージなら、視点の枠）
- **守っているテストの中で撮るのは、何も動いていないところだけ。** クリアしたあとの画面は、クリアを見るテストの中で撮る。
  もう一度ゴールまで遊ぶと、6 秒かかる。走っている途中で撮ると、撮っている間のフレームが、見ている値に入る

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

**合否を決める手順は、ワークフローに無い。** チェックアウトして、コマンドを 1 つ実行するだけ。Node も pnpm もブラウザも、
ランナーには入れない。どれを使うかは Dockerfile と lockfile が決める。CI にしか無い手順があると、CI でだけ落ちたときに
手元で調べようがない。ここでは、CI で落ちたものは、同じコマンドで手元でも落ちる。

**独自の手順は、2 つめのコマンドの後ろに 2 つある。** テストが残したもの（`test-results/`。写真と、落ちたテストの
画面と記録）を、止まったコンテナから取り出して、アーティファクトに上げる。取り出すコマンドは、上の「落ちたとき」と同じ。
どちらの手順も、失敗してもジョブを落とさない（`continue-on-error`）。イメージが組めなかった回には、取り出す相手が無い。
アーティファクトは 14 日で消える。足したのは Step 17。画面を書いている側が、Docker を動かせず、ブラウザを見られなかった
（[docs/05](05-roadmap.md) Step 17）。

- **アクションはコミットで固定する**（`actions/checkout@<コミット> # v7.0.1`、`actions/upload-artifact@<コミット> # v7.0.2`）。
  タグは後から別のコードに付け替えられるが、コミットは変わらない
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
- **CI でしか走らない手順。** 持ち出しのほかには、無い（上の「CI」）。持ち出しは、手元で同じコマンドを走らせて取る
  ことにしていたが、手元で走らせられない環境で書くようになって、足した
- **Chromium 以外のブラウザ。** 確かめたいのは配るものが動くかどうかで、ブラウザごとの違いではない
- **見た目の比較**（スクリーンショットの差分）。テストが見るのは構造と値
