---
title: リリース状況
description: npm で公開中の Upwind 0.8.0 の内容、0.7.0、0.6.0、0.5.0 からの変更点、0.4.0 からの分野別の変更点、1.0 までのバージョン管理、リリースと検証の手順、次のリリース前に `main` を試す方法を説明します。
---

Upwind の開発は公開の `main` ブランチで進み、そこから npm にリリースされます。このページでは、現在 `npm install` で手に入るもの、前回のリリースからの変更点、プロジェクトで使用中のバージョンの確認方法を説明します。ドキュメントや README の記述、エージェントの提案が自分のプロジェクトに当てはまるかを判断するのに役立ちます。

このドキュメントでは、`main` にあって npm 公開版にはまだない機能を :badge[次のリリース]{tone="next"} で示しています。ページ全体ならヘッダーとサイドバー、セクションなら見出しの末尾、個別のフラグやオプションなら説明文の中に表示します。0.8.0 の後に `main` に入った変更には、それを含むリリースが出るまでこの印があり、それ以外はすべて 0.8.0 に含まれます。

## 現在のリリース

| パッケージ               | npm バージョン | 公開日     |
| ------------------------ | -------------- | ---------- |
| `upwind`                 | `0.8.0`        | 2026-12-24 |
| `create-upwind`          | `0.8.0`        | 2026-12-24 |
| `@stayingupwind/adapter` | `0.8.0`        | 2026-12-24 |
| `@stayingupwind/runtime` | `0.8.0`        | 2026-12-24 |
| `@stayingupwind/core`    | `0.8.0`        | 2026-12-24 |
| `@stayingupwind/sdk`     | `0.8.0`        | 2026-12-24 |
| `@stayingupwind/auth`    | `0.8.0`        | 2026-12-24 |

このほか、リポジトリーには**未公開**のパッケージが 6 つあります。`@stayingupwind/cache`、`@stayingupwind/deploy`、`@stayingupwind/edge`、`@stayingupwind/host`、`@stayingupwind/local`、`@stayingupwind/telemetry` です。マニフェストに `private` とあり、初回公開の準備が整うまでリリースから除外されます。`upwind` CLI は必要な部分をバンドルするので、`upwind preview` や `upwind deploy` でこれらのインストールを求められることはありません。各パッケージの役割は[パッケージ](/docs/reference/packages)をご覧ください。

リポジトリーの各 `package.json` に書かれたバージョンは `0.8.0` です。バージョンはリリース時に更新し、機能の追加時には更新しません。そのため、`main` でこの値を見ても `main` が npm より先に進んでいるかはわかりません。

## 使用中のバージョンを確認する

CLI で確認できます。

::pm{type="exec" cmd="upwind --version"}

バージョン番号 `0.8.0` だけが表示されます。開発サーバーを起動中なら、`/__upwind` の `upwind` フィールドにも Next.js のバージョンと並んで同じ値が表示されます。

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.8.0",
  "next": "16.5.3",
  ...
}
```

`upwind --help` は使用中のバージョンで使えるコマンドを一覧表示します。0.7.0 と 0.8.0 なら 11 個、0.5.0 と 0.6.0 なら 8 個、0.4.0 なら `upwind dev [directory]` と `upwind build [directory]` の 2 個だけです。

:::prompt{title="このプロジェクトと Upwind のリリース状況を照合する" description="エージェントがインストール済みのバージョンを読み取り、プロジェクトや計画のうち、より新しい Upwind が必要な部分を報告します。"}
この Next.js プロジェクトでは Upwind を使っています。インストール済みのバージョンでどの機能を使えるか調べてください。

1. `upwind`、`@stayingupwind/adapter`、あれば `@stayingupwind/sdk` と `@stayingupwind/auth` について、`node_modules` 以下の各 `package.json` から実際にインストールされたバージョンを読み取ってください。プロジェクトの package.json にあるバージョン範囲は使わないでください。プロジェクトのパッケージマネージャーで `upwind --version`（例は `pnpm exec upwind --version` や `npx upwind --version`）も実行してください。
2. すべて同じバージョンかどうかを報告し、異なる場合はどれが違うのかを示してください。
3. 0.5.0 より古い場合は、0.5.0 が必要なものをプロジェクト内で検索してください。対象は、`upwind preview`、`upwind deploy`、`upwind deployments`、`upwind rollback`、`upwind destroy`、`upwind start`、`upwind build --target=node` を実行する package.json のスクリプト、`@stayingupwind/sdk/workflow`、`/service`、`/logs`、`/errors`、`/websocket`、`upwind/websocket-dev`、`@stayingupwind/adapter/project-config` のインポート、`upwind.config.ts`、`upwind.jsonc`、`upwind.json` にある `deploy` セクション、`app/**/route.rs`、`app/**/route.go`、`proxy.go` ファイルです。
   0.6.0 より古い場合は、0.6.0 で追加されたものも検索してください。対象は `@stayingupwind/sdk/errors` からの `setErrorFilter` のインポート、第 2 引数を指定した `captureException` の呼び出し、またはサーバーコードからの呼び出しです。また、`next.config`、`proxy.ts`、`middleware.ts` にある別のオリジンへのリライトも探してください。0.6.0 以降、そのようなページではアプリが同じヘッダーを指定していてもリライト先のヘッダーが使われるため、アプリ自身の `Content-Security-Policy` や `X-Frame-Options` に依存しているリライト先のページを報告してください。
   0.7.0 より古い場合は、0.7.0 で追加されたものも検索してください。対象は、`upwind migrate`、`upwind init`、`upwind inspect`、`upwind telemetry` を実行するか、いずれかの `upwind` コマンドに `--json` を渡すスクリプトや CI のステップと、`upwind.config.ts`、`upwind.jsonc`、`upwind.json` にある `deploy.bindings`、オブジェクトで書いた `deploy.checks` の項目、`documentRewriteHints` です。また、0.7.0 で動作が変わる 2 点も確認してください。`next.config` の `distDir` が `public` またはその中を指していないか（0.7.0 ではビルドが失敗します）、インストール済みの `next` が 16.5.2 より古くないか（0.7.0 では警告が出ます）です。
   0.8.0 より古い場合は、0.8.0 で追加または変更されたものも検索してください。対象は、`import type { UpwindConfig }` のような `@stayingupwind/adapter` からの TypeScript のインポート（それより前には型宣言がありません）、`CLOUDFLARE_AUTH_PROFILE`、`CLOUDFLARE_API_TOKEN` を設定せずに `cf` または Wrangler のログインを前提とするデプロイ用スクリプト、`upwind build --target=node` でビルドするプロジェクトの `deploy.bindings`（0.8.0 ではビルドが失敗します）です。
4. 見つかった項目ごとに内容、場所、Upwind 0.5.0、0.6.0、0.7.0、0.8.0 のどれが必要かを報告してください。

インストール、アップグレード、削除、ファイル変更は一切行わないでください。バージョンと見つかった項目の一覧を報告してください。
:::

## 0.8.1 より後の変更点 :badge[次のリリース]{tone="next"}

`main` にあり、0.8.1 の次のリリースに含まれる変更です。バンドルとマニフェストにはフィールドが増えます。以前のリリースで作ったデプロイは引き続き配信でき、`upwind rollback` と `upwind destroy` でも扱えます。

### 0.8.1 より後へアップグレードする前に

- **`@stayingupwind/auth` には独自の署名鍵が必要です。** 開発時以外は、`AUTH_SECRET` がない、空である、または Better Auth の公開済みの既定値である場合、サインインとセッションの読み取りがエラーになり、設定すべき項目を示します。デプロイする前に設定してください。ビルドには不要です。[認証](/docs/storage/auth)をご覧ください。
- **デプロイにサインイン済みの人は、もう一度サインインが必要です。** デプロイのセッション Cookie が `Secure` になり、名前が `__Secure-…` に変わるためです。
- **`@stayingupwind/auth` には `better-auth` 1.7.16 以降が必要です。** 2026 年 11 月 3 日の修正を含む最初のリリースです。
- **パスは書かれたとおりに照合します。** ページが応答するのは自身のパスだけで、動的ルートとミドルウェアの matcher は大文字と小文字を区別します。大文字と小文字が違うリンクや、不要なエスケープを含むリンクは、`next start` で `404` になるものがここでも `404` になります。
- **`has` と `missing` の値は全体を照合します。** Next.js と同じ動作で、`value: 'beta'` は `beta-2` に一致しません。先頭だけを一致させる場合は `beta.*` と書いてください。
- **Node.js で AVIF の画像を最適化するには `sharp` 0.35.4 以降が必要です。** それより古い場合は元の画像をそのまま返し、インストールすべきバージョンをビルド時に示します。[Node.js にデプロイする](/docs/deploy/node)をご覧ください。
- **`--target=node` のビルドはクラスを拒否します。** `UPWIND_DURABLE_OBJECTS` と `UPWIND_CLOUDFLARE_WORKFLOWS` で登録したクラスは、このサーバーでは実行できないためです。
- **ホストはアプリより先に更新してください。** すべての Function に互換性フラグ `fetch_redirect_error` と `enable_request_signal` が付きます。`@stayingupwind/core` が古いホストはこのバンドルを拒否し、自分で `workerd` を動かすホストには 1.20261201.1 以降が必要です。[その他のホスト](/docs/deploy/other-hosts)をご覧ください。

### 0.8.1 より後のその他の変更点

| 分野                | 変更点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ルーティング        | `next.config` のリダイレクトには、クライアントが要求したパスだけを対象に、ミドルウェアの実行前に応答します。リライト先のページやファイルは、末尾のスラッシュの有無にかかわらず見つかります。`i18n` と併用した App Router のページと Route Handler も応答し、ルートを開いた訪問者は何よりも先に自分のロケールへ移ります。`/404` と `/500` は自身のステータスを返し、プリレンダリング済みの App Router のページは Server Action ではない `POST` に `405` を返します。`experimental.caseSensitiveRoutes` にも対応します。[リクエストの処理](/docs/concepts/requests#basepath-trailingslash-and-i18n) |
| ヘッダー            | `headers()` ルールのヘッダーは、ブラウザーで開いたページにもすべて付きます。リライト後のページに付くのは、要求されたパスのヘッダーだけです。自分で圧縮したファイルには、ルールで指定した `Content-Encoding` が付きます。ASCII 以外を含むヘッダーの値も、アプリが書いたとおりに届きます                                                                                                                                                                                                                                                                                                            |
| `deploy.cspNonce`   | Next.js がレンダリングするすべてのページに nonce が付きます。リクエスト時にレンダリングするページ、404 と 500 のページ、Pages Router のページ、リライト先のページも対象です。[Cloudflare にデプロイする](/docs/deploy/cloudflare)                                                                                                                                                                                                                                                                                                                                                                 |
| 訪問者              | `upwind dev`、`upwind preview`、Node.js でも `x-forwarded-for` に訪問者のアドレスが入ります。平文の HTTP でアクセスした訪問者については、`x-forwarded-proto` が `http` になります。[訪問者のアドレス](/docs/concepts/requests#the-visitors-address)                                                                                                                                                                                                                                                                                                                                               |
| Partial Prefetching | レンダリングの途中でクライアントが離れても、以後のレンダリングが遅くなりません                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| キャッシュ          | 日本語のパスなど、タグが長いページも、ほかのページと同じようにキャッシュして無効化できます。`expire` のないプロファイルは古い内容を配信し続けます。デプロイのキャッシュの上限は 250,000 エントリーと 100 GiB です。[キャッシュ](/docs/concepts/caching)                                                                                                                                                                                                                                                                                                                                           |
| 画像                | `remotePatterns` がホストを許可していれば、自分のサイトの絶対 URL も最適化します。リモートの画像は `next start` と同じヘッダーで取得し、`s-maxage` を読み取ります。アニメーション PNG は動きを保ちます                                                                                                                                                                                                                                                                                                                                                                                            |
| Node.js サーバー    | 無効化したページを最大 10 秒間配信し続けることがなくなりました。同時に 256 を超えるリクエストを処理でき、最初の 1 バイトまでに 30 秒を超えるルートや、16 KiB を超えるレスポンスヘッダーも扱えます。正常に停止すると終了コードは `0` です。[Node.js にデプロイする](/docs/deploy/node)                                                                                                                                                                                                                                                                                                             |
| Function            | `fetch(url, { redirect: 'error' })` が使えます。応答前にクライアントが離れると `request.signal` が中断を伝えます。`205` を返せるようになり、空のままのファイル入力は `formData()` で空の `File` になります                                                                                                                                                                                                                                                                                                                                                                                        |
| 認証                | `basePath`、`trailingSlash`、`cacheComponents` と併用できます。ルートは `PUT`、`PATCH`、`DELETE` にも応答し、プロバイダーは `github: {}` と宣言できます                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ワークフロー        | Workflow SDK 5.12 以降、`workflows.experimentalRoutePrefix`、`next build --webpack` に対応します。[Workflows](/docs/storage/workflows)                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Rust、Go、Python    | Rust のルートの panic と Python Function の `sys.exit()` は、そのリクエストだけの失敗になります。Go Proxy は `User-Agent` と `Accept` の条件を判定します。Python 3.15 を使え、途中で切れたアップロードを完全なものとして扱うことはありません                                                                                                                                                                                                                                                                                                                                                      |
| ビルド              | 独自の `deploymentId` があってもビルドは失敗しません。`postgres` 4.2 以降をビルドでき、Pages Router のアプリでネイティブアドオンを使えます。ビルドを拒否するメッセージは、対象のファイル、行、パッケージを示します                                                                                                                                                                                                                                                                                                                                                                                |
| デプロイ            | デプロイとロールバックは、プロジェクトの全デプロイを読み取ります。`0/5` のように 1 つの値に付けた cron の間隔は 5 分ごとの実行になり、400 以上を返したジョブは cron イベントの失敗として記録されます                                                                                                                                                                                                                                                                                                                                                                                              |
| `upwind preview`    | アプリから TCP 接続を開けます。`--check` は `i18n` や条件付きのヘッダールールがあるプロジェクトも判定し、終わらないリダイレクトを失敗にします。[ビルドをプレビューする](/docs/deploy/preview)                                                                                                                                                                                                                                                                                                                                                                                                     |

## 0.7.0 からの変更点

0.8.0 のバンドルバージョンとマニフェストスキーマのバージョンは 0.7.0 と同じです。[バージョン管理](#versioning)に従って Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。[0.7.0 以降のすべての変更](https://github.com/arkorlab/upwind/compare/v0.7.0...v0.8.0)は GitHub（英語）にあります。

### 0.8.0 にアップグレードする前にお読みください

- **`CLOUDFLARE_API_TOKEN` がなくても、コマンドがアカウントにアクセスすることがあります。** `upwind deploy`、`deployments`、`rollback`、`destroy` は、`cf` または Wrangler のログインが見つかればそれを使い、そのことを表示します。0.7.0 までは停止していました。`upwind deploy --dry-run` もログインを使ってアカウントを読み取りますが、何も変更しません。トークンを設定している場合は、これまでどおりトークンを優先します。[cf または Wrangler のログインを使う](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login)を参照してください。
- **`deploy.bindings` があると、`--target=node` のビルドが失敗します。** これまでは無視され、バインディングを読むコードは実行時に何も見つけられませんでした。[Node.js へのデプロイ](/docs/deploy/node)を参照してください。
- **2 つのパスでインポートした一部のパッケージで、ビルドが失敗するようになりました。** ビルドがサーバーチャンクに含めないパッケージは、`pkg/core` と `pkg/core/deep` の両方ではインポートできません。`workerd` がその結果を配信できないためです。ビルドは該当する 2 つのモジュールを表示します。[トラブルシューティング](/docs/resources/troubleshooting)を参照してください。

### 0.8.0 のその他の変更点

| 分野             | 変更点                                                                                                                                                                                                                                                                                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルド           | `next build` のうち Upwind が行う処理を減らしました。ネイティブファイルを読み込む可能性のあるモジュールだけを解析し、2 種類の結果を `.next/cache/upwind` に保存して次のビルドで再利用します。リリース前に計測した結果は[プルリクエスト](https://github.com/arkorlab/upwind/pull/801)（英語）にあります                |
| デプロイ         | 全デプロイで共有する 5 個の Worker を、名前を残したまま縮小してアップロードします。合計は 2.75 MB から 1.51 MB になりました。`upwind deploy --dry-run` は[独自の Durable Objects](/docs/storage/durable-objects#where-they-run) の案を表示します。実際のデプロイは引き続き拒否されます                                |
| 型               | `@stayingupwind/adapter` のメインエントリーに型宣言が付き、`satisfies UpwindConfig` で `upwind.config.ts` をチェックできます。[TypeScript でファイルをチェックする](/docs/develop/configuration#check-the-file-with-typescript)を参照                                                                                 |
| キャッシュ       | `revalidateTag(tag, 'max')` の後、そのリクエストを処理したエッジは、同じページへの次のリクエストで再生成を始めます。0.7.0 までは、無効化がエッジに伝わるまで 2 秒ほどかかることがありました                                                                                                                           |
| 静的ファイル     | `.csv`、`.md`、`.vtt`、`.zip` など 34 の拡張子を、それぞれの種類で配信します。[Blob](/docs/concepts/build-output#blobs) を参照                                                                                                                                                                                        |
| パッケージ       | `shiki` と `shiki/core` のように、同じパッケージを全体とサブパスの両方でインポートするアプリで、サーバーレンダリングのリクエストが Cloudflare 上ですべて失敗する問題を修正しました。ES モジュールとしてランタイムに委ねるパッケージは `node:process` をインポートできます。[ランタイム](/docs/develop/runtimes)を参照 |
| `upwind migrate` | `pnpm-workspace.yaml` を pnpm と同じように読み取り、読み取れない場合はそのことを示します                                                                                                                                                                                                                              |
| `upwind dev`     | ルートに `package.json` のない pnpm ワークスペースでも、ロックファイルの変更時にローカルの Workflows と Durable Objects を再ビルドします                                                                                                                                                                              |
| `upwind preview` | ビルドの配置が終わる前に届いたリクエストを、404 にせず待たせます                                                                                                                                                                                                                                                      |
| `create-upwind`  | 入力を求められたときに Ctrl-C を押すと、何も書き込まずに取り消します。[create-upwind](/docs/reference/create-upwind) を参照                                                                                                                                                                                           |
| Windows          | 0.7.0 でビルドを止めていた 2 つの不具合を修正しました。[Windows で動きますか？](/docs/resources/common-questions#does-it-work-on-windows)を参照                                                                                                                                                                       |
| ホスト向け       | Function は、リクエストが猶予期間付きで無効化した内容を `x-arkor-windowed-tags` と `x-arkor-windowed-revision` でエッジに伝えます。このヘッダーに対応していないエッジの動作は変わりません。[プロトコル](/docs/reference/protocol)を参照                                                                               |

## 0.6.0 からの変更点

0.7.0 のバンドルバージョンとマニフェストスキーマのバージョンは 0.6.0 と同じです。[バージョン管理](#versioning)に従って Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。すべてのプルリクエストは[リリースノート](https://github.com/arkorlab/upwind/releases/tag/v0.7.0)（英語）にあります。

### 0.7.0 にアップグレードする前にお読みください

- **`upwind` と `create-upwind` が匿名の利用状況データを送るようになりました。既定で有効です。** 送るのは、実行したコマンド、所要時間、成否、マシンとプロジェクトの種類です。コードや、利用者やプロジェクトを特定できる名前は送りません。データを送る最初の実行で、その旨を表示します。無効にするには `upwind telemetry disable` を実行するか、`UPWIND_TELEMETRY_DISABLED=1` または `DO_NOT_TRACK=1` を設定します。[`upwind telemetry`](/docs/reference/cli#upwind-telemetry) を参照してください。
- **`distDir` が `public/` またはその中を指していると、ビルドが失敗します。** `public/` の中身はすべて配信されるため、16.5.2 より前の Next.js では、以前のリリースがビルドのサーバーコードと鍵も公開していました。そのようなビルドをデプロイしたことがある場合は、鍵が公開されたものとして対処してください。`distDir` を `public/` の外に移し、`public/` に残った古いビルドを削除します。古いビルドの `cache` ディレクトリーは引き継がず、`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` を設定している場合は変更します。そのうえで再ビルドし、古いデプロイを削除してください。
- **Next.js が 16.5.2 より古いと、セキュリティーの警告が出るようになりました。** これまでの基準は 16.4.5 だったため、16.4.5 から 16.5.1 のアプリでも警告が出始めます。ビルドはこれまでどおりできます。修正内容は[アドバイザリー](https://nextjs.org/blog/december-2026-security-release)（英語）をご覧ください。
- **`"use cache: remote"` は、`expire` まで古いエントリーを配信するようになりました。** 0.6.0 までは、`revalidate` を過ぎた最初のリクエストが関数の再実行を待っていました。Next.js 16.4 以降では、保存済みの値をすぐに返し、レスポンスの裏で関数を再実行します。[`"use cache"`](/docs/concepts/caching#use-cache) を参照してください。

### 0.7.0 のその他の変更点

| 分野               | 変更点                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| コマンド           | `upwind migrate`（`upwind init` も同じ）は変更内容を先に示してから既存のアプリに Upwind を設定し、`upwind inspect /path` はビルドが 1 つのパスをどう配信するかを示し、`upwind telemetry` は送信設定を表示、変更します。コマンドごとに `--help` があり、`--help-all` で全オプションを表示します。[CLI](/docs/reference/cli) を参照                                                 |
| デプロイ           | トークンがない、アダプターのバージョンが違うなど、ビルドしなくてもわかる問題があれば、ビルドの前に停止します。計画では新しく作るものと残すものを分けて示し、結果は URL から始まります。`--json` は JSON オブジェクトを 1 つ出力します。[デプロイ時の出力](/docs/deploy/cloudflare#what-a-deploy-prints)を参照                                                                     |
| `deploy` の設定    | `deploy.bindings` で、アカウントに既にあるリソース（Hyperdrive、別の Worker、別の Worker が所有する Durable Object の名前空間、Secrets Store のシークレット、Images）をバインドできます。`deploy.checks` の項目には、期待するステータスを指定できます。[設定](/docs/reference/configuration)を参照                                                                                |
| プレビュー         | `upwind preview --check` が進行状況と、判定したもの、判定しなかったものを表示し、`--json` にも対応しました。[プレビュー](/docs/deploy/preview)を参照                                                                                                                                                                                                                              |
| `create-upwind`    | インストールの前に `main` ブランチで Git リポジトリーを作り、インストール後にコミットします。pnpm にビルドスクリプトの可否を伝える `pnpm-workspace.yaml` を書き出し、`--no-telemetry` にも対応しました。`next` は `^16.5.3` を書き出します。[create-upwind](/docs/reference/create-upwind) を参照                                                                                 |
| Next.js と Node.js | Next.js 16.5.3 でビルド、テストしています。ネイティブ Function は Next.js 16.5.2 と 16.5.3、Node.js 26.15.1 に対応しました。Go Proxy は 16.5.2 と 16.5.3 でビルドできます                                                                                                                                                                                                         |
| セキュリティー     | 16.5.2 で修正された次の 3 点を、対応するすべての Next.js でランタイムが補います。ミドルウェアのマッチャーは繰り返されたクエリーキーのすべての値を判定し、Server Action のリダイレクトで発生するリクエストはアプリのオリジンにとどまり、Route Handler が `HEAD` リクエストに対して作った本文はキャンセルされます。Node.js ターゲットの画像最適化にも 16.5.2 と同じ制限がかかります |
| Bun                | 実験的に `bun --bun upwind dev` と `bun --bun upwind build`（`--target=node` も可）に対応しました。[ランタイム](/docs/develop/runtimes)を参照                                                                                                                                                                                                                                     |
| リライト           | `documentRewriteHint` で指定できるプレフィックスの組は 1 つですが、`documentRewriteHints` では最大 16 組を指定できます。[設定](/docs/reference/configuration)を参照                                                                                                                                                                                                               |
| MCP                | Turbopack のビルドで、`@next/mcp` の Route Handler がスキーマを検証するツール呼び出しに Cloudflare 上で 500 を返す問題を修正しました                                                                                                                                                                                                                                              |
| Windows            | ビルドが「noncanonical logical path」で止まる問題を修正しました。ただし、0.7.0 ではその後の段階で失敗します。[Windows で動きますか？](/docs/resources/common-questions#does-it-work-on-windows)を参照                                                                                                                                                                             |

## 0.5.0 からの変更点

0.6.0 は 0.5.0 のバンドルバージョンとマニフェストスキーマを引き継ぐため、0.5.0 の出力を配信できるホストは 0.6.0 の出力も配信できます。ただし、後述の外部リライトの変更には `x-arkor-proxied-answer` を読み取るエッジも必要です。`upwind deploy` と `upwind preview` の 0.6.0 にはそのエッジが含まれ、0.5.0 でビルドしたエッジは 0.5.0 の動作のままです。[バージョン管理](#versioning)に従って Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。

### 0.6.0 にアップグレードする前にお読みください

**外部リライトでアプリとリライト先の両方が同じヘッダーを指定した場合、リライト先のヘッダーを送るようになりました。** `next start` と同じ動作です。`headers()` ルールや `proxy.ts` からのヘッダーは、リライト先が同名のヘッダーを指定しない場合にだけ送られます。0.5.0 までは、アプリのヘッダーがリライト先のヘッダーを上書きしていました。リライト先のページがアプリの `Content-Security-Policy` や `X-Frame-Options` に依存していた場合は、Route Handler でリライト先を取得してそこでヘッダーを設定し、セッションに必要な Cookie を転送してください。方法は[外部リライトのヘッダー](/docs/concepts/requests#headers-on-an-external-rewrite)をご覧ください。

### 0.6.0 のその他の変更点

| 分野                | 変更点                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルド              | 検査が Function をテキストではなくコードとして読むため、`require("vm")` や `runInNewContext` という文字列を含むページもビルドできます。64 MiB を超える場合は、16 KiB 以上のページ本文を大きいものから順に、必要な数だけ除外します。[大きなプリレンダリング済みページ](/docs/develop/large-apps#large-prerendered-pages)を参照 |
| ローカルランタイム  | Miniflare 5.20261208.1（`ws` は 8.23.1）。0.5.0 の Miniflare は、深刻度の高いアドバイザリーがある 8.21.0 に固定しています                                                                                                                                                                                                     |
| エラー              | ブラウザーとサーバーのコードからの `captureException(error, { tags })` と `setErrorFilter`。[ログとエラー](/docs/develop/observability#report-caught-exceptions)を参照                                                                                                                                                        |
| ルーティング        | Proxy の `Link` をページ自身のプリロードより前に配置、ミドルウェアの `Link` をルールの `Link` の代わりに使用、アプリ自身の `x-next-*` リクエストヘッダーを転送、`images.path` 以下の `/_next/image` に対応、`htmlLimitedBots` を大文字と小文字を区別せずに判定し、ルートの条件の上限より長い一覧も拒否しない                  |
| ネイティブ Function | Next.js 16.5.1、Node.js 24.24.0 と 26.15.0                                                                                                                                                                                                                                                                                    |
| ホスト向け          | `classInstrumentationModules`、`unshippedPrerenderBodies.limitBytes`、`UPWIND_FUNCTION_LIMIT_BYTES`、`x-arkor-proxied-answer` ヘッダー。[アダプター](/docs/reference/adapter)と[プロトコル](/docs/reference/protocol)を参照                                                                                                   |

## 0.4.0 からの変更点

以下の表は分野別にまとめています。**0.5.0** は **0.4.0** の次のリリースです。0.5.0 の列の内容は、[0.5.0 からの変更点](#what-changed-from-050)、[0.6.0 からの変更点](#what-changed-from-060)、[0.7.0 からの変更点](#what-changed-from-070)に記載した違いを除き、0.6.0、0.7.0、0.8.0 にも当てはまります。`create-upwind` が書き出す Upwind パッケージのバージョンは、それぞれのリリース自身のものです。0.4.0 からプロジェクトを更新する前に、後述の [0.4.0 からのアップグレード](#upgrading-from-040)と合わせてお読みください。

### コマンド

| コマンド             | 0.4.0                           | 0.5.0                                                                                                    |
| -------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `upwind dev`         | 対応                            | 対応                                                                                                     |
| `upwind build`       | 対応（Cloudflare Workers 向け） | ネイティブの Node.js 成果物を作る `--target=node` にも対応                                               |
| `upwind preview`     | 非対応                          | デプロイ先と同じ構成でビルドを手元で配信。[プレビュー](/docs/deploy/preview)を参照                       |
| `upwind deploy`      | 非対応                          | 自分の Cloudflare アカウントにビルドをデプロイ。[Cloudflare へのデプロイ](/docs/deploy/cloudflare)を参照 |
| `upwind deployments` | 非対応                          | `upwind deploy` で作成したデプロイを一覧表示。[デプロイの管理](/docs/deploy/deployments)を参照           |
| `upwind rollback`    | 非対応                          | 以前のデプロイに切り戻す                                                                                 |
| `upwind destroy`     | 非対応                          | デプロイで作成したものをすべて削除。`--include-storage` を付けるとストレージも削除                       |
| `upwind start`       | 非対応                          | `--target=node` の成果物を Node.js で配信。[Node.js](/docs/deploy/node) を参照                           |

0.4.0 で対応する 2 つ以外のコマンドを実行すると、次のように失敗します。

```text nocopy
upwind: unknown command `preview`; the commands are `dev` and `build`
```

### フラグとデフォルト値

| フラグまたはデフォルト値                                                                         | 0.4.0                                         | 0.5.0                                                                                                                  |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `-p`, `--port` (`dev`)                                                                           | 対応。デフォルトは `$PORT`、未設定なら `3000` | 同じ。`preview` と `start` にも対応                                                                                    |
| `-H`, `--hostname` (`dev`)                                                                       | 対応。**デフォルトは全インターフェース**      | 対応。**デフォルトは `127.0.0.1`**。`start` でも利用可能（デフォルトは `$UPWIND_NODE_HOSTNAME`、未設定なら `0.0.0.0`） |
| `--remote-ai` (`dev`)                                                                            | 対応                                          | 対応                                                                                                                   |
| `-v`, `--version`, `-h`, `--help`, `--`                                                          | 対応                                          | 対応                                                                                                                   |
| `--target` (`build`)                                                                             | 非対応                                        | `cloudflare`（デフォルト）または `node`                                                                                |
| `--check`, `--crons` (`preview`)                                                                 | 非対応                                        | 対応                                                                                                                   |
| `--env-file`                                                                                     | 非対応                                        | `deploy`、`preview`、`start`、`rollback` で利用可能。複数回指定可                                                      |
| `--origin`, `--cache-dir`, `--keepAliveTimeout` (`start`)                                        | 非対応                                        | 対応                                                                                                                   |
| `--dry-run`, `--build-only`, `--prebuilt`, `--keep`, `--message`, `--reset-cache-key` (`deploy`) | 非対応                                        | 対応。`--keep` のデフォルトは `5`                                                                                      |
| `--to` (`rollback`)                                                                              | 非対応                                        | 対応。デフォルトは現在公開中の 1 つ前のデプロイ                                                                        |
| `--yes`, `--include-storage` (`destroy`)                                                         | 非対応                                        | 対応                                                                                                                   |

特に注意したいのは `upwind dev` のデフォルトアドレスの変更です。0.4.0 の `upwind dev` はすべてのインターフェースで待ち受けるため、ネットワーク上のほかのマシンからも開発サーバーに接続できます。自分のマシンに限定するには `-H 127.0.0.1` を指定してください。0.5.0 では `--hostname` を指定しない限りループバックで待ち受けます。[開発サーバー](/docs/develop/dev-server)をご覧ください。

### `create-upwind`

| 生成内容                           | 0.4.0                                                                                            | 0.5.0                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| スクリプト                         | `dev`（`upwind dev`）と `build`（`upwind build`）                                                | `preview`（`upwind preview`）も追加                                                             |
| `next`                             | `^16.4.2`。現在、新規インストールすると 0.4.0 のアダプターではビルドできない 16.5 に解決されます | `^16.5.1`                                                                                       |
| `typescript`                       | `^5.9.3`                                                                                         | `^6.0.3`                                                                                        |
| `@types/node`                      | `^24.13.4`                                                                                       | `^24.19.2`                                                                                      |
| `upwind`, `@stayingupwind/adapter` | 自身のバージョンに合わせて `^0.4.0`                                                              | 自身のバージョンに合わせて `^0.5.0`                                                             |
| `AGENTS.md`                        | Next.js のエージェント向けルールのブロック                                                       | インストール済みの Next.js が書き出す場合は 16.5 のアップグレード用ブロックも追加               |
| Windows での次の手順               | `cd` でディレクトリーへ移動                                                                      | 特殊文字を含むディレクトリー名にも対応するため PowerShell の `Set-Location -LiteralPath` を使用 |

オプションは両バージョンで共通です。`--skip-install`、`--no-git`、`--no-agents-md`、`--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun`、`-v`、`-h`、`--` が使えます。[create-upwind](/docs/reference/create-upwind) をご覧ください。

### ビルドと配信

| 機能                                                             | 0.4.0                                        | 0.5.0                                                                                                                     |
| ---------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| App Router, Pages Router, Partial Prerendering, Cache Components | 対応                                         | 対応                                                                                                                      |
| `proxy.ts` と `middleware.ts`                                    | 対応                                         | 対応                                                                                                                      |
| `runtime = 'edge'` のルート                                      | 対応                                         | 対応                                                                                                                      |
| WebAssembly, `next/og`                                           | 対応                                         | 対応                                                                                                                      |
| 静的エクスポート（`output: 'export'`）                           | 対応                                         | 対応                                                                                                                      |
| 独自の `cacheHandler` / `cacheHandlers`                          | Function にバンドル                          | 同じ                                                                                                                      |
| `instrumentation.ts`                                             | 対応                                         | 対応                                                                                                                      |
| アプリを複数の Function に分割（`functions.split`）              | 対応                                         | 対応                                                                                                                      |
| `upwind build` が指定するランタイムキャッシュ                    | 非対応。バンドルにキャッシュホストの指定なし | `upwind build` がアダプターに Upwind のランタイムキャッシュを指定し、バインディングがある環境でバンドルがキャッシュを保持 |
| サーバーレンダリングするルートを含む webpack ビルド              | 拒否。Turbopack ビルドのみ                   | Workers 上で Node.js ランタイムを使うルートに実験的に対応                                                                 |
| Rust Route Handler（`app/**/route.rs`）                          | 非対応                                       | 対応。[Rust Route Handler](/docs/develop/rust) を参照                                                                     |
| Go Route Handler（`app/**/route.go`）                            | 非対応                                       | 実験的に対応。[Go Route Handler](/docs/develop/go) を参照                                                                 |
| Go Proxy (`proxy.go`)                                            | 非対応                                       | 実験的に対応。[Go Proxy](/docs/develop/go-proxy) を参照                                                                   |
| WebSocket Route Handler                                          | 非対応                                       | 対応。[WebSocket](/docs/develop/websockets) を参照                                                                        |
| ルートゲート                                                     | 非対応                                       | 対応。[ルートゲート](/docs/develop/route-gates)を参照                                                                     |
| Node.js ネイティブアドオンを読み込む Function                    | 非対応                                       | バンドルバージョン 11、12 対応ホストの Node.js コンテナーで実行                                                           |
| Node.js ネイティブの成果物（`--target=node`）                    | 非対応                                       | 対応。[Node.js](/docs/deploy/node) を参照                                                                                 |

### ストレージと SDK

| 機能                                                            | 0.4.0                                               | 0.5.0                                                                                            |
| --------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@stayingupwind/sdk` 経由の D1、KV、R2（`/db`、`/kv`、`/blob`） | 対応。`upwind dev` と `upwind build` でローカル実行 | 対応                                                                                             |
| Workers AI (`@stayingupwind/sdk/ai`, `--remote-ai`)             | 対応                                                | 対応                                                                                             |
| Durable Objects (`@stayingupwind/sdk/durable-object`)           | ローカルで対応                                      | コンテナーで動く Durable Objects にも対応                                                        |
| コンテナー                                                      | 非対応                                              | 対応。Docker でローカル実行。[コンテナー](/docs/storage/containers)を参照                        |
| Workflow SDK（`"use workflow"`）                                | ホストが指定する World で対応                       | 対応                                                                                             |
| Cloudflare Workflows (`@stayingupwind/sdk/workflow`)            | 非対応                                              | ローカルでも対応。[ワークフロー](/docs/storage/workflows)を参照                                  |
| サービスバインディング（`@stayingupwind/sdk/service`）          | 非対応                                              | 対応。[サービス](/docs/storage/services)を参照                                                   |
| `@stayingupwind/sdk/logs`, `@stayingupwind/sdk/errors`          | 非対応                                              | `setLogContext` と `captureException`。[オブザーバビリティー](/docs/develop/observability)を参照 |
| `@stayingupwind/sdk/websocket`                                  | 非対応                                              | `handleNodeWebSocket` に対応。`ws` は任意のピア依存関係（`>=8.22.0 <9`）                         |
| `next.config` の隣で宣言する cron ジョブ                        | 対応。検証してバンドルに記録                        | `upwind preview --crons` と `upwind deploy` のデプロイによる実行にも対応                         |
| `@stayingupwind/auth`                                           | 対応                                                | 対応                                                                                             |

0.4.0 の SDK のエントリーポイントは `@stayingupwind/sdk`、`/db`、`/kv`、`/blob`、`/ai`、`/durable-object` です。それ以外のパスをインポートすると 0.4.0 では解決に失敗します。

:::caution[`@stayingupwind/auth` 0.4.0 での開発用ログイン]
OAuth 認証情報を設定していない場合、`@stayingupwind/auth` はアプリ自身が提供する代替プロバイダーでログイン処理を行います。0.4.0 では `NODE_ENV` が `production` 以外なら常に有効です。さらに `upwind dev` 0.4.0 は全インターフェースで待ち受けるため、手元のマシンに接続できる人なら誰でも任意のユーザーとして開発サーバーにログインできます。0.4.0 で認証を使う間は `upwind dev -H 127.0.0.1` を実行するか、アップグレードしてください。0.5.0 の代替プロバイダーは、`NODE_ENV` が `development` でループバックアドレス上の `upwind dev` を使う場合だけ応答します。[認証](/docs/storage/auth)をご覧ください。
:::

### 設定ファイル

| 機能                                                                        | 0.4.0  | 0.5.0                                                                                                                     |
| --------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` の `crons` | 対応   | 対応                                                                                                                      |
| `crons` と `functions.split`                                                | 対応   | 対応                                                                                                                      |
| `deploy` セクション（`upwind deploy` の設定）                               | 非対応 | 対応。[設定](/docs/reference/configuration)を参照                                                                         |
| `rootRewriteHint` と `documentRewriteHint`                                  | 非対応 | 対応。[設定](/docs/reference/configuration#rootrewritehint)を参照                                                         |
| `@stayingupwind/adapter/project-config`（これらのファイルを読み取る機能）   | 非対応 | 型宣言付きの `findProjectConfigFile` と `readProjectConfigFile`。どちらのリリースにも `UpwindConfig` 型の宣言はありません |

### コーディングエージェント

| 動作                                                  | 0.4.0                                                          | 0.5.0                                                                                            |
| ----------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `upwind dev` が `AGENTS.md` 内の Next.js ルールを維持 | コーディングエージェントが実行し、該当ブロックがないか古い場合 | インストール済みの Next.js の `next dev` と同じ。16.5 では毎回実行し、`agentRules: false` で削除 |
| Next.js 16.5 のアップグレード用ブロック               | `upwind dev` は書き出さない                                    | 書き出します。`experimental.agentUpgrade: false` なら削除                                        |

Next.js の各バージョンでの動作は[コーディングエージェント](/docs/get-started/agents#agentsmd-in-your-project)をご覧ください。

### 要件と制限

| 要件                                                  | 0.4.0                                                                                                                                                                                                             | 0.5.0                                                                      |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Next.js（ピア依存関係の範囲）                         | `>=16.2.0 <17`                                                                                                                                                                                                    | `>=16.2.0 <17`                                                             |
| ビルドできる Next.js                                  | **16.2～16.4**。16.5 ではパッチエラーで失敗                                                                                                                                                                       | 16.2～16.5。リポジトリーでは 16.5.1 でビルド                               |
| Node.js (`engines`)                                   | 宣言のあるパッケージはすべて `>=24`（`@stayingupwind/sdk` と `@stayingupwind/core` は宣言なし）。0.8.0 までの `upwind` は確認せず、次のリリースからは古いバージョンを拒否します :badge[次のリリース]{tone="next"} | `upwind` は `>=24.10`。ほかの宣言があるパッケージは `>=24`                 |
| 既知のセキュリティー問題がない最も古い Next.js        | `16.4.1`（[勧告](https://nextjs.org/blog/nextjs-security-update-october-14-2026)）                                                                                                                                | `16.4.5`（[勧告](https://nextjs.org/blog/november-2026-security-release)） |
| `better-auth`（`@stayingupwind/auth` のピア依存関係） | `>=1.7.0 <2`                                                                                                                                                                                                      | `>=1.7.0 <2`                                                               |

セキュリティー上の下限は必須要件ではありません。古い Next.js でもビルドや開発はできますが、修正済みリリースと勧告を示す警告が出ます。0.5.0 では下限が上がったため、16.4.1～16.4.4 のアプリは Upwind を更新すると警告が出始めます。

### 0.4.0 からのアップグレード

0.4.0 の問題のうち 2 件が 0.5.0 で修正されました。0.4.0 が現行版だった時期に作成したプロジェクトには回避策が残っている可能性があるため、アップグレード時に両方を取り除いてください。

- **Next.js 16.5。** 0.4.0 のアダプターでは Next.js 16.5 のビルドが `PatchError: @stayingupwind/adapter: load-manifest could not patch …` で停止します。このため `next` が `"next": "16.4.5"` などの 16.4 系に固定されていることがあります。0.5.0 は 16.2～16.5 をビルドできるので、`next` を範囲指定に戻します。たとえば `create-upwind` 0.5.0 が書き出す `^16.5.1` です。
- **`upwind dev` が起動直後に停止する問題。** `upwind dev` 0.4.0 はバナー表示直後に `failed to bridge Next cache module …` で停止します。そのため `dev` スクリプトが `node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev` に設定されていたり、ビルド環境に `NODE_OPTIONS="--import @stayingupwind/adapter"` が設定されていたりすることがあります。0.5.0 では修正済みなので、スクリプトを `upwind dev` に戻し、この `NODE_OPTIONS` を削除してください。

続いて後述の[バージョン管理](#versioning)に従い Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。0.5.0 が書き出すバンドルは、仕様上、0.4.0 向けの読み取り側では扱えないバンドルバージョン（7～14）やマニフェストスキーマ（7～10）を含むことがあります。

:::note[`next dev` を直接実行してはいけないのですか？]
`next dev` は起動し、アプリもレンダリングされます。ただしプロジェクトのローカルストレージが提供されないため、`@stayingupwind/sdk` のインポートはすべて `` `db` found no storage published in this run `` という例外を投げ、`/__upwind` もありません。ストレージを読まないアプリに限って使ってください。
:::

### ホスト向けの変更点

独自のアダプターでバンドルをビルドするホストや、バンドルを配信するホストには、次の違いもあります。

| 機能                                                | 0.4.0                                                                                                                                                                                       | 0.5.0                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| バンドルバージョン                                  | `1`～`6`                                                                                                                                                                                    | `7`/`8`（コンテナー）、`9`/`10`（Cloudflare Workflows）、`11`/`12`（ネイティブ Function）、`13`/`14`（Go Proxy）も追加                                                                                                                                                                                                                                                                                  |
| `createAdapter` のオプション                        | `durableObjects`, `cacheHostModule`, `unshippedOutputs`, `hostConfigFiles`, `instrumentationModules`, `clientInstrumentationSource`, `workflowWorldModule`, `sourceMaps`, `functions.split` | `target`、`cloudflareWorkflows`、`edgeInstrumentationModules`、`unshippedPrerenderBodies`、`functions.splitRouting` も追加                                                                                                                                                                                                                                                                              |
| `@stayingupwind/runtime` のエントリーポイント       | `./bundle-blobs`, `./cache-host`, `./function`                                                                                                                                              | `./native`、`./node-bindings`、`./node-container`、`./node-environment`、`./node-rewrite-fetch`、`./node-http-bridge`、`./node-resources` も追加                                                                                                                                                                                                                                                        |
| Next.js 16.5 でのプリレンダリング結果の `bypassFor` | 0.4.0 は 16.5 のビルドに非対応                                                                                                                                                              | アダプターは `supportsPrerenderMethodBypass` を宣言します。Cache Components では、アプリの `htmlLimitedBots` を自身で判定できる場合に `supportsHtmlLimitedBotPrerenders` も宣言します。これにより Next.js が App Router ページのプリレンダリング結果に `next-action` ヘッダーとマルチパートの条件の代わりに書き込む `POST` 条件を、アダプターが取り除きます。新しい条件型がホストに渡ることはありません |

ホストはバンドル自体のバージョンを読んで配信対象の形式を判断します。[ビルド出力](/docs/concepts/build-output)と[プロトコル](/docs/reference/protocol)をご覧ください。

## バージョン管理

**全パッケージが同じバージョンを持ちます。** 公開パッケージは 1 つのプルリクエストですべて同時に更新し、1 つのタグからリリースします。`@stayingupwind/sdk` 0.5 と `upwind` 0.4 を組み合わせたリリースはありません。Upwind の各リリースに対応する版がパッケージごとにあります。

**同じリリースからインストールしてください。** パッケージ間でやり取りするデプロイ用バンドル、`upwind dev` が SDK に提供するストレージ、ランタイムキャッシュの仕様などはリリースごとに変わります。不一致をビルド時に必ず検出できるとは限りません。検出した場合はメッセージが出ます。

- SDK は異なるリリースが提供したストレージを拒否します。

  ```text nocopy
  @stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
  ```

  これまでの全リリースはバージョン `1` を書き出し、読み取ります。現時点では、ほかのものがストレージを書き出した場合にのみ表示されます。

- `upwind build` が指定するランタイムキャッシュは自身のバージョン向けに作られているため、アダプターとバージョンが異なる場合に警告します。

  ```text nocopy
  upwind: @stayingupwind/adapter 0.4.0 is installed, and this is upwind 0.5.0, so the Functions are built without the runtime cache's host — install the same version of both
  ```

  ここでのバージョン番号は一例です。

`create-upwind` は `upwind` と `@stayingupwind/adapter` に自身のバージョンを基準としたキャレット範囲 `^0.8.0` を書き出します。1.0 より前の `^0.8.0` は npm では `>=0.8.0 <0.9.0` と解釈されるため、通常のインストールで次のマイナーバージョンに上がることはありません。アップグレードするときは、プロジェクト内の `upwind` と全 `@stayingupwind/*` パッケージをまとめて更新します。

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

`@stayingupwind/sdk@latest` と `@stayingupwind/auth@latest` を使うプロジェクトなら、同じコマンドに加えてください。

### 1.0 までの方針

Upwind は 1.0 リリース前で、次の方針を明示しています。

- **どのリリースでも破壊的変更があり得ます。** デプロイ用バンドルも対象です。バンドルには独自のバージョンがあり、形式が安定するまでは変更される見込みです。
- **どのリリースにも直前のマイナーバージョンとの互換性を維持する仕組みはありません。** あるリリースが書き出したバンドル、設定ファイル、提供したストレージを、次のリリースで読める保証はありません。
- **アップグレード前にリリースノートを確認し**、Upwind の全パッケージをまとめて更新したら再ビルドしてください。

安定したバンドル形式や廃止までの猶予期間など、1.0 での保証が必要な場合、Upwind はまだその段階に達していません。現時点でどんな人に向いているかは [Upwind とは](/docs/get-started/what-is-upwind)で説明しています。

## リリースの手順

リリースはメンテナーが行い、全手順がリポジトリーにあります。[`CONTRIBUTING.md`](https://github.com/arkorlab/upwind/blob/main/CONTRIBUTING.md) に説明があり、[`.github/workflows/publish.yaml`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/publish.yaml) が実行します。

:::steps
1. **プルリクエストでバージョンを上げます。** 全パッケージを同時に新しいバージョンに更新し、通常の変更と同じようにレビューを経て `main` にマージします。タグで変更を加えることはありません。

2. **メンテナーが署名付きタグをプッシュします。** `main` から `v` とバージョン番号を組み合わせたタグを作成します。

   ```sh
   git -c gpg.format=openpgp tag -s v0.8.0 -m v0.8.0
   git push origin v0.8.0
   ```

3. **ワークフローがタグを検証します。** `main` で承認された [OpenPGP 鍵](https://github.com/arkorlab/upwind/blob/main/.github/release-signers.asc)でタグの署名を検証します。タグは `main` 上のコミットを指し、すべてのパッケージと同じバージョンを示す必要があります。npm に未登録のパッケージ名を含む場合も拒否します。新しい名前の公開には `CONTRIBUTING.md` に記載した初回限りの手順が必要なためです。GitHub Release が公開済みまたは下書きとして存在するタグも拒否します。

4. **プルリクエストに必要なすべてのチェックを、タグの付いたコミットで実行します。** 同じワークフロー [`.github/workflows/ci.yaml`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/ci.yaml) を使います。`pnpm audit` だけは基準が緩く、リリースを止めるのは深刻度が高以上のアドバイザリーです。

5. **npm の trusted publishing で公開します。** 長期有効な npm トークンは使いません。公開ジョブはメンテナーが承認する `release` 環境で動きます。各パッケージには `--provenance` を付け、ソースのコミットとビルドに使ったワークフローを示す署名付きの証明を npm に記録します。ハイフンを含むバージョン（プレリリース）は `next` の dist-tag に公開し、通常の `npm install` では選ばれないようにします。それ以外は `latest` に公開します。

6. **来歴証明を読み戻します。** 公開後に各バージョンの来歴証明をレジストリーに問い合わせ、1 つでも欠けていればワークフローは失敗します。

7. **GitHub Release の下書きを作ります。** リリースノート、npm 配信中の tarball（それぞれ npm 公開のダイジェストと照合済み）、`pnpm sbom --prod` で生成した CycloneDX 1.7 と SPDX 2.3 形式のソフトウェア部品表（SBOM）を含めます。メンテナーが下書きを公開します。
:::

ワークフロー全体のドライランを手動で開始できるため、メンテナーは何も公開せずにリリース手順を予行演習できます。

## インストールしたものを検証する

すべてのバージョンに来歴証明が付くので、インストールしたものがこのリポジトリーからリリース用ワークフローでビルドされたことを確認できます。

- **npm のサイトで確認する。** npmjs.com の各パッケージのページには来歴証明のセクションがあり、ソースのコミットとワークフローの実行記録へのリンクがあります。例として [`upwind`](https://www.npmjs.com/package/upwind) をご覧ください。
- **npm コマンドで確認する。** npm でインストールしたプロジェクトでは `npm audit signatures` でインストール済みパッケージのレジストリー署名と来歴証明を検証できます。

  ```sh
  npm audit signatures
  ```

- **GitHub Release と照合する。** タグごとのリリースには同じ tarball と両形式の SBOM が添付されているので、何もインストールせずに tarball のダイジェストを比較したり、間接依存を含む依存関係全体を監査したりできます。ただし 0.7.0 のリリースだけは、これらを添付せずに公開されました。公開後のリリースは変更できないため、後から追加することもできません。

## リリース前に `main` を試す

未リリースの機能はリポジトリーをチェックアウトして自分のアプリで試せます。インストールできるパッケージはありません。リリース後に `main` に入った変更が npm に届くのは次のリリース時です。現在 npm の `upwind` の dist-tag は `latest` だけで、プレリリースは公開されていません。以下はリポジトリーのツールがチェックアウトしたコードをアプリに対して実行する方法です。

:::caution
未リリースのコードを実行します。デプロイするものには使わず、アプリのコピーか別ブランチで試してください。生成したバンドルのバージョンが、どのホストでもまだ配信できないものになる可能性があります。
:::

:::steps
1. **リポジトリーをセットアップします。** [コントリビューション](/docs/resources/contributing)に従い、Node.js 26（リポジトリーの指定は `26.15.1`）と Corepack 経由の pnpm を用意してください。

   ```sh
   npm install -g corepack@latest
   corepack enable
   git clone https://github.com/arkorlab/upwind.git
   cd upwind
   pnpm install
   ```

2. **全パッケージをビルドします。** 各パッケージの `dist` が書き出され、CLI は `packages/upwind/dist/cli.js`、アダプターは `packages/adapter/dist/index.js` に生成されます。

   ```sh
   pnpm build
   ```

3. **環境変数でアダプターを指定できるようにします。** `upwind` は `NEXT_ADAPTER_PATH` 経由でアダプターを指定しますが、`next.config` の `adapterPath` が優先されます。`next.config` がインストール済みの `@stayingupwind/adapter` を指定している場合、`main` を試す間は環境変数を優先します。

   ```ts title="next.config.ts"
   import { createRequire } from 'node:module';

   import type { NextConfig } from 'next';

   const config: NextConfig = {
     adapterPath:
       process.env.NEXT_ADAPTER_PATH ||
       createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```

   リポジトリーの [Rust サンプル](/docs/resources/examples#next-rust)も同じ方法で任意のアダプターを使ってビルドできるようにしています。

4. **アプリのディレクトリーで、チェックアウトした CLI を実行します。** アダプターもチェックアウトしたものを指定します。

   ```sh
   cd ~/my-app
   NEXT_ADAPTER_PATH=~/upwind/packages/adapter/dist/index.js node ~/upwind/packages/upwind/dist/cli.js dev
   ```

   `build`、`preview` など、ほかのコマンドでも同じように実行できます。
:::

ただし、アプリがインポートする SDK と認証パッケージは引き続きアプリの `node_modules` にあるものなので、`@stayingupwind/sdk/workflow` のような新しい SDK エントリーポイントは解決できません。SDK が読むストレージ形式はこれまでの全リリースでバージョン `1` のため、`db`、`kv()`、`blob()` は引き続き使えます。

:::prompt{title="Upwind の main ブランチでこのアプリを実行する" description="エージェントが Upwind をチェックアウトしてビルドし、アプリの依存関係を変更せずに開発サーバーの起動とビルドを行います。"}
この Next.js アプリの依存関係を変更せずに、Upwind（ https://github.com/arkorlab/upwind ）の未リリースの `main` ブランチで動作を試してください。

1. https://github.com/arkorlab/upwind.git をこのプロジェクトの外にクローンしてください。Node.js 26（リポジトリーの指定は 26.15.1）と Corepack 経由の pnpm が必要です。`pnpm` がなければ `npm install -g corepack@latest` と `corepack enable` を実行し、チェックアウト先で `pnpm install` と `pnpm build` を実行してください。マシンの Node.js が 24.10 より古い場合は作業を止めて知らせてください。
2. このプロジェクトの next.config で `adapterPath` が `@stayingupwind/adapter` を直接指定している場合は、`process.env.NEXT_ADAPTER_PATH || <what it was>` に変更して環境変数で別のアダプターを指定できるようにしてください。プロジェクトのほかの箇所は変更しないでください。
3. プロジェクトのディレクトリーから `NEXT_ADAPTER_PATH=<checkout>/packages/adapter/dist/index.js node <checkout>/packages/upwind/dist/cli.js dev` を実行してください。`http://localhost:3000/__upwind/health`（または出力に示されたポート）が 200 を返すまで待ち、`/__upwind` を取得してトップページをリクエストしてください。その後サーバーを停止してください。
4. 同じ方法で `dev` を `build` に変えてビルドし、`.arkor/bundle.json` が書き出されたことを確認してください。

このプロジェクトのパッケージのインストール、アップグレード、削除、コミットは行わないでください。`/__upwind` に表示されたバージョン、`upwind:` か `@stayingupwind/adapter:` で始まる出力の全行、各ステップの成否、next.config に加えた 1 か所の変更を報告してください。
:::

## リリースの問題を報告する

リリースに動かない部分がある、またはドキュメントの記述と実際の動作が違う場合は、[Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。インストールしたバージョン、Next.js のバージョン、アプリの動作を記載してください。プロジェクトがまだ扱ったことのないビルドの報告は特に役立ちます。セキュリティー上の問題は Issue に書かず、[`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md)（英語）の手順に従って報告してください。

## 関連ページ

::::cards
:::card{title="パッケージ" href="/docs/reference/packages"}
全パッケージの用途と公開状況を紹介します。
:::

:::card{title="CLI リファレンス" href="/docs/reference/cli"}
全コマンドとフラグを解説します。
:::

:::card{title="コントリビューション" href="/docs/resources/contributing"}
リポジトリーをセットアップし、チェックを実行して変更を送ります。
:::

:::card{title="トラブルシューティング" href="/docs/resources/troubleshooting"}
メッセージの意味と対処法を説明します。
:::
::::
