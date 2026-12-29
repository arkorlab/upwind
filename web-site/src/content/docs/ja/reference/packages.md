---
title: パッケージ
description: 'Upwind リポジトリー内の全パッケージについて、役割、npm での公開状況、エントリーポイント、インストールが必要なケース、依存関係、バージョンの更新方法を紹介します。'
---

リポジトリーの `packages/` ディレクトリーには 14 個のパッケージがあります。7 個は npm で公開済みで、残る 7 個は非公開のため、初回公開までリリースに含まれません。アプリの `package.json` に記載するのは最大 4 個で、ほかはそれらに含まれます。ここでは全パッケージを紹介します。

## 一覧

| パッケージ                 | npm で公開 | 直接インストールする場合     | 概要                                                                          |
| -------------------------- | ---------- | ---------------------------- | ----------------------------------------------------------------------------- |
| `upwind`                   | はい       | 開発依存関係として追加       | `upwind dev`、`upwind build`、`start`、`preview`、`deploy` などを提供する CLI |
| `@stayingupwind/adapter`   | はい       | 開発依存関係として追加       | バンドルとその Function を書き出す Next.js デプロイアダプター                 |
| `@stayingupwind/sdk`       | はい       | ストレージを使う場合         | アプリからストレージ、AI、サービスにアクセスするための SDK                    |
| `@stayingupwind/auth`      | はい       | ログイン機能を追加する場合   | マウントと設定を自動で行う Better Auth                                        |
| `create-upwind`            | はい       | インストール不要。直接実行   | `pnpm create upwind` で Upwind 設定済みのアプリを作成                         |
| `@stayingupwind/runtime`   | はい       | 不要。アダプターに付属       | 各 Function 内でルーティング、ミドルウェア、PPR の再開を担うコード            |
| `@stayingupwind/core`      | はい       | 不要。ほかのパッケージに付属 | バンドル、マニフェスト、リクエスト分類、プロトコルの共通仕様                  |
| `@stayingupwind/cache`     | いいえ     | —                            | ランタイムキャッシュの管理元、ゲートウェイ、Function 用クライアント           |
| `@stayingupwind/deploy`    | いいえ     | —                            | デプロイ時にビルド結果から配信に必要なものを組み立てる処理                    |
| `@stayingupwind/edge`      | いいえ     | —                            | デプロイの前段に置くエッジ Worker                                             |
| `@stayingupwind/host`      | いいえ     | —                            | エッジ、キャッシュ、デプロイの共通部分                                        |
| `@stayingupwind/local`     | いいえ     | —                            | Miniflare を使い、デプロイ時と同じ構成でビルド結果を 1 台のマシンから配信     |
| `@stayingupwind/telemetry` | いいえ     | —                            | `upwind` と `create-upwind` が送る匿名の利用データ                            |
| `@stayingupwind/workflow`  | いいえ     | —                            | :badge[次のリリース]{tone="next"} デプロイ先で Workflow SDK を動かす World    |

`create-upwind` で作成したアプリには `upwind` と `@stayingupwind/adapter` がすでに入っています。既存のアプリには次のコマンドで追加できます。

::pm{type="install" pkg="upwind @stayingupwind/adapter" dev}

## バージョン

すべてのパッケージのバージョンは **0.9.0** です。バージョンは一括で更新します。1 つのプルリクエストですべて同じバージョンに上げ、`main` に `v` とそのバージョン番号を組み合わせた署名付きタグを 1 つ付けると、一斉にリリースされます。公開には npm の Trusted Publishing を使い、来歴情報（provenance）を付けます。`upwind`、`@stayingupwind/adapter`、`@stayingupwind/sdk`、`@stayingupwind/auth` は同じリリースのものをインストールしてください。アダプターと `upwind` のバージョンが異なる場合、`upwind build` は警告を出し、ランタイムキャッシュのホストを含めずに Function をビルドします（[アダプターリファレンス](/docs/reference/adapter#the-default-export)を参照）。

非公開パッケージは初回公開の準備が整うまでリリース対象から外れます。

全パッケージのライセンスは MIT OR Apache-2.0 です。

## 公開パッケージ

### `upwind`

CLI です。[CLI リファレンス](/docs/reference/cli)を参照してください。

| 項目         | 値                                                                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 実行ファイル | `upwind` → `dist/cli.js`                                                                                                                      |
| エクスポート | `./websocket-dev`, `./package.json`                                                                                                           |
| コマンド     | `dev`, `build`, `start`, `preview`, `inspect`, `deploy`, `deployments`, `rollback`, `destroy`, `try`, `migrate`（`init` でも可）, `telemetry` |
| 依存関係     | `@stayingupwind/core`, `@cloudflare/workers-auth`, `jsonc-parser`, `miniflare`, `rolldown`, `smol-toml`, `tldts`, `wrangler`, `ws`, `yaml`    |
| ピア依存関係 | `next >=16.2.0 <17`                                                                                                                           |
| Node.js      | `>=24.10`                                                                                                                                     |

`./websocket-dev` は通常の `next dev` で WebSocket Route Handler を使えるよう、開発時に事前読み込みするモジュールです。`upwind dev` では自動で有効になります。

### `@stayingupwind/adapter`

[Next.js デプロイアダプター](/docs/reference/adapter)です。`upwind build` は Next.js にこのアダプターを指定します。ホストからは `next.config` または `NEXT_ADAPTER_PATH` で指定します。

| 項目         | 値                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| エクスポート | `.`（`dist/index.js`）、`./project-config`。どちらも型宣言あり                                                                                                     |
| 依存関係     | `@jridgewell/sourcemap-codec`, `@jridgewell/trace-mapping`, `@stayingupwind/core`, `@stayingupwind/runtime`, `jsonc-parser`, `oxc-parser`, `rolldown`, `smol-toml` |
| ピア依存関係 | `next >=16.2.0 <17`。ビルド対応は 16.2〜16.5                                                                                                                       |
| Node.js      | `>=24`                                                                                                                                                             |

### `@stayingupwind/sdk`

アプリのコードからデプロイ先が公開するリソースにアクセスできます。[SDK リファレンス](/docs/reference/sdk)を参照してください。

| 項目         | 値                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| エクスポート | `.`, `./db`, `./kv`, `./blob`, `./durable-object`, `./ai`, `./workflow`, `./service`, `./logs`, `./errors`, `./websocket` |
| 依存関係     | `@cloudflare/workers-types`, `@types/node`                                                                                |
| ピア依存関係 | `ws >=8.23.4 <9` :badge[次のリリース]{tone="next"}（0.9.0 は `>=8.22.0 <9`。`./websocket` 用、任意）                      |

型宣言付きのコンパイル済み JavaScript です。`sideEffects: false` を指定しています。

### `@stayingupwind/auth`

Upwind のデフォルト設定を適用した Better Auth です。[認証リファレンス](/docs/reference/auth)を参照してください。

| 項目         | 値                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------- |
| エクスポート | `.`, `./next`, `./client`                                                                                 |
| 依存関係     | `@stayingupwind/sdk`（同じバージョン）                                                                    |
| ピア依存関係 | `better-auth >=1.7.16 <2` :badge[次のリリース]{tone="next"}（0.9.0 は `>=1.7.0 <2`）, `next >=16.2.0 <17` |
| Node.js      | `>=24`                                                                                                    |

### `create-upwind`

プロジェクトを生成するツールです。[create-upwind](/docs/reference/create-upwind) を参照してください。

| 項目         | 値                              |
| ------------ | ------------------------------- |
| 実行ファイル | `create-upwind` → `dist/cli.js` |
| エクスポート | なし                            |
| 依存関係     | なし                            |
| ファイル     | `dist`, `src`, `templates`      |
| Node.js      | `>=24`                          |

パッケージマネージャーから実行します。

::pm{type="create" pkg="upwind" args="my-app"}

### `@stayingupwind/runtime`

デプロイ用バンドルを配信する Function です。`next build` が生成したエントリーポイントを使って、`@next/routing` によるルーティング、ミドルウェアの実行、PPR の再開を行います。アダプターが各 Function に組み込むため、アプリからインポートする必要はありません。

| 項目         | 値                                                                                                                                                                                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| エクスポート | `./bundle-blobs`、`./cache-host`、`./database-pools`、`./function` に加え、Node.js 向けに `./native`、`./node-bindings`、`./node-container`、`./node-environment`、`./node-image-source-fetch` :badge[次のリリース]{tone="next"}、`./node-rewrite-fetch`、`./node-http-bridge`、`./node-resources` |
| 依存関係     | `@next/routing` 16.5.3、`@stayingupwind/core`                                                                                                                                                                                                                                                      |
| Node.js      | `>=24`                                                                                                                                                                                                                                                                                             |

バンドラーでコンパイルできるよう、TypeScript ソース（`src/`）で公開しています。ホストはアダプターに渡すキャッシュモジュール（`cacheHostModule`）で 2 つのサブパスを読み込みます。`./cache-host` は `createCacheHost` の戻り値に使い、`./bundle-blobs` はビルド時に Function に含めなかった blob を配信する任意の `createBundleBlobReader` に使います。`./native` は実際の `IncomingMessage` と `ServerResponse` オブジェクトを使う Node.js の通信層です。Node.js 向けビルドではアダプターがこれを選びます。

### `@stayingupwind/core`

他のパッケージの共通仕様を定義します。TypeScript ソースで公開しており、`sideEffects: false` を指定し、依存関係はありません。

| サブパス           | 内容                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `./artifact`       | 成果物への参照とコンテンツアドレス（SHA-256）                                                                        |
| `./assets`         | 変更されないものとしてキャッシュできる静的ファイルの判定と `Cache-Control` の解析                                    |
| `./bundle`         | デプロイ用バンドルのスキーマと `BUNDLE_VERSION`                                                                      |
| `./cache`          | ランタイムが扱うキャッシュのエントリー、タグ、鮮度                                                                   |
| `./cron`           | cron 式、次回実行日時、プロジェクトの cron ジョブのスキーマ                                                          |
| `./deployment`     | デプロイのフィンガープリントとシェルから読み取るビルド ID                                                            |
| `./images`         | 画像最適化のリクエスト分類、許可する取得元、形式、ヘッダー                                                           |
| `./manifest`       | エッジが配信に使うプロジェクトマニフェスト（ルート、ファイル、ヘッダールール）                                       |
| `./next`           | Next.js のセキュリティー上の最低バージョン、キャッシュと WebSocket のブリッジ                                        |
| `./paas`           | [エッジと Function 間のプロトコル](/docs/reference/protocol)（ヘッダー、ミドルウェアの結果、認証用と開発用の変数名） |
| `./request`        | リクエストの分類、コンテントネゴシエーション、CSP の nonce                                                           |
| `./schema`         | Zod 4 の API のうちスキーマが使う範囲を実装したバリデーター                                                          |
| `./util`           | バイト列、サイズ制限付きの本文、ID、CRC-32、処理期限                                                                 |
| `./paas/go-proxy`  | Go プロキシーのバインディング `UPWIND_GO_PROXY` と、それをホストする Function の判定                                 |
| `./paas/python`    | Python Function のバインディング `UPWIND_PYTHON` と、そのリクエストに付けるヘッダー                                  |
| `./source-archive` | コンパクトなソースマップと一緒に保存する元のソース                                                                   |
| `./embedded-wasm`  | :badge[次のリリース]{tone="next"} パッケージのコードから取り出した WebAssembly の代わりに置くデータ                  |

## 非公開パッケージ

リポジトリー内にあり、npm では公開していません。`upwind` に組み込んで配布します。`@stayingupwind/telemetry` は `create-upwind` にも組み込みます。`upwind` のビルド時に `@stayingupwind/local`（`upwind preview` 用）、`@stayingupwind/deploy` と `@stayingupwind/host`（`upwind deploy` 用）、`@stayingupwind/telemetry` を `dist/` にまとめます。また、`upwind deploy` と `upwind preview` が実行する Worker を `@stayingupwind/cache`、`@stayingupwind/edge`、`@stayingupwind/local`、`@stayingupwind/workflow` から作成し、`dist/shipped/` に書き出します。

| パッケージ                 | 概要                                                                                                                                                                                                                                         | 依存関係                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/cache`     | デプロイのランタイムキャッシュ。各スコープの管理元、その前段のゲートウェイと制御用エントリーポイント、Function 用のアクセスクライアント                                                                                                      | `core`、`host`、`runtime`、`hono`、`zod`。ピア依存関係は `adapter`                                        |
| `@stayingupwind/deploy`    | ビルド結果からデプロイ時に組み立てるエッジ用マニフェスト、保存するシェル、配信計画、初期データ入りキャッシュ、各 Function のバインディング、ポインター                                                                                       | `core`, `host`                                                                                            |
| `@stayingupwind/edge`      | デプロイの前段のエッジ。シェルを先に返すドキュメントとその続き、ファイルと画像、プリフェッチ用セグメント、ミドルウェア、キャッシュの読み込み、ポインターを処理                                                                               | `core`, `host`                                                                                            |
| `@stayingupwind/host`      | エッジ、キャッシュ、デプロイで共有する配信ポリシー、ポインター、キャッシュの仕様、オブジェクトの保存場所                                                                                                                                     | `core`, `zod`                                                                                             |
| `@stayingupwind/local`     | Miniflare 上でエッジ、キャッシュ、プリフェッチ用 Worker、Function を動かし、デプロイ時と同じ構成でビルド結果を 1 台のマシンから配信                                                                                                          | `adapter`、`cache`、`core`、`deploy`、`edge`、`host`、`miniflare`、`rolldown`、`tldts`。Node.js `>=24.10` |
| `@stayingupwind/telemetry` | 2 つの CLI が送る匿名の利用データの内容、送信処理、送信を止める設定（[`upwind telemetry`](/docs/reference/cli#upwind-telemetry) を参照）                                                                                                     | なし。Node.js `>=24`                                                                                      |
| `@stayingupwind/workflow`  | :badge[次のリリース]{tone="next"} デプロイ先で [Workflow SDK](/docs/storage/workflow-sdk) を動かす World。プロジェクトの実行を Durable Objects に保存する Worker、メッセージを各デプロイに渡す Worker、Function からそれらを使うクライアント | `core`                                                                                                    |

## パッケージ間の連携

| 段階                     | 使用するパッケージ                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 開発                     | `upwind dev` がプロジェクトの Next.js を実行し、アプリのコードでは `@stayingupwind/sdk` と `@stayingupwind/auth` を使用                     |
| ビルド                   | `upwind build` が `@stayingupwind/adapter` を指定して `next build` を実行し、アダプターが各 Function に `@stayingupwind/runtime` を組み込む |
| プレビューまたはデプロイ | `upwind` が非公開パッケージから組み込んだエッジ、キャッシュ、デプロイ用コードを使ってバンドルを配信またはアップロード                       |
| ホストでの配信           | エッジと Function が `@stayingupwind/core` のプロトコルで通信                                                                               |

## 関連ページ

::::cards
:::card{title="リリース状況" href="/docs/resources/release-status"}
現行リリースの内容、バージョンの仕組み、リリース手順を紹介します。
:::

:::card{title="コントリビューション" href="/docs/resources/contributing"}
リポジトリーの構成とリリース方法を説明します。
:::

:::card{title="仕組み" href="/docs/concepts/how-it-works"}
これらのパッケージが構成するアーキテクチャーを解説します。
:::
::::
