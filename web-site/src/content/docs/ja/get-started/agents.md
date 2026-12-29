---
title: コーディングエージェントで Upwind を使う
sidebar: コーディングエージェント
description: コーディングエージェントに 1 行頼むだけで、アプリで Upwind を試せます。Markdown 版と `llms.ja.txt`、作業別のプロンプト、JSON の出力、起動を待てる開発サーバーなど、作業に必要なものも紹介します。
---

Upwind は、人だけでなくコーディングエージェントにも使いやすいように作っています。Claude Code、Codex、Cursor などに 1 行頼むだけで、アプリで Upwind を試し、結果を報告します。エージェントが使うコマンドは結果を JSON で出力し、開発サーバーは準備ができたことを知らせます。このドキュメントはすべてのページを Markdown でも読めて、作業を行うページには、コピーして渡せるプロンプトがあります。

## Agent Skill

既存のアプリで Upwind を試すには、エージェントに次のように頼みます。

```text
https://upwind.surf/SKILL.md をセットアップして、このプロジェクトで Upwind を試して。
```

[`SKILL.md`](https://upwind.surf/SKILL.md)（英語）は短い [Agent Skill](https://agentskills.io) です。何もインストールしなくても、URL を渡すだけで使えます。エージェントは [`upwind try`](/docs/reference/cli#upwind-try) を実行します。最後のコミットの一時的なコピーをビルドし、ローカルの Workers ランタイムで実際のページを確認して、コピーを削除するコマンドです。その結果をもとに、応答したページと、変更が必要な点があればその内容を報告します。アプリが条件に合うかどうかだけを尋ねた場合は、アプリを読み取るだけでビルドはしない `upwind migrate --dry-run --json` を実行します。プロジェクト、Vercel の設定、DNS は変わりません。デプロイは依頼したときだけ行います。

最初に試した後もプロジェクトで使い続けるには、次のコマンドで追加します。

```sh
npx skills add arkorlab/upwind
```

`upwind` パッケージにも、同じバージョンの Skill が `node_modules/upwind/dist/skills/upwind/SKILL.md` として入っています。`npx skills sync` はプロジェクトの直接の依存関係にある Skill をリンクするので、Upwind を更新すると Skill も変わります。

## エージェント向けのドキュメント

このサイトのどの部分も、エージェントがブラウザーなしで読める形式で提供しています。

### 各ページの Markdown 版

日本語のページ `/ja/docs/<slug>` は、先頭の `/ja` を外して末尾に `.ja.md` を付けると、プレーンな Markdown で取得できます。概要ページには `index` を使います。

| ページ                                           | Markdown 版                                         |
| ------------------------------------------------ | --------------------------------------------------- |
| `https://upwind.surf/ja/docs`                    | `https://upwind.surf/docs/index.ja.md`              |
| `https://upwind.surf/ja/docs/get-started/agents` | `https://upwind.surf/docs/get-started/agents.ja.md` |
| `https://upwind.surf/ja/docs/<slug>`             | `https://upwind.surf/docs/<slug>.ja.md`             |

Markdown 版は `text/markdown` で配信され、ページの内容を省かず、テキストだけで読めるように整えています。

- 最初にタイトルを `# タイトル`、説明を `>` の引用形式で記載します。
- 他のページへのリンクはそのまま取得できるよう、すべて絶対 URL にします。
- パッケージマネージャーのコマンドは 1 つの `sh` ブロックにまとめ、pnpm のコマンドに npm、Yarn、Bun での書き方をコメントで添えます。
- プロンプトカードは `**コーディングエージェント向けプロンプト — <タイトル>**` という段落に続けて、`text` ブロックにプロンプトを記載します。
- タブ、手順、注記、カードは通常の Markdown で表します。

英語の Markdown 版は `/docs/<slug>.md`、英語の概要は `/docs/index.md` です。

### `/llms.ja.txt` と `/llms-full.ja.txt`

- **[`/llms.ja.txt`](https://upwind.surf/llms.ja.txt)** は [llmstxt.org](https://llmstxt.org) 形式のドキュメント索引です。Upwind の概要、選ぶ理由、必要なものに続き、サイドバーのグループごとに各ページの Markdown 版へのリンクと 1 行の説明を載せています。
- **[`/llms-full.ja.txt`](https://upwind.surf/llms-full.ja.txt)** は全ページの Markdown をサイドバー順に 1 ファイルにまとめたものです。各ページは `---` の行と、Markdown 版のアドレスを示す HTML コメント `<!-- https://upwind.surf/docs/<slug>.ja.md -->` で始まります。

エージェントには `/llms.ja.txt` を渡してください。必要なページを自分で探せます。`/llms-full.ja.txt` は 1 MB を大きく超えるので、ドキュメント全体の索引を作るツール向けです。英語版の索引と全文はそれぞれ `/llms.txt` と `/llms-full.txt` です。

### 「ページをコピー」メニュー

各ページ上部の**ページをコピー**で Markdown 版をクリップボードにコピーできます。隣の矢印で他のメニュー項目が開きます。

| 項目                | 動作                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **ページをコピー**  | チャットやエージェントに貼り付けられるよう、`/docs/<slug>.ja.md` と同じ Markdown をコピーします。                                |
| **Markdown で表示** | `/docs/<slug>.ja.md` を開きます。                                                                                                |
| **Claude で開く**   | claude.ai で「このページの内容について質問したいので、先に `<ページの URL>` を読んでください。」から始まる新しい会話を開きます。 |
| **ChatGPT で開く**  | chatgpt.com で同じことをします。                                                                                                 |
| **llms.ja.txt**     | 全ページを収録したエージェント向け索引 `/llms.ja.txt` を開きます。                                                               |

### 「プロンプトをコピー」カード

インストール、設定、デプロイなどの作業を行うページには、**コーディングエージェントに任せる**というカードと**プロンプトをコピー**ボタンがあります。プロンプトは、それだけを読んだエージェントが作業できるよう、コマンド、ファイル、値、触れてはいけない箇所、確認方法、報告内容をまとめたものです。

プロンプトには、このページの Markdown 版の URL が 1 回だけ入ります。本文に URL がない場合は、末尾に次の 1 行が加わります。

```text nocopy
ガイドの全文が手元にない場合は、作業を始める前に https://upwind.surf/docs/<slug>.ja.md を読んでください。
```

Markdown 版にあるプロンプト、カードの**プロンプトを表示**で読める内容、ボタンでコピーされる内容は同じです。ブラウザーがクリップボードへの書き込みを拒否した場合は、その旨を表示し、手動でコピーできるようにプロンプトを開いて選択します。

**アプリで開く**の **Claude Code**、**Codex**、**Cursor** は、同じプロンプトを入力した状態でエージェントを開きます。内容を確認して送信するまで、何も実行されません。

| リンク          | 開くもの                                                                                                                       | 作業するプロジェクト                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| **Claude Code** | [claude.ai/code](https://support.claude.com/en/articles/14898120-open-the-claude-mobile-app-with-a-link)、または Claude アプリ | 接続した GitHub アカウントから、開いた画面で選ぶリポジトリー |
| **Codex**       | [Codex デスクトップアプリ](https://developers.openai.com/codex/app/commands)。アプリがない場合は何も開きません                 | アプリで開いているプロジェクト                               |
| **Cursor**      | cursor.com のページ。そこから[エディター](https://cursor.com/docs/integrations/deeplinks)が開きます                            | エディターで開いているフォルダー                             |

リンクに収まらない長いプロンプトは、どのページで読めるかをエージェントに伝える 1 行に置き換わります。Codex と Cursor では、プロジェクトが手元のマシンにある必要があります。

### 目的別のプロンプト

[トップページ](https://upwind.surf/ja)には、アプリで Upwind を試す、ビルドせずに確認する、Vercel を残す、OpenNext から移行する、Cache Components を使う、エラーを調べる、新しいアプリを作る、という目的ごとのプロンプトがあります。どれも、同意する前にプロジェクトを変更することはありません。

目的を選んでプロンプトをコピーし、アプリのプロジェクトを開いているエージェントに貼り付けてください。ページにアプリの情報を入力する欄はありません。プロンプトは誰に対しても同じ文面で、エージェントは実行された場所からプロジェクトを把握します。

## エージェントにドキュメントの場所を伝える

このドキュメントの場所を知っていれば、エージェントは Next.js の記憶を頼りに推測せずに調べられます。次の内容を一度渡すか、`AGENTS.md` にセクションを追加してもらってください。

:::prompt{title="プロジェクトのエージェントに Upwind ドキュメントの場所を伝える" description="Upwind プロジェクトで作業するコーディングエージェントに貼り付けてください。AGENTS.md の Next.js が管理するブロックの外に短いセクションを追加します。"}
このプロジェクトは Upwind（ https://upwind.surf/ja/docs ）を使う Next.js アプリです。`upwind dev` と `upwind build` はプロジェクトの Next.js を実行し、next.config で指定した `@stayingupwind/adapter` が `.arkor/` にデプロイ用バンドルを書き出します。

プロジェクトのルートの AGENTS.md に「Upwind」というセクションを追加してください。既存の内容の後ろ、すべての `<!-- BEGIN:… -->` / `<!-- END:… -->` ブロックの外側に置いてください（これらは Next.js が管理するため編集しないでください）。ファイルがなければ作成してください。次の内容を数行にまとめてください。

- Upwind の日本語ドキュメントは https://upwind.surf/ja/docs にあります。各ページの Markdown 版は `https://upwind.surf/docs/<slug>.ja.md` です（概要は https://upwind.surf/docs/index.ja.md ）。全ページの索引は https://upwind.surf/llms.ja.txt 、全文をまとめたファイルは https://upwind.surf/llms-full.ja.txt です。アプリの実行、ビルド、設定、デプロイ、ストレージの読み取り方法を変える前に関連ページを読んでください。
- ドキュメントは npm の最新リリースを説明しています。https://upwind.surf/docs/resources/release-status.ja.md にあるバージョンを、package.json の `upwind` のバージョンと照合してください。
- 開発サーバーは `next dev` を直接実行せず、プロジェクトの `dev` スクリプト（`upwind dev`）で起動してください。`http://localhost:<port>/__upwind/health` が 200 を返すまで待ってからリクエストを送ってください。`/__upwind` でアドレス、バージョン、プロジェクトディレクトリーを確認できます。プロジェクトごとに開発サーバーは 1 つだけにし、ビルドスクリプトを実行する前に停止してください。
- `.arkor/`（ビルド出力）と `.upwind/`（ローカルストレージのデータ）は編集しないでください。`.upwind/` はローカルデータのリセットを依頼された場合だけ削除してください。
- `upwind` と `@stayingupwind/adapter`（あれば `@stayingupwind/sdk` と `@stayingupwind/auth` も）のバージョンを揃えてください。

他のファイルは変更しないでください。追加したセクションを見せてください。
:::

## Upwind アプリ向けのプロンプトの書き方

通常の Next.js との違いをプロンプトで伝えると、エージェントが Upwind アプリで作業しやすくなります。伝えるとよい項目と理由を紹介します。

| 指示の例                                                                                          | 理由                                                                                                                               |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 「`dev` と `build` スクリプトを使い、`next dev` や `next build` は直接実行しないでください」      | 通常の `next dev` には `/__upwind` もローカルストレージもなく、SDK がストレージを読むと例外が発生します。                          |
| 「`/__upwind/health` の準備完了を待ってからテストしてください」                                   | アプリのコンパイル中も応答し、Next.js の準備が整ったときだけ `200` を返します。                                                    |
| 「D1、KV、R2 は `@stayingupwind/sdk` で読み、`wrangler` の設定を追加しないでください」            | SDK は、開発サーバーとデプロイ先が公開するものを設定なしで読み取れます。[ストレージ](/docs/storage/overview)                       |
| 「`next.config` の `adapterPath` は変更しないでください」                                         | ホストでのビルドを含め、毎回デプロイ用バンドルを生成するための設定です。                                                           |
| 「ビルドを実行し、`upwind:` または `@stayingupwind/adapter:` で始まる行をすべて報告してください」 | デプロイ後に動かない場合はアダプターがビルドを失敗させ、配信時の挙動に違いがある場合は警告します。その情報がこれらの行にあります。 |
| 「`.arkor/` と `.upwind/` は編集しないでください」                                                | 前者はビルドのたびに再生成され、後者はローカルデータです。                                                                         |

上記をまとめた、作業開始時に使えるプロンプトです。

:::prompt{title="この Upwind アプリで作業する" description="Upwind プロジェクトのどの作業にも使える最初の指示です。貼り付けてから作業内容を伝えてください。"}
これは Upwind を使う Next.js アプリです。次に依頼する作業を始める前に、以下を確認してください。

1. AGENTS.md と、そこで案内されている node_modules/next/dist/docs/ 内の Next.js ドキュメントのうち、変更箇所に関係するものを読んでください。
2. https://upwind.surf/llms.ja.txt を読み、作業に関連する Upwind のページの Markdown 版を取得してください。ドキュメントは npm の最新リリースを説明しています。インストール済みの `upwind` がそれより古い場合は、`upwind <command> --help` でも確認してください。
3. ロックファイルに対応したパッケージマネージャーを使い、プロジェクトの `dev` スクリプト（`upwind dev` を実行）でアプリを起動してください。開発サーバーのポートで `/__upwind/health` が 200 を返すまで待ってからテストしてください。開発サーバーは一度に 1 つだけ実行し、ビルド前に停止してください。
4. D1、KV、R2 の読み書きには `@stayingupwind/sdk`（`@stayingupwind/sdk/db`、`/kv`、`/blob`）を使い、wrangler の設定や Cloudflare の認証情報を追加しないでください。PostgreSQL など、アプリがすでに使っているデータベースのドライバーは、そのまま使ってください。
5. next.config の `adapterPath`、`dev` と `build` の各スクリプト、`.arkor/`、`.upwind/`、AGENTS.md 内の Next.js のブロックを変更しないでください。
6. 作業が終わったら `build` スクリプトを実行し、`.arkor/bundle.json` の生成を確認してください。出力のうち `upwind:` または `@stayingupwind/adapter:` で始まる行をすべて、変更したファイルと一緒に報告してください。
:::

## エージェントに開発サーバーの起動を待たせる

`upwind dev` を起動したエージェントには、いつ、どこへリクエストを送れるかを知らせる必要があります。アプリのコンパイル中も失敗時も、フロントドアがこの両方に答えます。

### `/__upwind/health` で準備完了を待つ

`/__upwind/health` は Next.js の準備が整うと `200` を、起動中は `503` を返します。

```console
$ curl -s localhost:3000/__upwind/health
{
  "status": "ready",
  "uptimeMs": 5321
}
```

起動中は `status` が `"starting"` で、ステータスコードは `503` です。次のループで準備完了を待てます。

```sh
until curl -sf http://localhost:3000/__upwind/health > /dev/null; do sleep 1; done
```

### `/__upwind` を読み取る

`/__upwind` は実行状況を返します。Upwind と Next.js のバージョン、Next.js の準備状況、アドレス、プロジェクトディレクトリー、解決したアダプター（または `null`）、起動時刻、Next.js の準備にかかった時間です。エージェントはアドレスを決め打ちせず、ここから読み取れます。`upwind dev` はデフォルトで `127.0.0.1` を使って待ち受け、`--hostname` で別の名前を指定しない限りアドレスは `http://127.0.0.1:<port>` になります。

```console
$ curl -s localhost:3000/__upwind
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

エージェントに伝えておきたいのは次の点です。

- **すべての応答は JSON** です。`cache-control: no-store` と、実行を識別する `x-upwind-run` ヘッダーが付きます。
- **`GET` と `HEAD` のみ**受け付けます。他のメソッドでは `allow: GET, HEAD` ヘッダー付きの `405` が返ります。
- **`/__upwind` 以下の未知のパスには、有効なパスの一覧を添えて `404` を返します**。入力ミスとサーバー停止を区別できます。
- **ローカルのホスト名だけに応答します。** リクエストのホストが IP アドレス、`localhost`、`*.localhost` に一致する名前、または `--hostname` で指定した名前の場合だけフロントドアが応答します。それ以外は `"error": "/__upwind is answered for this machine's own names only"` を含む `403` になります。`localhost` や `127.0.0.1` への `curl` は通ります。

### 待ち受けポートを把握する

- **ポートを指定します。** `upwind dev` は `-p`/`--port`、`$PORT` の順で確認し、どちらもなければ `3000` を使います。
- **使用中なら次のポートを試します。** `next dev` と同じく、`upwind dev` は最大 10 回までポート番号を繰り上げ、`upwind: port 3000 is in use, trying 3001 instead` と表示します。固定アドレスで待機するエージェントには、バナーの `Local:` 行か `/__upwind` の `address` を読ませるか、先にポートを空けてください。
- **開発サーバーはプロジェクトごとに 1 つです。** ローカルストレージ `.upwind/` を使えるのは一度に 1 プロセスです。同じプロジェクトで 2 つ目の `upwind dev` を実行した場合や開発サーバーの起動中に `upwind build` を実行した場合、コマンドは動きますが、ストレージは公開されずその旨が表示されます。[トラブルシューティング](/docs/resources/troubleshooting)をご覧ください。別のサーバーの起動前やビルド前に、最初のサーバーを停止してください。
- **停止方法。** `upwind dev` は監視プロセスと子プロセスで動きます。Ctrl-C を押すか、エージェントが起動したプロセスに `SIGINT` または `SIGTERM` を送れば両方停止します。

## 複数のエージェントを同時に動かす

2 つのエージェントが同じディレクトリーで作業すると、互いのファイルを書き換え、`.next` とローカルのデータベースも共有してしまいます。エージェントごとに Git worktree を用意してください。同じリポジトリーの、もう 1 つの作業ディレクトリーです。

```sh
git worktree add ../my-app-login -b fix-login
```

新しいチェックアウトと同じように、そこでパッケージをインストールします。知っておくことは次のとおりです。

- **Git が追跡しないファイルはありません。** とくに `.env.local` です。開発に必要な値だけをコピーし、本番環境の値は入れないでください。
- **ローカルストレージはエージェントごとに別で、空から始まります。** `.upwind/` は worktree の中にあるため、ほかのエージェントのデータを読んだり壊したりしません。それぞれで[テーブルを作成](/docs/storage/database#create-your-tables)してください。
- **2 つ目の開発サーバーは、次のポートを使います。** [上で説明したとおりです](#know-where-the-port-is)。エージェントには、`3000` と決めつけず、アドレスを読み取らせてください。
- **最初のビルドは、既存の結果から始められます。** `next.config` に 1 行加えると、新しい worktree は[別のチェックアウトがコンパイルした結果](/docs/develop/build-performance#start-a-new-worktree-from-another-checkout)を使います。アプリ全体をコンパイルし直しません。
- **同時に動くビルドは、それぞれがメモリを使います。** 必要な量の目安は、[4 つ同時に動かした実測値](/docs/develop/build-performance#several-changes)をご覧ください。自分のアプリが使う量は、[ビルドの最後の行](/docs/develop/build-performance#see-what-a-build-took)に表示されます :badge[次のリリース]{tone="next"}。

ブランチをプッシュしたら、`git worktree remove ../my-app-login` で、ビルドの結果やローカルのデータごとディレクトリーを削除できます。

:::prompt{title="複数のエージェントが同時に作業できるようにする" description="Upwind プロジェクトのコーディングエージェントに貼り付けてください。新しい worktree が別のチェックアウトの結果から始まるように設定し、後から来るエージェント向けのルールを書き、1 つ試します。"}
この Upwind プロジェクトで、複数のコーディングエージェントがそれぞれの Git worktree で同時に作業できるようにしてください。https://upwind.surf/docs/get-started/agents.ja.md の「複数のエージェントを同時に動かす」に従ってください。

1. `.gitignore` に `.next`、`.arkor`、`.upwind`、`.env*.local` があるか確認し、なければ追加してください。
2. このマシンにあるこのリポジトリーのチェックアウトに、知らない人からのプルリクエストなど、信頼できないコードを含むものがあるか、私に確認してください。なければ、プロジェクトの Next.js が 16.3 以降の場合に限り、`next.config` の `experimental` に `turbopackSeedCacheFromWorktree: true` を追加してください。既存の設定は残し、このファイルのほかの部分は変更しないでください。
3. `AGENTS.md` に「Worktrees」という見出しのセクションを追加してください。`<!-- BEGIN:… -->` と `<!-- END:… -->` で囲まれたブロックの外側に書いてください。内容は次のとおりです。自分専用の worktree で作業する（`git worktree add ../<project>-<branch> -b <branch>`）。パッケージは、このプロジェクトで使っているパッケージマネージャーでそこにインストールする。`.env.local` は開発用の値だけをコピーし、本番環境の秘密の値は入れない。開発サーバーのアドレスは、出力か `/__upwind` から読み取る。1 つの worktree で同時に動かすビルドは 1 つにする。ブランチをプッシュしたら worktree を削除する。
4. 実際に試してください。ここで `build` スクリプトを実行し、worktree を作り、そこでパッケージをインストールして `build` スクリプトを実行し、かかった時間を比べてください。終わったら、その worktree とブランチを削除してください。

コミットはしないでください。アプリのコードは変更しないでください。変更したファイルと、2 回のビルドにかかった時間を報告してください。
:::

## プロジェクトの `AGENTS.md`

`create-upwind` で作ったプロジェクトには、`create-next-app` が書き出すものと一字一句同じ `AGENTS.md` があります。使っている Next.js が学習時より新しいことをエージェントに伝え、コードを書く前に `node_modules/next/dist/docs/` のガイドを読むよう指示するファイルです。Next.js 16.5 からは 2 つ目のブロックがあり、Next.js CLI が表示するアップグレードの案内に従うよう指示します。

`upwind dev` は `next dev` と同じように、プロジェクトの Next.js に書き込ませて、このファイルを最新に保ちます。Upwind を追加した既存のアプリにも、同じように書き込まれます。Next.js 16.5 では起動のたびに、16.3 と 16.4 ではコーディングエージェントがサーバーを起動したときに確認します。このファイルは、プロジェクトと一緒にコミットしてください。

Next.js が管理するのは `BEGIN` と `END` のコメントの間だけで、ほかの部分には触れません。**独自の指示は、その外側に追加できます**。たとえば、[このドキュメントの場所](#tell-your-agent-about-these-docs)を書いておくと役立ちます。

### 自動生成を無効にする

`next.config` の 2 つの設定で無効にできます。ルールは `agentRules`、アップグレードの案内は `experimental.agentUpgrade` です。`upwind dev` と `next dev` の両方に効きます。値はリテラルの `false` で書いてください。

```ts title="next.config.ts" {7-8}
import { createRequire } from 'node:module';

import type { NextConfig } from 'next';

const config: NextConfig = {
  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
```

`create-upwind --no-agents-md` を指定すると、新しいプロジェクトにこのファイルを含めません。上の 2 つの設定がなければ、最初の `upwind dev` で追加されます。

## 関連ページ

::::cards
:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` の全機能、フラグ、再起動の仕組みを説明します。
:::

:::card{title="フロントドア" href="/docs/concepts/front-door"}
`/__upwind` が誰に何を返すのか、なぜ 2 か所で予約するのかを説明します。
:::

:::card{title="ビルドにかかる時間とメモリ" href="/docs/develop/build-performance"}
エージェントが繰り返すビルドが何を再利用するか、CI でどう引き継ぐかを説明します。
:::

:::card{title="リリース状況" href="/docs/resources/release-status"}
インストールしたバージョンでエージェントが使える機能を確認できます。
:::

:::card{title="トラブルシューティング" href="/docs/resources/troubleshooting"}
Upwind が表示するすべてのメッセージの原因と対処方法を説明します。
:::
::::
