---
title: コーディングエージェントで Upwind を使う
sidebar: コーディングエージェント
description: プロジェクトからエージェントに必要な情報を伝える方法、開発サーバーの起動待ちと状態確認、Markdown 版、`llms.ja.txt`、作業別のプロンプトの使い方を説明します。
---

Claude Code、Codex、Cursor などのコーディングエージェントは、プロジェクトで使うものより古い Next.js で学習しており、情報を与えなければ Upwind についても知りません。ここでは情報を伝える 4 つの手段、既存のアプリで Upwind を試すための Agent Skill、プロジェクトの `AGENTS.md`、エージェントが起動を待って状態を読み取れる開発サーバーの `/__upwind` エンドポイント、プレーンな Markdown で読めるこのドキュメントを紹介します。最後に、Upwind アプリで作業するエージェント向けのプロンプトを掲載します。

## Agent Skill

既存のアプリで Upwind を試すには、エージェントに次のように頼みます。

```text
https://www.stayingupwind.com/SKILL.md をセットアップして、このプロジェクトで Upwind を試して。
```

[`SKILL.md`](https://www.stayingupwind.com/SKILL.md)（英語）は短い [Agent Skill](https://agentskills.io) です。何もインストールしなくても、URL を渡すだけで使えます。エージェントは [`upwind try`](/docs/reference/cli#upwind-try) を実行します。最後のコミットの一時的なコピーをビルドし、ローカルの Workers ランタイムで実際のページを確認して、コピーを削除するコマンドです。その結果をもとに、応答したページと、変更が必要な点があればその内容を報告します。アプリが条件に合うかどうかだけを尋ねた場合は、アプリを読み取るだけでビルドはしない `upwind migrate --dry-run --json` を実行します。プロジェクト、Vercel の設定、DNS は変わりません。デプロイは依頼したときだけ行います。

最初に試した後もプロジェクトで使い続けるには、次のコマンドで追加します。

```sh
npx skills add arkorlab/upwind
```

内容は npm で公開中のリリースに合わせています。0.9.0 からは、`upwind` パッケージにも同じバージョンの Skill が `node_modules/upwind/dist/skills/upwind/SKILL.md` として入ります。`npx skills sync` はプロジェクトの直接の依存関係にある Skill をリンクするので、Upwind を更新すると Skill も変わります。

## プロジェクトの `AGENTS.md`

`create-upwind` で作ったプロジェクトのルートには `AGENTS.md` があります。中身は **Next.js 自身のファイルと一字一句同じ**です。Upwind 独自の文章ではなく、`create-next-app` が書き出し、`next dev` が管理する次の文章です。

```md title="AGENTS.md"
<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
```

このブロックは、使っている Next.js が学習時より新しいため、コードを書く前に Next.js パッケージの `node_modules/next/dist/docs/` にあるドキュメントを読むようエージェントに指示します。Next.js 16.5 からは、`next dev` が同じファイルに 2 つ目のブロックも追加し、Next.js CLI が表示するアップグレードの案内に従うよう指示します。

```md title="AGENTS.md"
<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
```

各ブロックはそれぞれ `BEGIN` と `END` のコメントで囲まれています。Next.js はブロック内だけを置き換えるので、**マーカーの外側なら `AGENTS.md` に独自の指示を追加できます**。[後述の例](#tell-your-agent-about-these-docs)も参考にしてください。

:::note[`CLAUDE.md`]
Next.js 16.4 より前は、`AGENTS.md` と、その隣に `@AGENTS.md` と書いた `CLAUDE.md` の 2 ファイルを生成していました。Claude Code がもう一方のファイルを読み込むためです。16.4 以降は `AGENTS.md` だけを生成し、`create-upwind` も同様です。Claude Code で読み込ませたい場合は、今も `CLAUDE.md` に `@AGENTS.md` の 1 行を書けば機能します。
:::

### ファイルが生成される仕組み

プロジェクト作成時に、`create-next-app` と同じように **`create-upwind` が書き出します**。

1. まず、ツールのリリース時に基準にした文章を書き込みます。
2. 依存関係のインストール後、最初のコミットの前に、インストールされた Next.js に自身のブロックで上書きさせます。Next.js の新しいリリースで文面が変わっていても、その文面でコミットされるため、最初の `next dev` で差分が出ません。16.5 以降ではこの段階でアップグレードのブロックも生成します。
3. Yarn Plug'n'Play のようにパッケージが圧縮されていてインストール後に Next.js を読み込めない場合は、最初のコピーを残して次のように通知します。

   ```text nocopy
   AGENTS.md holds create-upwind's own copy of Next.js's agent rules: this project's
   Next.js could not be reached to write its own. The first `upwind dev` brings it up to date.
   ```

   `--skip-install` の場合は問い合わせ先がなく、通知もありません。

`--no-agents-md` を指定すると、ひな形にこのファイルを含めません。

::pm{type="create" pkg="upwind" args="my-app --no-agents-md"}

その後は **`upwind dev` が最新に保ちます**。`next dev` がこのファイルを管理するのは、`upwind dev` が Next.js を動かすカスタムサーバーでは通らない起動処理の中です。`upwind dev` は自分で書き込まずプロジェクトの Next.js に処理を任せるため、そのリリースの `next dev` と同じ結果になります。動作は Next.js のバージョンによって異なります。

| Next.js | `upwind dev`                                                                                                                                                                         |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 16.2    | 何もしません。この機能は Next.js 16.3 で導入されました。                                                                                                                             |
| 16.3    | コーディングエージェントがサーバーを起動し、ルールのブロックがないか古い場合に Next.js に書き込ませます。                                                                            |
| 16.4    | `next dev` と同じ関数を呼び出します。エージェントが起動したときにルールを書き込み、`agentRules` が `false` のときは**削除します**。                                                  |
| 16.5    | `next dev` と同じ 2 つの関数を同じ順で呼び出します。ルールは**起動のたびに**書き込み、次に `experimental.agentUpgrade` が `false` でなければアップグレードのブロックを書き込みます。 |

コーディングエージェントがサーバーを実行しているかどうかは Next.js 自身が判定します。`upwind dev` によってファイルが変わると、`next dev` と同じように、書き込みや削除を行ったブロックごとにバナーの下に 1 行表示します。文面は独自のものです（`next dev` では `Generated AGENTS.md for AI agents. …` と表示されます）。

```text nocopy
  ✓ AGENTS.md written for AI coding agents (`agentRules: false` in next.config turns it off)
  ✓ Agent rules removed from AGENTS.md (`agentRules` is `false` in next.config)
  ✓ Upgrade instructions written to AGENTS.md (`experimental.agentUpgrade: false` in next.config turns them off)
  ✓ Upgrade instructions removed from AGENTS.md (`experimental.agentUpgrade` is `false` in next.config)
```

`CLAUDE.md` も生成する Next.js 16.3 では、`AGENTS.md and CLAUDE.md written for …` のように両方のファイル名が表示されます。

このファイルの管理が原因で開発サーバーの起動が失敗することはありません。読み取り専用のチェックアウト、Next.js 側での関数の移動、設定の読み込み失敗などは通知せずにスキップし、サーバーを起動します。

### 自動生成を無効にする

`--no-agents-md` が効くのはプロジェクト作成時だけです。`next dev` が書き込む環境では、`upwind dev` を実行したときにも Next.js が不足するブロックを補います。Next.js 16.5 以降では誰が起動しても最初の実行で、16.5 より前ではエージェントによる最初の実行で書き込みます。継続して無効にするには `next.config` の Next.js 標準の設定を使います。`upwind dev` と `next dev` の両方に適用されます。

| 設定                                    | 無効になるもの                                | 設定が有効なコマンド                  |
| --------------------------------------- | --------------------------------------------- | ------------------------------------- |
| `agentRules: false`                     | エージェント向けルールのブロック              | `next dev`（16.3 以降）、`upwind dev` |
| `experimental: { agentUpgrade: false }` | アップグレードのブロック（Next.js 16.5 以降） | `next dev` 16.5、`upwind dev`         |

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

`upwind dev` は Next.js が設定を読み込んだ後、もう一度設定を読み込んでこの 2 つの値を取得します。値はリテラルの `false` にしてください。`NEXT_ADAPTER_PATH` や `UPWIND_DEV_ADDRESS` から計算すると、2 回目には `upwind dev` が変数を元に戻しているため結果が変わります。

### コミットする

`AGENTS.md` はプロジェクトと一緒にコミットしてください。ブロック自体に書かれているとおり、差分から除いても `next dev` や `upwind dev` が再生成します。このリポジトリーではプルリクエストごとに、`create-upwind` の生成内容が Next.js とバイト単位で一致するか検証しています（`pnpm check:agent-rules`）。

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
  "upwind": "0.9.0",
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

## エージェント向けのドキュメント

このサイトのどの部分も、エージェントがブラウザーなしで読める形式で提供しています。

### 各ページの Markdown 版

日本語のページ `/ja/docs/<slug>` は、先頭の `/ja` を外して末尾に `.ja.md` を付けると、プレーンな Markdown で取得できます。概要ページには `index` を使います。

| ページ                                                     | Markdown 版                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------- |
| `https://www.stayingupwind.com/ja/docs`                    | `https://www.stayingupwind.com/docs/index.ja.md`              |
| `https://www.stayingupwind.com/ja/docs/get-started/agents` | `https://www.stayingupwind.com/docs/get-started/agents.ja.md` |
| `https://www.stayingupwind.com/ja/docs/<slug>`             | `https://www.stayingupwind.com/docs/<slug>.ja.md`             |

Markdown 版は `text/markdown` で配信され、ページの内容を省かず、テキストだけで読めるように整えています。

- 最初にタイトルを `# タイトル`、説明を `>` の引用形式で記載します。
- 他のページへのリンクはそのまま取得できるよう、すべて絶対 URL にします。
- パッケージマネージャーのコマンドは 1 つの `sh` ブロックにまとめ、pnpm のコマンドに npm、Yarn、Bun での書き方をコメントで添えます。
- プロンプトカードは `**コーディングエージェント向けプロンプト — <タイトル>**` という段落に続けて、`text` ブロックにプロンプトを記載します。
- タブ、手順、注記、カードは通常の Markdown で表します。

英語の Markdown 版は `/docs/<slug>.md`、英語の概要は `/docs/index.md` です。

### `/llms.ja.txt` と `/llms-full.ja.txt`

- **[`/llms.ja.txt`](https://www.stayingupwind.com/llms.ja.txt)** は [llmstxt.org](https://llmstxt.org) 形式のドキュメント索引です。Upwind の概要と 4 つの注意事項に続き、サイドバーのグループごとに各ページの Markdown 版へのリンクと 1 行の説明を載せています。npm リリースにまだ含まれない機能のページには「次のリリース」が付きます。最後の `## Optional` セクションに全文ファイルへのリンクがあります。読み込める量が限られている場合、クライアントはこのセクションを省略できます。
- **[`/llms-full.ja.txt`](https://www.stayingupwind.com/llms-full.ja.txt)** は全ページの Markdown をサイドバー順に 1 ファイルにまとめたものです。各ページは `---` の行と、Markdown 版のアドレスを示す HTML コメント `<!-- https://www.stayingupwind.com/docs/<slug>.ja.md -->` で始まります。

必要なページをエージェント自身に探させるときは `/llms.ja.txt`、すべて一度に読ませるときは `/llms-full.ja.txt` を渡してください。英語版の索引と全文はそれぞれ `/llms.txt` と `/llms-full.txt` です。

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

**プロンプトをコピー**を押すと、末尾に次の 1 行が加わります。

```text nocopy
作業を始める前に https://www.stayingupwind.com/docs/<slug>.ja.md を開き、この手順のドキュメントを最後まで読んでください。
```

この行は作業前にページの Markdown 版を読むよう指示します。手順だけでなく、注意点、制限、トラブルシューティングも伝わります。Markdown 版のプロンプトにはこの行がありません。ページ上でカード下の**プロンプトを表示**を開くと、この行を含め、ボタンでコピーされる内容をそのまま確認できます。ブラウザーがクリップボードへの書き込みを拒否した場合は、その旨を表示し、手動でコピーできるようにプロンプトを開いて選択します。

**アプリで開く**の **Claude Code**、**Codex**、**Cursor** は、同じプロンプトを入力した状態でエージェントを開きます。内容を確認して送信するまで、何も実行されません。

| リンク          | 開くもの                                                                                                                       | 作業するプロジェクト                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| **Claude Code** | [claude.ai/code](https://support.claude.com/en/articles/14898120-open-the-claude-mobile-app-with-a-link)、または Claude アプリ | 接続した GitHub アカウントから、開いた画面で選ぶリポジトリー |
| **Codex**       | [Codex デスクトップアプリ](https://developers.openai.com/codex/app/commands)。アプリがない場合は何も開きません                 | アプリで開いているプロジェクト                               |
| **Cursor**      | cursor.com のページ。そこから[エディター](https://cursor.com/docs/integrations/deeplinks)が開きます                            | エディターで開いているフォルダー                             |

プロンプトはリンクに含まれるため、リンクを開くと、そのエージェントの提供元にプロンプトが渡ります。リンクに収まらない長いプロンプトは、どのページで読めるかをエージェントに伝える 1 行に置き換わります。Codex と Cursor では、プロジェクトが手元のマシンにある必要があります。

### 目的別のプロンプト

[トップページ](https://www.stayingupwind.com/ja)には、既存のアプリを確認する、Vercel を残したまま試す、OpenNext から移行する、Cache Components を使う、エラーを調べる、新しいアプリを作る、という目的ごとのプロンプトがあります。最後の 2 つを除き、何も書き込まない `upwind migrate --dry-run` から始まり、その先へ進む前に確認を求めます。

アプリの GitHub リポジトリーも指定できます。入力は任意で、プロンプトとリンクに追加されます。このサイトがリポジトリーの内容を取得することはなく、リポジトリー名もプロンプトも記録しません。

## エージェントにドキュメントの場所を伝える

このドキュメントの場所を知っていれば、エージェントは Next.js の記憶を頼りに推測せずに調べられます。次の内容を一度渡すか、`AGENTS.md` にセクションを追加してもらってください。

:::prompt{title="プロジェクトのエージェントに Upwind ドキュメントの場所を伝える" description="Upwind プロジェクトで作業するコーディングエージェントに貼り付けてください。AGENTS.md の Next.js が管理するブロックの外に短いセクションを追加します。"}
このプロジェクトは Upwind（ https://www.stayingupwind.com/ja/docs ）を使う Next.js アプリです。`upwind dev` と `upwind build` はプロジェクトの Next.js を実行し、next.config で指定した `@stayingupwind/adapter` が `.arkor/` にデプロイ用バンドルを書き出します。

プロジェクトのルートの AGENTS.md に「Upwind」というセクションを追加してください。既存の内容の後ろ、すべての `<!-- BEGIN:… -->` / `<!-- END:… -->` ブロックの外側に置いてください（これらは Next.js が管理するため編集しないでください）。ファイルがなければ作成してください。次の内容を数行にまとめてください。

- Upwind の日本語ドキュメントは https://www.stayingupwind.com/ja/docs にあります。各ページの Markdown 版は `https://www.stayingupwind.com/docs/<slug>.ja.md` です（概要は https://www.stayingupwind.com/docs/index.ja.md ）。全ページの索引は https://www.stayingupwind.com/llms.ja.txt 、全文をまとめたファイルは https://www.stayingupwind.com/llms-full.ja.txt です。アプリの実行、ビルド、設定、デプロイ、ストレージの読み取り方法を変える前に関連ページを読んでください。
- コマンド、フラグ、SDK のエントリーポイントを使う前に https://www.stayingupwind.com/docs/resources/release-status.ja.md を確認してください。「次のリリース」とある機能は、このプロジェクトがインストールした npm リリースには含まれていません。package.json の `upwind` のバージョンと照合してください。
- 開発サーバーは `next dev` を直接実行せず、プロジェクトの `dev` スクリプト（`upwind dev`）で起動してください。`http://localhost:<port>/__upwind/health` が 200 を返すまで待ってからリクエストを送ってください。`/__upwind` でアドレス、バージョン、プロジェクトディレクトリーを確認できます。プロジェクトごとに開発サーバーは 1 つだけにし、ビルドスクリプトを実行する前に停止してください。
- `.arkor/`（ビルド出力）と `.upwind/`（ローカルストレージのデータ）は編集しないでください。`.upwind/` はローカルデータのリセットを依頼された場合だけ削除してください。
- `upwind` と `@stayingupwind/adapter`（あれば `@stayingupwind/sdk` と `@stayingupwind/auth` も）のバージョンを揃えてください。

他のファイルは変更しないでください。追加したセクションを見せてください。
:::

## Upwind アプリ向けのプロンプトの書き方

通常の Next.js との違いをプロンプトで伝えると、エージェントが Upwind アプリで作業しやすくなります。伝えるとよい項目と理由を紹介します。

| 指示の例                                                                                                         | 理由                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 「`dev` と `build` スクリプトを使い、`next dev` や `next build` は直接実行しないでください」                     | 通常の `next dev` には `/__upwind` もローカルストレージもなく、SDK がストレージを読むと例外が発生します。                                    |
| 「`/__upwind/health` の準備完了を待ってからテストしてください」                                                  | アプリのコンパイル中も応答し、Next.js の準備が整ったときだけ `200` を返します。                                                              |
| 「ストレージは `@stayingupwind/sdk` で読み、データベースクライアントや `wrangler` の設定を追加しないでください」 | SDK は開発サーバーとデプロイ先が公開する D1、KV、R2 を設定なしで読み取れます。[ストレージ](/docs/storage/overview)                           |
| 「`next.config` の `adapterPath` は変更しないでください」                                                        | ホストでのビルドを含め、毎回デプロイ用バンドルを生成するための設定です。                                                                     |
| 「ビルドを実行し、`upwind:` または `@stayingupwind/adapter:` で始まる行をすべて報告してください」                | デプロイ後に動かない場合はアダプターがビルドを失敗させ、配信時の挙動に違いがある場合は警告します。その情報がこれらの行にあります。           |
| 「コマンドや SDK のインポートを使う前にリリース状況のページを確認してください」                                  | 「次のリリース」とある機能はリポジトリーにはあっても npm リリースには未収録です。README だけを読んだエージェントは気付かないことがあります。 |
| 「`.arkor/` と `.upwind/` は編集しないでください」                                                               | 前者はビルドのたびに再生成され、後者はローカルデータです。                                                                                   |

上記をまとめた、作業開始時に使えるプロンプトです。

:::prompt{title="この Upwind アプリで作業する" description="Upwind プロジェクトのどの作業にも使える最初の指示です。貼り付けてから作業内容を伝えてください。"}
これは Upwind を使う Next.js アプリです。次に依頼する作業を始める前に、以下を確認してください。

1. AGENTS.md と、そこで案内されている node_modules/next/dist/docs/ 内の Next.js ドキュメントのうち、変更箇所に関係するものを読んでください。
2. https://www.stayingupwind.com/llms.ja.txt を読み、作業に関連する Upwind のページの Markdown 版を取得してください。https://www.stayingupwind.com/docs/resources/release-status.ja.md を確認し、「次のリリース」とあるコマンド、フラグ、SDK のエントリーポイントは、インストール済みの `upwind` に含まれていない限り使わないでください。
3. ロックファイルに対応したパッケージマネージャーを使い、プロジェクトの `dev` スクリプト（`upwind dev` を実行）でアプリを起動してください。開発サーバーのポートで `/__upwind/health` が 200 を返すまで待ってからテストしてください。開発サーバーは一度に 1 つだけ実行し、ビルド前に停止してください。
4. ストレージの読み書きには `@stayingupwind/sdk`（`@stayingupwind/sdk/db`、`/kv`、`/blob`）だけを使ってください。データベースクライアント、wrangler の設定、Cloudflare の認証情報を追加しないでください。
5. next.config の `adapterPath`、`dev` と `build` の各スクリプト、`.arkor/`、`.upwind/`、AGENTS.md 内の Next.js のブロックを変更しないでください。
6. 作業が終わったら `build` スクリプトを実行し、`.arkor/bundle.json` の生成を確認してください。出力のうち `upwind:` または `@stayingupwind/adapter:` で始まる行をすべて、変更したファイルと一緒に報告してください。
:::

## 関連ページ

::::cards
:::card{title="開発サーバー" href="/docs/develop/dev-server"}
`upwind dev` の全機能、フラグ、再起動の仕組みを説明します。
:::

:::card{title="フロントドア" href="/docs/concepts/front-door"}
`/__upwind` が誰に何を返すのか、なぜ 2 か所で予約するのかを説明します。
:::

:::card{title="リリース状況" href="/docs/resources/release-status"}
インストールしたバージョンでエージェントが使える機能を確認できます。
:::

:::card{title="トラブルシューティング" href="/docs/resources/troubleshooting"}
Upwind が表示するすべてのメッセージの原因と対処方法を説明します。
:::
::::
