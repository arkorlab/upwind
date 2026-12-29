---
title: リクエストの処理
description: ブラウザーからエッジ、Function へとリクエストをたどり、静的ファイル、プリレンダリング、Partial Prerendering、ISR、ミドルウェア、Server Actions、画像の扱いと、それぞれの間でやり取りするヘッダーを説明します。
sidebar: リクエスト
---

Upwind でデプロイしたアプリには専用サーバーがありません。リクエストはまず**エッジ**に届きます。エッジはストレージから応答できるものをすべて処理し、コードの実行が必要なときだけ **Function** を起動します。このページでは、エッジと Function の判断の順にリクエストを追います。どのページで Function の呼び出しが発生するかを知りたいアプリ開発者と、エッジを構築・運用するホストの開発者が対象です。

::diagram{name="request" alt="ブラウザーからのリクエストがエッジに届くと、エッジは bundle.json のルーティングテーブルを読みます。順に、middleware Function を実行する（リダイレクト、リライト、応答）、ストレージから応答する（静的ファイル、プリレンダリング済みシェル、ISR エントリー）、x-arkor-* ヘッダーを付けて app Function を呼び出す、という処理を必要に応じて行います。app Function は SDK 経由で D1、KV、R2、Workers AI、Durable Objects のバインディングにアクセスします。"}

Upwind のエッジ `@stayingupwind/edge` は `upwind preview` と `upwind deploy` で動きます。ほかのホストでは、同じ仕様に従ってそのホストが用意したエッジが動きます。

## エッジと Function の役割分担

|                        | エッジ                                                                                                         | Function                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **実体**               | 各デプロイの前段にある Worker                                                                                  | `index.mjs`。`@stayingupwind/runtime` にアプリを組み込んだもの                                         |
| **読み込むもの**       | ホストが公開した `bundle.json` のルーティングテーブル、プリレンダリング結果、静的ファイル                      | `runtime.json`、Next.js のマニフェスト、アプリのコード                                                 |
| **応答するもの**       | 静的ファイル、最適化済み画像、プリフェッチセグメント、プリレンダリング済みページとシェル、キャッシュ済みページ | アプリのコードを実行するすべての処理。レンダリング、再開、ルートハンドラー、Server Actions、API ルート |
| **ミドルウェアの実行** | `middleware` Function を呼び出して実行                                                                         | エッジからリクエストを丸ごと渡された場合に実行                                                         |
| **キャッシュの扱い**   | ランタイムキャッシュを読む                                                                                     | キャッシュホスト経由で読み書きする                                                                     |

エッジはアプリのコードを実行しません。Function が静的ファイルの配信を担う必要もありません。両者の通信には `x-arkor-*` プロトコルを使います。定義は `@stayingupwind/core` にあります。

## 判定の順序

エッジはまず `classifyRequest`（`@stayingupwind/core` に含まれる関数）でリクエストを分類します。結果は 1 つの分類か、理由付きの `passthrough` です。後者は Function に処理を任せることを意味します。各段階で判定が確定しうるため、順序が重要です。

:::steps
1. ビルドに含まれるファイルか

   `GET` または `HEAD` で `staticFiles` にあるパス名を要求すると、誰からのリクエストでも**静的ファイル**としてストレージから配信されます。Cookie、クエリーキー、ヘッダーで応答は変わりません。唯一の例外は、`dpl` クエリーでそのファイルをビルドしていないデプロイを指定した場合です。

   プリレンダリング済みの Route Handler も画像などを返せます。保存された `GET` の応答と `staticFiles` は別扱いです。アプリから見える Cookie や `Authorization` ヘッダーがあれば、エッジはリクエストを Function に渡します（`route-body-unshareable`）。言語設定の Cookie だけでも、外部サービスへの問い合わせを含め、ハンドラーが再実行されることがあります。取得をビルド時だけに限りたい公開ファイルは、ビルドコマンドの実行前に `public/` に保存してください。

2. メソッド

   `POST` に `Next-Action` ヘッダーが付いていれば **Server Action** として必ず Function が処理します。それ以外でも `GET` と `HEAD` を除くメソッドは Function に渡します（`method`）。`HEAD` は `GET` と同様に扱い、本文を返しません。`Service-Worker` または `Range` ヘッダーがあるリクエストも Function に渡します（`service-worker`、`range`）。

3. パス

   `/.well-known/…` は Function に渡します（`well-known`）。`/_next/static/` 配下で内容のハッシュを名前に持つものは**不変アセット**の候補です。それ以外の `/_next/` 配下のパスは Function に渡します（`next-internal`）。

4. ルーターのヘッダー

   `RSC: 1` があれば React Server Components のリクエストです。セグメントのプリフェッチ（`Next-Router-Segment-Prefetch`）は後でルートと一緒に検索します。ページのペイロード全体を要求された場合はビルド成果物から返せることがあります。ほかの RSC リクエストはすべて Function が処理します。その他のルーター用ヘッダー（`router-header`）や、クライアントが送るべきでない内部ヘッダー（`internal-header`）がある場合も Function に渡します。

5. リクエストの処理先を決める条件

   ドラフトモードやプレビューの Cookie（`__prerender_bypass`、`__next_preview_data`）、`next-instant-navigation-testing`、エッジの復旧用 Cookie `__arkor_edge_bypass` があると Function に渡します（`bypass-cookie`）。別のデプロイを指定するバージョンずれ防止用の `__vdpl` Cookie（`vdpl-mismatch`）、`_rsc` クエリーがあるのに `RSC: 1` がない場合、`__nextDataReq` または `__prerender_bypass` のクエリーキー、`nxtP` または `nxtI` で始まるクエリーキー（`bypass-query`）、別のデプロイを指定する `dpl` クエリー（`dpl-mismatch`）も同様です。

6. ページ遷移か

   エッジがドキュメントを配信するのは、ブラウザーのトップレベルのページ遷移だけです。`Sec-Fetch-Dest: document`、`Sec-Fetch-Mode: navigate`、HTML を受け付ける `Accept` が条件です。Fetch Metadata がないクローラーの取得や、Firefox がリソースのメタデータ付きで送るプリフェッチも含みます。それ以外（iframe、`fetch()`、メタデータを送らないクライアント）は Function に渡します（`sec-fetch-dest`、`sec-fetch-mode`、`accept`）。シェルは使えませんが、正しく応答できます。

7. ルート

   パスに連続したスラッシュ（`//`）があれば Function が Next.js と同じリダイレクトを返します。それ以外の場合、エッジはビルド時に配信可能と確認できたルートからパス名を探します。ページ全体をレンダリングして返す必要があるクローラーは Function に渡します（`bot`、`html-limited-bots`）。[クローラー](#crawlers)をご覧ください。配信可能と確認できなかったルートも Function に渡します（`route-not-proved`）。残ったのがエッジで応答できる**ドキュメント**です。
:::

この流れの中で、エッジがルートに依存する応答を返す前にミドルウェアが動きます。[ミドルウェア](#middleware)をご覧ください。ホストがデプロイのマニフェストを公開していない場合は、すべて Function に渡されます（`no-manifest`）。

## 静的ファイル

静的ファイルには `/_next/static/*`、`public/` のファイル、Next.js が出力する小さなファイルが含まれます。各ファイルは SHA-256 を名前とする blob としてストレージに保存され、バンドルに記録された `contentType` を持ちます。`public/` のファイルのうち、ファイル名自体がドットで始まるものは[配信されません](/docs/concepts/build-output#staticfiles)。

- **不変ファイル**は、Next.js が内容から名前を生成したもの（`immutable: true`）です。無期限にキャッシュでき、デプロイ間で共有できます。アダプターが `supportsImmutableAssets` を有効にするので、Next.js 16.3 以降では `/_next/static/immutable/` 配下に出力されます。
- **その他のファイル**は `next.config` で指定したヘッダーを付けて配信します。`public/data.json.br` のようにビルド前に圧縮したファイルには、`Content-Encoding` を設定するルールが必要です。:badge[次のリリース]{tone="next"} 0.11.0 までは、Workers で配信するファイルにこのヘッダーが付きません。
- **ミドルウェアがファイルのパスに一致した場合**、エッジはまずミドルウェアを実行し、並行してファイルの読み込みを開始します。別のファイルへのリライト、リダイレクト、リライトのステータスを付けたファイルの返却など、ミドルウェアの結果に従って応答します。

`app` Function には `/404`、`/500`、`/_next/` 以外の小さなファイルも含まれます。自身での検索がミスした場合や、これらのファイルにリライトされた場合に応答できるようにするためです。`next.config` のリライト先がより大きなファイルの場合は、ストレージから読みます。

## プリレンダリング済みページ

ビルド時に完全にレンダリングされたページでは、プリレンダリング結果の `body` がドキュメント全体です。エッジはそのページへの遷移に対して、プリレンダリング結果の `initialStatus` と `initialHeaders` を使ってストレージから応答し、Function は起動しません。

同じページを React Server Components として要求した場合（クライアント側の遷移）、RSC のプリレンダリング結果から応答します。ルーターによるセグメントのプリフェッチには、そのセグメントのプリレンダリング結果（`segmentPath`）を返します。ホストにセグメントのコピーがない場合、Function が同梱の本文から応答します。

## Partial Prerendering

`cacheComponents` を使うと、ページの静的部分は**シェル**としてプリレンダリングされ、リクエストに依存する部分の処理は保留されます。Upwind ではエッジと Function が処理を分担します。

1. エッジはストレージからシェルをすぐに送ります。閲覧者はコードの実行を待たずに最初の 1 バイトを受け取れます。
2. エッジは `x-arkor-prerender: <prerender id>` を付けて Function に残りの処理を依頼します。Function は保留状態を読み込み、シェルに含まれない部分だけをレンダリングして、ストリーミングで返します。
3. エッジは続きの部分を受信するたびにドキュメントに差し込みます。シェルを閲覧者に二重に送ることはありません。

ビルド後にランタイムが再生成したシェルの場合、保留状態はリクエスト本文に含まれます。`x-arkor-resume-state: body` と `x-arkor-resume-state-length` で読み取る範囲を指定します。

シェルの送信後に続きの処理が失敗した場合、ページの復旧スクリプトが `__arkor_edge_bypass` Cookie を有効期間 30 秒で設定し、再読み込みします。この Cookie があるとエッジのシェルを経由せず、Function がページ全体をレンダリングします。Cookie が破棄される環境でもループしないよう、スクリプトは 10 秒以内に再度の読み込みを行いません。

次の場合は再開できません。

- **エッジランタイムのルート**では保留状態なしでレンダリングするため、シェルから再開できません。バンドルには `runtime: "edge"` と記録され、エッジにはシェルの配信が許可されません。再開を要求された Function は `500` と `<route> is on the edge runtime and cannot resume a shell` を返します。
- **ページ遷移以外のドキュメント要求**（上記の手順 6）には Function が全体を返します。

### クローラー

クローラーやリンクプレビューの中には、受け取った HTML だけを読むものがあります。このようなボットには、メタデータをシェルの後にストリーミングするのではなく、`<head>` に含めて返す必要があります。Next.js には対象の一覧（Bingbot、Twitterbot、Slackbot など）があり、[`htmlLimitedBots`](https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots) で置き換えられます。部分的にプリレンダリングされたページでの応答は、ビルドに使う Next.js のバージョンによって異なります。

| Next.js    | 一覧にあるクローラー                                                                                                                 | その他のクローラー            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| 16.2       | Function が全体をレンダリング                                                                                                        | Function が全体をレンダリング |
| 16.3〜16.4 | Function が全体をレンダリング                                                                                                        | ストレージのシェルから配信    |
| 16.5       | ストレージのシェルから配信。保存済みのページにメタデータがない場合（`x-next-prelude-metadata: 0`）だけ Function が全体をレンダリング | ストレージのシェルから配信    |

16.5 の動作になるのは、一覧が 4,096 バイト以下で、エッジが実行できる場合です。それ以外の一覧では、ビルドは 16.3〜16.4 の動作を維持します。エッジが実行できない一覧の場合、エッジはユーザーエージェントを送る訪問者をすべて Function に渡し、Function が一覧で判定します。ビルド時に完成したページは、どのバージョンでも、すべてのクローラーにストレージから配信します。

## ISR とランタイムキャッシュ

`revalidate` を指定したページ、`"use cache"` の結果、キャッシュ対象の `fetch` は、デプロイごとのランタイムキャッシュに保存されます。エッジはページのキャッシュ済み世代があればそれを返します。その世代が古い場合も同じように返し、`x-arkor-regenerate` を付けて Function に再生成を依頼します。

| `x-arkor-regenerate` | 条件                 | Function の処理                                  |
| -------------------- | -------------------- | ------------------------------------------------ |
| `background`         | 古い世代を配信した   | 応答後、`waitUntil` で再生成                     |
| `foreground`         | 有効な世代がない     | レンダリング結果を応答として返し、その後コミット |
| `detached`           | 再開処理のないページ | すぐに応答して `waitUntil` で再生成              |

`x-arkor-cache-scope`、`x-arkor-cache-entry`、`x-arkor-cache-route` は再生成の対象を指定し、`x-arkor-generation` と `x-arkor-generation-seq` は置き換える世代を指定します。Function はエッジのメトリクス用に `x-arkor-cache-outcome` を返します。同じエントリーのリースを同時に保持できる再生成処理は 1 つだけなので、リクエストが集中しても同じページを二重にレンダリングしません。

再生成に失敗すると、有効期限を過ぎていても、ページがすでに持っている世代で応答を続けます。この応答には `Cache-Control: private, no-store` が付きます。再開が不要なページでは `x-nextjs-cache: STALE` も付きます。再生成は後のリクエストでやり直します。

エントリー、世代、タグ、キャッシュホストがない場合の挙動は[キャッシュ](/docs/concepts/caching)で説明します。

## ミドルウェア

`proxy.ts`（または非推奨の `middleware.ts`）は 2 回ビルドされ、`app` Function と専用の `middleware` Function に組み込まれます。専用の Function があると、エッジはアプリ全体を起動せずに、応答を決める**前に**ミドルウェアを実行できます。

リクエストが `middleware.matchers` に一致すると、エッジは `middleware` Function を `x-arkor-middleware: 1` 付きで呼び出します。この Function はミドルウェアだけを実行し、Next.js のミドルウェアの応答をそのまま返します。エッジは応答を次の 3 通りに解釈します。

| 結果             | 判定条件                                                           | エッジの処理                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **応答済み**     | リダイレクトまたは完全なレスポンス                                 | そのまま送信                                                                                                                                                          |
| **続行**         | `x-middleware-next`、または同一オリジンへの `x-middleware-rewrite` | リライトを反映した URL、ミドルウェアが設定したリクエストヘッダー（`x-middleware-override-headers`、`x-middleware-request-*`）、追加するレスポンスヘッダーを使って続行 |
| **外部リライト** | 別のオリジンへの `x-middleware-rewrite`                            | その URL の内容を取得                                                                                                                                                 |

ミドルウェアが設定した Cookie は `x-middleware-set-cookie` でレンダリング処理に渡されるため、`cookies()` からはクライアントが送信した場合と同様に参照できます。ストレージからのシェルなど、エッジが組み立てるレスポンスにミドルウェアから `cache-control`、`connection`、`content-encoding`、`content-length`、`content-type`、`transfer-encoding` を設定することはできません。本文、エンコード、キャッシュはエッジが管理します。

`next.config` のリダイレクトに該当するリクエストは、ミドルウェアを実行せずに Function へ渡します。Next.js がリダイレクトを先に返すためです。0.9.0 までは、ブラウザーでページとして開いた場合にエッジがミドルウェアを実行します。

その後エッジが `app` Function にリクエストを渡す際は、ミドルウェアが二重に動かないように `x-arkor-middleware-done: 1` を送ります。リライトのステータスが 200 以外の場合は `x-arkor-middleware-rewrite-status` で、元の URL は `x-arkor-original-url` で伝えます。エッジがミドルウェアを実行せずにリクエストを渡した場合、`app` Function が自らミドルウェアを実行し、そのために本文を最大 `proxyClientMaxBodySize`（既定で 10 MiB）までバッファリングします。

`middleware` Function は `x-arkor-middleware: 1` がないリクエストにすべて `404` を返します。

### マッチャーの対象になるリクエスト

エッジと Function は `matcher` を同じように解釈し、その解釈は Next.js 自身のサーバーと同じです。リクエストの読み方が複数ある場合は、いずれかの読み方で一致すればマッチャーの対象になります。

- **ロケール。** `i18n` を使うアプリでは、マッチャーのパスはロケールの有無を問わず対象になります。`/members` は `/members` にも `/fr/members` にも一致します。`locale: false` を指定したマッチャーは書いたとおりのパスを対象とし、ロケールのないパスは既定のロケールが付いたパスとしても照合します。`next start` は既定のロケールが付いたパスとしてだけ照合します。そのため `{ source: '/api/:path*', locale: false }` は、ここでは `/api/items` に一致しますが、`next start` では何にも一致しません。:badge[次のリリース]{tone="next"} `next start` と同じく、このようなアプリの `/((?!api).*)` はホームページには一致しません。`/` も並べて指定してください。0.11.0 以前では、`/` には一致しますが、`/fr` には一致しません。
- **大文字と小文字。** :badge[次のリリース]{tone="next"} マッチャーのパスは、書いたとおりの大文字と小文字で照合します。動的ルートも同じです。`/members/:path*` は `/Members/a` に一致せず、`/Members/a` は `/members/[id]` のページにもなりません。`/((?!api).*)` は `/API/keys` に一致します。0.11.0 以前では、`/members/:path*` が `/Members/a` にも一致し、`/members/[id]` のページが応答します。
- **同名の値。** リクエストに同じクエリーキーが複数ある場合、`has` はいずれかの値が一致すれば成立し、`missing` はすべての値が一致した場合にだけキーがあるとみなします。同名の Cookie も同じ扱いです。
- **ページデータ。** Next.js と同様に、マッチャーで何を除外していても、ページの `_next/data` はページと一緒に対象になります。

**ページの閲覧可否を判断する場合。** Next.js は、Proxy を[唯一の防御手段にしない](https://nextjs.org/docs/app/guides/authentication#optimistic-checks-with-proxy-optional)よう案内しています。ページがデータを読む箇所でも確認してください。ミドルウェアで `request.nextUrl.pathname` を比較する場合は、先にデコードしてください。動的セグメントの値は[どのようにエスケープしても](#escapes-in-a-path)一致するため、`/members/%37` は `/members/7` のページになります。0.11.0 以前では小文字への変換も必要です。`/Members/7` も同じページになるためです。

## `_next/data`（Pages Router）

Pages Router のクライアントは `/_next/data/<buildId>/<page>.json` でページの props を要求します。

- `getStaticProps` があるページでは、ビルド時に JSON がプリレンダリング結果として書き出されており、エッジがストレージから返します。
- `getServerSideProps` があるページでは、専用のエントリーポイントを Function がレンダリングします。
- それ以外の `/_next/data` リクエストもすべて Function が処理します。ミドルウェアまたは `i18n` があるアプリでは、上の 2 つも Function が処理します。

ミドルウェアがあると、クライアントはリンク先がどのページになるかを知るために、props を持たないページの props も要求します。Function は `{}` を返し、ページ名を `x-nextjs-matched-path` に入れます。:badge[次のリリース]{tone="next"} 0.11.0 まではこれが `404` になり、該当するリンクごとにブラウザーのコンソールへ表示されます。

`routing.shouldNormalizeNextData` は、ルーティング前に `/_next/data` の URL を Next.js と同様にページ自身のパスへ正規化するかを示します。ホームページの出力名は `/index` で、`/` でも提供します。

## `/_next/image`

`next/image` は指定した設定のままです。`/_next/image` にはエッジがバンドルの `config.images` に従って応答します。許可される `sizes`、`formats`、`qualities`、`remotePatterns`、`localPatterns`、`minimumCacheTTL`、`dangerouslyAllowSVG` が対象です。ローカルの画像はストレージから読み、リモートの画像は取得しに行きます。`images.path` を設定した場合、エッジはそのパスでも応答します。

サイト自身のホスト名を指す絶対 URL も、`remotePatterns` がそのホスト名を許可していれば、ローカルの画像として扱います。エッジは自分自身へリクエストを送らず、URL が指すパスの画像を読みます。画像最適化の URL 自体は画像の取得元にできず、パスで指定しても絶対 URL で指定しても `400` を返します。:badge[次のリリース]{tone="next"}

リモートの画像は、`next start` と同じヘッダー（`User-Agent: node` など）を付けて取得します。訪問者のリクエストの内容は送りません。:badge[次のリリース]{tone="next"}

画像の取得元がリダイレクトを返した場合は、リモートの画像だけでなくローカルの画像でも、リダイレクト先をたどります。Next.js と同じく、`images.maximumRedirects` の回数まで、アプリケーション内のパスにも別のホストにも進み、`localPatterns` と `remotePatterns` は改めて確認しません。取得元がエラーを返した場合は、同じステータスで応答します。:badge[次のリリース]{tone="next"}

**`/_next/image` が 413 を返す場合。** Cloudflare で Upwind が受け付ける元画像の上限は、`images.maximumResponseBody` と **20 MiB**（20,971,520 バイト）の小さいほうです。`deploy.images` が無効でも同じです。:badge[次のリリース]{tone="next"} Node.js での上限は `images.maximumResponseBody` です。`next.config` で変えなければ 50,000,000 バイトです。0.11.0 までは Node.js でも 20 MiB が上限です。元画像を小さくするか、その `Image` に `unoptimized` を指定してブラウザーから元画像を直接取得してください。

**画像を差し替えてすぐに反映したい場合**は、新しい URL を使ってください。:badge[次のリリース]{tone="next"} 通常の最適化画像の有効期間には、`images.minimumCacheTTL` と元画像のキャッシュ期間の大きいほうを使います。元画像の `Cache-Control` は `s-maxage` を優先し、なければ `max-age` を読みます。どちらも上限は 2,147,483,648 秒です。0.10.0 までは `max-age` だけを参照し、この上限はありません。

- **`upwind deploy` では**、`deploy.images` が `true` の場合、エッジが Cloudflare Images で画像を変換します。無効なら元の画像をそのまま返します。TIFF はどちらの場合も、Next.js 16.5.2 と同じく元の画像をそのまま返します。:badge[次のリリース]{tone="next"} アニメーション PNG も元の画像をそのまま返すため、アニメーションは失われません。ただし、アニメーションを示すヘッダーがファイルの先頭 1 KiB より後ろにある場合を除きます。`next.config` の画像設定のうち Cloudflare で効果のないもの（`sharp` 用の `experimental.imgOpt*` と、20 MiB を超える `images.maximumResponseBody`）は、ビルド時に表示します。
- **`upwind preview` では**、`deploy.images` は Miniflare の Images バインディングを使います。同じ幅と形式で Miniflare がエンコードします。
- **`upwind dev` では**、Next.js の開発サーバーが `next dev` と同じように画像を最適化します。
- **独自の `loader` を使う場合**、`config.images` はバンドルに含まれず、処理はローダーが決めます。

## `next/og`

ビルド時にレンダリングできた Open Graph 画像のルートは、ほかのプリレンダリング結果と同様にストレージから配信されます。動的な画像は Function が描画します。アダプターは `next/og` にパッチを当て、エッジ向けビルドの読み込みを、Function の起動時から初めて画像をレンダリングするリクエストまで遅らせます。また、フォールバック用フォントを外部から取得せず Function から読むようにします。WebAssembly は Function のアップロード時に 1 回だけコンパイルされます。

## エッジランタイムのルート

`export const runtime = 'edge'` を指定したルートと `middleware.ts` は、同じ Function 内の `edge.cjs` にビルドされ、`process.env.NEXT_RUNTIME` は `"edge"` に設定されます。各ルートのコードはそのルートへの最初のリクエスト時に評価されます。

- ビルド時に完了したプリレンダリング結果は引き続きストレージから配信されます。
- それ以外はリクエストごとに全体をレンダリングします。シェルや再開処理はありません。
- Next.js のドキュメントどおり、これらのルートでは ISR は使えません。キャッシュ対象の `fetch` では引き続きデプロイのデータキャッシュが使われます。
- Next.js はルートセグメントの `runtime` 設定を `cacheComponents` が有効な場合に拒否します。そのため、エッジルートと Partial Prerendering を同じアプリで併用できません。

これらのルートのページは常に全体が返されるため、ビルド時に警告としてエッジランタイムの全ルートが表示されます。

## Server Actions

`POST` に `Next-Action` が付いていれば必ず `app` Function に届きます。アクションが `updateTag` を呼ぶか、猶予期間なしで `revalidateTag` を呼ぶと、直ちに無効化されます。Function はレスポンスの `x-arkor-invalidated-tags` に該当タグを列挙し、呼び出し元が再読み込みする前にエッジが保持データを破棄できるようにします。8,192 文字を超えると、全タグを示す `*` が入ります。ホストがリビジョンを管理している場合、`x-arkor-invalidated-revision` は無効化を記録したリビジョンを示します。レスポンスを返す前に、ホストが無効化を記録するのを最長 2 秒待ちます。

Next.js は自分のホスト名に対する `fetch()` を使い、アクションがあるページにそのアクションを転送したり、リダイレクト先ページの RSC ペイロードを取得したりします。すべての Function で `global_fetch_strictly_public` フラグが有効なため、この `fetch()` は `next start` と同様にフロントドアを経由してアプリに届きます。取得先のページがさらにリダイレクトする場合、Function がたどるのはアプリ自身のオリジン内だけで、最大 5 回です。別のオリジンにはクライアントが自分で移動します。

## ヘッダー、リダイレクト、リライト

`next.config` の `headers`、`redirects`、`rewrites` を Next.js がコンパイルし、ランタイムが `@next/routing` で処理します。以下の点で `next start` との違いに注意してください。

- **リダイレクト**では、ミドルウェアを実行する前に、Next.js が指定したステータスと `Location` を返します。判定するのはクライアントが要求したパスだけです。そのため、リダイレクトの対象になるパスへミドルウェアからリライトできます。たとえば `/en/about` から `/about` へのリダイレクトがあっても、`/about` を `/en/about` へリライトできます。
- **リライト**先がアプリ内ならそのままたどり、別のオリジンならそのオリジンから内容を取得します。別のオリジンにはリクエストのクエリーも渡します。同じキーでは宛先に書いた値が優先されます。[外部リライトのヘッダー](#headers-on-an-external-rewrite)をご覧ください。
- **内部リライトでクエリーを変更する場合。** :badge[次のリリース]{tone="next"} `/find?from=real` を `/search?from=rule` にリライトすると、RSC 応答の `x-nextjs-rewritten-query` に `from=rule` が入ります。リライト先のクエリーで同じキーを繰り返した場合は、その順序も維持します。0.10.0 までは、このヘッダーが付かず、サーバーが `rule` でレンダリングしてもクライアントが `real` と読み取る場合があります。
- **リライトがクエリーに足す値。** リライト先のパスでルールのパラメーターを使わない場合、ページと API ルートには `next start` と同じく、その値がクエリーで届きます。`/blog/:path*` を `/post` にリライトすると、`/blog/a/b` では `path` が配列 `['a', 'b']` になり、`/blog` では `path` が付きません。Node.js ランタイムのルートハンドラーには、`next start` と同じく届きません。別のオリジン、エッジランタイムのハンドラー、Go のハンドラーには `path=a&path=b` で届きます。:badge[次のリリース]{tone="next"} 0.10.0 と 0.11.0 では `path=a/b` で届き、`/blog` では空の `path` が付きます。`i18n` を使うアプリの App Router のページにも同じ形で届きます。`basePath` か `trailingSlash` を使うアプリでは、リライトが足す値はページと API ルートに届きません。
- **条件。** `has` と `missing` のパターンは、`next start` と同じく値の全体と照合します。`pro` は `pro` に一致し、`trial-pro` には一致しません。空の Cookie は、Cookie がないものとして扱います。0.9.0 までは、値の一部にだけ一致するパターンも成立します。同じクエリーキーが複数あるリクエストでは最初の値を、同名の Cookie が複数ある場合は最後の値を読みます。`next start` が読むのは、クエリーキーの最後の値と Cookie の最初の値です。
- **エンコードされた Cookie。** :badge[次のリリース]{tone="next"} `has` と `missing` は Cookie の値を一度デコードしてから照合します。`city=New%20York` は `value: "New York"` に一致します。`+` はそのまま扱い、不正なエスケープがある場合は値全体を元のまま照合します。0.10.0 までは送信時の値をそのまま照合します。
- **宛先に入る値。** ルールがリクエストから取り出す値（パスの一部や、`has` 条件が示すもの）は、1 つの値のまま宛先に入ります。値に含まれる `&` が別のパラメーターになることはなく、`..` や `//` によってルールの指定と違うパスやホストに移ることもありません。`next start` では、リダイレクトや別のオリジンへのリライトのクエリーで、パス、ヘッダー、Cookie の値に含まれる `&` が別のパラメーターになります。
- **ヘッダールール**は Next.js と同じく、ミドルウェアの実行前にクライアントから届いたままのリクエストに 1 回だけ適用します。エッジがミドルウェアを実行してから渡すリクエストはエッジ自身が判定し（`x-arkor-header-rules-judged`）、Function はどのルールをエッジに任せたかを伝えます。
- **リライト後**のページには、要求されたパスに対するルールのヘッダーが付き、ページ自身のパスに対するルールのヘッダーは付きません。0.9.0 までは、ストレージから配信するページに、ページ自身のパスに対するヘッダーも付くことや、そちらだけが付くことがあります。
- **ヘッダールールが設定する内容。** エッジはドキュメントに一致するヘッダールールを適用します。複数のルールが同じヘッダーを設定すると、最後の値だけが残ります。:badge[次のリリース]{tone="next"} リクエスト時に評価する複数のルールで `Set-Cookie` を設定すると、ルール順に別々のヘッダーで返します。0.10.0 までのビルドや、ビルド時にファイルのヘッダーを保存した古い形式では、最後の値だけが残ります。エッジが自分で決めるのは、`Cache-Control`、`CDN-Cache-Control`、`ETag` と、`Content-Length` のような転送のためのヘッダーだけです。`:authorized` のように `has` 条件がリクエストから取り出す値は、エッジが返すどの応答でも実際の値に置き換わります。0.9.0 までは、エッジが返すドキュメントに付くのは `Content-Security-Policy` や `X-Frame-Options` など決まったヘッダーだけです。また、エッジは値の代わりに `$authorized` という文字列を送ります。
- **`Link` ヘッダー**は、ミドルウェアのものがヘッダールールのものを置き換え、ページ自身のプリロードより前に付きます。
- **静的エクスポート**では Next.js と同様にリライトをたどりません。

### 外部リライトのヘッダー

別のオリジンへリライトすると、そのオリジンの応答が自分のアプリのアドレスから送られます。リライト先とアプリの両方で同じヘッダーを指定すると、リライト先の値が送られます。`Content-Security-Policy` や `X-Frame-Options` などのセキュリティーヘッダーも対象です。`headers()` ルールや `proxy.ts` からのヘッダーは、リライト先が同名のヘッダーを指定しない場合にだけ送られます。Cookie は両方のものを送ります。

`next start` でもリライト先のヘッダーが優先されるため、そこで独自のポリシーのもとで動く外部ページはここでも同じように動きます。ただし、`next start` がアプリ側から送る情報はより少なく、リライト先が Cookie を設定するとアプリの Cookie を除外します。`next.config` で宣言したリライトでは、アプリ側のヘッダーも Cookie も一切送りません。

:::caution[リライト先は信頼できるオリジンに限定してください]
リライト先の HTML は、リライト先が送るポリシーのもとで自分のサイトの一部として実行されます。リライト先がより緩いポリシーを送る場合、自分のサイトの `Content-Security-Policy` では制限できません。
:::

そのようなページにも自分のポリシーを適用したい場合は、ルートハンドラーで対象を取得し、その応答にヘッダーを設定してください。

```ts title="app/partner/route.ts" {6-10}
export async function GET() {
  const target = await fetch('https://partner.example/');

  return new Response(target.body, {
    status: target.status,
    headers: {
      'Content-Type': target.headers.get('Content-Type') ?? 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'",
      'X-Frame-Options': 'DENY',
    },
  });
}
```

上のハンドラーは訪問者の Cookie をリライト先に送らず、リライト先が設定する Cookie も引き継ぎません。ページにセッションが必要なら、`fetch` で `Cookie` ヘッダーを転送し、各 `Set-Cookie` を応答にコピーしてください。例のように新しい `Response` を作ります。`fetch` の結果をそのまま返すとリライト先のヘッダーも引き継がれます。これでアプリ自身の応答になるため、`headers()` ルールや `proxy.ts` の同名ヘッダーがあればハンドラーが設定した値を上書きします。

### 同じゾーンからの取得

`next.config` で宣言したリライトの対象は `app` Function が取得します。`proxy.ts` によるリライトの対象と `/_next/image` のリモート画像は、エッジが取得します。どちらでも `global_fetch_strictly_public` フラグが有効です。そのため対象が同じゾーンの別のホスト名でも、リクエストは訪問者のものと同じくフロントドアを経由し、ゾーンの Workers とセキュリティー機能を通ります。そのホスト名のオリジンに直接届くことはありません。

0.9.0 までのエッジではこのフラグが有効ではありません。同じゾーンから取得するリクエストはホスト名のオリジンに直接届き、そこでルートまたは `workers.dev` の Worker が応答している場合は失敗します。

## パスのエスケープ

URL ではどの文字もエスケープして書けるため、1 つのページのパスには何通りものつづりがあります。Upwind は、Next.js のルーターと同じつづりでページを見つけます。

- **ルート名に直接書かれている部分**は、ブラウザーが書くとおりのつづりでなければ一致しません。`/%64ashboard` は `app/dashboard/page.tsx` のページではなく、`404` になるか、同じ階層にある動的ルートの値になります。エスケープしたスラッシュではセグメントが分かれないため、`/docs/a%2Fb` は `app/docs/a/b/page.tsx` のページではなく、`app/docs/[slug]/page.tsx` の値になります。
- **動的セグメントの値**は、どのようにエスケープしても一致します。`/blog/%6Fne` は `/blog/one` のページです。
- **ファイル**は、`public/` のものも[静的エクスポート](/docs/develop/static-export)のものも、パスのつづりを問わず見つかります。
- **ブラウザーが必ずエスケープする名前**でもページが見つかります。`/caf%C3%A9` は `app/café/page.tsx` のページです。`next start` では `404` になります。

0.9.0 までは、デコードした結果がページのパスになるなら、どのつづりでもページが見つかります。

## `basePath`、`trailingSlash`、`i18n`

これらはバンドルの `config` とルーティングに含まれ、エッジと Function の両方が読みます。

- **`basePath`** の配下に全静的ファイルのパス名が置かれます。ルーティングでは Next.js と同様に取り除いたり戻したりします。エッジは動的ルートのシェルを配信できるかどうかの判定に使います。
- **`trailingSlash`** と **`skipTrailingSlashRedirect`** は末尾のスラッシュに関するリダイレクトを制御します。ルーティングルールとして処理するのでレンダリングは不要です。ミドルウェアやリライトの行き先には、末尾のスラッシュがあってもなくてもかまいません。:badge[次のリリース]{tone="next"} 0.11.0 までは、`trailingSlash` を使うと一部が `404` になります。静的エクスポートでは `trailingSlash` が各ファイルの配信 URL を決めます。
- **`i18n`** のロケール検出とロケールプレフィックスは Next.js と同様にルーティングで処理します。`i18n` を使うビルドでは[ルートゲート](/docs/develop/route-gates)を利用できません。

### `i18n` でロケールが付くもの

Next.js のルーターは、最初のルールを判定する前に、ロケールを含まないすべてのパスの先頭に既定のロケールを付けます。Upwind も同じように判定します。

- **`next.config` のルールとミドルウェアの matcher** は、ページ、`public/` のファイル、API ルートのどれに行き着くパスでも、ロケールを付けたパスと照合します。ルールと matcher には `next build` がロケールを書き加えるため、自分ではロケールなしで書きます。
- **`pages/` のページ**はどのロケールでも見つかります。`/about` は既定のロケールのページです。
- **App Router のページ、Route Handler、API ルート、`public/` のファイル**には固有のロケールがありません。`app/dash/page.tsx` は `/dash` で、`/ja/dash` というページはありません。`redirects`、`headers`、`rewrites` はほかのページと同じように効き、`proxy.ts` や `next.config` のリライト先にもできます。0.9.0 以前では、動的セグメントのない `app/` のページを Function がレンダリングしようとすると `404` になり、エッジが保存しているページには `next.config` のルールが効きません。

`/` を開いた訪問者が別のロケールを好む場合は、何よりも先に応答します。`next.config` のリダイレクトより前で、ミドルウェアも実行しません。好みは `NEXT_LOCALE` Cookie で判定し、なければ `Accept-Language` で判定します。応答はそのロケールのルート、または `i18n.domains` にあるそのロケールのドメインへの `307` です。`localeDetection: false` で無効になります。:badge[次のリリース]{tone="next"} 0.10.0 と 0.11.0 ではミドルウェアを先に実行するため、ミドルウェアが代わりに応答することがあります。0.9.0 までは、`trailingSlash` の設定にかかわらず `/ja/` へリダイレクトするため、そこから `/ja` への 2 回目のリダイレクトが起きます。

Next.js が `404` を返す次の 2 つの場合にも、Upwind は App Router のページを見つけます。

- **すべてのドメイン。** `domains` を使うと、既定のロケールがアプリ全体の既定と異なるドメインでは、Next.js に `/dash` はありません。
- **`proxy.ts` から既定のロケールへのリライト。** 既定のロケールを付けたのがミドルウェアか Next.js 自身かを、Next.js は区別できます。Upwind が読むのはパスだけなので、`/en/dash` と書いたリライトは `app/dash` に届きます。`/shop` と書いたリライトは、既定のロケールの `app/[lang]/shop` に届きます。

`next start` はこのようなページにも応答しますが、Next.js 自身は App Router での `i18n` を非対応と警告します。App Router のアプリ向けに Next.js が案内しているのは、[`[lang]` セグメントを使う方法](https://nextjs.org/docs/app/guides/internationalization)です。

## 複数の Function への分割

アプリが 1 つの Function に収まらない場合や、プロジェクトまたはホストが決めたサイズを超える場合は、ビルド時にアプリのルートを複数の app Function（`app`、`app-2`、…）に分割します。各 Function がルートテーブル全体を持ちます。担当外のルートへのリクエストを受けた Function は、リクエスト本文を読まずに `421 Misdirected Request` を返し、`x-arkor-function` に担当する Function を、`x-arkor-routed` に処理済みのルーティング情報を指定します。エッジは 1 回だけ転送し、2 回目の `421` はたどりません。[大規模なアプリ](/docs/develop/large-apps)をご覧ください。

## 訪問者のアドレス

Cloudflare では、訪問者の IP アドレスがリクエストヘッダー `x-forwarded-for` に入ります。値は Cloudflare のネットワークが確認した 1 つのアドレスです。リクエスト自身がこの名前で送った値は、アプリに届きません。

:badge[次のリリース]{tone="next"} ほかの方法で実行しても、同じ名前のヘッダーで読み取れます。Workers では `cf-connecting-ip` にも同じアドレスが入ります。Cloudflare のガイドや多くのパッケージがこの名前を読むためです。

| アプリの実行場所                                           | `x-forwarded-for`                                     | `cf-connecting-ip` |
| ---------------------------------------------------------- | ----------------------------------------------------- | ------------------ |
| Cloudflare                                                 | 訪問者のアドレス                                      | 同じ値             |
| `upwind preview`                                           | `127.0.0.1`。プレビューはこのマシンにだけ応答するため | 同じ値             |
| `upwind dev`                                               | 接続元のアドレス                                      | なし               |
| [Node.js サーバー](/docs/deploy/node#the-visitors-address) | 接続元のアドレス。プロキシーの背後ではなし            | なし               |

0.11.0 以前では、`cf-connecting-ip` はアプリに届きません。`upwind dev` と `upwind preview` はリクエスト自身が送ったアドレスをそのまま渡し、Node.js サーバーはアドレスを渡しません。

## `x-arkor-*` ヘッダー

エッジと Function の間で使う専用ヘッダーはすべて `x-arkor-` で始まります。ランタイムがアプリにリクエストを渡す前に、またエッジがクライアントにレスポンスを渡す前にこれらを除去します。概要は次のとおりです。

| ヘッダー                                                                                     | 方向                | 内容                                                                                                   |
| -------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------ |
| `x-arkor-middleware`                                                                         | エッジ → middleware | ミドルウェアだけを実行                                                                                 |
| `x-arkor-middleware-done`                                                                    | エッジ → app        | エッジでミドルウェアを実行済み                                                                         |
| `x-arkor-middleware-rewrite-status`                                                          | エッジ → app        | ミドルウェアがリライトに付けたステータス                                                               |
| `x-arkor-original-url`                                                                       | エッジ → app        | リライト前にクライアントが要求した URL                                                                 |
| `x-arkor-prerender`、`x-arkor-prerender-escaped`                                             | エッジ → app        | このプリレンダリング結果のシェルから再開                                                               |
| `x-arkor-resume-state`、`x-arkor-resume-state-length`                                        | エッジ → app        | 再開用の状態が本文に含まれることと、その長さ                                                           |
| `x-arkor-regenerate`                                                                         | エッジ → app        | 再生成の方式（`background`、`foreground`、`detached`）                                                 |
| `x-arkor-cache-scope`、`x-arkor-cache-entry`、`x-arkor-cache-route`、`x-arkor-cache-upgrade` | エッジ → app        | 再生成の対象                                                                                           |
| `x-arkor-generation`、`x-arkor-generation-seq`、`x-arkor-served`                             | エッジ → app        | 再生成で置き換える世代と、エッジが観測した情報                                                         |
| `x-arkor-scope-revision`                                                                     | エッジ → app        | 遅れた Function が同期できるように示すスコープ内のタグの状態                                           |
| `x-arkor-metadata-withheld`                                                                  | エッジ → app        | 保存済みのページにメタデータがなく、閲覧者が一覧のクローラーであることを示し、全体のレンダリングを依頼 |
| `x-arkor-routed`                                                                             | app → エッジ → app  | 転送先を誤ったリクエストで処理済みのルーティング情報                                                   |
| `x-arkor-cache-outcome`                                                                      | app → エッジ        | メトリクス用の再生成結果                                                                               |
| `x-arkor-kept`                                                                               | app → エッジ        | 再生成に失敗したため、期限切れの世代で応答したことを示す                                               |
| `x-arkor-document-asked` :badge[次のリリース]{tone="next"}                                   | エッジ → app        | エッジがページ用の nonce を持っていることを示し、ページの作られ方を尋ねる                              |
| `x-arkor-document-made` :badge[次のリリース]{tone="next"}                                    | app → エッジ        | ページの全体または一部がリクエストより前に保存されたものか、リクエストのためのレンダリングかを示す     |
| `x-arkor-invalidated-tags`、`x-arkor-invalidated-revision`                                   | app → エッジ        | リクエストが即時に無効化したタグ                                                                       |
| `x-arkor-windowed-tags`、`x-arkor-windowed-revision`                                         | app → エッジ        | リクエストが猶予期間付きで無効化したタグ                                                               |
| `x-arkor-function`                                                                           | app → エッジ        | `421` とともに、ルートを持つ Function を指定                                                           |
| `x-arkor-ip-country`                                                                         | エッジ → app        | 閲覧者の国。アプリから読めるように残す                                                                 |

このほかに `x-arkor-capture`、`x-arkor-header-rules-*` ヘッダー、`x-arkor-redirects-judged`、`x-arkor-proxied-answer` があります。[プロトコルリファレンス](/docs/reference/protocol)に全ヘッダーの値とルールを記載しています。

## 関連ページ

::::cards
:::card{title="キャッシュ" href="/docs/concepts/caching"}
エッジが読み込み、Function が書き込むエントリー、世代、タグ。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
エッジが配信に使う `routing`、`prerenders`、`staticFiles`。
:::

:::card{title="プロトコルリファレンス" href="/docs/reference/protocol"}
`x-arkor-*` の全ヘッダーの詳細。
:::

:::card{title="オブザーバビリティー" href="/docs/develop/observability"}
開発時と本番でリクエストの処理内容を確認する方法。
:::
::::
