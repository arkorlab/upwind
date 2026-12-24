---
title: プライベートサービス
sidebar: プライベートサービス
description: ホストがアプリに提供するプライベートサービスを呼び出します。`service(name)`（`@stayingupwind/sdk/service` からインポート）で、インターネットを経由せずにアクセスできるネイティブの `Fetcher` を取得します。
---

プライベートサービスは、社内 API、別の言語で書いたバックエンド、チーム専用サービスなど、ホストが自分のアプリに直接接続する別のアプリケーションです。アプリから `fetch` で呼び出すと、リクエストはサービスバインディングを通り、プラットフォームの外に出ません。サービス側に公開ホスト名や専用のトークンは不要です。`@stayingupwind/sdk/service` を使えば名前でバインディングを取得できます。このページは、サービスを提供するホストと、そのホストを使うアプリ開発者向けです。

```ts title="app/api/orders/route.ts"
import { service } from '@stayingupwind/sdk/service';

import { auth } from '@/auth';

export async function GET(request: Request) {
  // バインディングはこのアプリにサービスの呼び出しを許可する。利用者の身元は保証しない。
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const orders = service('ORDERS');
  if (orders === undefined) return new Response('Service unavailable', { status: 503 });
  // このユーザーの注文だけを取得する。クエリーは利用者から転送せず、ここで組み立てる。
  const url = new URL('/orders', request.url);
  url.searchParams.set('customer', session.user.id);
  const response = await orders.fetch(url.href);
  // Cloudflare の Response 型は、`next build` がルートハンドラーの検査に使う DOM の型と異なる。
  return response as unknown as Response;
}
```

## 始める前に

- **サービスを提供するホスト**と、各サービスのバインディング名を確認してください。どのサービスを提供するか、誰が呼び出せるか、どのバージョンが応答するかはホストが決めます。ホストのドキュメントをご覧ください。
- **`@stayingupwind/sdk`** は `upwind` と同じバージョンを使います。

  ::pm{type="install" pkg="@stayingupwind/sdk"}

- **ローカル環境にはサービスがありません。** `upwind dev` と `upwind build` はサービスを提供しないので、`service()` が `undefined` を返す場合にも動くようにしてください。
- **全員に公開できない情報を扱うサービスではログインを必須にします。** サービスに転送するルートも、ほかのルートと同様に公開されています。[リクエスト元のユーザーを確認する](#check-who-is-asking)をご覧ください。このページの例では[認証](/docs/storage/auth)の仕組みでセッションを扱います。

:::prompt{title="プライベートサービスを呼び出す" description="ログイン機能があり、ホストがサービスを提供している Upwind アプリでコーディングエージェントに貼り付けてください。ログイン済みのユーザーにだけ応答し、そのユーザーのデータだけをサービスに要求するルートハンドラーを追加します。サービスがない環境でも適切な応答を返します。"}
この Upwind アプリに、ホストが `ORDERS` という名前で提供しているプライベートサービスを呼び出すルートハンドラーを追加してください。私が別のバインディング名を伝えた場合はその名前を使ってください。バインディングはアプリにサービスの呼び出しを許可するだけなので、リクエスト元のユーザーはルート側で確認する必要があります。

1. `@stayingupwind/sdk` がインストール済みで `@stayingupwind/sdk/service` を解決できることを確認してください。できない場合はそこで止めて報告してください。また、アプリに `@stayingupwind/auth` によるログイン機能があることを確認してください。`auth.ts` が `app` と同じ階層にあり、`auth` をエクスポートしていることが目印です。なければ作業を止め、先にログイン機能を追加するよう伝えてください。
2. `app/api/orders/route.ts` に `GET` を作成し、次の順で処理してください。`await auth.api.getSession({ headers: request.headers })` が `null` なら 401 を返します。次に `service('ORDERS')` を `@stayingupwind/sdk/service` から呼び出し、`undefined` なら JSON の本文 `{ "error": "orders service unavailable" }` とともに 503 を返します。続いて `new URL('/orders', request.url)` を作成し、検索パラメーター `customer` に `session.user.id` を設定してください（名前はサービスの仕様に合わせて変更し、不明なら私に確認してください）。`orders.fetch(url.href)` を呼び出し、その応答を `as unknown as Response` でキャストしてそのまま返してください。Cloudflare の `Response` 型が、`next build` がルートハンドラーを検査する際に使う DOM の型と異なるためです。
3. 訪問者のクエリー文字列やヘッダーは一切サービスに転送しないでください。`fetch` には必ず絶対 URL を渡し、サービスには独自の認証情報を送らないでください。
4. 開発スクリプトをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ってから、`http://localhost:3000/__upwind/auth/get-session` を 1 回取得してください（新規プロジェクトでは、このリクエストでログイン用のテーブルが作られます）。次にログインせずに `http://localhost:3000/api/orders` を取得し、401 が返ることを確認してください。最後にサーバーを停止してください。

ほかのルート、ページ、設定は変更せず、セッションがない場合にこのルートがデータを返さないようにしてください。作成したファイルと実際の応答を報告し、サービス側でも指定された顧客が閲覧できる情報だけを返す必要があると伝えてください。
:::

## リクエスト元のユーザーを確認する

サービスバインディングが呼び出しを許可する相手はアプリです。アプリの利用者の権限までは確認しません。ホストがバインドしたアプリからしかアクセスできないため、サービスには公開ホスト名がなく、トークンも要求せず、アプリからの問い合わせにはそのまま応じます。一方、サービスに転送するルートハンドラーはほかのルートと同様に公開されており、アプリにアクセスできれば誰でもリクエストを送れます。全員には公開できない情報に関するリクエストを転送する前に、次の処理が必要です。

- **利用者にログインを求めます。** セッションがなければ 401 を返します。[認証](/docs/storage/auth)を使う場合は `auth.api.getSession({ headers: request.headers })` で確認します。
- **閲覧を許可する範囲を決めます。** 注文やレポートがそのユーザーまたは所属チームのものかを、呼び出し前にアプリで確認します。あるいはアプリからサービスにユーザーを伝え、サービス側で確認します。リクエストはアプリが把握しているユーザー ID やリソース ID から組み立て、訪問者のクエリー文字列やヘッダーをそのまま転送しないでください。
- **ユーザーを示すヘッダーはアプリからの申告として扱います。** サービスがこのヘッダーを信頼できるのは、バインド済みのアプリだけがアクセスできるためです。別の経路でも接続できる場合は、その呼び出し元をサービス側で認証する必要があります。

## サービスを呼び出す

| インポート                                                                                | 取得できるもの                                                                                                                                                       |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import { service } from '@stayingupwind/sdk/service'` または `from '@stayingupwind/sdk'` | `service(name: string): Fetcher \| undefined`。指定した名前で提供されているサービスを返し、その名前が存在しない場合や別種のバインディングの場合は `undefined` を返す |

- **デフォルトエクスポートはありません。** サービスは必ず名前で選びます。アプリにサービスが 1 つしかなくても、それだけでは使いたいサービスを指定したことになりません。
- **検索時にはリクエストを送りません。** `service('ORDERS')` はバインディングか `undefined` を返すだけです。サービスに届くのは `fetch` だけです。
- **Cloudflare の `Fetcher` をそのまま使います。** ラップしていないため、リクエスト、レスポンス、それぞれのストリームはそのまま渡されます。Cloudflare の[サービスバインディングの HTTP API](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/) をご覧ください。
- **型も Cloudflare のものです。** `fetch` が受け取り、返すのは `@cloudflare/workers-types` の `Request` と `Response` です。TypeScript では DOM の型として扱えないため、ルートハンドラーの `request` を直接渡さずに URL 文字列を渡し、戻り値をキャストしてください（`as unknown as Response`）。そうしないと `next build` の型チェックに失敗します。実行時は同じオブジェクトです。

### URL

`fetch` に渡す URL は絶対 URL である必要があります。サービスはすでにバインディングで決まっているため、ホスト名の検索は行われません。ホスト名は任意で、上の例のように元のリクエストのものを使うと便利です。パスとクエリーはサービスの仕様に合わせてください。

```ts title="lib/orders.ts"
import { service } from '@stayingupwind/sdk/service';

/** ユーザーのログインを確認済みのコードからだけ呼び出すこと。 */
export async function createOrder(customer: string, order: { sku: string; quantity: number }) {
  const orders = service('ORDERS');
  if (orders === undefined) throw new Error('The orders service is not published here');
  const response = await orders.fetch('https://orders.internal/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...order, customer }),
  });
  if (!response.ok) throw new Error(`orders answered ${response.status}`);
  return (await response.json()) as { id: string };
}
```

### ストリームのまま転送する

レスポンスの本文はストリームなので、ルートハンドラーは内容を読み取らずにそのまま渡せます。

```ts title="app/api/reports/[id]/route.ts"
import { service } from '@stayingupwind/sdk/service';

import { auth } from '@/auth';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const reports = service('REPORTS');
  if (reports === undefined) return new Response('Reports unavailable', { status: 503 });
  const { id } = await params;
  const response = await reports.fetch(
    new URL(`/reports/${encodeURIComponent(id)}`, request.url).href,
    {
      headers: {
        accept: request.headers.get('accept') ?? '*/*',
        // リクエスト元のユーザーを伝える。このユーザーが読めないレポートにはサービスが 403 を返す。
        'x-user-id': session.user.id,
      },
    },
  );
  return response as unknown as Response;
}
```

### Next.js の `fetch` との違い

サービスの `fetch` はバインディング独自のものです。Next.js のキャッシュオプション（`next: { revalidate }`、`cache: 'force-cache'`）は適用されません。サービスの応答をキャッシュするには `"use cache"` 関数の中で読み込み、`cacheTag` でタグを付けてください。[キャッシュ](/docs/concepts/caching)をご覧ください。

## 提供されているサービスを確認する

`published()`（`@stayingupwind/sdk` からインポート）で、今回の実行にあるすべてのバインディングを一覧できます。サービスには `type: 'service'` が付きます。

```ts
import { published } from '@stayingupwind/sdk';

const services = Object.entries(published()?.resources ?? {})
  .filter(([, resource]) => resource.type === 'service')
  .map(([name]) => name);
```

[ストレージとサービス](/docs/storage/overview)で `published()` の戻り値を説明しています。

## サービスが利用できる環境

| 環境                                      | サービス                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`、`upwind build`              | なし。`service()` は `undefined` を返す                                                                                                                                                                                                                                                                                                 |
| `upwind preview`                          | なし                                                                                                                                                                                                                                                                                                                                    |
| `upwind deploy`                           | なし。公開されるのは `deploy.storage` で指定した D1、KV、R2 のストレージだけ。[`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account) の `service` は別の Worker を Function にバインドするが、`service()` では見つからない。[`cloudflare:workers` から読み取る](/docs/deploy/cloudflare#read-them-in-your-code) |
| サービスを提供するホスト                  | ホストが指定した名前で各サービスを利用可能                                                                                                                                                                                                                                                                                              |
| そのホスト上の Node.js Container Function | 同じ名前で `fetch` だけを持つオブジェクトとして提供。`http:` と `https:` の URL のみ受け付け（それ以外は `invalid Node service URL`）、リダイレクトはたどらない                                                                                                                                                                         |

## ホストの役割

ホストはサービスもストレージと同様に提供します。今回の実行で提供するリソースに `{ type: 'service', binding }` というエントリーを追加し、バインディングにはネイティブのサービスバインディング（`Fetcher`）を指定します。登録、権限、どのデプロイバージョンのサービスが応答するか、ローカルでのサービス設定はホストが管理します。`service()` からアクセスできるのはホストが提供したものだけです。提供していない名前を指定すると必ず `undefined` が返り、別のサービスにつながることはありません。[ビルド出力](/docs/concepts/build-output)と[プロトコルリファレンス](/docs/reference/protocol)をご覧ください。

## トラブルシューティング

| 症状                                              | 原因                                                                                    | 対処方法                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `service('ORDERS')` が `undefined` になる         | その名前のサービスがない。ローカル開発、`upwind deploy`、名前の誤り、ホストが未提供など | ホストに名前を確認し、利用できない環境向けの代替処理を用意 |
| `Cannot find module '@stayingupwind/sdk/service'` | インストール済みの SDK が 0.4.0 以前で、`service()` がない                              | `upwind` とアダプターとともに、同じ最新バージョンに更新    |
| `TypeError`（`fetch` で無効な URL を指定）        | 相対 URL を渡した                                                                       | `new URL('/path', request.url).href` などの絶対 URL を渡す |
| `invalid Node service URL`                        | Node.js Container Function で HTTP 系以外の URL を使用                                  | `http:` または `https:` の URL を使用                      |

## 関連ページ

::::cards
:::card{title="ストレージとサービス" href="/docs/storage/overview"}
SDK が読み込むものと `published()` の使い方。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`service` とその他すべてのエクスポート。
:::

:::card{title="プロトコルリファレンス" href="/docs/reference/protocol"}
ホストが Function にバインディングを提供する仕組み。
:::

:::card{title="その他のホスト" href="/docs/deploy/other-hosts"}
Upwind のビルド成果物を実行するためにホストが提供するもの。
:::
::::
