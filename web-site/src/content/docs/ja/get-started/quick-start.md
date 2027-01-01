---
title: クイックスタート
description: Upwind を設定済みの Next.js アプリを作成し、起動とビルドまでを約 2 分で試します。続けて、自分の Cloudflare アカウントにデプロイします。
---

Next.js 16 アプリを新しく作って、手元の Workers ランタイムで試してみましょう。ここで終えても、続けて Cloudflare に公開してもかまいません。既存のアプリがある場合は[まずコピーで試せます](/docs/get-started/existing-app#try-it-on-a-copy-first)。

## 始める前に

- **Node.js 24.10 以降。** `node --version` で確認できます。`upwind` は動作要件に `node >=24.10` を指定しています。
- **パッケージマネージャー。** 以下の例は pnpm を使います。各コマンドのタブで npm、Yarn、Bun も選べます。一度選ぶとサイト全体のタブに反映されます。
- **デプロイするまで、アカウントは不要です。** アプリの作成、実行、ビルド、プレビューにアカウントや認証情報は要りません。`create-upwind` と `upwind` は[匿名の利用状況データ](/docs/reference/environment-variables#telemetry)を送信します。送信を止めるには、`UPWIND_TELEMETRY_DISABLED=1` を設定するなどの方法があります。

:::prompt{title="Upwind アプリを作成して動作を確認する" description="新しいアプリの作成先フォルダーでコーディングエージェントに貼り付けてください。"}
Upwind を設定した Next.js アプリを新しく作成し、動作を確認してください。

1. `pnpm create upwind my-app` を実行してください（別のパッケージマネージャーを使っている環境では `npm create upwind@latest my-app`、`yarn create upwind my-app`、`bun create upwind my-app` のいずれか）。Node.js は 24.10 以降が必要です。条件を満たさない場合は作業を止めて知らせてください。
2. 作成したアプリのディレクトリーで `dev` スクリプトをバックグラウンドで実行してください。起動時に表示されたアドレスの `/__upwind/health` が 200 を返すまで最長 120 秒待ち、`/__upwind` の `projectDir` がこのアプリを指し、`/` が 200 を返すことを確認してください。最後に自分で起動したサーバーを停止してください。
3. `build` スクリプトを実行し、今回のビルドが成功して `.arkor/bundle.json` を書き出したことを確認してから、プロジェクトにインストールされた `upwind preview --check` を実行してください。サインインやデプロイはしないでください。
4. インストールされた `next`、`upwind`、`@stayingupwind/adapter` のバージョン、Next.js 開発サーバーでの確認結果、手元の Workers での検証結果、警告と未確認の項目を報告してください。ブラウザーでプレビューするコマンドも教えてください。
:::

## アプリの作成と起動

:::steps
1. アプリを作成する

   ::pm{type="create" pkg="upwind" args="my-app"}

   `create-upwind` が尋ねるのはアプリの作成先だけです。ここでは `my-app` と指定したので質問はありません。アプリを書き出し、`main` ブランチで Git リポジトリーを作り、実行時に使ったパッケージマネージャーで依存関係をインストールして、最初のコミットを作ります。最後に `Created my-app.` と、リポジトリーの状態を示す `Git:` の行を表示します。作成先が既存のリポジトリー内にある場合、リポジトリーは作りません。Git に名前とメールアドレスが設定されていない場合はコミットを作らず、コミットするためのコマンドを表示します。

2. 開発サーバーを起動する

   ```sh
   cd my-app
   ```

   ::pm{type="run" script="dev"}

   ```console nocopy
     upwind dev 0.11.0

     Local   http://127.0.0.1:3000
     Status  http://127.0.0.1:3000/__upwind

     Same Next.js server as `next dev`.
     Upwind adds local storage in .upwind/. Nothing gets deployed.

     Applying modifyConfig from upwind
   ✓ Running next.config.ts took 30ms
     ✓ Next.js 16.5.3 ready in 1188ms
   ```

   `dev` スクリプトが実行する `upwind dev` で、いつもの `next dev` と同じ開発サーバーが起動します。`Applying modifyConfig from upwind` は Next.js が Upwind の設定を読み込んだという通常のログです。プロジェクトによっては [`turbopack.root` の警告](/docs/resources/troubleshooting#the-turbopackroot-warning)も出ます。これは Next.js がファイルを探す範囲についての警告です。

3. アプリを開く

   `Local` の URL（この例では [http://127.0.0.1:3000](http://127.0.0.1:3000)）を開いて `app/page.tsx` を編集してみてください。ページを描画するのはいつもの Next.js なので、保存するとすぐに表示が変わります。開発者ツールにも `/_next/static/…` がそのまま表示されます。

4. Upwind が動いているか確かめる

   起動時に表示された [`/__upwind`](http://127.0.0.1:3000/__upwind)（アンダースコアは 2 つ）の URL を開きます。Upwind が直接返す JSON で、`"ready": true` と `adapter` のパスを確認します。以下の例ではホスト名とポートを含む `Local` の URL 全体を使います。これは 1 回だけの確認です。CI では[待ち時間の上限を決めて起動を待ちます](/docs/develop/dev-server#wait-for-the-server-from-a-script)。

   ```sh
   curl -i http://127.0.0.1:3000/__upwind/health
   ```

   Next.js の起動中は `503`、準備が整うと `200` が返ります。[開発サーバーとアダプターの違い](/docs/develop/dev-server#how-to-tell-upwind-is-running)もご覧ください。
:::

## デプロイ用バンドルのビルド

Ctrl-C で開発サーバーを停止します。次のコマンドは手元で Workers 向けにビルドするだけなので、アプリはまだ公開されません。

::pm{type="run" script="build"}

```console nocopy
▲ Next.js 16.5.3 (Turbopack)
  Applying modifyConfig from upwind
  …
  Running onBuildComplete from upwind
@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_LfhdyF2SR1pJ4wWBRrhZR. Assets will not carry a deployment id.
@stayingupwind/adapter: wrote .arkor/bundle.json (8 prerenders, 12 static files, 45 blobs)
```

`build` スクリプトが `upwind build` を呼び出し、アダプターを組み込んでプロジェクトの `next build` を実行します。通常の `.next/` に加えて、アダプターがデプロイ用バンドルを書き出します。アプリのサーバーコードは `app` Function になり、`proxy.ts` または `middleware.ts` がある場合は `middleware` Function も生成されます。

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

## 公開前に手元で試す

今回のビルドが成功し、`wrote .arkor/bundle.json` と表示されたか確認します。[`upwind preview`](/docs/deploy/preview) は、ビルドした `.arkor/` を手元の Workers ランタイムで配信します。Cloudflare アカウントは不要です。

::pm{type="run" script="preview"}

表示された URL でページを開きます。変更を反映するには、Ctrl-C で停止してからもう一度ビルドし、プレビューを起動し直してください。ブラウザーを開かずに確認するには `--check` を付けます。検査結果が表示されるとコマンドは終了します。

::pm{type="run" script="preview" args="--check"}

## Cloudflare にデプロイする

試すだけなら、ここで終わりです。公開すると、Cloudflare アカウントにリソースが作成されます。公開には [Workers Paid、R2、`workers.dev` サブドメイン](/docs/deploy/cloudflare#before-you-begin)が必要です。

ログインしたら、まずデプロイの計画を確認します。`--dry-run` では手元でビルドし、アカウント情報を読み取ることはありますが、アカウントには変更を加えません。

```sh
npx wrangler login
```

::pm{type="exec" cmd="upwind deploy --dry-run"}

計画に問題がなければ、次のコマンドで公開します。初回はエッジ Worker のアップロードが完了した時点で、チェックが終わる前からアプリにアクセスできます。

::pm{type="exec" cmd="upwind deploy"}

最後に、アプリを公開した URL が表示されます。アカウントに必要なものと、初回のデプロイの手順は [Cloudflare へのデプロイ](/docs/deploy/cloudflare)で順に説明しています。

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
├── pnpm-workspace.yaml  # pnpm の場合のみ。ビルドスクリプトの実行を許可する依存関係を指定
├── postcss.config.mjs
├── tsconfig.json
└── README.md
```

- `next`、`react`、`react-dom` はアプリの依存関係です。`create-upwind` のリリース時のバージョンを起点に `^` で範囲を指定します。たとえば 0.11.0 では `next` は `^16.5.3` です。
- `upwind` と `@stayingupwind/adapter` は、`create-upwind` と同じバージョン（`0.11.0`）に固定した開発依存関係です。
- ESLint、`src/` ディレクトリー、コンポーネントライブラリーは含まれません。
- Cloudflare へのデプロイでは自分でサーバーを用意する必要がないため、`start` スクリプトは意図的に省いています。[start スクリプトがないのはなぜですか？](/docs/resources/faq#why-is-there-no-start-script)

:::details[`create-upwind` のオプション]
| オプション                                           | 動作                                                                                                           |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun` | `create upwind` の実行時とは別のパッケージマネージャーを指定してインストールします。                           |
| `--skip-install`                                     | アプリだけを作成し、インストールを省略します。                                                                 |
| `--no-git`                                           | Git リポジトリーを作りません。最初のコミットも作りません。                                                     |
| `--no-agents-md`                                     | `AGENTS.md` を含めません。ただし `next dev` が生成する環境では、後から `upwind dev` が生成することがあります。 |
| `--no-telemetry`                                     | この実行では匿名の利用状況データを送信しません。                                                               |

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

:::card{title="サインイン" href="/docs/storage/auth"}
1 つのファイルで Better Auth を使えます。開発中は、Upwind がプロバイダーの代わりをします。
:::

:::card{title="CI からデプロイする" href="/docs/deploy/ci"}
GitHub Actions でビルド、確認、デプロイ、ロールバックを行います。
:::
::::
