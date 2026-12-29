---
title: Upwind・OpenNext・vinext の比較
description: Next.js を Cloudflare Workers で動かす 3 つの方法を、何がビルドを行うか、Cache Components の動作、ビルド時間で比べます。Vercel から移ると何が良くなるかと、選び方も説明します。
sidebar: OpenNext・vinext との比較
---

3 つはいずれも、Next.js アプリを Cloudflare Workers で動かします。違いは、何がビルドを行うかにあります。

- **Upwind** はアプリ自身の `next build` を実行し、その出力を Next.js の Adapter API から受け取ります。
- **OpenNext** はアプリ自身の `next build` を実行し、その後で standalone 出力を Workers 用に変換します。
- **vinext** は `next build` を実行しません。Next.js の API を Vite 上で再実装しています。

**Next.js 自身のデプロイ用テストで 3 つを比べた件数と、それに基づく順位は取り下げました。** [何が誤っていたか](#nextjss-own-tests)

Upwind は私たちが開発しています。ほかのプロジェクトについては、2026-12-26 時点の各プロジェクトのパッケージと公式ドキュメント（[出典](#sources)）に基づいています。

## OpenNext と vinext のどちらを選ぶか

この 2 つで比べると、OpenNext はアプリ自身の `next build` を使い続けられ、Next.js 15 にも対応しています。vinext は `next build` を Vite 上の独自実装に置き換えます。[計測した 1 つの小さなアプリ](#build-time-and-upload-size)では、vinext のビルドは半分の時間で終わり、アップロードも小さくなりました。

**Upwind なら、どちらかの長所を諦めずに済みます。** OpenNext と同じくアプリ自身の `next build` を使い、同じアプリを vinext より速くビルドしました。Next.js 16.2 以降のアプリなら、[`upwind try`](#try-upwind-beside-what-you-have) で動くかどうかを確かめられます。

## どれを選ぶか

| 状況                                                                                          | 最初の候補                                                                                                  |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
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
| **Cache Components**     | 対応。[実行できるサンプル](/docs/deploy/cache-components)があります  | ビルド時に「not fully supported on Cloudflare yet」と警告します。一方、Cloudflare のガイドは PPR と `"use cache"` を対応済みとしています | 未完成。README に `"use cache"` は「partially implemented」とあります                                                  |
| **コードでのストレージ** | `upwind deploy` が作る D1、KV、R2 を `@stayingupwind/sdk` で使います | `getCloudflareContext()`                                                                                                                 | `import { env } from 'cloudflare:workers'`                                                                             |
| **既存の KV、R2、D1**    | `deploy.bindings` でバインドします                                   | Wrangler の設定でバインドします                                                                                                          | Cloudflare の設定でバインドします                                                                                      |
| **実行環境**             | Cloudflare Workers、Node.js、バンドルを受け取るホスト                | Cloudflare Workers。ほかのプラットフォームには別の OpenNext アダプターがあります                                                         | Cloudflare Workers と Node.js。そのほかは Nitro 経由                                                                   |
| **開発元**               | Arkor                                                                | OpenNext プロジェクト                                                                                                                    | Cloudflare                                                                                                             |
| **リリース**             | 0.x                                                                  | 1.x                                                                                                                                      | 1.x。[Cloudflare のガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)では「in beta」 |
| **ライセンス**           | MIT または Apache-2.0                                                | MIT                                                                                                                                      | MIT                                                                                                                    |

## 測定結果

### Next.js 自身のテスト

**ここに掲載していた結果は、2026-12-29 に取り下げました。** Next.js には、デプロイしたアプリのビルドと動作が正しいかを細部まで調べるテストスイートがあります。私たちは Next.js 16.5.3 のスイートを、3 つそれぞれのローカルのプレビューで実行し、成功と失敗の件数を公開していました。しかしこの件数は、3 つの順位の根拠にも、「Upwind は 1 件も失敗しない」という説明の根拠にもなりません。

- **OpenNext と vinext の失敗には、私たちの設定が原因のものがありました。** このページで説明していたのは vinext の 1 件だけでしたが、実際にはほかにもあり、OpenNext にもありました。
- **Upwind が失敗したケースを、成功に数えていました。** `/_error` へのリクエストに、`next start` は 404 を、Upwind は 200 を返します。Next.js はこのケースを「アダプターでは失敗するはず」と指定しているため、Upwind の誤った応答が成功に、ほかの 2 つの正しい応答が失敗になっていました。
- **集計から外す基準が偏っていました。** 外す理由は、Upwind の失敗をもとに書いたものでした。Upwind で外した 119 件のうち 34 件を OpenNext の失敗に、34 件を vinext の失敗に数えていました。
- **失敗したケースの数は、不具合の数ではありません。** ツールがビルドまたは配信できなかったアプリでは、何を調べるケースかにかかわらず、多くのケースがまとめて失敗していました。

実行記録、誤りの内容、まだ確認できていないことは、[取り下げた結果の記録](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/CORRECTIONS.md)（英語）にあります。3 つの設定と集計方法を確認できたら、あらためて結果を掲載します。

Upwind では今もこのスイートを[毎晩実行し](https://github.com/arkorlab/upwind/actions/workflows/deploy-tests.yaml)、見つかった問題を修正しています。

### Cache Components

**静的シェルが先に届き、残りがストリーミングされる点は、3 つとも同じでした。** 違いは、シェルをいつ作るかと、タグでシェルを更新できるかです。2026-12-29 に、Cache Components を使う小さなアプリをビルドし、ローカルで配信した結果です。

| 確認したこと                                   | Upwind 0.10.0 | OpenNext 1.21.2 ¹ | vinext 1.4.9 |
| ---------------------------------------------- | ------------- | ----------------- | ------------ |
| シェルが動的な内容より先に届く                 | はい          | はい              | はい         |
| シェルをビルド時に作る                         | はい          | はい              | いいえ ²     |
| 動的な内容がストリーミングされる               | はい          | はい              | はい         |
| `"use cache"` のエントリーが再利用される       | はい          | はい              | はい         |
| リクエスト時に読むエントリーがタグで更新される | はい          | はい              | はい         |
| シェルに含まれるエントリーがタグで更新される   | はい          | いいえ ³          | はい         |

- ¹ `next.config` に `experimental.maxPostponedStateSize: '25mb'` を設定した結果です。設定しないと、動的な部分が届きませんでした。
- ² vinext のシェルは実行中の Worker が作り、シェルに含まれるキャッシュのエントリーを保存します。
- ³ `revalidateTag(tag, 'max')` では、20 秒後も古いシェルが返りました。`{ expire: 0 }` では、ページが 500 を返しました。

`next start` では 6 項目すべてが「はい」です。シェルを更新できたものの中では Upwind が最も遅く、`revalidateTag(tag, 'max')` のあと、`next start` と vinext の 0.3 秒に対して 1.3 秒かかりました。

1 台のマシンで 1 つのページを調べた結果で、Cache Components 全体の採点ではありません。デプロイ先では、無効化がほかの拠点にも伝わる必要がありますが、その計測はしていません。時刻の記録、Upwind 0.9.0 での結果、手元で実行する方法は[レポート](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.ja.md#cache-components-の再計測)にあります。

**2026-12-29 の訂正：** このページでは以前、4 つの確認として数え、vinext では静的シェルが先に届かないと説明していました。実際には、シェルは 12 ms で、動的な部分は 409 ms と 1,609 ms で届いています。この確認では、シェルをビルド時に作ることも条件にしていました。

### ビルド時間とアップロードサイズ

**Upwind のビルドは、OpenNext の 3 分の 1、vinext の 3 分の 2 の時間で終わりました。** 2026-12-26 に 1 台の Linux マシンで、Cache Components を使わない小さなアプリをビルドした、5 回の中央値です。このアプリでは 3 つともすべての確認に合格しました。

| ツール                         | クリーンビルド | 1 ファイル変更後 | メモリーのピーク | アップロードする Worker のモジュール |
| ------------------------------ | -------------- | ---------------- | ---------------- | ------------------------------------ |
| `next build`（アダプターなし） | 2.0 秒         | 0.7 秒           | 574 MiB          | なし                                 |
| Upwind 0.9.0                   | 2.9 秒         | 1.7 秒           | 861 MiB          | 5.66 MiB                             |
| vinext 1.4.9                   | 4.4 秒         | 3.1 秒           | 1,069 MiB        | 3.28 MiB                             |
| OpenNext 1.21.2 ³              | 9.0 秒         | 7.7 秒           | 1,253 MiB        | 6.28 MiB（minify すると 4.30 MiB）   |

- ³ Worker を作る Wrangler の工程（1.2 秒）を含みます。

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
3. https://upwind.surf/docs/resources/comparison.ja.md で、3 つの違い、Cache Components の動作、ビルド時間を読んでください。このアプリに必要なバージョンと機能への対応は、各プロジェクト自身の最新ドキュメントで確認してください。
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
