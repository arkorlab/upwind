---
title: トラブルシューティング
description: '`create-upwind`、`upwind dev`、`upwind build`、アダプター、SDK で問題が起きたときに Upwind が表示するメッセージと、その原因、対処法をまとめます。'
---

Upwind のメッセージには、何が起きたか、なぜ起きたか、どうすればよいかが書かれています。まずメッセージを読むのがたいてい一番の近道です。このページでは発生する場面ごとにメッセージを実際の出力どおりに掲載し、実際のプロジェクトでよくある原因と対処法を補足します。`<angle brackets>` で囲んだ箇所には実行時の値が入ります。

## 始める前に

調べ始める前に次の 3 点を確認すると、大半の疑問は解決します。

- **どのパッケージが出力したか。** 各メッセージの先頭には出力元を示す `create-upwind:`、`upwind:`（CLI）、`@stayingupwind/adapter:`（`next build` 実行中のアダプター）のいずれかが付きます。`@stayingupwind/sdk` のエラーは `` `db` `` などの使用したアクセサー名か `@stayingupwind/sdk` で始まります。それ以外は Next.js、Node.js、または自分のコードからの出力です。
- **どのバージョンを使っているか。** `upwind --version` を確認し、プロジェクト内の `upwind`、`@stayingupwind/adapter`、ほかの `@stayingupwind/*` パッケージが同じバージョンか調べてください。混在すると単一のメッセージからは原因を特定できない障害が起こります。各バージョンの内容は[リリース状況](/docs/resources/release-status)をご覧ください。
- **最新のバージョンかどうか。** このドキュメントは npm 公開版の 0.9.0 を対象とし、:badge[次のリリース]{tone="next"} が付いた箇所ではそれより先に進んだ `main` を説明しています。古いバージョンには、これらのページで使うコマンド、オプション、インポートがないことがあります。先に[アップグレード](#errors-an-upgrade-fixes)してください。

:::prompt{title="このプロジェクトの Upwind エラーを診断する" description="エージェントが問題を再現し、このページでメッセージを探して、記載された対処法を適用し検証します。"}
Upwind を使っているこの Next.js プロジェクトで問題が起きています。原因を突き止めて修正してください。

1. `node_modules` 以下にある各 `package.json` から、インストール済みの `upwind`、`@stayingupwind/adapter`、`next`、その他すべての `@stayingupwind/*` パッケージのバージョンを記録してください。Upwind パッケージのバージョンが揃っていなければ、それが原因の可能性が高いので最初に報告してください。
2. プロジェクトのスクリプトとパッケージマネージャーを使って問題を再現し、出力をすべて記録してください（`dev` スクリプトは `upwind dev`、`build` スクリプトは `upwind build` を実行します）。このプロジェクトで同時に実行する開発サーバーは 1 つだけにし、ビルド前に停止してください。
3. `create-upwind:`、`upwind:`、`@stayingupwind/adapter:` で始まる行と `@stayingupwind/sdk` に言及するエラーをすべて探してください。各メッセージを実際の文面どおりに掲載している https://upwind.surf/docs/resources/troubleshooting.ja.md と照合し、記載の対処法を適用してください。
4. 同じコマンドを再実行してメッセージが消えたことを示してください。ビルドの場合は `.arkor/bundle.json` が書き出されたことも確認してください。

`.upwind/` にはプロジェクトのローカルデータがあります。対処法に削除の指示があり、かつ私に事前に伝えた場合に限り削除してください。私に確認せずにパッケージをアップグレードまたはダウングレードしたり、next.config の `adapterPath` を変更したり、`node_modules` 以下を編集したりしないでください。原因、変更内容、修正を確認できる出力を報告してください。
:::

## プロジェクトの作成時

ここで紹介するのは `create-upwind` のメッセージです。拒否できるものはすべてファイルを**書き出す前に**拒否するため、拒否された場合は何も残りません。

| メッセージ                                                                                                               | 原因                                                                                                | 対処法                                                                          |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `create-upwind: <directory> already has something in it (<a>, <b>, …, and <n> more)`                                     | 対象ディレクトリーがすでに存在し、空ではありません。`.DS_Store` と `.git` は数えません              | 別のディレクトリー名を選ぶか、先にディレクトリーを空にします                    |
| ``create-upwind: `<name>` is empty``                                                                                     | パッケージ名になるディレクトリー名が空です                                                          | ディレクトリー名を指定します                                                    |
| ``create-upwind: `<name>` is a name npm will not take, whatever is in the directory``                                    | npm が `node_modules` や `favicon.ico` など一部の名前を無条件で拒否します                           | 別の名前にします                                                                |
| ``create-upwind: `<name>` is longer than npm's 214 characters``                                                          | npm のパッケージ名の長さの上限を超えています                                                        | より短い名前にします                                                            |
| ``create-upwind: `<name>` has capital letters, which npm does not allow in a package name``                              | ディレクトリー名に大文字があります                                                                  | `My-App` を `my-app` にするなど、小文字を使います                               |
| ``create-upwind: `<name>` starts with a dot or an underscore, which npm does not allow in a package name``               | 名前が `.` または `_` で始まっています                                                              | 英字か数字で始まる名前にします                                                  |
| ``create-upwind: `<name>` has characters npm does not allow in a package name (letters, digits, `.`, `-`, `_` and `~`)`` | 名前に空白、`@`、`/` などが含まれています                                                           | メッセージに列挙された文字だけを使います                                        |
| `create-upwind: only one package manager can be asked for, and <n> were`                                                 | `--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun` を複数指定しています                           | 1 つだけ指定するか、すべて省略して `create-upwind` の実行に使ったものを使います |
| `create-upwind: one directory at most, and <n> were given`                                                               | 位置引数が複数あります。オプションの入力ミスが 2 つ目のディレクトリーとして解釈されることもあります | ディレクトリーは 1 つだけ指定し、各オプションの綴りを確認します                 |

`create-upwind` が知らないオプションは名前を示して拒否し、終了コードは `1` です。

```text nocopy
create-upwind: it does not take --foo
Run `create-upwind --help` for its examples and options.
```

### インストールに失敗する

```text nocopy
create-upwind: `pnpm install` failed. The application is written; run `pnpm install` in it once you know why.
create-upwind: `bun` could not be run; it may not be installed. The application is written; run `bun install` in it once you know why.
```

**原因。** ファイルの書き出しは完了しましたが、パッケージマネージャーが失敗したか `PATH` にありません。1 つ目はパッケージマネージャー自身の失敗です。直前にその出力があり、多くはネットワークかレジストリーの問題です。2 つ目はコマンド自体を起動できなかった場合で、未インストールのマシンで `--use-bun` や `--use-yarn` を指定したときによく起こります。

**対処法。** パッケージマネージャーの出力を読んで指摘された問題を直し、新しいディレクトリーで自分でインストールを実行します。アプリは完成していて足りないのは `node_modules` だけなので、ほかの手順はやり直さなくて構いません。リポジトリーはすでに初期化されています。`create-upwind` はインストールが終わった後に初回コミットを作成する `git add -A && git commit …` を表示し、`1` で終了します。`--use-*` が未指定なら `create-upwind` は起動に使ったパッケージマネージャー（`pnpm create`、`npm create`、`yarn create`、`bun create`）を使い、判別できない場合は npm を使います。

### pnpm が `ERR_PNPM_IGNORED_BUILDS` で止まる

```text nocopy
[ERR_PNPM_IGNORED_BUILDS] Ignored build scripts: esbuild@0.28.2, workerd@1.20261208.1
```

**原因。** pnpm 11 以降は、依存関係のビルドスクリプトが許可も拒否もされていない間はインストールを完了しません。`upwind` が持ち込むのは 2 つです。esbuild のスクリプトは実行する必要があり、workerd のスクリプトは不要です。`create-upwind` が pnpm で作成したアプリには、両方を指定した `pnpm-workspace.yaml` があります。既存のアプリやワークスペースでは、自分で指定します。

**対処法。** pnpm が示した各パッケージについて `allowBuilds` にエントリーを追加します。ビルドスクリプトを実行するなら `true`、スキップするなら `false` です。その後 `pnpm install` を実行します。`upwind` が持ち込む 2 つは次のとおりです。

```yaml title="pnpm-workspace.yaml"
packages: []
allowBuilds:
  esbuild: true
  workerd: false
```

ワークスペース内では、ワークスペース自身の `allowBuilds` にこの 2 つのエントリーを追加します。エラーを消すためにすべてのパッケージのスクリプトを許可しないでください。pnpm でのインストールに失敗すると、`create-upwind` 自身もこの案内を表示します。

### 初回コミットがない

**症状。** 結果に `Git:` の行があり、リポジトリーを作成しなかったこと、または新しいリポジトリーにまだコミットがないことが、理由とともに表示されます。

**原因。** `create-upwind` はファイルを書き出した直後にリポジトリーを初期化し（`git init -b main`）、インストール後に初回コミットを作成します。`--no-git` を指定した場合、対象にすでに `.git` がある場合、対象が Git リポジトリー内にある場合（そのリポジトリーには手を加えません）、`git` を実行できない場合は、リポジトリーを作成しません。コミットが失敗する原因の多くは Git の `user.name` と `user.email` が未設定であることです。初期化したリポジトリーは削除しません。

**対処法。** 新しいディレクトリーで、`Git:` の行に表示されたコマンドを実行します。ユーザー情報が未設定の場合は、先に `user.name` と `user.email` を設定してから（`create-upwind` 自身は Git の設定を変更しません）、`git add -A && git commit -m "Initial commit from create-upwind"` を実行します。リポジトリーがない場合は、Git をインストールし、これらのコマンドの前に `git init -b main` を実行します。

### `AGENTS.md` について Next.js にアクセスできなかったと表示される

```text nocopy
AGENTS.md holds create-upwind's own copy of Next.js's agent rules: this project's
Next.js could not be reached to write its own. The first `upwind dev` brings it up to date.
```

エラーではありません。インストール後、`create-upwind` はプロジェクトの Next.js にエージェント向けルールを書き出すよう依頼しますが、Yarn Plug'n'Play ではパッケージが圧縮されており読み取れません。それでもファイルの内容に不足はありません。[コーディングエージェント](/docs/get-started/agents)をご覧ください。

### テレメトリーについての通知が表示される

```text nocopy
Attention: create-upwind collects anonymous telemetry about how it is used — which commands run, how
long they take, whether they succeed, and on what kind of machine and project — and never the
contents of a project or anything that names you. It helps decide what to fix and build next.
Turn it off with `upwind telemetry disable`, `--no-telemetry` for one run, or UPWIND_TELEMETRY_DISABLED=1 or DO_NOT_TRACK=1.
https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md
```

エラーではありません。`upwind` と `create-upwind` は匿名の利用データを送信しており、最初に送信する実行時に、マシンごとに一度だけこの通知を stderr に表示します。毎回新しいマシンで動く CI ジョブでは、そのたびに表示されます。無効にするには、通知にあるいずれかの方法を使います。[テレメトリー](/docs/reference/environment-variables#telemetry)をご覧ください。

## コマンドの実行

### Node.js が古い

```text nocopy
upwind: upwind 0.9.0 runs on Node.js 24.10 and later, and this is 22.24.0. Nothing was read or changed. …
```

**原因。** `upwind` には Node.js 24.10 以降が必要ですが、それより古い Node.js で実行しています。npm と npx は警告（`EBADENGINE`）を出すだけで、コマンドを実行します。メッセージには下記のコマンドが続き、stage は `unsupported-node` です。

`next.config` でアダプターを指定している場合は、素の `next build` も同じように止まり、`@stayingupwind/adapter 0.9.0 runs on Node.js 24 and later, and this build runs on 22.24.0` と表示します。

**対処。** Node.js 24.10 以降に切り替えるか、その実行だけで使う Node.js を npx に用意させてください。後者はマシンにインストール済みのものを変更しません。

```sh
npx --yes -p "node@^24.10" -p upwind@latest upwind migrate --dry-run
```

素の `next build` は、同じ Node.js を使って `-c` で実行します。

```sh
npx --yes -p "node@^24.10" -c "next build"
```

Vercel では、`package.json` でバージョンを指定します。Vercel はこの値を、プロジェクト設定の Node.js バージョンより優先します。

```json title="package.json"
{
  "engines": { "node": "24.x" }
}
```

:badge[次のリリース]{tone="next"} Vercel での `upwind build` は、プロジェクトの Node.js が 22 でもそのまま動きます。Vercel で実行するのは、プロジェクト自身の `next build` だからです。Yarn 1 は Node.js 22 への Upwind のインストールを拒否するため、Yarn 1 のプロジェクトでは上の指定を残してください。

## 開発サーバーの起動時

### `turbopack.root` の警告が出る

`turbopack.root` は、Turbopack がアプリやインポート先のファイルを探す範囲を決める設定です。通常は Next.js が自動で決めるので、設定する必要はありません。警告が出たら、まず 1 行目を見てください。

**Next.js が親ディレクトリーを候補から外した場合**

```text nocopy
Warning: Next.js ignored … because …
 To use this directory, set `turbopack.root` in your Next.js config.
```

Next.js が親ディレクトリーでロックファイルやワークスペースの設定を見つけました。そこをルートにすると、Git リポジトリーの範囲を超えるか、ホームディレクトリーを含んでしまいます。表示された場所がアプリと無関係なら、そのまま開発を続けられます。設定の変更もロックファイルの削除も不要です。

**Next.js が複数のロックファイルを見つけた場合**

```text nocopy
Warning: Next.js inferred your workspace root, but it may not be correct.
 We detected multiple lockfiles and selected the directory of … as the root directory.
```

2 行目で、どのディレクトリーが選ばれたか確認します。想定どおりのワークスペースで、必要なファイルを読み込めるなら、そのままで大丈夫です。プロジェクトごとに必要なロックファイルは残してください。

**ルートを変えるには**、アプリと共有パッケージを含む最も近い共通の親ディレクトリーを、`next.config` の [`turbopack.root`](https://nextjs.org/docs/app/api-reference/config/next-config-js/turbopack#root-directory) に絶対パスで指定します。たとえば `/work/shop/apps/web` から `/work/shop/packages/ui` を読み込むなら、`/work/shop` です。ホームディレクトリー全体を監視対象にするのは避けてください。既存の `turbopack` 設定は残し、`outputFileTracingRoot` も指定している場合は両者を同じパスにそろえます。再起動後に共有パッケージを使うページを開いて確認します。

`Applying modifyConfig from upwind` は、Next.js が [Upwind のアダプターを読み込んだ](/docs/develop/dev-server#how-to-tell-upwind-is-running)という通常のログです。ルートの警告とは別に表示されます。

### Next.js がインストールされていない

```text nocopy
upwind: no `next` is installed in /home/you/app — `upwind dev` runs the project's own Next.js, so install it there first
```

**原因。** `upwind dev` はプロジェクトディレクトリーを基準に、プロジェクトがインストールした Next.js を解決して実行します。インストールしていないか、モノレポのルートなど対象と異なるディレクトリーで `upwind` を実行したために、見つかりませんでした。

**対処法。** プロジェクトで依存関係をインストールするか、`upwind dev apps/web` のようにプロジェクトのディレクトリーを指定します。`next` がプロジェクトから解決できない場所にインストールされている場合は[モノレポ](/docs/get-started/existing-app#monorepos-and-pnpm)をご覧ください。

`upwind build` で関連するメッセージ ``upwind: the `next` installed in <directory> declares no `next` command`` が表示された場合は、`next` という名前で見つかったパッケージが Next.js とは別物か、破損しています。再インストールしてください。

### オプションが拒否される

```text nocopy
upwind: `upwind dev` does not take --turbopack.
Run `upwind dev --help` for its examples and options.
```

**原因。** `upwind dev` が受け付けるのは `-p`/`--port`、`-H`/`--hostname`、`--remote-ai`、`-h`/`--help`、`--help-all`、`-v`/`--version` です。それ以外は無視せず拒否します。`next dev` のほかのフラグ（`--turbopack`、`--webpack`、`--experimental-https`、`--inspect`）も拒否されます。コマンドにあるオプションと綴りが近ければ、`Did you mean --port?` のように候補も示します。終了コードは `1` です。オプションを受け付けるほかのコマンドも、知らないオプションをそれぞれの名前を示した同じ形のメッセージで拒否します。

**対処法。** 該当フラグを外します。Turbopack はすでにデフォルトです。Node.js のオプションは `NODE_OPTIONS` で渡してください。

ほかの引数エラーは次のとおりです。

| メッセージ                                                                           | 対処法                                                                                       |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| ``upwind: a port has to be a whole number from 0 to 65535, and `<value>` is not``    | `--port` に数値を指定するか、`--port` を省略したときに参照される環境変数 `PORT` を修正します |
| `upwind: Option '-p, --port <value>' argument missing`                               | `--port` に値を指定します                                                                    |
| ``upwind: `upwind dev` takes at most one directory, and was given <n>``              | ディレクトリーを 1 つ指定します。コマンドライン上の余分な単語もディレクトリーに数えられます  |
| ``upwind: `<name>` is not an upwind command. Did you mean `upwind <command>`?``      | コマンド名と綴りが近い名前です。続けてそのコマンドの使い方が表示されます                     |
| ``upwind: that is not an upwind command. Run `upwind --help` to see every command.`` | 綴りの近いコマンドがありません                                                               |

### ポートが変わる

```text nocopy
upwind: port 3000 is in use, trying 3001 instead
```

**原因。** 指定したポートではすでに別のプロセスが待ち受けています。`next dev` と同じく `upwind dev` はポートを 1 つずつ増やして最大 10 回試し、それでも失敗すると Node.js の `EADDRINUSE` エラーで終了します。

**対処法。** 新しいポートでよければ対応は不要です。バナーの `Local:` 行で確認できます。ポートを固定したければ、使用中のプロセス（同じプロジェクトの別の開発サーバーが典型例）を止めるか、`--port` で別のポートを指定します。スクリプトやエージェントは `3000` と決めつけず、バナーか `/__upwind` からアドレスを読んでください。

### Next.js 内で `/__upwind` が予約されない

```text nocopy
upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first
upwind: no address of this socket can be named in a Next.js rewrite, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first
```

**原因。** `upwind dev` はフロントドアで自ら `/__upwind` に応答し、アプリのリライトがこのパスを使えないように Next.js 自身のルーティングでもアダプターにプレフィックスを予約させます。1 つ目のメッセージは、アダプターが未インストールで予約されていないことを示します。2 つ目は、`--hostname` に渡した IPv6 アドレスなど、Next.js のリライトに記述できないアドレスでサーバーが待ち受けている場合です。

**対処法。** どちらも警告で、サーバーは動作します。1 つ目は `@stayingupwind/adapter` をインストールしてください。これがないと `upwind build` も実行を拒否します。2 つ目は `--hostname` に IPv4 アドレスか名前を指定するか、そのまま使います。[フロントドア](/docs/concepts/front-door)をご覧ください。

### `next.config` を変更してもサーバーが再起動しない

```text nocopy
upwind: could not read the config file names from Next.js, so a change to next.config will not restart this server
upwind: cannot watch <path>, so changes to the watched config or class sources will not restart this server (<reason>)
```

**原因。** `upwind dev` は `next.config` など監視対象のファイルが変わると `upwind: <file> changed; restarting...` を表示して再起動します。1 つ目はそのバージョンの Next.js が設定ファイル名を定義する場所を `upwind dev` が見つけられなかった場合です。2 つ目はファイルシステムが監視を拒否した場合で、多くはシステムの監視ファイル数の上限が原因です。

**対処法。** 設定変更後に手動で開発サーバーを再起動します。Linux で上限が原因と表示される場合は `fs.inotify.max_user_watches` を増やしてください。

### Next.js の内部仕様に対応していない

```text nocopy
upwind: upwind: this Next.js devtools restart module has an unsupported exit contract
```

**原因。** `upwind dev` は Next.js の内部モジュールをいくつかフックしており、このバージョンの Next.js でその 1 つが変更されています。上の例は開発用オーバーレイの「restart server」ボタンでプロセスを終了する仕組みです。Next.js の起動時に開発サーバーが停止し、終了コードは `1` です。同種のチェックには `this Next.js router has an unsupported middleware rewrite contract` と `this Next.js <module> has an unsupported WebSocket contract` もあります。Bun ではさらに `unsupported Next.js Turbopack project initialization under Bun` もあります。

**対処法。** Next.js がこの Upwind リリースの想定より新しいか古い状態です。対応範囲（`>=16.2.0 <17`）の Next.js を使い、新しいマイナーバージョンが出たら Upwind をアップグレードしてください。対応バージョンで起きたら[ご報告ください](https://github.com/arkorlab/upwind/issues/new)。

### 起動時のセキュリティー警告

```text nocopy
upwind: Next.js 16.5.1 is older than 16.5.2, the first release with the newest security fixes that upwind knows of, and a development run is the one that optimizes images itself — https://nextjs.org/blog/december-2026-security-release
```

**原因。** インストール済みの Next.js が Upwind の把握する最新のセキュリティーリリース（0.9.0 では 16.5.2）より古いためです。上のインストール済みバージョンは一例です。

**対処法。** `next` をアップグレードしてください。そのままでもサーバーは動きますが、更新するまで警告が繰り返し表示されます。

## 開発サーバーの実行中

### `/__upwind` が `403`、`404`、`405` を返す

| ステータス | 本文                                                                                         | 原因と対処法                                                                                                                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `403`      | `{"error":"/__upwind is answered for this machine's own names only","host":…,"forwarded":…}` | リクエストの `Host` か `X-Forwarded-Host` が、IP アドレス、`localhost`、`*.localhost` 形式の名前、`--hostname` に渡した名前のいずれにも該当しません。多くはトンネルやプロキシーが原因です。`localhost` でアクセスするか、該当する名前を `--hostname` で指定します |
| `404`      | `{"error":"no upwind endpoint at <path>","endpoints":[…]}`                                   | `/__upwind` 以下に該当パスがありません。存在するパス（`/__upwind` と `/__upwind/health`）が本文に表示されます                                                                                                                                                     |
| `405`      | `{"error":"<METHOD> is not allowed under /__upwind","allow":"GET, HEAD"}`                    | `GET` と `HEAD` だけに応答します                                                                                                                                                                                                                                  |

`/__upwind/health` が `"status": "starting"` とともに `503` を返すのはエラーではありません。Next.js がまだ起動中です。`200` を返すまで繰り返し問い合わせてください。

### 認証に関する警告

プロジェクトで [`@stayingupwind/auth`](/docs/storage/auth) を使う場合に `upwind dev` が表示します。

| メッセージ                                                                                                                                                                                      | 原因と対処法                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| ``upwind: <config> is an auth config, but this project has no `app` directory — mount it yourself, or give the config a base path of its own and /__upwind/auth stops being upwind's to serve`` | Upwind は認証ルートを App Router のルートとしてマウントします。Pages Router プロジェクトでは自分でマウントしてください                              |
| ``upwind: <file> is not where Next.js looks for a root file — it reads them from <directory>, which is where `app` or `pages` is. Nothing reads it where it is, upwind included.``              | `auth.ts` は `proxy.ts` と同様に `app` の隣に置きます。プロジェクトルートか、`app` が `src/` にある場合は `src/` に移動してください                 |
| `upwind: could not set this project's authentication up (<reason>)`                                                                                                                             | ルートのセットアップ中に失敗しました。理由の欄に詳細が表示されます                                                                                  |
| `upwind: could not write <file>, so /__upwind/auth is served by whatever is there now (<reason>)`                                                                                               | 生成したルートファイルを書き込めませんでした。多くは `app/` の権限の問題です                                                                        |
| `upwind: could not keep a development auth secret in <file>, so sessions will not survive a restart (<reason>)`                                                                                 | `.upwind/auth/secret` に書き込めませんでした。ログインはできますが、再起動のたびに全員がログアウトします。`.upwind/` に書き込めるか確認してください |

## ローカルストレージと SDK

### 別のプロセスがローカルストレージを使用中

```text nocopy
upwind: another process (48213) is already using this project's local storage (.upwind/), so nothing is published in this run — a dev server and a build cannot use it at the same time, and neither can two dev servers on the same project. If nothing is using it, delete .upwind/owners/
```

**原因。** `.upwind/` にあるローカルの D1、KV、R2 のデータを同時に使えるのは 1 プロセスだけです。開発サーバーの実行中も `upwind build` は動きますが、ストレージが使えず `db`、`kv()`、`blob()` は例外を投げます。同じプロジェクトで 2 つ目の `upwind dev` を起動した場合もストレージは使えません。Next.js 16.4 と 16.5 はさらに、`Another next dev server is already running.` と最初のサーバーのアドレスを表示して 2 つ目を停止します。メッセージの数値はストレージを保持しているプロセスの ID です。

**対処法。** もう一方の開発サーバーを止めるか、ビルドの終了を待ってから再起動します。該当プロセスがなくクラッシュで記録だけが残っている場合は、メッセージの指示どおり `.upwind/owners/` を削除します。削除するのはこのディレクトリーだけです。`.upwind/` のほかの部分にはデータがあります。

ストレージランタイム自体が同じ状況を報告することもあります。

```text nocopy
upwind: another process is already holding this project's local storage (.upwind/), so nothing is published in this one — a dev server and a build cannot hold it at the same time, and neither can two dev servers on the same project
```

### ローカルストレージが起動できない

```text nocopy
upwind: could not start this project's local storage (<first line of the error>) — nothing is published, so `db`, `kv()` and `blob()` will find nothing in this run
```

**原因。** D1、KV、R2 を管理するローカルランタイムの起動に失敗しました。かっこ内はエラーの先頭行です。`.upwind/` ディレクトリーに書き込めないか、ランタイムのバイナリーが対応していないプラットフォームでよく起こります。

**対処法。** エラーが示す原因を解消してください。使えないのはストレージだけで、開発サーバーは配信を続けます。`.upwind/` が破損していて中のデータが不要なら、削除して空のストレージからやり直せます。

:::caution
`.upwind/` にはローカルのデータベース、KV、blob があります。削除するとそのデータは失われます。`create-upwind` で作成したプロジェクトでは `.gitignore` に登録されているため、リポジトリーからは復元できません。
:::

### `db` がこの実行で提供されたストレージを見つけられない

```text nocopy
`db` found no storage published in this run, so there is no D1 database to reach: `upwind dev` and `upwind build` publish a project's storage locally and a deployment's Function publishes its own, so running under a plain `next dev`, a plain `next build` or a test runner is the usual reason to be reading this
```

ほかの種類では同じメッセージに `kv`、`blob`、`durableObject`、`ai` が表示されます。

**原因。** SDK は `upwind dev`、`upwind build`、またはデプロイ先の Function が提供するストレージを読み取りますが、今回は提供されていません。よくある原因は `next dev` や `next build` の直接実行、テストランナーの実行、ストレージの起動失敗です。上記のメッセージが出ていないか確認してください。

**対処法。** `upwind` を呼び出すプロジェクトの `dev` と `build` スクリプトを実行します。テストではクライアントを注入するなど、別の方法でテスト対象にストレージを提供します。`upwind build` の場合はプロジェクトに `@stayingupwind/sdk` がインストールされていることも確認してください。ビルドがストレージを提供するのは、プロジェクトから SDK を解決できる場合だけです。

**マシンの CPU の一部だけを使えるコンテナーや CI のジョブでは**、ストレージが起動していても、ビルドがこのエラーで失敗することがあります。Next.js 16.5 以降、そうした環境のビルドは複数のプロセスでページをレンダリングし、`Generating static pages using 2 workers` のように表示します。ストレージを使えるのは、そのうちの 1 つだけです。`next.config` に `experimental: { cpus: 1, memoryBasedWorkersCount: false }` を設定してください。次のリリースでは、Upwind が自動で設定します :badge[次のリリース]{tone="next"}。

### 該当する種類のストレージがない、または複数ある

```text nocopy
`db` found no D1 database among the storage published in this run, which is UPWIND_KV (kv_namespace), UPWIND_R2 (r2_bucket)
`db` found 2 D1 databases published — MAIN, ANALYTICS — and will not choose between them: name the one you mean, `d1('MAIN')` from '@stayingupwind/sdk/db'
```

上のバインディング名は一例です。実際のメッセージには自分のバインディング名が種類とともに列挙されます。

**原因。** `db`、`kv()`、`blob()` などは、同じ種類のバインディングが **1 つだけ**ある場合にそのバインディングに接続します。0 件や複数件では一意に決まりません。

**対処法。** 0 件ならストレージを宣言するか、バインディングの種類を確認します。複数ある場合は `d1('MAIN')`、`kv('NAME')`、`blob('NAME')` のように名前を指定します。提供されていない名前の場合は例外を投げず `undefined` を返すので、確認してください。[ストレージ](/docs/storage/overview)をご覧ください。

### SDK がストレージを読み取れない

```text nocopy
@stayingupwind/sdk reads version 1 of a project's published storage, and this run published version 2 — the usual reason is `upwind` and `@stayingupwind/sdk` from different releases, so install both from the same one
```

**原因。** `upwind` が提供したストレージの形式をこの SDK では読めません。実際には `upwind` と `@stayingupwind/sdk` のリリースが異なる場合に起きます。

**対処法。** ほかの `@stayingupwind/*` パッケージも含め、同じリリースのものをインストールします。

## Workers AI と Durable Objects

| メッセージ                                                                                                                                      | 原因と対処法                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upwind: remote AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN; local storage remains available`                                    | 認証情報なしで `--remote-ai` を指定しています。両方の変数を設定するかフラグを外します                                                                                                                 |
| `upwind: could not connect remote AI; check Cloudflare credentials and permissions; local storage remains available`                            | 認証情報が拒否されたか、トークンで Workers AI を利用できません。トークンの権限を確認します                                                                                                            |
| `upwind: could not declare local AI bindings (<error>)`                                                                                         | AI バインディングの宣言を読めませんでした。エラーに理由が表示されます                                                                                                                                 |
| `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN` | `--remote-ai` なしで起動した開発サーバーで `ai.run()` が投げる例外です。Workers AI は Cloudflare で動くため、ローカル開発では自分のアカウントから利用します。フラグと両方の変数を指定して再起動します |
| `Workers AI could not connect locally; check CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and permissions, then restart upwind dev --remote-ai`  | 起動時にリモート接続に失敗すると `ai.run()` が例外を投げます。認証情報を修正して再起動します                                                                                                          |
| `UPWIND_AI_BINDINGS must be a JSON array of binding names`, `UPWIND_AI_BINDINGS contains an invalid or duplicate name: <name>`                  | AI バインディング名を指定する変数の形式が不正です。値を修正します                                                                                                                                     |
| `AI inference accepts only run(model, inputs)`                                                                                                  | `run` の引数は必ず 2 つにします                                                                                                                                                                       |
| `Only public Workers AI models are supported`, `Unknown public Workers AI model`                                                                | ローカルで使うモデル名は `@cf/` または `@hf/` で始まる公開 Workers AI モデルである必要があります                                                                                                      |
| `AI inputs must be a string, object, binary or stream`                                                                                          | 入力は文字列、オブジェクト、バイナリー、ストリームのいずれかにします                                                                                                                                  |
| `AI inference cannot include private LoRA adapters`, `AI inference cannot access batch requests`                                                | SDK からは `lora`、`request_id`、`requests` を使えません                                                                                                                                              |
| `upwind: could not prepare a local Durable Object; other local resources remain available:` に続いて理由を表示                                  | 1 つの Durable Object クラスがローカルでビルドまたは起動に失敗しました。D1、KV、R2 は引き続き使えます。よくある原因は次の 2 つです                                                                    |
| `install @stayingupwind/adapter to run local Durable Objects`                                                                                   | ローカルの Durable Objects はアダプターがバンドルします。アダプターをインストールします                                                                                                               |
| `the installed adapter does not support Durable Objects; install matching upwind packages`                                                      | アダプターが `upwind` より古いリリースです。両方を同じリリースからインストールします                                                                                                                  |

[Workers AI](/docs/storage/ai) と [Durable Objects](/docs/storage/durable-objects) をご覧ください。

## ビルド時

### `upwind build` が起動しない

```text nocopy
upwind: @stayingupwind/adapter is not installed in /home/you/app, and without it a build produces no deployment bundle — install it, or run `next build` if that is what you meant
```

**原因。** `upwind build` はアダプターを使ってビルドするコマンドですが、アダプターがありません。**対処法。** `upwind` と同じ場所に開発依存関係としてインストールします。

::pm{type="install" pkg="@stayingupwind/adapter" dev}

``upwind: no `next` is installed in <directory> — `upwind build` builds the project's own Next.js, so install it there first`` と ``upwind: `upwind build` takes at most one directory, and was given <n>`` は[開発サーバー](#starting-the-dev-server)の対応するメッセージと同じ意味です。

### パッチが Next.js のバージョンに対応していない

```text nocopy
PatchError: @stayingupwind/adapter: load-manifest could not patch /home/you/app/node_modules/next/dist/server/load-manifest.external.js: expected the manifest evaluation 1 time(s), found 0; this Next.js version is not supported
```

一般的な形式は次のとおりです。

```text nocopy
@stayingupwind/adapter: <patch> could not patch <file>: expected <what> <n> time(s), found <m>; this Next.js version is not supported
@stayingupwind/adapter: <importer> requires <module>, which Next.js's require hook sends to <path>, and there is no such module; this Next.js version is not supported
```

**原因。** Next.js の Adapter API だけでは対応できない箇所は、アダプターが Next.js 自身の出力の一部を書き換えます。その際、書き換え対象に厳密な一致を求めます。使用中の Next.js は、アダプターより新しいリリース、canary、対応範囲外のバージョンなどで、アダプターが認識できるどのリリースとも構造が異なります。

**対処法。** [Upwind の全パッケージを現在のリリースに更新](#errors-an-upgrade-fixes)し、`>=16.2.0 <17` の範囲の Next.js を使います。範囲内でアダプターも最新版なら、Next.js のバージョンを添えて [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。

### Webpack

```text nocopy
@stayingupwind/adapter: no supported Turbopack or Webpack server runtime found
@stayingupwind/adapter: found both Turbopack and Webpack server runtimes; clean the build output
```

**原因。** 1 つ目は、ビルド出力のうちアダプターが探す場所に、どちらのバンドラーのサーバーランタイムもなかった場合です。アダプターが認識しない Next.js で起こります。2 つ目は `.next/` に Turbopack と webpack のビルド出力が混在している場合です。**対処法。** 1 つ目は対応範囲内の Next.js を使い、2 つ目は `.next/` を削除して再ビルドします。サーバーレンダリングするルートの webpack ビルドは実験的機能です。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app#webpack)をご覧ください。

### Function を実行できない

```text nocopy
@stayingupwind/adapter: the app Function would not run:
  - a use of node:vm survived bundling (<pattern>)
  - <module> is imported but not known to be provided by the deployment runtime
  - a load the bundler could not follow: <expression>
```

**原因。** バンドル後、アダプターは各 Function に Workers で失敗する処理が含まれないか検査します。動かないもののデプロイを防ぐため、その場合はビルドを拒否します。各行が 1 つの問題を示します。

| 問題                                                                          | 意味                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a use of node:vm survived bundling`                                          | 実行時にコードをコンパイルする処理があります。Workers は実行時にコードを動的に評価しません。Workflow SDK を使うアプリでは `workflow/runtime` のインポートを探し、`workflow/api` に置き換えてください（[ワークフロー](/docs/storage/workflows#the-world-is-the-hosts)） |
| `a module-loader hook survived bundling`                                      | Node.js のモジュールローダーをフックする処理があります。Function にそのローダーはありません                                                                                                                                                                            |
| `a chunk loader that resolves paths survived bundling`                        | パスを指定してディスクからチャンクを読むローダーがあります。Function にそのようなディスクはありません                                                                                                                                                                  |
| `<module> is imported but not known to be provided by the deployment runtime` | バンドルから除外され、Worker ランタイムでも提供されないモジュールです                                                                                                                                                                                                  |
| `a load the bundler could not follow: <expression>`                           | 計算で決まる名前を `require()` に渡しているため、バンドラーが事前に解決できません                                                                                                                                                                                      |

**対処法。** どの依存関係がそのコードを取り込むか特定し、置き換えるか利用を避けてください。常駐する Node.js サーバー向けのサーバー専用パッケージであることが多く、計算したパスでファイルを読み込む依存関係には、通常、静的インポートに切り替えるオプションがあります。

:badge[次のリリース]{tone="next"} ビルドが止まるのは、Function 全体が動かなくなる場合だけです。それ以外は続けて、パッケージ名を示します。`jsdom`、`prettier`、`knex` もビルドでき、動きます。ほかのパッケージは[npm パッケージ](/docs/develop/npm-packages)をご覧ください。

### ネイティブアドオンでビルドが止まる :badge[次のリリース]{tone="next"}

```text nocopy
@stayingupwind/adapter: the app Function loads native Node.js addons, which Workers cannot run:
  - bcrypt (/api/login): `npm install bcrypt@npm:bcryptjs` puts bcryptjs in its place, with the same functions and hashes
A Node.js server runs them: `upwind build --target=node` builds for one.
```

**原因。** かっこ内のルートが、`.node` ファイルなしでは動かないパッケージを読み込んでいます。Workers は `.node` ファイルを読み込めません。

**対処法。** その行が示すものを代わりに使ってください。それぞれの置き換え方は[npm パッケージ](/docs/develop/npm-packages#native-addons)にあります。ページをビルド時に作る方法もあります。ビルドは Node.js で動くため、アドオンを読み込めます。リクエストごとに動くルートでアドオンを使い続ける場合は、[Node.js 向けにビルド](/docs/deploy/node)してください。

### Function が大きすぎる

```text nocopy
@stayingupwind/adapter: the app server bundle is 70.1 MiB, over the 64.0 MiB limit; its largest modules are <module> (<size>), …
```

0.10.0 より後のリリースでは、分割しても収まらないアプリは次のようなエラーになります :badge[次のリリース]{tone="next"}。

```text nocopy
@stayingupwind/adapter: /api/report does not fit in a Worker. With what every Worker of this application carries, it comes to about 73.8 MiB, over the 64.0 MiB limit, and a route is not divided between Workers.
@stayingupwind/adapter: 3 of the 40 routes do not fit in a Worker. …
@stayingupwind/adapter: no split of the routes brings this application within the 64.0 MiB limit: what every Worker of it carries is past that by itself.
```

**原因。** アダプターは各 Function のバンドルを非圧縮で 64 MiB 以内に制限します。Cloudflare が明記する Worker のサイズ上限です。上記のサイズは一例です。Function 1 個についてのエラーには、サイズの大きい順に上位 5 モジュールが表示されます。:badge[次のリリース]{tone="next"} アプリのコードは `app.cjs` など 1 つか少数のモジュールにまとめられるため、そのコードの中で大きいビルド済みファイルとパッケージの上位 5 件も表示されます。プリレンダリング済みページや `public/` の小さなファイルのように、小さなモジュールの合計のほうが大きいときは、その個数と合計サイズも表示されます。

`upwind build` や `upwind deploy` が、プロジェクト自身の `@stayingupwind/adapter`（`upwind` と同じバージョン）でビルドすると、`UPWIND_UNSHIPPED_PRERENDER_BODIES=none` でない限り、まず[大きなプリレンダリング済みページを順に除外します](/docs/develop/large-apps#large-prerendered-pages)。それでも超える場合は、`functions.split` が `false` でなければ、[アプリのルートを複数の Function に分割します](/docs/develop/large-apps) :badge[次のリリース]{tone="next"}。[分割しても収まらない場合](/docs/develop/large-apps#when-an-app-cannot-be-split)はビルドが失敗し、大きすぎるルート（または最も大きいルート）と、必要なファイルを表示します。0.10.0 までは分割しません。`NEXT_ADAPTER_PATH` を設定した `upwind build` と、独自のアダプターモジュールでのビルドも、[そのモジュールで分割を設定](/docs/develop/large-apps#splitting-on-another-host)しない限り分割しません。

**対処法。** メッセージに表示されたものを調べます。誤ってサーバー側でインポートした大きな依存関係、バンドルに含まれるデータファイル、より軽量なエントリーポイントを持つライブラリーなどがないか確認してください。`functions.split` が `false` であると表示された場合は、その設定を削除します。[アプリを分割できない場合](/docs/develop/large-apps#when-an-app-cannot-be-split)に、場合ごとの対処法があります。

### ビルドが強制終了された :badge[次のリリース]{tone="next"}

```text nocopy
upwind: memory ran out during this build, and the system killed one of its processes. There is <n> MiB here, for the build and all that runs beside it. The same build will most likely end the same way again: see …
upwind: this build was killed (SIGKILL) before it could say why. A container or a CI does that to one that takes more memory than it is given. There is <n> MiB here: see …
```

**原因。** ビルドに必要なメモリが、マシンやコンテナーに残っていた量を超え、システムがビルドのプロセスを 1 つ終了させました。次のリリースより前のバージョンでは、その説明がどこにも表示されません。出力が途中で止まるか、Next.js がワーカーについて `exited with code: null and signal: SIGKILL` と報告するだけで、最後の行に出ているのは直前の別の処理の内容です。

**対処法。** もう一度ビルドするだけでは変わりません。すぐに試せる順に次のとおりです。

- **ビルドは一度に 1 つだけ実行します。** 2 つ同時に動かせば 2 倍のメモリが必要です。ビルドの隣で開発サーバーを動かす場合も同じです。
- **前回のビルドのキャッシュを残します。** キャッシュを使うビルドはコンパイルする量が少なく、[必要なメモリも減ります](/docs/develop/build-performance#what-builds-were-measured-to-take)。
- **ビルドに使えるメモリを増やします。** より大きい CI ランナーにする、コンテナーの上限（`docker run --memory`）を上げる、Docker Desktop の仮想マシンに割り当てるメモリを増やす、といった方法があります。

`JavaScript heap out of memory` で終わるビルドは別の原因です。Node.js が自分で決めている上限に達しており、この上限はマシンのメモリより小さいことがあります。`NODE_OPTIONS=--max-old-space-size=<MiB>` で、マシンのメモリを超えない範囲で引き上げてください。

### 設定ファイルのエラー

Upwind は `next.config` の隣にある設定ファイルを 1 つ読みます。`upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json`（`crons` だけを読み取ります）の順で最初に見つかったファイルです。エラーはそのファイル名で始まります。

| メッセージ                                                            | 原因と対処法                                                                                                                                                                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@stayingupwind/adapter: upwind.config.ts: expected a default export` | 設定を `export default { … }` として、または設定を返す関数としてデフォルトエクスポートします                                                                                               |
| `@stayingupwind/adapter: upwind.config.ts: <Node.js's error>`         | Node.js 自身の型除去機能で読み込むため、型を取り除くだけで動く TypeScript が必要です。`enum`、名前空間、パラメータープロパティーは使えません。実行中に投げられたエラーもここに表示されます |
| `@stayingupwind/adapter: upwind.json: <JSON.parse's error>`           | 有効な JSON ではありません。コメントや末尾のカンマを使うには `upwind.jsonc` にします                                                                                                       |
| `@stayingupwind/adapter: upwind.jsonc: <error> at offset <n>; …`      | 指定された文字位置に構文エラーがあります                                                                                                                                                   |
| `@stayingupwind/adapter: <file>: <path>: <problem>; …`                | 値の型か構造が違います。`crons.0.schedule` のようにパスで該当箇所が示されます                                                                                                              |

未知のキーは、ファイルのトップレベル、`functions` の直下、`crons` の各項目では無視されます。`functions.split` と `deploy` の中にあるとビルドが失敗し、`upwind.json: deploy: Unrecognized key: "storages"` のように表示されます。[設定](/docs/reference/configuration)をご覧ください。

### cron ジョブのエラー

| メッセージ                                                                                                                                       | 対処法                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `invalid cron expression "<expression>": expected 5 fields, found <n>`                                                                           | 分、時、日、月、曜日の 5 フィールドを記述します。秒と年は含めません                                                                                    |
| `invalid cron expression "<expression>": expected printable ASCII with spaces between the fields`                                                | タブ、改行、ASCII 以外の文字を取り除きます                                                                                                             |
| `invalid cron expression "<expression>": <field>: <a>-<b> is outside <min>-<max>`                                                                | 各フィールドを範囲内に収めます。分は `0-59`、時は `0-23`、日は `1-31`、月は `1-12`、曜日は `0-6` です                                                  |
| `invalid cron expression "<expression>": <field>: "<text>" is not a number`, `… is not a value or a range`, `… is not a step`, `… is not a term` | 数値、`*`、範囲 `a-b`、間隔 `*/n` または `a-b/n`、リスト `a,b` を使います。`MON` や `JAN` などの名前、`@daily` などの省略記法は使えません              |
| `invalid cron expression "<expression>": <field>: the range <a>-<b> ends before it begins`                                                       | 小さい値から大きい値の順に書きます                                                                                                                     |
| `invalid cron expression "<expression>": day of month and day of week cannot both name days; one of them must be "*"`                            | 日と曜日のどちらか一方だけを絞り、もう一方は `*` にします                                                                                              |
| `expected a path beginning with "/"`, `expected a path, not a protocol-relative URL`                                                             | cron ジョブの `path` には `/api/cron/daily` のような 512 文字以内のアプリ上のパスを指定します                                                          |
| `expected no "\" in the path, which a URL reads as "/"`                                                                                          | :badge[次のリリース]{tone="next"} cron ジョブの `path` や `deploy.checks` のパスには `/` を使います。名前に含まれるバックスラッシュは `%5C` と書きます |
| `<path> is scheduled twice on "<schedule>"`                                                                                                      | 重複しているジョブを削除します                                                                                                                         |

プロジェクトで宣言できる cron ジョブは最大 100 件です。[スケジュール実行](/docs/storage/scheduled-work)をご覧ください。

### スタイルシートに、どこでも使っていないクラスが入る

**原因。** Tailwind CSS 4 は、`.gitignore` で除外されていないプロジェクトの全ファイルからクラス名を探します。

- `.arkor/` が書かれていないと、前回のビルドのデプロイ用バンドルも対象になります。ビルドのたびに数 MB のコードを読み、その中の単語をクラス名として扱います。チェックアウトした直後の最初のビルドには読むバンドルがないため、次のビルドでスタイルシートの内容が変わります。
- `.upwind/` が書かれていないと、ローカルのデータも対象になります。`upwind dev` の実行中に KV や R2 へ値を書き込むたびにスタイルシートがコンパイルし直され、値の中にクラス名と同じ単語があれば追加されます。

**対処法。** Upwind の出力を除外します。

```gitignore title=".gitignore"
/.arkor/
/.upwind/
```

:badge[次のリリース]{tone="next"} Upwind が両方のディレクトリーの中に専用の `.gitignore` を置くため、この 2 行がないプロジェクトでも、Next.js だけでビルドしたときと同じスタイルシートになります。

### その他のビルドエラー

| メッセージ                                                                                                                                                                                                               | 原因と対処法                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: distDir must not be the project directory or an ancestor of it: <dir>`                                                                                                                          | `distDir` はプロジェクトディレクトリーの外にも置けますが、プロジェクトを含むディレクトリーは指定できません。専用のディレクトリーを指定してください                                                                                                                     |
| `@stayingupwind/adapter: distDir must not be public/ or inside it, …`                                                                                                                                                    | `public/` のファイルは配信されます。`distDir` に `public/` の外のディレクトリーを指定し、以前のビルドが `public/` に書き出したものを削除してください                                                                                                                   |
| ``@stayingupwind/adapter: <file> is private output of `next build`, which holds the build's keys, and would be served. …``                                                                                               | `public/` に、以前のビルドの出力か、ビルドの出力へのリンクがあります。`public/` から削除してください                                                                                                                                                                   |
| `@stayingupwind/adapter: the application reads <file>, which the app Function carries a module of its own under; rename the file`                                                                                        | アプリが読むファイルと Function 自身が持つモジュールのパスが同じです。ファイル名を変更します                                                                                                                                                                           |
| `@stayingupwind/adapter: unsafe traced declaration: <reason>`                                                                                                                                                            | トレースにある型宣言が、リポジトリー外へのリンクなど、パスどおりの場所にありません。`outputFileTracingIncludes` の対象から外します。0.9.0 では npm のエイリアスと Prisma のクライアントでも失敗します。:badge[次のリリース]{tone="next"} で修正済みです                |
| `@stayingupwind/adapter: the <kind> Function carries a module named <a> and another under it, <a>/<b>; workerd cannot mount a module as the directory of another`                                                        | ビルドがサーバーチャンクに含めないパッケージ（`serverExternalPackages` に指定したものや、Next.js 自身の一覧にあるものなど）を、`pkg/core` と `pkg/core/deep` のように一方がもう一方の配下になる 2 つのパスでインポートしています。どちらか一方のパスでインポートします |
| `@stayingupwind/adapter: the Function would carry <link> and <link>/index.mjs as one module, <link>/index.mjs`                                                                                                           | そのようなパッケージを、パッケージ全体（`pkg`）とパッケージ自身の `pkg/index.mjs` の両方でインポートしています。どちらか一方でインポートします                                                                                                                         |
| `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID must be a deployment id (dpl_…), got <value>`                                                                                                                                | `NEXT_DEPLOYMENT_ID` に別の値が設定されています。設定を解除するとアダプターが ID を生成します。0.10.0 までは、`next.config` の `deploymentId` に別の形式の値がある場合にも表示されます。その場合は `deploymentId` を削除してください                                   |
| `@stayingupwind/adapter: <option> names <file>, which is not there to bundle into the Function`                                                                                                                          | `cacheHandler` または `cacheHandlers` のエントリーが存在しないファイルを指定しています。パスを修正します                                                                                                                                                               |
| トップレベルの `await` を使う ES モジュールとして書いたキャッシュハンドラーをバンドラーが拒否する                                                                                                                        | Function のバンドルは CommonJS です。`await` を関数内に移します                                                                                                                                                                                                        |
| `.node` ファイルに対する `non-ecmascript placeable asset`、または `Module parse failed: Unexpected character`                                                                                                            | Next.js はネイティブアドオンをバンドルできません。パッケージを `serverExternalPackages` に加え、[ネイティブアドオン](/docs/develop/npm-packages#native-addons)をご覧ください。:badge[次のリリース]{tone="next"} `ssh2` は、Workers 向けのビルドが加えます              |
| `Module not found: Can't resolve '../build/Release/cpufeatures.node'`                                                                                                                                                    | webpack が `ssh2` をバンドルしています。`serverExternalPackages` に加え、`node-ssh` などが使うものと同じバージョンを、プロジェクト自身の依存関係にも追加してください。[SSH 接続](/docs/develop/runtimes#ssh-connections-with-ssh2)をご覧ください                       |
| `AuditError: A guarded native load has no proved Worker-safe representation`                                                                                                                                             | 0.10.0 は、アドオンを `try` の中で読み込むパッケージがあると止まります。[Node.js 向けにビルド](/docs/deploy/node)してください。:badge[次のリリース]{tone="next"} ビルドは止まらず、[`ssh2`](/docs/develop/runtimes#ssh-connections-with-ssh2) はアドオンなしで動きます |
| `Could not resolve '../build/Release/cpufeatures.node' in <file>`                                                                                                                                                        | `ssh2` のアドオンが、コンパイルされていません。[Node.js 向けにビルド](/docs/deploy/node)してください。:badge[次のリリース]{tone="next"} [Workers 向けにもビルドできます](/docs/develop/runtimes#ssh-connections-with-ssh2)                                             |
| ``@stayingupwind/adapter: `workflow` <version> runs workflows on `node:vm`, which workerd does not implement; 5.0.0 is the first release with an engine that runs there (QuickJS). Upgrade `workflow` and build again.`` | Workflow SDK を 5.x 以降にアップグレードします                                                                                                                                                                                                                         |
| ``@stayingupwind/adapter: could not read the engine `workflow` runs workflows on: <reason>. Install the project's packages again and build again.``                                                                      | Workflow SDK のエンジンのファイルが欠けているか、ビルドに使われたものと異なります。プロジェクトのパッケージをインストールし直します                                                                                                                                    |
| ``@stayingupwind/adapter: `workflow` <version> loads the engine it runs workflows on in a way this release of Upwind does not know, …``                                                                                  | Workflow SDK が、この Upwind で動かせるものより新しいバージョンです。`workflow` 5.x の以前のバージョンか、新しい Upwind をインストールします                                                                                                                           |
| ``@stayingupwind/adapter: this build carries the Workflow SDK's routes, but `workflow` cannot be resolved from <project>``                                                                                               | プロジェクトに `workflow` をインストールします                                                                                                                                                                                                                         |
| :badge[次のリリース]{tone="next"} `@stayingupwind/adapter: WORKFLOW_TARGET_WORLD names <world>, which a Worker cannot load. …`                                                                                           | プロジェクトがワークフローの実行を独自の World に保存しています。[独自の World を使っているアプリ](/docs/storage/workflow-sdk#an-app-with-a-world-of-its-own)を参照してください                                                                                        |
| `@stayingupwind/adapter: functions.split.maxMiB must be more than 0 and at most 64, got <n>`, `functions.split.maxCodeMiB must be more than 0, got <n>`                                                                  | 設定ファイル内の値を修正します。64 MiB より小さい上限を持つホストでは、そのホストの値が表示されます                                                                                                                                                                    |
| ``@stayingupwind/adapter: this Next.js has no `instrumentationClientInject`, which arrived in 16.3; …``                                                                                                                  | クライアント計装を挿入するホストには Next.js 16.3 以降が必要です。`next` をアップグレードします                                                                                                                                                                        |
| `upwind: local storage on Bun requires a single prerender worker. Set experimental.cpus to 1 and experimental.memoryBasedWorkersCount to false in your Next.js adapter.`                                                 | Bun では、ローカルストレージを使うビルドは 1 つのワーカーでプリレンダリングしますが、独自のアダプターが Next.js に複数のワーカーを指定しています。そのアダプターで 2 つのオプションを設定します                                                                        |
| `upwind: could not confirm release of local storage by the previous Bun prerender worker.`                                                                                                                               | Bun で、ローカルストレージを使っていたワーカーが、ストレージを閉じたと通知せずに終了したため、同じストレージを使う次のワーカーを起動しませんでした。もう一度ビルドします                                                                                               |

### ビルドが失敗しない警告

アダプターが通常とは異なる処理を説明しています。一度は目を通しておきましょう。どれもビルドを止めることはありません。

| 警告                                                                                                                                                                                               | 意味                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@stayingupwind/adapter: NEXT_DEPLOYMENT_ID is not set; using dpl_…. Assets will not carry a deployment id.`                                                                                       | ローカルビルドでは毎回表示されます。`NEXT_DEPLOYMENT_ID` はホストが設定するため、自分で指定する必要はありません                                                                                                                                                                                                                                                                                                                                                  |
| `@stayingupwind/adapter: Next.js <version> is older than <floor>, the first release with the newest Next.js security fixes that this adapter knows of. …`                                          | `next` をアップグレードして再ビルドします。デプロイ先で動くのはインストールした Next.js です                                                                                                                                                                                                                                                                                                                                                                     |
| `@stayingupwind/adapter: on the deprecated edge runtime: <routes>. …`                                                                                                                              | 該当ルートはエッジランタイムで動きます。ページはシェルの先行配信なしで全体を返します                                                                                                                                                                                                                                                                                                                                                                             |
| `@stayingupwind/adapter: Next.js <version> does not classify its prerenders, which Next.js 16.3 is the first to do. …`                                                                             | Next.js 16.2 では `/_next/static/immutable/*` が無効です。使うには 16.3 以降に更新します                                                                                                                                                                                                                                                                                                                                                                         |
| `@stayingupwind/adapter: this build configures its own cache handler: <handler>.`                                                                                                                  | 独自の `cacheHandler` または `cacheHandlers` が Function にバンドルされ、各 isolate で動きます。[キャッシュ](/docs/concepts/caching)を参照                                                                                                                                                                                                                                                                                                                       |
| `@stayingupwind/adapter: files of public/ whose names start with a dot are not served, as Next.js's own server does not serve them: <files>`                                                       | :badge[次のリリース]{tone="next"} `next start` もこれらにはエラーを返します。配信するには名前を変えてください。`.well-known/` などのディレクトリー内のファイルは配信されます。[`staticFiles`](/docs/concepts/build-output#staticfiles) を参照                                                                                                                                                                                                                    |
| `@stayingupwind/adapter: this build has the project's local storage in it, so its pages are rendered in one process. …`                                                                            | `upwind build` がローカルストレージを提供しているため、`experimental.cpus` を自分で指定しない限り 1 プロセスでプリレンダリングします。[Bun](/docs/resources/faq#does-it-work-with-bun) では指定にかかわらず常に 1 つで、この行も表示しません                                                                                                                                                                                                                     |
| `@stayingupwind/adapter: <file> asks for functions.split, but this host has no size-based split budgets`                                                                                           | ホストのアダプター設定がサイズによる分割に対応していません。0.10.0 までの `upwind build` と `upwind deploy` もこれに当たります。ビルドは 1 つの Function で続き、[上限を超えていれば失敗します](#the-function-is-too-large)                                                                                                                                                                                                                                      |
| `@stayingupwind/adapter: this application is past the budgets for one Function, and its routes cannot be split any further: they stay in one`                                                      | :badge[次のリリース]{tone="next"} ルートが 1 つだけ、または Pages Router のルートだけのアプリなので、分割できるものがありません。ビルドは 1 つの Function で続き、[上限を超えていれば失敗します](#the-function-is-too-large)。[アプリを分割できない場合](/docs/develop/large-apps#when-an-app-cannot-be-split)を参照してください                                                                                                                                 |
| `@stayingupwind/adapter: Next.js <version> was told this deployment serves the agents htmlLimitedBots names a prerender (supportsHtmlLimitedBotPrerenders), and still bypasses <path> for them. …` | `htmlLimitedBots` に該当するボットには、部分プリレンダリングしたページをエッジではなく Function が返します。ページは引き続きボットにも配信されます                                                                                                                                                                                                                                                                                                               |
| `@stayingupwind/adapter: this build uses the Workflow SDK (<package>), and the host named no World for it …`                                                                                       | ワークフローの実行には状態を保存する World が必要です。ホストが指定するか（`workflowWorldModule`）、アプリの `instrumentation.ts` から `setWorld()` で設定します。ホストに World があれば、ローカルビルドでこの警告が出るのは正常です。どちらもなければ、どの実行も開始時点で失敗します。:badge[次のリリース]{tone="next"} `upwind build` と `upwind deploy` のビルドには World があります。[ワークフロー](/docs/storage/workflows#the-world-is-the-hosts)を参照 |
| `@stayingupwind/adapter: this worktree compiles every server file itself, as those of another checkout could not be taken: …` :badge[次のリリース]{tone="next"}                                    | この Git worktree の最初のビルドに時間がかかりますが、結果は同じです。[別のチェックアウトがコンパイルした結果](/docs/develop/build-performance#start-a-new-worktree-from-another-checkout)を読み取れませんでした。理由は行の最後にあります                                                                                                                                                                                                                       |
| `@stayingupwind/adapter: this worktree checks the types of every file, as the check of another checkout could not be taken: …` :badge[次のリリース]{tone="next"}                                   | 同じことが、そのビルドの型チェックで起きています。時間はかかりますが、見つかるエラーは同じです                                                                                                                                                                                                                                                                                                                                                                   |

ビルドが成功すると最後に `@stayingupwind/adapter: wrote .arkor/bundle.json (<n> prerenders, <n> static files, <n> blobs)` のような行が表示されます。

## Vercel 上での実行時

```text nocopy
upwind: VERCEL is set, so this command names no adapter and publishes no storage — what runs is the project’s own `next build`. A `next.config` that names an adapter still names it; `NEXT_ADAPTER_PATH` names one for this build.
```

**原因。** `upwind build` が Vercel 上で実行されました。ここでは Vercel がビルドを担当するため、アダプターを指定せず、Vercel 独自の出力が書き出されます。

**対処法。** Vercel 上で `next.config` がアダプターを指定していなければ対応不要です。指定している場合（通常は `adapterPath` の行）は Upwind アダプターがビルドを引き継ぎ、Vercel がデプロイ対象を見つけられません。[Vercel へのデプロイ](/docs/deploy/vercel)のように `VERCEL` に応じた条件を付けてください。

## リクエスト時

| エラー                                                                                                                                                    | 原因と対処法                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `experimental.optimizeCss is not supported on this platform`                                                                                              | `experimental.optimizeCss` はビルド済みのスタイルシートをディスクから読みます。Function にはそのディスクがないため、初めて必要になるレンダリングで失敗します。無効にしてください                                                                                                                                                                                                                                                                         |
| `node:vm.<name> cannot run on workerd, which evaluates no code at run time; the Workflow SDK's workflows run on its QuickJS engine (WORKFLOW_VM=quickjs)` | Function 内で `node:vm` に到達した処理があります。Workflow SDK では QuickJS エンジンが Workers 上で動きます                                                                                                                                                                                                                                                                                                                                              |
| `@stayingupwind/adapter: refused a request body, because the limit its route sets is not a size: <limit>. …`。訪問者には `413`                            | :badge[次のリリース]{tone="next"} Pages Router の API ルートの `bodyParser.sizeLimit` が `unlimited` のように数字で始まっていません。`next start` では無制限になります。`4mb` のように指定してください                                                                                                                                                                                                                                                   |
| `EvalError: Code generation from strings disallowed for this context`                                                                                     | パッケージが `eval()` か `new Function()` を呼び出していますが、Workers はどちらも拒否します。`firebase-admin/firestore` は読み込み時に呼び出します。`ajv` や `handlebars` などには、[Workers で動く使い方](/docs/develop/npm-packages#code-made-from-strings)があります。それ以外は、[Node.js 向けにビルド](/docs/deploy/node)してください。0.9.0 で `mysql2` を使っている場合は、[変更する点](/docs/storage/external-databases#with-090)をご覧ください |
| `CompileError: WebAssembly.Module(): Wasm code generation disallowed by embedder`                                                                         | パッケージが実行中に WebAssembly をコンパイルしていますが、Workers はこれを拒否します。Prisma 7 は、標準の設定ではコンパイルします。スキーマに [`runtime = "workerd"`](/docs/storage/database#prisma) を加えてください。:badge[次のリリース]{tone="next"} [WebAssembly を内蔵するパッケージ](/docs/develop/runtimes#packages-with-their-own-webassembly)がそのまま動きます                                                                               |
| `Cannot perform I/O on behalf of a different request`                                                                                                     | 前のリクエストが開いた接続などを、別のリクエストが使っています。データベースについては、[1 つのクライアントをすべてのリクエストで使う](/docs/storage/external-databases#one-client-for-every-request)をご覧ください                                                                                                                                                                                                                                      |
| `This promise was created by a request that has since ended, so it can never settle`                                                                      | `fetch` など、前のリクエストが始めた処理の Promise をモジュールに保持していて、そのリクエストが先に終わりました。処理を始めたリクエストの中で完了を待ち、結果の値を保持してください。:badge[次のリリース]{tone="next"} `client.connect()` のようなデータベースクライアントの処理は最後まで続くため、Promise を保持できます                                                                                                                               |
| `upwind preview` の出力の `<method> <path> got no answer from the application: <reason>`                                                                  | :badge[次のリリース]{tone="next"} リクエストがレスポンスを返さずに終わり、訪問者には `502` が返りました。ほかのリクエストが始めた処理など、届かないものを待っていた場合がほとんどです                                                                                                                                                                                                                                                                    |
| `nodemailer` の `proxy request failed, cannot connect to the specified address`                                                                           | 0.9.0 では、`nodemailer` 10 と 11 が、Workers にない方法で暗号化した接続を開こうとします。`nodemailer@9` をインストールしてください。:badge[次のリリース]{tone="next"} 6 以降のすべてのリリースが動きます                                                                                                                                                                                                                                                |
| `Could not load the "sharp" module using the linuxnull-x64 runtime`                                                                                       | `sharp` はネイティブアドオンで、Worker では読み込めません。ビルドは Node.js 上で行うため成功します。別のプラットフォーム向けにインストールし直しても解決しません。`next/image` に画像の大きさを変えさせるか、ページをビルド時に作るか、[Node.js 向けにビルド](/docs/deploy/node)してください。[npm パッケージ](/docs/develop/npm-packages#native-addons)で説明しています                                                                                 |
| Stripe を呼び出すページやルートが応答しない、または `502` を返す                                                                                          | `stripe` 22 以前は、Workers では届かないイベントを待ってからリクエストを送ります。`stripe` を 23 に上げるか、クライアントに `httpClient: Stripe.createFetchHttpClient()` を渡してください。:badge[次のリリース]{tone="next"} そのまま動きます                                                                                                                                                                                                            |
| `Redirected request failed: Cannot read properties of undefined (reading 'getHeader')`                                                                    | `axios` が `node:http` でリダイレクトをたどっています。`axios.create({ adapter: 'fetch' })` で作ったクライアントを使ってください（`axios` 1.7 以降）。:badge[次のリリース]{tone="next"} `axios` はそのまま動きます                                                                                                                                                                                                                                       |
| `node-fetch` 3 や `google-auth-library` 10 以降が、圧縮されたレスポンスをそのまま渡す                                                                     | グローバルの `fetch` を使ってください。Google のクライアントには `transporterOptions: { fetchImplementation: fetch }` を渡します。:badge[次のリリース]{tone="next"} どちらもそのまま動きます                                                                                                                                                                                                                                                             |
| `openai` 4 や `@anthropic-ai/sdk` 0.41 以前の `Connection error.`、または `Cannot read properties of null (reading 'has')`                                | クライアントが `node-fetch` 2 でリクエストを送っています。クライアントに `fetch: globalThis.fetch` を渡すか、版を上げてください。`openai` 5 と `@anthropic-ai/sdk` 0.50 は、グローバルの `fetch` を使います。:badge[次のリリース]{tone="next"} そのまま動きます                                                                                                                                                                                          |
| AWS SDK でのアップロードに 1 秒か 6 秒余分にかかる、または応答が返らない                                                                                  | SDK はファイルを送る前に S3 へ確認しますが、Workers はその返事を渡しません。`s3.middlewareStack.remove('addExpectContinueMiddleware')` で、確認せずに送ってください。:badge[次のリリース]{tone="next"} 待たずに送ります                                                                                                                                                                                                                                  |
| `got` をインポートするルートの `Cannot read properties of undefined (reading 'constructor')`                                                              | `got` 14 と 15 は、Workers にない Node.js の内部の機能を使います。`got` を 16 に上げてください。:badge[次のリリース]{tone="next"} そのまま動きます                                                                                                                                                                                                                                                                                                       |
| `Invalid redirect value. Use "follow" or "manual".`                                                                                                       | Workers の `fetch` は `redirect: 'error'` を受け付けません。`redirect: 'manual'` を使い、ステータスが 300 から 399 の応答をエラーとして扱ってください                                                                                                                                                                                                                                                                                                    |
| `upwind dev` では正常なページやルートがデプロイ先で `500` を返す                                                                                          | ホスト上の Function のログを確認します。書き込み可能なディスク、常駐プロセス、ネイティブモジュールに依存するコードは開発中に動いても Function では動きません。[ランタイム](/docs/develop/runtimes)を参照                                                                                                                                                                                                                                                 |

## プレビュー、デプロイ、起動

`upwind preview`、`deploy`、`deployments`、`rollback`、`destroy`、`start` が出力するメッセージは次のとおりです。

| メッセージ                                                                                                                                 | 原因と対処法                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ``upwind: .arkor/bundle.json is not in <directory>; build the project first, with `upwind build` ``                                        | `upwind preview` はビルド済みの内容を配信するだけです。先にビルドしてください                                                                                                                                                                                                                                                                                                   |
| `upwind: something answers on port <port> already; serve on another with --port`                                                           | `upwind preview` は自動で別のポートに移りません。`--port` を指定します                                                                                                                                                                                                                                                                                                          |
| `CLOUDFLARE_API_TOKEN is not set and no cf or wrangler login could be used, and a deploy reaches your Cloudflare account with one of them` | `upwind deploy` が `upwind: the deploy stopped before building` に続けて列挙する理由の 1 つです。`CLOUDFLARE_API_TOKEN` を設定するか、`cf auth login` または `wrangler login` でログインします。`upwind deploy --dry-run` なら、どちらもなくても計画を表示できます。`deployments`、`rollback`、`destroy` でも文面は違いますが同じ意味のメッセージが出ます                       |
| `<METHOD> <path> did not reach Cloudflare: fetch failed`、`the deploy agent could not be reached for <METHOD> <path>`                      | アップロードの途中で接続が切れました。Node.js 26 では、再実行しても同じ失敗を繰り返すことがあります。Node.js 24 でデプロイしてください（`npx -y -p node@24 -c "upwind deploy"`）。:badge[次のリリース]{tone="next"} どのバージョンの Node.js でも、切れた分を自動で送り直します                                                                                                 |
| `could not acquire the project lock upwind--<name>--deploy-lock…`                                                                          | プロジェクトの別のデプロイ、ロールバック、削除が実行中か、途中で止まったコマンドがロックを残しています。完了を待つか、[復旧手順](/docs/deploy/deployments#one-command-at-a-time)に従ってください                                                                                                                                                                                |
| ``upwind: --prebuilt deploys what `upwind deploy --build-only` built, and nothing it built is here; build with it first — …``              | `--prebuilt` がデプロイするはずの以前の `--build-only` の結果がありません。先にビルドするか `--prebuilt` を外します                                                                                                                                                                                                                                                             |
| ``.arkor/bundle.json is not in <directory>; build first (`upwind deploy --build-only`), or deploy without --prebuilt``                     | `--prebuilt` は以前の `--build-only` の結果をデプロイします。先にビルドするか `--prebuilt` を外します                                                                                                                                                                                                                                                                           |
| `Cloudflare answered PUT … with 400: Script startup exceeded CPU time limit (10021)`                                                       | Worker の起動に使える CPU 時間は 1 秒で、その大半はコードのコンパイルに使われます。[`functions.split`](/docs/develop/large-apps#choosing-the-sizes-yourself) を `true` にするか `maxCodeMiB` を小さくすると、各 Worker のコードが減ります :badge[次のリリース]{tone="next"}。モジュールの読み込み時に行う処理も時間に含まれるので、必要になった時点で実行するよう移してください |
| `--prebuilt deploys a build and --build-only stops before deploying; give one`                                                             | どちらか一方だけを指定します                                                                                                                                                                                                                                                                                                                                                    |
| `--crons fires the cron jobs of a preview that serves, and --check serves nothing: give one or the other`                                  | どちらか一方だけを指定します                                                                                                                                                                                                                                                                                                                                                    |
| `--keep takes a whole number from 0 to <max>, and was given <value>`                                                                       | 値を修正します                                                                                                                                                                                                                                                                                                                                                                  |
| `--to takes a deployment's id, dpl_ and 21 more, and was given <value>`                                                                    | `upwind deployments` に表示されるデプロイ ID を指定します                                                                                                                                                                                                                                                                                                                       |
| ``no native artifact was found; run `upwind build --target=node` first``                                                                   | `upwind start` は Node.js ビルドを配信します。先にビルドしてください                                                                                                                                                                                                                                                                                                            |
| ``a native Node artifact is started with `upwind start`, not uploaded as Workers``                                                         | `upwind deploy` は Workers ビルドをデプロイしますが、環境変数 `UPWIND_BUILD_TARGET=node` でネイティブビルドが指定されています。設定を解除してください。`--target=node` のビルドは `upwind start` で実行します                                                                                                                                                                   |

[プレビュー](/docs/deploy/preview)、[Cloudflare へのデプロイ](/docs/deploy/cloudflare)、[Node.js](/docs/deploy/node) をご覧ください。

## アップグレードで直るエラー

古いリリースで出るエラーです。Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

`@stayingupwind/sdk` や `@stayingupwind/auth` を使うプロジェクトでは、`@stayingupwind/sdk@latest` や `@stayingupwind/auth@latest` も同じコマンドに加えます。

| 表示                                                                                                  | 最後に出るバージョン                                                                                           |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| ``upwind: unknown command `deploy`; the commands are `dev` and `build` ``                             | 0.4.0                                                                                                          |
| `upwind dev` のバナーの直後に `failed to bridge Next cache module …`                                  | 0.4.0。`dev` スクリプトを `node --import @stayingupwind/adapter …` に変えていた場合は、`upwind dev` に戻します |
| Next.js 16.5 で `PatchError: @stayingupwind/adapter: load-manifest could not patch …`                 | 0.4.0                                                                                                          |
| `next build --webpack` で `only Turbopack builds are supported (no server runtime chunk found)`       | 0.4.0                                                                                                          |
| `Cannot find module '@stayingupwind/sdk/service'` など、SDK のエントリーポイントが見つからない        | 0.4.0                                                                                                          |
| `TS7016: Could not find a declaration file for module '@stayingupwind/adapter'`                       | 0.7.0                                                                                                          |
| `upwind` で `Unexpected identifier 'handle'`、または `next build` で `Unexpected identifier 'bundle'` | 0.8.1。[Node.js も古い](#nodejs-is-too-old)状態です                                                            |
| Auth.js を使うアプリで `Module not found: Can't resolve '@stayingupwind/auth/next'`                   | 0.8.1。ビルドが書き出した `app/%5F%5Fupwind` も削除します                                                      |
| `upwind preview` でデータベースのドライバーが接続できない                                             | 0.8.1                                                                                                          |

## まだ解決しない場合

次の情報を添えて [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。

- `upwind --version` の出力と、`next` および全 `@stayingupwind/*` パッケージのバージョン
- 実行したコマンドと、`upwind:` および `@stayingupwind/adapter:` の全行を含む出力の全文。失敗時に `upwind` が最後に表示する要約がある場合は、それも含めてください
- 関係しそうなアプリの構成。ルーター、`runtime = 'edge'` のルート、独自のキャッシュハンドラー、モノレポ、pnpm 以外のパッケージマネージャーなど

`preview`、`inspect`、`try`、`migrate`、`deploy`、`deployments`、`rollback`、`destroy` は、失敗すると最後に要約を表示します。そのまま貼り付けられます。

```text nocopy
upwind: summary of this failure, with no secrets, paths, account or log in it — yours to share if you choose:
  upwind 0.9.0 · Node.js 26.15.1 · linux x64 · command deploy · stage no-credentials · error exit-1
  next: upwind deploy --dry-run
```

プロジェクトがまだ扱ったことのないビルドの報告は特に役立ちます。セキュリティー上の問題は[`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md)（英語）の手順に従って非公開で報告してください。

## 関連ページ

::::cards
:::card{title="よくある質問" href="/docs/resources/faq"}
使い始めによくある質問に簡潔に答えます。
:::

:::card{title="リリース状況" href="/docs/resources/release-status"}
インストールしたバージョンに含まれるものを確認できます。
:::

:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` の動作とすべてのフラグを説明します。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
`.arkor/` の内容と、その理由を説明します。
:::
::::
