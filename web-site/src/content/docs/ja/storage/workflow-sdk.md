---
title: Workflow SDK を Cloudflare で動かす
sidebar: Workflow SDK
description: Vercel の Workflow SDK を使うアプリを、自分の Cloudflare アカウントにデプロイする方法を説明します。Vercel からの移行、対応する機能、`upwind deploy` が作るもの、再デプロイ時の実行の扱い、制限と費用を扱います。
---

Vercel がオープンソースで公開している [Workflow SDK](https://workflow-sdk.dev) を使うと、`"use workflow"` を付けた関数は数分でも数か月でも動き続け、クラッシュやデプロイがあっても続きから再開します。`upwind deploy` は、この関数を自分の Cloudflare アカウントで動かします。**ワークフローのコードは変更しません。** Cloudflare 側で準備するものもありません。ビルドが SDK を使っていれば、デプロイが実行に必要なものを作ります。

```sh
npx upwind preview             # ビルドしたワークフローを手元で動かす
npx upwind deploy --dry-run    # デプロイで何が作られるかを表示する
npx upwind deploy
```

このページで扱うのは `workflow` パッケージです。`WorkflowEntrypoint` を継承するクラスで書く Cloudflare Workflows は別のものです。[Workflows](/docs/storage/workflows) を参照してください。

## 導入で変わる行と、やめるときに戻す行

Workflow SDK を使うアプリで変わるのは、次の行です。SDK の [Next.js 向けガイド](https://workflow-sdk.dev/docs/getting-started/next)にあるアプリを例にしています。[`upwind migrate`](/docs/get-started/existing-app#let-upwind-migrate-do-it) が書き込みます。

```diff title="next.config.ts"
+import { createRequire } from 'node:module';
 import type { NextConfig } from 'next';
 import { withWorkflow } from 'workflow/next';

-const nextConfig: NextConfig = {};
+const nextConfig: NextConfig = {
+  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
+};

 export default withWorkflow(nextConfig);
```

```diff title="package.json"
   "scripts": {
-    "dev": "next dev",
-    "build": "next build",
+    "dev": "upwind dev",
+    "build": "upwind build",
```

ほかに、開発依存関係の `upwind` と `@stayingupwind/adapter`、`.gitignore` の 2 行が加わります。**やめるときは、同じ行を元に戻します。**

|                                            | 導入するとき               | やめるとき                                       |
| ------------------------------------------ | -------------------------- | ------------------------------------------------ |
| ワークフロー、ステップ、フック、ストリーム | 変更なし                   | 変更なし                                         |
| 実行を開始するルート、読むルート           | 変更なし                   | 変更なし                                         |
| スクリプトと設定                           | 上の行を書き加える         | 同じ行を元に戻す                                 |
| 実行のために Cloudflare に必要なもの       | デプロイが作る             | `upwind destroy` が削除する                      |
| 途中まで進んだ実行                         | 開始した場所で最後まで動く | 開始した場所で最後まで動く。終わるまで残しておく |
| 終わった実行の結果                         | 元の場所に残る             | 必要なものは先に読み出す。エクスポートはない     |

このアプリでは、同じワークフローを `next start` で、次に `upwind preview` で、最後に行を元に戻してもう一度 `next start` で動かし、どれも最後まで完了しました。リポジトリには何も残りませんでした。

**同じコミットを、これまでどおり Vercel でもビルドできます。** Vercel は `VERCEL` を設定するので、そこでのビルドは元のアプリのままです。Vercel での配信を続けながら、自分のアカウントで試せます。

## 始める前に

- **[すべてのデプロイに必要なもの](/docs/deploy/cloudflare#before-you-begin):** Workers Paid、R2、`workers.dev` のサブドメインです。ワークフローのために、別のプランや製品、トークンの権限を追加する必要はありません。
- **`workflow` 5.0.0 以降。** バージョン 4 は Workers で動かないため、ビルドが拒否します。
- **`upwind` と `@stayingupwind/adapter` はどちらも 0.11.0 以降で、同じバージョンにしてください。** 上のとおりにインストールし、設定しておきます。各行の説明は[既存のアプリに Upwind を追加する](/docs/get-started/existing-app)にあります。

:::prompt{title="Workflow SDK を使うアプリを Cloudflare にデプロイできる状態にする" description="`workflow` をインストール済みの Next.js アプリで、コーディングエージェントに貼り付けてください。アプリを確認し、ビルドのローカルプレビューでワークフローを 1 つ動かし、実行計画を表示します。デプロイはしません。"}
Vercel の Workflow SDK を使うこの Next.js アプリを、`upwind deploy` で自分の Cloudflare アカウントにデプロイできる状態にしてください。

1. `node_modules/workflow/package.json` から、インストール済みの `workflow` のバージョンを読んでください。5.0.0 より古ければ、そこで止まって知らせてください。先に更新が必要で、4 から 5 への更新はそれだけで 1 つの変更です。
2. `next.config` が `workflow/next` の `withWorkflow` で設定をラップしていること、`adapterPath` が `@stayingupwind/adapter` を解決することを確認してください。アダプターがなければ、https://upwind.surf/docs/get-started/existing-app の説明どおりに追加してください。`upwind` と `@stayingupwind/adapter` がどちらも 0.11.0 以降で、同じバージョンであることを確認してください。
3. プロジェクトと env ファイルから `WORKFLOW_TARGET_WORLD` と `setWorld(` を探してください。表示するのは名前だけにし、秘密の値は表示しないでください。`@workflow/world-postgres` のようなプロジェクト独自の World を指定していたら、そこで止まって知らせてください。そこに保存された実行は移らないので、どうするかは私が決めます。
4. `experimental_lock`、`experimental_rateLimit`、`experimental_force`、`experimental_dynamic` を探し、使っている箇所をすべて挙げてください。Upwind の World はどれにもまだ対応していません。フックの `minRetention` が 30 日を超えている箇所も報告してください。
5. `upwind build` を実行し、空いているポートで `upwind preview` を起動してください。アプリのルートからワークフローを 1 つ開始し、終わるまで状態を読み、実行の ID、状態、結果を報告してください。ワークフローを開始するルートがどれも実際に送信、課金、変更をするものなら、呼び出さずに知らせてください。
6. プレビューを止めてください。`upwind deploy --dry-run` を実行し、実行計画のうち `this deployment:`、`shared by every deployment:`、`workflows:` で始まる行を見せてください。

デプロイはしないでください。ワークフローを書き換えないでください。変更したファイルと、ビルドと実行計画に出た警告をすべて報告してください。
:::

## ワークフローを動かす

まだワークフローがなければ、[ワークフローを作成して開始する](/docs/storage/workflows#write-and-start-a-workflow)に必要な 3 つのファイルがあります。ディレクティブは、それだけで 1 行にしてください。`'use workflow'` や `'use step'` がほかのコードと同じ行にあるファイルを、SDK は処理せずに通します。

:::steps
1. 開発する

   `upwind dev` は SDK の動作を変えません。`next dev` のときと同じように、SDK は開発サーバーの中で、開発用に付属する World を使って動きます。

2. ビルドを試す

   ```sh
   npx upwind build
   npx upwind preview
   ```

   プレビューは、デプロイ先と同じエンジンと同じ World でワークフローを動かします。実行の状態は、プレビューを止めるまで残ります。

3. 実行計画を見る

   ::pm{type="exec" cmd="upwind deploy --dry-run"}

   ```console nocopy
     this deployment: 2 Workers of its own — app as shop-bxsufqwfwevnhvyidqtq7mteu-app, workflow as shop-bxsufqwfwevnhvyidqtq7mteu-wf
     shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent, shop-workflow, shop-workflow-dispatch
     workflows: the Workflow SDK 5.13.2, its runs kept in shop-workflow, in Durable Objects of its 3 classes (WorkflowRun, WorkflowHookToken, WorkflowProject), across deployments until `upwind destroy`; a run finishes on the deployment it began on, which keeps its workflow Function for it past deploy.keep
   ```

4. デプロイする

   ::pm{type="exec" cmd="upwind deploy"}

   デプロイが公開されると、すぐに実行を開始できます。
:::

SDK は、実行の状態とキューを保存する場所を **World** と呼びます。`upwind deploy` は Durable Objects で作った World を提供します。プレビュー用の `upwind build` でも、[既定のアダプターとキャッシュホストを使う条件](/docs/storage/workflows#the-world-is-the-hosts)を満たすと、同じ World が組み込まれます。

### 実行の様子を見る

実行の状態と結果は、これまでどおり `workflow/api` の `getRun(runId)` で取得します。実行の一覧は World から取得します。

```ts title="app/api/runs/route.ts"
import { getWorld } from 'workflow/runtime';

import { adminSession } from '@/lib/admin';

export async function GET(request: Request) {
  // 一覧にはプロジェクトのすべての実行が並ぶので、管理者だけに見せる。
  if ((await adminSession(request.headers)) === null) {
    return new Response('Forbidden', { status: 403 });
  }
  const world = await getWorld();
  const { data } = await world.runs.list({
    pagination: { limit: 50, sortOrder: 'desc' },
    resolveData: 'none',
  });
  return Response.json(
    data.map(({ runId, workflowName, status }) => ({ runId, workflowName, status })),
  );
}
```

`adminSession` は[一部のユーザーに限定する](/docs/storage/auth#only-some-users)にあるヘルパーです。`workflow/runtime` をインポートすると、アプリの Function に SDK のランタイム全体が入り、約 1.3 MiB 大きくなります。`getRun()` では大きくなりません。

ステップが出力したログは、ワークフローの Function（`shop-<label>-wf`）のログに入ります。[`deploy.logs`](/docs/deploy/cloudflare#the-deploy-settings) を有効にすると、Cloudflare に残ります。SDK 付属のツール `npx workflow inspect` と `npx workflow web` は、この World の実行を読みません。

## Vercel からアプリを移す

ワークフロー、ステップ、それらを開始するルート、`withWorkflow` は、そのまま移せます。確認が必要なのは次の点です。

| Vercel                              | 自分の Cloudflare アカウント                                                                                                                                                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 途中まで進んだ実行                  | Vercel に残ります。終わるまで Vercel のデプロイを残すか、こちらで開始し直してください。                                                                                                                                                        |
| すでに渡した Webhook の URL         | Vercel のデプロイを指していて、その後もそちらに届きます。                                                                                                                                                                                      |
| ダッシュボードのワークフロー画面    | ありません。上の方法で、アプリから一覧を取得します。                                                                                                                                                                                           |
| 引数、結果、ペイロードは 50 MB まで | それぞれ 7.9 MB までです。大きなものは [R2](/docs/storage/blob) に保存し、キーを渡してください。[制限](/docs/storage/workflow-sdk#limits)を参照してください。                                                                                  |
| SDK が値を暗号化してから保存する    | SDK がシリアライズした形のまま、自分のアカウントに保存します。[保存時の暗号化は Cloudflare が行います](https://developers.cloudflare.com/durable-objects/reference/data-security/)。秘密の値は引数で渡さず、使うステップの中で読んでください。 |
| 自分のコードで使う `VERCEL_URL`     | ワークフローの Function にだけ、サイトのホスト名が設定されます。SDK が Webhook の URL を組み立てるのに使うためです。ほかの場所では自分の環境変数を使ってください。                                                                             |

### 独自の World を使っているアプリ

アプリによっては、別の World を指定しています。たとえば `@workflow/world-postgres` は、実行を PostgreSQL に保存します。Worker はこれを読み込めないため、ビルドが止まります。

```text nocopy
@stayingupwind/adapter: WORKFLOW_TARGET_WORLD names @workflow/world-postgres, which a Worker cannot load. On Cloudflare, upwind runs the Workflow SDK on a World of its own, in Durable Objects, and runs already in @workflow/world-postgres are not carried over. To build with upwind's, run this command with WORKFLOW_TARGET_WORLD=local.
```

- **新しい実行** は、`WORKFLOW_TARGET_WORLD=local` を付けてビルドすると、Cloudflare に保存されます。ワークフローは変わりません。
- **データベースにすでにある実行** は、そこに残ります。今動いている環境で終わらせてから、その環境を止めてください。
- **`instrumentation.ts` で `setWorld()` を呼んでいたら、取り除いてください。** アプリが自分で登録した World は Upwind の World に取って代わりますが、デプロイ先はその World に何も配信しません。実行は開始したまま、先に進まなくなります。

## 動くもの

Next.js 16.5.3 でビルドしたアプリで、`workflow` 5.0.0、5.1.0、5.5.0、5.11.0、5.12.0、5.13.2 のそれぞれについて、次の機能を実行して確かめました。

- **実行:** `start()`、`getRun()`、`status`、`returnValue`、`cancel()`、`wakeUp()`。ワークフローから別のワークフローも開始できます。
- **ステップ:** 順番の実行と並列の実行、ステップ間の値の受け渡し、`RetryableError` と `maxRetries` による再試行、`FatalError` による失敗の確定。
- **`sleep()`** と、スリープどうしの競争。
- **フック:** `createHook()`、`defineHook()`、`resumeHook()`、`getHookByToken()`。
- **Webhook:** `createWebhook()`。SDK の既定の応答、固定の応答、ステップから返す応答のどれも使えます。
- **ストリーム:** `getWritable()`、名前空間付きのストリーム、`getReadable({ startIndex })`、引数として渡す `ReadableStream`。
- **そのほか:** `getWorkflowMetadata()`、`getStepMetadata()`、`setAttributes()`、ステップをまたぐ `AbortController`、`registerLifecycleHooks()`、`experimental_retention: 0`。

AI SDK の永続エージェントである [`@ai-sdk/workflow`](https://www.npmjs.com/package/@ai-sdk/workflow) の `WorkflowAgent` は、5.13.2 で確かめました。ツールを呼び出し、続けて回答を呼び出し元にストリーミングできます。

次の 3 つの新しい API も、対応するバージョンの SDK で使えます。

- **`start(workflow, args, { hook })`（5.9.0 以降）** は、実行とフックを同時に作成します。別の実行がすでにトークンを保持していれば、新たな実行は作りません。`start()` は、保持している実行を示す `HookConflictError` をスローします。
- **`createHook({ minRetention })`（5.9.0 以降）** は、トークンを最長 30 日間予約します。実行が先に終わっても予約は続きます。その期限までは、終わった実行のフックも読めますが、ペイロードは受け取りません。フックは `const` で宣言してください。`using` で宣言するとスコープの終わりで破棄され、トークンはすぐに解放されます。
- **`run.delete()` と `deleteRuns()`（5.7.0 以降）** は、終了した実行のペイロードとストリームを削除します。進行中の実行は対象外です。削除した結果を読むと、`RunExpiredError` がスローされます。

5.9.0 より前のバージョンでは、1 つ目のオプションは `experimental_hook`（5.4.0 以降）、2 つ目は `experimental_minRetention` という名前です。

**データを削除しても、実行の記録は残ります。** 名前、ID、フックのトークン、時刻、状態、属性が、終了から 30 日間残ります。また、Cloudflare は [Durable Object の履歴](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)を 30 日間保持していて、その間は内容を復元できます。削除したデータがそこからも消えるのは、30 日後です。

### まだ動かないもの

- **`experimental_lock()` と `experimental_rateLimit()`。** この World の仕様バージョンは 8 です。レート制限には 10、ロックには 11 が必要です。
- **`createHook({ experimental_force: true })`。** トークンを保持している実行から、それを引き継ぐ機能です。引き継ごうとした実行は失敗します。
- **[動的ワークフロー](https://workflow-sdk.dev/docs/advanced/dynamic-workflows)。** ソースコードを `start()` に渡す機能です。開始は拒否されます。
- **`basePath` やルートの接頭辞の下にある Webhook。** SDK は `webhook.url` に接頭辞を入れず、その URL は 404 を返します。サイトの URL、接頭辞、`/.well-known/workflow/v1/webhook/`、`webhook.token` をつないで、自分で組み立ててください。
- **`next build --webpack` 単体での実行。** ワークフローはコンパイルされますが、Upwind の World はビルドに含まれません。`upwind deploy --webpack` を使うか、[World を自動選択する条件](/docs/storage/workflows#the-world-is-the-hosts)を満たした上で `upwind build --webpack` を実行してください。[バンドラー](/docs/concepts/nextjs-support#bundlers)をご覧ください。

耐久性の低い方式に黙って切り替えることはありません。実行をメモリーだけに置くこともありません。

## デプロイが作るもの

SDK を使うアプリには、[どのプロジェクトにもあるもの](/docs/deploy/cloudflare#what-a-deploy-makes)に加えて、次のものが作られます。SDK を使わないアプリには作られず、デプロイの動作も変わりません。

| 名前                     | 種類   | 役割                                                                                                                                                                                                          |
| ------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shop-workflow`          | Worker | World です。SQLite を使う 3 つの Durable Object クラスに実行を保存します。`WorkflowRun` は実行ごと、`WorkflowHookToken` は待機中のフックごとに 1 つのオブジェクトを持ち、`WorkflowProject` は一覧を持ちます。 |
| `shop-workflow-dispatch` | Worker | 実行へのメッセージを、その実行が始まったデプロイに渡します。                                                                                                                                                  |
| `shop-<label>-wf`        | Worker | 各デプロイのワークフローの Function です。ワークフローとステップが入っています。                                                                                                                              |

キュー、KV 名前空間、Cron Trigger は作りません。実行へのメッセージとアラームは、その実行の Durable Object の中にあります。

- **3 つとも、外から呼べるアドレスを持ちません。** `workers.dev` の名前もルートもなく、プロジェクトのほかの Worker がバインディングから呼び出すだけです。訪問者が SDK のフロールートにアクセスすると、404 が返ります。
- **Webhook の URL は、Vercel と同じく公開されています。** 守るのはトークンだけなので、URL は秘密として扱ってください。
- **World はプロジェクトごとに別です。** [`deploy.name`](/docs/deploy/cloudflare#the-deploy-settings) を変えたステージング用のプロジェクトは、本番と実行もフックのトークンも共有しません。
- **同じ名前の無関係な Worker には触れません。** Upwind が作っていない `shop-workflow` がすでにアカウントにあれば、デプロイはそれを残して止まります。

アプリが複数の Function に分割されても、ワークフローの Function はデプロイごとに 1 つです。実行の開始、再開、読み取りは、アプリのどの Function からもできます。

## 再デプロイしたとき

- **実行は、始まったデプロイで最後まで動きます。** 何か月スリープしていても、始まったときのコードで動きます。新しい実行は新しいデプロイで始まります。Vercel での SDK の動作と同じです。
- **終わっていない実行があるデプロイは、[`deploy.keep`](/docs/deploy/deployments#how-many-deployments-are-kept) を超えてもワークフローの Function を残します。** ほかの Function は通常どおり削除します。`upwind deployments` には `runs left` と表示され、デプロイ時には次のように出力されます。

  ```console nocopy
  upwind: deleted the Functions of dpl_DSXe7fpturh1GZgRWRqRM
  upwind: kept the workflow Function of dpl_DSXe7fpturh1GZgRWRqRM, with 1 workflow run to finish; a deploy after that deletes it
  ```

- **`start(workflow, args, { deploymentId: 'latest' })`** は、公開中のデプロイで実行を開始します。ずっと続くワークフローは、この方法で自分自身を開始し直すと、新しいコードに移れます。
- **ロールバックすると、** 新しい実行は戻した先のデプロイで始まります。新しいほうのデプロイで始まった実行は、そのデプロイで終わります。
- **`upwind destroy --yes` は、終わっていないものも含めて、すべての実行を World ごと削除します。** `--include-storage` の有無は関係ありません。
- **アプリから SDK を外しても、** World と実行はそのまま残ります。実行は元のデプロイで完了し、記録は終了から 30 日後に消えます。World は `upwind destroy` をするまで残ります。

## 実行について保証されること

- **ステップの結果は 1 回だけ記録されます。** 記録された後は、何が再起動しても、そのステップは再び実行されません。
- **記録される前なら、ステップは 2 回以上動くことがあります。** 処理が終わってから記録するまでの間に Worker が止まると、ステップはもう一度動きます。これはどの World でも同じ、SDK の決まりです。ステップは繰り返しても問題ないように書いてください。たとえば支払いでは、`getStepMetadata().stepId` を冪等性キーとして送ります。
- **再起動した後も、実行は続きます。** Cloudflare がオブジェクトや Worker を再起動しても、再デプロイしても、最後に記録されたステップの続きから、およそ 2 分以内に再開します。0.11.0 では、[止まったままになることがありました](#troubleshooting)。
- **フックのペイロードは、`resumeHook()` が返る前に保存されます。** スリープは Durable Object のアラームで待ちます。どちらも、Worker が動き続けている必要はありません。
- **スリープは、指定より遅れて終わることがあります。** Cloudflare はアラームを通常は数ミリ秒以内に実行しますが、メンテナンスや障害のときは[最大 1 分遅れます](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)。
- **同じトークンを持てる実行は、プロジェクト全体で同時に 1 つです。** 同じトークンで 2 つ目のフックを作ると、`HookConflictError` で失敗します。

## 制限

| 制限                                 | 値                                    | 超えたとき                                                                                                                                                       |
| ------------------------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 引数の一式、結果、フックのペイロード | SDK がシリアライズした形で 7.9 MB     | 実行が失敗し、`keep a value this large in storage of its own, such as R2` と表示されます。バイナリはシリアライズで 3 分の 1 増えるので、およそ 5.9 MB までです。 |
| 1 つのステップ                       | 13.5 分                               | そこで打ち切られることがあり、その場合は失敗したステップと同じように再試行されます。分割するか、スリープを挟んで確認してください。                               |
| 1 回の配信で使う CPU 時間            | 30 秒（Cloudflare の既定値）          | Cloudflare が Worker を止め、もう一度配信します。モデルやデータベースの応答を待つ間は、CPU 時間を使いません。                                                    |
| 1 つの Worker のメモリー             | 128 MB                                | Cloudflare が Worker を止め、もう一度配信します。                                                                                                                |
| ワークフローとステップのコードの合計 | 非圧縮で 64 MiB                       | ビルドが失敗し、大きいファイルが表示されます。すべて 1 つの Function に入り、[分割されません](/docs/develop/large-apps#when-an-app-cannot-be-split)。            |
| 1 つの実行で同時に処理するメッセージ | 32                                    | それを超える並列のステップは、順番を待ちます。                                                                                                                   |
| 1 つの実行のイベント                 | 25,000                                | 実行が失敗します。成功したステップは 3 つ使うので、およそ 8,000 ステップです。その前に、新しい実行に引き継いでください。                                         |
| 1 つの実行のストレージ               | 9 GB、ストリームは 10,000 本まで      | 書き込みが拒否され、実行は終わることしかできません。                                                                                                             |
| スリープや実行全体の長さ             | なし                                  |                                                                                                                                                                  |
| 終わった実行の保存期間               | 30 日                                 | 保存していたものごと削除されます。                                                                                                                               |
| アカウントの Worker 数               | [500](/docs/deploy/cloudflare#limits) | 終わっていない実行があるデプロイは、Worker を 1 つずつ残します。頻繁にデプロイし、実行が何か月もスリープする場合は、実行計画に出る数に注意してください。         |

表のうち Cloudflare が定める値は、[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/limits/) と [Workers](https://developers.cloudflare.com/workers/platform/limits/) のページによります。

## 費用

ワークフローは、自分のアカウントの Durable Objects と Workers の利用として、[Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) に毎月含まれる分を超えたところから課金されます。**スリープ中やフックを待っている間の実行にかかるのは、ストレージの費用だけです。**

1 回の実行が、開始から、終了の 30 日後に削除されるまでに Durable Objects を使った量を、Upwind 0.11.0 と SDK 5.13.2 のデプロイをローカルに再現して数えました。

| 実行                                  | リクエスト | 書き込み行 | 月 10 万回 |
| ------------------------------------- | ---------- | ---------- | ---------- |
| 短いステップが 3 つ                   | 20         | 39         | 約 $0.15   |
| スリープを挟んでステップが 2 つ       | 27         | 45         | 約 $0.26   |
| 2 回失敗してから成功するステップ      | 28         | 48         | 約 $0.27   |
| 並列のステップが 12 個                | 80         | 130        | 約 $1      |
| 1 分間のモデル出力、1,000 チャンク    | 1,019      | 1,035      | 約 $80     |
| 同じ出力を 250 ミリ秒ずつまとめたとき | 220        | 236        | 約 $11     |

最後の列は、同じ実行を 1 か月に 10 万回行ったときに、プランの $5 に上乗せされる金額の見積もりです。数えた量に、2026 年 12 月 27 日時点の Cloudflare の公開価格を掛けています。アカウントのほかの処理が、プランに含まれる分を使っていないものとして計算しました。実際の請求額ではありません。3 ステップの実行は、終わってからの 30 日間、28 KB のストレージを使います。

- **増えやすいのは、ストリームのチャンクです。** SDK がまとめて送らないかぎり、チャンク 1 つごとに、リクエスト 1 回と 1 行の書き込みがかかります。[ほかの環境変数と同じように](/docs/develop/environment-variables#secrets-on-cloudflare) `WORKFLOW_STREAM_FLUSH_INTERVAL_MS=250` をデプロイに渡すと、SDK はステップの書き込みを最大 250 ミリ秒ためてから送ります。読む側に届くのも、その分だけ遅れます。これは [SDK の設定](https://workflow-sdk.dev/docs/configuration/runtime-tuning#workflow_stream_flush_interval_ms)で、指定しなければ 0 です。
- **新しい API で増える費用はわずかです。** フックと同時に実行を開始すると、書き込みが最大 6 行増えますが、リクエストは増えません。別の実行がトークンを保持していて拒否された開始は、10 リクエストです。実行のデータの削除は、1 リクエストです。
- **オブジェクトは、動いている時間について 128 MB で課金されます。** ステップが動いている間は、オブジェクトも動いています。モデルの応答を 1 分待つステップには、1 分の費用がかかります。

単価は Cloudflare の [Durable Objects の料金](https://developers.cloudflare.com/durable-objects/platform/pricing/)を参照してください。

## トラブルシューティング

| 表示や症状                                                                                                                | 原因                                                                                 | 対処方法                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| ``@stayingupwind/adapter: `workflow` 4.… runs workflows on `node:vm`, …``                                                 | `workflow` がバージョン 5 未満です。                                                 | `workflow` をバージョン 5 以降に更新し、もう一度ビルドしてください。                                                  |
| `'start' received an invalid workflow function`                                                                           | ディレクティブがほかのコードと同じ行にあり、SDK がファイルをコンパイルしていません。 | `'use workflow'` と `'use step'` を、それだけで 1 行にしてください。                                                  |
| `WORKFLOW_TARGET_WORLD names …, which a Worker cannot load`                                                               | プロジェクトが独自の World を指定しています。                                        | [独自の World を使っているアプリ](/docs/storage/workflow-sdk#an-app-with-a-world-of-its-own)を参照してください。      |
| `the build uses the Workflow SDK, and was built without the World a deployment runs it on, so no workflow would start; …` | `next build` か、別のホスト向けのビルドです。                                        | `upwind deploy` か `upwind deploy --build-only` でビルドしてください。                                                |
| `the Worker shop-workflow is already on the account, and was not made by upwind deploy for shop: …`                       | 同じ名前の Worker がすでにあり、デプロイでアップロードされたものではありません。     | その Worker の名前を変えるか削除してください。または別の `deploy.name` を選んでください。                             |
| `No workflow World is bound to this Function (UPWIND_WORKFLOW_RUN)`                                                       | モジュールの読み込み中にワークフローを開始しています。                               | Route Handler や Server Action など、リクエストの中で開始してください。                                               |
| 実行が `DEPLOYMENT_RETIRED` で失敗した                                                                                    | 実行が始まったデプロイの Worker が、手作業で削除されました。                         | もう一度開始してください。古い Function の削除は `upwind deploy` に任せてください。実行が終わるのを待って削除します。 |
| 実行が `DELIVERY_FAILED` で失敗した                                                                                       | ワークフローの Function への配信が、何時間も失敗し続けました。                       | `shop-<label>-wf` のログを読んでください。足りないシークレットや、モジュールの読み込み時のエラーがよくある原因です。  |
| 実行が `running` のまま、次のステップが始まらない                                                                         | 0.11.0 では、ステップの途中の再起動や、メッセージの同時到着で止まることがあります。  | :badge[次のリリース]{tone="next"} `upwind` を更新して再デプロイし、実行の状態を取得すると、再開します。               |
| `its workflows run on …, no longer on the account`                                                                        | ロールバック先のデプロイに、ワークフローの Function がありません。                   | 別のデプロイに戻すか、そのコードをもう一度デプロイしてください。                                                      |
| 別のポートのプレビューで、Webhook の URL が `localhost:3000` になる                                                       | SDK 5.0.0 と 5.1.0 は、ローカルでは必ずポート 3000 と書きます。                      | ポート 3000 でプレビューするか、`workflow` を 5.5.0 以降に更新してください。デプロイ先には影響しません。              |

## 関連ページ

::::cards
:::card{title="Workflows" href="/docs/storage/workflows"}
Workflow SDK と Cloudflare Workflows の比較、ホストが World を提供する方法。
:::

:::card{title="Cloudflare へのデプロイ" href="/docs/deploy/cloudflare"}
最初のデプロイの手順、設定、シークレット、ドメイン。
:::

:::card{title="デプロイとロールバック" href="/docs/deploy/deployments"}
保持されるもの、元に戻す方法、プロジェクトの削除方法。
:::

:::card{title="cron ジョブ" href="/docs/storage/scheduled-work"}
cron ジョブが呼ぶルートから、スケジュールに従ってワークフローを開始します。
:::
::::
