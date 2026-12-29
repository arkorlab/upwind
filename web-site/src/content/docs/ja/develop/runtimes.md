---
title: ランタイムと互換性
sidebar: ランタイム
description: ビルド後のサーバーコードが動く環境（`nodejs_compat` を有効にした Cloudflare Workers）、インポート可能なもの、エッジランタイムと WebAssembly の扱い、デプロイ後の問題を事前に検出してビルドを止める検査を説明します。
---

Cloudflare にデプロイすると、アプリのサーバーコードは Node.js を離れて **Function** の中で動きます。これはアダプターが `next build` の出力から作る Cloudflare Worker で、Node.js 互換機能を有効にした Cloudflare の `workerd` ランタイム上で実行されます。ほとんどの Next.js アプリで違いは意識せずに済みます。このページでは、Function で使えるものと使えないもの、500 エラーになるコードをビルド時に見つける仕組みを紹介します。

## 始める前に

- [Upwind の仕組み](/docs/concepts/how-it-works)をまだ読んでいなければ、まずご覧ください。このページで扱う `app` Function と `middleware` Function について説明しています。
- `upwind build` でビルドできるプロジェクトを用意してください。このページで紹介するチェックは、すべてビルドの最後に実行されます。

:::prompt{title="アプリのランタイム互換性を確認する" description="Upwind プロジェクトで使っているコーディングエージェントに貼り付けてください。アプリをビルドし、アダプターの検査結果を読んで、Cloudflare Workers で実行できないものを報告します。"}
この Next.js アプリのサーバーコードが Upwind の Cloudflare 上の Function で動くかを確認し、動かないものを報告してください。

1. プロジェクトの `build` スクリプトを、既存のパッケージマネージャーで実行してください。`@stayingupwind/adapter: the app Function would not run:` または `@stayingupwind/adapter: the middleware Function would not run:` で始まるメッセージで失敗した場合、列挙された問題をすべて報告に転記してください。`@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:` の場合も同じです。
2. ビルドに成功した場合は、出力に `Workers cannot run these parts of the packages this application uses` があれば、その下でパッケージ名を示している行をすべて転記してください。続いて `.arkor/dependencies.json` を開き、各 Function の非圧縮サイズ（MiB 単位、上限は 64 MiB）、サイズが大きい順に上位 5 パッケージ、`warnings` の全エントリーを列挙してください。Upwind 0.9.0 のビルドで `warnings` がなければ、代わりに `externals` と `dynamicRequires` の全エントリーを列挙してください。
3. サーバーコード（`app/`、`pages/api/`、`proxy.ts`／`middleware.ts`、`instrumentation.ts` と、それらがインポートするコード）から `require('vm')`、`node:vm`、`eval(`、`new Function(`、`process.dlopen`、`.node` のインポート、`export const runtime = 'edge'` を探してください。
4. 問題ごとに、原因のファイルとパッケージを示し、このページの対処方法を提案してください。ライブラリーの WebAssembly 版や純粋な JavaScript 版の利用、任意の読み込みを `try`／`catch` で囲む処理、リクエスト処理の外への移動、Node.js ターゲットの利用が候補です。

報告だけを行い、コード、依存関係、設定は変更しないでください。
:::

## Workers ランタイム

アダプターがビルドする Function（`app`、`middleware`、分割ビルドでの `app-2` 以降）はすべて同じ設定でアップロードされます。

| 設定                           | 値           | 理由                                                                                                                                                                                                                                          |
| ------------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 互換日付                       | `2026-09-15` | Cloudflare が既定値を変えてもデプロイの挙動が変わらないよう固定                                                                                                                                                                               |
| `nodejs_compat`                | 有効         | Node.js 組み込みモジュール（`node:buffer`、`node:crypto`、`node:stream`、`node:async_hooks` など）と `process` を提供                                                                                                                         |
| `global_fetch_strictly_public` | 有効         | 自分のホスト名への `fetch()` が `next start` と同様にフロントドアを経由してアプリに届く。無効だと Next.js 自身へのリクエスト（ページに転送する Server Action、リダイレクト後の RSC ペイロード）がゾーンのオリジンに届き、`522` で失敗するため |
| `fetch_redirect_error`         | 有効         | :badge[次のリリース]{tone="next"} `fetch(url, { redirect: 'error' })` が Node.js と同じく、サーバーがリダイレクトを返したときに失敗する。無効だと、この `fetch()` は何も送らずに必ず例外を投げるため                                          |
| `enable_request_signal`        | 有効         | :badge[次のリリース]{tone="next"} 応答の前にクライアントが離れると、`next start` と同様に `request.signal` が中止される。0.10.0 以前では [Go](/docs/develop/go) を使う場合だけ有効                                                            |

`global_fetch_strictly_public` はゾーン全体に適用されます。ゾーン内のどのホスト名への `fetch()` も、必ずそのゾーンの Workers とセキュリティー機能を通り、オリジンには直接届きません。エッジが[自分で取得するもの](/docs/concepts/requests#fetching-from-your-own-zone)にも適用されます。[Go プロキシー](/docs/develop/go-proxy)があるビルドの Function では `request_signal_passthrough` も有効になります。

### ランタイムが提供するもの

- **Web API**。`fetch`、`Request`、`Response`、`Headers`、`URL`、ストリーム、`crypto.subtle`、`TextEncoder`、`structuredClone`、`WebSocketPair`。
- **Node.js と同じフォームの読み取り**。:badge[次のリリース]{tone="next"} 空のままのファイル入力は、`formData()` で空の `File` になります。0.10.0 以前では空文字列です。
- **Node.js 組み込みモジュール**。`nodejs_compat` を有効にすると、すべての組み込みモジュールのインポートを解決できます。ただし `workerd` に未実装のものは使うと例外を投げるスタブです。そこで、ビルド時に動作確認済みの一覧と照合します（[提供が確認できないインポート](#unknown-imports)を参照）。
- **ほかのサーバーへのリクエスト**。`fetch` のほか、多くのパッケージが使う `node:http` と `node:https` でも送れます。:badge[次のリリース]{tone="next"} リダイレクト、タイムアウト、アップロード、圧縮されたレスポンス、Cookie の扱いは Node.js と同じです。Stripe、OpenAI、Google、AWS のクライアントや、`axios`、`node-fetch`、`undici`、`got`（14 以降）は、そのまま動きます。`ws` で、ほかのサーバーの WebSocket に接続することもできます。
- **TCP 接続**。`node:net` と `node:tls` で開けます。:badge[次のリリース]{tone="next"} [PostgreSQL、MySQL、MongoDB、Redis のドライバー](/docs/storage/external-databases)が Node.js と同じように動き、`nodemailer` はポート 465 と 587 でメールを送れます。[`ssh2`](#ssh-connections-with-ssh2) を使った SSH 接続もできます。Cloudflare はポート 25 への接続を遮断しています。0.9.0 では、メールは `nodemailer@9` を使ってポート 465 で送ってください。
- **`process.env`**。Function のテキストとシークレットのバインディングから設定します。[環境変数](/docs/develop/environment-variables#at-request-time-on-cloudflare)をご覧ください。
- **`globalThis.AsyncLocalStorage`**。Next.js の各モジュールの実行前に `node:async_hooks` から設定します。Next.js はグローバルからこの値を読みますが、`workerd` ではモジュール内にしかないためです。
- **`/bundle` のファイルシステム**。ここは `process.cwd()` でもあります。サーバーコードが `node:fs` で読み込むファイルのうち、`next build` がトレースしたものだけを保持します（後述）。読み取り専用のデータで、書き込めるディスクはありません。:badge[次のリリース]{tone="next"} `path.resolve` に渡した相対パスも、`node:fs` と同じくここを起点に解決します。
- **モジュールの宣言どおりの strict モード**。:badge[次のリリース]{tone="next"} `"use strict"` で始まる CommonJS モジュールは、`next start` と同じく strict モードで動きます。0.9.0 では、Next.js 自身のモジュールと、ビルドがサーバーチャンクに含めないパッケージが非 strict モードで動きます。凍結したオブジェクトへの書き込みは無視され、宣言のない名前への代入はグローバル変数を作ります。これらと一緒にバンドルされる ES モジュールは、引き続き非 strict モードで動きます。

### ランタイムが提供しないもの

- **ネイティブアドオン。** Worker は `.node` ファイルを `process.dlopen` で読み込めません。[Node.js のネイティブアドオン](#native-nodejs-addons)をご覧ください。
- **文字列からのコード生成。** Workers は `eval()` と `new Function()` を拒否し、`node:vm` も動きません。`firebase-admin/firestore` のように、読み込み時に `eval()` か `new Function()` を使うパッケージでは、ビルドは成功し、ルートが 500 を返します。`ajv` や `handlebars` などの代わりは[npm パッケージ](/docs/develop/npm-packages#code-made-from-strings)に、`vm` については[ビルド時の検査](#the-build-time-audits)にまとめています。`@next/mcp` で作った MCP サーバーは動きます。`upwind build` が Function に MCP SDK の Workers 用バリデーターを組み込み、`new Function()` なしでツールのスキーマを検証するためです。
- **リクエスト時のバイト列からの WebAssembly コンパイル。** `.wasm` をインポートして同梱してください。[WebAssembly](#webassembly) をご覧ください。Prisma 7 には、[そのための設定](/docs/storage/database#prisma)があります。:badge[次のリリース]{tone="next"} [WebAssembly を内蔵するパッケージ](#packages-with-their-own-webassembly)がそのまま動きます。
- **常駐プロセス。** 1 つの isolate が同時に多数のリクエストを処理し、リクエストの合間に破棄されることもあります。モジュール内のメモリーは isolate ごとに独立しており、共有されません。接続は、それを開いたリクエストだけのものです。[モジュールスコープで作った PostgreSQL クライアント](/docs/storage/external-databases)はリクエストごとに用意されるため、そのまま動きます。:badge[次のリリース]{tone="next"} [MySQL、MongoDB、Redis のクライアント](/docs/storage/external-databases#what-works)も同じです。
- **待ち受けソケット。** Function 内で `listen()` を呼び出してもエラーにはなりませんが、サーバーに接続は届きません。

### 時間の制限とリージョン

Next.js は、ルートセグメント設定の `maxDuration` と `preferredRegion` の扱いをプラットフォームに任せています。Upwind は、Cloudflare でも Node.js でもどちらも適用しません。

- **リクエストの長さに制限はありません。** クライアントが接続している間は続けられます。Cloudflare が制限するのは CPU 時間です。データベース、モデル、他のサーバーの応答を待つ時間は含まれません。1 リクエストあたり Workers Paid では 30 秒、Workers Free では 10 ミリ秒です。これは [Cloudflare の既定値](https://developers.cloudflare.com/workers/platform/limits/#cpu-time)で、`upwind deploy` が独自の制限を設定することはありません。
- **レスポンス後の処理は 30 秒までです。** レスポンスを送り終えるかクライアントが切断した後、`after()` と `waitUntil` の処理を Cloudflare が続けさせるのはこの時間までです。
- **Function は特定のリージョンではなく、各訪問者の近くで動きます。** Cloudflare は Worker 全体を特定のリージョンの近くに配置できますが、ルートごとには配置できません。`upwind deploy` は配置を指定しません。

[Node.js ターゲット](/docs/deploy/node)では `next start` と同じく、リクエストは処理が終わるまで続き、サーバーは起動した場所で動きます。どちらのターゲットでも、遅い処理を打ち切るには `fetch(url, { signal: AbortSignal.timeout(5000) })` のようにルート自身で制限してください。

:badge[次のリリース]{tone="next"} ビルドは、どちらかを設定しているルートを表示します。

```text nocopy
@stayingupwind/adapter: `maxDuration` is not applied: on Cloudflare a request may last as long as its client waits, and its CPU time is what is limited. Set for /api/chat, /reports/[id].
```

### ライブラリーが参照するグローバル値

1 つの isolate で多数のリクエストを同時に処理するため、ライブラリーがグローバルから読み取る次の 2 つの値は処理中のリクエストに応じて返します。

| グローバル値                                      | 参照元                                                 | 内容                                                                                                                                     |
| ------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Symbol.for('@vercel/request-context')`           | `track()`（`@vercel/analytics/server` に含まれる関数） | リクエストのヘッダー、URL、`waitUntil`                                                                                                   |
| `Symbol.for('__SENTRY_SAFE_RANDOM_ID_WRAPPER__')` | Sentry の Next.js SDK                                  | 乱数と時刻の読み取りを実行する仕組み。Next.js のプリレンダリング中でも読み取りだけをその外で実行し、プリレンダリングが中断されるのを回避 |

## サーバーコードが読むファイル

Function のコードはバンドル済みなので、`require` や `import` はファイルシステムにアクセスしません。一方、**データ**として `node:fs` 経由でファイルを読む場合はファイルシステムを使います。

```ts title="app/terms/page.tsx"
import { readFileSync } from 'node:fs';
import path from 'node:path';

export default function Terms() {
  const text = readFileSync(path.join(process.cwd(), 'content/terms.md'), 'utf8');
  return <article>{text}</article>;
}
```

`next build` はこの読み取りをトレースし、`content/terms.md` をページのファイル一覧に追加します。アダプターはこのファイルを Function とともに `/bundle/content/terms.md` にアップロードします。ここは `process.cwd()` を起点とするパスです。`new URL('./data.json', import.meta.url)` で参照するファイルも同様に同梱されます。

- **トレースされたファイルだけが同梱されます。** Next.js が静的に特定できないパスはトレースされません。`outputFileTracingIncludes` を `next.config` に指定して追加してください。
- **コードファイルはデータとして同梱されません**（`.js`、`.ts`、`.mjs`、`.wasm`、`.node`、`.map` など）。`next build` が生成したファイルも同様です。
- :badge[次のリリース]{tone="next"} **パッケージが読むファイルは、パッケージと一緒に同梱されます。** WebAssembly も含みます。[npm パッケージ](/docs/develop/npm-packages#files-a-package-reads)をご覧ください。0.9.0 では、パッケージ内のファイルは同梱されません。
- **モジュール名とファイル名が衝突する場合**、ビルドは次のエラーで失敗します。`@stayingupwind/adapter: the application reads X, which the app Function carries a module of its own under; rename the file`

### Function に同梱する型宣言

Twoslash、ドキュメントのレンダラー、プレイグラウンドなど、応答時に TypeScript を実行するサーバーコードではリクエスト時に `.d.ts` ファイルが必要です。`outputFileTracingIncludes` でトレースした型宣言は、各パッケージのトレース済み `package.json` とともに、TypeScript が `/bundle` から検索するときの名前で同梱されます。

```ts title="next.config.ts"
const config: NextConfig = {
  outputFileTracingIncludes: {
    '/playground': [
      './node_modules/@types/react/**/*.d.ts',
      './node_modules/@types/react/package.json',
    ],
  },
};
```

- **pnpm のリンクをたどります。** pnpm がストアに保存し `node_modules` にリンクするパッケージは `node_modules/<name>` に置きます。その依存関係は TypeScript が親ディレクトリーをたどって見つけられる位置に置きます。
- **トレースに記載されたものだけを保持します。** トレースにないファイルは追加されません。
- **パッケージの `.d.mts` と `.d.cts` は、読まれる可能性があるものだけを保持します。** :badge[次のリリース]{tone="next"} Next.js はこれらを、開くことのないルートのトレースにも記載します。`.wasm` をインポートする Node.js ルートや Rust で書いたルートでは、インストール済みの全パッケージの分が記載されます。保持するのは、指定したパターンが対象とするものと、サーバーコードが `index.d.cts` のような型宣言のファイル名を含む場合です。0.9.0 ではすべて保持し、その中に npm のエイリアス（`"zod-v3": "npm:zod@^3"`）があるとビルドが失敗します。
- **仕様上の対象外。** npm でインストールしたパッケージは元のパスに残るため、入れ子のアプリ独自の `node_modules` には `/bundle` から到達できません。pnpm でインストールした npm のエイリアス、リポジトリー外へのリンク、`typescript` 自体をインポートする同梱パッケージ、プロジェクトの型ルートから解決する `/// <reference types>`、再配置したパッケージの外へ向かう相対参照（`../shared/types.d.ts`）も対象外です。[アダプターの README](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md) に全 16 ケースを記載しています。

## エッジランタイム

Next.js は `export const runtime = 'edge'` を指定したルートと、非推奨の `middleware.ts` を Node.js ランタイムのルートとは別の方法でビルドします。アダプターはこれらを同じ Function の 2 つ目のバンドル `edge.cjs` にまとめ、`process.env.NEXT_RUNTIME` を `"edge"` に設定します。各エントリーのコードは、初めてそれを必要とするリクエストで評価されます。対象ルートがないデプロイには `edge.cjs` はありません。

ビルド時には該当する全ルートが表示されます。

```text nocopy
@stayingupwind/adapter: on the deprecated edge runtime: /api/og, /legacy. Their code travels in the Function's own edge bundle, and a page among them is answered in full — the edge serves no shell ahead of a route that cannot resume one.
```

[Node ビルド](/docs/deploy/node)でも該当するルートを表示し、サーバー自身の `edge.cjs` で実行します。:badge[次のリリース]{tone="next"}

Next.js のエッジ用テンプレートの仕様により、次の動作になります。

- **Partial Prerendering のシェルはありません。** エッジのページはリクエストごとに全体をレンダリングします。ビルド時に完了したプリレンダリング結果は引き続きビルド成果物から配信されます。
- **ISR は使えません。** レスポンスキャッシュが動かないため、Next.js のエッジランタイムのドキュメントどおり、ルートセグメントの `revalidate` は参照されません。エッジルートでもキャッシュ対象の `fetch` はデータキャッシュを使います。
- **`cacheComponents` と併用できません。** Next.js はセグメント設定の `runtime` を `cacheComponents` が有効な場合に拒否します。
- **`proxy.ts` と `middleware.ts` は同じハンドラーを使います。** 違うのはコードの置き場所だけです。

エッジコード内で `process` から Node.js 固有の値（`process.version`、`process.platform`）を読み取ると、Next.js のエッジサンドボックスと同じく `undefined` が返ります。このため `process.version` で分岐するコードはエッジ向けの処理を実行します。計算されたプロパティーでの読み取り（`process['version']`）では Function の値が見えます。

新しいルートには既定の Node.js ランタイムをおすすめします。同じ Worker で動作し、シェル、ISR、キャッシュを利用できます。

## WebAssembly

`.wasm` ファイルをインポートすると独立したモジュールとして同梱され、Function をアップロードするときに Cloudflare がコンパイルします。

```ts title="app/api/add/route.ts"
import wasm from './add.wasm?module';

export async function GET() {
  const { exports } = await WebAssembly.instantiate(wasm);
  return Response.json({ sum: (exports.add as (a: number, b: number) => number)(2, 3) });
}
```

TypeScript は `.wasm` のインポートを認識せず、Next.js にも型宣言がないため、`next build` の型チェックで拒否されます。プロジェクトに一度だけ次の宣言を追加してください。

```ts title="wasm.d.ts"
declare module '*.wasm?module' {
  const module: WebAssembly.Module;
  export default module;
}
```

- **アップロード時に 1 回だけコンパイルします。** ルートが待ち受けるのは作成済みの `WebAssembly.Module` です。リクエスト時に読み込みやコンパイルは発生せず、使わない WebAssembly のコストを負担することもありません。
- **Turbopack がコンパイルする両方の形式を使えます。** `?module` を付けると `WebAssembly.Module` を取得し、通常のインポートではインスタンス化されます。Node.js ランタイムでもエッジランタイムでも同様です。
- **モジュール名はハッシュで決まります**（`wasm/<sha256>.wasm`）。いくつのルートでインポートしても、同じファイルは 1 つのモジュールになります。
- **トレースされるだけで読み込まれない `.wasm` は同梱されません。** `@vercel/og` は Next.js のメタデータをインポートする全ページのトレースに 1.4 MiB の WebAssembly を追加しますが、同梱されるのは画像を描画する場合だけです。

`.wasm` のバイト列をデータとして同梱して `WebAssembly.compile()` を呼び出す方法は使えません。Workers はモジュールとしてアップロードされていない WebAssembly のコンパイルを拒否します。

### WebAssembly を内蔵するパッケージ :badge[次のリリース]{tone="next"}

Prisma 7、shiki、hash-wasm、xxhash-wasm、yoga-layout、libsodium-wrappers などのパッケージは、WebAssembly を JavaScript に内蔵し、実行中にコンパイルします。Upwind では、設定もコードの変更もなしで、そのまま動きます。ビルド時に WebAssembly をパッケージのコードから取り出し、インポートした `.wasm` と同じように同梱するためです。コンパイルはアップロード時の 1 回だけで、Node.js ランタイムでもエッジランタイムでも変わりません。

0.9.0 では、Prisma 7 の[スキーマに 1 行](/docs/storage/database#prisma)を加え、shiki では [JavaScript エンジン](https://shiki.style/guide/regex-engines#javascript-regexp-engine)を使ってください。

## Node.js のネイティブアドオン

ビルドツールだけが使うネイティブパッケージ（CSS コンパイラーやビルド時の画像最適化ツール）は、Node.js のビルドプロセスで動き、Workers 側の対応は不要です。リクエストごとに動くルートで使う場合は違います。Workers は `.node` ファイルを読み込めません。方法は 2 つあります。

- **代わりに、Workers で動くものを使う。** `bcrypt`、`argon2`、`better-sqlite3`、`sharp` などの代わりは、[npm パッケージ](/docs/develop/npm-packages#native-addons)にまとめています。
- **Node.js 向けにビルドする。** `upwind build --target=node` は通常の Node.js サーバーを `.arkor/node/` に書き出し、`upwind start` が配信します。アドオンは、サーバーの OS、アーキテクチャー、Node.js ABI に合わせるだけで使えます。[Node.js にデプロイする](/docs/deploy/node)をご覧ください。

:badge[次のリリース]{tone="next"} アドオンがないと動かないルートがあると、`upwind build` は止まり、パッケージ、ルート、代わりに使うものを示します。`ws`、`msgpackr`、[`ssh2`](#ssh-connections-with-ssh2) のように、アドオンの代わりになる JavaScript を持つパッケージは、そのまま動きます。

0.9.0 では、このようなアプリのビルドは失敗するか、できあがったものを `upwind deploy` と `upwind preview` が拒否します。`upwind deploy` のメッセージは `Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.`、`upwind preview` のメッセージは `app requires a native Node Container, which this local stack does not run` です。`sharp` は検出されず、`sharp` をインポートするルートは 500 を返し、ログに `Could not load the "sharp" module using the linuxnull-x64 runtime` と表示されます。[`upwind preview --check`](/docs/deploy/preview#check-a-build) は、このような Route Handler を失敗として報告します。

### Containers を実行できるホストの場合

Containers を実行できるホスト向けに、アダプターはアドオンを含む app Function を **Node Container** 用の成果物としてビルドできます。独立したルートは Workers に残り、静的ファイルとプリレンダリング結果は引き続きエッジが配信します。`proxy.ts` と `middleware.ts` で使うアドオンは対象外です。

:badge[次のリリース]{tone="next"} 拒否した読み込みについては、ファイル、行、呼び出しを示し、続けて理由を表示します。`@stayingupwind/adapter: a native addon is loaded in a way this build cannot follow, at <file>:<line>: <call>: <reason>`。0.10.0 以前のメッセージは理由だけです。

:badge[次のリリース]{tone="next"} Pages Router だけのプロジェクトも、`app/` ディレクトリーがあるプロジェクトと同じようにビルドできます。0.10.0 以前では、そのようなプロジェクトのほとんどを、ページや API ルートのコードを理由にビルドが拒否します。メッセージの多くは `refusing native publication` で終わります。

成果物の対象は glibc を使う Linux x64 です。Next.js は 16.4.3〜16.4.6 と 16.5.0〜16.5.3、ビルドマシンの Node.js は 24.22.1、24.22.3、24.24.0、26.13.0、26.13.1、26.15.0、26.15.1 に限られます。詳細なルールは [native-functions.md](https://github.com/arkorlab/upwind/blob/main/docs/native-functions.md) をご覧ください。

### `ssh2` による SSH 接続 :badge[次のリリース]{tone="next"}

[`ssh2`](https://github.com/mscdex/ssh2) と、`ssh2` を使って接続する `ssh2-sftp-client` や `node-ssh` などのパッケージは、Workers でそのまま動きます。`ssh2` の 2 つのネイティブアドオンは処理を速くするためのもので、なくても動作します。パッケージマネージャーがコンパイルしたかどうかにかかわらず、ビルドはアドオンを含めません。

- **接続は、使うリクエストの処理中に開いてください。** リクエストが終わると接続も閉じます。モジュールスコープに置いたクライアントは、次のリクエストでは `No response from server`、それ以降は `Not connected` で失敗します。
- **接続先には公開アドレスが必要です。** Cloudflare は[プライベートアドレスと Cloudflare 自身のアドレスへの接続を拒否します](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/#troubleshooting)。プライベートネットワークのサーバーに接続する場合は、[Node.js 向けにビルド](/docs/deploy/node)し、そのネットワークに届く場所でアプリを動かしてください。
- **使えないもの：** 接続を待ち受ける ssh2 の `Server`（`listen()` はエラーになりませんが、接続は届きません）、起動中の SSH エージェント（`agent`）、ChaCha20-Poly1305 と ML-KEM。最後の 2 つは Workers で使えないため、ssh2 は別の暗号と鍵交換で接続します。サーバーがほかの方式を許可していなければ、接続は `Handshake failed: no matching C->S cipher` または `no matching key exchange algorithm` で失敗します。
- **対応するリリース：** `ssh2` 1.x と 2.x。
- **`ssh2` はビルド時に `serverExternalPackages` に追加されます。** `transpilePackages` には指定しないでください。`next dev` と Node.js ターゲットでは、`serverExternalPackages` に自分で指定してください。Next.js は、コンパイル済みのアドオンを出力に含められないためです。
- **`next build --webpack` では、プロジェクトの `ssh2` を、`node-ssh` など `ssh2` を使うパッケージと同じバージョンにしてください。** 別のコピーがあると Next.js がそれをバンドルし、ビルドが `cpufeatures.node` か `cpu-features` のところで止まります。`npm ls ssh2` か `pnpm why ssh2` でバージョンを調べ、同じものをプロジェクト自身の依存関係に追加してください。pnpm では必ず必要です。npm では、プロジェクトが別のバージョンの `ssh2` を使っている場合だけ必要です。Turbopack では不要です。

0.10.0 では、ビルドが `ssh2` のアドオンのところで止まります。[Node.js 向けにビルド](/docs/deploy/node)してください。

## Python Functions

Next.js プロジェクトでは、アプリと並べて Vercel 形式の Python Functions を置けます（実験的機能）。`api/` 以下の `.py` ファイルのうち、トップレベルで `handler`、`app`、`application` のいずれかを定義したものが、それぞれのパスに応答します。`api/compute.py` は `/api/compute` に、`api/v1/index.py` は `/api/v1` と `/api/v1/index` に応答します。名前が `_` または `.` で始まるファイルとディレクトリーは対象外です。3 つのどれも定義しないファイルは、関数からインポートするモジュールとして扱われます。

```python title="api/compute.py"
from http.server import BaseHTTPRequestHandler

class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('content-type', 'text/plain')
        self.end_headers()
        self.wfile.write(b'Hello from Python')
```

- **`handler`** は `BaseHTTPRequestHandler` のサブクラスです。**`app` と `application`** は WSGI または ASGI のアプリケーションです。ASGI アプリケーションへの WebSocket リクエストには対応していません。:badge[次のリリース]{tone="next"} 名前にアンダースコアを含むリクエストヘッダーは WSGI アプリケーションには渡されません。`X_User` は `X-User` と区別できなくなるためで、gunicorn や Django 付属のサーバーも同じように取り除きます。
- **Python のデフォルトは 3.12** で、3.13 と 3.14 も選べます。最も近い `.python-version`、なければ `requires-python`、それもなければ `Pipfile.lock` で決まります。3.15 も指定できます。範囲で指定した場合に 3.15 が選ばれるのは、ほかのバージョンがどれも範囲に入らないときだけです。:badge[次のリリース]{tone="next"} 依存関係は、最も近いマニフェスト（`pyproject.toml`、`Pipfile.lock`、`Pipfile`、`requirements.txt` とその一般的な別名）のものを使います。どちらもすべての関数で一致している必要があります。
- **`next.config` のヘッダー、リダイレクト、リライトとミドルウェア**は、ほかのルートと同じように関数にも適用されます。
- **失敗または終了した関数**は、`sys.exit()` による終了も含めて 500 を返し、トレースバックをログに残します。ほかの関数は動き続けます。:badge[次のリリース]{tone="next"}
- **途中で切れたアップロード**が完全なものとして扱われることはありません。読み取ると `ConnectionResetError` が発生し、ASGI アプリケーションは `http.disconnect` を受け取ります。:badge[次のリリース]{tone="next"}
- **[訪問者のアドレス](/docs/concepts/requests#the-visitors-address)**は、WSGI アプリケーションでは `REMOTE_ADDR`、ASGI アプリケーションではスコープの `client`、`handler` では `client_address` に入ります。後の 2 つのポートは 0 です。アドレスが分からない場合は、順に `''`、`None`、`('', 0)` になります。:badge[次のリリース]{tone="next"} 0.10.0 以前では、どの訪問者にも同じ内部のアドレスが入ります。
- **ビルドは次のものを拒否します。** 動的セグメント（`api/users/[id].py`）、`basePath`、静的エクスポート、同じパスに応答する 2 つの関数、Next.js アプリも応答するパスです。

関数はコンテナーで動きます。ビルドは成功しますが、Containers を実行できるホストが必要です。

- `upwind deploy` は次のメッセージで拒否します。`Python Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.`
- `upwind preview` は次のメッセージで拒否します。`The Python Functions run in a container, which this local stack does not run`
- `next dev` と `upwind dev` では実行されません。
- Node.js ターゲットのビルドは次のエラーで失敗します。`Python Functions (api/compute.py) require the cloudflare target`

ホストが用意するものは[アダプターの README](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md#python-functions) をご覧ください。

## ルートごとに必要な実行環境

| ルートで使うもの                             | 実行環境                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 通常の Node.js ランタイム向けサーバーコード  | Workers                                                                                   |
| `export const runtime = 'edge'`              | Workers の `edge.cjs` 内。全体をレンダリング                                              |
| WebAssembly                                  | Workers                                                                                   |
| WebSocket へのアップグレード                 | Workers。[WebSocket](/docs/develop/websockets) を参照                                     |
| Rust または Go のルートハンドラー            | Workers の専用 Function。[Rust](/docs/develop/rust) と [Go](/docs/develop/go) を参照      |
| Durable Object から使う Cloudflare Container | Workers から SDK 経由でコンテナーにアクセス。[コンテナー](/docs/storage/containers)を参照 |
| リクエスト時のネイティブ `.node` アドオン    | Node.js ターゲット、または Containers に対応したホスト                                    |
| Python Functions（`api/**/*.py`）            | Containers に対応したホスト。[Python Functions](#python-functions) を参照                 |
| `node:vm`、`eval`、`new Function`            | Workers では実行不可。コードを書き換えるか Node.js ターゲットを利用                       |

## ビルド時の検査

`next build` の後、アダプターは各 Function をバンドルし、アップロードの前に検査します。Function が動かなくなる原因を見つけると、理由を示して**ビルドを止めます**。:badge[次のリリース]{tone="next"} 動かないのがパッケージの一部だけなら、ビルドを続けて、そのことを知らせます。

| Function で見つかったもの                                                                | 0.9.0                                            | :badge[次のリリース]{tone="next"} |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------- |
| [64 MiB を超えるサイズ](#size-limit)                                                     | 止まる                                           | 止まる                            |
| [モジュールローダーフック](#vm-and-loader-hooks)                                         | 止まる                                           | 止まる                            |
| ルートに欠かせない[ネイティブアドオン](#native-nodejs-addons)                            | 止まるか、`upwind deploy` が拒否するものができる | 止まり、代わりに使うものを示す    |
| パッケージの中の [`node:vm`](#vm-and-loader-hooks)                                       | 止まる                                           | 続けて、パッケージ名を示す        |
| パッケージがインポートする、[動作を確認できていない組み込みモジュール](#unknown-imports) | 止まる                                           | 続けて、パッケージ名を示す        |
| [実行時に決まる名前で読み込むモジュール](#loads-the-bundler-could-not-follow)            | 止まる                                           | 続けて、パッケージ名を示す        |

止まったビルドは、理由を表示します。

```text nocopy
@stayingupwind/adapter: the app Function would not run:
  - a module-loader hook survived bundling (/require\(["'`](?:require|import)-in-the-middle/u)
```

:badge[次のリリース]{tone="next"} 続けたビルドは、Workers で動かない部分を示します。そうした部分のあるパッケージの多くは、その部分がなくても動きます。たとえば `jsdom` は、ページ内のスクリプトを実行しなければ動きます。

```text nocopy
@stayingupwind/adapter: Workers cannot run these parts of the packages this application uses. A route that needs one fails there, and nothing else does:
  - jsdom: node:vm
  - knex: modules loaded by a name worked out at run time
.arkor/dependencies.json says where each one is, under `warnings`.
```

各 Function の全バンドル（`app.cjs`、`edge.cjs`）に同じルールを適用します。

### サイズ上限

| 対象                      | 上限                                                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 つの Function（非圧縮） | **64 MiB**。Cloudflare の全プラン共通。超えるアプリは[複数の Function に分割](/docs/develop/large-apps)します :badge[次のリリース]{tone="next"} |
| 圧縮後のサイズ            | 参考値のみ。Cloudflare は 2026-09-04 に圧縮後 3 MB（Free）と 10 MB（Paid）の上限を撤廃                                                          |

分割しても上限に収まらない場合、ビルドは失敗し、[収まらないルートが表示されます](/docs/develop/large-apps#when-an-app-cannot-be-split) :badge[次のリリース]{tone="next"}。0.10.0 までのように分割しない場合は、サイズの大きい順に 5 つのモジュールが表示されます。

```text nocopy
@stayingupwind/adapter: the app server bundle is 71.3 MiB, over the 64.0 MiB limit; its largest modules are app.cjs (52.0 MiB), …
```

上限を十分に下回る場合でも、バンドルを小さくする価値があります。isolate の起動時に全コードがコンパイルされ、その分だけ最初のリクエストが待たされるためです。サイズへの対処は[大規模なアプリ](/docs/develop/large-apps)をご覧ください。

### 提供が確認できないインポート

外部モジュールとして残すもの（バンドルせず実行時にインポートするもの）は、ランタイムが提供すると確認できている以下のモジュールに限られます。

- **Node.js 組み込みモジュール**（`node:` の有無は問いません）。`assert`、`assert/strict`、`async_hooks`、`buffer`、`child_process`、`console`、`constants`、`crypto`、`dgram`、`diagnostics_channel`、`dns`、`events`、`fs`、`fs/promises`、`http`、`http2`、`https`、`inspector`、`module`、`net`、`os`、`path`、`path/posix`、`perf_hooks`、`punycode`、`querystring`、`readline`、`sqlite`、`stream`、`stream/promises`、`stream/web`、`string_decoder`、`timers`、`timers/promises`、`tls`、`tty`、`url`、`util`、`util/types`、`worker_threads`、`zlib`。
- :badge[次のリリース]{tone="next"} **追加の Node.js 組み込みモジュール**。`cluster`、`dns/promises`、`domain`、`path/win32`、`stream/consumers`、`v8`。0.9.0 までは、これらが残るとビルドに失敗します。`redis` 5.9 以降、`superagent`、`formidable`、`rate-limiter-flexible`、`prom-client` など、これらをインポートするパッケージも使えません。
- **Cloudflare のモジュール**。`cloudflare:email`、`cloudflare:node`、`cloudflare:sockets`、`cloudflare:workers`、`cloudflare:workflows`。`next build` は各ルートを Node.js で読み込みますが、Node.js にはどれもありません。[この例](/docs/deploy/cloudflare#read-a-binding-in-your-code)のように、関数の中で `import()` を使ってください。

0.9.0 では、それ以外は `X is imported but not known to be provided by the deployment runtime` で失敗します。:badge[次のリリース]{tone="next"} ビルドを続けて、一覧にない組み込みモジュールをインポートするパッケージの名前を示します。止まるのは、Function が起動できない場合だけです。インストールされていないパッケージや、Workers にまったくない `node:ffi`、`node:quic`、`node:sea`、`node:test/reporters`、`node:vfs` を起動時にインポートすると止まります。

どちらのメッセージも、そのモジュールを使うパッケージか、`lib/sandbox.js` のようなプロジェクトのファイルの名前を示します。webpack のビルドでは、代わりにチャンクの名前になることがあります。:badge[次のリリース]{tone="next"}

`process` がこの一覧にないのは、Function の `app.cjs` にはモジュールの代わりにグローバルの `process` を渡すため、外部モジュールとして残らないからです。ビルド時に ES モジュールとしてランタイムに委ねるパッケージ（`serverExternalPackages` に指定したパッケージなど）からは、`process` をインポートできます。

### `vm` とローダーフック

- **`node:vm`** は、Workers では呼び出すと例外を投げます。0.9.0 では、これを使うパッケージ（`require("vm")`、`runInNewContext`）があると、ビルドは `a use of node:vm survived bundling` で失敗します。:badge[次のリリース]{tone="next"} ビルドを続けて、パッケージ名を示します。
- **モジュールローダーフック**（`require-in-the-middle`、`import-in-the-middle`）があると、ビルドは `a module-loader hook survived bundling` で失敗します。Function が起動できないためです。

対象はコードだけです。本文や例の中でこれらの名前に言及するページはビルドできます。

ローダーフックの多くは APM やトレース SDK の Node.js 自動計測に由来します。`instrumentation.ts` で手動設定かエッジ対応の設定を使ってください。[ログとエラー](/docs/develop/observability)をご覧ください。

### バンドラーが追跡できない読み込み

Function に入るのは、バンドラーが見つけたモジュールだけです。`require()` や `import()` に渡す名前が実行時に決まる場合、読み込むモジュールが Function にありません。

- :badge[次のリリース]{tone="next"} **追跡できる読み込みが増えました。** 決まったパスに名前を組み込む形（``require(`./locale/${name}.js`)``）、パッケージが変数に入れておく名前、`createRequire` で作ったローダーを追跡します。それでも残る場合はビルドを続けて、パッケージ名を示します。
- **0.9.0 では**、`a load the bundler could not follow: <file>:<line>: <code>` でビルドに失敗します。
- **`try`／`catch` の中にある場合**は、記録だけしてビルドを続けます。任意の依存関係を読み込むときの書き方で、モジュールが存在しない場合の処理がすでにあるためです。

```ts
let speedup: typeof import('fast-path') | undefined;
try {
  speedup = require('fast-path'); // 任意の依存関係。Function に含まれない場合も処理済み
} catch {}
```

### 確認先

`.arkor/dependencies.json` には各 Function の非圧縮と gzip 圧縮後のサイズ、同梱されたパッケージとファイルごとのバイト数、`externals`、`dynamicRequires`、`guardedRequires` が記録されます。:badge[次のリリース]{tone="next"} `warnings` には、Workers で動かない部分が、パッケージごとにファイル名と行番号つきで入ります。レビューしやすく差分も追いやすい形式なので、依存関係による Function のサイズ増加をプルリクエストで確認できます。

## バンドラー

|                        | バンドラー                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `upwind dev`           | Turbopack                                                                             |
| `upwind build`         | Turbopack                                                                             |
| `next build --webpack` | Webpack。静的エクスポートと、Workers 上の Node.js ランタイムでの SSR と PPR（実験的） |

`upwind build` は `--webpack` を受け付けません。webpack でビルドするには `adapterPath` を `next.config` に残し、`next build --webpack` を直接実行してください。:badge[次のリリース]{tone="next"} `upwind build --webpack` と `upwind deploy --webpack` はこのフラグを転送します。[webpack](/docs/get-started/existing-app#webpack) をご覧ください。

## Next.js と Node.js のバージョン

- **Next.js 16.2 以降の 16.x**（`>=16.2.0 <17`）。Adapter API は 16.2 で安定版になりました。配信できるものは [Next.js の対応状況](/docs/concepts/nextjs-support)をご覧ください。
- **ビルドには Node.js 24 以降**（アダプターの指定は `>=24`、`upwind` CLI は `>=24.10`）。Node.js 26 でも動きます。Function が実行するのは手元の Node.js ではなく `workerd` です。
- **Bun での実行は実験的機能です。** `bun --bun upwind dev` と `bun --bun upwind build` は、Upwind 自体を Node.js ではなく Bun で実行します。`--target=node` と `bun --bun upwind start` も同様です。ビルドの違いは [CLI の README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds) をご覧ください。Bun でパッケージをインストールするだけなら `--bun` は不要です。

## 関連ページ

::::cards
:::card{title="npm パッケージ" href="/docs/develop/npm-packages"}
Workers で確認したパッケージと、ネイティブアドオンの代わりに使うもの。
:::

:::card{title="大規模なアプリ" href="/docs/develop/large-apps"}
Function がサイズ上限を超えたときの対処方法。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
Function、`bundle.json`、`dependencies.json` の詳細。
:::

:::card{title="Node.js にデプロイする" href="/docs/deploy/node"}
ネイティブアドオンと `vm` が使える通常の Node.js サーバー。
:::

:::card{title="ログとエラー" href="/docs/develop/observability"}
計測コード、ソースマップ、Function のログ出力。
:::
::::
