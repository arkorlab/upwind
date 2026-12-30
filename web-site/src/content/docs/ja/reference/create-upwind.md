---
title: create-upwind
description: '`create-upwind` の全オプション、ディレクトリー名の規則、パッケージマネージャーの選び方、生成ファイル、出力内容、終了コードを詳しく解説します。'
---

`create-upwind` は Upwind の設定が済んだ Next.js アプリを新規作成します。アプリを書き出し、Git リポジトリーを作成し、依存関係をインストールし、コーディングエージェント用の `AGENTS.md` を作成して、初回コミットを行います。ここではすべての引数、オプション、生成ファイル、失敗するケースを説明します。実際の手順は[クイックスタート](/docs/get-started/quick-start)を参照してください。

## 実行方法

::pm{type="create" pkg="upwind" args="my-app"}

どの形式でも `create-upwind` パッケージの `create-upwind` バイナリーを実行します。`--use-*` オプションを指定しない限り、実行に使ったパッケージマネージャーでインストールします。

```console nocopy
create-upwind [directory] [--skip-install] [--no-git] [--no-agents-md] [--no-telemetry] [--use-npm | --use-pnpm | --use-yarn | --use-bun]
```

| 要件         | 値                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| Node.js      | `>=24` (`engines.node`)                                                                                           |
| ネットワーク | インストール（`--skip-install` では不要）と、無効にしていない場合の[匿名の利用状況データ](#telemetry)の送信に使用 |
| Git          | 任意。なければリポジトリーを作成しない                                                                            |

## 引数とオプション

| 引数またはオプション             | 型      | デフォルト                                               | 説明                                                                 |
| -------------------------------- | ------- | -------------------------------------------------------- | -------------------------------------------------------------------- |
| `directory`                      | パス    | 対話形式で入力。入力を求められない場合は `my-upwind-app` | アプリの書き出し先。パスの末尾がパッケージ名になる                   |
| `--skip-install`                 | boolean | オフ                                                     | アプリだけを書き出し、インストールを省略                             |
| `--git` / `--no-git`             | boolean | `--git`                                                  | Git リポジトリーの作成と初回コミットを実行、またはどちらも省略       |
| `--agents-md` / `--no-agents-md` | boolean | `--agents-md`                                            | `AGENTS.md` の作成を実行または省略                                   |
| `--telemetry` / `--no-telemetry` | boolean | `--telemetry`                                            | この実行の[匿名の利用状況データ](#telemetry)を送信、または送信しない |
| `--use-npm`                      | boolean | —                                                        | npm でインストールし、npm のコマンドを表示                           |
| `--use-pnpm`                     | boolean | —                                                        | pnpm でインストール                                                  |
| `--use-yarn`                     | boolean | —                                                        | Yarn でインストール                                                  |
| `--use-bun`                      | boolean | —                                                        | Bun でインストール                                                   |
| `-v`, `--version`                | boolean | —                                                        | `create-upwind` のバージョンまたは `unknown` を表示し、`0` で終了    |
| `-h`, `--help`                   | boolean | —                                                        | ヘルプを表示し、`0` で終了                                           |
| `--help-all`                     | boolean | —                                                        | すべてのオプションを含むヘルプを表示し、`0` で終了                   |
| `--`                             | —       | —                                                        | オプションの終端。以降は `--help` でもディレクトリーとして扱う       |

パーサーはすべての真偽値に対して `--no-<option>` を受け付けるので、無効にするには `--no-git` や `--no-agents-md` と指定します。オプションは厳密に検証され、未知のものはエラーになります。

ヘルプは `upwind` と同じ構成で、概要、使い方、使用例、グループ分けしたオプションの順に表示します。`--git` と `--no-git` は `--[no-]git` としてデフォルト値とともに 1 回だけ表示します。`--help` は `--[no-]agents-md` と、どの実行でも受け付ける共通のオプションを省略し、`--help-all` はそれらも表示します。どちらもテレメトリーを送信せず、何も書き込みません。受け付けないオプションを指定すると、ヘルプ全体を再表示するのではなく、そのオプション名とヘルプの参照方法を表示します。そのオプションと一緒に指定した値は表示しません。

```console nocopy
create-upwind: it does not take --foo
Run `create-upwind --help` for its examples and options.
```

| エラー                                                  | 原因                 |
| ------------------------------------------------------- | -------------------- |
| `only one package manager can be asked for, and 2 were` | `--use-*` を複数指定 |
| `one directory at most, and 2 were given`               | 位置引数を複数指定   |

### ディレクトリーを指定しない場合

標準入力が端末なら、`create-upwind` が次のように尋ねます。

```console nocopy
Where should the application go? (my-upwind-app)
```

空のまま確定するか Ctrl-D を押すと `my-upwind-app` になります。CI やパイプ経由など、標準入力が端末でない場合は確認せず `my-upwind-app` を使います。

Ctrl-C を押すと取り消せます。`create-upwind: Cancelled.` と表示し、何も書き込まずに `1` で終了します。

## 名前の規則

作成先のディレクトリーパスの末尾がパッケージ名になります。npm が受け付ける名前でないと、`create-upwind` は何も書き込まずに ``create-upwind: `<name>` <problem>`` と表示して停止します。

| 規則                                           | 表示される問題点                                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 空でない                                       | `is empty`                                                                                       |
| `favicon.ico`、`node_modules` のいずれでもない | `is a name npm will not take, whatever is in the directory`                                      |
| 214 文字以内                                   | `is longer than npm's 214 characters`                                                            |
| 大文字を含まない                               | `has capital letters, which npm does not allow in a package name`                                |
| `.` や `_` で始まらない                        | `starts with a dot or an underscore, which npm does not allow in a package name`                 |
| `a`〜`z`、`0`〜`9`、`.`、`-`、`_`、`~` のみ    | ``has characters npm does not allow in a package name (letters, digits, `.`, `-`, `_` and `~`)`` |

## 既存のディレクトリー

作成先がすでに存在する場合は、`.DS_Store` と `.git` を除いて空である必要があります。それ以外の場合、`create-upwind` は処理を停止して先頭 5 件を表示します。

```console nocopy
create-upwind: /home/me/my-app already has something in it (README.md, app, package.json, src, tsconfig.json, and 3 more)
```

ディレクトリーが存在しても読み取れなければエラーになります。空とはみなしません。

## パッケージマネージャーの判定

`--use-*` オプションがない場合は、各パッケージマネージャーが `create` コマンドの実行時に設定する `npm_config_user_agent` を参照します。最初の `/` より前が `npm`、`pnpm`、`yarn`、`bun` のいずれかならそれを使います。ほかの値や未設定の場合は `npm` を使います。

パッケージマネージャーによって次の 3 点が変わります。

1. インストールに使うコマンド（`<pm> install`。Windows ではシェル経由で実行）
2. 生成する `README.md` 内のコマンドの書き方
3. 次の手順として表示するコマンドの書き方

npm と Bun は `run` を使ってスクリプトを実行します（`npm run dev`）。pnpm と Yarn はスクリプト名を直接指定します（`pnpm dev`）。npm でスクリプトに引数を渡すときは `--` の後に続けます（`npm run preview -- --check`）。

### pnpm のビルドスクリプト

pnpm を使い、既存の pnpm ワークスペースの外で作成する場合は、`package.json` と同じ場所に `pnpm-workspace.yaml` を書き出します。

```yaml title="pnpm-workspace.yaml"
packages: []
allowBuilds:
  esbuild: true
  workerd: false
```

pnpm 11 以降は、依存関係のビルドスクリプトが許可も拒否もされていないと、インストールを完了しません（`ERR_PNPM_IGNORED_BUILDS`）。このファイルは、どのアプリにも `upwind` を通じてインストールされる 2 つのパッケージについて回答します。esbuild のスクリプトは実行し、workerd のスクリプトは実行しません。Miniflare はこのスクリプトがなくても workerd のバイナリーを見つけられるためです。ほかのパッケージは許可せず、pnpm 自体の設定や自分で追加した設定は引き続き適用されます。`packages: []` はディレクトリーを 1 つのプロジェクトとして扱わせる設定で、pnpm 9 は残りの設定を読む前にこれを必要とします。npm、Yarn、Bun ではこのファイルを書き出しません。

既存の pnpm ワークスペース内では、インストールはワークスペースの設定に従うため、何も書き出しません。そのインストールが失敗した場合は、ワークスペースの `allowBuilds` に `esbuild: true` と `workerd: false` を追加するようエラーで案内します。ワークスペースの外で pnpm のインストールが失敗した場合は、pnpm が示した各パッケージについて `allowBuilds` で許可するか拒否するかを指定するようエラーで案内します。

## 生成されるファイル

### テンプレートファイル

| ファイル             | 概要                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `app/layout.tsx`     | ルートレイアウト。メタデータのタイトルは `upwind app`、説明は `A Next.js application, run by upwind.`。`globals.css` をインポート |
| `app/page.tsx`       | `upwind dev` では `/__upwind` へ、ビルドではドキュメントへのリンクがあるホームページ                                              |
| `app/globals.css`    | `@import "tailwindcss";`                                                                                                          |
| `next.config.ts`     | `adapterPath` にプロジェクトから解決した `@stayingupwind/adapter` を設定。通常の `next build` でも同じバンドルを生成              |
| `upwind.config.ts`   | :badge[次のリリース]{tone="next"} `phinbel` を [`plugins`](/docs/reference/configuration#plugins) に登録                          |
| `postcss.config.mjs` | `@tailwindcss/postcss` プラグイン                                                                                                 |
| `tsconfig.json`      | `@/*` のパスエイリアスを含む Next.js の TypeScript 設定                                                                           |
| `README.md`          | アプリの実行、ビルド、プレビューの手順。コマンドは使用するパッケージマネージャーに合わせて変更                                    |
| `.gitignore`         | `gitignore` として配布し、書き出すときに名前を変更                                                                                |

生成される `next.config.ts` の内容です。

```ts title="next.config.ts"
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
};

export default config;
```

この設定はすべてのビルドに `adapterPath` を指定します。同じプロジェクトを Vercel にもデプロイする場合は、[Vercel 以外でのみ指定してください](/docs/deploy/vercel)。

`.gitignore` の対象は `/node_modules`、Yarn と PnP のファイル、`/.next/`、`/out/`、`/.arkor/`（デプロイ用バンドル）、`/.upwind/`（ローカルストレージと開発用認証キー）、`.env*`、`*.pem`、デバッグログ、`*.tsbuildinfo`、`next-env.d.ts` です。さらに、Upwind のアダプターが `route.rs` ファイルから生成する Next.js ルートのエントリー `route.upwind-rust.js` も無視します。

### `package.json`

```json title="package.json"
{
  "name": "my-app",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "upwind dev",
    "build": "upwind build",
    "preview": "upwind preview"
  },
  "dependencies": {
    "next": "^16.5.3",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.10.0",
    "@tailwindcss/postcss": "^4.3.3",
    "@types/node": "^24.19.2",
    "@types/react": "^19.3.0",
    "@types/react-dom": "^19.3.0",
    "tailwindcss": "^4.3.3",
    "typescript": "^6.0.3",
    "upwind": "^0.10.0"
  }
}
```

`create-upwind` 0.9.0 は `upwind` と `@stayingupwind/adapter` の両方に `^0.9.0` を指定します。これには後続の 0.9.x も含まれます。両方が同じバージョンに解決されていることを確認し、ロックファイルをコミットしてください。`create-upwind` が自身のバージョンを読み取れない場合は、どちらにも `latest` を指定します。

:badge[次のリリース]{tone="next"} `upwind migrate` と同じく、両パッケージを `create-upwind` 自身のバージョンに固定します。更新するときも両方を一緒に更新してください。

:badge[次のリリース]{tone="next"} テンプレートの `devDependencies` に `phinbel`（`^0.1.1`）も追加します。Phinbel には Node.js 24.10 以降が必要です。

`start` スクリプトはありません。[よくある質問](/docs/resources/faq#why-is-there-no-start-script)を参照してください。

### `AGENTS.md`

`--no-agents-md` を指定しない限り、Next.js のエージェント向けルールを含む `AGENTS.md` を書き出します。内容は `create-next-app` が書き出すものと同じです。インストール後は `next/dist/server/lib/generate-agent-files.js` を通じて、インストールされた Next.js 自身にそのバージョンのルールを書き出させます。Next.js 16.5 から加わったアップグレードの注意書きもここで追加されます。Yarn Plug'n'Play の場合など、インストールした Next.js にアクセスできないときは、最初に書き出した内容を維持して次のように通知します。

```console nocopy
AGENTS.md holds create-upwind's own copy of Next.js's agent rules: this project's
Next.js could not be reached to write its own. The first `upwind dev` brings it up to date.
```

[コーディングエージェントと使う](/docs/get-started/agents)を参照してください。

## 処理の順序

:::steps
1. 名前の選択と確認

   引数または対話入力からディレクトリーを取得し、パスを解決して、名前が規則に従っているか、ディレクトリーが空かを確認します。いずれかの確認に失敗すると、何も書き込みません。

2. アプリの書き出し

   `Creating <name> in <absolute path>` と表示し、テンプレートをコピーし、README のコマンドをパッケージマネージャーに合わせて書き換え、`package.json` と `AGENTS.md` を書き出します。

3. Git リポジトリーの作成

   `--git`（デフォルト）では `git init -b main` を実行します（2.28 より古い Git では `git init` と `git symbolic-ref HEAD refs/heads/main`）。作成先にすでに `.git` があるか、Git の作業ツリー内にある場合は省略し、そのリポジトリーには手を加えません。Git を実行するときの環境変数から、`GIT_DIR`、`GIT_WORK_TREE`、`GIT_INDEX_FILE` など、Git に別のリポジトリーを参照させる変数を取り除きます。

4. インストール

   `--skip-install` を指定していなければ、新しいディレクトリーで出力を表示しながら `<pm> install` を実行します。その後、インストールした Next.js を使って `AGENTS.md` を更新します。

5. 初回コミット

   `git add -A` と `git commit -m "Initial commit from create-upwind"` を実行するので、ロックファイルも初回コミットに含まれます。`--skip-install` の場合は書き出したファイルをコミットします。

6. 結果と次の手順を表示

   リポジトリーと初回コミットのそれぞれについて、どうなったかを表示します。どちらかが作成されなかった場合は、その理由と完了させるためのコマンドも表示します。
:::

**リポジトリーは削除しません。** インストール、`git add`、`git commit` のいずれかが失敗してもリポジトリーは残ります。Git の失敗で処理が止まることはありません。create-upwind は Git の設定（グローバルとリポジトリーのどちらも）を変更せず、リモートの追加やプッシュも行いません。

| Git の結果                                   | 表示内容                                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| リポジトリーと初回コミットを作成             | `Git: a new repository on main, with a first commit.`                                                              |
| `--no-git`                                   | `Git: no repository was made (--no-git).`                                                                          |
| 作成先に `.git` がある                       | `Git: the directory already has a .git, which was left as it is.`                                                  |
| 作成先がリポジトリー内にある                 | `Git: the directory is inside a repository, which was left as it is.`                                              |
| Git を実行できない                           | `Git: no repository was made: git could not be run.` と、実行する `git init -b main && git add -A && git commit …` |
| `git init` が失敗                            | ``Git: no repository was made: `git init` failed.`` と同じコマンド                                                 |
| Git にコミット用の名前とメールアドレスがない | `Git: a new repository on main, with no commit yet: git has no name and email to commit as.` と、その設定方法      |
| `git add` または `git commit` が失敗         | ``Git: a new repository on main, with no commit yet: `git commit` failed.`` と、コミットするためのコマンド         |

## 最後に表示される内容

```console nocopy
Created my-app.

Git: a new repository on main, with a first commit.

Next:
  cd my-app
  pnpm dev

`pnpm dev` runs upwind in front of the project's own Next.js, and /__upwind is answered by
upwind itself. `pnpm build` writes the deployment bundle under .arkor/.
```

- アプリが現在のディレクトリーにあれば `cd` 行は省略されます。シェルで分割されるパスは引用符で囲み、`-` から始まるパスは `./-…` と表記します。
- Windows では `cd` の代わりに `# PowerShell` と `Set-Location -LiteralPath '<path>'` を表示します。
- `--skip-install` を指定すると、開発用コマンドの前に `<pm> install` 行が入ります。

## 終了コードと失敗時の動作

| 終了コード | タイミング                                                                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`        | アプリを作成した場合、または `--help`、`--help-all`、`--version` を指定した場合                                                                                                                          |
| `1`        | オプションが不正な場合（`create-upwind: <message>` とヘルプの参照方法を表示）、またはそれ以降の処理が失敗した場合（`create-upwind: <message>` を表示）。入力を求められたときに Ctrl-C を押した場合も同じ |

インストールの失敗を成功として報告することはありません。標準エラー出力に、アプリは書き出したもののインストールが完了していないこと、リポジトリーの状態（作成済みで、まだコミットはない）、完了させるためのコマンドを表示します。コマンドは `<pm> install`、`git add -A && git commit -m "Initial commit from create-upwind"`、開発用コマンドの順です。その後、エラーを表示して `1` で終了します。

インストールに失敗しても、書き出したアプリとリポジトリーはそのまま残ります。

- ``create-upwind: `pnpm` could not be run; it may not be installed. The application is written; run `pnpm install` in it once you know why.``
- ``create-upwind: `pnpm install` failed. The application is written; run `pnpm install` in it once you know why.``

## テレメトリー

`create-upwind` は[匿名の利用状況データ](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md)（英語）を送信します。指定したオプションの名前、インストールにかかった時間、成功したかどうか、オペレーティングシステムや Node.js のバージョンなどです。ディレクトリーの名前やパスは送信しません。各マシンで初めてデータを送信する実行では、そのことを標準エラー出力に一度だけ表示します。`--no-telemetry` を指定すると、その実行では送信しません。`UPWIND_TELEMETRY_DISABLED=1`、`DO_NOT_TRACK=1`、[`upwind telemetry disable`](/docs/reference/cli#upwind-telemetry) は `upwind` のデータ送信も無効にします。これらで無効にしている場合、`--telemetry` を指定しても有効にはなりません。

## 使用例

```sh
# CI でテンプレートを確認するため、インストールとコミットを省いてアプリを書き出す
pnpm create upwind my-app --skip-install --no-git

# npm から実行し、インストールには Bun を使う
npm create upwind@latest my-app -- --use-bun

```

ソースコードは [`packages/create-upwind/src`](https://github.com/arkorlab/upwind/blob/main/packages/create-upwind/src/create.ts) にあります。

## 関連ページ

::::cards
:::card{title="クイックスタート" href="/docs/get-started/quick-start"}
2 分でアプリを作成して実行します。
:::

:::card{title="既存のアプリに Upwind を追加する" href="/docs/get-started/existing-app"}
`create-upwind` による設定を手作業で行います。
:::

:::card{title="Upwind CLI" href="/docs/reference/cli"}
生成されるスクリプトが実行するコマンドです。
:::
::::
