---
title: Upwind・OpenNext・vinext の比較
description: Next.js を Cloudflare Workers で動かす 3 つの方法を、Next.js 自身のデプロイ用テスト、Cache Components の確認、ビルド時間の結果で比べます。Vercel から移ると何が良くなるかと、選び方も説明します。
sidebar: OpenNext・vinext との比較
---

3 つはいずれも、Next.js アプリを Cloudflare Workers で動かします。**Next.js に最も忠実なのは Upwind です。** Next.js 自身のデプロイ用テストで 1 件も失敗せず、Cache Components の 4 つの確認すべてに合格した唯一のツールで、ビルドも最短です。

|                                                                 | Upwind          | OpenNext 1.21.2 | vinext 1.4.9 |
| --------------------------------------------------------------- | --------------- | --------------- | ------------ |
| [Next.js 自身のデプロイ用テスト](#nextjss-own-tests)の失敗      | **0 件**        | 1,109 件        | 1,147 件     |
| [Cache Components](#cache-components) の確認に合格              | **4 つ中 4 つ** | 4 つ中 3 つ     | 4 つ中 3 つ  |
| 同じ小さなアプリの[クリーンビルド](#build-time-and-upload-size) | **2.9 秒**      | 9.0 秒          | 4.4 秒       |

この違いは、何がビルドを行うかから生まれます。

- **Upwind** はアプリ自身の `next build` を実行し、その出力を Next.js の Adapter API から受け取ります。
- **OpenNext** はアプリ自身の `next build` を実行し、その後で standalone 出力を Workers 用に変換します。
- **vinext** は `next build` を実行しません。Next.js の API を Vite 上で再実装しています。

Upwind は私たちが開発しています。ほかのプロジェクトについては、2026-12-26 時点の各プロジェクトのパッケージと公式ドキュメント（[出典](#sources)）に基づいています。

## OpenNext と vinext のどちらを選ぶか

この 2 つで比べると、OpenNext はアプリ自身の `next build` を使い続けられ、Next.js 15 にも対応しています。vinext は半分の時間でビルドでき、アップロードも小さくなりますが、`next build` を Vite 上の独自実装に置き換えます。Next.js 自身のテストでの失敗は 1,109 件と 1,147 件で、大きな差はありません。

**Upwind なら、どちらかの長所を諦めずに済みます。** OpenNext と同じくアプリ自身の `next build` を使い、vinext より速くビルドでき、同じテストの失敗は 0 件です。Next.js 16.2 以降のアプリなら、まず Upwind を試してください。

## どれを選ぶか

| 状況                                                                                          | 最初の候補                                                                                                  |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| アプリを Workers でも Next.js と同じように動かしたい                                          | Upwind。[Next.js 自身のテストで失敗 0 件](#nextjss-own-tests)                                               |
| Cache Components を使っている、または使う予定がある                                           | Upwind。[すべての確認に合格したのは Upwind だけです](#cache-components)                                     |
| Vercel を使っていて、費用を抑えたい、または拠点の多い Cloudflare のネットワークから配信したい | Upwind。[移行で得られること](#from-vercel-to-cloudflare)                                                    |
| 1 つのアプリを、Workers でも自前の Node.js サーバーでも動かしたい                             | Upwind。[Node.js 向けのターゲット](/docs/deploy/node)                                                       |
| Next.js 15 を使っていて、まだアップグレードできない                                           | [OpenNext](https://opennext.js.org/cloudflare)                                                              |
| `next build` ではなく Vite でビルドしたい                                                     | Cloudflare が推奨する [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |

Upwind は Next.js 16.2 以降の 16 系に対応しています。:badge[次のリリース]{tone="next"} [今ある KV 名前空間、R2 バケット、D1 データベース](/docs/deploy/cloudflare#stores-you-already-have)は、データごとバインドできます。0.9.0 では、そのデータを[デプロイが作るストアにコピーするか、Service Binding を通して使います](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database)。

## Vercel から Cloudflare へ

Upwind を使うと、Vercel で動いている Next.js アプリを、アプリ自身の `next build` のまま Cloudflare Workers へ移せます。得られるものは 2 つあります。

- **安く始められ、データ転送は課金されません。** Upwind のデプロイ先である [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) は、アカウント全体で月 5 ドルからです。[Vercel Pro](https://vercel.com/docs/plans/pro-plan) は月 20 ドルからで、有料シートを 1 つ追加するごとに月 20 ドルかかり、プランに含まれる量を超えたデータ転送も課金されます。
- **より多くの拠点から配信できます。** Cloudflare のネットワークは [330 を超える都市](https://www.cloudflare.com/network/)にあります。Vercel の CDN は [94 都市](https://vercel.com/docs/regions)です。

[1 つのプロジェクトを両方にデプロイできる](/docs/get-started/existing-app#deploy-on-vercel-too)ので、ドメインを切り替えるまでサイトは Vercel で動かし続けられます。料金と都市数は 2026-12-25 時点のものです。

## 項目ごとの比較

|                          | Upwind 0.9.0                                                                                                         | OpenNext（`@opennextjs/cloudflare` 1.21.2）                                                                                              | vinext 1.4.9                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **ビルド**               | アプリの `next build`                                                                                                | アプリの `next build` と、その後の変換                                                                                                   | Vite。`next` のインストールは必須ではありません                                                                        |
| **Next.js との接続**     | Adapter API                                                                                                          | standalone 出力                                                                                                                          | API を独自に実装                                                                                                       |
| **Next.js のバージョン** | `>=16.2.0 <17`                                                                                                       | `>=15.5.31 <16` または `>=16.5.2`                                                                                                        | 16 系が対象                                                                                                            |
| **バンドラー**           | Turbopack。サーバーでレンダリングするルートの webpack は実験的                                                       | アプリの `next build` のもの                                                                                                             | Vite 8                                                                                                                 |
| **Cache Components**     | 対応。[実行できるサンプル](/docs/deploy/cache-components)があります                                                  | ビルド時に「not fully supported on Cloudflare yet」と警告します。一方、Cloudflare のガイドは PPR と `"use cache"` を対応済みとしています | 未完成。README に `"use cache"` は「partially implemented」とあります                                                  |
| **コードでのストレージ** | `upwind deploy` が作る D1、KV、R2 を `@stayingupwind/sdk` で使います                                                 | `getCloudflareContext()`                                                                                                                 | `import { env } from 'cloudflare:workers'`                                                                             |
| **既存の KV、R2、D1**    | コピーするか、Service Binding を通して使います。:badge[次のリリース]{tone="next"} `deploy.bindings` でバインドします | Wrangler の設定でバインドします                                                                                                          | Cloudflare の設定でバインドします                                                                                      |
| **実行環境**             | Cloudflare Workers、Node.js、バンドルを受け取るホスト                                                                | Cloudflare Workers。ほかのプラットフォームには別の OpenNext アダプターがあります                                                         | Cloudflare Workers と Node.js。そのほかは Nitro 経由                                                                   |
| **開発元**               | Arkor                                                                                                                | OpenNext プロジェクト                                                                                                                    | Cloudflare                                                                                                             |
| **リリース**             | 0.x                                                                                                                  | 1.x                                                                                                                                      | 1.x。[Cloudflare のガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)では「in beta」 |
| **ライセンス**           | MIT または Apache-2.0                                                                                                | MIT                                                                                                                                      | MIT                                                                                                                    |

## 測定結果

### Next.js 自身のテスト

**Upwind の失敗は 0 件でした。** Next.js には、デプロイしたアプリのビルドと動作が正しいかを細部まで調べるテストスイートがあります。2026-12-25 と 2026-12-26 に、Next.js 16.5.3 のスイートを 3 つすべてで実行しました。テストファイルは 1,288 個で、Next.js 自身がデプロイ環境ではスキップするものを除くと 4,905 ケースです。

| ケースの結果       | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ------------------ | ------------ | --------------- | ------------ |
| 成功               | 4,786        | 3,715           | 3,674        |
| 失敗               | 0            | 1,109           | 1,147 ¹      |
| どちらにも数えない | 119          | 81              | 84           |

- ¹ このうち 1 件は私たちの設定が原因で、修正後は成功しています。

Upwind ではこのスイートを毎晩実行し、見つかった問題を修正しています。ほかの 2 つの失敗には、Cache Components とプリフェッチに関するものが多くあります。OpenNext では、[まだ対応していない](https://opennext.js.org/cloudflare/get-started) Edge ランタイムに関するものもあります。ツールがビルドまたは配信できなかったアプリでは、そのアプリの全ケースが失敗に含まれます。該当するテストファイルは OpenNext で 108 個、vinext で 38 個です。

**実行方法。** 3 つとも私たちが設定し、Node.js 24 と workerd を使って、各ツールのローカルの実行環境でアプリを配信しました。「どちらにも数えない」は、Vercel のインフラを必要とするケースや、環境またはテスト自体が原因で成功しないケースです。[理由を付けた一覧](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/REVIEWED.md)を公開しています。「成功」には、Next.js がデプロイ環境では失敗すると見込んでいて、実際には通ったケースを含みます（Upwind 10 件、OpenNext 6 件、vinext 7 件）。実行結果は [Upwind](https://github.com/arkorlab/upwind/actions/runs/51968340983)、[OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043)、[vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096) のすべてを公開しています。[実行に使ったツール](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with)はリポジトリーにあります。

### Cache Components

**4 項目すべてに合格したのは、3 つのうち Upwind だけでした。** 2026-12-26 に、Cache Components を使う小さなアプリをビルドし、ローカルで配信した結果です。

| 確認項目                         | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| -------------------------------- | ------------ | --------------- | ------------ |
| 静的シェルが先に届く             | 合格         | 合格 ²          | 不合格 ³     |
| 動的な内容がストリーミングされる | 合格         | 合格 ²          | 合格         |
| `"use cache"` が保持される       | 合格         | 合格 ²          | 合格         |
| タグによる再検証                 | 合格         | 不合格          | 合格         |

- ² `next.config` に `experimental.maxPostponedStateSize: '25mb'` を設定した結果です。設定しないと 4 項目すべてが不合格でした。
- ³ vinext はシェルをビルド時ではなくリクエスト時にレンダリングします。

### ビルド時間とアップロードサイズ

**Upwind のビルドは、OpenNext の 3 分の 1、vinext の 3 分の 2 の時間で終わりました。** 2026-12-26 に 1 台の Linux マシンで、Cache Components を使わない小さなアプリをビルドした、5 回の中央値です。このアプリでは 3 つともすべての確認に合格しました。

| ツール                         | クリーンビルド | 1 ファイル変更後 | メモリーのピーク | アップロードする Worker のモジュール |
| ------------------------------ | -------------- | ---------------- | ---------------- | ------------------------------------ |
| `next build`（アダプターなし） | 2.0 秒         | 0.7 秒           | 574 MiB          | なし                                 |
| Upwind 0.9.0                   | 2.9 秒         | 1.7 秒           | 861 MiB          | 5.66 MiB                             |
| vinext 1.4.9                   | 4.4 秒         | 3.1 秒           | 1,069 MiB        | 3.28 MiB                             |
| OpenNext 1.21.2 ⁴              | 9.0 秒         | 7.7 秒           | 1,253 MiB        | 6.28 MiB（minify すると 4.30 MiB）   |

- ⁴ Worker を作る Wrangler の工程（1.2 秒）を含みます。

計測方法とすべての範囲、手元で実行する方法は[レポート全文](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.ja.md)にあります。

## 現在の構成を残したまま Upwind を試す

`upwind try` は、アプリが Upwind で動くかどうかを答えます。一時的なコピーをビルドして確認し、アプリは変更しません。

```sh
npx upwind@latest try
```

現在ほかの 2 つを使っている場合は、[OpenNext から移行する](/docs/get-started/from-opennext)か [vinext から移行する](/docs/get-started/from-vinext)をご覧ください。Vercel を使っている場合は、試している間も同じリポジトリーから [Vercel へのデプロイを続けられます](/docs/deploy/vercel)。

:::prompt{title="このアプリに合う方法を比べる" description="Next.js アプリのコーディングエージェントに貼り付けてください。アプリを調べ、一時的なコピーを Upwind で試し、何も変更せずに候補を 1 つ推薦します。"}
この Next.js アプリを Cloudflare Workers で動かす方法として、Upwind、OpenNext（`@opennextjs/cloudflare`）、vinext のどれが最も合うかを教えてください。アプリのファイルの変更、アプリへのインストール、デプロイはしないでください。

1. インストール済みの Next.js のバージョン、ビルドに使うバンドラー、`cacheComponents` の有無、Cloudflare の各バインディングと、それが既存のリソースを指しているか、現在のデプロイ先を調べてください。
2. インストール済みの Next.js が 16.2 以降の 16 系なら、アプリのディレクトリーで `npx upwind@latest try` を実行してください。一時的なコピーをビルドして確認するもので、アプリは変更しません。出力を控えておいてください。
3. https://upwind.surf/docs/resources/comparison.ja.md で、3 つそれぞれの Next.js 自身のデプロイ用テスト、Cache Components の確認、ビルド時間の結果を読んでください。このアプリに必要なバージョンと機能への対応は、各プロジェクト自身の最新ドキュメントで確認してください。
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
