---
title: リリース状況
description: npm で公開中の Upwind 0.10.0 の内容、0.9.0 からの変更点、以前のリリースからアップグレードするときに確認すること、バージョン管理、リリースと検証の手順、次のリリース前に `main` を試す方法を説明します。
---

Upwind の開発は公開の `main` ブランチで進み、そこから npm にリリースされます。このページでは、現在 `npm install` で手に入るもの、前回のリリースからの変更点、プロジェクトで使用中のバージョンの確認方法を説明します。ドキュメントや README の記述、エージェントの提案が自分のプロジェクトに当てはまるかを判断するのに役立ちます。

このドキュメントでは、`main` にあって npm 公開版にはまだない機能を :badge[次のリリース]{tone="next"} で示しています。ページ全体ならヘッダーとサイドバー、セクションなら見出しの末尾、個別のフラグやオプションなら説明文の中に表示します。0.10.0 の後に `main` に入った変更には、それを含むリリースが出るまでこの印があり、それ以外はすべて 0.10.0 に含まれます。

## 現在のリリース

| パッケージ               | npm バージョン | 公開日     |
| ------------------------ | -------------- | ---------- |
| `upwind`                 | `0.10.0`       | 2026-12-27 |
| `create-upwind`          | `0.10.0`       | 2026-12-27 |
| `@stayingupwind/adapter` | `0.10.0`       | 2026-12-27 |
| `@stayingupwind/runtime` | `0.10.0`       | 2026-12-27 |
| `@stayingupwind/core`    | `0.10.0`       | 2026-12-27 |
| `@stayingupwind/sdk`     | `0.10.0`       | 2026-12-27 |
| `@stayingupwind/auth`    | `0.10.0`       | 2026-12-27 |

このほか、リポジトリーには**未公開**のパッケージが 7 つあります。`@stayingupwind/cache`、`@stayingupwind/deploy`、`@stayingupwind/edge`、`@stayingupwind/host`、`@stayingupwind/local`、`@stayingupwind/telemetry`、`@stayingupwind/workflow` です。マニフェストに `private` とあり、初回公開の準備が整うまでリリースから除外されます。`upwind` CLI は必要な部分をバンドルするので、`upwind preview` や `upwind deploy` でこれらのインストールを求められることはありません。各パッケージの役割は[パッケージ](/docs/reference/packages)をご覧ください。

リポジトリーの各 `package.json` に書かれたバージョンは `0.10.0` です。バージョンはリリース時に更新し、機能の追加時には更新しません。そのため、`main` でこの値を見ても `main` が npm より先に進んでいるかはわかりません。

## 使用中のバージョンを確認する

CLI で確認できます。

::pm{type="exec" cmd="upwind --version"}

バージョン番号 `0.10.0` だけが表示されます。開発サーバーを起動中なら、`/__upwind` の `upwind` フィールドにも Next.js のバージョンと並んで同じ値が表示されます。

```console
$ curl -s localhost:3000/__upwind
{
  "upwind": "0.10.0",
  "next": "16.5.3",
  ...
}
```

`upwind --help` は、使用中のバージョンで使えるコマンドを一覧表示します。

:::prompt{title="このプロジェクトと Upwind のリリース状況を照合する" description="エージェントがインストール済みのバージョンを読み取り、プロジェクトや計画のうち、より新しい Upwind が必要な部分を報告します。"}
この Next.js プロジェクトでは Upwind を使っています。インストール済みのバージョンでどの機能を使えるか調べてください。

1. `upwind`、`@stayingupwind/adapter`、あれば `@stayingupwind/sdk` と `@stayingupwind/auth` について、`node_modules` 以下の各 `package.json` から実際にインストールされたバージョンを読み取ってください。プロジェクトの package.json にあるバージョン範囲は使わないでください。プロジェクトのパッケージマネージャーで `upwind --version`（例は `pnpm exec upwind --version` や `npx upwind --version`）も実行してください。
2. すべて同じバージョンかどうかを報告し、異なる場合はどれが違うのかを示してください。
3. インストール済みのバージョンを `npm view upwind version` の結果と比べてください。古い場合は、https://upwind.surf/docs/resources/release-status.ja.md の「0.9.0 からの変更点」「0.8.0 からの変更点」「以前のリリースからアップグレードする」のうち、インストール済みのものより後のリリースの項目をすべて読んでください。
4. それらのリリースで追加または変更されたものを、プロジェクト内で検索してください。対象は、`upwind` を実行する `package.json` のスクリプトと CI のステップ、プロジェクトが指定する Node.js のバージョン、`@stayingupwind/*` からのインポート、`next.config`、`upwind.config.ts`、`upwind.jsonc`、`upwind.json` です。
5. 見つかった項目ごとに、内容、場所、必要な Upwind のバージョン、または変更が必要になるバージョンを報告してください。

インストール、アップグレード、削除、ファイル変更は一切行わないでください。バージョンと見つかった項目の一覧を報告してください。
:::

## 0.10.0 より後の変更点 :badge[次のリリース]{tone="next"}

次の変更は `main` に入っていて、0.10.0 より後のリリースに含まれます。Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。以前のリリースで作ったデプロイは引き続き配信され、`upwind rollback` と `upwind destroy` の対象にもなります。

ほかの新機能には、それぞれのページで同じバッジが付いています。たとえば、[大規模なアプリ](/docs/develop/large-apps)は複数の Worker に分割され、[Workflow SDK](/docs/storage/workflow-sdk) は自分のアカウントで動きます。

### 0.10.0 からアップグレードする前の確認

- **認証を使う場合は、署名鍵を設定してください。** 本番環境に自分の鍵がないと、ページで呼ぶ `auth.api` も含めて、認証の呼び出しはすべて失敗し、設定すべき変数名を示すエラーになります。0.10.0 では、Upwind が書き出すルートだけが失敗します。[署名鍵](/docs/storage/auth#the-signing-key)をご覧ください。
- **マッチャーの大文字と小文字を確認してください。** ミドルウェアのマッチャーと動的ルートは、`next start` と同じく、書いたとおりの大文字と小文字でパスを照合します。`/members/:path*` は `/Members/a` に一致しなくなり、`/((?!api).*)` は `/API/keys` に一致するようになります。[マッチャーの対象になるリクエスト](/docs/concepts/requests#which-requests-a-matcher-covers)をご覧ください。
- **`i18n` を使うアプリ**のホームページでミドルウェアを実行する場合は、マッチャーに `/` も指定してください。`/((?!api).*)` だけでは一致しなくなります。
- **Node.js で AVIF の元画像を配信する場合は、`sharp` 0.35.4 以降をインストールしてください。** それより古い `sharp` には AVIF を渡さなくなり、元の画像をそのまま配信します。[ビルドが書き出すもの](/docs/deploy/node#what-the-build-writes)をご覧ください。
- **`--target=node` のビルドは、`UPWIND_DURABLE_OBJECTS` と `UPWIND_CLOUDFLARE_WORKFLOWS` で指定したクラスを拒否します。** 0.10.0 はビルドを通しますが、そのクラスは実行されません。
- **自分でホストを運用している場合は、アプリより先にホストを更新してください。** `workerd` 1.20261201.1 以降と、`i18n` のあるアプリには[バージョン 11 のマニフェスト](/docs/reference/protocol#the-manifest)を読めるエッジが必要です。[配信する](/docs/deploy/other-hosts#serve-it)をご覧ください。

### 0.10.0 より後のその他の変更点

- **ルーティング**。`next.config` の[リダイレクト](/docs/concepts/requests#headers-redirects-and-rewrites)は、訪問者がリクエストしたパスにだけ適用します。そのため、リダイレクトの対象になるパスへミドルウェアで書き換えられます。`i18n` を使うアプリの `/` を訪問者が優先するロケールへ送るリダイレクトは、[ミドルウェアより先](/docs/concepts/requests#what-i18n-puts-a-locale-in-front-of)になります。`trailingSlash` を使うアプリの書き換えは、末尾のスラッシュの有無にかかわらずページを見つけます。
- **認証**は、[Next.js の `basePath`](/docs/storage/auth#your-own-base-path) や `trailingSlash` を使うアプリでも動きます。ルートはすべてのメソッドに応答し、`github: {}` の認証情報は環境変数から渡され、開発時のテーブルは最初のクエリーで作成されます。
- **Function**。クライアントが離れると `request.signal` が中止され、`fetch(url, { redirect: 'error' })` が使え、空のままのファイル入力は空の `File` になります。[Workers ランタイム](/docs/develop/runtimes#the-workers-runtime)をご覧ください。
- **[訪問者のアドレス](/docs/concepts/requests#the-visitors-address)**は、アプリの実行方法にかかわらず同じ名前のヘッダーに入ります。HTTP でアクセスした訪問者の `x-forwarded-proto` は `http` になります。
- **キャッシュ**。1 つのデプロイが[保存できるエントリー数は 5 倍](/docs/concepts/caching#how-much-it-holds)、サイズは 100 GiB までになります。`revalidateTag` に [`expire` のないプロファイル](/docs/concepts/caching#tags-and-invalidation)を渡すと、再生成が終わるまで古いエントリーを返します。
- **画像**。最適化では、[自分のサイトの絶対 URL](/docs/concepts/requests#_nextimage) を読み取り、元画像のリダイレクトをたどります。アニメーション PNG は動くまま配信します。
- **[`deploy.cspNonce`](/docs/deploy/cloudflare#which-scripts-carry-it)** は、リクエストごとにレンダリングするページ、Pages Router のページ、not-found ページとエラーページにも効きます。
- **Node.js サーバー**は、[ルートの処理時間](/docs/deploy/node#slow-responses-and-open-streams)にも、同時に処理するリクエストの数にも上限を設けません。無効化したページをメモリーから返すこともなくなります。停止するときは、シグナルが何回届いても[処理中の応答](/docs/deploy/node#shutting-down)を最後まで送ります。
- **Go と Python**。[Go Proxy](/docs/develop/go-proxy#conditions-on-a-worker) の条件で、`User-Agent` のようにカンマを含むヘッダーを調べられます。[Python 関数](/docs/develop/runtimes#python-functions)が失敗または終了しても、ほかの関数は動き続けます。Python 3.15 も指定できます。
- **ビルド**。`next.config` の `deploymentId` は `dpl_…` 形式でなくてもかまいません。webpack の [`externals`](/docs/concepts/nextjs-support#webpack) で除外したパッケージは、なくても動くコードなら、インストールされていなくてもビルドできます。[ネイティブアドオン](/docs/develop/runtimes#on-a-host-that-runs-containers)を使うプロジェクトは、Pages Router だけでもビルドできます。
- **cron ジョブ**。スケジュールに [`0/5`](/docs/storage/scheduled-work#the-schedule-syntax) を指定できます。ジョブが失敗すると、Cloudflare でもその実行が失敗として表示されます。
- **[`upwind preview --check`](/docs/deploy/preview#check-a-build)** は、ブラウザーが永遠に回り続けるリダイレクトを失敗にします。`OPTIONS` の 5xx も、未接続のバインディングの有無にかかわらず失敗になります。条件付きの `headers()` のルールが複数当てはまるパスも判定します。[`upwind try`](/docs/reference/cli#upwind-try) の `notVerified` に残るルートが増える場合があります。

## 0.9.0 からの変更点

Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。インストールコマンドは[バージョン管理](#versioning)に、変更の一覧は [0.10.0 のリリースノート](https://github.com/arkorlab/upwind/releases/tag/v0.10.0)（英語）にあります。

### 0.10.0 にアップグレードする前にお読みください

- **依存パッケージのバージョンを確認してください。** `@stayingupwind/auth` には `better-auth >=1.7.16 <2` が必要です。SDK の WebSocket 機能を使う場合は `ws >=8.23.4 <9` が必要です。
- **Cloudflare で Better Auth の本番用の設定が有効になります。** セッション Cookie の名前の先頭に `__Secure-` が付くと、最初のデプロイ時に一度だけ再ログインが必要になります。すでに `baseURL` または `BETTER_AUTH_URL` に HTTPS の URL を指定していれば、名前は変わりません。[セッションを維持する方法](/docs/storage/auth#what-production-turns-on)をご覧ください。
- **ルーティングの条件を確認してください。** `has` と `missing` のパターンは値全体と照合します。ヘッダーや Cookie の値の一部だけに一致していた条件は、成立しなくなることがあります。
- **パッケージ名を変更した場合は**、[`deploy.name`](/docs/reference/configuration#the-project-name) に既存のプロジェクト名を指定してください。Upwind はデプロイ、ロールバック、削除の前に、どのパッケージが最後にそのプロジェクトをデプロイしたかを確認します。

### 0.10.0 のその他の変更点

- `deploy.bindings` で[既存の KV 名前空間、R2 バケット、D1 データベース](/docs/deploy/cloudflare#stores-you-already-have)をバインドできます。開発とプレビューには、手元の別のストアを使います。
- Workers で [MySQL、MongoDB、Redis のクライアント](/docs/storage/external-databases)をモジュールスコープに置けます。接続はリクエストごとに分かれます。postgres.js などの PostgreSQL クライアントでは、暗号化した接続も使えます。
- [WebAssembly を内蔵するパッケージ](/docs/develop/runtimes#packages-with-their-own-webassembly)がそのまま動きます。Prisma 7 もスキーマのジェネレーター設定を変更せずに使えます。
- [大規模なアプリのビルド](/docs/develop/large-apps#how-much-memory-does-a-build-take)に必要なメモリーが減りました。`upwind deploy` は途中で切れたアップロードを再試行し、時間がかかるときは 30 秒ごとに進捗を表示します。
- [Vercel](/docs/deploy/vercel) では、`upwind build` がプロジェクトの Node.js で `next build` を実行します。Node.js 22 でも動きます。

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
| データベース             | 0.9.0 からは、postgres.js 4.2 以降を使うアプリをビルドできます。                                                                                                                                                                                                                                                                                                                                                               |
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
  upwind: @stayingupwind/adapter 0.9.0 is installed, and this is upwind 0.10.0, so the Functions are built without the runtime cache's host — install the same version of both
  ```

`create-upwind` 0.10.0 は `upwind` と `@stayingupwind/adapter` を `^0.10.0`（`>=0.10.0 <0.11.0`）で指定します。:badge[次のリリース]{tone="next"} 新規プロジェクトでは移行時と同じく両方を作成ツールと同じバージョンに固定します。更新時はすべての Upwind パッケージをまとめて更新してください。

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

2. **メンテナーが署名付きタグをプッシュします。** バージョンを更新した PR が `main` にマージされたら、その PR の公開対象コミットにタグを付けます。

   ```sh
   RELEASE_COMMIT=b0279de7aafc9b3ccfb571f6fbda67712474a47b
   git -c gpg.format=openpgp tag -s v0.10.0 -m v0.10.0 "$RELEASE_COMMIT"
   git push origin v0.10.0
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
