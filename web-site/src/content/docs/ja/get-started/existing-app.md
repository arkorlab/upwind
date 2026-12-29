---
title: 既存のアプリに Upwind を追加する
sidebar: 既存のアプリ
description: CLI とアダプターをインストールし、スクリプト 2 つと `next.config` の 1 行を設定して、`next build` がデプロイ用バンドルを生成することを確認します。ページの変更は不要です。
---

既存の Next.js アプリに Upwind を追加します。作業は開発依存関係 2 つ、スクリプト 2 つ、`next.config` の 1 行、`.gitignore` の 2 行だけです。ページ、ルート、コンポーネントは変更しません。完了すると、`upwind dev` がフロントドアの後ろでアプリを配信し、`upwind build` でも CI からの通常の `next build` でも、毎回デプロイ用バンドル `.arkor/` が生成されます。新しくアプリを作る場合は[クイックスタート](/docs/get-started/quick-start)をご覧ください。

すでに導入した場合は、[開発サーバーとビルドの動作を確認します](#check-that-it-works)。`upwind try` だけを実行した場合、変更は一時コピーにしか加わっていません。

**クライアント案件での利用を検討中ですか？** [クライアント案件で Upwind を評価する](/docs/get-started/client-projects)に、エージェントに渡す読み取り専用の依頼文と、発注元に見せる 1 ページのメモがあります。

## 変わる行のすべて

小さなアプリで `upwind migrate` が変更したのは、次の行だけです。**やめるときは、同じ行を元に戻します。**

```diff title="package.json"
   "scripts": {
-    "dev": "next dev",
-    "build": "next build",
+    "dev": "upwind dev",
+    "build": "upwind build",
     "start": "next start"
   },
   "devDependencies": {
-    "typescript": "^5.9.0"
+    "typescript": "^5.9.0",
+    "upwind": "0.10.0",
+    "@stayingupwind/adapter": "0.10.0"
   }
```

```diff title="next.config.ts"
+import { createRequire } from 'node:module';
 import type { NextConfig } from 'next';

 const nextConfig: NextConfig = {
+  ...(process.env.VERCEL ? {} : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
   reactStrictMode: true,
 };
```

```diff title=".gitignore"
+# the deployment bundle a build writes
+/.arkor/
+# this machine's own copy of the project's storage
+/.upwind/
```

|                                                                              | 導入するとき                                                                | やめるとき                                                               |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| ページ、ルート、コンポーネント                                               | 変更なし                                                                    | 変更なし                                                                 |
| 上の行                                                                       | [コマンド 1 つ](#let-upwind-migrate-do-it)か、[手作業](#add-upwind)で加える | [同じ差分を逆に当てる](#remove-upwind)                                   |
| ビルド                                                                       | アプリ自身の `next build` が、バンドルも書き出す                            | アプリ自身の `next build`                                                |
| Vercel にデプロイしている場合                                                | [同じコミットをこれまでどおりビルドする](#deploy-on-vercel-too)             | 戻すものはない                                                           |
| [ワークフロー](/docs/storage/workflow-sdk) :badge[次のリリース]{tone="next"} | コードの変更なし                                                            | コードの変更なし                                                         |
| データ                                                                       | 自分のアカウントかサーバーに置く                                            | [自分で削除](/docs/deploy/deployments#destroy-a-project)しないかぎり残る |

## 始める前に

次の条件を満たさないと、この後の手順で失敗することがあります。先に確認しておきましょう。

| 要件                                   | 理由                                                                                                                                                                                                                             | 確認方法                                         |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| **Node.js 24.10 以降**                 | `upwind` は `engines: { node: ">=24.10" }` を宣言しています。                                                                                                                                                                    | `node --version`                                 |
| **Next.js 16.2 以降の 16.x**           | 公開版の `upwind` と `@stayingupwind/adapter` は `peerDependencies: { "next": ">=16.2.0 <17" }` を宣言しています。Next.js の Adapter API が安定版になったのは 16.2 です。それ以前は形式の異なる実験的なフックしかありません。    | `npm ls next` または `package.json` の `next`    |
| **アプリに `next` がインストール済み** | Upwind は Next.js を同梱していません。`upwind dev` と `upwind build` はアプリのディレクトリーから `next` を解決し、見つからなければ起動しません。                                                                                | `node -p "require.resolve('next/package.json')"` |
| **Turbopack によるビルド**             | アダプターは Turbopack の出力を前提としています。サーバーでレンダリングするルートの webpack ビルドは実験的です。静的エクスポート（`output: 'export'`）はどちらのバンドラーでも扱えます。[webpack](#webpack) を参照してください。 | `build` スクリプトに `--webpack` がないこと      |
| **アカウント不要**                     | インストール、実行、ビルドにアカウントや認証情報は不要です。コマンドは[匿名の利用状況データ](/docs/resources/faq#does-upwind-collect-data-about-how-i-use-it)を送信しますが、1 つのコマンドで無効にできます。                    | —                                                |

App Router と Pages Router の両方に対応し、混在も可能です。`proxy.ts` と非推奨の `middleware.ts`、`"use cache"` と Partial Prerendering、Server Actions、`next/image`、`next/og`、エッジランタイムのルート、WebAssembly も使えます。全一覧と未対応の機能は [Upwind で配信できるもの](/docs/concepts/nextjs-support)をご覧ください。npm パッケージもそのまま使えます。ネイティブアドオンが必要な一部のパッケージには、[代わりに使えるもの](/docs/develop/npm-packages#native-addons)があります。

:::note[セキュリティー修正が含まれる Next.js のバージョン]
Upwind はアプリにインストールされた Next.js をバージョンにかかわらず実行します。ただし、Upwind が把握しているセキュリティー修正を含む最新リリース（0.10.0 のパッケージでは 16.5.2）より古い場合は、`upwind dev` とアダプターがどちらもアドバイザリーへのリンク付きで警告します。警告が出たら Next.js を更新してください。
:::

:::prompt{title="このアプリで Upwind を試す（コピーを使用）" description="アプリのディレクトリーで作業するコーディングエージェントに貼り付けてください。一時的なコピーでインストール、ビルド、チェックを行います。その際にアプリのコードを実行しますが、元のプロジェクトは変更しません。"}
この Next.js アプリが Upwind（Next.js 用デプロイアダプター、https://github.com/arkorlab/upwind）で動くかどうかを、一時的なコピーで試して調べてください。このプロジェクトは信頼しているので、コピーでのインストールとコードの実行は構いません。プロジェクトの変更、ログイン、デプロイ、push はしないでください。

1. `postinstall` や `prepare` など、インストール時に自動で実行されるスクリプトを、試用で実行される最後のコミットの内容で読んでください。データベースのマイグレーションのように、プロジェクトの外に書き込むものがあれば、先に進む前に私に確認してください。
2. npm がプロジェクトの `.npmrc` を読まないよう、プロジェクトの外の新しい空のディレクトリーから `npx --yes upwind@latest try <アプリのディレクトリー> --json` を実行してください。重要な動的ページとルートハンドラーには、`--path /blog/hello` のように実在するアドレスを `--path` で 1 つずつ指定してください。このコマンドは、最後のコミットをコピーし、コピーに Upwind を設定して、インストール、ビルド、チェックを行い、最後にコピーを削除します。長くかかることがあるので、バックグラウンドで実行するか、制限時間を長く設定してください。Node.js が 24.10 より古い場合、`upwind` は代わりに実行するコマンドを表示して停止します。
3. JSON を読んでください。`verdict` が `stopped` で `needsDecision` が true なら、作業を止めて、何を決める必要があるか（複数のアプリのうちどれを試すか、Next.js を更新するかなど）を知らせてください。私の代わりに決めないでください。理由が `next-unknown` だけで、アプリが `latest` のようなタグで Next.js を指定している場合は、手順 2 の空のディレクトリーで、そのタグが指すバージョンを調べてください（`latest` なら `npm view next@latest version`）。次に、プロジェクトを一時ディレクトリーに clone し、その中のアプリの `package.json` に調べたバージョンを書いてコミットしてから、clone を指定して実行してください。
4. アプリに環境変数が必要な場合も、私の値は使わないでください。テスト用に作った値をプロジェクトの外のファイルに書き、`--env-file <その絶対パス>` を付けて実行し直してください。
5. 失敗した場合は、`error`、`check.failures`、`pages` を読んでください。詳しく調べるときは `--keep` を付けて実行し直します。コピーは `copy` の示す場所に残ります。その中のアプリのディレクトリーで、私の本番環境の値がないシェルから `./node_modules/.bin/upwind inspect <パス>` を実行すると、ページのエラーの原因を確認できます。同じように `VERCEL=1 ./node_modules/.bin/next build` を実行すると、Upwind なしでビルドできるかどうかが分かります。コピーは `--env-file` の内容を引き継がないので、`inspect` には同じファイルを指定し、ビルドでは環境変数そのものを設定してください。ビルドのログにまだ Upwind の名前が出る場合は、コピーの `next.config` から `adapterPath` を取り除いて、もう一度ビルドしてください。終わったら、そのコピーを削除してください。アプリのコードは変更しないでください。

まだリクエストしていない重要なページが `notVerified` にある場合は、そのページを `--path` に指定して、もう一度実行してください。そのうえで、試したコミットとバージョン、応答したページとその内容、失敗と手作業の手順（ファイル名付き）を報告してください。
:::

## 先にコピーで試す

`upwind try` を使うと、アプリを変更する前に、Upwind で動作するかどうかを確かめられます。

```sh
npx upwind@latest try
```

現在のコミットを一時ディレクトリーにコピーし、そこで Upwind の設定、インストール、ビルド、[`upwind preview --check`](/docs/deploy/preview)、トップページの確認を行い、最後にコピーを削除します。元のファイルは変更せず、デプロイも行わず、アカウントも必要ありません。作業中の変更も含めて試すには、先にコミットしてください。まだどのコミットにも含まれないプロジェクトだけは、今のファイルをコピーします。動的ページと Route Handler は自動では確認しないので、確かめたいものを `--path /blog/hello` のように指定し、確認していない項目はレポートの `notVerified` で確かめてください。テスト用の値は `--env-file` で渡します。コピーに含めるものと除外するものは [`upwind try`](/docs/reference/cli#upwind-try) を参照してください。

動的ルートには `--path /shop/blue` のように実際に処理する URL を指定してください。静的ページ `/shop/about` の成功から、商品ページの動作はわかりません。:badge[次のリリース]{tone="next"} [JSON の `matchedRoute`](/docs/reference/cli#upwind-try) で、両方のリクエストが同じルートに届いたか確認できます。

## `upwind migrate` に任せる

`upwind migrate`（`upwind init` も同じコマンドです）はアプリを読み取り、何かを変更する前に、何を変更するかを示します。

```sh
npx upwind@latest migrate --dry-run
```

`npx` は Node.js に付属しており、アプリがどのパッケージマネージャーを使っていても実行できます。`pnpm dlx` と `bunx` でも実行できます。`yarn dlx` は使わないでください。デフォルトの Plug'n'Play では、`migrate` がアプリの `package.json` を読み取れません。

まだ信頼できないチェックアウトを調べるときは、npx がその `.npmrc` を読み込まないように、外にある空のディレクトリーから実行してください（`npx upwind@latest migrate /path/to/app --dry-run`）。

報告する内容は、アプリが求める Node.js と Next.js、インストールに使われているパッケージマネージャー、ワークスペース内のアプリかワークスペースのルートか、`dev` と `build` のスクリプト、Vercel、OpenNext、Wrangler から引き継ぐものです。`wrangler.json`、`wrangler.jsonc`、`wrangler.toml` の各部分には、**ready**（`deploy.bindings` でそのままバインドできる）、**manual**（自分で行う手順がある）、**not supported**（`upwind deploy` がまだ対応していない）、**not needed**（Upwind では不要）のいずれかが付きます。各項目にはバインディングの名前と種類が示されます。値、ID、接続文字列は表示せず、プロジェクトから読み取って表示する内容の制御文字はエスケープします。最後に、各ファイルへの変更を差分で示します。

`--dry-run` は何も書き込まず、何もインストールせず、アプリのコードを一切実行せず、アカウントにも接続しません。フラグを付けない場合、ターミナルでは `Apply these changes to N files? [y/N]` と尋ね、`y` と答えたときだけ書き込みます。ターミナル以外や CI では何も書き込みません。`--apply` は確認せずに書き込み、`--json` はレポートを 1 つの JSON オブジェクトとして出力します。

変更するのは次のものだけで、それ以外はコメントや書式も含めてそのまま残します。

- `package.json` では、`upwind` と `@stayingupwind/adapter` を CLI と同じバージョンで厳密に指定して追加し、`dev` と `build` スクリプトの `next dev` と `next build` を置き換えます。`upwind` が受け付けないフラグ、ラッパー（`dotenv -- next dev`）、2 つ目のコマンドを含むスクリプトは変更せず、必要な手順を示します。:badge[次のリリース]{tone="next"} pnpm、Yarn、Bun のワークスペースで、この 2 つのパッケージが `catalog:` で宣言されている場合も変更しません。カタログに設定するバージョンを示します。
- `next.config.*` では、[`next.config` の設定](#configure-nextconfig)にある `adapterPath` の行を追加します。ファイルが複数ある場合は、Next.js が読み込むものに追加します（`.js`、`.mjs`、`.ts`、`.mts` の順。0.10.0 以前では順序が異なります）。対象は、設定がファイルの最上位にある 1 つのオブジェクトとして見つかる場合です。`export default { … }`、`module.exports = { … }`、または 1 つのオブジェクトとして宣言してエクスポートした `const` が該当します。ラップされた設定、計算で作られた設定、別のオブジェクトを展開している設定（展開元の `adapterPath` が優先されます）は変更せず、追加すべき行を示します。`{` と同じ行に設定を書いているオブジェクトも同様です。:badge[次のリリース]{tone="next"} Workflow SDK の `withWorkflow(…)` がラップする設定には、その中に行を追加します。`vercel.json` や `.vercel/` がある場合は、Vercel が従来どおりにビルドできるよう、この行を追加しません。追加する場合も、[Vercel にもデプロイする](#deploy-on-vercel-too)と同じく、`VERCEL` が未設定のときだけアダプターを指定する形にします。Vercel の設定をすべてダッシュボードで行っているプロジェクトには、どちらのファイルもないためです。
- `.gitignore` には `/.arkor/` と `/.upwind/` を追加します。

Next.js や Node.js は更新しません。Upwind が対応しないバージョンであればその旨を示し、何も変更しません。独自の Next.js を持たないワークスペースのルートで実行すると、実行すべきアプリを示します。アプリはフォルダー名に関係なく 4 階層下まで探し、ワークスペースではないフォルダーの下にあるアプリも見つけます。インストール前は、Next.js のバージョンをロックファイル（npm、pnpm、Yarn、Bun）から読み取り、`catalog:` はロックファイルまたはカタログから解決します。ロックファイルがない状態の `latest` のように判断できないバージョンは、対応しているとは見なしません。先にインストールするよう示して停止します。確認を求めている間に変更されたファイルには書き込みません。0.10.0 以前では、途中で失敗しても書き込み済みの変更は残ります。表示されたファイルを確認し、もう一度実行してください。変更後のプロジェクトでもう一度実行しても、何も変更しません。

**ブランチを切り替えたら**、インストール済みの Next.js が `package.json` の指定と合うか確認してください。0.10.0 以前の診断では、ロックファイルや指定範囲よりインストール済みのバージョンが優先されます。一致しない場合は、ビルド対象のブランチの依存関係をインストールしてから再診断してください。

**ビルドスクリプトが `next build site` のようにサブディレクトリーを指定する場合**は、`next` や `deployPlan` に従う前にパスを確認してください。0.10.0 以前では、スクリプトには `site` が残りますが、案内されるコマンドと追加される除外規則はパッケージのディレクトリーを対象にします。インストール後、そこから `npx upwind build site` と `npx upwind preview site --check` を実行します。`site/next.config.*` を確認し、パッケージの `.gitignore` で `/site/.arkor/`、`/site/.upwind/`、`/site/.next/` を除外してください。

**移行手順の変更点** :badge[次のリリース]{tone="next"}

- インストール済みの Next.js が `package.json` やカタログの指定範囲から外れている場合、書き込む前に診断を停止します。対象ブランチの依存関係をインストールしてから、もう一度診断してください。
- `next build site` のような単純なスクリプトなら、`site` にある設定を読み、案内するコマンドにも `site` を付けます。設定の変更先は `site/next.config.*` で、上記の 3 つの除外規則はパッケージの `.gitignore` に追加します。ディレクトリーがない場合や、絶対パス、ワークスペース外のパス、シンボリックリンクを指定した場合は停止します。同じワークスペース内の別のパッケージをビルドする場合は、そちらの設定と除外規則を自分で確認してください。
- ラッパーを使うビルド、複数のコマンドを含むビルド、ターゲットを指定したビルドは書き換えません。案内されるチェックでは Workers 向けの `upwind build` を直接実行し、追加のコマンドは省くため、事前に手動の手順を確認してください。
- CLI とアダプターの `catalog:` 指定は維持します。カタログが両方をこの CLI と同じバージョンに固定していなければ、インストール前に自分で更新してください。
- 途中で書き込みに失敗した場合は、それまでの変更を元に戻そうとします。その間に別の編集が入ったファイルには触れません。JSON レポートの `written` にパスが残っていたら、再実行する前に確認してください。

最後に、自分で行う手順と移行の完了を確かめるチェックを示します。プロジェクトのパッケージマネージャーでインストール、ビルド、`upwind preview --check` の順に実行します。`upwind deploy --dry-run` は Cloudflare の認証情報を読み取ることがあるため、初めてデプロイするときまで実行を待ちます。`--json` では、`next` ではなく `deployPlan` に入ります。

`vercel.json` に cron ジョブがあり、ルートが `CRON_SECRET` を読み取る場合は、プレビューとデプロイにその値を渡す方法も手順に含めます。pnpm を使っていて、`upwind` が持ち込むビルドスクリプトを実行するかどうかを `pnpm-workspace.yaml` がまだ指定していない場合、自分で行う最初の手順は `allowBuilds` に `esbuild: true` と `workerd: false` を追加することです。pnpm 11 以降は、これがないとインストールを中断します（[`ERR_PNPM_IGNORED_BUILDS`](/docs/resources/troubleshooting#pnpm-stops-at-err_pnpm_ignored_builds) を参照）。このファイルを設定として読み取れない場合（構文エラー、キーの重複、最上位がマッピングでない場合など）は、そのことと、ファイルに必要な内容を示します。

:::prompt{title="upwind migrate でこのアプリを移行する" description="アプリのディレクトリーで作業するコーディングエージェントに貼り付けてください。診断を実行して変更内容を示し、同意したときだけ書き込みます。"}
npm がプロジェクトの `.npmrc` を読み取らないように、プロジェクトの外に新しく作った空のディレクトリーから `npx upwind@latest migrate <アプリのディレクトリー> --dry-run` を実行してください（アプリのパッケージマネージャーが何であっても、このコマンドを使ってください）。ファイルを自分で編集したり、まだ何かをインストールしたりしないでください。

1. 「project」の下に表示された内容、manual または not supported と示された Wrangler の項目すべて、各ファイルについて示された変更を報告してください。
2. Next.js や Node.js のバージョン、またはワークスペースのルートであることを理由に何も変更しなかったと表示された場合は、作業を止めて表示内容を知らせてください。
3. 同じ空のディレクトリーから `--dry-run` の代わりに `--apply` を付けて再実行する前に、私に確認してください。コマンドの質問に自分で答えないでください。このプロジェクトを信頼しているかどうかも私に確認してください。その後のインストールとチェックは、プロジェクトの `.npmrc` を使い、プロジェクトのコードを実行するためです。
4. 私が両方に同意し、変更が書き込まれたら、残された手順のうちインストールやビルドに必要なものを行い、最後に示されたチェックを順番に実行して、それぞれの結果を報告してください。今回のビルドが成功し、`wrote .arkor/bundle.json` と表示された場合だけプレビューしてください。`upwind deploy --dry-run` は Cloudflare の認証情報を読み取ることがあるため、私がデプロイを依頼しない限り実行しないでください。
5. ビルドと `upwind preview --check` の結果を分けて報告し、未検証のルートも示してください。このアプリで開発サーバーの状態を `/__upwind` で見る手順と、ビルドを手元の Workers で開くコマンドを教えてください。
6. 私が依頼しない限り、チェックを通すためにアプリのコードを変更しないでください。
:::

## Upwind を追加する

:::::steps
1. CLI とアダプターをインストールする

   ::pm{type="install" pkg="upwind @stayingupwind/adapter" dev}

   `upwind` は手元で実行するコマンド、`@stayingupwind/adapter` は `next build` の中で動いてバンドルを書き出すアダプターです。どちらも開発依存関係に追加します。アプリからはどちらもインポートせず、デプロイに必要なものはアダプターがビルドする Function にまとめます。

   2 つは**同じバージョン**に揃えてください。Upwind の全パッケージは同じバージョンで同時にリリースされます。バージョンの不一致は[トラブルシューティング](/docs/resources/troubleshooting)にあるエラーのよくある原因です。更新も一緒に行ってください。

2. スクリプトを Upwind に切り替える

   ```json title="package.json" {3-4}
   {
     "scripts": {
       "dev": "upwind dev",
       "build": "upwind build"
     }
   }
   ```

   - **`upwind dev`** はフロントドアの後ろでプロジェクトの Next.js 開発サーバーを起動します。`next dev` と同じ `-p, --port` と `-H, --hostname`、ディレクトリー、[Workers AI](/docs/storage/ai) 用の `--remote-ai` を受け付けます。その他の `next dev` のフラグ（`--turbopack`、`--webpack`、`--experimental-https`、`--inspect`）を指定するとエラーになります。Next.js 16 は Turbopack がデフォルトなので、`next dev --turbopack` は `upwind dev` だけで十分です。
   - **`upwind build`** はアダプターを指定してプロジェクトの `next build` を実行します。受け付けるのはディレクトリーと `--target` だけです。`next build` 固有のフラグ（`--debug`、`--profile`、`--no-lint`、`--webpack`）は転送されず、エラーになります。必要なら `next build` を直接実行します。手順 3 で `adapterPath` を設定すれば同じバンドルが生成されます。:badge[次のリリース]{tone="next"} `--webpack` だけは `next build` に転送します。`upwind deploy` も同じです。[webpack](#webpack) をご覧ください。
   - **他のスクリプトはそのまま残します。** Upwind に `start` スクリプトは不要です。理由と Node.js サーバー用の設定は [start スクリプトがないのはなぜですか？](/docs/resources/faq#why-is-there-no-start-script)で説明します。OpenNext を実行するスクリプトは例外です。[OpenNext から移行する](/docs/get-started/from-opennext)をご覧ください。

   | 変更前                          | 変更後                                                                             |
   | ------------------------------- | ---------------------------------------------------------------------------------- |
   | `next dev`                      | `upwind dev`                                                                       |
   | `next dev --turbopack`          | `upwind dev`                                                                       |
   | `next dev -p 4000`              | `upwind dev -p 4000`                                                               |
   | `next dev -H 0.0.0.0`           | `upwind dev -H 0.0.0.0`                                                            |
   | `next dev --experimental-https` | HTTPS が必要な作業では `next dev` を維持。`upwind dev` は HTTPS 非対応             |
   | `next build`                    | `upwind build`                                                                     |
   | `next build --webpack`          | `next build --webpack` を維持して `adapterPath` を設定。[webpack](#webpack) を参照 |
   | `next build --debug`            | `next build --debug` を維持して `adapterPath` を設定                               |

3. `next.config` でアダプターを指定する

   `upwind build` は自分でアダプターを指定するため、この手順は任意ですが、**設定をおすすめします**。`adapterPath` を設定すれば、Upwind を使わない CI、スクリプト、ホストなどから通常の `next build` を実行しても同じバンドルが生成されます。

   ::::tabs{sync="next-config"}
   :::tab[next.config.ts]
   ```ts title="next.config.ts" {1,6}
   import { createRequire } from 'node:module';

   import type { NextConfig } from 'next';

   const config: NextConfig = {
     adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```
   :::

   :::tab[next.config.mjs]
   ```js title="next.config.mjs" {1,5}
   import { createRequire } from 'node:module';

   /** @type {import('next').NextConfig} */
   const config = {
     adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
   };

   export default config;
   ```
   :::

   :::tab[next.config.js (CommonJS)]
   ```js title="next.config.js" {3}
   /** @type {import('next').NextConfig} */
   const config = {
     adapterPath: require.resolve('@stayingupwind/adapter'),
   };

   module.exports = config;
   ```
   :::
   ::::

   既存の設定オブジェクトにこの行を加え、他はそのままにします。パッケージ名を書かずにパスを解決する理由は、[なぜ `createRequire` を使うのか](#why-createrequire-and-not-the-package-name)で説明します。

4. Upwind の出力を Git の管理対象から外す

   ```gitignore title=".gitignore"
   # ビルドで生成するデプロイ用バンドル
   /.arkor/

   # `upwind dev` と `upwind build` がバインドするプロジェクトのストレージのローカルコピー
   /.upwind/
   ```

   `.arkor/` はビルドごとに書き換わります。`.upwind/` にはローカルの D1、KV、R2 のデータと開発用の認証シークレットが入り、デプロイ先からは参照されません。どちらも Git には含めません。除外しないと、Tailwind CSS が[中の単語をクラス名として扱います](/docs/resources/troubleshooting#the-stylesheet-has-classes-that-nothing-uses)。

5. 開発サーバーを起動する

   ::pm{type="run" script="dev"}

   ```console nocopy
     upwind 0.10.0 dev
     - Local:     http://127.0.0.1:3000
     - Internal:  http://127.0.0.1:3000/__upwind

     Applying modifyConfig from upwind
   ✓ Running next.config.ts took 130ms
     ✓ Next.js 16.5.3 ready in 971ms
   ```

   `Local` の URL でアプリを開き、続けて [`/__upwind` で起動状況を確認します](#check-that-it-works)。`Applying modifyConfig from upwind` は Next.js がアダプターを読み込んだというログです。[`turbopack.root` の警告](/docs/resources/troubleshooting#the-turbopackroot-warning)とは別です。

6. Ctrl-C で開発サーバーを停止してビルドする

   ::pm{type="run" script="build"}

   今回のビルドが成功し、`wrote .arkor/bundle.json` と表示されたか確認します。Node.js 向けのビルドでは、以前の Workers 用バンドルが `.arkor/` に残ることがあります。新しい Workers 用バンドルが生成されなかったら、先に[ビルドの問題](#if-the-build-fails)を確認してください。

7. Workers での動作を手元で試す

   ::pm{type="exec" cmd="upwind preview"}

   [プレビュー](/docs/deploy/preview)の URL でアプリを開きます。`next start` が配信するのは通常の Next.js ビルドです。`upwind preview` は `.arkor/` を手元の Workers ランタイムで配信します。Cloudflare アカウントは不要です。

   `proxy.ts` や `middleware.ts` があれば、[マッチャー](/docs/concepts/requests#middleware)の対象の URL と対象外の URL を 1 つずつ開きます。たとえば、ログイン前に会員用ページだけがログイン画面にリダイレクトされるか確かめます。
:::::

## 動作確認

### 開発サーバー

`next dev` と同じ HTML や `/_next/static/…` が表示されるのは正常です。`adapterPath` を設定すると `next dev` でもアダプターのログが出ます。[Upwind の開発サーバー](/docs/develop/dev-server#how-to-tell-upwind-is-running)を確認するときは、プレビューが動いていれば Ctrl-C で止めて、`dev` スクリプトを実行します。以下の 2 つの例の `http://127.0.0.1:3000` は、ホスト名とポートを含む `Local` の URL 全体に置き換えてください。

次のコマンドで現在の状態を 1 回だけ確認できます。起動中は `503`、Next.js の準備が整うと `200` が返ります。CI では[待ち時間の上限を決めて起動を待ちます](/docs/develop/dev-server#wait-for-the-server-from-a-script)。

```sh
curl -i http://127.0.0.1:3000/__upwind/health
```

`/__upwind` は現在の実行状況を示します。`adapter` に注目してください。`upwind dev` がプロジェクトから解決したアダプターのパスが入り、見つからなければ `null` になります。

```console
$ curl -s http://127.0.0.1:3000/__upwind
{
  "upwind": "0.10.0",
  "next": "16.5.3",
  "ready": true,
  "address": "http://127.0.0.1:3000",
  "prefix": "/__upwind",
  "projectDir": "/home/you/app",
  "adapter": "/home/you/app/node_modules/@stayingupwind/adapter/dist/index.js",
  "startedAt": "2026-12-23T14:59:30.959Z",
  "readyInMs": 971,
  "endpoints": [
    "/__upwind",
    "/__upwind/health"
  ]
}
```

アダプターが未インストールでも、開発サーバーはアプリを配信し、`/__upwind` に応答します。その際、次のメッセージが表示されます。

```text nocopy
upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first
```

### ビルド

```console
$ ls .arkor
blobs  bundle.json  dependencies.json
```

- `bundle.json` はデプロイのマニフェストです。`functions` には `app` Function が記載され、アプリに `proxy.ts` または `middleware.ts` があれば `middleware` Function も記載されます。
- `dependencies.json` は確認用に、各 Function に含めるものとインポートするものを記録します。
- `blobs/` にはすべての静的ファイル、プリレンダリング結果、Function のコードが、各内容の SHA-256 を名前として格納されます。

各フィールドは[ビルド出力](/docs/concepts/build-output)で説明します。ローカルビルドで次の警告が出るのは正常です。

```text nocopy
@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_…. Assets will not carry a deployment id.
```

ホストはデプロイするビルドに `NEXT_DEPLOYMENT_ID` を設定します。自分で設定する場合は、警告の例のように `dpl_` に Base58 の 21 文字が続く、アダプターが生成する形式のデプロイ ID だけを使ってください。`dpl_test` など他の形式では `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got <value>` でビルドが失敗します。

## `next.config` の設定

### パッケージ名ではなく `createRequire` を使う理由

`next build` はアダプターを**パスで**読み込みます。パスの解決元は設定ファイルではなく Next.js 自身のモジュールです。`adapterPath: '@stayingupwind/adapter'` のようにパッケージ名だけを書くと Next.js の隣を探しますが、pnpm のデフォルトのように `node_modules` を厳密に分離する環境では、そこにアダプターがありません。設定ファイル内で解決すれば、**プロジェクト自身**がインストールしたものを指定できます。

`createRequire(import.meta.url)` を使うと、Next.js がどのように設定ファイルを読み込んでも、そのファイルの場所を基準に解決されます。

- ES モジュールとして読み込む場合、`import.meta.url` は設定ファイル自身を指します。
- Next.js がデフォルトで `next.config.ts` を読み込むときのように CommonJS に変換する場合、同じディレクトリーにあるコンパイル済み設定ファイルの URL になります。

どちらもプロジェクトを基準に解決します。現在の作業ディレクトリーを基準にすると（`path.resolve('node_modules/…')`）、別の場所から `next build ./apps/web` を実行したときに誤ったパスになります。CommonJS の `next.config.js` では `require.resolve` がもともとファイルを基準に解決するので、他の処理は不要です。

### アダプターの優先順位

アダプターの指定方法には次の 3 通りがあります。Next.js はこの順に読み、最初に見つかった指定を使います。

| 指定元                         | 設定する人・ツール                           | 補足                                                                                                                                                                                                                                                                 |
| ------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `next.config` の `adapterPath` | 開発者                                       | Vercel を含むすべての環境で環境変数より優先されます。                                                                                                                                                                                                                |
| 環境変数 `NEXT_ADAPTER_PATH`   | `upwind dev`、`upwind build`、ホスト、開発者 | 環境変数に指定がなければ、`upwind dev` と `upwind build` はプロジェクトから解決したアダプターを設定します。`upwind build` 向けに `.env` ファイルで設定することはできません。ビルドがこの変数を明示的に渡し、Next.js はプロセスにすでにある変数を変更しないためです。 |
| 指定なし                       | —                                            | どちらも指定せず通常の `next build` を実行すると、バンドルは生成されません。                                                                                                                                                                                         |

`adapterPath` がなくても `upwind build` はアダプターを指定し、バンドルを書き出します。アダプターが未インストールなら、バンドルのないままビルドが完了するのを防ぐため、実行前に停止します。

```text nocopy
upwind: @stayingupwind/adapter is not installed in /home/you/app, and without it a build produces no deployment bundle — install it, or run `next build` if that is what you meant
```

### ホストにアダプターを選ばせる

アプリをビルドするホストが `NEXT_ADAPTER_PATH` で独自のアダプターを指定することがあります。`next.config` の `adapterPath` は環境変数より優先されるので、無条件に書くとホストの指定を上書きします。選択をビルド側に任せるには、このドキュメントサイトの `next.config.ts` と同じく、環境変数に指定がないときだけインストール済みのアダプターを指定します。

```ts title="next.config.ts" {5-6,9-11}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const namedAdapter = process.env.NEXT_ADAPTER_PATH;
const environmentNamesAdapter = namedAdapter !== undefined && namedAdapter !== '';

const config: NextConfig = {
  ...(environmentNamesAdapter
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
};

export default config;
```

### Vercel にもデプロイする

ビルドでアダプターを指定すると、そのアダプターがデプロイを引き受けます。Vercel ではこの役割を Vercel に任せます。アダプターを指定すると `next build` は Vercel が読み取らない `.arkor/` にバンドルを書き出し、Vercel のビルドで通常生成されるファイルトレースを出力しなくなります（Next.js 16.3 で `.next/` に `next-server.js.nft.json` と `next-minimal-server.js.nft.json` がないことを確認）。Vercel は毎回のビルドで `VERCEL` を設定するため、両方にデプロイするプロジェクトでは `VERCEL` が未設定のときだけアダプターを指定します。

```ts title="next.config.ts" {5,8-10}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const onVercel = process.env.VERCEL !== undefined && process.env.VERCEL !== '';

const config: NextConfig = {
  ...(onVercel
    ? {}
    : { adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter') }),
};

export default config;
```

`VERCEL` が設定済みで `NEXT_ADAPTER_PATH` が未設定なら、通常の `upwind build` は Vercel が提供する Node.js でプロジェクトの `next build` を実行します。Node.js 22 でも動作します。アダプターの指定は `next.config` に任せ、ローカルストレージを公開せずに次のメッセージを表示します。

```text nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

そのため `next.config` の条件分岐が重要です。`upwind build` が指定を省いても設定ファイルの指定は有効です。条件付きにすれば、1 つの `build` スクリプトを両方で使えます。Vercel 上で Vercel へのデプロイではなくバンドルを生成するジョブでは `NEXT_ADAPTER_PATH` を設定してください。詳しくは [Vercel へのデプロイ](/docs/deploy/vercel)をご覧ください。

## モノレポと pnpm

Upwind は実行する `next`、指定するアダプター、`@stayingupwind/sdk` をすべて**アプリのディレクトリー**から解決します。リポジトリーのルートや `upwind` 自体のインストール先は基準になりません。ワークスペースでは次の点に注意してください。

- **アプリ自身の `package.json` で `next` と同じ場所に `upwind` と `@stayingupwind/adapter` を追加します。** アプリからアダプターを解決でき、アプリの Next.js がアダプターのピア依存関係として検証されます。
- **`next.config` で `createRequire(import.meta.url).resolve(…)` を使います。** [前述](#why-createrequire-and-not-the-package-name)のとおり、パッケージ名だけでは `next build` が Next.js 自身のモジュールから解決します。pnpm ではそのモジュールはストア内にあり、アプリの依存関係が見えません。
- **アプリのディレクトリーでスクリプトを実行します。** `pnpm --filter web dev` がその例です。`upwind dev apps/web`、`upwind build apps/web` のようにディレクトリーを渡してもかまいません。各コマンドは 1 つのディレクトリーを絶対パスに解決し、すべての処理でその場所をプロジェクトとして扱います。
- **ビルド中のストレージ。** `upwind build` はアプリから `@stayingupwind/sdk` が見える場合だけ、プリレンダリングするページにプロジェクトのローカルストレージを公開します。SDK はアプリのディレクトリーから探します。pnpm は依存関係を上位に集約しないため、アプリのディレクトリーから上位にある `node_modules/.pnpm` ストアも調べます。ワークスペース内の別パッケージが SDK に依存する場合も対象です。ストレージを読むプロジェクトは 1 つのビルドワーカーでプリレンダリングします。[ストレージ](/docs/storage/overview)をご覧ください。
- **ストレージは 1 プロセスずつ使います。** ローカルストレージのディレクトリーを使えるのは一度に 1 プロセスです。**同じアプリ**の開発サーバーとビルドを同時には実行できません。開発サーバーを 2 つ同時に起動することもできません。同じワークスペースでも別のアプリにはそれぞれ専用の `.upwind/` があります。

## webpack

Upwind での開発には Turbopack を使います。`upwind dev` は Next.js 16 のデフォルトである Turbopack をそのまま使い、`--webpack` は受け付けません。

本番ビルドの対応状況は次のとおりです。

| ビルド                                   | 対応状況                                                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `next build`（Turbopack）                | 対応                                                                                                 |
| `next build --webpack`、静的エクスポート | 対応。静的エクスポートにはビルド済みのサーバーコードが含まれないため、どちらのバンドラーでも利用可能 |
| `next build --webpack`、SSR と PPR       | Cloudflare Workers 上で、Next.js のデフォルトの Node.js ルートランタイムを使うページに実験的に対応   |

`upwind build` は `next build` にフラグを渡さないため、webpack でビルドする場合は必ず `next.config` で `adapterPath` を設定してから直接実行します。

::pm{type="exec" cmd="next build --webpack"}

これは[通常の `next build`](/docs/concepts/caching#a-plain-next-build) です。Workers ではキャッシュホストがないため、再検証もキャッシュも行われません。`upwind deploy` はこのビルドをデプロイできません。

:badge[次のリリース]{tone="next"} `upwind build` と `upwind deploy` は `--webpack` を受け付け、`next build` に転送します。それ以外はいつものビルドと同じです。アダプターとランタイムキャッシュのホストを指定してビルドし、デプロイもできます。

::pm{type="exec" cmd="upwind build --webpack"}

::pm{type="exec" cmd="upwind deploy --webpack"}

ビルドを行う実行には毎回このフラグを付けてください。付けないと Turbopack でビルドします。`next.config` に `webpack` 関数がある場合、Next.js は Turbopack でのビルドを中止します。`upwind deploy --prebuilt` は、`upwind deploy --build-only --webpack` でビルドしたものをデプロイします。[`upwind migrate`](#let-upwind-migrate-do-it) は `next build --webpack` のスクリプトを書き換えるときにこのフラグを残し、[`upwind try`](#try-it-on-a-copy-first) もこのフラグを付けてビルドします。

webpack のサーバー側の `output.chunkFilename` を変更する場合は、`lazy/[name].js` のように Next.js の `server/chunks` 以下の相対 `.js` パスとし、`.` や `..` のセグメントを含めないでください。Worker はトレースされたファイル名でチャンクを探すため、アダプターはそれ以外の名前を拒否します。

## ビルドに失敗した場合

デプロイ後に動かないバンドルのビルドは**意図的に失敗させます**。アダプターはアップロード前にすべての Function を検査し、動かないとわかっているものを拒否します。各メッセージは `upwind:` または `@stayingupwind/adapter:` で始まり、原因を示します。初回ビルドでよくあるものを挙げます。

| メッセージ                                                                                                               | 対処方法                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ``no `next` is installed in …``                                                                                          | `next` をアプリ自体にインストールするか、コマンドにアプリのディレクトリーを渡してください。                                                                                                      |
| `@stayingupwind/adapter is not installed in …`                                                                           | アダプターをアプリの開発依存関係に追加します。                                                                                                                                                   |
| `… could not patch …: …; this Next.js version is not supported`                                                          | Next.js がアダプターの想定より新しいバージョンです。`>=16.2.0 <17` の範囲のリリースを使い、問題を報告してください。                                                                              |
| `the app Function would not run:` に続いて一覧                                                                           | [Function を実行できない](/docs/resources/troubleshooting#the-function-would-not-run)をご覧ください。                                                                                            |
| :badge[次のリリース]{tone="next"} `the app Function loads native Node.js addons, which Workers cannot run:` に続いて一覧 | 各パッケージの代わりに、メッセージが示すものを使ってください。方法は[npm パッケージ](/docs/develop/npm-packages#native-addons)にあります。                                                       |
| `the app server bundle is … MiB, over the 64.0 MiB limit`                                                                | Function が大きすぎてアップロードできません。[アプリを分割できない場合](/docs/develop/large-apps#when-an-app-cannot-be-split)をご覧ください。                                                    |
| `<route> does not fit in a Worker` :badge[次のリリース]{tone="next"}                                                     | 1 つのルートが大きすぎます。ルートは分割できません。エラーにはそのルートの大きいファイルが表示されます。[場合ごとの対処法](/docs/develop/large-apps#when-an-app-cannot-be-split)をご覧ください。 |
| `@stayingupwind/adapter: upwind.config.ts: …`（または `vercel.json`、`upwind.json` など）                                | ビルドで扱えない cron スケジュールまたは設定値を確認します。                                                                                                                                     |

:badge[次のリリース]{tone="next"} 成功したビルドの最後に `Workers cannot run these parts of the packages this application uses` と表示されることがあります。その部分を使うルートがなければ、対応は不要です。[ビルドが知らせること](/docs/develop/npm-packages#what-the-build-tells-you)をご覧ください。

[トラブルシューティング](/docs/resources/troubleshooting)に各メッセージの原因と対処方法を掲載しています。該当するものがない場合や、ビルドが成功しても `next start` と配信結果が異なる場合は、Next.js のバージョン、`next.config`、メッセージ全文を添えて [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。

## Upwind を削除する

Upwind は自分で追加した行以外にソースを変更しません。導入時の変更を元に戻すだけで削除できます。

::::steps
1. スクリプトを元に戻す

   `dev` を `next dev` に、`build` を `next build` に戻し、以前のフラグも復元します。

2. `adapterPath` を削除する

   `next.config` から `adapterPath` の行を削除し、他で使っていなければ `createRequire` のインポートも削除します。これで `next build` は `.next/` だけを生成します。

3. パッケージをアンインストールする

   `devDependencies` から `upwind` と `@stayingupwind/adapter` を削除します。追加していれば `@stayingupwind/sdk` と `@stayingupwind/auth` も削除し、パッケージマネージャーで再度インストールします。

4. ローカルディレクトリーを削除する

   ```sh
   rm -rf .arkor .upwind
   ```

   :::danger
   `.upwind/` には**ローカル**のデータベース、キーバリュー、オブジェクトのデータとローカル開発用の認証シークレットがあります。削除するとこれらのデータは復元できません。デプロイ先から参照されることはなく、デプロイ済みアプリのデータには影響しません。
   :::
::::

あとは、Upwind の機能を使って実装した部分だけを置き換えます。

- **`@stayingupwind/sdk` をインポートするコード**（`db`、`kv`、`blob` とそれぞれの名前付き形式）には、データベースやストレージへの別のアクセス方法が必要です。
- **`@stayingupwind/auth` を使うコード**と、それが `/__upwind/auth` にマウントするルート。`upwind dev` と `upwind build` はこのルートを `app` ディレクトリーに生成します。認証設定の削除後もファイルが残っていれば削除してください。
- **`upwind.config.ts`、`upwind.jsonc`、`upwind.json` の `crons`。** `crons` を宣言した `vercel.json` は Vercel でそのまま動作します。

最後に `.gitignore` から `.arkor/` と `.upwind/` も削除できます。

## 関連ページ

::::cards
:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` の全機能とフラグ、`next dev` との違いを紹介します。
:::

:::card{title="PostgreSQL、MySQL、MongoDB、Redis" href="/docs/storage/external-databases"}
アプリが使っているデータベースに、今のドライバーのまま接続する方法を説明します。
:::

:::card{title="npm パッケージ" href="/docs/develop/npm-packages"}
Workers で確認したパッケージと、ネイティブアドオンの代わりに使うもの。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`.arkor/` の中身をファイルごとに説明します。
:::

:::card{title="設定" href="/docs/develop/configuration"}
`upwind.config.ts` で宣言する cron ジョブや Function の分割などの設定を説明します。
:::

:::card{title="トラブルシューティング" href="/docs/resources/troubleshooting"}
各エラーメッセージの原因と対処方法を説明します。
:::
::::
