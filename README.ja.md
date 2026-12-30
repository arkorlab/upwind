<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-ja-dark.png">
  <img src=".github/assets/banner-ja-light.png" width="100%" alt="Upwind: オープンソースの Next.js アダプター。">
</picture>

# Upwind

**既存の Next.js アプリを、Cloudflare Workers や Node.js にデプロイできます。**

Next.js 公式の Adapter API で動き、`next build`、Cache Components、ストリーミングをそのまま使えます。

[![npm](https://img.shields.io/npm/v/upwind?style=flat-square&label=npm&color=0a0a0a)](https://www.npmjs.com/package/upwind)
[![Next.js](https://img.shields.io/npm/dependency-version/@stayingupwind/adapter/peer/next?style=flat-square&label=Next.js&color=0a0a0a)](#対応環境と機能)
[![Node.js](https://img.shields.io/node/v/upwind?style=flat-square&label=Node.js&color=0a0a0a)](#対応環境と機能)
[![ライセンス: MIT OR Apache-2.0](https://img.shields.io/badge/license-MIT_OR_Apache--2.0-0a0a0a?style=flat-square)](#ライセンス)

[ドキュメント](https://upwind.surf/ja/docs) · [今のアプリで試す](#今のアプリで試す) · [コーディングエージェント向け](#コーディングエージェント向け) · [対応環境と機能](#対応環境と機能) · [デプロイする](#デプロイする) · [English](README.md)

## Upwind を選ぶ理由

**Next.js のデプロイテストで動作を確認しました。** Node.js 24 と workerd でローカル実行した 4,905 件のうち、Upwind は 4,786 件に合格し、失敗は 0 件でした。[残りの 119 件](tools/deploy-tests/REVIEWED.md)は合否の集計から除いています。

<a href="https://upwind.surf/ja/docs/resources/comparison#nextjss-own-tests"><img src=".github/assets/tests-ja.png" width="100%" alt="Next.js 公式のデプロイテストの失敗数: Upwind 0 件、OpenNext 1,109 件、vinext 1,147 件"></a>

砂の 1 粒が、失敗したテスト 1 件を表しています。実行結果はすべて公開しています: [Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983)、[OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043)、[vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096)

<sub>Next.js 16.5.3、Upwind 0.9.0、@opennextjs/cloudflare 1.21.2、vinext 1.4.9（2026-12-25、2026-12-26）。[測り方](https://upwind.surf/ja/docs/resources/comparison#nextjss-own-tests) · [自分で実行する](tools/deploy-tests/README.md#to-compare-with)（英語）</sub>

- **いつもの `next build` でそのまま動きます。** Next.js 公式の Adapter API で、ビルドの出力を受け取ります。フォークや再実装ではないので、アプリを書き換えずに済みます。
- **Cache Components と PPR が Workers で動きます。** プリレンダリング済みのシェルをストレージからすぐに送り、残りをストリーミングします。[4 つの確認すべて](https://upwind.surf/ja/docs/resources/comparison#cache-components)に合格したのは、3 つのうち Upwind だけです。
- **Worker のサイズ上限は Upwind が引き受けます。** 0.11.0 から、1 つの Cloudflare Worker に収まらないアプリは、デプロイ時に自動で複数の Worker に分割します。設定もコードの変更も要りません。[大規模アプリケーション](https://upwind.surf/ja/docs/develop/large-apps)
- **小規模なアプリのクリーンビルドは 3 つの中で最短でした。** 5 回の中央値は Upwind が 2.9 秒、vinext が 4.4 秒、OpenNext が 9.0 秒でした。[測定の報告](benchmarks/build-comparison/REPORT.md)（英語）
- **Vercel Pro より安く始められます。** Upwind は無料です。Cloudflare の [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) は月 5 ドルから、[Vercel Pro](https://vercel.com/docs/plans/pro-plan) は月 20 ドルからです。Cloudflare はデータ転送に課金せず、[ネットワーク](https://www.cloudflare.com/network/)は 330 を超える都市にあります。
- **ベンダーロックインはありません。** Upwind を削除するときの差分はわずかです。同じアプリを Node.js サーバー向けにもビルドでき、Vercel へのデプロイも続けられます。

## 今のアプリで試す

アプリのディレクトリで、Node.js 24.10 以降を使って実行します。

```bash
npx upwind@latest try
```

一時コピーでインストール、ビルド、動作確認を行います。アプリのコードも実行します。現在のコミットからコピーするので、試したい変更は先にコミットしてください。まだコミットのないアプリでは、[手元のファイルをコピーします](https://upwind.surf/ja/docs/reference/cli#upwind-try)。元のプロジェクトは変わりません。デプロイはせず、Cloudflare アカウントも要りません。

新しい Next.js アプリでは、次のように報告します（一部）。

```text
run in the copy
  ✓ npm install (12 s)
  ✓ npx upwind build (4 s)
  ✓ npx upwind preview --check (2 s)
verified
  `npm install` ends well
  `npx upwind build` ends well
  56 of 56 requests for the build's routes, files and Functions are answered as deployed
  / is answered 200, whole
```

動的なページも、`--path /blog/hello` のように加えれば一緒に確かめます。

**Claude Code や Cursor などのエージェントに任せるなら、** アプリを開いて次の 1 行を貼り付けてください。

```text
https://upwind.surf/SKILL.md をセットアップして、このプロジェクトで Upwind を試して
```

## コーディングエージェント向け

最初のコマンドの前に、[SKILL.md](https://upwind.surf/SKILL.md)（英語）を読んでください。必要なことはすべてそこにあります。作業するのは、このリポジトリではなく、ユーザーの Next.js アプリです。

次のうち、ユーザーが頼んだものだけを、空のディレクトリで実行してください。`<app>` にはアプリの絶対パスを入れます。

```bash
# アプリに合うかを確かめる。アプリを読むだけで、コードは実行せず、何も書き込まない
npx --yes upwind@latest migrate <app> --dry-run --json

# 試す。一時的なコピーで、アプリのコードを動かしてインストール、ビルド、動作確認を行う
npx --yes upwind@latest try <app> --json

# アプリに追加する。続けて、出力の next にあるコマンドを実行する
npx --yes upwind@latest migrate <app> --apply --json

# 新しいアプリを作る
npm create upwind@latest <name>
```

- **迷ったら、最初のコマンドだけを実行してください。** アプリが複数あれば、どれかを尋ねてください。
- **JSON の結果をもとに報告してください。** `try` の `verdict` は `works`、`fails`、`stopped` のどれかで、確かめたことは `verified`、確かめていないことは `notVerified` にあります。`migrate` では、進められない理由が `blockers`、変更が `changes`、手作業で残ることが `manual`、次に実行するコマンドが `next` にあります。
- **次のことはユーザーに任せてください。** Next.js の更新、サインイン、`deploy` を含むコマンドです。`deploy` は、`--dry-run` を付けたものも含みます。
- **ドキュメントは Markdown で読めます。** たとえば Vercel のページは `https://upwind.surf/docs/deploy/vercel.ja.md` にあり、英語版は `vercel.md` です。目次は [llms.ja.txt](https://upwind.surf/llms.ja.txt) にあります。
- **Upwind 自体を変更するときは、** [AGENTS.md](AGENTS.md)（英語）を読んでください。

## 対応環境と機能

|                            | Upwind が対応しているもの                                                                                                                                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Next.js**                | 16.2 以降の 16 系                                                                                                                                                                                                      |
| **デプロイ先**             | Cloudflare Workers、Node.js、[バンドルに対応したホスト](https://upwind.surf/ja/docs/deploy/hosting-providers)                                                                                                          |
| **ビルド環境**             | Node.js 24.10 以降（Linux、macOS、Windows）                                                                                                                                                                            |
| **パッケージマネージャー** | npm、pnpm、Yarn、Bun                                                                                                                                                                                                   |
| **バンドラー**             | Turbopack。[webpack](https://upwind.surf/ja/docs/get-started/existing-app#webpack) は実験的に対応                                                                                                                      |
| **レンダリング**           | App Router、Pages Router、Server Components、Server Actions、ストリーミング、Partial Prerendering、Cache Components、静的エクスポート                                                                                  |
| **キャッシュ**             | `"use cache"`、ISR、`revalidateTag`、`updateTag`、`fetch` のキャッシュ                                                                                                                                                 |
| **リクエスト**             | `proxy.ts`、`middleware.ts`、Edge ランタイム、i18n、Draft Mode、WebSocket                                                                                                                                              |
| **画像**                   | `next/image`、`next/og`。`deploy.images: true` で Cloudflare が画像を変換します                                                                                                                                        |
| **ストレージ**             | D1、KV、R2。[今あるデータ](https://upwind.surf/ja/docs/deploy/cloudflare#stores-you-already-have)もそのまま使えます。手元では[設定が要りません](https://upwind.surf/ja/docs/storage/overview)                          |
| **データベース**           | PostgreSQL（`pg`、`postgres`、Drizzle、Prisma）、MySQL（`mysql2`、Drizzle）、MongoDB（`mongodb`、Mongoose）、Redis（`redis`、`ioredis`）。[それぞれの接続方法](https://upwind.surf/ja/docs/storage/external-databases) |
| **サービス**               | cron ジョブ、Better Auth でのサインイン                                                                                                                                                                                |
| **ほかの言語**             | [Rust](https://upwind.surf/ja/docs/develop/rust) の Route Handler、WebAssembly。[Go](https://upwind.surf/ja/docs/develop/go) の Route Handler は実験的に対応                                                           |

詳しくは[対応していることのすべて](https://upwind.surf/ja/docs/concepts/nextjs-support)をご覧ください。[未対応の機能](https://upwind.surf/ja/docs/concepts/nextjs-support#what-it-does-not-serve)は、Edge ランタイムのルートの再検証、`experimental.optimizeCss`、`experimental.runtimeServerDeploymentId`、実行時にファイルを読むか、トップレベル `await` を使う独自のキャッシュハンドラーです。

## 今のアプリに追加する

```bash
npx upwind@latest migrate
```

各ファイルの変更を表示し、確認してから書き込みます。続けて、次に実行するコマンドを示します。インストール、ビルド、`upwind preview --check` の 3 つです。`upwind preview --check` は、ビルドを手元で配信し、1 つでも失敗があれば終了コード 1 で終わります。[詳しい手順](https://upwind.surf/ja/docs/get-started/existing-app) · [OpenNext から移行する](https://upwind.surf/ja/docs/get-started/from-opennext) · [vinext から移行する](https://upwind.surf/ja/docs/get-started/from-vinext)

追加したあとは、次のコマンドを使います。

| コマンド          | すること                                                                 |
| ----------------- | ------------------------------------------------------------------------ |
| `upwind dev`      | いつもの `next dev` です。手元で D1、KV、R2 も使えます                   |
| `upwind build`    | いつもの `next build` です。`.arkor/` も書き出し、アカウントは要りません |
| `upwind preview`  | できたビルドを、デプロイと同じ形で手元で配信します                       |
| `upwind deploy`   | 自分の Cloudflare アカウントにデプロイします                             |
| `upwind rollback` | 前のデプロイに戻します                                                   |

## 新しいアプリを作る

```bash
npm create upwind@latest my-app    # または pnpm create upwind、yarn create upwind、bun create upwind
cd my-app
npm run dev
```

TypeScript と Tailwind CSS を使う Next.js 16 のアプリができます。ページを描画するのはいつもの Next.js です。`npm run dev` が表示する `/__upwind` の URL で Upwind の起動状況を確認できます。手元の Workers で試すには、開発サーバーを停止し、`npm run build`、`npm run preview` の順に実行します。[クイックスタート](https://upwind.surf/ja/docs/get-started/quick-start)

## デプロイする

**Cloudflare Workers へ。** Workers Paid を契約した自分のアカウントにデプロイします。

```bash
npx wrangler login             # または CLOUDFLARE_API_TOKEN に API トークンを設定
npx upwind deploy --dry-run    # デプロイで作るものを表示する
npx upwind deploy
```

公開中のバージョンの隣に新しいバージョンを置き、指定したページが応答することを確かめてから、トラフィックを切り替えます。今ある D1、KV、R2 をつなぎ、設定に書いた新しいストアを作り、cron ジョブも登録します。[Cloudflare にデプロイする](https://upwind.surf/ja/docs/deploy/cloudflare)

**次回リリース予定** — `upwind deploy` に `--static-assets` オプションが加わり、すべてのページをプリレンダリングしたサイトを、KV や R2 を使わずに 1 つの Worker で配信できるようになります。

**Node.js サーバーへ。** Cloudflare アカウントは要りません。

```bash
npx upwind build --target=node
npx upwind start --port 3000
```

`.arkor/node/` に、サーバーのコード、アプリ、必要な依存関係がそろいます。ディレクトリごと運用先にコピーし、`node server.mjs` で起動してください。[Node.js にデプロイする](https://upwind.surf/ja/docs/deploy/node)

**Vercel へ。** 同じコミットからデプロイできます。Vercel では、`upwind build` が通常の `next build` を実行します。[Vercel にデプロイする](https://upwind.surf/ja/docs/deploy/vercel)

**ホスティングサービスへ。** `.arkor/` は、文書化されたバージョン付きの形式で、どのプラットフォームでも配信できます。[Arkor](https://www.arkor.dev/ja/hosting) に任せることもできます。プラットフォームを開発している方は、[ホスティング事業者の方へ](https://upwind.surf/ja/docs/deploy/hosting-providers)をご覧ください。

## 仕組み

Vercel は、`next build` の出力を動くサイトに変えます。どのページがただのファイルで、どのページにサーバーが必要か、キャッシュをどこに置き、`proxy.ts` をどう動かすかを知っているからです。Upwind は、Next.js がそのために用意した [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) を使い、Cloudflare Workers と Node.js で同じ役割を担います。

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#ffffff", "primaryTextColor": "#0a0a0a", "primaryBorderColor": "#0a0a0a", "lineColor": "#7a7a7a", "edgeLabelBackground": "#ffffff"}}}%%
flowchart LR
  app["アプリ"] --> build["next build"]
  build -- "Adapter API" --> upwind["Upwind"]
  upwind --> bundle[".arkor/"]
  bundle --> workers["Cloudflare Workers"]
  bundle --> node["Node.js"]
  bundle --> host["ホスト"]
```

- **ページはエッジから届き始めます。** 静的ファイルとプリレンダリング済みのシェルはストレージから送り、残りを Function がレンダリングします。
- **動かないビルドは、理由を示して失敗します。** Function ごとに、サイズ、ランタイムにないモジュールの import、実行できないコードを調べます。

ビルドとリクエストの流れは、[仕組み](https://upwind.surf/ja/docs/concepts/how-it-works)で順を追って説明しています。

## どうテストしているか

- **毎晩、** Next.js 公式のデプロイテストを、Cloudflare のランタイムと Node.js の両方で実行しています。[実行結果](https://github.com/arkorlab/upwind/actions/workflows/deploy-tests.yaml)
- **毎日、** 対応範囲の Next.js のすべてのリリースと、最新の canary を確認しています。[Next.js の変更に追従する仕組み](https://upwind.surf/ja/docs/concepts/nextjs-support#how-upwind-keeps-up-with-nextjs)
- **リリースのたびに、** 署名付きのタグから CI が公開し、[npm の provenance](https://www.npmjs.com/package/upwind#provenance) を付けています。[リリースごとの変更点](https://upwind.surf/ja/docs/resources/release-status)
- **[upwind.surf](https://upwind.surf/ja) も Next.js アプリです。** npm で公開している `upwind` でビルドしています。

## パッケージ

アプリには上の 2 つを入れます。次の 2 つは、使うときに加えてください。どれも同じバージョンなので、まとめて更新してください。

| パッケージ                                   | 説明                                                                             |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| [`upwind`](packages/upwind)                  | コマンドライン                                                                   |
| [`@stayingupwind/adapter`](packages/adapter) | `next build` が呼び出し、デプロイを書き出します                                  |
| [`@stayingupwind/sdk`](packages/sdk)         | コードから D1、KV、R2 を使えます                                                 |
| [`@stayingupwind/auth`](packages/auth)       | Better Auth を設定なしで使えます                                                 |
| [`create-upwind`](packages/create-upwind)    | 新しいアプリを作ります                                                           |
| [`@stayingupwind/runtime`](packages/runtime) | デプロイの Function で動きます。アダプターが組み込みます                         |
| [`@stayingupwind/core`](packages/core)       | ホストが実装する仕様です。バンドルのスキーマと、リクエストのプロトコルを定めます |

## コントリビュート

いちばん助かるのは、私たちがまだ見たことのないアプリの話です。Upwind がまだ対応していないことがあれば、[ぜひ教えてください](https://github.com/arkorlab/upwind/issues/new)。質問や書きかけのプルリクエストも、ここでも [Discord](https://discord.gg/CvcmbJRmD7) でも歓迎します。環境の準備とすべてのチェックは [CONTRIBUTING.md](CONTRIBUTING.md)（英語）に、これまでに Upwind を良くしてくれた方々は[コミュニティのページ](https://upwind.surf/ja/community)にあります。

セキュリティの問題を見つけたときの連絡先は、[SECURITY.md](SECURITY.md)（英語）にあります。

ほかの開発者が Upwind を見つけやすくなるように、気に入ったらぜひスターで応援してください。

## テレメトリ

`upwind` と `create-upwind` は、匿名の利用データを送信します。どのコマンドを実行したか、かかった時間、成功したかどうか、マシンとプロジェクトの種類です。コードや、利用者やプロジェクトを特定できる情報は送りません。`upwind telemetry disable` か `DO_NOT_TRACK=1` で無効にできます。[送信する項目の一覧](docs/telemetry.md)（英語）

## ライセンス

[MIT ライセンス](LICENSE-MIT)と [Apache License 2.0](LICENSE-APACHE) のどちらかを選んで利用できます。Next.js から取り込んでいるものと、その条件は [NOTICE](NOTICE) にあります。

<a href="https://www.producthunt.com/products/upwind?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-upwind"><picture><source media="(prefers-color-scheme: dark)" srcset="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=dark&amp;t=1797762491661"><img alt="Upwind - Open-source Next.js runtime for Cloudflare Workers | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=light&amp;t=1797762491661"></picture></a>

<a href="https://www.arkor.dev/ja"><img src=".github/assets/oddphin.png" width="38" height="38" alt="Arkor"></a>

<sub><a href="https://www.arkor.dev/ja">Arkor</a> とコントリビューターが作っています</sub>
