---
title: Vercel にデプロイする
description: Upwind プロジェクトを引き続き Vercel にデプロイする方法を紹介します。`VERCEL` 設定時の `upwind build` の動作、`next.config` で変更する 1 か所、Vercel では使えない Upwind の機能を説明します。
sidebar: Vercel
---

Upwind プロジェクトは Next.js プロジェクトなので、他の Next.js アプリと同じように Vercel にデプロイできます。ポイントは 2 つです。`upwind build` は Vercel 上での実行を検知するとビルドを Next.js に任せます。`next.config` では Vercel 以外でのみアダプターを指定します。このページでは、Vercel だけにデプロイする場合と、同じリポジトリーから Vercel と Cloudflare の両方にデプロイする場合を扱います。

## 始める前に

- **Vercel 上の Upwind プロジェクト**で、Vercel の Next.js フレームワークプリセットを使います。
- **利用中の Upwind の機能を確認してください**。Vercel では Upwind のストレージ、Durable Objects などの Cloudflare の機能は使えません。利用を前提にする前に [Vercel では使えない機能](#what-a-vercel-deployment-does-not-have) を確認してください。

## Vercel での `upwind build` の動作

Vercel はビルド時に環境変数 `VERCEL` を設定します。`VERCEL` の値が空でなく、`NEXT_ADAPTER_PATH` が未設定なら、`upwind build` は次のように動きます。

- **アダプターを指定しません**。`NEXT_ADAPTER_PATH` を空にしてプロジェクトの `next build` を実行するので、`.env` ファイルでもアダプターを指定できません。
- **ストレージを公開しません**。ビルド時のプリレンダリングで読み取れるバインディングはありません。
- **認証の準備は行います**。`@stayingupwind/auth` でユーザーがサインインするプロジェクトでは、どこでビルドしても同じアプリになるよう、Next.js が `app` を読み込む前にルートを書き出します。
- :badge[次のリリース]{tone="next"} **Vercel プロジェクトの Node.js で動きます**。22 でもかまいません。0.9.0 は、24.10 より古い Node.js では停止します。[`package.json` で 24.x を指定してください](/docs/resources/troubleshooting#nodejs-is-too-old)。
- **次の 1 行を出力**して、この動作を知らせます。

```text nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

ビルド時にアダプターを指定すると、デプロイをそのアダプターに任せることになります。Vercel ではデプロイを担うのは Vercel 自身で、`.arkor/` を読みません。しかもアダプターを指定すると、`next build` が Vercel のビルドに必要なファイルトレースを書き出さなくなります。Next.js 16.3 と 16.4.5 ではアダプターを指定すると `.next/` に `next-server.js.nft.json` と `next-minimal-server.js.nft.json` が生成されず、指定しなければ生成されます。

## `next.config` に条件を付ける

**`next.config` で指定したアダプターは、環境変数の設定より優先されます**。Vercel 上で `upwind build` が何も指定しない場合も同様です。`create-upwind` は次のように無条件でアダプターを指定します。

```ts title="next.config.ts"
const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};
```

これでは Vercel 上でも Upwind 用バンドルが生成され、Vercel にデプロイできません。`VERCEL` が未設定のときだけアダプターを指定します。

```ts title="next.config.ts" {5,8-10}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== '';

const config: NextConfig = {
  ...(onVercel
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
};

export default config;
```

他のオプションは同じオブジェクト内にそのまま残します。これで `build` スクリプトは両方で `upwind build` のまま使えます。手元や Cloudflare では Upwind 用バンドルをビルドし、Vercel では通常の `next build` を実行します。

:::prompt{title="この Upwind プロジェクトを Vercel にデプロイできるようにする" description="プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
この Upwind プロジェクトが Vercel 上では通常の Next.js デプロイ用にビルドされるようにしてください。他の環境でのビルド方法は変えないでください。

1. `next.config.ts`（または `next.config.mjs` か `next.config.js`）を開き、`adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter')` を探してください。
2. 設定の前に `const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== '';` を追加し、`adapterPath` の行を `...(onVercel ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),` に置き換えて条件を付けてください。他のすべてのオプションと既存のインポートは残してください。
3. package.json の `build` スクリプトは `upwind build` のままにしてください。
4. `@stayingupwind/sdk` とそのサブパス（`db`、`d1`、`kv`、`blob`、`ai`、`durableObject`）および `@stayingupwind/auth` からのインポートを検索し、利用しているファイルをすべて一覧にしてください。Vercel ではストレージが公開されず、こうした呼び出しが失敗します。変更を加えずに報告してください。
5. まずビルドスクリプトを通常どおり実行し、`.arkor/bundle.json` が書き出されることを確認してください。次に環境変数 `VERCEL=1` を設定して実行し、`upwind: VERCEL is set, so this command names no adapter…` が表示され、ビルドが成功して `.next/next-server.js.nft.json` が生成されることを確認してください。

依頼がない限り vercel.json は追加しないでください。next.config の差分と手順 4 の一覧を報告してください。
:::

## デプロイする

`next.config` に条件を付けたら、通常の Next.js アプリと同じように、Vercel でリポジトリーを接続するか `vercel deploy` を実行してデプロイします。`@stayingupwind/auth` を使うプロジェクトでビルド前にルートが書き出されるように、`build` スクリプトは `upwind build` のまま Vercel に実行させます。

プッシュ前にローカルで結果を確認できます。

```sh
VERCEL=1 pnpm build
```

ビルド時に先ほどの 1 行が表示され、`.next/` に Vercel 用のファイルトレースが生成されます。

## Vercel 上でバンドルを生成したい場合

明示的に指定すれば `NEXT_ADAPTER_PATH` が優先されます。Vercel のビルドマシン上で Upwind 用バンドルを生成するのが目的のジョブでは、環境変数でアダプターを指定します。

```sh
NEXT_ADAPTER_PATH="$(node -p "require.resolve('@stayingupwind/adapter')")" pnpm build
```

`NEXT_ADAPTER_PATH` に空でない値を設定すると、`upwind build` は Vercel 以外と同じように動きます。

## 1 つのリポジトリーから Vercel と Cloudflare にデプロイする

両方にデプロイするために必要なコード変更は、`next.config` に条件を付けることだけです。その後は各プラットフォームがそれぞれの設定を読み取ります。

|                 | Vercel                                                                                          | Upwind（Cloudflare などのホスト）                                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルド          | `upwind build` → 通常の `next build`                                                            | `upwind build` → `.arkor/` に Upwind 用バンドルを生成                                                                                                                                                                         |
| デプロイ        | Vercel                                                                                          | [`upwind deploy`](/docs/deploy/cloudflare) または [その他のホスト](/docs/deploy/other-hosts)                                                                                                                                  |
| cron ジョブ     | `vercel.json` の `crons`                                                                        | `upwind.config.ts`、`upwind.jsonc`、`upwind.json` のいずれかの `crons`。どれもなければ `vercel.json` の設定                                                                                                                   |
| cron リクエスト | 指定パスへの `GET`。`CRON_SECRET` が設定されていれば `Authorization: Bearer <CRON_SECRET>` 付き | `upwind deploy` では Vercel と同様、指定パスに `GET` を送信。デプロイのシークレットに `CRON_SECRET` があれば同じ `Authorization` ヘッダーが付くため、1 つのルートで両方に対応できます。他のホストでは送信方法はホスト次第です |
| 時間の制限      | ルートの `maxDuration`                                                                          | リクエストの長さに制限なし。`maxDuration` は[適用されません](/docs/develop/runtimes#time-limits-and-regions)                                                                                                                  |
| ストレージ      | 公開されません                                                                                  | すべての Function にバインドされます                                                                                                                                                                                          |

`upwind deploy` は独自にデプロイをビルドするため、`VERCEL` の値にかかわらず常にアダプターを指定します。

### 両方で cron ジョブを使う

Upwind は `upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` の順で**最初に見つかったファイル**から cron ジョブを読みます。`vercel.json` から読むのは `crons` だけです。したがって、次のように設定します。

- **Upwind の設定ファイルがない場合**は、`vercel.json` に一度だけ宣言します。Vercel と Upwind の両方が読み取ります。
- **Upwind の設定ファイルがある場合**（`deploy` の設定などに必要）は、Upwind が `vercel.json` を読まなくなるので、両方のファイルに宣言します。

```json title="vercel.json"
{
  "crons": [{ "path": "/api/cron/digest", "schedule": "0 9 * * 1" }]
}
```

```ts title="upwind.config.ts"
export default {
  crons: [{ path: '/api/cron/digest', schedule: '0 9 * * 1' }],
};
```

どちらも同じ 5 フィールドの書式で、スケジュールを UTC として読み取ります。[スケジュール実行](/docs/storage/scheduled-work) を参照してください。

## Vercel では使えない機能

Vercel では Upwind のアダプターは動かず、アプリの配信にも Upwind ランタイムを使いません。したがって、次の機能は利用できません。

- **ストレージ**。`@stayingupwind/sdk` の `db`、`kv`、`blob`、`ai`、`durableObject` は接続先が見つからず、`` `db` found no storage published in this run, so there is no D1 database to reach: … `` などの例外を投げます。`d1('DB')` や `kv('SESSIONS')` のように名前で検索した場合は `undefined` を返します。手元の `upwind dev` では動くため、見落としがちな点です。[ストレージ](/docs/storage/overview) を参照してください。
- **認証の既定の設定**。`@stayingupwind/auth` は既定で「デプロイで公開された唯一の D1 データベース」にユーザーを保存しますが、Vercel にはそれがありません。Vercel の関数から接続できるデータベースを `database` に指定してください。デプロイには自分の署名鍵が必要です。Vercel の環境変数に `AUTH_SECRET` を設定してください。[認証](/docs/storage/auth) を参照してください。
- **Cloudflare の機能**。[Durable Objects](/docs/storage/durable-objects)、[Containers](/docs/storage/containers)、[Workers AI](/docs/storage/ai)、Cloudflare [Workflows](/docs/storage/workflows)、[サービスバインディング](/docs/storage/services)。
- **Upwind の配信機能**。エッジ、ランタイムキャッシュ、[ルートゲート](/docs/develop/route-gates)、[Go](/docs/develop/go) のルートハンドラー、[Go プロキシー](/docs/develop/go-proxy) です。代わりに Vercel のルーティングとキャッシュでアプリを配信します。
- **Upwind 設定の `deploy` セクション**。これを読み取るのは `upwind deploy` だけです。

ページ、ルートハンドラー、Server Actions、`proxy.ts`、ISR など、Next.js のコードは Upwind を使っていないときと同様に Vercel が実行します。デプロイ先にかかわらず、手元では引き続き `upwind dev` を使えます。

## トラブルシューティング

| 症状                                                                    | 原因と対処法                                                                                                                                           |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `VERCEL=1 pnpm build` で `.next/next-server.js.nft.json` が生成されない | `next.config` でアダプターを無条件に指定しているため、Upwind 用のビルドになっています。[条件を付けてください](#make-nextconfig-conditional)。          |
| ビルドログに `VERCEL is set…` の行がない                                | Vercel が `build` スクリプトを使わず `next build` を直接実行したか、プロジェクトの環境変数に `NEXT_ADAPTER_PATH` が設定されています。                  |
| `upwind 0.9.0 runs on Node.js 24.10 and later…`                         | Vercel プロジェクトが古い Node.js でビルドしています。[`package.json` で 24.x を指定してください](/docs/resources/troubleshooting#nodejs-is-too-old)。 |
| Vercel で `` `db` found no storage published in this run… ``            | Vercel に Upwind のストレージはありません。独自のデータベースクライアントを使ってください。                                                            |
| Vercel でサインインすると 500 が返る                                    | `AUTH_SECRET` を設定し、認証設定で `database` を指定してください。                                                                                     |
| cron ジョブが Cloudflare と Vercel の片方でしか動かない                 | `vercel.json` と Upwind の設定ファイルの両方に宣言してください。                                                                                       |

## 関連ページ

::::cards
:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
同じリポジトリーから自分の Cloudflare アカウントにデプロイします。
:::

:::card{title="設定" href="/docs/develop/configuration"}
`next.config`、`adapterPath`、Upwind の設定ファイルを説明します。
:::

:::card{title="既存のアプリに Upwind を追加する" href="/docs/get-started/existing-app"}
デプロイ済みのプロジェクトに Upwind を組み込みます。
:::
::::
