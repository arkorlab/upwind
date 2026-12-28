---
title: Upwind
sidebar: 概要
description: 今ある Next.js アプリを、いつもの `next build` でビルドして Cloudflare Workers や Node.js で動かせます。Next.js のフォークもアプリの書き換えも不要です。
---

Upwind はオープンソースの Next.js アダプターです。いつもの `next build` の出力を Next.js 公式の Adapter API から受け取り、Cloudflare Workers や Node.js サーバー向けにビルドします。

:::actions
::button[既存のアプリに Upwind を追加する]{href="/docs/get-started/existing-app" variant="primary"}
::button[新しいアプリを作成する]{href="/docs/get-started/quick-start"}
:::

`upwind dev` で起動するのは、いつもの `next dev` と同じ開発サーバーです。Upwind は手元で使えるストレージを用意し、[`/__upwind` で起動状況を返します](/docs/develop/dev-server#how-to-tell-upwind-is-running)。[コマンドごとに何が変わるかを見る](/docs/get-started/what-is-upwind#what-changes-day-to-day)

## Upwind を選ぶ理由

::::cards
:::card{title="Next.js 自身のテストで失敗 0 件" href="/docs/resources/comparison#nextjss-own-tests"}
デプロイテストのうち、判定の対象になる 4,786 件すべてに合格します。同じテストで OpenNext は 1,109 件、vinext は 1,147 件に失敗します。
:::

:::card{title="いつもの Next.js をそのまま使う" href="/docs/get-started/what-is-upwind"}
フォークもラッパー API も再実装もありません。`upwind dev` はプロジェクトの Next.js 開発サーバーを、`upwind build` はプロジェクトの `next build` を実行します。ページで Upwind をインポートすることもありません。
:::

:::card{title="Cache Components が Workers で動く" href="/docs/deploy/cache-components"}
プリレンダリング済みのシェルがストレージからすぐに届き、残りはあとからストリーミングされます。`"use cache"` の内容は `revalidateTag` で新しくなります。
:::

:::card{title="月 5 ドルから" href="/docs/resources/comparison#from-vercel-to-cloudflare"}
Cloudflare の Workers Paid の料金です。アカウント全体で使え、データ転送は課金されません。ネットワークは 330 を超える都市にあります。
:::

:::card{title="公開する前に確かめられる" href="/docs/deploy/preview"}
`upwind preview --check` で手元のビルドを検証できます。公開中のアプリを更新するときは、`upwind deploy` が新しいバージョンを確認してから切り替えます。
:::

:::card{title="設定なしでストレージを使う" href="/docs/storage/overview"}
D1 データベース、KV 名前空間、R2 バケットが、デプロイ先と同じランタイムで手元でも動きます。コードからは `import db from '@stayingupwind/sdk/db'` で使えます。
:::
::::

## 全体の仕組み

::diagram{name="architecture" alt="upwind build がアダプターを組み込んで next build を実行し、アダプターが .arkor/ にバンドルを生成します。ホストのエッジは静的ファイルとプリレンダリング済みのシェルをストレージから配信し、ミドルウェアの処理とレンダリングを Function に渡します。"}

- [`upwind dev`](/docs/develop/dev-server) で開発中は、Upwind がローカルストレージを用意し、`/__upwind` で起動状況を返します。ページの描画や `/_next` 配下のファイルの配信は引き続き Next.js が担当します。
- [`upwind build`](/docs/concepts/how-it-works) を実行すると、`next build` の中でアダプターが動き、デプロイ用バンドルを `.arkor/` に書き出します。
- [`upwind preview`](/docs/deploy/preview) では、そのバンドルを手元の Workers ランタイムで試せます。エッジが静的ファイルを配信し、[ミドルウェアやレンダリング](/docs/concepts/requests)を Function に渡します。ここまで Cloudflare アカウントは不要です。

ビルド結果は 1 つのディレクトリー `.arkor/` にまとまります。中身は、バージョン付きの `bundle.json`、内容から名前が決まる静的ファイルとプリレンダリング結果、コードを実行する Function です。`upwind deploy` はこれを Cloudflare Workers にデプロイします。[`upwind build --target=node`](/docs/deploy/node) では Node.js サーバーができます。バンドルの公開スキーマを実装したホストでも配信できます。その 1 つの [Arkor](https://www.arkor.dev/hosting) に、ホスティングを任せることもできます。

## 次に読むページ

::::cards
:::card{title="クイックスタート" href="/docs/get-started/quick-start"}
アプリの作成から起動、デプロイ用バンドルのビルドまで、約 2 分で試せます。
:::

:::card{title="コーディングエージェントで Upwind を使う" href="/docs/get-started/agents"}
全ページに Markdown 版があり、`llms.ja.txt` と、作業ごとに貼り付けて使えるプロンプトも用意しています。
:::

:::card{title="OpenNext から移行する" href="/docs/get-started/from-opennext"}
バインディングと `getCloudflareContext()` の呼び出しを何に置き換えるかを説明します。今のデプロイはそのまま残せます。
:::

:::card{title="自分の Cloudflare アカウントにデプロイする" href="/docs/deploy/cloudflare"}
コマンド 1 つでビルドをアップロードし、前段にエッジ、後段にランタイムキャッシュを配置します。
:::

:::card{title="Upwind で配信できるもの" href="/docs/concepts/nextjs-support"}
App Router、Pages Router、PPR、`"use cache"`、Server Actions、`next/image`、`proxy.ts` など、Next.js の各機能の対応状況を紹介します。
:::

:::card{title="クライアント案件で Upwind を評価する" href="/docs/get-started/client-projects"}
エージェントに渡す読み取り専用の依頼文と、発注元に見せる 1 ページのメモがあります。
:::
::::
