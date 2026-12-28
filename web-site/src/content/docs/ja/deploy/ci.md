---
title: CI からデプロイする
description: 認証情報を使わずに CI で Upwind アプリをビルドし、`.arkor/` を成果物として保存して `upwind preview --check` でテストします。GitHub Actions からのデプロイ、ラベル付け、ロールバックの方法も紹介します。
sidebar: CI/CD
---

Upwind アプリの CI パイプラインは、どこにデプロイする場合も同じ構成です。認証情報を持たないジョブで `.arkor/` をビルドし、テストしたら、デプロイを担当するジョブやホストに渡します。ここでは、ビルドだけを行うワークフローから、ロールバックもできる `upwind deploy` のパイプラインまで、GitHub Actions での手順を順に紹介します。

## 始める前に

- **GitHub リポジトリー**。Upwind アプリとロックファイルをコミットしておきます。
- **Node.js 24**。ワークフローでは `node-version: 24` を使い、`upwind` には 24.10 以降が必要です。ランナーにキャッシュされた 24.x がそれより古い可能性があれば、`actions/setup-node` に `check-latest: true` を追加します。
- **Cloudflare にデプロイする場合**は、[Cloudflare にデプロイする](/docs/deploy/cloudflare#create-an-api-token) に従って API トークンとアカウント ID を用意し、GitHub Actions のシークレットに保存します。

## CI でビルドする

ビルドにアカウントも認証情報も要りません。次のワークフローは、プッシュとプルリクエストのたびに、アプリをビルドできるか確認します。デプロイはしません。

```yaml title=".github/workflows/build.yaml"
name: Build

on:
  push:
  pull_request:

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      NEXT_TELEMETRY_DISABLED: '1'
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12 # 使用中の pnpm のメジャーバージョン。package.json に "packageManager" があれば省略
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
        with:
          path: |
            .next/cache/turbopack
            .next/cache/upwind
            .next/cache/.tsbuildinfo
          key: next-${{ runner.os }}-${{ github.sha }}
          restore-keys: next-${{ runner.os }}-
      - run: pnpm build
```

- **アクションはすべてコミット SHA の全文で固定**し、行末のコメントにリリース番号を記載します。`v7` などのタグは、アクションの公開者やそのアカウントを乗っ取った人が別のコードに付け替えられます。コミットならその心配はありません。例では Upwind 自体のワークフローと同じコミットを使っています。Dependabot（`package-ecosystem: github-actions`）か Renovate で更新候補を受け取り、変更内容を確認してから取り込んでください。
- **`cache: pnpm`** で、実行をまたいで pnpm のストアをキャッシュします。`actions/setup-node` が pnpm を見つけられるように、先に `pnpm/action-setup` を実行します。
- **`actions/cache`** で前回のビルドがコンパイルした結果を復元し、変わったものだけをコンパイルして、今回の結果を保存します。保存するのは、このジョブのように、秘密の値を渡さず、ビルドした結果をデプロイしないジョブだけにしてください。マージ先のブランチのビルドが保存したキャッシュは、フォークからのものも含めて、プルリクエストから読めます。`.next/cache` 全体ではなく、この 3 つのパスを指定します。全体には、`fetch` が以前に受け取った応答も入っています。詳しくは[ビルドにかかる時間とメモリ](/docs/develop/build-performance#keep-it-between-ci-runs)を参照してください。
- **`NEXT_TELEMETRY_DISABLED`** で無効になるのは Next.js のテレメトリーだけです。`upwind` も独自の[匿名の利用状況データ](/docs/reference/cli#upwind-telemetry)を CI でも送ります。無効にするには、並べて `UPWIND_TELEMETRY_DISABLED: '1'` を設定してください。

npm、Yarn、Bun の場合は `pnpm/action-setup` を外し、`cache` を `npm` か `yarn` に設定します（Bun では代わりに `oven-sh/setup-bun` を同じようにコミットで固定して使います）。インストールとビルドのコマンドはそれぞれ `npm ci && npm run build`、`yarn install --immutable && yarn build`、`bun install --frozen-lockfile && bun run build` に置き換えます。

## `upwind preview --check` でビルドをテストする

`upwind preview --check` は Miniflare の空きポートで `.arkor/` を配信し、ビルドに含まれるプリレンダリング済みの全ルート、全ファイル、アプリの全 Function、および `deploy.checks` の各項目にリクエストを送ります。デプロイ時に期待する応答と 1 つでも異なれば、終了コード 1 を返します。ビルド後に次のステップを追加してください。

```yaml title=".github/workflows/build.yaml（ステップ）"
- run: pnpm exec upwind preview --check
  env:
    AUTH_SECRET: ci-preview-only
```

プレビューでもデプロイと同じく `deploy.secrets` を読み、未設定の項目があれば停止します。チェック用に各項目に仮の値を指定してください。プルリクエストで実行するジョブに本番のシークレットを使わないでください。[ビルドをプレビューする](/docs/deploy/preview#check-a-build) を参照してください。

## GitHub Actions から Cloudflare にデプロイする

### 認証情報を保存する

リポジトリーの **Settings → Secrets and variables → Actions** で、次のシークレットを追加します。

| シークレット                | 値                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`      | [Cloudflare にデプロイする](/docs/deploy/cloudflare#create-an-api-token) に記載の権限を持つ API トークン。 |
| `CLOUDFLARE_ACCOUNT_ID`     | アカウント ID。トークンで複数のアカウントにアクセスできる場合は必須です。それ以外でも指定して構いません。  |
| `deploy.secrets` の各項目名 | `AUTH_SECRET` や `CRON_SECRET` などの本番用の値。                                                          |

できれば GitHub の **環境（environment）**（`production` など）に追加し、レビューの必須化やブランチの制限といった保護ルールを設定したうえで、デプロイを行うジョブだけでその環境を指定してください。

### 認証情報はデプロイにだけ使う

安全のため、ジョブを 2 つに分けます。**build** ジョブは `next build`、設定ファイル、各依存パッケージのスクリプトなどを実行しますが、シークレットは持ちません。**deploy** ジョブはトークンを持ち、ビルドは行いません。インストールスクリプトを無効にして依存パッケージをインストールし、環境からトークンを取り除いた後で Upwind の設定を読み、build ジョブの成果物をそのままデプロイします。

こうすると、アプリのコードがトークンのある場所で動くことはありません。deploy ジョブが評価するプロジェクトのファイルは、`upwind.config.ts` とそのインポート先だけで、このジョブのシークレットを読めます。小さく保つか、コードを実行しない `upwind.jsonc` を使ってください。

```yaml title=".github/workflows/deploy.yaml"
name: Deploy

on:
  push:
    branches: [main]

permissions: {}

# プロジェクトのデプロイは一度に 1 件だけ実行し、途中でキャンセルしない。
# デプロイ中はアカウント上でプロジェクトをロックするため、キャンセルするとロックが残り得る。
concurrency:
  group: deploy-cloudflare
  cancel-in-progress: false

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    permissions:
      contents: read
    env:
      NEXT_TELEMETRY_DISABLED: '1'
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec upwind deploy --build-only
      - run: pnpm exec upwind preview --check
        env:
          AUTH_SECRET: ci-preview-only
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: arkor
          path: .arkor
          include-hidden-files: true
          if-no-files-found: error
          retention-days: 1

  deploy:
    needs: build
    runs-on: ubuntu-latest
    timeout-minutes: 30
    environment: production
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      # トークンのある環境で依存パッケージのコードを実行しないように、インストールスクリプトを無効化。
      - run: pnpm install --frozen-lockfile --ignore-scripts
      - uses: actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2
        with:
          name: arkor
          path: .arkor
      - run: pnpm exec upwind deploy --prebuilt --message "main ${GITHUB_SHA::12}"
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          AUTH_SECRET: ${{ secrets.AUTH_SECRET }}
```

各設定には次の理由があります。

- **`upwind deploy --build-only`** を使います。`upwind build` との違いは、最初にデプロイ ID を決め、すべての Function にランタイムキャッシュのホストを組み込み、ページのプリレンダリング中は開発用ストレージを公開せず、`.arkor/upwind-deploy.json` を書き出すことです。これ以外のビルドでは `--prebuilt` が次のエラーを返します。``--prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here; build with it first — `upwind build` leaves a build for `upwind preview`, which a deploy does not take``
- **このビルドのキャッシュは保存しません**。デプロイするビルドなので、残したキャッシュに、Draft Mode や Server Actions の鍵が入ることがあるためです。変わったものだけをコンパイルするには、[上の確認用ワークフロー](#build-in-ci)が保存した結果を復元します。ビルドの前に `actions/cache/restore` を追加し、`path`、`key`、`restore-keys` を同じにしてください。詳しくは[ビルドにかかる時間とメモリ](/docs/develop/build-performance#who-may-read-and-write-it)を参照してください。
- **`include-hidden-files: true`** が必要です。`.arkor` はドットで始まり、`actions/upload-artifact` は既定で隠しファイルを除外します。blob が欠けたバンドルは配信できません。
- **deploy ジョブでもインストールします**。`--prebuilt` はプロジェクトの `@stayingupwind/adapter` を介して `upwind.config.ts` を読むため、チェックアウトと `node_modules` が必要です。ビルドは行いません。`--ignore-scripts` はインストールスクリプトを止めますが、前述のとおり設定ファイルはこのジョブで実行します。
- **シークレットはデプロイのステップにだけ渡します**。`deploy.secrets` で指定した名前の値をデプロイ時の環境から読み、デプロイする Function と一緒にアップロードします。このステップの `env` に各項目を設定します。実行計画には名前だけが表示され、値は表示されません。
- **`--message`** でデプロイに最長 200 文字のラベルを付けます。`upwind deployments` で確認できます。コミットメッセージをスクリプトに埋め込まず、`GITHUB_SHA` でコミットを渡せば、信頼できないテキストがシェルに渡りません。
- **アクションの固定が特に重要なのは deploy ジョブです**。アクションは後続のステップと同じランナーで実行され、`$GITHUB_ENV` や `$GITHUB_PATH` を通じて後続のステップにコードを残せます。ステップ単位の `env`、`contents: read`、`--ignore-scripts` では防げないため、アクションのタグが悪意のあるコードに付け替えられると、デプロイのステップでトークンにアクセスされるおそれがあります。コミット SHA で固定すれば、レビューしたコードが確実に実行されます。
- **`concurrency` には `cancel-in-progress: false` を設定します**。1 つのプロジェクトで同時に実行できるデプロイ、ロールバック、削除の操作は合わせて 1 件です。プロジェクトのロックがある間、2 件目は拒否されます。途中でキャンセルしたり強制終了したりするとロックが残ることがあり、その場合は手動で解除する必要があります。[デプロイの管理とロールバック](/docs/deploy/deployments#one-command-at-a-time) を参照してください。

### 1 つのジョブで実行する場合

トークンと同じ環境でビルドしても構わない場合は、1 つのジョブにまとめると簡潔です。

```yaml title=".github/workflows/deploy.yaml（単一ジョブ）"
- run: pnpm install --frozen-lockfile
- run: pnpm exec upwind deploy --message "main ${GITHUB_SHA::12}"
  env:
    CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
    AUTH_SECRET: ${{ secrets.AUTH_SECRET }}
```

`upwind deploy` は、設定ファイルの実行やビルドの前に Cloudflare の認証情報を環境から取り除きます。トークンがまったくないマシンでビルドするには、上の 2 つのジョブを使います。

### CI での終了コード

| 終了コード | 意味                                                                                                                                                                                          | ジョブの結果                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `0`        | 新しいデプロイが公開され、応答しています。                                                                                                                                                    | 成功。                                                                            |
| `1`        | アカウントの変更前に拒否された、チェックに失敗した（以前のデプロイを維持）、または Cron Triggers を設定できませんでした。ビルドに失敗した場合は、代わりにビルド自体の終了コードで終わります。 | 失敗。すべての理由をログで確認できます。                                          |
| `3`        | トラフィックを切り替えましたが、時間内に確認できませんでした。                                                                                                                                | 失敗。反映中の可能性があるため、`<site>/__upwind/deployment` を確認してください。 |

`3` を成功とみなすには `pnpm exec upwind deploy --prebuilt || [ $? -eq 3 ]` を実行します。

後続のステップで結果を読み取るには `--json` を追加します。標準出力には JSON オブジェクトが 1 つだけ出力され、それ以外はすべて標準エラー出力に送られます。フィールドは [CLI リファレンス](/docs/reference/cli#upwind-deploy)を参照してください。

### プルリクエストでドライランする

`upwind deploy --dry-run` はビルドして結果がデプロイの要件を満たすかを調べ、トークンがあればアカウントの情報を読み取ります。変更もロックの取得も行いません。トークンがなくてもビルドのチェックは行うので、シークレットの不足、Function のサイズ超過、ストレージ名と予約済みのバインディング名の重複など、ほとんどの問題を検出できます。

```yaml title=".github/workflows/build.yaml（ステップ）"
- run: pnpm exec upwind deploy --dry-run
  env:
    AUTH_SECRET: ci-dry-run-only
```

プルリクエスト用のワークフローにトークンを渡さないでください。フォークからのプルリクエストでトークンにアクセスできてはいけません。

[独自の Durable Objects](/docs/storage/durable-objects#where-they-run) があるビルドは、ドライランでは案の表示だけを行って成功しますが、デプロイは引き続き拒否されます。デプロイできないビルドでジョブを失敗させるには、`--json` を付けてドライランを実行し、`plan.ownedDurableObjects.deploySupported` が `false` なら失敗させてください。

:::prompt{title="このリポジトリーに Cloudflare へのデプロイ用ワークフローを追加する" description="このリポジトリーで作業するコーディングエージェントに貼り付けてください。"}
デフォルトブランチへのプッシュのたびに、この Upwind アプリを Cloudflare にデプロイする GitHub Actions ワークフローを追加してください。認証情報はビルドでは使わず、デプロイで使います。

1. ロックファイルからパッケージマネージャーを特定し、pnpm の場合はメジャーバージョンも調べてください。package.json の `packageManager` フィールドの有無とデフォルトブランチ名を確認してください。Upwind の設定（`upwind.config.ts`、`upwind.jsonc`、`upwind.json` のいずれか）から `deploy.secrets` を読み取ってください。
2. このページの例に沿って、次の 2 つのジョブを持つ `.github/workflows/deploy.yaml` を作成してください。
   - `build`（権限は `contents: read`、シークレットなし）では、actions/checkout、pnpm/action-setup（`packageManager` が未設定なら `version` を指定。pnpm 以外では省略）、`node-version: 24` とパッケージマネージャーの `cache` を指定した actions/setup-node、ロックファイルを固定したインストール、`upwind deploy --build-only`、`deploy.secrets` の各項目に `env` で仮の値を指定した `upwind preview --check` を順に実行します。最後に `include-hidden-files: true`、`if-no-files-found: error`、`retention-days: 1` を指定して actions/upload-artifact で `.arkor` をアップロードします。
   - `deploy`（`needs: build`、`environment: production`、権限は `contents: read`）では、同じセットアップを行い、インストールスクリプトを無効にして（`--ignore-scripts`）インストールし、actions/download-artifact で `.arkor` にダウンロードして、`upwind deploy --prebuilt --message "<branch> ${GITHUB_SHA::12}"` を実行します。このステップの `env` にだけ、`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`deploy.secrets` の各項目を `${{ secrets.NAME }}` から設定してください。
   - トップレベルにはデフォルトブランチへの `on: push`、`permissions: {}`、`concurrency: { group: deploy-cloudflare, cancel-in-progress: false }` を指定してください。
   - 各アクションは 40 文字のコミット SHA の全文で固定し、行末のコメントにリリース番号を記載してください。`@v7` などのタグは使わないでください。使うコミットは `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`、`pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1`、`actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0`、`actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2`、`actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2` です。他のアクションについてはリリースタグの参照先コミットを調べて固定してください。
3. シークレットの値は一切コミットしないでください。リポジトリーまたは `production` 環境の設定に追加すべきシークレットをすべて一覧にしてください。
4. YAML が正しいことと、build ジョブのコマンドがローカルで成功することを確認してください。`upwind deploy --build-only` の後に、同じ仮の値を使って `upwind preview --check` を実行します。

アプリのコード、next.config、Upwind の設定は変更しないでください。作成したファイルとシークレットの一覧を報告してください。
:::

## CI からロールバックする

手動実行のワークフローがあれば、チームでボタンを押してロールバックできます。`upwind rollback` はビルドを行いませんが、プロジェクトのアダプター経由で Upwind の設定を読むため、チェックアウトとインストールが必要です。

```yaml title=".github/workflows/rollback.yaml"
name: Roll back

on:
  workflow_dispatch:
    inputs:
      to:
        description: 戻り先のデプロイ（dpl_…）。空欄なら 1 つ前に戻す
        required: false

permissions: {}

concurrency:
  group: deploy-cloudflare
  cancel-in-progress: false

jobs:
  rollback:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    environment: production
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1
        with:
          version: 12
      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile --ignore-scripts
      - run: pnpm exec upwind deployments
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
      - run: pnpm exec upwind rollback ${TO:+--to "$TO"}
        env:
          TO: ${{ inputs.to }}
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
          CRON_SECRET: ${{ secrets.CRON_SECRET }}
```

- デプロイ用ワークフローと**同じ同時実行グループ**を使い、ロールバックとデプロイの同時実行を防ぎます。
- **入力は `env` を介して渡し**、スクリプトに直接埋め込みません。何を入力しても値として扱われます。`upwind rollback` はデプロイ ID 以外を拒否します。
- **`CRON_SECRET`** が `deploy.secrets` に含まれる場合は、デプロイ時と同じように読み取ります。プロジェクトに cron ジョブがなければ省略してください。
- **デプロイ元のブランチで実行してください**。ロールバックは現在の Upwind の設定を読み取ります。`hostnames`、`workersDev`、`checks` などはワークフローを実行したコミットの値を使います。

## 別のホストにデプロイする

`upwind deploy` を使わず `.arkor/` を受け取るホストにデプロイする方法は 2 つあります。ホスト側でリポジトリーを直接ビルドするか、CI でビルドしてディレクトリーを渡します。[その他のホスト](/docs/deploy/other-hosts) を参照してください。

CI でビルドする場合は、[CI でビルドする](#build-in-ci)と同じ形のワークフローをもう 1 つ追加します。デプロイするブランチだけで実行し、インストールの後を次のステップにしてください。

```yaml title=".github/workflows/deploy.yaml（インストールの後のステップ）"
# 確認用のワークフローが保存した結果を復元する。デプロイするビルドなので、保存はしない
- uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0
  with:
    path: |
      .next/cache/turbopack
      .next/cache/upwind
      .next/cache/.tsbuildinfo
    key: next-${{ runner.os }}-${{ github.sha }}
    restore-keys: next-${{ runner.os }}-
- run: pnpm build
- uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
  with:
    name: arkor
    path: .arkor
    include-hidden-files: true
    if-no-files-found: error
    retention-days: 7
```

続けて、ホストにアップロードするステップを追加するか、後続のジョブや別のシステムから成果物をデプロイします。

- **`build` スクリプト**（`upwind build`）でビルドします。`upwind deploy --build-only` は `upwind deploy --prebuilt` に渡すためのコマンドです。
- **ホストに `.next/` と `node_modules/` は不要です**。`.arkor/` に、バンドル済みの Function と、そこから配信するすべてのファイルが入っています。

## トラブルシューティング

| 問題                                                                                          | 対処法                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ``--prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here…`` | 成果物に `.arkor/upwind-deploy.json` がないか、build ジョブで `upwind build` を実行しています。`--build-only` でビルドし、`include-hidden-files: true` を指定してアップロードしてください。 |
| `the bundle in <dir> is <deployment>, and the deploy build note names …`                      | ビルドからデプロイまでの間に `.arkor/` が再ビルドされています。ダウンロードした成果物をそのままデプロイしてください。                                                                       |
| deploy ジョブで `@stayingupwind/adapter is not installed in <dir>…`                           | deploy ジョブでプロジェクトの依存パッケージがインストールされていません。スクリプトを無効にしてインストールしてください。                                                                   |
| `deploy.secrets names X, which neither the environment nor an --env-file sets…`               | リポジトリーまたは環境のシークレットから `X` をステップの `env` に追加してください。                                                                                                        |
| `could not acquire the project lock … same-name recreation is blocked until …`                | 指定の時刻を過ぎてから再試行してください。バケットを削除する必要はありません。                                                                                                              |
| `could not acquire the project lock …`（その他の場合）                                        | 実行中のコマンドが終わってから再試行します。それでもロックが残る場合だけ[復旧手順](/docs/deploy/deployments#one-command-at-a-time)に従ってください。                                        |
| `pnpm/action-setup` がバージョンを要求して失敗する                                            | `version` を指定するか、package.json に `packageManager` フィールドを追加してください。                                                                                                     |
| `upwind preview --check` が CI でだけ失敗する                                                 | 出力にある失敗したパスを確認してください。実際のシークレットや外部サービスを必要とするルートには、チェック用に仮の値が必要な場合があります。                                                |

## 関連ページ

::::cards
:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
`upwind deploy` のすべての設定とフラグを紹介します。
:::

:::card{title="ビルドにかかる時間とメモリ" href="/docs/develop/build-performance"}
キャッシュのステップで残すもの、除くもの、その理由を説明します。
:::

:::card{title="ビルドをプレビューする" href="/docs/deploy/preview"}
`upwind preview --check` の確認項目と出力を説明します。
:::

:::card{title="デプロイの管理とロールバック" href="/docs/deploy/deployments"}
デプロイの一覧表示、ロールバック、削除の方法を紹介します。
:::

:::card{title="その他のホスト" href="/docs/deploy/other-hosts"}
`.arkor/` に対応するホストにバンドルを持ち込みます。
:::
::::
