---
title: 認証
sidebar: 認証
description: Better Auth と `@stayingupwind/auth` を使ってサインインを実装します。アプリと同じ階層に置く `auth.ts`、自動生成されるルート、ローカルで OAuth プロバイダーの代わりをする仕組み、プロジェクトのデータベースに作成されるテーブル、本番環境で必要な設定を紹介します。
---

`@stayingupwind/auth` は、初期設定が済んだ [Better Auth](https://better-auth.com) です。アプリと同じ階層に `auth.ts` を 1 ファイル書くだけで、`upwind dev` でサインインできるようになります。クライアント ID、クライアントシークレット、`AUTH_SECRET` は不要で、データベースの作成やルートのマウントも必要ありません。実際の OAuth 認証情報を用意するまでは、手元のマシンで Upwind がプロバイダーの代わりをするので、好きなメールアドレスを入力してサインインできます。ほかの部分はすべて Better Auth のドキュメントどおりに動作します。このページでは設定方法、自動で補われる項目と条件、代替プロバイダー、データベース、本番運用前の準備を説明します。

## 始める前に

- **Next.js 16.2 以降と App Router。** `pages/` しかないプロジェクトではルートは自動生成されません。
- **Node.js 24.10 以降。** Upwind のほかの機能と同じ要件です。
- **`@stayingupwind/auth` と、1.7.16 以上 2 未満の `better-auth` が必要です。** 1.7 系のそれより前のリリースには[既知の脆弱性](https://better-auth.com/blog/security-release-2026-11-03)があるため、Upwind 0.10.0 で必要なバージョンを引き上げました。`better-auth` はピア依存関係なので、プロジェクトにインストールしてください。

  ::pm{type="install" pkg="@stayingupwind/auth better-auth"}

- **`@stayingupwind/auth` は `upwind` と同じリリースを使います。** 依存パッケージの `@stayingupwind/sdk` を通じて、ユーザー情報をプロジェクトの D1 データベースに保存します。

:::prompt{title="Better Auth でサインインを追加する" description="`upwind dev` を使うアプリでコーディングエージェントに貼り付けてください。ローカルなら認証情報なしで動作する GitHub サインイン、サインインボタン、セッションを表示するページを追加します。"}
`@stayingupwind/auth`（Upwind が設定した Better Auth）を使い、この Next.js アプリにサインイン機能を追加してください。

1. プロジェクトのパッケージマネージャーで `@stayingupwind/auth`（`upwind` と同じバージョン）と `better-auth`（1.7.16 以上 2 未満）をインストールしてください。
2. `auth.ts` を `app` のあるディレクトリーに作成してください。通常はプロジェクトルート、`app` が `src` 配下にあれば `src` です。内容は `export const auth = defineAuth({ socialProviders: { github: { clientId: process.env.GITHUB_CLIENT_ID ?? '', clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '' } } })` で、`defineAuth` は `@stayingupwind/auth` からインポートします。`basePath`、`secret`、`database` は設定しないでください。
3. `lib/auth-client.ts` を作成し、`@stayingupwind/auth/client` の関数を使って `authClient = createAuthClient()` をエクスポートしてください。
4. `app/account/sign-in-button.tsx` にクライアントコンポーネント（`'use client'`）を作成し、ボタンで `authClient.signIn.social({ provider: 'github', callbackURL: '/account' })` を呼び出してください。`app/account/page.tsx` には、非同期の Server Component を `<Suspense>` の内側に置いたページを作成してください。このコンポーネントは `next/server` の `connection()` を await してから、`await auth.api.getSession({ headers: await headers() })`（`headers` は `next/headers` からインポート）でセッションを取得し、あればユーザーのメールアドレス、なければボタンを表示します。
5. 開発スクリプトをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ちます。`http://localhost:3000/__upwind/auth/get-session` に 1 回アクセスし、200 が返ることを確認してから（この最初の認証リクエストでテーブルが作成されます）、`/account` に初めてアクセスしてください。`app/%5F%5Fupwind/auth/[...all]/route.ts` が作成され、`http://localhost:3000/account` が 200 を返すことを確認したら、サーバーを停止してください。

生成されたルートファイルは編集せず、どのファイルにも `AUTH_SECRET` や OAuth 認証情報を追加しないでください。`/account` を開き、「upwind is standing in for GitHub」と表示されるページで任意のメールアドレスを入力してサインインするよう案内してください。作成したファイルと開発サーバーの出力で `upwind` から始まる行をすべて報告してください。
:::

## 設定する

:::steps
1. `auth.ts` を作成する

   `app` と同じ階層に作成します。通常はプロジェクトルート、`app` が `src/` 配下にあれば `src/` です。TypeScript では `auth.ts` または `auth.tsx` を使ってください。0.10.0 で `auth.mts` を使っていて生成ルートで `Can't resolve '../../../../auth'` や `TS2307` が出たら、[`auth.ts` に名前を変更してください](/docs/reference/auth#the-route-upwind-writes)。JavaScript では `auth.js`、`auth.jsx`、`auth.mjs` を使えます。インスタンスは `auth` という名前で、またはモジュールのデフォルトとしてエクスポートします。

   ```ts title="auth.ts"
   import { defineAuth } from '@stayingupwind/auth';

   export const auth = defineAuth({
     socialProviders: {
       github: {
         clientId: process.env.GITHUB_CLIENT_ID ?? '',
         clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
       },
     },
   });
   ```

   `defineAuth(options)` は Better Auth のオプションを受け取り、不足分を補って `betterAuth(options)` と同じ結果を返します（[自動で補われる項目](#what-is-filled-in)を参照）。型は宣言どおりに保たれ、`auth.api` とプラグインのエンドポイントにも宣言した型が付きます。

   :badge[次のリリース]{tone="next"} この 2 つの変数を使うだけなら、`github: {}` で十分です。認証情報なしで宣言したプロバイダーには、そのプロバイダー名の環境変数にある認証情報が渡されます。0.11.0 までは型エラーになり、変数も自動では読み取られません。

2. `upwind dev` を起動する

   `upwind dev` は起動時に設定を検出し、`/__upwind/auth` で受け付けるルートを書き出します。実行中に `auth.ts` を追加または削除すると再起動します。

3. クライアントを作成する

   ```ts title="lib/auth-client.ts"
   import { createAuthClient } from '@stayingupwind/auth/client';

   export const authClient = createAuthClient();
   ```

   `better-auth/react` の `createAuthClient` と同じもので、`basePath` のデフォルト値が `/__upwind/auth` に変わります（Better Auth の標準は `/api/auth`）。プラグインを含む Better Auth のクライアントオプションをすべて渡せます。

4. サインインする

   ```tsx title="app/account/sign-in-button.tsx"
   'use client';

   import { authClient } from '@/lib/auth-client';

   export function SignInButton() {
     return (
       <button
         onClick={() => authClient.signIn.social({ provider: 'github', callbackURL: '/account' })}
       >
         GitHub でサインイン
       </button>
     );
   }
   ```

   ```tsx title="app/account/page.tsx"
   import { headers } from 'next/headers';
   import { connection } from 'next/server';
   import { Suspense } from 'react';

   import { auth } from '@/auth';

   import { SignInButton } from './sign-in-button';

   export default function Account() {
     return (
       <Suspense fallback={<p>お待ちください…</p>}>
         <Session />
       </Suspense>
     );
   }

   async function Session() {
     await connection();
     const session = await auth.api.getSession({ headers: await headers() });
     if (session === null) return <SignInButton />;
     return <p>{session.user.email} としてサインイン中</p>;
   }
   ```

   `<Suspense>` があると、セッションの読み取りを待たずにページの残りの部分を返せます。[`cacheComponents`](/docs/deploy/cache-components) を有効にしたプロジェクト（Next.js 16.5 の新規アプリでは有効です）では、ビルドに `<Suspense>` が必要です。`connection()` は、セッションをすべてのプリレンダリングの対象から外します。

   :badge[次のリリース]{tone="next"} テーブルは最初のクエリーで作成されます。ルートからのクエリーでも、ページの `auth.api` からのクエリーでも同じです（[データベース](#the-database)を参照）。0.11.0 までは、`/__upwind/auth` へのリクエストだけがテーブルを作成します。そのため新規プロジェクトでは、`auth.api` を呼び出すページを初めて開く前に `/__upwind/auth/get-session` を 1 回開いてください。Better Auth は検出したスキーマの不一致を記憶するため、先にページを開くと `Database schema mismatch … Missing tables user, session, account, verification` というエラーが `upwind dev` の再起動まで続きます。
:::

## 書き込む場所で呼び出し元を確認する

Server Action と Route Handler は公開エンドポイントです。ページの表示内容にかかわらず、アプリにアクセスできれば誰でも任意の引数で呼び出せます。サインアウト中のユーザーにフォームを隠すだけでは保護できません。閲覧や変更を制限する処理では、必ずその処理の冒頭でセッションを確認してください。

- **ユーザーは必ずセッションから取得します。** 引数やフォームのフィールドは使いません。`session.user.id` が実際の呼び出し元で、呼び出し元が送った `userId` は自己申告にすぎません。
- **セッションがなければ拒否します。** Route Handler では 401 を返し、Server Action では例外を投げます。サインイン済みでも操作する権限がなければ 403 を返します。
- **キーやパスはサーバー側で組み立てます。** 呼び出し元から送られた値を使わず、ユーザー ID とサーバーが保持するレコードから生成してください。

```ts title="lib/session.ts"
import { headers } from 'next/headers';

import { auth } from '@/auth';

/** Server Action 用にサインイン中のユーザーを取得する。いなければ例外を投げる。 */
export async function currentUser() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session === null) throw new Error('Sign in first');
  return session.user;
}
```

Route Handler ではリクエストのヘッダーを渡して `auth.api.getSession({ headers: request.headers })` を呼び出し、`null` なら 401 を返します。

### 一部のユーザーにだけ許可する

サイト全体のお知らせの設定や注文の承認など、一部のユーザーだけに許可する操作では、セッションの確認だけでは不十分です。プラグインなしで実現するには、管理者のメールアドレスの一覧を環境変数に入れ、プロバイダーが検証したアドレスだけを信頼する方法があります。

```ts title="lib/admin.ts"
import { auth } from '@/auth';

/** ADMIN_EMAILS（カンマ区切り）内の検証済みアドレスを持つ管理者の場合だけセッションを返す。 */
export async function adminSession(requestHeaders: Headers) {
  const session = await auth.api.getSession({ headers: requestHeaders });
  if (session === null || !session.user.emailVerified) return null;
  const admins = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((address) => address.trim().toLowerCase())
    .filter((address) => address !== '');
  return admins.includes(session.user.email.toLowerCase()) ? session : null;
}
```

Route Handler では `request.headers` を、Server Action では `await headers()`（`next/headers` からインポート）を渡して呼び出します。ローカルでは[代替プロバイダー](#the-stand-in-provider)が入力したアドレスをすべて検証済みとして扱うので、`ADMIN_EMAILS` にあるアドレスを入力すれば管理者としてサインインできます。実際のプロバイダーでは、そのプロバイダーが検証したアドレスが必要です。一覧では足りない場合、Better Auth の admin プラグインでユーザーにロールを割り当てられます。

## ルート

`upwind dev` と `upwind build` は、認証設定のある App Router プロジェクトに次のファイルを生成します。未編集であれば、必要に応じて更新します。

```ts title="app/%5F%5Fupwind/auth/[...all]/route.ts"
// このプロジェクトには app と同じ階層に認証設定があるため、upwind が生成しました。
//
// この設定を /__upwind/auth にマウントします。このファイルはコミットしても編集してもかまいません。
// 認証設定を削除すると、このファイルも削除されます。一度編集すると upwind は以後変更しません。
import { toNextHandler } from '@stayingupwind/auth/next';

import * as config from '../../../../auth';

const { GET: handler } = toNextHandler(config);

export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT };
```

- **`%5F%5Fupwind`** は、Next.js の規則に従って `__upwind` をエスケープしたものです。Next.js は名前が `_` で始まるフォルダーを非公開とみなし、ルーティングの対象から外します。
- **このファイルをコミットしてください。** 一度編集すると、Upwind はそのファイルに手を加えません。設定が JavaScript なら `route.js` になります。
- **設定を削除するとルートも消えます。** `auth.ts` を削除すると、次の実行時に未編集のルートが削除されます。
- **Cache Components と一緒に使えます。** Upwind 0.10.0 からは、`cacheComponents: true` のときに Next.js が受け付けない `dynamic` を指定しません。0.9.0 が生成したルートを編集している場合は、Cache Components を有効にする前に `export const dynamic = 'force-dynamic'` の行を削除してください。削除してもすべてのリクエストがハンドラーに届きます。
- :badge[次のリリース]{tone="next"} `auth.mts` を使う場合、生成ルートは `../../../../auth.mts` を読み込みます。ルートを編集済みなら、[インポートを自分で直してください](/docs/reference/auth#the-route-upwind-writes)。
- :badge[次のリリース]{tone="next"} **すべてのメソッドに応答します。** Better Auth 自身のエンドポイントが使うのは `GET` と `POST` ですが、SCIM などのプラグインは `PUT`、`PATCH`、`DELETE` も使います。0.11.0 までのファイルは `export const { GET, POST } = toNextHandler(config);` で終わり、ほかのメソッドには 405 が返ります。応答させるには、末尾の 2 文を上記のように書き換えてください。
- **`toNextHandler(config)`** は `{ GET, POST }` を返します。どちらも同じハンドラーです。:badge[次のリリース]{tone="next"} `PUT`、`PATCH`、`DELETE` も含まれます。モジュールの `auth` エクスポートかデフォルトエクスポートを受け取り、次のように応答します。

| 条件                                                          | 応答                                                                                                                                                 |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| モジュールが Better Auth インスタンスをエクスポートしていない | `500`。 ``@stayingupwind/auth: the auth config beside this app exports no Better Auth instance. Export it as `auth`, or as the module's default: …`` |
| インスタンスの `basePath` がこのルートのパスと異なる          | `404`。別の場所にマウントされています（[独自のベースパス](#your-own-base-path)を参照）。                                                             |
| 本番環境で署名鍵がない                                        | `500`。設定すべき環境変数を本文で示します（[署名鍵](#the-signing-key)を参照）。                                                                      |
| その他                                                        | Better Auth 自身の応答。開発時には先にテーブルが作成されます（[データベース](#the-database)を参照）。                                                |

ルートが評価されるのは `/__upwind/auth` への最初のリクエストだけです。認証に関わらないリクエストで Better Auth が読み込まれることはありません。ただし、アプリの Function のサイズは増えます。新しいアプリでは、Better Auth 1.7.32 とその依存関係で 1.1 MB、ページからも `auth.ts` をインポートするとさらに 0.85 MB です。増えるのはダウンロードと解析の負荷で、リクエスト時の処理ではありません。

プロジェクトに `pages/` しかない場合は、代わりに ``upwind: <path to auth.ts> is an auth config, but this project has no `app` directory — mount it yourself, …`` という警告が表示されます。もう一方のルートにある `auth.ts`（`app` が `src/` 配下ならプロジェクトルート、その逆なら src ディレクトリー）はどこからも読み込まれず、`upwind dev` がその旨を通知します。

### 独自のベースパス

`basePath` に `/__upwind/auth` 以外を指定したら、自分でルートをマウントし、クライアントにも同じパスを指定してください。

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({ basePath: '/api/auth' });
```

```ts title="app/api/auth/[...all]/route.ts"
import { toNextJsHandler } from 'better-auth/next-js';

import { auth } from '@/auth';

export const { GET, POST, PUT, PATCH, DELETE } = toNextJsHandler(auth);
```

```ts title="lib/auth-client.ts"
import { createAuthClient } from '@stayingupwind/auth/client';

export const authClient = createAuthClient({ basePath: '/api/auth' });
```

**0.11.0 までは開発時も、サインインの前に[テーブル](#the-database)を作成してください。** Better Auth の `toNextJsHandler` は作成しません。:badge[次のリリース]{tone="next"} どのルートからでも、最初のクエリーがテーブルを作成します。

0.11.0 では、次のルートファイルを使うと、開発時にデフォルトの D1 データベースでテーブルが自動作成されます。3 か所の `basePath` には同じ値を指定し、ページから `auth.api` を呼ぶ前に、そのパスの末尾に `/get-session` を付けた URL を一度開いてください。

```ts title="app/api/auth/[...all]/route.ts"
import { toNextHandler } from '@stayingupwind/auth/next';

import { auth } from '@/auth';

export const { GET, POST } = toNextHandler({ auth }, { basePath: '/api/auth' });
```

:badge[次のリリース]{tone="next"} **Next.js の `basePath`**（例として `/docs`）があるアプリでは、何も設定する必要はありません。認証は `/docs/__upwind/auth` で提供され、クライアントもそこを呼び出し、プロバイダーもブラウザーをそこに戻します。自分でマウントする場合は、両方にパス全体（`basePath: '/docs/api/auth'`）を指定し、ルートのファイルは `app/api/auth/` に置いてください。

0.11.0 までは、プロバイダーがブラウザーを `/docs` のないパスに戻します。その場合はパス全体を指定して自分でマウントし、ルートで `request.url` のパスの先頭に `/docs` を付け直してから `auth.handler` にリクエストを渡してください。付け直さなければ 404 が返ります。

Better Auth のクライアントを直接使う場合は、パッケージからパスを取得します。Next.js の `basePath` があれば、その前に付けてください。

```ts
import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/auth/client';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ basePath: UPWIND_AUTH_BASE_PATH });
```

## 自動で補われる項目

`defineAuth` は、次の 4 項目のうち自分で設定しなかったものだけを補います。

| 項目           | デフォルト                                               | 自分で設定する方法                                                                                                                                                                          |
| -------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 配信先         | `basePath: '/__upwind/auth'`。ルートは自動生成           | `basePath` を指定し、自分でマウント                                                                                                                                                         |
| 署名鍵         | 開発中は Upwind が `.upwind/` に保存する鍵               | `secret` または `secrets`、あるいは環境変数 `AUTH_SECRET`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_SECRETS`                                                                                      |
| 保存先         | プロジェクトで唯一の D1 データベース                     | `database`                                                                                                                                                                                  |
| サインイン処理 | 認証情報のないローカル開発では Upwind の代替プロバイダー | プロバイダーに `clientId` と `clientSecret` を指定。:badge[次のリリース]{tone="next"} 認証情報なしで宣言したプロバイダーなら、環境変数 `<PROVIDER>_CLIENT_ID` と `<PROVIDER>_CLIENT_SECRET` |

また、自分で設定したプラグインの後に 2 つのプラグインを追加します。使用条件を満たした場合の代替プロバイダーと、自分で追加していない場合の Better Auth の `nextCookies` です（このプラグインの要件に従い最後に追加）。:badge[次のリリース]{tone="next"} さらに、`advanced` で省略した 2 つのオプションも設定します。Better Auth が訪問者のアドレスを読み取るヘッダー（[レート制限](#the-rate-limit)を参照）と `skipTrailingSlashes` です。後者がないと、`trailingSlash: true` のプロジェクトでは認証ルートがすべて 404 になります。それ以外のオプションはすべてそのまま渡されます。

### 署名鍵

- **開発中に自分で鍵を用意しなかった場合、** `upwind dev` は `.upwind/auth/secret` に鍵を保存します。ランダムな 32 バイトを自分だけが読み取れる権限で 1 回だけ書き込み、`UPWIND_AUTH_SECRET` としてアプリに渡します。再起動してもセッションは維持されます。全員をサインアウトさせるにはこのファイルを削除してください。
- **自分で指定した鍵が常に優先されます。** 設定の `secret` と `secrets`、環境変数の `AUTH_SECRET`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_SECRETS` のいずれでも同じです。Better Auth が自身の優先順位に従って読み取り、Upwind の鍵は一切使われません。
- **本番環境で Upwind の鍵が読み取られることはありません。** そのため、どのデプロイにも自分の鍵が必要です。:badge[次のリリース]{tone="next"} 鍵がない場合、セッションを作成または読み取る処理は、設定すべき環境変数を示すエラーで失敗します。生成されたルート、自分でマウントしたハンドラー、ページや Server Action、プロキシーでの `auth.api` のどれも同じです。失敗するのは最初に使われた時点なので、`next build` に鍵は不要です。
- :badge[次のリリース]{tone="next"} **空の値や空白だけの値は、鍵とはみなしません。** 設定でも環境変数でも同じで、Better Auth のソースコードにあるデフォルトの鍵も同様です。`NODE_ENV=test` で鍵を指定していない場合は、ランダムな鍵で署名します。

### レート制限

本番環境では、Better Auth が 1 人の訪問者からのリクエストの頻度を制限します。たとえばサインインは 10 秒間に 3 回までです。訪問者は `x-forwarded-for` のアドレスで区別します。ここには Upwind 自身が[訪問者のアドレス](/docs/concepts/requests#the-visitors-address)を書き込みます。上限は Better Auth の [`rateLimit`](https://better-auth.com/docs/concepts/rate-limit) オプションで変更できます。

- **Workers では isolate ごとに数えます。** 回数をメモリーに保持するためです。`rateLimit: { storage: 'database' }` を指定すると、`rateLimit` という名前のテーブルで全体の回数を数えます。その場合は、認証リクエストのたびにデータベースを読み書きします。
- **Node.js サーバーをプロキシーの背後で動かす場合**はアドレスがなく、[プロキシーが書き込むヘッダーの名前を指定](/docs/deploy/node#the-visitors-address)するまで、訪問者全員で 1 つの回数を共有します。

0.9.0 以前では、`rateLimit: { enabled: true }` を指定しない限り、Cloudflare へのデプロイには制限がかかりません。

## 代替プロバイダー

ローカル開発で OAuth 認証情報も自分で設定した署名鍵もない場合、`signIn.social({ provider: 'github' })` の接続先は GitHub ではなく、Upwind が `/__upwind/auth/fake/authorize` で提供する次のページになります。

> **Upwind が GitHub の代わりに動作しています**
>
> ここは GitHub ではありません。入力した内容は GitHub に送信されず、実際のアカウントは一切使われません。
>
> `dev@localhost` としてサインイン — **続ける**

ページにはプロバイダーの表示名が使われます（Better Auth では `github` の表示名は `GitHub` です）。任意のアドレスを入力して「続ける」（Continue）を押すと、そのユーザーとしてサインインできます。初回は新規ユーザーが作成されます。別のアドレスを入力すれば、2 つ目のアカウントでテストできます。

- **プロバイダー名は変わりません。** 代替プロバイダーも `github` という名前なので、開発環境でも本番環境でも同じ `signIn.social({ provider: 'github' })` を呼び出せます。認証情報が用意できてもコードを変更する必要はありません。
- **マシンの外に情報は出ません。** 認可ページはローカルで動き、トークン交換とユーザー検索は関数呼び出しで完結します。アプリの登録もコールバック URL の許可も不要です。
- **ユーザー** にはメールアドレスのローカル部を使った名前と、検証済みのメールアドレスが設定されます。ページが発行するコードは署名付きで、5 分後に失効します。
- **代替プロバイダーの使用は** 認証インスタンスの起動時に Better Auth のロガーを通じて `info` レベルで通知されます。`upwind is standing in for github: this project has no OAuth credentials and no AUTH_SECRET, so no request leaves this machine. Set them and the real provider answers instead.` Better Auth のデフォルトは `warn` なので、この行が表示されるのは設定に `logger: { level: 'info' }` がある場合だけです。
- **プロバイダーを宣言していない場合** は ID `upwind` で応答します。

  ```ts
  import { DEV_PROVIDER_ID } from '@stayingupwind/auth/client';

  import { authClient } from '@/lib/auth-client';

  await authClient.signIn.social({ provider: DEV_PROVIDER_ID }); // 'upwind'
  ```

### 使用条件

次の条件をすべて満たす必要があります。1 つでも欠けると無効になります。

| 条件                     | 内容                                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 開発環境での実行         | `upwind dev` がループバックアドレス（デフォルトは `127.0.0.1`）で待ち受け、`NODE_ENV` が `development` の場合だけ                 |
| 署名鍵がない             | `secret`、`secrets`、環境変数 `AUTH_SECRET`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_SECRETS` のいずれも未設定                         |
| 設定に認証情報がない     | 空でない `clientId`、`clientSecret`、`clientKey` を持つプロバイダーがなく、関数として宣言されたプロバイダーもない                 |
| 環境変数に認証情報がない | 宣言済みのプロバイダーに対応する `<PROVIDER>_CLIENT_ID`、`_CLIENT_SECRET`、`_CLIENT_KEY`（`GITHUB_CLIENT_ID` など）がすべて未設定 |

署名鍵を設定すると代替プロバイダーが無効になるのは、認証の動作を自分で決めた後に Upwind がプロバイダーを勝手に置き換えないようにするためです。本番環境では有効にならず、仮に何らかの理由で有効になっても動作を拒否します。

`upwind dev` はデフォルトで `127.0.0.1` にバインドします。`--hostname` にループバック以外のアドレスやワイルドカードを明示すると、ローカルからのアクセスも含めて代替プロバイダーが無効になります。`upwind dev` 以外で起動したサーバーでも利用できません。

トンネルやポート転送を使うと、ループバックアドレスにも外部からの訪問者が届きます。そのため、ページはこのマシン宛てのリクエストにだけ応答します。`Host` と、ある場合は `X-Forwarded-Host` に、`localhost`、その下の名前、ループバックアドレス、`--hostname` に指定した名前のいずれかが入っているリクエストです。ほかの名前には `404` を返し、`upwind dev` がその名前をログに出します。そうした名前でサインインするには、実際の認証情報と署名鍵を設定してください。生の TCP トンネルを開く場合も、その前に設定してください。TCP トンネルの先のクライアントは、`Host` に好きな値を書けるためです。

## データベース

デフォルトでは、ユーザー、セッション、アカウントはプロジェクトの D1 データベースに保存されます。`@stayingupwind/sdk/db` が参照するものと同じで、公開されたデータベースが 1 つだけという条件も同じです。データベース名を設定していない場合は、ローカルの `UPWIND_D1` を使います。[データベース（D1）](/docs/storage/database)を参照してください。

- **開発中はテーブルが自動作成されます。** プロジェクトのデータベースに対して Better Auth のマイグレーションが実行され、`user`、`session`、`account`、`verification` のテーブルとインデックス、それにプラグインに必要なものが作成されます。これは開発時に、プロジェクトのデータベースを使う場合だけです。
- :badge[次のリリース]{tone="next"} **テーブルは最初のクエリーで作成されます。** ルート、自分でマウントしたハンドラー、ページや Server Action やプロキシーの `auth.api` のどこから来たクエリーでも同じです。0.11.0 までは、`/__upwind/auth` へのリクエストだけがテーブルを作成します。0.11.0 では、[`toNextHandler` でマウントしたルート](#your-own-base-path)へのリクエストでも作成されます。ページでセッションを読み取る前や、認証に独自のパスを指定する前に、`/__upwind/auth/get-session` を 1 回開いてください。開かなければ、Better Auth はテーブルがないという結果を記憶し、`upwind dev` の再起動まで `Database schema mismatch` を返し続けます。
- **自分で指定した `database` のマイグレーションは自分で実行します。** チームで共有している可能性のあるデータベースに対して、Upwind が DDL を実行することはありません。
- **デプロイ済みの Function はマイグレーションを実行しません。** ユーザーがサインインする前に、デプロイ先のデータベースに自分でテーブルを作成してください。Better Auth の CLI を使うか、開発時に生成された SQL 文を適用します（ローカルデータベースで `select sql from sqlite_master where sql is not null` を実行するとテーブルとインデックスの一覧が得られます。ローカルランタイム専用の `_cf_METADATA` は除いてください）。手順は[テーブルを作成する](/docs/storage/database#create-your-tables)を参照してください。
- **D1 データベースが公開されない環境**（Vercel、D1 のないホスト、ネイティブ Node.js ターゲット）では Better Auth のドキュメントに従って `database` を自分で設定してください。

## 本番運用の前に

:::steps
1. 署名鍵

   デプロイ先の環境に `AUTH_SECRET`（または `BETTER_AUTH_SECRET`）をシークレットとして設定します。`openssl rand -base64 32` の出力のような長いランダムな値を使い、`.upwind/` にある値は決して使わないでください。

2. 実際の認証情報

   各プロバイダーに OAuth アプリを登録します。コールバック URL はベースパスの下に Better Auth が指定するパスを付けます（デフォルトのパスで GitHub を使う場合は `https://<your host>/__upwind/auth/callback/github`）。デプロイ先には `GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` を設定します。上記の設定から読み込まれます。

3. テーブル

   デプロイ先のデータベースに作成します（[データベース](#the-database)を参照）。Better Auth は isolate ごとに最初の認証呼び出しでテーブルを確認するため、その呼び出しは D1 への往復を 2 回待ちます。確認を省く方法は[テーブル](/docs/reference/auth#tables)を参照してください。
:::

### 本番で有効になるもの

Upwind 0.10.0 からは、Cloudflare にデプロイしたアプリに Better Auth の本番用の設定が適用されます。

- **訪問者ごとのリクエスト数の[上限](https://better-auth.com/docs/concepts/rate-limit)。** 10 秒間に 100 回まで、サインイン、サインアップ、パスワードやメールアドレスの変更は 3 回までです。超えると `429` を返し、待つ秒数を `X-Retry-After` に入れます。自分のコードからの `auth.api` の呼び出しは数えません。訪問者は Cloudflare から見えたアドレスで区別するので、ほかの訪問者になりすますことはできません。
- **`Secure` 付きの Cookie。** 名前は `__Secure-` で始まります。ベース URL が `http` の場合は除きます。
- **既定の鍵は使いません。** 署名鍵がなければ、独自の `basePath` でも `500` を返します。本文は空で、設定すべき変数の名前をログに出します。

Better Auth は回数をメモリーで数えるので、Cloudflare が動かす Function のコピーごとに別々の回数になります。全体で 1 つの回数にするには、データベースに記録します。その場合は `rateLimit` テーブルも必要です。[ほかのテーブル](#the-database)と同じ方法で作成します。

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({
  rateLimit: { storage: 'database' },
});
```

0.9.0 からアップグレードしてセッション Cookie の名前に `__Secure-` が付くと、**Cloudflare への最初のデプロイで全員が一度サインアウトします。** `baseURL` または環境変数 `BETTER_AUTH_URL` ですでに HTTPS のベース URL を指定している場合は、Cookie 名は変わりません。以前の名前のままセッションを維持するには、接頭辞を無効にし、`Secure` を有効にしておきます。

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({
  advanced: { useSecureCookies: false, defaultCookieAttributes: { secure: true } },
});
```

`upwind preview` も本番として動きます。訪問者のアドレスがないので、すべてのリクエストをまとめて数えます。Safari には、`http://localhost` からの `Secure` 付き Cookie を保存しないバージョンがあります。プレビューのポートに合わせて `BETTER_AUTH_URL=http://localhost:3000` を `--env-file` に書くと、通常の Cookie になります。

ネイティブの Node.js サーバーは以前から本番として動いています。こちらも、プロキシーが伝えるまで訪問者のアドレスがわかりません。[リバースプロキシーの背後で動かす](/docs/deploy/node#behind-a-reverse-proxy)を参照してください。

### `upwind deploy` を使う場合

`deploy.secrets` にシークレット名を指定し、値は `upwind deploy` の環境変数か `--env-file` で渡します。D1 データベースを新しく作る場合は、次の例のように `deploy.storage` に指定します。[既存のデータベース](/docs/deploy/cloudflare#stores-you-already-have)を使う場合は `deploy.bindings` に指定してください。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop',
    storage: { UPWIND_D1: 'd1' },
    secrets: ['AUTH_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
  },
};
```

認証設定があるのにシークレットに署名鍵がないプロジェクトでは、デプロイが始まる前に警告が表示されます。設定ファイル自体が鍵を指定しているかどうかは、アプリのコードにしかわからないためです。`upwind preview` でも同じ警告が表示されます。[Cloudflare にデプロイする](/docs/deploy/cloudflare)を参照してください。

## パッケージ

| インポート                   | エクスポート                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/auth`        | `defineAuth(options?)`、`DEV_PROVIDER_ID`（`'upwind'`）、`overrideProviders(replace)` と `ReplaceProviders` 型（Better Auth が構築した OAuth プロバイダーを置き換えるプラグインの `init` 部分。代替プロバイダーに使用）、`missingProductionSecret(options)`（本番環境で応答を拒否するときのメッセージまたは `undefined`） |
| `@stayingupwind/auth/next`   | `toNextHandler(config)` → `{ GET, POST }`。:badge[次のリリース]{tone="next"} `PUT`、`PATCH`、`DELETE` も含む                                                                                                                                                                                                              |
| `@stayingupwind/auth/client` | `createAuthClient(options?)`; `UPWIND_AUTH_BASE_PATH` (`'/__upwind/auth'`); `DEV_PROVIDER_ID`                                                                                                                                                                                                                             |

ピア依存関係として `better-auth` 1.7.16 以上 2 未満と `next` `>=16.2.0 <17`、実行環境として Node.js 24 以降が必要です。完全なシグネチャーは[認証リファレンス](/docs/reference/auth)を参照してください。

## トラブルシューティング

| 表示や症状                                                                                                                     | 原因                                                                                                                           | 対処方法                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| サインインのリクエストに 404 が返る                                                                                            | クライアントが `/api/auth`（Better Auth のデフォルト）を呼び出しているか、`basePath` を指定したのにマウントしていません。      | `@stayingupwind/auth/client` の `createAuthClient` を使います。独自の `basePath` はマウントしてクライアントにも渡してください。                                                |
| Next.js の `basePath` があると、プロバイダーでのサインインが 404 で終わる                                                      | 0.11.0 までは、プロバイダーがブラウザーを戻すアドレスに `basePath` が含まれません。                                            | [独自のベースパス](#your-own-base-path)の手順で自分でマウントしてください。:badge[次のリリース]{tone="next"} アドレスに `basePath` が含まれます。                              |
| `trailingSlash: true` で認証リクエストがすべて 404 になる                                                                      | 0.11.0 までは、Next.js のリダイレクト先である末尾がスラッシュのパスを Better Auth が拒否します。                               | `auth.ts` で `advanced: { skipTrailingSlashes: true }` を設定してください。:badge[次のリリース]{tone="next"} `defineAuth` が設定します。                                       |
| `500` `… exports no Better Auth instance …`                                                                                    | `auth.ts` がインスタンスを別の名前でエクスポートしています。                                                                   | `auth` という名前かデフォルトでエクスポートしてください。                                                                                                                      |
| `… production run with no signing key …` または `… this run has no key to sign sessions with …`                                | デプロイ先に `AUTH_SECRET` などの鍵がありません。                                                                              | 鍵をシークレットとして設定してください。                                                                                                                                       |
| 生成されたルートについて ``Route segment config "dynamic" is not compatible with `nextConfig.cacheComponents` ``               | 0.9.0 までは、ルートが `dynamic` を設定しています。                                                                            | ルートから `export const dynamic = 'force-dynamic';` の行を削除してください。0.10.0 からは、この行のないルートが生成され、編集していないルートは書き換えられます。             |
| Auth.js を使うアプリで `Module not found: Can't resolve '@stayingupwind/auth/next'` になる                                     | 0.9.0 より前では、`app` と同じ階層の `auth.ts` をすべて Upwind の認証設定とみなしてルートを生成します。                        | そのファイルを `lib/auth.ts` などに移し、`app/%5F%5Fupwind` を削除してください。0.9.0 からは、ほかのライブラリーの設定には触れません。                                         |
| GitHub の代わりに代替プロバイダーのページが表示される                                                                          | この実行環境に認証情報も鍵もありません。                                                                                       | プロバイダーの認証情報か署名鍵を設定してください。                                                                                                                             |
| 代替プロバイダーのページが `404` になり、`upwind dev` が `upwind: the stand-in sign-in page answers only under …` をログに出す | トンネル、ポート転送、プロキシーを経由し、このマシンのものではない名前でアプリを開いています。                                 | `localhost` で開くか、実際の認証情報と署名鍵を設定してください。                                                                                                               |
| サインインに `429` が返る                                                                                                      | デプロイ先と `upwind preview` で働く Better Auth の上限です。                                                                  | `X-Retry-After` の秒数だけ待ってください。何度もサインインするテストでは、実行環境で `rateLimit: { enabled: false }` を設定します。                                            |
| 代替プロバイダーではなく GitHub が応答する、または `OAuth provider requires clientId` でサインインが失敗する                   | `.env` の `AUTH_SECRET` など、どこかに鍵か認証情報が設定されています。                                                         | ローカル作業中は設定を外すか、実際の OAuth アプリを登録してください。                                                                                                          |
| 再起動すると全員がサインアウトする                                                                                             | `.upwind/auth/secret` を削除したか、書き込めませんでした（`upwind: could not keep a development auth secret in …`）。          | `.upwind/` に書き込めるようにしてください。                                                                                                                                    |
| 認証リクエストで `` `db` found no storage published in this run, … ``                                                          | `next dev` を直接実行しているか、実行環境に D1 データベースがありません。                                                      | `upwind dev` を使ってください。ほかの環境では `database` を設定します。                                                                                                        |
| 開発中に `Database schema mismatch` … `Missing tables user, session, account, verification`                                    | 0.11.0 までは、`/__upwind/auth` へのリクエストがテーブルを作成します。その前に、ページか、独自のパスの認証が呼び出されました。 | 独自の `basePath` を外した状態で `/__upwind/auth/get-session` を 1 回開き、`upwind dev` を再起動してください。:badge[次のリリース]{tone="next"} 最初のクエリーで作成されます。 |
| デプロイ先で `Database schema mismatch` … `Missing tables` または `no such table: user`                                        | デプロイ先のデータベースでマイグレーションを実行していません。                                                                 | 上記の手順でテーブルを作成してください。                                                                                                                                       |
| `upwind build` が `[BetterAuthError]: You are using the default secret …` を表示するが成功する                                 | 0.11.0 までは、`next build` がビルド環境に署名鍵のない状態で、本番モードでルートを評価します。                                 | ビルドの修正は不要です。デプロイ先には引き続き `AUTH_SECRET` が必要です。:badge[次のリリース]{tone="next"} ビルド時に表示されなくなります。                                    |
| 認証リクエストごとに `[Better Auth]: … Base URL is not set …`                                                                  | Better Auth 自身の警告です。`baseURL` がないため、各リクエストからオリジンを取得しています。                                   | ローカルでは問題ありません。デプロイ先では Better Auth のドキュメントに従い `baseURL` または `BETTER_AUTH_URL` を設定します。                                                  |

## 関連ページ

::::cards
:::card{title="データベース（D1）" href="/docs/storage/database"}
認証に使うデータベースと、デプロイ先でのテーブルの作成方法。
:::

:::card{title="認証リファレンス" href="/docs/reference/auth"}
`@stayingupwind/auth` のすべてのエクスポートとシグネチャー。
:::

:::card{title="環境変数" href="/docs/develop/environment-variables"}
`AUTH_SECRET` と `UPWIND_AUTH_SECRET` がそれぞれ読み込まれるタイミング。
:::

:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
`deploy.secrets`、`deploy.storage` と認証に関する警告。
:::
::::
