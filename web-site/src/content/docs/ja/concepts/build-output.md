---
title: ビルド出力
description: アダプターが `.arkor/` 配下に書き出す全ファイルを紹介します。`bundle.json` の各フィールド、内容で識別する blob、Function、`dependencies.json` とその確認方法を説明します。
---

`next build` が完了すると、アダプターは `.arkor/` というディレクトリーを `.next/` と同じ階層に書き出します。デプロイに必要なものはすべてここにあります。ホストはこのディレクトリーをアップロードして配信でき、プロジェクトのほかのファイルは必要ありません。このページでは、ビルド成果物の内容を知りたいアプリ開発者と、それを読み込むホストの開発者に向けて、全ファイルと `bundle.json` の全フィールドを説明します。

ここで扱う内容のスキーマは [`packages/core/src/bundle/schema.ts`](https://github.com/arkorlab/upwind/blob/main/packages/core/src/bundle/schema.ts) にあります。アダプターは書き出す前にバンドルをこのスキーマで検証するので、`bundle.json` があればそのファイルは検証を通過しています。

## ディレクトリーの構成

```text title=".arkor/"
.arkor/
├── bundle.json        # マニフェスト。バージョン、設定、ルーティング、エントリーポイント、プリレンダリング結果、静的ファイル、Function
├── dependencies.json  # 各 Function の同梱内容、パッチ、インポートを確認するための情報
└── blobs/
    ├── 3f9a…e1c0      # bundle.json が参照する各ファイル。バイト列の SHA-256 が名前
    └── …
```

- **`.arkor/` はアダプター専用です。** `next build` の最後にアダプターが書き込みを始める際、空にします。自分のファイルを置かないでください。
- **アダプターの実行前にビルドが失敗すると、前回の `.arkor/` がそのまま残ります。** `bundle.json` も残ります。型エラーやプリレンダリングの失敗で、アダプターを呼び出す前に `next build` が停止するためです。ビルドの成否は終了ステータスで判断してください。`bundle.json` の有無だけでは判別できません。
- **場所は常にプロジェクトのルート**で、`next.config` と同じ階層です。`distDir` の設定には左右されません。`distDir` がプロジェクト外にあってもビルドできます。その場合、Function はビルドのファイルを `.upwind-build/` の下に含めます。ビルドに失敗するのは、`distDir` がプロジェクトディレクトリー自体かその親ディレクトリーである場合と、`public/` の中にある場合だけです。
- **アダプターの処理中にビルドが失敗すると、不完全なディレクトリーが残ることがあります。** `blobs/` と `work/` があるのに `bundle.json` がない状態です。アダプターは処理が完了したときだけ `work/` を削除します。`bundle.json` がない場合はビルドされていないものとして扱ってください。
- **`.gitignore` に追加してください。** `create-upwind` では `.upwind/` とともに追加済みです。ビルドはソースから再現できるので、このディレクトリーはアップロードするか CI で保管し、コミットには含めません。`.arkor/` と `.upwind/` は、それぞれ中身をすべて除外する `.gitignore` を自分で持ちます。プロジェクトの `.gitignore` に書かれていなくても、Git には表れません。0.9.0 では、[行が抜けていると Tailwind CSS の出力が変わります](/docs/resources/troubleshooting#the-stylesheet-has-classes-that-nothing-uses)。

## バージョン管理と `v`

`bundle.json` の先頭はバージョン番号 `v` です。読み込み側は未知のバージョンを拒否する必要があります。バージョンを分けるのは、追加された部分を無視すると配信内容が誤ってしまうためです。たとえば分割の仕組みを知らないホストは最初の Function をアプリ全体として扱い、ほかの Function のルートすべてに「見つかりません」と返してしまいます。

| `v`        | 複数の Function に分割 | 追加内容                                                           |
| ---------- | ---------------------- | ------------------------------------------------------------------ |
| `1`        | なし                   | 最初のバンドル                                                     |
| `2`        | あり                   | ルートを複数の app Function に分割（`functions.split`）            |
| `3`        | なし                   | ヘッダーの `$` 参照を 1 回で展開（`routerReferences: "one-pass"`） |
| `4`        | あり                   | `3` の分割版                                                       |
| `5`        | なし                   | ホストが登録した Durable Object クラス                             |
| `6`        | あり                   | `5` の分割版                                                       |
| `7`、`8`   | なし、あり             | Containers を使う Durable Objects                                  |
| `9`、`10`  | なし、あり             | Cloudflare Workflows のクラス                                      |
| `11`、`12` | なし、あり             | ネイティブ Function（`runtime: "node-container"`）                 |
| `13`、`14` | なし、あり             | Go プロキシー                                                      |

偶数バージョンを使うのは分割されたバンドルだけで、分割時は必ず偶数になります。`3` から `14` にだけ `routerReferences` が含まれます。アダプターは通常 `3`（分割時は `4`）を使い、ビルドに応じて必要な機能が加わった新しいバージョンを使います。たとえばホストが Durable Objects を登録した場合は `5` または `6` です。古いアダプターで作ったバンドルのために、スキーマは今も `1` と `2` を受け付けます。

## `bundle.json` の各フィールド

`bundle.json` は整形済みの JSON です。トップレベルのフィールドは次のとおりです。

| フィールド           | 型                  | 内容                                                                                                                                                                                      |
| -------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v`                  | number              | バンドルのバージョン（前述）                                                                                                                                                              |
| `deploymentId`       | string              | `dpl_` に続く Base58 の 21 文字。`NEXT_DEPLOYMENT_ID` が設定されていればその値を使い、なければ生成                                                                                        |
| `nextVersion`        | string              | アプリをビルドした Next.js のバージョン                                                                                                                                                   |
| `resourceChanges`    | `1`                 | Function が D1 の変更の検知と信頼済みのバックグラウンド再生成に対応                                                                                                                       |
| `aiInference`        | `1`                 | ランタイムが推論専用の Workers AI バインディングを公開可能。AI を有効にしたデプロイを公開する前にホスト側で必ず確認                                                                       |
| `routerReferences`   | `"one-pass"`        | Function がヘッダーの `$` 参照を展開する方法（`@next/routing` 16.4 以降）。エッジも同じ方法で展開するために使用                                                                           |
| `routesAsWritten`    | `1`                 | Function がページを URL の表記どおりのパスだけで見つけ、ルートと matcher の大文字と小文字を区別。エッジも同じ方法で判定 :badge[次のリリース]{tone="next"}                                 |
| `routeBodyPrivacy`   | `1` または `2`      | `1` はルートの本文に対するプライバシー上の配信禁止条件を記録。`2` は特定の対象に対する変換禁止条件も記録                                                                                  |
| `staticPagesPrivacy` | `1`、`2` または `3` | Pages Router の出力が静的であることを示す根拠のうち、ランタイムが対応するもの                                                                                                             |
| `buildId`            | string              | Next.js のビルド ID                                                                                                                                                                       |
| `projectDir`         | string              | リポジトリーのルートからのプロジェクトディレクトリーの相対パス（`apps/site`）。ルートなら `""`                                                                                            |
| `generatedAt`        | string              | バンドルを書き出した日時（ISO 8601）                                                                                                                                                      |
| `config`             | object              | ランタイムとエッジが必要とする `next.config` の一部（後述）                                                                                                                               |
| `routing`            | object              | Next.js のルートテーブル（後述）                                                                                                                                                          |
| `bypassToken`        | string              | ドラフトモード時の `__prerender_bypass` Cookie の値。このリクエストは必ずレンダリングされ、ビルド成果物やキャッシュからは返さない                                                         |
| `entrypoints`        | array               | コードを実行する全ルート（後述）                                                                                                                                                          |
| `sourcePages`        | array               | エントリーポイントごとの `{ id, sourcePage }`。元のソースファイルをルートグループと並列スロットを含めて記録。ツール向けで Function 内のコピーからは除外                                   |
| `crons`              | array               | cron ジョブごとの `{ path, schedule }`。宣言元は `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` のいずれか。最大 100 件。同一パスと同一スケジュールの重複はビルドエラー |
| `durableObjects`     | array               | ホストが登録した Durable Object クラス。形式は `{ name, module, className, definitionRevision?, container? }`                                                                             |
| `middleware`         | object              | `{ matchers }`。アプリに `proxy.ts` または `middleware.ts` がある場合に、エッジがミドルウェアを実行する条件を指定                                                                         |
| `workflow`           | object              | Workflow SDK を使うアプリでの `{ route, sdk }`。ホストがキューを配信するフロールートと SDK バージョン                                                                                     |
| `prerenders`         | array               | プリレンダリングされた全出力（後述）                                                                                                                                                      |
| `staticFiles`        | array               | エッジがそのまま配信する全ファイル（後述）                                                                                                                                                |
| `sourceMaps`         | array               | ホストが要求した場合のソースマップごとの `{ kind, name, blob, sources? }`。`sources` は元のソーステキストを格納した blob。いずれも配信対象外                                              |
| `functions`          | object              | アップロード対象の Function（後述）                                                                                                                                                       |

このほか、バンドルに `rootRewriteHint`、`documentRewriteHint` または `documentRewriteHints`（プロジェクトが宣言する[リライトのヒント](/docs/develop/configuration#documentrewritehints)）、`gates`（ルートゲート）、`cloudflareWorkflows`、`middleware.runtime: "go"` が含まれることもあります。[ルートゲート](/docs/develop/route-gates)と [Go プロキシー](/docs/develop/go-proxy)をご覧ください。

:::note
`bypassToken` があればリクエストはすべてのプリレンダリング結果とキャッシュ済みページを迂回できます。`bundle.json` のアップロード先はホストに限定し、公開バケットには置かないでください。
:::

### `config`

`next.config` の解決済みの値のうち、リクエスト時に参照されるものです。一覧にないフィールドは含めず、意図せず依存することを防ぎます。

| フィールド                                                                                                   | 利用箇所                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`、`trailingSlash`、`skipTrailingSlashRedirect`、`skipProxyUrlNormalize`、`poweredByHeader`、`i18n` | ランタイムのルーティングに使用。エッジは `basePath` と `i18n` で動的シェルを配信できるか判定                                                                                                                                                                                                                              |
| `assetPrefix`                                                                                                | エッジがプレフィックス配下のファイルを探すために使用                                                                                                                                                                                                                                                                      |
| `htmlLimitedBots`                                                                                            | エッジとランタイムが、ページのメタデータを `<head>` に必要とするクローラーを識別するために使用                                                                                                                                                                                                                            |
| `htmlLimitedBotPrerenders`                                                                                   | エッジとランタイムが使用。`cacheComponents` を有効にした Next.js 16.5 のビルドのように、該当するクローラーにもプリレンダリング済みのページを配信する場合に `true`。全体をレンダリングして返すのは、保存済みのページにメタデータがない場合だけになる（[リクエストの処理](/docs/concepts/requests#the-order-of-decisions)） |
| `images`                                                                                                     | エッジが `/_next/image` に適用する設定。`sizes`、`formats`、`qualities`、`minimumCacheTTL`、`remotePatterns`、`localPatterns`、`domains`、`dangerouslyAllowSVG`、`contentSecurityPolicy` など。既定の画像ローダーを使用し、`images.unoptimized` が未設定のときのみ含む                                                    |
| `cacheComponents`、`partialPrefetching`、`expireTime`、`cacheLife`                                           | 解決後の値を記録。名前付きのキャッシュ有効期間の定義など                                                                                                                                                                                                                                                                  |
| `proxyClientMaxBodySize`                                                                                     | ミドルウェアがバッファリングするリクエスト本文のサイズ上限                                                                                                                                                                                                                                                                |

### `routing`

`next build` がアダプターに渡したルートテーブルを収録します。これにより、ランタイムは Next.js と同じ方法で URL を解決します。各フェーズはルールの配列です。

| フェーズ             | 実行のタイミングと内容                                                               |
| -------------------- | ------------------------------------------------------------------------------------ |
| `beforeMiddleware`   | 最初に実行。`next.config` のヘッダーとリダイレクト、末尾のスラッシュとロケールの処理 |
| `middlewareMatchers` | ミドルウェアを実行するパスを指定                                                     |
| `beforeFiles`        | `rewrites.beforeFiles`                                                               |
| `afterFiles`         | ファイルシステムの確認後に `rewrites.afterFiles` を実行                              |
| `dynamicRoutes`      | 動的ページとルートを正規表現で記述                                                   |
| `onMatch`            | ルートの一致後に追加するヘッダー。たとえば `cache-control` を `/_next/static` に追加 |
| `fallback`           | `rewrites.fallback`                                                                  |

ルールの形式は `{ source?, sourceRegex, destination?, headers?, has?, missing?, status?, priority?, added? }` です。`status` は 200〜599 の値です。`has` と `missing` は、ヘッダー、Cookie、クエリー、ホストに対する条件です。バンドルは、すべてのフィールドを Next.js が書き出したまま保持します。`added` だけは Upwind が加えます。そのため、条件の `value` のパターンには両端の指定がありません（`^beta$` ではなく `beta`）。バンドルを配信する側が、Next.js 自身のサーバーと同じく値の全体と照合します。[条件](/docs/concepts/requests#headers-redirects-and-rewrites)をご覧ください。:badge[次のリリース]{tone="next"} 0.10.0 と 0.11.0 のバンドルでは、`middlewareMatchers` を除いて、このパターンの両端が閉じています（`^beta$`）。

`added` は、Next.js が `destination` のクエリーに自分でパラメーターを加えたリライトに付きます。たとえば `/blog/:path*` から `/post` へのリライトは、`/post?path=$1` と書き出されます。`added` は `{ path: '/' }` のように、加えられた各パラメーターと、その値どうしの間に入る文字を示します。これにより、ページには値を配列で渡し、リクエストに値がなければ何も渡しません。[ヘッダー、リダイレクト、リライト](/docs/concepts/requests#headers-redirects-and-rewrites)をご覧ください。:badge[次のリリース]{tone="next"} 0.11.0 以前のバンドルには `added` がありません。

`shouldNormalizeNextData` は `/_next/data/…` の URL を正規化するかどうかを示します。`rsc` は React Server Components リクエストのヘッダーとサフィックスを指定します。具体的には `header`、`varyHeader`、`prefetchHeader`、`didPostponeHeader`、`contentTypeHeader`、`suffix`、`prefetchSuffix`、`prefetchSegmentHeader`、`prefetchSegmentSuffix`、`prefetchSegmentDirSuffix` です。

全フェーズとミドルウェアのマッチャーを合わせて、1 バンドルあたりの**ルーティングルールは最大 5,000 件**です。エッジはリクエストごとにこれらを順に調べます。

Next.js 16.4 以降ではテーブルをまとめることがあります（`experimental.collapseAdapterRoutes`）。この場合、1 つのエントリーがページとその `.rsc` 形式、セグメント形式を表します。バンドルは Next.js が書き出したままの形を保持します。

### `entrypoints`

コードを実行するすべてのルートです。ページ、ルートハンドラー、Pages Router のページと API ルートが含まれます。

| フィールド       | 値                                            | 内容                                                                                                                                                                                                             |
| ---------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | string                                        | ランタイムがルートのモジュールを読み込むキー（`/[locale]`、`/api/auth/[...all]`）                                                                                                                                |
| `kind`           | `app-page`、`app-route`、`pages`、`pages-api` | ルーターと出力の種類                                                                                                                                                                                             |
| `pathname`       | string                                        | ルートのパス名                                                                                                                                                                                                   |
| `runtime`        | `edge`、`go`、`python`                        | `edge` は `export const runtime = 'edge'` を指定したルート、`go` は [Go ルート](/docs/develop/go)、`python` は [Python Functions](/docs/develop/runtimes#python-functions) のルート。省略時は Node.js ランタイム |
| `sourceLanguage` | `rust`                                        | [Rust ルートハンドラー](/docs/develop/rust)                                                                                                                                                                      |
| `function`       | `app-2`、`app-3`、…                           | 分割されたバンドルでルートのコードを含む Function。省略時は `app`                                                                                                                                                |

### `prerenders`

`next build` がプリレンダリングした全出力です。ページ全体、Partial Prerendering のシェル、RSC ペイロード、プリフェッチセグメント、Pages Router の `_next/data` ファイルが含まれます。

| フィールド                        | 内容                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`、`pathname`                  | 出力の ID と、応答する URL                                                                                                                                                                                                                                                                                                                                                                  |
| `route`                           | 元のルート（`/[locale]` が `/en` に対応）。`basePath` 配下                                                                                                                                                                                                                                                                                                                                  |
| `parentOutputId`、`groupId`       | この出力の元になる出力と、一緒にレンダリングされた出力のグループ                                                                                                                                                                                                                                                                                                                            |
| `routeType`                       | `route`、`fallback`、`shell`、`page`                                                                                                                                                                                                                                                                                                                                                        |
| `response`                        | `empty`、`initial`、`complete` のいずれか。本文がレスポンスのどの範囲を占めるか                                                                                                                                                                                                                                                                                                             |
| `compute`                         | `blocking`、`resuming`、`static`、`dynamic` のいずれか。リクエスト時に必要な処理                                                                                                                                                                                                                                                                                                            |
| `renderingMode`                   | `STATIC` または `PARTIALLY_STATIC`                                                                                                                                                                                                                                                                                                                                                          |
| `htmlSize`                        | HTML のバイト数                                                                                                                                                                                                                                                                                                                                                                             |
| `segmentPath`                     | プリフェッチセグメントが応答する `next-router-segment-prefetch` の値                                                                                                                                                                                                                                                                                                                        |
| `body`                            | 本文のバイト列への blob 参照                                                                                                                                                                                                                                                                                                                                                                |
| `postponed`                       | Partial Prerendering のシェルを再開して完成させるための状態への blob 参照                                                                                                                                                                                                                                                                                                                   |
| `initialStatus`、`initialHeaders` | ビルド時にレスポンスに設定したステータスとヘッダー                                                                                                                                                                                                                                                                                                                                          |
| `initialRevalidate`               | 古くなるまでの秒数。`false` は時間による再検証なし（オンデマンドの無効化は有効）                                                                                                                                                                                                                                                                                                            |
| `initialExpiration`               | 古い状態での配信を打ち切るまでの秒数                                                                                                                                                                                                                                                                                                                                                        |
| `allowQuery`                      | エントリーごとに区別するクエリー名。ルートのパラメーター（`nxtPslug` など）を含み、シェルを完成させるパラメーターを示す。キャッシュキーには含めない                                                                                                                                                                                                                                         |
| `allowHeader`                     | 再生成時に参照できるリクエストヘッダー。キャッシュキーには含めない                                                                                                                                                                                                                                                                                                                          |
| `bypassFor`                       | ページへのリクエストごとにエッジとランタイムが確認するリクエストヘッダーの条件。1 つでも該当すればページをレンダリング。Next.js 16.5 では 2 つの条件が含まれない。`POST` メソッドの条件はアダプターが除外し、`htmlLimitedBots` のユーザーエージェントの条件は `htmlLimitedBotPrerenders` が設定されていれば Next.js が出力しない（[Next.js の対応状況](/docs/concepts/nextjs-support#165)） |
| `parentFallbackMode`              | ルートの `fallback` モード。`false` ではプリレンダリング済み以外のパラメーターを受け付けない                                                                                                                                                                                                                                                                                                |
| `partialFallback`                 | リクエストのパラメーターで完成させるシェルなら `true`。`cacheComponents` と `partialPrefetching` が有効なとき、ランタイムが応答の裏で完成させ、ランタイムキャッシュに保存する。キャッチオールルートは対象外                                                                                                                                                                                 |
| `pprChain`                        | シェルを再開するリクエストのヘッダー。記録のみで、動作には使わない                                                                                                                                                                                                                                                                                                                          |
| `ensureStatic`                    | すべてのページ遷移が静的なルートでは `navigation`（Next.js 16.4）                                                                                                                                                                                                                                                                                                                           |

シェルの `body` と `postponed` は同じビルドで生成されるため、組み合わせて正しく配信できます。[リクエストの処理](/docs/concepts/requests#partial-prerendering)で両者の使い方を説明します。

### `staticFiles`

エッジがそのまま配信する全ファイルです。`/_next/static/…`、`public/` のファイル、Next.js が出力する小さなファイル（エラードキュメントや、アプリにあれば `favicon.ico` など）を含みます。

| フィールド  | 内容                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| `pathname`  | URL エンコード済みの URL。`basePath` 配下                                                             |
| `blob`      | ファイルのバイト列への blob 参照                                                                      |
| `immutable` | Next.js が内容に基づいてファイル名を決めた場合は `true`。無期限にキャッシュでき、デプロイ間で共有可能 |

`public/` のファイルのうち、`public/.env` や `public/.DS_Store` のようにファイル名自体がドットで始まるものは含みません。`next start` もこのようなファイルにはエラーを返すため、デプロイでも配信せず、該当するファイルをビルド時に表示します。ディレクトリー名は関係なく、`public/.well-known/security.txt` は配信されます。0.9.0 では `public/` の全ファイルを配信します。

`/index` という出力（Pages Router のホームページ）は `/` でも提供されます。エッジはすべての静的ファイルをストレージから配信します。`app` Function にも、自身での検索がミスしたときに返す `/404` と `/500` が含まれます。ミドルウェアのリライト先になることがあるため、`/_next/` 以外の 256 KiB 以下のファイルも含まれます。`next.config` のリライト先になりうる、より大きなファイルは Function に含めず、リクエストを受けたときにストレージから読みます（最大 32 MiB）。

### `functions`

| フィールド                       | 条件                                                                                                   | 内容                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`                            | 常に存在                                                                                               | app Function                                                                                                                                                                                                                                                                                                                                                         |
| `middleware`                     | `proxy.ts` または `middleware.ts` がある場合                                                           | ミドルウェアのみ                                                                                                                                                                                                                                                                                                                                                     |
| `split`                          | 分割したバンドル                                                                                       | `app-2`、`app-3`、… などの追加の app Function。app Function は合計で最大 32 個                                                                                                                                                                                                                                                                                       |
| `workflow`                       | `workflow` を使用                                                                                      | アプリのワークフローを実行する Function                                                                                                                                                                                                                                                                                                                              |
| `durableObjects`                 | `durableObjects` を使用                                                                                | 登録済みクラスごとに 1 つの Function。キーはバインディング名                                                                                                                                                                                                                                                                                                         |
| `goProxy`、`cloudflareWorkflows` | それぞれ、マッチャーに条件のある [Go プロキシー](/docs/develop/go-proxy)、`cloudflareWorkflows` を使用 | Go プロキシーのゲスト、Cloudflare Workflows のクラス                                                                                                                                                                                                                                                                                                                 |
| `python`                         | [Python Functions](/docs/develop/runtimes#python-functions) を使用                                     | `{ artifact, version, dependencies?, server, entries }`。Worker ではなく、ホストのコンテナーで動かすプロジェクトの `tar.gz`。`version` は `3.12`、`3.13`、`3.14`、`3.15` :badge[次のリリース]{tone="next"} のいずれか、`dependencies` は依存関係のインストールに使うマニフェスト、`server` はサーバーを起動するファイル、`entries` は各パス名と `.py` ファイルの対応 |

それぞれの内容は後述の [Function](#functions) をご覧ください。

## blob

バンドルが参照するファイル（静的ファイル、プリレンダリング済みの本文、Function のモジュール、ソースマップ）は、それぞれ `.arkor/blobs/` に 1 回だけ書き込まれます。ファイル名はバイト列の SHA-256 の小文字 16 進表記で、拡張子はありません。`bundle.json` からは次のような **blob 参照**で指定します。

```json nocopy
{
  "sha256": "3f9a…e1c0",
  "byteLength": 1532,
  "contentType": "text/html; charset=utf-8"
}
```

内容で識別する利点は次のとおりです。

- **同じバイト列は 1 回だけ保存されます。** 複数ルートで共有するシェルや変更のないチャンクは 1 つの blob になります。
- **アップロードは差分だけです。** ホストはまだ持っていない blob を保存します。デプロイ間で転送するのは変更したファイルだけです。
- **名前で内容を検証できます。** blob の名前は内容のチェックサムなので、ホストは全バイトを検証し、どの blob も無期限にキャッシュできます。
- **2 つのバンドルは参照だけで比較できます。**

コンテンツタイプは blob の参照側に持たせます。たとえば 2 つの空ファイルのように、同じバイト列でもファイルの種類が異なることがあるためです。同一の SHA-256 に 2 つの異なるバイト長が指定されたバンドルはスキーマで拒否されます。

アダプターはファイル名からコンテンツタイプを決めます。ただし、`/robots.txt` のようにビルドがルートからプリレンダリングしたメタデータファイルでは、ルートが返したタイプをそのまま使います。

| 拡張子                                            | `contentType`                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `.html`                                           | `text/html; charset=utf-8`                                         |
| `.rsc`                                            | `text/x-component`                                                 |
| `.js`, `.mjs`, `.cjs`                             | `text/javascript; charset=utf-8`                                   |
| `.css`                                            | `text/css; charset=utf-8`                                          |
| `.json`, `.map`                                   | `application/json`                                                 |
| `.txt`                                            | `text/plain; charset=utf-8`                                        |
| `.xml`                                            | `application/xml`                                                  |
| `.svg`                                            | `image/svg+xml`                                                    |
| `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif` | `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif` |
| `.ico`                                            | `image/x-icon`                                                     |
| `.woff`, `.woff2`, `.ttf`, `.otf`                 | `font/woff`, `font/woff2`, `font/ttf`, `font/otf`                  |
| `.wasm`                                           | `application/wasm`                                                 |
| `.webmanifest`                                    | `application/manifest+json`                                        |
| `.pdf`, `.mp4`, `.webm`, `.mp3`                   | `application/pdf`, `video/mp4`, `video/webm`, `audio/mpeg`         |
| その他                                            | `application/octet-stream`                                         |

文書、アーカイブ、3D モデル、メディアのファイルも、それぞれの種類で配信します。

| 拡張子                           | `contentType`                                                |
| -------------------------------- | ------------------------------------------------------------ |
| `.csv`                           | `text/csv`                                                   |
| `.md`                            | `text/markdown; charset=utf-8`                               |
| `.vtt`                           | `text/vtt`                                                   |
| `.ics`, `.vcf`                   | `text/calendar`, `text/vcard`                                |
| `.rss`, `.atom`                  | `application/rss+xml`, `application/atom+xml`                |
| `.yaml`, `.yml`, `.toml`         | `application/yaml`, `application/yaml`, `application/toml`   |
| `.bmp`, `.tif`, `.tiff`, `.heic` | `image/bmp`, `image/tiff`, `image/tiff`, `image/heic`        |
| `.zip`, `.gz`, `.tar`            | `application/zip`, `application/gzip`, `application/x-tar`   |
| `.7z`, `.rar`                    | `application/x-7z-compressed`, `application/vnd.rar`         |
| `.gltf`, `.glb`, `.usdz`         | `model/gltf+json`, `model/gltf-binary`, `model/vnd.usdz+zip` |
| `.mov`, `.mkv`, `.avi`           | `video/quicktime`, `video/matroska`, `video/x-msvideo`       |
| `.mpg`, `.mpeg`, `.ogv`          | `video/mpeg`, `video/mpeg`, `video/ogg`                      |
| `.wav`, `.flac`, `.m4a`, `.aac`  | `audio/wav`, `audio/flac`, `audio/mp4`, `audio/aac`          |
| `.ogg`, `.opus`                  | `audio/ogg`                                                  |

アプリを分割した場合、バンドルから参照されていない blob はビルド完了前に削除されます。Function から本文を除外した場合やネイティブ Function をビルドした場合も同様です。

## Function

`bundle.json` 内の Function には、ホストが Worker を 1 つアップロードするために必要な情報がすべて含まれます。

```json nocopy
{
  "mainModule": "index.mjs",
  "modules": [
    {
      "name": "index.mjs",
      "type": "esm",
      "blob": {
        "sha256": "…",
        "byteLength": 812345,
        "contentType": "text/javascript; charset=utf-8"
      }
    },
    {
      "name": "app.cjs",
      "type": "commonjs",
      "blob": {
        "sha256": "…",
        "byteLength": 9876543,
        "contentType": "text/javascript; charset=utf-8"
      }
    },
    {
      "name": "runtime.json",
      "type": "text",
      "blob": { "sha256": "…", "byteLength": 45678, "contentType": "application/json" }
    }
  ],
  "compatibilityDate": "2026-09-15",
  "compatibilityFlags": ["nodejs_compat", "global_fetch_strictly_public"]
}
```

| フィールド           | 内容                                                                                                                                                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mainModule`         | エントリーモジュール。app Function と middleware Function はすべて `index.mjs`                                                                                                                                                                                                                                               |
| `modules`            | モジュールごとの `{ name, type, blob }`。`type` は `esm`、`commonjs`、`text`、`json`、`wasm`、`data` のいずれか                                                                                                                                                                                                              |
| `compatibilityDate`  | `YYYY-MM-DD` 形式の日付。アダプターは `2026-09-15` に固定。`2024-09-23` より前の日付はスキーマが拒否                                                                                                                                                                                                                         |
| `compatibilityFlags` | `nodejs_compat` と `global_fetch_strictly_public`、および `fetch_redirect_error` と `enable_request_signal` :badge[次のリリース]{tone="next"}。スキーマは安全なフラグだけを許可。Go プロキシーでは `request_signal_passthrough` を追加。0.11.0 以前では `enable_request_signal` を追加するのは Go ルートと Go プロキシーだけ |

app Function に含まれるモジュールは次のとおりです。

| モジュール                       | 型            | 内容                                                                                                                               |
| -------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `index.mjs`                      | `esm`         | `@stayingupwind/runtime` にホストのキャッシュモジュールを組み込んだもの                                                            |
| `app.cjs`                        | `commonjs`    | アプリと Next.js のサーバーコード。パッチを適用し、Rolldown で 1 つの CommonJS モジュールにまとめたもの。分割時は `app-2.cjs` など |
| `edge.cjs`                       | `commonjs`    | エッジランタイムのルート。最初のリクエスト時に評価。対象がある場合のみ                                                             |
| `runtime.json`                   | `text`        | ランタイム用のバンドル。`sourcePages` や `gates` などホストだけが読む項目を省き、プリレンダリング結果をまとめたもの                |
| `.next/…`                        | `text`        | Next.js のマニフェスト、`BUILD_ID`、各ルートのクライアント参照マニフェスト。`.next/…` の名前で収録                                 |
| `blobs/<sha256>`                 | `data`        | Function が直接返すプリレンダリング済みの本文                                                                                      |
| `wasm.mjs`、`wasm/<sha256>.wasm` | `esm`、`wasm` | アップロード時に 1 回だけコンパイルされる WebAssembly モジュール                                                                   |
| リンクされたパッケージ           | `esm`         | ビルド時に ES モジュールとしてランタイムに委ねるパッケージ                                                                         |
| トレースされたファイル           | `data`        | アプリのコードが実行時に読むファイル。Next.js がトレースしたもの                                                                   |

`middleware` Function は同じエントリーとランタイムを使い、アプリのミドルウェアを含みます。各種マニフェストは持たず、ランタイムマニフェストの先頭部分だけを保持します。各 `durableObjects` Function はアプリのソースからビルドしたクラスで、`durable-object.mjs` を `mainModule` とします。

Function の上限は**非圧縮で 64 MiB** です。超えるアプリは[複数の Function に分割](/docs/develop/large-apps)します :badge[次のリリース]{tone="next"}。分割しても収まらない場合、ビルドは失敗し、[収まらないルートが表示されます](/docs/develop/large-apps#when-an-app-cannot-be-split)。ビルドした Function が上限を超えた場合も失敗し、サイズの大きい順に上位 5 つのモジュールが表示されます。

```txt
@stayingupwind/adapter: the <function> server bundle is <size> MiB, over the 64.0 MiB limit; its largest modules are <module> (<size> MiB), …
```

gzip 圧縮後のサイズは `dependencies.json` に記録されますが、上限は撤廃されました。

### ネイティブ Function

バージョン `11` と `12` では、Worker の代わりに Node.js コンテナーとして動く、次の形式の Function も使えます。

| フィールド   | 内容                                                                      |
| ------------ | ------------------------------------------------------------------------- |
| `runtime`    | `"node-container"`                                                        |
| `artifact`   | 最大 256 MiB の `tar.gz`（`application/gzip`）への blob 参照              |
| `entrypoint` | 成果物内での移植可能なパス                                                |
| `abi`        | `{ nodeVersion, nodeAbi, platform: "linux", arch: "x64", libc: "glibc" }` |

この成果物と Python Functions の成果物は、GNU tar、BusyBox、Docker の `ADD` のように pax ヘッダーを読める tar で展開してください。USTAR のヘッダーに収まらない長いパスは、pax ヘッダーに記録されます。:badge[次のリリース]{tone="next"}

ネイティブ Function があるバンドルには、Durable Objects、Cloudflare Workflows、Workflow SDK を含められません。

## `dependencies.json`

各 Function の構成をレビューするための情報です。キーは `app`、`app-2` など、`middleware`、そのほかビルドで作った各 Function の名前です。分割ビルドでは `plan` も加わり、各 Function に含まれるルートが記録されます。サイズによる分割なら、各 Function の予想サイズと、目標のサイズ（`budget`）も入ります。`budget` は、多くのコードを共有するルートのために[引き上げる](/docs/develop/large-apps#what-each-function-aims-for)前の値です。`asOne` は、分割計画のもとになった 1 つの Function のサイズです。専用の Function に入る Go と Rust のルートと、計画の前に外したページ本文は含みません :badge[次のリリース]{tone="next"}。

| フィールド                           | 内容                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `modules`                            | Function のモジュールごとの `{ name, type, bytes }`                                                                                                                                                                                                                                   |
| `size`                               | `{ bytes, gzipBytes }`。64 MiB の上限判定に使うのは `bytes`                                                                                                                                                                                                                           |
| `buildOutput`                        | `{ file, bytes }`。`.next/` からバンドルしたファイルごとに記録                                                                                                                                                                                                                        |
| `packages`                           | `node_modules` からバンドルしたパッケージごとの `{ files, bytes }`                                                                                                                                                                                                                    |
| `other`                              | その他の同梱ファイル。生成したエントリーやスタブ                                                                                                                                                                                                                                      |
| `externals`                          | Function 自身のリゾルバーに委ねる指定子。Node.js 組み込みモジュール                                                                                                                                                                                                                   |
| `stubs`                              | 空のモジュールに解決される指定子（`require-in-the-middle` など）                                                                                                                                                                                                                      |
| `patches`                            | Next.js のコードの書き換えごとの `{ patch, file, edits, notes }`                                                                                                                                                                                                                      |
| `dynamicRequires`                    | バンドラーが追跡できなかった `require` や `import()` の呼び出し。エラー処理がない場合はビルドが失敗するが、Turbopack ランタイム自身の読み込みなどアダプターが安全と把握している一部は例外。:badge[次のリリース]{tone="next"} パッケージ内の呼び出しは、失敗させずに `warnings` に記録 |
| `guardedRequires`                    | 上記のうち、`try` 内にあり `catch` で失敗を処理する読み込み。記録のみで拒否はしない                                                                                                                                                                                                   |
| `wasmModules`、`compiledWasmModules` | バンドルがインポートした WebAssembly と、公開先のグローバル名またはモジュール名。パッケージが内蔵するものも記録                                                                                                                                                                       |
| `unresolved`                         | ランタイムが遅延インポートするパッケージのうち、該当モジュールが見つからなかった指定子。記録のみで拒否はしない。:badge[次のリリース]{tone="next"} 起動時にインポートするものを除き、どのパッケージのものも記録                                                                        |
| `warnings`                           | :badge[次のリリース]{tone="next"} ルートがそこまで進むと失敗するもの。1 件ごとに `{ package, what, at, entries, instead }`。[ビルドの最後](/docs/develop/npm-packages#a-build-that-goes-on)にも同じ内容を表示                                                                         |
| `edge`                               | Function のエッジ向けバンドルについての同じ記録                                                                                                                                                                                                                                       |
| `linked`                             | ES モジュールとしてリンクしたパッケージについての同じ記録                                                                                                                                                                                                                             |

ビルド成果物が大きくなったら `dependencies.json` で原因を調べられます。大きすぎるビルドは `dependencies.json` を書き出す前に止まるので、何が大きいかはエラー自体に表示されます。

## 上限

| 対象                                                               | 値      | 確認箇所                 |
| ------------------------------------------------------------------ | ------- | ------------------------ |
| Function のサイズ（非圧縮）                                        | 64 MiB  | ビルド時。超過すると失敗 |
| 1 バンドル内の app Function 数                                     | 32      | スキーマ                 |
| 全フェーズとミドルウェアのマッチャーを含むルーティングルールの合計 | 5,000   | スキーマ                 |
| 画像パターン（`remotePatterns`、`localPatterns`、`domains`）       | 200     | スキーマ                 |
| 1 プロジェクトあたりの cron ジョブ数                               | 100     | スキーマ                 |
| Durable Object クラス数                                            | 10      | スキーマ                 |
| ネイティブ Function の成果物                                       | 256 MiB | スキーマ                 |

## 静的エクスポート

`output: 'export'` を指定すると、Next.js がアダプターに渡すのは `out/` だけです。ページ、ルート、プリレンダリング結果、ミドルウェアはありません。バンドルは通常と同じ構造で、サーバー関連の部分が空になります。

- **各ファイルの配信先。** アダプターは `out/` 内のファイルを `trailingSlash` の設定に従って URL に対応付けます。有効なら `out/about/index.html` を `/about/` で、無効なら `out/about.html` を `/about` で配信します。`out/index.html` はどちらでもサイトのルートです。HTML 以外のファイル名はそのままです。
- **不変ファイルの判定。** 静的エクスポートでは Next.js から内容のハッシュが渡されないため、アダプターはビルドが生成した `cache-control` ルールのうち `/_next/static` 向けのものを `routing.onMatch` から読みます。全リクエストに適用される、長期の公開キャッシュを許すルールがあるファイルだけが `immutable` になります。
- **Function も引き続きビルドします。** アプリのコードは実行しません。エラードキュメントとルーティングテーブルを保持し、該当ファイルがない場合や `next.config` からのリダイレクト、末尾のスラッシュの正規化に対応します。Next.js と同様にリライトはたどりません。
- **独自のキャッシュハンドラーはバンドルされません。** 実行される機会がないためです。

[静的エクスポート](/docs/develop/static-export)をご覧ください。

## ネイティブ Node.js の出力

`upwind build --target=node` は、通常の Node.js サーバー用に別のディレクトリー `.arkor/node/` を書き出します。`.arkor/` 自体はいったん空になり、ほかには何も入りません。

```text title=".arkor/node/"
.arkor/node/
├── manifest.json      # { format: "upwind-node", v: 1, deploymentId, buildId, nextVersion, generatedAt, projectDir, distDir, imageCacheBytes? }
├── runtime.json       # ルーティング、エントリーポイント、プリレンダリング結果、静的ファイル
├── server.mjs         # サーバー。node server.mjs で起動
├── function.mjs       # Node.js 向けにビルドした共通ランタイム
├── cache-worker.mjs   # キャッシュへの書き込みを担当
├── app.cjs            # アプリのルート
├── edge.cjs           # エッジランタイムのルートがある場合のみ
├── blobs/             # SHA-256 で識別するプリレンダリング結果と静的ファイル
└── …                  # トレースしたソースファイルと /_next/image 用の sharp
```

`manifest.json` は独自の `format` を持つため、Workers 向けのアップロードツールがバンドルと取り違えることはありません。ディレクトリーは移動でき、`node server.mjs` で起動できます。[Node.js](/docs/deploy/node) をご覧ください。

## ビルドの内容を確認する

すべて JSON 形式なので、ほとんどの情報は `jq` で確認できます。ビルド後、プロジェクトのルートで次のコマンドを実行してください。

```sh
# バージョンとデプロイ ID
jq '{v, nextVersion, deploymentId, buildId}' .arkor/bundle.json

# コードを実行する全ルートとランタイム
jq -r '.entrypoints[] | "\(.kind)\t\(.runtime // "nodejs")\t\(.pathname)"' .arkor/bundle.json

# 全プリレンダリング結果の種類と鮮度が保たれる期間
jq -r '.prerenders[] | "\(.pathname)\t\(.routeType // "-")\t\(.compute // "-")\t\(.initialRevalidate)"' .arkor/bundle.json

# 無期限にキャッシュできる静的ファイルの数
jq '[.staticFiles[] | select(.immutable)] | length' .arkor/bundle.json

# ビルドされた Function
jq '.functions | keys' .arkor/bundle.json

# app Function 内でサイズの大きいモジュール上位 10 件
jq -r '.functions.app.modules[] | "\(.blob.byteLength)\t\(.type)\t\(.name)"' .arkor/bundle.json | sort -rn | head

# 各 Function のサイズ
jq 'to_entries[] | select(.value.size) | {(.key): .value.size}' .arkor/dependencies.json

# app Function 内でサイズの大きいパッケージ上位 10 件
jq -r '.app.packages | to_entries | sort_by(-.value.bytes) | .[:10][] | "\(.value.bytes)\t\(.key)"' .arkor/dependencies.json

# Next.js のコードへの全書き換え
jq '.app.patches[] | {patch, file, edits}' .arkor/dependencies.json

# ホストがスケジュールする cron ジョブ
jq '.crons // []' .arkor/bundle.json
```

バンドルが参照するファイルの内容を確認するには、該当する blob を探して読みます。

```sh
sha=$(jq -r '.staticFiles[] | select(.pathname == "/404") | .blob.sha256' .arkor/bundle.json)
file .arkor/blobs/$sha
```

2 つのビルドを比較するには、`bundle.json` のコピーを保存し、確認したい部分の差分を取ります。たとえば `diff <(jq -S .prerenders old.json) <(jq -S .prerenders .arkor/bundle.json)` を実行します。blob 参照はバイト列が変わったときだけ変わります。

:::prompt{title="このプロジェクトの Upwind ビルドを調べる" description="Upwind プロジェクトで使っているコーディングエージェントに貼り付けると、ビルド成果物の内容を報告します。"}
このプロジェクトをビルドし、Upwind アダプターが出力した内容を報告してください。ファイルは編集しないでください。

1. プロジェクトの `build` スクリプトを既存のパッケージマネージャーで実行してください。`upwind build`（または `next build` を `next.config` でアダプターを指定して実行）に相当します。ビルドが失敗した場合はそこで止め、エラーメッセージを全文報告してください。
2. `.arkor/bundle.json` の存在を確認してください。`.arkor/` に `work/` ディレクトリーがあるのに `bundle.json` がない場合、ビルドが完了していないことを報告してください。
3. `jq` で `.arkor/bundle.json` を読み、次の項目を報告してください。`v`、`nextVersion`、`deploymentId` の値、`entrypoints` の `kind` 別の件数と `runtime` が設定されているもの、`prerenders` の総数と `routeType` が `shell` の件数、`staticFiles` の総数と `immutable` の件数、`functions` のキー、存在すれば `crons` も含めてください。
4. `.arkor/dependencies.json` から、各 Function の `size.bytes` と `size.gzipBytes`、`app.packages` のうち `bytes` が大きい上位 10 件、`warnings`、`dynamicRequires`、`guardedRequires` があればその内容を報告してください。
5. ビルド中に表示された `@stayingupwind/adapter:` または `upwind:` で始まる警告をすべて列挙してください。

ソースファイル、`next.config`、`.arkor/` 配下のファイルは編集しないでください。結果を短い表にまとめ、大きすぎるものや予想外のものを指摘してください。
:::

## 関連ページ

::::cards
:::card{title="Upwind の仕組み" href="/docs/concepts/how-it-works"}
バンドルの生成と配信を担うもの。
:::

:::card{title="リクエストの処理" href="/docs/concepts/requests"}
エッジと Function が `routing`、`prerenders`、`staticFiles` をどう使うか。
:::

:::card{title="大規模なアプリ" href="/docs/develop/large-apps"}
Function が大きすぎるときの対処方法と分割の仕組み。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
ホストが `createAdapter` に渡すすべてのオプション。
:::
::::
