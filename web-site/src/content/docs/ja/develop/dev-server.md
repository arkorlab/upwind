---
title: 開発サーバー
sidebar: 開発サーバー
description: いつもの `next dev` と同じ開発サーバーを起動し、`.upwind/` に D1、KV、R2 を用意します。`/__upwind` で起動状況を確認できます。
---

`upwind dev` で起動するのは、いつもの `next dev` と同じ開発サーバーです。ページを編集して保存すると、Fast Refresh で変更がすぐに反映されます。Turbopack もエラー表示もこれまでどおりです。

Upwind は `/__upwind` で起動状況を返し、`.upwind/` に D1、KV、R2 を用意します。どれも Cloudflare アカウントなしで手元で試せます。開発サーバーを起動しても、アプリは公開されません。

::diagram{name="development" alt="upwind dev がポートを確保し、/__upwind と /__upwind/health に自ら応答します。ほかのリクエストと WebSocket へのアップグレードは、同じプロセス内で動くプロジェクトの Next.js 開発サーバーに渡します。"}

## Upwind が動いているか確かめる

`upwind dev` でも、ページを描画するのはいつもの Next.js です。開発者ツールで JavaScript や CSS の URL が `/_next/static/…` のままでも正常です。

1. **開発サーバーを確認します。** 起動時に表示された `/__upwind`（アンダースコアは 2 つ）の URL を開きます。Upwind が返す JSON で `"ready": true` になったら、`Local` の URL でアプリも開いてください。
2. **アダプターを確認します。** `Applying modifyConfig from upwind` は、Next.js が Upwind の設定を読み込んだというログです。`next.config` に `adapterPath` があれば、通常の `next dev` でも表示されます。[`turbopack.root` の警告](/docs/resources/troubleshooting#the-turbopackroot-warning)も出た場合は、Next.js がどの範囲でファイルを探すかを確認してください。
3. **手元で Workers を試します。** Ctrl-C で停止し、`upwind build` を実行します。今回のビルドが成功し、`wrote .arkor/bundle.json` と表示されたか確認してください。Node.js 向けにビルドすると、以前の Workers 用バンドルが残ることがあります。新しいバンドルを [`upwind preview`](/docs/deploy/preview) で試せます。Cloudflare アカウントは不要です。

## 始める前に

- **Node.js 24.10 以降。** `upwind` は `node >=24.10` を宣言しています。Bun での実行は[実験的機能](#nodejs-versions)です。
- **プロジェクトに Next.js をインストールします。** `upwind dev` は Next.js を同梱していません。プロジェクトが依存している `next`（16.2 以降の 16.x）を実行し、なければ起動しません。
- **プロジェクトに `@stayingupwind/adapter` をインストールします**（推奨）。なくてもサーバーは動きますが、Next.js 内部のルーターで `/__upwind` が予約されず、ローカルの Durable Objects も実行できません。[プレフィックスを二重に予約する仕組み](#the-prefix-is-reserved-twice)を参照してください。
- **`upwind dev` を実行する `dev` スクリプトを用意します。** `create-upwind` で作ったプロジェクトにはすでにあります。既存アプリへの導入方法は[既存のアプリに Upwind を追加する](/docs/get-started/existing-app)を参照してください。

:::prompt{title="開発サーバーの起動を待つスクリプトを用意する" description="Next.js プロジェクトで作業中のコーディングエージェントに貼り付けてください。`upwind dev` を起動して準備が整うのを待ち、サーバーに対してコマンドを実行するスクリプトを追加します。"}
このプロジェクトの Upwind 開発サーバーを起動し、準備が整うのを待って、サーバーに対してコマンドを実行し、サーバーを停止できるようにしてください。

1. `package.json` に `upwind dev` を実行する `dev` スクリプトがあり、`upwind` が開発依存関係としてインストールされていることを確認してください。満たしていなければ作業を止めて報告してください。
2. 次の処理を行う `scripts/with-dev-server.sh` を作成し、実行権限を付けてください。
   - プロジェクトで使っているパッケージマネージャーで `dev` スクリプトをバックグラウンドで起動し、PID を記録します。`--port "${PORT:-3000}"` を渡し、パッケージマネージャーが必要とする場合はその前に `--` を入れます。
   - 今回の起動時に表示された `Local` の URL 全体を、ホスト名とポートを含めて環境変数 `APP_URL` に設定します。`curl --fail` で `$APP_URL/__upwind/health` に 1 秒ごとにアクセスし、HTTP 200 を待ちます。サーバーが終了するか 120 秒経過したらエラーで終了します。`$APP_URL/__upwind` の `projectDir` が対象のアプリを指すことも確認します。
   - 引数として渡されたコマンド（`"$@"`）を実行して終了コードを保存し、`kill -INT <pid>` で開発サーバーを止め、終了するまで待ちます。
   - コマンドの終了コードで終了します。
3. `package.json` に `scripts/with-dev-server.sh` を実行する `with-dev` スクリプトを追加してください。
4. `with-dev sh -c 'curl -sf "$APP_URL/"'` を実行し、ホームページの HTML が表示されて終了コード 0 で終わることと、その後、使用したポートでサーバーが待ち受けていないことを確認してください。

`next.config.*`、ページ、ルート、コンポーネント、既存の `dev` と `build` スクリプトは変更しないでください。`.upwind/` は削除しないでください。作成したファイルと検証時の出力を報告してください。
:::

## サーバーを起動する

::pm{type="run" script="dev"}

```console nocopy
  upwind 0.10.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  Applying modifyConfig from upwind
✓ Running next.config.ts took 130ms
  ✓ Next.js 16.5.3 ready in 971ms
```

2 つの URL はポートを確保した直後、Next.js が何かをコンパイルする前に表示されます。次に、Next.js が `next.config` を読み込むときのログが表示されます。Next.js の準備が整うと `✓ Next.js … ready` の行が続きます。それまでの間もサーバーはすでに待ち受けており、`/__upwind` にはすぐに応答します。ほかのリクエストは Next.js の準備が整うまで待ってから処理されます。Next.js の起動に失敗すると、待機中のリクエストには `500 Internal Server Error` を返します。

Ctrl-C でサーバーを止めると、終了コード `0` で終了します。

## オプション

```text nocopy
upwind dev [directory] [options]
```

| オプション         | 値                         | デフォルト                  | 説明                                                                                                                                                                        |
| ------------------ | -------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[directory]`      | パス                       | `.`                         | 実行する Next.js プロジェクト。最初に一度だけ絶対パスに解決し、Next.js の `dir`、アダプターの検索、設定の監視、`.upwind/` のすべてに使います。指定できるのは 1 つまでです。 |
| `-p`、`--port`     | `0`〜`65535`               | `$PORT`、未設定なら `3000`  | 待ち受けポート。`0` なら OS が選びます。                                                                                                                                    |
| `-H`、`--hostname` | ホスト名または IP アドレス | [ホスト名](#hostname)を参照 | バインドするアドレス。`[::1]` も指定でき、角かっこは取り除かれます。                                                                                                        |
| `--remote-ai`      | —                          | 無効                        | 宣言した Workers AI バインディングを自分の Cloudflare アカウントに接続します。[Workers AI](#workers-ai) を参照してください。                                                |
| `-v`、`--version`  | —                          | —                           | Upwind のバージョンを表示して終了します。                                                                                                                                   |
| `-h`、`--help`     | —                          | —                           | あまり使わないオプションを省いたヘルプを表示して終了します。                                                                                                                |
| `--help-all`       | —                          | —                           | `--remote-ai` を含むすべてのオプションのヘルプを表示して終了します。                                                                                                        |
| `--`               | —                          | —                           | 以降は `--help` でもディレクトリーとして扱います。                                                                                                                          |

```sh
upwind dev                      # このディレクトリー、ポートは $PORT または 3000
upwind dev apps/web             # 別のプロジェクトディレクトリー
upwind dev -p 4000 -H 0.0.0.0   # ポート 4000、すべてのインターフェース
PORT=4000 upwind dev            # 同じポートを環境変数で指定
upwind dev -- --help            # --help という名前のディレクトリー
```

パッケージマネージャーのスクリプト経由で実行する場合は、`pnpm dev -p 4000`、`npm run dev -- -p 4000` のようにスクリプト名の後にオプションを渡します。

### ポート

ポートは `--port`、環境変数 `PORT`、`3000` の順に決まります。空の `PORT` は未設定とみなします。

- **数字のみ指定できます。** `1e3`、`0x10`、先頭に空白のある `3000` などは ``upwind: a port has to be a whole number from 0 to 65535, and `1e3` is not`` のようなエラーになります。環境変数 `PORT` も同様に検証されます。
- **使用中なら次のポートを試します。** `next dev` と同様、`upwind: port 3000 is in use, trying 3001 instead` と警告し、最大 10 回まで番号を 1 つずつ上げて試します。最終的に使うポートはバナーに表示されます。
- **再起動後もポートは変わりません。** 後述するサーバーの再起動時には、`--port 0` で OS が選んだポートも含めて同じポートを確保し直すため、ブラウザーのタブやスクリプトはそのまま動作します。

### ホスト名

`--hostname` を省略すると、サーバーは `127.0.0.1` だけにバインドするため、ネットワーク上のほかの機器からはアクセスできません。ほかの機器からアクセスするには `-H 0.0.0.0` を渡します。バナーにはバインド先のアドレスが表示され、ワイルドカードアドレス（`0.0.0.0`、`::`）の場合は `localhost` と表示されます。

### 受け付けないフラグ

`next dev` のフラグのうち `--port` と `--hostname` 以外はエラーになります。`--experimental-https`、`--inspect`、`--turbopack`、`--webpack` も対象です。未知のフラグでは ``upwind: `upwind dev` does not take --inspect.`` とヘルプの参照方法を表示して終了コード `1` で終了します。ディレクトリーを 2 つ指定した場合も同様で、``upwind: `upwind dev` takes at most one directory, and was given 2`` と表示されます。

- **バンドラー。** 開発時には常に Next.js のデフォルトである Turbopack を使います。
- **インスペクター。** サーバーをデバッグするには環境変数 `NODE_OPTIONS=--inspect` を設定します。これは Node.js が直接読みます。
- **HTTPS。** HTTPS 用のオプションはありません。必要なら手前にローカルの TLS プロキシーを置いてください。

## `next dev` をどう実行するか

`upwind dev` がポートで待ち受け、その後ろの **同じプロセス内**で Next.js が動きます。起動方法は Next.js の[カスタムサーバー](https://nextjs.org/docs/app/guides/custom-server)の説明どおりで、`next({ dev: true })`、`prepare()`、`getRequestHandler()` の順に呼びます。取得したハンドラーは `next dev` のワーカーが実行するのと同じリクエストハンドラーを薄く包んだものです。別のサーバーを立てたり、プロキシーを経由したりすることはありません。

```text nocopy
クライアント → upwind の HTTP サーバー
               ├─ /__upwind, /__upwind/… → upwind が応答。Next.js には届かない
               └─ そのほか               → Next.js 開発サーバー（Turbopack、HMR、エラーオーバーレイ）
```

Next.js 自身の親プロセスが行う処理も `upwind dev` が担います。

- **バナーを表示します。**
- **要求に応じてサーバーを再起動します。** 古いプロセスが読み込んだものをすべて破棄するため、再起動には新しいプロセスが必要です。そのため `upwind dev` は、利用者が起動した監視プロセスと、リクエストを処理する子プロセスの 2 つで動きます。子プロセスが終了コード `77`（Next.js の `RESTART_EXIT_CODE`）で終了すると、監視プロセスは同じポートで新しい子プロセスを起動し、`upwind: <reason>; restarting...` と表示します。
- **`AGENTS.md` を管理します。** `next dev` と同じ方法で、プロジェクト自身の Next.js にエージェントルールのブロックを書き込ませます。Next.js 16.4 より前では隣の `CLAUDE.md` も管理します。`next dev` と同じエージェントルール用の関数と、16.5 以降ではアップグレード手順用の関数を呼ぶため、ブロックはプロジェクトの Next.js が決めたタイミングで書き込まれ、`next dev` と同様に `agentRules: false` と `experimental.agentUpgrade: false` で削除されます。16.4 以降の `next dev` が管理するエージェントフィードバックのブロック（`experimental.agentFeedback`）は書き込みません。

### サーバーが再起動する条件

| 変更内容                                                                                         | 理由                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `next.config.js`、`.mjs`、`.ts`（Node.js で型を除去できる場合は `.mts` も）                      | ファイル名はプロジェクト自身の Next.js から取得するため、`next dev` の監視対象と一致します。再起動の理由は `next.config.ts changed` のように表示されます。 |
| プロジェクトルートまたは `src/` にある `auth.ts`（または `.tsx`、`.mts`、`.js`、`.jsx`、`.mjs`） | Upwind は起動時だけ認証設定を読み込みます。[認証](/docs/storage/auth)を参照してください。                                                                  |
| ローカルの Durable Object クラスのソースやその依存先                                             | 起動時にビルドした専用のローカル Worker 内でクラスが動くためです。[ローカルの Durable Objects](#local-durable-objects) を参照してください。                |
| エラーオーバーレイの **Restart** ボタン                                                          | Next.js 自身のボタンに、監視プロセスに通知が届くよう変更を加えています。                                                                                   |

監視はシンボリックリンクをたどり、連続した保存が落ち着くまで 150 ミリ秒待ちます。`upwind.config.ts`、`upwind.jsonc`、`upwind.json`、`vercel.json` は **監視しません。** これらは `upwind build` のための設定で、`upwind dev` は読みません。`.env` ファイルの変更時は `next dev` と同様に Next.js 自身が再読み込みします。

サーバーを止めると、監視プロセスは子プロセスの終了を 2 秒待ってから強制終了します。再起動の前や起動途中で停止した場合、子プロセスは後処理に 1.5 秒まで使い、超えると `upwind: could not finish resource cleanup before exiting` と警告して終了します。

### 終了コード

| コード    | 条件                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------- |
| `0`       | 利用者が停止した場合（Ctrl-C または監視プロセスへの `SIGTERM`）。                                  |
| `1`       | オプションが不正、`next` が未インストール、ポートが空かないなどの理由で起動できなかった場合。      |
| `128 + n` | リクエストを処理するプロセスが外部からのシグナル `n` で終了した場合（`SIGKILL` なら `137` など）。 |
| そのほか  | リクエストを処理するプロセス自身の終了コード。                                                     |

### バナー

```console nocopy
  upwind 0.10.0 dev
  - Local:     http://127.0.0.1:3000
  - Internal:  http://127.0.0.1:3000/__upwind

  Applying modifyConfig from upwind
✓ Running next.config.ts took 130ms
  ✓ Next.js 16.5.3 ready in 971ms
```

- **バージョンの行**は Upwind 自身のバージョンです。
- **Local** は開くアドレスです。ワイルドカードにバインドすると `localhost` と表示されます。
- **Internal** は同じアドレスの `/__upwind` エンドポイントです。 :badge[次のリリース]{tone="next"} 表示名が **Status** に変わります。ターミナルでは **Local** と **Status** が先に表示され、設定変更による再起動時は案内を省いて **Local** を再表示します。
- **途中の行**は Next.js 自身が `next.config` を読み込むときの出力です（最初の行はアダプターの `modifyConfig`）。
- **Ready** はプロジェクトの Next.js のバージョンと、起動から準備完了までの時間です。

プロジェクトの Next.js が、Upwind の把握している最新のセキュリティー修正を含む最初のリリースより古い場合、準備完了の行のすぐ下に `upwind: Next.js 16.2.0 is older than <version>, the first release with the newest security fixes that upwind knows of, and a development run is the one that optimizes images itself — <link>` という警告が出ます。そのまま使えますが、できるときに `next` を更新してください。

## `/__upwind` と `/__upwind/health`

`/__upwind` にはフロントドア自体が応答し、アプリには渡りません。アプリのコンパイル中でも、コンパイルが失敗していても応答します。目的については[フロントドア](/docs/concepts/front-door)を参照してください。

| パス               | 応答                                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `/__upwind`        | `200` と今回の実行情報（バージョン、アドレス、プロジェクトディレクトリー、指定したアダプター）。                        |
| `/__upwind/health` | Next.js の準備が整うと `200` `{"status":"ready","uptimeMs":…}`、それまでは `503` `{"status":"starting","uptimeMs":…}`。 |

以下の例の `http://127.0.0.1:3000` は、今回表示された `Local` の URL 全体に置き換えてください。ホスト名とポートの両方を使います。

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

アダプターがなければ `adapter` は `null` です。Next.js の準備が整うまでは `next` と `readyInMs` が `null` になります。ここの応答にはすべて次の規則が適用されます。

- **`GET` と `HEAD` のみ対応します。** ほかのメソッドには `allow: GET, HEAD` を付けて `405` を返します。
- **JSON 形式で、キャッシュされません。** `content-type: application/json; charset=utf-8`、`cache-control: no-store` と、今回の実行を識別する `x-upwind-run` ヘッダーが付きます。
- **`access-control-allow-origin` は付きません。** 別オリジンのページからリクエストは送れますが、応答は読めません。
- **このマシン自身の名前にだけ応答します。** `Host` とすべての `x-forwarded-host` は IP アドレス、`localhost`、`*.localhost` の名前、または `--hostname` で指定した名前である必要があります。ほかの名前には `403` `/__upwind is answered for this machine's own names only` を返します。DNS リバインディングを使うページによる読み取りを防ぐためです。
- **未知のパスには利用できるパスの一覧を返します。** `/__upwind/nope` には `404` `{"error":"no upwind endpoint at /__upwind/nope","endpoints":[…]}` が返ります。末尾のスラッシュも使えます。
- **HTTP 専用です。** WebSocket のエンドポイントとしては使えません。

唯一の例外は `/__upwind/auth` です。アプリの[認証](/docs/storage/auth)ルートなので、フロントドアは Next.js に渡します。

### スクリプトからサーバーの起動を待つ

先に開発サーバーを起動し、今回表示された `Local` の URL 全体を `APP_URL` に設定します。独自のホスト名やポートを指定した場合もそのまま使います。次の例ではサーバーが HTTP 200 を返すまで待ってからテストを実行します。

```sh
APP_URL=${APP_URL:-http://127.0.0.1:3000}
http_code=$(curl --fail --silent --show-error --max-time 3 --retry 60 \
  --retry-delay 1 --retry-connrefused --retry-max-time 60 \
  --output /dev/null --write-out '%{http_code}' "$APP_URL/__upwind/health") &&
  test "$http_code" = 200 &&
  pnpm exec playwright test
```

起動中の `503` は `--fail` で失敗と判定し、`--retry` でもう一度試します。再試行できるのは 60 秒間で、各リクエストは最長 3 秒です。テストに失敗した場合も、ジョブの終了時に自分で起動したサーバーを停止してください。

### プレフィックスを二重に予約する仕組み

`/__upwind` は Next.js にリクエストが届く前にフロントドアが応答します。一方、ミドルウェアによる `/__upwind/…` へのリライトや、Next.js 自身が自分宛てに送るリクエストなど、内部から Next.js のルーターに届く経路もあります。予約がなければ `app/[...slug]/page.tsx` のようなキャッチオールルートが応答してしまいます。

そこで `upwind dev` は `next.config` の読み込み中、`NEXT_ADAPTER_PATH` が未設定の場合に限り、その変数を使って Next.js に `@stayingupwind/adapter` を指定します。`next.config` の `adapterPath` があればそちらが優先されます。アダプターはアプリのルートより先に処理される `beforeFiles` に `/__upwind` を追加し、このサーバーのアドレスを指すようにします。2 つの変数は設定の読み込み中だけセットされ、その後元に戻るため、プロジェクトが起動するプロセスには引き継がれません。

プレフィックスを予約できない場合は警告を表示しますが、引き続きサーバーが `/__upwind` に先に応答します。

- `upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first`
- `upwind: no address of this socket can be named in a Next.js rewrite, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first` — `--hostname` が IPv6 アドレスの場合や、指定しようとしたアドレスでサーバー自身に接続できない場合に表示されます。

通常の `next dev` では何も予約されません。

## `.upwind/` 配下のローカルストレージ

`upwind dev` は Next.js より先にプロジェクトのストレージを起動します。D1 データベース、KV 名前空間、R2 バケットを Miniflare（Cloudflare へのデプロイ時と同じランタイム）でローカル実行し、`@stayingupwind/sdk` を通してコードから使えるようにします。名前はそれぞれ `UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2` です。:badge[次のリリース]{tone="next"} 設定ファイルにストレージの名前を書いている場合は、代わりにその名前でバインドします。設定ファイルを変更すると、サーバーは再起動します。読み書きの方法は[ストレージ](/docs/storage/overview)を参照してください。

すべてプロジェクトディレクトリー内の `.upwind/` に保存されます。ビルドやデプロイが読み取ることのないローカルデータなので、`.gitignore` に追加してください（`create-upwind` で作ったアプリでは追加済みです）。

| パス                       | 内容                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.upwind/d1/`              | ローカルの D1 データベース。                                                                                                                                              |
| `.upwind/kv/`              | ローカルの KV 名前空間。                                                                                                                                                  |
| `.upwind/r2/`              | ローカルの R2 バケット。                                                                                                                                                  |
| `.upwind/do/`              | クラスを登録したプロジェクトのローカル Durable Object ストレージ（SQLite）。                                                                                              |
| `.upwind/workflows/`       | ローカルの Cloudflare Workflow の状態。                                                                                                                                   |
| `.upwind/owners/`          | ストレージを使用中のプロセスごとに、PID を名前にした空のファイルが 1 つずつ入ります。                                                                                     |
| `.upwind/kept-stores.json` | :badge[次のリリース]{tone="next"} 名前を付ける前からあるデータを、[設定ファイルに書いたストア](/docs/storage/overview#two-databases-in-one-project)のどれが持っているか。 |
| `.upwind/auth/secret`      | [認証](/docs/storage/auth)用のローカル署名鍵。自分のユーザーだけが読み取れます。                                                                                          |
| `.upwind/node-cache/`      | [Node.js ターゲット](/docs/deploy/node)での `upwind start` のキャッシュ。                                                                                                 |
| `.upwind/deploy/`          | `upwind build` がランタイムキャッシュ用に書き出すファイル。                                                                                                               |

Miniflare は各ストレージディレクトリーに自身のプラグインの名前を付けます。これ以外のディレクトリーも作る場合があります。

### ローカルデータをリセットする

開発サーバーを停止してから、ディレクトリーを削除します。

```sh
rm -rf .upwind
```

次の実行時にはストレージが空になります。ローカルの Durable Object のデータと認証用シークレットも削除され、ローカルの全セッションがサインアウトします。

:::caution
プロジェクトのストレージを同時に使用できるのは 1 プロセスだけです。同じプロジェクトで開発サーバーと `upwind build` を同時に動かすことも、2 つの開発サーバーを同時に動かすこともできません。後から起動した側は次のように通知し、ストレージを提供しません。

`upwind: another process (12345) is already using this project's local storage (.upwind/), so nothing is published in this run — a dev server and a build cannot use it at the same time, and neither can two dev servers on the same project. If nothing is using it, delete .upwind/owners/`

終了したプロセスのエントリーは自動で消去されます。`.upwind/owners/` を手動で削除するのは、何も動いていないと確信できるときだけにしてください。

Next.js 16.4 では、同じディレクトリーで 2 つ目の開発サーバーを起動しようとすると、ここで Next.js 自身が拒否し（`Another next dev server is already running.`）、終了コード `1` で終了します。
:::

ストレージを起動できない場合も、開発サーバーはストレージなしで動き続けます。`db`、`kv`、`blob` からは何も見つかりません。

| メッセージ                                                                                                                                             | 原因                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `upwind: this project's local storage did not come up within 20s, so nothing is published in this run`                                                 | Miniflare の起動に 20 秒を超える時間がかかりました。     |
| ``upwind: could not start this project's local storage (<reason>) — nothing is published, so `db`, `kv()` and `blob()` will find nothing in this run`` | その他の起動失敗。理由はエラーの最初の行に表示されます。 |

## ローカルの Durable Objects

プロジェクトの Durable Object クラスはローカルでもそれぞれ専用の Worker で動作し、SQLite 名前空間は `.upwind/` に永続化されます。サーバーを起動する前に、`{ name, module, className }`（任意で正の整数 `definitionRevision` も追加）の JSON 配列として環境変数に登録してください。モジュールはプロジェクトディレクトリーからの相対パスで指定します。

```sh
export UPWIND_DURABLE_OBJECTS='[{"name":"COUNTERS","module":"src/counter.ts","className":"Counter"}]'
pnpm dev
```

- **起動時にはオブジェクトを生成しません。** アプリから最初に呼び出されたときにクラスを実行します。
- **クラスやそのインポート先を編集すると、サーバーが再起動します。** データは維持されます。登録内容自体の変更には `upwind dev` の再実行が必要です。
- **アダプターが必要です。** ない場合はサーバーが `install @stayingupwind/adapter to run local Durable Objects` と表示します。
- **失敗してもほかのリソースは動作し続けます。** `upwind: could not prepare a local Durable Object; other local resources remain available`

Next.js が `.env` ファイルを読む前にローカルストレージが起動するので、変数は `.env` に書かずにシェルで設定してください。クラスとリクエストハンドラーのコードは [Durable Objects](/docs/storage/durable-objects) にあります。

### ローカルの Workflows と Containers

`upwind dev` は同様の登録方法で次の機能もローカル実行します。

- **Cloudflare Workflows。** `UPWIND_CLOUDFLARE_WORKFLOWS='[{"name":"JOBS","module":"src/jobs.ts","className":"Job"}]'` のように指定します。クラスは `cloudflare:workers` の `WorkflowEntrypoint` を継承します。ステップ、スリープ、再試行、イベント待機、インスタンス制御はすべてローカルで動き、状態は `.upwind/` に保存されます。アカウントは不要です。[Workflows](/docs/storage/workflows) を参照してください。
- **Containers。** Durable Object の登録に `container`（Dockerfile またはイメージ）を含められます。Docker 互換エンジンが起動している必要があります。イメージは `linux/amd64` 向けにビルドまたは取得されます。Dockerfile や `.dockerignore` を編集するとサーバーが再起動します。[Containers](/docs/storage/containers) を参照してください。

## Workers AI

ローカルの AI エミュレーターはありません。AI バインディング名を宣言しておくと、呼び出したときにバインディングが見つからないというだけでなく、理由がわかるエラーになります。

```sh
export UPWIND_AI_BINDINGS='["AI"]'
pnpm dev
```

この状態で呼び出すと `Workers AI is disabled locally; declare UPWIND_AI_BINDINGS and use upwind dev --remote-ai with CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN` で失敗します。自分のアカウントで実際の Workers AI を使うには（課金対象です）、両方の認証情報を設定して `--remote-ai` を渡します。

```sh
CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… pnpm dev --remote-ai
```

認証情報はアプリから見える環境変数から取り除かれます。トークンは Workers AI に必要な権限だけに絞ってください。認証情報がないとサーバーは `upwind: remote AI requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN; local storage remains available` と警告します。接続に失敗した場合や 15 秒以内に接続が始まらない場合は `upwind: could not connect remote AI; check Cloudflare credentials and permissions; local storage remains available` と警告します。詳しくは [Workers AI](/docs/storage/ai) を参照してください。

## WebSocket

`upwind dev` はデプロイ先と同じ `WebSocketPair` と `101` レスポンスを使って [WebSocket の Route Handler](/docs/develop/websockets) を配信します。Next.js が自身の HMR ソケットとオリジンの検査を先に処理します。受け付けた接続はサーバーの停止時や再起動時に閉じます。

通常の `next dev` を引き続き使う場合は、開発用ブリッジを事前に読み込みます。

```sh
NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--import upwind/websocket-dev" pnpm exec next dev
```

## 開発時の環境変数

Next.js は `next dev` と同じく、リクエストを処理するプロセスで `.env`、`.env.local`、`.env.development`、`.env.development.local` を読み込みます。`NODE_ENV` は `development` です。ほかに `upwind dev` が設定したり取り除いたりする変数は[環境変数](/docs/develop/environment-variables#in-development)を参照してください。

`upwind dev` 自身が読み取る変数は次のとおりです。

| 変数                                            | 用途                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `PORT`                                          | `--port` を省略したときのポート。                                                             |
| `UPWIND_DURABLE_OBJECTS`                        | [ローカルの Durable Objects](#local-durable-objects)。                                        |
| `UPWIND_AI_BINDINGS`                            | [Workers AI](#workers-ai) のバインディング名。                                                |
| `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_API_TOKEN` | `--remote-ai` のみ。                                                                          |
| `UPWIND_CLOUDFLARE_WORKFLOWS`                   | ローカルの Workflows。                                                                        |
| `NEXT_ADAPTER_PATH`                             | 設定済みならそのまま維持し、指定したアダプターを優先します。                                  |
| `UPWIND_TELEMETRY_DISABLED`、`DO_NOT_TRACK`     | [匿名の利用状況データ](/docs/reference/environment-variables#telemetry)の送信を無効にします。 |

これらは `.env` に書かず、シェルやスクリプトで設定します。ストレージと AI バインディングは Next.js が `.env` ファイルを読む前に準備されるためです。

## Node.js のバージョン

- **`upwind` は Node.js `>=24.10` を宣言しています。**
- **Node.js 26 でも動作します。** Upwind 自身の開発と CI では Node.js 26.15.1 を使い、ビルドテストは 24.24.0 と 26.15.1 の両方で実行しています。生成するアプリは引き続き Node.js 24 に対応し、その型定義を使います。
- **Bun での実行は実験的機能です。** `bun --bun upwind dev` はサーバーを Bun で実行します。Fast Refresh と WebSocket ルートも使えます。[Bun で動きますか？](/docs/resources/faq#does-it-work-with-bun)をご覧ください。
- `upwind.config.ts` は Node.js 組み込みの型除去機能で読み込むので、どちらのバージョンでもローダーは不要です。[プロジェクトの設定](/docs/develop/configuration#upwindconfigts)を参照してください。

## トラブルシューティング

:::details[``no `next` is installed in <dir>``]
`upwind dev` はプロジェクト自身の Next.js を実行します。プロジェクトディレクトリーに `next` をインストールするか、`upwind dev apps/web` のように正しいディレクトリーを指定してください。
:::

:::details[`/__upwind/…` にアプリが応答してしまう]
プレフィックスが予約されておらず、ミドルウェアのリライトがキャッチオールルートに届いています。`@stayingupwind/adapter` をインストールし、`NEXT_ADAPTER_PATH` に別のアダプターを指定しないでください。
:::

:::details[`db` が例外を投げる、またはデータが見つからない]
バナーの上にストレージの警告がないか確認してください。別の開発サーバーやビルドが `.upwind/` を使っていれば止めてください。開発サーバーの起動中にビルドしてもストレージは使えません。
:::

:::details[別の機器からサーバーに接続できない]
デフォルトのバインド先は `127.0.0.1` です。`-H 0.0.0.0` を渡してください。`/__upwind` は引き続き IP アドレス、`localhost` の名前、指定したホスト名にだけ応答します。
:::

:::details[`upwind: cannot watch <dir>, so changes to the watched config or class sources will not restart this server`]
OS がファイルの監視を拒否しました。多くの場合は監視数の上限が原因です。上限（Linux なら `fs.inotify.max_user_watches`）を引き上げるか、`next.config` の編集後に手動で再起動してください。
:::

## 関連ページ

::::cards
:::card{title="フロントドア" href="/docs/concepts/front-door"}
`/__upwind` にアプリの外で応答する理由と、その仕組みが保証することを説明します。
:::

:::card{title="ストレージ" href="/docs/storage/overview"}
`upwind dev` がローカルで動かす D1、KV、R2 を読み書きします。
:::

:::card{title="環境変数" href="/docs/develop/environment-variables"}
開発時、ビルド時、デプロイ先でアプリから参照できる環境変数を説明します。
:::

:::card{title="CLI リファレンス" href="/docs/reference/cli"}
`upwind` の全コマンドとフラグを紹介します。
:::
::::
