---
title: Containers
sidebar: Containers
description: Durable Object の背後でコンテナーイメージを実行します。`container` の登録、コンテナーを起動して通信するクラス、`upwind dev` でのローカル Docker の利用、ホストが提供する機能を説明します。
---

Container を使うと、別の言語で書いたサービス、ヘッドレスブラウザー、ネイティブの依存関係があるツールなど、独自の Linux イメージをアプリと並行して実行できます。コンテナーの起動とアクセスは [Durable Object](/docs/storage/durable-objects) が担います。オブジェクトごとに専用のコンテナーインスタンスを持ちます。ルートは通常どおりオブジェクトを呼び出し、オブジェクトがコンテナーを起動して処理を転送します。`upwind dev` と `upwind build` では Upwind が手元の Docker でイメージをビルドまたは取得し、デプロイ先では Containers に対応するホストが実行します。このページでは登録、クラス、ローカル開発、ホストの役割を説明します。

## 始める前に

- **Durable Objects がローカルで動作すること。** Container は Durable Object の登録情報に含まれるため、先に [Durable Objects](/docs/storage/durable-objects) の手順で設定します。
- **Docker。** `PATH` が通った Docker 互換の CLI と、その CLI が接続できる稼働中のエンジンが必要です。イメージのビルドと実行の対象は `linux/amd64` なので、エンジンが amd64 イメージを実行できる必要があります（Arm マシンではエミュレーションを使用）。
- **初回はネットワーク接続が必要です。** Miniflare がコンテナーの外向き通信のルーティングに使うイメージと、Dockerfile で指定したベースイメージを取得するためです。
- デプロイには **Containers を実行できるホスト** が必要です。`upwind deploy` は対応していません。[実行できる環境](#where-they-run)を参照してください。

:::prompt{title="Durable Object の背後でコンテナーを実行する" description="`upwind dev` ですでにローカルの Durable Object を実行しているアプリでコーディングエージェントに貼り付けてください。小さな HTTP コンテナーと、そこにアクセスするルートを追加します。"}
この Next.js アプリに Container を追加し、Upwind がローカルで実行する Durable Object から利用できるようにしてください。Docker が起動している必要があります。`docker info` が失敗したら作業を止めて知らせてください。

1. `container/Dockerfile` を作成し、ポート 8080 で待ち受けて `GET /` に短いテキストを返す最小限の HTTP サーバーを用意してください（小さなベースイメージならどれでもかまいません。`linux/amd64` 向けにビルドします）。
2. `src/objects/jobs.ts` を作成して `class Jobs extends DurableObject` をエクスポートしてください（基底クラスは `cloudflare:workers` からインポート）。`fetch(request)` では `this.ctx.container` が undefined なら 500 を返し、`running` が false の場合だけ `this.ctx.container.start()` をオプションなしで呼び出します。その後 `this.ctx.container.getTcpPort(8080).fetch(request)` でリクエストを転送し、ポートがまだ応答しない間は 250 ミリ秒ごとに最大 10 秒間再試行してください。
3. `app/api/jobs/route.ts` に `GET` ハンドラーを作成し、`@stayingupwind/sdk` から `durableObject<Jobs>('JOBS')` を取得してください（`Jobs` は型だけをインポート）。`undefined` なら 503 を返し、それ以外は `await jobs.getByName('default').fetch(request.url, { headers: request.headers })` を `as unknown as Response` でキャストして返します（Cloudflare の `Request` と `Response` は、`next build` が Route Handler の型チェックに使う DOM の型と異なります）。このルートにアクセスできれば誰でもコンテナーを起動できるため、サインイン機能があるアプリ（`auth.ts` が `app` と同じ階層にあり `auth` をエクスポートしている場合）では、`GET` の冒頭で `await auth.api.getSession({ headers: request.headers })` が `null` なら 401 を返してください。サインイン機能がなければチェックなしでルートを書き、デプロイ前にチェックが必要だと知らせてください。
4. `.env` には書かず、次の登録情報を環境変数に設定して開発サーバーを起動してください。`UPWIND_DURABLE_OBJECTS='[{"name":"JOBS","module":"src/objects/jobs.ts","className":"Jobs","container":{"image":{"dockerfile":"container/Dockerfile"},"instanceType":"lite","maxInstances":1}}]'`。プロジェクトの既存の登録情報も同じ配列に残します。`http://localhost:3000/__upwind/health` が 200 を返すまで待ち（初回起動ではイメージをビルドするため数分かかることがあります）、`http://localhost:3000/api/jobs` にアクセスしてください。コンテナーのテキストが返ることを確認します。ルートがセッションを確認する場合はセッションなしで 401 が返ることを確認し、サインインして `/api/jobs` を開くとコンテナーの応答を確認できると案内してください。サーバーを停止してください。

ほかのルートや設定は変更しないでください。作成したファイル、初回起動にかかった時間、開発サーバーの出力で `upwind:` から始まる行をすべて報告してください。
:::

## Container を登録する

Durable Object の登録情報に `container` を追加します。

```json
[
  {
    "name": "JOBS",
    "module": "src/objects/jobs.ts",
    "className": "Jobs",
    "container": {
      "image": { "dockerfile": "container/Dockerfile", "buildContext": "." },
      "instanceType": "lite",
      "maxInstances": 3
    }
  }
]
```

| フィールド           | 型                                                                                             | 内容                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `image.dockerfile`   | プロジェクトからの相対パス                                                                     | ビルドに使う Dockerfile。                                                                 |
| `image.buildContext` | プロジェクトからの相対パスまたは `.`                                                           | ビルドコンテキスト。デフォルトは Dockerfile のあるディレクトリー。                        |
| `image.reference`    | イメージ参照                                                                                   | `dockerfile` の代わりに指定する既存のイメージ。例として `registry.example/jobs:release`。 |
| `instanceType`       | `'lite'`、`'basic'`、`'standard-1'`、`'standard-2'`、`'standard-3'`、`'standard-4'` のいずれか | Cloudflare で実行するインスタンスのサイズ。                                               |
| `maxInstances`       | 正の整数                                                                                       | 同時に実行できるインスタンス数。                                                          |

- **パス** には登録情報の `module` と同じルールが適用されます。プロジェクトからの相対パスで 1024 文字以内とし、先頭の `/`、`\` と `:` の文字、`.` と `..` のセグメントは使用できません。どちらのパスもシンボリックリンクをたどった結果がプロジェクト内にある必要があります。
- **イメージ参照** は 2048 文字以内で英数字から始めます。使用できるのは英数字と `_`、`.`、`:`、`/`、`@`、`-` だけです。URL ではなく参照なので `://` は拒否されます。
- **`image` は 2 通りのうち一方を指定します。** `{ dockerfile, buildContext? }` または `{ reference }` です。

ほかの登録情報と同じ方法で渡します。`upwind dev` と `upwind build` では `UPWIND_DURABLE_OBJECTS`、ホストでは `createAdapter({ durableObjects })` を使います。Container の登録を含むバンドルはバージョン 7、アプリの Function を分割する場合は 8 です（Cloudflare Workflows や Go Proxy も含む場合は、Containers にも対応するそれぞれの新しいバージョンになります）。これにより Containers 非対応のホストが、コンテナーのないオブジェクトを公開せず、バンドルを拒否できます。

## クラスを作成する

オブジェクトは `this.ctx.container` を通じてコンテナーにアクセスします。これは Cloudflare の [Container API](https://developers.cloudflare.com/containers/api/durable-object-container/) です。

```ts title="src/objects/jobs.ts"
/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';

const PORT = 8080;

export class Jobs extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container;
    if (container === undefined)
      return new Response('This object has no container', { status: 500 });
    if (!container.running) container.start();

    // start() はプロセスが待ち受けを始める前に戻るので、ポートが応答するまで再試行する。
    const port = container.getTcpPort(PORT);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await port.fetch(request);
      } catch (error) {
        if (attempt === 40) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }
}
```

```ts title="app/api/jobs/route.ts"
import { durableObject } from '@stayingupwind/sdk';

import { auth } from '@/auth';
import type { Jobs } from '@/src/objects/jobs';

export async function GET(request: Request) {
  // リクエストのたびにコンテナーが起動し得るので、サインイン済みユーザーだけに限定する。
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return new Response('Sign in first', { status: 401 });
  const jobs = durableObject<Jobs>('JOBS');
  if (jobs === undefined) return new Response('Jobs unavailable', { status: 503 });
  const response = await jobs.getByName('default').fetch(request.url, { headers: request.headers });
  // Cloudflare の Response 型は、`next build` が Route Handler のチェックに使う DOM の型と異なる。
  return response as unknown as Response;
}
```

- **`start()` にイメージやインスタンスサイズのオプションはありません。** Upwind の Containers は Cloudflare の `default` スケジューリングポリシーを使います。イメージは登録したもの、サイズは `instanceType` です。実行時のイメージ選択には別のポリシーが必要で、Upwind では利用できません。
- **`start()` はプロセスの準備が整う前に戻ります。** 上の例のように、処理を転送する前にポートの応答を確認してください。
- **オブジェクトごとに 1 インスタンスです。** `getByName('default')` は 1 つのコンテナーにアクセスします。テナント、ジョブ、セッションごとに個別の名前を付ければ、それぞれに専用のコンテナーを用意できます。
- **`@cloudflare/containers` も使えます。** このパッケージの `Container` クラスは同じ `ctx.container` バインディングを使います。
- **アプリからは通常の Durable Object 名前空間として見えます。** `durableObject('JOBS')` はほかのオブジェクトと同じネイティブの名前空間です。アプリのリクエストに追加の検索処理やプロキシーは入らず、コードがオブジェクトを呼び出すまでコンテナーが起動することもありません。

## ローカルでの動作

`upwind dev` と `upwind build` では、アプリの起動前に Docker を使って登録済みの各 Container を準備します。

:::steps
1. イメージをビルドまたは取得する

   Dockerfile の場合は `docker build --platform linux/amd64` でビルドし、参照の場合は `docker pull --platform linux/amd64` で取得してタグを付けます。どちらもローカルイメージは `upwind-local-<hash>:latest` になります。ハッシュはプロジェクトディレクトリーと登録名から生成されます。ビルドまたは取得の制限時間は 15 分です。

2. 外向き通信用のイメージを取得する

   Miniflare はコンテナーの外向き通信を、ダイジェストで固定した `cloudflare/proxy-everything` 経由でルーティングします。別のイメージを使うには `MINIFLARE_CONTAINER_EGRESS_IMAGE` を設定してください。

3. 名前空間を公開する

   オブジェクトの名前空間にイメージが割り当てられ、`durableObject('JOBS')` で参照できるようになります。この時点ではまだコンテナーは起動しません。オブジェクトが初めて起動処理を呼び出したときに起動します。
:::

- **Docker エンジン** の接続先は、`DOCKER_HOST` が設定されていればその値、なければ `unix:///var/run/docker.sock`（Windows では `//./pipe/docker_engine`）です。デフォルト以外の場合は `DOCKER_HOST` に `docker` CLI が使うエンジンを設定してください。Containers を使わないプロジェクトに Docker は一切不要です。
- **編集時。** Dockerfile、`<Dockerfile>.dockerignore`、またはコンテキスト内の `.dockerignore` を保存すると、`upwind dev` が再起動してイメージを再ビルドします。ビルドコンテキスト内でほかのファイルを変更したら、自分で `upwind dev` を再起動してください。
- **停止時。** `upwind dev` が停止すると Miniflare が今回の実行で起動したコンテナーを停止します。Docker にイメージが残るため、次回の起動時にはビルドキャッシュが再利用されます。
- **失敗の影響は限定的です。** Docker が起動していない場合やビルドに失敗した場合、`upwind dev` は `upwind: could not prepare Container JOBS; its namespace is unavailable, and other local resources remain available. Ensure Docker is running.` とその理由を表示します。その名前空間は公開されませんが、ほかのオブジェクト、データベース、KV、バケットは公開されます。
- **ローカルでは `instanceType` と `maxInstances` は再現されません。** ローカルのコンテナーは Docker が割り当てるリソースで動作し、起動した数だけ実行されます。
- **リモートでは何も起動しません。** ローカルでの準備中に Cloudflare の Containers に接続することはありません。

## ホストの役割

アダプターは Docker を実行せず、Function にイメージを含めることもありません。`container` の定義と、指定があれば `definitionRevision` をバンドルにそのままコピーします。以降は Containers に対応したホストが次の処理を行います。

- Dockerfile からビルドしたイメージか参照から取得したイメージを、ダイジェストで固定してデプロイ用に準備します。
- 所有者となる Worker の Durable Object 名前空間に、`default` スケジューリングポリシーと `instanceType`、`maxInstances` を指定して Container アプリケーションを作成します。ホスト自身のインスタンスとアカウントの制限内で行います。
- ビルド時の宣言どおりにデプロイするため、定義とリビジョンを一緒に保持します。

`@stayingupwind/core/bundle` はバンドルを検証するホスト向けに `ContainerDefinition` と `containerDefinitionSchema` をエクスポートします。[ビルド出力](/docs/concepts/build-output)と[アダプターリファレンス](/docs/reference/adapter)を参照してください。

## Container 内の Node.js ネイティブアドオン

Containers 対応のホストには Durable Objects とは別の使い方もあります。サーバールートのいずれかが Workers では読み込めない Node.js ネイティブアドオンを読み込む場合、Next.js の Function 全体を Node.js の Container で実行できます。アダプターはビルド時に該当する Function を判別し、それぞれを Node.js 用の成果物としてパッケージ化します（バンドルバージョン 11 と 12）。残りの Function はすべて Workers で動作します。`upwind deploy` はこのようなビルドを次のように拒否します。

```text nocopy
Native-dependent Functions require a Container-capable host. Automatic Container image construction and deployment are not supported by this CLI yet.
```

ネイティブアドオンの読み込みとして認識されるもの、成果物のパッケージ化の方法、Node.js の Function で使えないもの（ストレージバインディング、Durable Objects、Cloudflare Workflows など）は、[ネイティブ Function の分類、成果物、制限](https://github.com/arkorlab/upwind/blob/main/docs/native-functions.md)で説明しています。ネイティブアドオンを含むアプリを自分で実行するには、[ネイティブ Node.js ターゲット](/docs/deploy/node)を使う方法もあります。

## 実行できる環境

| 環境                           | Containers                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind dev` と `upwind build` | 手元の Docker でビルドまたは取得し、ローカルで実行します。                                                                                                                                                                                                                                                                                                                                |
| Containers に対応したホスト    | ホストが実行します。                                                                                                                                                                                                                                                                                                                                                                      |
| `upwind preview`               | ほかの Durable Object と同様、拒否されます。`… has Durable Objects of its own (JOBS) …`                                                                                                                                                                                                                                                                                                   |
| `upwind deploy`                | 拒否されます。0.9.0 までは、ほかの Durable Object と同様です。`… has Durable Objects of its own (JOBS) …` :badge[次のリリース]{tone="next"} [ほかの Durable Object はデプロイします](/docs/storage/durable-objects#deploy-with-upwind-deploy)が、Container を使うものは拒否します。`Durable Object binding "JOBS" requires a Container, which a self-hosted deployment does not run yet.` |
| `upwind build --target=node`   | 拒否されます。`@stayingupwind/adapter: native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows`                                                                                                                                                                                                                                                       |
| Vercel                         | 利用できません。                                                                                                                                                                                                                                                                                                                                                                          |

## トラブルシューティング

| 表示や症状                                                                                           | 原因                                                                                                                                  | 対処方法                                                                                      |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `upwind: could not prepare Container JOBS; … Ensure Docker is running.` に続いて `Docker failed (…)` | Docker が起動していないか、ビルドに失敗したか、イメージの取得が拒否されました。                                                       | Docker を起動してください。表示されたビルドコマンドを自分で実行するとログ全体を確認できます。 |
| `… Container Dockerfile and build context must be inside the project`                                | リンクなどを経由してパスがプロジェクト外を指しているか、Dockerfile がファイルではないか、コンテキストがディレクトリーではありません。 | Dockerfile とコンテキストをプロジェクト内に置いてください。                                   |
| ほかのオブジェクトは動くのに `durableObject('JOBS')` が `undefined` になる                           | その Container の準備に失敗しました。                                                                                                 | 上記の `upwind:` で始まる行を確認し、Dockerfile を修正して保存するか、再起動してください。    |
| オブジェクトへの最初のリクエストだけが失敗する                                                       | ポートがまだ待ち受けを始めていませんでした。                                                                                          | 上記のクラスのように応答があるまで再試行してください。                                        |
| 初回起動が遅い                                                                                       | Arm マシンで amd64 用のイメージをエミュレーションでビルドしています。                                                                 | 完了を待ってください。次回は Docker のビルドキャッシュで速くなります。                        |
| `container` を示す無効な登録情報のエラー                                                             | フィールドが上記のルールに違反しています。                                                                                            | JSON を修正してください。                                                                     |

## 関連ページ

::::cards
:::card{title="Durable Objects" href="/docs/storage/durable-objects"}
登録、クラス、ローカルの SQLite ストレージ、オブジェクトの呼び出し。
:::

:::card{title="ネイティブ Node.js" href="/docs/deploy/node"}
ネイティブアドオンを含む、自分で実行するサーバーをビルドします。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
`createAdapter` とその `durableObjects` オプション。
:::
::::
