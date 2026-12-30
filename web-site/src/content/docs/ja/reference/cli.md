---
title: Upwind CLI
description: '`upwind` のすべてのコマンド、オプション、デフォルト値、環境変数、メッセージ、終了コードをまとめます。'
sidebar: CLI
---

`upwind` は、Upwind のフロントドアの背後で Next.js プロジェクトを実行し、デプロイ用バンドルをビルドして、ローカルでの配信や Cloudflare アカウントへのデプロイを行うコマンドラインツールです。このページでは、CLI が受け付けるすべてのコマンドとオプション、各コマンドが読み取る環境変数、問題発生時のメッセージと終了方法を説明します。実際の手順は[開発サーバー](/docs/develop/dev-server)と [Cloudflare へのデプロイ](/docs/deploy/cloudflare)を参照してください。

## インストールと実行

CLI のパッケージ名は `upwind`、実行ファイル名は `upwind` です。アダプターと一緒にプロジェクトの開発依存関係としてインストールします。`create-upwind` を使えば自動でインストールされます。

::pm{type="install" pkg="upwind @stayingupwind/adapter" dev}

パッケージのスクリプト（`"dev": "upwind dev"`）またはパッケージマネージャーの `exec` から実行します。

::pm{type="exec" cmd="upwind dev"}

| 要件       | 値                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js    | `>=24.10`（`engines.node`）。実験的に、`dev`、`build`、`start` は Bun でも実行可能（`bun --bun upwind dev`）                                                                    |
| Next.js    | プロジェクトにインストール。ピア依存関係の範囲は `>=16.2.0 <17`、アダプターのビルド対応は 16.2〜16.5（[アダプターリファレンス](/docs/reference/adapter#nextjs-versions)を参照） |
| アダプター | ビルドとデプロイには、CLI と**同じバージョン**の `@stayingupwind/adapter` をプロジェクトにインストール                                                                          |

`upwind` はプロジェクト自身の `next` を実行します。Next.js を同梱していません。

## 書式

```console nocopy
upwind try [directory] [options]
upwind migrate [directory] [options]
upwind dev [directory] [options]
upwind build [directory] [options]
upwind start [directory] [options]
upwind preview [directory] [options]
upwind inspect <path> [directory] [options]
upwind deploy [directory] [options]
upwind deployments [directory] [options]
upwind rollback [directory] [options]
upwind destroy [directory] --yes [options]
upwind telemetry [status | enable | disable]
```

- **`directory`** はプロジェクトの場所です。デフォルトは現在のディレクトリーで、絶対パスに解決します。各コマンドで最大 1 つ指定でき（`telemetry` では指定不可）、2 つ以上指定すると ``upwind: `upwind dev` takes at most one directory, and was given 2`` などのエラーが出ます。:badge[次のリリース]{tone="next"} 存在しないディレクトリーを指定した場合もエラーになり、`upwind: there is no directory at <path>` と表示します。そのパスには何も作成せず、ログイン情報も探しません。0.10.0 以前では、`upwind build` はそのディレクトリーを作成し、ほかのコマンドはビルドなど、その中に見つからなかったものを報告します。
- **`--`** はオプションの終端です。それ以降は `--help` でもディレクトリーとして扱います。
- **オプションは厳密に検証します。** 未知のオプションや別のコマンド用のオプションはエラーになります。CLI は `upwind: <message>` とどのコマンドのヘルプを見ればよいかを表示し、`1` で終了します。近いオプションがあれば、意図した可能性が最も高いものを示します（``upwind: `upwind deploy` does not take --dryrun. Did you mean --dry-run?``）。未知のオプションに渡された値は表示し返しません。

## 共通の動作

| 呼び出し方                      | 動作                                                                                                                                                                                                                                                                                   | 終了コード |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `upwind`（コマンドなし）        | `upwind --help` のページを標準出力に表示                                                                                                                                                                                                                                               | `0`        |
| `upwind -h`, `upwind --help`    | upwind の概要と、全コマンドを 1 行ずつ用途別（Develop、Deploy、Project）にまとめて表示                                                                                                                                                                                                 | `0`        |
| `upwind <command> --help`       | そのコマンド自身のヘルプを表示。用途、使い方、よく使う実行例、たいていの実行に必要なオプションをグループごとに示し、最後に `All options: upwind <command> --help-all` を表示                                                                                                           | `0`        |
| `upwind <command> --help-all`   | 同じページに、上級者向けのものを含めてそのコマンドが受け付けるすべてのオプションと、全コマンド共通のオプションを加えて表示（[ヘルプページ](#help-pages)を参照）。`upwind --help-all` はコマンドの一覧と共通のオプションを表示                                                          | `0`        |
| `upwind -v`, `upwind --version` | CLI のバージョンを表示。`package.json` を読めない場合は `unknown` を表示。すべてのコマンドで `-v` / `--version` も使用可能                                                                                                                                                             | `0`        |
| `upwind <unknown>`              | 標準エラー出力に ``upwind: `deplyo` is not an upwind command. Did you mean `upwind deploy`?``、そのコマンドの使い方の行、ヘルプの参照方法を表示。どのコマンドにも近くない語は表示し返さず、``upwind: that is not an upwind command. Run `upwind --help` to see every command.`` と表示 | `1`        |
| 不正なオプション                | 標準エラー出力に `upwind: <message>` と、そのコマンドのヘルプの参照方法を表示                                                                                                                                                                                                          | `1`        |
| その他の未捕捉エラー            | 標準エラー出力に `upwind: <message>` と、次に説明する要約を表示                                                                                                                                                                                                                        | `1`        |

24.10 より古い Node.js では、ほとんどのコマンドがプロジェクトを読む前に停止します。必要なバージョンと、npx で対応する Node.js を用意して同じコマンドを実行する方法を表示します。終了コードは `1`、stage は `unsupported-node` で、`--json` でも同じ情報を出力します。ヘルプとバージョンの表示、`telemetry` はそのまま使えます。Upwind 0.10.0 以降、[Vercel での](#on-vercel) `upwind build` は Next.js が対応していればプロジェクトの Node.js で実行できます。[Node.js が古い](/docs/resources/troubleshooting#nodejs-is-too-old)をご覧ください。

**失敗時の要約。** `preview`、`inspect`、`try`、`migrate`、`deploy`、`deployments`、`rollback`、`destroy` は、失敗した実行の最後に、Issue にそのまま貼り付けられる要約を表示します。ほかのコマンドも、未捕捉のエラーの後に表示します。内容は、upwind と Node.js のバージョン、OS、コマンド、どの段階まで進んだか、エラーの識別子、次に実行するコマンドです。エラーメッセージ自体は含みません。未知のコマンドや、使えない引数のエラーでは表示しません。

```console nocopy
upwind: summary of this failure, with no secrets, paths, account or log in it — yours to share if you choose:
  upwind 0.10.0 · Node.js 26.15.1 · linux x64 · command deploy · stage no-credentials · error exit-1
  next: upwind deploy --dry-run
```

## `upwind try`

アプリのコピーで Upwind を試します。元のアプリは変更しません。現在のコミットを一時ディレクトリーにコピーし、[`upwind migrate`](#upwind-migrate) と同じ変更を加え、インストール、`upwind build`、`upwind preview --check`、トップページへのリクエストを順に行います。最後に結果を報告し、コピーを削除します。

```console nocopy
upwind try [directory] [--path <path>]... [--env-file <file>]... [--keep] [--json]
```

| オプション          | 動作                                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--path <path>`     | 指定したページにもリクエストする。動的ルートなら `/blog/hello` のように指定。存在するページであること。404 などのエラーになると、結果は `fails` になる。リダイレクト、401、403 は失敗とせず、`notVerified` に入る。20 個まで |
| `--env-file <file>` | ファイルの変数をビルドとページに渡す。テスト用の値を使うこと                                                                                                                                                                 |
| `--keep`            | コピーを残し、その場所を表示する。ログも同じ場所に残る。コピーの中で `upwind inspect` や `upwind preview` を実行するときは、本番環境の値がないシェルを使い、同じ `--env-file` を絶対パスで指定する                           |
| `--json`            | 標準出力に JSON のレポートを 1 つ出力                                                                                                                                                                                        |

**コピーするもの。** リポジトリ全体の現在のコミットです。ワークスペースのほかのパッケージとロックファイルもそのまま含まれます。コミットしていない変更は含まれず、レポートに名前が表示されます。どのコミットにも含まれないプロジェクトは、Git が無視するファイルを除いて 1 つずつコピーします。どちらの場合も Git が必要です。下の階層に Next.js アプリが 1 つだけあれば、そのアプリを試します。複数ある場合は一覧を表示して停止します。

**含めないもの。** `.env` ファイルは、コミット済みかどうかにかかわらずコピーせず、除外したファイル名をレポートに表示します。Git サブモジュールと、プロジェクトの外を指すシンボリックリンクも同じ扱いです。実行するプログラムに渡すのは、`PATH`、`HOME`、プロキシの設定など、動作に必要な変数だけです。シェルのほかの変数や Cloudflare の認証情報は渡しません。ただし、サンドボックスではありません。インストールとビルドは、元のプロジェクトで実行する場合と同じく、あなたのユーザー権限でプロジェクトのコードを実行します。Windows では、終了した処理がバックグラウンドに残したプロセスは止めません。

**インストールの方法。** プロジェクトのパッケージマネージャーを、プロジェクトが固定しているバージョンで使います。pnpm には `--config.strictDepBuilds=false` を付け、実行するかどうかが未設定のビルドスクリプトは実行せずに進めます。該当するスクリプトがあった場合は、pnpm 11 以降では通常の `pnpm install` がそこで停止することをレポートに示し、設定する内容を自分で行う手順に含めます。pnpm の `minimumReleaseAgeExclude` のように、インストール自体がパッケージマネージャーの設定に書き込んだ内容も、変更として表示します。 Yarn ではアプリかワークスペースのルートに `node_modules` が必要です。Plug’n’Play でこのディレクトリーがない場合は `no-node-modules` で停止します。リンカーを変更できる場合は `.yarnrc.yml` に `nodeLinker: node-modules` を設定し、試すコミットに含めてください。

**別途確認すること。** Workers 向けの `upwind build` を直接実行するため、`prebuild`、`postbuild`、追加コマンドや `--target=node` などのオプションは実行に含まれません。[Node.js 向けのビルドとテスト](/docs/deploy/node)は別に行ってください。:badge[次のリリース]{tone="next"} 再現できなかったスクリプトは `manual` で確認できます。

`0` で終了するのは、インストールとビルドが成功し、ビルドへのリクエストすべてに正しい応答があり、アプリの動作を示す応答が 1 つ以上あった場合だけです。Ctrl+C を押すと、起動したプログラムを止めてコピーを削除し、`130` で終了します。

**動的ルートを試す場合**は `--path /shop/blue` のように実際の商品ページを指定してください。0.10.0 までは、静的ページ `/shop/about` が成功すると `/shop/[slug]` まで `notVerified` から消える場合があります。:badge[次のリリース]{tone="next"} 2 回のリクエストがともに成功し、`inspect` が同じルートに到達したと判断できた場合にだけ一覧から外れます。JSON の `pages[].matchedRoute` で確認できます。`check.notAsked` には先に実行したプレビューの未確認項目が残ります。

**`--json`。** `command`、`ok`、`exitCode` のほかに、次の項目が含まれます。

| 項目                                | 内容                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verdict`                           | `works`、`fails`、またはどちらとも判断できる段階まで進まなかった場合の `stopped`                                                                                                                                                                                                                                                             |
| `stage`                             | `finished`、または停止した段階。`not-migratable`、`copy-failed`、`install-failed`、`build-failed`、`check-unfinished`、`checks-failed`、`nothing-judged`、`interrupted` のいずれか                                                                                                                                                           |
| `source`                            | `from`（`commit` または `files`）、`commit`、`uncommitted`、`envFilesLeftOut`                                                                                                                                                                                                                                                                |
| `changes`、`manual`                 | コピーに加えた変更とその差分、自分で行う手順                                                                                                                                                                                                                                                                                                 |
| `writtenByInstall`                  | インストールがパッケージマネージャーの設定に書き込んだ内容。形式は `changes` と同じ                                                                                                                                                                                                                                                          |
| `steps`、`check`、`pages`           | 各コマンドと所要時間、`preview --check` の結果、リクエストした各ページの結果                                                                                                                                                                                                                                                                 |
| `verified`、`notVerified`           | 動作を確認できたものと、確認していないもの、できなかったもの、その理由。デプロイは常に `notVerified` に入る                                                                                                                                                                                                                                  |
| `originalUnchanged`                 | 元のプロジェクトが実行前と同じ状態かどうか。`package.json`、ロックファイル、`next.config`、`.gitignore`、Upwind の出力と、コミットをコピーした場合は `git status` で比べます。それ以外のファイルは、すでに変更があった場合、さらに変わっても検出しません。どのコミットにも含まれないプロジェクトでは、それ以外のファイルの変更を検出しません |
| `next`、`needsDecision`、`decision` | 次に実行するコマンドと、その前にアプリの所有者が決めること                                                                                                                                                                                                                                                                                   |
| `retryable`、`error`                | 何も変えずに後で実行し直せば成功する可能性があるかどうか。`error` には `message` のほか、該当する場合は `code`、`hint`、`log` の最後の数十行が入る。`log` と、`check` の各 `reason` に含まれる `--env-file` の値は変数名に置き換える                                                                                                         |
| `blockers`                          | `not-migratable` の場合のみ。内容は [`upwind migrate`](#upwind-migrate) と同じ                                                                                                                                                                                                                                                               |

## `upwind migrate`

既存の Next.js アプリを読み取り、診断結果と、各ファイルに加える変更を表示します。変更を書き込むのは指示した場合だけです。`upwind init` も同じコマンドです。新しいアプリを作る場合は [`create-upwind`](/docs/reference/create-upwind) を使ってください。

```console nocopy
upwind migrate [directory] [--dry-run | --apply] [--json]
```

| オプション  | 動作                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| `--dry-run` | 読み取って表示するだけ。書き込み、インストール、アプリのコードの実行、アカウントへのアクセスはいずれも行わない |
| `--apply`   | 表示した変更を確認なしで書き込む                                                                               |
| `--json`    | 標準出力に JSON のレポートを 1 つ出力。書き込むのは `--apply` を指定した場合のみ                               |

`--dry-run` も `--apply` も指定しない場合、ターミナルでは `[y/N]` で確認し、それ以外の環境では何も書き込みません。Next.js や Node.js が対応していないバージョンの場合、Next.js を持たないワークスペースのルートで実行した場合、読み取れない Wrangler ファイル（シンボリックリンクを含む）がある場合、書き込み開始前の一括確認で変更を検出した場合は、何も変更せずに `1` で終了します。読み取るのはプロジェクト内の通常のファイルだけで、シンボリックリンクはたどりません。そのため、チェックアウトに含まれるリンクを通じて、マシン上の別の場所にあるファイルが表示内容に入り込むことはありません。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app#let-upwind-migrate-do-it)を参照してください。

`upwind deploy --dry-run` は、その後で使う別のチェックです。実行するものと触れるものが異なります。

|                          | `upwind migrate --dry-run` | [`upwind deploy --dry-run`](#upwind-deploy)                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| アプリのコードを実行する | しない                     | する。`--prebuilt` を付けない限りビルドします                                                                                                                                                                                                                                                                                                                                                       |
| プロジェクトに書き込む   | 何も書き込まない           | ビルドが書き込むものです。Next.js 自身の出力、`.arkor/` のビルド、`.upwind/deploy/cache-host.mjs` です。`@stayingupwind/auth` の設定がある場合は、ビルドが `app/` の下の [`/__upwind/auth`](/docs/concepts/front-door#__upwindauth) のルートとそのシークレットも用意し、設定がなくなった後は自分で書いたルートを削除します。`--prebuilt` を付けるとビルドせず、`.arkor/` にあるビルドを読むだけです |
| アカウントを読み取る     | しない                     | トークンかログインが見つかるときだけ読み取り、何も変更しません                                                                                                                                                                                                                                                                                                                                      |

アプリに Upwind を導入できるかを知るには前者を、ビルドできるようになってからは後者を使います。

JSON のレポートには次に何をするかも含まれるので、スクリプトやコーディングエージェントが表示文を解釈する必要はありません。

- `next` は、次に実行するコマンドを順番に並べた配列です。同じシェルで順に実行してください。診断が終わった場合は、インストール、`upwind build`、`upwind preview --check` が入り、アプリが別のディレクトリーにあればその前に `cd` が入ります。どれもアカウントを必要としません。停止した場合でも、下の階層にアプリが 1 つだけあれば `npx upwind@<version> migrate <app>` が入ります。次の手順を人が選ぶ必要がある場合は空です。
- `deployPlan` には、最初のデプロイの前にアプリのディレクトリーで実行する `command` と、そのコマンドが何を読み取るかを示す `note` が入ります。`next` には含まれません。
- `manual` は自分で行う手順、`changes` は各ファイルとその差分です。
- 全変更の書き込みが完了した場合だけ `applied` は `true` です。0.10.0 までは途中で失敗すると書き込み済みの変更が残ります。:badge[次のリリース]{tone="next"} 書き込みに失敗すると、それまでの変更を元に戻します。途中で別の変更が加わったファイルには触れません。復元できなかったファイルは `written` で確認し、差分を見直してから `migrate --dry-run` を再実行してください。
- `blockers` は停止した場合だけ含まれ、すべての理由をまとめて示します。それぞれに `code`、`message`、`needsDecision` があり、アプリの所有者が決める必要がある場合、`needsDecision` は `true` です。`found`、`supported`、`apps`、`next` は該当する場合だけ付きます。

| `code`                 | 停止した理由                                                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not-an-app`           | ディレクトリーに Next.js の宣言がない。下の階層にあるアプリは `apps` に入る                                                                                                |
| `next-unsupported`     | Upwind がビルドできない Next.js のバージョン。アップグレードは行わない                                                                                                     |
| `next-unknown`         | 依存関係をインストールして再実行してください。:badge[次のリリース]{tone="next"} 宣言に対応バージョンが含まれていても、インストール済みの版が宣言と食い違う場合を含みます。 |
| `build-directory`      | :badge[次のリリース]{tone="next"} ビルド先が存在しない、リンクを経由する、ワークスペース外を指すなどの場合です。スクリプトを確認してください。                             |
| `node-pin-unsupported` | `.nvmrc` や `engines.node` などで、Upwind には古すぎる Node.js を指定している                                                                                              |
| `wrangler-unreadable`  | Wrangler ファイルを読み取れない                                                                                                                                            |

## `upwind dev`

Upwind のフロントドアとプロジェクトの Next.js 開発サーバーを 1 つのポートで動かします。`/__upwind` は Upwind 自身が処理し、このプレフィックスへのリクエストは Next.js に届きません。その他はすべて Next.js に渡され、Turbopack、Fast Refresh、エラーオーバーレイもそのまま使えます。仕組みは[開発サーバー](/docs/develop/dev-server)で説明しています。

```console nocopy
upwind dev [directory] [-p <port>] [-H <host>] [--remote-ai]
```

### オプション

| オプション                | 型      | デフォルト               | 説明                                                                                                |
| ------------------------- | ------- | ------------------------ | --------------------------------------------------------------------------------------------------- |
| `-p`, `--port <port>`     | 整数    | `$PORT`、なければ `3000` | 待ち受けポート。数字のみで `0`〜`65535`                                                             |
| `-H`, `--hostname <host>` | string  | `127.0.0.1`              | バインド先アドレス。IPv6 アドレスを囲む角括弧（`[::1]`）は除去                                      |
| `--remote-ai`             | boolean | オフ                     | `UPWIND_AI_BINDINGS` で宣言した AI バインディングを自分の Cloudflare アカウントの Workers AI に接続 |

`@stayingupwind/auth` のローカルログイン用プロバイダーは、サーバーをループバックアドレスにバインドした場合だけ動作します。[認証リファレンス](/docs/reference/auth#local-development-and-the-stand-in-provider)を参照してください。

### ポートの選択

次のうち最初に見つかった空でない値を使います。

1. `UPWIND_DEV_WORKER_PORT`（内部用。前のワーカープロセスがバインドしたポートを再起動後も維持）
2. `--port`;
3. `PORT`;
4. `3000`.

数字以外を含む値や `65535` を超える値は ``a port has to be a whole number from 0 to 65535, and `x` is not`` というエラーになります。使用中のポートを指定した場合、`upwind dev` は最大 10 回まで次の番号を試し、そのたびに `upwind: port 3000 is in use, trying 3001 instead` のように表示します。

### 表示内容

```console nocopy
  upwind 0.10.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  ✓ Next.js 16.5.3 ready in 1127ms
```

次のメッセージが表示されることもあります。

| メッセージ                                                                                                                                                         | タイミング                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `upwind: Next.js X is older than Y, the first release with the newest security fixes…`（または `…the first canary…`）                                              | Next.js が、この Upwind リリースが把握するセキュリティー上の最低バージョンを下回る場合。Upwind はそのまま実行する |
| `upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first` | プロジェクトからアダプターを解決できない場合                                                                      |
| `upwind: could not set this project's authentication up (…)`                                                                                                       | 認証設定はあるがルートまたはシークレットを準備できなかった場合。[認証リファレンス](/docs/reference/auth)を参照    |

### `/__upwind`

| パス               | 応答                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `/__upwind`        | 実行情報。バージョン、アドレス、プロジェクトディレクトリー、解決したアダプター             |
| `/__upwind/health` | Next.js の準備が整えば `200`、起動中は `503`。スクリプトからサーバーの起動を待つときに使用 |
| `/__upwind/auth/…` | アプリに引き渡し、`@stayingupwind/auth` がマウントしたルートが応答                         |

### プロセス構成と終了コード

`upwind dev` は 2 つのプロセスで動きます。監視プロセスが `UPWIND_DEV_WORKER=1` を指定してワーカープロセスを起動し、Next.js から再起動の要求（Next.js の再起動用終了コード `77`）があればワーカーを再起動します。監視プロセスは `SIGINT` と `SIGTERM` を転送します。停止指示から 2000 ミリ秒経っても終了しないワーカーは `SIGKILL` で強制終了します。

| 終了コード | 意味                                                                        |
| ---------- | --------------------------------------------------------------------------- |
| `0`        | 手動で停止（Ctrl-C または `SIGTERM`）、または `--help` / `--version` を指定 |
| `1`        | オプションが不正、または実行中にエラーが発生                                |
| `128 + n`  | 監視プロセス以外からのシグナル `n` でワーカーが終了                         |
| その他     | ワーカー自身の終了コード                                                    |

### 環境変数

| 変数                                              | 読み取り・設定   | 効果                                                                                                                          |
| ------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                            | 読み取り         | デフォルトのポート                                                                                                            |
| `NEXT_ADAPTER_PATH`                               | 未設定時に設定   | プロジェクトのアダプターを Next.js に指定                                                                                     |
| `UPWIND_DEV_ADDRESS`                              | 設定             | アダプターが `/__upwind` 用に確保する内部アドレス                                                                             |
| `UPWIND_AI_BINDINGS`                              | 読み取り         | ローカルで宣言する AI バインディング名の JSON 配列                                                                            |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`   | 読み取り後に削除 | `--remote-ai` を指定した場合のみ。Workers AI の実行アカウントを指定し、プロジェクトのコードを実行する前に両方とも環境から削除 |
| `UPWIND_AUTH_LOCAL_DEV`                           | 設定             | バインド先がループバック（`127.0.0.0/8` または `::1`）なら `1`、それ以外は `0`                                                |
| `DOCKER_HOST`, `MINIFLARE_CONTAINER_EGRESS_IMAGE` | 読み取り         | ローカルの Containers の実行場所と外向き通信に使うイメージ                                                                    |

内部変数も含めた一覧は[環境変数リファレンス](/docs/reference/environment-variables)を参照してください。

### 使用例

```sh
# ローカルネットワークからアクセスできる別のポート
upwind dev --port 4000 --hostname 0.0.0.0

# 別ディレクトリーのプロジェクト
upwind dev ./apps/web

# 自分のアカウントの Workers AI を使う（両方の変数が必要）
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… UPWIND_AI_BINDINGS='["AI"]' upwind dev --remote-ai
```

## `upwind build`

デプロイアダプターを指定し、プロジェクトの `next build` を実行します。アダプターは `.arkor/` 配下にデプロイ用バンドルを書き出します。内容は[ビルド出力](/docs/concepts/build-output)を参照してください。

```console nocopy
upwind build [directory] [--target <cloudflare|node>]
```

### オプション

| オプション                                   | 型                     | デフォルト   | 説明                                                                                                                                     |
| -------------------------------------------- | ---------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `--target <target>`                          | `cloudflare` \| `node` | `cloudflare` | `node` では移動可能な Node.js サーバーを `.arkor/node/` 配下に書き出し、`upwind start` で配信できる。[Node.js](/docs/deploy/node) を参照 |
| `--webpack`                                  | boolean                | オフ         | :badge[次のリリース]{tone="next"} `next build --webpack` を実行。[バンドラー](/docs/concepts/nextjs-support#bundlers)を参照              |
| `--report` :badge[次のリリース]{tone="next"} | boolean                | オフ         | ビルドの段階ごとに、時間、CPU 時間、メモリを表示する                                                                                     |
| `--json` :badge[次のリリース]{tone="next"}   | boolean                | オフ         | 結果を 1 つの JSON で標準出力に表示し、ほかはすべて標準エラー出力に表示する                                                              |

`--target` にほかの値を指定すると `` `--target` must be `cloudflare` or `node` `` というエラーになります。`--target` を指定しない場合も、環境から `UPWIND_BUILD_TARGET=node` を継承すれば Node.js 向けビルドになります。

### 処理内容

1. プロジェクト内で `@stayingupwind/adapter` を探します。見つからず、Vercel でのビルドでもなければ、``@stayingupwind/adapter is not installed in <dir>, and without it a build produces no deployment bundle — install it, or run `next build` if that is what you meant`` と表示して停止します。
2. プロジェクトの `next` パッケージを探します。なければ ``no `next` is installed in <dir> — `upwind build` builds the project's own Next.js, so install it there first`` と表示して停止します。
3. プロジェクトに[認証設定](/docs/reference/auth)があれば、認証ルートと開発用署名キーを書き出します。
4. プロジェクトを作業ディレクトリーにして標準入出力を継承し、プロジェクト自身の `next build` を実行します。ランタイムは `upwind` を動かしているものと同じです（Node.js、`bun --bun` なら Bun）。`SIGINT` と `SIGTERM` はビルドに転送します。:badge[次のリリース]{tone="next"} `--webpack` を指定すると `next build --webpack` を実行します。

ビルド用の子プロセスには、現在の環境に次の変数を追加して渡します。

| 変数                                                                                                                                                         | 値                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_ADAPTER_PATH`                                                                                                                                          | 解決したアダプター                                                                                                                                                                                             |
| `UPWIND_PROJECT_DIR`、`UPWIND_LOCAL_RESOURCES=1`、`NODE_OPTIONS`（`--import <resources entry>` を追記。Bun では代わりにコマンドラインで `--preload` を渡す） | プロジェクトから `@stayingupwind/sdk` を参照できる場合のみ。プリレンダリングにローカルストレージを公開し、ビルド中も SDK を利用可能にする                                                                      |
| `UPWIND_AUTH_SECRET`                                                                                                                                         | プロジェクトに認証設定があれば開発用署名キー                                                                                                                                                                   |
| `UPWIND_BUILD_SPLIT_ROUTING=1`                                                                                                                               | プロジェクト自身のアダプターを使う場合                                                                                                                                                                         |
| `UPWIND_BUILD_SPLIT_BY_SIZE=1`                                                                                                                               | :badge[次のリリース]{tone="next"} Upwind のランタイムキャッシュホストも指定する場合。[1 つの Function に収まらないアプリを分割する](/docs/develop/large-apps)。それ以外のビルドでは空                          |
| `UPWIND_BUILD_NODE_CONTAINERS=0`                                                                                                                             | :badge[次のリリース]{tone="next"} プロジェクト自身のアダプターを使う場合。この変数か `UPWIND_CACHE_HOST_MODULE` が設定済みなら除く。Workers だけで動かすビルドになり、ルートに欠かせないアドオンがあると止まる |
| `UPWIND_CACHE_HOST_MODULE`, `UPWIND_BUILD_CACHE_HOST_MODULE`                                                                                                 | `NEXT_ADAPTER_PATH` またはホストがすでに指定されている場合を除き、Upwind のランタイムキャッシュホスト                                                                                                          |
| `UPWIND_WORKFLOW_WORLD_MODULE`                                                                                                                               | :badge[次のリリース]{tone="next"} キャッシュホストを指定するときに、[Workflow SDK](/docs/storage/workflow-sdk) を動かす Upwind の World も指定。自分で指定した場合はそちらを使用                               |
| `UPWIND_BUILD_TARGET`                                                                                                                                        | `--target` を指定した場合はその値                                                                                                                                                                              |

`--target=node` のビルドに渡すのは、この表のうち `NEXT_ADAPTER_PATH`、`UPWIND_AUTH_SECRET`、`UPWIND_BUILD_TARGET` だけです。ストレージ、複数の Function への分割、キャッシュホストは使いません。

アダプターと CLI のバージョンが異なる場合はキャッシュホストを除外し、CLI が `upwind: @stayingupwind/adapter X is installed, and this is upwind Y, so the Functions are built without the runtime cache's host — install the same version of both` という警告を出します。この場合、1 つの Function に収まらないアプリの分割も行いません :badge[次のリリース]{tone="next"}。

### 最後に表示する内容 :badge[次のリリース]{tone="next"}

成功したビルドは、かかった時間と資源、以前のビルドから使い回したものを最後に表示します。

```console nocopy
upwind: built in 3.3 s, with 6.4 s of CPU time and at most 558 MiB of memory. Reused from an earlier build: Next.js's cache, 148 of 149 server files.
```

CPU 時間とメモリは、ビルドのすべてのプロセスの合計です。`/proc` から読むため、表示するのは Linux でのビルドだけです。`--report` を付けると段階ごとの行が加わります。読み方は[ビルドのパフォーマンス](/docs/develop/build-performance#see-what-a-build-took)を参照してください。`upwind deploy` のビルドも同じ文で終わります。

**`--json`。** `command`、`ok`、`exitCode` に加えて、次の項目があります。

| 項目                                                          | 内容                                                                                                                                                                                                                                |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `report.durationMs`、`report.cpuMs`、`report.peakMemoryBytes` | ビルド全体の値。後の 2 つは、システムから調べられない場合は省略                                                                                                                                                                     |
| `report.phases`                                               | 段階ごとの同じ 3 つの値と、その名前 `name`（`compile`、`types`、`page-data`、`prerender`、`adapter`）                                                                                                                               |
| `report.reused`                                               | `nextCache` は、Next.js のバンドラーがキャッシュから始められたかどうか（キャッシュを残さない設定では、この項目がない）。`serverFiles` は、`allServerFiles` 個のうち、以前のビルドがコンパイルしたものをアダプターがそのまま使った数 |
| `report.before`                                               | 直前のビルドの値                                                                                                                                                                                                                    |
| `error.message`                                               | システムがビルドを強制終了させた場合に、そのことと、使えるメモリの量                                                                                                                                                                |

### Vercel での動作

`VERCEL` に空でない値があり、`NEXT_ADAPTER_PATH` が未設定または空で、ターゲットが `node` 以外の場合、`upwind build` はアダプターを指定せず、ストレージも公開しません。`NEXT_ADAPTER_PATH=''` を指定して `next build` を実行し、次のように表示します。

```console nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

[Vercel へのデプロイ](/docs/deploy/vercel)を参照してください。

### 終了コード

`upwind build` はビルド自身の終了コードで終了します。シグナルでビルドが終了した場合は `1` で、[メモリが足りなくなった](/docs/resources/troubleshooting#the-build-was-killed)場合はそのことを表示します :badge[次のリリース]{tone="next"}。`next` またはアダプターがない場合も `1` で終了します。

### 使用例

::pm{type="run" script="build"}

```sh
# Workers の代わりにネイティブの Node.js サーバーを使う
upwind build --target=node
```

:badge[次のリリース]{tone="next"} webpack でビルドする場合:

```sh
upwind build --webpack
```

## `upwind start`

`upwind build --target=node` が `.arkor/node/` 配下に書き出した Node.js ネイティブの成果物を配信します。Cloudflare アカウントや Workers ランタイムは不要です。[Node.js](/docs/deploy/node) を参照してください。

```console nocopy
upwind start [directory] [-p <port>] [-H <host>] [--origin <url>] [--cache-dir <dir>] [--keepAliveTimeout <ms>] [--env-file <file>]...
```

| オプション                | 型               | デフォルト                                                        | 説明                                                                                                     |
| ------------------------- | ---------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `-p`, `--port <port>`     | 整数             | `$PORT`、なければ `3000`                                          | ポート。`0`〜`65535` の範囲外なら `a port must be a whole number from 0 to 65535`                        |
| `-H`, `--hostname <host>` | string           | `$UPWIND_NODE_HOSTNAME`、なければ `0.0.0.0`                       | バインド先アドレス。IPv6 アドレスを囲む角括弧は除去                                                      |
| `--origin <url>`          | URL              | `$UPWIND_NODE_ORIGIN`、なければ未設定                             | 信頼する公開オリジン。`http:` または `https:` のオリジンで、パス、クエリー、ハッシュ、認証情報は含めない |
| `--cache-dir <dir>`       | パス             | `$UPWIND_NODE_CACHE_DIR`、なければ `<project>/.upwind/node-cache` | 永続ローカルキャッシュのディレクトリー                                                                   |
| `--keepAliveTimeout <ms>` | 整数             | `$UPWIND_NODE_KEEP_ALIVE_TIMEOUT`、なければ Node.js のデフォルト  | 応答後にアイドル接続を維持する時間。`1`〜`2147482647`                                                    |
| `--env-file <file>`       | パス、複数指定可 | なし                                                              | サーバー用の変数ファイル。後に指定したファイルが優先                                                     |

**優先順位。** 最初に `--env-file` の変数を読み取り、継承した環境変数がファイルより優先され、フラグが両方に優先されます。不正なオリジンは値を表示せず `--origin must be an HTTP(S) origin without a path or credentials, like https://app.example` と報告します（環境変数の場合は `UPWIND_NODE_ORIGIN must be …`）。

**実行内容。** `.arkor/node/manifest.json` を読み取り、プロジェクトを作業ディレクトリーとして、組み立てた環境で `node .arkor/node/server.mjs` を実行します。マニフェストがない場合は ``no native artifact was found; run `upwind build --target=node` first``、`upwind-node` のバージョン 1 でない場合は `unsupported native artifact format` と表示して停止します。`SIGINT` と `SIGTERM` はサーバーに転送します。

**終了コード。** サーバーの終了コードまたは `1` です。

```sh
upwind build --target=node
upwind start --port 8080 --origin https://app.example --env-file .env.production
```

## `upwind preview`

`upwind build` が書き出したバンドルを、デプロイ時と同じ構成で手元のマシンから配信します。前段にエッジ、その背後にランタイムキャッシュを置き、ビルド済みの Function を Miniflare 上で動かします。ビルドやデプロイは行いません。[ローカルでプレビューする](/docs/deploy/preview)を参照してください。

```console nocopy
upwind preview [directory] [-p <port>] [--env-file <file>]... [--check [--json] | --crons]
```

| オプション            | 型               | デフォルト                                                       | 説明                                                                                              |
| --------------------- | ---------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `-p`, `--port <port>` | 整数             | `$PORT`、なければ `3000`。`--check` では `0`（任意の空きポート） | ポート。`--check` では `PORT` を読み取らない                                                      |
| `--env-file <file>`   | パス、複数指定可 | なし                                                             | Function 用のシークレット。読み取りと拒否の規則は `upwind deploy` と同じ                          |
| `--check`             | boolean          | オフ                                                             | ビルド結果と `deploy.checks` のパスを一度チェックして停止                                         |
| `--crons`             | boolean          | オフ                                                             | 配信中にビルド済みの cron ジョブをスケジュールどおりに実行                                        |
| `--json`              | boolean          | オフ                                                             | `--check` と併用すると、結果の JSON を 1 つ標準出力に出力し、それ以外はすべて標準エラー出力に出力 |

`--check` と `--crons` を同時に指定すると、`--crons fires the cron jobs of a preview that serves, and --check serves nothing: give one or the other` というエラーになります。`--check` なしで `--json` を指定した場合も、`--json prints the result of a check, and a preview that serves has none: give --check with it` というエラーになります。

**動作**

- ループバックインターフェースだけで待ち受けます。
- すでに応答があるポートは `upwind: something answers on port 3000 already; serve on another with --port` と表示して拒否します。
- バンドルがなければ ``upwind: .arkor/bundle.json is not in <dir>; build the project first, with `upwind build` `` と表示して停止します。
- `deploy` と同様に、環境から Cloudflare の認証情報を削除します。
- 配信中は `upwind: serving <deployment> at <url> (Ctrl-C to stop)` と表示します。`deploy.checks` に指定したパスで失敗した場合は `upwind: <failure>, which a deploy would not switch to` という警告を出します。

**警告。** 次の場合に警告を出します。

- プロジェクトのファイルがビルドより新しい（`the build is older than N files of the project (…)`）
- ランタイムキャッシュホストなしでビルドされた Function があり、キャッシュの読み取りが常にミスになる
- `deploy.storage` にストレージの指定がある（プレビューは起動時に空で停止時に消える独自のストレージをバインド）
- `deploy.bindings` にリソースの指定がある（KV 名前空間、R2 バケット、D1 データベースには、プレビューの起動時に空のローカルストレージをそれぞれ用意し、停止時に破棄する。ほかのリソースはデプロイ後にのみバインドする）
- ビルドで cron ジョブを宣言しているのに `--crons` が未指定
- `--crons` を指定したのにジョブがない
- ログイン機能があるのに `AUTH_SECRET`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_SECRETS` のいずれにも値がない
- シークレットに `PORT` が含まれる（Function にはプレビューのポートを渡す）

**`--check`。** 実行中は、現在の段階と経過時間を標準エラー出力に表示します。最後に、判定した数、合格した数、失敗した数、判定しなかった数と、`deploy.checks` の各項目のステータスを表示します。チェックの対象、出力、`--json` のフィールドは[ビルドをチェックする](/docs/deploy/preview#check-a-build)を参照してください。 :badge[次のリリース]{tone="next"} 未接続のバインディングがある場合も、Route Handler の `OPTIONS` が 5xx を返すと終了コードは `1` です。

**cron ジョブ。** `--crons` を指定すると、ジョブごとに対象パスへ `GET` リクエストを送ります。`user-agent: upwind-cron/1.0` と `x-vercel-cron-schedule` ヘッダーを付け、`CRON_SECRET` が設定されていれば `Authorization: Bearer <CRON_SECRET>` も付けます。スケジュールは UTC です。実行するジョブの `CRON_SECRET` の値をヘッダーでそのまま送れない場合は、配信を始めずに停止します（[スケジュール実行](/docs/storage/scheduled-work#cron_secret)）。

**終了コード。** 手動停止またはチェック成功時は `0` です。チェックの失敗や未完了、バンドルの欠落、ポートの使用中、その他のエラーでは `1` です。起動中にシグナルを受けると `128 + n` で即座に終了します。配信開始後は最初の Ctrl-C で正常に停止し、2 回目で即座に終了します。

```sh
upwind build
upwind preview --check          # CI 向け。失敗があれば 1 で終了
upwind preview --crons --env-file .env.local
```

## `upwind inspect`

`upwind build` が残したビルドを `upwind preview` と同じ方法で手元のマシンから配信し、指定した 1 つのパスにリクエストして、各応答がどのように配信されたかを示します。リクエストは 2 回送ります。1 回は匿名の `GET`、もう 1 回はデスクトップのブラウザーによるページへのナビゲーションです。

各リクエストは、それぞれのヘッダーだけを送ります。ナビゲーションはブラウザーと同じ Fetch Metadata（`sec-fetch-dest: document`、`sec-fetch-mode: navigate`）を送り、匿名の `GET` はこれを送りません。エッジはこれらのヘッダーで判断する（[リクエスト](/docs/concepts/requests)を参照）ため、2 つの応答は異なることがあります。たとえばプリレンダリングされた App Router のページでは、ナビゲーションには保存されたシェルから組み立てたページを返し、匿名の `GET` は Function に渡します。

```console nocopy
upwind inspect <path> [directory] [--env-file <file>]... [--json]
```

各応答について、次の内容を表示します。ステータス、エッジの背後にある Next.js 自身のキャッシュを示す `x-nextjs-cache`、エッジの判断（`shell`、`static-page`、`static`、`passthrough` など）とその理由、読み取り元のキャッシュ（いずれもエッジの `x-arkor-edge` ヘッダーから取得）、存在する場合は `cache-control`、`age`、`server-timing`、リダイレクトの `location`、ヘッダーと最後のバイトが届くまでの時間です。どのヘッダーからも得られない項目は `unknown` になります。`x-nextjs-cache: HIT` を、エッジがストレージから配信したという意味には解釈しません。ページに静的シェルがあるか、どの部分が動的か、Cache Components が何をしたかを推測することもありません。

`path` は `/` で始まり、`//` で始まらない必要があります。URL や別のホストのパスは、何かを起動する前に拒否します。リダイレクトはたどらず、Cookie や認証情報も送りません。デプロイは行わず、アカウントも読み取りません。`--json` を指定すると、`path`、`deploymentId`、`answers` 配列を含む JSON オブジェクトを 1 つ標準出力に出力します。

:badge[次のリリース]{tone="next"} 2 回とも正常に応答し、同じオンデマンドルートに届いたと特定できるときだけ、JSON に `matchedRoute` が付きます。静的ファイル、リダイレクト、ミドルウェアなどで経路が不明な場合は付きません。

応答が得られなかった場合、応答が 5xx の場合、ページが最後まで完成しなかった場合は、`1` で終了します。Next.js は最初のバイトと一緒にステータスを送るため、その後で失敗したページも `200` になるからです。`--json` の各応答には `outcome` が付きます。値は `answered`、`redirect`、`refused`（401 または 403）、`not-found`（404 または 410）、`client-error`、`server-error`、`incomplete` のいずれかで、`incomplete` の場合は `why` に理由が入ります。`bytes` は送信された本文の長さです。応答が得られなかったリクエストには `error` だけが入り、その理由を示します。4xx だけなら `0` で終了するため、ページが動作していると判断する前に `outcome` を確認してください。`warnings` には、ビルドがプロジェクトより古いことを示す内容が入ります。

```console nocopy
upwind: / of dpl_4fJq8ZrT2mKx9WbN3cYhV, as this machine serves the build — nothing deployed was asked
anonymous GET: 200
  Next.js cache (x-nextjs-cache): HIT
  Upwind edge: passthrough — handed the request to the Function, and passed its answer on
  edge reason: sec-fetch-dest
  edge cache source: unknown
  cache-control: private, no-store
  time: 21 ms to the headers, 21 ms to the last byte, asked on this machine
browser navigation GET: 200
  Next.js cache (x-nextjs-cache): HIT
  Upwind edge: shell — composed the page from the build's stored shell
  edge reason: unknown
  edge cache source: gen-kv
  …
```

## `upwind deploy`

プロジェクトをビルドし、自分の Cloudflare アカウントにデプロイします。前段のエッジ、その背後のランタイムキャッシュ、各デプロイの Function を別々の Worker としてデプロイします。新しいデプロイが応答するとエッジを切り替えます。同じプロジェクトでは、通常のデプロイとロールバックを合わせて一度に 1 件だけ実行できます。[Cloudflare へのデプロイ](/docs/deploy/cloudflare)を参照してください。

```console nocopy
upwind deploy [directory] [--dry-run] [--build-only | --prebuilt] [--env-file <file>]... [--keep <n>] [--message <text>] [--reset-cache-key] [--static-assets] [--json]
```

| オプション          | 型                                   | デフォルト                   | 説明                                                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--dry-run`         | boolean                              | オフ                         | ビルドし（`--prebuilt` の場合は省略）、計画を表示。アカウントは変更しない。`CLOUDFLARE_API_TOKEN` も `cf` または Wrangler のログインもなくても動作し、その場合アカウントを読み取らない。:badge[次のリリース]{tone="next"} `--static-assets` ではトークンがあっても読み取らない |
| `--build-only`      | boolean                              | オフ                         | デプロイ用にビルドして停止。トークンは不要で、アカウントも `deploy.secrets` の値も読み取らない。`upwind: built <id> for a deploy; the account was not read, and nothing on it was checked` と表示                                                                              |
| `--prebuilt`        | boolean                              | オフ                         | `--build-only` または `--dry-run` でビルドしたものを再ビルドせずデプロイ                                                                                                                                                                                                       |
| `--webpack`         | boolean                              | オフ                         | :badge[次のリリース]{tone="next"} [`upwind build --webpack`](#upwind-build) と同じく webpack でビルド。ビルドを行わない `--prebuilt` とは併用不可                                                                                                                              |
| `--env-file <file>` | パス、複数指定可                     | なし                         | ファイル内の全変数を全 Function のシークレットに設定。後のファイルが優先                                                                                                                                                                                                       |
| `--keep <n>`        | 整数 `0`〜`50`                       | `deploy.keep`、なければ `5`  | ロールバック用に保持する過去のデプロイ数                                                                                                                                                                                                                                       |
| `--message <text>`  | 文字列、UTF-16 で 200 コード単位以内 | `upwind deploy <deployment>` | デプロイと一緒に記録し、`upwind deployments` で表示するメモ                                                                                                                                                                                                                    |
| `--reset-cache-key` | boolean                              | オフ                         | ランタイムキャッシュに新しいキーを付与                                                                                                                                                                                                                                         |
| `--json`            | boolean                              | オフ                         | 結果の JSON を 1 つ標準出力に出力し、それ以外はすべて標準エラー出力に出力                                                                                                                                                                                                      |
| `--static-assets`   | boolean                              | オフ                         | :badge[次のリリース]{tone="next"} 全ページがプリレンダリングされるアプリを、ファイルだけの独立したサイト `<name>-static` としてデプロイ。`--build-only`、`--prebuilt`、`--env-file`、`--keep`、`--message`、`--reset-cache-key` とは併用不可                                   |

引数に関するエラーは次のとおりです。

- `--keep takes a whole number from 0 to 50, and was given X`
- `--message is N characters, over the 200 kept`
- `--prebuilt deploys a build and --build-only stops before deploying; give one`
- :badge[次のリリース]{tone="next"} ``--prebuilt deploys a build as it was made and --webpack is for making one; give --webpack to the run that builds, `upwind deploy --build-only --webpack` ``

**認証情報。** `deploy` は `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` の前後の空白を取り除いて読み込み、プロジェクトのコードを実行する前に Cloudflare の認証情報を含む環境変数をすべて削除します。対象は `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_API_KEY`、`CLOUDFLARE_API_USER_SERVICE_KEY`、`CLOUDFLARE_EMAIL`、`CF_ACCOUNT_ID`、`CF_API_KEY`、`CF_API_TOKEN`、`CF_EMAIL` です。`CF_PAGES_UPLOAD_JWT`、`CLOUDFLARE_ACCESS_CLIENT_ID`、`CLOUDFLARE_ACCESS_CLIENT_SECRET`、`CLOUDFLARE_API_HEADERS`、`CLOUDFLARE_CUSTOM_HEADERS`、`TUNNEL_MANAGEMENT_TOKEN`、`TUNNEL_TOKEN`、`WRANGLER_BASIN_SQL_AUTH_TOKEN`、`WRANGLER_CF_AUTHORIZATION_TOKEN` も削除します。アカウント ID を指定しない場合、トークンでアクセスできるアカウントは 1 つに限られている必要があります。それ以外では `the API token reaches 2 accounts; name one in CLOUDFLARE_ACCOUNT_ID` または `the API token reaches no account; give it access to the one to deploy to` と表示してデプロイを停止します。トークンには **Workers Scripts Edit**、**Workers KV Storage Edit**、**Workers R2 Storage Edit** が必要で、`deploy.storage` にデータベースを指定した場合は **D1 Edit** も必要です。`CLOUDFLARE_API_TOKEN` がない場合、`deploy`（`--build-only` を除く）、`deployments`、`rollback`、`destroy` は、その CLI がプロジェクトのディレクトリーで使うプロファイルについて、`cf auth login` のログイン、なければ `wrangler login` のログインを使い、`upwind: reaching the account with the cf login` と表示します。このときアカウントに関するメッセージではログインを名指しします（`the cf login reaches 2 accounts; name one in CLOUDFLARE_ACCOUNT_ID`）。[cf または Wrangler のログインを使う](/docs/deploy/cloudflare#use-a-cf-or-wrangler-login) を参照してください。

**シークレット。** `deploy.secrets` の各名前に対応する値をこのプロセスの環境から読み取ります。環境変数は env ファイルに優先します。記載した名前の値がどこにもなければデプロイを停止します。次のシークレットは拒否されます。

- Worker の変数名として無効な名前
- Cloudflare の認証情報（上記の名前または `CLOUDFLARE_` で始まる名前）
- デプロイ自身がバインドする名前、`deploy.storage` や `deploy.bindings` で使っている名前
- 5120 バイトを超える値

**表示内容。** まず計画を表示します。`secrets:` や `cron jobs:` などの行は、プロジェクトに該当するものがある場合だけ表示します。

```console nocopy
upwind: shop, deployment dpl_4fJq8ZrT2mKx9WbN3cYhV
  this deployment: 1 Worker of its own — app as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app
  shared by every deployment: shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
  to create: 6 Workers — shop-b7kq2mx4ntz6vr3wy5pd2jhce-app, shop-edge, shop-cache, shop-cache-read, shop-prefetch, shop-agent
  at the switch: 6 Workers for this project, 9 on the account, while the live deployment keeps its Functions
  kept to roll back to: 5 earlier deployments, each with its Functions; with them, this project holds at most 12 Workers (500 is the most a deploy lets an account hold)
  upwind's own storage: KV upwind:shop:edge-state (to create), upwind:shop:cache-state (to create); R2 shop-artifacts (to create); the R2 bucket upwind--shop--deploy-lock only while a deploy runs
  deploy.storage: DB (d1) — made on the first deploy that names it, then found again
  secrets: CRON_SECRET, AUTH_SECRET
  cron jobs: 2, on 2 Cron Triggers of shop-edge; an account holds 5 on Workers Free, 250 on Workers Paid
  reached at: https://shop-edge.example.workers.dev
  account 0123456789abcdef0123456789abcdef: 3 Workers, 0 of them this project's; with this project's at most, 15 of 500
  live: nothing yet; this would be the first deployment
```

:badge[次のリリース]{tone="next"} [Workflow SDK](/docs/storage/workflow-sdk) を使うアプリの計画には `workflows:` の行があり、SDK のバージョン、実行の保存先、保持される期間を示します。

[アプリを複数の Function に分割した](/docs/develop/large-apps)場合は、このデプロイの Worker を 1 行に 1 つずつ、非圧縮サイズとともに表示します :badge[次のリリース]{tone="next"}。

```console nocopy
  this deployment: 4 Workers of its own, its routes split across 4
    app as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app, 45.3 MiB
    app-2 as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app-2, 44.8 MiB
    app-3 as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app-3, 44.8 MiB
    app-4 as shop-b7kq2mx4ntz6vr3wy5pd2jhce-app-4, 40.9 MiB
```

次に警告（`upwind: warning: …`）と、ビルド後に見つかったデプロイの停止原因を表示します。

```console nocopy
upwind: 2 things stop this deployment:
  - …
  - …
```

| 終了コード | タイミング                                                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`        | デプロイ成功またはすでに公開中、`--dry-run` で問題なし、または `--build-only` が完了                                                                                                                                 |
| `1`        | 何らかの問題。`--dry-run` も `--build-only` もなしでトークンも使えるログインもない、ビルド結果がない状態で `--prebuilt` を指定、バンドルがビルド記録と不一致、チェックに失敗、Cron Triggers を設定できなかった、など |
| `3`        | エッジを新しいデプロイに切り替えたが、時間内に確認できなかった                                                                                                                                                       |
| その他     | 失敗したビルドの終了コード                                                                                                                                                                                           |

**ビルドの前。** 次の場合、デプロイはビルドの前に停止します。`CLOUDFLARE_API_TOKEN` が未設定で、使える `cf` または Wrangler のログインもない場合（`--dry-run` と `--build-only` を除く）、アダプターがないかバージョンが異なる場合、`deploy` の設定や `deploy.secrets` を使えない場合です。`--build-only` はシークレットを読み取りません。シークレットを読み取るのは、そのビルドを使う `--prebuilt` のデプロイです。問題ごとに `fix:` を付けて表示し、続けて `then run:` を表示して `1` で終了します。

**結果。** 成功した実行では、最初に URL を、続けてかかった時間、各チェックのステータス、整理の内容を表示します。失敗した実行は[失敗時の要約](#global-behaviour)で終わります。[デプロイ時の表示](/docs/deploy/cloudflare#what-a-deploy-prints)を参照してください。

**`--json`。** 成否にかかわらず標準出力に JSON オブジェクトを 1 つ出力し、ビルドの出力を含め、それ以外はすべて標準エラー出力に出力します。このオブジェクトには常に `command`、`ok`、`exitCode` が含まれます。`mode`（`dry-run`、`build-only`、`deploy` のいずれか）、`prebuilt`、`project`、`deploymentId`、`stage`、`plan`、`outcome`、`warnings`、`problems`、`durationMs`、`took`、`diagnostics`、`error` は、実行がその段階まで進んだ場合や、その形で失敗した場合にだけ含まれます。たとえば、ビルドの前に拒否された実行には `plan` も `outcome` もなく、成功した実行には `problems` がありません。使えない引数で停止したときも JSON オブジェクトを 1 つ出力します。`plan.package` は現在のパッケージ名です。アカウントを読み取った場合、`plan.live` にはエッジが配信しているバージョンごとに `deploymentId`、`versionId`、`percentage` が入ります。初回のデプロイ前は `[]` です。`plan.lastDeployedBy` はプロジェクトを最後にデプロイしたパッケージ名で、アカウントに記録がなければ `null` です。`plan.functions` は各 Function の `name` と `worker` を列挙します。:badge[次のリリース]{tone="next"} 各項目に非圧縮サイズを示す `bytes` が加わります。Workflow SDK を使うアプリでは、`plan.workflows` に `sdk`、`workers`、`durableObjects` も含まれます。

**静的サイト。** :badge[次のリリース]{tone="next"} `--static-assets` は、プリレンダリングされたページだけのアプリを、Function、KV、R2 なしでデプロイします。計画を 1 行（`upwind: Static Assets plan: 8 pages, as 51 files and one routing Worker, shop-static; no KV or R2`）で表示し、続けて `upwind: the site is published at https://shop-static.<subdomain>.workers.dev` と表示します。静的デプロイはプロジェクトをロックしません。古いビルドが後から完了して新しい版を上書きしないよう、同じサイトへのデプロイは 1 件ずつ実行してください。チェックは実行しません。成功時は `0`、デプロイのエラー時は `1` を返します。ビルドに失敗すると、その終了コードをそのまま返します。静的デプロイでの `3` は、切り替えの確認が取れなかったことではなく、公開前のビルド失敗を示します。`--json` では、その段階まで進んだ実行に `url` と、`workerName`、`pages`、`files`、`resources`（`workers`、`kv`、`r2`）、`accountRead` を持つ `plan` が含まれ、`outcome` は含まれません。`stage` は `refused-before-build`、`adapter-mismatch`、`no-credentials`、`build-failed`、`refused-locally`、`dry-run`、`refused-by-account`、`deploying`、`unconfirmed`（アップロードは送信済みで、届いている可能性がある）、`activation-failed`、`deployed` のいずれかです。`upwind deployments` と `upwind rollback` は静的サイトを扱いません。[静的サイトをデプロイする](/docs/deploy/cloudflare#deploy-a-static-site)を参照してください。

**デプロイで作成するもの。** プロジェクト名が `shop` の場合を示します。

| リソース                                            | 名前                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workers                                             | `shop-edge`、`shop-cache`、`shop-cache-read`、`shop-prefetch`、`shop-agent` に加え、デプロイごとに `shop-<label>-app`、`-app-2`…、`-mw`、`-go-proxy`。`<label>` はデプロイ ID を小文字 25 文字の DNS ラベルで表したもの。:badge[次のリリース]{tone="next"} [Workflow SDK](/docs/storage/workflow-sdk#what-a-deploy-makes) を使う場合は `shop-workflow`、`shop-workflow-dispatch` と、デプロイごとの `-wf` も作成 |
| KV 名前空間                                         | `upwind:shop:edge-state`, `upwind:shop:cache-state`                                                                                                                                                                                                                                                                                                                                                              |
| R2 バケット                                         | `shop-artifacts` とロック用バケット `upwind--shop--deploy-lock`                                                                                                                                                                                                                                                                                                                                                  |
| `deploy.storage` で指定したストレージ               | 宣言した D1 データベース、KV 名前空間、R2 バケット                                                                                                                                                                                                                                                                                                                                                               |
| `--static-assets` :badge[次のリリース]{tone="next"} | Worker `shop-static` だけ                                                                                                                                                                                                                                                                                                                                                                                        |

`deploy.bindings` で指定するリソースは、すでにアカウントにあるものです。デプロイはバインドするだけで、作成、変更、削除はしません。[アカウントにある既存のリソース](/docs/deploy/cloudflare#resources-already-on-your-account)を参照してください。

プロジェクト名には `deploy.name` または規則に合わせたパッケージ名（スコープを外して小文字にし、連続する英数字以外の文字をハイフン 1 つに置換して 24 文字に制限）を使います。どちらも使えない場合は ``the project's package name cannot be a name on a Cloudflare account; set `deploy.name` in upwind.config.ts — 2 to 24 lowercase letters, digits and single hyphens, from a letter`` と表示してデプロイを停止します。`deploy.name` がなく、最後にデプロイしたパッケージとして別の名前がアカウントに記録されている場合（たとえば `@acme/web` と `@other/web` はどちらも `web` になります）、`deploy`、`rollback`、`destroy` は両方のパッケージ名を表示し、何も変更せずに停止します。[設定リファレンス](/docs/reference/configuration#the-project-name)を参照してください。

**デプロイの成功後に、GitHub のスターについて 1 回だけ尋ねます。** 新しいデプロイを公開した後、`upwind deploy` が次のように 1 回だけ尋ねることがあります。

```console nocopy
Star arkorlab/upwind on GitHub using your current gh account? [y/N]
```

- **タイミング。** 新しいデプロイが公開されて確認でき、整理が終わり、プロジェクトのロックを解放し、結果と URL を表示した後に限ります。また、標準入力、標準出力、標準エラー出力がすべてターミナルの場合に限ります。CI での実行、既知のコーディングエージェントによる実行、`--json`、`--dry-run`、`--build-only` を指定した実行、失敗や未確認の切り替え（終了コード `3`）の後、すでに公開中のデプロイを実行した後、警告を表示したデプロイ（古いデプロイを整理できなかった、プロジェクトのロックを解放できなかった、など）の後、ほかのコマンドでは尋ねません。
- **無効にする。** `UPWIND_NO_STAR_PROMPT=1` で無効になります。`GH_PROMPT_DISABLED`、`GH_TOKEN`、`GITHUB_TOKEN`、`GH_ENTERPRISE_TOKEN`、`GITHUB_ENTERPRISE_TOKEN` のいずれかが設定されている場合や、`GH_HOST` が `github.com` 以外のホストを指している場合も尋ねません。
- **ユーザーごとに 1 回。** 尋ねる前に、upwind の設定ディレクトリーに空のファイル `star-prompt-shown` を作成します。このディレクトリーは `telemetry.json` を保存する場所と同じです（`$UPWIND_TELEMETRY_CONFIG_DIR`、なければ `$XDG_CONFIG_HOME/upwind`、それもなければ Linux では `~/.config/upwind`、macOS では `~/Library/Preferences/upwind`、Windows では `%APPDATA%\upwind`）。ファイルがすでにある場合や作成できない場合は尋ねません。プロジェクトやバージョンが変わっても同じです。このファイルが記録するのは質問を表示したことだけで、回答やアカウントは記録しません。リポジトリーには何も書き込みません。
- **回答。** `y` または `Y` に続けて Enter を押した場合だけが「はい」です。Enter のみ、`n`、その他の入力、入力の終端、Ctrl+C、15 秒間回答がない場合は、いずれも「いいえ」として扱います。再び尋ねることはありません。
- **実行するもの。** 「はい」の場合に限り、プロジェクトの外で `PATH` から見つけた `gh`（`node_modules/.bin` のものは使わない）を使って、シェルを介さずに次のコマンドを 1 回実行します。

  ```sh
  gh api -X PUT /user/starred/arkorlab/upwind --hostname github.com
  ```

  `gh` に与える時間は最大 5 秒で、入力を求めたり更新を確認したりしないよう指定します。ログインやスコープの追加を求めることはありません。`gh` がない、サインインしていない、権限がない、時間切れになった、のいずれかの場合は、自分でスターを付けられるよう `https://github.com/arkorlab/upwind` を 1 回表示します。再試行はしません。

- **ネットワーク。** 回答するまで、この機能が `gh` を実行したり、サインインしているかやすでにスターを付けているかを確認したり、GitHub にアクセスしたりすることはありません。そのため、すでにスターを付けている人にも 1 回尋ねることがあります。
- **デプロイへの影響はありません。** デプロイの結果、公開中のデプロイ、終了コードは質問の前に確定しており、どれも変わりません。この実行のテレメトリーは尋ねる前に完了するため、回答を待つ時間は計測されません。質問、回答、`gh` に関する情報は、テレメトリーにもエラーレポートにも送信しません。

**アカウントの上限。** デプロイ時には、Cloudflare が公開している Workers Paid の制限に計画が収まるかを確認します。Upwind はアカウントあたり 500 Worker、Worker あたり 128 変数を上限としています。Cloudflare によると、Cron Triggers はアカウントあたり Workers Free で 5 件、Workers Paid で 250 件が上限で、新しいトリガーが実行されるまで最大 15 分かかることがあります。

```sh
upwind deploy --dry-run
CLOUDFLARE_API_TOKEN=… upwind deploy --message "Fix checkout" --env-file .env.production

# CI の別々のステップでビルドとデプロイを実行
upwind deploy --build-only
upwind deploy --prebuilt
```

## `upwind deployments`

`upwind deploy` がこのプロジェクトで作成したデプロイを新しい順に表示します。

```console nocopy
upwind deployments [directory] [--json]
```

`--json` を指定すると、`project` と `deployments` 配列（`deploymentId`、`status`、`versionId`、`number`、`message`）を含む JSON オブジェクトを 1 つ標準出力に出力します。このコマンド固有のオプションはほかにありません。`CLOUDFLARE_API_TOKEN` か、`cf` または Wrangler のログインが必要です。どちらもなければ ``upwind: deployments reads the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used; set the token in the environment or log in, as for `upwind deploy` `` と表示して `1` で終了します。各行にデプロイ ID、ステータス、バージョン ID、番号、メッセージを表示します。

```console nocopy
upwind: shop, 3 deployments on shop-edge
  dpl_…  <status>  version <version-id> (#3)  Fix checkout
```

デプロイがなければ `upwind: shop has no deployments on the account` と表示します。成功時は `0`、エラー時は `1` で終了します。

## `upwind rollback`

エッジの配信先を、保持している過去のデプロイに戻します。

```console nocopy
upwind rollback [directory] [--to <deployment>] [--env-file <file>]...
```

| オプション          | 型               | デフォルト      | 説明                                                |
| ------------------- | ---------------- | --------------- | --------------------------------------------------- |
| `--to <deployment>` | デプロイ ID      | 稼働中の 1 つ前 | 切り替え先のデプロイ。`dpl_` に続けて 21 文字を指定 |
| `--env-file <file>` | パス、複数指定可 | なし            | 環境変数にない場合の `CRON_SECRET` の取得元         |

`--to` の形式が不正だと `--to takes a deployment's id, dpl_ and 21 more, and was given X` というエラーになります。どちらにも `CRON_SECRET` がないとロールバック時に `upwind: warning: CRON_SECRET is in neither the environment nor an --env-file, so the cron jobs are sent with the one the edge's newest version holds, if it holds one` という警告を出します。`CLOUDFLARE_API_TOKEN` か、`cf` または Wrangler のログインが必要です（`upwind: rollback reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used`）。終了コードは `deploy` と同じです。過去のデプロイが公開され確認できた場合は `0`、エッジを切り替えたものの時間内に確認できなかった場合は `3`、それ以外は `1` です。

```sh
upwind rollback
upwind rollback --to dpl_… --env-file .env.production
```

## `upwind destroy`

サイト、すべてのデプロイ、配信する全ファイルなど、プロジェクト用に `upwind deploy` が作成したものをすべて削除します。:badge[次のリリース]{tone="next"} 終わっていないものも含めて、[ワークフロー](/docs/storage/workflow-sdk)の実行もすべて削除します。 `--static-assets` で作成したサイト `<name>-static` も含みます。

```console nocopy
upwind destroy [directory] --yes [--include-storage]
```

| オプション          | 型      | デフォルト | 説明                                                                                                                                                                                                                                       |
| ------------------- | ------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--yes`             | boolean | オフ       | 必須。省略すると `upwind: destroy deletes the project's site, every deployment of it and every file they serve; run it with --yes` と表示して `1` で終了。:badge[次のリリース]{tone="next"} ワークフローがあれば、その実行も表示に含まれる |
| `--include-storage` | boolean | オフ       | `deploy.storage` に指定したストレージも**データごと**削除                                                                                                                                                                                  |

:::danger
`upwind destroy --yes --include-storage` は D1 データベース、KV 名前空間、R2 バケットをデータごと削除します。元に戻せません。
:::

`CLOUDFLARE_API_TOKEN` か、`cf` または Wrangler のログインが必要です（`upwind: destroy reaches the account with CLOUDFLARE_API_TOKEN or a cf or wrangler login, and CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used`）。終了コードは `0` または `1` です。

## `upwind telemetry`

`upwind` と `create-upwind` がこのマシンから匿名の利用状況データを送るかどうかを表示、変更します。無効にしない限り、CI でも送信します。収集する内容はすべて[収集する内容（英語）](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md)に記載しています。このコマンド自体は何も送信しません。

```console nocopy
upwind telemetry [status | enable | disable]
```

| 引数      | 動作                                                                                                                    |
| --------- | ----------------------------------------------------------------------------------------------------------------------- |
| `status`  | デフォルト。テレメトリーが有効かどうかを、有効ならこのマシンのイベントに付くランダムな ID、無効ならその理由とともに表示 |
| `enable`  | このマシンで有効にして、状態を表示                                                                                      |
| `disable` | このマシンで無効にする（`upwind: telemetry is disabled on this machine.`）                                              |

```console nocopy
upwind: telemetry is enabled. This machine's events go by the random ID 0b2633d5-b9e6-4cac-8309-92b8f33231e5.
The choice is kept in /home/you/.config/upwind/choice.json. Read what is collected at https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md
```

選択は、両方のツールと、マシン上のすべてのプロジェクトに適用されます。`DO_NOT_TRACK=1` または `UPWIND_TELEMETRY_DISABLED=1` を設定した環境では、選択にかかわらず無効です。そこで `enable` を実行すると、選択は保存されますが、状態は `disabled` のままです。[環境変数](/docs/reference/environment-variables#telemetry)を参照してください。

ディレクトリーは指定できません。ほかの引数を指定すると ``upwind: `upwind telemetry` takes status, enable or disable.`` と表示して `1` で終了します。選択を保存できない場合も、`upwind: could not write <path>` と表示して `1` で終了します。それ以外は `0` です。

## ヘルプページ

どのページも同じ構成です。コマンドの用途を説明する 1 文、**Usage**、**Examples**、グループごとのオプション（**Options** と、コマンドによっては **Build options** や **Deployment options** などのグループ）、読み取る **Environment variables**、ドキュメントへのリンクの順に並びます。リンク先はこのページの該当セクションです。ただし `deploy` は [Cloudflare へのデプロイ](/docs/deploy/cloudflare)、`telemetry` は収集する内容の説明にリンクします。

- **オプションは 1 行に 1 つ**です。説明の後の角括弧内に、デフォルト値と複数指定できるかどうかを示します。肯定形と否定形の両方があるオプションは、`--[no-]name` として 1 回だけ表示します。
- **Examples** の各行は、そのままコピーして実行できます。それぞれの動作は、その後ろにシェルのコメント（`# …`）で示します。ターミナルの幅が足りない場合は、コメントを前の行に置きます。
- **幅はターミナルに合わせ**、40〜100 桁の範囲に収めます。出力先がターミナルでない場合は 80 桁です。折り返した説明は、説明の開始位置にそろえます。
- **色**を付けるのは見出し、コマンド、デフォルト値だけです。出力先がターミナルでない場合、`NO_COLOR` が設定されている場合、`TERM` が `dumb` の場合、CI では色を付けません。`FORCE_COLOR` を設定すると色を付けます。

**`--help` と `--help-all`。** コマンドの `--help` は、たいていの実行に必要なオプションを表示します。`--help-all` はそれに加えて、上級者向けのオプション（それぞれのグループ内）、それらを使う使用例、**Other options**（`-h` / `--help`、`--help-all`、`-v` / `--version` と、`telemetry` 以外では `--`）を表示します。上級者向けのオプションは次のとおりです。

| コマンド    | 上級者向けのオプションと変数                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `dev`       | `--remote-ai`                                                                                  |
| `preview`   | `--crons`, `--json`                                                                            |
| `inspect`   | `--env-file`                                                                                   |
| `start`     | `--origin`, `--cache-dir`, `--keepAliveTimeout`, `UPWIND_NODE_HOSTNAME`                        |
| `deploy`    | `--build-only`, `--prebuilt`, `--keep`, `--reset-cache-key`, `--json`, `UPWIND_NO_STAR_PROMPT` |
| `rollback`  | `--env-file`                                                                                   |
| `migrate`   | `--json`                                                                                       |
| `telemetry` | `UPWIND_TELEMETRY_DEBUG`                                                                       |

**ヘルプには副作用がありません。** `--help`、`-h`、`--help-all` はページを表示して `0` で終了します。プロジェクトの外でも、`upwind.config.ts` や認証情報がなくても、`upwind inspect` のパスのようにコマンドが本来必要とする引数がなくても動作します。プロジェクトの読み取り、アカウントやネットワークへのアクセス、ファイルの書き込み、ビルドやデプロイ、テレメトリーの開始（初回実行時の通知も含む）、質問はいずれも行いません。`--` の後の `--help` はディレクトリーとして扱います。

`upwind --help`、各コマンドのページ、各コマンドのパーサーは 1 つの定義から作られています。コマンドの `--help-all` に表示されないオプションは、そのコマンドのパーサーも受け付けません。

| オプション                                                                            | コマンド                                                        |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `-p`, `--port`                                                                        | `dev`, `preview`, `start`                                       |
| `-H`, `--hostname`                                                                    | `dev`, `start`                                                  |
| `--target`                                                                            | `build`                                                         |
| `--origin`, `--cache-dir`, `--keepAliveTimeout`                                       | `start`                                                         |
| `--remote-ai`                                                                         | `dev`                                                           |
| `--check`, `--crons`                                                                  | `preview`                                                       |
| `--dry-run`, `--build-only`, `--prebuilt`, `--keep`, `--message`, `--reset-cache-key` | `deploy`                                                        |
| `--static-assets` :badge[次のリリース]{tone="next"}                                   | `deploy`                                                        |
| `--json`                                                                              | `preview`, `inspect`, `deploy`, `deployments`, `migrate`, `try` |
| `--env-file`                                                                          | `deploy`, `preview`, `inspect`, `start`, `rollback`, `try`      |
| `--to`                                                                                | `rollback`                                                      |
| `--yes`, `--include-storage`                                                          | `destroy`                                                       |
| `--dry-run`, `--apply`                                                                | `migrate`                                                       |
| `--path`, `--keep`                                                                    | `try`                                                           |
| `-h`/`--help`, `--help-all`, `-v`/`--version`                                         | すべて                                                          |
| `--`                                                                                  | `telemetry` 以外のすべて                                        |

CLI のソースコードは [`packages/upwind/src/cli.ts`](https://github.com/arkorlab/upwind/blob/main/packages/upwind/src/cli.ts) にあります。

## 関連ページ

::::cards
:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` が Next.js の前段でどう動作するか、`/__upwind` が何かを説明します。
:::

:::card{title="Cloudflare へのデプロイ" href="/docs/deploy/cloudflare"}
`upwind deploy` の目的別ガイドです。
:::

:::card{title="設定リファレンス" href="/docs/reference/configuration"}
`upwind.config.ts` と CLI が読み取る `deploy` ブロックを紹介します。
:::

:::card{title="環境変数" href="/docs/reference/environment-variables"}
CLI が読み取る、または設定する全変数をまとめます。
:::
::::
