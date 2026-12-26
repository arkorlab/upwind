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

1. プロジェクトの `build` スクリプトを、既存のパッケージマネージャーで実行してください。`@stayingupwind/adapter: the app Function would not run:` または `@stayingupwind/adapter: the middleware Function would not run:` で始まるメッセージで失敗した場合、列挙された問題をすべて報告に転記してください。
2. ビルドに成功したら `.arkor/dependencies.json` を開き、各 Function の非圧縮サイズ（MiB 単位、上限は 64 MiB）、サイズが大きい順に上位 5 パッケージ、`externals` の全エントリー、`dynamicRequires` の全エントリーを列挙してください。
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

このフラグはゾーン全体に適用されます。ゾーン内のどのホスト名への `fetch()` も、必ずそのゾーンの Workers とセキュリティー機能を通り、オリジンには直接届きません。[Go ルートまたは Go プロキシー](/docs/develop/go)を提供する Function では `enable_request_signal` も、Go プロキシーではさらに `request_signal_passthrough` も有効になります。

### ランタイムが提供するもの

- **Web API**。`fetch`、`Request`、`Response`、`Headers`、`URL`、ストリーム、`crypto.subtle`、`TextEncoder`、`structuredClone`、`WebSocketPair`。
- **Node.js 組み込みモジュール**。`nodejs_compat` を有効にすると、すべての組み込みモジュールのインポートを解決できます。ただし `workerd` に未実装のものは使うと例外を投げるスタブです。そこで、ビルド時には動作確認済みのものだけを許可します（[提供が確認できないインポート](#unknown-imports)を参照）。
- **`process.env`**。Function のテキストとシークレットのバインディングから設定します。[環境変数](/docs/develop/environment-variables#at-request-time-on-cloudflare)をご覧ください。
- :badge[次のリリース]{tone="next"} **Node.js と同じ `util.debuglog()`**。`NODE_DEBUG` で指定したセクションだけを出力します。`workerd` はすべてのセクションを出力するため、0.9.0 以前では、これを呼び出すパッケージの出力でログが埋まります。`winston` が使う `readable-stream` 2 と 3 は、ログを 1 行書くたびに前後へ数行を出力します。
- :badge[次のリリース]{tone="next"} **Node.js と同じく、破棄されたことをすぐに通知するソケット**。クライアントは、到達できないサーバーへの接続を、開きかけのソケットを破棄して打ち切ります。`workerd` は、自身の接続の試行が終わるまでそれを通知しません。そのため 0.9.0 以前では、クライアント自身のタイムアウトが過ぎても待ち続けます。`pg` の `connectionTimeoutMillis`、`ioredis` と `redis` の `connectTimeout` が該当します。
- **`globalThis.AsyncLocalStorage`**。Next.js の各モジュールの実行前に `node:async_hooks` から設定します。Next.js はグローバルからこの値を読みますが、`workerd` ではモジュール内にしかないためです。
- **`/bundle` のファイルシステム**。ここは `process.cwd()` でもあります。サーバーコードが `node:fs` で読み込むファイルのうち、`next build` がトレースしたものだけを保持します（後述）。読み取り専用のデータで、書き込めるディスクはありません。

### ランタイムが提供しないもの

- **ネイティブアドオン。** Worker は `.node` ファイルを `process.dlopen` で読み込めません。[Node.js のネイティブアドオン](#native-nodejs-addons)をご覧ください。
- **文字列からのコード生成。** Workers は `eval()` と `new Function()` を拒否し、`node:vm` も動きません。バンドルに `vm` が残っているとビルドは失敗します。[ビルド時の検査](#the-build-time-audits)をご覧ください。:badge[次のリリース]{tone="next"} `node:vm` をインポートするパッケージは、警告を表示したうえでビルドできます。[`vm` とローダーフック](#vm-and-loader-hooks)をご覧ください。`eval()` と `new Function()` はビルド時には拒否されません。`firebase-admin/firestore` のように読み込み時に使うパッケージでは、ビルドは成功し、ルートが 500 を返します。`@next/mcp` で作った MCP サーバーは動きます。`upwind build` が Function に MCP SDK の Workers 用バリデーターを組み込み、`new Function()` なしでツールのスキーマを検証するためです。
- **リクエスト時のバイト列からの WebAssembly コンパイル。** `.wasm` をインポートして同梱してください。パッケージが自身の JavaScript に埋め込んだものは自動で処理します。[WebAssembly](#webassembly) をご覧ください。
- **常駐プロセス。** 1 つの isolate が同時に多数のリクエストを処理し、リクエストの合間に破棄されることもあります。モジュール内のメモリーは isolate ごとに独立しており、共有されません。接続は、それを開いたリクエストだけのものです。[モジュールスコープで作った PostgreSQL クライアント](/docs/storage/database#postgresql)はリクエストごとに用意されるため、そのまま動きます。:badge[次のリリース]{tone="next"} [Redis クライアント](/docs/storage/database#redis)と、[MySQL、MongoDB、SMTP サーバー、`undici` で接続する別の HTTP サーバーのクライアント](/docs/storage/database#mysql-mongodb-and-other-servers)も同じです。
- **待ち受けソケット。** Function 内から `listen()` を呼び出すことはできません。
- **Cloudflare が検証できない証明書のサーバーへの TLS 接続。** 接続を暗号化するのはクライアントではなく Cloudflare で、接続のたびに公開の認証局で証明書を検証します。独自の `ca` は使われず、`rejectUnauthorized: false` を指定しても検証は無効になりません。[TLS で接続する](/docs/storage/database#connecting-over-tls)をご覧ください。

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
- **モジュール名とファイル名が衝突する場合**、ビルドは次のエラーで失敗します。`@stayingupwind/adapter: the application reads X, which the app Function carries a module of its own under; rename the file`

### パッケージが読むファイル

:badge[次のリリース]{tone="next"} 実行中に自身のファイルを読むパッケージがあります。PDFKit はフォントの寸法情報、`@react-pdf/renderer` は改行位置を決める表、`jsdom` は既定のスタイルシートを読みます。画像に使うフォントのように、アプリのコードから読むこともあります。

```ts title="app/opengraph-image.tsx"
const inter = await readFile(
  path.join(process.cwd(), 'node_modules/@fontsource/inter/files/inter-latin-700-normal.woff'),
);
```

こうしたファイルは、パッケージ名を付けた `/bundle/node_modules/<name>/…` に同梱されます。パッケージ自身も `__dirname` や `import.meta.url` からこの場所を見つけます。設定は不要です。0.9.0 以前で同梱されるのはパッケージの[型宣言](#type-declarations-a-function-carries)だけで、ほかのファイルを読むと `no such file or directory` で失敗します。

- **対象はトレースされたファイルだけです。** パッケージが読むファイルを Next.js がトレースするのは、そのパッケージが[外部パッケージ](https://nextjs.org/docs/app/api-reference/config/next-config-js/serverExternalPackages)の場合です。`jsdom` や `@react-pdf/renderer` などは Next.js が自動で外部パッケージとして扱います。`pdfkit` などは `serverExternalPackages` に追加してください。追加しないと `next start` でも失敗します。
- **対象はデータだけです。** パッケージのコードはバンドルされます。README、ライセンス、テストは同梱されません。ネイティブアドオンを含むパッケージのファイルも同梱されません。
- **`.wasm` ファイル**は、コンパイル済みのモジュールとしても同梱されます。バイト列を読み込んでコンパイルするパッケージやルートがそのまま動きます。
- **サイズ上限の範囲で同梱します。** Function が [64 MiB](#size-limit) を超えるファイルは同梱せず、`the app Function has no room for node_modules/…: a request that reads one fails` とビルド時に知らせます。

:badge[次のリリース]{tone="next"} **PDF の文字を読み取るには**、`pdfjs-dist` か `pdf-parse` 2 を使い、`serverExternalPackages` に追加してください。追加しないと `next start` でも失敗します。0.9.0 以前では、どちらもビルドが止まります。ページを画像として描画するには canvas が必要ですが、これは[ネイティブアドオン](#native-nodejs-addons)です。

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
- **仕様上の対象外。** npm でインストールしたパッケージは元のパスに残るため、入れ子のアプリ独自の `node_modules` には `/bundle` から到達できません。npm のエイリアス、リポジトリー外へのリンク、`typescript` 自体をインポートする同梱パッケージ、プロジェクトの型ルートから解決する `/// <reference types>`、再配置したパッケージの外へ向かう相対参照（`../shared/types.d.ts`）も対象外です。[アダプターの README](https://github.com/arkorlab/upwind/blob/main/packages/adapter/README.md) に全 15 ケースを記載しています。

## エッジランタイム

Next.js は `export const runtime = 'edge'` を指定したルートと、非推奨の `middleware.ts` を Node.js ランタイムのルートとは別の方法でビルドします。アダプターはこれらを同じ Function の 2 つ目のバンドル `edge.cjs` にまとめ、`process.env.NEXT_RUNTIME` を `"edge"` に設定します。各エントリーのコードは、初めてそれを必要とするリクエストで評価されます。対象ルートがないデプロイには `edge.cjs` はありません。

ビルド時には該当する全ルートが表示されます。

```text nocopy
@stayingupwind/adapter: on the deprecated edge runtime: /api/og, /legacy. Their code travels in the Function's own edge bundle, and a page among them is answered in full — the edge serves no shell ahead of a route that cannot resume one.
```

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

### パッケージの JavaScript に埋め込まれた WebAssembly

:badge[次のリリース]{tone="next"} WebAssembly を文字列として自身の JavaScript に埋め込み、実行時にコンパイルするパッケージがあります。Prisma のクエリーコンパイラー、Shiki、`yoga-layout`、`hash-wasm`、`libsodium-wrappers`、undici などです。Workers はバイト列のコンパイルを拒否します。そこで、ビルド時にバンドルから各モジュールを見つけ、コンパイルできる形でアップロードします。パッケージがそのバイト列をコンパイルしようとすると、Function が代わりにこのモジュールを渡します。設定は不要です。0.9.0 以前では `Wasm code generation disallowed by embedder` で失敗します。

ダウンロードした WebAssembly や、実行中に組み立てた WebAssembly は、ビルド時に見つけられないため失敗します。

## Node.js のネイティブアドオン

ビルドツールだけが使うネイティブパッケージ（CSS コンパイラーやビルド時の画像最適化ツール）は、Node.js のビルドプロセスで動き、Workers 側の対応は不要です。注意が必要なのは、**サーバーコードに残る**ネイティブパッケージです。Workers は `.node` アドオンを読み込めません。

アダプターはネイティブモジュールの読み込みが残ることを検出すると、app Function を **Node Container** 用の成果物としてビルドします。独立したルートは Workers に残り、静的ファイルとプリレンダリング結果は引き続きエッジが配信します。

Node Container 用の成果物には Containers を実行できるホストが必要で、`upwind` CLI からはまだデプロイできません。

- `upwind deploy` は次のメッセージで拒否します。`Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.`
- `upwind preview` は次のメッセージで拒否します。`app requires a native Node Container, which this local stack does not run`
- `proxy.ts` または `middleware.ts` にネイティブアドオンがあると、ビルドは次のエラーで失敗します。`Native Node.js addons are unsupported in the middleware Function; automatic Container placement is limited to app Functions`

判定は厳密です。`.node` の直接読み込み、既知のファイルを指定した `process.dlopen`、`bindings` と `node-gyp-build` のローダーを認識し、不明な動的読み込みは拒否します。成果物の対象は glibc を使う Linux x64 です。Next.js は 16.4.3〜16.4.6 と 16.5.0〜16.5.3、ビルドマシンの Node.js は 24.22.1、24.22.3、24.24.0、26.13.0、26.13.1、26.15.0、26.15.1 に限られます。詳細なルールは [native-functions.md](https://github.com/arkorlab/upwind/blob/main/docs/native-functions.md) をご覧ください。

**アプリのコードで使う `sharp` は検出されません。** `sharp` は自身で作った `require` からアドオンを読み込むためです。ビルドは成功しますが、`sharp` をインポートするルートは 500 を返し、ログには `Could not load the "sharp" module using the linuxnull-x64 runtime` と表示されます。:badge[次のリリース]{tone="next"} [`upwind preview --check`](/docs/deploy/preview#check-a-build) は、このような Route Handler を失敗として報告します。

**現時点でネイティブアドオンに依存するアプリには Node.js ターゲットを使ってください。** `upwind build --target=node` は通常の Node.js サーバーを `.arkor/node/` に書き出し、`upwind start` が配信します。この場合、ネイティブアドオンはサーバーの OS、アーキテクチャー、Node.js ABI に合わせるだけで使えます。[Node.js にデプロイする](/docs/deploy/node)をご覧ください。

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

- **`handler`** は `BaseHTTPRequestHandler` のサブクラスです。**`app` と `application`** は WSGI または ASGI のアプリケーションです。ASGI アプリケーションへの WebSocket リクエストには対応していません。
- **Python のデフォルトは 3.12** で、3.13 と 3.14 も選べます。最も近い `.python-version`、なければ `requires-python`、それもなければ `Pipfile.lock` で決まります。依存関係は、最も近いマニフェスト（`pyproject.toml`、`Pipfile.lock`、`Pipfile`、`requirements.txt` とその一般的な別名）のものを使います。どちらもすべての関数で一致している必要があります。
- **`next.config` のヘッダー、リダイレクト、リライトとミドルウェア**は、ほかのルートと同じように関数にも適用されます。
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

`next build` の後、アダプターは各 Function をバンドルして検査します。起動時やリクエスト時に Function が失敗する要因を検出すると、アップロード前に理由を示して**ビルドを失敗させます**。各 Function の全バンドル（`app.cjs`、`edge.cjs`）に同じルールを適用します。

```text nocopy
@stayingupwind/adapter: the app Function would not run:
  - a use of node:vm survived bundling (/require\(["'`](?:node:)?vm["'`]\)/u)
  - pg-native is imported but not known to be provided by the deployment runtime
  - a load the bundler could not follow: node_modules/foo/index.js:12: require(name)
```

### サイズ上限

| 対象                      | 上限                                                                                   |
| ------------------------- | -------------------------------------------------------------------------------------- |
| 1 つの Function（非圧縮） | **64 MiB**。Cloudflare の全プラン共通                                                  |
| 圧縮後のサイズ            | 参考値のみ。Cloudflare は 2026-09-04 に圧縮後 3 MB（Free）と 10 MB（Paid）の上限を撤廃 |

上限を超えるとビルドは失敗し、サイズの大きい順に 5 つのモジュールが表示されます。

```text nocopy
@stayingupwind/adapter: the app server bundle is 71.3 MiB, over the 64.0 MiB limit; its largest modules are app.cjs (52.0 MiB), …
```

上限を十分に下回る場合でも、バンドルを小さくする価値があります。isolate の起動時に全コードがコンパイルされ、その分だけ最初のリクエストが待たされるためです。サイズへの対処は[大規模なアプリ](/docs/develop/large-apps)をご覧ください。

### 提供が確認できないインポート

外部モジュールとして残すもの（バンドルせず実行時にインポートするもの）は、ランタイムが提供すると確認できている以下のモジュールに限られます。

- **Node.js 組み込みモジュール**（`node:` の有無は問いません）。`assert`、`assert/strict`、`async_hooks`、`buffer`、`child_process`、`console`、`constants`、`crypto`、`dgram`、`diagnostics_channel`、`dns`、`events`、`fs`、`fs/promises`、`http`、`http2`、`https`、`inspector`、`module`、`net`、`os`、`path`、`path/posix`、`perf_hooks`、`punycode`、`querystring`、`readline`、`sqlite`、`stream`、`stream/promises`、`stream/web`、`string_decoder`、`timers`、`timers/promises`、`tls`、`tty`、`url`、`util`、`util/types`、`worker_threads`、`zlib`。
- :badge[次のリリース]{tone="next"} **追加の Node.js 組み込みモジュール**。`cluster`、`dns/promises`、`domain`、`path/win32`、`stream/consumers`、`v8`。0.9.0 までは、これらが残るとビルドに失敗します。`redis` 5.9 以降、`superagent`、`formidable`、`rate-limiter-flexible`、`prom-client` など、これらをインポートするパッケージも使えません。
- **Cloudflare のモジュール**。`cloudflare:email`、`cloudflare:node`、`cloudflare:sockets`、`cloudflare:workers`、`cloudflare:workflows`。

:badge[次のリリース]{tone="next"} `vm`、`test`、`sea` を除く Node.js の組み込みモジュールがすべて一覧に入ります。0.9.0 以前の一覧には `cluster`、`dns/promises`、`domain`、`inspector/promises`、`path/win32`、`readline/promises`、`repl`、`stream/consumers`、`sys`、`trace_events`、`v8`、`wasi` がないため、`redis`、`formidable`、`superagent` を使うアプリはビルドに失敗します。インポートできることと動作することは別です。`workerd` が実装していないものは、呼び出すと例外を投げます。

それ以外は `X is imported but not known to be provided by the deployment runtime` で失敗します。この一覧は、実際に使われる箇所で動作を確認できたものです。新たなインポートはリクエストが失敗する前にビルド時に確認できます。

`process` がこの一覧にないのは、Function の `app.cjs` にはモジュールの代わりにグローバルの `process` を渡すため、外部モジュールとして残らないからです。ビルド時に ES モジュールとしてランタイムに委ねるパッケージ（`serverExternalPackages` に指定したパッケージなど）からは、`process` をインポートできます。

### `vm` とローダーフック

次のものがバンドルに残ると、Function が起動または応答できないため、ビルド時に検出します。

| 検出対象                                                 | メッセージ                               |
| -------------------------------------------------------- | ---------------------------------------- |
| `require("vm")`, `require("node:vm")`, `runInNewContext` | `a use of node:vm survived bundling`     |
| `require-in-the-middle`, `import-in-the-middle`          | `a module-loader hook survived bundling` |

対象はコードだけです。本文や例の中でこれらの名前に言及するページはビルドできます。0.5.0 以前では拒否されます。

:badge[次のリリース]{tone="next"} **パッケージは `node:vm` をインポートできます。** `jsdom` はページ内のスクリプトを実行するために `node:vm` をインポートしますが、HTML の解析や無害化では呼び出しません。ビルドは続行し、該当するパッケージを警告で知らせます。

```text nocopy
@stayingupwind/adapter: jsdom imports node:vm, which runs code from text, as Cloudflare Workers do not. Whatever calls it there fails when a request reaches it; the rest works.
```

対象は、`jsdom` のように Next.js がバンドルせずに残すパッケージです。Next.js がサーバーコードにバンドルするパッケージは、アプリ自身のコードと同じく拒否されます。`serverExternalPackages` に追加してください。

ローダーフックの多くは APM やトレース SDK の Node.js 自動計測に由来します。`instrumentation.ts` で手動設定かエッジ対応の設定を使ってください。[ログとエラー](/docs/develop/observability)をご覧ください。

### バンドラーが追跡できない読み込み

`require()` や `import()` で実行時に計算する名前はバンドルできないため、Function にそのモジュールが含まれません。通常は `a load the bundler could not follow: <file>:<line>: <code>` で失敗します。任意の依存関係を読み込むときのように `try`／`catch` の中にあれば、モジュールが存在しない場合の処理がすでにあるため、ビルドは記録だけして続行します。

```ts
let speedup: typeof import('fast-path') | undefined;
try {
  speedup = require('fast-path'); // 任意の依存関係。Function に含まれない場合も処理済み
} catch {}
```

:badge[次のリリース]{tone="next"} **パッケージの中にある、このような読み込みは許可されます。** 設定に書かれた名前でモジュールを読み込むパッケージや、`knex` のデータベースドライバーのように、複数のうちインストールした 1 つを読み込むパッケージは多くあります。ビルドはインストール済みのものをバンドルして続行し、実行時に名前を計算するパッケージを警告で知らせます。

```text nocopy
@stayingupwind/adapter: mjml-core loads modules by names it works out while running, and a Function has only the modules it was built with. Whatever needs such a load fails when a request reaches it; the rest works. .arkor/dependencies.json lists them (packageRequires).
```

0.9.0 以前のビルドは、どちらも拒否します。アプリ自身のコードにある場合は、引き続き拒否します。

### 確認先

`.arkor/dependencies.json` には各 Function の非圧縮と gzip 圧縮後のサイズ、同梱されたパッケージとファイルごとのバイト数、`externals`、`dynamicRequires`、`guardedRequires` が記録されます。:badge[次のリリース]{tone="next"} パッケージが名前を計算して行う読み込み（`packageRequires`）と、パッケージが名前を挙げているもののインストールされていないモジュール（`unresolved`）も記録されます。レビューしやすく差分も追いやすい形式なので、依存関係による Function のサイズ増加をプルリクエストで確認できます。

## バンドラー

|                        | バンドラー                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------- |
| `upwind dev`           | Turbopack                                                                             |
| `upwind build`         | Turbopack                                                                             |
| `next build --webpack` | Webpack。静的エクスポートと、Workers 上の Node.js ランタイムでの SSR と PPR（実験的） |

`upwind build` は `--webpack` を受け付けません。webpack でビルドするには `adapterPath` を `next.config` に残し、`next build --webpack` を直接実行してください。

## Next.js と Node.js のバージョン

- **Next.js 16.2 以降の 16.x**（`>=16.2.0 <17`）。Adapter API は 16.2 で安定版になりました。配信できるものは [Next.js の対応状況](/docs/concepts/nextjs-support)をご覧ください。
- **ビルドには Node.js 24 以降**（アダプターの指定は `>=24`、`upwind` CLI は `>=24.10`）。Node.js 26 でも動きます。Function が実行するのは手元の Node.js ではなく `workerd` です。
- **Bun での実行は実験的機能です。** `bun --bun upwind dev` と `bun --bun upwind build` は、Upwind 自体を Node.js ではなく Bun で実行します。`--target=node` と `bun --bun upwind start` も同様です。ビルドの違いは [CLI の README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds) をご覧ください。Bun でパッケージをインストールするだけなら `--bun` は不要です。

## 関連ページ

::::cards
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
