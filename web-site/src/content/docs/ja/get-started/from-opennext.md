---
title: OpenNext から移行する
description: Next.js アプリを `@opennextjs/cloudflare` から Upwind に移す方法です。事前に確認すること、`getCloudflareContext()` の置き換え、KV・R2・D1 のデータの扱い、現在のデプロイを動かしたまま試す手順を説明します。
sidebar: OpenNext から移行
---

`getCloudflareContext()` を使うアプリも移行できますが、呼び出しを 1 つずつ置き換える必要があります。また、**既存の KV、R2、D1 のデータは自動では引き継がれません**。このページでは、移行すべきかを判断し、OpenNext のデプロイを動かしたままブランチで試す方法を説明します。

## 先に確認すること

次のどれかに当てはまる場合は、当面 OpenNext を使い続けてください。

| アプリの状況                                                             | 理由                                                                                                                                                                                                              |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js が 16.2 より古い                                                 | Upwind の対応範囲は `>=16.2.0 <17` です。先に OpenNext のまま、独立した変更として Next.js を更新してください                                                                                                      |
| 既存の KV 名前空間、R2 バケット、D1 データベースを使い続ける必要がある   | `upwind deploy` は空のストアを新しく作ります。データは自分でコピーする必要があります                                                                                                                              |
| 独自の Durable Objects や Workflows を定義している、または Queues を使う | `upwind deploy` はまだこれらをデプロイできません。別の Worker が持つ Durable Object はバインドできます。[アカウントにある既存のリソース](/docs/deploy/cloudflare#resources-already-on-your-account)をご覧ください |
| Workers Free で動かしている                                              | `upwind deploy` は [Workers Paid](/docs/deploy/cloudflare#before-you-begin) を前提にしています                                                                                                                    |

ほかの選択肢も含めた比較は [Upwind、OpenNext、vinext の比較](/docs/resources/comparison)にあります。

## 変更点を確認する

アプリのディレクトリーで実行します。

```sh
npx upwind@latest migrate --dry-run
```

何も書き込みません。`getCloudflareContext` を呼び出すファイルを一覧にし、Wrangler の設定にある各バインディングを ready、manual、unsupported、not needed に分類して、各ファイルの変更内容を表示します。:badge[次のリリース]{tone="next"} OpenNext を実行したままのスクリプト（多くは `preview` と `deploy`）と、その置き換え方も示します。

:::caution[0.8.0 までは、従わないほうがよい提案が 2 つあります]
- `getCloudflareContext()` を `import { env } from 'cloudflare:workers'` に置き換えるよう提案します。Next.js のルートの先頭にこのインポートを書くと、ビルドに失敗します。[後述](#replace-getcloudflarecontext)のとおり SDK を使ってください。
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

2026-12-24 に、`@opennextjs/cloudflare` 1.21.2 から Upwind 0.7.0 へ、Next.js 16.5.3 でこの変更を実際に行いました。`upwind preview` ではカウントが増え、`upwind dev` でもルートが応答しました。0.8.0 では `upwind preview` だけを再確認し、結果は同じでした。確認したのは KV だけで、デプロイは行っていません。

| OpenNext の場合                    | Upwind の場合                                                                                                                                                                                       |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| KV 名前空間の `env.MY_KV`          | `import kv from '@stayingupwind/sdk/kv'`（[KV](/docs/storage/kv)）                                                                                                                                  |
| D1 データベースの `env.DB`         | `import db from '@stayingupwind/sdk/db'`（[データベース](/docs/storage/database)）                                                                                                                  |
| R2 バケットの `env.BUCKET`         | `import blob from '@stayingupwind/sdk/blob'`（[Blob](/docs/storage/blob)）                                                                                                                          |
| 変数やシークレットの `env.API_KEY` | `process.env.API_KEY`。シークレットの名前は `deploy.secrets` に書きます（[環境変数](/docs/develop/environment-variables)）                                                                          |
| そのほかのバインディング           | `deploy.bindings` に書き、[コードから読み取る](/docs/deploy/cloudflare#read-them-in-your-code)。対象は Hyperdrive、別の Worker、別の Worker の Durable Object、Secrets Store のシークレット、Images |
| `ctx.waitUntil(work)`              | Next.js 自身の `after(() => work)`（`next/server`）                                                                                                                                                 |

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
