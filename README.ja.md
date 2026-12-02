<div align="center">

<!-- Once www.stayingupwind.com is served, link the logo to its /ja page and add it to the links below. -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
  <img src=".github/assets/logo-light.svg" alt="upwind" width="88" height="88">
</picture>

# upwind

**Next.js のデプロイ用バンドルを生成するアダプターと、アプリを配信するランタイム。**

いつもの `next build` で、ホストにデプロイできるバンドルを 1 つ生成します。バンドルには、ルーティングテーブル、内容のハッシュを名前にしたプリレンダー済みの出力と静的ファイル、アプリのコードを実行する Function が含まれます。アプリは通常の Next.js のままです。

[![npm の upwind](https://img.shields.io/npm/v/upwind?logo=npm&label=upwind&color=cb3837)](https://www.npmjs.com/package/upwind)
[![Next.js](https://img.shields.io/npm/dependency-version/@stayingupwind/adapter/peer/next?logo=nextdotjs&label=Next.js&color=000000)](#-対応する-nextjs)
[![Node.js](https://img.shields.io/node/v/upwind?logo=nodedotjs&logoColor=white&label=Node.js&color=5fa04e)](https://nodejs.org/ja)
[![ライセンス: MIT OR Apache-2.0](https://img.shields.io/badge/%E3%83%A9%E3%82%A4%E3%82%BB%E3%83%B3%E3%82%B9-MIT_OR_Apache--2.0-blue)](#-ライセンス)
<br>
[![CI](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/ci.yaml?branch=main&label=CI&logo=githubactions&logoColor=white)](https://github.com/arkorlab/upwind/actions/workflows/ci.yaml)
[![Next.js マトリクス](https://img.shields.io/github/actions/workflow/status/arkorlab/upwind/next-matrix.yaml?branch=main&label=Next.js%20matrix&logo=nextdotjs)](https://github.com/arkorlab/upwind/actions/workflows/next-matrix.yaml)
[![npm provenance](https://img.shields.io/badge/npm-provenance-2ea44f?logo=npm)](https://www.npmjs.com/package/upwind#provenance)
[![状態: 1.0 リリース前](https://img.shields.io/badge/%E7%8A%B6%E6%85%8B-1.0_%E3%83%AA%E3%83%AA%E3%83%BC%E3%82%B9%E5%89%8D-orange)](#status)
[![PR 歓迎](https://img.shields.io/badge/PR-%E6%AD%93%E8%BF%8E-brightgreen)](CONTRIBUTING.md)

[クイックスタート](#-クイックスタート) · [なぜ upwind なのか](#-なぜ-upwind-なのか) · [Next.js との違い](#-nextjs-単体との違い) · [パッケージ](#-パッケージ) · [よくある質問](#-よくある質問) · [コントリビュート](#-コントリビュート)

[English](README.md) · **日本語**

</div>

<a id="status"></a>

> [!IMPORTANT]
> **upwind は 1.0 リリース前です。** デプロイ用バンドルには独自のバージョンがあり、形式が安定するまでは変更されることがあります。どのリリースにも、直前のマイナーバージョンとの互換レイヤーは含まれません。開発チームが把握していないビルドの事例が、特に参考になります。アプリで使っている機能のうち、upwind ではまだ配信できないものがあれば、[教えてください](https://github.com/arkorlab/upwind/issues/new)。

## ✨ upwind とは

upwind は Next.js アプリのビルドをデプロイ用バンドルにまとめ、開発時には Next.js の開発サーバーの前でリクエストを受け付けます。CLI からはバンドルのローカルプレビューや Cloudflare へのデプロイ、ネイティブ Node.js 向けのビルドと実行もできます。開発時は開発サーバーと同じポートで待ち受け、`/__upwind` には直接応答し、それ以外のリクエストを Next.js に渡します。

<table>
<tr>
<td width="33%" valign="top">

**🔨 `upwind build`**

Next.js の [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) で upwind のアダプターを使う以外は、通常の `next build` と同じです。`bundle.json`、内容のハッシュで識別するプリレンダー済みの出力と静的ファイルの blob、アプリを配信する Function（`app` と、`proxy.ts` または `middleware.ts` があれば `middleware`）を 1 つのディレクトリーに書き出します。

</td>
<td width="33%" valign="top">

**🚪 `upwind dev`**

upwind がリクエストを受け付け、`/__upwind` には直接応答します。本番環境でエッジがプラットフォーム用のパスを処理するのと同じ役割です。それ以外のリクエストは Next.js の開発サーバーに渡すので、Turbopack、HMR、エラーオーバーレイはそのまま使えます。

</td>
<td width="33%" valign="top">

**🌱 `pnpm create upwind`**

Tailwind 4 を導入し、upwind の開発・ビルドコマンドを設定した Next.js 16 アプリを作成します。依存パッケージのインストールと最初のコミットまで行います。テンプレートは 1 種類で、入力が必要なのは作成先だけです。

</td>
</tr>
</table>

```mermaid
flowchart TB
  subgraph build ["upwind build · 手元のマシンや CI で"]
    direction LR
    app["Next.js アプリ"] --> nb["next build · Turbopack"]
    nb -- "Adapter API" --> ad["@stayingupwind/adapter"]
  end

  subgraph bundle [".arkor/ · 1 つのディレクトリー"]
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
  bundle -- "upwind deploy またはホストがアップロード" --> serve
```

> [!NOTE]
> **upwind は Cloudflare へのデプロイも行います。** `upwind deploy` はアプリをビルドして `.arkor/` を自分が管理する Cloudflare アカウントにアップロードし、エッジを Function の前段に、ランタイムキャッシュを背後に配置します。新しいデプロイが応答できることを確認してから切り替えます。`upwind preview` は同じ構成でローカルに配信し、デプロイは行いません。`upwind deployments` でデプロイ一覧を確認でき、`upwind rollback` で以前のデプロイに戻し、`upwind destroy` で `deploy` が作成したものを削除できます。カスタムドメインの関連付けは自分で行います。[upwind の README](packages/upwind/README.md#upwind-deploy)を参照してください。
>
> Cloudflare 以外でも、ホストがこのバンドルを受け入れ、必要なエッジと Function を実装すればデプロイできます。ホストが実装する契約（バンドルのスキーマ、エッジが読むマニフェスト、エッジと Function 間の `x-arkor-*` ヘッダー）は [`@stayingupwind/core`](packages/core) で定義しています。

## 🎯 だれのためのものか

- **既存のアプリを移植せずにデプロイ用バンドルを作りたい Next.js のチーム。** App Router、Pages Router のどちらでも、Partial Prerendering、`"use cache"`、Server Actions、`next/image`、`next/og`、WebAssembly を使ったアプリを通常の `next build` でビルドし、ホストから配信できます。
- **確認や保管がしやすいビルド成果物が必要なチーム。** CI の成果物は 1 つのディレクトリーにまとまります。内容を確認したり、差分を取ったり、保管したりでき、`upwind deploy` で Cloudflare に、または別のホストでデプロイできます。
- **Next.js アプリの配信基盤を開発するチーム。** バンドルにはバージョン付きのスキーマがあり、エッジと Function 間の通信には `x-arkor-*` ヘッダーを使います。Function は [`@stayingupwind/runtime`](packages/runtime) を組み込んで生成されます。`.next/` の内部構造を調べる必要はありません。

<details>
<summary><b>まだ向いていないケース</b></summary>

- **webpack でビルドしている場合。** webpack には対応していません。[配信できるもの](#-配信できるもの)を参照してください。
- **自分が管理する Cloudflare アカウント以外にデプロイする場合。** `upwind deploy` はそのアカウントを対象とし、宣言した cron ジョブをサポートします。カスタムドメインの関連付けは自分で行います。それ以外のホストでは、バンドルを受け取ってスケジュール実行を提供するホストが必要です。上の注記を参照してください。
- **1.0 相当の安定性が必要な場合。** [リリース状況についての注記](#status)を参照してください。

</details>

## 🚀 クイックスタート

**Node.js 24.10** 以降が必要です。以下では pnpm を使いますが、`create-upwind` は npm、Yarn、Bun でも利用できます。

```bash
pnpm create upwind my-app
cd my-app
pnpm dev
```

```console
  upwind 0.4.0 dev
  - Local:     http://localhost:3000
  - Internal:  http://localhost:3000/__upwind

  ✓ Next.js 16.4.6 ready in 1127ms
```

<http://localhost:3000> を開いて、`app/page.tsx` を編集してみてください。通常の Next.js の開発サーバーと同じように動作します。デプロイ用バンドルを生成するには、次のコマンドを実行してください。

```bash
pnpm build   # upwind build: アダプターを指定して next build を実行し、バンドルを生成
```

エッジとランタイムキャッシュを組み合わせた、デプロイ先と同じ構成でバンドルをローカル実行するには、次のコマンドを使います。

```bash
pnpm preview   # upwind preview: ビルド済みのバンドルを http://localhost:3000 で配信（再ビルドはしない）
```

> [!TIP]
> <http://localhost:3000/__upwind> で、実行中の `upwind dev` の情報（各バージョン、待ち受けアドレス、プロジェクトのディレクトリー、使用するアダプター）を確認できます。`/__upwind/health` は Next.js の準備ができると `200`、それまでは `503` を返します。サーバーの起動を待つスクリプトなどに利用できます。

<details>
<summary><b>npm、Yarn、Bun を使う場合</b></summary>

```bash
npm create upwind@latest my-app
yarn create upwind my-app
bun create upwind my-app
```

依存パッケージは、`create upwind` を実行したパッケージマネージャーでインストールされます。別のものを使うなら `--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun` のいずれかを付けてください。`--skip-install` はアプリを書き出すだけで何もインストールせず、`--no-git` は最初のコミットを作りません。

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
├── postcss.config.mjs
├── tsconfig.json
└── README.md
```

`next`、`react`、`react-dom` はアプリの依存パッケージです。`upwind` と `@stayingupwind/adapter` には、`create-upwind` と同じバージョンが指定されます。ESLint、`src/`、コンポーネントライブラリーは含まれません（構成は `create-next-app --empty` と同じです）。`start` スクリプトを含めていない理由は、[よくある質問](#-よくある質問)を参照してください。

</details>

### 既存のアプリに入れる

[対応範囲](#-対応する-nextjs)の Next.js を使い、Turbopack でビルドしていることが前提です。

1. CLI とアダプターをインストールします。

   ```bash
   pnpm add -D upwind @stayingupwind/adapter
   ```

2. `dev` と `build` のスクリプトを upwind のコマンドに置き換えます。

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

   CommonJS の `next.config.js` なら、`require.resolve('@stayingupwind/adapter')` で同じことができます。同じアプリを Vercel にもデプロイするなら、`adapterPath` は環境変数 `VERCEL` が設定されていないときだけ指定してください。`next.config` で指定したアダプターは、Vercel 上のビルドでも使われてしまうからです。条件付きの書き方は [upwind の README](packages/upwind/README.md#on-vercel)（英語）にあります。

最後に、ビルドが書き出す `.arkor/` と、ローカルのストレージが置かれる `.upwind/` を `.gitignore` に加えてください。

### Node.js ネイティブで実行する

```bash
pnpm upwind build --target=node
pnpm upwind start --port 3000
```

Node をターゲットに指定してビルドすると、サーバー、依存関係の追跡で特定したパッケージ、静的ファイル、単一プロセス用の
永続キャッシュを `.arkor/node/` に出力します。Cloudflare アカウント、Miniflare、workerd は不要です。
既定のビルドと Cloudflare へのデプロイは引き続き Workers を使用します。

`.arkor/node/` を別の場所に移動し、その中で `node server.mjs` を実行して起動することもできます。
ネイティブアドオンは、ビルド時の OS とアーキテクチャーに対応するものが含まれます。
プロキシー経由で公開する場合は、`upwind start --origin https://app.example --cache-dir /var/lib/upwind` のように
公開オリジンと永続キャッシュの保存先を指定してください。クライアントが送信した転送ヘッダーは信頼しません。
詳細は [Node サーバーのオプションと対応範囲](packages/upwind/README.md#native-nodejs)（英語）を参照してください。

### Workers で Go Route Handler を実行する

Next.js `16.5.0-rc.5` と Turbopack で `experimental.goRoutes` を有効にし、
`app/**/route.go` を追加します。ビルド環境には Go 1.24 以降を用意し、
`next build` の前にアプリの Go 依存モジュールを取得してください。[Next.js の Go Route Handler 仕様][go-route-ref]

[アイコン生成のサンプル](examples/next-go/README.ja.md)では、入力した文字から Go が PNG を生成します。
レスポンスヘッダーで Go のバージョンと実行対象も確認できます。

アダプターは Adapter API の出力から Go ルートを特定し、`GOOS=js GOARCH=wasm` 向けにコンパイルします。
複数の app Worker にルーティングできるホストでは、Go と JavaScript が混在するアプリの Wasm を専用 Worker に配置し、
JavaScript ルートが独立して起動できるようにします。middleware と rewrite の適用後、
選択されたハンドラーには転送先の URL とリクエスト本文が `net/http` を通じて届きます。
`http.Flusher` で処理の途中から応答を送れます。Go の実行状態はリクエストごとに独立します。
ルートのディレクトリには Go ソースを置き、アセンブリとそのヘッダーは別の Go パッケージからインポートしてください。
同梱ファイルには `go:embed` を使ってください。
`ParseMultipartForm` はメモリ上限を超えたファイルをリクエスト専用の `/tmp` に退避できます。
この一時ファイルも Worker のメモリを使います。大きなアップロードを逐次処理するには
`MultipartReader` を使ってください。

Workers では同名のリクエストヘッダーが結合される場合があります。ヘッダーの値は UTF-8 で、
受信時に不正なバイト列があると workerd が置換文字（U+FFFD）に変換します。
Go のレスポンスヘッダーに不正な UTF-8 が含まれると、ヘッダーを送信する前にエラーになります。
Worker には待ち受けソケットがないため、`r.RemoteAddr` は空文字列となり、
リクエストコンテキストに TCP のローカルアドレスは入りません。

Go の Wasm ランチャーは引数と環境変数に 8 KiB を確保します。
固定の 32 バイトに加え、各環境変数は 8 バイトのポインターと、
末尾の NUL を含めて 8 バイト単位に切り上げた `name=value` 文字列を使います。
合計が 8,192 バイト以上になると起動時にエラーになります。

[go-route-ref]: https://github.com/vercel/next.js/blob/v16.5.0-rc.5/docs/01-app/03-api-reference/03-file-conventions/route-go.mdx

## 💡 なぜ upwind なのか

<table>
<tr>
<td width="50%" valign="top">

**🧩 プロジェクトの Next.js をそのまま利用。** upwind は Next.js のフォークでも、Next.js を独自の API で包むものでもありません。アダプターは Next.js の安定版 Adapter API を使い、`upwind dev` はプロジェクトの Next.js を同じプロセス内で動かします。ページから upwind をインポートする必要はありません。

</td>
<td width="50%" valign="top">

**🔒 ビルドにアカウントも認証情報も不要。** アダプターはバンドルを書き出すあいだ、どのサービスとも通信しません。

</td>
</tr>
<tr>
<td valign="top">

**📦 変更されたファイルだけをアップロード。** プリレンダー済みのシェルと静的ファイルはすべて、内容のハッシュを名前にした blob です。内容が変わっていないファイルはデプロイしても同じ名前になるため、ホストが再アップロードする必要はありません。

</td>
<td valign="top">

**⚡ Partial Prerendering のシェルをストレージから配信。** エッジがルートのプリレンダー済みシェルをすぐに配信し、Function はリクエスト時にレンダリングする動的な部分だけを送信します。同じシェルを 2 度送ることはありません。

</td>
</tr>
<tr>
<td valign="top">

**🚦 アプリを起動せずに実行できる middleware。** `proxy.ts` は独立した小さな Function としてもビルドされるため、エッジがアプリより先に実行できます。リダイレクトやレスポンスの返却、ストレージ上のファイルへの rewrite だけで処理できる場合は、アプリを起動しません。

</td>
<td valign="top">

**🧮 WebAssembly のコンパイルは 1 度だけ。** `.wasm` はアップロード時にコンパイルするモジュールとして送られます。アプリの新しいインスタンスでも、最初のリクエストでコンパイルし直す必要はありません。

</td>
</tr>
<tr>
<td valign="top">

**🛑 問題をビルド時に検出。** すべての Function を検査し、サイズ上限の超過、デプロイ先で利用できると確認できないインポート、バンドルに残った `vm` の呼び出し、バンドラーが追跡できない読み込みがないかを確認します。問題があれば、アップロード前にビルドを失敗させ、理由を表示します。

</td>
<td valign="top">

**🔭 毎日、対応する Next.js で検証。** Adapter API だけでは対応できない箇所には、アダプターが Next.js の出力にパッチを当てます。対応範囲の最も古いリリースから canary まで、実際の Next.js に対してパッチを毎日検証しています。[対応する Next.js を参照](#-対応する-nextjs)してください。

</td>
</tr>
<tr>
<td valign="top">

**🩺 アプリの起動前でも応答。** `/__upwind` には upwind が直接応答するため、アプリのコンパイル中やコンパイルに失敗した場合でも利用できます。

</td>
<td valign="top">

**🔏 検証可能なリリース。** すべてのリリースを CI で `main` 上の署名付きタグから公開し、各パッケージに npm の provenance を付与しています。

</td>
</tr>
<tr>
<td valign="top">

**💾 設定のいらないストレージ**<br>
D1 データベース、KV 名前空間、R2 バケットを、デプロイ先と同じランタイムでローカルでも利用できます。たとえば、`import db from '@stayingupwind/sdk/db'` で D1 にアクセスできます。[ストレージの詳細](#-ストレージ)を参照してください。

</td>
<td valign="top">

**🤖 コーディングエージェントに対応**<br>
新しいプロジェクトには Next.js 自身の `AGENTS.md` が入り、`next dev` と同じように最新の状態に保たれます。[詳しくは FAQ へ](#-よくある質問)。

</td>
</tr>
</table>

## 🆚 Next.js 単体との違い

**upwind は、プロジェクトの Next.js を置き換えずに利用します。** Next.js を同梱せず、`upwind dev` と `upwind build` はプロジェクトにインストールされた Next.js を使います。インストールされていなければ実行できません。変わるのは、開発時のリクエストの受け付け方と、本番用のビルド成果物です。

|                                               | Next.js 単体                                       | upwind と組み合わせた Next.js                                                                                                                                                                                                                                      |
| --------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **アプリのコード**                            | App Router、Pages Router、`next.config`            | **変更は不要です。** [対応していないもの](#-配信できるもの)を除けば、移植や upwind からのインポートは不要です                                                                                                                                                      |
| **開発**                                      | `next dev`                                         | `upwind dev`: 開発サーバーは同じプロセスで動作し、`/__upwind` には upwind が直接応答します                                                                                                                                                                         |
| **ビルド**                                    | `next build` → `.next/`                            | `upwind build`: 通常の `next build` を実行し、アダプターが `.arkor/` も生成します                                                                                                                                                                                  |
| **本番**                                      | `next start`: 常駐する 1 つの Node.js サーバー     | 独自のサーバーは不要です。ホストのエッジの背後で `app` Function が動作し、proxy があれば `middleware` Function も動作します。アプリが 1 つの Function に収まらず、ホストが分割する場合は、ルート間で共有するコードに基づいて分割します                             |
| **静的ファイルとプリレンダー**                | そのサーバーが配信                                 | エッジが、内容のハッシュを名前にした blob をストレージから配信                                                                                                                                                                                                     |
| **Partial Prerendering**                      | サーバーがシェルを送り、続けて残りをストリーミング | エッジがストレージからシェルを送り、Function は動的な部分だけを送る                                                                                                                                                                                                |
| **middleware / `proxy.ts`**                   | サーバーの中で動く                                 | 独立した Function としてもビルドされ、エッジがアプリの起動前に実行可能                                                                                                                                                                                             |
| **`/_next/image`**                            | サーバーが最適化                                   | エッジが最適化                                                                                                                                                                                                                                                     |
| **キャッシュ**（ISR、`"use cache"`、`fetch`） | メモリーとディスク、または自作の `cacheHandler`    | ビルド時に指定したモジュールを通じてホストが保持します。`upwind build` は upwind のランタイムキャッシュを指定し、`upwind preview` と `upwind deploy` がそのキャッシュを使います。`next build` を直接実行すると、モジュールが指定されず、キャッシュは利用されません |
| **cron ジョブ**                               | —                                                  | `upwind.config.ts` か `vercel.json` の `crons`。ビルド時に検査されます                                                                                                                                                                                             |
| **ローカルのストレージ**                      | —                                                  | `@stayingupwind/sdk` で `.upwind/` 以下の D1、KV、R2 にアクセス                                                                                                                                                                                                    |
| **バンドラー**                                | Turbopack か webpack                               | Turbopack                                                                                                                                                                                                                                                          |

**upwind の利用をやめる場合も、変更は 1 つの差分に収まります。** `package.json` のスクリプトを `next dev` と `next build` に戻し、2 つの devDependencies と `adapterPath` の行を削除してください。置き換えが必要なのは、`@stayingupwind/sdk` でストレージにアクセスするコードと、`upwind.config.*` に定義した cron ジョブだけです。

<details>
<summary><b><code>upwind dev</code> と <code>next dev</code> の関係</b></summary>

```mermaid
flowchart LR
  client["ブラウザー · curl · ツール"] --> door["upwind dev<br/>ポートで待ち受け"]
  door -- "/__upwind · /__upwind/health" --> own["upwind が直接応答"]
  door -- "それ以外のリクエスト" --> nx["Next.js の開発サーバー<br/>同じプロセス · Turbopack · HMR"]
  door -. "WebSocket のアップグレード" .-> nx
```

upwind がポートで待ち受け、Next.js は同じプロセス内で、公式ドキュメントのカスタムサーバーの手順に従って起動します。別のサーバーや中継用のプロキシーは使いません。`upwind dev` は Next.js の親プロセスと同様に起動バナーを表示し、`next.config` が変更された場合や、エラーオーバーレイの再起動ボタンが押された場合にサーバーを再起動します。

`--port` と `--hostname` 以外の `next dev` のフラグ（`--experimental-https`、`--inspect`、`--turbopack`、`--webpack`）は、無視するのではなくエラーとして扱います。`/__upwind/…` へのリクエストは、middleware による rewrite や Next.js 内部からのリクエストによって、Next.js のルーターに直接届くこともあります。そのため、アダプターがインストールされている場合は、Next.js のルーターでもアプリのルートに照合する前にこのプレフィックスを予約し、catch-all ルートが応答しないようにします。`next dev` を直接実行した場合は、転送先となる upwind がないため、パスを予約しません。

</details>

## 🧰 配信できるもの

|     | 機能                                                                        | 補足                                                                   |
| :-: | --------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| ✅  | App Router: Server Components、ストリーミング、Server Actions               |                                                                        |
| ✅  | Partial Prerendering、Cache Components                                      | シェルはストレージから、残りは Function から                           |
| ✅  | `"use cache"`、ISR、`revalidateTag` / `updateTag`、キャッシュされた `fetch` | ビルド時に指定したホストのキャッシュモジュールが保持（下を参照）       |
| ✅  | 自作の `cacheHandler` / `cacheHandlers`                                     | Function に同梱（静的エクスポートは除く。下を参照）                    |
| ✅  | Pages Router: `getStaticProps`、`getServerSideProps`、API ルート            | クライアントのルーターが要求する `_next/data` も                       |
| ✅  | `proxy.ts` と、非推奨の `middleware.ts`                                     | 独立した Function にもなる                                             |
| ✅  | `export const runtime = 'edge'` のルート                                    | ビルド時の出力をそのまま配信するか、リクエストごとに全体をレンダリング |
| ✅  | `next/image`                                                                | エッジで最適化                                                         |
| ✅  | `next/og`                                                                   | 静的ルートではビルド時に、動的ルートでは Function で生成               |
| ✅  | WebAssembly                                                                 | アップロード時に 1 度だけコンパイル                                    |
| ✅  | `instrumentation.ts`、Draft Mode                                            |                                                                        |
| ✅  | `basePath`、`trailingSlash`、`i18n`                                         |                                                                        |
| ✅  | 静的エクスポート（`output: 'export'`）                                      | サーバー側の成果物を含まない、同じ形式のバンドル                       |
| ✅  | cron ジョブ                                                                 | [`next.config` と同じディレクトリーで宣言](#-定期実行)                 |
| ✅  | Workflow SDK（`"use workflow"`、`workflow` 5.x）                            | flow ルートは独立した Function に。World はホストが用意（下を参照）    |

**キャッシュはホストが管理し、使用するモジュールはビルド時に指定します。** アプリ独自のハンドラーが処理するもの（下記参照）を除き、ランタイムはキャッシュの読み書きを、ホストが独自のアダプター（`createAdapter({ cacheHostModule })`）で指定したモジュールに委ねます。既定のアダプターではモジュールを指定しません。上の手順の `upwind build` は、環境変数で upwind のランタイムキャッシュを指定します。そのため、キャッシュが接続される環境（`upwind preview` または `upwind deploy` によるデプロイ先）では、バンドルがキャッシュを利用できます。キャッシュが接続されていない環境や、`next build` を直接実行して作ったバンドルでは、ビルド済みの出力を配信し、再検証は行いません。

**アプリ独自のハンドラーは Function 内で動作します。** `cacheHandler` や `cacheHandlers` を設定した場合は、ビルド時にそれぞれのモジュールを Function に同梱し、その旨を警告で通知します。静的エクスポートでは、ハンドラーを実行する Function がないため同梱しません。`cacheHandler` は、Next.js が渡すデータキャッシュ（`fetch` と `unstable_cache`）を扱います。Function 上の Next.js はここにページをキャッシュしないため、ページのキャッシュは引き続きホストが管理します。`cacheHandlers` の各ハンドラーは、対応する種類の `"use cache"` を扱います。`revalidateTag`、`revalidatePath`、`updateTag` は、引き続きホストのキャッシュにも適用されます。ハンドラーは Function の isolate ごとに動作するため、メモリー上のデータは他の isolate と共有されません。キャッシュを共有するには、すべての isolate からアクセスできるストアを使用してください。ホストのキャッシュモジュールとは異なり、アプリ独自のハンドラーでは、レスポンスの完了前にキャッシュの書き込みが終わるのを待ちません。Next.js が期限切れの値を返した場合のバックグラウンド再検証も、そのリクエストの処理が続く間に限られます。ハンドラーがインポートする依存関係は同梱しますが、実行時に読み込むファイルは同梱しません。また、Function のバンドルは CommonJS 形式なので、トップレベルで `await` を使う ES モジュールがあるとビルドに失敗します。

**ワークフローの World もホストが指定します。** Workflow SDK を使用する場合、ワークフローとステップは専用の Function 内で SDK の QuickJS エンジンを使って実行され、Run はホストが指定した World（`createAdapter({ workflowWorldModule })`）に保存されます。SDK のキューからその Function への配送はホストが行い、利用者からのリクエストは届きません。ホストが用意するものについては、[アダプターの README（英語）](packages/adapter/README.md#the-workflow-sdk)を参照してください。

**Cloudflare Workflows は別途サポートしています。** アダプターは分離されたネイティブクラスの成果物を生成し、SDK はスコープ付きのインスタンス操作を提供します。`upwind dev` と `upwind preview` では Miniflare 上で実行できます。ホスト環境での実行とリソース分離は、対応するホストが提供します。[アダプター仕様](packages/adapter/README.md#cloudflare-workflows)を参照してください。

<details>
<summary><b>対応していないもの</b></summary>

- **webpack でのビルド。** Turbopack のみです。静的エクスポートはビルドされたコードを含まないので、どのバンドラーのものでも受け付けます。
- **edge ランタイムのルートの再検証。** ビルド済みの出力をそのまま配信するか、リクエストごとに全体をレンダリングします。
- **`experimental.optimizeCss`。** ビルド済みのスタイルシートを、Function では利用できないディスクから読み込もうとするため、読み込みが必要な最初のレンダリングでエラーになり、理由が表示されます。
- **`partialFallback`。** バンドルには記録しますが、実行時の処理には使いません。
- **`experimental.runtimeServerDeploymentId`。**

アダプターの README（英語）には、[Next.js から読み込むフィールドと、バンドル内での対応関係](packages/adapter/README.md)が記載されています。Next.js の出力に当てるパッチの一覧は [`packages/adapter/src/patches/index.ts`](packages/adapter/src/patches/index.ts) を参照してください。

</details>

## 💾 ストレージ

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
- **プリレンダー中もストレージにアクセスできます。** SDK をインストールしたプロジェクトでは、`upwind build` がプリレンダー中も同じストレージを提供するため、`generateStaticParams` で D1 からスラッグを取得できます。ストレージのディレクトリーを同時に開けるランタイムは 1 つだけなので、プリレンダーにはビルドワーカーを 1 つだけ使います。ただし、プロジェクトが `experimental.cpus` を明示している場合はその値が優先され、ストレージにアクセスするページのプリレンダーは、1 つを除くすべてのワーカーで失敗します。`next build` を直接実行した場合はストレージが提供されず、SDK はその旨をエラーで通知します。
- **ローカルのデータを初期化するには `.upwind/` を削除してください。** ここに保存されるデータはローカル専用で、デプロイ先からは参照されません。

### Durable Objects

ホストに登録した独自の Durable Object クラスも利用できます。アダプターはクラスごとに
独立した小さな Worker を生成します。SDK の `durableObject(name)` または
`@stayingupwind/sdk/durable-object` でネイティブの名前空間にアクセスできます。
クラスのコードは Next.js の Function に追加されません。ローカルの `upwind dev` と
`upwind build` では、ホストから取得した登録情報 `{ name, module, className }` の一覧を
JSON 形式で `UPWIND_DURABLE_OBJECTS` に渡してください。SQLite のデータは `.upwind/` に保存され、
ソース変更による開発サーバーの再起動後も残ります。起動時にはオブジェクトを生成しません。
クラスとリクエストハンドラーの例は [SDK のガイド](packages/sdk/README.md#durable-objects) にあります。
ホストが `definitionRevision` を指定している場合は、その値（安全に表現できる正の整数）も登録情報に含めてください。
アダプターは公開前の照合用に値をそのまま返し、クラスのコードや名前空間の識別情報には使いません。

## ⏰ 定期実行

```ts
// upwind.config.ts（next.config.ts の隣に置く）
export default {
  crons: [{ path: '/api/nightly', schedule: '0 3 * * *' }],
};
```

アダプターは、`next.config` と同じディレクトリーで `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` をこの順に探します。読み込むのは最初に見つかったファイルだけで、複数のファイルを統合することはありません。`crons` を宣言済みの `vercel.json` も使えます。スケジュールはすべて [Vercel の 5 フィールド cron 形式](https://vercel.com/docs/schedules/cron-jobs)（UTC、`@daily` は不可）で検証します。無効なスケジュールが 1 つでもあれば、ファイル名を示してビルドを失敗させます。検証に通ったジョブは、ホストがスケジュールを実行できるようバンドルに含めます。

Cloudflare では、`upwind deploy` がエッジ Worker の [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) にスケジュールを設定します。発火ごとに、設定したパスへ GET を送り、`x-vercel-cron-schedule` ヘッダーを付けます。`CRON_SECRET` が `deploy.secrets` に指定され、値もある場合は `Authorization: Bearer <CRON_SECRET>` も付けます。トリガーの変更が反映されるまで最大 15 分かかることがあります。`upwind preview --crons` を指定すると、配信中にビルドのスケジュールをローカルで実行します。プレビューでは既定で実行しません。ほかのホストでは独自のスケジューラーが必要です。ネイティブ Node.js ターゲットは cron ジョブに対応していません。

## 📦 パッケージ

| パッケージ                                   | バージョン                                                                                                                                                 | 説明                                                                                              |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [`upwind`](packages/upwind)                  | [![upwind](https://img.shields.io/npm/v/upwind?label=&color=cb3837)](https://www.npmjs.com/package/upwind)                                                 | 開発、ビルド、プレビュー、ネイティブ Node.js 実行、Cloudflare デプロイ管理を行う CLI              |
| [`create-upwind`](packages/create-upwind)    | [![create-upwind](https://img.shields.io/npm/v/create-upwind?label=&color=cb3837)](https://www.npmjs.com/package/create-upwind)                            | `pnpm create upwind` コマンドとアプリのひな形                                                     |
| [`@stayingupwind/adapter`](packages/adapter) | [![@stayingupwind/adapter](https://img.shields.io/npm/v/@stayingupwind/adapter?label=&color=cb3837)](https://www.npmjs.com/package/@stayingupwind/adapter) | `next build` で動作し、バンドルとアプリの配信に使う Function を生成                               |
| [`@stayingupwind/runtime`](packages/runtime) | [![@stayingupwind/runtime](https://img.shields.io/npm/v/@stayingupwind/runtime?label=&color=cb3837)](https://www.npmjs.com/package/@stayingupwind/runtime) | デプロイ先の Function で動作するコード。アダプターが組み込むため、手動インストールは不要          |
| [`@stayingupwind/core`](packages/core)       | [![@stayingupwind/core](https://img.shields.io/npm/v/@stayingupwind/core?label=&color=cb3837)](https://www.npmjs.com/package/@stayingupwind/core)          | バンドルのスキーマ、キャッシュの用語、リクエストの分類、エッジと Function 間のプロトコルを定義    |
| [`@stayingupwind/sdk`](packages/sdk)         | [![@stayingupwind/sdk](https://img.shields.io/npm/v/@stayingupwind/sdk?label=&color=cb3837)](https://www.npmjs.com/package/@stayingupwind/sdk)             | アプリに割り当てられた D1、KV、R2 に追加設定なしでアクセス                                        |
| [`@stayingupwind/auth`](packages/auth)       | [![@stayingupwind/auth](https://img.shields.io/npm/v/@stayingupwind/auth?label=&color=cb3837)](https://www.npmjs.com/package/@stayingupwind/auth)          | Better Auth を追加設定なしで利用可能。開発時に OAuth プロバイダーがなければ upwind が代わりに応答 |

アプリの基本の依存パッケージは `upwind` と `@stayingupwind/adapter` です。ストレージにアクセスする場合は SDK、サインイン機能を使う場合は auth も追加します。すべてのパッケージは同じバージョンで公開されます。`create-upwind` は、新規プロジェクトの依存パッケージとして、この 2 つに自身のバージョンを下限とする範囲（`^x.y.z`）を指定します。これにより、プロジェクトの作成と実行に使うツールが同じリリースを基準に揃います。

## 📐 対応する Next.js

公開済みのリリースは **Next.js 16.2 以降の 16 系** に対応しています（冒頭の Next.js バッジには、npm から取得した対応範囲を表示しています）。Next.js 16.2 で Adapter API が安定版になりました。それより前のバージョンには仕様の異なる実験的なフックしかないため、対応には別のアダプターが必要です。

Adapter API だけでは対応できない箇所には、アダプターが Next.js の出力にパッチを当てます。パッチは [`packages/adapter/src/patches/`](packages/adapter/src/patches) にあります。バージョン番号だけで判断せず、実際の Next.js を使ってすべてのパッチを検証しています。

| 検査                        | いつ                                                   | 何を確かめるか                                                                                                  |
| --------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `pnpm check:patches`        | すべてのプルリクエスト                                 | Next.js の公開パッケージへのパッチが、このリポジトリーがビルドに使う Next.js で、狙った箇所を今も見つけられるか |
| `pnpm check:patches:range`  | 毎日                                                   | 同じことを、対応範囲のすべてのリリースについて                                                                  |
| `pnpm check:matrix`         | 毎日（対応範囲の最古・最新リリースと canary の予測版） | [フィクスチャー](fixtures)で実際に `next build` を実行。ビルド成果物に対するパッチも検証                        |
| `pnpm check:patches:canary` | 毎日（失敗は許容）                                     | canary 版で次の Next.js の変更を早期に確認（毎日のマトリクスでも canary をビルド）                              |

## ❓ よくある質問

<details>
<summary><b><code>next dev</code> や <code>next build</code> は引き続き使えますか？</b></summary>

使えます。upwind はプロジェクトにインストールされた Next.js を使います。`next.config` に `adapterPath` を設定していれば、`next build` を直接実行しても `upwind build` と同じバンドルを生成できます。ただし、`upwind build` が環境変数で指定するランタイムキャッシュ（[キャッシュ](#-配信できるもの)を参照）と、プリレンダー中にストレージにアクセスするページ（[ストレージ](#-ストレージ)を参照）では動作が異なります。`next dev` を直接実行した場合も通常どおりアプリを配信しますが、`/__upwind` は利用できません。

</details>

<details>
<summary><b><code>start</code> スクリプトがないのはなぜですか？</b></summary>

既定の Cloudflare デプロイでは、エッジの後ろの Function が配信するため起動スクリプトは不要です。
そのバンドルを手元で動かすには、`pnpm build` の後に `pnpm preview`（`upwind preview`）を使います。
Node 版では `upwind build --target=node` でビルドし、`"start": "upwind start"` を追加して実行できます。

</details>

<details>
<summary><b><code>/__upwind</code> にアクセスできるのは誰ですか？</b></summary>

upwind の開発サーバーは、`/__upwind` へのリクエストを次の 4 つのルールに従って処理します。

- `GET` と `HEAD` のみ受け付けます。
- `access-control-allow-origin` ヘッダーを付けないため、別のオリジンからリクエストを送信できても、レスポンスは読み取れません。
- `cache-control: no-store` を返します。
- リクエストに含まれるホスト名がすべて、IP アドレス、`localhost`、`*.localhost`、または `--hostname` で指定した名前のいずれかに該当する場合にのみ応答します。そのため、ページが DNS リバインディングで同一オリジンを装っても、ディスク上のプロジェクトの場所を読み取ることはできません。

ただし `next dev` と同様に、既定ではすべてのネットワークインターフェースで待ち受けます。このポートに接続できるユーザーは、`projectDir` を含むレスポンスを読み取れます。アクセスをこのマシンに限定するには、`-H localhost` を指定してください。

</details>

<details>
<summary><b>新しいプロジェクトに <code>AGENTS.md</code> があるのはなぜですか？</b></summary>

Next.js が用意した内容をそのまま使っています。このファイルは、コーディングエージェントに対し、プロジェクトの Next.js が学習済みのバージョンより新しいことを伝え、コードを書く前に `node_modules/next/dist/docs/` のドキュメントを読むよう案内します。`create-upwind` は `create-next-app` と同様にこのファイルを生成します。Next.js 16.4 と同じく生成するのは `AGENTS.md` だけで、それより前のリリースでは `CLAUDE.md` も生成していました。コーディングエージェントが `upwind dev` を実行すると、Next.js が内容を最新の状態に更新します。`--no-agents-md` を指定するとプロジェクト作成時には含まれませんが、エージェントが初めて `upwind dev` を実行した際に、`next dev` と同様に生成されます。生成を無効にするには、`next.config` で `agentRules: false` を設定してください。`upwind dev` と `next dev` の両方に適用されます。

</details>

## 🤝 コントリビュート

Issue での報告や質問、プルリクエストを歓迎します。途中段階の提案でも構いません。リポジトリーの構成、コーディングスタイル、リリース手順は [CONTRIBUTING.md](CONTRIBUTING.md)（英語）を参照してください。

| 使える時間       | いちばん助かること                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5 分**         | [アダプターの入力仕様](packages/adapter/README.md)（英語）を読み、誤りや抜け、アプリで使っているのに記載されていない機能があれば、[Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。 |
| **午後いっぱい** | エラーメッセージの改善、コードが防ぐ具体的な問題を説明するコメント、ドキュメントの修正など、小さなプルリクエストを歓迎します。                                                                                |
| **継続的に**     | アプリで使っている機能のうち、upwind ではまだ配信できないものがあれば教えてください。                                                                                                                         |

Node 26（このリポジトリーでは 26.13.1）が必要です。Corepack が、リポジトリーで指定したバージョンの pnpm を取得します。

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

> [!CAUTION]
> **セキュリティーの問題を見つけたら**、公開の Issue ではなく [security@arkor.ai](mailto:security@arkor.ai) にメールしてください。48 時間以内に受領をお知らせします。

<a href="https://github.com/arkorlab/upwind/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=arkorlab/upwind" alt="upwind のコントリビューター">
</a>

## 📄 ライセンス

[MIT ライセンス](LICENSE-MIT)と [Apache License, Version 2.0](LICENSE-APACHE) のどちらかを選んで利用できます。Next.js から取り込んでいるものと、その条件は [NOTICE](NOTICE) にあります。

---

<div align="center">
  <sub><a href="https://github.com/arkorlab">Arkor</a> とコントリビューターが作っています · <a href="#upwind">トップへ戻る ↑</a></sub>
</div>
