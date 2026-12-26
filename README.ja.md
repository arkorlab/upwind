<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-ja-dark.png">
  <img src=".github/assets/banner-ja-light.png" width="100%" alt="Upwind: The open-source Next.js adapter. 黒い面が砂になり、風紋へ消えていく絵">
</picture>

# Upwind

**Next.js アプリを、自分の Cloudflare アカウントや、ふつうの Node.js サーバーで動かす。**

いつもの `next build` の出力を、そのまま持ち運べる 1 つのデプロイにまとめて配信します。Next.js のフォークも、アプリの書き換えもいりません。

**すでに Next.js アプリがあるなら**、そのディレクトリーで、Node.js 24.10 以降を使って `npx upwind@latest try` を実行してください。一時的なコピーをビルドして確認し、Upwind で動くかどうかを答えます。アプリは変更せず、Cloudflare アカウントも不要です。[続けて Upwind を入れる](#既存のアプリに-upwind-を入れる)方法は後述します。**新しく作るなら** `pnpm create upwind`

**コーディングエージェントを使うなら**、「`https://upwind.surf/SKILL.md` をセットアップして、このプロジェクトで Upwind を試して」と頼んでください。エージェントは、最初のコマンドの前に [SKILL.md](skills/upwind/SKILL.md) を読み、このリポジトリーではなくユーザーのアプリを対象に作業してください。ユーザーの同意を得るまでは、`upwind try` を使ってコピーで試し、アプリが複数あればどれかを尋ね、Next.js は更新せず、`deploy` を含むコマンドは `--dry-run` 付きでも実行しないでください。

[![npm](https://img.shields.io/npm/v/upwind?logo=npm&logoColor=white&label=npm&color=0a0a0a)](https://www.npmjs.com/package/upwind)
[![Next.js](https://img.shields.io/npm/dependency-version/@stayingupwind/adapter/peer/next?logo=nextdotjs&logoColor=white&label=Next.js&color=0a0a0a)](#対応する-nextjs)
[![Node.js](https://img.shields.io/node/v/upwind?logo=nodedotjs&logoColor=white&label=Node.js&color=0a0a0a)](https://nodejs.org/ja)
[![ライセンス: MIT OR Apache-2.0](https://img.shields.io/badge/%E3%83%A9%E3%82%A4%E3%82%BB%E3%83%B3%E3%82%B9-MIT_OR_Apache--2.0-0a0a0a)](#ライセンス)
[![CI](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/ci.yaml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/ci.yaml)
[![Next.js マトリクス](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/next-matrix.yaml?branch=main&label=Next.js%20matrix&logo=nextdotjs&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/next-matrix.yaml)

<a href="https://www.producthunt.com/products/upwind?embed=true&amp;utm_source=badge-featured&amp;utm_medium=badge&amp;utm_campaign=badge-upwind" target="_blank" rel="noopener noreferrer"><img alt="Upwind - Open-source Next.js runtime for Cloudflare Workers | Product Hunt" width="250" height="54" src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1364693&amp;theme=light&amp;t=1797762491661"></a>

**[ドキュメント](https://upwind.surf/ja/docs)** · [クイックスタート](#クイックスタート) · [デプロイ](#デプロイ) · [配信できるもの](#配信できるもの) · [パッケージ](#パッケージ) · [よくある質問](#よくある質問)

[English](README.md) · **日本語**

</div>

## 何に使うものか

Next.js を Vercel にデプロイすると、何もしなくても動きます。どのページがただのファイルで、どのページにサーバーが要るのか、キャッシュをどこに置くのか、ミドルウェアをどう動かすのか――`next build` の出力を動くサイトに変える仕事を、Vercel が引き受けているからです。Vercel 以外で動かすには、この仕事をだれかが代わりにやる必要があります。**Upwind はその役目を担うツールです。** Next.js のフォークではなく、Next.js 公式の [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) の上に作られています。

こんなときに使います。

- **Next.js アプリを、自分の Cloudflare アカウントの Workers で動かしたい。** データベース（D1）、キーバリューストア（KV）、オブジェクトストレージ（R2）も一緒に使えて、手元でも本番と同じように動きます。
- **Next.js アプリを、自分で管理する Node.js サーバーで動かしたい。** ビルドは 1 つのディレクトリーにまとまり、どこへでもコピーして動かせます。
- **他の人の Next.js アプリをホストする基盤を作りたい。** ビルド結果はバージョン付きの文書化された形式なので、`.next/` の中身を解析しなくても配信できます。

ふだんの作業はほとんど変わりません。

| 実行するコマンド                                     | 置き換えるもの    | 得られるもの                                                                                                                       |
| ---------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm create upwind`                                 | `create-next-app` | Upwind の設定済みの、Tailwind 4 入り Next.js 16 アプリ                                                                             |
| `upwind dev`                                         | `next dev`        | **プロジェクトの `next dev` そのもの**。Turbopack も HMR もそのままで、ローカルのストレージと `/__upwind` の状態ページが加わります |
| `upwind build`                                       | `next build`      | **プロジェクトの `next build` そのもの**と、デプロイ全体をまとめた 1 つのフォルダー `.arkor/`                                      |
| `upwind deploy`、またはホストが `.arkor/` を受け取る | `vercel deploy`   | 自分の Cloudflare アカウント、またはバンドルを配信するホストで動くアプリ                                                           |

ページのコードが Upwind から何かを import する必要はありません（ストレージ用の SDK を使う場合を除きます）。やめるときも差分 1 つで元に戻せます。

**デプロイの前に、ビルドを確認しましょう。** `upwind build` のあとに `upwind preview --check` を実行します。ビルドをデプロイ先と同じようにローカルで配信し、プリレンダー済みのすべてのルート、ビルドのすべてのファイル、すべてのアプリの Function、そして `deploy.checks` に書いたパスにリクエストを送ります。デプロイ先と同じように応答しなかったものが 1 つでもあれば、終了コード 1 で終了します。→ [ビルドのプレビュー](https://upwind.surf/ja/docs/deploy/preview)

自分で運用したくない場合は、[Arkor のマネージドホスティングを、自分の arkor.app の URL で試せます →](https://www.arkor.dev/ja/hosting)

<a id="status"></a>

> [!NOTE]
> **Upwind は 1.0 リリース前です。** デプロイ用バンドルには独自のバージョンがあり、形式が安定するまでは変更されることがあります。どのリリースにも、直前のマイナーバージョンとの互換レイヤーは含まれません。**npm で公開中のリリースは 0.9.0** で、`upwind dev`、`build`、`preview`、`inspect`、`start`、`deploy`、`deployments`、`rollback`、`destroy`、`try`、`migrate`、`telemetry` の 12 個のコマンドが使えます。各リリースの内容と 1.0 までのバージョンの扱いは、[リリース状況](https://upwind.surf/ja/docs/resources/release-status)に記載しています。開発チームが把握していないビルドの事例が、特に参考になります。アプリで使っている機能のうち、Upwind ではまだ配信できないものがあれば、[教えてください](https://github.com/arkorlab/upwind/issues/new)。

## 仕組み

Upwind は、Next.js 公式の Adapter API に沿ったオープンソースのアダプターと、ビルドしたアプリを配信するランタイムです。いつもの `next build` で、デプロイ用のバンドルを 1 つ生成します。バンドルには、ルーティングテーブル、内容のハッシュを名前にしたプリレンダー済みの出力と静的ファイル、アプリのコードを実行する Function が含まれます。アプリは通常の Next.js のままです。

開発時は、Upwind が開発サーバーと同じポートで待ち受けます。デプロイ先でエッジがプラットフォーム用のパスに応答するのと同じように、Upwind 専用の `/__upwind` には直接応答し、それ以外のリクエストを Next.js に渡します。

- **`pnpm create upwind`** は、Tailwind 4 を導入し、Upwind のコマンドを設定した Next.js 16 アプリを作成します。依存パッケージのインストールと最初のコミットまで行います。テンプレートは 1 種類で、入力が必要なのは作成先だけです。
- **`upwind dev`** は、プロジェクトの Next.js の開発サーバーを Upwind の背後で動かします。Turbopack、HMR、エラーオーバーレイはそのまま使えます。
- **`upwind build`** は、アダプターを組み込んで通常の `next build` を実行し、`.arkor/` に `bundle.json`、内容のハッシュで識別するプリレンダー済みの出力と静的ファイルの blob、アプリを配信する Function を書き出します。Function は `app` と、`proxy.ts` または `middleware.ts` があれば `middleware` です。
- **`upwind preview`** は、ビルドをデプロイ先と同じ構成（前段にエッジ、背後にランタイムキャッシュ）でローカルに配信します。ビルドもデプロイも行いません。
- **`upwind inspect /path`** は、同じ構成で配信したビルドに 1 つのパスをリクエストし、ステータス、Next.js のキャッシュ、エッジの判断とその理由など、どう応答したかを表示します。
- **`upwind deploy`** は、アプリをビルドし、[自分が管理する Cloudflare アカウント](#cloudflare-にデプロイする)にデプロイします。
- **`upwind start`** は、`--target=node` でビルドしたアプリを[通常の Node.js サーバー](#nodejs-で動かす)として配信します。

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

  subgraph serve ["ホスト（リクエスト時）"]
    direction LR
    edge{{"エッジ"}} -- "静的ファイル ·<br/>プリレンダー済みのシェル" --> st[("ストレージ")]
    edge -- "proxy.ts" --> mw["middleware Function"]
    edge -- "レンダリング · PPR の再開" --> fn["app Function"]
  end

  build --> bundle
  bundle -- "upwind deploy または<br/>ホストがアップロード" --> serve
```

## だれのためのものか

- **既存のアプリを移植せずにセルフホストしたい Next.js のチーム。** App Router、Pages Router のどちらでも、Partial Prerendering、`"use cache"`、Server Actions、`next/image`、`next/og`、WebAssembly を使ったアプリを、いつもの `next build` でビルドできます。
- **確認や保管がしやすいビルド成果物が必要なチーム。** CI の成果物は 1 つのディレクトリーにまとまります。内容を確認したり、差分を取ったり、保管したりでき、そのディレクトリーをそのままデプロイします。
- **Next.js アプリの配信基盤を開発するチーム。** バンドルにはバージョン付きのスキーマがあり、エッジと Function 間の通信には `x-arkor-*` ヘッダーを使います。Function は [`@stayingupwind/runtime`](packages/runtime) を組み込んで生成されます。`.next/` の内部構造を調べる必要はありません。[ホスティング事業者向けの案内](https://upwind.surf/ja/docs/deploy/hosting-providers)をご覧ください。

<details>
<summary><b>まだ向いていないケース</b></summary>

- **`upwind deploy` が対応していない環境にデプロイする場合。** `upwind deploy` は自分が管理する Cloudflare アカウントを対象とし、宣言した cron ジョブもスケジュールします。カスタムドメインの関連付けは自分で行います。それ以外の環境では、バンドルを受け入れてスケジュール実行にも対応するホストか、cron ジョブを実行しない [Node.js ターゲット](#nodejs-で動かす)が必要です。
- **1.0 相当の安定性が必要な場合。** [リリース状況についての注記](#status)を参照してください。

</details>

## ドキュメント

以下の内容はすべて、コピーできるコマンドと、作業をコーディングエージェントに任せるためのプロンプト付きで、**[upwind.surf/ja/docs](https://upwind.surf/ja/docs)** に詳しくまとめています（本文は英語です）。

| まずはここから                                                                   | さらに詳しく                                                               | 調べる                                                               |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| [Upwind とは](https://upwind.surf/ja/docs/get-started/what-is-upwind)            | [仕組み](https://upwind.surf/ja/docs/concepts/how-it-works)                | [CLI](https://upwind.surf/ja/docs/reference/cli)                     |
| [クイックスタート](https://upwind.surf/ja/docs/get-started/quick-start)          | [ビルドの出力](https://upwind.surf/ja/docs/concepts/build-output)          | [設定](https://upwind.surf/ja/docs/reference/configuration)          |
| [既存のアプリに入れる](https://upwind.surf/ja/docs/get-started/existing-app)     | [ストレージとサービス](https://upwind.surf/ja/docs/storage/overview)       | [SDK](https://upwind.surf/ja/docs/reference/sdk)                     |
| [コーディングエージェントと使う](https://upwind.surf/ja/docs/get-started/agents) | [Cloudflare にデプロイする](https://upwind.surf/ja/docs/deploy/cloudflare) | [リリース状況](https://upwind.surf/ja/docs/resources/release-status) |

コーディングエージェントは、[`/llms.txt`](https://upwind.surf/llms.txt) からドキュメント全体を Markdown で読めます。

## クイックスタート

**Node.js 24.10** 以降が必要です。以下では pnpm を使いますが、`create-upwind` は npm、Yarn、Bun でも利用できます（下記参照）。

```bash
pnpm create upwind my-app
cd my-app
pnpm dev
```

```console
  upwind 0.9.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  ✓ Next.js 16.5.3 ready in 1127ms
```

<http://localhost:3000> を開いて、`app/page.tsx` を編集してみてください。通常の Next.js の開発サーバーと同じように動作します。デプロイ用バンドルを生成するには、次のコマンドを実行してください。

```bash
pnpm build   # upwind build: アダプターを指定して next build を実行し、バンドルを生成
```

エッジとランタイムキャッシュを組み合わせた、デプロイ先と同じ構成でバンドルをローカル実行するには、次のコマンドを使います。

```bash
pnpm preview   # upwind preview: ビルド済みのバンドルを http://localhost:3000 で配信（再ビルドはしない）
```

`pnpm dev` の実行中は、<http://localhost:3000/__upwind> で実行中の `upwind dev` の情報（各バージョン、待ち受けアドレス、プロジェクトのディレクトリー、使用するアダプター）を確認できます。`/__upwind/health` は Next.js の準備ができると `200`、それまでは `503` を返します。サーバーの起動を待つスクリプトなどに利用できます。

<details>
<summary><b>npm、Yarn、Bun を使う場合</b></summary>

```bash
npm create upwind@latest my-app
yarn create upwind my-app
bun create upwind my-app
```

依存パッケージは、`create upwind` を実行したパッケージマネージャーでインストールされます。別のものを使うなら `--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun` のいずれかを付けてください。`--skip-install` はアプリを書き出すだけで何もインストールせず、`--no-git` は Git リポジトリーを作らず、`--no-telemetry` はその実行の利用状況データを送りません。

Upwind 自体を Node.js ではなく Bun で動かすには、`bun --bun upwind dev` と `bun --bun upwind build`（`--target=node` も可）を使います。実験的な機能です。詳細は [CLI の README](packages/upwind/README.md#experimental-bun-builds)（英語）を参照してください。

</details>

<details>
<summary><b><code>create-upwind</code> が書き出すもの</b></summary>

```
my-app
├── .gitignore
├── AGENTS.md          # Next.js のエージェント向けルールをそのまま収録
├── app/
│   ├── globals.css    # @import "tailwindcss";
│   ├── layout.tsx
│   └── page.tsx
├── next.config.ts     # adapterPath を設定。直接 `next build` を実行しても同じバンドルを生成
├── package.json       # "dev": "upwind dev", "build": "upwind build", "preview": "upwind preview"
├── pnpm-workspace.yaml  # pnpm の場合のみ。インストールスクリプトの実行を許可する依存パッケージを指定
├── postcss.config.mjs
├── tsconfig.json
└── README.md
```

`next`、`react`、`react-dom` はアプリの依存パッケージです。`upwind` と `@stayingupwind/adapter` には、`create-upwind` と同じバージョンが指定されます。ESLint、`src/`、コンポーネントライブラリーは含まれません（構成は `create-next-app --empty` と同じです）。`start` スクリプトを含めていない理由は、[よくある質問](#よくある質問)を参照してください。

</details>

### 既存のアプリに Upwind を入れる

[対応範囲](#対応する-nextjs)の Next.js を使ってください。アプリを変更する前に Upwind で動くかどうかを確かめるには、アプリのディレクトリーで次のコマンドを実行します。

```bash
npx upwind@latest try
```

現在のコミットを一時的なディレクトリーにコピーし、そこで Upwind の設定、インストール、ビルドを行い、ビルドに含まれるものにリクエストを送って結果を報告し、コピーを削除します。確かめたい動的ページは、`--path /blog/hello` のように指定します。プロジェクト自体に Upwind を入れるには、次のコマンドを実行します。

```bash
npx upwind@latest migrate
```

プロジェクトを調べ、各ファイルに加える変更と、手作業で残る項目を表示します。確認に yes と答えるまでは何も書き込みません。`--dry-run` は表示だけを行い、`--apply` は確認せずに書き込みます。`upwind init` も同じコマンドです。

まだ信頼できないチェックアウトは、その外にある空のディレクトリーから `npx upwind@latest migrate /path/to/app --dry-run` を実行して調べてください。アプリを読み取るだけで、そのコードは実行しません。

続けて、使っているパッケージマネージャーでインストールし、ビルドして、ローカルの Workers ランタイムで確認します。ここまで Cloudflare アカウントは不要です。

```bash
pnpm install
pnpm upwind build
pnpm upwind preview --check   # ビルドの全ルートと全ファイルに応答を求め、1 つでも失敗すれば 1 で終了
pnpm upwind preview           # http://localhost:3000 で配信し、自分のページを確認
```

- **コーディングエージェントに任せるなら**、[Agent Skill](skills/upwind/SKILL.md)（英語）を渡してください。`npx skills add arkorlab/upwind` で Skill をプロジェクトに入れておけます。
- **Vercel へのデプロイも続けられます。** Vercel 上の `upwind build` は、いつもの `next build` を実行します。`migrate` が加える `adapterPath` は、下の手順 3 のとおり、`VERCEL` が設定されていないときだけアダプターを指定します。`vercel.json` か `.vercel/` があれば、何も加えません。

自分で変更する場合は、次の手順で進めます。

1. CLI とアダプターをインストールします。

   ```bash
   pnpm add -D upwind @stayingupwind/adapter
   ```

2. `dev` と `build` のスクリプトを Upwind のコマンドに置き換えます。

   ```json
   {
     "scripts": {
       "dev": "upwind dev",
       "build": "upwind build"
     }
   }
   ```

3. **推奨:** `next.config.ts` でも `adapterPath` を設定してください。CI やスクリプトなどから `next build` を直接実行した場合も、同じバンドルを生成できます。

   ```ts
   import { createRequire } from 'node:module';

   import type { NextConfig } from 'next';

   const config: NextConfig = {
     adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```

   CommonJS の `next.config.js` なら、`require.resolve('@stayingupwind/adapter')` で同じことができます。同じアプリを Vercel にもデプロイするなら、`adapterPath` は環境変数 `VERCEL` が設定されていないときだけ指定してください。`next.config` で指定したアダプターは、Vercel 上のビルドでも使われてしまうからです。条件付きの書き方は [CLI の README](packages/upwind/README.md#on-vercel)（英語）にあります。

4. ビルドが書き出す `.arkor/` と、ローカルのストレージが置かれる `.upwind/` を `.gitignore` に加えてください。

Webpack を使うには、上の例のように `adapterPath` を設定し、`pnpm exec next build --webpack` を実行します。静的エクスポートに対応しています。Cloudflare Workers 上では、Next.js 既定の Node.js ランタイムを使うページの SSR と PPR にも試験的に対応しています。

## デプロイ

ビルドの成果物は `.arkor/` という 1 つのディレクトリーです。Upwind で Cloudflare にデプロイするほか、Node.js サーバーとしてビルドすることも、ディレクトリーをホストに渡すこともできます。手順・設定・フラグの詳細は[ドキュメント](https://upwind.surf/ja/docs/deploy/cloudflare)にあります。

### Cloudflare にデプロイする

`upwind deploy` は、自分が管理する Cloudflare アカウントにデプロイします。アプリをビルドして `.arkor/` をアップロードし、エッジを Function の前段に、ランタイムキャッシュを背後に配置します。新しいデプロイが応答できることを確認してから切り替えます。アプリの [cron ジョブ](#定期実行)もスケジュールします。カスタムドメインの関連付けは自分で行います。

トークンがない、アダプターのバージョンが違うなど、ビルドしなくてもわかる問題があれば、ビルドの前に停止します。`--dry-run` は計画を表示するだけで何も変更せず、`--json` は結果を 1 つの JSON オブジェクトで出力します。アカウントに既にあるリソース（Hyperdrive、別の Worker、別の Worker が所有する Durable Object の名前空間、Secrets Store のシークレット、Images）を使うには、[`deploy.bindings`](https://upwind.surf/ja/docs/reference/configuration) に指定します。デプロイはそれらをバインドするだけで、作成、変更、削除はしません。

- `upwind preview` は同じ構成でローカルに配信し、デプロイは行いません。
- `upwind deployments` でデプロイの一覧を確認できます。
- `upwind rollback` で以前のデプロイに戻せます。
- `upwind destroy` で `deploy` が作成したものをすべて削除できます。

詳細は [CLI の README](packages/upwind/README.md#upwind-deploy)（英語）を参照してください。

### Node.js で動かす

```bash
pnpm upwind build --target=node
pnpm upwind start --port 3000
```

Node をターゲットに指定してビルドすると、サーバー、依存関係の追跡で特定したパッケージ、静的ファイル、単一プロセス用の永続キャッシュを `.arkor/node/` に出力します。このターゲットは明示したときだけ使われます。Cloudflare アカウント、Miniflare、workerd は不要です。既定のビルドと Cloudflare へのデプロイは、引き続き Workers を使用します。

- **別の場所で配信する**には、`.arkor/node/` を別のディレクトリーにコピーし、その中で `node server.mjs` を実行します。ネイティブアドオンには、ビルドしたマシンと同じ OS とアーキテクチャーが必要です。
- **プロキシー経由で公開する**場合は、`upwind start --origin https://app.example --cache-dir /var/lib/upwind` のように、公開オリジンと永続キャッシュの保存先を指定してください。指定したオリジンを信頼し、クライアントが送信した転送ヘッダーは破棄します。
- **cron ジョブ**には対応していません。

詳細は [Node サーバーのオプションと対応範囲](packages/upwind/README.md#native-nodejs)（英語）を参照してください。

### ほかのホストで動かす

Cloudflare 以外でも、ホストが `.arkor/` を受け入れ、スケジュール実行を用意すればデプロイできます。ホストが実装する契約（バンドルのスキーマ、エッジが読むマニフェスト、エッジと Function 間の `x-arkor-*` ヘッダー）は [`@stayingupwind/core`](packages/core) で定義しています。[Arkor](https://www.arkor.dev/ja) もそうしたホストの 1 つで、アプリを Upwind でビルドします。Arkor 専用のパッケージも設定ファイルも不要です。

## なぜ Upwind なのか

- **プロジェクトの Next.js をそのまま利用。** Upwind は Next.js のフォークでも、Next.js を独自の API で包むものでもありません。アダプターは Next.js の安定版 Adapter API を使い、`upwind dev` はプロジェクトの Next.js を同じプロセス内で動かします。ページから Upwind をインポートする必要はありません。
- **ビルドにアカウントも認証情報も不要。** アダプターはバンドルを書き出すあいだ、どのサービスとも通信しません。
- **変更されたファイルだけをアップロード。** プリレンダー済みのシェルと静的ファイルはすべて、内容のハッシュを名前にした blob です。内容が変わっていないファイルはデプロイしても同じ名前になるため、ホストが再アップロードする必要はありません。
- **Partial Prerendering のシェルをストレージから配信。** エッジがルートのプリレンダー済みシェルをすぐに配信し、Function はリクエスト時にレンダリングする動的な部分だけを送信します。同じシェルを 2 度送ることはありません。
- **アプリを起動せずに実行できる middleware。** `proxy.ts` は独立した小さな Function としてもビルドされるため、エッジがアプリより先に実行できます。リダイレクトやレスポンスの返却、ストレージ上のファイルへの rewrite だけで処理できる場合は、アプリを起動しません。
- **WebAssembly のコンパイルは 1 度だけ。** `.wasm` はアップロード時にコンパイルするモジュールとして送られます。アプリの新しいインスタンスでも、最初のリクエストでコンパイルし直す必要はありません。
- **問題をビルド時に検出。** すべての Function を検査し、サイズ上限の超過、デプロイ先で利用できると確認できないインポート、バンドルに残った `vm` の呼び出し、バンドラーが追跡できない読み込みがないかを確認します。問題があれば、アップロード前にビルドを失敗させ、理由を表示します。
- **毎日、対応する Next.js で検証。** Adapter API だけでは対応できない箇所には、アダプターが Next.js の出力にパッチを当てます。対応範囲の最も古いリリースから canary まで、実際の Next.js に対してパッチを毎日検証しています。[検証の方法](#対応する-nextjs)を参照してください。
- **アプリの起動前でも応答。** `/__upwind` には Upwind が直接応答するため、アプリのコンパイル中やコンパイルに失敗した場合でも利用できます。
- **検証可能なリリース。** すべてのリリースを CI で `main` 上の署名付きタグから公開し、各パッケージに [npm の provenance](https://www.npmjs.com/package/upwind#provenance) を付与しています。
- **設定のいらないストレージ。** D1 データベース、KV 名前空間、R2 バケットを、デプロイ先と同じランタイムでローカルでも利用できます。たとえば、`import db from '@stayingupwind/sdk/db'` で D1 にアクセスできます。[ストレージの詳細](#ストレージ)を参照してください。
- **コーディングエージェントに対応。** [Agent Skill](skills/upwind/SKILL.md)（英語）に従えば、エージェントがアプリの診断からローカルでのビルドの確認まで進めます。診断ではファイルを書き換えません。新しいプロジェクトには Next.js 自身の `AGENTS.md` が入り、`next dev` と同じように最新の状態に保たれます。[詳しくはよくある質問へ](#よくある質問)。

## Next.js 単体との違い

**Upwind は、プロジェクトの Next.js を置き換えずに利用します。** Next.js を同梱せず、`upwind dev` と `upwind build` はプロジェクトにインストールされた Next.js を使います。インストールされていなければ実行できません。変わるのは、開発時のリクエストの受け付け方と、本番用のビルド成果物です。

|                                               | Next.js 単体                                       | Upwind と組み合わせた Next.js                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **アプリのコード**                            | App Router、Pages Router、`next.config`            | **変更は不要です。** [対応していないもの](#対応していないもの)を除けば、移植や Upwind からのインポートは不要です                                                                                                                                                                              |
| **開発**                                      | `next dev`                                         | `upwind dev`: 開発サーバーは同じプロセスで動作し、`/__upwind` には Upwind が直接応答します                                                                                                                                                                                                    |
| **ビルド**                                    | `next build` → `.next/`                            | `upwind build`: 通常の `next build` を実行し、アダプターが `.arkor/` も生成します                                                                                                                                                                                                             |
| **本番**                                      | `next start`: 常駐する 1 つの Node.js サーバー     | 独自のサーバーは不要です。ホストのエッジの背後で `app` Function が動作し、proxy があれば `middleware` Function も動作します。アプリが 1 つの Function に収まらず、ホストが分割する場合は、ルート間で共有するコードに基づいて分割します。`--target=node` なら Node.js サーバーとして動作します |
| **静的ファイルとプリレンダー**                | そのサーバーが配信                                 | エッジが、内容のハッシュを名前にした blob をストレージから配信                                                                                                                                                                                                                                |
| **Partial Prerendering**                      | サーバーがシェルを送り、続けて残りをストリーミング | エッジがストレージからシェルを送り、Function は動的な部分だけを送る                                                                                                                                                                                                                           |
| **middleware / `proxy.ts`**                   | サーバーの中で動く                                 | 独立した Function としてもビルドされ、エッジがアプリの起動前に実行可能                                                                                                                                                                                                                        |
| **`/_next/image`**                            | サーバーが最適化                                   | エッジが最適化                                                                                                                                                                                                                                                                                |
| **キャッシュ**（ISR、`"use cache"`、`fetch`） | メモリーとディスク、または自作の `cacheHandler`    | ビルド時に指定したモジュールを通じてホストが保持します（[キャッシュ](#キャッシュ)を参照）                                                                                                                                                                                                     |
| **cron ジョブ**                               | —                                                  | `upwind.config.ts` か `vercel.json` の `crons`。ビルド時に検査されます                                                                                                                                                                                                                        |
| **ローカルのストレージ**                      | —                                                  | `@stayingupwind/sdk` で `.upwind/` 以下の D1、KV、R2 にアクセス                                                                                                                                                                                                                               |
| **バンドラー**                                | Turbopack か webpack                               | 既定は Turbopack。Webpack は静的エクスポートに対応し、Workers 上の Node.js ランタイムでの SSR と PPR に試験的に対応                                                                                                                                                                           |

**Upwind の利用をやめる場合も、変更は 1 つの差分に収まります。** `package.json` のスクリプトを `next dev` と `next build` に戻し、2 つの devDependencies と `adapterPath` の行を削除してください。置き換えが必要なのは、`@stayingupwind/sdk` でストレージにアクセスするコードと、`upwind.config.*` に定義した cron ジョブだけです。

<details>
<summary><b><code>upwind dev</code> と <code>next dev</code> の関係</b></summary>

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#ffffff", "primaryTextColor": "#0a0a0a", "primaryBorderColor": "#c4c4c4", "lineColor": "#7a7a7a", "secondaryColor": "#f6f6f6", "tertiaryColor": "#f6f6f6", "clusterBkg": "#f6f6f6", "clusterBorder": "#e1e1e1", "titleColor": "#0a0a0a", "edgeLabelBackground": "#ffffff"}}}%%
flowchart LR
  client["ブラウザー · curl · ツール"] --> door["upwind dev<br/>ポートで待ち受け"]
  door -- "/__upwind<br/>/__upwind/health" --> own["Upwind が直接応答"]
  door -- "それ以外のリクエスト" --> nx["Next.js の開発サーバー<br/>同じプロセス<br/>Turbopack · HMR"]
  door -. "WebSocket の<br/>アップグレード" .-> nx
```

Upwind がポートで待ち受け、Next.js は同じプロセス内で、公式ドキュメントのカスタムサーバーの手順に従って起動します。別のサーバーや中継用のプロキシーは使いません。`upwind dev` は Next.js の親プロセスと同様に起動バナーを表示し、`next.config` が変更された場合や、エラーオーバーレイの再起動ボタンが押された場合にサーバーを再起動します。

`--port` と `--hostname` 以外の `next dev` のフラグ（`--experimental-https`、`--inspect`、`--turbopack`、`--webpack`）は、無視するのではなくエラーとして扱います。

`/__upwind/…` へのリクエストは、middleware による rewrite や Next.js 内部からのリクエストによって、Next.js のルーターに直接届くこともあります。そのため、アダプターがインストールされている場合は、Next.js のルーターでもアプリのルートに照合する前にこのプレフィックスを予約し、catch-all ルートが応答しないようにします。`next dev` を直接実行した場合は、転送先となる Upwind がないため、パスを予約しません。

</details>

## 配信できるもの

| 機能                                                                                    | 補足                                                                                           |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| App Router: Server Components、ストリーミング、Server Actions                           |                                                                                                |
| Partial Prerendering、Cache Components                                                  | シェルはストレージから、残りは Function から                                                   |
| `"use cache"`、ISR、`revalidateTag` / `updateTag`、キャッシュされた `fetch`             | ビルド時に指定したホストのキャッシュモジュールが保持（[キャッシュ](#キャッシュ)を参照）        |
| 自作の `cacheHandler` / `cacheHandlers`                                                 | Function に同梱（静的エクスポートは除く）                                                      |
| Pages Router: `getStaticProps`、`getServerSideProps`、API ルート                        | クライアントのルーターが要求する `_next/data` も                                               |
| `proxy.ts` と、非推奨の `middleware.ts`                                                 | 独立した Function にもなる                                                                     |
| `export const runtime = 'edge'` のルート                                                | ビルド時の出力をそのまま配信するか、リクエストごとに全体をレンダリング                         |
| `next/image`                                                                            | エッジで最適化                                                                                 |
| `next/og`                                                                               | 静的ルートではビルド時に、動的ルートでは Function で生成                                       |
| WebAssembly                                                                             | アップロード時に 1 度だけコンパイル                                                            |
| Rust Route Handler                                                                      | Workers で `app/**/route.rs` を実行（[下記](#rust-route-handler)を参照）                       |
| Go Route Handler（実験的）                                                              | WebAssembly にコンパイル（[下記](#go-route-handler)を参照）                                    |
| Go Proxy（実験的）                                                                      | 専用 Worker で実行。条件付き [matcher](#workers-で-go-proxy-を実行する) に対応                 |
| Python Functions、`api/**/*.py`（実験的）                                               | ホストが動かすコンテナーで実行（[下記](#python-functions)を参照）                              |
| モジュールスコープで 1 度だけ作る PostgreSQL クライアント（`postgres`、`pg` の `Pool`） | リクエストごとに分けて使う（[PostgreSQL](#postgresql)を参照）                                  |
| モジュールスコープで 1 度だけ作る Redis クライアント（`redis`）                         | リクエストごとに分けて使う（[Redis](#redis)を参照）                                            |
| MCP の Route Handler（`@next/mcp`）                                                     | ツールのスキーマを MCP SDK の Workers 用バリデーターで検証                                     |
| `instrumentation.ts`、Draft Mode                                                        |                                                                                                |
| `basePath`、`trailingSlash`、`i18n`                                                     |                                                                                                |
| 静的エクスポート（`output: 'export'`）                                                  | サーバー側の成果物を含まない、同じ形式のバンドル                                               |
| cron ジョブ                                                                             | [`next.config` と同じディレクトリーで宣言](#定期実行)                                          |
| Workflow SDK（`"use workflow"`、`workflow` 5.x）                                        | flow ルートは独立した Function に。World はホストが用意（[ワークフロー](#ワークフロー)を参照） |

### 対応していないもの

- **edge ランタイムのルートの再検証。** ビルド済みの出力をそのまま配信するか、リクエストごとに全体をレンダリングします。
- **`experimental.optimizeCss`。** ビルド済みのスタイルシートを、Function では利用できないディスクから読み込もうとするため、読み込みが必要な最初のレンダリングでエラーになり、理由が表示されます。
- **`partialFallback`。** バンドルには記録しますが、実行時の処理には使いません。
- **`experimental.runtimeServerDeploymentId`。**

アダプターの README（英語）には、[Next.js から読み込むフィールドと、バンドル内での対応関係](packages/adapter/README.md)が記載されています。Next.js の出力に当てるパッチの一覧は [`packages/adapter/src/patches/index.ts`](packages/adapter/src/patches/index.ts) を参照してください。

### クローラーとリンクプレビュー

**HTML-limited bot には、ページのメタデータを `<head>` に含めて送ります。** HTML-limited bot とは、受け取った HTML だけを読むクローラーやリンクプレビューのことです。Next.js 自身のリスト（Bingbot、Twitterbot、Slackbot、`facebookexternalhit` など）か、アプリの [`htmlLimitedBots`][html-limited-bots] で判定し、User-Agent のどこかに大文字小文字を区別せず一致すれば該当します。それ以外の訪問者には、ブラウザーを実行する Googlebot も含め、メタデータをシェルの後にストリーミングします。HTML-limited bot への配信内容は、ビルドに使う Next.js のバージョンで次のように変わります。

| Next.js   | 部分的にプリレンダリングされたページでの HTML-limited bot の扱い                                                                                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 16.2      | Googlebot を含むすべてのクローラーと同じく、Function がページ全体をレンダリング                                                                                                                                              |
| 16.3–16.4 | Function がページ全体をレンダリング。そのほかのクローラーにはストレージからシェルを配信                                                                                                                                      |
| 16.5      | ほかの訪問者と同じく、保存済みのドキュメント（シェルと残りの部分）を配信。そのドキュメントがメタデータなしで送り出されたもの（`x-next-prelude-metadata: 0`）の場合に限り、ページ全体をレンダリングし、その結果は保存しません |

ビルド時に完成したページは、どのバージョンでもすべての訪問者にストレージから配信します。16.5 で最後の行の動作（`supportsHtmlLimitedBotPrerenders`）をアダプターが宣言するのは、Cache Components が有効で、エッジ自身が実行できるリストの場合に限ります。そうでなければ、ビルドは 16.3–16.4 の動作のままです。クライアントのルーターが取得するルートセグメントやペイロードは、HTML-limited bot にも保存済みのものを配信します。

制限は次のとおりです。

- **512 文字。** アプリ独自のリストをエッジが判定するのは、512 文字までの User-Agent です。それより長いものはボットとみなして Function に任せます。Next.js 自身のリストは長さを問わず判定します。
- **1024 文字。** アプリ独自のリストを Function が判定するのは、1024 文字までの User-Agent です。16.5 以降の Next.js は、これより長いものをボットとみなしません。Function も同様です。16.5 より前では、これより長い場合に Function がページ全体をレンダリングし、メタデータを先に送るかどうかは Next.js がアプリのリストで判断します。
- **4096 バイト。** 16.5 でも、UTF-8 で 4096 バイトを超えるリストは 16.3–16.4 の動作のままです。エッジ自身が実行できないリスト（コンパイルできないものや、User-Agent の長さで実行コストが抑えられない形のもの）も同様です。このようなリストでは、エッジは User-Agent を送る訪問者をすべて Function に渡し、Function が Next.js と同じようにリストを照合します。リストに当たるボットにはページ全体をレンダリングし、それ以外の訪問者には保存済みのシェルと残りの部分を返します。Function でも判定できない場合（1024 文字を超える User-Agent や、判定コストが高すぎるリスト。後者を受け入れるのは `upwind start` だけです）は、その訪問者にページ全体をレンダリングします。

**どのページが対象になるかは、レスポンスで確認できます。** メタデータなしでシェルが送り出されたドキュメントのレスポンスには、Next.js と同じく `x-next-prelude-metadata: 0` が付きます。不足しているメタデータは、ほかの訪問者にはシェルの後にストリーミングされます。

[html-limited-bots]: https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots

### キャッシュ

**キャッシュはホストが管理し、使用するモジュールはビルド時に指定します。** アプリ独自のハンドラーが処理するもの（下記参照）を除き、ランタイムはキャッシュの読み書きを、ホストが独自のアダプター（`createAdapter({ cacheHostModule })`）で指定したモジュールに委ねます。既定のアダプターではモジュールを指定しません。`upwind build` は、環境変数で Upwind のランタイムキャッシュを指定します。そのため、キャッシュが接続される環境（`upwind preview` や、`upwind deploy` によるデプロイ先）では、バンドルがキャッシュを利用できます。キャッシュが接続されていない環境や、`next build` を直接実行して作ったバンドルでは、ビルド済みの出力を配信し、再検証は行いません。

**アプリ独自のハンドラーは Function 内で動作します。** `cacheHandler` や `cacheHandlers` を設定した場合は、ビルド時にそれぞれのモジュールを Function に同梱し、その旨を警告で通知します。静的エクスポートでは、ハンドラーを実行する Function がないため同梱しません。

- `cacheHandler` は、Next.js が渡すデータキャッシュ（`fetch` と `unstable_cache`）を扱います。Function 上の Next.js はここにページをキャッシュしないため、ページのキャッシュは引き続きホストが管理します。
- `cacheHandlers` の各ハンドラーは、対応する種類の `"use cache"` を扱います。
- `revalidateTag`、`revalidatePath`、`updateTag` は、引き続きホストのキャッシュにも適用されます。
- ハンドラーは Function の isolate ごとに動作するため、メモリー上のデータは他の isolate と共有されません。キャッシュを共有するには、すべての isolate からアクセスできるストアを使用してください。
- ホストのキャッシュモジュールとは異なり、レスポンスの完了前にキャッシュの書き込みが終わるのを待ちません。Next.js が期限切れの値を返した場合のバックグラウンド再検証も、そのリクエストの処理が続く間に限られます。
- ハンドラーがインポートする依存関係は同梱しますが、実行時に読み込むファイルは同梱しません。また、Function のバンドルは CommonJS 形式なので、トップレベルで `await` を使う ES モジュールがあるとビルドに失敗します。

### ワークフロー

**Workflow SDK。** Workflow SDK を使用する場合、ワークフローとステップは専用の Function 内で SDK の QuickJS エンジンを使って実行され、Run はホストが指定した World（`createAdapter({ workflowWorldModule })`）に保存されます。SDK のキューからその Function への配送はホストが行い、利用者からのリクエストは届きません。ホストが用意するものについては、[アダプターの README（英語）](packages/adapter/README.md#the-workflow-sdk)を参照してください。

**Cloudflare Workflows** は別途サポートしています。アダプターは分離されたネイティブクラスの成果物を生成し、SDK はスコープ付きのインスタンス操作を提供します。`upwind dev` と `upwind preview` では Miniflare 上で実行できます。ホスト環境での実行とリソース分離は、対応するホストが提供します。[アダプター仕様](packages/adapter/README.md#cloudflare-workflows)（英語）を参照してください。

### Rust Route Handler

[配色パレットのサンプル](examples/next-rust/README.ja.md)では、Rust が HEX カラーを読み取り、5 色の見本をダウンロード可能な SVG で返します。

Upwind では、App Router に `route.rs` を置けます。既定のバンドラーは Turbopack です。Workers 向けの試験的な Webpack ビルドを使う場合は、ルートのランタイムを既定の Node.js にして `next build --webpack` を実行します。例えば、`app/api/hello/[name]/route.rs`（または `src/app` 配下の同じパス）に次の関数を書きます。

```rust
use wasm_bindgen::prelude::*;
use web_sys::{Request, Response};

#[wasm_bindgen]
pub fn get(_request: Request, params: js_sys::Object) -> Result<Response, JsValue> {
    let name = js_sys::Reflect::get(&params, &"name".into())?
        .as_string()
        .unwrap_or_default();
    Response::new_with_opt_str(Some(&format!("Hello, {name}!")))
}
```

単一ファイルのハンドラーは Rust 2024 を使用するため、Rust 1.85 以降が必要です。次の `cargo install --locked` で指定バージョンの wasm-bindgen CLI とその依存クレートをビルドするには、Rust 1.88 以降が必要です。同じルートを再ビルドすると、コンパイル済みの依存クレートを再利用します。Cargo 1.91 以降では、異なるルート間でも依存クレートを共有できます。[Rust 2024](https://blog.rust-lang.org/releases/1.85.0/)・[Cargo のビルドディレクトリ](https://doc.rust-lang.org/cargo/reference/config.html#buildbuild-dir)

ツールをインストールした後、`upwind dev` を実行すると、`/api/hello/Ada` で応答を確認できます。`upwind build` で同じハンドラーを Workers 向けにビルドできます。

```sh
rustup target add wasm32-unknown-unknown
cargo install --locked --version 0.2.130 wasm-bindgen-cli
```

対応するメソッドの関数（`get`、`head`、`options`、`post`、`put`、`patch`、`delete`）だけを公開します。関数は非同期にもでき、Fetch のリクエストと App Router のパラメーターを受け取ります。`HEAD` と `OPTIONS` の既定の応答は Next.js が生成します。アップロードやレスポンスをストリーミングするには、本文の `ReadableStream` をそのまま渡します。上の例は Upwind が用意した固定バージョンの依存を使います。crate を追加する場合はルートと同じ場所に `Cargo.toml` を置き、`[lib]` の `path` に `route.rs`、`crate-type` に `["cdylib"]` を指定し、パッケージまたは workspace の `Cargo.lock` をコミットしてください。

Pages Router の開発サーバーを起動した後で初めて `app/` または `src/app/` を作成した場合は、`next dev` を再起動すると新しいルートにアクセスできます。すでに App Router ディレクトリがある場合は、サーバーの実行中に Rust ルートを追加できます。[Next.js 開発サーバーのルーティング実装](https://github.com/vercel/next.js/blob/v16.5.0/packages/next/src/server/lib/router-utils/setup-dev-bundler.ts#L428-L430)

`next dev` では、別のルートのビルド中でも、`route.rs`、ローカルの Cargo マニフェスト、ビルドスクリプトなどの Cargo ターゲットのソースを保存すると再コンパイルします。失敗したビルドがソースツリーに書き込む場合、自動再試行の回数には上限があります。失敗したビルド中に Cargo のソースが変わり、再試行が16回連続すると、警告を表示して自動再試行を停止します。ビルドが止まってから入力ファイルを保存すると再開します。ビルド成果物は `OUT_DIR` に書き込み、外部の入力は `cargo::rerun-if-changed` で宣言してください。[Cargo のビルドスクリプト](https://doc.rust-lang.org/cargo/reference/build-scripts.html#outputs-of-the-build-script)

追跡中のシンボリックリンクの参照先が変わると、`.upwind/rust-routes/<route>/linked-cargo/` に新しい Cargo キャッシュが作られ、以前のビルドのキャッシュも保持されます。

Upwind が生成したルートエントリーを置き換えたり削除したりすると、以前のファイルは `.upwind/rust-routes/retired/<ルートのディレクトリ>/` に残ります。たとえば `app/api/hello` のファイルは `retired/app/api/hello/` にあり、更新日時順に並べるとエディターで最後に保存した内容を探せます。ファイルシステムの制約でキャッシュにリンクできない場合は、ルートと同じディレクトリに `_upwind-recovery-<uuid>` として残ります。これらのファイルや `.upwind/` を削除する前に、古いエントリーを開いているエディターを閉じ、必要な編集内容を取り出してください。

既存プロジェクトでは、ビルド済みの Wasm と生成されたエントリーを除外するため、次の行を `.gitignore` に追加してください。最後の行は、`route.upwind-rust.js` という名前の App Router ディレクトリを Git の管理対象に残します。

```gitignore
.upwind/
route.upwind-rust.js
!route.upwind-rust.js/
```

Rust ハンドラーはリクエスト時に実行されます。Worker はデプロイ時にコンパイルされた Wasm を受け取り、初回の呼び出しで初期化します。ホストとプロジェクトでルート分割が有効な場合、Rust ルートは専用 Worker に配置され、JavaScript ルートは独立して起動できます。`functions.split: false` を指定すると、両方のルートが同じ Worker で動作します。[Cloudflare Workers の Rust サポート](https://developers.cloudflare.com/workers/languages/rust/)・[Next.js Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)

### Go Route Handler

Next.js `16.5.3`（`16.5.2`、`16.5.1`、`16.5.0`、`16.5.0-rc.5` でも検証済み）と Turbopack で `experimental.goRoutes` を有効にし、`app/**/route.go` を追加します（[Next.js の Go Route Handler 仕様][go-route-ref]）。ビルド環境には Go 1.24 以降を用意し、`next build` の前にアプリの Go 依存モジュールを取得してください。[アイコン生成のサンプル](examples/next-go/README.ja.md)では、入力した文字から Go が PNG を生成します。レスポンスヘッダーで Go のバージョンと実行対象も確認できます。

アダプターは Adapter API の出力から Go ルートを特定し、`GOOS=js GOARCH=wasm` 向けにコンパイルします。middleware と rewrite の適用後、選択されたハンドラーには転送先の URL とリクエスト本文が `net/http` を通じて届き、`http.Flusher` で処理の途中から応答を送れます。Go の実行状態はリクエストごとに独立します。複数の app Worker にルーティングできるホストでは、Go と JavaScript が混在するアプリの Wasm を専用の Worker に配置し、JavaScript のルートが独立して起動できるようにします。

<details>
<summary><b>Go のサーバーとの違い</b></summary>

- **ファイル。** ルートのディレクトリーには Go のソースファイルを置きます。アセンブリとそのヘッダーは別の Go パッケージからインポートし、同梱するファイルには `go:embed` を使ってください。
- **アップロード。** `ParseMultipartForm` はメモリー上限を超えたファイルを、リクエスト専用のメモリー上の `/tmp` に退避できます。この一時ファイルも Worker のメモリーを使います。大きなアップロードを逐次処理するには `MultipartReader` を使ってください。
- **ヘッダー。** Workers では同名のリクエストヘッダーが結合される場合があります。ヘッダーの値は UTF-8 で、受信時に不正なバイト列があると workerd が置換文字（U+FFFD）に変換します。Go のレスポンスヘッダーに不正な UTF-8 が含まれると、ヘッダーを送信する前にエラーになります。
- **アドレス。** Worker には待ち受けソケットがないため、`r.RemoteAddr` は空文字列となり、リクエストコンテキストに TCP のローカルアドレスは入りません。
- **起動。** Go の Wasm ランチャーは引数と環境変数に 8 KiB を確保します。固定の 32 バイトに加え、各環境変数は 8 バイトのポインターと、末尾の NUL を含めて 8 バイト単位に切り上げた `name=value` 文字列を使います。合計が 8,192 バイト以上になると起動時にエラーになります。

</details>

[go-route-ref]: https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/route-go.mdx

### Workers で Go Proxy を実行する

Next.js `16.5.3`（`16.5.2`、`16.5.1`、`16.5.0`、`16.5.0-rc.5`、`16.5.0-rc.6` でも検証済み）で `experimental.goRoutes` を有効にし、
App Router の `app` と同じ階層に `proxy.go` を置きます。プロジェクト直下と `src` に対応します。
Turbopack と Go の要件は Go Route Handler と共通です。Proxy 単独でも Go Route Handler と併用しても動作します。
次の例はアカウントページの応答にヘッダーを付けます。

```go
package proxy

import (
	"net/http"
	"nextjs.org/go/proxy"
)

var Config = proxy.Config{Matcher: []proxy.Matcher{{Source: "/account/:path*"}}}

func Proxy(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("x-account-page", "1")
	proxy.Next(w)
}
```

Next.js 16.5.0 以前では Go SDK のモジュール名が `next/go` のため、`next/go/proxy` をインポートしてください。

Go は専用 Worker で実行します。パスを指定すると、一致するリクエストだけが Go の起動コストを負担します。
Adapter API のルーターの既定動作に従い、パスの大文字・小文字は区別しません。上の例は `/ACCOUNT/settings` にも一致します。
Next.js 16.5.3 の `next start` はパスの大文字・小文字を区別します。
matcher を省略するとすべての対象パスで Proxy が動きます。`Has` や `Missing` がある場合は、
対象パスで小さな JavaScript ハンドラーが条件を評価し、一致時だけ Go を呼びます。
Go Proxy を使わないアプリには従来の Worker と配信経路を使います。

同じクエリキーが複数回現れると、Next.js 16.5.2 以降と同じく（[GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh)）、matcher はすべての値を判定します。
`Has` はいずれかの値が一致すれば成立し、`Missing` はすべての値が一致したときだけキーが存在するとみなします。空の値は一致しません。
クエリを使って認可する場合はパスを matcher に指定し、そのパスへの全リクエストについて Proxy 内で各値を検証してください。

Go Proxy が `Location` ヘッダー付きの `300 Multiple Choices` を返すと、Next.js の Adapter API が生成する
ネイティブ実行ファイルと同じく、レスポンス本文が保持されます。`next start` の Go 転送処理ではこの本文が破棄されます。

Workers は同名のリクエストヘッダーを結合することがあります。Proxy の条件に使うヘッダーで元の値を
区別できない場合は HTTP 400 を返します。例えば、条件に使った `Accept-Language` ヘッダーに
`en-US, en;q=0.9` を指定した場合も該当します。条件に使う Cookie が複数回現れる場合も対象です。Go Route Handler を併用する場合は、
Proxy がスキップされたときも Go Route Handler でこの検査を行います。対象は全ルートを Workers で
実行できるアプリです。ネイティブ Node.js コンテナを必要とするルートとの併用はサポートしていません。
[Next.js の Go Proxy 仕様](https://github.com/vercel/next.js/blob/v16.5.3/docs/01-app/03-api-reference/03-file-conventions/proxy-go.mdx)
・[Cloudflare Headers](https://developers.cloudflare.com/workers/runtime-apis/headers/)

### Python Functions

Next.js のプロジェクトに、Vercel 形式の Python Functions を置けます（実験的）。`api/` の下にある `.py` ファイルのうち、トップレベルで `handler`・`app`・`application` のいずれかを定義するものが、それぞれのパスに応答します。`api/compute.py` は `/api/compute` に、`api/v1/index.py` は `/api/v1` と `/api/v1/index` に応答します。名前が `_` か `.` で始まるファイルとディレクトリーは Vercel と同じく対象外で、3 つのいずれも定義しないファイルは、関数がインポートするモジュールとして扱います。

```python
from http.server import BaseHTTPRequestHandler


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('content-type', 'text/plain')
        self.end_headers()
        self.wfile.write(b'Hello from Python')
```

- **モジュールが定義するものは、Vercel と同じように実行します。** `handler` は `BaseHTTPRequestHandler` のサブクラスで、標準ライブラリーのサーバーと同じように（`__init__`・`setup`・`do_<METHOD>`・`finish`）実行し、対応する `do_<METHOD>` が無いメソッドのリクエストには 501 を返します。`app` と `application` は WSGI か ASGI のアプリケーションで、ASGI の lifespan は最初のリクエストの前に始まります。インポートに失敗したモジュールは 500 を返し、理由をログに書きます。
- **すべての関数が 1 つの環境を共有します。** Python のバージョンは、最も近い `.python-version`、次に最も近い `requires-python`、次に最も近い `Pipfile.lock` が固定したバージョンから決まります。どれも、依存をどのファイルから入れるかにかかわらず、関数のディレクトリーから上へ探します。既定は 3.12 で、3.13 と 3.14 も使えます。依存は、最も近い `pyproject.toml`・`Pipfile.lock`・`Pipfile`・`requirements.txt` から入れます。どちらもすべての関数で一致している必要があり、異なる場合はビルドがどの 2 つが異なるかを示します。
- **プロジェクトのルートが作業ディレクトリーで、モジュールの検索パスの先頭です。** そのため `from api._http import respond` が動きます。関数にはプロジェクトのファイルが同梱されます。`node_modules`、`.next`、ルートの `public`、`.upwind`、バージョン管理、仮想環境、キャッシュ、Node.js のロックファイル、ローカルの `.env.*.local` は除きます。
- **関数には、クライアントが要求した URL が届きます。** `next.config` の headers・redirects・rewrites と middleware は、ほかのルートと同じように適用されます。rewrite の先が関数の場合も、Vercel と同じく元の URL を渡します。アプリの動的ルートが一致するパスでも、関数のパスには関数が応答します（`app/api/[id]/route.ts` と並ぶ `api/report.py`）。これも Vercel と同じです。
- **モジュールは、その関数の最初のリクエストでインポートします。** コールドスタートでは、要求された関数だけをインポートします。
- **Python Functions が無いアプリ**は、これまでどおりにビルドされ、Function にもこの仕組みは含まれません。

関数はコンテナーで動くので、Container に対応したホストが必要です。ビルドはプロジェクトのアーティファクトと、標準ライブラリーだけで書いた小さなサーバーをホストに渡します。ホストはコンテナーを作って依存を入れ、アプリへのリクエストをそこへ送ります。ホストが用意するものは[アダプターの README](packages/adapter/README.md#python-functions)（英語）にあります。`next dev`、`upwind dev`、`upwind preview` では関数を実行しません。`upwind deploy` と `node` ターゲットは、該当パスを応答しないままにせず、関数を含むビルドを拒否します。

まだ対応していないものは、ビルドが拒否します。動的セグメント（`api/users/[id].py`）、`basePath`、静的エクスポート、Next.js のアプリも応答するパスです。1 つのパスに応答する関数が 2 つある場合（`api/x.py` と `api/x/index.py`）と、プロジェクトのファイルを同梱しないディレクトリーにある関数も、名前を示して拒否します。ASGI アプリケーションへの WebSocket のリクエストには応答しません。

**このようなプロジェクトのビルド結果が変わります。** これまでのビルドは `api/*.py` を無視し、該当パスは 404 を返していました。今後は関数を含めてビルドするか、関数を実行できない場合はプロジェクトを拒否します。

## ストレージ

D1 データベース、KV 名前空間、R2 バケットは、アプリ側で設定を追加せずに利用できます。ローカルでは `upwind dev` と `upwind build` がこれらのリソースをアプリに提供し、データを `.upwind/` に保存します。本番環境では、Function がホストから割り当てられたストレージをアプリに提供します。どちらの環境でも、SDK から同じコードでアクセスできます。

```tsx
import db from '@stayingupwind/sdk/db';

export default async function Page() {
  const { results } = await db
    .prepare('select id, title from posts order by id desc')
    .all<{ id: number; title: string }>();

  return (
    <ul>
      {results.map((post) => (
        <li key={post.id}>{post.title}</li>
      ))}
    </ul>
  );
}
```

| import                                       | 説明                                                                |
| -------------------------------------------- | ------------------------------------------------------------------- |
| `import db from '@stayingupwind/sdk/db'`     | プロジェクトの D1 データベース（提供されているのが 1 つだけのとき） |
| `import kv from '@stayingupwind/sdk/kv'`     | プロジェクトの KV 名前空間（同上）                                  |
| `import blob from '@stayingupwind/sdk/blob'` | プロジェクトの R2 バケット（同上）                                  |
| `d1(name)`、`kv(name)`、`blob(name)`         | バインドされた名前で指定するストレージ                              |
| `published()`                                | 利用できるストレージとバインディング名の一覧                        |

- **種類ごとに 1 つなら、名前の指定は不要です。** D1 データベースが 1 つだけの場合、`db` でそのデータベースにアクセスできます。複数ある場合は、利用可能な名前の一覧を含む例外が発生します。`d1('ORDERS')` のように、利用するデータベースを名前で指定してください。
- **SDK にストレージの型が含まれています。** `@cloudflare/workers-types` の `D1Database`、`KVNamespace`、`R2Bucket` を利用するために、プロジェクトの `tsconfig` を変更する必要はありません。
- **プリレンダー中もストレージにアクセスできます。** SDK をインストールしたプロジェクトでは、`upwind build` がプリレンダー中も同じストレージを提供するため、`generateStaticParams` で D1 からスラッグを取得できます。ストレージのディレクトリーを同時に開けるランタイムは 1 つだけなので、プリレンダーにはビルドワーカーを 1 つだけ使います。ただし、プロジェクトが `experimental.cpus` を明示している場合はその値が優先され、ストレージにアクセスするページのプリレンダーは、1 つを除くすべてのワーカーで失敗します。Bun で動かすビルドでは、この設定にかかわらずワーカーは 1 つです。`next build` を直接実行した場合はストレージが提供されず、SDK はその旨をエラーで通知します。
- **ローカルのデータを初期化するには `.upwind/` を削除してください。** ここに保存されるデータはローカル専用で、デプロイ先からは参照されません。

### Durable Objects

ホストに登録した独自の Durable Object クラスも利用できます。アダプターはクラスごとに独立した小さな Worker を生成し、SDK の `durableObject(name)` または `@stayingupwind/sdk/durable-object` でネイティブの名前空間にアクセスできます。クラスのコードは Next.js の Function に追加されません。

- **ローカルの `upwind dev` と `upwind build` では、** ホストから取得した登録情報 `{ name, module, className }` の一覧を JSON 形式で `UPWIND_DURABLE_OBJECTS` に渡してください。SQLite のデータは `.upwind/` に保存され、ソース変更による開発サーバーの再起動後も残ります。起動時にはオブジェクトを生成しません。
- **`definitionRevision`。** ホストが指定している場合は、その値（安全に表現できる正の整数）も登録情報に含めてください。アダプターは公開前の照合用に値をそのまま返し、クラスのコードや名前空間の識別情報には使いません。

クラスとリクエストハンドラーの例は [SDK のガイド](packages/sdk/README.md#durable-objects)（英語）にあります。

### コンテナー

ホストは、Dockerfile または既存のイメージから、オブジェクトの名前空間に Cloudflare Container を割り当てることもできます。クラスでは `ctx.container` または `@cloudflare/containers` を使い、Next.js からは同じ SDK のアクセサーでネイティブの名前空間にアクセスします。配信の経路に中継は増えません。設定はホストが管理します。[アダプター仕様](packages/adapter/README.md#container-enabled-objects)（英語）と[ローカルの Docker の設定](packages/upwind/README.md#local-containers)（英語）を参照してください。

Container に対応したホストでは、実行時にネイティブアドオンを必要とする Next.js の Function を分離することもできます。アダプターは、そのルートを担当する Function だけを Node 用の成果物として生成し、ほかの Function は Workers のまま、既存のエッジキャッシュによる配信も変えません。ホストがバンドルのバージョン 11 と 12 に対応している必要があります。スタンドアロンの CLI では、イメージの自動プロビジョニングにはまだ対応していません。[ネイティブ Function の分類、成果物、制限](docs/native-functions.md)（英語）を参照してください。

### PostgreSQL

**モジュールスコープで 1 度だけ作るクライアントが、Node.js と同じように動きます。** Workers では、接続はそれを開いたリクエストに属します。プールした接続に次のリクエストが届くと、"Cannot perform I/O on behalf of a different request" で失敗します。`postgres`（postgres.js 3.x）と `pg` の `Pool` については、Function がリクエストごとに専用のクライアントを、コードが渡したオプションから作って使います。そのため、これらのドライバーが文書化しているモジュールスコープのクライアントは、そのままで動きます。

```ts
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

export const db = drizzle(postgres(process.env.DATABASE_URL!, { max: 5 }));
```

- **接続はリクエストごとに専用です。** クエリ、トランザクション、応答後に `after()` が実行する処理は、そのリクエストの接続を使います。接続はリクエストの終了とともに閉じます。postgres.js が最初の接続でデータベースから取得した型の情報は、後のリクエストでも再利用し、取得し直しません。ただし、`sql.reserve()` を呼んだリクエストでは、その後に開く接続のたびに配列型の情報を取得し直します。
- **リクエストの外**（モジュールの評価中や Durable Object の中）と、クライアントを作ったリクエストの中では、コードが作ったクライアントをそのまま使います。
- **ドライバーは Workers 向けのビルドを使います。** postgres.js は Workers 向けに公開されているビルド（`cloudflare:sockets` を使うもの）を使い、`pg` には Workers で読み込むソケットのモジュールを渡します。Drizzle など、どちらかのドライバーの上に作られたライブラリーは変更なしで動きます。
- **postgres.js は Node.js と同じように動きます。** `PGHOST`・`PGUSER`・`PGPASSWORD` など libpq の環境変数を Function の環境から読みます。`sslmode=prefer` の接続は、サーバーが TLS を断れば TLS なしで続けます。`sql.reserve()` は専用の接続を得ます。クライアントから取り出したメソッド（`const { unsafe } = sql`）も、リクエストの接続を使います。クライアントにあるクラス（`sql.PostgresError`）は、そのまま `new` や継承に使えます。
- **`postgres` をサーバーのチャンクから外します**（`serverExternalPackages`）。Next.js が `pg` に対して既にしているのと同じです。こうすると、ビルドが解決する `postgres` を、ワークスペースのパッケージが持つものも含めて、それぞれ Function が同梱します。ただし、プロジェクトが `transpilePackages` に挙げている場合は外しません。`next build --webpack` では、Next.js がチャンクから外すのは、プロジェクト自身のディレクトリーから同じものに解決できるパッケージだけです。ワークスペースのパッケージからしか解決できないものはチャンクに含まれ、そのクライアントはリクエストごとに分けられません。
- **自分で接続する `pg` の `Client`** は、そのままです。
- **postgres.js 4.x は、そのままです。** 4.x はデータベースの型の情報をクライアントごとに持つため、リクエストごとに作るクライアントには、Drizzle などの ORM がコードのクライアントに設定したパーサーが届きません。解決したとおりにバンドルするので、モジュールスコープで作ったクライアントでは上のエラーが起きます。クライアントはリクエストの中で作ってください。
- **接続はリクエストごとに開きます。** 接続数に上限があるデータベースに多くのリクエストが同時に届く場合は、コネクションプーラーを経由させてください。

これは Cloudflare 向けにビルドした Function だけで行います。`next dev`、`next build` のプリレンダー、Node.js の Function では、ドライバーをそのまま使います。

### Redis

**`redis`（node-redis）が文書化している 1 つだけのクライアントも動きます。** モジュールスコープで作って 1 度だけ接続し、すべてのリクエストで使い回すものです。Function は、コードが渡したオプションから、リクエストごとに専用の接続を作って使います。

```ts
import { createClient } from 'redis';

const client = createClient({ url: process.env.REDIS_URL });
client.on('error', (error) => console.error('Redis:', error));

export async function redis() {
  if (!client.isOpen) await client.connect();
  return client;
}
```

- **接続はリクエストごとに専用です。** リクエストが最初にクライアントを使うときに開き、リクエストと `after()` の処理が終わると閉じます。
- **コードから見ると、クライアントは 1 つのままです。** `connect()`、`close()`、`select()`、リスナーの登録、独自のメソッドの追加は、以降のリクエストにも引き継がれます。
- **Redis が止まっていても、アプリは応答を続けられます。** 止まっていることも、復旧したことも、`client.isReady` でわかります。
- **`createClient` と `createClientPool` で作るものが対象です。** `redis` 4.1 以降と、`@keyv/redis` などが使う `@redis/client` に対応しています。
- **クラスターとセンチネルは、そのままです。** リクエストの中で作ってください。
- **`redis` と `@redis/client` をサーバーのチャンクから外します。** 条件は `postgres` と同じです。

## 定期実行

```ts
// upwind.config.ts（next.config.ts の隣に置く）
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

アダプターは、`next.config` と同じディレクトリーで `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` をこの順に探します。読み込むのは最初に見つかったファイルだけで、複数のファイルを統合することはありません。`crons` を宣言済みの `vercel.json` も使えます。スケジュールはすべて [Vercel の 5 フィールド cron 形式](https://vercel.com/docs/schedules/cron-jobs)（UTC、`@daily` は不可）で検証します。無効なスケジュールが 1 つでもあれば、ファイル名を示してビルドを失敗させます。検証に通ったジョブは、ホストがスケジュールを実行できるようバンドルに含めます。

- **Cloudflare では、** `upwind deploy` がエッジ Worker の [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) にスケジュールを設定します。発火ごとに、設定したパスへ GET を送り、`x-vercel-cron-schedule` ヘッダーを付けます。`deploy.secrets` に `CRON_SECRET` が含まれ、デプロイ環境に値がある場合、またはいずれかの `--env-file` で設定されている場合は、`Authorization: Bearer <CRON_SECRET>` も付けます。トリガーの変更が反映されるまで最大 15 分かかることがあります。
- **ローカルでは、** `upwind preview --crons` を指定すると、配信中にビルドのスケジュールを実行します。プレビューでは既定で実行しません。
- **ほかの環境では、** ホスト独自のスケジューラーが必要です。ネイティブ Node.js ターゲットは cron ジョブに対応していません。

## パッケージ

| パッケージ                                   | バージョン                                                                                                                                                 | 説明                                                                                              |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [`upwind`](packages/upwind)                  | [![upwind](https://img.shields.io/npm/v/upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/upwind)                                                 | 開発、ビルド、プレビュー、ネイティブ Node.js 実行、Cloudflare デプロイ管理を行う CLI              |
| [`create-upwind`](packages/create-upwind)    | [![create-upwind](https://img.shields.io/npm/v/create-upwind?label=&color=0a0a0a)](https://www.npmjs.com/package/create-upwind)                            | `pnpm create upwind` コマンドとアプリのひな形                                                     |
| [`@stayingupwind/adapter`](packages/adapter) | [![@stayingupwind/adapter](https://img.shields.io/npm/v/@stayingupwind/adapter?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/adapter) | `next build` で動作し、バンドルとアプリの配信に使う Function を生成                               |
| [`@stayingupwind/runtime`](packages/runtime) | [![@stayingupwind/runtime](https://img.shields.io/npm/v/@stayingupwind/runtime?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/runtime) | デプロイ先の Function で動作するコード。アダプターが組み込むため、手動インストールは不要          |
| [`@stayingupwind/core`](packages/core)       | [![@stayingupwind/core](https://img.shields.io/npm/v/@stayingupwind/core?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/core)          | バンドルのスキーマ、キャッシュの用語、リクエストの分類、エッジと Function 間のプロトコルを定義    |
| [`@stayingupwind/sdk`](packages/sdk)         | [![@stayingupwind/sdk](https://img.shields.io/npm/v/@stayingupwind/sdk?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/sdk)             | アプリに割り当てられた D1、KV、R2 に追加設定なしでアクセス                                        |
| [`@stayingupwind/auth`](packages/auth)       | [![@stayingupwind/auth](https://img.shields.io/npm/v/@stayingupwind/auth?label=&color=0a0a0a)](https://www.npmjs.com/package/@stayingupwind/auth)          | Better Auth を追加設定なしで利用可能。開発時に OAuth プロバイダーがなければ Upwind が代わりに応答 |

アプリの基本の依存パッケージは `upwind` と `@stayingupwind/adapter` です。ストレージにアクセスする場合は SDK、サインイン機能を使う場合は auth も追加します。すべてのパッケージは同じバージョンで公開されます。`create-upwind` は、新規プロジェクトの依存パッケージとして、この 2 つに自身のバージョンを下限とする範囲（`^x.y.z`）を指定します。これにより、プロジェクトの作成と実行に使うツールが同じリリースを基準に揃います。

## 対応する Next.js

公開済みのリリースは **Next.js 16.2 以降の 16 系** に対応しています（冒頭の Next.js バッジには、npm から取得した対応範囲を表示しています）。Next.js 16.2 で Adapter API が安定版になりました。それより前のバージョンには仕様の異なる実験的なフックしかないため、対応には別のアダプターが必要です。

Adapter API だけでは対応できない箇所には、アダプターが Next.js の出力にパッチを当てます。パッチは [`packages/adapter/src/patches/`](packages/adapter/src/patches) にあります。バージョン番号だけで判断せず、実際の Next.js を使ってすべてのパッチを検証しています。

| 検査                        | いつ                                          | 何を確かめるか                                                                                                  |
| --------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm check:patches`        | すべてのプルリクエスト                        | Next.js の公開パッケージへのパッチが、このリポジトリーがビルドに使う Next.js で、狙った箇所を今も見つけられるか |
| `pnpm check:patches:range`  | 毎日                                          | 同じことを、対応範囲のすべてのリリースについて                                                                  |
| `pnpm check:matrix`         | 毎日（対応範囲の最古・最新リリースと canary） | [フィクスチャー](fixtures)で実際に `next build` を実行。ビルド成果物に対するパッチも検証                        |
| `pnpm check:patches:canary` | 毎日（失敗は許容）                            | canary 版で次の Next.js の変更を早期に確認（毎日のマトリクスでも canary をビルド）                              |

## よくある質問

<details>
<summary><b><code>next dev</code> や <code>next build</code> は引き続き使えますか？</b></summary>

使えます。Upwind はプロジェクトにインストールされた Next.js を使います。`next.config` に `adapterPath` を設定していれば、`next build` を直接実行しても `upwind build` と同じバンドルを生成できます。ただし、`upwind build` が環境変数で指定するランタイムキャッシュ（[キャッシュ](#キャッシュ)を参照）と、プリレンダー中にストレージにアクセスするページ（[ストレージ](#ストレージ)を参照）では動作が異なります。`next dev` を直接実行した場合も通常どおりアプリを配信しますが、`/__upwind` は利用できません。

</details>

<details>
<summary><b><code>start</code> スクリプトがないのはなぜですか？</b></summary>

既定の Cloudflare デプロイでは、エッジの後ろの Function が配信するため起動スクリプトは不要です。そのバンドルを手元で動かすには、`pnpm build` の後に `pnpm preview`（`upwind preview`）を使います。Node.js で配信する場合は、`upwind build --target=node` でビルドし、`"start": "upwind start"` を追加して実行できます。

</details>

<details>
<summary><b><code>/__upwind</code> にアクセスできるのは誰ですか？</b></summary>

Upwind の開発サーバーは、`/__upwind` へのリクエストを次の 4 つのルールに従って処理します。

- `GET` と `HEAD` のみ受け付けます。
- `access-control-allow-origin` ヘッダーを付けないため、別のオリジンからリクエストを送信できても、レスポンスは読み取れません。
- `cache-control: no-store` を返します。
- リクエストに含まれるホスト名がすべて、IP アドレス、`localhost`、`*.localhost`、または `--hostname` で指定した名前のいずれかに該当する場合にのみ応答します。そのため、ページが DNS リバインディングで同一オリジンを装っても、ディスク上のプロジェクトの場所を読み取ることはできません。

`upwind dev` は、`--hostname` を指定しない限り `127.0.0.1` で待ち受けるので、接続できるのはこのマシンだけです。ほかのインターフェースで待ち受けさせると、このポートに接続できるユーザーは、`projectDir` を含むレスポンスを読み取れます。

</details>

<details>
<summary><b>新しいプロジェクトに <code>AGENTS.md</code> があるのはなぜですか？</b></summary>

Next.js が用意した内容をそのまま使っています。このファイルは、コーディングエージェントに対し、プロジェクトの Next.js が学習済みのバージョンより新しいことを伝え、コードを書く前に `node_modules/next/dist/docs/` のドキュメントを読むよう案内します。`create-upwind` は `create-next-app` と同様にこのファイルを生成します。Next.js 16.4 と同じく生成するのは `AGENTS.md` だけで、それより前のリリースでは `CLAUDE.md` も生成していました。その後は `upwind dev` が、プロジェクトの Next.js を使って、その `next dev` とまったく同じように内容を最新に保ちます。Next.js 16.3 と 16.4 ではコーディングエージェントが実行したときに、16.5 以降は実行のたびに更新されます。16.5 からは、Next.js が表示するアップグレードの案内に従うようエージェントに求める 2 つ目のブロックも追加されます。

`--no-agents-md` を指定するとプロジェクト作成時には含まれませんが、`next dev` が生成する場面では `upwind dev` も生成します。16.5 以降は初回の実行時、それより前はエージェントによる初回の実行時です。生成を無効にするには、`next.config` で `agentRules: false` を、16.5 以降のアップグレードのブロックについては `experimental.agentUpgrade: false` を設定してください。どちらも `upwind dev` と `next dev` の両方に適用されます。

</details>

## テレメトリー

`upwind` と `create-upwind` は、匿名の利用データを PostHog に送信します。送るのは、どのコマンドが実行されたか、どれだけ時間がかかったか、成功したか、そしてどのようなマシンとプロジェクトで実行されたかで、コードの中身やあなた・プロジェクトを特定できる情報は一切送りません。`upwind telemetry disable`、`UPWIND_TELEMETRY_DISABLED=1`、`DO_NOT_TRACK=1` のいずれかで無効にできます。`UPWIND_TELEMETRY_DEBUG=1` を付けると、実際に送られる内容を送信せずに表示します。収集する項目の一覧は [docs/telemetry.md](docs/telemetry.md) にあります。

## コントリビュート

Issue での報告や質問、プルリクエストを歓迎します。途中段階の提案でも構いません。リポジトリーの構成、コーディングスタイル、リリース手順は [CONTRIBUTING.md](CONTRIBUTING.md)（英語）を参照してください。

| 使える時間       | いちばん助かること                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5 分**         | [アダプターの入力仕様](packages/adapter/README.md)（英語）を読み、誤りや抜け、アプリで使っているのに記載されていない機能があれば、[Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。 |
| **午後いっぱい** | エラーメッセージの改善、コードが防ぐ具体的な問題を説明するコメント、ドキュメントの修正など、小さなプルリクエストを歓迎します。                                                                                |
| **継続的に**     | アプリで使っている機能のうち、Upwind ではまだ配信できないものがあれば教えてください。                                                                                                                         |

Node 26（このリポジトリーでは 26.15.1）が必要です。Corepack が、リポジトリーで指定したバージョンの pnpm を取得します。

```bash
npm install -g corepack@latest
corepack enable        # マシンごとに 1 度だけ。Node 26 では Corepack を別途インストールする
git clone https://github.com/arkorlab/upwind.git
cd upwind
pnpm install

pnpm build
pnpm typecheck
pnpm lint
pnpm format
pnpm knip
pnpm check:patches
pnpm check:deploy-tests
pnpm check:agent-rules
```

これはローカルで実行できる事前確認の一例で、CI の実行順そのものではありません。CI では lint と Vitest を複数の shard に分け、デプロイ契約のチェックも複数のジョブに分けて実行します。また、用語、Durable Objects、Cloudflare Workflows、AI のチェックも行います。Next.js の対応範囲とフィクスチャーのマトリクスは、別の毎日実行ワークフローで確認します。CI は lint に 8 GB のヒープを割り当てるため（`NODE_OPTIONS=--max-old-space-size=8192`）、ローカルでも同じ設定が必要になることがあります。

**セキュリティーの問題を見つけたら**、公開の Issue は作成せず、[SECURITY.md](SECURITY.md)（英語）の手順に従って報告してください。

<a href="https://github.com/arkorlab/upwind/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=arkorlab/upwind" alt="Upwind のコントリビューター">
</a>

## ライセンス

[MIT ライセンス](LICENSE-MIT)と [Apache License, Version 2.0](LICENSE-APACHE) のどちらかを選んで利用できます。Next.js から取り込んでいるものと、その条件は [NOTICE](NOTICE) にあります。

<div align="center">

<a href="https://www.arkor.dev/ja"><img src=".github/assets/oddphin.png" width="38" height="38" alt="Arkor"></a>

<sub><a href="https://www.arkor.dev/ja">Arkor</a> とコントリビューターが作っています · <a href="#upwind">トップへ戻る ↑</a></sub>

</div>
