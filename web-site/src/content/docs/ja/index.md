---
title: Upwind
sidebar: 概要
description: 今ある Next.js アプリを、いつもの `next build` でビルドして Cloudflare や Node.js で配信できます。Next.js のフォークもアプリの書き換えも不要です。
---

Upwind は、Next.js 公式の Adapter API に接続するオープンソースのアダプターと、ビルドしたアプリを配信するランタイムです。いつもの `next build` で、デプロイ用バンドルが 1 つのディレクトリー `.arkor/` にまとまります。このバンドルは Cloudflare Workers や通常の Node.js サーバーのほか、公開スキーマを実装した任意のホストで動きます。アプリは通常の Next.js のままです。ページ内で Upwind をインポートする必要はありません。

:::prompt{title="アプリの何が変わるかを診断する" description="アプリを開いたコーディングエージェントに貼り付けてください。読み取り専用の診断だけを実行して止まります。アプリは書き換えず、Cloudflare アカウントも要りません。"}
私の Next.js アプリを、オープンソースの Next.js アダプター Upwind（https://github.com/arkorlab/upwind）で Cloudflare Workers に載せると何が変わるか、診断だけしてください。

Upwind のリポジトリーのクローンではなく、私のアプリで作業してください。このワークスペースに Next.js アプリが複数ある場合は、どれを対象にするか私に確認してください。

1. https://www.stayingupwind.com/SKILL.md（英語）を読み、その手順 1 の読み取り専用の診断（`upwind migrate --dry-run --json`）を、そこに書かれたコマンドでアプリに対して実行してください。コマンドはアプリのディレクトリーではなく、空のディレクトリーから始めます。アプリには何も書き込まず、何もインストールせず、アプリのコードも実行しません。
2. 記憶ではなくその出力をもとに、検出された Next.js と Node.js のバージョンと Upwind の対応状況、各ファイルの変更内容、私に残される手順をすべて報告してください。

ファイルの編集、Next.js のアップグレード、サインイン、デプロイはしないでください。確認できなかったことも伝えてください。コマンドが 1 つ成功しただけで、アプリが動くと判断しないでください。

報告のあと、SKILL.md の手順 2 から 4 に沿って、アプリの使い捨てのコピーで試すことを提案してください。始める前に私の返事を待ってください。
:::

:::actions
::button[既存のアプリに Upwind を追加する]{href="/docs/get-started/existing-app" variant="primary"}
::button[新しいアプリを作成する]{href="/docs/get-started/quick-start"}
:::

::pm{type="create" pkg="upwind" args="my-app"}

**クライアント案件での利用を検討中ですか？** [クライアント案件で Upwind を評価する](/docs/get-started/client-projects)に、エージェントに渡す読み取り専用の依頼文と、発注元に見せる 1 ページのメモがあります。

**デプロイの前にビルドを確認しましょう。** `upwind build` を実行してから `upwind preview --check` を実行してください。デプロイと同じ方法でビルドを手元で配信し、プリレンダリングしたすべてのルート、ビルドのすべてのファイル、すべてのアプリ用 Function に加えて `deploy.checks` のパスにリクエストします。デプロイ時と同じように応答しなかったものが 1 つでもあれば終了コード 1 で終了します。確認するのはルートとファイルが応答するかどうかです。ページの内容、isolate をまたぐキャッシュの無効化、バインディング内のデータは確認しません。→ [ビルドをプレビューする](/docs/deploy/preview)

自分で運用したくない場合は、[自分の arkor.app の URL で使えるマネージドな Arkor ホスティングをお試しください →](https://www.arkor.dev/hosting)

:::prompt{title="このプロジェクトに Upwind を設定する" description="Claude Code、Codex、Cursor などのコーディングエージェントに貼り付けてください。作業ディレクトリーにある Next.js アプリに Upwind を追加します。アプリがなければ新しく作成します。"}
このディレクトリーの Next.js アプリに Upwind（ https://www.stayingupwind.com/ja/docs ）を設定してください。

1. まずプロジェクトを確認してください。Next.js 16.2 以降の 16.x のアプリと Node.js 24.10 以降が必要です。公開版が受け付ける範囲は `npm view upwind peerDependencies.next` で確認できます。インストールされている Next.js が、その公開版の時点で最新だったリリースより新しい場合は、対応済みと判断せず、その旨を報告してください。Next.js アプリがなければ、`pnpm create upwind <name>`（または `npm create upwind@latest`、`yarn create upwind`、`bun create upwind`）で作成し、そこで作業を終了してください。作成時に設定が済んでいます。
2. プロジェクトで使っているパッケージマネージャーで、CLI とアダプター（`upwind` と `@stayingupwind/adapter`）を開発依存関係に追加してください。
3. `build` スクリプトを `upwind build` に、`dev` スクリプトを `upwind dev` に変更してください。他のスクリプトには手を加えないでください。
4. `next.config.ts` に `adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter')` を設定してください（`createRequire` は `node:module` からインポートします）。Vercel にもデプロイするアプリでは、`process.env.VERCEL` が未設定のときだけ有効にしてください。
5. `.arkor/` と `.upwind/` を `.gitignore` に追加してください。
6. dev スクリプトを実行して `http://localhost:3000/__upwind/health` が 200 を返すことを確認し、次に build スクリプトを実行して `.arkor/bundle.json` が生成されることを確認してください。

ページ、ルート、コンポーネントはどれも変更しないでください。Upwind の導入には不要です。変更内容と、ビルド時に出た警告を報告してください。
:::

## Upwind でできること

::::cards
:::card{title="いつもの Next.js をそのまま使う" href="/docs/get-started/what-is-upwind"}
フォークもラッパー API も不要です。`upwind dev` はプロジェクトの Next.js 開発サーバーを起動し、`upwind build` はアダプターを組み込んでプロジェクトの `next build` を実行します。
:::

:::card{title="1 回のビルドで成果物を 1 つにまとめる" href="/docs/concepts/build-output"}
ビルドすると、`.arkor/` にバージョン付きの `bundle.json`、内容に基づいて命名された静的ファイルとプリレンダリング結果の Blob、コードを実行する Function がまとまります。
:::

:::card{title="設定なしでストレージを使う" href="/docs/storage/overview"}
D1 データベース、KV 名前空間、R2 バケットがデプロイ先と同じランタイムでローカルでも動きます。データベースは `import db from '@stayingupwind/sdk/db'` で利用できます。
:::

:::card{title="自分の Cloudflare アカウントにデプロイする" href="/docs/deploy/cloudflare"}
`upwind deploy` がバンドルをアップロードし、前段にエッジ、後段にランタイムキャッシュを配置します。新しいデプロイから応答が返ると配信先を切り替えます。
:::
::::

## 全体の仕組み

::diagram{name="architecture" alt="upwind build がアダプターを組み込んで next build を実行し、アダプターが .arkor/ にバンドルを生成します。ホストのエッジは静的ファイルとプリレンダリング済みのシェルをストレージから配信し、ミドルウェアの処理とレンダリングを Function に渡します。"}

Upwind が関わるのは次の 3 か所だけです。

- **開発時**は、`next dev` と同じポートで待ち受けるフロントドアが Upwind 専用の `/__upwind` 以下のリクエストに応答し、それ以外はすべて Next.js 開発サーバーに渡します。[開発サーバー](/docs/develop/dev-server)
- **ビルド時**は、`next build` の中でアダプターが動き、バンドルを書き出します。外部サービスへの接続もアカウントも不要です。[Upwind の仕組み](/docs/concepts/how-it-works)
- **リクエスト時**は、エッジがファイルとプリレンダリング済みのシェルをストレージから配信し、コードの実行が必要な処理は `@stayingupwind/runtime` からビルドした Function に渡します。[リクエストの処理](/docs/concepts/requests)

## 次に読むページ

::::cards
:::card{title="クイックスタート" href="/docs/get-started/quick-start"}
アプリの作成から起動、デプロイ用バンドルのビルドまで、約 2 分で試せます。
:::

:::card{title="コーディングエージェントで Upwind を使う" href="/docs/get-started/agents"}
全ページに Markdown 版があり、`llms.ja.txt` と、作業ごとに貼り付けて使えるプロンプトも用意しています。
:::

:::card{title="Upwind で配信できるもの" href="/docs/concepts/nextjs-support"}
App Router、Pages Router、PPR、`"use cache"`、Server Actions、`next/image`、`proxy.ts` などの対応状況と、未対応の機能を紹介します。
:::

:::card{title="CLI リファレンス" href="/docs/reference/cli"}
`upwind` の全コマンドとフラグを掲載し、今インストールできるリリースでどれが使えるかを示します。
:::
::::

:::note[Upwind は 1.0 リリース前です]
デプロイ用バンドルには独自のバージョンがあり、形式が安定するまでは変更される見込みです。どのリリースにも、直前のマイナーバージョンとの互換性を保つための仕組みはありません。特に役立つのは、Upwind がまだ扱ったことのないビルドの情報です。お使いのアプリでまだ配信できない機能があれば、[Issue でお知らせください](https://github.com/arkorlab/upwind/issues/new)。
:::
