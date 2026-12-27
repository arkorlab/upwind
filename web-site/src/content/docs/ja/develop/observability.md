---
title: ログとエラー
sidebar: ログとエラー
description: 開発時、プレビュー時、デプロイ先のログの出力先、ランタイムのログ、`instrumentation.ts`、ソースマップ、Workers Logs、SDK の `setLogContext`、`captureException`、`setErrorFilter` を説明します。
---

Upwind アプリでもログの取り方は Next.js と同じです。サーバーコードでは `console.log`、開発時には Next.js のリクエストログ、リクエストごとに処理を挟むには `instrumentation.ts` を使います。変わるのは、Cloudflare 上で Function として動くときのログの出力先と、アプリの周りのランタイムが追加する情報です。ここでは段階ごとの動作、ランタイム自身が報告するエラー、ログとユーザーを紐付けたり、アプリが捕捉したエラーをホストのエラーレポーターに送ったりする SDK のヘルパーを紹介します。

## 始める前に

- ログを読む場所を決めます。手元の環境（`upwind dev`、`upwind preview`）か、デプロイ先（Cloudflare ダッシュボード）です。

:::prompt{title="すべてのサーバーエラーをリクエスト情報と一緒に記録する" description="Upwind プロジェクトのコーディングエージェントに貼り付けてください。instrumentation.ts に onRequestError フックを追加し、エラーごとに 1 行の構造化ログを出力して開発環境で確認します。"}
この Next.js アプリに、Upwind が Cloudflare 上で動かす Function に対応したサーバー側のエラーログを追加してください。

1. プロジェクトのルートまたは `src/` で既存の `instrumentation.ts`（または `.js`）を探してください。あれば置き換えずに追記し、`register` はそのまま残してください。
2. そのファイルから `onRequestError(error, request, context)` をエクスポートしてください（型は `next` の `Instrumentation.onRequestError`）。`console.error(JSON.stringify({ level: 'error', message, digest, path: request.path, method: request.method, routePath: context.routePath, routeType: context.routeType }))` を呼び出してください。`message` には `error` が `Error` のときは `error.message`、それ以外は `String(error)` を使い、`digest` には `error.digest` があればそれを使ってください。リクエストヘッダー、Cookie、本文は記録しないでください。
3. Node.js のモジュールローダーにパッチを当てる APM やトレーシング SDK（`require-in-the-middle`、`import-in-the-middle`）は追加しないでください。Upwind のビルドで拒否されます。
4. `new Error('boom')` をスローする `GET` を備えた `app/api/boom/route.ts` を作成してください。プロジェクトのパッケージマネージャーで `dev` スクリプトを起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ってから `http://localhost:3000/api/boom` にリクエストを送り、開発サーバーの出力に `"message":"boom"` を含む JSON 行が出ることを確認してください。開発サーバーを停止し、`app/api/boom/route.ts` を削除してください。
5. `build` スクリプトを実行して成功を確認してください。

他のルート、`next.config.*`、依存関係は変更しないでください。最終的な `instrumentation.ts` の内容と確認した JSON 行を報告してください。
:::

## ログの出力先

| 段階                          | アプリの `console.*`                     | Next.js のリクエストログとエラー | ランタイムとエッジのログ                          |
| ----------------------------- | ---------------------------------------- | -------------------------------- | ------------------------------------------------- |
| `upwind dev`                  | ターミナル                               | `next dev` と同じくターミナル    | ターミナルの `upwind:` で始まる行                 |
| `upwind build`                | ターミナル（ページのプリレンダリング中） | ターミナル                       | ターミナルの `@stayingupwind/adapter:` で始まる行 |
| `upwind preview`              | ターミナル                               | —                                | ターミナル                                        |
| `upwind deploy`（Cloudflare） | 各 Function の Worker ログ               | —                                | Function とエッジの Worker ログ                   |
| `upwind start`（Node.js）     | サーバーの標準出力と標準エラー出力       | —                                | サーバーの標準出力と標準エラー出力                |

### 開発時

`upwind dev` は同じプロセス内でプロジェクトの Next.js を実行するため、`next dev` が表示するものはすべて表示されます。コンパイルメッセージ、リクエストログ、アプリの `console.*` の出力、Next.js がソースに対応付けたスタックトレース付きのエラーです。ブラウザーのエラーオーバーレイにも同じエラーが出ます。Upwind 自身の出力は `upwind:` で始まります。[開発サーバー](/docs/develop/dev-server)をご覧ください。

### プレビュー時

`upwind preview` はビルド済みの Function、エッジ、ランタイムキャッシュを Miniflare 上で動かし、Function の `console.*` を含め全 Worker のログをターミナルに出力します。実際にデプロイするバンドルでデプロイ先のログを確認できます。エラーは元のソースには対応付けられず、スタックトレースはバンドル内のコードを指します。[プレビュー](/docs/deploy/preview)をご覧ください。

### デプロイ先

Cloudflare では各 Function が `<project>-<deployment>-app` という名前の Worker になります（分割ビルドでは `-app-2` 以降もあり、ミドルウェアは `-mw`）。エッジは `<project>-edge` です。ログは Cloudflare で確認できます。

- **Workers Logs** は `deploy.logs`（後述）で有効にすると Function のログを保存し、Cloudflare ダッシュボードで検索できるようにします。Upwind はエッジでは有効にしません。
- **Live tail** はダッシュボードや Cloudflare の `wrangler tail <worker-name>` で Worker のログをリアルタイムに配信します。設定は不要です。

cron ジョブへの応答はエッジのログに出るため、Live tail（`wrangler tail <project>-edge`）で確認してください。デプロイで作られる Worker の全一覧は [Cloudflare へのデプロイ](/docs/deploy/cloudflare)をご覧ください。

### Workers Logs を有効にする

```jsonc title="upwind.jsonc"
{
  "deploy": {
    "logs": true,
  },
}
```

`deploy.logs` のデフォルトは `false` です。`true` にすると `upwind deploy` は Workers のオブザーバビリティーを有効にして各 Function をアップロードします。Cloudflare がログを保存し、ダッシュボードから検索できるようになります。エッジのログは保存されません。Cloudflare の Workers Logs の制限と料金が適用されます。設定は次回のデプロイから有効です。

## ランタイムが記録する内容

大半のエラーは Next.js が報告します。レンダリング中や Route Handler 内でスローされたエラーは Next.js が記録し、アプリのエラーページを返します。`instrumentation.ts` の `onRequestError` でも受け取れます。

**Next.js が応答する前**に Function がリクエストを振り分けたり、キャッシュを読んだり、レンダリングの準備をしたりする段階の失敗はランタイムが扱います。`console.error` で記録し、`content-type: text/plain; charset=utf-8` で `500` を返します。

| ログ                                             | レスポンス本文                   |
| ------------------------------------------------ | -------------------------------- |
| `next-runtime: request failed (<uuid>)` とエラー | `Internal Server Error (<uuid>)` |

本文には参照用の ID だけが入り、ログ行にも同じ UUID が入ります。ユーザーから報告された UUID で Function のログを検索すると、エラーとスタックトレースが見つかります。

ランタイムは検索しやすいよう、警告も 1 行 1 JSON オブジェクトで記録します。

```json nocopy
{ "level": "warn", "msg": "next-runtime: …" }
```

### パッケージのデバッグ用の出力 :badge[次のリリース]{tone="next"}

多くのパッケージは、Node.js の `util.debuglog` でデバッグ用の行を書きます。リクエストのヘッダーや、書き込み中のファイルの一部などです。Node.js と同じく、`NODE_DEBUG=needle,stream` のように環境変数 `NODE_DEBUG` でパッケージを指定するまで、ログには出ません。

### ビルド時のログ

アダプターは `next build` の最後に、`@stayingupwind/adapter:` で始まる行で検査結果を表示します。シェルを配信しないエッジランタイムのルート、`NEXT_DEPLOYMENT_ID` の未設定、ホストが提供しない機能を要求する設定ファイルなどの警告を確認してください。検査に失敗するとビルドが止まり、問題が列挙されます。[ランタイム](/docs/develop/runtimes#the-build-time-audits)をご覧ください。

## `instrumentation.ts`

Next.js の[計測用フック](https://nextjs.org/docs/app/guides/instrumentation)をそのまま使えます。

```ts title="instrumentation.ts"
import type { Instrumentation } from 'next';

export function register() {
  // isolate ごとに 1 回、Function が最初のリクエストに応答する前に実行します。
}

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(
    JSON.stringify({
      level: 'error',
      message,
      path: request.path,
      method: request.method,
      routePath: context.routePath,
      routeType: context.routeType,
    }),
  );
};
```

- **すべての Function に含まれます。** Next.js は `app` Function と `middleware` Function のどちらでも処理の前にフックを実行するため、両方にバンドルされます。分割ビルドではすべての app Function に含まれます。
- **`register()` は isolate ごとに実行されます。** Function の isolate は多数のリクエストを処理し、いつでも起動・破棄されます。単一のプロセスが常駐するわけではありません。
- **各 Function のサイズに算入されます。** フックのインポート先はすべての Function に入ります。大きな SDK をここでインポートすると、どの Function も大きくなります。[大規模アプリケーション](/docs/develop/large-apps)をご覧ください。
- **ローダーフックは使えません。** モジュールローダーを書き換えて Node.js を自動計測する SDK（`require-in-the-middle`、`import-in-the-middle`）を使うと `a module-loader hook survived bundling` でビルドに失敗します。SDK の手動設定かエッジ向けの設定を使ってください。
- **Sentry の Next.js SDK** はグローバルにある `Symbol.for('__SENTRY_SAFE_RANDOM_ID_WRAPPER__')` を見つけます。リクエストごとに応答するため、時刻や乱数の読み取りがプリレンダリングの外で行われます。[ランタイム](/docs/develop/runtimes#what-libraries-find-on-the-global)をご覧ください。
- **Node.js ターゲット**ではプロジェクトの計測処理が維持されます。

ホストは `createAdapter({ instrumentationModules })` で独自のフックを追加できます。ホストの `register` と `onRequestError` が `try` 内で先に動き、次にアプリのフックが動きます。ホスト向けのオプションは[アダプターリファレンス](/docs/reference/adapter)で説明します。

## ログに独自の ID を付ける

`@stayingupwind/sdk/logs` の `setLogContext` を使うと、ユーザーやテナントなどアプリが把握している識別子を、1 回の呼び出しに属するログに付けられます。

```ts title="app/api/orders/route.ts"
import { setLogContext } from '@stayingupwind/sdk/logs';
import { after } from 'next/server';

import { authenticate, listOrders } from '@/lib/orders';

export async function GET(request: Request) {
  const session = await authenticate(request);
  const context = { userId: session.userId, tenantId: session.tenantId };
  after(() => {
    setLogContext(context);
  });
  return Response.json(await listOrders(session));
}
```

```ts
function setLogContext(context: Readonly<Record<string, string>>): boolean;
```

- **呼び出しごとに 1 回、マップ全体を渡します。** 構造化した `console.log` レコードを同期的に 1 件書き込み、`true` を返します。
- **上限は** 16 項目です。キーは 1〜64 文字、値は 200 文字以内の文字列です。レコード全体は外枠を含めて UTF-8 で 4,096 バイト以内です。
- **不正な入力は切り詰めず、全体を拒否します。** 上限を超えるマップ、文字列以外の値、クラスのインスタンス、安全に読み取れないゲッターやプロキシー、例外をスローするコンソールの場合は `false` を返し、何も記録しません。
- **予約キーはありません。** 好きな名前を使えます。渡すのは識別子に限り、Cookie、トークン、認証情報は渡さないでください。
- **他の処理は行いません。** ネットワークリクエスト、コンソールのラップ、Promise、グローバルなリクエスト状態は使いません。
- **`after()` で応答後に実行するよう予約します。** 認証時に取得した値を使ってください。ログのためだけに共有レイアウトで Cookie を読むと、キャッシュやプリレンダリングの動作が変わります。

このレコードは Cloudflare の構造化ログに従った `"message":"upwind.custom-context.v1"` を含む JSON の 1 行で、Workers Logs で検索できます。このマーカーを認識するホストは、呼び出し前に出力された行も含め、同じ実行の他のログ行にマップを紐付けられます。ミドルウェアとアプリは別々の Function で動くので、別の実行として扱われます。

## 捕捉した例外を報告する

`@stayingupwind/sdk/errors` の `captureException` は、ブラウザーやサーバーでアプリが捕捉したエラーを、分類用のタグと一緒にホストのエラーレポーターに渡します。

```tsx title="app/settings/save-button.tsx"
'use client';

import { captureException } from '@stayingupwind/sdk/errors';

export function SaveButton({ save }: { save: () => Promise<void> }) {
  return (
    <button
      onClick={async () => {
        try {
          await save();
        } catch (error) {
          captureException(error, { tags: { area: 'settings', action: 'save' } });
          alert('Could not save. Try again.');
        }
      }}
    >
      Save
    </button>
  );
}
```

```ts
type ErrorTags = Readonly<Record<string, string>>;
interface CaptureContext {
  readonly tags?: ErrorTags | undefined;
}
function captureException(error: unknown, context?: CaptureContext): void;
```

- **値とコンテキストはそのまま転送されます。** 呼び出した時点で、ホストが `globalThis` の `Symbol.for('@stayingupwind/errors/captureException/v1')` に設定したレポーターを読み取ります。
- **ブラウザーでもサーバーでも**ホストがレポーターを設定した環境で動きます。レポーターがない場合は何もしません。`upwind dev` や `upwind deploy` によるデプロイもレポーターを設定しません。送信方法はホストが決めます。
- **タグは分類用のラベルです。** 最大 16 個で、キーは `A-Z a-z 0-9 _ . : -` の 1〜32 文字、値は 200 文字以内の文字列です。制限を外れたタグは切り詰めずに丸ごと省き、例外自体は報告します。シークレット、閲覧者の入力、クエリー付き URL、リクエストごとに固有の値（リクエスト ID やセッション ID）は入れないでください。ブラウザーで設定したタグは閲覧者のブラウザーから送信され、その閲覧者が読めます。
- **例外をスローしません。** レポーター内部の失敗は捕捉されるため、アプリ側のエラー処理に影響しません。
- **サーバーレンダリング中でも安全にインポートできます。**
- **`onRequestError` からは呼び出さないでください。** サーバーのエラーを報告するホストは、Next.js が `onRequestError` に渡すエラーも報告済みです。そこで `captureException` を呼ぶと二重に報告されます。

### 想定内のエラーを除外する

`setErrorFilter` で報告しないエラーをホストに伝えます。対象のランタイムごとに 1 回、ブラウザーでは `instrumentation-client.ts` で、サーバーでは `instrumentation.ts` の `register()` で呼び出してください。

```ts title="instrumentation-client.ts"
import { setErrorFilter } from '@stayingupwind/sdk/errors';

// 閲覧者がページを離れたことによる fetch の中断は失敗に数えません。
setErrorFilter((error) => !(error instanceof DOMException && error.name === 'AbortError'));
```

```ts title="instrumentation.ts"
import { setErrorFilter } from '@stayingupwind/sdk/errors';

import { isExpected } from '@/lib/errors';

export function register() {
  // アプリ自身が報告したものは常に送信し、ホストが検出したものはアプリのルールで判断します。
  setErrorFilter((error, { handled }) => handled || !isExpected(error));
}
```

```ts
interface ErrorReportHint {
  readonly handled: boolean;
}
type ErrorFilter = (
  error: unknown,
  hint: ErrorReportHint,
) => boolean | undefined | PromiseLike<boolean | undefined>;
function setErrorFilter(filter: ErrorFilter | undefined): void;
```

- **ホストはそのランタイムで報告するたびにフィルターに問い合わせます。** 対象はブラウザーで捕捉されなかったエラーと未処理の拒否、サーバーのリクエストエラー、`captureException` に渡された値です。`handled` は最後の場合に `true`、ホストが自ら検出した場合に `false` です。
- **戻り値または解決値が `false` の場合だけ除外します。** `true`、`undefined`、例外、Promise の拒否では報告します。フィルターが失敗した場合もすべて報告されます。
- **Promise も返せます。** ホストは結果を待つ間もレスポンスを保留しません。
- **エラーの読み取りだけに留めてください。** レンダリング中に呼ばれる場合があります。
- **ランタイムごとに 1 つ設定できます。** 後の呼び出しが前の設定を上書きします。`undefined` など関数以外の値を渡すと削除されます。
- **レポーターがない場合は呼び出されません。** `globalThis` の `Symbol.for('@stayingupwind/errors/filter/v1')` に保存され、ホストのレポーターが報告の直前に毎回読み取ります。モジュールのインポート時には読み書きが発生せず、`setErrorFilter` は例外をスローしません。

## ソースマップ

デプロイ先のログのスタックトレースは、元のソースファイルではなくバンドル内のコード（`app.cjs` など）を指します。

スタックトレースを元のソースに対応付けるホスト向けに、`createAdapter` の `sourceMaps` オプションでアダプターにデプロイ用のソースマップを含められます。

| 値                 | 効果                                                                                                                                                                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 省略または `false` | ソースマップを生成しません。                                                                                                                                                                                                                          |
| `true`             | `productionBrowserSourceMaps` と `experimental.serverSourceMaps` を有効にしてマップ付きで Function をビルドし、**すべての `.map` を静的ファイルから取り除き**、バンドルの `sourceMaps` に移します。ホストが保存するだけで配信しない Blob になります。 |
| `'project'`        | 同様の動作ですが、各 Function のマップをプロジェクトで書いたファイルに絞り、サイズを大幅に抑えます。パッケージ内のフレームはビルド後のままです。                                                                                                      |

独自の `compiler.runAfterProductionCompile` フックがマップを削除する場合でも保存されます。分割ビルドでは各 Function に合わせてマップに名前が付きます（`app-2/app-2.cjs`）。

これは**ホスト**向けのオプションです。`upwind build` と `upwind deploy` はこの設定のないアダプターのデフォルトエクスポートを使います。`upwind deploy` にはマップを読む処理もありません。

:::caution[`productionBrowserSourceMaps` はソースを公開します]
アダプターの `sourceMaps` を使わずに `next.config` で `productionBrowserSourceMaps` を自分で有効にすると、ブラウザー用の `.map` は通常の静的ファイルになります。`next start` と同じように、デプロイ先で誰でも取得できます。
:::

## トラブルシューティング

:::details[Cloudflare ダッシュボードに何も表示されない]
Workers Logs はデフォルトで無効です。`deploy.logs: true` にして再デプロイするか、設定不要の Live tail を使ってください。エッジだけでなく Function の Worker（`<project>-<deployment>-app`）も確認してください。
:::

:::details[ユーザーから `Internal Server Error (<uuid>)` が報告された]
UUID で Function のログを検索してください。`next-runtime: request failed (<uuid>)` の行にエラーとスタックトレースが記録されています。
:::

:::details[`setLogContext` が `false` を返す]
16 項目以内、キーは 1〜64 文字、値は 200 文字以内の文字列、全体で 4,096 バイト以内という制限を確認してください。通常の文字列プロパティーだけを持つプレーンオブジェクトを渡してください。
:::

:::details[APM SDK で `a module-loader hook survived bundling` と表示され、ビルドが失敗する]
SDK の Node.js 自動計測がモジュールローダーを書き換えており、Workers では使えません。`instrumentation.ts` で SDK を手動設定するか、エッジ用またはブラウザー用のパッケージを使ってください。
:::

## 関連ページ

::::cards
:::card{title="ランタイムと互換性" href="/docs/develop/runtimes"}
Function が提供する機能とビルド時の検査を説明します。
:::

:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` の出力内容と配信内容を説明します。
:::

:::card{title="プレビュー" href="/docs/deploy/preview"}
ビルド済みの Function を手元で動かし、ログを確認します。
:::

:::card{title="SDK リファレンス" href="/docs/reference/sdk"}
`./logs`、`./errors` をはじめとする全エクスポートを紹介します。
:::
::::
