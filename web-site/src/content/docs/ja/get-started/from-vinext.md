---
title: vinext から移行する
description: Next.js アプリを vinext から Upwind に移す方法です。アプリ自身の `next build` に戻す手順、`cloudflare:workers` のバインディングと `cloudflare.config.ts` の置き換え、vinext のデプロイを動かしたまま試す手順を説明します。
sidebar: vinext から移行
---

vinext のデプロイを動かしたまま、ブランチで Upwind に移行できます。ページのコードは変わりません。変わるのはビルドです。vinext は Next.js の API を Vite 上で再実装していますが、Upwind では Next.js 自身がアプリをビルドします。

- **Next.js のとおりに動きます。** Upwind は Next.js 自身のデプロイ用テストで 1 件も失敗しません。vinext 1.4.9 の失敗は [1,147 件](/docs/resources/comparison#nextjss-own-tests)で、Cache Components とプリフェッチに関するものが多くあります。
- **ビルドが速くなります。** 同じアプリのクリーンビルドは、[vinext の 4.4 秒に対して 2.9 秒](/docs/resources/comparison#build-time-and-upload-size)でした。
- **Partial Prerendering のシェルをビルド時に作ります。** 静的シェルは一度だけ作られ、ストレージから配信されます。vinext は[リクエストのたびにレンダリングします](/docs/resources/comparison#cache-components)。
- **新しいデプロイは、確認に通ってから切り替わります。** `upwind rollback` で以前のデプロイに戻せます。

## まず試す

`package.json` に `next` があれば、アプリが Upwind で動くかどうかを 1 つのコマンドで確かめられます。`vinext init` で設定したアプリには `next` が残っています。

```sh
npx upwind@latest try
```

一時的なコピーをビルドして確認し、アプリは変更しません。vinext はインストールしたままで構いません。Next.js 16.5.3 のアプリで `vinext init` の直後に実行したところ、ビルドのルート、ファイル、Function への 58 件のリクエストすべてに正しく応答しました。

`create-vinext-app` で作ったアプリには、まだ `next` がありません。ブランチで次の手順の 1 と 2 を行い、コミットしてから `upwind try` を実行してください。

## 変更する

::::steps
1. Next.js がなければ追加する

   ```sh
   npm install next@16
   ```

   Upwind の対応範囲は Next.js `>=16.2.0 <17` です。

2. スクリプトを Next.js に戻す

   ```diff title="package.json"
    "scripts": {
   -  "dev": "vite dev",
   -  "build": "vite build",
   -  "start": "vite preview",
   -  "deploy": "vinext-cloudflare deploy"
   +  "dev": "next dev",
   +  "build": "next build"
    }
   ```

   `vinext init` は `dev` と `build` を変更せず、`dev:vinext`、`build:vinext`、`start:vinext`、`deploy:vinext` を追加します。この 4 つは手順 5 で削除します。

3. `migrate` が書き込める変更を適用する

   ```sh
   npx upwind@latest migrate --apply
   ```

   `dev` と `build` を Upwind に切り替え、`next.config` と `.gitignore` を編集します。その後、パッケージマネージャーでインストールしてください。

4. 使うストアを設定し、バインディングを置き換える

   `@stayingupwind/sdk` を `upwind` と同じバージョンでインストールし、使うストアを `upwind.config.ts` に書いて、ストアを読むコードを[後述](#replace-cloudflareworkers)のとおり変更します。

   ```ts title="upwind.config.ts"
   export default {
     deploy: {
       name: 'shop',
       bindings: {
         HITS: { type: 'kv', id: '00112233445566778899aabbccddeeff' },
       },
     },
   };
   ```

   vinext の Worker と区別できる `name` を選んでください。`bindings` に書くと、今あるストアを[データごと](#your-data)使い続けられます。空のストアを新しく作る場合は、代わりに `storage: { HITS: 'kv' }` と書きます。

5. vinext だけが使っていたものを取り除く

   `vite.config.ts` を削除し、`vinext`、`@vinext/cloudflare`、`vite`、`@cloudflare/vite-plugin`、`@vitejs/plugin-react`、`@vitejs/plugin-rsc`、`react-server-dom-webpack`、`cf` をアンインストールします。`vite-css-modules` と `postcss` も、vinext のためだけに入れたものなら取り除きます。`tsconfig.json` からは `vinext/types` と `.cloudflare/types` を削除します。`cloudflare.config.ts` は、記載されているものをすべて移し終えるまで残してください。
::::

## `cloudflare:workers` を置き換える

```diff title="app/api/hits/route.ts"
-import { env } from 'cloudflare:workers';
+import kv from '@stayingupwind/sdk/kv';

 export async function POST() {
-  const hits = Number((await env.HITS.get('hits')) ?? 0) + 1;
-  await env.HITS.put('hits', String(hits));
+  const hits = Number((await kv.get('hits')) ?? 0) + 1;
+  await kv.put('hits', String(hits));
   return Response.json({ hits });
 }
```

`create-vinext-app` で作ったアプリをこのページの手順で Upwind 0.10.0 に移し、このルートのカウントが `upwind preview` で増えることを確認しました。

| vinext の場合                      | Upwind の場合                                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| KV 名前空間の `env.MY_KV`          | `import kv from '@stayingupwind/sdk/kv'`（[KV](/docs/storage/kv)）                                                                |
| D1 データベースの `env.DB`         | `import db from '@stayingupwind/sdk/db'`（[データベース](/docs/storage/database)）                                                |
| R2 バケットの `env.BUCKET`         | `import blob from '@stayingupwind/sdk/blob'`（[Blob](/docs/storage/blob)）                                                        |
| 変数やシークレットの `env.API_KEY` | `process.env.API_KEY`。シークレットの名前は `deploy.secrets` に書きます（[環境変数](/docs/develop/environment-variables)）        |
| `env` にあるその他のバインディング | `deploy.bindings` に書いたバインディング（[コードからバインディングを読む](/docs/deploy/cloudflare#read-a-binding-in-your-code)） |
| `VINEXT_KV_CACHE`                  | 不要です。[ランタイムキャッシュ](/docs/concepts/caching)がすべてのデプロイに含まれます                                            |
| `imagesOptimizer()`                | [`deploy.images: true`](/docs/deploy/cloudflare)                                                                                  |

同じ種類のストアが複数ある場合は、`import { kv } from '@stayingupwind/sdk/kv'` を使い、`kv('HITS')` のように名前で指定します。`upwind dev` と `upwind build` も、設定ファイルに書いた[名前ごとにローカルのストア](/docs/storage/overview#two-databases-in-one-project)をバインドするので、どの環境でも同じように動きます。

## データ

[今ある KV 名前空間、R2 バケット、D1 データベース](/docs/deploy/cloudflare#stores-you-already-have)をバインドすれば、両方のデプロイが同じデータを使います。コピーは要らず、元に戻しても、切り替え後に書き込まれたデータが残っています。ストアの ID やバケット名は、`cloudflare.config.ts` か Cloudflare のダッシュボードで確認できます。

:::caution
`workers.dev` のアドレスで試している間の書き込みは、公開中のサイトのデータに入ります。このアドレスは誰でも開けます。ドメインに設定した Cloudflare Access やファイアウォールのルールは効きません。アプリをそれだけで守っている場合は、デプロイする前に、アプリ自身にもサインインを付けてください。
:::

`deploy.storage` に書いたストアは、新しく空の状態で作られます。必要なデータを[コピーしてください](/docs/get-started/from-opennext#copy-your-data)。

## 切り替える前に確認する

1. `build` スクリプトを実行してから `upwind preview --check` を実行します。ビルドのプリレンダリング済みルート、ファイル、Function のすべてに手元でリクエストし、1 つでも失敗すると終了コード 1 で終了します。
2. `upwind preview` を起動し、変更したルートを開きます。
3. `upwind deploy --dry-run` を実行し、デプロイで何が作られるかを確認します。アカウントは変更しません。
4. デプロイし、表示された `workers.dev` のアドレスで確認します。ドメインはまだ vinext の Worker を指しています。
5. [カスタムドメイン](/docs/deploy/cloudflare#custom-domains)の手順でドメインを切り替えます。元に戻すには、ドメインを再び vinext の Worker に向けます。

## 関連ページ

::::cards
:::card{title="Upwind・OpenNext・vinext の比較" href="/docs/resources/comparison"}
Next.js 自身のテスト、Cache Components、ビルド時間を 3 つで比べた結果です。
:::

:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
必要なトークン、設定、アカウントに作られるものを説明します。
:::

:::card{title="Workers で Cache Components を使う" href="/docs/deploy/cache-components"}
静的シェル、ストリーミング、再検証を試せるサンプルです。
:::
::::
