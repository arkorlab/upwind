---
title: OpenNext から移行する
description: Next.js アプリを `@opennextjs/cloudflare` から Upwind に移す方法です。事前に確認すること、`getCloudflareContext()` の置き換え、KV・R2・D1 のデータの扱い、現在のデプロイを動かしたまま試す手順を説明します。
sidebar: OpenNext から移行
---

OpenNext のデプロイを動かしたまま、ブランチで Upwind に移行できます。変更が必要な箇所は `upwind migrate` が見つけ、`getCloudflareContext()` の呼び出しは SDK に置き換えます。**KV、R2、D1 のデータは、新しいストアへ自分でコピーします**。

## 先に確認すること

次に当てはまるものがあれば、移行の前に対応してください。

| アプリの状況                                            | 対応                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js が 16.2 より古い                                | 先に OpenNext のまま、独立した変更として Next.js を更新してください。Upwind の対応範囲は `>=16.2.0 <17` です                                                                                                                                                                                                                                                                                 |
| KV 名前空間、R2 バケット、D1 データベースにデータがある | `upwind deploy` は空のストアを新しく作るので、データのコピーを計画してください。既存のものを使い続ける必要がある場合は、OpenNext を使い続けてください                                                                                                                                                                                                                                        |
| 独自の Durable Objects を定義している                   | :badge[次のリリース]{tone="next"} `upwind deploy` は、クラスを新しい空の名前空間とともに[デプロイします](/docs/storage/durable-objects#deploy-with-upwind-deploy)。0.9.0 まではデプロイできません。今あるデータを残すには、クラスを専用の Worker に置いたままバインドしてください。[アカウントにある既存のリソース](/docs/deploy/cloudflare#resources-already-on-your-account)をご覧ください |
| 独自の Workflows を定義している、または Queues を使う   | 当面は OpenNext を使い続けてください。`upwind deploy` はまだこれらをデプロイできません                                                                                                                                                                                                                                                                                                       |
| Workers Free で動かしている                             | `upwind deploy` が前提とする [Workers Paid](/docs/deploy/cloudflare#before-you-begin) に変更してください                                                                                                                                                                                                                                                                                     |

ほかの選択肢も含めた比較は [Upwind、OpenNext、vinext の比較](/docs/resources/comparison)にあります。

## 変更点を確認する

アプリのディレクトリーで実行します。

```sh
npx upwind@latest migrate --dry-run
```

何も書き込みません。`getCloudflareContext` を呼び出すファイルを一覧にし、Wrangler の設定にある各バインディングを ready、manual、unsupported、not needed に分類して、各ファイルの変更内容を表示します。0.9.0 以降は、OpenNext を実行したままのスクリプト（多くは `preview` と `deploy`）と、その置き換え方も示します。

:::caution[0.8.0 までは、従わないほうがよい提案が 2 つあります]
- `getCloudflareContext()` を `import { env } from 'cloudflare:workers'` に置き換えるよう提案します。Next.js のルートでこのインポートを使うと、ビルドに失敗します。[後述](#replace-getcloudflarecontext)のとおり SDK を使ってください。
- `WORKER_SELF_REFERENCE` を `deploy.bindings` に残すよう提案します。これは OpenNext 自身のバインディングで、Upwind は使いません。
:::

## 変更する

::::steps
1. ブランチで作業する

   OpenNext のデプロイ元になっているブランチは変更しません。

2. `migrate` が書き込める変更を適用する

   ```sh
   npx upwind@latest migrate --apply
   ```

   `package.json`、安全に変更できる場合の `next.config`、`.gitignore` を編集します。その後、パッケージマネージャーでインストールしてください。

3. ストアに名前を付ける

   ```ts title="upwind.config.ts"
   export default {
     deploy: {
       name: 'shop',
       storage: { HITS: 'kv' },
     },
   };
   ```

   Upwind の Worker には、この名前をもとに `shop-edge` や `shop-cache` などの名前が付きます。OpenNext の Worker と区別できる `name` を選んでください。

4. `getCloudflareContext()` を置き換える

   `@stayingupwind/sdk` を `upwind` と同じバージョンでインストールし、[後述](#replace-getcloudflarecontext)のとおり各呼び出しを変更します。

5. OpenNext だけが使っていたものを取り除く

   `open-next.config.ts`、`next.config` の `initOpenNextCloudflareForDev()` の呼び出し、`opennextjs-cloudflare` のスクリプト、`@opennextjs/cloudflare` の依存関係を削除します。`wrangler.jsonc` は、記載されているものをすべて移し終えるまで残してください。
::::

## `getCloudflareContext()` を置き換える

```diff title="app/api/hits/route.ts"
-import { getCloudflareContext } from '@opennextjs/cloudflare';
+import kv from '@stayingupwind/sdk/kv';

 export async function GET() {
-  const { env } = getCloudflareContext();
-  const hits = Number((await env.HITS.get('hits')) ?? 0) + 1;
-  await env.HITS.put('hits', String(hits));
+  const hits = Number((await kv.get('hits')) ?? 0) + 1;
+  await kv.put('hits', String(hits));
   return Response.json({ hits });
 }
```

Next.js 16.5.3 で、`@opennextjs/cloudflare` 1.21.2 から Upwind 0.8.0 へこの変更を実際に行い、`upwind preview` でカウントが増えることを確認しました。

| OpenNext の場合                    | Upwind の場合                                                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| KV 名前空間の `env.MY_KV`          | `import kv from '@stayingupwind/sdk/kv'`（[KV](/docs/storage/kv)）                                                         |
| D1 データベースの `env.DB`         | `import db from '@stayingupwind/sdk/db'`（[データベース](/docs/storage/database)）                                         |
| R2 バケットの `env.BUCKET`         | `import blob from '@stayingupwind/sdk/blob'`（[Blob](/docs/storage/blob)）                                                 |
| 変数やシークレットの `env.API_KEY` | `process.env.API_KEY`。シークレットの名前は `deploy.secrets` に書きます（[環境変数](/docs/develop/environment-variables)） |
| `ctx.waitUntil(work)`              | Next.js 自身の `after(() => work)`（`next/server`）                                                                        |

同じ種類のストアが複数ある場合は、`import { kv } from '@stayingupwind/sdk/kv'` を使い、`kv('HITS')` のように名前で指定します。**これはデプロイ先と `upwind preview` では動きますが、開発中は動きません。** `upwind dev` と `upwind build` が用意するストアは種類ごとに 1 つで、名前も決まっているため、そこでは `kv('HITS')` は `undefined` になります。KV 名前空間、データベース、バケットのどれかを 2 つ以上使っているアプリでは、移行する前に [1 つのプロジェクトで 2 つのデータベースを使う](/docs/storage/overview#two-databases-in-one-project)を確認してください。

## 切り替える前に確認する

1. `build` スクリプトを実行し、続けて `upwind preview --check` を実行します。ビルドに含まれるプリレンダリング済みのルート、ファイル、Function のすべてに手元でリクエストを送り、1 つでも失敗すれば終了コード 1 を返します。
2. `upwind preview` を起動し、変更したルートを開きます。プレビューのストレージは空の状態から始まります。HTTP 200 だけでは、正しいデータを読み取れたとは判断できません。
3. `upwind deploy --dry-run` を実行し、デプロイで何が作られるかを確認します。アプリはビルドしますが、アカウントは変更しません。
4. デプロイし、表示された `workers.dev` のアドレスで確認します。ドメインは OpenNext の Worker を指したままです。
5. 必要なデータをコピーします。その後、[カスタムドメイン](/docs/deploy/cloudflare#custom-domains)の手順でドメインを移します。

元に戻すには、ドメインを再び OpenNext の Worker に向けます。切り替え後に新しいストアへ書き込んだデータは、元のストアには入っていません。

## 関連ページ

::::cards
:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
必要なトークン、設定、アカウントに作られるものを説明します。
:::

:::card{title="ストレージとサービス" href="/docs/storage/overview"}
手元とデプロイ先で、SDK がストアを見つける仕組みを説明します。
:::

:::card{title="トラブルシューティング" href="/docs/resources/troubleshooting"}
すべてのエラーメッセージと、その原因と対処方法です。
:::
::::
