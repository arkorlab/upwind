---
title: サンプルアプリ
description: 読んで動かせる 4 つのアプリを紹介します。キャッシュの動作を確認できる Cache Components、このサイト、Rust で作る配色パレット、Go で描くアイコンです。それぞれの特徴と実行方法を説明します。
---

Upwind リポジトリーにある、読んで動かせるアプリです。最初に試すなら、アカウントも追加のツールチェーンも不要で、結果を自分で確認する Cache Components がおすすめです。

| アプリ                                                                                                 | 内容                                                                                                    |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| [`next-cache-components`](https://github.com/arkorlab/upwind/tree/main/examples/next-cache-components) | Cache Components と、キャッシュの保持と無効化を確認するスクリプト                                       |
| [`web-site`](https://github.com/arkorlab/upwind/tree/main/web-site)                                    | このドキュメントを含む [upwind.surf](https://upwind.surf)。2 言語対応、Markdown の処理、Open Graph 画像 |
| [`next-rust`](https://github.com/arkorlab/upwind/tree/main/examples/next-rust)                         | Rust の Route Handler が描く配色パレット                                                                |
| [`next-go`](https://github.com/arkorlab/upwind/tree/main/examples/next-go)                             | Go の Route Handler が描くアイコンと、Go Proxy による言語選択                                           |

自分のアプリを作り始める場合は[クイックスタート](/docs/get-started/quick-start)をご覧ください。

## 始める前に

最初に一度だけ、リポジトリーをクローンします。

```sh
git clone https://github.com/arkorlab/upwind.git
cd upwind
```

Node.js 24.10 以降と pnpm 12 が必要です。Corepack が有効なら、`pnpm` は各アプリが指定するバージョンになります。アプリごとにロックファイルがあり、それぞれのディレクトリーでインストールします。次の 2 つには、別のツールチェーンも必要です。

| アプリ      | 追加で必要なもの                                                                                   |
| ----------- | -------------------------------------------------------------------------------------------------- |
| `next-rust` | rustup、`wasm32-unknown-unknown` ターゲットを追加した Rust `1.100.1`、`wasm-bindgen-cli` `0.2.130` |
| `next-go`   | Go 1.24 以降                                                                                       |

:::prompt{title="Cache Components のサンプルを動かす" description="エージェントがリポジトリーをクローンしてサンプルをビルドし、手元のマシンの Workers ランタイムで配信して、キャッシュの保持と無効化を確認します。"}
Upwind リポジトリー（ https://github.com/arkorlab/upwind ）の `next-cache-components` サンプルを、このマシンで実行してください。Cloudflare のアカウントは不要です。

1. 私が既存のチェックアウトを指定した場合を除き、https://github.com/arkorlab/upwind.git を新しいディレクトリーにクローンしてください。
2. Node.js が 24.10 以降であることと、pnpm 12 を使えることを確認してください（`pnpm` がなければ `corepack enable`）。どちらかがなく、システムを変更せずにインストールできない場合は、作業を止めて教えてください。
3. `examples/next-cache-components` で `pnpm install --frozen-lockfile` を実行し、次に `pnpm build` を実行してください。
4. `pnpm preview` をバックグラウンドで実行し、http://localhost:3000/ が 200 を返すまで待ってから、`pnpm verify` を実行してください。
5. プレビューを停止してください。

リポジトリーのファイルは変更せず、コミットもデプロイもしないでください。`pnpm verify` が表示した行を示し、それぞれの意味を 1 文で説明してください。
:::

## `next-cache-components`

**Cache Components と、キャッシュが機能している証拠。** `cacheComponents` を有効にしたページに、`"use cache"` 関数の中で作る ID と、リクエストごとに作る ID を表示します。`pnpm verify` はページを読み込んで両方の ID を調べます。キャッシュした ID は、タグを再検証するまで変わらず、再検証した後にだけ変わらなければなりません。アカウントは不要です。

```sh
cd examples/next-cache-components
pnpm install --frozen-lockfile
pnpm build
pnpm preview   # 別のターミナルで pnpm verify を実行
```

結果の見方と、自分のアプリで確認する方法は、[Workers で動かす Cache Components](/docs/deploy/cache-components) で説明しています。

## このサイト

[upwind.surf](https://upwind.surf) のトップページとこのドキュメントの全ページは、[`web-site/`](https://github.com/arkorlab/upwind/tree/main/web-site) にある Upwind アプリです。`create-upwind` で作成し、`upwind build` でビルドして、そのバンドルから配信しています。

一般のアプリと同じように、npm のパッケージに依存しています。

```json title="web-site/package.json"
{
  "scripts": {
    "dev": "upwind dev",
    "build": "upwind build"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.11.0",
    "upwind": "^0.11.0"
  }
}
```

上の抜粋ではほかの依存関係を省略しています。このサイトでは次の実装を確認できます。

| 内容                                       | 実装箇所                                                                                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Vercel 以外でアダプターを指定              | `next.config.ts` で `createRequire(import.meta.url).resolve('@stayingupwind/adapter')` から `adapterPath` を設定し、`VERCEL` か `NEXT_ADAPTER_PATH` が設定されている場合は省略 |
| エッジランタイムでのロケール別ルーティング | `src/middleware.ts` で Next.js の Edge ミドルウェア規約に従い、言語のネゴシエーション、リダイレクト、言語 Cookie を処理                                                        |
| 2 言語のプリレンダリング                   | `src/app/[locale]/` で `generateStaticParams` を利用。`experimental.globalNotFound` によりドキュメント全体を 404 ページとして表示                                              |
| ビルド時の Markdown コンパイル             | `scripts/docs/` の Turbopack ローダーで `src/content/docs/` 以下の各ページを Shiki でハイライト済みのモジュールに変換。Function にパーサーもハイライターも同梱しません         |
| テキストを配信する Route Handler           | `src/app/docs/[...path]/route.ts`（各ページの `.md`）、`src/app/llms.txt/`、`src/app/llms-full.txt/`、`src/app/docs/search-index.json/`                                        |
| Open Graph 画像                            | サイト全体は `src/app/[locale]/opengraph-image.tsx`、専用の画像を持つページは `src/app/[locale]/community/opengraph-image.tsx`。後者に並ぶアイコンはビルド中に取得             |

チェックアウト先から次のように実行します。

```sh
cd web-site
pnpm install
pnpm dev
```

同じコミットを、`.arkor/` のビルドを配信する Arkor と、自身の `next build` を実行する Vercel の両方にデプロイしています。1 つの設定で両方に対応する方法は [Vercel へのデプロイ](/docs/deploy/vercel)で説明しています。

このドキュメントの変更方法は[コントリビューション](/docs/resources/contributing#write-documentation)で説明しています。

## `next-rust`

**Rust の Route Handler で配色パレットを作ります。** `#f76a41` のような色を入力すると、Rust の Route Handler が値を解析し、暗い色と明るい色を 2 色ずつ作って、ラベル付きの 5 色の見本を SVG で描きます。ページに表示された SVG はダウンロードできます。`X-Rust-Arch` ヘッダーはコンパイル済みの Rust コードから取得します。

Rust の Route Handler は Upwind 独自の機能です。アダプターが `app/**/route.rs` を認識し、`wasm-bindgen` で WebAssembly にコンパイルして Worker から配信します。このサンプルのビルドには手元のリポジトリーにあるアダプターを使います。npm からの取得は不要です。[Rust の Route Handler](/docs/develop/rust) をご覧ください。

### ファイル構成

| ファイル                                   | 役割                                                                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/api/palette/route.rs`                 | ハンドラー。`color` を `Rgb` に変換し、5 色の見本を SVG で返します                                                                                                |
| `app/api/palette/Cargo.toml`, `Cargo.lock` | クレートの設定。`route.rs` をライブラリーとする `cdylib` で、`wasm-bindgen`、`js-sys`、`web-sys` のバージョンを固定し、リリースプロファイルでサイズを最適化します |
| `proxy.ts`                                 | 英語のトップページで言語を選ぶ Next.js Proxy                                                                                                                      |
| `app/(english)/`, `app/ja/`                | プリレンダリング済みの 2 ページ                                                                                                                                   |
| `app/language/[locale]/route.ts`           | 切り替え先の言語を保存します                                                                                                                                      |
| `tests/locale-routing.test.mjs`            | 言語別ルーティングの Node.js テスト                                                                                                                               |
| `tests/worker.mjs`                         | ローカルの workerd で本番バンドルを配信し、パレットと両方のページを検証します                                                                                     |
| `next.config.mjs`                          | `adapterPath: process.env.NEXT_ADAPTER_PATH \|\| <checkout>/packages/adapter/dist/index.js` と Turbopack のルート                                                 |

ハンドラーは大文字・小文字を問わず 3 桁または 6 桁の 16 進数を受け付けます。先頭の `#` は省略できます。色が未指定か無効な場合、`400` とともに「The color query parameter is required.」「A color needs three or six hexadecimal digits.」「Use hexadecimal digits 0-9, A-F or a-f.」のいずれかを返します。`X-Rust-Arch` は `wasm32` です。

### 実行方法

チェックアウトのルートからツールチェーンをインストールし、アダプターをビルドして、サンプルのインストールと実行に進みます。

```sh
rustup toolchain install 1.100.1 --profile minimal --target wasm32-unknown-unknown
rustup override set 1.100.1 --path examples/next-rust
cargo +1.100.1 install --locked --version 0.2.130 wasm-bindgen-cli
pnpm install --frozen-lockfile
pnpm --filter @stayingupwind/adapter build
cd examples/next-rust
pnpm install --frozen-lockfile
pnpm dev
```

ルートでの `pnpm install` とアダプターのビルドが必要なのは、`next.config.mjs` が `packages/adapter/dist/index.js`、つまり手元のリポジトリーのアダプターを指定しているためです。別のアダプターを指定するには `NEXT_ADAPTER_PATH` を設定します。この変数が優先されます。

`http://localhost:3000` を開くか、画像を直接リクエストしてください。

```sh
curl --get --data-urlencode 'color=#f76a41' --dump-header - \
  --output palette.svg http://localhost:3000/api/palette
```

`pnpm test` はクレートのテスト（`cargo test --locked`）と Node.js のテストを実行します。Workers と同じ配信方法で本番バンドルを確認するには次のコマンドを使います。

```sh
pnpm build
node tests/worker.mjs
```

`tests/worker.mjs` が `.arkor/` のバンドルをローカル環境で起動し、ブラウザーと同じように `/api/palette?color=%23abc` と各ページをリクエストしてレスポンスを確認します。

### デプロイ方法

Rust ツールチェーンを備えた Arkor にデプロイする手順は、サンプルの [README](https://github.com/arkorlab/upwind/tree/main/examples/next-rust#deploy-on-arkor)（英語）にあります。

## `next-go`

**Go と Next.js でアイコンを生成します。** `東京` などの文字を入力すると、Go の Route Handler がハッシュ化し、Go の標準ライブラリーで左右対称の PNG を描きます。Go Proxy は保存済みの設定かブラウザーの言語からトップページの表示言語を英語か日本語に決めます。ページにはハンドラーが返した Go のバージョンとコンパイル先、往復時間と PNG のサイズが表示され、PNG をダウンロードできます。

Go の Route Handler と Go Proxy は **Next.js 16.5** の実験的機能（`experimental.goRoutes`）です。開発時と `next start` では Next.js がネイティブに実行します。Upwind が担当するのは Cloudflare Workers 向けのビルドです。アダプターが Go コードを WebAssembly（`GOOS=js GOARCH=wasm`）にコンパイルし、専用の Worker で Proxy を実行します。[Go の Route Handler](/docs/develop/go) と [Go Proxy](/docs/develop/go-proxy) をご覧ください。

### ファイル構成

| ファイル                          | 役割                                                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/api/identicon/route.go`      | `GET` ハンドラー。`seed` を読み、前後の空白を取り除いて 5×5 の左右対称のアイコンを PNG で描きます。Go ランタイムから `X-Go-Version` と `X-Go-Target` を設定します                                           |
| `app/api/identicon/route_test.go` | ハンドラー用の Go テスト                                                                                                                                                                                    |
| `proxy.go`                        | Go Proxy。`/` で `locale` Cookie または `Accept-Language` を読み、日本語ならクエリー文字列を維持して `307` で `/ja` にリダイレクトします。`/en` は Cookie に英語を保存し、`308` で `/` にリダイレクトします |
| `proxy_test.go`                   | Proxy 用の Go テスト                                                                                                                                                                                        |
| `app/(english)/`, `app/ja/`       | プリレンダリング済みの 2 ページ                                                                                                                                                                             |
| `app/language/[locale]/route.ts`  | 切り替え先の言語を保存します                                                                                                                                                                                |
| `tests/locale-routing.test.mjs`   | 言語別ルーティングの Node.js テスト                                                                                                                                                                         |
| `next.config.mjs`                 | `experimental: { goRoutes: true }` と `turbopack: { root: import.meta.dirname }` を設定します。アダプターの指定はありません                                                                                 |
| `go.mod`                          | `replace nextjs.org/go => ./node_modules/next/go` で、インストール済みの Next.js が提供する Go パッケージを読み込みます                                                                                     |
| `pnpm-workspace.yaml`             | `nodeLinker: hoisted` を設定し、どのプラットフォームでも `node_modules/next/go` が `go.mod` の指定場所に来るようにします                                                                                    |

ハンドラーはシードの前後の空白を取り除き、Unicode コードポイント数が 1～64 の範囲に収まるか調べます。空か長すぎる場合は `400` と `{"error":"invalid_seed"}` を返します。すべてのレスポンスに `Cache-Control: no-store` が付きます。

### 実行方法

```sh
cd examples/next-go
pnpm install --frozen-lockfile
pnpm dev
```

`http://localhost:3000` を開きます。英語のページは `/`、日本語のページは `/ja` です。文字を送信すると `/ja?seed=東京` のようにアドレスに入るので、リンクを共有すれば同じアイコンが開きます。

ローカルでは Next.js の Go 対応を試せるよう、サンプルのスクリプトは Next.js 自身の `next dev`、`next build`、`next start` を使います。`next dev` では `X-Go-Target` に手元のマシンのターゲットが表示され、Workers へのデプロイ後は `js/wasm` になります。

日本語を優先するリクエストで Proxy を試してみましょう。クエリー文字列を維持し、`307` で `/ja` にリダイレクトします。

```sh
curl -I -H 'Accept-Language: ja-JP, en;q=0.5' 'http://localhost:3000/?seed=go'
```

ハンドラーを直接呼び出して PNG を保存し、ヘッダーを確認できます。

```sh
curl --get --data-urlencode 'seed=東京' \
  --dump-header - --output icon.png http://localhost:3000/api/identicon
```

`pnpm test` は `go test ./...` と Node.js のテストを実行します。`pnpm build` と `pnpm start` で Next.js 自身の本番サーバーを動かせます。

### デプロイ方法

Arkor にデプロイする手順は、サンプルの [README](https://github.com/arkorlab/upwind/tree/main/examples/next-go#deploy-on-arkor)（英語）にあります。

## フィクスチャー

[`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures) では、各機能を使う最小限のアプリを確認できます。リポジトリーのテストが、対応範囲で最も古い Next.js と最新の Next.js、最新の canary を使って、毎日ビルドしています。たとえば次のものがあります。

| フィクスチャー                                                                                               | 使っている機能                                                                                                        |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| [`next-websocket`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-websocket)                     | WebSocket の Route Handler                                                                                            |
| [`next-workflow`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-workflow)                       | Workflow SDK。ステップ、再試行、スリープ、フック、Webhook、ストリームと、実行を開始、取得、再開、キャンセルするルート |
| [`next-prerender-on-demand`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-prerender-on-demand) | Cache Components を使うページと Route Handler を、新しいパラメーターへの最初のリクエストでプリレンダリング            |
| [`next-native`](https://github.com/arkorlab/upwind/tree/main/fixtures/next-native)                           | `upwind build --target=node` の出力を、Node.js と `upwind start` で起動                                               |
| [`durable-objects`](https://github.com/arkorlab/upwind/tree/main/fixtures/durable-objects)                   | SQLite ストレージと RPC を備えた Durable Object クラス                                                                |

`dev` スクリプトはなく、リポジトリーのルートで `pnpm check:matrix` を実行すると動きます。[コントリビューション](/docs/resources/contributing)をご覧ください。

## 関連ページ

::::cards
:::card{title="クイックスタート" href="/docs/get-started/quick-start"}
1 分で自分の Upwind アプリを作ります。
:::

:::card{title="Rust の Route Handler" href="/docs/develop/rust"}
Rust で Route Handler を書いて Workers から配信します。
:::

:::card{title="Go の Route Handler" href="/docs/develop/go"}
Next.js の Go ハンドラーを Workers 向けに WebAssembly にコンパイルします。
:::

:::card{title="コントリビューション" href="/docs/resources/contributing"}
リポジトリーをセットアップして自分でマトリクスを実行します。
:::
::::
