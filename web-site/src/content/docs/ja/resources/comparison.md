---
title: Upwind、OpenNext、vinext の比較
description: Next.js を Cloudflare Workers で動かす 3 つの方法を、Next.js 自身のデプロイ用テスト、Cache Components の確認、ビルド時間の結果で比べます。Vercel から移ると何が良くなるかと、選び方も説明します。
sidebar: OpenNext・vinext との比較
---

3 つはいずれも、Next.js アプリを Cloudflare Workers で動かします。**Next.js 自身のデプロイ用テストの結果が `next start` に最も近いのは、3 つのうち Upwind です。** `next start` が合格する 4,778 件のうち、失敗は 20 件でした。Upwind は私たちが開発していて、このテストを使って改良しています。

|                                                                                                                               | Upwind    | OpenNext 1.21.2 | vinext 1.4.9 |
| ----------------------------------------------------------------------------------------------------------------------------- | --------- | --------------- | ------------ |
| [Next.js 自身のデプロイ用テスト](#nextjss-own-tests) 4,778 件のうち、失敗                                                     | **20 件** | 948 件          | 1,109 件     |
| … そのうち、ツールが未対応または未完成と明記している機能で止まったもの                                                        | 4 件      | 544 件          | 489 件       |
| [Cache Components](#cache-components)：静的シェルをビルド時に作る                                                             | できる    | できる          | できない     |
| [Cache Components](#cache-components)：プリレンダリングしたページをタグで更新する                                             | できる    | できない        | できる       |
| 5 つのアプリの[クリーンビルド](#build-time-and-upload-size)にかかる時間。3 つともプリレンダリングあり、Upwind を 1 とした倍率 | 1         | 2.3〜3.3        | 1.1〜1.5     |

この違いは、何がビルドを行うかから生まれます。

- **Upwind** はアプリ自身の `next build` を実行し、その出力を Next.js の Adapter API から受け取ります。
- **OpenNext** はアプリ自身の `next build` を実行し、その後で standalone 出力を Workers 用に変換します。
- **vinext** は `next build` を実行しません。Next.js の API を Vite 上で再実装しています。

ほかのプロジェクトについては、2026-12-26 時点の各プロジェクトのパッケージと公式ドキュメント（[出典](#sources)）に基づいています。

## どれを選ぶか

| 状況                                                                                          | 最初の候補                                                                                                  |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| アプリを Workers でも Next.js と同じように動かしたい                                          | Upwind。[Next.js 自身のテストで失敗が最も少ない](#nextjss-own-tests)                                        |
| Cache Components を使っている、または使う予定がある                                           | Upwind。[シェルをビルド時に作り、タグで更新できます](#cache-components)                                     |
| Vercel を使っていて、費用を抑えたい、または拠点の多い Cloudflare のネットワークから配信したい | Upwind。[移行で得られること](#from-vercel-to-cloudflare)                                                    |
| 1 つのアプリを、Workers でも自前の Node.js サーバーでも動かしたい                             | Upwind。[Node.js 向けのターゲット](/docs/deploy/node)                                                       |
| Next.js 15 を使っていて、まだアップグレードできない                                           | [OpenNext](https://opennext.js.org/cloudflare)                                                              |
| `next build` ではなく Vite でビルドしたい、またはアップロードする Worker を小さくしたい       | Cloudflare が推奨する [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |

Upwind は Next.js 16.2 以降の 16 系に対応しています。KV、R2、D1 にすでにあるデータは、[デプロイが作るストアにコピーするか、Service Binding を通して使います](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database)。

## Vercel から Cloudflare へ

Upwind を使うと、Vercel で動いている Next.js アプリを、アプリ自身の `next build` のまま Cloudflare Workers へ移せます。得られるものは 2 つあります。

- **安く始められ、データ転送は課金されません。** Upwind のデプロイ先である [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) は、アカウント全体で月 5 ドルからです。[Vercel Pro](https://vercel.com/docs/plans/pro-plan) は月 20 ドルからで、有料シートを 1 つ追加するごとに月 20 ドルかかり、プランに含まれる量を超えたデータ転送も課金されます。
- **より多くの拠点から配信できます。** Cloudflare のネットワークは [330 を超える都市](https://www.cloudflare.com/network/)にあります。Vercel の CDN は [94 都市](https://vercel.com/docs/regions)です。

[1 つのプロジェクトを両方にデプロイできる](/docs/get-started/existing-app#deploy-on-vercel-too)ので、ドメインを切り替えるまでサイトは Vercel で動かし続けられます。料金と都市数は 2026-12-25 時点のものです。

## 項目ごとの比較

|                          | Upwind 0.9.0                                                         | OpenNext（`@opennextjs/cloudflare` 1.21.2）                                                                                              | vinext 1.4.9                                                                                                           |
| ------------------------ | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **ビルド**               | アプリの `next build`                                                | アプリの `next build` と、その後の変換                                                                                                   | Vite。`next` のインストールは必須ではありません                                                                        |
| **Next.js との接続**     | Adapter API                                                          | standalone 出力                                                                                                                          | API を独自に実装                                                                                                       |
| **Next.js のバージョン** | `>=16.2.0 <17`                                                       | `>=15.5.31 <16` または `>=16.5.2`                                                                                                        | 16 系が対象                                                                                                            |
| **バンドラー**           | Turbopack。サーバーでレンダリングするルートの webpack は実験的       | アプリの `next build` のもの                                                                                                             | Vite 8                                                                                                                 |
| **Cache Components**     | 対応。[実行できるサンプル](/docs/deploy/cache-components)があります  | ビルド時に「not fully supported on Cloudflare yet」と警告します。一方、Cloudflare のガイドは PPR と `"use cache"` を対応済みとしています | 未完成。README に `"use cache"` は「partially implemented」とあります                                                  |
| **コードでのストレージ** | `upwind deploy` が作る D1、KV、R2 を `@stayingupwind/sdk` で使います | `getCloudflareContext()`                                                                                                                 | `import { env } from 'cloudflare:workers'`                                                                             |
| **既存の KV、R2、D1**    | コピーするか、Service Binding を通して使います                       | Wrangler の設定でバインドします                                                                                                          | Cloudflare の設定でバインドします                                                                                      |
| **実行環境**             | Cloudflare Workers、Node.js、バンドルを受け取るホスト                | Cloudflare Workers。ほかのプラットフォームには別の OpenNext アダプターがあります                                                         | Cloudflare Workers と Node.js。そのほかは Nitro 経由                                                                   |
| **開発元**               | Arkor                                                                | OpenNext プロジェクト                                                                                                                    | Cloudflare                                                                                                             |
| **リリース**             | 0.x                                                                  | 1.x                                                                                                                                      | 1.x。[Cloudflare のガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)では「in beta」 |
| **ライセンス**           | MIT または Apache-2.0                                                | MIT                                                                                                                                      | MIT                                                                                                                    |

## 測定結果

### Next.js 自身のテスト

**4,778 件のうち、失敗は Upwind が 20 件、OpenNext が 948 件、vinext が 1,109 件でした。** Next.js には、デプロイしたアプリのビルドと動作が正しいかを細部まで調べるテストスイートがあります。2026-12-27 に、Next.js 16.5.3 のスイートを 3 つすべてと、アダプターを使わない `next build` と `next start` で実行しました。`next start` が合格したケースだけを、3 つすべてについて数えています。

| ケース                                                                     | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| -------------------------------------------------------------------------- | ------------ | --------------- | ------------ |
| 成功                                                                       | 4,758        | 3,830           | 3,669        |
| 失敗                                                                       | 20           | 948             | 1,109        |
| … ツールが未対応または未完成と明記している機能で止まったもの ¹             | 4            | 544             | 489          |
| … Next.js の内部を調べるもの、またはローカル環境に足りない機能によるもの ² | 12           | 27              | 164          |
| … そのほか                                                                 | 4            | 377             | 456          |
| 失敗を含むテストファイル（958 個のうち）                                   | 6            | 165             | 319          |

- ¹ Upwind はネイティブアドオン、OpenNext は [Edge ランタイム](https://opennext.js.org/cloudflare/get-started)です。OpenNext では Edge のルートが 1 つあるとアプリ全体をビルドできません。そのため、このうち 394 件は別の機能を調べるケースで、その 293 件は、ルートを Node.js で動かせば合格します。vinext は部分的なシェルやセグメント単位のプリフェッチなど、README が挙げている未完成の機能です。
- ² `next build` の出力の文言、非公開のヘッダー、Cloudflare のネットワークが行う圧縮などです。EXIF が壊れた画像も含みます。Cloudflare Images のローカルでの代替は、3 つのどれで使ってもこの画像で応答しなくなります。Next.js は先に EXIF を取り除きます。Cloudflare 上では試していません。どのケースが当てはまるかは私たちが判断しました。

**結果は、実行のたびに少し変わります。** 結果が安定しないケースを含むファイルを、さらに 5 回実行しました。その結果を使うと、失敗は Upwind が 20〜22 件、OpenNext が 946〜948 件、vinext が 1,106〜1,109 件になります。表に載せた計測は、Upwind の失敗が最も少なく、ほかの 2 つの失敗が最も多い回です。

**この数字からは分からないこと。** すべて Node.js 24 と workerd を使い、各ツールのローカルの実行環境で動かしました。Cloudflare へのデプロイはしていません。3 つすべてをデプロイして実行したのは 2026-12-25 の 1 回だけで、Upwind 0.8.1 と以前の数え方による失敗は、Upwind が 307 件、OpenNext が 1,338 件、vinext が 1,307 件でした（[実行記録](https://github.com/arkorlab/upwind/actions/runs/51728524661)）。私たちは毎晩このスイートを実行しながら Upwind を改良していますが、ほかの 2 つのプロジェクトが優先していることは別にあります。ほかの 2 つを比べると、すべてのケースが合格したテストファイルは OpenNext のほうが多くなっています（958 個のうち 793 個と 639 個）。ケース数の差は、少数の大きなファイルに左右されます。

**訂正。** このページは 2026-12-27 まで、失敗を Upwind 0 件、OpenNext 1,109 件、vinext 1,147 件としていました。Upwind の失敗のうち理由を説明できるものを集計から除いていて、一部のテストではほかの 2 つの設定も誤っていました。誤りの内容、公開している実行結果、すべての失敗と、分かっている範囲の原因は[監査の記録](https://github.com/arkorlab/upwind/tree/main/benchmarks/compatibility-audit)（英語）にあります。[実行に使ったツール](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with)はリポジトリーにあります。

### Cache Components

**3 つとも、静的シェルを先に送り、残りをストリーミングします。OpenNext はプリレンダリングしたページをタグで更新できず、vinext はシェルをビルド時に作りません。** 2026-12-27 に、Cache Components を使う小さなアプリをビルドし、ローカルで配信した結果です。

| 動作                                         | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| -------------------------------------------- | ------------ | --------------- | ------------ |
| 静的シェルを動的な内容より先に送る           | できる       | できる ³        | できる       |
| 静的シェルをビルド時に作る                   | できる       | できる          | できない ⁴   |
| 動的な内容をストリーミングする               | できる       | できる ³        | できる       |
| `"use cache"` の内容を再利用する             | できる       | できる ³        | できる       |
| リクエスト時に読むデータを、タグで更新する   | できる       | できる ³        | できる       |
| プリレンダリングしたページを、タグで更新する | できる       | できない ⁵      | できる       |

- ³ OpenNext のドキュメントにはない `experimental.maxPostponedStateSize: '25mb'` を `next.config` に設定した結果です。設定しないと、HTML にはシェルのあとの動的な内容が含まれません。上のテストは、設定せずに実行しました。
- ⁴ vinext は最初のリクエストでシェルを作り、その中のキャッシュを再利用します。
- ⁵ 2026-12-27 の時点でオープン中の[プルリクエスト](https://github.com/opennextjs/opennextjs-cloudflare/pull/1318)を使うと更新できます。

これは 1 つのアプリでの 6 つの動作で、Cache Components のすべてではありません。

### ビルド時間とアップロードサイズ

**3 つともプリレンダリングする条件で 5 つのアプリをビルドすると、Upwind に対して OpenNext は 2.3〜3.3 倍、vinext は 1.1〜1.5 倍の時間がかかりました。** 差が最も大きいのは、次の表の最も小さなアプリです。Cache Components は使わず、2026-12-27 に 1 台の Linux マシンで 10 回ビルドした中央値です。3 つともすべての確認に合格しました。vinext は指定したときだけプリレンダリングするため、有効にする設定を加えています。

| ツール                         | クリーンビルド | 1 ファイル変更後 | メモリーのピーク | アップロードする Worker のモジュール |
| ------------------------------ | -------------- | ---------------- | ---------------- | ------------------------------------ |
| `next build`（アダプターなし） | 3.0 秒         | 1.1 秒           | 564 MiB          | なし                                 |
| Upwind 0.9.0                   | 4.3 秒         | 2.6 秒           | 874 MiB          | 5.66 MiB                             |
| vinext 1.4.9                   | 6.5 秒         | 5.0 秒           | 1,059 MiB        | 3.28 MiB                             |
| OpenNext 1.21.2 ⁶              | 14.1 秒        | 12.2 秒          | 1,264 MiB        | 6.28 MiB（minify すると 4.30 MiB）   |

- ⁶ Worker を作る Wrangler の工程（2.0 秒）を含みます。

**ほかの 4 つのアプリでは、vinext は 1.1〜1.2 倍で、差があるとは言えない範囲です。既定の設定ではプリレンダリングしないため、アプリによっては Upwind より速くなります。** 静的ページが 510 ページあるアプリでは、Upwind の 6.4 秒に対して 4.6 秒でした。

gzip で圧縮したアップロードのサイズは、Upwind が 1.72 MiB で最も大きく、OpenNext は 1.61 MiB、vinext は 1.20 MiB です。

計測方法とすべての範囲、手元で実行する方法は[レポート全文](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.ja.md)にあります。

## 現在の構成を残したまま Upwind を試す

`upwind try` は、アプリが Upwind で動くかどうかを答えます。一時的なコピーをビルドして確認し、アプリは変更しません。

```sh
npx upwind@latest try
```

現在 OpenNext を使っている場合は [OpenNext から移行する](/docs/get-started/from-opennext)をご覧ください。Vercel を使っている場合は、試している間も同じリポジトリーから [Vercel へのデプロイを続けられます](/docs/deploy/vercel)。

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
