---
title: Upwind の仕組み
description: '`next build` の中でのアダプターの役割から、Function が実行する処理、エッジとホストが提供する機能、各 `upwind` コマンドの位置づけまで、システムの全体像を説明します。'
---

Upwind は、プロジェクトの `next build` の中で動き、1 つのデプロイ用バンドルを書き出す**アダプター**と、そのバンドルをエッジの背後にある複数の Function として配信する**ランタイム**で構成されます。このページでは、アプリのソースコードからリクエストに応答するまでの流れをたどり、各部分の役割を説明します。書いたコードがどう扱われるかを知りたいアプリ開発者と、Upwind のビルド成果物を配信したいホストやプラットフォームの開発者が対象です。

::diagram{name="architecture" alt="3 つのパネルで示す処理の流れ。ビルド時には、アプリの next build が Adapter API 経由で @stayingupwind/adapter を呼び出します。アダプターは .arkor/ に bundle.json、内容のハッシュを名前にした blob、app Function を書き出します。proxy.ts がある場合は middleware Function も書き出します。.arkor/ は upwind deploy でアップロードするか、ホストに渡します。リクエスト時には、ホストのエッジがストレージから静的ファイルとプリレンダリング済みのシェルを配信し、proxy.ts 用の middleware Function を実行します。レンダリングと PPR の再開には app Function を呼び出します。"}

## 構成要素

各部分は [Upwind リポジトリー](https://github.com/arkorlab/upwind)のパッケージです。アプリにインストールするのは基本的に 2 つです。残りはビルド成果物に組み込まれるか、`upwind` CLI が使います。

| パッケージ                                                | 役割                                                                                                              | 実行場所・タイミング                     | npm での公開                                                |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------- |
| `upwind`                                                  | CLI。`upwind dev`、`upwind build`、`preview`、`inspect`、`deploy`、`start`、`migrate`、デプロイの管理             | 手元のマシン、CI                         | 公開                                                        |
| `create-upwind`                                           | `pnpm create upwind` と、生成されるアプリ                                                                         | 作成時に 1 回                            | 公開                                                        |
| `@stayingupwind/adapter`                                  | `next build` の中で `.arkor/` を書き出し、Function をビルド                                                       | `next build` の中                        | 公開                                                        |
| `@stayingupwind/runtime`                                  | すべての Function が実行するコード。アダプターが各 Function に組み込むため、自分でのインストールは不要            | Function の中                            | 公開                                                        |
| `@stayingupwind/core`                                     | 共通の仕様。バンドルのスキーマ、リクエストの分類、キャッシュの定義、エッジと Function 間のプロトコル              | 上記すべてがインポート                   | 公開                                                        |
| `@stayingupwind/sdk`                                      | アプリのコードから D1、KV、R2、Workers AI、Durable Objects にアクセスするための SDK                               | アプリのコード                           | 公開                                                        |
| `@stayingupwind/auth`                                     | 設定なしで使える Better Auth                                                                                      | アプリのコード                           | 公開                                                        |
| `@stayingupwind/edge`、`cache`、`host`、`deploy`、`local` | Upwind 独自のエッジ、ランタイムキャッシュ、両者の共通仕様、デプロイ時の構成の組み立て、1 台のマシンで動く実行環境 | `upwind preview` と `upwind deploy` の中 | 非公開。ワークスペース内のパッケージで、`upwind` CLI に同梱 |
| `@stayingupwind/telemetry`                                | `upwind` と `create-upwind` の[利用状況の送信](/docs/reference/cli#upwind-telemetry)と、その無効化                | `upwind` と `create-upwind` の中         | 非公開。ワークスペース内のパッケージで、両方に同梱          |

アプリには `upwind` と `@stayingupwind/adapter` を開発用の依存関係として追加します。ストレージを使う場合は `@stayingupwind/sdk`、ログイン機能を使う場合は `@stayingupwind/auth` も追加します。全パッケージのバージョン番号は共通です。エントリーポイントの一覧は[パッケージ](/docs/reference/packages)をご覧ください。

## Adapter API

Next.js 16.2 で [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) が安定版になりました。アダプターは `next build` が読み込み、次の 2 つのタイミングで呼び出すモジュールです。

| フック                            | Next.js が呼び出すタイミング                                               | Upwind のアダプターが行う処理                  |
| --------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------- |
| `modifyConfig(config, { phase })` | 各フェーズで 1 回。ビルドや開発サーバーが解決済みの `next.config` を使う前 | ビルドに使う設定を調整（後述）                 |
| `onBuildComplete(context)`        | `next build` が `.next/` を書き出した後                                    | Next.js が渡す情報を読み、`.arkor/` を書き出す |

Next.js 16.5 では `getCapabilities` も呼び出します。`modifyConfig` の後、出力を書き出す前に 1 回だけです。Upwind はここで、デプロイが条件なしで配信できるプリレンダリング結果を伝えます。詳しくは[アダプターが Next.js から読み取る内容](/docs/reference/adapter#what-the-adapter-reads-from-nextjs)をご覧ください。

`onBuildComplete` が受け取るコンテキストには、アプリ全体の情報が含まれています。`routing`（ルートテーブルの全フェーズを正規表現にコンパイルしたもの）、`outputs`（各ページ、ルートハンドラー、API ルート、ミドルウェア、プリレンダリング結果、静的ファイルと、それぞれに必要なファイル）、解決済みの `config`、`distDir`、`projectDir`、`repoRoot`、`buildId`、`nextVersion` です。Upwind はこの情報からバンドルを書き出すので、`.next/` を解析してアプリの構成を推測する必要はありません。

アダプターの名前は `upwind` です。Next.js に読み込ませる方法は 2 つあります。1 つ目は設定ファイルでの指定です。

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

2 つ目は環境変数での指定です。ホストはこの方法でアプリの設定を変更せずにビルドできます。

```sh
NEXT_ADAPTER_PATH=$(node -e "console.log(require.resolve('@stayingupwind/adapter'))") next build
```

`adapterPath` を `next.config` で指定すると `NEXT_ADAPTER_PATH` より優先されます。`NEXT_ADAPTER_PATH` が空なら、アダプターを指定していないことになります。`create-upwind` で作ったプロジェクトでは `adapterPath` が設定済みなので、Upwind 専用の設定がない CI のステップでも、通常の `next build` で `.arkor/` が生成されます。

## `next build` の中でアダプターが行う処理

### ビルド前の `modifyConfig`

`phase-production-build` では、アダプターは必要な項目だけを変更します。主な変更は次のとおりです。全項目は[アダプターのリファレンス](/docs/reference/adapter#what-the-adapter-changes-in-your-config)をご覧ください。

- **内容で識別するアセット。** `supportsImmutableAssets` を設定し、Next.js が無期限にキャッシュできる `/_next/static/immutable/*` のファイルを書き出すようにします。Next.js 16.2 ではこの設定は無視されます。[Next.js の対応状況](/docs/concepts/nextjs-support#what-a-build-before-163-does-not-carry)をご覧ください。
- **ストレージをバインドする場合はレンダリングを 1 プロセスに制限。** `upwind build` がプロジェクトのローカルストレージをバインドし（`UPWIND_LOCAL_RESOURCES=1` を設定）、`experimental.cpus` を明示的に指定していない場合、アダプターは `experimental.cpus` を `1` に設定し、その旨を表示します。ローカルストレージのディレクトリーを同時に使えるランタイムは 1 つだけなので、プリレンダリング中にストレージを読むページは 1 つを除くすべてのプロセスで失敗するためです。別の値を使うには `experimental.cpus` を明示的に指定します。Bun では、指定した値にかかわらず常に 1 プロセスです。
- **サーバーのチャンクに含めないパッケージ。** Cloudflare ターゲットでは、`postgres` と `@modelcontextprotocol/server` を `serverExternalPackages` に追加します。すでにそこか `transpilePackages` に指定してあるものは追加しません。これにより Function のバンドラーがそれぞれのインポートを認識でき、[リクエストごとに動作する PostgreSQL クライアント](/docs/storage/database#postgresql)と、コードを生成せずにスキーマを検証する MCP サーバーが使えるようになります。
- **ソースマップ。** ホストが要求した場合、`productionBrowserSourceMaps` と `experimental.serverSourceMaps` を有効にします。デプロイ時にソースが公開されないよう、後で `.map` ファイルをすべて静的ファイルから除外します。
- **クライアントの計測コード。** ホストが渡した場合、ビルド成果物に書き込み、Next.js の `instrumentationClientInject` で指定します（Next.js 16.3 以降）。
- **Workflow SDK の World。** アプリが SDK を使う場合、組み込みの World をエイリアスで差し替えます。Function ではファイルシステムも Vercel のキューも使えないためです。

また、`distDir` が `public/` の中にある場合は、ビルドを始める前に失敗させます。`public/` のファイルはすべて配信されるためです。

`phase-development-server` では、`upwind dev` が前段にあるときに、開発サーバーのルーティングで `/__upwind` を予約します。[フロントドアと /\_\_upwind](/docs/concepts/front-door#the-prefix-is-reserved-twice)をご覧ください。[Rust のルートハンドラー](/docs/develop/rust)があるアプリでは、どちらのフェーズでもバンドラーをそのために設定します。

### ビルド後の `onBuildComplete`

ここでバンドルが作られます。アダプターは次の順で処理します。

1. **プロジェクトの宣言を読み込みます。** `next.config` と同じ場所で `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、ホストが追加したファイル名、`vercel.json` の順に探し、最初に見つかったファイルから cron ジョブと `functions.split` の設定を読みます。どのホストでも実行できない cron ジョブがあれば、ファイルを書き出す前にビルドが失敗するよう、最初に読み込みます。[設定](/docs/develop/configuration)をご覧ください。
2. **`.arkor/` を空にします。** このディレクトリーはアダプター専用です。自分で入れたファイルも次のビルドで削除されます。
3. **デプロイ ID を決めます。** `NEXT_DEPLOYMENT_ID` が設定されていればその値を使い、正しいデプロイ ID（`dpl_…`）でなければビルドを失敗させます。未設定なら ID を生成し、アセットに ID が付かないことを警告します。
4. **アプリの構成要素を集めます。** 全エントリーポイント、プリレンダリング結果、静的ファイル、`public/` ディレクトリー、Next.js のマニフェスト、プリレンダリング済みページの本文が対象です。
5. **全ファイルを blob として書き出します。** 保存先は `.arkor/blobs/` で、各ファイルのバイト列の SHA-256 を名前にします。
6. **Function をビルドします。** `app` Function は必ず作成します。`middleware` Function は `proxy.ts` または `middleware.ts` がある場合に、`workflow` Function は Workflow SDK を使う場合に、`goProxy` Function は [Go Proxy](/docs/develop/go-proxy) のマッチャーに条件がある場合に作成します。さらにホストが登録した Durable Object クラスごとに 1 つずつ作成し、大規模なアプリの分割をホストが許可していれば app Function を追加します。[Python Functions](/docs/develop/runtimes#python-functions) はバンドルせず、ホストのコンテナーで動かすためのアーカイブにまとめます。
7. **各 Function を検査し**（後述）、実行できないものがあればビルドを失敗させます。
8. **`bundle.json` を書き出します。** 書き出す前に `@stayingupwind/core` のバンドルスキーマに従って検証します。`dependencies.json` も書き出します。
9. **書き出した内容を報告します。**

```console nocopy
@stayingupwind/adapter: wrote .arkor/bundle.json (12 prerenders, 48 static files, 73 blobs)
```

アダプターに認証情報は不要で、外部サービスを呼び出すこともありません。ビルドを実行する `upwind` CLI は、[無効にしない限り](/docs/reference/cli#upwind-telemetry)匿名の利用状況を送信します。生成される全ファイルについては[ビルド出力](/docs/concepts/build-output)をご覧ください。

### パッチの内容と理由

Function は複数のモジュールをまとめてアップロードしたものです。ディスクを備えた Node.js サーバーのように、実行時に `.next/` ディレクトリーを読むことはできません。Next.js の出力のうちディスクを前提とした部分は、アダプターがバンドル時に書き換えます。書き換え処理は 1 つずつ [`packages/adapter/src/patches/`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/index.ts) 配下のモジュールに分かれ、それぞれが変更内容を `dependencies.json` に記録します。代表例を紹介します。

| パッチ                               | 変更内容                                                                                                      | 理由                                                                                                           |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `turbopack-runtime`                  | Turbopack ランタイムの `require(path.resolve(RUNTIME_ROOT, chunkPath))` を静的なチャンクのテーブルに置換      | ファイルパスを動的に計算する `require` はバンドルできないため                                                  |
| `load-manifest`                      | Next.js のマニフェストローダーでクライアント参照マニフェストを `node:vm` で評価する処理をやめ、ビルド時に評価 | Function には `vm` のサンドボックスがないため                                                                  |
| `wasm-loader`、`runtime-wasm-loader` | Turbopack の WebAssembly ローダーが Function 同梱のモジュールを読み込むように変更                             | Function は実行時にファイルから WebAssembly をコンパイルできないため                                           |
| `vercel-og`、`vercel-og-font`        | `next/og` がエッジ向けビルドを遅延読み込みし、フォールバック用のフォントを Function から読み込むように変更    | Node.js 向けビルドのインポートはどのバンドラーでも追跡できず、WebAssembly とフォントをディスクから読み込むため |
| `instrumentation`                    | 動的な `require` による `instrumentation.ts` の読み込みを、ファイル自体または空のモジュールに置換             | Turbopack ランタイムと同じ理由                                                                                 |
| `cache-handlers`                     | 独自の `cacheHandler` と `cacheHandlers` を Function から読み込むように変更                                   | Function に同梱されるため。[キャッシュ](/docs/concepts/caching#your-own-cache-handlers)を参照                  |

各パッチは Next.js のコードで対象の箇所との完全一致を探し、見つからなければビルドを失敗させます。実行時に壊れる Function の出荷を防ぐためです。対応範囲内の Next.js の全リリースで各パッチをどう検証するかは、[Next.js の対応状況](/docs/concepts/nextjs-support#how-upwind-keeps-up-with-nextjs)で説明しています。

### ビルド時の検査

実行時に Function が失敗する次のケースでは、アダプターがビルドを失敗させます。

- **実行できないコード。** `require("vm")` や `runInNewContext`、ランタイムが `nodejs_compat` で提供する一覧にない Node.js 組み込みモジュール、バンドラーが解決できないモジュール、バンドルに含まれないものをエラー処理なしで動的に読み込む `require` が該当します。`try` 内での動的な読み込みは `catch` が失敗を処理する場合に限り許可され、`guardedRequires` に記録されます。
- **大きすぎる Function。** 非圧縮で 64 MiB を超えるとビルドは失敗し、サイズの大きなモジュール名が表示されます。`upwind build` または `upwind deploy` でビルドすると、先に[大きなプリレンダリング済みページを Function から除外](/docs/develop/large-apps#large-prerendered-pages)します。参考として gzip 圧縮後のサイズも `dependencies.json` に記録されます。
- **ファイル名の衝突。** `runtime.json` など、Function が自分のモジュールに使っている名前と、アプリが実行時に読むファイルの名前が重複する場合です。
- **デプロイできない `distDir`。** `public/` の中にあり、ビルドのサーバーコードと鍵まで配信されてしまう場合や、プロジェクトディレクトリー自体またはその親ディレクトリーである場合です。プロジェクトの外にある `distDir` は問題ありません。Function には [`.upwind-build/` の下](/docs/concepts/build-output)に含めます。

## Function

Function の実体は Worker です。エントリーモジュールとそこからインポートするモジュールをまとめてアップロードし、ビルド対象の互換日付とフラグを指定します。app、middleware、workflow の各 Function はいずれも `index.mjs` がエントリーで、これは `@stayingupwind/runtime` を `workerd` と `worker` の条件でバンドルしたものです。Durable Object 用の Function では `durable-object.mjs` がエントリーです。各 Function の違いは、同梱する内容にあります。

| モジュール                       | 型            | 内容                                                                                         |
| -------------------------------- | ------------- | -------------------------------------------------------------------------------------------- |
| `index.mjs`                      | `esm`         | ランタイム。リクエストの処理、ルーティング、キャッシュクライアント、エッジとの通信プロトコル |
| `app.cjs`                        | `commonjs`    | アプリと Next.js のサーバーコード。パッチを適用し Rolldown でバンドルしたもの                |
| `edge.cjs`                       | `commonjs`    | `export const runtime = 'edge'` を指定したルート（存在する場合）                             |
| `runtime.json`                   | `text`        | ホストしか読まないフィールドを省いたランタイム用のバンドル                                   |
| `.next/…`                        | `text`        | Next.js のマニフェスト。`/bundle/…` にマウント                                               |
| `blobs/<sha256>`                 | `data`        | Function が直接返すプリレンダリング済みの本文                                                |
| `wasm.mjs`、`wasm/<sha256>.wasm` | `esm`、`wasm` | アップロード時に 1 回だけコンパイルされる WebAssembly モジュール                             |

どの Function も互換日付を `2026-09-15` に固定し、`nodejs_compat` と `global_fetch_strictly_public` を有効にしてビルドします。日付を固定するのはプラットフォーム側の既定値が変わってもデプロイの挙動を変えないためです。`global_fetch_strictly_public` により、自分のホスト名への `fetch()` も `next start` と同じようにフロントドアを経由します。これは Server Action でリダイレクトした後、Next.js が自分のページを取得する際に使われます。:badge[次のリリース]{tone="next"} さらに 2 つのフラグで Node.js と挙動をそろえます。`fetch_redirect_error` により、`fetch(url, { redirect: 'error' })` はサーバーがリダイレクトを返した場合にだけ失敗します。`enable_request_signal` により、応答の前にクライアントが離れると `request.signal` が中止されます。

ランタイムはビルド時に作ったルートテーブルを使い、Next.js の `@next/routing` で各リクエストをルーティングします。次に、ページのレンダリング、プリレンダリング済みシェルの再開、古くなったエントリーの再生成、ミドルウェアだけの実行のうち、どれで応答するかを決めます。[リクエストの処理](/docs/concepts/requests)ではこの流れを追います。

| Function                         | ビルド時に作られる条件                                              | 実行内容                                                                                         |
| -------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `app`                            | 常に作成                                                            | 全ページ、ルートハンドラー、API ルート。エッジから丸ごと渡されたリクエストではミドルウェアも実行 |
| `middleware`                     | `proxy.ts` または `middleware.ts` がある場合                        | ミドルウェアだけ。エッジはアプリを起動する前に実行できる                                         |
| `app-2`、`app-3`、…              | ホストが分割を許可し、アプリがホストの上限を超えた場合              | 共有コードに基づいてグループ化したルートの一部                                                   |
| `workflow`                       | アプリが Workflow SDK（`workflow` 5.x）を使う場合                   | SDK の QuickJS エンジン上でアプリのワークフローとステップを実行                                  |
| Durable Object クラスごとに 1 つ | ホストが `createAdapter({ durableObjects })` でクラスを登録した場合 | アプリのソースからビルドしたクラス                                                               |

## エッジ

リクエストが最初に届くのがエッジです。バンドルのルーティングテーブルを読み、リクエストごとにストレージから応答できるか、Function を起動する必要があるかを判断します。

- **静的ファイル**（`/_next/static/` と `public/` の全ファイル、Next.js が出力する小さなファイル）は `staticFiles` に記載された blob をストレージから取得して配信します。
- **プリレンダリング済みページ**はストレージから配信します。Partial Prerendering では、エッジが静的シェルをすぐに送信し、Function がストリーミングで返す続きの部分を順次差し込みます。
- **ミドルウェア**はリクエストがマッチャーに一致すると、ほかのどの処理よりも先に `middleware` Function で実行されます。
- **`/_next/image`** ではバンドルの `images` 設定に従い、エッジで画像を最適化します。
- **それ以外**はすべて `app` Function に渡します。エッジで処理済みの内容は `x-arkor-*` ヘッダーで伝えます。

Upwind が提供するエッジは `@stayingupwind/edge` です。単体では公開しておらず、`upwind preview` と `upwind deploy` が実行します。ホスト独自のエッジを実装することもできます。バンドルのスキーマと `x-arkor-*` [プロトコル](/docs/reference/protocol)に従ってください。

## ストレージ

ストレージには用途の異なる 2 種類があります。

- **バンドル自体のファイル**（静的ファイル、プリレンダリング済みの本文、Function のモジュール）は blob です。内容に応じた名前を持ち、変更できず、アップロードごとに 1 回書き込まれます。読み込むのはエッジで、アプリのコードから直接読むことはありません。
- **アプリのデータ**（D1 データベース、KV 名前空間、R2 バケット、Workers AI、Durable Objects）は [`@stayingupwind/sdk`](/docs/storage/overview) 経由で読み書きします。SDK がプロセスにバインドされたストレージを見つけるため、コードでの設定は不要です。

データの保存先はアプリの実行環境によって異なります。

| 実行環境                              | ストレージ                                                                                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`                          | Miniflare 経由で使う手元の `.upwind/` 配下のストレージ                                                                                        |
| `upwind build`                        | 開発時と同じ `.upwind/` のストレージ。ページのプリレンダリング中にも読み込み可能（例として、`generateStaticParams` で D1 からスラッグを取得） |
| `upwind preview`                      | `deploy.storage` で指定した名前の、プレビュー専用の空のストレージ。停止時に破棄                                                               |
| `upwind deploy`                       | 自分の Cloudflare アカウント上で `deploy.storage` に指定した D1 データベース、KV 名前空間、R2 バケット                                        |
| 通常の `next dev` または `next build` | バインドなし。SDK を使うと例外が発生                                                                                                          |

## ランタイムキャッシュ

ISR、`"use cache"`、キャッシュを使う `fetch`、`revalidateTag` では、リクエストが終わっても残り、Function の全インスタンスで共有できるキャッシュが必要です。ランタイム自体は何も保持せず、読み書きをすべて**キャッシュホスト**に任せます。これはホストがバンドルのビルド時に指定するモジュール（`createAdapter({ cacheHostModule })`）で、アダプターが全 Function に組み込みます。キャッシュホストがなければ、読み込みは毎回ミスになり、アプリはビルド時の出力を配信します。

どのビルドでキャッシュホストが指定されるか、タグとキーの仕組み、独自のキャッシュハンドラーを使う場合の違いは、[キャッシュ](/docs/concepts/caching)で説明します。

## ホストとの接点

**ホスト**とは、`.arkor/` を受け取って配信する仕組みのことです。Upwind の `upwind deploy` も、独自のプラットフォームもホストになれます。両者の共通インターフェースがバンドルです。ホストがアプリを配信するのに `.next/` の読み込みや `next start` の実行、Next.js のインストールは不要です。ホストが行うことは次のとおりです。

1. **blob を保存します。** 各 blob の SHA-256 を名前として保存し、それぞれの `contentType` を使って静的ファイルとプリレンダリング結果を配信します。
2. **各 Function をアップロードします。** `functions` にあるものをそれぞれ `mainModule`、`modules`、`compatibilityDate`、`compatibilityFlags` とともに Worker としてアップロードします。
3. **エッジを動かします。** バンドルの `routing`、`middleware.matchers`、`prerenders`、`staticFiles` に従ってルーティングし、Function とは `x-arkor-*` プロトコルで通信します。
4. **ストレージをバインドします。** アプリが SDK 経由で読むストレージを用意し、宣言された `crons` をスケジュールどおりに実行します。
5. **ビルド時に独自のモジュールを指定します。** 次のようなホスト独自のアダプターでビルドします。

```ts title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  cacheHostModule: '/abs/path/to/cache-host.mjs',
  workflowWorldModule: '/abs/path/to/world.mjs',
});
```

このファイルを `NEXT_ADAPTER_PATH` に指定して、アプリの `next build` を実行します。

| `createAdapter` のオプション                        | ホストが指定するもの                                                                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `cacheHostModule`                                   | ランタイムがキャッシュの読み書きに使うモジュール                                                                               |
| `workflowWorldModule`                               | Workflow SDK が実行情報を保存する World                                                                                        |
| `durableObjects`                                    | ホストが登録する Durable Object クラス。クラスごとに Function としてビルド                                                     |
| `functions.split`                                   | 大規模アプリを複数の Function に分割する許可と上限                                                                             |
| `instrumentationModules`                            | ホスト独自のモジュール。`register` と `onRequestError` はアプリの `instrumentation.ts` より先に実行                            |
| `clientInstrumentationSource`                       | React のハイドレーション前にブラウザーで実行するソース                                                                         |
| `hostConfigFiles`                                   | プロジェクト設定の読み込み元として、`upwind.*` の後、`vercel.json` の前に探す追加のファイル名                                  |
| `sourceMaps`                                        | ソースマップを配信対象外の blob として保持（`true` または `'project'`）                                                        |
| `unshippedOutputs`                                  | プリフェッチセグメントを独自のストレージから配信するホスト向けに、Function からそのデータをすべて除外（`'prefetch-segments'`） |
| `unshippedPrerenderBodies`                          | 大きなプリレンダリング済みの本文を Function から除外                                                                           |
| `target`                                            | Workers 向け（既定）またはネイティブ Node.js サーバー向けのビルド                                                              |
| `cloudflareWorkflows`、`edgeInstrumentationModules` | Cloudflare Workflows のクラスと、エッジランタイム用の計測コード                                                                |
| `classInstrumentationModules`                       | 各 Durable Object と Workflow Worker で、クラスより先に `register` が実行されるホスト独自のモジュール                          |

各オプションの詳細は[アダプターリファレンス](/docs/reference/adapter)、エッジと Function 間の全ヘッダーは[プロトコルリファレンス](/docs/reference/protocol)にあります。ホストを構築する手順は[その他のホスト](/docs/deploy/other-hosts)をご覧ください。

## 各コマンドの役割

| コマンド                                     | 実行内容                                                                                                                               | 出力または配信内容                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `upwind dev`                                 | フロントドアの背後で同じプロセス内にプロジェクトの Next.js 開発サーバーを起動                                                          | `http://localhost:3000` でアプリと `/__upwind` を提供。`.upwind/` にローカルストレージを保存 |
| `upwind build`                               | アダプターを指定し、ローカルストレージをバインドし、アダプターに Upwind のキャッシュホストを渡して、プロジェクトの `next build` を実行 | `.next/` と `.arkor/`。キャッシュがバインドされた環境では Function がキャッシュを保持        |
| `upwind preview`                             | 1 つの Miniflare で Upwind のエッジ、ランタイムキャッシュ、アプリの Function を実行                                                    | `.arkor/` をデプロイ時と同じ構成で `http://localhost:3000` に配信                            |
| `upwind deploy`                              | デプロイ ID を指定して `upwind build` を実行後、自分の Cloudflare アカウントにアップロード                                             | エッジ Worker、各 Function の Worker、キャッシュ、KV、R2                                     |
| `upwind build --target=node`、`upwind start` | ネイティブ Node.js サーバー向けのビルドとサーバーの起動                                                                                | `.arkor/node/`                                                                               |
| `next build`（`adapterPath` 設定済み）       | Upwind CLI を介さずに同じビルドを実行                                                                                                  | `.arkor/`。ランタイムのキャッシュホストはなく、ローカルストレージのバインドもなし            |
| `next dev`                                   | Next.js 単体                                                                                                                           | アプリのみ。フロントドアも `/__upwind` もなし                                                |

`upwind dev` と `upwind build` は Next.js を同梱していません。プロジェクトが依存している `next` を使い、見つからなければ起動しません。

## アプリ側で変わらないこと

アプリは通常の Next.js アプリのままです。ページを動かすために Upwind から何かをインポートする必要はありません。Upwind を外す変更も一度に済みます。`next dev` と `next build` を `package.json` に戻し、開発用の依存関係 2 つと `adapterPath` の行を削除します。置き換えが必要なのは、`@stayingupwind/sdk` 経由でストレージを読むコードと、`upwind.config.ts` で宣言した cron ジョブです。

## 関連ページ

::::cards
:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`.arkor/` 配下の全ファイル、`bundle.json` の全フィールドとその確認方法。
:::

:::card{title="リクエストの処理" href="/docs/concepts/requests"}
エッジから Function まで、ミドルウェア、プリレンダリング結果、キャッシュを経由するリクエストの流れ。
:::

:::card{title="キャッシュ" href="/docs/concepts/caching"}
ISR と `"use cache"` の保存先と、ビルド時に指定が必要なもの。
:::

:::card{title="フロントドアと /__upwind" href="/docs/concepts/front-door"}
`upwind dev` が開発サーバーの前段に置くものとその理由。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
ホスト向けの `createAdapter` の全オプション。
:::

:::card{title="その他のホスト" href="/docs/deploy/other-hosts"}
独自のプラットフォームからバンドルを配信する方法。
:::
::::
