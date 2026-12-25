---
title: Upwind、OpenNext、vinext の比較
description: Next.js を Cloudflare Workers で動かす 3 つの方法を、Vercel や `next start` も含めて比べます。ビルドの仕組み、対応する Next.js、Cache Components、バインディング、成熟度と、Upwind 以外を選ぶべき場合を説明します。
sidebar: OpenNext・vinext との比較
---

3 つはいずれも、Next.js アプリを Cloudflare Workers で動かします。違うのは、何がビルドを行うかです。

- **Upwind** はアプリ自身の `next build` を実行し、その出力を Next.js の Adapter API から受け取ります。
- **OpenNext** はアプリ自身の `next build` を実行し、その後で standalone 出力を Workers 用に変換します。
- **vinext** は `next build` を実行しません。Next.js の API を Vite 上で再実装しています。

私たちは Upwind の開発元です。その前提でお読みください。ほかのプロジェクトについては、2026-12-24 時点の各プロジェクトのパッケージと公式ドキュメントに基づいています。出典は末尾にあります。

## どれを選ぶか

| 状況                                                                                          | 最初の候補                                                                                                                                                   |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 新しいアプリで Cloudflare の推奨に沿いたい。Vite でも問題ない                                 | [vinext](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)                                                                        |
| Next.js 15 を使っている、または Workers での長い実績が必要                                    | [OpenNext](https://opennext.js.org/cloudflare)                                                                                                               |
| Cloudflare アカウントにある既存の KV、R2、D1 を使う                                           | OpenNext または vinext。`upwind deploy` は空のストアを新しく作り、既存のものは引き継ぎません                                                                 |
| 安定性の保証が必要                                                                            | Upwind はまだ適しません。1.0 より前で、マイナーバージョン間でもバンドルの形式が変わり得ます                                                                  |
| Windows でビルドする                                                                          | それぞれで自分のアプリを試してください。Upwind は [0.8.0 以降が必要で、まだ十分に試されていません](/docs/resources/common-questions#does-it-work-on-windows) |
| Vercel を使っていて、費用を抑えたい、または拠点の多い Cloudflare のネットワークから配信したい | Next.js 16.2 以降なら Upwind。[移行で変わること](#from-vercel-to-cloudflare)                                                                                 |
| Vercel を使い続けたい                                                                         | Vercel。`next build` をそのまま動かせるので、Vercel へのデプロイに Upwind を加える利点はありません                                                           |
| Node.js サーバー 1 台で足りる                                                                 | [`next start`](https://nextjs.org/docs/app/getting-started/deploying)。Next.js の全機能に対応します                                                          |
| Next.js 16.2 以降で、`next build` を維持したまま Workers で Cache Components を使いたい       | Upwind                                                                                                                                                       |

どれを選ぶ場合も、決める前にご自身のアプリで試してください。いずれも、現在のホスティングをそのままにしてブランチで試せます。

## Vercel から Cloudflare へ

Vercel で動いているアプリを移す理由として、次の 2 つがあります。いずれも 2026-12-25 時点の両社の公式ページに基づいています。

- **料金。** [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) はアカウント全体で月 5 ドルからで、データ転送は課金されません。[Vercel Pro](https://vercel.com/docs/plans/pro-plan) は月 20 ドルからで、有料シートを 1 つ追加するごとに月 20 ドルかかります。どちらにも一定の利用枠が含まれ、超えた分は課金されます。
- **ネットワーク。** Cloudflare の[ネットワーク](https://www.cloudflare.com/network/)は 330 を超える都市にあります。Vercel の [CDN](https://vercel.com/docs/regions) は 94 都市です。

どれだけ安くなるかはチームの人数とトラフィックによって変わるので、実際の利用量で計算してください。たとえば Vercel Pro には 1 TB のデータ転送が含まれます。また、Vercel の Hobby プランは無料ですが、Upwind には Workers Paid が必要です。都市が多いほど、より多くの訪問者の近くから配信できますが、両者の速度を比べた測定はしていません。

この 2 つは Cloudflare の利点なので、OpenNext や vinext でも得られます。Upwind の違いは仕組みにあります。変換や再実装をせず、アプリ自身の `next build` の出力を Next.js の Adapter API から受け取ります。Vercel を使い続けながら試すこともできます。[1 つのプロジェクトを両方にデプロイできます](/docs/get-started/existing-app#deploy-on-vercel-too)。

## 項目ごとの比較

|                              | Upwind 0.8.0                                                      | OpenNext（`@opennextjs/cloudflare` 1.21.2）                                                                                              | vinext 1.4.9                                                                     |
| ---------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **ビルド**                   | アプリの `next build`                                             | アプリの `next build` と、その後の変換                                                                                                   | Vite。`next` のインストールは必須ではありません                                  |
| **Next.js との接続**         | Adapter API                                                       | standalone 出力                                                                                                                          | API を独自に実装                                                                 |
| **Next.js のバージョン**     | `>=16.2.0 <17`                                                    | `>=15.5.31 <16` または `>=16.5.2`                                                                                                        | 16 系が対象                                                                      |
| **バンドラー**               | Turbopack。サーバーでレンダリングするルートの webpack は実験的    | アプリの `next build` のもの                                                                                                             | Vite 8                                                                           |
| **Cache Components**         | 対応。[確認した内容](/docs/deploy/cache-components)をご覧ください | ビルド時に「not fully supported on Cloudflare yet」と警告します。一方、Cloudflare のガイドは PPR と `"use cache"` を対応済みとしています | 未完成。README に`"use cache"` は「partially implemented」とあります             |
| **コードでのバインディング** | D1、KV、R2 は `@stayingupwind/sdk`                                | `getCloudflareContext()`                                                                                                                 | `import { env } from 'cloudflare:workers'`                                       |
| **既存の KV、R2、D1**        | 引き継ぎません                                                    | Wrangler の設定でバインドします                                                                                                          | Cloudflare の設定でバインドします                                                |
| **実行環境**                 | Cloudflare Workers、Node.js、バンドルを受け取るホスト             | Cloudflare Workers。ほかのプラットフォームには別の OpenNext アダプターがあります                                                         | Cloudflare Workers と Node.js。そのほかは Nitro 経由                             |
| **開発元**                   | Arkor                                                             | OpenNext プロジェクト                                                                                                                    | Cloudflare                                                                       |
| **成熟度**                   | 1.0 より前                                                        | 1.x                                                                                                                                      | 1.x。README では、すべてのアプリでそのまま置き換えられる段階ではないとしています |
| **ライセンス**               | MIT または Apache-2.0                                             | MIT                                                                                                                                      | MIT                                                                              |

**3 つとも Verified Adapter ではありません。** Next.js が [Verified Adapter](https://nextjs.org/docs/app/getting-started/deploying#verified-adapters) として挙げているのは Vercel と Bun で、Cloudflare と Netlify は準備中とされています。Upwind のように Adapter API を使うことと、認定されることは別です。Cloudflare も Upwind を推奨しているわけではなく、公式ドキュメントでは vinext を推奨しています。

## 測定結果

2026-12-23 に 1 台の Linux マシンで、2 つの小さなアプリを各ツールでビルドし、すべてローカルで配信しました。使ったのは Upwind 0.7.0、`@opennextjs/cloudflare` 1.21.2、vinext 1.4.9 です。Upwind 0.8.0 では計測していません。方法と、この数値からは言えないことの一覧は[レポート全文](https://github.com/arkorlab/upwind/blob/main/benchmarks/build-comparison/REPORT.ja.md)にあります。

**機能。** 静的ページ、Cookie に依存するページ、Open Graph 画像を持つアプリでは、3 つともすべての確認項目を通過しました。Cache Components を使うアプリの結果は次のとおりです。

| 確認項目                         | Upwind | OpenNext | vinext |
| -------------------------------- | ------ | -------- | ------ |
| 静的シェルが先に届く             | 通過   | 通過 ¹   | 失敗 ² |
| 動的な内容がストリーミングされる | 通過   | 通過 ¹   | 通過   |
| `"use cache"` が保持される       | 通過   | 通過 ¹   | 通過   |
| タグによる再検証                 | 通過   | 失敗     | 通過   |

- ¹ `next.config` に `experimental.maxPostponedStateSize: '25mb'` を設定した場合だけです。OpenNext のセットアップガイドには記載がありません。設定しないと 4 項目すべてに失敗しました。
- ² vinext はシェルをビルド時ではなくリクエスト時にレンダリングします。

**ビルド時間。** 3 つの中では vinext が最速でした。1 つ目のアプリをクリーンな状態からビルドした 5 回の中央値です。

| ツール                         | クリーンビルド |
| ------------------------------ | -------------- |
| `next build`（アダプターなし） | 3.3 秒         |
| vinext                         | 6.7 秒         |
| Upwind 0.7.0                   | 12.1 秒        |
| OpenNext                       | 14.5 秒        |

Upwind と OpenNext の差を Upwind の優位と読まないでください。OpenNext の計測だけに含まれる 1 工程とほぼ同じ大きさで、実行ごとのばらつきとして信頼できる差よりも小さいためです。

**アップロードサイズ。** 最も小さいのは vinext で、Worker のモジュールは 3.28 MiB です。OpenNext は既定の設定で 6.28 MiB、minify すると 4.30 MiB、Upwind は 6.83 MiB です。

これらの数値は、デプロイしたアプリの応答速度を示すものではありません。デプロイは行っていません。

**Next.js 自身のテスト。** 2026-12-25 に、Next.js 16.5.3 のデプロイ用テストスイートを 3 つすべてで実行しました。テストファイルは 1,288 個で、Next.js 自身がデプロイ環境ではスキップするものを除くと 4,905 ケースです。それぞれのツールでビルドできたアプリを、Node.js 24 と workerd を使って、そのツールのローカルの実行環境で配信しました。Cloudflare アカウントは使っていません。

| ケースの結果       | Upwind | OpenNext 1.21.2 | vinext 1.4.9 |
| ------------------ | ------ | --------------- | ------------ |
| 成功               | 4,785  | 3,715           | 3,674        |
| 失敗               | 0      | 1,109           | 1,147        |
| どちらにも数えない | 120    | 81              | 84           |

順位として読む前に、次の点にご注意ください。

- **私たちは中立ではありません。** Upwind はこのスイートを毎晩実行しながら開発しているため、見つかった問題は修正しています。ほかの 2 つの設定は私たちが用意したもので、各プロジェクトの確認は受けていません。vinext の失敗のうち 1 件はこの設定が原因で、修正後は成功しています。
- **測っているのは、`next build` と Vercel へのデプロイの挙動に、細部までどれだけ近いかです。** `next build` が出力するメッセージを調べるケースもありますが、vinext は `next build` を実行しません。1 つの挙動を何十通りにも試すテストもあります。失敗があるツールでも、アプリが問題なく動くことはあります。
- **失敗はいくつかの領域に集中しています。** OpenNext は [Edge ランタイムにまだ対応していません](https://opennext.js.org/cloudflare/get-started)。また、ツールがビルドまたは配信できなかったアプリでは、そのアプリのケースがすべて失敗します。これに当たるテストファイルは、OpenNext で 108 個、vinext で 38 個ありました。どちらのツールでも、Cache Components とプリフェッチの失敗が多くあります。vinext の README は Cache Components を未完成としています。
- **「どちらにも数えない」は私たちの判断です。** Vercel のインフラだけが行うことを求めるケースや、環境またはテスト自体が原因で成功しないケースです。[理由を付けた一覧](https://github.com/arkorlab/upwind/blob/main/tools/deploy-tests/REVIEWED.md)は Upwind のテスト中に作ったもので、ほかのツールには、同じ形で失敗した場合にだけ適用しています。
- **「成功」には、Next.js がデプロイ環境では失敗すると見込んでいるケースも少し含まれます。** 見込みに反して最後まで通ったものを、成功に数えています。Upwind で 10 件、OpenNext で 6 件、vinext で 7 件です。
- **Cloudflare のネットワークでは実行していません。** 複数の拠点での動作、実際の KV、R2、D1、速度は、ローカルの実行ではわかりません。

実行結果は公開しています。[Upwind](https://github.com/arkorlab/upwind/actions/runs/51758240320)（0.8.1 より後のソース [`96e79f1`](https://github.com/arkorlab/upwind/commit/96e79f1c) からビルド）、[OpenNext](https://github.com/arkorlab/upwind/actions/runs/51734164043)、[vinext](https://github.com/arkorlab/upwind/actions/runs/51748103096)。[実行に使ったツール](https://github.com/arkorlab/upwind/tree/main/tools/deploy-tests#to-compare-with)はリポジトリーにあります。Upwind の結果は[専用のページ](https://www.arkor.dev/adapter-api)でも公開しています。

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
- Vercel: [Pro プラン](https://vercel.com/docs/plans/pro-plan)、[Flat Rate CDN](https://vercel.com/docs/pricing/flat-rate-cdn)、[リージョン](https://vercel.com/docs/regions)
- Cloudflare: [Workers の料金](https://developers.cloudflare.com/workers/platform/pricing/)、[ネットワーク](https://www.cloudflare.com/network/)
- Upwind: [Next.js の対応状況](/docs/concepts/nextjs-support)、[リリース状況](/docs/resources/release-status)

情報が古い場合や、ほかのプロジェクトに対して公平でない記述がある場合は、[Issue でお知らせください](https://github.com/arkorlab/upwind/issues/new)。
