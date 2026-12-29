---
title: Workflows
description: 再起動しても続きから実行できる複数ステップの処理を紹介します。Upwind でビルドする Vercel の Workflow SDK と、ローカルで実行して `@stayingupwind/sdk/workflow` で制御する Cloudflare Workflows を扱います。
---

ワークフローは、1 回のリクエストに収まらず、途中で進捗を失っては困る処理です。たとえば、今すぐ歓迎メールを送り 3 日後にリマインダーを送る、注文を段階的に処理する、人の承認を待つといった用途があります。各ステップの結果が記録されるので、クラッシュやデプロイがあっても、最初からやり直さずに停止したところから再開できます。Upwind は次の 2 種類に対応しており、それぞれ仕組みが異なります。

|                       | Workflow SDK                                                                     | Cloudflare Workflows                                                     |
| --------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 作成するもの          | アプリ内の `"use workflow"` と `"use step"` を付けた関数                         | 独立したモジュールで `WorkflowEntrypoint` を継承するクラス               |
| パッケージ            | `workflow`（Vercel の Workflow SDK）バージョン 5 以降                            | `cloudflare:workers`。実行の開始と制御には `@stayingupwind/sdk/workflow` |
| 開始方法              | `workflow/api` の `start(fn, args)`                                              | `workflow.create({ params })`                                            |
| `upwind dev` での動作 | `next dev` と同じ。アダプターによる変更なし                                      | Miniflare でローカル実行し、状態は `.upwind/` に保存                     |
| ビルド結果            | QuickJS で動く専用の Function（`functions.workflow`）                            | クラスごとに 1 つの Function（`functions.cloudflareWorkflows`）          |
| デプロイ先での実行者  | `upwind deploy` :badge[次のリリース]{tone="next"}、または World を提供するホスト | Workflow の実行環境を提供するホスト                                      |

:badge[次のリリース]{tone="next"} Workflow SDK は、`upwind deploy` で自分の Cloudflare アカウントにデプロイして動かせます。作成されるもの、使える機能、費用は [Workflow SDK を Cloudflare で動かす](/docs/storage/workflow-sdk)で説明しています。

Cloudflare Workflows を自分のアカウントで動かす場合は、[専用の Worker](https://developers.cloudflare.com/workflows/get-started/guide/) として Wrangler でデプロイし、アプリからは `deploy.bindings` の [Service Binding](/docs/deploy/cloudflare#resources-already-on-your-account) を通して実行を開始します。

## 始める前に

- **`upwind` と `@stayingupwind/adapter`** を同じリリースで用意し、新規の Upwind アプリと同様に `next.config` でアダプターを設定します（`adapterPath`）。
- **Workflow SDK を使う場合** は `workflow` 5.0.0 以降が必要です。以前のバージョンは Workers で動作しないため、ビルドが拒否されます。Upwind 0.9.0 では 5.11（`workflow@~5.11.0`）を使ってください。5.12 以降の SDK はエンジンをファイルから読み込みますが、0.9.0 はそのファイルを同梱しないため、ビルドは成功しても実行がすべて失敗します。:badge[次のリリース]{tone="next"} 0.9.0 より後のリリースでは `workflow` 5.12 以降も動作します。
- **Cloudflare Workflows を使う場合** は `@stayingupwind/sdk` を `upwind` と同じリリースで用意します。

## Workflow SDK

Vercel の Workflow SDK（[npm の `workflow`](https://www.npmjs.com/package/workflow)）を使うと、通常の非同期関数としてワークフローを書けます。Upwind のビルドでは、SDK のフロールートが独立した Function になり、エンジンが Workers で動くものに切り替わります。状態の保存先はホストが提供します。

:::prompt{title="Workflow SDK でワークフローを追加する" description="Upwind アプリでコーディングエージェントに貼り付けてください。2 つのステップと待機処理を持つワークフローと、開始用のルートを追加します。ビルドでワークフロー専用の Function が作られることも確認します。"}
この Upwind（Next.js）アプリに Vercel の Workflow SDK でワークフローを追加してください。

1. プロジェクトのパッケージマネージャーで `workflow` をインストールしてください。インストール済みの `upwind` が 0.9.0 以前なら `workflow@~5.11.0`、それより新しければ 5.x の最新版を使ってください。
2. `next.config.ts` で既存の設定を `workflow/next` の `withWorkflow` でラップし（`export default withWorkflow(config)`）、`adapterPath` も含めてすべての設定をそのまま維持してください。
3. `workflows/greet.ts` を作成してください。ステップ関数 `shout(name: string)` は冒頭にディレクティブ `'use step'` を置き、`HELLO ${name.toUpperCase()}` を返します。エクスポートする `greet(name: string)` は `'use workflow'` で始め、`shout(name)` を await し、次に `sleep('1s')`（`workflow` からインポート）を await してから、最初の結果に `shout` を適用して返してください。
4. `app/api/greet/route.ts` に `POST` ハンドラーを作成し、`workflow/api` の `start(greet, ['upwind'])` を呼んで `Response.json({ runId: run.runId })` を返してください。このルートにアクセスできれば誰でも実行を開始できるので、サインイン機能があるアプリ（`auth.ts` が `app` と同じ階層にあり `auth` をエクスポートしている場合）では、`POST` の冒頭で `await auth.api.getSession({ headers: request.headers })` が `null` なら 401 を返してください。サインイン機能がなければチェックなしでルートを書き、デプロイ前にチェックが必要だと知らせてください。
5. ビルドスクリプトを実行してください。成功したことと、`.arkor/bundle.json` の `workflow` エントリーの `route` が `/.well-known/workflow/v1/flow` で終わることを確認し、ホストが World を指定していないという警告がビルドで出たかを記録してください。

ほかのルートやページは変更しないでください。変更したファイル、インストールした `workflow` のバージョン、ビルドの警告を報告してください。
:::

### ワークフローを作成して開始する

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';
import { withWorkflow } from 'workflow/next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default withWorkflow(config);
```

```ts title="workflows/greet.ts"
import { sleep } from 'workflow';

async function shout(name: string) {
  'use step';
  return `HELLO ${name.toUpperCase()}`;
}

export async function greet(name: string) {
  'use workflow';
  const loud = await shout(name);
  await sleep('1s');
  return shout(loud);
}
```

```ts title="app/api/greet/route.ts"
import { start } from 'workflow/api';

import { auth } from '@/auth';
import { greet } from '@/workflows/greet';

export async function POST(request: Request) {
  // このルートにアクセスできれば誰でも実行を開始できるので、サインイン済みユーザーだけに限定する。
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const run = await start(greet, ['upwind']);
  return Response.json({ runId: run.runId });
}
```

ステップ、スリープ、フック、Webhook については SDK のドキュメントを参照してください。ここからは Upwind がこれらをどう扱うかを説明します。

### `upwind dev` での動作

開発時にアダプターが Workflow SDK の動作を変更することはありません。SDK は `next dev` のときと同じように開発サーバー内で動作します。

### ビルド時の動作

SDK を使うアプリをビルドすると、SDK 専用の Function が作成されます。

- **フロールートはアプリから分離されます。** `withWorkflow` が生成する `basePath` 配下の `/.well-known/workflow/v1/flow` は SDK 5 でワークフローとステップの両方を実行するルートです。これだけが `functions.workflow` にビルドされ、バンドルに `workflow: { route, sdk }` として記録されます。アプリの Function にはこのルートがないため、訪問者からのリクエストは届きません。ホストがこのルートを呼び出して SDK のキューを配信します。配信時にはアプリのリダイレクト、リライト、ヘッダールールのいずれも適用されません。SDK が生成する Webhook ルートはアプリのルートとして残ります。:badge[次のリリース]{tone="next"} SDK の `workflows.experimentalRoutePrefix` を設定した場合も同じで、`route` はプレフィックス付きのパスになります。0.9.0 ではこのようなビルドは `node:vm` に関するエラーで失敗します。
- **エンジンは QuickJS です。** SDK 4 がすべてのワークフローの実行に使う `node:vm` は Workers では動作しません。ランタイムは `WORKFLOW_VM=quickjs` を設定します（自分で設定した場合はそちらが優先）。Cloudflare は実行時に WebAssembly をコンパイルしないため、エンジンの WebAssembly はコンパイル済みモジュールとして同梱されます。:badge[次のリリース]{tone="next"} `workflow` 5.12 以降ではエンジンがバンドルの一部ではなくインストール済みパッケージのファイルになりますが、その場合も同様です。ワークフローの Function では、`node:vm` は呼び出されると例外を投げるモジュールに解決されます。アプリの Function では引き続き `node:vm` はビルド時に拒否されます。:badge[次のリリース]{tone="next"} `workflow/runtime` をインポートして SDK だけが `node:vm` を使うアプリの Function は、ビルドできます。
- **SDK 付属の World は除外されます。** `@workflow/world-local` はファイルシステムに状態を保存し、`@workflow/world-vercel` は Vercel に接続するため、どちらも Function では実行できません。ビルド時にこれらの代わりに実行を拒否するモジュールを割り当て、各 Function のサイズを約 1 MB 削減します。自分でエイリアスを設定した場合はそのまま維持されます。
- **`workflow` がバージョン 5 未満だとビルドが失敗します。** ``@stayingupwind/adapter: `workflow` 4.x.y runs workflows on `node:vm`, which workerd does not implement; 5.0.0 is the first release with an engine that runs there (QuickJS). Upgrade `workflow` and build again.``
- **エンジンのないワークフローの Function になる場合もビルドが失敗します。** :badge[次のリリース]{tone="next"} そのような Function は起動しても、渡された実行がすべて失敗します。インストールした `workflow` のエンジンが見つからなければ、ビルドがその旨を示します（[トラブルシューティング](#troubleshooting)）。

### World はホストが提供する

World は SDK が実行状態とキューを保存する場所です。:badge[次のリリース]{tone="next"} `upwind build` と `upwind deploy` は Upwind の World を指定するため、設定は要りません。このセクションの残りは、独自の World を持つホスト向けの説明です。

デプロイ先では、ホストが `createWorld()` をエクスポートするモジュールを指定して World を提供します。

```js title="adapter.mjs"
import { fileURLToPath } from 'node:url';

import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  // 絶対パスで指定する。
  workflowWorldModule: fileURLToPath(new URL('./world.mjs', import.meta.url)),
});
```

ホストのビルドは、このモジュールを `NEXT_ADAPTER_PATH` で指定します。:badge[次のリリース]{tone="next"} 既定のアダプターを使うビルドでは、代わりに環境変数 `UPWIND_WORKFLOW_WORLD_MODULE` で World のモジュールを指定できます。

アダプターはどのルートも実行される前に、計装フックから SDK が探す場所に World を登録します。指定なしでビルドすると次の警告が表示されます。

```text nocopy
@stayingupwind/adapter: this build uses the Workflow SDK (5.11.0), and the host named no World for it (`workflowWorldModule`). …
```

かっこ内のバージョンは `workflow` パッケージのものです。警告があってもバンドルは作成されます。World を提供するホストにデプロイする場合、ローカルビルドでこの警告が出るのは正常です。World がなければ、どの実行も開始時点で失敗します。ワークフローには、実行状態を保存し、SDK のキューをワークフローの Function に配信するホストが必要です。

アプリの `instrumentation.ts` から SDK の `setWorld()` を呼び出し、World を自分で指定することもできます。:badge[次のリリース]{tone="next"} それより前のリリースでは、警告がこの方法を案内するものの、ビルドは `a use of node:vm survived bundling` で失敗します。`setWorld()` を提供する `workflow/runtime` が、SDK のエンジンと `node:vm` も取り込むためです。実行の開始、参照、再開には、どちらも取り込まない `workflow/api` をインポートしてください。

このエンジンでは SDK は `VERCEL_URL` を使って Webhook の URL を組み立て、未設定なら `localhost` を使います。そこでホストはその環境変数名でデプロイ先のホスト名をワークフローの Function に渡します。

## Cloudflare Workflows

[Cloudflare Workflows](https://developers.cloudflare.com/workflows/) は `run(event, step)` メソッドを持つクラスで、Cloudflare 独自の永続実行エンジンで動作します。Upwind ではプロジェクト内にクラスを記述し、ホストが登録し、アプリが `@stayingupwind/sdk/workflow` を通じて実行を開始、制御します。`upwind dev` と `upwind build` は登録したクラスをローカルで実行し、`upwind preview` はビルド結果から実行します。

:::prompt{title="Cloudflare Workflow を追加する" description="サインイン機能のある Upwind アプリでコーディングエージェントに貼り付けてください。承認を待つ Workflow クラスと、呼び出し元を確認して実行の開始、参照、承認を行うルートを作成し、`upwind dev` で実行します。"}
この Upwind アプリに Cloudflare Workflow を追加し、`upwind dev` でローカル実行してください。Workflow バインディングを使えばアプリから任意の実行を制御できるため、どのルートでも操作前に呼び出し元を確認してください。

1. `upwind`、`@stayingupwind/adapter`、`@stayingupwind/sdk` が同じバージョンでインストールされ、`@stayingupwind/sdk/workflow` が解決できることを確認し、できなければ作業を止めて知らせてください。アプリが `@stayingupwind/auth` によるサインインに対応し、`auth.ts` が `app` と同じ階層にあり `auth` をエクスポートしていることを確認してください。なければ作業を止め、先にサインイン機能を追加するよう知らせてください。`lib/admin.ts` がなければ作成し、`adminSession(requestHeaders: Headers)` をエクスポートしてください。`await auth.api.getSession({ headers: requestHeaders })` の結果を返すのは、セッションが `null` ではなく、`session.user.emailVerified` が true で、かつ `session.user.email` を小文字にした値が `ADMIN_EMAILS` にカンマ区切りで指定されたアドレスのいずれかに一致する場合だけです（前後の空白を除去し、小文字に変換して空の項目を無視）。それ以外は `null` を返してください。
2. `src/workflows/approval.ts` を作成し、`class Approval extends WorkflowEntrypoint` をエクスポートしてください（基底クラスは `cloudflare:workers` からインポート）。`async run(event, step)` では `step.do('record', async () => ({ orderId: event.payload.orderId }))`、`step.waitForEvent('approval', { type: 'approved', timeout: '1 hour' })` の順に実行し、`step.do('finish', async () => ({ orderId: event.payload.orderId, approved: true }))` を返します。
3. `app/api/orders/route.ts` に `POST` ハンドラーを作成してください。`await auth.api.getSession({ headers: request.headers })` が `null` なら 401 を返します。`request.body` のリーダーで各チャンクの `byteLength` を合計しながら本文を最大 1 KiB まで読み取り、上限を超えたら 413 を返してください（上限を設けていない本文では絶対に `request.json()` を呼び出さないこと）。JSON として解析し `orderId` を取得します。本文が JSON でない場合や `orderId` が `^[\w-]{1,64}$` に一致しない場合は 400 を返します。`@stayingupwind/sdk/workflow` のデフォルトエクスポートを使って `workflow.create({ id: 'order-' + crypto.randomUUID(), params: { orderId } })` で実行を開始し、`@stayingupwind/sdk/kv` のデフォルトエクスポートを `store` として使い、`store.put('run:' + run.id, session.user.id)` で開始したユーザーを記録して `{ id: run.id }` を返してください。
4. `app/api/orders/[id]/route.ts` を作成してください。`GET` ではセッションがなければ 401、`await store.get('run:' + id)` がセッションのユーザー ID と一致せず、かつ `await adminSession(request.headers)` が `null` の場合は 404 を返します。それ以外では `await (await workflow.get(id)).status()` を返します。`POST` は承認用です。`await adminSession(request.headers)` が `null` なら 403 を返し、それ以外ではそのインスタンスの `sendEvent({ type: 'approved', payload: true })` を呼び出します。実行を開始した人自身は承認しません。
5. 開発サーバーの環境変数に `UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"APPROVALS","module":"src/workflows/approval.ts","className":"Approval"}]'` を指定し（`.env` には書かずに）起動してください。`http://localhost:3000/__upwind/health` が 200 を返すまで待ち、`http://localhost:3000/__upwind/auth/get-session` に 1 回アクセスします（新規プロジェクトではこのリクエストでサインイン用テーブルが作成されます）。サインインせずに、`POST /api/orders` が 401、`GET /api/orders/order-x` が 401、`POST /api/orders/order-x` が 403 を返すことを確認し、サーバーを停止してください。

ほかのルートや設定は変更せず、どのルートもチェックを通さずに処理できないようにしてください。作成したファイル、得られたレスポンス、開発サーバーの出力で `upwind:` から始まるすべての行を報告してください。`.env.local` の `ADMIN_EMAILS` に自分のアドレスを入れ、サインインし、実行を開始して承認するまでの一連の流れを試す方法も教えてください。
:::

### クラスを作成する

```ts title="src/workflows/approval.ts"
/// <reference types="@cloudflare/workers-types" />
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';

type Params = { orderId: string };
type Env = { UPWIND_KV: { put(key: string, value: string): Promise<void> } };

export class Approval extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const { orderId } = event.payload;
    await step.do('record', async () => {
      await this.env.UPWIND_KV.put(`order:${orderId}`, 'pending');
    });
    const decision = await step.waitForEvent<boolean>('approval', {
      type: 'approved',
      timeout: '1 hour',
    });
    await step.sleep('cool-off', '10 seconds');
    return step.do('finish', async () => ({ orderId, approved: decision.payload }));
  }
}
```

- **`step.do(name, config?, callback)`** はコールバックを 1 回実行して結果を記録します。再試行や再開の際、完了済みのステップは以前の結果を返します。各ステップには一意で変わらない名前を付けてください。`config` で `retries`（`limit`、`delay`、`backoff`）と `timeout` を設定します。
- **`step.sleep(name, duration)`** と **`step.sleepUntil(name, date)`** はリソースを占有せずに実行を一時停止します。
- **`step.waitForEvent(name, { type, timeout? })`** は、アプリがその種類のイベントをインスタンスに送るまで実行を一時停止します。
- **`event.payload`** は実行の作成時に渡した `params` で、`event.instanceId` はその ID です。
- **`this.env`** にはホストがバインドしたものが入ります。ローカルではプロジェクトのストレージ（`UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2`）、Durable Objects、宣言した AI バインディング、ほかの登録済み Workflow です。:badge[次のリリース]{tone="next"} 設定ファイルに書いたストアは、[その名前](/docs/storage/overview#two-databases-in-one-project)で入ります。
- **クラスは Durable Object と同様に単独でバンドルされます。** アプリ側ではクラス自体をインポートしません。型が必要な場合に限り `import type` を使ってください。

### 登録する

登録情報は [Durable Object の登録情報](/docs/storage/durable-objects#register-it)から `container` を除いたものです。`name`（バインディング名。`^[A-Za-z_]\w*$` に一致し 64 文字以内で、`ARKOR_RESOURCES`、`ARKOR_RESOURCE_CHANGES`、`__proto__` は使用不可）、`module`（プロジェクト内のファイルへのプロジェクト相対パス）、`className`（`default` 以外の名前付きエクスポート）、任意の `definitionRevision` を指定します。名前は一意で、Durable Object とも重複しないものにしてください。

- **`upwind dev` と `upwind build` の場合** は、コマンドの環境変数 `UPWIND_CLOUDFLARE_WORKFLOWS` に配列を JSON で渡します。

  ```sh
  UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"APPROVALS","module":"src/workflows/approval.ts","className":"Approval"}]' pnpm dev
  ```

- **ホストの場合** は `createAdapter({ cloudflareWorkflows: [...] })` に渡します。デフォルトのアダプターは登録情報が明示的に渡されていない場合だけ `UPWIND_CLOUDFLARE_WORKFLOWS` を読み取ります。

各登録は `functions.cloudflareWorkflows[name]` になり、そのメインモジュール `cloudflare-workflow.mjs` がクラスを `UpwindCloudflareWorkflow` としてエクスポートします。Cloudflare Workflows を含むバンドルはバージョン 9、アプリの Function を分割する場合は 10 です（Go Proxy 用のバージョンにも含められます）。Durable Objects、Containers、Workflow SDK を同じバンドルに含めることもできます。

### 実行の開始と制御

| インポート                                                                                                                         | 取得できるもの                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import workflow from '@stayingupwind/sdk/workflow'`                                                                               | 今回の実行で公開された唯一の Workflow。初回使用時に参照先が決まります。                                                                                                                |
| `import { workflow } from '@stayingupwind/sdk'` または `from '@stayingupwind/sdk/workflow'`                                        | `workflow<Params>(name: string): CloudflareWorkflow<Params> \| undefined`。名前で検索し、その名前で何も公開されていないか Workflow 以外が公開されている場合は `undefined` を返します。 |
| `import type { CloudflareWorkflow, CloudflareWorkflowInstance, CloudflareWorkflowBatchResult } from '@stayingupwind/sdk/workflow'` | 関連する型。                                                                                                                                                                           |

```ts title="app/api/orders/route.ts"
import { workflow } from '@stayingupwind/sdk';
import store from '@stayingupwind/sdk/kv';

import { auth } from '@/auth';
import { readJsonObject } from '@/lib/read-json';

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  // 注文 ID は短いので、1 KiB を超える本文はすべて読み取る前に拒否する。
  const body = await readJsonObject(request, 1024);
  if (body === null) return new Response('Too large', { status: 413 });
  const { orderId } = body;
  if (typeof orderId !== 'string' || !/^[\w-]{1,64}$/.test(orderId)) {
    return new Response('orderId is required', { status: 400 });
  }
  const approvals = workflow<{ orderId: string }>('APPROVALS');
  if (approvals === undefined) return new Response('Approvals unavailable', { status: 503 });
  const run = await approvals.create({ id: `order-${crypto.randomUUID()}`, params: { orderId } });
  // 実行を開始したユーザーを記録する。参照や制御をするルートはまずこれを確認する。
  await store.put(`run:${run.id}`, session.user.id);
  return Response.json({ id: run.id }, { status: 202 });
}
```

```ts title="app/api/orders/[id]/approve/route.ts"
import workflow from '@stayingupwind/sdk/workflow';

import { adminSession } from '@/lib/admin';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // 承認できるのは承認者のみ。実行を開始しただけでは承認できない（「認証」を参照）。
  if ((await adminSession(request.headers)) === null) {
    return new Response('Forbidden', { status: 403 });
  }
  const run = await workflow.get((await params).id);
  await run.sendEvent({ type: 'approved', payload: true });
  return Response.json(await run.status());
}
```

`readJsonObject` は[サイズを制限して本文を読み取る](/docs/storage/ai#read-the-body-with-a-limit)で紹介するヘルパーです。受信しながらバイト数を数え、上限を超えると `null` を返します。`await request.json()` のように注文 ID よりはるかに大きな本文をメモリーに保持することはありません。

| `CloudflareWorkflow` のメソッド                              | 動作                                                                                                                                                                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create(options?)`                                           | 実行を開始します。`options` には `id`（独自の一意な値）、`params`、`retention`（`successRetention`、`errorRetention`）、`locationHint` を指定できます。                                                                 |
| `get(id)`                                                    | 指定した ID のインスタンスを取得します。                                                                                                                                                                                |
| `createBatch({ count, params?, retention?, locationHint? })` | 同じオプションで `count` 件の実行を開始します。`{ created, errors }` を返します。                                                                                                                                       |
| `createBatch({ instances })`                                 | オプションオブジェクトごとに 1 件の実行を開始します。戻り値は `{ created, errors }` です。各エラーには `index`、`id`、`code`、`message` があり、既存の ID では `10405`、バッチ内で重複した ID では `10415` になります。 |
| `createBatch([options, …])`                                  | 非推奨の形式。既存または重複する ID をスキップし、作成したインスタンスを返します。                                                                                                                                      |

| インスタンスのメンバー         | 動作                                                                                                                                                                                                                              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                           | インスタンス ID。文字列で、すぐに取得できます。                                                                                                                                                                                   |
| `status()`                     | `{ status, error?, output? }` を返します。`status` は `queued`、`running`、`paused`、`errored`、`terminated`、`complete`、`waiting`、`waitingForPause`、`rollingBack`、`unknown` のいずれかで、`output` は `run` が返した値です。 |
| `pause()`、`resume()`          | 実行を一時停止、再開します。                                                                                                                                                                                                      |
| `restart(options?)`            | 再実行します。`{ from: { name, count? } }` を指定すると、それ以前の結果を維持したまま指定ステップから再開します。                                                                                                                 |
| `terminate(options?)`          | 停止します。`{ rollback: true }` を指定すると登録済みのロールバックを実行します。                                                                                                                                                 |
| `sendEvent({ type, payload })` | `waitForEvent` にイベントを送ります。                                                                                                                                                                                             |
| `delete()`                     | インスタンスを削除します。                                                                                                                                                                                                        |

- **検索やインポートだけでは何も始まりません。** `workflow('APPROVALS')` もデフォルトインポートもリクエストを送信しません。送信されるのは実際に操作したときだけです。
- **実行の開始はリクエスト時に行います。** Server Action または `POST` に応答する Route Handler から開始し、ページのプリレンダリング中には開始しないでください。
- **コードに認証情報は不要です。** すべての操作は、ホストがプロジェクトの Workflow に範囲を限定したバインディングを通じて行われます。アカウント、テナント、デプロイの指定は不要です。
- **すべての操作の前に呼び出し元を確認します。** バインディングで権限を与えられているのはアプリです。アプリの指示どおり、任意の実行の作成、参照、承認ができます。実行を開始するルートではセッションを確認してください。実行を参照または制御するルートでは、呼び出し元がその実行の所有者（上の例のように開始時に記録）か、管理者など任意の実行を操作できる人であることを確認します。[認証](/docs/storage/auth#check-who-is-asking-where-you-write)を参照してください。URL 内の ID は呼び出し元が送った値にすぎず、権限の証明にはなりません。
- **未対応の操作** はインスタンスのストリーミング購読と一括削除です。

### ローカルでの動作

- **各クラスは Miniflare で動作し、** Workflow の状態は `.upwind/` に保存されます。ステップ、スリープ、再試行、イベント待機、すべてのインスタンス操作がローカルで動作し、Cloudflare アカウントは不要です。
- **編集すると再起動します。** クラスやインポート先のファイルを保存するとローカルランタイムが再起動します。`UPWIND_CLOUDFLARE_WORKFLOWS` を変更したら `upwind dev` を再起動してください。
- **あるクラスで問題が起きても、ほかは動作し続けます。** `upwind dev` は `upwind: could not prepare a local Cloudflare Workflow:` に続けて理由を表示し、ほかの Workflow とすべてのストレージを維持します。登録情報の JSON が不正かルール違反の場合は `upwind: could not prepare local Cloudflare Workflows:` と表示され、どの Workflow も公開されません。
- **Durable Object と名前が重複する場合** は、その Workflow をスキップして次のように表示します。`upwind: Cloudflare Workflow binding <NAME> conflicts with another resource; skipping this Workflow while other local resources remain available`
- **登録情報を読み取れないとビルドが失敗します。** `@stayingupwind/adapter: invalid Cloudflare Workflow declarations`

### `upwind preview` での動作

`upwind preview` はビルド済みのクラスをローカル環境で実行し、ネイティブのステップ、イベント待機、インスタンス操作に対応します。クラスには、設定ファイルに書いた D1、KV、R2 のストアがバインドされます。プレビュー用に新規作成され、各インスタンスの状態とともにプレビューを停止するまで維持されます。Workflow のコードを変更したら再ビルドしてプレビューしてください。[ビルド結果をプレビューする](/docs/deploy/preview)を参照してください。

### ホストが提供するもの

ホストは実行環境、プロジェクトに範囲を限定した非公開の Workflow バインディング、クラスが使うストレージのアダプター、所有権の確認を提供し、インスタンスが稼働している間は各バージョンのコードと環境を保持します。バンドル内の登録情報がデプロイ用に確定した内容と異なる場合は、そのバンドルを拒否する必要があります。Next.js 以外のホストでもアダプターの `buildCloudflareWorkflowFunctions({ projectDir, outDir, declarations, sourceMaps? })` を使って同じ成果物をビルドできます。[アダプターリファレンス](/docs/reference/adapter)と Cloudflare の [Dynamic Workflows](https://developers.cloudflare.com/dynamic-workers/usage/dynamic-workflows/) を参照してください。

## ワークフローを実行できる環境

| 環境                                           | Workflow SDK                                                                                                                                                                                            | Cloudflare Workflows                                                                                                                                                                                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev`                                   | `next dev` と同じ                                                                                                                                                                                       | `UPWIND_CLOUDFLARE_WORKFLOWS` を使ってローカル実行                                                                                                                                                                                                                                              |
| `upwind build`                                 | `functions.workflow` にビルド                                                                                                                                                                           | `functions.cloudflareWorkflows` にビルドし、ページのプリレンダリング中はローカルで実行                                                                                                                                                                                                          |
| World または Workflow 実行環境を提供するホスト | 実行可能                                                                                                                                                                                                | 実行可能                                                                                                                                                                                                                                                                                        |
| `upwind preview`                               | :badge[次のリリース]{tone="next"} プレビュー停止まで実行可能。0.9.0 では拒否されます。`<deployment> runs workflows, and a local stack runs no workflow World for it`                                    | プレビュー停止まで実行可能                                                                                                                                                                                                                                                                      |
| `upwind deploy`                                | :badge[次のリリース]{tone="next"} [自分のアカウントで実行可能](/docs/storage/workflow-sdk)。0.9.0 では拒否されます。`the build runs workflows, and a self-hosted deployment runs no workflow World yet` | 拒否されます。`the build has Cloudflare Workflows, which require a host that provisions a scoped Workflow execution service`                                                                                                                                                                    |
| `upwind build --target=node`                   | ホストの World は拒否されます。`@stayingupwind/adapter: native Node deployments do not support host instrumentation or a host Workflow World; project instrumentation remains supported`                | 拒否されます。`@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows` :badge[次のリリース]{tone="next"} `UPWIND_CLOUDFLARE_WORKFLOWS` で指定したクラスも拒否されます。0.10.0 まではビルドが通りますが、実行する仕組みはありません |

`upwind deploy` は、実行できないワークフローがあるビルドを、ワークフロー抜きでデプロイすることはせず、デプロイを拒否します。

## トラブルシューティング

| 表示や症状                                                                                                                  | 原因                                                                                                             | 対処方法                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ``@stayingupwind/adapter: `workflow` … runs workflows on `node:vm`, …``                                                     | `workflow` がバージョン 5 未満です。                                                                             | `workflow` をバージョン 5 以降に更新してください。                                                                                                                                                                                                                             |
| 実行時に `QuickJS engine startup failed: Could not load QuickJS from the flow route …`                                      | Upwind 0.9.0 で `workflow` 5.12 以降を使っています。                                                             | `workflow@~5.11.0` をインストールしてください。                                                                                                                                                                                                                                |
| ``@stayingupwind/adapter: could not read the engine `workflow` runs workflows on: …``                                       | インストール済みパッケージが欠けているか変わっています。                                                         | プロジェクトのパッケージをインストールし直して、もう一度ビルドしてください。                                                                                                                                                                                                   |
| `` `workflow` … loads the engine it runs workflows on in a way this release of Upwind does not know, … ``                   | `workflow` がこの Upwind の対応範囲より新しいものです。                                                          | `workflow` 5.x の以前のバージョンか、新しい Upwind をインストールしてください。                                                                                                                                                                                                |
| `@stayingupwind/adapter: this build has more than one flow route of the Workflow SDK, …`                                    | 別のプレフィックスでのビルドが残したルートがあります。                                                           | `app/` 以下の `.well-known/workflow` をすべて削除し、再ビルドしてください。必要なものは SDK が生成します。                                                                                                                                                                     |
| `@stayingupwind/adapter: this build uses the Workflow SDK …, and the host named no World for it`                            | `workflowWorldModule` がありません。                                                                             | ホストが World を提供する場合、ローカルビルドでは想定される警告です。それ以外では、`instrumentation.ts` で World を指定しなければ実行を開始できません。:badge[次のリリース]{tone="next"} `upwind build` と `upwind deploy` のビルドには World があるため、この警告は出ません。 |
| `a use of node:vm survived bundling`                                                                                        | アプリが `setWorld()` や `getWorld()` のために `workflow/runtime` をインポートしています（Upwind 0.10.0 以前）。 | `workflow/api` を使ってください。:badge[次のリリース]{tone="next"} ビルドは止まらなくなります。                                                                                                                                                                                |
| 実行時に `node:vm.… cannot run on workerd, …`                                                                               | ワークフローの Function 内で `node:vm` が呼び出されました。                                                      | ランタイムの `WORKFLOW_VM=quickjs` を維持し、別のエンジンを指定しないでください。                                                                                                                                                                                              |
| `` `workflow` found no storage published in this run, … ``                                                                  | `next dev` または `next build` を直接実行しています。                                                            | `UPWIND_CLOUDFLARE_WORKFLOWS` を指定して `upwind dev` を実行してください。                                                                                                                                                                                                     |
| `` `workflow` found no Cloudflare Workflow among the storage published in this run, … ``                                    | Workflow が未登録か、準備に失敗しました。                                                                        | `UPWIND_CLOUDFLARE_WORKFLOWS` を設定し、開発サーバーの出力で `upwind:` から始まる行を確認してください。                                                                                                                                                                        |
| `` `workflow` found 2 Cloudflare Workflows published — … ``                                                                 | Workflow が 2 つ登録されています。                                                                               | `workflow('NAME')` を使ってください。                                                                                                                                                                                                                                          |
| `upwind: could not prepare a local Cloudflare Workflow: … install @stayingupwind/adapter to run local Cloudflare Workflows` | アダプターがプロジェクトにインストールされていません。                                                           | `@stayingupwind/adapter` をインストールしてください。                                                                                                                                                                                                                          |
| `… install matching upwind packages with Cloudflare Workflow support`                                                       | 古いリリースのアダプターです。                                                                                   | `upwind` とアダプターを同じバージョンでインストールしてください。                                                                                                                                                                                                              |
| `Cloudflare Workflow binding <NAME> conflicts with another local resource`                                                  | AI バインディングでも同じ名前が使われています。                                                                  | どちらかの名前を変更してください。                                                                                                                                                                                                                                             |
| `the Workflow bridge returned an invalid instance handle`                                                                   | バインディングの操作結果にインスタンス ID がありません。                                                         | Workflow バインディングの運用者に、失敗した操作とあわせて報告してください。                                                                                                                                                                                                    |

## 関連ページ

::::cards
:::card{title="Workflow SDK" href="/docs/storage/workflow-sdk"}
自分の Cloudflare アカウントで動かす方法、Vercel からの移行、上限と費用。
:::

:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
登録方法、ローカルでの実行、Workflow の登録情報のもとになったクラス。
:::

:::card{title="cron ジョブ" href="/docs/storage/scheduled-work"}
スケジュールに従って処理を開始します。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`functions.workflow`、`functions.cloudflareWorkflows` とバンドルのバージョン。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
`workflowWorldModule`、`cloudflareWorkflows` とその他のホスト向けオプション。
:::
::::
