---
title: OpenNext から移行する
description: Next.js アプリを `@opennextjs/cloudflare` から Upwind に移す方法です。事前に確認すること、`getCloudflareContext()` の置き換え、KV・R2・D1 のデータの扱い、現在のデプロイを動かしたまま試す手順を説明します。
sidebar: OpenNext から移行
---

OpenNext のデプロイを動かしたまま、ブランチで Upwind に移行できます。アプリ自身の `next build` を使う点は同じで、変わるのはその先です。OpenNext は出力を後から変換しますが、Upwind は Next.js から直接受け取ります。

- **より Next.js に近い動作をします。** Next.js 自身のデプロイ用テストのうち `next start` が合格する 4,778 件で、Upwind の失敗は 20 件、OpenNext 1.21.2 は [948 件](/docs/resources/comparison#nextjss-own-tests)です。OpenNext の失敗の約半分は、Edge のルートを含むアプリのものです。OpenNext は Edge ランタイムにまだ対応しておらず、ルートが 1 つあるとアプリ全体のビルドが止まります。少なくとも 293 件は、そのルートを Node.js で動かせば合格します。どちらもローカル環境での結果で、Upwind はこのテストを使って開発しています。
- **ビルドは半分以下の時間で終わります。** 試したどのアプリでも、OpenNext は Upwind の 2.3〜3.3 倍の時間がかかりました。小さなアプリでは、[OpenNext の 14.1 秒に対して 4.3 秒](/docs/resources/comparison#build-time-and-upload-size)です。
- **新しいデプロイは、確認に通ってから切り替わります。** `upwind rollback` で以前のデプロイに戻せます。

変更が必要な箇所は `upwind migrate` が見つけ、`getCloudflareContext()` の呼び出しは SDK に置き換えます。引き継ぎたいデータは自分でコピーします。

## 先に確認すること

| アプリの状況                                            | 対応                                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js が 16.2 より古い                                | 先に OpenNext のまま、独立した変更として Next.js を更新してください。Upwind の対応範囲は `>=16.2.0 <17` です                                                                                                                          |
| KV 名前空間、R2 バケット、D1 データベースにデータがある | `upwind deploy` が作るストアに[コピーします](#copy-your-data)。今の場所に置いたまま使う場合は、そのストアをバインドした Worker から [Service Binding](/docs/deploy/cloudflare#resources-already-on-your-account) でアプリに応答します |
| 独自の Durable Objects を定義している                   | クラスを専用の Worker としてデプロイし、[`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account) でバインドします                                                                                               |
| Queues や Cloudflare Workflows を使っている             | 専用の Worker に残し、アプリから Service Binding で呼び出します                                                                                                                                                                       |
| Workers Free で動かしている                             | `upwind deploy` が前提とする [Workers Paid](/docs/deploy/cloudflare#before-you-begin)（月 5 ドルから）に変更してください                                                                                                              |

## 変更点を確認する

アプリのディレクトリーで実行します。

```sh
npx upwind@latest migrate --dry-run
```

何も書き込みません。`getCloudflareContext` を呼び出すファイルを一覧にし、Wrangler の設定にある各バインディングを ready、manual、unsupported、not needed に分類して、各ファイルの変更内容を表示します。OpenNext を実行したままのスクリプト（多くは `preview` と `deploy`）と、その置き換え方も示します。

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

Next.js 16.5.3 で、`@opennextjs/cloudflare` 1.21.2 から Upwind 0.9.0 へこの変更を実際に行い、`upwind preview` でカウントが増えることを確認しました。

| OpenNext の場合                    | Upwind の場合                                                                                                                                      |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| KV 名前空間の `env.MY_KV`          | `import kv from '@stayingupwind/sdk/kv'`（[KV](/docs/storage/kv)）                                                                                 |
| D1 データベースの `env.DB`         | `import db from '@stayingupwind/sdk/db'`（[データベース](/docs/storage/database)）                                                                 |
| R2 バケットの `env.BUCKET`         | `import blob from '@stayingupwind/sdk/blob'`（[Blob](/docs/storage/blob)）                                                                         |
| 変数やシークレットの `env.API_KEY` | `process.env.API_KEY`。シークレットの名前は `deploy.secrets` に書きます（[環境変数](/docs/develop/environment-variables)）                         |
| `env` にあるその他のバインディング | 同じ `env`。バインディングは `deploy.bindings` に書きます（[コードからバインディングを読む](/docs/deploy/cloudflare#read-a-binding-in-your-code)） |
| `ctx.waitUntil(work)`              | Next.js 自身の `after(() => work)`（`next/server`）                                                                                                |

同じ種類のストアが複数ある場合は、`import { kv } from '@stayingupwind/sdk/kv'` を使い、`kv('HITS')` のように名前で指定します。**これはデプロイ先と `upwind preview` では動きますが、開発中は動きません。** `upwind dev` と `upwind build` が用意するストアは種類ごとに 1 つで、名前も決まっているため、そこでは `kv('HITS')` は `undefined` になります。KV 名前空間、データベース、バケットのどれかを 2 つ以上使っているアプリでは、移行する前に [1 つのプロジェクトで 2 つのデータベースを使う](/docs/storage/overview#two-databases-in-one-project)を確認してください。

## 切り替える前に確認する

1. `build` スクリプトを実行してから `upwind preview --check` を実行します。ビルドのプリレンダリング済みルート、ファイル、Function のすべてに手元でリクエストし、1 つでも失敗すると終了コード 1 で終了します。
2. `upwind preview` を起動し、変更したルートを開きます。プレビューのストレージは空の状態で始まります。
3. `upwind deploy --dry-run` を実行し、デプロイで何が作られるかを確認します。アプリをビルドしますが、アカウントは変更しません。
4. デプロイし、表示された `workers.dev` のアドレスで確認します。ドメインはまだ OpenNext の Worker を指しています。
5. [データをコピーし](#copy-your-data)、[カスタムドメイン](/docs/deploy/cloudflare#custom-domains)の手順でドメインを切り替えます。

元に戻すには、ドメインを再び OpenNext の Worker に向けます。切り替え後に新しいストアへ書き込まれたデータは、以前のストアにはありません。

## データをコピーする

`deploy.storage` に書いたストアは、最初の `upwind deploy` が空の状態で作り、その後のデプロイもすべて同じストアを使います。コピーは、OpenNext のアプリへの書き込みを止めている間に 1 回行ってください。`shop` という名前のプロジェクトの場合は次のとおりです。

| `deploy.storage` の指定 | アカウントでの名前    | コピーの方法                                                                                                                                                                   |
| ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DB: 'd1'`              | `shop-d1-db`          | 次の 2 つのコマンド                                                                                                                                                            |
| `HITS: 'kv'`            | `upwind:shop:kv:HITS` | Wrangler の [`kv key list` と `kv bulk get`](https://developers.cloudflare.com/kv/reference/kv-commands/) で以前の名前空間を読み、`kv bulk put` で新しい名前空間に書き込みます |
| `UPLOADS: 'r2'`         | `shop-r2-uploads`     | Cloudflare ダッシュボードの [Super Slurper](https://developers.cloudflare.com/r2/data-migration/super-slurper/) で、R2 バケットから別の R2 バケットへコピーします              |

D1 は、以前のデータベースをファイルに書き出し、そのファイルを新しいデータベースで実行します。

```sh
npx wrangler d1 export old-db --remote --output=./old-db.sql
npx wrangler d1 execute shop-d1-db --remote --file=./old-db.sql
```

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
