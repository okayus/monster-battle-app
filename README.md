# monster-battle-app

家族で使う **「ゲームを作れるアプリ」の実験場**。モンスターバトルを題材に、**Web アプリとしての組み立て方**
（フロント / API / 管理画面 / DB / 型の共有 / コンテナ）を学びながら組んできたものを土台にして、行き先を試している。

作り込むのは、ゲームの中身ではなく、中身を作る道具（描く・並べる・書く）。目指しているものと順序は
[docs/05-roadmap.md](docs/05-roadmap.md) §ここから先（Step 15〜）。

ローカルで完結する。デプロイ先は想定していない。

## 何を作るか

3 つの面がある。

| 面 | 何をするか | ポート（開発時） |
|---|---|---|
| **プレイヤー向け SPA** | ゲーム画面（タイルマップ＋ターン制バトル、横スクロールの面）と設定画面。**自分のキャラのスキンを描くエディタ**が 2 つある（ドットで描くものと、ペンの線で描くもの）。描いた絵と、作った面を並べて、「作品」にして遊べる | 5173 |
| **管理画面 SPA** | モンスター・技・マップといったマスターデータの追加・更新と、retire | 5174 |
| **API** | ユーザー情報・所持モンスター・マップ・スキンの永続化。DB に触れる唯一のプロセス | 3000 |

**スキン（見た目）は数値データとして扱う。** ユーザーは専用エディタで描いた結果を保存するだけで、SVG や画像のアップロードはできない。この判断が形式・API・セキュリティのすべてに効いているので、先に [docs/02-sprite-format.md](docs/02-sprite-format.md) を読むこと。

## 技術構成

pnpm workspace の中に、共有パッケージ 4 つとアプリ 3 つ。

```
packages/core          @mba/core          純粋なドメインロジック（バトル計算・移動）。I/O 無し
packages/sprite        @mba/sprite        スキンの形式・検証・矩形結合。React 非依存
packages/sprite-react  @mba/sprite-react  スキンの React レンダラ
packages/db            @mba/db            SQLite + Drizzle。スキーマ / クライアント / マイグレーション
apps/api               @mba/api           Hono。ゲーム API + 管理 API + 本番の静的配信
apps/web               @mba/web           プレイヤー向け SPA（React + Vite）
apps/admin             @mba/admin         管理画面 SPA（React + Vite）
```

ビルド・テスト・lint・整形はすべて [vite-plus](https://viteplus.dev)（`vp`）経由。

これとは別に、`e2e/` に画面のテスト（Playwright）がある。ワークスペースの外に置いてあり、依存も Docker のイメージも別。

## 開発（Docker）

```sh
docker compose up            # dev ステージをビルドし、コンテナ内で pnpm install && pnpm dev
docker compose logs -f dev   # 3 つの開発サーバの起動を見る
```

- <http://localhost:5173> … プレイヤー向け SPA
- <http://localhost:5174/admin/> … 管理画面（`/` を開くとここへリダイレクトされる）
- <http://localhost:3000/api/health> … API の生存確認

管理画面が開発時も `/admin/` 配下なのは意図的。本番では 1 ポートに 2 つの SPA を同居させるため
`apps/admin/vite.config.ts` で `base` を設定しており、開発と本番でパスを揃えてある
（揃えないと、本番でだけアセットのパスが壊れる類の問題が出る）。

リポジトリはバインドマウントされるので、ホストのエディタでの編集がそのまま反映される（Vite の HMR、API は `tsx watch`）。`node_modules` は匿名ボリュームに置いてバインドマウントに潰されないようにしてある。SQLite ファイルは名前付きボリューム `sqlite-data` にあるので、`docker compose down`（`-v` 無し）ではデータが残る。

**依存のインストールとコードの実行はコンテナ内で完結する。** ホストで `pnpm install` する必要はない。

コンテナは**非 root（`node` / uid 1000）で動く**ので、生成されるファイルはホストから見ても自分の所有になる。
バインドマウントは uid を数値のまま素通しするだけで変換しないため、ここを root にすると
`node_modules` や `dist` が root 所有になるだけでなく、**依存の postinstall スクリプトが
ホストのソースツリー（`.git/hooks` を含む）に root 権限で書き込める**状態になる。詳細は Dockerfile の dev ステージのコメント。

ホストの `node_modules/` と `data/` は空のディレクトリに見えるが、これは正常。中身は Docker のボリューム側にあり、
ホスト側は volume を取り付けるためのマウント点でしかない（Docker が作るので root 所有だが、空なので普通に削除できる）。

## 開発（Docker 無し）

```sh
pnpm install
pnpm dev
```

`better-sqlite3` がネイティブビルドされるので C/C++ ツールチェーンが要る。

## 本番相当の 1 コンテナ実行

```sh
docker build --target prod -t monster-battle-app .
docker run -p 3000:3000 -v mba-data:/app/data monster-battle-app
```

<http://localhost:3000> でプレイヤー向け SPA、<http://localhost:3000/admin> で管理画面。API と両方の SPA を Hono が 1 プロセス・1 ポートで配信する。

- **開発用のコンテナが動いていると、ポート 3000 がぶつかる。** 先に `docker compose stop` するか、
  `-p 3300:3000` のように公開するポートを変える（その場合は <http://localhost:3300>）
- データは名前付きボリューム `mba-data` に入る。開発用の DB（`sqlite-data`）とは別物で、最初は空から始まる
- 使う人は、名前を選ぶだけ。パスワードは無い。同じネットワークの人は、だれでも、だれにでもなれる。家の中だけで動かす
  （[docs/04](docs/04-api-design.md) §だれが使うか）
- Ctrl+C でも `docker stop` でもすぐに止まる。プロセスが自分でシグナルを受けて、DB を閉じてから終了する

## データの控え

作った絵・面・作品は、SQLite のファイル 1 つ（コンテナの中の `/app/data/app.db`）に、全部入っている。
`docker compose down -v` と、ボリュームを消すコマンドで、全部無くなる。

書き込みは、まず隣のファイル（`app.db-wal`）に入る。動いている間に `app.db` だけを写すと、新しいものが抜ける。
SQLite に写させると、動かしたまま、抜けの無い 1 つのファイルになる。

開発用のコンテナ（`docker compose up` で動かしているもの）。

```sh
# 控えを取る。動かしたままでよい
docker compose exec dev rm -f /app/data/copy.db
docker compose exec dev node -e 'new (require("node:sqlite").DatabaseSync)("/app/data/app.db").exec("VACUUM INTO \u0027/app/data/copy.db\u0027")'
docker compose cp dev:/app/data/copy.db ~/mba-backup.db

# 戻す。いまのデータは、控えの中身に置きかわる
docker compose stop dev
docker compose run --rm -T dev sh -c 'rm -f /app/data/app.db-wal /app/data/app.db-shm && cat > /app/data/app.db' < ~/mba-backup.db
docker compose up -d dev
```

本番相当の 1 コンテナ。`<コンテナ>` は、`docker ps` に出る名前。

```sh
# 控えを取る。動かしたままでよい
docker exec <コンテナ> rm -f /app/data/copy.db
docker exec <コンテナ> node -e 'new (require("node:sqlite").DatabaseSync)("/app/data/app.db").exec("VACUUM INTO \u0027/app/data/copy.db\u0027")'
docker cp <コンテナ>:/app/data/copy.db ~/mba-backup.db

# 戻す。いまのデータは、控えの中身に置きかわる。コンテナを止めてから
docker run --rm -i -v mba-data:/app/data monster-battle-app sh -c 'rm -f /app/data/app.db-wal /app/data/app.db-shm && cat > /app/data/app.db' < ~/mba-backup.db
```

- `node:sqlite` が試験中だという警告が出る。控えは、取れている
- 控えには、使う人の名前と、作ったものが全部入っている。このリポジトリは公開なので、中には置かない
- `~/mba-backup.db` は、次に取ると上書きされる。残したいものは、名前を変えておく

## テストと CI

```sh
docker build --target check .                                             # 型・lint・整形・単体テスト
docker compose -f docker-compose.e2e.yml up --build --exit-code-from e2e  # 本番イメージを立てて、ブラウザで操作する
docker compose -f docker-compose.e2e.yml down                             # 後片付け
```

GitHub Actions が main への push と pull request のたびに走らせるのも、上の 2 つ。合否を決める手順は、ワークフローに無いので、
CI で落ちたものは同じコマンドで手元でも落ちる。画面のテストが残した写真と、落ちたときの画面は、アーティファクト
（`e2e-test-results`）に入る。

- どちらも開発用のコンテナを動かしたまま実行できる（ポートを公開せず、開発用の DB にも触れない）
- 画面のテストの相手は、開発サーバではなく**本番イメージのコンテナ**。開発サーバで通ることは、配るものが動くことを意味しないため
- 組み立て、テストを書くときの決まり、落ちたときの調べ方は [docs/06-testing.md](docs/06-testing.md)

## コマンド

| コマンド | 内容 |
|---|---|
| `pnpm dev` | Vite ×2（:5173 / :5174）と Hono（:3000）を同時起動 |
| `pnpm build` | 依存順に全パッケージ・全アプリをビルド |
| `pnpm test` | テストのあるパッケージで Vitest |
| `pnpm typecheck` / `pnpm lint` / `pnpm fmt` | ワークスペース全体 |
| `pnpm --filter @mba/db run db:generate --name <名前>` | `packages/db/src/schema.ts` を変えた後に SQL マイグレーションを生成。`--name` は必須（[docs/03](docs/03-data-model.md) §マイグレーション） |

## ドキュメント

実装より先にこちらを読む。

| ドキュメント | 内容 |
|---|---|
| [01-architecture.md](docs/01-architecture.md) | 全体構成・依存の向き・なぜ管理画面を別アプリにするか・画面の組み立て |
| [02-sprite-format.md](docs/02-sprite-format.md) | **スキンの形式。なぜ SVG ではなく数値なのか**・検証仕様・スキン規格 |
| [03-data-model.md](docs/03-data-model.md) | DB が持つもの／持たないもの。見た目は「合成のレシピ」 |
| [04-api-design.md](docs/04-api-design.md) | ゲーム API と管理 API の分離・認証と認可の置き場所・読む／決める／書くの 3 段・型だけのしるし |
| [05-roadmap.md](docs/05-roadmap.md) | 実装の順序 |
| [06-testing.md](docs/06-testing.md) | テストの 2 段・なぜ画面のテストの相手が本番イメージか・型のテスト・CI |

## 現在の状態

**ロードマップの Step 0〜14 を終えた。最初に計画した Step はここまで。** その先の Step 15（線で描いた絵が、動く）も、
3 本の串を通した。ペンの線で描いたスキンを保存して、着ると、マップで動く（1 歩で 1 歩ぶん歩き、
立っている間は息をする）。モンスターも線で描けて、種族に割り当てると、バトルで打ち、打たれる。
4 本めで、同じ部位にマス目のドットも打てるようにした。ドットで描いた部位も、同じ動きで動く。
動いているところを人の目で見ることと、ペンで描くことは、まだしていない
（docs/05 Step 15 の「やっていないこと」）。
Step 16（筆圧と、描きかけの保存）は、2 本の串を通した。ペンで引いた線が、押した強さの太さで保存されて、
輪郭で出る。ペンエディタの描きかけは、ブラウザが覚えていて、ページを開き直すと、続きから描ける。実機のペンでは、
作者が引いて、問題は無かった。数は取っていない。開き直すところを見たのは、CI のテストだけ（docs/05 Step 16）。
Step 17（横スクロールの 1 面）は、3 本の串を通した。「ステージ」を開くと、着ている見た目が、見本の面を走って、
跳ぶ（キーか、画面のボタン）。ほしを取り、てきを踏む。てきに当たるか、とげにふれるか、穴に落ちると、ハートが減り、
無くなると、やりなおし。旗に触れるとクリア。「ステージエディタ」では、ますを塗り、スタート・ゴール・てきを置いて、
その場でためせる。保存した面は、ステージの一覧から選んで遊べて、エディタで開き直せる。画面は、CI が残した写真で
見た。動いているところは、CI のテストのほかには、だれも見ていない（docs/05 Step 17）。
Step 18（会話）は、3 本の串を通した。見本の面にいる「ともだち」に話しかけると、ふきだしに、せりふが出て、
こたえを選べる。かぎをもらうと、ゴールの手前のとびらが開く。「ステージエディタ」では、ともだちと、とびらを置いて、
台本を書ける。話しかけられる距離や、字の大きさは、まだ、だれも遊んで決めていない（docs/05 Step 18）。
Step 19（作品）は、3 本の串を通した。「さくひん」で、描いた絵を、じぶん・てき・ともだちに配って、面を並べると、
最初の面から最後の面まで、続けて遊べる。描いた絵と作った面は、なおして保存すると、自分の作品の中でも替わる。
「つくったもの」で、要らないものを一覧からしまえて、戻せる。使う人は、名前を足して選ぶ。作品・面・絵に、作った人の
名前が付く。家族では、まだ使っていない（docs/05 Step 19）。
形式を決める前に試すための、使い捨てのページが `spikes/` に 2 つある。線の形式を測る
`step15-pen-rig.html` と、描いた絵で横スクロールの 1 面を遊ぶ `step17-jump-stage.html`
（ブラウザで直接開く。アプリの一部ではなく、検査の対象でもない）。各 Step で決めたこと・やらなかったことは
[docs/05-roadmap.md](docs/05-roadmap.md) にある。Step 12 までが機能で、Step 13 は機能を足さない組み替え
（コメントと注意深さで守っていた決まりを、型と構造で守る形に）。Step 14 は、きがえを絵から選べるようにして、
描いた形に似ている順に並べ替える（ブラウザの中だけで比べる。API は変えていない）。

プレイヤー側の縦の串が 6 本と、それらが読むマスターデータを書く管理画面があり、全体が 1 コンテナ・1 ポートでも動く。
その全部を、本番イメージを相手にした画面のテストが確かめている。

```
エディタ → POST /api/skins → SQLite → GET /api/skins/:id → <Sprite> で表示（開き直すときは /source）
ペンエディタ → 線を点の整数にする → 同じ POST /api/skins → <Sprite> が <path> を組む（きがえ・マップ・「描いて探す」にも出る）
ペンエディタでドットを打つ → マス目の列と行の整数にする → 同じ POST /api/skins → 保存のときに矩形へまとめる → <Sprite> が <rect> を組む
ペンエディタでペンを押す → 筆圧を点ごとの太さの整数にする → 同じ POST /api/skins → 保存のときに輪郭へ直す → <Sprite> が <path> 1 本で塗る
線のスキンで歩く → 1 歩の時刻から歩きの中の位置を導く → poseAt() が部位ごとの変換を出す → <Sprite> が <g> の transform に付ける
線のスキンで戦う → 最後のターンの出来事と、聞いた時刻から、誰が何をしているかを導く → 同じ poseAt()。相手は、絵の箱ごと裏返す
マップ画面 → step() で移動 → PUT /api/save（歩いて行ける位置だけ） → SQLite → GET /api/save → 同じ位置から再開
出口に乗る → その 1 歩の保存を待つ → POST /api/travel → 行き先はサーバが決める → 開いたときと同じ経路で読み直す
描いた絵と面を並べる → POST /api/works（id と名前だけ） → SQLite → 開くと、面と絵をまとめて読む → 最後の面まで、リクエスト無しで遊ぶ
絵か面をなおす → POST /api/{skins|stages}/:id/mends → 新しい行 → 自分の作品と見た目が、そちらを指す。前の行は、しまわれる
名前を選ぶ → PUT /api/me → Cookie → どのリクエストも、その人のものになる（パスワードは無い）
草むらで調べる → POST /api/battles → 技を選ぶ → POST /api/battles/:id/turn → 勝敗はサーバが決める
決着がついたターン → 同じトランザクションで経験値と減った HP を書く（負けたら全快して最初の場所へ） → GET /api/monsters
きがえ → PUT /api/appearance（スキンの id と色だけ） → SQLite → マップ画面がスキンを集めて 1 体に組む
きがえで形を描く → 一覧の絵の輪郭と比べる（sketch-svg-match。ブラウザの中だけ） → 絵が、似ている順に並ぶ
管理画面 → PUT /api/admin/species/:id・/api/admin/maps/:id → 次のバトル・次に開いたマップから反映
管理画面 → PUT /api/admin/<種類>/:id/retired → 行は消さない。一覧から外れ、参照していたセーブや見た目は取得層で既定へ
```

- `@mba/core` … 移動（`step()`・`canWalkTo()`）、バトル（`calcDamage()`・`playTurn()`）、成長（`levelOf()`・`grown()`・`settle()`）、
  マスターデータの規則（`checkSpecies()`・`checkMove()`・`checkMap()`）、
  横スクロールの面の物理（`stepStage()`。1/120 秒ぶん進めた次の世界を返す。時計も乱数も見ない。ほし・とげ・とびら・てき・ハートも、ここ）、
  会話を読む関数（`compileTalk()`・`startTalk()`・`nextTalk()`・`answerTalk()`）、
  作品の規則（`checkWork()`・`carriedFlags()`）
- `@mba/sprite` … `parseSkin()`（検証。ドットのスキンと、線のスキン）、`toRenderable()`（矩形結合。筆は輪郭へ）、`frameAt()`（その時刻のコマ）、
  `pathD()`（点の並びから `<path>` の `d` を書く、ただ 1 つの関数）、
  `brushOutline()`（太さの変わる線の、点と太さから、輪郭の点を出す）、
  `poseAt()`（リグの動きの中の位置から、部位ごとの変換を出す。時計は持たない）、`poseInAir()`（宙にいるときの姿勢）、
  `parseAppearance()`（見た目のレシピの検証）、`composeAppearance()`（レシピどおりに 1 体に組む）
- `@mba/sprite-react` … `<Sprite>`。プレイヤーの見た目もモンスターも、管理画面のプレビューも同じコンポーネントで描く。
  時間を渡すとコマが進み、色を渡すと CSS 変数で着せ替え、姿勢を渡すと線のスキンの部位が動く
- `@mba/db` … 15 テーブル。docs/03 にあるものは全部ある
- `@mba/api` … ゲーム API（スキン、マップ、セーブ、マップ間の移動、バトル、所持モンスター、見た目、面、作品、使う人）と管理 API（種族、技、マップと出口、retire）。インメモリの SQLite と決め打ちの乱数でテストしている。
  変更のあるリクエストは、どれも「読む → 決める → 書く」の 3 段。判断は書かずに変更の一覧を返し、書くのは `commit()` 1 箇所
- `@mba/web` … マップ画面（着ている見た目で歩く。出口に乗ると、つながった先のマップへ移る）、バトル画面（勝つと経験値が入り、減った HP は持ち越す。線のスキンは、打つ・打たれるを動きで見せる）、
  なかま（レベルと HP）、きがえ（スキン・パーツ・色を選ぶ。スキンは絵からも選べて、描いた形に似ている順に並べられる）、
  スキンエディタ（パーツごとに描く・色を足す／作り直す・コマと再生・着せ替えプレビュー）、
  ペンエディタ（ひとがたか、いきものを選んで、部位ごとに線で描く・塗る・ドットを打つ・消す・もどす。ペンは、押した強さで線が太くなる。
  完成図は、動かして見られる。描きかけは、ページを閉じても残る）、
  ステージ（着ている見た目で、横に長い面を走って跳ぶ。見本の面と、作った面を、一覧から選ぶ。キーでも、画面の
  ボタンでも。ほしを取り、てきを踏み、ハートが無くなると、やりなおし。見本の面では、ともだちと話して、かぎをもらうと、とびらが開く）、
  ステージエディタ（ますを塗り、スタート・ゴール・てき・ともだちを置いて、面を作る。ともだちの台本は、行を足して書く。
  その場でためせて、保存できる。自分の面は、開き直して、なおせる）、
  さくひん（作品を選んで、続けて遊ぶ。作るエディタもある）、つくったもの（自分の絵・面・作品。なおす・しまう・もどす）、
  つかう人（選ぶ・足す・名前を変える）
- `@mba/admin` … 種族・技の一覧とフォーム、マップの一覧とタイルを塗るエディタ（出口も置ける）、スキンの一覧。どれも retire できて、戻せる
- 両方の SPA … 画面の規則は純粋な関数（`model.ts`・`forms.ts`）に、応答を待つのは `<Loaded>` 1 つに
- `e2e/` … 画面のテスト 259 本。マップ、マップ間の移動、バトル、成長、きがえ、エディタ、ペンエディタ、ステージ、会話、とびら、ステージエディタ、台本、作品、なおすとしまう、使う人、管理画面、retire と、1 ポートでの配信
- この先 … 上から見たマップとバトルも、作品にする（docs/05 Step 20）。
  ロードマップに入れていないのは、本物の認証と、本番イメージの軽量化
