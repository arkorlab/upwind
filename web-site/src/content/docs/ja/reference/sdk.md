---
title: SDK リファレンス
description: '`@stayingupwind/sdk` と各サブパスの全エクスポートについて、シグネチャー、引数と戻り値の型、発生するエラーをまとめます。'
sidebar: SDK
---

`@stayingupwind/sdk` を使うと、アプリのコードからデプロイ先が公開するストレージやサービスにアクセスできます。対象は D1 データベース、KV 名前空間、R2 バケット、Durable Object 名前空間、Workers AI、Cloudflare Workflows、プライベートサービスです。独自の識別子をランタイムログに付けたり、捕捉した例外をホストのエラーレポーターに渡したり、Route Handler で Node.js の WebSocket ライブラリーを使ったりすることもできます。このページでは全サブパスのエクスポートを紹介します。目的別のガイドは[ストレージの概要](/docs/storage/overview)からご覧ください。

::pm{type="install" pkg="@stayingupwind/sdk"}

## サブパス

| インポートパス                      | エクスポートするもの                                                     |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `@stayingupwind/sdk`                | 名前による検索、`published()`、型                                        |
| `@stayingupwind/sdk/db`             | 唯一の D1 データベース（デフォルト）、`d1`                               |
| `@stayingupwind/sdk/kv`             | 唯一の KV 名前空間（デフォルト）、`kv`                                   |
| `@stayingupwind/sdk/blob`           | 唯一の R2 バケット（デフォルト）、`blob`                                 |
| `@stayingupwind/sdk/durable-object` | 唯一の Durable Object 名前空間（デフォルト）、`durableObject`            |
| `@stayingupwind/sdk/ai`             | 唯一の AI 推論機能（デフォルト）、`ai`、`AiInference`                    |
| `@stayingupwind/sdk/workflow`       | 唯一の Cloudflare Workflow（デフォルト）、`workflow`、Workflow の型      |
| `@stayingupwind/sdk/service`        | `service`                                                                |
| `@stayingupwind/sdk/logs`           | `setLogContext`, `LogContext`                                            |
| `@stayingupwind/sdk/errors`         | `captureException`。次のリリースでは `setErrorFilter` と関連する型も追加 |
| `@stayingupwind/sdk/websocket`      | `handleNodeWebSocket`, `NodeWebSocketUpgrade`                            |

すべてのサブパスを型宣言付きのコンパイル済み JavaScript として配布しています。バインディングの型は依存先の `@cloudflare/workers-types` から直接インポートし、グローバルな型定義を前提にしないため、`tsconfig` の変更は不要です。ただし、型は DOM 版と異なる Cloudflare 版です。バインディングが返す `Response`、`Headers`、`ReadableStream` は Route Handler から返す前や DOM の `Response` に渡す前にキャスト（例 `as unknown as Response`）しないと、`next build` の型チェックが失敗します。実行時には同じオブジェクトです。コード内での型の指定は[型](/docs/storage/overview#types)を参照してください。ほかに `@types/node` に依存し、`/websocket` だけが使う `ws >=8.22.0 <9` は任意のピア依存関係です。ソースコードは [`packages/sdk/src`](https://github.com/arkorlab/upwind/blob/main/packages/sdk/src/index.ts) にあります。

## バインディングの提供元

SDK が読み取るのは `globalThis[Symbol.for('upwind.resources')]` だけです。環境変数は読み取らず、アプリがどんな名前を指定してもプラットフォーム用のバインディングは返しません。SDK 自身がこの値を書き込むこともありません。公開元は次のとおりです。

| コードの実行場所                        | 公開元                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| デプロイされた Function                 | ランタイム。ホストが `ARKOR_RESOURCES` バインディングに列挙したバインディングを公開                                                                                                                           |
| `upwind dev`                            | CLI。`.upwind/` 配下のローカルストレージから公開（デフォルトは `UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2`）                                                                                                        |
| `upwind build`（プリレンダリング）      | プロジェクトから `@stayingupwind/sdk` を参照できる場合に CLI が同様に公開。`upwind deploy` が実行するビルドでは何も公開しないため、開発用データベースを使ってデプロイ用のページがレンダリングされることはない |
| `upwind preview`                        | ローカル環境がデプロイ時と同じ方法で公開                                                                                                                                                                      |
| Node.js サーバー（`upwind start`）      | サーバー。設定済みサービスだけを公開し、ストレージのバインディングはエミュレートしない                                                                                                                        |
| 通常の `next dev`、`next build`、テスト | **公開元なし。** 名前による検索は `undefined` を返し、デフォルトエクスポートは「found no storage published」という例外を投げる                                                                                |

値の形式は次のとおりです（バージョン 1）。

```ts
interface Published {
  readonly version: number; // 1
  readonly resources: Readonly<
    Record<string, { readonly type: string; readonly binding: unknown }>
  >;
}
```

| `type`                     | バインディング           |
| -------------------------- | ------------------------ |
| `d1`                       | `D1Database`             |
| `kv_namespace`             | `KVNamespace`            |
| `r2_bucket`                | `R2Bucket`               |
| `durable_object_namespace` | `DurableObjectNamespace` |
| `ai`                       | 推論機能                 |
| `workflow`                 | Workflow ブリッジ        |
| `service`                  | `Fetcher`                |

## エラー

SDK が公開された値を読み取るとき、結果は大きく 3 通りに分かれ、報告方法も異なります。

| 結果                         | 名前による検索（`d1('X')` など） | デフォルトエクスポート（`db` など） |
| ---------------------------- | -------------------------------- | ----------------------------------- |
| 公開済みで見つかった         | バインディング                   | バインディング                      |
| 名前がない、または種類が違う | `undefined`                      | —                                   |
| 該当する種類がない           | —                                | `Error` を送出（_該当なし_）        |
| 同じ種類が複数ある           | —                                | `Error` を送出（_複数該当_）        |
| 何も公開されていない         | `undefined`                      | `Error` を送出（_公開なし_）        |
| 読み取れないバージョン       | `Error` を送出（_読み取り不可_） | `Error` を送出（_読み取り不可_）    |

`db` のメッセージを例に示します。他のデフォルトエクスポートでは対応するアクセサーと種類が使われます。

```text nocopy
`db` found no storage published in this run, so there is no D1 database to reach: `upwind dev` and `upwind build` publish a project's storage locally and a deployment's Function publishes its own, so running under a plain `next dev`, a plain `next build` or a test runner is the usual reason to be reading this

`db` found no D1 database among the storage published in this run, which is UPWIND_KV (kv_namespace), UPWIND_R2 (r2_bucket)

`db` found 2 D1 databases published — ORDERS, USERS — and will not choose between them: name the one you mean, `d1('ORDERS')` from '@stayingupwind/sdk/db'

@stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
```

「読み取り不可」の場合は `a version 1 with no resources`、`a version 1 with an entry of another shape`、`a <typeof>`、`something that throws when it is read` も報告されます。対処方法が異なるため「公開なし」として報告されることはありません。`upwind` と `@stayingupwind/sdk` を同じリリースからインストールしてください。

## デフォルトエクスポート

以下の各サブパスは、名前にかかわらず**その種類で唯一のバインディング**をデフォルトでエクスポートします。特別扱いする名前はなく、名前による照合も行いません。

| インポート                                                  | 型                       | 種類                       |
| ----------------------------------------------------------- | ------------------------ | -------------------------- |
| `import db from '@stayingupwind/sdk/db'`                    | `D1Database`             | `d1`                       |
| `import kv from '@stayingupwind/sdk/kv'`                    | `KVNamespace`            | `kv_namespace`             |
| `import blob from '@stayingupwind/sdk/blob'`                | `R2Bucket`               | `r2_bucket`                |
| `import namespace from '@stayingupwind/sdk/durable-object'` | `DurableObjectNamespace` | `durable_object_namespace` |
| `import ai from '@stayingupwind/sdk/ai'`                    | `AiInference`            | `ai`                       |
| `import workflow from '@stayingupwind/sdk/workflow'`        | `CloudflareWorkflow`     | `workflow`                 |

**解決は初回使用時まで遅延します。** モジュールの評価時にはまだストレージがないため、インポートだけでは何も解決しません。`db`、`kv`、`blob`、Durable Object 名前空間では、最初のプロパティー読み取りまたは `in` による確認時にバインディングを探します。`ai` なら最初の `run()`、`workflow` なら最初のメソッド呼び出しのときです。前述のエラーもこの時点で発生します。

ストレージのデフォルトエクスポートは代理の `Proxy` オブジェクトです。プロパティーの読み取りと `in` による確認を Cloudflare のオブジェクトに転送し、`db.prepare(…)` などの呼び出しでレシーバーが変わらないようにメソッドをそのオブジェクトにバインドします。`Object.keys(db)` や `console.log(db)` などの操作からは空のオブジェクトに見えます。

```ts title="app/orders/page.tsx"
import db from '@stayingupwind/sdk/db';

export default async function Orders() {
  const { results } = await db.prepare('SELECT id, total FROM orders').all();
  return <pre>{JSON.stringify(results, null, 2)}</pre>;
}
```

## 名前による検索

各サブパスは対応する種類の検索関数も再エクスポートし、ルートはそれらをすべてエクスポートします。名前が公開されていない、別の種類で公開されている、何も公開されていない場合は `undefined` を返します。例外が発生するのは公開された値を読み取れない場合だけです。

| シグネチャー                                                                                                                       | 戻り値                                       |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `d1(name: string): D1Database \| undefined`                                                                                        | Cloudflare の `D1Database`                   |
| `kv(name: string): KVNamespace \| undefined`                                                                                       | Cloudflare の `KVNamespace`                  |
| `blob(name: string): R2Bucket \| undefined`                                                                                        | Cloudflare の `R2Bucket`                     |
| `durableObject<T extends Rpc.DurableObjectBranded \| undefined = undefined>(name: string): DurableObjectNamespace<T> \| undefined` | 自分のクラスで型付けしたネイティブの名前空間 |
| `ai(name: string): AiInference \| undefined`                                                                                       | 推論機能                                     |
| `workflow<Params = unknown>(name: string): CloudflareWorkflow<Params> \| undefined`                                                | Workflow ハンドル                            |
| `service(name: string): Fetcher \| undefined`                                                                                      | Cloudflare の `Fetcher`                      |

名前の照合対象は公開されたマップ自身が持つエントリーだけです。プロトタイプから継承したものは含みません。

```ts
import { d1 } from '@stayingupwind/sdk/db';

const orders = d1('ORDERS');
if (orders === undefined) throw new Error('ORDERS is not bound');
```

```ts
import { durableObject } from '@stayingupwind/sdk';

import type { Counter } from '../../../src/objects/counter';

const counters = durableObject<Counter>('COUNTERS');
const count = await counters?.getByName('visits').increment();
```

Next.js のコードでは Durable Object クラスを型専用インポートで読み込んでください。Worker 専用のモジュールがアプリのバンドルに含まれるのを防げます。

## published()

```ts
function published(): Published | undefined;
```

公開されたすべての値を返します。何も公開されていなければ `undefined` を返します。SDK が読み取れないバージョンや形式の場合は、_読み取り不可_ のエラーが発生します。バージョンは `1` です。

| 型                  | 定義                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `Published`         | `{ readonly version: number; readonly resources: Readonly<Record<string, PublishedResource>> }` |
| `PublishedResource` | `{ readonly type: string; readonly binding: unknown }`                                          |

```ts
import { published } from '@stayingupwind/sdk';

console.log(Object.entries(published()?.resources ?? {}).map(([name, r]) => `${name}: ${r.type}`));
```

## AI 推論

`AiInference` は Workers AI バインディングを 1 つのメソッドに絞り込んだものです。[Workers AI](/docs/storage/ai) を参照してください。

```ts
interface AiInference {
  run<Name extends keyof AiModels>(model: Name, inputs: …): Promise<…>;
}
```

- **モデル別の型。** 既知のモデルは `@cloudflare/workers-types` の `AiModels` から入出力の型を取得します。`stream: true` では `ReadableStream` を返します。型定義にないモデル名では `string | Record<string, unknown> | ArrayBuffer | ArrayBufferView | ReadableStream` を受け取り、`Promise<unknown>` を返します。
- **プライベート LoRA とバッチ処理は非対応。** 入力の `lora`、`request_id`、`requests` は型で禁止され、ランタイムでも拒否されます。
- **ラッパーはバインディングごとにキャッシュ**するので、`ai('AI') === ai('AI')` が成立します。

| 発生する例外                                                         | タイミング                                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `TypeError: AI inference accepts only run(model, inputs)`            | `run` を 2 個以外の引数で呼び出した                                       |
| `TypeError: AI inference cannot include private LoRA adapters`       | `inputs` が自身のプロパティーとして `lora` を持つ                         |
| `TypeError: AI inference cannot access batch requests`               | `inputs` が自身のプロパティーとして `request_id` または `requests` を持つ |
| `TypeError: the published AI binding is not an inference capability` | `ai` として公開されたバインディングがオブジェクトではない                 |

ローカルでは `upwind dev` と `upwind build` が非公開モデルを拒否します（`Only public Workers AI models are supported`）。推論には `--remote-ai` と Cloudflare の認証情報が必要です。これらがなければ `run` は `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN` で失敗します。

```ts
import ai from '@stayingupwind/sdk/ai';

const answer = await ai.run('@cf/meta/llama-3.3-70b-instruct-fp8-fast', { prompt: 'Say hello' });
```

## Cloudflare Workflows

`@stayingupwind/sdk/workflow` は唯一の Workflow をデフォルトエクスポートし、`workflow(name)` もエクスポートします。どちらもホストが公開するブリッジを利用するハンドルです。[Workflows](/docs/storage/workflows) を参照してください。

```ts
interface CloudflareWorkflow<Params = unknown> {
  create(options?: WorkflowInstanceCreateOptions<Params>): Promise<CloudflareWorkflowInstance>;
  get(id: string): Promise<CloudflareWorkflowInstance>;
  createBatch(options: WorkflowBatchCreateOptions<Params>): Promise<CloudflareWorkflowBatchResult>;
  createBatch(
    options: WorkflowInstanceCreateOptions<Params>[],
  ): Promise<CloudflareWorkflowInstance[]>;
}
```

| 型                              | 定義                                                                                                                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CloudflareWorkflowInstance`    | `Pick<WorkflowInstance, 'id' \| 'status' \| 'pause' \| 'resume' \| 'restart' \| 'terminate' \| 'sendEvent' \| 'delete'>`                                                   |
| `CloudflareWorkflowBatchResult` | `WorkflowBatchCreateResult` に `created: CloudflareWorkflowInstance[]` を追加したもの                                                                                      |
| `CloudflareWorkflowRequest`     | `{ method: 'create' \| 'createBatch' \| 'get' \| 'status' \| 'pause' \| 'resume' \| 'restart' \| 'terminate' \| 'sendEvent' \| 'delete'; id?: string; options?: unknown }` |
| `CloudflareWorkflowBridge`      | `{ invoke(request: CloudflareWorkflowRequest): Promise<unknown> }`（ホストが公開するもの）                                                                                 |

ルートは 5 つの型をすべてエクスポートします。`/workflow` は `CloudflareWorkflow`、`CloudflareWorkflowInstance`、`CloudflareWorkflowBatchResult` をエクスポートします。すべての呼び出しはブリッジの `invoke` を経由します。`createBatch` にオブジェクトを渡すと `{ …result, created }` を、配列を渡すと配列を返します。

| 発生する例外                                                         | タイミング                                                        |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `TypeError: the published Workflow binding is not a capability`      | 公開されたバインディングがオブジェクトではない                    |
| `TypeError: the Workflow bridge returned an invalid instance handle` | ブリッジの応答に文字列の `id` がない                              |
| `TypeError: the Workflow bridge returned an invalid batch`           | `createBatch` の受け取った値が配列でも `{ created: [] }` でもない |

```ts
import workflow from '@stayingupwind/sdk/workflow';

const instance = await workflow.create({ params: { orderId: '42' } });
console.log(instance.id, await instance.status());
```

## プライベートサービス

```ts
import { service } from '@stayingupwind/sdk/service';

function service(name: string): Fetcher | undefined;
```

ホストが公開したサービスバインディングに対応する Cloudflare ネイティブの `Fetcher` をそのまま返します。**デフォルトエクスポートはありません。** 使うサービス名を指定してください。`fetch` には絶対 URL が必要です。接続先はバインディングが決めるため、インターネット上でホスト名を解決することはありません。ローカルでサービスを設定していない場合は何も公開されません。[サービス](/docs/storage/services)を参照してください。

```ts title="app/api/orders/route.ts"
import { service } from '@stayingupwind/sdk/service';

import { auth } from '@/auth';

export async function GET(request: Request) {
  // バインディングで許可されるのはアプリのサービス呼び出しだけ。呼び出し元ユーザーの確認は別途必要。
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const orders = service('ORDERS');
  if (orders === undefined) return new Response('Service unavailable', { status: 503 });
  // このユーザーの注文だけを取得するため、訪問者の入力をそのまま渡さず、ここでクエリーを作る。
  const url = new URL('/orders', request.url);
  url.searchParams.set('customer', session.user.id);
  const response = await orders.fetch(url.href);
  // Cloudflare の Response 型は、`next build` が Route Handler の検証に使う DOM の型とは異なる。
  return response as unknown as Response;
}
```

バインディングでアクセスを許可されるのはアプリです。サービスを呼び出す前に、リクエストしたユーザーを確認してください。[リクエスト元を確認する](/docs/storage/services#check-who-is-asking)を参照してください。

## ログのコンテキスト

```ts
import { setLogContext, type LogContext } from '@stayingupwind/sdk/logs';

type LogContext = Readonly<Record<string, string>>;
function setLogContext(context: LogContext): boolean;
```

今回の実行のランタイムログに独自の識別子（ユーザー ID、テナント ID など）を付けます。構造化した `console.log` レコードを 1 件同期的に書き込み、`true` を返します。コンテキストが制限を超える、プレーンオブジェクトでない、安全に読み取れないアクセサーやトラップを持つ、またはコンソールが例外を投げる場合は、何も書き込まず `false` を返します。不正なコンテキストは切り詰めず全体を拒否します。[オブザーバビリティー](/docs/develop/observability)を参照してください。

| 制限         | 値                                        |
| ------------ | ----------------------------------------- |
| エントリー数 | 最大 16 件                                |
| キーの長さ   | 1〜64 文字（JavaScript の文字列長）       |
| 値           | 最大 200 文字の文字列                     |
| レコード全体 | 外側の構造も含め UTF-8 で最大 4096 バイト |

レコードは `{ message: 'upwind.custom-context.v1', __upwindLogContext: 1, context }` です。この形式に対応したホストは、実行ログにマップを添付します。実行ごとに 1 回、完全なマップを渡して呼び出してください。Next.js では先に取得した値を使い `after()` の中で呼び出します。渡すのは識別子だけにし、Cookie や認証情報は渡さないでください。

## 捕捉した例外

```ts
import {
  captureException,
  setErrorFilter,
  type CaptureContext,
  type ErrorFilter,
  type ErrorReportHint,
  type ErrorTags,
} from '@stayingupwind/sdk/errors';

type ErrorTags = Readonly<Record<string, string>>;
interface CaptureContext {
  readonly tags?: ErrorTags | undefined;
}
interface ErrorReportHint {
  readonly handled: boolean;
}
type ErrorFilter = (
  error: unknown,
  hint: ErrorReportHint,
) => boolean | undefined | PromiseLike<boolean | undefined>;
function captureException(error: unknown, context?: CaptureContext): void;
function setErrorFilter(filter: ErrorFilter | undefined): void;
```

0.5.0 でこのサブパスがエクスポートするのはブラウザー用の `captureException(error)` だけです。コンテキスト、サーバーからの報告、`setErrorFilter`、型は次のリリースで追加されます。

`captureException` は、ブラウザーまたはサーバーで `globalThis[Symbol.for('@stayingupwind/errors/captureException/v1')]` に関数として登録されたホストのレポーターに、捕捉したエラーを渡します。呼び出し時にレポーターを読み取るため、後から登録しても動作します。コンテキストがなければ `report(error)`、あれば `report(error, context)` を呼び出し、指定されたコンテキストをそのまま渡します。読み取りと検証はホストのレポーターが行い、SDK は関与しません。この関数は例外を投げません。レポーターがなければ何もせず、レポーターが例外を投げても無視します。サーバーレンダリング中にも安全にインポートできます。`upwind dev` や `upwind deploy` で作成したデプロイにはレポーターが登録されません。[オブザーバビリティー](/docs/develop/observability#report-caught-exceptions)を参照してください。

| タグの制限 | 値                                           |
| ---------- | -------------------------------------------- |
| タグ数     | 最大 16 件                                   |
| キー       | `A-Z a-z 0-9 _ . : -` のみで 1〜32 文字      |
| 値         | 最大 200 文字の文字列                        |
| 制限超過時 | 該当タグは切り詰めず丸ごと除外し、例外は報告 |

タグは分類用のラベルです。シークレット、訪問者が入力した内容、クエリー付き URL、リクエストごとに固有の値は入れないでください。ブラウザーで設定したタグは訪問者にも読めます。自分の `onRequestError` から `captureException` を呼ばないでください。サーバーのエラーを報告するホストは、すでにこれらを報告しています。

`setErrorFilter` はランタイムごとに `globalThis[Symbol.for('@stayingupwind/errors/filter/v1')]` にフィルターを 1 つ保持します。再度呼び出すと置き換わり、`undefined` など関数以外の値で解除されます。例外は投げず、モジュールのインポート時には読み書きしません。ホストのレポーターは、そのランタイムでブラウザーの未捕捉エラーや未処理の拒否、サーバーのリクエストエラー、`captureException` に渡された値を報告するたびに、直前にフィルターを読み取って `filter(error, { handled })` を呼び出します。`captureException` に渡された値では `handled` は `true` です。

| フィルターの戻り値                        | エラーの扱い |
| ----------------------------------------- | ------------ |
| `false` を返す、またはその値で解決        | 報告しない   |
| その他（`true`、`undefined`、例外、拒否） | 報告する     |

フィルターは Promise を返してもかまいません。ホストは結果を待つ間もレスポンスを保留しません。レンダリング中に呼ばれることがあるため、処理はエラーの読み取りにとどめてください。レポーターがなければフィルターは呼ばれません。

## Route Handler での WebSocket

```ts
import { handleNodeWebSocket, type NodeWebSocketUpgrade } from '@stayingupwind/sdk/websocket';

type NodeWebSocketUpgrade = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => void | Promise<void>;
function handleNodeWebSocket(request: Request, upgrade: NodeWebSocketUpgrade): Promise<Response>;
```

`ws` や Engine.IO の `handleUpgrade` などを使い、Node.js の WebSocket サーバーが App Router の `GET` ハンドラー内で接続を受け入れられるようにします。プラットフォームのネイティブ WebSocket をライブラリーが想定する `IncomingMessage` と `Duplex` の組に変換し、`101` レスポンスを返します。[WebSocket](/docs/develop/websockets) を参照してください。

| 応答またはエラー                                                                      | タイミング                                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `426 Expected a WebSocket upgrade`、`upgrade: websocket` 付き                         | `GET` ではない、または `upgrade: websocket` トークンがない                           |
| `400 Invalid WebSocket handshake`                                                     | `sec-websocket-version` が `13` ではない、または `sec-websocket-key` の形式が不正    |
| `Error: handleNodeWebSocket requires ws >=8.22.0 <9 with Receiver and Sender exports` | `ws` がない、またはメジャーバージョンが異なる                                        |
| `Error: handleNodeWebSocket requires a Workers runtime or upwind dev`                 | `WebSocketPair` がない（通常の `next dev`、Node.js）                                 |
| アップグレードのコールバックが書き込んだステータス、ヘッダー、本文                    | コールバックが `101` 以外のステータスでハンドシェイクを拒否した（本文は最大 32 MiB） |
| `Error: Node WebSocket extensions are unsupported; set perMessageDeflate: false`      | アップグレードの応答に `sec-websocket-extensions` が含まれている                     |
| `Error: WebSocket handshake timed out after 10 seconds`                               | コールバックが 10 秒以内に受け入れも拒否もしなかった                                 |

| 制限                                           | 値                                   |
| ---------------------------------------------- | ------------------------------------ |
| ハンドシェイク                                 | 10 秒                                |
| コールバックが書き込むハンドシェイクのヘッダー | 16 KiB                               |
| メッセージサイズ                               | 32 MiB                               |
| 圧縮                                           | 非対応                               |
| プロトコルの ping/pong                         | 非対応（Workers が転送できないため） |

```ts title="app/socket/route.ts"
import { handleNodeWebSocket } from '@stayingupwind/sdk/websocket';
import { WebSocketServer } from 'ws';

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
wss.on('connection', (socket) => socket.on('message', (data) => socket.send(data)));

export function GET(request: Request) {
  return handleNodeWebSocket(request, (req, socket, head) =>
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)),
  );
}
```

## 関連ページ

::::cards
:::card{title="ストレージの概要" href="/docs/storage/overview"}
プロジェクトに提供されるものと独自のストレージに名前を付ける方法です。
:::

:::card{title="データベース" href="/docs/storage/database"}
SDK から D1 を使う方法、クエリー、マイグレーションを説明します。
:::

:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
クラスを登録して呼び出す方法です。
:::

:::card{title="認証リファレンス" href="/docs/reference/auth"}
SDK のデータベースを利用する `@stayingupwind/auth` を紹介します。
:::
::::
