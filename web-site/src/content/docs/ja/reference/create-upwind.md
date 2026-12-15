---
title: create-upwind
description: '`create-upwind` の全オプション、ディレクトリー名の規則、パッケージマネージャーの選び方、生成ファイル、出力内容、終了コードを詳しく解説します。'
---

`create-upwind` は Upwind の設定が済んだ Next.js アプリを新規作成します。アプリを書き出し、依存関係をインストールし、コーディングエージェント用の `AGENTS.md` を作成して、Git の初回コミットを行います。ここではすべての引数、オプション、生成ファイル、失敗するケースを説明します。実際の手順は[クイックスタート](/docs/get-started/quick-start)を参照してください。

## 実行方法

::pm{type="create" pkg="upwind" args="my-app"}

どの形式でも `create-upwind` パッケージの `create-upwind` バイナリーを実行します。`--use-*` オプションを指定しない限り、実行に使ったパッケージマネージャーでインストールします。

```console nocopy
create-upwind [directory] [--skip-install] [--no-git] [--no-agents-md] [--use-npm | --use-pnpm | --use-yarn | --use-bun]
```

| 要件         | 値                                                |
| ------------ | ------------------------------------------------- |
| Node.js      | `>=24` (`engines.node`)                           |
| ネットワーク | インストール時のみ必要。`--skip-install` では不要 |
| Git          | 任意。なければ初回コミットを省略                  |

## 引数とオプション

| 引数またはオプション             | 型      | デフォルト                                               | 説明                                                              |
| -------------------------------- | ------- | -------------------------------------------------------- | ----------------------------------------------------------------- |
| `directory`                      | パス    | 対話形式で入力。入力を求められない場合は `my-upwind-app` | アプリの書き出し先。パスの末尾がパッケージ名になる                |
| `--skip-install`                 | boolean | オフ                                                     | アプリだけを書き出し、インストールを省略                          |
| `--git` / `--no-git`             | boolean | `--git`                                                  | 初回コミットを実行または省略                                      |
| `--agents-md` / `--no-agents-md` | boolean | `--agents-md`                                            | `AGENTS.md` の作成を実行または省略                                |
| `--use-npm`                      | boolean | —                                                        | npm でインストールし、npm のコマンドを表示                        |
| `--use-pnpm`                     | boolean | —                                                        | pnpm でインストール                                               |
| `--use-yarn`                     | boolean | —                                                        | Yarn でインストール                                               |
| `--use-bun`                      | boolean | —                                                        | Bun でインストール                                                |
| `-v`, `--version`                | boolean | —                                                        | `create-upwind` のバージョンまたは `unknown` を表示し、`0` で終了 |
| `-h`, `--help`                   | boolean | —                                                        | 使い方を表示し、`0` で終了                                        |
| `--`                             | —       | —                                                        | オプションの終端。以降は `--help` でもディレクトリーとして扱う    |

パーサーはすべての真偽値に対して `--no-<option>` を受け付けるので、無効にするには `--no-git` や `--no-agents-md` と指定します。オプションは厳密に検証され、未知のものはエラーになります。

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

## 生成されるファイル

### テンプレートファイル

| ファイル             | 概要                                                                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `app/layout.tsx`     | ルートレイアウト。メタデータのタイトルは `upwind app`、説明は `A Next.js application, run by upwind.`。`globals.css` をインポート |
| `app/page.tsx`       | `/__upwind` へのリンクがあるホームページ                                                                                          |
| `app/globals.css`    | `@import "tailwindcss";`                                                                                                          |
| `next.config.ts`     | `adapterPath` にプロジェクトから解決した `@stayingupwind/adapter` を設定。通常の `next build` でも同じバンドルを生成              |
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
    "next": "^16.5.1",
    "react": "^19.3.1",
    "react-dom": "^19.3.1"
  },
  "devDependencies": {
    "@stayingupwind/adapter": "^0.5.0",
    "@tailwindcss/postcss": "^4.3.3",
    "@types/node": "^24.19.2",
    "@types/react": "^19.3.0",
    "@types/react-dom": "^19.3.0",
    "tailwindcss": "^4.3.3",
    "typescript": "^6.0.3",
    "upwind": "^0.5.0"
  }
}
```

`upwind` と `@stayingupwind/adapter` のバージョンには `^` の後に `create-upwind` 自身のバージョンが付き、常に 3 つが同じリリースに揃います。`create-upwind` が自身のバージョンを読み取れない場合は、どちらも `latest` になります。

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

3. インストール

   `--skip-install` を指定していなければ、新しいディレクトリーで出力を表示しながら `<pm> install` を実行します。その後、インストールした Next.js を使って `AGENTS.md` を更新します。

4. 初回コミット

   `--git`（デフォルト）では `git init -b main`、`git add -A`、`git commit -m "Initial commit from create-upwind"` を実行します。作成先にすでに `.git` があるか、Git の作業ツリー内にある場合は省略します。失敗しても処理は続きます。作成途中の `.git` は削除され、最後の `Created …` 行から `with a first commit` が省かれます。

5. 次の手順を表示

   次に実行するコマンドを表示します。
:::

## 最後に表示される内容

```console nocopy
Created my-app with a first commit.

  cd my-app
  pnpm dev

`pnpm dev` runs upwind in front of the project's own Next.js, and /__upwind is answered by
upwind itself. `pnpm build` writes the deployment bundle under .arkor/.
```

- `with a first commit` が表示されるのはコミットが成功した場合だけです。
- アプリが現在のディレクトリーにあれば `cd` 行は省略されます。シェルで分割されるパスは引用符で囲み、`-` から始まるパスは `./-…` と表記します。
- Windows では `cd` の代わりに `# PowerShell` と `Set-Location -LiteralPath '<path>'` を表示します。
- `--skip-install` を指定すると、開発用コマンドの前に `<pm> install` 行が入ります。

## 終了コードと失敗時の動作

| 終了コード | タイミング                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`        | アプリを作成した場合、または `--help` / `--version` を指定した場合                                                                           |
| `1`        | オプションが不正な場合（`create-upwind: <message>` と使い方を表示）、またはそれ以降の処理が失敗した場合（`create-upwind: <message>` を表示） |

インストールに失敗しても、書き出したアプリはそのまま残ります。

- ``create-upwind: `pnpm` could not be run; it may not be installed. The application is written; run `pnpm install` in it once you know why.``
- ``create-upwind: `pnpm install` failed. The application is written; run `pnpm install` in it once you know why.``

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
