---
title: 環境変数
sidebar: 環境変数
description: 開発時、ビルド時、プレビュー、Cloudflare、Node.js で環境変数がアプリに届く仕組みを、`.env` ファイル、`NEXT_PUBLIC_*`、シークレット、バインディング、`CRON_SECRET` を中心に説明します。
---

Upwind のアプリは通常の Next.js アプリと同じく `process.env` から設定を読みます。段階によって違うのは値の取得元です。Cloudflare の Function には `.env` ファイルもシェルもないので、リクエスト時に参照できるのはデプロイ時にシークレットとして渡された値です。ここではシェルや `.env` ファイルから始めて、開発、ビルド、プレビュー、デプロイを通じて変数がどう渡るかを追います。

Upwind 自身が読み取る変数の一覧は[環境変数リファレンス](/docs/reference/environment-variables)にあります。

## 早見表

| 段階                          | `.env` ファイル         | シェルの環境変数                     | アプリの `process.env` の内容                                                                |
| ----------------------------- | ----------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `upwind dev`                  | Next.js が読み込む      | 継承                                 | `next dev` と同じく両方。                                                                    |
| `upwind build`                | `next build` が読み込む | 継承                                 | ページのプリレンダリング中は両方。`NEXT_PUBLIC_*` の値はブラウザー用コードに書き込まれます。 |
| `upwind preview`              | Function 用には読まない | `deploy.secrets` に列挙した名前のみ  | 手元のマシンから渡されるのはシークレットのみ。                                               |
| `upwind deploy`（Cloudflare） | Function 用には読まない | `deploy.secrets` に列挙した名前のみ  | デプロイ時にアップロードしたシークレット。                                                   |
| `upwind start`（Node.js）     | 読まない                | 継承し、各 `--env-file` の内容も追加 | サーバーの環境変数。                                                                         |

## 始める前に

- サーバーコードが **リクエスト時**に読み取る変数と **ビルド時**にだけ読み取る変数を把握してください。それによって設定する場所が決まります。
- `NEXT_PUBLIC_*` という名前の変数にシークレットを入れないでください。Next.js がブラウザーに送る JavaScript に値を書き込みます。

:::prompt{title="デプロイ先のアプリに実行時のシークレットを渡す" description="Upwind プロジェクトで作業中のコーディングエージェントに貼り付けてください。アプリがサーバー側で読む変数を列挙し、`upwind deploy` 用に宣言します。"}
この Next.js アプリがリクエスト時に読む環境変数がすべて、デプロイ先の Cloudflare の Function に渡るようにしてください。

1. サーバーコード（Route Handler、Server Component、Server Action、`proxy.ts` や `middleware.ts`、それらがインポートする `lib/` のモジュール、認証設定）から `process.env.NAME` と `process.env['NAME']` を探してください。`NEXT_PUBLIC_*`、`NODE_ENV`、`NEXT_RUNTIME` は除外してください。
2. `next.config.*` と同じ場所から `upwind.config.ts`、`upwind.jsonc`、`upwind.json` の順に最初に見つかる Upwind 設定ファイルを探してください。なければ `upwind.jsonc` を作成し、プロジェクトの `vercel.json` に `crons` があれば、まずその `crons` を新しいファイルにコピーしてください。Upwind 設定ファイルができると `vercel.json` は読まれなくなるためです。手順 1 で見つけた名前をそれぞれ `deploy.secrets` に追加し、既存の名前は残してください。`CLOUDFLARE_` または `CF_` で始まる名前は決して追加しないでください。
3. `.env.example` にすべての名前を値は空のまま追加し、ファイルがなければ作成してください。実際の値はどこにも書き込まないでください。
4. パッケージマネージャーの exec コマンドで `upwind deploy --dry-run` を実行し、`deploy.secrets names …, which neither the environment nor an --env-file sets` が出ないことを確認してください。表示された場合は値を作らず、不足している変数名を列挙してください。

デプロイはしないでください。アプリのコード、`next.config.*`、`.env.example` 以外の `.env*` ファイルは変更しないでください。追加した名前と、それぞれを読み取る場所を報告してください。
:::

## 開発時

`upwind dev` はプロジェクト自身の Next.js を同じプロセスで実行するため、環境変数の扱いは `next dev` とまったく同じです。

- **Next.js が `.env` ファイル**（`.env`、`.env.local`、`.env.development`、`.env.development.local`）を読み込み、変更時に再読み込みします。シェルに設定済みの変数はファイルより優先されます。
- **Next.js が `NODE_ENV` を `development` に設定します。**
- **`NEXT_PUBLIC_*` 変数**はブラウザー用コードから参照できます。

これに加え、`upwind dev` は次のように環境変数を扱います。

| 変数                                            | 動作                                                                                                                                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`                             | 未設定の場合だけ、`next.config` の読み込み中にプロジェクトの `@stayingupwind/adapter` を指定し、その後元に戻します。[開発サーバー](/docs/develop/dev-server#the-prefix-is-reserved-twice)を参照してください。 |
| `UPWIND_DEV_ADDRESS`                            | アダプターが `/__upwind` を予約できるよう、同じ方法で同じ期間だけこのサーバーのアドレスを設定します。                                                                                                         |
| `UPWIND_AUTH_SECRET`                            | プロジェクトに認証設定がある場合は `.upwind/auth/secret` のローカル鍵を設定します。[認証](/docs/storage/auth)を参照してください。                                                                             |
| `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN` | `--remote-ai` を使うときは、アプリの実行前に環境変数から取り除き、Workers AI への接続にだけ使います。                                                                                                         |

:::note[ストレージはシェルで設定します]
`upwind dev` は Next.js が `.env` ファイルを読む前にローカルストレージを起動します。そのため、ローカルリソースを設定する変数（`UPWIND_DURABLE_OBJECTS`、`UPWIND_AI_BINDINGS`、`UPWIND_CLOUDFLARE_WORKFLOWS`）は `.env` に書かず、シェルまたは `dev` スクリプトで設定してください。
:::

ストレージはオブジェクトです。`upwind dev` が動かす D1 データベース、KV 名前空間、R2 バケットには `@stayingupwind/sdk`（`import db from '@stayingupwind/sdk/db'`）からアクセスします。`process.env` には入りません。[ストレージ](/docs/storage/overview)を参照してください。

## ビルド時

`upwind build` はプロジェクト自身の `next build` を子プロセスとして実行します。子プロセスは `upwind build` の環境変数をすべて引き継ぎ、その中で Next.js が `.env`、`.env.local`、`.env.production`、`.env.production.local` を読み込みます。

変数をどこで読むかによって、ビルド時の扱いが変わります。

- **ブラウザー用コードの `NEXT_PUBLIC_*`** は、ブラウザーに送る JavaScript の中で実際の値に置き換わります。値はビルド時に固定され、後から変更するには再ビルドが必要です。
- **`next.config` の `env` キー**も同様にインライン展開されます。
- **ページのプリレンダリング中に読み取る変数**は、`generateStaticParams`、静的ページ、ビルド時に実行される `"use cache"` 関数などでビルド環境から取得され、その結果がプリレンダリング済み HTML に組み込まれます。
- **リクエスト時に読み取る変数**は組み込まれません。Cloudflare の Function ではデプロイのシークレットから取得します。[Cloudflare でのリクエスト時](#at-request-time-on-cloudflare)を参照してください。

`upwind build` は `next build` の子プロセスに次の変数を追加します。

| 変数                           | 値                                          | 理由                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`            | プロジェクトの `@stayingupwind/adapter`     | Next.js はこれを `adapterPath` のデフォルトとして読みます。環境に `NEXT_ADAPTER_PATH` があればそのまま維持し、`next.config` に `adapterPath` があればそちらを優先します。`.env` ファイルの `NEXT_ADAPTER_PATH` は上書きされます。Next.js が `.env` を読み込むときには、すでに子プロセスに値があるためです。 |
| `UPWIND_LOCAL_RESOURCES`       | `1`                                         | プロジェクトから `@stayingupwind/sdk` を参照できる場合だけ設定します。プリレンダリング中にローカルストレージを読めるようになります。                                                                                                                                                                        |
| `UPWIND_PROJECT_DIR`           | プロジェクトディレクトリー                  | 上と同じ条件で設定します。                                                                                                                                                                                                                                                                                  |
| `NODE_OPTIONS`                 | 既存の値の後ろに `--import <storage entry>` | 上と同じ条件で設定します。末尾に追加するので既存の `--max-old-space-size` などは残ります。Bun では変更せず、エントリーポイントはコマンドラインの `--preload` で渡します。                                                                                                                                   |
| `UPWIND_AUTH_SECRET`           | ローカル認証鍵                              | 認証設定がある場合のみ。実際の `AUTH_SECRET` があるビルドでは読みません。                                                                                                                                                                                                                                   |
| `UPWIND_CACHE_HOST_MODULE`     | `.upwind/deploy/` 配下のファイル            | すべての Function にランタイムキャッシュを指定します。                                                                                                                                                                                                                                                      |
| `UPWIND_WORKFLOW_WORLD_MODULE` | `upwind` に含まれるファイル                 | :badge[次のリリース]{tone="next"} [Workflow SDK](/docs/storage/workflow-sdk) が実行を保存する World を指定します。SDK を使わないアプリには組み込まれません。                                                                                                                                                |

次の 2 つの変数はビルドの動作を変えます。

- **`VERCEL`。** これが設定済みで `NEXT_ADAPTER_PATH` が未設定なら、`upwind build` はアダプターを指定せず、ストレージも提供しません。次のメッセージが出ます。``upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. …`` この場合は Vercel のビルドになります。[Vercel へのデプロイ](/docs/deploy/vercel)を参照してください。
- **`NEXT_DEPLOYMENT_ID`。** バンドルに書き込まれるデプロイ ID です。`dpl_…` の形式でないと `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got <value>` でビルドが失敗します。未設定ならアダプターが生成し、次の警告を出します。`@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_…. Assets will not carry a deployment id.` :badge[次のリリース]{tone="next"} `next.config` の `deploymentId` は `dpl_…` 形式でなくてもかまいません。Cloudflare 向けのビルドは、別の形式の ID の代わりにビルド固有の ID を使い、そのことを表示します。[Node.js 向けのビルド](/docs/deploy/node)は、`next.config` とこの変数のどちらで設定した ID も、Next.js が受け付ける形式ならそのまま使います。0.10.0 以前では、別の形式の `deploymentId` があると、上の 1 つ目のメッセージでビルドが失敗します。その場合は `deploymentId` を削除してください。

## Cloudflare でのリクエスト時

Function は Cloudflare Worker です。互換性フラグ `nodejs_compat` と互換性日付 `2026-09-15` で実行されます。この設定では Workers ランタイムが `process.env` に Worker の **テキストとシークレットのバインディング**だけを入れます。[ランタイム](/docs/develop/runtimes)を参照してください。

そのためリクエスト時の挙動は次のようになります。

- **`process.env.MY_SECRET` が使えます。** デプロイ時にアップロードしたすべてのシークレットが対象です。Node.js と同様、リクエスト処理の中で読み取ります。
- **`.env` ファイルは読みません。** プロジェクトの `.env` を置いたファイルシステムはありません。`.env.production` にしかない値を参照できるのはビルド時だけです。実行時にも必要なら `deploy.secrets` に追加してください。
- **`NEXT_PUBLIC_*` の値はすでにコードに入っています。** ブラウザー用コードにはビルド時に渡っています。リクエスト時にサーバーコードで読む場合はシークレットとしても渡してください。
- **`NODE_ENV` は `production` です。** 同じ名前のシークレットに別の値があっても変わりません。:badge[次のリリース]{tone="next"} ビルド時に値へ置き換わる `process.env.NODE_ENV` という式だけでなく、変数そのものも設定します。Durable Object クラスや Workflow クラスの Worker でも同じです。0.9.0 で決まるのは式だけなので、Better Auth のように別の書き方で変数を読むパッケージには値が見つからず、本番として動きません。
- **ストレージとサービスはバインディングです。** D1 データベース、KV 名前空間、R2 バケット、Durable Object 名前空間、サービスバインディングはいずれもオブジェクトなので `process.env` には現れません。名前で検索できる `@stayingupwind/sdk` を使って読み取ります。
- **`deploy.bindings` で指定したもの**は、代わりに `cloudflare:workers` から読み取ります。[コードからバインディングを読む](/docs/deploy/cloudflare#read-a-binding-in-your-code)を参照してください。

エッジランタイムのルート（`export const runtime = 'edge'`）では、初回読み込み時に Next.js がビルド時に記録した定数（ビルド ID や Server Actions の暗号鍵など）も `process.env` に設定され、同名のバインディングがあれば上書きされます。

## Cloudflare のシークレット

`upwind deploy` はデプロイのたびにシークレットを読み直し、同じデプロイの全 Function に同じシークレットを渡します。デプロイごとに各 Function が新しい Worker になるため、以前設定した値は引き継がれません。取得元は 2 つあります。

1. **各 `--env-file`** に含まれるすべての変数。後から指定したファイルの値が優先されます。
2. **`deploy.secrets` に列挙した各変数名。** CI ジョブでシークレットを扱うときのように、デプロイ自身の環境変数から読みます。環境変数がファイルより優先されます。

```jsonc title="upwind.jsonc"
{
  "deploy": {
    "secrets": ["AUTH_SECRET", "CRON_SECRET", "STRIPE_SECRET_KEY"],
  },
}
```

::::tabs
:::tab[環境変数から（CI）]
```sh
AUTH_SECRET=… CRON_SECRET=… STRIPE_SECRET_KEY=… pnpm exec upwind deploy
```
:::

:::tab[ファイルから]
```sh
pnpm exec upwind deploy --env-file .env.production.secrets
```
:::
::::

ファイルは Node.js 標準の `.env` パーサー（`util.parseEnv`）で解析します。各値は Cloudflare のシークレット（`secret_text`）としてアップロードするため、ダッシュボードにもデプロイの出力にも表示されません。

次の場合、アップロード前にデプロイが止まります。

| エラー                                                                                                                                                      | 条件                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `deploy.secrets names X, which neither the environment nor an --env-file sets; a Function deployed without it would fail on the first request that read it` | 列挙した変数の値がどこにも設定されていない。                                                         |
| `X is not a name a Worker's variable can have`                                                                                                              | 名前が規則に合わない。英数字と `_` を使い、英字か `_` で始まる 128 文字以内にします。                |
| `X is a Cloudflare credential, and a deploy never hands one to a Function — rename it if the application needs it`                                          | `CLOUDFLARE_*`、`CF_ACCOUNT_ID`、`CF_API_KEY`、`CF_API_TOKEN`、`CF_EMAIL` か、後述の名前を指定した。 |
| `X is a name the deployment binds for itself, so a secret cannot be called that`                                                                            | ホストが全 Function にバインドする名前、または `deploy.storage` のバインディング名と重複している。   |
| `X is over the 5120 bytes a Worker's variable may hold`                                                                                                     | 値が 5 KiB を超えている。                                                                            |
| `each Function would hold N variables and secrets, over the 128 a Worker may on Workers Paid`                                                               | 数が多すぎる。ホスト自身が 4 個、`deploy.storage` を指定した場合はさらに 1 個使います。              |

次の場合は警告が出ます。

- サインイン機能のあるプロジェクトで `AUTH_SECRET`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_SECRETS` のいずれにも値がない場合。
- cron ジョブを宣言したプロジェクトで `CRON_SECRET` に値がない場合。このときジョブは `Authorization` ヘッダーなしで送信されます。
- :badge[次のリリース]{tone="next"} cron ジョブを宣言したプロジェクトで、末尾に改行があるなど、`CRON_SECRET` の値がヘッダーでそのまま送れない場合。このときルートでの照合は一致しません。

Cloudflare の認証情報（`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_KEY`、`CLOUDFLARE_EMAIL`、`CLOUDFLARE_API_USER_SERVICE_KEY` と上記の `CF_` で始まる 4 つの名前）は、デプロイ処理が `upwind.config.ts` を読んだりビルドを実行したりする前に、[環境変数から取り除きます](/docs/deploy/cloudflare#what-happens-to-your-credentials)。:badge[次のリリース]{tone="next"} Cloudflare のツールが認証情報を読み取るその他の変数（`CF_PAGES_UPLOAD_JWT`、`CLOUDFLARE_ACCESS_CLIENT_ID`、`CLOUDFLARE_ACCESS_CLIENT_SECRET`、`CLOUDFLARE_API_HEADERS`、`CLOUDFLARE_CUSTOM_HEADERS`、`TUNNEL_MANAGEMENT_TOKEN`、`TUNNEL_TOKEN`、`WRANGLER_BASIN_SQL_AUTH_TOKEN`、`WRANGLER_CF_AUTHORIZATION_TOKEN`）も同様に取り除き、シークレットの名前としても使えません。CI では、[トークンのない環境でビルドする](/docs/deploy/ci#build-without-credentials-deploy-with-them)こともできます。

:::caution[新しい値を反映するには再デプロイが必要です]
シークレットはデプロイごとに設定されます。CI で値を変更しても `upwind deploy` を再実行するまで公開中のサイトには反映されません。
:::

## プレビュー時

`upwind preview` はデプロイとまったく同じように、環境変数から `deploy.secrets` に列挙した名前の値を読み、さらに各 `--env-file` を読みます。デプロイ時と同じ条件でエラーになります。手元のマシンの環境変数からプレビューの Function に渡るのは **これらのシークレットだけ**です。Function 用に `.env` ファイルは読みません。

そのため、アプリがリクエスト時に読む変数が欠けていればデプロイ前にプレビューでわかります。`.env` ファイルがビルドより新しい場合、プレビューはビルドが古いと知らせ、該当するファイル名を表示します。

## Node.js ターゲットの場合

`upwind start` は `--target=node` のビルド結果を通常の Node.js プロセスで配信します。

- **サーバーの環境変数**はシェルの環境変数に各 `--env-file` の内容を加えたものです。すでに環境にある変数がファイルより優先され、ファイル間では後から指定したものが優先されます。
- **`.env` ファイルは `.arkor/node/` の成果物にコピーされません。** `--env-file` で値を渡すか、`server.mjs` を実行するプロセスの環境変数に設定してください。
- **サーバーが読む変数**は `PORT`、`UPWIND_NODE_HOSTNAME`（デフォルト `0.0.0.0`）、`UPWIND_NODE_ORIGIN`、`UPWIND_NODE_CACHE_DIR`（デフォルト `.upwind/node-cache/`）、`UPWIND_NODE_KEEP_ALIVE_TIMEOUT` です。対応するフラグがあればそちらを優先します。

```sh
pnpm exec upwind start --env-file .env.production
```

[Node.js へのデプロイ](/docs/deploy/node)を参照してください。

## `CRON_SECRET`

cron ジョブはアプリのパスへの通常の `GET` リクエストなので、パスを知っていれば誰でも送信できます。ルートは `CRON_SECRET` で正規のジョブかどうかを見分けます。

```ts title="app/api/nightly/route.ts"
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  // シークレットがなければ `Bearer ${secret}` は誰でも送信できる `Bearer undefined` になってしまう
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  // … ジョブの処理
  return Response.json({ ok: true });
}
```

| 実行場所                 | 送信内容                                                                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `upwind deploy`          | `deploy.secrets` に `CRON_SECRET` を列挙して環境変数に値を設定するか、`--env-file` で設定すると `Authorization: Bearer <CRON_SECRET>` を送ります。`x-vercel-cron-schedule: <schedule>` と `user-agent: upwind-cron/1.0` も送ります。 |
| `upwind preview --crons` | プレビューのシークレットを使って上と同じ内容を送ります。`--crons` がなければジョブは実行されません。                                                                                                                                 |
| `upwind rollback`        | 戻し先のデプロイのジョブ用に、デプロイ時と同じ方法で `CRON_SECRET` を読みます。`deploy.secrets` に列挙されていれば環境変数から、それ以外は `--env-file` から読みます。                                                               |
| `upwind dev`             | cron ジョブを実行しません。ヘッダーを付けて自分でルートを呼び出してください。                                                                                                                                                        |

関数が `process.env.CRON_SECRET` を読むのはリクエスト時なので、`.env` に書くだけでは足りず、デプロイのシークレットとして渡す必要があります。設定の全手順は[定期実行](/docs/storage/scheduled-work)を参照してください。

## トラブルシューティング

:::details[ローカルでは設定済みの変数が本番で `undefined` になる]
`.env` ファイルにしかない可能性があります。Function は `.env` を読みません。`deploy.secrets` に名前を追加し、環境変数または `--env-file` から `upwind deploy` に値を渡してください。Function にシークレットだけを渡す `upwind preview` で確認できます。
:::

:::details[`NEXT_PUBLIC_*` の値を変更しても古いままになる]
ブラウザー用コードにはビルド時の値が書き込まれています。もう一度ビルドしてデプロイしてください。
:::

:::details[`.env` の `UPWIND_DURABLE_OBJECTS` が効かない]
Next.js が `.env` を読む前にローカルリソースが起動します。シェルか `dev` スクリプトで設定してください。
:::

:::details[`process.env.UPWIND_D1` が undefined になる]
ストレージはバインディングです。`import db from '@stayingupwind/sdk/db'` または `d1('UPWIND_D1')` を使ってください。
:::

## 関連ページ

::::cards
:::card{title="環境変数リファレンス" href="/docs/reference/environment-variables"}
Upwind が読み取り、設定するすべての変数を一覧にまとめました。
:::

:::card{title="プロジェクトの設定" href="/docs/develop/configuration"}
`deploy.secrets` などの設定を書く場所を説明します。
:::

:::card{title="Cloudflare へのデプロイ" href="/docs/deploy/cloudflare"}
シークレットを渡して `upwind deploy` を実行します。
:::

:::card{title="定期実行" href="/docs/storage/scheduled-work"}
cron 用のルートと `CRON_SECRET` を説明します。
:::
::::
