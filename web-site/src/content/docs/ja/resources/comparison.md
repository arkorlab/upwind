---
title: Upwind、OpenNext、vinext の比較
description: Next.js を Cloudflare Workers で動かす 3 つの方法を、Next.js 自身のデプロイ用テスト、Cache Components の確認、ビルド時間の結果で比べます。Vercel から移ると何が良くなるかと、選び方も説明します。
sidebar: OpenNext・vinext との比較
---

3 製品をローカルの workerd で検証しました。実行方法が異なるため、結果を読む際には[テストの判定](#nextjss-own-tests)、[キャッシュの観測条件](#cache-components)、[ビルドの計測範囲](#build-time-and-upload-size)をご確認ください。

- **Upwind** はアプリ自身の `next build` を実行し、その出力を Next.js の Adapter API から受け取ります。
- **OpenNext** はアプリ自身の `next build` を実行し、その後で standalone 出力を Workers 用に変換します。
- **vinext** は `next build` を実行しません。Next.js の API を Vite 上で再実装しています。

Upwind は私たちが開発しています。ほかのプロジェクトについては、2026-12-26 時点の各プロジェクトのパッケージと公式ドキュメント（[出典](#sources)）に基づいています。

## どれを選ぶか

| 状況                                                                                          | 最初の候補                                                                                                  |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Vercel を使っていて、費用を抑えたい、または拠点の多い Cloudflare のネットワークから配信したい | Upwind。[移行で得られること](#from-vercel-to-cloudflare)                                                    |
| 1 つのアプリを、Workers でも自前の Node.js サーバーでも動かしたい                             | Upwind。[Node.js 向けのターゲット](/docs/deploy/node)                                                       |
| Next.js 15 を使っていて、まだアップグレードできない                                           | [OpenNext](https://opennext.js.org/cloudflare)                                                              |
| `next build` ではなく Vite でビルドしたい                                                     | Cloudflare が推奨する [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/) |

Upwind は Next.js 16.2 以降の 16 系に対応しています。KV、R2、D1 にすでにあるデータは、[デプロイが作るストアにコピーするか、Service Binding を通して使います](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database)。

## Vercel から Cloudflare へ

Upwind を使うと、Vercel で動いている Next.js アプリを、アプリ自身の `next build` のまま Cloudflare Workers へ移せます。得られるものは 2 つあります。

- **安く始められ、データ転送は課金されません。** Upwind のデプロイ先である [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) は、アカウント全体で月 5 ドルからです。[Vercel Pro](https://vercel.com/docs/plans/pro-plan) は月 20 ドルからで、有料シートを 1 つ追加するごとに月 20 ドルかかり、プランに含まれる量を超えたデータ転送も課金されます。
- **より多くの拠点から配信できます。** Cloudflare のネットワークは [330 を超える都市](https://www.cloudflare.com/network/)にあります。Vercel の CDN は [94 都市](https://vercel.com/docs/regions)です。

[1 つのプロジェクトを両方にデプロイできる](/docs/get-started/existing-app#deploy-on-vercel-too)ので、ドメインを切り替えるまでサイトは Vercel で動かし続けられます。料金と都市数は 2026-12-25 時点のものです。

## 項目ごとの比較

|                          | Upwind 0.9.0                                                                          | OpenNext（`@opennextjs/cloudflare` 1.21.2）                                                                                              | vinext 1.4.9                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **ビルド**               | アプリの `next build`                                                                 | アプリの `next build` と、その後の変換                                                                                                   | Vite。`next` のインストールは必須ではありません                                                                        |
| **Next.js との接続**     | Adapter API                                                                           | standalone 出力                                                                                                                          | API を独自に実装                                                                                                       |
| **Next.js のバージョン** | `>=16.2.0 <17`                                                                        | `>=15.5.31 <16` または `>=16.5.2`                                                                                                        | 16 系が対象                                                                                                            |
| **バンドラー**           | Turbopack。サーバーでレンダリングするルートの webpack は実験的                        | アプリの `next build` のもの                                                                                                             | Vite 8                                                                                                                 |
| **Cache Components**     | [動作確認した例](/docs/deploy/cache-components)。再開用キャッシュの展開上限は 128 MiB | ビルド時に「not fully supported on Cloudflare yet」と警告します。一方、Cloudflare のガイドは PPR と `"use cache"` を対応済みとしています | 未完成。README に `"use cache"` は「partially implemented」とあります                                                  |
| **コードでのストレージ** | `upwind deploy` が作る D1、KV、R2 を `@stayingupwind/sdk` で使います                  | `getCloudflareContext()`                                                                                                                 | `import { env } from 'cloudflare:workers'`                                                                             |
| **既存の KV、R2、D1**    | コピーするか、Service Binding を通して使います                                        | Wrangler の設定でバインドします                                                                                                          | Cloudflare の設定でバインドします                                                                                      |
| **実行環境**             | Cloudflare Workers、Node.js、バンドルを受け取るホスト                                 | Cloudflare Workers。ほかのプラットフォームには別の OpenNext アダプターがあります                                                         | Cloudflare Workers と Node.js。そのほかは Nitro 経由                                                                   |
| **開発元**               | Arkor                                                                                 | OpenNext プロジェクト                                                                                                                    | Cloudflare                                                                                                             |
| **リリース**             | 0.x                                                                                   | 1.x                                                                                                                                      | 1.x。[Cloudflare のガイド](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)では「in beta」 |
| **ライセンス**           | MIT または Apache-2.0                                                                 | MIT                                                                                                                                      | MIT                                                                                                                    |

## 測定結果

### Next.js 自身のテスト

2026-12-27 に Next.js 16.5.3 を Node 24.24.0 と[修正後の共通ハーネス](https://github.com/arkorlab/upwind/commit/17267acfeb73877ad9fbe8416f14d63c8ca59eaa)で再計測しました。3 製品で pending を除く同じ 4,905 件を登録し、Form の同期処理も共通にしました。ローカル workerd は Upwind で 1.20261208.1、他 2 製品で 1.20261217.1 です。表の生の Jest 判定だけから互換性の順位は判断できません。

| Jest    | Upwind 0.9.0 | OpenNext 1.21.2 | vinext 1.4.9 |
| ------- | -----------: | --------------: | -----------: |
| passed  |        4,777 |           3,766 |        3,707 |
| failed  |          128 |           1,139 |        1,198 |
| pending |        6,161 |           6,161 |        6,161 |

[Upwind](https://github.com/arkorlab/upwind/actions/runs/52062472549) · [OpenNext](https://github.com/arkorlab/upwind/actions/runs/52062476253) · [vinext](https://github.com/arkorlab/upwind/actions/runs/52062479394)

従来の「失敗 0 件」は撤回しました。旧集計は `/_error` の 404 検査を満たさなかった Upwind を成功、満たした OpenNext と vinext を失敗と判定していました。修正後の CI 集計では Upwind は 1 件失敗です。Jest の成功には本体の失敗や空のテストも含まれます。ビルドか起動で止まったのは左から 4、539、174 件で、OpenNext のポート競合 1 件を含みます。1 回のビルド停止で数百件の検査に到達できないことがあります。

Upwind はこのスイートで継続的に開発しています。3 製品の設定は当方が用意しました。OpenNext の型検査、アセット配信と出力先、vinext のプレビュー環境変数、更新を必要としないアプリの事前生成、共通の Form 待機処理を修正しました。[旧結果と全ケースを含む監査報告](https://github.com/arkorlab/upwind/blob/a5a69c769f2b58001922fb8e2209aa958ac3ff75/benchmarks/compatibility-audit/REPORT.ja.md)で、原因を特定できたものと未解決のものを分けています。

### Cache Components

2026-12-26 の小規模なアプリで観測した結果です。Cache Components 全体の互換性までは分かりません。

| 確認項目                         | Upwind 0.9.0 | OpenNext 1.21.2        | vinext 1.4.9 |
| -------------------------------- | ------------ | ---------------------- | ------------ |
| シェルが動的な内容より先に届く   | 合格         | 合格 ²                 | 合格 ³       |
| 動的な内容がストリーミングされる | 合格         | 合格 ²                 | 合格         |
| `"use cache"` が保持される       | 合格         | 合格 ²                 | 合格         |
| タグ再検証後に実行時の値が更新   | はい         | はい（290 ms）         | はい         |
| タグ再検証後にシェルが更新       | はい         | 約 20 秒間で確認できず | はい         |

- ² `next.config` に `experimental.maxPostponedStateSize: '25mb'` を設定した結果です。既定の上限で別途確認したところ、シェルは届きましたが、動的部分は 2 つとも届かず、タグ更新を検査できませんでした。
- ³ vinext での到着時刻はシェルが 12 ms、動的部分が 409 ms と 1,610 ms でした。キャッシュ値の生成時刻だけでは HTML の生成時刻は分かりません。

元の検査は途中で読み取りを終了しました。20 秒はこの検査の観測期間です。

[12 月 27 日の再検証](https://github.com/arkorlab/upwind/blob/a5a69c769f2b58001922fb8e2209aa958ac3ff75/benchmarks/compatibility-audit/reproductions/build/ci/README.md)でも、3 製品とも 6 回すべてでウォーム時のシェル先着とランタイムのタグ更新を観測しました。上限を変更した OpenNext のシェルは 6 回とも観測期間内に変化しませんでした。本番の挙動は未検証です。

### ビルド時間とアップロードサイズ

12 月 27 日の[ビルド再計測](https://github.com/arkorlab/upwind/blob/a5a69c769f2b58001922fb8e2209aa958ac3ff75/benchmarks/compatibility-audit/reproductions/build/ci/README.md)で、基本アプリのクリーンビルド中央値は Upwind のデプロイ用オフラインビルドが 3.07 秒、OpenNext が Wrangler 込みで 8.71 秒（その前まで 7.53 秒）、vinext が 4.25 秒でした。各 5 回で、各製品の配信用の処理や検証範囲は異なります。

Linux 上の小規模アプリで各 5 回計測した旧手順の中央値です。Upwind はプレビュー用ビルドで、OpenNext のみ Wrangler の dry-run を加えています。デプロイ完了までの所要時間は比較できません。

| ツール                         | クリーンビルド | 1 ファイル変更後 | メモリーのピーク | アップロードする Worker のモジュール |
| ------------------------------ | -------------- | ---------------- | ---------------- | ------------------------------------ |
| `next build`（アダプターなし） | 2.0 秒         | 0.7 秒           | 574 MiB          | なし                                 |
| Upwind 0.9.0                   | 2.872 秒       | 1.7 秒           | 861 MiB          | 5.66 MiB                             |
| vinext 1.4.9                   | 4.355 秒       | 3.1 秒           | 1,069 MiB        | 3.28 MiB                             |
| OpenNext 1.21.2 ⁴              | 9.048 秒       | 7.7 秒           | 1,253 MiB        | 6.28 MiB                             |

- ⁴ Worker を作る Wrangler の工程（1.2 秒）を含みます。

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
