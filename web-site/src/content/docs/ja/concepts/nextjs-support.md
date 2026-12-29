---
title: Next.js の対応状況
description: Upwind は App Router、Pages Router、Cache Components をはじめとする Next.js `>=16.2.0 <17` の機能に対応し、Next.js 自身のデプロイテストで 1 件も失敗しません。全機能の一覧、未対応のわずかな機能、バンドラー、セキュリティー修正の基準バージョン、Next.js の各リリースの検証方法を紹介します。
sidebar: Next.js の対応状況
---

**Upwind は、今使っている Next.js にそのまま対応します。16.2 以降の 16.x なら、App Router も Pages Router も、組み合わせても使えます。** Upwind は Next.js を同梱していません。`upwind dev` と `upwind build` はプロジェクトにインストールされた Next.js を実行し、その `next build` の出力をアダプターがデプロイ可能な形にします。

自分のアプリで確かめるには、アプリのディレクトリーで `npx upwind@latest try` を実行してください。[コピーをビルドして確認](/docs/get-started/existing-app#try-it-on-a-copy-first)し、アプリには手を加えません。

## 配信できるもの

| 機能                                                                                            | 配信方法                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App Router の Server Components、ストリーミング、Server Actions                                 | app Function で処理                                                                                                                                                                                                                   |
| Partial Prerendering、Cache Components                                                          | シェルはストレージから、残りは Function から配信                                                                                                                                                                                      |
| Partial Prefetching（`partialPrefetching`）、Next.js 16.3 以降                                  | ビルドがパラメーターを未確定のまま残したシェルを、応答の裏で要求されたパラメーター用に完成させ、保存                                                                                                                                  |
| `"use cache"`、ISR、`revalidateTag`／`updateTag`、キャッシュ対象の `fetch`                      | ビルド時に指定したホストのキャッシュモジュールで保持。`upwind build` では Upwind のものを指定。[キャッシュ](/docs/concepts/caching)を参照                                                                                             |
| 独自の `cacheHandler`／`cacheHandlers`                                                          | Function に同梱。静的エクスポートでは同梱先の Function がない                                                                                                                                                                         |
| Pages Router の `getStaticProps`、`getServerSideProps`、API ルート                              | クライアントルーターが要求する `_next/data` 出力も含む                                                                                                                                                                                |
| `proxy.ts` と非推奨の `middleware.ts`                                                           | エッジがアプリの起動前に実行できるよう、専用の Function にも同梱                                                                                                                                                                      |
| `export const runtime = 'edge'` を指定したルート                                                | ビルド時の出力を配信するか、リクエストごとに全体をレンダリング。[ランタイム](/docs/develop/runtimes)を参照                                                                                                                            |
| `next/image`                                                                                    | Workers では `deploy.images: true` で変換し、無効なら元画像を返します。[Node.js](/docs/deploy/node) では利用可能なら `sharp` を使います。                                                                                             |
| `next/og`                                                                                       | ビルド時に描画。動的ルートの場合は Function が描画                                                                                                                                                                                    |
| WebAssembly                                                                                     | アップロード時に 1 回だけコンパイル。:badge[次のリリース]{tone="next"} shiki などの[パッケージ内蔵のもの](/docs/develop/runtimes#packages-with-their-own-webassembly)も同様                                                           |
| `instrumentation.ts`、ドラフトモード                                                            |                                                                                                                                                                                                                                       |
| `basePath`, `trailingSlash`, `i18n`                                                             | `i18n` と App Router の併用は[ロケールが付くもの](/docs/concepts/requests#what-i18n-puts-a-locale-in-front-of)を参照                                                                                                                  |
| 静的エクスポート（`output: 'export'`）                                                          | 通常と同じバンドルでサーバー関連の部分が空。[静的エクスポート](/docs/develop/static-export)を参照                                                                                                                                     |
| cron ジョブ                                                                                     | `upwind.config.ts` または `vercel.json` で宣言し、ビルド時に検査。[スケジュール実行](/docs/storage/scheduled-work)を参照                                                                                                              |
| Workflow SDK（`"use workflow"`、`workflow` 5.x）                                                | 専用の Function で実行。World はホストが提供。Upwind 0.9.0 では 5.12 未満。:badge[次のリリース]{tone="next"} `upwind deploy` では [Upwind の World](/docs/storage/workflow-sdk) を使用。[ワークフロー](/docs/storage/workflows)を参照 |
| WebSocket ルートハンドラー（`GET` に `101` と `webSocket` を返す）                              | [WebSocket](/docs/develop/websockets) を参照                                                                                                                                                                                          |
| Rust ルートハンドラー（`app/**/route.rs`）                                                      | [Rust](/docs/develop/rust) を参照                                                                                                                                                                                                     |
| Go ルートハンドラー（`app/**/route.go`、実験的）                                                | WebAssembly にコンパイル。Next.js 16.5 と `experimental.goRoutes` が必要                                                                                                                                                              |
| Go プロキシー（`proxy.go`、実験的）                                                             | 専用の Worker。Next.js 16.5 と `experimental.goRoutes` が必要                                                                                                                                                                         |
| Python Functions（`api/**/*.py`、実験的）                                                       | ホストが動かすコンテナーで実行。`upwind deploy` ではコンテナーを使えない。[Python Functions](/docs/develop/runtimes#python-functions) を参照                                                                                          |
| PostgreSQL（`pg`、`postgres`、Drizzle、Prisma）                                                 | モジュールスコープのクライアントがそのまま動く（[接続はリクエストごと](/docs/storage/external-databases)）。0.9.0 で Prisma 7 を使う場合は[必要な設定](/docs/storage/external-databases#prisma)を参照                                 |
| MySQL、MongoDB、Redis（`mysql2`、`mariadb`、`mongodb`、Mongoose、`redis`、`ioredis`、各種 ORM） | :badge[次のリリース]{tone="next"} モジュールスコープのクライアントがそのまま動く（[接続はリクエストごと](/docs/storage/external-databases#what-works)）                                                                               |
| メール（`nodemailer`）                                                                          | :badge[次のリリース]{tone="next"} プールを使う場合も含め、ポート 465 と 587 で送信できる。0.9.0 では `nodemailer` 9 とポート 465 を使用                                                                                               |
| ほかのサービスのクライアント（Stripe、OpenAI、Google、AWS、`axios`）                            | :badge[次のリリース]{tone="next"} そのまま動きます。[`node:http` で送ったリクエスト](/docs/develop/runtimes#what-the-runtime-provides)に、Node.js と同じ応答が返ります                                                                |
| npm パッケージ（PDF、Office、メール、HTML、Markdown、AI など）                                  | ほとんどがインストールしたまま動きます。確認したパッケージと、ネイティブアドオンの代わりに使うものは[npm パッケージ](/docs/develop/npm-packages)を参照                                                                                |
| MCP のルートハンドラー（`@next/mcp`）                                                           | ツールのスキーマは、コードを生成しない MCP SDK の Workers 向けバリデーターで検証                                                                                                                                                      |
| Webpack ビルド（実験的）                                                                        | [バンドラー](#bundlers)を参照                                                                                                                                                                                                         |

これらの機能を使うために Upwind から何かをインポートする必要はありません。コードは Next.js のままです。Upwind を外すときに置き換えるのは `@stayingupwind/sdk` 経由のストレージと `upwind.config.*` の cron ジョブだけです。

### 未対応の機能

| 機能                                                              | 動作                                                                                                                                                                                                   |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| エッジランタイムのルートの再検証                                  | ビルド時の出力を配信するか、リクエストごとに全体をレンダリング。再生成は行わない                                                                                                                       |
| `experimental.optimizeCss`                                        | ディスク上のスタイルシートから重要な CSS をインライン化する機能だが、Function にはディスクがない。必要になった最初のレンダリングが `experimental.optimizeCss is not supported on this platform` で失敗 |
| キャッチオールルート（`[...slug]`）の `partialFallback`           | ビルド時にプリレンダリングしていないパスには、常にビルド時のシェルで応答し、残りを Function がレンダリングする。`next start` は、最初のリクエストの後にシェルを完成させる                              |
| `maxDuration`、`preferredRegion`                                  | どちらも適用しない。リクエストの長さに制限はなく、Function は各訪問者の近くで動く。[時間の制限とリージョン](/docs/develop/runtimes#time-limits-and-regions)を参照                                      |
| `experimental.runtimeServerDeploymentId`                          | マニフェストは評価できるが、リクエスト時に Function が `NEXT_DEPLOYMENT_ID` を `process.env` 内に必要とする                                                                                            |
| 実行時に `node:fs` 経由でファイルを読むキャッシュハンドラー       | インポートしたものは同梱されるが、実行時に読むファイルは同梱されない                                                                                                                                   |
| トップレベルに `await` がある ES モジュールのキャッシュハンドラー | Function のバンドルは CommonJS のため、バンドラーが拒否                                                                                                                                                |

## Next.js 自身のテストで確かめています

Next.js には、デプロイしたアプリが Vercel 上と同じように動くかを細かく確かめるテストがあります。私たちはその全部を、Upwind の 2 つのターゲットの両方で毎晩実行しています。**Upwind は 1 件も失敗しません。**

| 配信方法                                                              | 合格  | 失敗 | 集計の対象外 |
| --------------------------------------------------------------------- | ----- | ---- | ------------ |
| Cloudflare のランタイム workerd（`upwind deploy` と同じビルド）       | 4,786 | 0    | 119          |
| Node.js（[`upwind build --target=node`](/docs/deploy/node) のビルド） | 4,803 | 0    | 102          |

Upwind 0.9.0 と Next.js 16.5.3 を組み合わせた、2026-12-26 の結果です（[workerd の実行記録](https://github.com/arkorlab/upwind/actions/runs/51968340983)、[Node.js の実行記録](https://github.com/arkorlab/upwind/actions/runs/51972299688)）。「集計の対象外」の多くは、Vercel 独自のインフラが必要なテストです（[理由付きの一覧](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/REVIEWED.md)、英語）。同じテストで OpenNext は 1,109 件、vinext は 1,147 件に失敗します（[比較](/docs/resources/comparison#nextjss-own-tests)）。

## 対応する Next.js のバージョン

| 要件         | 対応範囲                                                                     | 定義箇所                                                                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js      | `>=16.2.0 <17`（16.2 以降の 16.x）                                           | `SUPPORTED_NEXT_RANGE`（[`packages/adapter/src/patches/versions.ts`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/versions.ts)）、`peerDependencies.next`（`upwind` と `@stayingupwind/adapter` の両方） |
| バンドラー   | Turbopack。Webpack は実験的に対応（[バンドラー](#bundlers)）                 |                                                                                                                                                                                                                                       |
| Workflow SDK | 使う場合は `workflow` 5 以降。それより古いメジャーバージョンではビルドに失敗 | アダプター                                                                                                                                                                                                                            |
| Node.js      | 24 以降（`engines.node`）。`upwind` は 24.10 以降が必要                      | 各パッケージの `package.json`                                                                                                                                                                                                         |

新しい Next.js でパッチ対象のコードが移動すると、Upwind のリリースによっては実際にビルドできる範囲がこれより狭くなります。[新しい Next.js でビルドが失敗したら](#when-a-new-nextjs-breaks-your-build)をご覧ください。

### 下限が 16.2 の理由

Next.js 16.2 で Adapter API が安定版になりました。トップレベルの `adapterPath` オプション（または `NEXT_ADAPTER_PATH`）と、Upwind のビルドに使う出力を渡す `onBuildComplete` フックです。16.2 より前は `experimental.adapterPath` を使い、アダプターが受け取る `ctx.routes` の構造もまったく異なります。これを解決できる `@next/routing` のリリースも、エッジ向けバンドルを作るための `edgeRuntime` メタデータもありません。これらのバージョンに対応するには別のアダプターが必要です。

16.2 でもビルドできますが、アダプターに渡される情報は 16.3 より少なくなります。[16.3 より前のビルドに含まれないもの](#what-a-build-before-163-does-not-carry)をご覧ください。

### 17 未満に限定する理由

Adapter API の構造が変わるのは Next.js のメジャーリリース時だけです。新しい 16.x のマイナーリリースは、[Upwind が Next.js の変更に追従する仕組み](#how-upwind-keeps-up-with-nextjs)で紹介するチェックを根拠に受け入れています。チェックはすべての 16.x リリースと最新の canary に対して実行します。

### 対応範囲を確認する仕組み

アダプター自体はビルド時に Next.js のバージョンと対応範囲を照合しません。次の 2 つの仕組みで確認します。

- **パッケージマネージャー。** `peerDependencies.next` を参照します。`next` が `>=16.2.0 <17` の範囲外なら、パッケージマネージャーと設定に応じて、警告を出すかインストールを拒否します。`16.5.0-canary.12` などのプレリリースは、明示的に指定されない限りセマンティックバージョニングの範囲を満たさないため、canary でも警告が表示されます。
- **パッチ。** 各パッチは Next.js のコード内で特定の箇所との完全一致を探します。新しいリリースでその箇所が移動したら、初回リクエストで失敗する Function を出荷しないよう、パッチ名とファイル名を示してビルドを失敗させます。[新しい Next.js でビルドが失敗したら](#when-a-new-nextjs-breaks-your-build)をご覧ください。

`@stayingupwind/host` を使うホストと `upwind deploy` も、バンドルに記録されたバージョン（`nextVersion`。`bundle.json` 内）を判定します。[ホストによるバージョンの判定](#what-hosts-do-with-the-version)をご覧ください。

### バージョンを確認する

::pm{type="exec" cmd="next --version"}

ビルド後はバンドルからもバージョンを確認できます。

```console
$ jq -r .nextVersion .arkor/bundle.json
16.5.3
```

## バンドラー

### Turbopack

Turbopack は Next.js 16 の既定のバンドラーで、Upwind はこれを前提に作られています。`upwind dev` と `upwind build` は選択を Next.js に任せるため、Turbopack が使われます。`upwind dev` は `--turbopack` と `--webpack` を指定すると明示的に拒否し、`upwind build` は `next build` のフラグを転送しません。:badge[次のリリース]{tone="next"} `upwind build` と `upwind deploy` は `--webpack` だけを転送します。

### Webpack

Upwind は Cloudflare Workers 向けに webpack 出力のビルドに実験的に対応しています。対象は次のとおりです。

- 静的エクスポート。
- Next.js の既定の Node.js ルートランタイム上の SSR と Partial Prerendering のページ。プリレンダリング済みシェルの配信と動的部分の再開も含みます。
- Rust ルートハンドラー。
- [Workflow SDK](/docs/storage/workflow-sdk)。:badge[次のリリース]{tone="next"}
- :badge[次のリリース]{tone="next"} `next/og` の画像。ルートハンドラー、`opengraph-image` ファイル、Pages Router の API ルート、`proxy.ts` のいずれにも対応します。0.10.0 以前では、これらを含むアプリの webpack ビルドは `a load the bundler could not follow: sharp/dist/libvips.mjs` または `yoga.wasm is imported as WebAssembly but no output's trace named it` で失敗します。

使うには `adapterPath` を通常どおり設定し、`next build --webpack` を直接実行してください。`upwind build` は `--webpack` を受け付けません。通常の `next build` では `upwind build` がビルドの前後に加える処理が行われない点と、`upwind deploy` がそのビルドをデプロイできない点に注意してください。[キャッシュ](/docs/concepts/caching#a-plain-next-build)をご覧ください。

:badge[次のリリース]{tone="next"} `upwind build --webpack` でビルドし、`upwind deploy --webpack` でデプロイします。どちらもフラグを `next build` に転送します。それ以外はいつものビルドと同じで、ランタイムキャッシュのホストも指定します。

webpack のサーバー用 `output.chunkFilename` をカスタマイズする場合、生成するのは相対パスの `.js` ファイルで、Next.js の `server/chunks` ディレクトリー配下に置く必要があります。たとえば `lazy/[name].js` です。Function はトレースしたファイル名をキーにしたテーブルからチャンクを探すため、`.` や `..` のセグメント、バックスラッシュを含む名前や、ほかの拡張子だとビルドに失敗します。

```txt
@stayingupwind/adapter: cannot bundle Webpack server chunk "<name>". Set output.chunkFilename to a relative .js filename under server/chunks without "." or ".." segments.
```

webpack の設定の `externals` でバンドルから除外したパッケージは、読み込む側のコードがそれなしでも動くなら、インストールされていなくてもかまいません。`bufferutil` がなくても動く `ws` がその例です。Function でも、その `require` は Node.js と同じように例外を投げます。:badge[次のリリース]{tone="next"} 0.10.0 以前では、このようなビルドは `bufferutil is imported but not known to be provided by the deployment runtime` で失敗します。

webpack ではネイティブ Function（`Webpack server builds with native Node Functions are not supported`）、Turbopack が必要な Go ルートハンドラーと Go プロキシーは使えません。サーバーランタイムが Turbopack と webpack のどちらのものでもないビルドは `no supported Turbopack or Webpack server runtime found` で失敗します。

## セキュリティーリリース

**使っている Next.js にセキュリティー修正が足りないと、Upwind が知らせます。** `upwind dev` とすべてのビルドが、Next.js のバージョンを**セキュリティー修正の基準バージョン**と比べます。これは使用中の Upwind が把握している、セキュリティー修正を含む最新の Next.js リリースです。Upwind 0.9.0 では **16.5.2**、canary では `16.6.0-canary.21` です。警告には[そのリリースのアドバイザリー](https://nextjs.org/blog/december-2026-security-release)へのリンクが付きます。警告が出てもビルドは止まらないので、古い 16.x にとどまる必要があるプロジェクトもデプロイできます。

バージョンの判定方法は次のとおりです。

- 基準より古い正式版には警告が出ます。
- canary の基準と同じリリースの canary（`16.6.0-canary.N`）には、canary 用の基準を適用します。番号が基準より先でも、修正後にビルドされたとは限りません。
- それ以外のプレリリースは、番号が示す正式版として判定します。`16.4.0-canary.N` は 16.4.0、`16.5.0-canary.N` は 16.5.0 とみなすため、どちらも 16.5.2 より前です。
- Upwind が解釈できないバージョンには警告が出ません。

警告は次の場所に表示されます。

- **ビルドの最後**に、アダプターが表示します。

  ```txt
  @stayingupwind/adapter: Next.js 16.5.1 is older than 16.5.2, the first release with the newest Next.js security fixes that this adapter knows of. What answers a request is the Next.js this project installed: where a Server Action's redirect takes the request's headers, and whether a HEAD request ends the stream a Route Handler began, travel into the Function, and which origin a link is prefetched from travels to the browser. Nothing here stands in for them. Upgrade and build again — https://nextjs.org/blog/december-2026-security-release
  ```

  Node ビルドでも、Function の代わりに `.arkor/node` と書いた同じ警告を表示します。:badge[次のリリース]{tone="next"}

  静的エクスポートは Next.js のサーバーコードを含みませんが、専用の文面で警告を出します。16.5.2 の修正の 1 つが、エクスポートに含まれるクライアントコードにあるためです。`//` で始まるパスをプリフェッチすると、サイトのオリジンの外にアクセスしていました（[GHSA-v7pf-f7p7-pj9g](https://github.com/vercel/next.js/security/advisories/GHSA-v7pf-f7p7-pj9g)）。

- **`upwind dev` では**、バナーの `✓ Next.js <version> ready` の次の行に出ます。開発時は `/_next/image` の最適化を Next.js 自身が行います。デプロイ先では Next.js を介さずにこのパスに応答するため、開発時はその分だけ注意すべきアドバイザリーの種類が増えます。

  ```txt
  upwind: Next.js 16.5.1 is older than 16.5.2, the first release with the newest security fixes that upwind knows of, and a development run is the one that optimizes images itself — https://nextjs.org/blog/december-2026-security-release
  ```

**警告に挙がる 3 つの修正のうち 2 つは、Upwind のランタイムでも修正済みです。** インストールした Next.js のバージョンは問いません。

- **Server Action のリダイレクト**は、アプリ自身のオリジン内でだけたどります。リクエストのヘッダーが別のオリジンに送られることはありません（[GHSA-4f2j-f7g9-g3gf](https://github.com/vercel/next.js/security/advisories/GHSA-4f2j-f7g9-g3gf)）。
- **ルートハンドラーへの `HEAD` リクエスト**では、ハンドラーが開始したストリームを終了します（[GHSA-88fg-wmqf-r2vf](https://github.com/vercel/next.js/security/advisories/GHSA-88fg-wmqf-r2vf)）。

残る 1 つは前述のプリフェッチの問題で、ブラウザーで動くコードの中にあります。修正を取り込むには Next.js を更新してください。

基準は Upwind のリリースごとに新しくなります。`upwind` と `@stayingupwind/adapter` も最新に保ってください。

### ルーティングに関するアドバイザリー

デプロイ先のリクエストをルーティングするのは Upwind のエッジと、同梱の `@next/routing` を使うランタイムです。Next.js 独自のサーバーは使わず、Next.js のルーターの修正はデプロイ先で実行されないため、インストールした Next.js のバージョンにかかわらず、ルーティングの問題は Upwind のランタイム側で修正します。

[GHSA-492v-c6pp-mqqv](https://github.com/vercel/next.js/security/advisories/GHSA-492v-c6pp-mqqv) がその一例です。Next.js のサーバーでラップされていないハンドラーは、パスとの照合結果よりも、ルーティングが書き込むクエリーキー（`nxtP…` と、インターセプト用マーカーの `nxtI…`）を優先してルートパラメーターを取得します。Upwind のランタイムはミドルウェア実行やルーティングの前に、クライアントが送信したこうしたキーをすべて取り除きます。したがって、どちらのルーターのページにもパスから照合したパラメーターだけが届きます。

[GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh) も同様です。リクエストでは同じクエリーキーを繰り返せるため、`proxy.ts` のマッチャーがそのキーに `has` や `missing` の条件を付けている場合は、すべての値を調べる必要があります。調べないと、ルートを保護するミドルウェアを迂回できてしまいます。Upwind では、いずれかの値が一致すれば `has` を満たし、すべての値が一致したときだけ `missing` のキーがあるとみなします。空の値はどちらにも一致しません。

## リリースごとの違い

各マイナーリリースで Upwind に影響する変更点をまとめます。

### 16.2

- **対応の下限です。** [16.3 より前のビルドに含まれないもの](#what-a-build-before-163-does-not-carry)で挙げる違いはありますが、アダプターの全処理が 16.2 で動きます。同じテスト用アプリを 16.2.12 と 16.3.6 でビルドすると、シェルの索引に含まれるドキュメント、初期データとして投入される世代、エッジから配信できるプリレンダリング結果はいずれも一致します。
- **ビルドの最後に警告が出ます。** 16.2 はプリレンダリング結果を分類せず、`/_next/static/immutable/*` も出力しません。

  ```txt
  @stayingupwind/adapter: Next.js <version> does not classify its prerenders, which Next.js 16.3 is the first to do. This deployment's <count> prerenders are read as their outputs describe them instead; `/_next/static/immutable/*` is off, since 16.2 does not offer it.
  ```

- **WebAssembly。** 16.2 では Turbopack ランタイム自身が WebAssembly ローダーを持っています。`runtime-wasm-loader` パッチがその中のローダーを書き換えます。
- **開発時にエージェント用ファイルは生成されません。** `upwind dev` は `AGENTS.md` を `next dev` と同様に更新するために、プロジェクトの Next.js 自身のコードを使います。16.2 にはそのコードがないので、`upwind dev` はエージェント用ファイルを生成せず、メッセージも表示しません。16.2 の `next dev` と同じです。

### 16.3

- **ここから全面的に対応します。** Next.js がプリレンダリング結果を分類し（`routeType` など）、各結果の元のルートを指定し、`routing.middlewareMatchers` でミドルウェアのマッチャーをアダプターに渡します。`supportsImmutableAssets` も反映されるので、内容で識別し、無期限にキャッシュできる `/_next/static/immutable/*` ファイルがデプロイに含まれます。
- **WebAssembly。** Turbopack のローダーがランタイムから独立したモジュールに移りました。`wasm-loader` パッチはこのモジュールを書き換えます。
- **`"use cache"` がリクエストをまたいで重複を排除します。** 16.3 以降では、キャッシュ対象の関数を呼び出したときに、別のリクエストが同じキーの値を生成中なら、その処理に合流して共有ストリームから結果を読みます。Function では 1 つの isolate が多数のリクエストを扱い、あるリクエストのコンテキストで読み取ったストリームを別のリクエストで使えないため、合流した側にエラーが返ることがあります。そこで Upwind は Function 内でリクエスト間の合流を無効にします（`use-cache-cross-request` パッチ）。同じ isolate で 2 つのリクエストが同時に同じキーを求めても、16.3 より前と同様に個別にキャッシュへ問い合わせます。1 リクエスト内の合流は変わりません。
- **エージェント用ファイル。** AI コーディングエージェントが `upwind dev` を実行すると、`AGENTS.md` と `CLAUDE.md` を生成します。16.3 の `next dev` が使う Next.js のコードを利用します。

### 16.4

- **ルートテーブルの集約。** 16.4 は既定でアダプターに渡す動的ルートをまとめます（`experimental.collapseAdapterRoutes`）。ページとそのデータが 1 エントリーになり、隣り合うフォールバックシェルも 1 つになります。Upwind は各エントリーを元のページに展開して読み込むため、エッジは引き続きリクエストの対象ページを判定できます。オプションを無効にしたビルドはそのまま読み込みます。
- **`CacheSignal` のタイマー。** 16.4 の canary で、Next.js のモジュール読み込みに使われる `CacheSignal` が `immediateTracker` を通じて処理をスケジュールするようになりました。正式版の 16.4 でもこの形が採用され、`cache-signal-timers` パッチは 16.4 より前のヘルパーと 16.4 以降のトラッカーの両方を書き換えます。canary での事前検証が役立った例です。[canary での事前検証](#the-canary-forecast)をご覧ください。
- **クライアント参照マニフェストがないときの値**は 16.4 より前では `{}`、16.4 以降では `undefined` です。`load-manifest` パッチは Next.js が `node:vm` でマニフェストを評価する処理を置き換え、各リリースの戻り値を維持します。
- **静的エクスポートの不変アセット。** 16.4 より前の Next.js では、静的エクスポート時にアダプターが `supportsImmutableAssets` を要求しても、後で無効化されます。その場合、アダプターはビルド時のルーティングルールから不変アセットを判別します。
- **エージェント用ファイル。** 16.4 以降は Next.js が `CLAUDE.md` を生成しなくなりました。`upwind dev` は 16.4 の `syncAgentRulesForDev` を `next dev` と同様に呼び出します。エージェントの実行中だけルールのブロックを書き込み、`agentRules` が `false` のときは取り除きます。
- **16.4.2** では Pages Router の API テンプレートがルートモジュールを非公開にしています。`external-pages-api-dist` パッチが、`distDir` がプロジェクトディレクトリーの外にあるビルドでこれに対応します。
- **ネイティブ Function** は、Node.js のネイティブアドオンが必要な Function を Node.js コンテナーで実行します。対応するのは公開されたままの Next.js 16.4.3〜16.4.6 と 16.5.0〜16.5.3 のみです。それ以外のバージョンは拒否されます。:badge[次のリリース]{tone="next"} メッセージは、アドオン、対応するリリース、プロジェクトのバージョンを示します。`A Function that loads a native Node.js addon (<file>) requires Next.js <releases>; found <version>`。0.10.0 以前のメッセージは `Unproved Next.js client manifest version or package identity; refusing native publication` のように、そのどれも示しません。

### 16.5

- **マニフェスト。** 16.5 は `vm.compileFunction` でマニフェストを評価します。16.4 では `runInNewContext` を使っていました。`load-manifest` パッチは両方の形式を書き換えます。また、アダプターは 16.5 の Turbopack が書き出す厳格モードのモジュールチャンク間で OpenTelemetry API のコピーを 1 つだけ共有します。
- **Go。** 16.5 では `experimental.goRoutes` を有効にすると、Adapter API に Go の出力が加わります。Upwind はそれを使って Go ルートハンドラーと Go プロキシーをビルドします。いずれも実験的な機能で Turbopack 専用です。[Go ルートハンドラー](/docs/develop/go)と [Go プロキシー](/docs/develop/go-proxy)をご覧ください。
- **メソッドによるプリレンダリングの迂回。** 16.5 では Server Action を識別する 2 条件の代わりに、リクエストメソッド（`{ type: 'method', value: 'POST' }`）でプリレンダリング結果を使わないよう指定できます。対象は `supportsPrerenderMethodBypass` を宣言するアダプターに限られます。Upwind のアダプターはこれを宣言し（`getCapabilities`）、`POST` 条件をバンドルから省きます。Upwind のデプロイでプリレンダリング結果を返すメソッドは `GET` と `HEAD` に限られるためです。こうすると `GET` や `HEAD` に `next-action` ヘッダーやマルチパートの本文があっても、Next.js と同様にプリレンダリング結果を返せます。`GET` または `HEAD` 自体を条件にすると対象リクエストが常にプリレンダリング結果を迂回するため、そのような条件を生成するビルドは拒否します。

  ```txt
  @stayingupwind/adapter: Next.js bypasses a prerender for the GET method, which every prerender is served for; only a method that is never served one can be left out (supportsPrerenderMethodBypass)
  ```

- **HTML 制限付きボットへのプリレンダリング結果の配信。** 16.5 より前のビルドは、部分的にプリレンダリングされたページに、`htmlLimitedBots` のクローラーではプリレンダリング結果を使わないという条件を付けます。該当するクローラーには毎回ページ全体をレンダリングして返します。16.5 以降、アダプターは代わりに `supportsHtmlLimitedBotPrerenders` を宣言できます。Upwind は、`cacheComponents` が有効で、一覧が 4,096 バイト以下かつエッジで実行できる場合に宣言します。該当するクローラーには、メタデータが欠けている場合を除いて保存済みのページを配信します。[クローラー](/docs/concepts/requests#crawlers)をご覧ください。
- **エージェント用ファイル。** 16.5 の `next dev` は、Next.js が表示するアップグレード時の注意事項に従うようエージェントに指示する 2 つ目の管理ブロックも維持します。`upwind dev` は `syncAgentUpgradeForDev` を `syncAgentRulesForDev` の後に呼び出します。`next dev` と同じ順序です。
- **16.5.2** がセキュリティー修正の基準で、この修正を含む最初の 16.x リリースです。16.4、16.3、16.2 向けの修正版はありません。
- **canary。** 16.5 の canary にはすべて 16.5.2 を、16.6 の canary には `16.6.0-canary.21` を基準として適用します。
- リポジトリーでは 16.5.3 でビルドとテストを実行しています。

## 16.3 より前のビルドに含まれないもの

16.2 でもアダプターの全処理が動きます。ただし、バンドルの元になる情報のうち 3 つが 16.3 で追加され、2 つの設定が新設または変更されました。不変アセット以外はデプロイ時に不足を補えます。

| 16.2 にないもの                                                  | アダプターの対応                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routing.middlewareMatchers`                                     | ミドルウェア出力の `config.matchers` から同じテーブルを取得                                                                                                                                                                                                     |
| `outputs.prerenders[].route`（プリレンダリング結果の元のルート） | 親のエントリーポイントから解決。親がエントリーポイントにない場合は**ビルドに失敗**（後述）。パス名から推測すると `/blog/[slug]` の各ページが別々の名前で登録され、異なるページのシェルを返してしまうため                                                        |
| プリレンダリング結果の分類                                       | 出力自体から判定。グループで最短のパス名がドキュメントで、ほかはそれに `.rsc`、`.segments/…` を追加したもの、または `_next/data` 形式。ドキュメントをレンダリングするかはエントリーポイントの種類から、ビルドで完了した部分と再開が必要な部分は保留状態から判断 |
| `config.supportsImmutableAssets`                                 | 16.2 では無視されるため `/_next/static/immutable/*` ファイルはない。ただし 16.2 もファイルに `immutableHash` を付けるので、内容から名前を決めたファイルには `immutable` が付く。**16.2 のデプロイで不足するのはこの機能だけ**で、ビルドの最後に通知される       |
| `config.partialPrefetching`                                      | なしとして記録。16.2 の `partialFallbacks` は別の設定                                                                                                                                                                                                           |

16.2 でプリレンダリング結果の親が見つからない場合、ビルドは次のエラーで失敗します。

```txt
@stayingupwind/adapter: the prerender <id> (<pathname>) has no source route, and its parent output <id> is not among the entrypoints; Next.js 16.3 is the first to carry one, so this build cannot say which route it belongs to
```

このエラーが出たら 16.3 以降に更新してください。

### ホストによるバージョンの判定

`@stayingupwind/host` はバンドルの `nextVersion` を 3 つのサポートレベルに分類します。

| レベル        | バージョン                                           | ホストが配信するもの                                                                                                                        |
| ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `full`        | `>=16.3.0 <17.0.0`                                   | すべて                                                                                                                                      |
| `limited`     | `>=16.2.0 <16.3.0`                                   | 16.3 のプリレンダリング結果の分類や不変アセットが必要な機能を除くすべて。該当する機能はそのデプロイでは拒否され、更新を促すメッセージが出る |
| `unsupported` | その他の値、またはバージョンとして解釈できない文字列 | 配信なし。デプロイを拒否                                                                                                                    |

プレリリースやビルドメタデータ付きのバージョンは、番号が示す正式版と同じ扱いです。たとえば `16.4.0-canary.48` は 16.4.0 と同じです。`upwind deploy` は `@stayingupwind/deploy` を通じて範囲外のバンドルを拒否します。

```txt
next 15.5.0 is outside the versions deployed (>=16.2.0 <17.0.0)
```

一度受け入れたデプロイを再構成するホストは、`nextVersionJudged` を `@stayingupwind/deploy` のマニフェスト組み立て処理に渡せます。当時の範囲で受け入れたデプロイが、対応範囲の変更後に拒否されるのを防げます。

## Upwind が Next.js の変更に追従する仕組み

Adapter API で足りない部分は、アダプターが Function のバンドル時に Next.js 自身のコードを書き換えます。この書き換え（パッチ）はテキストの一致に基づきます。そのため、ある Next.js バージョンへの対応状況は、すべてのパッチが想定どおりに対象を見つけられるかで確認できます。

### パッチが失敗する条件

各パッチにはファイル内で書き換える箇所の想定数があります。少なければ Next.js でコードが移動して書き換えが漏れた可能性があり、多ければ意図しない箇所に一致した可能性があります。どちらの場合もビルドは失敗します。

```txt
@stayingupwind/adapter: <patch> could not patch <file>: <detail>; this Next.js version is not supported
```

この確認がなければ、`require("vm")` や存在しないディスクのパスを解決しようとするチャンクローダーが残り、ビルドに成功してもそのコードを必要とする最初のリクエストで Function が失敗します。

Next.js が同じモジュールを複数箇所に含め、Function がそのうちのいくつかを読み込むことがあるため、パッチごとに対象とするコピーの種類も指定しています。

| コピー           | 内容                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `module`         | `next/dist/` 配下のファイル                                                                                    |
| `esm-module`     | 同じモジュールの ES モジュール版。`next/dist/esm/` 配下                                                        |
| `server-runtime` | コンパイル済みの各サーバーランタイム（`next/dist/compiled/next-server/*.runtime.prod.js`）に組み込まれたコピー |
| `vendored`       | 同梱された外部パッケージが持つコピー                                                                           |
| `build-output`   | `next build` が出力するもの。Turbopack または webpack が生成するチャンク                                       |

1 つのコピーにだけパッチが適用され、別のコピーへの適用が漏れると Function の問題が再発するため、各パッチが宣言する全種類のコピーをチェックします。

### チェックの内容

| コマンド                    | 実行タイミング                                      | 確認内容                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:patches`        | すべてのプルリクエストと各リリースの前              | リポジトリーがビルドに使う Next.js の公開パッケージでパッチが想定どおり対象を見つけられるか。ビルドもネットワークも不要で数秒で完了。`peerDependencies.next` が `upwind` とアダプターの両方で対応範囲と一致すること、リポジトリーで固定した Next.js とセキュリティー基準が範囲内であることも確認                           |
| `pnpm check:patches:range`  | 毎日                                                | 対応範囲内のすべての公開リリースに対して同じことを確認                                                                                                                                                                                                                                                                     |
| `pnpm check:matrix`         | 毎日。対応範囲の最古と最新のリリース、canary が対象 | 実際に `next build` を実行。[`fixtures/`](https://github.com/arkorlab/upwind/tree/main/fixtures) 配下のテスト用アプリに公開時と同じアダプターを使用。パッケージを読むだけでは Turbopack ランタイムが生成されないため、ビルド出力向けパッチを検証できる唯一のチェック。全パッチの対象ファイルがバンドル内にもあることを確認 |
| `pnpm check:patches:canary` | 毎日。失敗を許容                                    | 最新 canary での事前検証                                                                                                                                                                                                                                                                                                   |

日次実行を担うのは [`Next.js matrix`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/next-matrix.yaml) ワークフローです。毎日 05:00 UTC と手動実行時に加え、アダプター、`main` ブランチ上の `packages/upwind/package.json`、テスト用アプリ、マトリクスツール、ワークフロー自体に変更があるプッシュでも実行します。最初のジョブが `check:patches:range` と canary での事前検証を実行し、対応範囲から最古のリリース、最新リリース、事前検証用の canary をビルドマトリクスに選びます。2 つ目のジョブがそれぞれのバージョンでテスト用アプリをビルドします。

これまでに変更が最も多かったのはビルド出力向けのパッチです。対応範囲を 16.2 まで広げたときに見つかった 5 つの差異のうち 4 つが、パッケージを読むだけでは見つからないビルド出力にありました。

### canary での事前検証

canary は、最終的にどのリリースになる場合でも次のマイナー番号（`16.5.0-canary.N`）が付きます。メジャーリリースになれば対応範囲外なので作業は不要です。マイナーリリースになれば範囲内なので、壊れたパッチを新しい構造に対応させる必要があります。そこで canary の失敗は予告として扱い、ステップの失敗を許容します。正式リリースで問題になる数週間前に気づけます。

16.4 がその例です。canary では `CacheSignal` が `immediateTracker` を通じて処理をスケジュールするようになり、`cache-signal-timers` が対応していない構造になりました。そのままマイナーリリースされ、現在のパッチは両方の構造を書き換えます。

### パッチ一覧

全パッチは [`PATCHES`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/index.ts) にあります。ビルド出力だけを対象とするパッチはマトリクスだけで検証します。

| パッチ                               | 対象                                                      | 処理                                                                                                                                                           |
| ------------------------------------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `turbopack-runtime`                  | ビルド出力                                                | Turbopack ランタイムの動的なチャンクの `require` を静的なテーブルに変換                                                                                        |
| `turbopack-root`                     | ビルド出力                                                | Turbopack ランタイムに Function 内での位置を伝え、URL で参照されたファイルを `/bundle` 配下で解決                                                              |
| `wasm-loader`、`runtime-wasm-loader` | ビルド出力                                                | ディスクから読む代わりに Function 内の WebAssembly を読み込む。`wasm-loader` は 16.3 以降、`runtime-wasm-loader` は 16.2 用                                    |
| `vercel-og`                          | ビルド出力                                                | `next/og` の参照先を `@vercel/og` のエッジ向けビルドに変更                                                                                                     |
| `vercel-og-webpack`                  | ビルド出力                                                | webpack ビルドに同じ処理を適用。webpack はこのインポートを、画像を描く各ファイルに書き出す :badge[次のリリース]{tone="next"}                                   |
| `workflow-quickjs-modules`           | ビルド出力                                                | エンジンの WebAssembly がパッケージのファイルになった Workflow SDK 5.12 以降に、アップロード時にコンパイルしたエンジンを渡す :badge[次のリリース]{tone="next"} |
| `vercel-og-image-response`           | モジュール                                                | アプリ自身の `@vercel/og` インポートにも同じ処理を適用。Cache Components の分岐は除外                                                                          |
| `vercel-og-font`                     | 同梱パッケージ                                            | フォールバック用フォントを Function から読み込む                                                                                                               |
| `cache-signal-timers`                | モジュール、サーバーランタイム                            | モジュール読み込み時の `CacheSignal` のタイマーを別のリクエストから安全にキャンセル可能にする。通常は Function が拒否する操作                                  |
| `fetch-cache-wait-until`             | モジュール、ES モジュール、サーバーランタイム、ビルド出力 | キャッシュ対象の `fetch` の書き込み完了を `waitUntil` が待つようにする                                                                                         |
| `hanging-input-abort`                | モジュール、ES モジュール、ビルド出力                     | プリレンダリングを中止する前に、Node.js と同様にキャッシュ対象の関数の入力を待つ                                                                               |
| `instrumentation`                    | モジュール                                                | `instrumentation.ts` をバンドル。なければ空のモジュール                                                                                                        |
| `cache-handlers`                     | サーバーランタイム                                        | 独自の `cacheHandler` と `cacheHandlers` を Function から読み込む                                                                                              |
| `load-manifest`                      | モジュール                                                | `node:vm` による評価をやめ、ビルド時に評価済みのクライアント参照マニフェストを読む                                                                             |
| `resume-cache-limit`                 | サーバーランタイム                                        | 再開用キャッシュの展開上限を workerd の zlib が受け付ける 128 MiB に制限                                                                                       |
| `resource-cache-bridge`              | モジュール、ES モジュール、ビルド出力                     | Next.js 自身のキャッシュストアと `revalidateTag` を、別のコピーを作らず Upwind ランタイムに登録                                                                |
| `task-timers`                        | サーバーランタイム                                        | プリレンダリングのタスクタイマーをランタイムのスケジューラーに渡す                                                                                             |
| `fast-immediates`                    | モジュール                                                | プリレンダリングタスクが捕捉した即時実行コールバックを Node.js と同じタイミングで実行                                                                          |
| `graph-manifests`                    | モジュール、ES モジュール、サーバーランタイム、ビルド出力 | 同じ Function にある Node.js 版とエッジ版の Next.js がマニフェストのオブジェクトを共有するのを防ぐ                                                             |
| `lazy-source-map`                    | モジュール                                                | `source-map` を初回使用時まで遅延読み込み                                                                                                                      |
| `websocket-response`                 | モジュール、ES モジュール、サーバーランタイム、ビルド出力 | ルートの `101` レスポンスに `webSocket` がある場合に通過させる                                                                                                 |
| `external-pages-api-dist`            | サーバーランタイム                                        | Pages API ランタイムの `distDir` を、`distDir` がプロジェクト外の場合に修正（16.4.2 以降）                                                                     |
| `webpack-runtime`                    | ビルド出力                                                | webpack の動的なチャンクの `require` を静的なテーブルに変換                                                                                                    |
| `use-cache-cross-request`            | モジュール、ES モジュール、ビルド出力                     | Function 内で `"use cache"` のリクエスト間の合流を無効化                                                                                                       |

ビルド後は `.arkor/dependencies.json` に各 Function に適用した書き換えがすべて記録されます（`patches` に `{ patch, file, edits, notes }` の形式で記録）。

```console
$ jq -r '.app.patches[].patch' .arkor/dependencies.json | sort | uniq -c
```

## 新しい Next.js でビルドが失敗したら

対応範囲内の Next.js リリースでも、パッチが依存するコードが移動し、日次チェックで検出して Upwind の修正版を出すまでの間に問題が起きることがあります。この場合、デプロイ前のビルドで失敗します。次の手順で対処してください。

1. **エラーを読みます。** 末尾が `this Next.js version is not supported` のメッセージは、パッチまたは Next.js の require フックをたどるバンドラーが出しています。パッチ名（またはモジュール名）とファイル名が表示されます。アプリの不具合ではありません。
2. **最後にビルドできたバージョンに固定します。** 以前使っていた Next.js とまったく同じバージョンをインストールして再ビルドします。バージョンはロックファイルの履歴で確認できます。
3. **マトリクスを確認します。** [Next.js matrix](https://github.com/arkorlab/upwind/actions/workflows/next-matrix.yaml) ワークフローで、そのリリースがすでに失敗しているか確認できます。
4. **未報告なら [GitHub Issues](https://github.com/arkorlab/upwind/issues/new) で報告します。** Next.js のバージョン、`next.config`、エラー全文を添えてください。セキュリティーの問題は公開せず、[`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md)（英語）の手順に従って報告してください。
5. **リリース前の修正を試します。** `main` に修正があれば、[コントリビューション](/docs/resources/contributing)に従って Upwind をソースからビルドしてください。npm からインストールできるのは次のリリースからです。

問題を避けるには、`next` を特定のバージョンに固定し、意図的に更新して、そのたびにビルドしてください。`^` を使った範囲指定では、新規インストール時にまだビルドしたことのないリリースに変わる可能性があります。

:::prompt{title="Upwind の対応範囲内で Next.js を更新する" description="プロジェクトを最新の Next.js 16.x に更新し、Upwind のビルドが引き続き動くことを確認します。"}
このプロジェクトの Next.js を最新の 16.x リリースに更新し、Upwind のビルドが引き続き動くことを確認してください。

1. ロックファイル（pnpm-lock.yaml、package-lock.json、yarn.lock、bun.lock）からパッケージマネージャーを特定し、すべてのコマンドでそれを使ってください。
2. 現在のバージョンを記録してください。パッケージマネージャー経由で `next --version` を実行し、package.json の `next` の指定も控えてください。
3. `upwind` と `@stayingupwind/adapter` が devDependencies にあることを確認してください。対応範囲は `>=16.2.0 <17` です。Next.js 17 や canary はインストールしないでください。
4. npm に `upwind` と `@stayingupwind/adapter` の新しいリリースがあれば、先に両方を同じバージョンに更新してください。次に最新の 16.x（`next@16`）をインストールしてください。ビルドにネイティブ Function（Node.js のネイティブアドオンを読み込む Function）がある場合は、対応している 16.4.3〜16.4.6 または 16.5.0〜16.5.3 だけをインストールしてください。プロジェクトに Go プロキシー（`proxy.go`）がある場合は、16.5.3 より新しいものはインストールしないでください。プロジェクトに `eslint-config-next` やほかの `@next/*` パッケージがあれば同じバージョンにそろえてください。Next.js の peer dependencies が新しい `react` と `react-dom` を要求する場合は、指定に合わせて更新してください。package.json では Next.js のバージョンを `^` や `~` なしで固定してください。
5. プロジェクトのビルドスクリプト（通常は `upwind build`）を実行し、エラーなく完了することを確認してください。
6. ビルド出力の中から `@stayingupwind/adapter:` で始まる警告を探してください。セキュリティー修正の基準についての警告（「is older than … the first release with the newest Next.js security fixes」）と「does not classify its prerenders」という警告があれば報告してください。
7. `jq -r .nextVersion .arkor/bundle.json` を実行し、新しいバージョンが表示されることを確認してください。
8. 「this Next.js version is not supported」で終わるメッセージや、以前のバージョンでは出なかった `@stayingupwind/adapter:` のエラーでビルドが失敗した場合、package.json とロックファイルを以前の Next.js バージョンに戻し、再ビルドして動作を確認し、エラー全文を報告してください。

next.config、`adapterPath`、upwind.config、アプリのコードは変更しないでください。`.arkor/` と `.upwind/` は手動で削除しないでください。

変更前後の Next.js のバージョン、変更したファイル、ビルドで出たすべての警告を報告してください。
:::

### エラーと警告

| メッセージ                                                                                                                                                                | 原因                                                                              | 対処方法                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `@stayingupwind/adapter: <patch> could not patch <file>: …; this Next.js version is not supported`                                                                        | パッチが想定したコードを見つけられなかった                                        | 最後にビルドできたバージョンに固定し、問題を報告     |
| `@stayingupwind/adapter: <module> requires <specifier>, which Next.js's require hook sends to <file>, and there is no such module; this Next.js version is not supported` | Next.js の require フックがこのバージョンには存在しないファイルを指している       | 同上                                                 |
| `@stayingupwind/adapter: no supported Turbopack or Webpack server runtime found`                                                                                          | サーバーランタイムが Turbopack と webpack のどちらでもない                        | Turbopack でビルド                                   |
| `@stayingupwind/adapter: the prerender … has no source route …`                                                                                                           | 16.2 でプリレンダリング結果の親がエントリーポイントにない                         | 16.3 以降に更新                                      |
| `@stayingupwind/adapter: Next.js … does not classify its prerenders …`（警告）                                                                                            | 16.2 でのビルド                                                                   | 異常なし。`/_next/static/immutable/*` を使うには更新 |
| `… is older than …, the first release with the newest … security fixes …`（警告）                                                                                         | Next.js がセキュリティー修正の基準より古い                                        | Next.js を更新                                       |
| `experimental.optimizeCss is not supported on this platform`（レンダリング時）                                                                                            | `experimental.optimizeCss` が有効                                                 | 無効にする                                           |
| ``@stayingupwind/adapter: `workflow` … runs workflows on `node:vm` …``                                                                                                    | Workflow SDK が 5 未満                                                            | `workflow` を 5 以降に更新                           |
| ``@stayingupwind/adapter: `workflow` … loads the engine it runs workflows on in a way this release of Upwind does not know, …``                                           | この Upwind で動かせるものより新しい Workflow SDK を使用                          | `workflow` 5.x の以前のバージョンを使用              |
| ``upwind: no `next` is installed in <dir> …``                                                                                                                             | `upwind dev` または `upwind build` がプロジェクト内に `next` を見つけられなかった | プロジェクトに `next` をインストール                 |
| `next … is outside the versions deployed (>=16.2.0 <17.0.0)`                                                                                                              | `upwind deploy` で対応範囲外のバージョンを使用                                    | 16.2 以降の 16.x リリースを使用                      |

## 関連ページ

::::cards
:::card{title="Upwind の仕組み" href="/docs/concepts/how-it-works"}
`next build` 内で動くアダプター、パッチ、検査。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`nextVersion`、`dependencies.json` など `.arkor/` の内容。
:::

:::card{title="ランタイム" href="/docs/develop/runtimes"}
Node.js ランタイムとエッジランタイム、各ルートで使える機能。
:::

:::card{title="リリース状況" href="/docs/resources/release-status"}
インストール済みバージョンに含まれる機能。
:::
::::
