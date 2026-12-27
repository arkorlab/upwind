<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-ja-dark.png">
  <img src=".github/assets/banner-ja-light.png" width="100%" alt="Upwind: The open-source Next.js adapter. 黒い面が砂になり、風紋へ消えていく絵">
</picture>

# Upwind

**Next.js アプリを、自分の Cloudflare アカウントや、ふつうの Node.js サーバーで動かす。**

いつもの `next build` の出力を、Next.js 公式の Adapter API から受け取って配信します。Next.js のフォークも、アプリの書き換えもいりません。

**[ドキュメント](https://upwind.surf/ja/docs)** · [Upwind を選ぶ理由](#upwind-を選ぶ理由) · [今のアプリで試す](#今のアプリで試す) · [デプロイ](#デプロイ) · [対応する機能](#対応する機能) · [よくある質問](https://upwind.surf/ja/docs/resources/faq)

[![npm](https://img.shields.io/npm/v/upwind?logo=npm&logoColor=white&label=npm&color=0a0a0a)](https://www.npmjs.com/package/upwind)
[![Next.js](https://img.shields.io/npm/dependency-version/@stayingupwind/adapter/peer/next?logo=nextdotjs&logoColor=white&label=Next.js&color=0a0a0a)](#対応する-nextjs)
[![Node.js](https://img.shields.io/node/v/upwind?logo=nodedotjs&logoColor=white&label=Node.js&color=0a0a0a)](https://nodejs.org/ja)
[![ライセンス: MIT OR Apache-2.0](https://img.shields.io/badge/%E3%83%A9%E3%82%A4%E3%82%BB%E3%83%B3%E3%82%B9-MIT_OR_Apache--2.0-0a0a0a)](#ライセンス)
[![CI](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/ci.yaml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/ci.yaml)
[![Next.js マトリクス](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/next-matrix.yaml?branch=main&label=Next.js%20matrix&logo=nextdotjs&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/next-matrix.yaml)

<a href="https://www.producthunt.com/products/upwind?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-upwind" target="_blank" rel="noopener noreferrer"><img alt="Upwind - Open-source Next.js runtime for Cloudflare Workers | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=light&amp;t=1797762491661"></a>

[English](README.md) · **日本語**

</div>

## Upwind を選ぶ理由

**Next.js のとおりに動きます。** Next.js には、デプロイ先での動作を確かめる自身のテストがあります。Upwind は 1 件も失敗しません。3 つのツールを、同じテストと同じアプリで比べました。

|                                    | Upwind          | OpenNext    | vinext      |
| ---------------------------------- | --------------- | ----------- | ----------- |
| Next.js 自身のデプロイテストの失敗 | **0 件**        | 1,109 件    | 1,147 件    |
| Cache Components の確認に合格      | **4 つ中 4 つ** | 4 つ中 3 つ | 4 つ中 3 つ |
| 同じ小さなアプリのクリーンビルド   | **2.9 秒**      | 9.1 秒      | 4.4 秒      |

<sub>Next.js 16.5.3、Upwind 0.9.0、@opennextjs/cloudflare 1.21.2、vinext 1.4.9（2026-12-25、2026-12-26）。[測り方と結果](https://upwind.surf/ja/docs/resources/comparison)</sub>

- **ビルドするのは、いつもの `next build` です。** Next.js が、そのために用意したインターフェースを通じて、ビルド結果をアダプターに渡します。`upwind dev` で動くのも、プロジェクトの Next.js の開発サーバーです。ページのコードは Upwind を読み込みません。
- **Cache Components と Partial Prerendering が Workers で動きます。** エッジがプリレンダリング済みのシェルをストレージからすぐに送り、残りを Function がストリーミングします。`"use cache"` の内容は保持され、`revalidateTag` で新しくなります。[サンプルを試す](https://upwind.surf/ja/docs/deploy/cache-components)
- **Worker のサイズ上限は Upwind が引き受けます。** 1 つの Cloudflare Worker に収まらないアプリは、デプロイ時に自動で複数の Worker に分割します。設定もコードの変更も要りません。各リクエストは、担当のルートを持つ Worker に届きます。（次のリリースから。0.9.0 では、そのようなアプリのビルドは失敗します。）[大規模アプリケーション](https://upwind.surf/ja/docs/develop/large-apps)
- **Vercel Pro より安く始められ、ネットワークも大きくなります。** Cloudflare の Workers Paid はアカウント全体で月 5 ドルから使え、データ転送に料金がかかりません。Vercel Pro は月 20 ドルからです。Cloudflare のネットワークは 330 を超える都市に、Vercel の CDN は 94 の都市にあります。[Vercel から Cloudflare へ](https://upwind.surf/ja/docs/resources/comparison#from-vercel-to-cloudflare)
- **公開する前に、ビルドが動くと確かめられます。** `upwind preview --check` は、デプロイ先と同じ形でビルドを手元で配信し、ルート、ファイル、Function にリクエストを送ります。`upwind deploy` は新しいバージョンが応答してから切り替え、`upwind rollback` で前に戻せます。
- **ストレージに設定は要りません。** D1 データベース、KV 名前空間、R2 バケットが、デプロイ先と同じランタイムで手元でも動きます。コードからは `import db from '@stayingupwind/sdk/db'` で使えます。[ストレージ](https://upwind.surf/ja/docs/storage/overview)
- **コーディングエージェントに任せられます。** [Agent Skill](skills/upwind/SKILL.md) を渡せば、エージェントがアプリのコピーで Upwind を試し、結果を報告します。ドキュメントの全ページに Markdown 版があります。
- **インストールするものを確かめられます。** すべてのリリースを、`main` の署名付きタグから CI が公開し、[npm の provenance](https://www.npmjs.com/package/upwind#provenance) を付けています。
- **やめるときの変更もわずかです。** 開発依存関係 2 つ、スクリプト 2 つ、`next.config` の 1 行を元に戻します。

## 今のアプリで試す

アプリのディレクトリーで、Node.js 24.10 以降を使って実行します。

```bash
npx upwind@latest try
```

現在のコミットを一時ディレクトリーにコピーし、そこで Upwind の設定、インストール、ビルドを行い、ビルドしたルートとファイルにリクエストを送ります。最後に、動いたものを報告してコピーを削除します。確かめたい動的なページは `--path /blog/hello` のように加えてください。アプリは変更せず、Cloudflare アカウントも要りません。[Next.js 16.2 以降の 16 系](#対応する-nextjs)に対応しています。

**コーディングエージェントを使うなら**、「`https://upwind.surf/SKILL.md` をセットアップして、このプロジェクトで Upwind を試して」と頼んでください。エージェントは、最初のコマンドの前に [SKILL.md](skills/upwind/SKILL.md) を読み、このリポジトリーではなくユーザーのアプリを対象に作業してください。ユーザーの同意を得るまでは、`upwind try` を使ってコピーで試し、アプリが複数あればどれかを尋ね、Next.js は更新せず、`deploy` を含むコマンドは `--dry-run` 付きでも実行しないでください。

### 既存のアプリに Upwind を入れる

```bash
npx upwind@latest migrate      # 各ファイルの変更を表示し、確認してから書き込む
pnpm install
pnpm build                     # upwind build: いつもの next build。.arkor/ も書き出す
pnpm upwind preview --check    # デプロイ先と同じ形で配信し、1 つでも失敗すれば終了コード 1
```

同じコミットから、これまでどおり Vercel にもデプロイできます。Vercel では `upwind build` が通常の `next build` を実行します。手作業での設定、モノレポ、webpack、ビルドに失敗したときの対処は[既存のアプリに Upwind を追加する](https://upwind.surf/ja/docs/get-started/existing-app)にあります。OpenNext をお使いなら [OpenNext から移行する](https://upwind.surf/ja/docs/get-started/from-opennext)をご覧ください。

## クイックスタート

新しいアプリは `create-upwind` で作ります。Tailwind CSS 4 入りの Next.js 16 アプリに Upwind を設定し、インストールとコミットまで済ませます。

```bash
pnpm create upwind my-app      # または npm create upwind@latest、yarn create upwind、bun create upwind
cd my-app
pnpm dev                       # http://localhost:3000。いつもの next dev
pnpm build
pnpm preview                   # ビルドを、デプロイ先と同じ形で手元で配信する
```

ふだんの作業はほとんど変わりません。

| 実行するコマンド | 置き換えるもの  | 得られるもの                                                                                                             |
| ---------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `upwind dev`     | `next dev`      | **プロジェクトの `next dev`**。Turbopack も Fast Refresh も同じで、ローカルストレージと `/__upwind` のページが加わります |
| `upwind build`   | `next build`    | **プロジェクトの `next build`** と、デプロイ全体を 1 つのディレクトリーにまとめた `.arkor/`                              |
| `upwind preview` | `next start`    | Workers のランタイムで動くビルド。手前にエッジ、奥にキャッシュが付きます                                                 |
| `upwind deploy`  | `vercel deploy` | 自分の Cloudflare アカウントで動くアプリ                                                                                 |

## デプロイ

### Cloudflare

```bash
npx wrangler login             # または `cf auth login`、または CLOUDFLARE_API_TOKEN に API トークンを設定
npx upwind deploy --dry-run    # アプリをビルドし、デプロイで作るものを表示する
npx upwind deploy
```

公開中のバージョンの隣に新しいバージョンを置き、指定したページが応答することを確かめてからトラフィックを切り替えます。設定に書いた D1、KV、R2 の作成と cron ジョブの登録も行い、Hyperdrive や別の Worker など、[アカウントにすでにあるリソース](https://upwind.surf/ja/docs/deploy/cloudflare#resources-already-on-your-account)もバインドできます。`upwind deployments` はデプロイを一覧表示し、`upwind rollback` は前のデプロイに戻し、`upwind destroy` はすべて削除します。Workers Paid プランの Cloudflare アカウントが必要です。[Cloudflare にデプロイする](https://upwind.surf/ja/docs/deploy/cloudflare)

### Node.js

```bash
npx upwind build --target=node
npx upwind start --port 3000
```

`.arkor/node/` に、アプリ、必要な依存関係、共通のルーティングとキャッシュを備えたサーバーを書き出します。ディレクトリーを好きな場所にコピーし、`node server.mjs` で起動できます。Cloudflare アカウントは要りません。[Node.js にデプロイする](https://upwind.surf/ja/docs/deploy/node)

### ホスト

`.arkor/` は、文書化されたバージョン付きの形式です。プラットフォームは、`.next/` の中身を解析しなくても配信できます。[Arkor](https://www.arkor.dev/ja/hosting) は、専用のパッケージも設定ファイルも使わずにアプリをホストします。プラットフォームを開発している方は[ホスティング事業者の方へ](https://upwind.surf/ja/docs/deploy/hosting-providers)からどうぞ。

## 対応する機能

| 機能                                                                                                              | 補足                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App Router: Server Components、ストリーミング、Server Actions                                                     |                                                                                                                                                                                                            |
| Partial Prerendering、Cache Components                                                                            | シェルはストレージから、残りは Function から送ります                                                                                                                                                       |
| `"use cache"`、ISR、`revalidateTag`、`updateTag`、`fetch` のキャッシュ                                            | デプロイ全体で 1 つの[ランタイムキャッシュ](https://upwind.surf/ja/docs/concepts/caching)を使います                                                                                                        |
| Pages Router: `getStaticProps`、`getServerSideProps`、API ルート                                                  | クライアント側ルーターが要求する `_next/data` の出力も含みます                                                                                                                                             |
| `proxy.ts` と `middleware.ts`                                                                                     | 独立した小さな Function にもなり、そこで応答が決まればアプリは起動しません                                                                                                                                 |
| `next/image`、`next/og`                                                                                           | 画像の変換は `deploy.images: true` で有効になります                                                                                                                                                        |
| Edge ランタイムのルート、`instrumentation.ts`、Draft Mode、i18n                                                   |                                                                                                                                                                                                            |
| 静的エクスポート（`output: 'export'`）                                                                            |                                                                                                                                                                                                            |
| WebAssembly、WebSocket                                                                                            | Route Handler で [WebSocket](https://upwind.surf/ja/docs/develop/websockets) を扱えます                                                                                                                    |
| [Rust](https://upwind.surf/ja/docs/develop/rust) と [Go](https://upwind.surf/ja/docs/develop/go) の Route Handler | JavaScript のルートと並べて `app/**/route.rs`、`app/**/route.go` を置けます。Go は実験的機能です                                                                                                           |
| D1、KV、R2、cron ジョブ、Better Auth でのサインイン                                                               | [ストレージとサービス](https://upwind.surf/ja/docs/storage/overview)                                                                                                                                       |
| PostgreSQL（`pg`、`postgres`、Drizzle、Prisma）                                                                   | [モジュールスコープのクライアント](https://upwind.surf/ja/docs/storage/database#postgresql)がそのまま動きます。Prisma 7 では[スキーマに 1 行](https://upwind.surf/ja/docs/storage/database#prisma)加えます |

すべての機能と、対応していない一部の機能は [Next.js の対応状況](https://upwind.surf/ja/docs/concepts/nextjs-support)にあります。必要な機能がなければ、[Issue でお知らせください](https://github.com/arkorlab/upwind/issues/new)。

## 仕組み

Vercel は、どのページがただのファイルで、どのページにサーバーが必要か、キャッシュをどこに置き、ミドルウェアをどう動かすかを判断し、`next build` の出力を動くサイトに変えます。ほかの環境では、何かがその役割を引き受ける必要があります。Upwind は、Next.js がそのために用意した [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) を使って、この役割を担います。

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#ffffff", "primaryTextColor": "#0a0a0a", "primaryBorderColor": "#c4c4c4", "lineColor": "#7a7a7a", "secondaryColor": "#f6f6f6", "tertiaryColor": "#f6f6f6", "clusterBkg": "#f6f6f6", "clusterBorder": "#e1e1e1", "titleColor": "#0a0a0a", "edgeLabelBackground": "#ffffff"}}}%%
flowchart TB
  subgraph build ["upwind build · 手元や CI で"]
    direction LR
    app["Next.js アプリ"] --> nb["next build"]
    nb -- "Adapter API" --> ad["@stayingupwind/adapter"]
  end

  subgraph bundle [".arkor/ · 1 ディレクトリー"]
    direction LR
    bj["bundle.json"] ~~~ bl["内容のハッシュで<br/>識別する blob"] ~~~ fa["app Function"] ~~~ fm["middleware Function<br/>（proxy があるとき）"]
  end

  subgraph serve ["デプロイ先（リクエスト時）"]
    direction LR
    edge{{"エッジ"}} -- "静的ファイル ·<br/>プリレンダー済みのシェル" --> st[("ストレージ")]
    edge -- "proxy.ts" --> mw["middleware Function"]
    edge -- "レンダリング · PPR の再開" --> fn["app Function"]
  end

  build --> bundle
  bundle -- "upwind deploy または<br/>ホストがアップロード" --> serve
```

- **ファイルには、内容から名前を付けます。** 変わらなかったファイルは次のビルドでも同じ名前なので、デプロイで送り直す必要がありません。
- **動かないビルドは、理由を示して失敗します。** Function ごとに、サイズ、ランタイムにないモジュールの import、実行できないコードを調べます。
- **ビルドにアカウントも認証情報も要りません。** アダプターは、バンドルを書き出すときに外部のサービスを呼び出しません。

ビルドとリクエストの流れは[仕組み](https://upwind.surf/ja/docs/concepts/how-it-works)で順を追って説明しています。

## 対応する Next.js

**Next.js 16.2 以降の 16 系に対応しています。** Adapter API は 16.2 で安定版になりました。この API で足りない部分では、アダプターが Next.js の出力にパッチを当てます。パッチが正しく働くことは、Next.js そのものを使って確かめています。

- **毎晩**、Next.js 自身のデプロイテストを、Workers のランタイムと Node.js の両方で実行します。[実行結果](https://github.com/arkorlab/upwind/actions/workflows/deploy-tests.yaml)
- **毎日**、対応範囲のすべてのリリースでパッチを確かめ、最も古いリリース、最新のリリース、canary で[フィクスチャー](fixtures)をビルドします。
- **プルリクエストごとに**、このリポジトリーが使う Next.js でパッチを確かめます。

## パッケージ

アプリが依存するのは `upwind` と `@stayingupwind/adapter` の 2 つです。ストレージを読むなら SDK、サインインを使うなら認証パッケージも加えます。すべて同じバージョンなので、まとめて更新してください。1.0 までは、マイナーリリースでバンドルの形式が変わることがあります。各リリースの変更点は[リリース状況](https://upwind.surf/ja/docs/resources/release-status)にあります。

| パッケージ                                   | バージョン                                                                                                                                                 | 説明                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [`upwind`](packages/upwind)                  | [![upwind](https://img.shields.io/npm/v/upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/upwind)                                                 | 開発、ビルド、プレビュー、デプロイを行う CLI                                         |
| [`create-upwind`](packages/create-upwind)    | [![create-upwind](https://img.shields.io/npm/v/create-upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/create-upwind)                            | `pnpm create upwind` と、それが作るアプリ                                            |
| [`@stayingupwind/adapter`](packages/adapter) | [![@stayingupwind/adapter](https://img.shields.io/npm/v/@stayingupwind/adapter?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/adapter) | `next build` の中で動き、バンドルと、それを配信する Function を作ります              |
| [`@stayingupwind/sdk`](packages/sdk)         | [![@stayingupwind/sdk](https://img.shields.io/npm/v/@stayingupwind/sdk?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/sdk)             | アプリから D1、KV、R2 を設定なしで使うための SDK                                     |
| [`@stayingupwind/auth`](packages/auth)       | [![@stayingupwind/auth](https://img.shields.io/npm/v/@stayingupwind/auth?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/auth)          | 設定なしで使える Better Auth。開発用の OAuth プロバイダーも付いています              |
| [`@stayingupwind/runtime`](packages/runtime) | [![@stayingupwind/runtime](https://img.shields.io/npm/v/@stayingupwind/runtime?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/runtime) | デプロイの Function で動くコード。アダプターが組み込むので、インストールは要りません |
| [`@stayingupwind/core`](packages/core)       | [![@stayingupwind/core](https://img.shields.io/npm/v/@stayingupwind/core?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/core)          | ホストが実装する仕様。バンドルのスキーマと、エッジと Function の間のプロトコル       |

## ドキュメント

| はじめに                                                                                 | 詳しく知る                                                                 | 調べる                                                                          |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Upwind とは](https://upwind.surf/ja/docs/get-started/what-is-upwind)                    | [仕組み](https://upwind.surf/ja/docs/concepts/how-it-works)                | [CLI](https://upwind.surf/ja/docs/reference/cli)                                |
| [クイックスタート](https://upwind.surf/ja/docs/get-started/quick-start)                  | [キャッシュ](https://upwind.surf/ja/docs/concepts/caching)                 | [設定](https://upwind.surf/ja/docs/reference/configuration)                     |
| [既存のアプリに Upwind を追加する](https://upwind.surf/ja/docs/get-started/existing-app) | [Cloudflare にデプロイする](https://upwind.surf/ja/docs/deploy/cloudflare) | [SDK](https://upwind.surf/ja/docs/reference/sdk)                                |
| [コーディングエージェントで使う](https://upwind.surf/ja/docs/get-started/agents)         | [ストレージとサービス](https://upwind.surf/ja/docs/storage/overview)       | [トラブルシューティング](https://upwind.surf/ja/docs/resources/troubleshooting) |

コーディングエージェントは、[`/llms.ja.txt`](https://upwind.surf/llms.ja.txt) からすべてを Markdown で読めます。

## コントリビュート

Issue、質問、プルリクエストを、書きかけのものも含めて歓迎します。いちばん助かるのは、私たちがまだ見たことのないアプリの話です。Upwind がまだ対応していないことがあれば、[ぜひ教えてください](https://github.com/arkorlab/upwind/issues/new)。リポジトリーの構成、環境の準備、すべてのチェック、リリースの手順は [CONTRIBUTING.md](CONTRIBUTING.md)（英語）にあります。

## テレメトリー

`upwind` と `create-upwind` は匿名の利用データを送信します。どのコマンドを実行したか、かかった時間、成功したかどうか、マシンとプロジェクトの種類です。コードや、あなたやプロジェクトを特定できる情報は送りません。`upwind telemetry disable`、`UPWIND_TELEMETRY_DISABLED=1`、`DO_NOT_TRACK=1` のいずれかで無効にできます。送信する項目はすべて [docs/telemetry.md](docs/telemetry.md)（英語）にあります。

## ライセンス

[MIT ライセンス](LICENSE-MIT)と [Apache License, Version 2.0](LICENSE-APACHE) のどちらかを選んで利用できます。Next.js から取り込んでいるものと、その条件は [NOTICE](NOTICE) にあります。

<div align="center">

<a href="https://www.arkor.dev/ja"><img src=".github/assets/oddphin.png" width="38" height="38" alt="Arkor"></a>

<sub><a href="https://www.arkor.dev/ja">Arkor</a> とコントリビューターが作っています · <a href="#upwind">トップへ戻る ↑</a></sub>

</div>
