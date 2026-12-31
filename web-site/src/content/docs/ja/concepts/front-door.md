---
title: フロントドアと /__upwind
description: '`upwind dev` が Next.js 開発サーバーの前段に置く仕組みを紹介します。`/__upwind` の各エンドポイントと共通のルール、Next.js 内でのプレフィックスの予約、WebSocket、再起動を扱います。'
sidebar: フロントドア
---

`upwind dev` はプロジェクトの Next.js 開発サーバーを起動し、同じポートの前段に軽量な**フロントドア**を置きます。デプロイ先のエッジがプラットフォーム固有のパスに応答するように、フロントドアが `/__upwind` 配下の Upwind 固有のパスに応答し、ほかのすべてのリクエストを Next.js に渡します。このページでは、フロントドアの仕組み、各エンドポイントの応答内容とアクセスを手元のマシンに限定するルール、開発サーバーの再起動について説明します。

::diagram{name="development" alt="ブラウザーは全リクエストを localhost:3000 のフロントドアに送信します。/__upwind 配下の実行状況と稼働状態の問い合わせにはフロントドアが応答します。それ以外はすべて同じプロセス内の Next.js 開発サーバーに渡されます。ローカルの状態は .upwind/ 配下に保存されます。アプリのコードからは @stayingupwind/sdk を介してデータベース、KV、blob ストレージ、Durable Objects にアクセスします。"}

## フロントドアとは

フロントドアの実体は Node.js の `http.Server` で、`upwind dev` が管理します。その背後の**同じプロセス内**で、Next.js の[カスタムサーバー](https://nextjs.org/docs/app/guides/custom-server)のドキュメントに沿って Next.js を起動します。

```text nocopy
クライアント → upwind の http.Server
              ├─ /__upwind, /__upwind/…  → upwind が応答し、Next.js には届かない
              └─ それ以外                → next({ dev: true }) → prepare() → getRequestHandler()
upgrade      → Next.js のアップグレードリスナー（HMR、エラーオーバーレイ）
```

`next({ dev: true })` は、`next dev` のワーカーが使うリクエストハンドラーを薄くラップしたものです。バンドラー（Next.js 16 では既定で Turbopack）、Fast Refresh、エラーオーバーレイ、リクエストログはすべて Next.js 標準のものです。同じプロセス、同じポートで動き、別のサーバーやプロキシーを経由しません。

変わるのは Next.js の周辺だけです。

- **起動時のバナー**は Upwind が表示します。Next.js のバナーを出す `next dev` の親プロセスは動いていないためです。
- **`/__upwind`** には、Next.js に渡す前に応答します。
- **ローカルストレージ**（D1、KV、R2、Durable Objects、および `--remote-ai` 指定時の Workers AI）は、Next.js がプロジェクトのモジュールを評価する前にこのプロセスにバインドされます。アプリのコードは `@stayingupwind/sdk` 経由でアクセスできます。保存先は `.upwind/` 配下です。フロントドアを通じて公開されることはなく、アプリのコードから読み込みます。[ストレージ](/docs/storage/overview)をご覧ください。
- **`AGENTS.md`** は、利用中の Next.js バージョンの `next dev` と同じ方法で管理されます。

### 起動の順序

1. **最初にソケットをバインドします。** この時点から `/__upwind` が応答します。Next.js のコンパイル中も、コンパイルに失敗しているときも、Next.js が起動しないときも同様です。障害時に状態を調べる手段が、障害を起こしている部分に依存しないようにするためです。
2. プレフィックスの予約に使うアドレスを確認し、Next.js に伝えます（後述）。
3. バナーにアドレスを表示します。
4. `/__upwind/auth` のルートとシークレットを準備します（プロジェクトが `@stayingupwind/auth` を使う場合）。
5. ローカルストレージを起動します。
6. 実際にバインドしたポートを指定して Next.js のインスタンスを作り、初期化します。

`/__upwind` 以外のリクエストはすべて Next.js の準備が整うまで待機します。Next.js の起動に失敗した場合、待機中のリクエストには `500 Internal Server Error` を返します。

```console nocopy
  upwind dev 0.11.0

  Local   http://127.0.0.1:3000
  Status  http://127.0.0.1:3000/__upwind

  Same Next.js server as `next dev`.
  Upwind adds local storage in .upwind/. Nothing gets deployed.

  Applying modifyConfig from upwind
✓ Running next.config.ts took 47ms
  ✓ Next.js 16.5.3 ready in 1127ms
```

`Applying` と `Running` の 2 行は Next.js が `next.config` を読み込む際の出力です。

## エンドポイント

| パス                           | メソッド      | 応答内容                                                                             |
| ------------------------------ | ------------- | ------------------------------------------------------------------------------------ |
| `/__upwind`                    | `GET`、`HEAD` | 今回の実行情報。バージョン、アドレス、プロジェクトディレクトリー、指定したアダプター |
| `/__upwind/health`             | `GET`、`HEAD` | Next.js の準備が整えば `200`、起動中は `503`                                         |
| `/__upwind/auth/…`             | 任意          | Next.js に渡す。[後述の説明](#__upwindauth)を参照                                    |
| `/__upwind` 配下のその他のパス | `GET`、`HEAD` | `404` と利用可能なエンドポイントの一覧                                               |

応答はすべて整形済みの JSON で、次のヘッダーが付きます。

| ヘッダー         | 値                                                                          |
| ---------------- | --------------------------------------------------------------------------- |
| `content-type`   | `application/json; charset=utf-8`                                           |
| `cache-control`  | `no-store`                                                                  |
| `x-upwind-run`   | 今回の実行 ID。ツールが同じポートで動く別のフロントドアと区別するために使う |
| `content-length` | 本文の長さ。本文を返さない `HEAD` にも付く                                  |

### `/__upwind`

```console
$ curl -s http://localhost:3000/__upwind
{
  "upwind": "0.11.0",
  "next": "16.5.3",
  "ready": true,
  "address": "http://127.0.0.1:3000",
  "prefix": "/__upwind",
  "projectDir": "/home/you/my-app",
  "adapter": "/home/you/my-app/node_modules/@stayingupwind/adapter/dist/index.js",
  "startedAt": "2026-10-20T08:22:21.884Z",
  "readyInMs": 1127,
  "endpoints": [
    "/__upwind",
    "/__upwind/health"
  ]
}
```

| フィールド   | 型                   | 内容                                                                                    |
| ------------ | -------------------- | --------------------------------------------------------------------------------------- |
| `upwind`     | string または `null` | 実行中の `upwind` のバージョン                                                          |
| `next`       | string または `null` | プロジェクトの Next.js のバージョン。準備が整うまでは `null`                            |
| `ready`      | boolean              | Next.js の準備が完了したか                                                              |
| `address`    | string または `null` | バナーに表示されるアクセス先アドレス                                                    |
| `prefix`     | string               | 常に `/__upwind`                                                                        |
| `projectDir` | string               | プロジェクトの絶対パス                                                                  |
| `adapter`    | string または `null` | プロジェクトから解決した `@stayingupwind/adapter` のファイル。未インストールなら `null` |
| `startedAt`  | string               | 実行の開始時刻（ISO 8601）                                                              |
| `readyInMs`  | number または `null` | Next.js の準備にかかった時間。準備が整うまでは `null`                                   |
| `endpoints`  | array                | このフロントドアが応答する全パス                                                        |

### `/__upwind/health`

```console
$ curl -s http://localhost:3000/__upwind/health
{
  "status": "ready",
  "uptimeMs": 4210
}
```

Next.js の起動中は `503` と `"status": "starting"` を返します。ほかのサービスと同じように、スクリプトから繰り返し問い合わせて開発サーバーの起動を待てます。

```sh
until curl -sf http://localhost:3000/__upwind/health > /dev/null; do sleep 1; done
```

末尾にスラッシュを付けた `/__upwind/health/` でも同じ応答が返ります。

### エラー

| ステータス | 条件                                                         | 本文                                                                                                |
| ---------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `403`      | リクエスト内にこのマシンのものではないホスト名がある（後述） | `{ "error": "/__upwind is answered for this machine's own names only", "host": …, "forwarded": … }` |
| `405`      | `GET` と `HEAD` 以外のメソッド。`allow: GET, HEAD` も返す    | `{ "error": "POST is not allowed under /__upwind", "allow": "GET, HEAD" }`                          |
| `404`      | 応答するエンドポイントのないパス                             | `{ "error": "no upwind endpoint at /__upwind/stauts", "endpoints": [ … ] }`                         |

ホスト、メソッド、パスの順に確認します。ツール側で URL を打ち間違えた場合でも、利用できるエンドポイントの一覧を含む `404` が返るので、サーバーが起動していない場合と区別できます。

## 全エンドポイント共通のルール

`/__upwind` にはマシンの情報が含まれます。たとえば `projectDir` はディスク上のプロジェクトの場所です。このため、エンドポイントには 4 つのルールがあります。

- **`GET` と `HEAD` のみ。** 別のオリジンのページからでも開発サーバーのポートにリクエストを*送る*ことはできます。状態を変える操作はなく、将来追加する場合はメソッド以外の確認も必要です。
- **`access-control-allow-origin` ヘッダーを付けません。** 別のオリジンからリクエストを送れても、ブラウザーは応答の読み取りを許可しません。この保護はすべて同一オリジンポリシーに依存するため、CORS ヘッダーは一切付けません。
- **`cache-control: no-store` を指定します。** どの応答もその瞬間の状態を表すためです。
- **このマシンの名前のみ。** リクエスト内のホスト名（`Host` と、`X-Forwarded-Host` のカンマ区切りの各値）が**すべて**次のいずれかに該当するときだけ、フロントドアが応答します。
  - IP アドレスのリテラル（`127.0.0.1`、`[::1]`、`192.168.1.20`）
  - `localhost`、または末尾が `.localhost` の名前
  - `--hostname` に渡した名前。ブラウザーが送る表記（末尾のドットを除いた ASCII の `xn--` 形式）で比較します。

  これで DNS リバインディング攻撃を防ぎます。この制限がなければ、DNS がこのマシンを指す名前（`evil.test:3000`）で配信されるページが各エンドポイントと同一オリジンになり、プロジェクトの場所を読み取れてしまいます。`Host` ヘッダーのないリクエストは拒否します。

このルールが適用されるのは `/__upwind` だけです。アプリへのリクエストはどの名前でアクセスしても Next.js が処理します。開発時にほかのサイトから届いたリクエストには Next.js 独自のチェックが適用されます。

### ポートにアクセスできる範囲

既定では `upwind dev` は `127.0.0.1` だけで待ち受けます。`next dev` のように全インターフェースでは待ち受けないため、このマシンからしか接続できません。バナーには `http://127.0.0.1:3000` と表示されます。`-H 0.0.0.0` でネットワークに公開すると、IP アドレスは信頼される名前なので、このマシンのポート 3000 に接続できる人は誰でも IP アドレス経由で `/__upwind` にアクセスできます。

## `/__upwind` として扱うパス

フロントドアは、元の表記またはエスケープをデコードした表記で、パスが `/__upwind` と一致するか、`/__upwind/` で始まる場合に処理します。

| リクエストパス         | 応答する側            | 理由                                                                                                                                   |
| ---------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `/__upwind/health`     | フロントドア          | プレフィックスとそのまま一致                                                                                                           |
| `/%5F%5Fupwind/health` | フロントドア          | デコードすると一致。Next.js はデコード後にファイルシステムルートと照合するため、ここで処理しないとキャッチオールルートが応答してしまう |
| `/app/../__upwind`     | フロントドア          | URL と同様に、ドットセグメントを最初に解決                                                                                             |
| `/__upwind%2Freport`   | アプリ                | `%2F` はセグメント内のデータなので、全体で 1 セグメント                                                                                |
| `//docs/__upwind`      | アプリ                | 先頭が `//` でもパスとして扱われ、Next.js は `/docs/__upwind` と解釈                                                                   |
| `/docs/__upwind`       | アプリ                | `basePath` にかかわらず、プレフィックスを予約するのはルート直下だけ                                                                    |
| `/fr/__upwind`         | アプリ                | プレフィックスにロケールは適用されない                                                                                                 |
| `/__upwind/auth/…`     | アプリ                | プレフィックス配下で唯一プロジェクトが配信するサブツリー                                                                               |
| `/__upwind/%61uth/…`   | フロントドア（`404`） | プレフィックスがそのままの表記のときは、`auth` もそのままの表記の場合だけアプリに渡す（後述）                                          |

### `/__upwind/auth`

`@stayingupwind/auth` は `/__upwind/auth` でルートを提供します。このルートは `upwind dev` が Next.js による `app/` の読み込み前にプロジェクトに書き込みます。したがって、このサブツリーはほかのアプリ向けリクエストと同様、上記のルールを適用する前に Next.js に渡されます。アプリへのリクエストなので、`GET` にも限定されません。

プレフィックスがそのままの表記のとき、アプリに渡すのは `auth` という表記だけです。`/__upwind/%61uth/sign-in` にはフロントドアが `404` を返します。これは、後述する Next.js 内の予約が生のパスと照合するため、`auth` のあらゆるエンコード表記を除外できず、渡してしまうと両者の間を行き来し続けるためです。[認証](/docs/storage/auth)をご覧ください。

## プレフィックスを 2 か所で予約する理由

通常、`/__upwind` にはフロントドアが先に応答するため、アプリのルーターには届きません。ただし、Next.js のルーターには**内部から**もリクエストが届きます。たとえば、ミドルウェアが `/__upwind/…` にリライトする場合や、Next.js が自分自身にリクエストを送る場合です。予約がなければ、アプリのキャッチオールルート（`app/[...slug]/page.tsx`）が応答してしまいます。

そこで Next.js 自身のルーティングでもプレフィックスを予約します。

1. `upwind dev` がアダプターを確実に読み込ませます。`adapterPath` が `next.config` にもなく、`NEXT_ADAPTER_PATH` もなく、アダプターが未指定の場合は、`NEXT_ADAPTER_PATH` にプロジェクトにインストールされた `@stayingupwind/adapter` を指定します。
2. 自分のアドレスを、`next.config` を読み込むプロセスに `UPWIND_DEV_ADDRESS` で伝えます。Next.js は同じプロセスで動くため、送信先はこのプロセス自身です。
3. `phase-development-server` で、アダプターの `modifyConfig` がファイルシステムより先に処理される `beforeFiles` の**先頭**に 2 つのルールを追加します。

```ts title="Generated rewrites (beforeFiles)" nocopy
{ source: '/__upwind', destination: 'http://127.0.0.1:3000/__upwind', basePath: false, locale: false },
{ source: '/__upwind/:path((?!auth$|auth/).*)', destination: 'http://127.0.0.1:3000/__upwind/:path', basePath: false, locale: false },
```

`basePath: false` と `locale: false` により、ルールがフロントドアの担当するルート直下のプレフィックスにだけ一致します。`/docs/__upwind` や `/fr/__upwind` は対象外です。`auth` サブツリーはアプリに任せます。

4. 独自のリライトは宣言したリスト内に残ります。ただし、宛先が `/__upwind` 配下のパスなら、宛先をフロントドアのアドレスに変更します。Next.js はリライト結果を解決するときにリライトの各フェーズを再実行しないため、そのままではアプリの動的ルートが処理してしまうからです。宛先が別のホストを指定する場合、`basePath` やロケールの配下にある場合（ルールで `basePath: false` や `locale: false` を指定した場合を除く）、または `/__upwind/auth` 配下の場合は変更しません。

リライトには Upwind 独自のヘッダーは付きません。Next.js のプロキシーは `Host` をフロントドアのアドレスに置き換え、クライアント側のホスト名を `X-Forwarded-Host` に入れます。そこで、フロントドアは転送された名前もすべて確認します。そうしないと、信頼できない送信元に代わって自分自身に送ったリクエストまで信頼してしまうためです。

### 予約されない場合

| 状況                                                                                               | 動作                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 通常の `next dev`                                                                                  | 変更なし。転送先のフロントドアがなく、待ち受けのないポートにリライトすると予約しない場合より問題が大きくなるため                                                       |
| `@stayingupwind/adapter` が未インストール                                                          | `upwind: @stayingupwind/adapter is not installed in this project, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first`     |
| ソケットにリライトで指定できるアドレスがない、またはそのアドレスから今回の実行に対応する応答がない | `upwind: no address of this socket can be named in a Next.js rewrite, so nothing reserves /__upwind inside Next.js's own routing — this server still answers it first` |

フロントドアがある場合、予約がなくても引き続き `/__upwind` に先に応答します。保護されなくなるのは、Next.js の内部からプレフィックスに届くリクエストだけです。

全インターフェースで待ち受けるソケットに対して、`upwind dev` は常に IPv4 ループバックアドレスを書き込みます。リライトの宛先に IPv6 リテラルを使えないためです。手動で設定した `UPWIND_DEV_ADDRESS` はチェックされ、使用できるオリジンでなければアダプターは開発サーバーの設定読み込みを失敗させます。

| `UPWIND_DEV_ADDRESS`               | エラー                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| URL ではない                       | `@stayingupwind/adapter: UPWIND_DEV_ADDRESS is not a URL: "…"`                        |
| `http:` でも `https:` でもない     | `… has to be an http(s) address: "…"`                                                 |
| パス、クエリー、フラグメントがある | `… has to be an origin and nothing more, so no path, query or fragment: "…"`          |
| ユーザー名またはパスワードがある   | `… cannot carry credentials: "…"`                                                     |
| IPv6 アドレス                      | `… cannot be an IPv6 address, because Next.js cannot compile one into a rewrite: "…"` |

## デプロイ先の `/__upwind`

デプロイしたアプリにはフロントドアがありませんが、プレフィックスは引き続きプラットフォーム用です。`upwind deploy` が自分のアカウントに配置するエッジは、デプロイ先のアプリに渡す前に `/__upwind/deployment` という 1 つのパスに自ら応答します。デプロイ時は、新しいバージョンのエッジが対象のデプロイを配信していることをこのパスで確認してからトラフィックを流します。

```json nocopy
{
  "deploymentId": "dpl_…",
  "manifestId": "…",
  "versionId": "…",
  "manifest": { "kv": true, "r2": true }
}
```

応答には `cache-control: no-store` が付きます。サイトにアクセスできる人なら、デプロイ時と同じように誰でもこのパスを取得できます。内容は 3 つの ID と、マニフェストが配置済みかどうかだけで、どれも秘密の情報ではありません。応答するのは `GET` と `HEAD` だけです。それ以外のメソッドにはストレージを読まずに、`allow: GET, HEAD` を付けて `405` を返します。ほかのリクエストはすべて通常どおりエッジで処理されます。

## WebSocket へのアップグレード

フロントドアは WebSocket に応答しません。アップグレードはすべて同じサーバー上の Next.js のアップグレードリスナーに渡されます。Hot Module Replacement とエラーオーバーレイもこれを使って通信します。Next.js 自身の HMR 以外のアップグレードは、アプリのルーティング（`proxy.ts`、リライト、ヘッダー、Cookie）を通って WebSocket ルートハンドラーに届きます。受け付けた接続は開発サーバーの停止時や再起動時に閉じます。[WebSocket](/docs/develop/websockets)をご覧ください。

## 再起動

`upwind dev` は、**監視プロセス**と、フロントドアと Next.js を動かす**子プロセス**の 2 つで動きます。以前のプロセスが読み込んだものをすべて破棄するため、再起動時には新しいプロセスが必要です。

- **終了コード 77 は再起動の要求です。** Next.js の `RESTART_EXIT_CODE` に相当します。子プロセスがこのコードで終了すると、監視プロセスが新しい子プロセスを起動します。
- **再起動のきっかけ。** `next.config` の変更（使用中の Next.js が探す全ファイル名が対象）、エラーオーバーレイの再起動ボタン、認証設定の変更、Durable Object クラスのソース変更です。変更が落ち着くまで 150 ミリ秒待つため、連続で保存しても再起動は 1 回です。
- **表示されるメッセージ**は `upwind: next.config.ts changed; restarting...` です。
- **ポートは維持されます。** 子プロセスがバインドしたポートを監視プロセスに伝えるため、再起動後も同じポートを使います。`--port 0` を指定した場合や、最初に希望したポートをその後ほかのプロセスが使用した場合も同様です。
- **シグナルは子プロセスに転送されます。** Ctrl-C で子プロセス、監視プロセスの順に停止します。シグナルから 2 秒後も終了していない子プロセスは強制終了します。ローカルストレージの終了処理には 1.5 秒の猶予があります。

`next.config` を読み込めなくなると、再起動せずに実行を終了します。

## ポート、ホスト名、フラグ

| フラグ                            | 既定値                     | 動作                                                                                                                                                                                           |
| --------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[directory]`                     | `.`                        | 実行するプロジェクト                                                                                                                                                                           |
| `-p`、`--port <port>`             | `$PORT`、未設定なら `3000` | ポート番号。数字のみで `0` から `65535` まで。使用中なら次のポートを最大 10 回試す。表示例は `upwind: port 3000 is in use, trying 3001 instead`                                                |
| `-H`、`--hostname <host>`         | `127.0.0.1`                | バインド先のアドレス。ブラウザーからコピーした `[::1]` も使用可能                                                                                                                              |
| `--remote-ai`                     | 無効                       | `CLOUDFLARE_ACCOUNT_ID` と `CLOUDFLARE_API_TOKEN` を使い、自分の Cloudflare アカウントで実際の Workers AI を利用。未指定の場合、ローカルの AI はなく、呼び出すと有効化が必要な旨のエラーを表示 |
| `-v`、`--version`、`-h`、`--help` | —                          | バージョンまたは使い方を表示                                                                                                                                                                   |

`next dev` のほかのフラグ（`--experimental-https`、`--inspect`、`--turbopack`、`--webpack`）を指定すると、明示的に拒否されます。全コマンドとフラグは [CLI リファレンス](/docs/reference/cli)をご覧ください。

使用中の Next.js が、Upwind が把握しているセキュリティー修正を含む最新リリースより古い場合、バナーの起動完了行の下にその旨とアドバイザリーへのリンクが表示されます。起動は続行されますが、開発時はサーバー自身が画像を最適化するので、確認しておくとよいでしょう。

## トラブルシューティング

| 症状                                                          | 原因                                                                                           | 対処方法                                                                                                |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `/__upwind` が `403` を返す                                   | IP アドレス、`localhost`、`*.localhost`、`--hostname` のいずれにも該当しない名前でアクセスした | `http://localhost:3000` を使うか、`-H <that name>` を指定して起動                                       |
| `/__upwind/health` が `503` のまま                            | Next.js の準備が終わっていないか、失敗している                                                 | ターミナルで Next.js のエラーを確認                                                                     |
| リライト経由の `/__upwind/…` にキャッチオールルートが応答する | 予約されていない（上記の警告を参照）                                                           | `@stayingupwind/adapter` を開発用の依存関係としてインストール                                           |
| `--inspect` が拒否される                                      | `upwind dev` は `next dev` のほかのフラグを実装していない                                      | インスペクターが必要なときは `next dev --inspect` を使う。この場合 `/__upwind` とフロントドアは利用不可 |

詳しくは[トラブルシューティング](/docs/resources/troubleshooting)をご覧ください。

## 関連ページ

::::cards
:::card{title="開発サーバー" href="/docs/develop/dev-server"}
日々の開発で `upwind dev` が行うこと。
:::

:::card{title="Upwind の仕組み" href="/docs/concepts/how-it-works"}
アダプター、ランタイム、エッジとフロントドアの関係。
:::

:::card{title="CLI リファレンス" href="/docs/reference/cli"}
`upwind` の全コマンドとフラグ。
:::

:::card{title="WebSocket" href="/docs/develop/websockets"}
開発時と Workers 上での WebSocket ルートハンドラー。
:::
::::
