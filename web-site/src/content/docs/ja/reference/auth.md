---
title: 認証リファレンス
description: '`@stayingupwind/auth` の全エクスポート、`defineAuth` が補うデフォルト値、Upwind が生成するルート、代替プロバイダー、テーブル、読み取る環境変数を説明します。'
sidebar: 認証
---

`@stayingupwind/auth` は、配信先、署名に使うキー、データの保存先、ログインを担うプロバイダーの 4 点をあらかじめ設定した [Better Auth](https://better-auth.com) です。デフォルト値が適用されるのは、自分で指定しなかったオプションだけです。このページでは全エクスポートと規則を説明します。導入手順は[認証](/docs/storage/auth)を参照してください。

::pm{type="install" pkg="@stayingupwind/auth better-auth"}

## パッケージ

| エントリーポイント           | エクスポート                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `@stayingupwind/auth`        | `defineAuth`, `DEV_PROVIDER_ID`, `overrideProviders`, `ReplaceProviders`, `missingProductionSecret` |
| `@stayingupwind/auth/next`   | `toNextHandler`                                                                                     |
| `@stayingupwind/auth/client` | `createAuthClient`, `UPWIND_AUTH_BASE_PATH`, `DEV_PROVIDER_ID`                                      |

| 要件                       | 値                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| ピア依存関係 `better-auth` | `>=1.7.16 <2`（0.10.0 以降。0.9.0 は `>=1.7.0 <2`）。自分でインストールしてください。Upwind はそのコピーを使います。 |
| ピア依存関係 `next`        | `>=16.2.0 <17`                                                                                                       |
| ルーター                   | App Router。Pages Router のみのプロジェクトではハンドラーを自分でマウント                                            |
| Node.js                    | `>=24`                                                                                                               |
| 依存関係                   | `@stayingupwind/sdk`（デフォルトのデータベース用）                                                                   |

新しいアプリでは、Better Auth 1.7.32 とその依存関係によって、アプリの Function のサイズが 1.1 MB 増えます。ページからも認証設定をインポートすると、さらに 0.85 MB 増えます。ルートは通常の Route Handler なので、Better Auth が評価されるのは初めてそのルートにリクエストが届いたときです。

## defineAuth(options)

```ts
import { defineAuth } from '@stayingupwind/auth';

function defineAuth<O extends BetterAuthOptions>(options?: O): Auth<O>;
```

省略したキーに Upwind のデフォルト値を補い、`betterAuth(options)` を返します。ほかのオプションはそのまま Better Auth に渡るため、Better Auth のドキュメントにある機能を利用できます。戻り値の型は宣言したオプションの `Auth` 型なので、`auth.api` やクライアント側の型推論にも自分のプラグインが反映されます。

| オプション        | 省略時のデフォルト値                                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `basePath`        | `'/__upwind/auth'`                                                                                                                                                                                                       |
| `database`        | プロジェクトのデータベース。実行環境で公開する唯一の D1 データベースに `@stayingupwind/sdk/db` 経由でアクセス（`prepare`、`batch`、`exec`）                                                                              |
| `secret`          | 署名キーが未設定かつ本番以外の場合は `UPWIND_AUTH_SECRET`。それ以外は省略                                                                                                                                                |
| `socialProviders` | [ゼロ設定モード](#local-development-and-the-stand-in-provider)のときだけ、オブジェクトとして宣言した各プロバイダーの `clientId` と `clientSecret` のうち未指定の項目を `'upwind-development'` で補う。それ以外は変更なし |
| `plugins`         | 指定したプラグインに続けて `upwind-fake-oauth`（ゼロ設定モードで未宣言の場合のみ）、最後に Better Auth の `nextCookies()`（未宣言の場合のみ）                                                                            |

キーを省略したとみなすのは値が `undefined` の場合だけです。`null`（Better Auth で無効にする指定）のプロバイダーは変更しません。プラグインは `id` で照合するので、自分で追加したプラグインには指定したオプションがそのまま残ります。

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

### 署名キーが設定済みとみなされる条件

次のいずれかを指定すると、署名キーが設定済みとみなされます。空の環境変数は未設定扱いですが、オプションでは `undefined` 以外なら `''` も含めて設定済みです。

| 場所       | 名前                                                                  |
| ---------- | --------------------------------------------------------------------- |
| オプション | `secret` または `secrets`（`undefined` 以外の値）                     |
| 環境変数   | `BETTER_AUTH_SECRET`、`AUTH_SECRET`、`BETTER_AUTH_SECRETS` のいずれか |

`UPWIND_AUTH_SECRET` は含まれません。これは `upwind dev` と `upwind build` がアプリに渡す開発用キーです。キーが未設定で `NODE_ENV` が `production` でない場合のみ読み取ります。

### 本番環境

`NODE_ENV` が `production` と完全に一致する場合に本番とみなします。アダプターはビルド時に `process.env.NODE_ENV` という式をこの値に置き換えるため、すべてのデプロイが該当します。

- 本番で署名キーが未設定でも、デフォルトのシークレットは補いません。ルートは `500` を返します（[toNextHandler](#tonexthandlerconfig) を参照）。
- 本番ではテーブルを作成しません。
- ローカル開発以外では代替プロバイダーを追加しません。
- Cloudflare では、各 Function がアプリのコードを実行する前に `NODE_ENV` を `production` に設定します。Better Auth はその値を読み取り、リクエスト数の制限と `Secure` 付きの Cookie を有効にします。どの `basePath` でも既定の鍵は使えません。[本番で有効になるもの](/docs/storage/auth#what-production-turns-on)を参照してください。

## ローカル開発と代替プロバイダー

OAuth 認証情報も署名キーもない場合、`defineAuth` は `upwind-fake-oauth` プラグインを追加し、プロバイダーをアプリ自身が提供する代替プロバイダーに置き換えます。この場合、`signIn.social({ provider: 'github' })` の接続先は GitHub ではなくローカルのログインページです。

以下をすべて満たす場合に**ゼロ設定モード**が有効になります。

| 条件                       | 判定方法                                                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ローカル開発である         | `NODE_ENV` が `development` **かつ** `UPWIND_AUTH_LOCAL_DEV` が `1`                                                                                            |
| 署名キーが未設定           | [前述の条件](#what-counts-as-a-configured-signing-key)に従う                                                                                                   |
| オプションに認証情報がない | 宣言した各プロバイダーに空でない `clientId`、`clientSecret`、`clientKey`（文字列、または空でない文字列を含む配列）がなく、関数として宣言したプロバイダーもない |
| 環境変数に認証情報がない   | 宣言したどのプロバイダー ID に対しても `<ID>_CLIENT_ID`、`<ID>_CLIENT_SECRET`、`<ID>_CLIENT_KEY` が未設定（ID は大文字で指定。例 `GITHUB_CLIENT_ID`）          |

`upwind dev` は待ち受けソケットから得たアドレスに応じて `UPWIND_AUTH_LOCAL_DEV` を設定します。ループバック（`127.0.0.0/8` または `::1`）なら `1`、ワイルドカードを含むそれ以外なら `0` です。`upwind dev` はデフォルトで `127.0.0.1` にバインドするので、代替プロバイダーをそのまま使えます。`--hostname` がループバック以外なら同じマシンからアクセスしても無効です。`upwind dev` 以外で起動したサーバーでも有効になりません。

ログインページは、リクエストごとに宛先のホスト名も確認します。`Host` と `X-Forwarded-Host` にあるすべての名前が、`localhost`、`.localhost` の下の名前、ループバックアドレス、`upwind dev` の `--hostname` のいずれかであれば応答します。トンネル経由などのそれ以外のリクエストには `404` を返し、理由を `warn` レベルでログに出します。

### 代替プロバイダーの動作

| 動作             | 詳細                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| プロバイダー ID  | 宣言した各プロバイダーの ID と名前を維持。宣言がなければ ID が `upwind`（`DEV_PROVIDER_ID`）、名前が「a provider you have not chosen yet」のプロバイダー 1 件を使用                                                                                                                                                                                                                         |
| 認可 URL         | `<basePath>/fake/authorize?provider=<id>&state=<state>`。デフォルトは `/__upwind/auth/fake/authorize`                                                                                                                                                                                                                                                                                       |
| ページ           | `email` なしの `GET` では「upwind is standing in for &lt;name&gt;」という HTML フォームを返す（名前は `GitHub` などのプロバイダーの表示名）。入力候補は `dev@localhost`。`cache-control: no-store`                                                                                                                                                                                          |
| ログイン         | `email` 付きの `GET` では `<basePath>/callback/<id>?code=…&state=…` への `302` を返す。コードは認証用シークレットを使い HMAC-SHA-256 で署名した本人情報で、有効期限は 5 分                                                                                                                                                                                                                  |
| ユーザー         | `email` は入力どおり、`emailVerified: true`、`name` はアドレスのローカル部から生成（`jane.doe@x` → `jane doe`）。アカウント ID は `<provider>:<email>`                                                                                                                                                                                                                                      |
| 拒否条件         | ローカル開発以外、このマシン宛てでないリクエスト、リクエストなしで `auth.api` 経由で呼び出した場合、未知の `provider`、空の `state` には `cache-control: no-store` 付きで `404` を返す                                                                                                                                                                                                      |
| ネットワーク通信 | なし。トークン交換とユーザー情報の取得は関数呼び出しで完結                                                                                                                                                                                                                                                                                                                                  |
| ログ出力         | 認証インスタンスの起動時に Better Auth のロガーから `info` レベルで出力。デフォルトの `warn` レベルでは表示されないため、確認するには `logger: { level: 'info' }` を設定。出力は `upwind is standing in for github: this project has no OAuth credentials and no AUTH_SECRET, so no request leaves this machine. Set them and the real provider answers instead.`（プロバイダー ID を表示） |

たとえば `GITHUB_CLIENT_ID` と `GITHUB_CLIENT_SECRET` を設定すると、上記の条件が満たされなくなり、すぐに代替プロバイダーが無効になります。ログイン処理のコードを変更する必要はありません。

```tsx title="app/sign-in.tsx"
'use client';

import { DEV_PROVIDER_ID } from '@stayingupwind/auth/client';

import { authClient } from '../auth-client';

export function SignIn() {
  return (
    <button onClick={() => authClient.signIn.social({ provider: DEV_PROVIDER_ID })}>Sign in</button>
  );
}
```

## Upwind が生成するルート

プロジェクトに認証設定がある場合、`upwind dev` と `upwind build` はそれを `/__upwind/auth` にマウントする Route Handler を生成します。

| 項目           | 値                                                                                                                                                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 認証設定       | `app` または `pages` のあるディレクトリー（プロジェクトルートまたは `src`）で `auth.ts`、`auth.tsx`、`auth.mts`、`auth.js`、`auth.jsx`、`auth.mjs` の順に探し、最初に見つかったファイル。対象になるのは、プロジェクトに `@stayingupwind/auth` がインストールされているか、ファイルの中にその名前がある場合だけです。Auth.js など、ほかのライブラリーの `auth.ts` には触れません |
| ルートファイル | `<app>/%5F%5Fupwind/auth/[...all]/route.ts`。認証設定が JavaScript なら `route.js`。`_` で始まるフォルダーは非公開になるため、`%5F` を使ってルーティング対象にする                                                                                                                                                                                                              |
| 生成時期       | `upwind dev` と `upwind build` の開始時（Vercel を含む）に、ファイルがなければ生成し、未編集の生成ルートは必要に応じて更新                                                                                                                                                                                                                                                      |
| 編集後の扱い   | 一度編集すると Upwind は再生成しない。別の言語で手書きのルートを用意すると Upwind が自分で生成したファイルを削除                                                                                                                                                                                                                                                                |
| 削除           | 認証設定を削除すると次の実行時に未編集のルートを削除。生成したフォルダーも空であれば削除                                                                                                                                                                                                                                                                                        |

```ts title="app/%5F%5Fupwind/auth/[...all]/route.ts" nocopy
// アプリと同じ場所に認証設定があるため、upwind が生成したファイルです。
//
// この設定を /__upwind/auth にマウントします。コミットや編集は自由です。
// 認証設定を削除すると、このファイルも削除されます。一度編集すると upwind は手を加えません。
import { toNextHandler } from '@stayingupwind/auth/next';

import * as config from '../../../../auth';

export const { GET, POST } = toNextHandler(config);
```

**0.10.0 で TypeScript を使う場合は `auth.ts` を推奨します。** Upwind は `auth.mts` も検出しますが、Next.js 16.5.3 や `moduleResolution: "bundler"` を使う TypeScript は上の拡張子なしのインポートを解決できません。`Can't resolve '../../../../auth'` や `TS2307` が出たら `auth.ts` に名前を変更してください。

0.11.0 以降は、`auth.mts` の場合だけ、生成ルートは拡張子を含めて `../../../../auth.mts` を読み込みます。`allowImportingTsExtensions` の設定にかかわらずビルドできるよう、このインポートの 1 行だけに `@ts-ignore` を付けます。`auth.mts` への変更時も別の拡張子に戻すときも、次の実行時に未編集のルートを更新します。編集済みならインポートを自分で直してください。

Upwind 0.10.0 以降は、0.9.0 以前に生成したルートが未編集なら、`export const dynamic = 'force-dynamic'` の行を削除します。`cacheComponents: true` の場合、Next.js は `dynamic` を受け付けません。ルートを編集済みで Cache Components を使う場合は、この行を自分で削除してください。

以下は CLI が警告を表示して処理を続けるケースです。

| メッセージ                                                                                                                                                                                      | タイミング                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| ``upwind: <file> is not where Next.js looks for a root file — it reads them from <rootDir>, which is where `app` or `pages` is. Nothing reads it where it is, upwind included.``                | 認証設定がルートにあり `app` が `src` 内にある、またはその逆                                                   |
| ``upwind: <config> is an auth config, but this project has no `app` directory — mount it yourself, or give the config a base path of its own and /__upwind/auth stops being upwind's to serve`` | Pages Router のみ                                                                                              |
| `upwind: could not write <file>, so /__upwind/auth is served by whatever is there now (<reason>)`                                                                                               | ルートを書き込めなかった                                                                                       |
| `upwind: could not remove <file>, and <why>`                                                                                                                                                    | 認証設定がなくなったか別言語のルートに置き換わったため生成済みルートを削除する必要があったが、削除できなかった |
| `upwind: could not keep a development auth secret in <file>, so sessions will not survive a restart (<reason>)`                                                                                 | `.upwind/auth/secret` に書き込めなかった                                                                       |
| `upwind: could not set this project's authentication up (<reason>)`                                                                                                                             | その他の処理に失敗した                                                                                         |

### 開発用シークレット

`upwind dev` と `upwind build` は `.upwind/auth/secret` にキーを保存します。ランダムな 32 バイトを base64url でエンコードし、ファイルモードを `0600` にします（実行のたびに復元）。削除した場合だけ再生成されます。アプリには `UPWIND_AUTH_SECRET` として渡すため、再起動してもセッションが維持されます。本番で読み取ることはなく、デプロイ先にも渡しません。

### 独自のベースパス

`basePath` が `/__upwind/auth` と異なる場合、生成ルートは `404` を返します。Better Auth の `toNextJsHandler` で自分でハンドラーをマウントし、クライアントにも同じパスを設定してください。このハンドラーを使う場合は、開発用のデフォルトの D1 データベースでも[テーブル](#tables)を自分で作成する必要があります。

**設定ファイルが `auth.mts` の場合**は、以下の 2 つのルートの例で `import { auth } from '../../../../auth.mts';` と書いてください。Next.js プロジェクトで `noEmit: true` を使っている場合は、`tsconfig.json` の `compilerOptions` に `allowImportingTsExtensions: true` を設定します。

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({ basePath: '/api/auth' });
```

```ts title="app/api/auth/[...all]/route.ts"
import { toNextJsHandler } from 'better-auth/next-js';

import { auth } from '../../../../auth';

export const { GET, POST } = toNextJsHandler(auth);
```

```ts title="auth-client.ts"
import { createAuthClient } from '@stayingupwind/auth/client';

export const authClient = createAuthClient({ basePath: '/api/auth' });
```

Next.js の `basePath` が `/docs` の場合は、上の両方の呼び出しで `/docs/api/auth` を指定します。ファイルの場所は `app/api/auth/[...all]/route.ts` のままです。

開発時にデフォルトの D1 データベースでテーブルの自動作成を使うには、上のルートファイルを次の内容に置き換えます。3 か所の `basePath` には、Next.js のプレフィックスがあればそれも含めて同じ値を指定してください。ページから `auth.api` を呼ぶ前に、そのパスの末尾に `/get-session` を付けた URL を一度開きます。

```ts title="app/api/auth/[...all]/route.ts"
import { toNextHandler } from '@stayingupwind/auth/next';

import { auth } from '../../../../auth';

export const { GET, POST } = toNextHandler({ auth }, { basePath: '/api/auth' });
```

## toNextHandler(config)

```ts
import { toNextHandler } from '@stayingupwind/auth/next';

function toNextHandler(
  config: Record<string, unknown>,
  options?: { readonly basePath: string },
): {
  readonly GET: (request: Request) => Promise<Response>;
  readonly POST: (request: Request) => Promise<Response>;
};
```

第 2 引数は省略可能で、マウント先のパスを指定できます。0.10.0 では第 2 引数を指定せず、`/__upwind/auth` を使います。

認証設定モジュールの名前空間を受け取り、`GET` と `POST` のハンドラーを返します。リクエストごとに次の処理を順番に行います。

| 手順 | 確認内容                                                                                                     | 失敗時の応答                                                                                                                                                                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `config.auth`（なければ `config.default`）が `handler` 関数と `options` オブジェクトを持つオブジェクトである | `500`、`text/plain; charset=utf-8`、`cache-control: no-store`。本文は ``@stayingupwind/auth: the auth config beside this app exports no Better Auth instance. Export it as `auth`, or as the module's default:`` に続けて `export const auth = defineAuth();` |
| 2    | 認証設定の `basePath` がマウント先（デフォルトは `/__upwind/auth`）と完全に一致する                          | `404`、本文なし、`cache-control: no-store`                                                                                                                                                                                                                    |
| 3    | 署名キー未設定の本番環境ではない                                                                             | `500`、同じヘッダー、[`missingProductionSecret`](#missingproductionsecretoptions) のメッセージ                                                                                                                                                                |
| 4    | テーブルを作成（開発時のみ。[テーブル](#tables)を参照）                                                      | マイグレーションのエラーを送出                                                                                                                                                                                                                                |
| 5    | —                                                                                                            | `auth.handler(request)`                                                                                                                                                                                                                                       |

通常の `betterAuth(…)` のエクスポートでも、マウント先と同じ `basePath` を明示すれば使えます。

## missingProductionSecret(options)

```ts
function missingProductionSecret(options: {
  secret?: string;
  secrets?: unknown;
  basePath?: string;
}): string | undefined;
```

本番環境で[署名キーが未設定](#what-counts-as-a-configured-signing-key)の場合を除き、`undefined` を返します。該当する場合の戻り値は次のとおりです。

```text nocopy
@stayingupwind/auth: this is a production run with no signing key, so /__upwind/auth cannot answer. Set AUTH_SECRET in the deployment's environment — the value upwind keeps in .upwind/ is this machine's own and is deliberately not read here.
```

`basePath` を指定した場合は、メッセージにそのパスが表示されます。

## overrideProviders(replace)

```ts
type ReplaceProviders = (ctx: AuthContext) => readonly OAuthProvider[];
function overrideProviders(replace: ReplaceProviders): Pick<BetterAuthPlugin, 'init'>;
```

Better Auth が宣言済みプロバイダーを構築した後に、コンテキストの `socialProviders` を `replace` の戻り値に置き換えるプラグインの `init` 部分です。自分のプラグインにスプレッド構文で組み込めば、認可 URL、コード交換、ユーザー情報の取得という OAuth フローの各段階を置き換えられます。代替プロバイダーもこれを利用しています。

```ts
import { overrideProviders } from '@stayingupwind/auth';
import type { BetterAuthPlugin } from 'better-auth';

export const onlyGithub = (): BetterAuthPlugin => ({
  id: 'only-github',
  ...overrideProviders((ctx) => ctx.socialProviders.filter((p) => p.id === 'github')),
});
```

## DEV_PROVIDER_ID

```ts
const DEV_PROVIDER_ID = 'upwind';
```

プロバイダーの宣言がないときに使う代替プロバイダーの ID です。`@stayingupwind/auth` と `@stayingupwind/auth/client` の両方からエクスポートされ、クライアント版はほかに何もインポートしません。

## createAuthClient(options)

```ts
import { createAuthClient } from '@stayingupwind/auth/client';

// createBetterAuthClient は 'better-auth/react' の `createAuthClient`
type ClientOptions = NonNullable<Parameters<typeof createBetterAuthClient>[0]>;
function createAuthClient<O extends ClientOptions>(
  options?: O,
): ReturnType<typeof createBetterAuthClient<O>>;
const UPWIND_AUTH_BASE_PATH: '/__upwind/auth';
```

`better-auth/react` の `createAuthClient` で、`basePath` のデフォルトを `/__upwind/auth` にしたものです。指定した `basePath` が優先され、`basePath: undefined` にはデフォルト値が入ります。その他のオプションはすべて Better Auth と同じです。Better Auth のクライアントを直接使う場合は `UPWIND_AUTH_BASE_PATH` を渡します。

```ts title="auth-client.ts"
import { UPWIND_AUTH_BASE_PATH } from '@stayingupwind/auth/client';
import { createAuthClient } from 'better-auth/react';

export const authClient = createAuthClient({ basePath: UPWIND_AUTH_BASE_PATH });
```

## テーブル

次の両方を満たす場合だけ、`toNextHandler` は最初のリクエストを処理する前に Better Auth のマイグレーション（`ctx.runMigrations()`）を実行してテーブルを作成します。

- 本番環境ではない
- `database` がデフォルトのプロジェクトデータベースであり、独自に設定したものではない

実行は 1 プロセス内の各データベースにつき 1 回です。失敗するとそのリクエストにエラーが返り、次のリクエストで再試行します。デフォルトでは `user`、`session`、`account`、`verification` のテーブルと、`session.userId`、`account.userId`、`verification.identifier` のインデックスを作成します。

マイグレーションを行うのは `toNextHandler` だけです。ページやアクションから呼んだ `auth.api` は実行しません。Better Auth はインスタンスでの初回クエリー時にスキーマを確認し、不一致があればそのインスタンスでマイグレーションするまで記憶します。そのため新規プロジェクトで `/__upwind/auth` にリクエストが届く前にページがセッションを読み取ると、開発サーバーを再起動するまで `Database schema mismatch`（`Missing tables user, session, account, verification`）を返します。独自に設定したデータベースとすべてのデプロイ先のデータベースでは、Better Auth CLI で自分でマイグレーションしてください。デフォルトのデータベースには実行環境で唯一の D1 を使うため、[SDK の規則](/docs/reference/sdk#errors)が適用されます。D1 が 0 個または複数なら最初のクエリーで例外が発生します。

## 環境変数

| 変数                                                       | 読み取り元                         | 効果                                                                                                                                                        |
| ---------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_SECRETS` | `@stayingupwind/auth`、Better Auth | 署名キー。設定するとゼロ設定モードと開発用シークレットが無効になる。本番では必須                                                                            |
| `<PROVIDER>_CLIENT_ID`, `_CLIENT_SECRET`, `_CLIENT_KEY`    | `@stayingupwind/auth`              | 宣言済みプロバイダーで 1 つでも指定するとゼロ設定モードが無効になる。`@stayingupwind/auth` は設定の有無のみ確認するため、値はオプションでプロバイダーに渡す |
| `NODE_ENV`                                                 | `@stayingupwind/auth`、Better Auth | `production` で本番用ルールを有効化                                                                                                                         |
| `BETTER_AUTH_URL`                                          | Better Auth                        | `baseURL` を設定していないときのベース URL。Better Auth は本番でどちらかを設定するよう求めている。ない場合はリクエストごとにアドレスを読み取る              |
| `UPWIND_AUTH_SECRET`                                       | `@stayingupwind/auth`              | 内部用。`upwind dev` と `upwind build` が渡す開発用シークレット                                                                                             |
| `UPWIND_AUTH_LOCAL_DEV`                                    | `@stayingupwind/auth`              | 内部用。`upwind dev` のバインド先がループバックのとき `1`。代替プロバイダーに必須                                                                           |
| `UPWIND_AUTH_LOCAL_HOST`                                   | `@stayingupwind/auth`              | 内部用。バインド先がループバックのときの `upwind dev` の `--hostname`。代替プロバイダーのページが応答する名前の 1 つ                                        |

空の値は未設定扱いです。Upwind が読み取る全変数は[環境変数リファレンス](/docs/reference/environment-variables)を参照してください。

## 関連ページ

::::cards
:::card{title="認証" href="/docs/storage/auth"}
アプリにログイン機能を追加する手順です。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
デフォルトの `database` が使うデータベースの検索方法を説明します。
:::

:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` とそのアドレス、`/__upwind` 配下のパスを紹介します。
:::
::::
