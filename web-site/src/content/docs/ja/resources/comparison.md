---
title: Upwind・OpenNext・vinext の比較
description: Next.js アプリを Cloudflare Workers で動かす 3 つの方法を、ビルドの仕組み、対応バージョン、ストレージの設定、ビルド時間とアップロードサイズで比べます。
sidebar: OpenNext・vinext との比較
---

Cloudflare Workers で Next.js アプリを動かすとき、今のビルド手順をどこまで使えるかは、ツールによって違います。

- **Upwind** はアプリ自身の `next build` を実行し、その出力を Next.js の Adapter API から受け取ります。
- **OpenNext** はアプリ自身の `next build` を実行し、その後で standalone 出力を Workers 用に変換します。
- **vinext** は `next build` を実行しません。Next.js の API を Vite 上で再実装しています。

Upwind は私たちが開発しています。ほかのプロジェクトについては、2026-12-26 時点の各プロジェクトのパッケージと公式ドキュメント（[出典](#sources)）に基づいています。

## OpenNext と vinext のどちらを選ぶか

今の `next build` や Wrangler の設定を使い続けたい場合は、OpenNext が候補です。Next.js 15.5.31 以降の 15 系にも対応しています。Vite を使うなら、vinext の実装がアプリで使う Next.js の機能に対応しているかを確認してください。

[小規模なアプリでの計測](#build-time-and-upload-size)では、vinext のほうがビルド時間は短く、アップロードするモジュールも小さくなりました。ツールを選ぶ際は、実際のルートやキャッシュの動作も確認してください。

## どれを選ぶか

| 状況                                                                                          | 最初の候補                                                                                                  |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `next build` を使い続けたい                                                                   | Adapter API で出力を受け取る Upwind、または standalone 出力を変換する OpenNext                              |
| Cache Components を使っている                                                                 | [シェルの生成と配信、タグによる再検証を確かめる](#cache-components)                                         |
| Vercel を使っていて、費用を抑えたい、または拠点の多い Cloudflare のネットワークから配信したい | Upwind。[移行で得られること](#from-vercel-to-cloudflare)                                                    |
| 1 つのアプリを、Workers でも自前の Node.js サーバーでも動かしたい                             | Upwind。[Node.js 向けのターゲット](/docs/deploy/node)                                                       |
| Next.js 15 を使っていて、まだアップグレードできない                                           | [OpenNext](https://opennext.js.org/cloudflare)                                                              |
| `next build` ではなく Vite でビルドしたい                                                     | Cloudflare が推奨する [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |

Upwind は Next.js 16.2 以降の 16 系に対応しています。[今ある KV 名前空間、R2 バケット、D1 データベース](/docs/deploy/cloudflare#stores-you-already-have)は、データごとバインドできます。

## Vercel から Cloudflare へ

Upwind を使うと、Vercel で動いている Next.js アプリを、アプリ自身の `next build` のまま Cloudflare Workers へ移せます。得られるものは 2 つあります。

- **安く始められ、データ転送は課金されません。** Upwind のデプロイ先である [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) は、アカウント全体で月 5 ドルからです。[Vercel Pro](https://vercel.com/docs/plans/pro-plan) は月 20 ドルからで、有料シートを 1 つ追加するごとに月 20 ドルかかり、プランに含まれる量を超えたデータ転送も課金されます。
- **より多くの拠点から配信できます。** Cloudflare のネットワークは [330 を超える都市](https://www.cloudflare.com/network/)にあります。Vercel の CDN は [94 都市](https://vercel.com/docs/regions)です。

[1 つのプロジェクトを両方にデプロイできる](/docs/get-started/existing-app#deploy-on-vercel-too)ので、ドメインを切り替えるまでサイトは Vercel で動かし続けられます。料金と都市数は 2026-12-25 時点のものです。

## 項目ごとの比較

|                          | Upwind 0.10.0                                                        | OpenNext（`@opennextjs/cloudflare` 1.21.2）                                                                                              | vinext 1.4.9                                                                                                           |
| ------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **ビルド**               | アプリの `next build`                                                | アプリの `next build` と、その後の変換                                                                                                   | Vite。`next` のインストールは必須ではありません                                                                        |
| **Next.js との接続**     | Adapter API                                                          | standalone 出力                                                                                                                          | API を独自に実装                                                                                                       |
| **Next.js のバージョン** | `>=16.2.0 <17`                                                       | `>=15.5.31 <16` または `>=16.5.2`                                                                                                        | 16 系が対象                                                                                                            |
| **バンドラー**           | Turbopack。サーバーでレンダリングするルートの webpack は実験的       | アプリの `next build` のもの                                                                                                             | Vite 8                                                                                                                 |
| **Cache Components**     | 対応。[実行できるサンプル](/docs/deploy/cache-components)があります  | ビルド時に「not fully supported on Cloudflare yet」と警告します。一方、Cloudflare のガイドは PPR と `"use cache"` を対応済みとしています | README に `"use cache"` は「partially implemented」とあります                                                          |
| **コードでのストレージ** | `upwind deploy` が作る D1、KV、R2 を `@stayingupwind/sdk` で使います | `getCloudflareContext()`                                                                                                                 | `import { env } from 'cloudflare:workers'`                                                                             |
| **既存の KV、R2、D1**    | `deploy.bindings` でバインドします                                   | Wrangler の設定でバインドします                                                                                                          | Cloudflare の設定でバインドします                                                                                      |
| **実行環境**             | Cloudflare Workers、Node.js、バンドルを受け取るホスト                | Cloudflare Workers。ほかのプラットフォームには別の OpenNext アダプターがあります                                                         | Cloudflare Workers と Node.js。そのほかは Nitro 経由                                                                   |
| **開発元**               | Arkor                                                                | OpenNext プロジェクト                                                                                                                    | Cloudflare                                                                                                             |
| **リリース**             | 0.x                                                                  | 1.x                                                                                                                                      | 1.x。[Cloudflare のガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)では「in beta」 |
| **ライセンス**           | MIT または Apache-2.0                                                | MIT                                                                                                                                      | MIT                                                                                                                    |

## 測定結果

### Next.js 自身のテスト

各アダプターの推奨構成を反映し、第三者が結果を再現しやすくするため、互換性ベンチマークを再検証しています。検証が完了次第、比較結果を更新します。

[Upwind の実行結果と再現手順](/docs/concepts/nextjs-support#held-to-nextjss-own-tests)には、毎晩のテストと集計対象の選び方をまとめています。

**過去の実行記録。** 2026-12-25〜26 の [Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983)、[OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043)、[vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096) の計測では、アプリのビルドや起動に失敗すると複数のケースに影響しました。vinext のプレビューにビルド時の環境変数を渡すよう[修正](https://github.com/arkorlab/upwind/pull/863)し、[`deployment-skew` の成功](https://github.com/arkorlab/upwind/actions/runs/51758237948)を確認しました。この時点では比較全体を再実行していません。

### Cache Components

[Upwind のサンプル](/docs/deploy/cache-components)では、ビルド時に生成したシェルをストレージから送り、動的な部分をストリーミングします。実際のアプリでは、シェルとリクエスト時に読むキャッシュをそれぞれタグで再検証してください。

[2026-12-26 の計測](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.ja.md)では、シェルが先に届くことと、ビルド時に生成されることを 1 項目で判定していました。vinext でもシェルは先に届いており、生成したのはリクエスト時です。

### ビルド時間とアップロードサイズ

**Upwind のビルドは、OpenNext の 3 分の 1、vinext の 3 分の 2 の時間で終わりました。** 2026-12-26 に 1 台の Linux マシンで、Cache Components を使わない小さなアプリをビルドした、5 回の中央値です。このアプリでは 3 つともすべての確認に合格しました。

| ツール                         | クリーンビルド | 1 ファイル変更後 | メモリーのピーク | アップロードする Worker のモジュール |
| ------------------------------ | -------------- | ---------------- | ---------------- | ------------------------------------ |
| `next build`（アダプターなし） | 2.0 秒         | 0.7 秒           | 574 MiB          | なし                                 |
| Upwind 0.9.0                   | 2.9 秒         | 1.7 秒           | 861 MiB          | 5.66 MiB                             |
| vinext 1.4.9                   | 4.4 秒         | 3.1 秒           | 1,069 MiB        | 3.28 MiB                             |
| OpenNext 1.21.2 ¹              | 9.0 秒         | 7.7 秒           | 1,253 MiB        | 6.28 MiB（minify すると 4.30 MiB）   |

- ¹ Worker を作る Wrangler の工程（1.2 秒）を含みます。

計測方法とすべての範囲、手元で実行する方法は[レポート全文](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.ja.md)にあります。

## 現在の構成を残したまま Upwind を試す

`upwind try` は一時コピーをビルドし、手元でどのルートが応答したかを報告します。元のアプリは変わりません。

```sh
npx upwind@latest try
```

現在ほかの 2 つを使っている場合は、[OpenNext から移行する](/docs/get-started/from-opennext)か [vinext から移行する](/docs/get-started/from-vinext)をご覧ください。Vercel を使っている場合は、試している間も同じリポジトリーから [Vercel へのデプロイを続けられます](/docs/deploy/vercel)。

:::prompt{title="このアプリに合う方法を比べる" description="Next.js アプリのコーディングエージェントに貼り付けてください。アプリを調べ、一時的なコピーを Upwind で試し、何も変更せずに候補を 1 つ推薦します。"}
この Next.js アプリを Cloudflare Workers で動かす方法として、Upwind、OpenNext（`@opennextjs/cloudflare`）、vinext のどれが最も合うかを教えてください。アプリのファイルの変更、アプリへのインストール、デプロイはしないでください。

1. インストール済みの Next.js のバージョン、ビルドに使うバンドラー、`cacheComponents` の有無、Cloudflare の各バインディングと、それが既存のリソースを指しているか、現在のデプロイ先を調べてください。
2. インストール済みの Next.js が 16.2 以降の 16 系なら、アプリのディレクトリーで `npx upwind@latest try` を実行してください。一時的なコピーをビルドして確認するもので、アプリは変更しません。出力を控えておいてください。
3. https://upwind.surf/docs/resources/comparison.ja.md で、各ツールのビルド手順、ストレージの設定、ビルド時間の測定結果を読んでください。このアプリに必要なバージョンと機能への対応は、各プロジェクト自身の最新ドキュメントで確認してください。
4. このアプリに合うものを 1 つ推薦してください。アプリが得られるもの、アプリに必要な変更、最初に実行するコマンドを示してください。このアプリを動かせないツールがあれば、その理由も伝えてください。

ツールについて述べることには、すべて出典のリンクを付けてください。
:::

## 出典

- OpenNext: [`@opennextjs/cloudflare` パッケージ](https://www.npmjs.com/package/@opennextjs/cloudflare)（`peerDependencies` と、ビルド時に表示される警告）、[Cloudflare の OpenNext ガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/)
- vinext: [`vinext` パッケージの README](https://www.npmjs.com/package/vinext)、[Cloudflare の Next.js ガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- Vercel: [Pro プラン](https://vercel.com/docs/plans/pro-plan)、[リージョン](https://vercel.com/docs/regions)
- Cloudflare: [Workers の料金](https://developers.cloudflare.com/workers/platform/pricing/)、[ネットワーク](https://www.cloudflare.com/network/)
- Upwind: [Next.js の対応状況](/docs/concepts/nextjs-support)、[リリース状況](/docs/resources/release-status)

情報が古い場合は、[Issue でお知らせください](https://github.com/arkorlab/upwind/issues/new)。
