---
title: サンプルアプリ
description: Upwind リポジトリーのサンプルアプリを紹介します。Go で描くアイコン、Rust で作る配色パレット、キャッシュの動作を確認できる Cache Components、このサイトの特徴や実行方法、対応する全バージョンの Next.js の検証に使うテスト用フィクスチャーを解説します。
---

Upwind リポジトリーには実際に動くアプリが 3 種類あります。読んで動かすための 3 つの**サンプル**、一般的な Upwind アプリである**このサイト**、テストスイートが対応する Next.js の全リリースでビルドする**フィクスチャー**です。それぞれの特徴や実行方法、機能の使用例を確認するにはどこを読めばよいかを説明します。

| 場所                                                                                                            | 内容                                                                                |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`examples/next-go`](https://github.com/arkorlab/upwind/tree/main/examples/next-go)                             | Go の Route Handler が描くアイコンと Go Proxy による言語選択                        |
| [`examples/next-rust`](https://github.com/arkorlab/upwind/tree/main/examples/next-rust)                         | Rust の Route Handler が描く配色パレット。手元のリポジトリーのアダプターでビルド    |
| [`examples/next-cache-components`](https://github.com/arkorlab/upwind/tree/main/examples/next-cache-components) | Cache Components と、キャッシュの保持と無効化を確認するスクリプト。npm 公開版を使用 |
| [`web-site`](https://github.com/arkorlab/upwind/tree/main/web-site)                                             | このドキュメントを含む www.stayingupwind.com 。npm 公開版を使用                     |
| [`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures)                                            | テストマトリクスで使う、機能やパッチごとの小さなアプリ。手元のコードでビルド        |

自分のアプリを作り始める場合は[クイックスタート](/docs/get-started/quick-start)をご覧ください。

## 始める前に

すべて同じリポジトリーにあります。一度だけクローンしてください。

```sh
git clone https://github.com/arkorlab/upwind.git
cd upwind
```

各サンプルはリポジトリーの pnpm ワークスペースから独立した**個別のプロジェクト**で、専用のロックファイルと `pnpm-workspace.yaml` があります。各ディレクトリーからインストールでき、リポジトリーのほかの部分には影響しません。それぞれに必要な環境は次のとおりです。

| アプリ                  | Node.js    | pnpm                      | 追加要件                                                                                                                                                           |
| ----------------------- | ---------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `next-go`               | 24 以降    | `12.18.0`                 | Go 1.24 以降                                                                                                                                                       |
| `next-rust`             | 24 以降    | `12.18.0`                 | rustup、`wasm32-unknown-unknown` ターゲットを追加した Rust `1.100.1`、`wasm-bindgen-cli` `0.2.130`。アダプターのビルドにはリポジトリー本体の依存関係もインストール |
| `next-cache-components` | 24.10 以降 | `12.18.0`                 | —                                                                                                                                                                  |
| `web-site`              | 24.10 以降 | リポジトリーが指定する 12 | —                                                                                                                                                                  |

3 つのサンプルはいずれも `packageManager` に `pnpm@12.18.0` を指定しているため、Corepack が有効なら各ディレクトリー内の `pnpm` はそのバージョンになります。

:::prompt{title="Upwind のサンプルアプリを 1 つ動かす" description="エージェントがリポジトリーをクローンし、サンプルとツールチェーンをインストールして起動し、ハンドラーの応答を確認します。"}
Upwind リポジトリー（ https://github.com/arkorlab/upwind ）の `next-go` サンプルをこのマシンで実行してください。私が `next-rust` を指定した場合は、以下の違いを反映して同じ手順を進めてください。

1. 私が既存のチェックアウトを指定した場合を除き、https://github.com/arkorlab/upwind.git を新しいディレクトリーにクローンしてください。
2. ツールチェーンを確認してください。Node.js 24 以降と pnpm 12.18.0 が必要です（`pnpm` がなければ `corepack enable` で Corepack を有効にします。バージョンはサンプルの `packageManager` フィールドにあります）。`next-go` なら Go 1.24 以降（`go version`）を確認してください。`next-rust` なら rustup を使い、リポジトリーのルートから `rustup toolchain install 1.100.1 --profile minimal --target wasm32-unknown-unknown`、`rustup override set 1.100.1 --path examples/next-rust`、`cargo +1.100.1 install --locked --version 0.2.130 wasm-bindgen-cli` を実行してください。足りないツールがあり、システムを変更せずにインストールできない場合は作業を止め、不足しているものを教えてください。
3. `next-rust` の場合のみ、リポジトリーのルートで `pnpm install --frozen-lockfile` と `pnpm --filter @stayingupwind/adapter build` を実行してください。
4. `examples/next-go`（または `examples/next-rust`）で `pnpm install --frozen-lockfile` を実行してから、`pnpm dev` をバックグラウンドで実行してください。
5. http://localhost:3000/ が応答するまで待ち、ハンドラーを確認してください。`next-go` の場合、`curl --get --data-urlencode 'seed=東京' --dump-header - --output /tmp/icon.png http://localhost:3000/api/identicon` で 200 が返り、`Content-Type: image/png` と `X-Go-Version` ヘッダーが必要です。`next-rust` の場合、`curl --get --data-urlencode 'color=#f76a41' --dump-header - --output /tmp/palette.svg http://localhost:3000/api/palette` で 200 が返り、`X-Rust-Arch` ヘッダーが必要です。
6. サンプル内で `pnpm test` を実行してから開発サーバーを停止してください。

リポジトリーのファイルは変更せず、コミットもデプロイもしないでください。使用したツールチェーンのバージョン、各コマンドの結果、手順 5 のレスポンスヘッダーを報告してください。
:::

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

README ではビルド時に Upwind アダプターを提供する Arkor にデプロイします。`arkorlab/upwind` をインポートし、`main` ブランチを選択し、**Root directory** に `examples/next-go` を指定します。Next.js プリセットとコミット済みのロックファイルを使います。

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

README では Arkor にデプロイします。`arkorlab/upwind` をインポートし、Next.js プリセットと `main` ブランチを選び、ルートディレクトリーに `examples/next-rust` を設定します。Arkor が Rust ツールチェーンとアダプターを提供します。

## `next-cache-components`

**Cache Components と、キャッシュが機能している証拠。** `cacheComponents` を有効にしたページに、`"use cache"` 関数の中で作る ID と、リクエストごとに作る ID を表示します。`pnpm verify` はページを読み込んで両方の ID を調べます。キャッシュした ID は、タグを再検証するまで変わらず、再検証した後にだけ変わらなければなりません。Upwind の npm 公開版を使い、アカウントは不要です。

```sh
cd examples/next-cache-components
pnpm install --frozen-lockfile
pnpm build
pnpm preview   # 別のターミナルで pnpm verify を実行
```

この結果から分かることと分からないことは、[Workers で動かす Cache Components](/docs/deploy/cache-components) で説明しています。

## このサイト

[www.stayingupwind.com](https://www.stayingupwind.com) のトップページとこのドキュメントの全ページは、[`web-site/`](https://github.com/arkorlab/upwind/tree/main/web-site) にある Upwind アプリです。`create-upwind` で作成し、`upwind build` でビルドして、そのバンドルから配信しています。

**npm 公開版**を使ったアプリの例として参考になります。リポジトリーのほかの部分と違い、隣にあるコードを参照せず、公開済みのパッケージに依存します。

```json title="web-site/package.json"
{
  "scripts": {
    "dev": "upwind dev",
    "build": "upwind build"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.8.0",
    "upwind": "^0.8.0"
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
| Open Graph 画像                            | `src/app/[locale]/opengraph-image.tsx`                                                                                                                                         |

チェックアウト先から次のように実行します。

```sh
cd web-site
pnpm install
pnpm dev
```

同じコミットから 2 か所にデプロイしています。Arkor はルートディレクトリーを `web-site` にして `pnpm install --frozen-lockfile` と `pnpm build` で `main` をビルドし、`.arkor/` を配信します。これらはサイトの README に記載された Arkor 側の設定で、リポジトリー内にデプロイ処理はありません。Vercel も独自の `next build` でビルドします。1 つの設定で両方に対応する方法は [Vercel へのデプロイ](/docs/deploy/vercel)で説明しています。

このドキュメントの変更方法は[コントリビューション](/docs/resources/contributing#write-documentation)で説明しています。

## フィクスチャー

[`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures) には、リポジトリーのテストマトリクスでビルドして配信する小さなアプリが入っています。**デモ用ではありません。** それぞれ、アダプターの特定の部分を動かすビルドが必要なために作られました。`fixtures/next-minimal` の各ファイルは、`packages/adapter/src/patches/` 以下のパッチが必要とするモジュールをビルドに取り込む役割を持ちます。README にファイルとパッチの対応表があります。

各機能を使う最小限のアプリを確認するには、ここを見るのが一番の近道です。

| フィクスチャー                       | 検証内容                                                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `next-minimal`                       | Next.js の出力に対する全パッチを適用する Node.js ランタイムのアプリ                                                  |
| `next-edge`                          | `runtime = 'edge'` のルートと非推奨の `middleware.js` から同じ `.wasm` をインポート                                  |
| `next-edge-instrumentation`          | Edge と Node.js の両方の Function で、ホストの計装とプロジェクト独自の `instrumentation.js` を組み合わせる           |
| `next-edge-instrumentation-baseline` | 比較用に、同じアプリで Edge のホスト計装を無効化                                                                     |
| `next-edge-instrumentation-no-own`   | 同じアプリでプロジェクトのフックを省略                                                                               |
| `next-external-output`               | npm ワークスペース内でプロジェクトの外に `distDir` を配置                                                            |
| `next-large-prerender-bodies`        | 1 MiB のページ 60 個を Function の外に置き、サイズ制限内に収める                                                     |
| `next-use-cache-concurrency`         | 1 つの isolate で 2 つのリクエストが同じ `"use cache"` エントリーを同時に読み取る                                    |
| `next-prerender-on-demand`           | Cache Components を使うページと Route Handler を、新しいパラメーターへの最初のリクエストでプリレンダリング           |
| `next-parity`                        | 1 つのアプリを `basePath`、`trailingSlash`、`i18n` の組み合わせごとにビルドし、応答を `next start` と比較            |
| `next-local`                         | デプロイ先と同じ構成でローカル配信し、動作を確認                                                                     |
| `next-workflow`                      | Workflow SDK。ステップとスリープを含むワークフローを Route Handler から開始                                          |
| `next-workflow-run`                  | Workflow SDK。ステップ、スリープ、フックを含むワークフローを、`adapter.mjs` で指定した World を使って最後まで実行    |
| `durable-objects`                    | SQLite ストレージと RPC を備えた Durable Object クラスを、`pnpm check:durable-objects` で Next.js のビルドなしに実行 |
| `next-websocket`                     | WebSocket の Route Handler                                                                                           |
| `next-rust-routes`                   | Rust の Route Handler                                                                                                |
| `next-go-routes`                     | Go の Route Handler                                                                                                  |
| `next-go-proxy`                      | Go Proxy                                                                                                             |
| `next-webpack`                       | `next build --webpack` によるビルド                                                                                  |
| `next-native`                        | `upwind build --target=node` の出力を Node.js で直接起動し、`upwind start` でも起動                                  |
| `next-twoslash`                      | Next.js の想定に反して Function 内で TypeScript を実行する Twoslash                                                  |

サンプルと同様に、フィクスチャーは pnpm ワークスペースの外にあります。中に置くとワークスペースで使う特定の Next.js に固定されますが、マトリクスの目的は各フィクスチャーを対応範囲の全バージョンでビルドすることです。リポジトリーのルートで `pnpm check:matrix` を実行するとマトリクスが動きます。ほとんどのフィクスチャーが指定する Next.js はマトリクスが差し替えます。どれにも `dev` スクリプトはなく、`tools/next-matrix` と CI のチェックが自動で実行します。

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
