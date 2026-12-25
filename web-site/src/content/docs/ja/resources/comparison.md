---
title: Upwind、OpenNext、vinext の比較
description: Next.js を Cloudflare Workers で動かす 3 つの方法を、Vercel や `next start` も含めて比べます。ビルドの仕組み、対応する Next.js、Cache Components、バインディング、テスト結果、ビルド時間と、選び方を説明します。
sidebar: OpenNext・vinext との比較
---

3 つはいずれも、Next.js アプリを Cloudflare Workers で動かします。違うのは、何がビルドを行うかです。

- **Upwind** はアプリ自身の `next build` を実行し、その出力を Next.js の Adapter API から受け取ります。
- **OpenNext** はアプリ自身の `next build` を実行し、その後で standalone 出力を Workers 用に変換します。
- **vinext** は `next build` を実行しません。Next.js の API を Vite 上で再実装しています。

Upwind は私たちが開発しています。ほかのプロジェクトについては、2026-12-24 時点の各プロジェクトのパッケージと公式ドキュメント（[出典](#sources)）に基づいています。

## どれを選ぶか

| 状況                                                                                          | 最初の候補                                                                            |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `next build` を維持したまま、Workers で Cache Components を使いたい                           | Upwind                                                                                |
| Next.js 自身のデプロイ用テストで、失敗が最も少ないツールを使いたい                            | Upwind。[テスト結果](#nextjss-own-tests)                                              |
| Vercel を使っていて、費用を抑えたい、または拠点の多い Cloudflare のネットワークから配信したい | Upwind。[移行で得られること](#from-vercel-to-cloudflare)                              |
| `next build` を維持したまま、Workers でも自前の Node.js サーバーでも動かしたい                | Upwind。[Node.js 向けのターゲット](/docs/deploy/node)                                 |
| 新しいアプリで Cloudflare の推奨に沿いたい。Vite でも問題ない                                 | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |
| Next.js 15 を使っている、または 1.x のリリースが必要                                          | [OpenNext](https://opennext.js.org/cloudflare)                                        |
| Cloudflare アカウントにある既存の KV、R2、D1 を使い続ける必要がある                           | OpenNext または vinext。`upwind deploy` はストアを新しく作ります                      |
| Vercel を使い続けたい                                                                         | Vercel。`next build` をそのまま動かせます                                             |
| Node.js サーバー 1 台で足りる                                                                 | [`next start`](https://nextjs.org/docs/app/getting-started/deploying)                 |

Upwind には Next.js 16.2 以降の 16 系が必要です。

## Vercel から Cloudflare へ

Upwind を使うと、Vercel で動いている Next.js アプリを、アプリ自身の `next build` のまま Cloudflare Workers へ移せます。得られるものは 2 つあります。

- **安く始められ、データ転送は課金されません。** Upwind のデプロイ先である [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) は、アカウント全体で月 5 ドルからです。[Vercel Pro](https://vercel.com/docs/plans/pro-plan) は月 20 ドルからで、有料シートを 1 つ追加するごとに月 20 ドルかかり、プランに含まれる量を超えたデータ転送も課金されます。
- **より多くの拠点から配信できます。** Cloudflare のネットワークは [330 を超える都市](https://www.cloudflare.com/network/)にあります。Vercel の CDN は [94 都市](https://vercel.com/docs/regions)です。

[1 つのプロジェクトを両方にデプロイできる](/docs/get-started/existing-app#deploy-on-vercel-too)ので、ドメインを切り替えるまでサイトは Vercel で動かし続けられます。料金と都市数は 2026-12-25 時点のものです。

## 項目ごとの比較

|                                                                                                                         | Upwind 0.8.0                                                      | OpenNext（`@opennextjs/cloudflare` 1.21.2）                                                                                              | vinext 1.4.9                                                         |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **ビルド**                                                                                                              | アプリの `next build`                                             | アプリの `next build` と、その後の変換                                                                                                   | Vite。`next` のインストールは必須ではありません                      |
| **Next.js との接続**                                                                                                    | Adapter API                                                       | standalone 出力                                                                                                                          | API を独自に実装                                                     |
| **Next.js のバージョン**                                                                                                | `>=16.2.0 <17`                                                    | `>=15.5.31 <16` または `>=16.5.2`                                                                                                        | 16 系が対象                                                          |
| **バンドラー**                                                                                                          | Turbopack。サーバーでレンダリングするルートの webpack は実験的    | アプリの `next build` のもの                                                                                                             | Vite 8                                                               |
| **Cache Components**                                                                                                    | 対応。[確認した内容](/docs/deploy/cache-components)をご覧ください | ビルド時に「not fully supported on Cloudflare yet」と警告します。一方、Cloudflare のガイドは PPR と `"use cache"` を対応済みとしています | 未完成。README に`"use cache"` は「partially implemented」とあります |
| **コードでのバインディング**                                                                                            | D1、KV、R2 は `@stayingupwind/sdk`                                | `getCloudflareContext()`                                                                                                                 | `import { env } from 'cloudflare:workers'`                           |
| **既存の KV、R2、D1**                                                                                                   | 引き継ぎません                                                    | Wrangler の設定でバインドします                                                                                                          | Cloudflare の設定でバインドします                                    |
| **実行環境**                                                                                                            | Cloudflare Workers、Node.js、バンドルを受け取るホスト             | Cloudflare Workers。ほかのプラットフォームには別の OpenNext アダプターがあります                                                         | Cloudflare Workers と Node.js。そのほかは Nitro 経由                 |
| **Next.js の [Verified Adapter](https://nextjs.org/docs/app/getting-started/deploying#verified-adapters) 一覧への掲載** | なし                                                              | なし                                                                                                                                     | なし                                                                 |
| **開発元**                                                                                                              | Arkor                                                             | OpenNext プロジェクト                                                                                                                    | Cloudflare                                                           |
| **リリース**                                                                                                            | 1.0 より前                                                        | 1.x                                                                                                                                      | 1.x                                                                  |
| **ライセンス**                                                                                                          | MIT または Apache-2.0                                             | MIT                                                                                                                                      | MIT                                                                  |

## 測定結果

### Next.js 自身のテスト

**Upwind の失敗は 0 件でした。** 2026-12-25 に、Next.js 16.5.3 のデプロイ用テストスイートを 3 つすべてで実行しました。テストファイルは 1,288 個で、Next.js 自身がデプロイ環境ではスキップするものを除くと 4,905 ケースです。

| ケースの結果       | Upwind | OpenNext 1.21.2 | vinext 1.4.9 |
| ------------------ | ------ | --------------- | ------------ |
| 成功               | 4,785  | 3,715           | 3,674        |
| 失敗               | 0      | 1,109           | 1,147 ¹      |
| どちらにも数えない | 120    | 81              | 84           |

- ¹ このうち 1 件は私たちの設定が原因で、修正後は成功しています。

このスイートは、アプリのビルドと動作が `next build` や Vercel へのデプロイと同じかどうかを細部まで調べます。Upwind では毎晩実行し、見つかった問題を修正しています。ほかの 2 つの失敗には、Cache Components とプリフェッチに関するものが多くあります。OpenNext では、[まだ対応していない](https://opennext.js.org/cloudflare/get-started) Edge ランタイムに関するものもあります。ツールがビルドまたは配信できなかったアプリでは、そのアプリの全ケースが失敗に含まれます。該当するテストファイルは OpenNext で 108 個、vinext で 38 個です。

**実行方法。** 3 つとも私たちが設定し、Node.js 24 と workerd を使って、各ツールのローカルの実行環境でアプリを配信しました。「どちらにも数えない」は、Vercel のインフラを必要とするケースや、環境またはテスト自体が原因で成功しないケースです。[理由を付けた一覧](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/REVIEWED.md)を公開しています。「成功」には、Next.js がデプロイ環境では失敗すると見込んでいて、実際には通ったケースを含みます（Upwind 10 件、OpenNext 6 件、vinext 7 件）。実行結果は [Upwind](https://github.com/arkorlab/upwind/actions/runs/51758240320)（0.8.1 より後のソース [`96e79f1`](https://github.com/arkorlab/upwind/commit/96e79f1c) からビルド）、[OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043)、[vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096) のすべてを公開しています。[実行に使ったツール](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with)はリポジトリーにあります。

### Cache Components

**4 項目すべてを通過したのは、3 つのうち Upwind だけでした。** 2026-12-23 に、Cache Components を使う小さなアプリをビルドし、ローカルで配信した結果です。

| 確認項目                         | Upwind 0.7.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| -------------------------------- | ------------ | --------------- | ------------ |
| 静的シェルが先に届く             | 通過         | 通過 ²          | 失敗 ³       |
| 動的な内容がストリーミングされる | 通過         | 通過 ²          | 通過         |
| `"use cache"` が保持される       | 通過         | 通過 ²          | 通過         |
| タグによる再検証                 | 通過         | 失敗            | 通過         |

- ² `next.config` に `experimental.maxPostponedStateSize: '25mb'` を設定した結果です。設定しないと 4 項目すべてに失敗しました。
- ³ vinext はシェルをビルド時ではなくリクエスト時にレンダリングします。

### ビルド時間とアップロードサイズ

**Upwind のビルドは、OpenNext の約 3 分の 1 の時間で終わりました。** 2026-12-23 に 1 台の Linux マシンで、Cache Components を使わない小さなアプリをクリーンな状態からビルドした、5 回の中央値です。このアプリでは 3 つともすべての確認項目を通過しました。

| ツール                         | クリーンビルド | アップロードする Worker のモジュール |
| ------------------------------ | -------------- | ------------------------------------ |
| `next build`（アダプターなし） | 3.3 秒         | なし                                 |
| Upwind ⁴                       | 5.2 秒         | 5.65 MiB                             |
| vinext 1.4.9                   | 6.7 秒         | 3.28 MiB                             |
| OpenNext 1.21.2                | 14.5 秒 ⁵      | 6.28 MiB（minify すると 4.30 MiB）   |

- ⁴ 0.8.0 でリリースした変更 [#801](https://github.com/arkorlab/upwind/pull/801) からビルドしたものです。Upwind 0.7.0 は 12.1 秒、6.83 MiB でした。
- ⁵ Worker を作る Wrangler の工程（1.9 秒）を含みます。

方法、結果のばらつき、結果が当てはまる範囲は[レポート全文](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.ja.md)にあります。

## 現在の構成を残したまま Upwind を試す

`upwind migrate --dry-run` は、アプリのどこが変わるかを報告します。アプリのファイルは変更しません。

```sh
npx upwind@latest migrate --dry-run
```

現在 OpenNext を使っている場合は [OpenNext から移行する](/docs/get-started/from-opennext)をご覧ください。Vercel を使っている場合は、試している間も同じリポジトリーから [Vercel へのデプロイを続けられます](/docs/deploy/vercel)。

:::prompt{title="このアプリに合う方法を比べる" description="Next.js アプリのコーディングエージェントに貼り付けてください。アプリを調べ、何も変更せずに候補を 1 つ推薦します。"}
この Next.js アプリを Cloudflare Workers で動かす方法として、OpenNext（`@opennextjs/cloudflare`）、vinext、Upwind のどれが最も合うか、または現在のホスティングを続けるべきかを教えてください。調査だけを行い、変更、インストール、デプロイはしないでください。

1. インストール済みの Next.js のバージョン、ビルドに使うバンドラー、`cacheComponents` の有無、Cloudflare の各バインディングと、それが既存のリソースを指しているか、現在のデプロイ先を調べてください。
2. このアプリに必要なバージョンと機能への対応を、各ツール自身の最新ドキュメントで確認してください。あるプロジェクトによる別のプロジェクトの説明だけに頼らないでください。
3. このアプリを動かせない選択肢を、理由とともに除外してください。Upwind には Next.js 16.2 以降の 16 系が必要です。また、1.0 より前であり、既存の KV、R2、D1 は引き継ぎません。
4. 1 つを推薦し、理由、最大のリスク、最初に手元で試すコマンドを示してください。現状のままが最善なら、そう伝えてください。

ツールについて述べることには、すべて出典のリンクを付けてください。
:::

## 出典

- OpenNext: [`@opennextjs/cloudflare` パッケージ](https://www.npmjs.com/package/@opennextjs/cloudflare)（`peerDependencies` と、ビルド時に表示される警告）、[Cloudflare の OpenNext ガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/)
- vinext: [`vinext` パッケージの README](https://www.npmjs.com/package/vinext)、[Cloudflare の Next.js ガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- Next.js: [Deploying](https://nextjs.org/docs/app/getting-started/deploying)
- Vercel: [Pro プラン](https://vercel.com/docs/plans/pro-plan)、[リージョン](https://vercel.com/docs/regions)
- Cloudflare: [Workers の料金](https://developers.cloudflare.com/workers/platform/pricing/)、[ネットワーク](https://www.cloudflare.com/network/)
- Upwind: [Next.js の対応状況](/docs/concepts/nextjs-support)、[リリース状況](/docs/resources/release-status)

情報が古い場合は、[Issue でお知らせください](https://github.com/arkorlab/upwind/issues/new)。
