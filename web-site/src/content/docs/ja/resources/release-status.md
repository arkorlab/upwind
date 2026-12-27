---
title: リリース状況
description: npm で公開中の Upwind 0.9.0 の内容、0.8.0 からの変更点、以前のリリースからアップグレードするときに確認すること、バージョン管理、リリースと検証の手順、次のリリース前に `main` を試す方法を説明します。
---

Upwind の開発は公開の `main` ブランチで進み、そこから npm にリリースされます。このページでは、現在 `npm install` で手に入るもの、前回のリリースからの変更点、プロジェクトで使用中のバージョンの確認方法を説明します。ドキュメントや README の記述、エージェントの提案が自分のプロジェクトに当てはまるかを判断するのに役立ちます。

このドキュメントでは、`main` にあって npm 公開版にはまだない機能を :badge[次のリリース]{tone="next"} で示しています。ページ全体ならヘッダーとサイドバー、セクションなら見出しの末尾、個別のフラグやオプションなら説明文の中に表示します。0.9.0 の後に `main` に入った変更には、それを含むリリースが出るまでこの印があり、それ以外はすべて 0.9.0 に含まれます。

## 現在のリリース

| パッケージ               | npm バージョン | 公開日     |
| ------------------------ | -------------- | ---------- |
| `upwind`                 | `0.9.0`        | 2026-12-25 |
| `create-upwind`          | `0.9.0`        | 2026-12-25 |
| `@stayingupwind/adapter` | `0.9.0`        | 2026-12-25 |
| `@stayingupwind/runtime` | `0.9.0`        | 2026-12-25 |
| `@stayingupwind/core`    | `0.9.0`        | 2026-12-25 |
| `@stayingupwind/sdk`     | `0.9.0`        | 2026-12-25 |
| `@stayingupwind/auth`    | `0.9.0`        | 2026-12-25 |

このほか、リポジトリーには**未公開**のパッケージが 6 つあります。`@stayingupwind/cache`、`@stayingupwind/deploy`、`@stayingupwind/edge`、`@stayingupwind/host`、`@stayingupwind/local`、`@stayingupwind/telemetry` です。マニフェストに `private` とあり、初回公開の準備が整うまでリリースから除外されます。`upwind` CLI は必要な部分をバンドルするので、`upwind preview` や `upwind deploy` でこれらのインストールを求められることはありません。各パッケージの役割は[パッケージ](/docs/reference/packages)をご覧ください。

リポジトリーの各 `package.json` に書かれたバージョンは `0.9.0` です。バージョンはリリース時に更新し、機能の追加時には更新しません。そのため、`main` でこの値を見ても `main` が npm より先に進んでいるかはわかりません。

## 使用中のバージョンを確認する

CLI で確認できます。

::pm{type="exec" cmd="upwind --version"}

バージョン番号 `0.9.0` だけが表示されます。開発サーバーを起動中なら、`/__upwind` の `upwind` フィールドにも Next.js のバージョンと並んで同じ値が表示されます。

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.9.0",
  "next": "16.5.3",
  ...
}
```

`upwind --help` は、使用中のバージョンで使えるコマンドを一覧表示します。

:::prompt{title="このプロジェクトと Upwind のリリース状況を照合する" description="エージェントがインストール済みのバージョンを読み取り、プロジェクトや計画のうち、より新しい Upwind が必要な部分を報告します。"}
この Next.js プロジェクトでは Upwind を使っています。インストール済みのバージョンでどの機能を使えるか調べてください。

1. `upwind`、`@stayingupwind/adapter`、あれば `@stayingupwind/sdk` と `@stayingupwind/auth` について、`node_modules` 以下の各 `package.json` から実際にインストールされたバージョンを読み取ってください。プロジェクトの package.json にあるバージョン範囲は使わないでください。プロジェクトのパッケージマネージャーで `upwind --version`（例は `pnpm exec upwind --version` や `npx upwind --version`）も実行してください。
2. すべて同じバージョンかどうかを報告し、異なる場合はどれが違うのかを示してください。
3. インストール済みのバージョンを `npm view upwind version` の結果と比べてください。古い場合は、https://upwind.surf/docs/resources/release-status.ja.md の「0.8.0 からの変更点」と「以前のリリースからアップグレードする」のうち、インストール済みのものより後のリリースの項目をすべて読んでください。
4. それらのリリースで追加または変更されたものを、プロジェクト内で検索してください。対象は、`upwind` を実行する `package.json` のスクリプトと CI のステップ、プロジェクトが指定する Node.js のバージョン、`@stayingupwind/*` からのインポート、`next.config`、`upwind.config.ts`、`upwind.jsonc`、`upwind.json` です。
5. 見つかった項目ごとに、内容、場所、必要な Upwind のバージョン、または変更が必要になるバージョンを報告してください。

インストール、アップグレード、削除、ファイル変更は一切行わないでください。バージョンと見つかった項目の一覧を報告してください。
:::

## 0.9.0 より後の変更点 :badge[次のリリース]{tone="next"}

`main` にあり、0.9.0 の次のリリースに含まれる変更です。バンドルとマニフェストにはフィールドが増え、`i18n` を使うアプリのマニフェストはスキーマのバージョンが上がります。以前のリリースで作ったデプロイは引き続き配信でき、`upwind rollback` と `upwind destroy` でも扱えます。

### 0.9.0 より後へアップグレードする前に

- **`@stayingupwind/auth` には独自の署名鍵が必要です。** 開発時以外は、`AUTH_SECRET` がない、空である、または Better Auth の公開済みの既定値である場合、サインインとセッションの読み取りがエラーになり、設定すべき項目を示します。デプロイする前に設定してください。ビルドには不要です。[認証](/docs/storage/auth)をご覧ください。
- **デプロイにサインイン済みの人は、もう一度サインインが必要です。** デプロイのセッション Cookie が `Secure` になり、名前が `__Secure-…` に変わるためです。
- **`@stayingupwind/auth` には `better-auth` 1.7.16 以降が必要です。** 2026 年 11 月 3 日の修正を含む最初のリリースです。`@stayingupwind/sdk` の WebSocket 用エントリーには `ws` 8.23.4 以降が必要です。
- **パスは書かれたとおりに照合します。** ページが応答するのは自身のパスだけで、動的ルートとミドルウェアの matcher は大文字と小文字を区別します。大文字と小文字が違うリンクや、不要なエスケープを含むリンクは、`next start` で `404` になるものがここでも `404` になります。
- **`has` と `missing` の値は全体を照合します。** Next.js と同じ動作で、`value: 'beta'` は `beta-2` に一致しません。先頭だけを一致させる場合は `beta.*` と書いてください。
- **`public/` にある、名前がドットで始まるファイルは配信しません。** `public/.env` などが該当し、`next start` と同じ動作です。見つかったファイルはビルド時に表示します。[静的ファイル](/docs/concepts/build-output#staticfiles)をご覧ください。
- **プロジェクトは、最後にデプロイしたパッケージのものとして扱います。** `@acme/web` と `@other/web` のように、2 つのパッケージが同じプロジェクト名になることがあります。その場合、設定に `deploy.name` がなければ、`upwind deploy`、`rollback`、`destroy` は何も変更せずに停止します。[Cloudflare にデプロイする](/docs/deploy/cloudflare)をご覧ください。
- **Node.js で AVIF の画像を最適化するには `sharp` 0.35.4 以降が必要です。** それより古い場合は元の画像をそのまま返し、インストールすべきバージョンをビルド時に示します。[Node.js にデプロイする](/docs/deploy/node)をご覧ください。
- **`--target=node` のビルドはクラスを拒否します。** `UPWIND_DURABLE_OBJECTS` と `UPWIND_CLOUDFLARE_WORKFLOWS` で登録したクラスは、このサーバーでは実行できないためです。
- **ホストはアプリより先に更新してください。** すべての Function に互換性フラグ `fetch_redirect_error` と `enable_request_signal` が付きます。`@stayingupwind/core` が古いホストはこのバンドルを拒否します。古いエッジは `i18n` を使うアプリのマニフェストを読み取れず、`/_next/static/` 以下のファイルを配信できません。自分で `workerd` を動かすホストには 1.20261201.1 以降が必要です。[その他のホスト](/docs/deploy/other-hosts)をご覧ください。

### 0.9.0 より後のその他の変更点

| 分野                       | 変更点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ルーティング               | `next.config` のリダイレクトには、クライアントが要求したパスだけを対象に、ミドルウェアの実行前に応答します。リライト先のページやファイルは、末尾のスラッシュの有無にかかわらず見つかります。`i18n` と併用した App Router のページと Route Handler も応答し、ルートを開いた訪問者は何よりも先に自分のロケールへ移ります。`/404` と `/500` は自身のステータスを返し、プリレンダリング済みの App Router のページは Server Action ではない `POST` に `405` を返します。`experimental.caseSensitiveRoutes` にも対応します。エッジが自分のゾーンから取得するものは、ゾーンの Worker とセキュリティー設定を通ります。[リクエストの処理](/docs/concepts/requests#basepath-trailingslash-and-i18n) |
| ヘッダー                   | `headers()` ルールのヘッダーは、ブラウザーで開いたページにもすべて付きます。リライト後のページに付くのは、要求されたパスのヘッダーだけです。自分で圧縮したファイルには、ルールで指定した `Content-Encoding` が付きます。ASCII 以外を含むヘッダーの値も、アプリが書いたとおりに届きます                                                                                                                                                                                                                                                                                                                                                                                                    |
| `deploy.cspNonce`          | Next.js がレンダリングするすべてのページに nonce が付きます。リクエスト時にレンダリングするページ、404 と 500 のページ、Pages Router のページ、リライト先のページも対象です。[Cloudflare にデプロイする](/docs/deploy/cloudflare)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 訪問者                     | `upwind dev`、`upwind preview`、Node.js でも `x-forwarded-for` に訪問者のアドレスが入ります。平文の HTTP でアクセスした訪問者については、`x-forwarded-proto` が `http` になります。[訪問者のアドレス](/docs/concepts/requests#the-visitors-address)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Partial Prefetching        | レンダリングの途中でクライアントが離れても、以後のレンダリングが遅くなりません                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| キャッシュ                 | 日本語のパスなど、タグが長いページも、ほかのページと同じようにキャッシュして無効化できます。`expire` のないプロファイルは古い内容を配信し続けます。デプロイのキャッシュの上限は 250,000 エントリーと 100 GiB で、上限に達しても保存を拒否せず、古いものから場所を空けます。[キャッシュ](/docs/concepts/caching)                                                                                                                                                                                                                                                                                                                                                                           |
| 画像                       | `remotePatterns` がホストを許可していれば、自分のサイトの絶対 URL も最適化します。リモートの画像は `next start` と同じヘッダーで取得し、`s-maxage` を読み取ります。アニメーション PNG は動きを保ちます                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Node.js サーバー           | 無効化したページを最大 10 秒間配信し続けることがなくなりました。同時に 256 を超えるリクエストを処理でき、最初の 1 バイトまでに 30 秒を超えるルートや、16 KiB を超えるレスポンスヘッダーも扱えます。正常に停止すると終了コードは `0` です。[Node.js にデプロイする](/docs/deploy/node)                                                                                                                                                                                                                                                                                                                                                                                                     |
| Function                   | `fetch(url, { redirect: 'error' })` が使えます。応答前にクライアントが離れると `request.signal` が中断を伝えます。`205` を返せるようになり、空のままのファイル入力は `formData()` で空の `File` になります。shiki のようにコードの中に WebAssembly を持つパッケージがそのまま動き、読み込める Node.js の組み込みモジュールも増えます。パッケージが `util.debuglog` で書くデバッグ用の行は、`NODE_DEBUG` で指定するまでログに出ません。[ランタイム](/docs/develop/runtimes)                                                                                                                                                                                                                |
| データベース               | MySQL、MongoDB、Redis のクライアントと、`postgres` 4、Prisma 7 をモジュールスコープで作れます。リクエストごとに専用の接続を使います。`postgres` 4 は暗号化した接続にも対応します。[PostgreSQL、MySQL、MongoDB、Redis](/docs/storage/external-databases)                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 既存のストア               | `deploy.bindings` に、アカウントにすでにある KV 名前空間、R2 バケット、D1 データベースをデータごと指定できます。`@stayingupwind/sdk` から名前で取得できます。[既存のストア](/docs/deploy/cloudflare#stores-you-already-have)                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 外部サービスのクライアント | `nodemailer`、`axios`、`got` と、Stripe、OpenAI、Google、AWS のクライアントが、`node:http` と `node:tls` を使って Node.js と同じように動きます。[ランタイム](/docs/develop/runtimes#what-the-runtime-provides)                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 認証                       | `basePath`、`trailingSlash`、`cacheComponents` と併用できます。ルートは `PUT`、`PATCH`、`DELETE` にも応答し、プロバイダーは `github: {}` と宣言できます                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ワークフロー               | Workflow SDK 5.12 以降、`workflows.experimentalRoutePrefix`、`next build --webpack` に対応します。[Workflows](/docs/storage/workflows)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Rust、Go、Python           | Rust のルートの panic と Python Function の `sys.exit()` は、そのリクエストだけの失敗になります。Go Proxy は `User-Agent` と `Accept` の条件を判定します。Python 3.15 を使え、途中で切れたアップロードを完全なものとして扱うことはありません                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ビルド                     | 独自の `deploymentId` があってもビルドは失敗しません。Pages Router のアプリでネイティブアドオンを使えます。ビルドを拒否するメッセージは、対象のファイル、行、パッケージを示します。Vercel では、`upwind build` が Node.js 22 でも動きます                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| デプロイ                   | デプロイとロールバックは、プロジェクトの全デプロイを読み取ります。デプロイは、接続が切れて届かなかったものを送り直します。`0/5` のように 1 つの値に付けた cron の間隔は 5 分ごとの実行になり、400 以上を返したジョブは cron イベントの失敗として記録されます                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `upwind preview`           | `--check` は `i18n` や条件付きのヘッダールールがあるプロジェクトも判定し、終わらないリダイレクトを失敗にします。[ビルドをプレビューする](/docs/deploy/preview)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## 0.8.0 からの変更点

0.9.0 は、パッチリリースの 0.8.1 に続くリリースです。ここでは両方の変更点を説明します。0.9.0 のバンドルバージョンとマニフェストスキーマのバージョンは 0.8.0 と同じです。[バージョン管理](#versioning)に従って Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。[0.8.0 以降のすべての変更](https://github.com/arkorlab/upwind/compare/v0.8.0...v0.9.0)は GitHub（英語）にあります。

### 0.9.0 にアップグレードする前にお読みください

- **24.10 より古い Node.js では、`upwind` が停止します。** 0.8.1 からは、プロジェクトを読む前に、必要な Node.js と、npx がその実行用に用意する Node.js で同じコマンドを実行する方法を表示します。0.9.0 からは、素の `next build` でも、アダプターが必要な Node.js を示します。Vercel プロジェクトの Node.js が 22 の場合は、`package.json` に `"engines": { "node": "24.x" }` を指定してください。[Node.js が古い](/docs/resources/troubleshooting#nodejs-is-too-old)をご覧ください。
- **`upwind inspect` と `upwind preview --check` は、これまで成功していた場合でも失敗することがあります。** 0.9.0 からは、応答が 5xx の場合とページが最後まで完成しなかった場合に `inspect` が `1` で終了し、Workers で読み込めない Route Handler があると `--check` が失敗します。どちらかの終了コードを読むスクリプトに影響します。[`upwind inspect`](/docs/reference/cli#upwind-inspect)と[ビルドをチェックする](/docs/deploy/preview#check-a-build)をご覧ください。
- **`upwind migrate --json` を読むスクリプトに影響があります。** 0.8.1 からは、成功した移行の `next` の最後が `upwind preview --check` になり、`upwind deploy --dry-run` は `deployPlan.command` に移りました。このコマンドが Cloudflare の認証情報を読み取ることがあるためです。[`upwind migrate`](/docs/reference/cli#upwind-migrate)をご覧ください。
- **Next.js のバージョンがわからないと、`upwind migrate` は停止します。** 0.8.1 からは、インストール前でもロックファイルからバージョンを読み取ります。読み取れない場合は `next-unknown` で停止し、何も変更しません。`blockers` には停止した理由がすべて入ります。

### 0.8.1 と 0.9.0 のその他の変更点

| 分野                     | 変更点                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `upwind try`             | 0.9.0 で追加しました。`npx upwind@latest try` は、アプリの一時的なコピーに Upwind を設定してビルドし、ビルドに含まれるものにリクエストを送って、動くかどうかを答えます。元のアプリは変更せず、アカウントも必要ありません。[先にコピーで試す](/docs/get-started/existing-app#try-it-on-a-copy-first)をご覧ください                                                                                                              |
| コーディングエージェント | 0.9.0 からは、`upwind` パッケージに同じバージョンの Agent Skill が入ります。[Agent Skill](/docs/get-started/agents#the-agent-skill)をご覧ください                                                                                                                                                                                                                                                                              |
| ビルド                   | 0.9.0 では、`next build` のうち Upwind が行う処理の時間を、小さなアプリで約 3 分の 1、大きなアプリで最大 64% 短くしました（[計測結果](https://github.com/arkorlab/upwind/pull/857)、英語）。ネイティブファイルの読み込みを見つけられる書き方は、0.8.1 と 0.9.0 の両方で増えました                                                                                                                                              |
| `upwind preview --check` | 0.8.1 からは、1 人の訪問者として最大 8 件のページまたはファイルに同時にリクエストを送ります。0.9.0 からは、リクエストしなかったページと Route Handler を `--json` の `notAsked` で示し、ビルドが失敗した後は 1 つ前のビルドを報告せずに停止します。[ビルドをチェックする](/docs/deploy/preview#check-a-build)をご覧ください                                                                                                    |
| `upwind preview`         | 0.9.0 からは、プレビューの Function が TCP 接続を開けるため、ドライバーが自分で用意したデータベースに接続できます。`upwind dev`、`preview`、`start`、`try` は、起動元の `npx` や `pnpm exec` が終了すると停止します（Windows を除く）                                                                                                                                                                                          |
| `upwind inspect`         | 0.8.1 からは、ナビゲーションが `sec-fetch-mode: navigate` のまま届くため、保存済みのシェルから返すページを `shell` と報告します。0.9.0 からは、`--json` の各応答に `outcome` が入ります                                                                                                                                                                                                                                        |
| `upwind migrate`         | 0.8.1 からは、ワークスペースのアプリを 4 階層下まで探し、追加する `adapterPath` の行は `VERCEL` が未設定のときだけアダプターを指定します。0.9.0 からは、空の `{}` にも行を追加し、OpenNext を実行したままのスクリプトを示し、cron のルートに `CRON_SECRET` を渡す方法も示します                                                                                                                                                |
| デプロイ                 | 0.8.1 からは、初回のデプロイで、新しい Worker とストレージが使えるようになるまで読み取り、アップロード、キャッシュの投入を再試行します。0.9.0 からは、新しいキャッシュが応答するまで最長 2 分待ち、ビルドのファイルを 8 個ずつ並行して保存します                                                                                                                                                                               |
| レンダリング             | 0.8.1 で、ビルド時にプリレンダリングしなかったパスが 500 を返す不具合を修正しました。対象は Next.js 16.2 の Cache Components のページと、16.5 以降の一部の Route Handler です。16.2 では、リクエストが `instrumentation.ts` の非同期の `register` の終了を待つようにもなりました。0.9.0 では、Cache Components のページに `/products/[slug]` のようなルートのパターンそのものでリクエストすると 500 が返る不具合を修正しました |
| キャッシュ               | 0.8.1 からは、`revalidateTag(tag, { expire: -1 })` を知ったエッジが、古い応答をもう 1 回返すことはありません                                                                                                                                                                                                                                                                                                                   |
| Cookie                   | 0.9.0 からは、ルート自身の Cookie を、Next.js と同じくミドルウェアの Cookie より後に送ります。両方が同じ名前の Cookie を設定した場合、ブラウザーにはルートのものが残ります                                                                                                                                                                                                                                                     |
| 静的ファイル             | 0.8.1 からは、ブラウザーが `@` をエスケープせずに送る `/icon@2x.png` へのリクエストでも `public/icon@2x.png` が見つかります                                                                                                                                                                                                                                                                                                    |
| データベース             | 0.9.0 からは、postgres.js 4.2 以降を使うアプリをビルドできます。[PostgreSQL](/docs/storage/external-databases#postgresql)をご覧ください                                                                                                                                                                                                                                                                                        |
| 認証                     | 0.9.0 からは、Auth.js など、ほかのライブラリーの `auth.ts` には触れません。[Auth](/docs/reference/auth)をご覧ください                                                                                                                                                                                                                                                                                                          |
| 設定                     | 0.9.0 からは、`upwind.json` に `crons` キーがなく `vercel.json` に cron ジョブがある場合、ビルドが警告します。[設定](/docs/reference/configuration)をご覧ください                                                                                                                                                                                                                                                              |
| テレメトリー             | 0.8.1 からは `upwind migrate` と `upwind inspect` が、行ったことを件数と決まった語だけで報告します。`upwind try` も同様です。すべての値は [`docs/telemetry.md`](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md)（英語）にあります                                                                                                                                                                              |

## 以前のリリースからアップグレードする

[バージョン管理](#versioning)に従って Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。使っているバージョンの項目と、それより上にある項目をお読みください。各リリースのすべての変更は[リリースノート](https://github.com/arkorlab/upwind/releases)（英語）にあります。

### 0.7.0 から

- **`CLOUDFLARE_API_TOKEN` がなくても、コマンドがアカウントにアクセスすることがあります。** `upwind deploy`、`deployments`、`rollback`、`destroy` は、`cf` または Wrangler のログインが見つかればそれを使い、そのことを表示します。`upwind deploy --dry-run` もログインを使ってアカウントを読み取りますが、何も変更しません。トークンを設定している場合は、トークンを優先します。[cf または Wrangler のログインを使う](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login)を参照してください。
- **`deploy.bindings` があると、`--target=node` のビルドが失敗します。** これまでは無視され、バインディングを読むコードは実行時に何も見つけられませんでした。[Node.js へのデプロイ](/docs/deploy/node)を参照してください。
- **2 つのパスでインポートしたパッケージで、ビルドが失敗することがあります。** ビルドがサーバーチャンクに含めないパッケージは、`pkg/core` と `pkg/core/deep` の両方ではインポートできません。`workerd` がその結果を配信できないためです。ビルドは該当する 2 つのモジュールを表示します。[トラブルシューティング](/docs/resources/troubleshooting#other-build-errors)を参照してください。

### 0.6.0 から

- **`upwind` と `create-upwind` が匿名の利用状況データを送ります。** 送るのは、実行したコマンド、所要時間、成否、マシンとプロジェクトの種類です。コードや、利用者やプロジェクトを特定できる名前は送りません。データを送る最初の実行で、その旨を表示します。無効にするには `upwind telemetry disable` を実行するか、`UPWIND_TELEMETRY_DISABLED=1` または `DO_NOT_TRACK=1` を設定します。[`upwind telemetry`](/docs/reference/cli#upwind-telemetry) を参照してください。
- **`distDir` が `public/` またはその中を指していると、ビルドが失敗します。** `public/` の中身はすべて配信されるため、16.5.2 より前の Next.js では、以前のリリースがビルドのサーバーコードと鍵も公開していました。そのようなビルドをデプロイしたことがある場合は、鍵が公開されたものとして対処してください。`distDir` を `public/` の外に移し、`public/` に残った古いビルドを削除します。古いビルドの `cache` ディレクトリーは引き継がず、`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` を設定している場合は変更します。そのうえで再ビルドし、古いデプロイを削除してください。
- **`"use cache: remote"` は、`expire` まで古いエントリーを配信します。** Next.js 16.4 以降では、`revalidate` を過ぎた最初のリクエストに保存済みの値をすぐに返し、レスポンスの裏で関数を再実行します。[`"use cache"`](/docs/concepts/caching#use-cache) を参照してください。

### 0.5.0 から

- **外部へのリライトでは、アプリとリライト先が同じ名前のヘッダーを指定したとき、リライト先のヘッダーを送ります。** `next start` と同じ動作です。リライトしたページがアプリの `Content-Security-Policy` や `X-Frame-Options` に依存していた場合は、Route Handler でリライト先を取得し、そこでヘッダーを設定してください。[外部リライトのヘッダー](/docs/concepts/requests#headers-on-an-external-rewrite)を参照してください。

### 0.4.0 から

- **`upwind dev` は `127.0.0.1` で待ち受けます。** これまでは、すべてのネットワークインターフェースで待ち受けていました。ほかのマシンから接続するには `--hostname` を指定します。[開発サーバー](/docs/develop/dev-server)を参照してください。
- **2 つの回避策を取り除いてください。** 0.4.0 は Next.js 16.5 をビルドできなかったため、`next` が 16.4 系に固定されていることがあります。`^16.5.3` のような範囲指定に戻してください。また、`upwind dev` がバナーの直後に止まることがあったため、`dev` スクリプトが `node --import @stayingupwind/adapter node_modules/upwind/dist/cli.js dev` になっていたり、`NODE_OPTIONS` でアダプターを指定していたりすることがあります。スクリプトを `upwind dev` に戻し、環境変数を削除してください。

## バージョン管理

**全パッケージが同じバージョンを持ちます。** 公開パッケージは 1 つのプルリクエストですべて同時に更新し、1 つのタグからリリースします。Upwind の各リリースに対応する版が、パッケージごとにあります。

**同じリリースからインストールしてください。** パッケージ間でやり取りするデプロイ用バンドル、`upwind dev` が SDK に提供するストレージ、ランタイムキャッシュの仕様などはリリースごとに変わります。不一致をビルド時に必ず検出できるとは限りません。検出した場合はメッセージが出ます。

- SDK は異なるリリースが提供したストレージを拒否します。

  ```text nocopy
  @stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
  ```

- `upwind build` が指定するランタイムキャッシュは自身のバージョン向けに作られているため、アダプターとバージョンが異なる場合に警告します。

  ```text nocopy
  upwind: @stayingupwind/adapter 0.8.1 is installed, and this is upwind 0.9.0, so the Functions are built without the runtime cache's host — install the same version of both
  ```

`create-upwind` は `upwind` と `@stayingupwind/adapter` に自身のバージョンを基準としたキャレット範囲 `^0.9.0` を書き出します。1.0 より前の `^0.9.0` は npm では `>=0.9.0 <0.10.0` と解釈されるため、通常のインストールで次のマイナーバージョンに上がることはありません。アップグレードするときは、プロジェクト内の `upwind` と全 `@stayingupwind/*` パッケージをまとめて更新します。

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

`@stayingupwind/sdk@latest` と `@stayingupwind/auth@latest` を使うプロジェクトなら、同じコマンドに加えてください。

### 1.0 までの方針

1.0 までは、マイナーリリースで動作が変わることがあり、`.arkor/` のバンドルの形式も一緒に変わります。npm はプロジェクトを同じマイナーバージョンに保つので、いつ上げるかは自分で決められます。

- **先に変更点を読んでください。** このページと[リリースノート](https://github.com/arkorlab/upwind/releases)（英語）は、アップグレード前に確認することから始まります。
- **Upwind の全パッケージをまとめて更新し、再ビルドしてください。** ビルドは、それを書き出したリリースが配信します。
- **公開する前に試せます。** `upwind preview --check` は新しいビルドを手元のマシンで配信し、`upwind rollback` は以前のデプロイに戻します。

## リリースの手順

リリースはメンテナーが行い、全手順がリポジトリーにあります。[`CONTRIBUTING.md`](https://github.com/arkorlab/upwind/blob/main/CONTRIBUTING.md) に説明があり、[`.github/workflows/publish.yaml`](https://github.com/arkorlab/upwind/blob/main/.github/workflows/publish.yaml) が実行します。

:::steps
1. **プルリクエストでバージョンを上げます。** 全パッケージを同時に新しいバージョンに更新し、通常の変更と同じようにレビューを経て `main` にマージします。タグで変更を加えることはありません。

2. **メンテナーが署名付きタグをプッシュします。** `main` から `v` とバージョン番号を組み合わせたタグを作成します。

   ```sh
   git -c gpg.format=openpgp tag -s v0.9.0 -m v0.9.0
   git push origin v0.9.0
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

- **GitHub Release と照合する。** タグごとのリリースには同じ tarball と両形式の SBOM が添付されているので、何もインストールせずに tarball のダイジェストを比較したり、間接依存を含む依存関係全体を監査したりできます。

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

ただし、アプリがインポートする SDK と認証パッケージは引き続きアプリの `node_modules` にあるものなので、`@stayingupwind/sdk/workflow` のような新しい SDK エントリーポイントは解決できません。ストレージの形式は変わっていないので、`db`、`kv()`、`blob()` は引き続き使えます。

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
