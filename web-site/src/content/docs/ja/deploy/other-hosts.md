---
title: その他のホスト
description: '`.arkor/` バンドルを対応するホストに持ち込む方法を説明します。生成と受け渡しの手順、ホストが実装すべき機能、ホスト向けビルドオプションとパッケージ、Arkor の例を紹介します。'
sidebar: その他のホスト
---

ビルド結果は 1 つのディレクトリー `.arkor/` にまとまり、バンドルのマニフェスト、ファイル、Function が入ります。Upwind 自体で Cloudflare にデプロイできますが、バンドルの形式は Cloudflare 専用ではありません。`@stayingupwind/core` の仕様を実装するホストならどこでも配信でき、Upwind でデプロイした場合と同じように手前のエッジ、背後のランタイムキャッシュ、cron のスケジュール実行を提供できます。このページは、そうしたホストにビルドを持ち込むアプリ開発者と、ホストを実装するプラットフォーム開発者に向けたものです。

## 始める前に

- [Arkor](https://www.arkor.dev/) や自作のホストなど、**Upwind バンドルを配信できるホスト**。
- **Upwind を組み込み済みのアプリ**。`@stayingupwind/adapter` をインストールし、`next.config` で指定します（`create-upwind` で作成したアプリは設定済みです）。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app) を参照してください。
- `upwind build` の実行環境には **Node.js 24.10 以降**が必要です。アダプターを指定して通常の `next build` を実行する場合は Node.js 24 以降が必要です。

## バンドルを生成する

バンドルを書き出すのはプロジェクトの `next build` 内で動くアダプターなので、次のどの方法でも生成できます。`upwind build` はさらに、ページのプリレンダリング中にプロジェクトのローカルストレージを公開し、全 Function にランタイムキャッシュのホストを組み込みます（[ランタイムキャッシュを用意する](#give-it-a-runtime-cache) を参照）。

::::tabs
:::tab[upwind build]
::pm{type="run" script="build"}

`create-upwind` が作成する `build` スクリプトは `upwind build` を実行します。環境変数で Next.js にアダプターを指定するので `next.config` での設定は不要です。ページのプリレンダリング中はプロジェクトのローカルストレージを公開します。
:::

:::tab[next build]
```sh
pnpm exec next build
```

`next.config` でアダプターを指定していれば、通常の `next build` でもバンドルを書き出します。

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

これにより、ホストは `upwind` CLI を意識せず、独自のビルド手順でアプリをビルドできます。
:::

:::tab[NEXT_ADAPTER_PATH]
```sh
NEXT_ADAPTER_PATH="$(node -p "require.resolve('@stayingupwind/adapter')")" pnpm exec next build
```

環境変数でアダプターを指定すると、`next.config` で指定していないプロジェクトでもバンドルが生成されます。ホストが受け取ったプロジェクトをビルドする際の方法です。`next.config` でアダプターを指定している場合は、そちらが環境変数より優先されます。
:::
::::

次のような出力になります。

```text title=".arkor/"
.arkor/
├── bundle.json        # マニフェスト。ルーティング、プリレンダリング結果、静的ファイル、cron ジョブ、Function
├── dependencies.json  # 各 Function がバンドル、インポートするものの確認用
└── blobs/             # bundle.json にある全ファイルを SHA-256 別に格納。静的ファイル、プリレンダリング結果、Function のコード
```

各フィールドについては [ビルド出力](/docs/concepts/build-output) を参照してください。`.arkor/` だけで必要なものがそろいます。Function はすでにバンドルされているため、ホストでの配信にアプリのソースや `node_modules` は不要です。

:::prompt{title="ホストに渡すアプリのバンドルをビルドする" description="プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
この Upwind アプリのデプロイ用バンドルをビルドし、ホストに渡せる状態か確認してください。

1. package.json の `@stayingupwind/adapter` と `upwind` が同じバージョンであることを確認してください。また、`next.config` で `adapterPath` に `createRequire(import.meta.url).resolve('@stayingupwind/adapter')` が設定されているか、ビルドスクリプトが `upwind build` であることを確認してください。どちらでもなければ止めて知らせてください。
2. プロジェクトのパッケージマネージャーで `build` スクリプトを実行してください。
3. `.arkor/bundle.json`、`.arkor/dependencies.json`、`.arkor/blobs/` があることを確認してください。`bundle.json` を読み、`deploymentId`、`staticFiles` と `prerenders` のそれぞれの項目数、`functions` に列挙された Function、あれば `crons` を報告してください。
4. バンドルはビルド成果物なので、`.arkor/` が .gitignore に含まれていることを確認してください。

アプリのコードや next.config は変更しないでください。手順 3 の結果と、ビルド時の警告をすべて報告してください。
:::

## ホストに渡す

バンドルの受け渡し方法はホストによって異なります。一般的には次の 2 通りです。

- **ホストがビルドする**。リポジトリーをクローンし、依存パッケージをインストールして、アダプターを指定した `next build` かプロジェクトの `build` スクリプトを実行します。[Arkor](#arkor-a-host-that-builds-with-upwind) はこの方式です。
- **自分でビルドし、アップロードする**。CI ジョブでビルドし、`.arkor/` を成果物としてアップロードします。ホストはディレクトリーをそのまま受け取ります。`bundle.json` は各 blob をダイジェストで参照するため、1 つでも欠けると対応するファイルや Function を配信できません。必ずディレクトリー全体をアップロードしてください。`.arkor` はドットで始まるので、成果物を扱うツールによっては明示的に指定しないと除外されます（GitHub の `actions/upload-artifact` には `include-hidden-files: true` が必要です）。[CI からデプロイする](/docs/deploy/ci) を参照してください。

どちらの場合も、ホストが対応するリリースで `upwind` と `@stayingupwind/adapter` のバージョンをそろえてビルドしてください。バンドルにはスキーマのバージョンがあり、読み取り側は誤った配信を防ぐため、未知のバージョンのバンドルを拒否します。

### cron ジョブ

プロジェクトで宣言した cron ジョブ（`upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` のいずれかの `crons`）はビルド時に検証され、`bundle.json` の `crons` に格納されます。各ジョブはパスと、Vercel の書式に従った UTC の 5 フィールドのスケジュールからなります。**スケジュール実行はホストの役割**で、バンドル自体は何も実行しません。Upwind のデプロイ（`upwind deploy`）と同じ規約に従うホストは、各ジョブをサイトの指定パスへの `GET` として送信し、`user-agent: upwind-cron/1.0` とスケジュールを入れた `x-vercel-cron-schedule` を付けます。プロジェクトに `CRON_SECRET` があれば `Authorization: Bearer <CRON_SECRET>` も付けます。実際の実行方法はホストに確認してください。[スケジュール実行](/docs/storage/scheduled-work) を参照してください。

### ストレージ

Upwind のストレージ SDK からは、ホストがデプロイの Function にバインドして一覧に登録したストレージを利用できます。D1、KV、R2 の提供の有無や名前はホストによって異なります。[ストレージ](/docs/storage/overview) を参照してください。

## ホストが実装するもの

ここからはプラットフォーム開発者向けです。必要な作業の全体像を先に知りたい場合は、[自社のホスティング基盤で Next.js を提供する](/docs/deploy/hosting-providers)をご覧ください。ホストとの契約は [`@stayingupwind/core`](https://github.com/arkorlab/upwind/tree/main/packages/core) で定義されています。バンドルのフィールド、マニフェスト、`x-arkor-*` プロトコルは契約の一部なので、変更はまず Issue で議論します（[コントリビューション](/docs/resources/contributing) を参照）。ヘッダーの一覧は [プロトコルリファレンス](/docs/reference/protocol) にあります。

### バンドルを読み取る

`@stayingupwind/core/bundle` の `deploymentBundleSchema` がバンドルの定義です。これでパースできなければバンドルとして扱えません。各バンドルは自身の形式のバージョンを持ち、読み取り側は未知のバージョンを拒否します。ホストはバンドルから次の情報を取得します。

- `blobs/` 内のモジュールとして格納された **Function**。アプリ（複数に分割される場合あり）、ミドルウェアまたはプロキシー、該当する場合は Go ハンドラーです。
- エッジがストレージから配信する**ファイル**と**プリレンダリング結果**。
- Next.js が書き出した**ルーティングテーブル**、ヘッダーのルール、画像設定。
- スケジュール実行する **cron ジョブ**と、ビルドで宣言している**ルートゲート**、**Durable Objects**、**Workflows**。
- プロジェクトに **[Python Functions](/docs/develop/runtimes#python-functions)** があれば、コンテナーで実行するためのアーカイブ（`functions.python`）。ホストは先頭のアプリ用 Function に `UPWIND_PYTHON` という名前のサービスとしてバインドします。

ホストは、自身がビルドしていないバンドルを検証します。検証にかかる負荷を制限してください。

- **受け付ける `bundle.json` のサイズを制限します**。プリレンダリング結果とリライトが多いバンドルほど、検証に時間がかかることがあります。
- :badge[次のリリース]{tone="next"} **ルーティングパターンの実行負荷が高すぎるバンドルは拒否されます**。スキーマはルートゲートを宣言したビルドで、`stageDeployment` はすべてのビルドで、バンドルのパターンを実行します。どちらも処理量に上限があり、上限を超えるバンドルは `the build exceeds the routing pattern execution budget` というメッセージで拒否します。パターンを実行する `@stayingupwind/core/bundle` の関数は、`BuildPatternBudgetExceededError` をスローします。0.9.0 以前では、一部の検証がパターンを上限なしで実行します。

### デプロイ ID を発行する

デプロイ ID は、マニフェスト、ランタイムキャッシュのスコープ、Function がそのスコープにアクセスするためのトークンなど、ホストがデプロイごとに保持するものの名前になります。バンドルの `deploymentId` はビルドに渡された値にすぎません。バンドルを作る人は、ほかのプロジェクトのデプロイ ID も含めて任意の値を書き込めます。

- **ビルドの前にホスト自身が ID を発行し**、`NEXT_DEPLOYMENT_ID` としてビルドに渡します。アダプターがこの値を、[ビルド出力](/docs/concepts/build-output)に記載の形式でバンドルに書き込みます。
- **異なる ID を持つバンドルが返ってきたら拒否します**。アップロードされたバンドルの ID をそのまま採用してはいけません。
- **ID を使う前に、そのプロジェクト自身のデプロイかどうかを確認します**。キャッシュの管理元の `seedEntries`、`invalidateScope`、`retireScope`、`issueToken` は、ID だけでスコープを特定します。

:badge[次のリリース]{tone="next"} 管理元は、初期データの投入元がスコープの所有者かどうかを確認します。組織かプロジェクトが最初に投入したときと異なる場合や、プレビューが本番のデプロイのスコープを指定した場合、`seedScope` はトークンを渡さずに `conflict` を返し、`stageDeployment` はそのデプロイを拒否します。同じデプロイに初期データを投入するときは、毎回同じ組織とプロジェクトを指定してください。プレビューを本番に昇格させるホストは、同じデプロイにもう一度 `production` として投入できます。

`upwind deploy` はバンドルの ID をそのまま使います。ビルドも、デプロイで書き込むものも、すべて 1 つのアカウント内にあるためです。

### 配信する

- **手前にエッジを置きます**。ホストはバンドルをエッジの配信に使うマニフェスト（`@stayingupwind/core/manifest`）に変換します。マニフェストには独自のスキーマバージョンがあり、読み取り側は未知のバージョンを拒否します。エッジはストレージからファイル、プリレンダリング済みシェル、最適化済み画像、プリフェッチ用セグメントを配信し、Next.js がミドルウェアを実行する箇所で同じように実行して、残りを Function に渡します。Workers では、圧縮に使う `nodejs_compat` と、エッジが自分で取得するリモート画像やミドルウェアの外部リライトのための `global_fetch_strictly_public` を有効にしてください。
- **背後に Function を置きます**。Workers ではランタイムに互換性フラグ `nodejs_compat` が必要です。アダプターは `global_fetch_strictly_public` でも動作するようすべての Function をビルドします。**バンドルに書かれていない場合も、どの Function にも `global_fetch_strictly_public` を付けてアップロードしてください**。スキーマはバンドルが指定できるフラグを制限するだけで、必須のフラグはありません。このフラグがないと、Function 自身のゾーンのホスト名に対する `fetch()` を、Cloudflare はゾーンの Workers、WAF、Access を通さずにゾーンのオリジンへ直接送ります。バンドルにこのフラグがなければ、`upwind deploy` が追加します。:badge[次のリリース]{tone="next"} アダプターはどの Function も `fetch_redirect_error` 付きでビルドします。そのため、`workerd` を自前で動かすホストには 1.20261201.1 以降が必要です。それより古いものはこのフラグを知らず、Worker を起動しません。
- **両者の通信プロトコル**。エッジと Function は `x-arkor-` で始まるヘッダーで通信します。エッジからはミドルウェアだけの実行、シェルの再開、エントリーの再生成、ページのキャプチャーなどを指示します。Function は応答した世代、キャッシュの動作、無効化したタグ、スコープのリビジョンなどを返します。ヘッダー名は両者とも `@stayingupwind/core/paas` からインポートします。ランタイムへの指示を含むヘッダーは `PLATFORM_REQUEST_HEADERS` に列挙されています。ホストは訪問者のリクエストからこれらを決して通してはいけません。
- **分割された Function**。ルートを複数のアプリ Function に分割したバンドルでは、自分が持たないルートへのリクエストを受けた Function は、担当の Function を `x-arkor-function` に指定して `421` を返します。リクエストのボディーは読まずに、応答のボディーとして返します。ホストはその応答のボディーを付けてリクエストを担当の Function に転送し、応答に `x-arkor-routed` が含まれていたらそれも付けます。最初の送信先はマニフェストで決まります。
- **Function の環境**。各 Function は専用の `env` を受け取り、ランタイムはそれをアプリのコードが `process.env` を介さずにアクセスできる場所に公開します。プロジェクトのストレージは所有者が指定した名前でバインドし、ランタイムが読み取る 1 つのテキストバインディング `ARKOR_RESOURCES` に列挙します。シークレットなどのテキスト変数は `process.env` を通じてアプリに渡ります。

### ランタイムキャッシュを用意する

キャッシュがないと、Function はすべてのキャッシュ読み取りにミスを返します。バンドルは正常でビルド結果も配信できますが、再検証は行われません。世代を保存するホストはビルド時に独自の**キャッシュホストモジュール**を指定し、アダプターがすべての Function に組み込みます。

`upwind build` は既定で Upwind 自身のキャッシュホストを指定します。キャッシュがバインドされていなければ何もしないので、バンドルの動作は変わりません。ホスト独自のものを使うにはアダプターの `cacheHostModule` オプションか、環境変数 `UPWIND_CACHE_HOST_MODULE` で指定します。設定済みなら `upwind build` は上書きしません。

## ホスト向けのビルドオプション

独自のアダプターモジュールでビルドするホストは、`@stayingupwind/adapter` の `createAdapter(options)` を呼び出し、`adapterPath`（または `NEXT_ADAPTER_PATH`）にそのモジュールを指定します。アプリが使うデフォルトエクスポートはコードからオプションを受け取りませんが、一部をビルド環境から読みます（後述）。

| オプション                    | 役割                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cacheHostModule`             | ランタイムキャッシュの読み書きを担うモジュールで、全 Function に組み込まれます。                                                                                                                                                                                                                                                                               |
| `unshippedOutputs`            | `'prefetch-segments'` を指定するとプリフェッチ用セグメントを Function から除外します。キャッシュホストモジュールがストレージから読み取るホスト向けです。読み取る仕組みがない場合、該当するプリフェッチは 404 を返し、クライアントはそのデータなしでページを移動します。                                                                                        |
| `hostConfigFiles`             | ホスト上のプロジェクトが以前 Upwind 設定に使っていた別のファイル名。`upwind.*` の後、`vercel.json` の前に探します。                                                                                                                                                                                                                                            |
| `durableObjects`              | ホストが登録する Durable Object クラス。Next.js の Function とは別にビルドします。                                                                                                                                                                                                                                                                             |
| `instrumentationModules`      | ホスト独自の計測処理。プロジェクトの `instrumentation.ts` をそのまま残し、並行して実行します。                                                                                                                                                                                                                                                                 |
| `clientInstrumentationSource` | ホストが本番ビルドに追加するクライアント側の計測処理。                                                                                                                                                                                                                                                                                                         |
| `workflowWorldModule`         | [Workflow SDK](/docs/storage/workflow-sdk) の実行を保存し、メッセージを配信するホスト側のモジュール。:badge[次のリリース]{tone="next"} `upwind build` は Upwind のモジュールを指定します。これは専用の Durable Objects がバインドされた環境でだけ実行を保存するため、独自のものを使う場合は指定してください。                                                  |
| `sourceMaps`                  | Function にソースマップを含めるか、マップにプロジェクト自身のファイルだけを残すか（`'project'`）を指定します。                                                                                                                                                                                                                                                 |
| `functions`                   | Function 間でルーティングできるホスト向けに、ルートの分割方法（`split`）を指定します。`projects: 'over-limit'` は、1 個の Function に収まらないアプリだけを分割します :badge[次のリリース]{tone="next"}。[複数の Function への分割](/docs/reference/adapter#splitting-across-functions)を参照してください。                                                    |
| `target`                      | `'cloudflare'`（既定）または `'node'`。[Node.js にデプロイする](/docs/deploy/node) を参照してください。                                                                                                                                                                                                                                                        |
| `cloudflareWorkflows`         | ホストが登録する Cloudflare Workflow クラス。                                                                                                                                                                                                                                                                                                                  |
| `unshippedPrerenderBodies`    | バンドルのストレージからプリレンダリング済みの本文を読み取るキャッシュホスト向けに、すべてのビルド、またはサイズ上限を超える Function から本文を除外します。上限を超える場合は Function に必要な分だけを大きい順に除外しますが、32 個の Function に分割したビルドでは範囲内の本文をすべて除外します。`limitBytes` でより小さいホスト独自の上限を指定できます。 |
| `edgeInstrumentationModules`  | エッジランタイム用のホスト側の計測処理。                                                                                                                                                                                                                                                                                                                       |
| `classInstrumentationModules` | すべての Durable Object と Cloudflare Workflow の Worker でクラスより先に評価するホストモジュール。各 `register` に Worker の `env` が渡ります。                                                                                                                                                                                                               |

デフォルトエクスポートは一部の設定をビルド時の環境変数からも読み取るため、独自のアダプターモジュールがなくてもホストで指定できます。対象は `UPWIND_DURABLE_OBJECTS`、`UPWIND_CACHE_HOST_MODULE`、`UPWIND_UNSHIPPED_OUTPUTS`、`UPWIND_UNSHIPPED_PRERENDER_BODIES`、`UPWIND_FUNCTION_LIMIT_BYTES`、`UPWIND_WORKFLOW_WORLD_MODULE`（:badge[次のリリース]{tone="next"}）、`UPWIND_CLOUDFLARE_WORKFLOWS`、`UPWIND_ROUTE_GATES`、`UPWIND_BUILD_TARGET` です。全オプションは [アダプターリファレンス](/docs/reference/adapter) にあります。

## ホスト向けパッケージ

| パッケージ                                                                                  | npm 公開         | 内容                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@stayingupwind/core`](https://github.com/arkorlab/upwind/tree/main/packages/core)         | あり             | 契約の定義。バンドルのスキーマ（`./bundle`）、エッジが読むマニフェスト（`./manifest`）、キャッシュの用語（`./cache`）、リクエスト分類（`./request`）、画像（`./images`）、cron 式（`./cron`）、デプロイのフィンガープリント（`./deployment`）、ホストと Function の接点（`./paas`）、各定義に使うバリデーター（`./schema`）を含みます。`./paas/go-proxy` と `./source-archive` もあります。 |
| [`@stayingupwind/runtime`](https://github.com/arkorlab/upwind/tree/main/packages/runtime)   | あり             | Function が実行するコード。アダプターが各 Function に組み込むため、手動インストールは不要です。                                                                                                                                                                                                                                                                                             |
| [`@stayingupwind/adapter`](https://github.com/arkorlab/upwind/tree/main/packages/adapter)   | あり             | `next build` の中でバンドルを書き出し、Function をビルドします。                                                                                                                                                                                                                                                                                                                            |
| [`@stayingupwind/host`](https://github.com/arkorlab/upwind/tree/main/packages/host)         | リポジトリーのみ | ホストの各構成要素が共有するもの。エッジの配信ポリシー、サイトの配信対象を示すポインター、ランタイムキャッシュの契約、デプロイのオブジェクトを格納する際の名前。                                                                                                                                                                                                                            |
| [`@stayingupwind/edge`](https://github.com/arkorlab/upwind/tree/main/packages/edge)         | リポジトリーのみ | ホストがデプロイの手前で動かすエッジ。シェル、ファイル、画像、プリフェッチ用セグメント、ミドルウェア、キャッシュ読み取りを扱います。`./standalone` が `upwind deploy` で使うエッジです。                                                                                                                                                                                                    |
| [`@stayingupwind/cache`](https://github.com/arkorlab/upwind/tree/main/packages/cache)       | リポジトリーのみ | ランタイムキャッシュ。各デプロイのスコープを保持する管理元（スコープごとに SQLite 付き Durable Object が 1 つ）、Function からアクセスするゲートウェイ、Function に組み込むクライアント。                                                                                                                                                                                                   |
| [`@stayingupwind/deploy`](https://github.com/arkorlab/upwind/tree/main/packages/deploy)     | リポジトリーのみ | どのホストでもデプロイ時にビルドから構成するもの。マニフェスト、保存されたシェル、初期データを入れたランタイムキャッシュ、各 Function のバインディング、ポインター。`stageDeployment`、`publishDeployment`、`deployBundle` を含みます。                                                                                                                                                     |
| [`@stayingupwind/local`](https://github.com/arkorlab/upwind/tree/main/packages/local)       | リポジトリーのみ | Miniflare でデプロイ先と同じように 1 台のマシンでビルドを配信します。`startStack` と `checkStack` があり、`upwind preview` が実行するものです。                                                                                                                                                                                                                                             |
| [`@stayingupwind/workflow`](https://github.com/arkorlab/upwind/tree/main/packages/workflow) | リポジトリーのみ | :badge[次のリリース]{tone="next"} `upwind deploy` が Workflow SDK を動かす World。実行を Durable Objects に保存する Worker、メッセージを各デプロイに渡すディスパッチャー、Function から使うクライアント。                                                                                                                                                                                   |

非公開パッケージはビルド手順のない TypeScript ソースで、その API は Upwind 自体のデプロイが使うホスト側の契約です。外部向けのバージョン管理はしていないため、リポジトリーをチェックアウトして使ってください。

## Upwind でビルドするホストの例、Arkor

[Arkor](https://www.arkor.dev/) はこうしたホストの 1 つです。プロジェクトに Arkor のパッケージも専用の設定ファイルも必要ありません。アダプターと `next.config`、Upwind の設定だけを読み取って Upwind でアプリをビルドします。

## トラブルシューティング

| 問題                                                                                                      | 対処法                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルド後に `.arkor/` がない                                                                               | `next.config` にも環境変数にもアダプターの指定がありません。`upwind build` を使うか、`adapterPath` か `NEXT_ADAPTER_PATH` を設定してください。 |
| `@stayingupwind/adapter is not installed in <dir>, and without it a build produces no deployment bundle…` | `upwind build` がアダプターを見つけられませんでした。開発用の依存パッケージとしてインストールしてください。                                    |
| ホストがバンドルのバージョンを拒否する                                                                    | ホストが対応する Upwind のリリースが異なります。対応するリリースでビルドしてください。                                                         |
| ホスト上で blob が欠けている                                                                              | アップロード時にファイルが除外されています。隠しファイルを含む `.arkor/` ディレクトリー全体をアップロードしてください。                        |
| cron ジョブが動かない                                                                                     | ホストがスケジュール実行に対応していないか、別の場所から設定を読み取っています。ホストのドキュメントを確認してください。                       |

## 関連ページ

::::cards
:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`.arkor/` の内容をフィールドごとに説明します。
:::

:::card{title="プロトコルリファレンス" href="/docs/reference/protocol"}
エッジと Function 間の `x-arkor-*` ヘッダーを紹介します。
:::

:::card{title="仕組み" href="/docs/concepts/how-it-works"}
アダプター、エッジ、Function、ランタイムキャッシュの役割と連携を説明します。
:::

:::card{title="パッケージ" href="/docs/reference/packages"}
リポジトリー内の全パッケージとそれぞれの用途を紹介します。
:::
::::
