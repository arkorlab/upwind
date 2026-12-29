---
title: Node.js にデプロイする
description: '`upwind build --target=node` で単体で動く Node.js サーバーをビルドし、`upwind start` または `node server.mjs` で起動します。プロキシーの背後や Docker、systemd での運用方法も紹介します。'
sidebar: Node.js
---

Upwind は Cloudflare のほか、通常の Node.js 向けにもアプリをビルドできます。`upwind build --target=node` はアプリ、追跡した依存関係、Cloudflare にデプロイする場合と同じルーティングとキャッシュのランタイムをまとめ、単体で動くサーバーを `.arkor/node/` に書き出します。起動には `upwind start` を使います。Cloudflare アカウントも Miniflare も `workerd` も不要です。ここでは自分のサーバー、VM、コンテナーで Upwind アプリを運用する方法を説明します。

## 始める前に

- **Node.js 24.10 以降**がビルド環境と実行環境の両方に必要です。`upwind start` は自身を実行しているのと同じ Node.js でサーバーを起動します。実験的に Bun も使えます。`bun --bun upwind build --target=node` でビルドし、`bun --bun upwind start` または `bun .arkor/node/server.mjs` で起動します。
- ネイティブアドオン（`sharp` など）を使うアプリでは、**ビルド時と実行時の OS と CPU アーキテクチャーをそろえます**。ネイティブアドオンは実行環境の OS、アーキテクチャー、Node.js ABI に合っている必要があります。デプロイ先と同じ環境でビルドしてください。Linux サーバーなら Linux 上かコンテナーイメージ内でビルドします。
- **Cloudflare 専用の機能を使っていないアプリ**が対象です。[このターゲットで使えない機能](#what-this-target-does-not-provide) を参照してください。

:::prompt{title="このアプリを Node.js 向けにビルドして実行する" description="プロジェクトで作業するコーディングエージェントに貼り付けてください。"}
この Upwind アプリを Node.js ネイティブサーバーとしてビルドし、動作を確認してください。

1. package.json に起動用スクリプトがなければ `"start": "upwind start"` を追加してください。既存の `dev` と `build` スクリプトは変更しないでください。私が Node 用に別のビルドスクリプトを希望した場合は `"build:node": "upwind build --target=node"` を追加してください。
2. `upwind build --target=node` を実行してください。最後に `@stayingupwind/adapter: wrote .arkor/node (… prerenders, … static files, … native files)` のような行が表示されるはずです。`native Node deployments do not provide …` で失敗した場合は止めて、プロジェクトが宣言している機能（cron ジョブ、ルートゲート、deploy.storage、deploy.cspNonce、Durable Objects、Containers、Workflows のいずれか）を報告してください。確認なしに削除しないでください。
3. `upwind start --port 3000` でサーバーをバックグラウンド起動し、`upwind: native server listening on http://…:3000` が表示されたら `http://localhost:3000/` を取得して 200 が返ることを確認してください。SIGTERM でサーバーを停止し、終了コードが 0 であることを確認してください。
4. .gitignore に `.upwind/` と `.arkor/` が含まれていることを確認してください。

アプリのコードや next.config は変更しないでください。変更したファイル、ビルド結果の要約行、手順 3 のステータスコードを報告してください。
:::

## ビルドして実行する

:::steps
1. Node.js 向けにビルドする

   ::pm{type="exec" cmd="upwind build --target=node"}

   ```console nocopy
   @stayingupwind/adapter: wrote .arkor/node (12 prerenders, 48 static files, 2310 native files)
   ```

   アダプターで Node ターゲットを選び、プロジェクトの `next build` を実行します。**最初に `.arkor/` 全体を削除**するので、そこにある Cloudflare 用バンドルは消えます。再び Cloudflare 向けにビルドすると、今度は Node 用の成果物が消えます。

2. サーバーを起動する

   ::pm{type="exec" cmd="upwind start"}

   ```console nocopy
   upwind: native server listening on http://0.0.0.0:3000
   ```

   `upwind start` は `.arkor/node/manifest.json` を調べて実行可能な成果物であることを確認し、プロジェクトディレクトリーを作業ディレクトリーとして、新しい Node.js プロセスで `.arkor/node/server.mjs` を起動します。`SIGINT` と `SIGTERM` はサーバーに転送し、サーバーと同じ終了コードを返します。

3. スクリプトを追加する

   Cloudflare へのデプロイでは不要なので、`create-upwind` で作成したアプリには `start` スクリプトがありません（[よくある質問](/docs/resources/faq) を参照）。このターゲット用に追加しましょう。

   ```json title="package.json"
   {
     "scripts": {
       "dev": "upwind dev",
       "build": "upwind build --target=node",
       "start": "upwind start"
     }
   }
   ```
:::

フラグを使わずにターゲットを選ぶ方法もあります。ビルド環境で `UPWIND_BUILD_TARGET=node` を設定するか（アダプターを指定して `next build` を直接実行する場合も有効）、独自のアダプターモジュールで `target: 'node'` を指定してアダプターを作成します。`--target` はビルド用に `UPWIND_BUILD_TARGET` を設定するので、既存の環境変数よりフラグが優先されます。アダプターの `target` がフラグや環境変数と一致しないと `@stayingupwind/adapter: target node conflicts with UPWIND_BUILD_TARGET=cloudflare` というエラーでビルドが失敗します。`--target` で指定できるのは `cloudflare`（既定）と `node` だけです。

## ビルドの出力

```text title=".arkor/node/"
.arkor/node/
├── server.mjs        # サーバー。`node server.mjs` で起動
├── cache-worker.mjs  # ランタイムキャッシュ用のワーカースレッド
├── manifest.json     # 形式 "upwind-node"、バージョン 1、デプロイ ID、ビルド ID、Next.js バージョン
├── runtime.json      # ランタイムが配信に使うルート、プリレンダリング結果、ファイル
├── app.cjs           # アプリの Node.js エントリーポイント
├── function.mjs
├── edge.cjs          # エッジランタイムのルートとミドルウェア（ある場合）
├── blobs/            # プリレンダリング済みページと静的ファイルをコンテンツハッシュ別に格納
└── files/            # 追跡したプロジェクトファイルと node_modules のツリー
```

- **単体で動作**。`files/` にはプロジェクトと依存パッケージのうち、サーバーに必要な全ファイルがインストール時と同じ配置で入ります。パッケージマネージャーが使う相対シンボリックリンクも保持します。実行時にプロジェクトの `node_modules` は不要で、成果物を別の場所に移して起動できます。
- **`.env` ファイルは含めません**。`.env` と `.env.*` は成果物にコピーされません。サーバーの起動時に環境変数を渡してください（[環境変数](#environment-variables) を参照）。
- **画像最適化**。`/_next/image` は `next start` と同じく `sharp` でサイズ変更と再エンコードを行います。ビルド時に、プロジェクトの `next` のオプション依存パッケージである `sharp` と、そのプラットフォーム用バインディング、`libvips` を同じ場所から成果物にコピーします。`sharp` がなければ画像を元のまま配信し、サーバーが一度だけその旨を表示します。`sharp` に渡す画像には、アプリの Next.js がサポート対象のどのリリースであっても Next.js 16.5.2 の制限を適用します。TIFF と、一辺が 65,535 ピクセルを超える PNG は元のまま配信します。画像データより前に 1,000 個を超えるチャンクがある PNG は `400` で拒否します。画像の EXIF からは向きだけを読み取ります。`sharp` は、Next.js 16.3.4 以降がインストールする 0.35.4 以降を使ってください。それより古いものには、AVIF のデコードに[既知の脆弱性](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c)があります。:badge[次のリリース]{tone="next"} サーバーは古い `sharp` に AVIF を渡しません。元の画像が AVIF ならそのまま配信し、ビルド時に、見つかった `sharp` のバージョンとインストールすべきバージョンを表示します。元の画像の上限には `images.maximumResponseBody` を使い、`next.config` の `experimental.imgOpt*` も `next start` と同じように適用します。`imgOptSafeMode` だけは適用されず、ビルド時にその旨を表示します。
- **すべてのプリレンダリング結果を同梱**。Cloudflare へのデプロイと違い、後で取得するために成果物から除外するものはありません。
- **Cloudflare 専用モジュールは使用不可**。サーバーコードでインポートすると `native output imports a Cloudflare-only module: <file>` でビルドが失敗します。
- **ビルドの最後に警告を表示** :badge[次のリリース]{tone="next"} [最新のセキュリティー修正より古い](/docs/concepts/nextjs-support#security-releases) Next.js、[エッジランタイム](/docs/develop/runtimes#the-edge-runtime) のルート、プリレンダリング結果を分類しない Next.js 16.2、ページを渡されない[独自のキャッシュハンドラー](/docs/concepts/caching#your-own-cache-handlers)を知らせます。0.10.0 までの Node ビルドはどれも表示しません。

## `upwind start` のオプション

`upwind start [directory]` は `directory/.arkor/node/` にある成果物を起動します。ディレクトリーの既定値はカレントディレクトリーです。

| フラグ                    | 環境変数                         | 既定値                                      | 役割                                                                                                                                                                  |
| ------------------------- | -------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-p`、`--port <port>`     | `PORT`                           | `3000`                                      | 待ち受けポート。0～65535 の整数で指定します。`0` では空きポートを選び、サーバーが取得した番号を `PORT` に書き戻します。                                               |
| `-H`、`--hostname <host>` | `UPWIND_NODE_HOSTNAME`           | `0.0.0.0`                                   | バインドするアドレス。`0.0.0.0` は全 IPv4 インターフェースです。同じマシン上のプロキシーの背後では `127.0.0.1` を使います。IPv6 は `[::1]` のように角括弧で囲めます。 |
| `--origin <url>`          | `UPWIND_NODE_ORIGIN`             | なし                                        | `https://app.example` などの公開オリジン。[リバースプロキシーの背後で動かす](#behind-a-reverse-proxy) を参照してください。                                            |
| `--cache-dir <dir>`       | `UPWIND_NODE_CACHE_DIR`          | `<project>/.upwind/node-cache`              | ランタイムキャッシュと画像キャッシュの保存先。[キャッシュディレクトリー](#the-cache-directory) を参照してください。                                                   |
| `--keepAliveTimeout <ms>` | `UPWIND_NODE_KEEP_ALIVE_TIMEOUT` | Node.js の既定値（バッファー込みで約 6 秒） | `next start --keepAliveTimeout` と同様、最後の応答後にアイドル状態の接続を維持する時間。1～2147482647 ミリ秒の整数で指定します。                                      |
| `--env-file <file>`       |                                  | なし                                        | ファイルの変数をサーバーの環境に読み込みます。複数回指定できます。                                                                                                    |
| `-h`、`--help`            |                                  |                                             | コマンドのヘルプを表示します。`--help-all` では `--origin` や `--cache-dir` などの高度なオプションも表示します。                                                      |
| `-v`、`--version`         |                                  |                                             | Upwind のバージョンを表示します。                                                                                                                                     |

フラグの表記は `--keepAliveTimeout` を含めて `next start` と同じです。不正な値はサーバー起動前に拒否されます。

- `a port must be a whole number from 0 to 65535`
- `a keep-alive timeout must be a whole number of milliseconds from 1 to 2147482647`
- `--origin must be an HTTP(S) origin without a path or credentials, like https://app.example`（`UPWIND_NODE_ORIGIN` の場合も同様）。シークレットが含まれる可能性があるため値は表示しません。

### 環境変数

サーバーの環境は次の順に構築され、後の指定が優先されます。

1. 指定順に各 `--env-file`
2. `upwind start` の実行環境
3. フラグ

```sh
upwind start --env-file .env.production --port 8080
```

サーバーはアプリ用に `NODE_ENV=production`、`NEXT_RUNTIME=nodejs`、`NEXT_DEPLOYMENT_ID`（ビルドのデプロイ ID）を設定します。プロジェクトの `.env` ファイルは自動では読まないので、`--env-file` で渡してください。

:badge[次のリリース]{tone="next"} さらに、値が指定されていなければ `NEXT_PRIVATE_RESPONSE_CACHE_TTL=1` を設定し、Next.js がランタイムキャッシュの手前でページをメモリーに保持しないようにします。0.10.0 までは、無効化したページが最長 10 秒間、古い内容のまま配信されることがあります。

### ロードバランサーの背後でのキープアライブ

再利用するためにプールした接続をサーバーが閉じる瞬間にクライアントが送信すると、`ECONNRESET` が発生します。アイドル接続を約 6 秒より長く保持するプロキシーやロードバランサーを使う場合、`--keepAliveTimeout` をプロキシーのアイドルタイムアウトより長く設定します。

```sh
upwind start --keepAliveTimeout 65000
```

### 時間のかかるレスポンスと開いたままのストリーム

:badge[次のリリース]{tone="next"} `next start` と同じく、ルートがレスポンスを返すまでの時間にも、同時に処理するリクエストの数（開いたままのイベントストリームを含む）にも上限はありません。遅いルートを待つ時間に上限を設けるには、レスポンスヘッダーを返すまでに許容する時間を `UPWIND_NODE_HEADERS_TIMEOUT_MS` に設定します。リクエストの受信にかかる時間も含み、超えると `504` を返します。処理中のリクエストは 1 件につきファイルディスクリプターを 3 つ使います（`next start` は 1 つ）。数千を超えるストリームを開いたままにする場合は、プロセスの上限（systemd の `LimitNOFILE=`、Docker の `--ulimit nofile=`）を確認してください。0.10.0 までは、この変数にもっと大きい値を設定しない限り 30 秒を超えるルートが `504` になり、処理中のリクエストが 256 件に達すると、それ以降は `503` になります。

## `upwind` を使わずに実行する

成果物は Node.js だけで動きます。`.arkor/node/` をシンボリックリンクを保持したままディレクトリーごと実行先にコピーし（`cp -a`、`rsync -a`、`tar` など）、`server.mjs` を起動します。

```sh
PORT=8080 UPWIND_NODE_HOSTNAME=127.0.0.1 UPWIND_NODE_CACHE_DIR=/var/lib/shop/cache node server.mjs
```

設定には上の表の環境変数 `PORT`、`UPWIND_NODE_HOSTNAME`、`UPWIND_NODE_ORIGIN`、`UPWIND_NODE_CACHE_DIR`、`UPWIND_NODE_KEEP_ALIVE_TIMEOUT` を使います。`server.mjs` はフラグの解析も env ファイルの読み取りも行いません。必要なら Node.js の `--env-file` を使ってください（`node --env-file=.env.production server.mjs`）。

## キャッシュディレクトリー

サーバーはランタイムキャッシュ（ISR ページ、`fetch` キャッシュ、タグ）と最適化済み画像を、成果物の外のディスク上に保存します。成果物自体には書き込みません。

```text title="<cache dir>/"
<cache dir>/
├── <deployment id>/  # このビルドのランタイムキャッシュ（SQLite）
└── images/           # 最適化済み画像。このルートから配信する全ビルドで共有
```

- **既定の場所**。`upwind start` では `<project>/.upwind/node-cache` です。`node server.mjs` では作業ディレクトリーを基準にした `.upwind/node-cache` ですが、作業ディレクトリーが成果物の中なら、成果物と同じ階層の `.upwind/node-cache` になります。
- **永続化**。再生成したページや最適化した画像を残すため、再起動をまたいでディレクトリーを保持します。コンテナーではボリュームを使います。
- **ビルドあたり 1 プロセス**。デプロイのキャッシュは排他的に開くので、同じキャッシュディレクトリーで同じビルドのサーバーを 2 つ起動することはできません。複数プロセスで動かす場合は、それぞれ別の `--cache-dir` を指定します。サーバー間でキャッシュの共有や同期は行いません。
- **新しいビルドには新しいキャッシュ**。ビルドごとに別の ID の新規デプロイになるため、独立したキャッシュスコープを使い始めます。古いキャッシュはディスクに残ります。
- **サイズ**。:badge[次のリリース]{tone="next"} ページとキャッシュされた値は、ディスクの空き容量の 4 分の 1 まで保存されます。それを超えると、最後にレンダリングされてから最も時間が経ったものから削除します。0.10.0 以前の動作は[キャッシュの説明](/docs/concepts/caching#the-nodejs-target)をご覧ください。
- **画像**。8 MiB までの最適化済み画像は、クライアントに通知したキャッシュ可能期間だけ保持します。画像ディレクトリーの上限は `next.config` の `images.maximumDiskCacheSize`（`0` なら保存なし）で、既定では保存先ディスクの空き容量の半分です。最終利用が古いものから削除し、1 時間ごとにディレクトリーを確認します。:badge[次のリリース]{tone="next"} 保存用のヘッダーを含めると上限を超える画像は、既存の画像を削除せずに保存を見送ります。同じプロセスで同時に発生した同じキーのディスク読み込みと、同じ内容の書き込みはそれぞれ 1 回にまとめます。0.10.0 までは、大きすぎる画像を保存しようとすると、既存の画像もすべて削除される場合があります。

## リバースプロキシーの背後で動かす

`--origin` を省略すると、サーバーはリクエストの `Host` ヘッダーを使って各 URL を通常の HTTP として組み立てます。TLS を終端するプロキシーの背後ではオリジンが正しくなりません。公開オリジンを渡すと、プロキシーが何を送ってもアプリからはそのオリジンが見えます。

```sh
upwind start --hostname 127.0.0.1 --port 3000 --origin https://app.example
```

オリジンを指定すると、サーバーはそこから `Host`、`X-Forwarded-Host`、`X-Forwarded-Proto` を設定します。指定の有無にかかわらず、クライアントがプラットフォームやプロキシーになりすますのに使える次のヘッダーを各受信リクエストから**削除します**。`Forwarded`、すべての `X-Forwarded-*`、`X-Real-IP`、`Via`、すべての `CF-*`、`x-arkor-*`、`x-upwind-*`、`x-middleware-*`（`x-middleware-prefetch` を除く）、`x-nextjs-*`、`x-invoke-*`、Next.js の内部ヘッダー（`x-next-internal-*`、`next-resume`、`x-prerender-revalidate`、`x-prerender-revalidate-if-generated`、`x-next-cache-tags`、`x-next-prelude-metadata`、`x-next-resume-state-length`、`x-next-revalidate-tag-token`、`x-next-revalidated-tags`）、`x-matched-path`、`x-now-route-matches`、`x-invocation-id`、およびホップごとのヘッダーです。それ以外の `x-next-*` と `x-prerender-*` ヘッダーはアプリに届きます。アプリで訪問者のアドレスを読み取る方法は[後述](#the-visitors-address)します。

**クライアントのアドレス**。`X-Client-IP` のような別の名前のヘッダーはアプリに届きます。下の設定例のように、クライアントが何を送っても上書きする形でプロキシーが毎回設定し、サーバーにはプロキシー以外から届かないようにしてください。そのうえで、アドレスを使うものにヘッダー名を伝えます。Better Auth の場合は[リクエスト数の上限](/docs/storage/auth#what-production-turns-on)に使います。伝えなければ、すべての訪問者をまとめて数えます。

```ts title="auth.ts"
import { defineAuth } from '@stayingupwind/auth';

export const auth = defineAuth({
  advanced: { ipAddress: { ipAddressHeaders: ['x-client-ip'] } },
});
```

**Server Action 自身のリクエスト**。Next.js は、アクションのリダイレクト先のページと、別のページにあるアクションをサーバーにリクエストします。`--origin` がない場合、これらのリクエストは `next start` と同じく、クライアントが指定したホストではなくサーバーの待ち受けアドレスに直接送られ、プロキシーを通りません。プロキシーでパスへのアクセス可否を判断している場合は、これらのリクエストもプロキシーを通るように `--origin` を指定してください。

```nginx title="/etc/nginx/conf.d/app.conf"
server {
  listen 443 ssl;
  server_name app.example;
  # ssl_certificate と ssl_certificate_key の設定など

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Client-IP $remote_addr;
  }
}

server {
  listen 80;
  server_name app.example;
  return 301 https://$host$request_uri;
}
```

**HTTP でのアクセス**。`--origin https://…` を指定すると、アプリにはすべてのリクエストが HTTPS として届きます。そのため、アプリ側の `x-forwarded-proto` を使ったルールでは HTTP の訪問者を見分けられません。上の 2 つ目の `server` のように、HTTPS への転送はプロキシーで行ってください。

`next start` と同じく、サーバーは gzip 対応クライアントにはレスポンスを gzip 圧縮して返します。プロキシーに圧縮を任せる場合は `next.config` に `compress: false` を指定します。設定はビルドに記録され、既存のビルドを起動すると当時の設定が使われるため、変更後は再ビルドしてください。

不正な形式のリクエストには短い理由をプレーンテキストで添えて `400` を返し、予期しない障害には `500 Internal Server Error` を返します。:badge[次のリリース]{tone="next"} ロードバランサーが HTTP/1.0 で送るヘルスチェックのように `Host` のないリクエストは、`next start` と同じく `http://localhost:<port>` 宛てとして扱います。0.10.0 までは `400` を返します。

### 訪問者のアドレス

:badge[次のリリース]{tone="next"} 前段にプロキシーがなければ、サーバーは `next start` と同じく、接続元のアドレスを `X-Forwarded-For` に設定します。プロキシーの背後では設定しません。接続元はプロキシー自身であり、プロキシーが上記のヘッダーに書いた値も、クライアントが自由に送れる値と区別できないためです。オリジンが `https:` の場合と、リクエストに `Forwarded`、`Via`、`X-Real-IP`、`CF-Connecting-IP`、`X-Forwarded-For`、`X-Forwarded-Host`、`X-Forwarded-Proto` のいずれかがある場合に、プロキシーからのリクエストとみなします。0.10.0 以前では、どちらの場合も設定しません。

プロキシーの背後では、独自の名前のヘッダーにアドレスを書き込むようにプロキシーを設定します。

```nginx title="/etc/nginx/conf.d/app.conf"
proxy_set_header X-Client-IP $remote_addr;
```

アプリでは `x-client-ip` を読み取ります。nginx はクライアントがこの名前で送った値を置き換えるため、`--hostname 127.0.0.1` のようにプロキシーだけがサーバーに接続できる構成なら、この値を信頼できます。[`@stayingupwind/auth`](/docs/storage/auth#the-rate-limit) を使う場合は、このヘッダーの名前を `advanced.ipAddress.ipAddressHeaders` に指定します。

タイマーで発生した例外や処理されない Promise の拒否など、リクエストの外で起きたエラーはログに記録し、`next start` と同じくサーバーは動作を続けます。0.9.0 まではページまたはルートハンドラーを一度読み込んだ後に限られ、その前にこうしたエラーが起きるとプロセスが終了します。

## シャットダウン

`SIGINT` または `SIGTERM` を受けるとサーバーは新規接続の受け付けを止め、処理中の応答、ハンドラーの処理、`waitUntil` タスク、キャッシュ書き込みの完了を最大 **30 秒間**待ちます。すべて完了すれば終了コード `0`、期限で打ち切った場合は `1` を返します。クラッシュや時間切れでアプリの処理が中断することがあります。バックグラウンドタスクに永続キューの保証はありません。プロセスマネージャーの停止タイムアウトは 30 秒より長くしてください。

:badge[次のリリース]{tone="next"} 処理中の応答がない接続はすぐに閉じ、それ以外の接続は応答を送り終えた時点で閉じます。端末や systemd はグループ内のすべてのプロセスにシグナルを送り、`upwind start` やパッケージマネージャーも受け取ったシグナルを転送するため、1 回の停止操作でシグナルが複数届くことはよくあります。何回届いても、サーバーが完了を待つ処理は 1 回だけです。待たずに終了するには、最初の Ctrl+C から 1 秒以上たってからもう一度 Ctrl+C を押してください。終了コードは `130` です。0.10.0 までは、2 つ目のシグナルでサーバーが直ちに終了し、処理中の応答が途中で切れます。また、クライアントが開いたままにした接続のために、停止が数秒、または期限まで遅れることがあります。

## 本番で運用する

### Docker

ネイティブアドオンがイメージのプラットフォームに合うよう、イメージ内でビルドします。

```dockerfile title="Dockerfile"
FROM node:24 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx upwind build --target=node

FROM node:24-slim
WORKDIR /srv/app
COPY --from=build /app/.arkor/node ./
ENV PORT=3000 UPWIND_NODE_CACHE_DIR=/var/cache/app
VOLUME /var/cache/app
EXPOSE 3000
CMD ["node", "server.mjs"]
```

インストール手順はパッケージマネージャーに合わせてください。実行ステージに必要なのは Node.js と成果物だけです。シークレットはイメージに含めず、`docker run -e` か `--env-file` で渡します。`sharp` のバインディングが適合するよう、両ステージの Node.js メジャーバージョンと C ライブラリーをそろえる必要があります（例では両方とも Debian ベース）。

### systemd

```ini title="/etc/systemd/system/app.service"
[Unit]
Description=app (Upwind on Node.js)
After=network.target

[Service]
WorkingDirectory=/srv/app
ExecStart=/usr/bin/node /srv/app/server.mjs
Environment=PORT=3000 UPWIND_NODE_HOSTNAME=127.0.0.1 UPWIND_NODE_ORIGIN=https://app.example
Environment=UPWIND_NODE_CACHE_DIR=/var/cache/app
EnvironmentFile=/etc/app/secrets.env
KillSignal=SIGTERM
TimeoutStopSec=40
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

ここでの `/srv/app` は `.arkor/node/` のコピーです。`TimeoutStopSec` はサーバーが処理完了を待つ 30 秒より長くしています。

## このターゲットで使えない機能

通常の Node.js サーバーでは次の機能を実行する仕組みがないため、Node ターゲットのビルド時に拒否されます。

| 機能                                                           | メッセージ                                                                                                                        |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| cron ジョブ、ルートゲート、`deploy.storage`、`deploy.cspNonce` | `native Node deployments do not provide host cron jobs, route gates, Cloudflare storage bindings, or edge CSP nonces`             |
| `deploy.bindings`                                              | `native Node deployments do not provide the Cloudflare resources named in deploy.bindings (<names>)`                              |
| `cloudflare:` モジュールの `import`                            | `native output imports a Cloudflare-only module: <file>`                                                                          |
| Durable Objects、Containers、Cloudflare Workflows              | `native Node deployments do not provide Cloudflare Durable Objects, Containers, or Workflows`                                     |
| ホストの計測機能または Workflow World                          | `native Node deployments do not support host instrumentation or a host Workflow World; project instrumentation remains supported` |
| Go プロキシー、Go ルートハンドラー                             | `Go Proxy requires the cloudflare target`、`Go Route Handlers require the cloudflare target`                                      |
| [Python Functions](/docs/develop/runtimes#python-functions)    | `Python Functions (<file>) require the cloudflare target`                                                                         |

[ストレージ](/docs/storage/overview) で説明するデータベース、キーバリューストア、バケットは Cloudflare のストレージなので、このターゲットでは使えません。ビルド時にローカルストレージは起動せず、サーバーもバインドしません。定期処理は自前のスケジューラー（systemd タイマー、cron、プラットフォームのジョブなど）からアプリのルートを呼び出してください。

ルーティング、ミドルウェアと `proxy.ts`、ストリーミングと部分的プリレンダリング、Server Actions、React Server Components、ISR とタグの無効化、画像最適化、プロジェクト自身の `instrumentation.ts` には対応しています。

ルートセグメント設定の `maxDuration` と `preferredRegion` は、`next start` と同じく適用されません。[時間の制限とリージョン](/docs/develop/runtimes#time-limits-and-regions)をご覧ください。

手前に Cloudflare のエッジはなく、サーバー間の連携もありません。ロードバランサーの背後に複数のサーバーを置いても、各サーバーが独自にキャッシュを保持するため、1 台でタグを無効にしても他のサーバーには反映されません。[独自の `cacheHandler` や `cacheHandlers`](/docs/concepts/caching#your-own-cache-handlers) を使えばデータは全サーバーで共有できますが、ページは共有できません。

Node 用の成果物は `upwind deploy` ではデプロイできず（``this is a native Node artifact; use `upwind start`, or rebuild for Cloudflare before deploying``）、`upwind deploy` が Node 用の成果物をビルドすることもありません（``a native Node artifact is started with `upwind start`, not uploaded as Workers``）。

## トラブルシューティング

| メッセージ                                                                                               | 対処法                                                                                                              |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| ``no native artifact was found; run `upwind build --target=node` first``                                 | 先に Node 向けにビルドしてください。`.arkor/` に Cloudflare 用ビルドがあっても Node 用の成果物としては使えません。  |
| `unsupported native artifact format`                                                                     | 別バージョンのアダプターが `.arkor/node/manifest.json` を書き出しています。再ビルドしてください。                   |
| `` `--target` must be `cloudflare` or `node` ``                                                          | フラグを修正してください。                                                                                          |
| `@stayingupwind/adapter: target … conflicts with UPWIND_BUILD_TARGET=…`                                  | アダプターの `target` と `--target` または `UPWIND_BUILD_TARGET` が一致しません。片方を削除してください。           |
| プロキシーやクライアントで `ECONNRESET`                                                                  | `--keepAliveTimeout` をプロキシーのアイドルタイムアウトより長くしてください。                                       |
| 同じビルドで 2 台目のサーバーが起動しない                                                                | 1 台目がそのビルドのキャッシュを開いています。プロセスごとに別の `--cache-dir` を指定してください。                 |
| `Error: … was compiled against a different Node.js version` またはネイティブバインディングが見つからない | ネイティブアドオンを別のプラットフォームや Node.js バージョンでビルドしています。実行先でビルドしてください。       |
| 画像が原寸で配信される                                                                                   | ビルド時に `next` と同じ場所に `sharp` が見つかりませんでした。プロジェクトにインストールして再ビルドしてください。 |

**アップロード中やレンダリングに時間がかかるときに 504 が返る場合。** 0.10.0 までは、サーバーがルートの応答ヘッダーを待つのは 30 秒までです。アップロードの時間も含みます。起動時に [`UPWIND_NODE_HEADERS_TIMEOUT_MS`](/docs/reference/environment-variables) で変更できます。すでに配信中の応答本文にはこの制限はかかりません。:badge[次のリリース]{tone="next"} ルートが応答するまで待つため、504 が返るのはこの変数を設定した場合だけです。

**高負荷時に 503 が返る場合。** 0.10.0 までは、同時に処理するリクエストは 256 件までです。各リクエストは、ハンドラーの処理と応答の送信の両方が終わるまで数に入ります。クライアントの並列数を増やす前に、長時間続くストリームや応答後も処理を続けているハンドラーがないか確認してください。:badge[次のリリース]{tone="next"} [この上限はありません](#slow-responses-and-open-streams)。

## 関連ページ

::::cards
:::card{title="Cloudflare にデプロイする" href="/docs/deploy/cloudflare"}
既定のターゲットです。エッジが手前にあり、自分でサーバーを動かす必要はありません。
:::

:::card{title="その他のホスト" href="/docs/deploy/other-hosts"}
`.arkor/` にある Cloudflare 用バンドルを対応するホストに持ち込みます。
:::

:::card{title="環境変数" href="/docs/develop/environment-variables"}
アプリが環境から読む値と、その取得元を説明します。
:::

:::card{title="CLI リファレンス" href="/docs/reference/cli"}
`upwind` の全コマンドとフラグを紹介します。
:::
::::
