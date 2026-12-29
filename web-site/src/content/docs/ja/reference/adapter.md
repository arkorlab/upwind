---
title: アダプターリファレンス
description: '`@stayingupwind/adapter` の全エクスポートと `createAdapter` の全オプション、Next.js から読み取る情報と内部実装に依存する箇所、ビルド時の検査とその限界、読み取る環境変数を解説します。'
sidebar: アダプター
---

`@stayingupwind/adapter` は [Next.js のデプロイアダプター](https://nextjs.org/docs/app/api-reference/adapters)です。`next build` がアプリの構成情報を渡して呼び出すと、アダプターは `.arkor/` 配下にデプロイ用バンドルを書き出します。内容は `bundle.json`、そこに記載されたコンテンツアドレス方式の blob、`@stayingupwind/runtime` 上でアプリのコードを実行する Function です。ビルドに認証情報は不要で、外部サービスも呼び出しません。バンドルのアップロードはホストが担当します。このページはホストやツールの開発者、ビルドをデバッグする方向けです。アプリをデプロイするには[仕組み](/docs/concepts/how-it-works)からご覧ください。

::pm{type="install" pkg="@stayingupwind/adapter" dev}

## アダプターの指定

`upwind build` と `upwind deploy` は `NEXT_ADAPTER_PATH` を通じてアダプターを自動で指定します。`next build` を直接実行する場合は、`next.config` または環境変数で指定します。

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

```sh
NEXT_ADAPTER_PATH=$(node -e "console.log(require.resolve('@stayingupwind/adapter'))") next build
```

どちらもデフォルトエクスポートが `NextAdapter` のモジュールを指定します。オプションが必要なホストでは、次のような短いモジュールを用意して指定します。

```ts title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  cacheHostModule: '/srv/host/cache-host.mjs',
  sourceMaps: 'project',
});
```

## パッケージ

| エントリーポイント                      | 概要                                                                                                                                           | 型               |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `@stayingupwind/adapter`                | アダプターとヘルパー（`./dist/index.js`）                                                                                                      | 独立した `.d.ts` |
| `@stayingupwind/adapter/project-config` | `findProjectConfigFile`、`readProjectConfigFile`。[設定リファレンス](/docs/reference/configuration#reading-the-file-from-your-own-tools)を参照 | 独立した `.d.ts` |

| 項目         | 値                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ピア依存関係 | `next >=16.2.0 <17`                                                                                                                                                |
| Node.js      | `>=24`                                                                                                                                                             |
| 依存関係     | `@jridgewell/sourcemap-codec`, `@jridgewell/trace-mapping`, `@stayingupwind/core`, `@stayingupwind/runtime`, `jsonc-parser`, `oxc-parser`, `rolldown`, `smol-toml` |

メインエントリーは、`./project-config` と同じく `dist/index.js` と並べて独立した型宣言を同梱します。`createAdapter`、`AdapterOptions`、`UpwindConfig`、`DeployConfig` など、エクスポートするものすべてが対象です。どちらのエントリーも `exports` の `types` 条件から見つかるため、`moduleResolution` が `bundler`、`node16`、`nodenext` なら宣言を参照でき、`node10` では参照できません。

## エクスポート

| エクスポート                                                                             | 種類            | 説明                                                                                                                                                      |
| ---------------------------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `default`                                                                                | `NextAdapter`   | ホスト固有のオプションはなく、環境変数で設定するアダプター（[デフォルトエクスポート](#the-default-export)を参照）                                         |
| `createAdapter(options?)`                                                                | 関数            | ホストが設定するアダプター。[createAdapter(options)](#createadapteroptions) を参照                                                                        |
| `AdapterOptions`                                                                         | 型              | `createAdapter` のオプション                                                                                                                              |
| `UpwindPlugin`                                                                           | 型              | :badge[次のリリース]{tone="next"} 設定を変更するプラグイン                                                                                                |
| `UpwindPluginContext`                                                                    | 型              | :badge[次のリリース]{tone="next"} フックが受け取るフェーズ、Next.js のバージョン、プロジェクトのディレクトリー、ターゲット                                |
| `OUT_DIR_NAME`                                                                           | `'.arkor'`      | プロジェクト配下の出力ディレクトリー                                                                                                                      |
| `BUNDLE_FILE`                                                                            | `'bundle.json'` | `OUT_DIR_NAME` 内のバンドルのファイル名                                                                                                                   |
| `bundleDurableObjects(projectDir, declarations, options?)`                               | 関数            | ローカルツール用に Durable Object クラスをバンドルし、`BundledDurableObject[]`（`declaration`、`source`、`inputs`、`wasmModules`、`trace`、`map?`）を返す |
| `BundledDurableObject`                                                                   | 型              | バンドルしたクラス 1 件                                                                                                                                   |
| `UpwindConfig`                                                                           | 型              | `upwind.config.ts` の入力形式                                                                                                                             |
| `DeployConfig`                                                                           | 型              | 検証済みの `deploy` キー                                                                                                                                  |
| `readProjectConfig(projectDir, hostConfigFiles?)`                                        | 関数            | ビルド時と同じ方法でプロジェクトの設定ファイルを読み取り、検証する                                                                                        |
| `RuntimeTarget`                                                                          | 型              | `'cloudflare' \| 'node'`                                                                                                                                  |
| `bundleCloudflareWorkflows(projectDir, declarations, options?)`                          | 関数            | ローカルツール用に Workflow クラスをバンドルし、ソースと監視対象の入力を返す                                                                              |
| `buildCloudflareWorkflowFunctions({ projectDir, outDir, declarations, sourceMaps?, … })` | 関数            | Next.js をビルドせずに Workflow 用 Function の blob を `outDir/blobs` 配下に書き出し、`functions`、`declarations`、`sourceMaps`、`dependencies` を返す    |
| `BundledCloudflareWorkflow`                                                              | 型              | バンドルした Workflow クラス 1 件                                                                                                                         |

どちらのバンドル用ヘルパーでも `options` は `{ outDir?, sourceMaps?, mode?: 'development' | 'production', onSourceFile?(file) }` と `hostModules?` です。`hostModules?` は `buildCloudflareWorkflowFunctions` でも受け付ける `classInstrumentationModules` と同じ絶対パスです。Next.js が表示するアダプターの `name` は `upwind` です。

## デフォルトエクスポート

デフォルトエクスポートは `createAdapter(environmentOptions())` です。アダプターモジュールの読み込み時に、以下のオプションを環境変数から取得します。

| 変数                                           | 設定するオプション                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UPWIND_BUILD_SPLIT_ROUTING=1`                 | `functions.splitRouting: true`                                                                                                                                                                                                                                                                                                                                                                                                        |
| `UPWIND_BUILD_SPLIT_BY_SIZE=1`                 | :badge[次のリリース]{tone="next"} 上の変数と一緒に指定すると `functions.split: { maxMiB: 40, maxCodeMiB: 20, projects: 'over-limit' }`。`UPWIND_FUNCTION_LIMIT_BYTES` でサイズを指定した場合は、それが `limitBytes` になり、`maxMiB` もその値以下になる                                                                                                                                                                               |
| `UPWIND_BUILD_NODE_CONTAINERS=0`               | :badge[次のリリース]{tone="next"} `functions.nodeContainers: false`                                                                                                                                                                                                                                                                                                                                                                   |
| `UPWIND_CACHE_HOST_MODULE`（空でない場合）     | `cacheHostModule`。以下の 3 つはこの変数が設定されている場合のみ読み取る（最後の 1 つは、上の分割用の 2 変数を両方指定した場合も読み取る）                                                                                                                                                                                                                                                                                            |
| `UPWIND_UNSHIPPED_OUTPUTS=prefetch-segments`   | `unshippedOutputs: 'prefetch-segments'`                                                                                                                                                                                                                                                                                                                                                                                               |
| `UPWIND_UNSHIPPED_PRERENDER_BODIES`            | 未設定、空、`auto` の場合は `{ minBytes: 16 KiB, maxBytes: 32 MiB, when: 'over-limit' }`。`large` なら全ビルドで `{ minBytes: 1 MiB, maxBytes: 32 MiB }`。`none` なら設定しない。その他の値では `@stayingupwind/adapter: UPWIND_UNSHIPPED_PRERENDER_BODIES must be auto, large or none, not "<value>"` を送出                                                                                                                         |
| `UPWIND_FUNCTION_LIMIT_BYTES`                  | 1〜67108864 バイト。`auto` の場合は `unshippedPrerenderBodies.limitBytes`。`large` と `none` では検証のみ行う。上の分割用の 2 変数を両方指定した場合は、これらの値にかかわらず `functions.split.limitBytes` も設定する :badge[次のリリース]{tone="next"}。未設定または空なら設定しない。その他の値では `@stayingupwind/adapter: UPWIND_FUNCTION_LIMIT_BYTES must be a whole number of bytes from 1 to 67108864, not "<value>"` を送出 |
| `UPWIND_WORKFLOW_WORLD_MODULE`（空でない場合） | :badge[次のリリース]{tone="next"} `workflowWorldModule`                                                                                                                                                                                                                                                                                                                                                                               |

Cloudflare 向けに `upwind build` が自動でアダプターを指定する場合（`NEXT_ADAPTER_PATH` を自分で設定していない場合）、`UPWIND_BUILD_SPLIT_ROUTING=1` を設定します。:badge[次のリリース]{tone="next"} `UPWIND_BUILD_NODE_CONTAINERS=0` も設定します（この変数か `UPWIND_CACHE_HOST_MODULE` が設定済みなら除く）。`upwind deploy` もプレビューも、Node.js の Container を起動しないためです。インストール済みのアダプターが `upwind` と同じバージョンなら、`UPWIND_CACHE_HOST_MODULE` で Upwind 自身のキャッシュホストも指定し、`UPWIND_BUILD_SPLIT_BY_SIZE=1` を設定します :badge[次のリリース]{tone="next"}。異なる場合は `upwind: @stayingupwind/adapter <version> is installed, and this is upwind <version>, so the Functions are built without the runtime cache's host — install the same version of both` という警告を出します。`upwind deploy` は常にキャッシュホストを指定し、`UPWIND_UNSHIPPED_OUTPUTS=prefetch-segments` を設定します。アダプターがプロジェクト自身の `@stayingupwind/adapter` であれば、`NEXT_ADAPTER_PATH` でそのアダプターを指定した場合も含めて、分割用の変数を両方とも設定し、`UPWIND_BUILD_NODE_CONTAINERS` も `upwind build` と同じように設定します :badge[次のリリース]{tone="next"}。どちらのコマンドも、設定の対象でないビルドには空の `UPWIND_BUILD_SPLIT_BY_SIZE` を渡すため、親プロセスの値は引き継がれません。:badge[次のリリース]{tone="next"} どちらのコマンドも、キャッシュホストを指定するときは、Upwind が [Workflow SDK](/docs/storage/workflow-sdk) を動かす World も `UPWIND_WORKFLOW_WORLD_MODULE` で指定します。Durable Objects、Cloudflare Workflows、ルートゲート、ターゲットにはそれぞれ専用の変数を使います。[環境変数](#environment-variables)に一覧があります。

## createAdapter(options)

```ts
function createAdapter(options?: AdapterOptions): NextAdapter;
```

オプションはすべて省略可能です。何も指定しない場合、バンドルにキャッシュはなく、読み取りは常にキャッシュミスになります。ビルドしたものをそのまま配信し、再検証は行いません。

| オプション                    | 型                                                                                                            | デフォルト                                     | 説明                                                                                                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `target`                      | `'cloudflare' \| 'node'`                                                                                      | `UPWIND_BUILD_TARGET`、なければ `'cloudflare'` | ビルド対象のランタイム。`'node'` では Function の代わりに [Node.js サーバー](#the-nodejs-target)を書き出す                                                                                                         |
| `plugins`                     | `readonly UpwindPlugin[]`                                                                                     | `[]`                                           | :badge[次のリリース]{tone="next"} Next.js が設定を読み込むたびに、指定した順に実行するプラグイン。                                                                                                                 |
| `durableObjects`              | `DurableObjectDeclaration[]`                                                                                  | `UPWIND_DURABLE_OBJECTS`                       | ホストが登録した Durable Object クラス。クラスごとに独立した Function にビルド。[詳細](#durable-objects)                                                                                                           |
| `cloudflareWorkflows`         | `CloudflareWorkflowDeclaration[]`                                                                             | `UPWIND_CLOUDFLARE_WORKFLOWS`                  | ホストが登録した Cloudflare Workflow クラス。[詳細](#cloudflare-workflows)                                                                                                                                         |
| `cacheHostModule`             | `string`（絶対パス）                                                                                          | なし                                           | `arkor:cache-host` の解決先モジュール。アプリ用 Function のランタイムに組み込まれ、キャッシュの読み書きはこれを経由する                                                                                            |
| `unshippedOutputs`            | `'none' \| 'prefetch-segments'`                                                                               | `'none'`                                       | `'prefetch-segments'` はホスト自身がプリフェッチ用セグメントを配信する場合に、全セグメントを記録して本文を同梱しない                                                                                               |
| `unshippedPrerenderBodies`    | `{ minBytes: number; maxBytes: number; when?: 'always' \| 'over-limit'; limitBytes?: number }`                | 未設定                                         | Node.js の App Router で生成が完了した HTML と完全な RSC 本文のうち、指定したバイト数の範囲内（両端を含む）のものを Function から除外                                                                              |
| `hostConfigFiles`             | `string[]`                                                                                                    | `[]`                                           | 追加の設定ファイル名。`upwind.*` の後、`vercel.json` の前に読み取る                                                                                                                                                |
| `instrumentationModules`      | `string[]`（絶対パス）                                                                                        | `[]`                                           | ホストの計測用フック。両方の Function でプロジェクトのフックより先に実行                                                                                                                                           |
| `edgeInstrumentationModules`  | `string[]`（絶対パス）                                                                                        | `[]`                                           | エッジランタイムで安全に使えるホストのフック。`instrumentationModules` からは継承しない                                                                                                                            |
| `classInstrumentationModules` | `string[]`（絶対パス）                                                                                        | `[]`                                           | すべての Durable Object および Workflow の Worker でクラスより先に評価するホストのモジュール。[詳細](#instrumentation)                                                                                             |
| `clientInstrumentationSource` | `string`（ソーステキスト）                                                                                    | なし                                           | React のハイドレーション前に実行するブラウザー用モジュール。本番ビルドのみ。Next.js 16.3 が必要                                                                                                                    |
| `workflowWorldModule`         | `string`（絶対パス）                                                                                          | なし                                           | Workflow SDK が実行情報を保存する World を生成する `createWorld()` をエクスポート。:badge[次のリリース]{tone="next"} プロジェクトが `WORKFLOW_TARGET_WORLD` で別の World を指定していると、ビルドを停止            |
| `sourceMaps`                  | `boolean \| 'project'`                                                                                        | `false`                                        | ソースマップを配信対象外の blob として含める。`'project'` では各 Function のマップをプロジェクト自身のファイルに限定                                                                                               |
| `functions.split`             | `{ maxMiB: number; maxCodeMiB: number; projects?: 'all' \| 'opted-in' \| 'over-limit'; limitBytes?: number }` | なし                                           | アプリのルートを複数の Function に分割する条件と、分割後のサイズ。[詳細](#splitting-across-functions) :badge[次のリリース]{tone="next"} `projects` に `'over-limit'` を指定でき、`limitBytes` も設定可能           |
| `functions.splitRouting`      | `boolean`                                                                                                     | `false`                                        | 複数言語を使うアプリで Rust と Go のルートを独立した Function に配置                                                                                                                                               |
| `functions.nodeContainers`    | `boolean`                                                                                                     | `true`                                         | :badge[次のリリース]{tone="next"} ネイティブアドオンを読み込む Function を、ホストが Node.js の Container で実行するかどうか。`false` では、ルートに欠かせないアドオンがあるとビルドを止め、代わりに使うものを示す |

### アダプター作成時のエラー

以下はビルド結果を書き出す前に `createAdapter` 自身が投げる例外です。

| メッセージ                                                                                                                        | 原因                                                        |
| --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `@stayingupwind/adapter: target must be cloudflare or node`                                                                       | `target` に別の値を指定                                     |
| `@stayingupwind/adapter: UPWIND_BUILD_TARGET must be cloudflare or node`                                                          | 環境変数に別の値を指定                                      |
| `@stayingupwind/adapter: target <a> conflicts with UPWIND_BUILD_TARGET=<b>`                                                       | オプションと環境変数の値が一致しない                        |
| `@stayingupwind/adapter: the node target uses its persistent local cache; remove cacheHostModule or select the cloudflare target` | Node.js ターゲットで `cacheHostModule` を指定               |
| `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got <n>`                                      | `maxMiB` が範囲外                                           |
| `@stayingupwind/adapter: functions.split.maxCodeMiB must be more than 0, got <n>`                                                 | `maxCodeMiB` が正の値でない                                 |
| `@stayingupwind/adapter: functions.split.projects must be 'all' or 'opted-in', got <value>`                                       | `projects` に別の値を指定                                   |
| `@stayingupwind/adapter: functions.split.projects must be 'all', 'opted-in' or 'over-limit', got <value>`                         | `projects` に別の値を指定 :badge[次のリリース]{tone="next"} |
| `@stayingupwind/adapter: functions.split.limitBytes must be a positive integer of at most 67108864, got <value>`                  | `limitBytes` が不正 :badge[次のリリース]{tone="next"}       |
| `@stayingupwind/adapter: unshippedPrerenderBodies requires positive integer minBytes <= maxBytes`                                 | 範囲が不正                                                  |
| `@stayingupwind/adapter: unshippedPrerenderBodies.when must be 'always' or 'over-limit', got <value>`                             | `when` に別の値を指定                                       |
| `@stayingupwind/adapter: unshippedPrerenderBodies.limitBytes must be a positive integer of at most 67108864, got <value>`         | `limitBytes` が不正                                         |
| `@stayingupwind/adapter: unshippedPrerenderBodies.limitBytes requires when: 'over-limit'`                                         | `limitBytes` を指定したが `when` が必要な値ではない         |
| `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most <n> (the host's limitBytes), got <n>`             | `maxMiB` が `limitBytes` を超えている                       |
| `@stayingupwind/adapter: unshippedPrerenderBodies requires a nonempty cacheHostModule exporting createBundleBlobReader`           | `cacheHostModule` がない                                    |
| `@stayingupwind/adapter: edgeInstrumentationModules must be absolute module paths`                                                | 相対パスを指定                                              |
| `@stayingupwind/adapter: classInstrumentationModules must be absolute module paths`                                               | 相対パスを指定                                              |

### plugins :badge[次のリリース]{tone="next"}

アダプターモジュールで `createAdapter` にプラグインを渡します。以下の例では、本番ビルドで `X-Powered-By` ヘッダーを無効にします。

```ts title="host-adapter.ts"
import { createAdapter, type UpwindPlugin } from '@stayingupwind/adapter';

const headers = {
  name: 'headers',
  modifyConfig(config, { phase }) {
    if (phase === 'phase-production-build') config.poweredByHeader = false;
  },
} satisfies UpwindPlugin;

export default createAdapter({ plugins: [headers] });
```

`name` には空白だけではない名前を指定します。`modifyConfig` は省略できます。Next.js が設定を読み込むたびに、Upwind は各フックを登録順に呼び出し、返された Promise の完了を待ちます。フックは Next.js が正規化した同じ設定オブジェクトを直接変更します。戻り値で設定を置き換えることはできません。フックが失敗すると、Upwind はプラグイン名を示してそこで処理を止めます。

読み取り専用の `context` には、Next.js の `phase` と `nextVersion`、プロジェクトの絶対パス `projectDir`、選択された `target`（`cloudflare` または `node`）が入ります。Upwind はフックの実行後に設定を検査し、独自の設定を適用します。`upwind dev` が `UPWIND_DEV_ADDRESS` を設定すると、プラグインの書き換え規則より先に `/__upwind` が予約されます。この変数を設定せずに `next dev` を実行した場合は、書き換え規則がそのまま使われます。プラグイン自体は配信用の Function に含まれません。

`distDir`、`basePath`、`adapterPath` は `next.config` で指定してください。フックが呼ばれる時点で Next.js は出力先の検査、開発用ディレクトリーやアセットのパスの決定、アダプターの読み込みを終えています。これらの設定と、Next.js が `distDir` から決める `distDirRoot` は読み取り専用です。フックで変更するとエラーになります。

Next.js 16.3 以降では、Next.js が `projectDir` を渡します。16.2 では、ビルド時は Next.js が記録したディレクトリーを使い、`upwind dev` は起動時にアプリの絶対パスを `UPWIND_PROJECT_DIR` で渡します。16.2 の開発サーバーを別のツールで起動する場合は、この変数に対象アプリの絶対パスを指定するか、変数を解除してアプリのディレクトリーで実行してください。絶対パスの指定がなければ、作業ディレクトリーが使われます。

### target

`'node'` は Function の代わりに単独で動作する Node.js サーバーを `.arkor/node/` にビルドします。[Node.js ターゲット](#the-nodejs-target)を参照してください。オプションと `UPWIND_BUILD_TARGET` を両方設定する場合は同じ値を指定する必要があります。`upwind build --target=node` はこの環境変数を設定します。

### cacheHostModule と同梱対象を調整するオプション

`cacheHostModule` はアプリ用 Function のランタイムに組み込まれ、一緒に圧縮されます。関数名とクラス名は残りますが、変数名と引数名は変更されます。`Function.prototype.toString()` で自身の引数名を読み取るモジュールは動作しなくなります。ミドルウェア用 Function にはこのモジュールを組み込みません。

`unshippedOutputs: 'prefetch-segments'` と `unshippedPrerenderBodies` のどちらでも、ホストモジュールは `createBundleBlobReader`（`@stayingupwind/runtime/bundle-blobs` から取得）をエクスポートする必要があります。Function は同梱されていない本文をこのリーダーで読み取ります。

- **プリフェッチ用セグメント。** Partial Prefetching はプリフェッチ可能なセグメントごとに出力を 1 つ生成します。あるビルドの実測では Function の 37% を占めました。`'prefetch-segments'` を指定するとバンドルには記録しますが（`segmentPath`、`parentOutputId`）、本文を同梱しません。リーダーをエクスポートしないホストはこのプリフェッチに `404` を返し、クライアントはプリフェッチ結果なしでページ遷移します。
- **プリレンダリングした本文。** 範囲は本文ごとに適用します。小さい本文、再利用可能または処理を保留したシェル、エラードキュメント、Pages Router とエッジランタイムの出力は常に同梱します。デフォルトの `when: 'always'` はすべてのビルドで範囲内の本文をすべて除外します。`when: 'over-limit'` はまず全本文を含めて Function を構成し、アプリ用 Function が 64 MiB の上限を超えた場合に限り、範囲内の大きい本文から順に、すべての Function が上限に収まるまで除外して構成し直します。残りは同梱します。ただし、バンドルに含められる上限の 32 個までアプリ用 Function を分割したビルドでは、範囲内の本文をすべて除外します。構成し直すとルートのまとめ方が変わり、上限を超えるおそれがあるためです。すべて除外しても上限に収まらないビルドは、サイズ検査のメッセージを出して失敗します。ただし `functions.split.projects: 'over-limit'` でルートを分割できる場合は分割します :badge[次のリリース]{tone="next"}。分割ですべての Function が上限に収まるなら本文は残します。収まらなければ、同じ方法で本文を除外して構成し直します。未同梱の本文が必要な Function はリーダーを待ち、データがない場合や長さが違う場合は失敗します。ビルド時にはモジュールを実行せずにエクスポートの存在を確認します。
- **ホスト独自の上限。** 64 MiB より小さい上限を設けているホストは、`when: 'over-limit'` と一緒に `limitBytes` でサイズを指定します。本文の `minBytes` と `maxBytes`、Function の `limitBytes` はすべてバイト単位です。ビルドがホストの上限を超えると、すべてのアプリ用 Function が収まるまで本文を除外します。サイズ検査の上限は 64 MiB のままなので、`limitBytes` の超過だけでビルドが失敗することはありません。範囲内の本文を除いても収まらない Function は、サイズ削減に役立つ本文を除外してビルドし、警告を出して判断をホストに委ねます。`functions.split.maxMiB` は `limitBytes` 以下にしてください。デフォルトエクスポートでは `UPWIND_FUNCTION_LIMIT_BYTES` から取得します（[デフォルトエクスポート](#the-default-export)）。

### 計測

| オプション                    | 実行場所                                                 | 順序と分離                                                                                                                                                                                                                                                                                  |
| ----------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instrumentationModules`      | 両方の Function、Node.js ランタイム                      | `try` 内でホストの `register` と `onRequestError` を先に実行し、その後プロジェクトの `instrumentation` ファイルを実行                                                                                                                                                                       |
| `edgeInstrumentationModules`  | `edge-light` 条件を使うエッジランタイムのコード          | ホストのフックが先。ホスト側の失敗はログに記録して影響を分離。1 モジュールにまとめる必要があり、追加アセットの出力は不可                                                                                                                                                                    |
| `classInstrumentationModules` | すべての Durable Object と Cloudflare Workflow の Worker | クラスモジュールより前に順番に評価し、各 `register(info)` を isolate ごとに 1 回同期的に呼び出す。`register` の例外はログに記録し、クラス定義は続行。`instrumentationModules` からは継承しない                                                                                              |
| `clientInstrumentationSource` | ハイドレーション前のブラウザー                           | `.arkor/` 配下に書き出し、Next.js の `instrumentationClientInject` に追記（16.3 以降）。16.2 ではビルド時に ``@stayingupwind/adapter: this Next.js has no `instrumentationClientInject`, which arrived in 16.3; a host that needs `clientInstrumentationSource` needs that release`` を送出 |

クラス用 Worker はそのクラスのコードだけを含むため、`classInstrumentationModules` は Next.js のフックとは独立した仕様です。モジュールは次の関数をエクスポートできます。

```ts
export function register(info: { kind: string; name: string; env: unknown }): void;
```

`kind` は `'durable-object'` または `'cloudflare-workflow'`、`name` は登録時の `name`、`env` は `cloudflare:workers` がエクスポートする Worker の環境、つまりクラス自身の `env` にあるバインディングです。ほかの値は渡されないので、必要な場合はモジュール自身が `cloudflare:workers` をインポートします。`register` は Worker のモジュール評価時、全ホストモジュールの評価後かつクラスモジュールのトップレベル実行前に、リクエストの外で実行されます。ここでは Worker が入出力できないため、ホストは受け取った値を後で使うために保持します。戻り値の Promise は待ちません。モジュールの評価中に発生した例外は捕捉されません。モジュールはクラス自身のファイルと同様にバンドルされ、`dependencies.json` に記録されて検査を受けます。省略または空の場合、各クラス用 Worker の内容は 1 バイトも変わりません。

### sourceMaps

`true` または `'project'` は `productionBrowserSourceMaps` と `experimental.serverSourceMaps` を有効にしてマップ付きで Function をビルドし、**静的ファイルからすべての `.map` を移動**します。マップはホストが保存し、どこからも配信しない blob として渡されます。独自の `compiler.runAfterProductionCompile` を通してもマップは保持されます。インデックスマップは平坦化します。`'project'` を指定すると、Function のマップはプロジェクト自身のファイルだけを対象とし、ブラウザー用のマップは全体を保持します。

## アダプターが変更する設定

`modifyConfig` は全フェーズで実行されます。

| フェーズ                 | 変更内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 開発サーバー             | 2 つの `beforeFiles` 書き換えルールで `/__upwind` を `UPWIND_DEV_ADDRESS` のアドレス用に予約。変数がなければ（通常の `next dev`）変更なし                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 本番ビルド               | `supportsImmutableAssets = true`（コンテンツアドレス方式の `/_next/static/immutable/*`、16.3 以降）。:badge[次のリリース]{tone="next"} 自分で `false` を設定した場合はそのまま                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 本番ビルド（Cloudflare） | :badge[次のリリース]{tone="next"} `dpl_…` 形式でない `deploymentId` は、`NEXT_DEPLOYMENT_ID` が未設定なら、ビルドごとに生成する ID に置き換え、その ID を表示します。0.10.0 以前ではビルドが失敗します                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 本番ビルド（Cloudflare） | `UPWIND_LOCAL_RESOURCES=1` で `cpus` を自分で指定していない場合に `experimental.cpus = 1` と `experimental.memoryBasedWorkersCount = false` を設定。Bun ではローカルストレージがあれば常に両方を設定（メッセージなし）。``@stayingupwind/adapter: this build has the project's local storage in it, so its pages are rendered in one process. Set `experimental.cpus` yourself to decide otherwise — a page that reads storage while it prerenders then fails in every process but one.`` と 1 回表示                                                                                                                                                                          |
| 本番ビルド（Cloudflare） | 独自にエイリアスを設定していなければ、Workflow SDK 自身の World（`@workflow/world-local`、`@workflow/world-vercel`）を呼び出しを拒否するモジュールに置換                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 本番ビルド               | 前述のソースマップとクライアント計測                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 本番ビルド               | Next.js のデフォルトの対象ブラウザーを使い、独自の Browserslist やエイリアスを設定していない場合、Turbopack のクライアント用ポリフィルを `URL.canParse` のフォールバックに置換                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 本番ビルド（Cloudflare） | Webpack のカスタムサーバー用 `output.chunkFilename` には `server/chunks` 配下の相対 `.js` パスが必要                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 本番ビルド（Cloudflare） | :badge[次のリリース]{tone="next"} [ジョブのキュー](/docs/develop/npm-packages#queues-of-jobs)のために、`bottleneck` と `p-queue` を `serverExternalPackages` に追加（すでにそこか `transpilePackages` に指定したものを除く）                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 本番ビルド（Cloudflare） | `postgres` と `@modelcontextprotocol/server` を `serverExternalPackages` に追加（すでにそこか `transpilePackages` に指定したものを除く）。Function のバンドラーが [PostgreSQL クライアント](/docs/storage/external-databases)と MCP SDK のスキーマバリデーターを Workers 向けビルドに解決できるようになる。[各ドライバーのクライアント](/docs/storage/external-databases#what-works)のために、`@neondatabase/serverless`、`ioredis`、`mariadb`、`mysql2`、`nodemailer`、`redis`、`@redis/client`、`sequelize`、`undici` も同様に追加。:badge[次のリリース]{tone="next"} Promise のコールバックを元のリクエスト内で実行するため、`bluebird`、`es6-promise`、`rsvp` も同様に追加 |
| 本番ビルド（Cloudflare） | :badge[次のリリース]{tone="next"} [SSH 接続](/docs/develop/runtimes#ssh-connections-with-ssh2)のために、`ssh2` を `serverExternalPackages` に追加（すでにそこか `transpilePackages` に指定した場合を除く）                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 本番ビルド               | `public/` 内の `distDir` を、ビルドが書き込む前に拒否（静的エクスポートを除く）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 本番ビルド（Bun）        | `experimental.workerThreads = true` を設定。プロジェクトの TypeScript にコンパイラー API（`typescript/lib/typescript.js`）があれば `experimental.useTypeScriptCli = false` も設定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 両フェーズ               | Rust ルートを設定                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## アダプターの出力

| パス                                                                    | 概要                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.arkor/bundle.json`                                                    | デプロイ用バンドル。[ビルド出力](/docs/concepts/build-output)を参照                                                                                                                                                                                                                                                |
| `.arkor/blobs/<sha256>`                                                 | バンドルが参照する全ファイル。内容のハッシュで管理                                                                                                                                                                                                                                                                 |
| Function（`app`、`middleware`、`workflow`）                             | アプリ用 Function（`app.cjs`、`index.mjs`、必要に応じて `edge.cjs` や `wasm.mjs`、`wasm/<sha256>.wasm`）。アプリにミドルウェアがあればミドルウェア用 Function。Workflow SDK のビルドではワークフロー用 Function                                                                                                    |
| `app-2`, `app-3`, …                                                     | 分割ビルド（`functions.split`）で 2 つ目以降のアプリ用 Function                                                                                                                                                                                                                                                    |
| `functions.durableObjects[name]`, `functions.cloudflareWorkflows[name]` | ホストが登録したクラス。クラスごとに独立した Function                                                                                                                                                                                                                                                              |
| `functions.goProxy`                                                     | マッチャーに条件がある場合の [Go プロキシー](/docs/develop/go-proxy)専用 Function                                                                                                                                                                                                                                  |
| `functions.python`                                                      | [Python Functions](/docs/develop/runtimes#python-functions)。プロジェクトと、実行用サーバーをまとめた `tar.gz` で、ホストのコンテナーで使用                                                                                                                                                                        |
| `.arkor/dependencies.json`                                              | Function ごとに、ビルドと各パッケージに由来するファイルとバイト数、外部参照のままの組み込みモジュール、スタブ、適用したパッチと編集回数、動的読み込みと `guardedRequires`、WebAssembly、gzip 圧縮前後のサイズを記録。:badge[次のリリース]{tone="next"} パッケージのうち Workers で動かない部分も `warnings` に記録 |
| `.arkor/node/`                                                          | `node` ターゲットの Node.js サーバー                                                                                                                                                                                                                                                                               |

すべての Function は互換性日付 `2026-09-15`、フラグ `nodejs_compat` と `global_fetch_strictly_public` を指定してアップロードします。そのためアプリ自身のホスト名への `fetch()` もフロントドアを通ります。:badge[次のリリース]{tone="next"} `fetch_redirect_error` も指定するため、`redirect: 'error'` を付けた `fetch()` は、応答がリダイレクトの場合にだけ失敗します。`enable_request_signal` も指定するため、応答の前にクライアントが離れると `request.signal` が中止されます。0.10.0 以前でこのフラグを指定するのは、Go ルートを含む Function と、Go プロキシーがあるビルドの Function だけです。Go プロキシーがあるビルドの Function には `request_signal_passthrough` も指定します。`NEXT_DEPLOYMENT_ID` が未設定ならビルド時に生成して `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using <id>. Assets will not carry a deployment id.` と警告します。`dpl_…` 形式の ID でなければビルドは失敗します。ビルドの最終行は `@stayingupwind/adapter: wrote .arkor/bundle.json (<n> prerenders, <n> static files, <n> blobs)` です。

## アダプターが Next.js から読み取る情報

アダプターは安定版の Adapter API（`modifyConfig`、`onBuildComplete`）を使います。Next.js 16.5 が出力前に一度呼び出す `getCapabilities`（以前のバージョンでは呼び出されません）には `supportsPrerenderMethodBypass: true` を返します。`htmlLimitedBots` のクローラーをエッジとランタイム自身で判定できる場合は、`supportsHtmlLimitedBotPrerenders: true` も返します。

- **`supportsPrerenderMethodBypass`。** Next.js は Server Action ヘッダーとマルチパート本文の代わりに、`{ type: 'method', value: 'POST' }` を条件として App Router ページのプリレンダリング結果をバイパスします。プリレンダリング結果を配信するのは `GET` と `HEAD` に限られるので、アダプターはこのメソッド条件をバンドルに含めず、`bypassFor` に `GET` や `HEAD` を指定したビルドを拒否します。
- **`supportsHtmlLimitedBotPrerenders`。** Next.js は部分的にプリレンダリングした各ページの `bypassFor` からユーザーエージェントの条件を省き、バンドルにもそのことを記録します（`config.htmlLimitedBotPrerenders`）。返すのは `cacheComponents` が有効で、一覧が Next.js 自身のものか、エッジが実行できる 4,096 バイト以下の独自の一覧である場合だけです。[クローラー](/docs/concepts/requests#crawlers)を参照してください。Next.js がそれでも条件を書き出した場合は、次の警告を表示し、以前の動作を維持します。

  ```txt
  @stayingupwind/adapter: Next.js <version> was told this deployment serves the agents htmlLimitedBots names a prerender (supportsHtmlLimitedBotPrerenders), and still bypasses <pathname> for them. Such a visitor is passed on from every partially prerendered page instead, as the build's routes say.
  ```

ビルドコンテキストから読み取るのは次の項目です。

| コンテキストのフィールド                                                                                                                                              | 出力先                                                                     | 用途                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `nextVersion`, `buildId`                                                                                                                                              | `nextVersion`, `buildId`                                                   | デプロイの概要と、再開時の `buildId`                                                                                                         |
| `projectDir`, `repoRoot`                                                                                                                                              | `projectDir`（相対パス）                                                   | 記録                                                                                                                                         |
| `distDir`                                                                                                                                                             | —                                                                          | アダプターがマニフェスト、チャンク、フック、`images-manifest.json` に使用。外部の `distDir` は Function 内の `.upwind-build/` 配下にマウント |
| `config.output`                                                                                                                                                       | —                                                                          | `'export'` ではサーバーコードを含まないバンドルをビルド                                                                                      |
| `config.basePath`, `trailingSlash`, `skipTrailingSlashRedirect`, `skipProxyUrlNormalize`, `poweredByHeader`, `i18n`                                                   | `config.*`                                                                 | ランタイムのルーティングと、エッジが配信できるシェルの判定                                                                                   |
| `config.images`（`images-manifest.json` から取得、デフォルトローダーのみ）                                                                                            | `config.images`                                                            | エッジの `/_next/image` が適用する規則                                                                                                       |
| `routing.*`                                                                                                                                                           | `routing.*`（[`routing`](/docs/concepts/build-output#routing)）            | ランタイム（`@next/routing`）、動的マッチャー、ヘッダールール                                                                                |
| `outputs.appPages`, `appRoutes`, `pages`, `pagesApi`                                                                                                                  | `entrypoints[]`、モジュールはアプリ用 Function に組み込み、`sourcePages[]` | ルートに応答するモジュールの選択                                                                                                             |
| `outputs.*[].edgeRuntime`, `wasmAssets`                                                                                                                               | —                                                                          | エッジバンドル `edge.cjs` と WebAssembly モジュール                                                                                          |
| `outputs.middleware` (`filePath`, `assets`, `runtime`, `config.matchers`)                                                                                             | `middleware.matchers[]`、モジュールは両方の Function に組み込み            | エッジがミドルウェアを実行する条件                                                                                                           |
| `outputs.prerenders[]`: `id`, `pathname`, `route`, `routeType`, `response`, `compute`, `fallback.*`, `parentFallbackMode`, `config.allowHeader`, `config.bypassToken` | 同名。本文と保留状態は blob として保存                                     | ルートに応答するシェルの選択、再開、ドラフトモード、ホストが初期設定する有効期間                                                             |
| `outputs.prerenders[]`: `config.bypassFor`                                                                                                                            | `bypassFor` からメソッド条件を除外                                         | エッジとランタイムが使用。いずれかの条件を満たすリクエストはプリレンダリング結果を使わずレンダリング                                         |
| `outputs.prerenders[]`: `parentOutputId`, `groupId`                                                                                                                   | 同名                                                                       | 同じページに属する出力の判定                                                                                                                 |
| `outputs.prerenders[]`: `config.renderingMode`, `allowQuery`, `partialFallback`                                                                                       | 同名                                                                       | エッジとランタイム。要求されたパラメーターで完成させるシェルの判定                                                                           |
| `outputs.prerenders[]`: `htmlSize`, `pprChain`                                                                                                                        | 同名                                                                       | 記録                                                                                                                                         |
| `config.cacheComponents`, `partialPrefetching`                                                                                                                        | `config.*`                                                                 | エッジとランタイム。シェルの再開と完成の方法                                                                                                 |
| `config.expireTime`, `cacheLife`                                                                                                                                      | `config.*`                                                                 | 記録                                                                                                                                         |
| `config.cacheHandler`, `cacheHandlers`                                                                                                                                | —                                                                          | Function に組み込み、パッチで読み込む                                                                                                        |
| `config.htmlLimitedBots`                                                                                                                                              | `config.htmlLimitedBots`                                                   | エッジとランタイム。ページのメタデータを `<head>` に必要とするクローラーの判定                                                               |
| `outputs.staticFiles[]` と `public/`（名前がドットで始まるファイルを除く）                                                                                            | `staticFiles[]`                                                            | エッジがストレージから配信                                                                                                                   |
| `UPWIND_ROUTE_GATES`（環境変数）                                                                                                                                      | `gates`                                                                    | ホスト。[ルートゲート](#route-gates)を参照                                                                                                   |
| `rootRewriteHint`、`documentRewriteHint`、`documentRewriteHints`（[プロジェクト設定](/docs/develop/configuration#documentrewritehints)）                              | 同名                                                                       | エッジ。ミドルウェアの書き換え先として先読みするページ                                                                                       |
| `api/**/*.py`                                                                                                                                                         | `entrypoints[]`、`functions.python`                                        | ホストのコンテナー。[Python Functions](/docs/develop/runtimes#python-functions)を参照                                                        |

読み取りも記録もしないフィールドはバンドルに含めません。Next.js 16.4 はデフォルトでルートテーブルを折りたたみます（`experimental.collapseAdapterRoutes`）。バンドルはそのまま保持し、ページ名が必要な箇所で `@stayingupwind/core` が展開します（`pageRoutes`）。バンドルは `aiInference: 1`、`routeBodyPrivacy: 2`、`staticPagesPrivacy: 3` を宣言します。

## アダプターが依存する Next.js の内部実装

Function のビルドでは、API 以外にも Next.js の出力とパッケージの次の部分に依存します。各処理は `src/patches/` 配下の 1 モジュールに対応し、サポート範囲内の各 Next.js で検証して `dependencies.json` に記録します。

| ターゲット                                                                            | 動作                                                                                                                                         |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `[turbopack]_runtime.js`（サーバーと SSR）                                            | 計算したパスでのチャンク読み込みを静的な require に変更し、`RUNTIME_ROOT` と `ABSOLUTE_ROOT` を固定（`turbopack-runtime`、`turbopack-root`） |
| `instrumentation-globals.external.js`                                                 | 動的に計算するフックの require をフックのファイルか空モジュールに置換                                                                        |
| `load-manifest.external.js`                                                           | ビルド時に評価したマニフェストを JSON として読み込む                                                                                         |
| Turbopack の WebAssembly ローダー（16.2 ではランタイム、16.3 以降はサーバーチャンク） | ファイルの代わりに公開済みの `WebAssembly.Module` を読み込む（`wasm-loader`、`runtime-wasm-loader`）                                         |
| `app-render/cache-signal.js` と `next-server/*.runtime.prod.js` 内のコピー            | 保留中のタスクを世代ごとにチェック（`cache-signal-timers`）                                                                                  |
| `use-cache/use-cache-wrapper.js` とそのコピー                                         | `skipCrossRequestDedupe` の値を `true` にする（`use-cache-cross-request`）                                                                   |
| `next/dist/compiled/@vercel/og`                                                       | ネイティブのインポートをエッジ向けビルドに変更し、フォントと WebAssembly をモジュール化（`vercel-og`）                                       |
| `next-server/app-page*.runtime.prod.js`, `fast-set-immediate.external.js`             | プリレンダリング時のタイマーと即時実行タスクにランタイムのタスクスケジューラーを使用（`task-timers`、`fast-immediates`）                     |
| `require-in-the-middle`, `import-in-the-middle`                                       | 空のモジュールに解決                                                                                                                         |
| `critters`, `next/dist/compiled/ws`                                                   | 例外を投げるモジュールに解決                                                                                                                 |
| `next/dist/compiled/jsonwebtoken`、`fast-jwt`（Pages Router のルートがない場合）      | 例外を投げるモジュールに解決                                                                                                                 |
| `next/dist/compiled/raw-body`                                                         | アダプター自身のコピーに解決。数字で始まらない `sizeLimit` では本文を受け付けない                                                            |
| ミドルウェア用 Function 内の `app-page-turbo*.runtime.prod.js`                        | ランタイムに同梱された React に解決                                                                                                          |
| `@opentelemetry/api` とチャンクにコンパイル済みのコピー                               | アプリのもの、なければ Next.js のもの 1 つに統一（`otel-chunks.ts`）                                                                         |
| `patch-error-inspect.js`                                                              | `source-map` の require を遅延実行                                                                                                           |
| `AsyncLocalStorage` のバナー                                                          | `app.cjs` と `edge.cjs` のどのモジュールよりも先に `globalThis.AsyncLocalStorage ??= require('node:async_hooks').AsyncLocalStorage` を実行   |
| 相対パスを渡した `path.resolve`                                                       | `workerd` が `/` を起点にするところを、`process.cwd()` を起点に解決（`working-directory.ts`）                                                |
| `.next/server/edge/chunks/**`                                                         | `edge.cjs` 内のサンクが `assets` の順に評価                                                                                                  |
| `.next/` 配下の `*.json`、`BUILD_ID`、ルートマニフェスト                              | `.next/...` の名前でテキストモジュールとして同梱                                                                                             |
| `cloudflare:node` `handleAsNodeRequest`                                               | パッチではなくランタイムの Node.js リクエストブリッジ                                                                                        |
| Node.js 組み込みモジュール                                                            | ランタイムに委ねる。既知の一覧にないものは[検査](#build-time-audits)の対象                                                                   |

**バンドル処理。** Rolldown が `app.cjs`（CommonJS、ファイルの読み込み時にパッチを適用）、`index.mjs`（ランタイム、`workerd` と `worker` の条件）、`edge.cjs` をビルドします。3 つとも空白と構文を圧縮します。変数名と引数名を変更するのはランタイムと Next.js、React、`react-dom` 自身のモジュールだけです。ほかのパッケージでは名前を変更せず、関数名とクラス名はどこでも維持します。0.10.0 では、Rolldown が解決できないインポートが `try` の外にあるとビルドは失敗します。:badge[次のリリース]{tone="next"} 失敗するのは、すべてのリクエストに影響する場合だけです。Next.js 16.4 の `experimental.turbopackModuleFragments` では、`const` エクスポートのセッターを、本来投げるはずの `TypeError` を投げる処理に書き換えます。

## ビルド時の検査

バンドルを書き出す前に各 Function を検査します。検査に失敗するとビルドは終了します。

| 検査                                          | 失敗する条件                                                                                                                                                                                                                    | メッセージ                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auditFunction`                               | `require("vm")` や `runInNewContext` が残っている、`require-in-the-middle` / `import-in-the-middle` の require がある、またはパスを解決するチャンクローダーがある                                                               | `@stayingupwind/adapter: the <kind> Function would not run:` に続けて問題ごとに 1 行ずつ表示（例 `a use of node:vm survived bundling (…)`）                                                                                                                                                                                            |
|                                               | ランタイムが提供する一覧にない組み込みモジュール                                                                                                                                                                                | `<name> is imported but not known to be provided by the deployment runtime`                                                                                                                                                                                                                                                            |
|                                               | Next.js 自身のものを除き、バンドラーが追跡できず `try` でも保護されない読み込み                                                                                                                                                 | `a load the bundler could not follow: <load>`                                                                                                                                                                                                                                                                                          |
| `auditFunctionSize`                           | 非圧縮で 64 MiB を超えるサーバーバンドル                                                                                                                                                                                        | `@stayingupwind/adapter: the <kind> server bundle is <size>, over the 64 MiB limit; its largest modules are …`（サイズの大きい上位 5 件。コードに含まれるファイルとパッケージの上位 5 件も表示）。:badge[次のリリース]{tone="next"} ホストが分割に対応している場合は、その Function が持つルートと、それらに必要な大きいファイルも表示 |
| `auditPlan` :badge[次のリリース]{tone="next"} | ホストが分割に対応している場合に、1 つのルート、Pages Router 全体、すべての Function に入る共通部分のどれかが単独で 64 MiB を超えるか、ルートが 32 個の Function に収まらないアプリ。それを示す最小の Function だけを作って確認 | `@stayingupwind/adapter: <route> does not fit in a Worker. …`、`<n> of the <n> routes do not fit in a Worker. …`、`no split of the routes brings this application within the 64.0 MiB limit: …`、`the routes of this application do not fit in 32 Workers of 64.0 MiB, …` のいずれか。大きいルートやファイルも表示                     |
| `auditModuleNames`                            | ほかのモジュールのディレクトリーと同じ名前のモジュール。サーバーチャンクに含めないパッケージを `pkg/core` と `pkg/core/deep` の両方でインポートした場合など                                                                     | `@stayingupwind/adapter: the <kind> Function carries a module named <a> and another under it, <a>/<b>; workerd cannot mount a module as the directory of another`                                                                                                                                                                      |
| 名前の衝突                                    | Function が自身のモジュールに使う名前でアプリがファイルを読み取る                                                                                                                                                               | `@stayingupwind/adapter: the application reads <names>, which the <kind> Function carries a module of its own under; rename the file`                                                                                                                                                                                                  |

:badge[次のリリース]{tone="next"} `auditFunction` がビルドを終了させるのは、すべてのリクエストに影響する問題だけになります。モジュールローダーのフック、パスを解決するチャンクローダー、起動時にインポートするのに Function にはないモジュール、Next.js 自身のコードにある問題です。それ以外は、ビルドの最後と [`dependencies.json`](/docs/concepts/build-output#dependenciesjson) の `warnings` で、パッケージごとに警告します。メッセージは[ビルドが知らせること](/docs/develop/npm-packages#what-the-build-tells-you)にあります。

:badge[次のリリース]{tone="next"} ネイティブアドオンも検査します。アドオンなしでは何もできないパッケージをアプリがインポートし、リクエストごとに動くルートで使っている場合、ビルドは `@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:` と表示して終了します。続く各行で、パッケージごとに代わりに使うものを示します。これは [`functions.nodeContainers`](#createadapteroptions) が `false` の場合で、`upwind build` はこの設定でビルドします。`false` でない場合、その Function は [Node.js の Container 向け](/docs/storage/containers#native-nodejs-addons-in-a-container)にビルドします。

**検査の限界**

- サイズ制限は 64 MiB だけです。Cloudflare は 2026-09-04 に圧縮後の 3 MB と 10 MB の制限を撤廃したため、`dependencies.json` の gzip サイズは参考値です。上限を大きく下回っていても起動が遅い場合があります。検査では起動時間を測りません。
- 保護された読み込み（`catch` が通常のコードである `try` 内の `require` や `import()`）は検査を通過します。実行時には Node.js でモジュールが見つからない場合と同様に失敗し、自身の `catch` に移ります。
- 検査の対象はバンドルです。`eval` 経由のコード、URL を指定した動的な `import()`、ネイティブアドオンが実際に動作することは保証しません。サーバーエントリーに残った Node.js の `.node` アドオンは Workers で読み込めません。0.10.0 までは、依存関係の検査が失敗したときに、参考情報としてトレースにネイティブアドオンを含むサーバーエントリーも表示します。
- キャッシュハンドラー自身が実行時に `node:fs` で読み込むファイルは追跡も同梱もしません。

## Node.js ターゲット

`target: 'node'`（または `upwind build --target=node`）を指定すると、ビルド時に `.arkor/node/` を書き出します。内容は `server.mjs`、`manifest.json`（`format: 'upwind-node'`、`v: 1`）、ルーティングとランタイムのコード、ビルド出力、追跡した Node.js の依存関係です。`upwind start` または `node .arkor/node/server.mjs` で実行します。

- ネイティブアドオンと同じ OS とアーキテクチャーなら、ディレクトリーを移動できます。環境変数ファイルはコピーしません。
- 1 プロセスで動作し、サーバーのキャッシュディレクトリー配下に永続ローカルキャッシュを置きます。Node.js のローダーとネイティブアドオンをそのまま使い、Workers のスタブやサイズ制限は適用されません。
- **エミュレーション対象外**は Durable Objects、Containers、Cloudflare Workflows、ストレージのバインディング、ルートゲート、スケジュールジョブ、エッジの CSP nonce、Go ルート、Go プロキシー、Python Functions です。これらが必要なビルドは診断メッセージを出して失敗します。
- ホストによる計測やホストの Workflow World には対応しません。`cacheHostModule` は拒否されます。分割用の上限は適用されません。

## エッジランタイム、WebAssembly、Workflow SDK

| 機能                                                                                                                                                    | ビルド方法                                                                                                                                                        | 制限                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime = 'edge'`, `middleware.ts`                                                                                                                     | 2 つ目のバンドル `edge.cjs` を作り、`NEXT_RUNTIME` を `edge` に固定。各エントリーを初回使用時に評価                                                               | シェルの再開と ISR は非対応（レスポンスキャッシュは動作しない）。`cacheComponents` との併用は Next.js が拒否。ビルド時の警告は `@stayingupwind/adapter: on the deprecated edge runtime: <ids>. …`                                                                            |
| WebAssembly                                                                                                                                             | 各 `.wasm` を `CompiledWasm` モジュール `wasm/<sha256>.wasm` とし、`wasm.mjs` が `wasm_<hash>`（エッジ）と `__arkorWasm_<sha256>`（Node.js ランタイム）として公開 | Cloudflare は実行時の WebAssembly コンパイルを禁止。アダプターはパッケージのコードに埋め込まれた WebAssembly も取り出し、同じ形で同梱。:badge[次のリリース]{tone="next"} パッケージがファイルから読み込む場合は、元の `.wasm` ファイルとコンパイル済みのモジュールを両方同梱 |
| Workflow SDK（`workflow` 5 以降）                                                                                                                       | QuickJS 上で `/.well-known/workflow/v1/flow` を配信する 3 つ目の Function（未設定時は `WORKFLOW_VM=quickjs`）                                                     | `workflow` が 5 未満ならビルドが失敗。ホストは World（`workflowWorldModule`）と `VERCEL_URL` を提供する。World がないとビルド時に警告。:badge[次のリリース]{tone="next"} `upwind build` は Upwind の World を指定                                                            |
| Webpack (`next build --webpack`)                                                                                                                        | Node.js ランタイムの SSR ページと PPR ページ、静的エクスポートに対応。:badge[次のリリース]{tone="next"} Workflow SDK にも対応                                     | Cloudflare Workers では実験的                                                                                                                                                                                                                                                |
| Python Functions（`api/**/*.py`）                                                                                                                       | バンドルせず、CPython で実行するサーバーとともに `tar.gz` にまとめる。ファイルごとに 1 つのエントリーポイント                                                     | 実験的。配信できるのはコンテナーを実行できるホストだけで、`upwind deploy` と `upwind preview` はバンドルを拒否。[ランタイム](/docs/develop/runtimes#python-functions)を参照                                                                                                  |
| モジュールスコープの PostgreSQL クライアント（`postgres` 3.x、`pg` の `Pool`）                                                                          | Function のバンドラーが、リクエストごとにクライアントを用意するドライバーをアプリに渡す。接続には Workers のソケットを使用                                        | [PostgreSQL](/docs/storage/external-databases#postgresql)を参照                                                                                                                                                                                                              |
| モジュールスコープの `postgres` 4、`@neondatabase/serverless`、`mysql2`、`mariadb`、`mongodb`、`redis` 4.1 以降、`ioredis`、`nodemailer` のクライアント | Function のバンドラーが各ドライバーを調整し、リクエストごとに専用のクライアントとプールを用意する                                                                 | [使えるクライアント](/docs/storage/external-databases#what-works)を参照                                                                                                                                                                                                      |
| モジュールスコープの `p-queue` と Bottleneck のキュー                                                                                                   | :badge[次のリリース]{tone="next"} Function のバンドラーが、キューをリクエストごとに用意する各ライブラリーをアプリに渡す                                           | [ジョブのキュー](/docs/develop/npm-packages#queues-of-jobs)を参照                                                                                                                                                                                                            |
| モジュールスコープの `knex` :badge[次のリリース]{tone="next"}                                                                                           | 接続プールをリクエストごとに用意する                                                                                                                              | `knex` は [`serverExternalPackages`](/docs/develop/npm-packages#packages-to-name-in-nextconfig) に指定                                                                                                                                                                       |
| SSH 接続（`ssh2` 1.x と 2.x）                                                                                                                           | :badge[次のリリース]{tone="next"} Function のバンドラーが、任意のネイティブアドオン 2 つを除いた `ssh2` をアプリに渡す                                            | [SSH 接続](/docs/develop/runtimes#ssh-connections-with-ssh2)を参照                                                                                                                                                                                                           |
| `node:http` と `node:https` で送るリクエスト                                                                                                            | Workers が渡さない情報を Function が補う。クライアントが送信前に待つソケット、ファイルを送ってよいという合図、レスポンスのすべてのヘッダー、リストとしての Cookie | [ランタイム](/docs/develop/runtimes#what-the-runtime-provides)を参照                                                                                                                                                                                                         |
| MCP のルートハンドラー（`@next/mcp`）                                                                                                                   | コードを生成するバリデーターの代わりに、MCP SDK の Workers 向けバリデーターを使用                                                                                 |                                                                                                                                                                                                                                                                              |

## 複数の Function への分割

分割を要求し（`functions.split`）、Function 間でルーティングできるホストだけが対象です。まずアプリを 1 つの Function としてビルドし、サイズを測ります。分割の対象でなければその Function のまま、バージョン 3 のバンドルになります。対象であれば、コードを共有するルートをまとめながら、`maxMiB` と `maxCodeMiB` に収まる最少の Function 数を目指してルートを振り分けます。Pages Router は分割しません。ドキュメント数が最多の先頭の Function が `app`、残りが `app-2`、`app-3`…（最大 32 個）となり、バンドルはバージョン 4 になります。（バージョン 1 と 2 は、ヘッダー参照を 1 パスで処理するようになる前の同じ 2 形式で、アダプターが書き出すのは 3 と 4 です。Durable Objects を使うと 5 と 6、Containers は 7 と 8、Cloudflare Workflows は 9 と 10、ネイティブ Node.js ランタイムが必要なアプリ用 Function は 11 と 12、Go ルートプロキシーは 13 と 14 になります。）

プロジェクトから見た分割は[大規模なアプリ](/docs/develop/large-apps)で説明します。

| 規則                            | 詳細                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `projects: 'all'`（デフォルト） | どちらかの上限を超えた全アプリを分割                                                                                                                                                                                                                                                                                                                                                                             |
| `projects: 'opted-in'`          | どちらかの上限を超え、設定で `functions.split` を指定したアプリだけを分割                                                                                                                                                                                                                                                                                                                                        |
| `projects: 'over-limit'`        | :badge[次のリリース]{tone="next"} `upwind deploy` が使う値。設定で `functions.split` を指定していないアプリは、`unshippedPrerenderBodies` の本文をすべて除外しても 1 つの Function では上限を超える場合だけ分割。このとき `maxMiB` と `maxCodeMiB` は分割後の Function が目指すサイズになる。ほとんどのルートが共有するコードを除いた残りが半分に満たない場合は引き上げるが、`maxMiB` は上限の 95% を超えない    |
| `limitBytes`                    | :badge[次のリリース]{tone="next"} ホストが受け付ける Function の最大サイズ（バイト単位）。64 MiB より小さい場合に指定する。`maxMiB` はこの値を超えられない。`projects: 'over-limit'` では、設定で `functions.split` を指定していないアプリがこの値を超えると分割される。`unshippedPrerenderBodies.limitBytes` も指定した場合は、小さい方を両方の上限とする。そちらと同じく、超過だけでビルドが失敗することはない |
| プロジェクト設定                | `functions.split: false` で分割を無効化。オブジェクトでは上限の引き下げのみ可能。:badge[次のリリース]{tone="next"} `projects: 'over-limit'` の場合は、上限の範囲内でホストの値を置き換える。[設定リファレンス](/docs/reference/configuration#functionssplit)を参照                                                                                                                                               |
| 上限未設定のホスト              | プロジェクトが分割を要求すると `@stayingupwind/adapter: <file> asks for functions.split, but this host has no size-based split budgets` と警告                                                                                                                                                                                                                                                                   |
| ルーティング                    | ホストは `functionFor` で Function を選ぶ。対象ルートを持たない Function は `421` を返す。[エッジと Function 間のプロトコル](/docs/reference/protocol#misdirected-requests)を参照                                                                                                                                                                                                                                |

## ホストによる登録

### Durable Objects

`durableObjects: [{ name, module, className, definitionRevision?, container? }]` を指定します。オプションを省略すると、同じ形式の JSON 配列 `UPWIND_DURABLE_OBJECTS` から宣言を読み取ります。

| 項目                 | 型と規則                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `name`               | バインディング名。最大 64 文字で `^[A-Za-z_]\w*$` に一致し、`ARKOR_RESOURCES`、`ARKOR_RESOURCE_CHANGES`、`__proto__` は不可。重複不可                              |
| `module`             | プロジェクトからの相対パス（1〜1024 文字）。先頭の `/`、`\`、`:`、制御文字、空のセグメント、`.`、`..` は不可。シンボリックリンク解決後もプロジェクト内に収まること |
| `className`          | 名前付きエクスポート。最大 128 文字で `^[A-Za-z_$][\w$]*$` に一致し、`default` は不可                                                                              |
| `definitionRevision` | 正の整数。そのままバンドルにコピー                                                                                                                                 |
| `container`          | `{ image: { dockerfile, buildContext? } \| { reference }, instanceType: 'lite' \| 'basic' \| 'standard-1' … 'standard-4', maxInstances: positive integer }`        |

最大 10 件です。宣言が不正なら `@stayingupwind/adapter: invalid Durable Object declarations`（環境変数から取得した場合は末尾に `in UPWIND_DURABLE_OBJECTS` を追加）、モジュールがなければ `@stayingupwind/adapter: <name>: the Durable Object module <module> does not exist or cannot be resolved` でビルドが失敗します。各クラスは `functions.durableObjects[name]` となり、クラスを `UpwindDurableObject` としてエクスポートします。すべての Next.js Function とは別にバンドルします（ここでは `server-only` は空モジュールです）。バンドルのバージョンは 5（分割時は 6）、コンテナーがあれば 7（分割時は 8）です。ホストが SQLite 名前空間を用意してアプリ用 Function にバインドし、[SDK](/docs/reference/sdk) の `durableObject(name)` がその名前空間を返します。[Durable Objects](/docs/storage/durable-objects) と [Containers](/docs/storage/containers) を参照してください。

### Cloudflare Workflows

`cloudflareWorkflows: [{ name, module, className, definitionRevision? }]` を指定します。フィールドの規則は同じですが、`container` はなく、10 件の上限もありません。名前は一意にしてください（`Cloudflare Workflow binding names must be unique`）。クラスは `WorkflowEntrypoint` を継承します。各クラスは `functions.cloudflareWorkflows[name]` となり、メインモジュール `cloudflare-workflow.mjs` が `UpwindCloudflareWorkflow` をエクスポートします。バンドルのバージョンは 9（分割時は 10）です。オプション省略時は `UPWIND_CLOUDFLARE_WORKFLOWS` から読み取ります。宣言が不正なら `@stayingupwind/adapter: invalid Cloudflare Workflow declarations` でビルドが失敗します。[Workflows](/docs/storage/workflows) を参照してください。

### ルートゲート

`UPWIND_ROUTE_GATES` はルート（`basePath` 配下のエントリーポイントの `pathname`、たとえば `/posts/[slug]`）とゲート名（英小文字で始まり、以降は英小文字、数字、ハイフン）を対応付ける JSON オブジェクトです。未設定、空欄、`{}` なら宣言はありません。バンドルには `gates` として含まれます。

存在しないルート、ファイルとして配信するルート、`i18n` またはミドルウェアを使うビルド内のすべてのルート、`next.config` の書き換え先になり得るルート、画像最適化機能が取得する可能性のあるルートを指定すると、ビルドが失敗します。ホストのエッジは対象ルートのリクエストに応答する前に必ずゲートに問い合わせます。仕様の詳細は[ルートゲート](/docs/develop/route-gates)と[エッジと Function 間のプロトコル](/docs/reference/protocol#route-gate-headers)にあります。

## Next.js のバージョン

| 項目                                         | 値                                         |
| -------------------------------------------- | ------------------------------------------ |
| ピア依存関係の範囲（`SUPPORTED_NEXT_RANGE`） | `>=16.2.0 <17`                             |
| ビルド対応                                   | 16.2〜16.5                                 |
| セキュリティー上の最低バージョン（警告のみ） | `16.5.2`（Canary 版は `16.6.0-canary.21`） |

パッチの適用対象が見つからなくなると、動作しない Function の出荷を防ぐため、ビルドが `PatchError`（`@stayingupwind/adapter: <patch> could not patch <file>: <what it expected and found>; this Next.js version is not supported`）で失敗します。リポジトリーでは `pnpm check:patches`（`--range` または `--canary` を指定）と `pnpm check:matrix` で実際の Next.js リリースに対するサポート範囲を検証します。

16.2 が下限なのは、このバージョンで Adapter API が安定版になったためです。セキュリティー上の最低バージョンを下回る Next.js では、ビルドの最後に新しいリリース名を示す警告が出ます。静的エクスポートでも、含まれるクライアントコードについて警告を出します。[セキュリティーリリース](/docs/concepts/nextjs-support#security-releases)を参照してください。ルーティングは Upwind が実装しているため、ルーティング関連のセキュリティー問題にはランタイムで対処します。[GHSA-492v-c6pp-mqqv](https://github.com/vercel/next.js/security/advisories/GHSA-492v-c6pp-mqqv) については、ルーティング前にクライアントから届いたクエリーキー `nxtP…` と `nxtI…` をランタイムが削除します。[GHSA-v3w4-h9c5-whmh](https://github.com/vercel/next.js/security/advisories/GHSA-v3w4-h9c5-whmh) については、ミドルウェアのマッチャーの `has` と `missing` の条件で、繰り返されたクエリーキーのすべての値を調べます。

16.2 のビルドにない項目と、アダプターの対応は次のとおりです。

| 16.2 にない項目              | 動作                                                                        |
| ---------------------------- | --------------------------------------------------------------------------- |
| `routing.middlewareMatchers` | ミドルウェア出力の `config.matchers` から補完                               |
| `outputs.prerenders[].route` | 親エントリーポイントから解決。親がないプリレンダリングではビルドが失敗      |
| プリレンダリングの分類       | 出力から読み取り、ビルド時に 1 回警告                                       |
| `supportsImmutableAssets`    | `/_next/static/immutable/*` なし。16.2 のデプロイで利用できないのはこれだけ |
| `config.partialPrefetching`  | 不在として記録                                                              |

## 非対応の機能

- 実行時に `node:fs` でファイルを読み取るキャッシュハンドラー、またはトップレベルの `await` を含む ES モジュールのキャッシュハンドラー
- エッジランタイムのルートの再検証
- キャッチオールルートのシェルを要求されたパス用に完成させる処理（`partialFallback`）。シェルはビルド時のまま配信
- `experimental.runtimeServerDeploymentId`

## アダプターが扱う Next.js の実験的設定

| 設定                                           | アダプターの処理                                                                                               |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `experimental.cpus`                            | ローカルストレージを使うビルドでは、自分で指定しない限り `1` に設定。Bun では指定した値にかかわらず `1` に設定 |
| `experimental.memoryBasedWorkersCount`         | Bun でローカルストレージを使うビルドでは `false` に設定                                                        |
| `experimental.workerThreads`                   | Bun では `true` に設定                                                                                         |
| `experimental.useTypeScriptCli`                | Bun で、プロジェクトの TypeScript にコンパイラー API があれば `false` に設定                                   |
| `experimental.serverSourceMaps`                | `sourceMaps` を使うと `true` に設定                                                                            |
| `experimental.collapseAdapterRoutes` (16.4)    | そのまま読み取り、折りたたんだテーブルをバンドルに含める                                                       |
| `experimental.turbopackModuleFragments` (16.4) | Rolldown でバンドルできるように `const` エクスポートのセッターを書き換える                                     |
| `experimental.runtimeServerDeploymentId`       | 非対応                                                                                                         |
| `experimental.adapterPath`（16.2 より前）      | 非対応。アダプターには安定版の `adapterPath` が必要                                                            |

## 環境変数

| 変数                                | 読み取り時点                      | 効果                                                                                         |
| ----------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`                 | Next.js が読み取り                | アダプターモジュールを指定                                                                   |
| `NEXT_DEPLOYMENT_ID`                | ビルド時                          | バンドルのデプロイ ID（`dpl_…`）。未設定時は警告を出して自動生成                             |
| `UPWIND_DEV_ADDRESS`                | `next dev` の設定時               | `/__upwind` の予約先。`upwind dev` が設定                                                    |
| `UPWIND_LOCAL_RESOURCES`            | ビルド設定時                      | `1` なら 1 プロセスでレンダリング。SDK を参照できるとき `upwind build` が設定                |
| `CIRCLE_NODE_TOTAL`                 | ビルド設定時                      | `cpus` を自分で指定したか判定する際、Next.js のデフォルト CPU 数として使用                   |
| `UPWIND_DURABLE_OBJECTS`            | ビルド時、`durableObjects` 省略時 | Durable Object 宣言の JSON                                                                   |
| `UPWIND_BUILD_TARGET`               | アダプター作成時                  | `cloudflare` または `node`                                                                   |
| `UPWIND_BUILD_SPLIT_ROUTING`        | アダプター作成時                  | `1` で `functions.splitRouting` を設定                                                       |
| `UPWIND_BUILD_SPLIT_BY_SIZE`        | アダプター作成時                  | :badge[次のリリース]{tone="next"} 上の変数と一緒に `1` を指定すると `functions.split` を設定 |
| `UPWIND_BUILD_NODE_CONTAINERS`      | アダプター作成時                  | :badge[次のリリース]{tone="next"} `0` で `functions.nodeContainers` を `false` に設定        |
| `UPWIND_CACHE_HOST_MODULE`          | アダプター作成時                  | デフォルトエクスポートの `cacheHostModule`                                                   |
| `UPWIND_UNSHIPPED_OUTPUTS`          | アダプター作成時                  | `prefetch-segments`                                                                          |
| `UPWIND_UNSHIPPED_PRERENDER_BODIES` | アダプター作成時                  | `auto`、`large`、`none` のいずれか                                                           |
| `UPWIND_FUNCTION_LIMIT_BYTES`       | アダプター作成時                  | `auto` の場合の `limitBytes`（バイト単位）                                                   |
| `UPWIND_WORKFLOW_WORLD_MODULE`      | アダプター作成時                  | :badge[次のリリース]{tone="next"} デフォルトエクスポートの `workflowWorldModule`             |
| `UPWIND_CLOUDFLARE_WORKFLOWS`       | ビルド時                          | Cloudflare Workflow 宣言の JSON                                                              |
| `UPWIND_ROUTE_GATES`                | ビルド時                          | ルートゲートの JSON                                                                          |
| `CARGO_HOME`, `TURBOPACK_GO`        | Rust と Go ルートのビルド時       | Cargo のホームディレクトリーと実行する Go ツールチェーン                                     |

`UPWIND_LOCAL_RESOURCES_SAID` と `UPWIND_BUILD_CACHE_HOST_MODULE` は内部用です。[環境変数リファレンス](/docs/reference/environment-variables)を参照してください。

## 関連ページ

::::cards
:::card{title="ビルド出力" href="/docs/concepts/build-output"}
バンドルの内容とホストでの読み取り方を説明します。
:::

:::card{title="エッジと Function 間のプロトコル" href="/docs/reference/protocol"}
ホストのエッジと Function 間のヘッダーとリクエストを紹介します。
:::

:::card{title="Next.js のサポート" href="/docs/concepts/nextjs-support"}
利用できる Next.js の機能と対応リリースをまとめます。
:::

:::card{title="パッケージ" href="/docs/reference/packages"}
Upwind の全パッケージと連携の仕組みを説明します。
:::
::::
