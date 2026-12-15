---
title: クイックスタート
description: Upwind を設定済みの Next.js アプリを作成し、フロントドアの後ろで起動してデプロイ用バンドルをビルドするまで、約 2 分で試せます。
---

このガイドでは Upwind を設定済みの Next.js 16 アプリを新しく作り、ローカルで実行して、ホストが配信するデプロイ用バンドルをビルドします。すでにアプリがある場合は、[既存のアプリに Upwind を追加する](/docs/get-started/existing-app)をご覧ください。

## 始める前に

- **Node.js 24.10 以降。** `node --version` で確認できます。`upwind` は動作要件に `node >=24.10` を指定しています。
- **パッケージマネージャー。** 以下の例は pnpm を使います。各コマンドのタブで npm、Yarn、Bun も選べます。一度選ぶとサイト全体のタブに反映されます。
- **アカウントは不要です。** アプリの作成、実行、ビルドでは外部サービスを呼び出さず、認証情報も使いません。

:::prompt{title="Upwind アプリを作成して動作を確認する" description="新しいアプリの作成先フォルダーでコーディングエージェントに貼り付けてください。"}
Upwind 0.5.0 を設定した Next.js アプリを新しく作成し、動作を確認してください。

1. `pnpm create upwind my-app` を実行してください（別のパッケージマネージャーを使っている環境では `npm create upwind@latest my-app`、`yarn create upwind my-app`、`bun create upwind my-app` のいずれか）。Node.js は 24.10 以降が必要です。条件を満たさない場合は作業を止めて知らせてください。
2. `dev` スクリプトで開発サーバーをバックグラウンドで起動し、`http://localhost:3000/__upwind/health` が 200 を返すまで待ってください。次に `http://localhost:3000/` にアクセスして 200 が返ることを確認し、開発サーバーを停止してください。
3. `build` スクリプトを実行し、`.arkor/bundle.json` があることを確認してください。
4. 作成したもの、インストールされた `next`、`upwind`、`@stayingupwind/adapter` のバージョン、ビルド時の警告をまとめてください。
:::

## アプリの作成と起動

:::steps
1. アプリを作成する

   ::pm{type="create" pkg="upwind" args="my-app"}

   `create-upwind` が尋ねるのはアプリの作成先だけです。ここでは `my-app` と指定したので質問はありません。アプリを作り、実行時に使ったパッケージマネージャーで依存関係をインストールし、Git で最初のコミットを作ります。作成先が既存の Git リポジトリー内にある場合や、Git にコミット作成者の情報が設定されていない場合はコミットを作らず、「Created my-app with a first commit.」の代わりに「Created my-app.」と表示します。

2. 開発サーバーを起動する

   ```sh
   cd my-app
   pnpm dev
   ```

   ```console nocopy
     upwind 0.5.0 dev
     - Local:     http://127.0.0.1:3000
     - Internal:  http://127.0.0.1:3000/__upwind

     Applying modifyConfig from upwind
   ✓ Running next.config.ts took 30ms
     ✓ Next.js 16.5.1 ready in 1188ms
   ```

   `pnpm dev` は `upwind dev` を実行し、同じポートで待ち受ける軽量なフロントドアの後ろで**プロジェクトの Next.js 開発サーバー**を起動します。Turbopack、Fast Refresh、エラーオーバーレイもいつもどおりです。「Applying modifyConfig from upwind」は、Next.js が `next.config.ts` で指定したアダプターを読み込んでいることを示します。

3. アプリを開く

   [http://localhost:3000](http://localhost:3000) を開いて `app/page.tsx` を編集してみてください。`next dev` と同じように保存するとページが更新されます。

4. フロントドアで動作状況を確認する

   [http://localhost:3000/\_\_upwind](http://localhost:3000/__upwind) を開きます。このパスには Upwind 自身が応答するので、アプリのコンパイル中やコンパイルに失敗したときでも確認できます。使用中のバージョン、アドレス、プロジェクトディレクトリー、解決されたアダプターが表示されます。

   `/__upwind/health` は Next.js の準備が整うと `200` を、それまでは `503` を返します。サーバーの起動を待つスクリプトに便利です。

   ```sh
   until curl -sf http://localhost:3000/__upwind/health; do sleep 1; done
   ```
:::

## デプロイ用バンドルのビルド

開発サーバーを停止してからビルドします。

```sh
pnpm build
```

```console nocopy
▲ Next.js 16.5.1 (Turbopack)
  Applying modifyConfig from upwind
  …
  Running onBuildComplete from upwind
@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_LfhdyF2SR1pJ4wWBRrhZR. Assets will not carry a deployment id.
@stayingupwind/adapter: wrote .arkor/bundle.json (10 prerenders, 12 static files, 45 blobs)
```

`pnpm build` が `upwind build` を呼び出し、アダプターを組み込んでプロジェクトの `next build` を実行します。通常の `.next/` に加えて、アダプターがデプロイ用バンドルを書き出します。アプリのサーバーコードは `app` Function になり、`proxy.ts` または `middleware.ts` がある場合は `middleware` Function も生成されます。

```text title=".arkor/"
.arkor/
├── bundle.json        # マニフェスト（ルーティング、プリレンダリング結果、静的ファイル、cron ジョブ、Function）
├── dependencies.json  # 各 Function に含めるものとインポートするものの確認用
└── blobs/             # bundle.json が参照する全ファイルを <sha256> で格納（静的ファイル、プリレンダリング結果、Function コード）
```

このディレクトリーにデプロイに必要なものがすべて入っています。ホストはこれをアップロードして配信します。各項目の詳細は[ビルド出力](/docs/concepts/build-output)をご覧ください。

:::tip[通常の `next build` でも同じバンドルを生成できます]
作成したアプリの `next.config.ts` には `adapterPath` が設定されています。Upwind を意識せずに CI のステップやスクリプトから `next build` を実行しても `.arkor/` が生成されます。`upwind build` は環境変数で同じアダプターを指定するため、このファイルの設定は不要です。`upwind build` は Upwind のランタイムキャッシュも指定します。この設定が効くのは `upwind preview` や `upwind deploy` でバンドルを配信するときです。
:::

## アプリの構成

`create-upwind` は、`create-next-app --empty` と同じ構成に Tailwind CSS 4 だけを加えたアプリを作ります。

```text
my-app
├── .gitignore         # .arkor/ と .upwind/ を含む
├── AGENTS.md          # Next.js が用意するコーディングエージェント向けのルールをそのまま収録
├── app/
│   ├── globals.css    # @import "tailwindcss";
│   ├── layout.tsx
│   └── page.tsx
├── next.config.ts     # adapterPath を設定
├── package.json       # "dev": "upwind dev", "build": "upwind build", "preview": "upwind preview"
├── postcss.config.mjs
├── tsconfig.json
└── README.md
```

- `next`、`react`、`react-dom` はアプリの依存関係です。`create-upwind` のリリース時のバージョンを起点に `^` で範囲を指定します。たとえば 0.5.0 では `next` は `^16.5.1` です。
- `upwind` と `@stayingupwind/adapter` は `create-upwind` と同じバージョン（`^0.5.0`）の開発依存関係です。プロジェクトの作成と実行を同じリリースで始められます。
- ESLint、`src/` ディレクトリー、コンポーネントライブラリーは含まれません。
- Cloudflare へのデプロイでは自分でサーバーを用意する必要がないため、`start` スクリプトは意図的に省いています。[start スクリプトがないのはなぜですか？](/docs/resources/faq#why-is-there-no-start-script)

:::details[`create-upwind` のオプション]
| オプション                                           | 動作                                                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun` | `create upwind` の実行時とは別のパッケージマネージャーを指定してインストールします。                           |
| `--skip-install`                                     | アプリだけを作成し、インストールを省略します。                                                                 |
| `--no-git`                                           | 最初のコミットを作成しません。                                                                                 |
| `--no-agents-md`                                     | `AGENTS.md` を含めません。ただし `next dev` が生成する環境では、後から `upwind dev` が生成することがあります。 |

すべてのオプションは [`create-upwind` リファレンス](/docs/reference/create-upwind)をご覧ください。
:::

## 次のステップ

::::cards
:::card{title="Upwind の仕組み" href="/docs/concepts/how-it-works"}
`next build` の中でアダプターが何をするのか、ビルド後に何がバンドルを配信するのかを説明します。
:::

:::card{title="ストレージの読み書き" href="/docs/storage/overview"}
データベース、キーバリューストア、オブジェクトストレージを設定なしで使えます。
:::

:::card{title="ビルド結果のプレビュー" href="/docs/deploy/preview"}
前段にエッジ、後段にキャッシュを置いたデプロイ先と同じ構成で、`.arkor/` を手元で配信します。
:::

:::card{title="デプロイ" href="/docs/deploy/cloudflare"}
`upwind deploy` で自分の Cloudflare アカウントにアプリをデプロイします。
:::
::::
