---
title: 静的エクスポート
sidebar: 静的エクスポート
description: "`output: 'export'` を指定したアプリを Upwind でビルドします。バンドルの内容、各ファイルの命名とキャッシュの仕組み、制約、デプロイ方法を説明します。"
---

Next.js の静的エクスポート（`output: 'export'`）は、すべてのページをビルド時にレンダリングし、HTML、クライアントルーターが取得する RSC ペイロード、`_next/static`、`public/` を通常のファイルとして書き出します。Upwind は他のアプリと同じ形式の `.arkor/` バンドルを生成し、サーバー用の部分は空にします。すべてのページをエッジがストレージから配信し、ファイルに対応しないリクエストにだけ小さな Function が応答します。ここではビルド方法、バンドルの内容、制約を説明します。

## 始める前に

- **すべてのページをビルド時にレンダリングできるアプリ**が必要です。リクエストを必要とするページは使えません。`cookies()`、`headers()`、`generateStaticParams` のない動的ルートは不可です。対応しない機能の一覧は Next.js 公式の[静的エクスポートガイド](https://nextjs.org/docs/app/guides/static-exports) にあります。
- **Upwind をインストール済み**であること。他のアプリと同様、`upwind` と `@stayingupwind/adapter` をインストールし、`next.config` で `adapterPath` を設定するか、`build` スクリプトで `upwind build` を実行するようにします。

:::prompt{title="このアプリを Upwind で静的エクスポートする" description="Upwind プロジェクトで作業するコーディングエージェントに貼り付けてください。output: 'export' を設定し、ビルドしてバンドルを確認します。エクスポートできないページがあれば停止します。"}
この Next.js アプリを Upwind で静的エクスポートできるようにして、結果を確認してください。

1. `next.config.*` の設定オブジェクトに `output: 'export'` を追加してください。`adapterPath` を含む他の設定はすべてそのままにしてください。静的エクスポートでは `rewrites` が適用されないので、使っている場合は知らせてください。
2. プロジェクトで使用中のパッケージマネージャーで `build` スクリプトを実行してください。`cookies()` や `headers()` を読むページ、`generateStaticParams` がない動的ルート、Server Action などが原因で `next build` がページを拒否したら、そこで止めて該当するページと理由をすべて列挙してください。確認なしにページを書き換えないでください。
3. 成功したら `out/index.html` と `.arkor/bundle.json` があることを確認してください。`.arkor/bundle.json` 内の `staticFiles` の項目数を数え、ルートパス `/` が含まれていることを確認してください。`trailingSlash` の設定の有無と、階層の深いページ 2 件の配信パスを報告してください。

ページ、コンポーネント、ルートは変更しないでください。`next.config.*` の変更点と各確認結果を報告してください。
:::

## ビルドする

```ts title="next.config.ts" {7}
import { createRequire } from 'node:module';
import type { NextConfig } from 'next';

const require = createRequire(import.meta.url);

const config: NextConfig = {
  output: 'export',
  adapterPath: require.resolve('@stayingupwind/adapter'),
};

export default config;
```

::pm{type="run" script="build"}

`next build` は通常のエクスポートと同じように `out/` に書き出し、そのディレクトリーだけをアダプターに渡します。アダプターは他のビルドと同様に `.arkor/` を書き出します。

静的エクスポートはどちらのバンドラーでもビルドできます。

## バンドルの内容

Next.js がアダプターに渡すのは**静的ファイルだけ**です。レンダリング対象のページ、プリレンダリング結果、ルートハンドラー、ミドルウェアはありません。そのため、通常のバンドルでサーバー用の部分を空にした構成になります。

| 構成要素                                               | 静的エクスポートの場合                                                                                            |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 静的ファイル                                           | `out/` の全ファイル。各ファイルの内容のハッシュを名前とする blob として保存し、エッジがストレージから配信します。 |
| プリレンダリング結果、エントリーポイント、ミドルウェア | なし。                                                                                                            |
| `app` Function                                         | ビルドはしますが、アプリのコードは一切実行しません（後述）。                                                      |
| トレースしたデータファイル、`cacheHandler` モジュール  | 読み取るコードがないため、含まれません。                                                                          |
| `functions.split`                                      | Function 内に分割対象のルートがないため適用しません。                                                             |
| cron ジョブ                                            | 設定ファイルの読み取りと検証は行います。                                                                          |

### 各ファイルの配信先

Next.js では、エクスポートしたファイルの名前は `out/` 内のパスから `.html` を除いたものになります。アクセス時に使うパスは、Next.js がどのファイルを書き出すかを決める `trailingSlash` によって変わります。

| `out/`                                                       | `trailingSlash: false`（既定） | `trailingSlash: true` |
| ------------------------------------------------------------ | ------------------------------ | --------------------- |
| `out/index.html`                                             | `/`                            | `/`                   |
| `out/about.html`                                             | `/about`                       | —                     |
| `out/about/index.html`                                       | —                              | `/about/`             |
| `app/blog/index/page.tsx` から生成した `out/blog/index.html` | `/blog/index`                  | —                     |
| `out/_next/static/…`、`public/` のファイル                   | 各ファイルのパス               | 各ファイルのパス      |

- **ルートのドキュメント**はどちらも `out/index.html` で、`/` で配信します。`basePath` があれば、末尾のスラッシュの有無のうちリダイレクト先になる方で配信します。
- **`trailingSlash` を有効にしない場合、サブディレクトリーの `index.html` はディレクトリーのインデックスではありません**。末尾のセグメントが文字どおり `index` というルートなので、そのまま残ります。
- **HTML 以外のファイル**（`_next/static`、RSC ペイロード、`public/` のファイル）はすべて元の名前のままです。
- **`public/` のファイルのうち、ファイル名自体がドットで始まるものは除外します** :badge[次のリリース]{tone="next"}。`next build` は `out/` にコピーしますが、`public/.env` は配信されません。`public/.well-known/security.txt` は配信されます。これは[どのアプリでも同じです](/docs/concepts/build-output#staticfiles)。

### 無期限にキャッシュされるファイル

Next.js 16.4 以降では、静的エクスポートでも他のビルドと同様に、内容で識別するファイル（`_next/static/immutable/` 以下）にはコンテンツハッシュが付き、`immutable` に設定されます。16.4 より前の静的エクスポートにはハッシュが付かないため、アダプターは Next.js が `_next/static`（ファイル名にコンテンツハッシュやビルド ID を含むディレクトリー）向けに出力する `cache-control` ルールを読みます。そのルールで、すべてのリクエストで無条件に公開キャッシュに長期間保持されるファイルだけに `immutable` を設定します。いずれの場合も、2 回のビルドで同じビルド ID を使うことがあるので、`_next/static/<buildId>/` には設定しません。それ以外はすべて `must-revalidate` で配信し、新しいデプロイがすぐに反映されるようにします。

### Function の役割

Function はビルドしてデプロイしますが、**アプリのコードは一切実行しません**。ページもルートハンドラーも Turbopack ランタイムも実行せず、エラーページとルーティングテーブルを保持します。すべてのファイルはエッジがストレージから配信し、次のようにファイルに対応しないリクエストだけを Function に送ります。

- **該当するファイルがない場合**は、アプリの not-found ページとステータス `404` を返します。
- **`next.config` のリダイレクト**には、Next.js のルーターと同様に応答します。
- **末尾のスラッシュを正規化**します。たとえば `trailingSlash` が無効なら `/about/` → `/about` となります。

### バンドルを確認する

`.arkor/bundle.json` の `staticFiles` の各項目は配信ファイル 1 つに対応し、アクセス先の `pathname`、データを格納した `blob`、`immutable` かどうかを記録します。`jq` で一覧を表示します。

```console
$ jq -r '.staticFiles[] | "\(.pathname)\t\(.immutable)"' .arkor/bundle.json
/404	false
…
/_next/static/immutable/chunks/0cz1d0mv5g_q7.js	true
…
/_next/static/v7mTtoYUs8L92TYRBXc4D/_buildManifest.js	false
…
/about	false
/about.txt	false
…
/	false
/index.txt	false
/robots.txt	false
```

静的エクスポートの場合、`.arkor/bundle.json` にプリレンダリング結果やエントリーポイントはありません。各ファイルのデータは SHA-256 を名前として `.arkor/blobs/` に保存されます。マニフェストの他の項目については [ビルド出力](/docs/concepts/build-output) を参照してください。

## 対応していない機能

Next.js の静的エクスポートで使えない機能はそのまま使えません。詳細は Next.js のガイドを参照してください。さらに Upwind では次の制約があります。

- **リライトは適用されません**。リライト先のファイルを Function が持っていないためです。Next.js 自体もエクスポート時のリライトには対応していません。
- **`cacheHandler` も `cacheHandlers` も実行されません**。静的エクスポートにはこれらを実行する Function のコードがないため、バンドルにも含まれません。
- **リクエスト時のレンダリングやストレージの利用はできません**。リクエスト時にアプリのコードが動かないので、`@stayingupwind/sdk` のストレージを読めるのはビルド時にページをプリレンダリングする間だけです。
- **ルートは分割できません**。Function 内にルートがないためです。

## デプロイする

静的エクスポートも通常のバンドルと同じ方法でデプロイできます。

| デプロイ先                       | 方法                                                                                                                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare（Upwind を使用）      | `upwind deploy` を実行します。エッジがストレージからファイルを配信し、ファイルが見つからない場合やリダイレクトには Function が応答します。[Cloudflare にデプロイする](/docs/deploy/cloudflare) を参照してください。 |
| ローカルプレビュー               | `upwind build` の後で `upwind preview` を実行します。[プレビュー](/docs/deploy/preview) を参照してください。                                                                                                        |
| Node.js サーバー                 | エクスポートするアプリも `upwind build --target=node` でビルドし、`upwind start` で配信できます。[Node.js にデプロイする](/docs/deploy/node) を参照してください。                                                   |
| `.arkor/` を読み取れる他のホスト | 他のアプリと同じようにバンドルをアップロードします。[その他のホスト](/docs/deploy/other-hosts) を参照してください。                                                                                                 |
| 任意の静的ファイルホスト         | `out/` をそのままアップロードします。Next.js 自体の出力なので Upwind は不要です。ただし、リダイレクトや末尾のスラッシュの正規化は行われません。                                                                     |

## トラブルシューティング

:::details[`next build` がページを拒否する]
リクエストを必要とするページです。`cookies()`、`headers()`、`searchParams` の読み取りをやめるか、動的ルートに `generateStaticParams` を追加するか、通常のビルドのままにしてください。
:::

:::details[URL の末尾にスラッシュがある場合とない場合の片方でしか表示できない]
`trailingSlash` によって書き出すファイルとページの URL が決まります。どちらかに決めて、リンクをその表記にそろえてください。もう一方は Function がリダイレクトします。
:::

:::details[`next.config` のリライトが効かない]
静的エクスポートではリライトは適用されません。リダイレクトを使うか、通常のビルドのままにしてください。
:::

## 関連ページ

::::cards
:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`.arkor/` の内容と、静的ファイルの内容からファイル名を決める仕組みを説明します。
:::

:::card{title="キャッシュ" href="/docs/concepts/caching"}
エッジがキャッシュの対象と期間を決める仕組みを説明します。
:::

:::card{title="Next.js の対応状況" href="/docs/concepts/nextjs-support"}
Upwind が配信できる静的・動的コンテンツを紹介します。
:::

:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
自分のアカウントに静的エクスポートの結果をデプロイします。
:::
::::
