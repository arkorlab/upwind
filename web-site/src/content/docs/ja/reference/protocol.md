---
title: エッジと Function 間のプロトコル
description: 'ホストのエッジとアプリの Function がやり取りするヘッダー、リクエスト、レスポンスを解説します。リクエストの分類、ミドルウェア、PPR の再開、再生成、キャプチャー、転送先の誤り、エラーからの復旧、マニフェストまで、ホストの実装に必要な仕様をまとめます。'
sidebar: プロトコル
---

デプロイは 2 つの部分で構成されます。**エッジ**はすべてのリクエストを最初に受ける Worker です。ストレージから静的ファイルとプリレンダリング済みのシェルを配信し、可能な場合は先にミドルウェアを実行して、何を後段に渡すかを決めます。**Function** は[アダプター](/docs/reference/adapter)がビルドし、`@stayingupwind/runtime` を実行するアプリ固有の Worker です。このページでは両者間の仕様を説明します。定数は [`packages/core/src/paas/protocol.ts`](https://github.com/arkorlab/upwind/blob/main/packages/core/src/paas/protocol.ts) と [`packages/core/src/request`](https://github.com/arkorlab/upwind/blob/main/packages/core/src/request/constants.ts) にあり、双方がインポートします。まず全体像をつかむには[リクエスト](/docs/concepts/requests)と[キャッシュ](/docs/concepts/caching)をご覧ください。

:::note
以下の名前はすべてプラットフォーム用で、アプリから利用する API ではありません。エッジは、クライアントから送られたヘッダーのうち `x-arkor-`、`x-upwind-`、`x-middleware-`、`x-nextjs-`、`x-next-internal-`、`x-invoke-`、`cf-`、`x-forwarded-` で始まるものをすべて削除します（Next.js の Pages Router が送る `x-middleware-prefetch` は残します）。Next.js 自身のヘッダーである `x-prerender-revalidate`、`x-prerender-revalidate-if-generated`、`x-next-cache-tags`、`x-next-prelude-metadata`、`x-next-resume-state-length`、`x-next-revalidate-tag-token`、`x-next-revalidated-tags` も削除します。それ以外の `x-prerender-*` と `x-next-*` はアプリ独自のヘッダーとして残します。そのうえで `x-forwarded-host`、`x-forwarded-proto` と、[訪問者のアドレス](/docs/concepts/requests#the-visitors-address)を入れた `x-forwarded-for` をエッジ自身が書き込みます。:badge[次のリリース]{tone="next"} 同じアドレスは `cf-connecting-ip` にも入ります。さらにランタイムは、Next.js にリクエストを渡す前に以下のリクエストヘッダーを削除します。
:::

## リクエストヘッダー

エッジから Function に送信します。すべて `PLATFORM_REQUEST_HEADERS` に含まれ、アプリにリクエストが届く前にランタイムが削除します。

| ヘッダー                            | 値                                         | 意味                                                                                                                                                              |
| ----------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-arkor-middleware`                | `1`                                        | ミドルウェアだけを実行し、生の応答を返す。[ミドルウェア](#middleware)を参照                                                                                       |
| `x-arkor-middleware-done`           | `1`                                        | エッジがミドルウェアを実行済み。再実行しない                                                                                                                      |
| `x-arkor-middleware-rewrite-status` | `200` 以外の HTTP ステータス               | ミドルウェアが書き換え時に指定したステータス。ランタイムがリクエスト全体のルーティングを行う場合のみ読み取る                                                      |
| `x-arkor-header-rules-judged`       | `1`                                        | `-done` に併記。クライアントから届いた元のリクエストに対してエッジが `next.config` のヘッダールールを評価済みで、適用もエッジが行う                               |
| `x-arkor-redirects-judged`          | `1`                                        | `-done` に併記。`next.config` のリダイレクトはエッジが判定済みで、書き換え後のパスに対しては判定しない :badge[次のリリース]{tone="next"}                          |
| `x-arkor-original-url`              | 絶対 URL                                   | リクエスト URL が書き換えられた場合の、クライアントが要求した元の URL                                                                                             |
| `x-arkor-prerender`                 | プリレンダリング ID                        | 指定したプリレンダリングを再開し、保留状態で残った部分だけをレンダリング                                                                                          |
| `x-arkor-prerender-escaped`         | エスケープ済みのプリレンダリング ID        | 同上。任意の ID を安全に送れる。[パスの値](#path-values)を参照                                                                                                    |
| `x-arkor-resume-state`              | `body`                                     | 実行時に生成した世代の再開用状態がリクエスト本文に入っている                                                                                                      |
| `x-arkor-resume-state-length`       | 10 進数のバイト数                          | 本文中で再開用状態が占める長さ                                                                                                                                    |
| `x-arkor-regenerate`                | `background` \| `foreground` \| `detached` | リクエストで指定したエントリーを再生成。[再生成](#regeneration)を参照                                                                                             |
| `x-arkor-capture`                   | `1`                                        | 静的にレンダリングし、ページの代わりにレンダリング結果を返す。[キャプチャー](#capture)を参照                                                                      |
| `x-arkor-cache-scope`               | スコープ ID                                | リクエスト対象のキャッシュスコープ                                                                                                                                |
| `x-arkor-cache-entry`               | エントリー ID                              | リクエスト対象のキャッシュエントリー                                                                                                                              |
| `x-arkor-cache-route`               | ルート                                     | エントリーが属するルート（`/blog/[slug]`）                                                                                                                        |
| `x-arkor-cache-route-escaped`       | エスケープ済みのルート                     | 同上。任意のルートを安全に送れる                                                                                                                                  |
| `x-arkor-cache-upgrade`             | `1`                                        | クラス共通のシェルに代えて、個別メンバーの具体的なパス名で再生成                                                                                                  |
| `x-arkor-generation`                | 世代 ID                                    | エッジが配信した世代。再生成時に置き換える元の世代                                                                                                                |
| `x-arkor-generation-seq`            | 10 進数                                    | その世代のシーケンス番号                                                                                                                                          |
| `x-arkor-served`                    | `<generationId>[;colo=<colo>];at=<ms>`     | エッジが再生成をリクエストしたときに観測した情報。`at` は整数のミリ秒で、10 進数字のみ                                                                            |
| `x-arkor-scope-revision`            | `<revision>;<invalidatedAt ms \| ->`       | エッジが最後に把握したスコープ内のタグの状態。遅れている Function は判定前に同期する。整数で指定し、一度も無効化していなければ `-`                                |
| `x-arkor-routed`                    | 不透明な値                                 | 別の Function で実施済みのルーティング。`421` からコピー。[転送先が誤っているリクエスト](#misdirected-requests)を参照                                             |
| `x-arkor-test-clock`                | ミリ秒                                     | テスト用バインディングがある場合のみ。キャッシュハンドラーが使う時刻                                                                                              |
| `x-arkor-metadata-withheld`         | `1`                                        | 保存済みのドキュメントにメタデータがなく（`x-next-prelude-metadata: 0`）、訪問者が `htmlLimitedBots` のクローラーであることを示し、ページ全体のレンダリングを要求 |
| `x-arkor-document-asked`            | `1`                                        | エッジがページ用の nonce を持っていることを示し、ページの作られ方を示すよう求める（`x-arkor-document-made`）:badge[次のリリース]{tone="next"}                     |
| `x-arkor-log-request-id`            | UUID v4、小文字                            | ホストされている Worker へのリクエストに、エッジがサニタイズ後に設定。ログを 1 つのリクエストに関連付ける                                                         |

次のヘッダーはアプリ用にリクエストに残します。

| ヘッダー                  | 値                           | 意味                                                                                                   |
| ------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `x-arkor-ip-country`      | 国コード                     | プラットフォームが判定した訪問者の国（Vercel の `x-vercel-ip-country`）                                |
| `x-middleware-set-cookie` | Cookie                       | `x-arkor-middleware-done` に併記。レンダリング時に読み取れるよう、ミドルウェアが設定した Cookie を渡す |
| `content-security-policy` | `script-src 'nonce-<nonce>'` | `deploy.cspNonce` を使う場合に、Next.js がスクリプトに付ける nonce :badge[次のリリース]{tone="next"}   |

エッジは、プロキシーが付けるヘッダーもアプリが読み取れるように書き込みます。`x-forwarded-for`（訪問者のアドレス）、`x-forwarded-host`、`x-forwarded-proto`、`via` です。リクエストの URL も同じホストとスキームになります。:badge[次のリリース]{tone="next"} スキームは訪問者が使ったもの（`http` または `https`）です。0.11.0 までは常に `https` です。

### パスの値

プリレンダリング ID やルートには、ヘッダーで送信できない文字が含まれる場合があります。送信側は次の 2 つのヘッダーを書き込みます。

- `<name>-escaped` は常に書き込みます。`!`〜`$` と `&`〜`~`（`%` を除く可視 ASCII 文字）の範囲外の文字はすべてパーセントエンコードします。
- `<name>` は値に NUL、CR、LF、U+00FF を超える文字が含まれない場合のみ書き込みます。

読み取り側は `-escaped` を優先し、`decodeURIComponent` でデコードします。デコードできなければそのまま使います。

## レスポンスヘッダー

Function からエッジに送信します。クライアントに応答が届く前にエッジがすべての `x-arkor-*` ヘッダーを削除します。

| ヘッダー                             | 値                                               | 意味                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-arkor-cache-outcome`              | `accepted`、`skipped`、その他の結果種別          | リクエストで要求された再生成の結果。メトリクス用で、再生成を引き受けたことを示すのは `accepted` のみ                                                                                                                                                                                                                                  |
| `x-arkor-kept`                       | `1`                                              | 再生成に失敗したため、有効期限を過ぎた世代で応答したことを示す。ランタイムは `private, no-store` を付け、エッジは自身のヘッダーを適用した後もその指定を維持                                                                                                                                                                           |
| `x-arkor-document-made`              | `stored`、`stored=<bytes>`、`rendered`           | `x-arkor-document-asked` への回答で、ページにだけ付く。`stored` は全体が、`stored=<bytes>` は先頭のバイトがリクエストより前に保存されたもので、そのスクリプトにはエッジが nonce を付ける。`rendered` では Next.js が自身のスクリプトに付けている。ヘッダーがなければ、エッジは nonce を追加しない :badge[次のリリース]{tone="next"}   |
| `x-arkor-invalidated-tags`           | URI エンコードしたタグのカンマ区切り、または `*` | リクエストで即座に無効化したタグ（`updateTag`、猶予期間なしの `revalidateTag`）。エッジは該当するタグの付いたデータの配信を停止する。タグ内の `*` は `%2A` にエスケープ。`*` 単独は全タグを表し、値が 8192 文字を超える場合や孤立サロゲートを含むタグがある場合にも送信                                                               |
| `x-arkor-invalidated-revision`       | 10 進数                                          | タグに併記。ホストがタグを記録した時点のスコープのリビジョン。そのリビジョン以降に書き込んだレコードは変更しない                                                                                                                                                                                                                      |
| `x-arkor-windowed-tags`              | URI エンコードしたタグのカンマ区切り、または `*` | リクエストで猶予期間付きで無効化したタグ（`revalidateTag(tag, profile)`）。書式は `x-arkor-invalidated-tags` と同じ。エッジは該当するタグの付いた手元のレコードを手放すため、次のリクエストは保存済みのレコードを読み、古い内容で応答しながらバックグラウンドで再生成する                                                             |
| `x-arkor-windowed-revision`          | 10 進数                                          | 猶予期間付きのタグに併記。ホストがタグを記録した時点のスコープのリビジョン。そのリビジョン以降に書き込んだレコードは変更しない                                                                                                                                                                                                        |
| `x-arkor-function`                   | Function 名                                      | `421` の場合のみ。[転送先が誤っているリクエスト](#misdirected-requests)を参照                                                                                                                                                                                                                                                         |
| `x-arkor-routed`                     | 不透明な値                                       | `421` の場合に、ルートが別の Function にあると判明するまでに行ったルーティングの結果                                                                                                                                                                                                                                                  |
| `x-arkor-header-rules-left`          | `1`                                              | `x-arkor-header-rules-judged` への応答。ランタイムは先のヘッダールールを一切適用していないため、エッジが評価済みのルールを適用する。これを送らないランタイムでは適用済み                                                                                                                                                              |
| `x-arkor-header-rules-after`         | フィールド名                                     | `-left` に併記。ルーティング時に先のルールより後で設定したレスポンスフィールド。エッジは先のルールやミドルウェアよりこれらを優先する。空でもランタイムが必ず書き込む                                                                                                                                                                  |
| `x-arkor-header-rules-after-cookies` | 10 進数                                          | 後から設定したフィールドが追加する Cookie の数。エッジはこのまとまりの前に既存の Cookie を置く                                                                                                                                                                                                                                        |
| `x-arkor-proxied-answer`             | `1` に続けてフィールド名をカンマ区切りで指定     | `x-arkor-middleware-done` に併記。外部への書き換えで別オリジンから取得した応答であることを示す。列挙する名前はルーティングで追加したフィールドで、それ以外はオリジン自身のもの。エッジはオリジンが指定していない箇所にだけ自身のルールとミドルウェアのヘッダーを適用し、競合時はミドルウェアを優先。Cookie は列挙せず双方のものを送信 |

エッジはデバッグ用に `x-arkor-edge` ヘッダーもクライアントに送ります。後段に渡したリクエストでは値は `passthrough;reason=<reason>` です。フォアグラウンド再生成（`reason=regenerate`）では `;m=`、`;policy=`、`;scope=` を、分割デプロイへの検証済みリクエストでは `;fn=<Function>` を追加します。`x-arkor-edge-validated: 1` は検証リクエスト（`x-arkor-validation`、エッジが削除）が受理されたことを示します。

## リクエストの分類

エッジは `@stayingupwind/core/request` の `classifyRequest({ method, url, headers, manifest, deployment })` で各リクエストを分類します。分類結果によって、ストレージから配信するか Function に渡すかが決まります。

| 分類                        | 配信元                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------- |
| `static-file`               | ストレージ。マニフェストが内容に基づいて管理するファイル                               |
| `immutable-asset-candidate` | 存在すればストレージ。コンテンツハッシュまたはビルド ID 付きの `/_next/static/`        |
| `document`                  | エッジ。プリレンダリング済みシェルを返し、残りは[再開処理](#ppr-resume)で配信          |
| `segment-prefetch`          | エッジ。保存されていればルートのセグメントを使用                                       |
| `rsc-payload`               | エッジ。ビルド結果またはキャッシュした世代を使用                                       |
| `pages-data`                | エッジ。ビルドで props を書き出したページが対象                                        |
| `rsc`                       | Function                                                                               |
| `action`                    | Function（`next-action` 付きの `POST`）                                                |
| `route-body`                | エッジ。HTML 以外の完全な本文を持つ信頼済みキャッシュレコードを使用                    |
| `static-page`               | エッジ。バージョン付きの証明があり、完全一致する Pages Router の静的ドキュメントが対象 |
| `pages-fallback`            | エッジ。Pages Router の `fallback: true` のメンバーが対象                              |
| `passthrough`               | Function。理由を添えてリクエスト全体を渡す                                             |

以下の順で確認し、最初に判定が確定した結果を使います。

:::steps
1. **マニフェストの静的ファイル。** `GET` または `HEAD` が対象です。`dpl` クエリーの値が複数あるか一致しなければ `dpl-mismatch` です。
2. **メソッド。** `next-action` 付きの `POST` は `action` です。それ以外で `GET`、`HEAD` のどちらでもなければ `method` です。
3. **`service-worker` または `range` ヘッダー。** それぞれ `service-worker`、`range` です。
4. **Pages Router のフォールバックと `_next/data`** のリクエストを判定します。
5. **パス。** `/.well-known/` は `well-known` です。`/_next/static/` は名前がハッシュ化されていれば `immutable-asset-candidate`、それ以外は `next-internal` です。その他の `/_next/` は `next-internal` です。
6. **ルーターのヘッダー。** セグメントのプリフェッチを伴わない `rsc: 1` は `rsc` です（エッジが応答できれば `rsc-payload`）。`next-router-state-tree`、`next-router-prefetch`、`next-router-segment-prefetch` のいずれかがあり `rsc: 1` がない場合や、`next-action` がある場合は `router-header` です。
7. **ルート本文と静的ページ。** それぞれ固有のバイパス条件を確認します。
8. ドキュメントのリクエストに**内部ヘッダー**があれば `internal-header` です。
9. **配信先の固定。** バイパス用 Cookie（`__prerender_bypass`、`__next_preview_data`、`next-instant-navigation-testing`、`__arkor_edge_bypass`）は `bypass-cookie`、別のデプロイの `__vdpl` Cookie は `vdpl-mismatch` です。バイパス用クエリー（`__nextDataReq`、`__prerender_bypass`、`nxtP` または `nxtI` で始まるキー、`rsc: 1` を伴わない `_rsc`）は `bypass-query` です。別のデプロイの `dpl` またはルーターの `x-deployment-id` は `dpl-mismatch` です。
10. **ナビゲーションのヒント。** `sec-fetch-dest` が `document` 以外なら `sec-fetch-dest`、`sec-fetch-mode` が `navigate` 以外なら `sec-fetch-mode`、`accept` に HTML がなければ `accept` です。クローラーの取得とリソースのプリフェッチは `accept` だけで判定します。
11. **マニフェストがない**場合は `no-manifest`、**パスに `//` がある**場合は `repeated-slash` です。
12. **セグメントのプリフェッチ**は `segment-prefetch` で、ビルドでルートを確認できていればルートを添えます。
13. **ボット。** `htmlLimitedBots` の一覧にあるクローラーは `bot` です。Next.js 16.2 のビルドでは、すべてのクローラーが `bot` になります。エッジが実行できない一覧の場合、ユーザーエージェントを送る訪問者はすべて `html-limited-bots` となり、Function が一覧で判定します。ビルド時に完成したページは、この理由で Function に渡すことはありません。マニフェストに `htmlLimitedBotPrerenders` があれば（Next.js 16.5）、ここでは一覧を調べず、メタデータのない保存済みドキュメントを配信する場合にだけ後で調べます。[クローラー](/docs/concepts/requests#crawlers)を参照してください。
14. **ビルドで確認済みのルート**なら `document`、そうでなければ `route-not-proved` です。
:::

パススルーの理由は `method`、`service-worker`、`range`、`well-known`、`next-internal`、`router-header`、`internal-header`、`bot`、`html-limited-bots`、`bypass-cookie`、`vdpl-mismatch`、`bypass-query`、`dpl-mismatch`、`sec-fetch-dest`、`sec-fetch-mode`、`accept`、`no-manifest`、`repeated-slash`、`route-not-proved`、`route-body-bypass`、`static-page-bypass` です。型には `cookie` もありますが、分類処理がこれを返すことはありません。ルートのパス名は最大 2048 文字です。

## ミドルウェア

エッジ自身が配信するリクエストがマニフェストのミドルウェアのマッチャーに一致する場合、エッジはミドルウェア用 Function で先にミドルウェアを実行します。ホストが定めた CPU 時間、サブリクエスト数、タイムアウトの制限内で実行します。デプロイ内の全 Function が `x-arkor-middleware: 1` に応答するため、ファイルや画像などエッジだけが配信できる対象でミドルウェア用 Function が失敗した場合は、アプリ用 Function にミドルウェアの実行を依頼します。

**リクエスト。** クライアントのメソッドと URL を使い、通常の上流向けリクエストと同様にヘッダーを転送し、`x-arkor-middleware: 1` を追加します。`redirect: 'manual'` を指定し、本文は付けません。

**応答。** ランタイムはミドルウェアだけを実行し、生のレスポンスを返します。

| ミドルウェアの動作                                | ランタイムの応答                                                                                                                                                      |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 何も返さない                                      | `x-middleware-next: 1` 付きの `200`                                                                                                                                   |
| 本文なしでリダイレクト（`NextResponse.redirect`） | Next.js 自身が使う本文（転送先）を加えたリダイレクト。恒久的なリダイレクトには `Refresh` も追加                                                                       |
| その他                                            | 応答をそのまま返す。`x-middleware-rewrite`、`x-middleware-next`、`x-middleware-override-headers`、`x-middleware-request-<name>`、`set-cookie`、本文があれば本文も含む |

ミドルウェア用 Function はそれ以外のリクエストに対し、本文 `middleware function`、ステータス `404` で応答します。

**ミドルウェア実行後。** エッジは応答を適用します。後段へ渡す場合は、ミドルウェア処理後のリクエスト（書き換え後の URL、変更済みのリクエストヘッダー）に `x-arkor-middleware-done: 1` を付けます。必要に応じて `x-arkor-header-rules-judged`、`x-arkor-redirects-judged`、`x-arkor-middleware-rewrite-status`、`x-arkor-original-url`（書き換え後）、`x-middleware-set-cookie` も付けます。`-done` を受け取った Function はミドルウェアを再実行しません。
**`next.config` のリダイレクトが先です。** :badge[次のリリース]{tone="next"} Next.js はリダイレクトを、クライアントから届いたままのリクエストに対して 1 回だけ判定し、該当すればミドルウェアを実行する前に応答します。そのためエッジは、マニフェストの `reservedRoutes` のうち `beforeMiddleware` が付いたルールに該当するリクエストを、ミドルウェアを実行せずに渡します。それ以外で、ミドルウェアの実行後に渡すリクエストには `x-arkor-redirects-judged: 1` を付けます。これを受け取った Function は、ミドルウェア処理後のパスに対してリダイレクトを判定しません。

## PPR の再開

`document` のプリレンダリング結果に処理を保留したシェルがある場合、エッジはストレージからシェルをストリーミングし、残りを Function に依頼します。

| 世代の種類     | リクエスト                                                                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルド時に生成 | クライアントの URL に `GET`。サニタイズ済みのヘッダー、`next-resume: 1`、プリレンダリングを指定する `x-arkor-prerender` と `-escaped`、書き換え後なら `x-arkor-original-url` を付ける                |
| 実行時に生成   | `POST` で本文に再開用状態を入れ、`content-type: application/octet-stream`、`next-resume: 1`、`x-arkor-resume-state: body`、`x-arkor-resume-state-length`、`x-arkor-cache-route`、`-escaped` を付ける |

エッジはシェルの後に Function のストリームをつなげます。エッジランタイムのルートは再開せず、常に全体をレンダリングします。

**シェルの送信後に続きの処理が失敗すると**、エッジは `<!--arkor-edge:recovery-->` とスクリプトを追加します。スクリプトは Cookie `__arkor_edge_bypass` を設定し、`sessionStorage` で繰り返しを防ぎながらページを 1 回だけ再読み込みします。バイパス用 Cookie により次のリクエストは `passthrough` となり、Function が全体をレンダリングします。

## 再生成

エッジは `x-arkor-regenerate` に加えて `x-arkor-cache-route`（および `-escaped`）、`x-arkor-cache-entry`、`x-arkor-generation`、`x-arkor-generation-seq`、`x-arkor-served` を付け、保存済みの世代の再生成を Function に依頼します。クラス全体ではなく個別のメンバーをレンダリングするときは `x-arkor-cache-upgrade: 1` も付けます。

| モード       | エッジが使う条件         | ランタイムの処理                                                                                                        |
| ------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `background` | 古くなった世代を配信した | リクエストに応答後、`waitUntil` 内で再生成                                                                              |
| `foreground` | 有効な世代がない         | レンダリング結果を応答として返し、その後コミット。できなければ全体の処理に切り替える                                    |
| `detached`   | 再開処理のないページ     | `x-arkor-cache-outcome: accepted`（スケジュール済み）または `skipped` 付きで直ちに `202` を返し、`waitUntil` 内で再生成 |

フォアグラウンドの再生成が失敗し（レンダリングで例外が発生するか、サーバーエラーになった場合）、エントリーに期限切れの世代が残っていれば、ランタイムはその世代に `x-arkor-kept: 1` を付けて返します。失敗したレンダリングの結果は公開しません。

## キャプチャー

ページ自身のパスへの `GET`（クエリーは無視）に `x-arkor-capture: 1` を付け、`x-arkor-cache-route` でルートを指定すると、Function は再生成時と同様にレンダリングし、ページの代わりにレンダリング結果を返します。リース、アップロード、レコード、データキャッシュの値、無効化のいずれも残しません。

応答の形式は `application/vnd.upwind.capture+json` です。

```ts
interface CaptureAnswer {
  v: 1;
  status: number;
  headers: Record<string, string>; // シェルで再送できるヘッダー名（小文字）
  html: string;
  postponed: string | null; // 再開用の状態（ある場合）
  rsc: string | null;
  segments: [key: string, base64: string][];
  cacheControl: { revalidate: number | false; expire: number | null };
}
```

キャプチャーできないリクエストには、プレーンテキスト 1 行を添えて `422` を返します。`GET` 以外、対象ルートに App Router ページがない場合、動的に応答したページ、レンダリング結果が 2xx 以外の場合が該当します。出力が配信レコードの容量を超える場合は `413` を返します。

## 転送先が誤っているリクエスト

アプリ用 Function が分割されたデプロイ（`functions.split`）では、ホストがリクエストのルートを持つ Function を選びます。マニフェストの `functionFor` がテーブルから結果を返し、先頭の Function の場合は `undefined` を返します。

担当していないルートへのリクエストを受けた Function は次の応答を返します。

- ステータス `421`
- `x-arkor-function` に対象ルートを持つ Function の名前
- `x-arkor-routed` に担当外とわかるまでのルーティング結果
- 読み取っていない元のリクエスト本文

ホストは `421` の本文をそのまま使い、`x-arkor-routed` をコピーして、指定された Function に**一度だけ**リクエストを転送します。このヘッダーを付けるときは、ホストが保持していた元の本文のコピーを使わないでください。アップロードは、すべて届いたかどうかを次の Function が判断できる形式になっています。:badge[次のリリース]{tone="next"} 2 回目の `421` には従いません。`x-arkor-function` のない `421` はアプリ自身の応答なのでそのまま返します。キャプチャー時は、転送先の誤りを示す応答が保存されないように印も付けます。

## ランタイムのルーティング手順

ルーティングの前にランタイムがクエリーキー `nxtP…` と `nxtI…` を削除し、`x-arkor-scope-revision` に同期します。次に以下の順で処理します。

| 手順 | 条件                                                    | 処理                                                                                                  |
| ---- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1    | `x-arkor-middleware: 1`                                 | ミドルウェアのみ実行                                                                                  |
| 2    | ミドルウェア用 Function である                          | `404 middleware function`                                                                             |
| 3    | WebSocket アップグレード                                | 全体を処理                                                                                            |
| 4    | ルートが別の Function にある                            | `421`（[前述](#misdirected-requests)）                                                                |
| 5    | `x-arkor-capture: 1`                                    | キャプチャー                                                                                          |
| 6    | `x-arkor-regenerate: detached`                          | 独立した再生成                                                                                        |
| 7    | `x-arkor-regenerate: foreground`                        | フォアグラウンドで再生成                                                                              |
| 8    | プリレンダリング ID または `x-arkor-resume-state: body` | 再開                                                                                                  |
| 9    | その他                                                  | 全体を処理。ルーティング、ミドルウェア（未実行なら）、レンダリング。`background` の再生成もここで実行 |

## エラー

| 状況                             | 動作                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| シェルの送信後に続きの処理が失敗 | 復旧用のマーカーとスクリプトを付加し、`__arkor_edge_bypass` で 1 回再読み込み          |
| Function が `421` を 2 回返した  | 2 回目の応答をそのまま返す                                                             |
| マニフェストを読み取れない       | すべて `passthrough`（`no-manifest`）。ルートゲートがあれば全リクエストに `503` を返す |
| ルートゲートに接続できない       | `503` を返し、保存済みの応答は使わない                                                 |
| キャプチャーできない             | `422` または `413` とプレーンテキストの理由                                            |

## Function の環境

ホストが各アプリ用 Function にバインドするものと、そこからランタイムが公開するものは次のとおりです。

| バインディング                                            | 種類           | 用途                                                                                                                                                                                                                                      |
| --------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARKOR_CACHE`, `ARKOR_CACHE_READ`                         | サービス       | 書き込み用と読み取り用のキャッシュゲートウェイ（オリジンは `https://cache.upwind.internal`、`https://cache-read.upwind.internal`）                                                                                                        |
| `ARKOR_CACHE_GATEWAY_URL`, `ARKOR_CACHE_READ_GATEWAY_URL` | テキスト       | 同じものを URL で指定                                                                                                                                                                                                                     |
| `ARKOR_CACHE_TOKEN`                                       | シークレット   | スコープのキャッシュトークン                                                                                                                                                                                                              |
| `ARKOR_PREFETCH`                                          | サービス       | blob の読み取り（`https://prefetch.upwind.internal/v1/blobs/<sha256>`）                                                                                                                                                                   |
| `ARKOR_RESOURCES`                                         | テキスト、JSON | `[{ name, type }]`。バインド済みのストレージとサービスを `globalThis[Symbol.for('upwind.resources')]` で `{ version: 1, resources }` としてアプリに公開（[SDK リファレンス](/docs/reference/sdk#where-bindings-come-from)を参照）         |
| `ARKOR_RESOURCE_CHANGES`                                  | サービス       | リソースの変更通知（`ResourceChangesEntrypoint`）                                                                                                                                                                                         |
| `UPWIND_GO_PROXY`                                         | サービス       | Go プロキシーを実行する Function。Go プロキシーがあるデプロイで、ほかの全 Function にバインド（[Go プロキシー](/docs/develop/go-proxy)を参照）                                                                                            |
| `UPWIND_PYTHON`                                           | サービス       | デプロイの [Python Functions](/docs/develop/runtimes#python-functions) を実行するサーバー。先頭のアプリ用 Function だけにバインド。この Function は `encodeURI` と同じ方法でエンコードしたルートのパス名を `x-upwind-python-entry` で送る |
| `ARKOR_RUNTIME`                                           | テキスト       | `workerd`                                                                                                                                                                                                                                 |
| `NEXT_DEPLOYMENT_ID`                                      | テキスト       | デプロイ ID                                                                                                                                                                                                                               |
| `NEXT_PRIVATE_RESPONSE_CACHE_TTL`                         | テキスト       | `1`                                                                                                                                                                                                                                       |

Node.js の Function は 1 つの変数 `ARKOR_NODE_RUNTIME` で設定します。ランタイムはこれを基にプロセスの環境に各項目を追加します。`ARKOR_RUNTIME` は `node-container`、`ARKOR_RESOURCES` にはサービスだけを列挙します。キャッシュ、プリフェッチ、`ARKOR_MONITOR`、`ARKOR_MONITOR_TOKEN`、`ARKOR_OIDC` は対応する機能が設定にある場合に追加されます（そのとき `ARKOR_CACHE_TOKEN` の値は `delegated` です）。

`UPWIND_PYTHON` へのリクエストのうち、長さのわからないアップロードには `x-upwind-python-body: chunked` も付きます。Function 自身がアップロードをチャンクに分け、HTTP のチャンクの中に入れて送ったことを示し、サーバーが元に戻します。ホストはこのヘッダーと本文をそのまま渡します。:badge[次のリリース]{tone="next"}

Function のモジュールは `arkor:app`、`arkor:edge`、`arkor:wasm`、`arkor:cache-host` です。ビルド時に `__ARKOR_FUNCTION_KIND__`（`'app'`、`'middleware'`、`'workflow'` のいずれか）、`__ARKOR_FUNCTION_NAME__`、`__ARKOR_WORKFLOW_SDK__`（デプロイ内のいずれかの Function に Workflow SDK が含まれるかどうか）、`__ARKOR_BUNDLE_ROOT__`、`__UPWIND_GO_ROUTES__`、`__UPWIND_GO_PROXY__`、`__UPWIND_PYTHON_ROUTES__`、`__UPWIND_RUST_STATUS_FILES__` を定義します。各 Function の互換性日付は `2026-09-15`、フラグは `nodejs_compat` と `global_fetch_strictly_public`、および `fetch_redirect_error` と `enable_request_signal` :badge[次のリリース]{tone="next"} です。Go プロキシーがあれば `request_signal_passthrough` を追加します。0.11.0 以前では、Go ルートか Go プロキシーがある場合にだけ `enable_request_signal` を追加します。

## マニフェスト

エッジはデプロイごとに、バンドルから生成されたプロジェクトマニフェストを読み込みます。以下の `schemaVersion` すべてに対応します。

| バージョン                           | 追加内容                                  | 書き出す条件 |
| ------------------------------------ | ----------------------------------------- | ------------ |
| 3, 4                                 | 以前の形式                                | —            |
| 5                                    | `routerReferences`                        | —            |
| 6                                    | 共有の `tables`                           | デフォルト   |
| 7                                    | リクエスト URL を使った静的ファイルのキー | 必要時       |
| 8                                    | 対応する Pages メンバーと読み込み用クラス | 必要時       |
| 9                                    | コンパクトなテーブル                      | 必要時       |
| 10                                   | 完全一致のルーティング                    | 必要時       |
| 11 :badge[次のリリース]{tone="next"} | `i18n` があるアプリの `localeRouting`     | 必要時       |

エッジがルーティングに使うフィールドには `middleware`、`dynamicRoutes`、`trailingSlash`、`reservedRoutes`、`exactPathnames`、`exactFunctions`、`filesystemPages`、`headerRules`、`foldedHeaderRules`、`headersAsRendered` :badge[次のリリース]{tone="next"}、`localeRouting` :badge[次のリリース]{tone="next"}、`routerReferences`、`routesAsWritten` :badge[次のリリース]{tone="next"}、`images`、`htmlLimitedBots`、`htmlLimitedBotPrerenders`、`crawlersStreamed`、`staticFile*` の各設定、`spelledPrefix`、`pagesDataPrefix`、`pagesDataBasePath`、`rootRewriteHint`、`documentRewriteHint`、`documentRewriteHints`、`gates`、`gatedPathnames` があります。スキーマは `@stayingupwind/core/manifest` です。

専用のバージョンがないフィールドは、エッジが読まなくてもかまいません。:badge[次のリリース]{tone="next"} `headersAsRendered` は、ページのエントリーに記録したヘッダーがレンダリングで設定したものだけであることを示します。`next.config` のルールはすべて、要求されたパスに対して判定します。`routesAsWritten` は、デプロイの Function が `next start` と同じく、パスを書かれたとおりに読み、マッチャーと動的ルートの大文字と小文字を区別することを示します。

:badge[次のリリース]{tone="next"} **`i18n` のあるアプリを受け取る前に、エッジを更新してください。** バージョン 11 を知らないエッジは、そのマニフェストを読みません。すべてのリクエストを Function に渡しますが、Function は `/_next/static/` 以下のファイルを持っていません。`upwind deploy` は、デプロイごとにエッジも更新します。

`i18n` を使うアプリでは、`reservedRoutes` と `headerRules` のルールをリクエストされたパスそのものとは照合しません。Next.js のルーターは、ロケールを含まないパスの前に既定ロケール（ドメインに固有のものがあればそのロケール）を付けます。`next.config` のルールはこのパスと照合します。`internal` が付いたルールは `next build` 自身が書いたもので、そのロケールを外したパスと照合します。:badge[次のリリース]{tone="next"} この処理に必要なロケール、ドメイン、ベースパスは `localeRouting` に入ります。`detectsLocale` があれば、ロケールを含まない `/` へのリクエストを、訪問者が優先するロケールへリダイレクトすることがあります。エッジはそのリクエストを、middleware を実行せずに Function へ渡します。0.10.0 と 0.11.0 はロケール、ドメイン、ベースパスを `i18n` として、以前のバージョンのマニフェストに書きます。エッジはどちらも読みます。

### ルートゲートのヘッダー

ビルド時に `UPWIND_ROUTE_GATES` で宣言したルートについて、エッジとホストのゲートサービスの間で使います。名前はすべて `x-upwind-gate` で始まります。訪問者が同じプレフィックスのヘッダーを送ってもゲートには届きません。

| ヘッダー                   | 方向              | 値                | 意味                                                                                                                                                      |
| -------------------------- | ----------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x-upwind-gate-route`      | エッジ → ゲート   | ルート            | ビルドで宣言されたリクエスト先のルート                                                                                                                    |
| `x-upwind-gate-deployment` | エッジ → ゲート   | `dpl_…`           | マニフェストに指定があればそのデプロイ                                                                                                                    |
| `x-upwind-gate-method`     | エッジ → ゲート   | メソッド          | 確認用リクエストで、`GET` / `HEAD` 以外の元のメソッドを示す。確認には本文、`content-*`、検証子、範囲指定のない `GET` を使う                               |
| `x-upwind-gate-accept`     | エッジ → ゲート   | `shell`           | このリクエストにホストがゲートのシェルを配信できることを示す                                                                                              |
| `x-upwind-gate-url`        | エッジ → ゲート   | URL               | ゲート自身のアドレスに接続する場合の訪問者の URL                                                                                                          |
| `x-upwind-gate-capture`    | 双方向            | `1`               | リクエスト時はキャプチャー対象を示す。通過時は `GET` をキャプチャーとして Function に渡す                                                                 |
| `x-upwind-gate`            | ゲート → エッジ   | `pass` \| `shell` | `pass` ならゲートがない場合と同様に配信し、共有キャッシュからは除外。`shell` ならゲートのシェルを配信し Function が続きを処理。その他の応答は訪問者に返す |
| `x-upwind-gate-scope`      | ゲート → エッジ   | `documents`       | 通過時に併記。ゲートが判定するのはドキュメントのみ                                                                                                        |
| `x-arkor-gate-resume`      | エッジ → Function | トークン          | ゲートがシェルと一緒に渡したトークン。続きを処理する再開時に使用                                                                                          |

ゲートは `GATE__<NAME>` としてバインドします（大文字に変換し、`-` は `_` に置換）。ゲート付きデプロイのポインターはバージョン 2 で、`hasGates: true` を含みます。

## この仕様の対象外のヘッダー

以下の `x-arkor-*` は、ランタイムまたはエッジと、ホストのキャッシュゲートウェイやエッジ自身のキャッシュとの間で使用します。アプリにもクライアントにも届きません。

| ヘッダー                                                                                                               | 場所                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `x-arkor-cache-scope`, `x-arkor-artifact-role`, `x-arkor-artifact-encoding`, `x-arkor-sha256`, `x-arkor-fencing-token` | キャッシュゲートウェイへのリクエスト（トークンを URL と照合できるようスコープを再掲） |
| `x-arkor-seq`, `x-arkor-record-revision`                                                                               | Function が Cache API に保持するキャッシュレコードのコピー                            |
| `x-arkor-claimed-at`, `x-arkor-kept-at`, `x-arkor-revision`                                                            | エッジと Function がキャッシュするスコープのリビジョンのコピー                        |
| `x-arkor-image-max-age`, `x-arkor-image-service-failed`                                                                | エッジの画像キャッシュエントリー                                                      |
| `x-arkor-rewrite-<table>-<rule>`                                                                                       | ランタイムが各書き換え先を記録する印。送信前に確定                                    |

## 関連ページ

::::cards
:::card{title="リクエスト" href="/docs/concepts/requests"}
リクエストが処理される流れを解説します。
:::

:::card{title="キャッシュ" href="/docs/concepts/caching"}
世代、再生成、無効化を説明します。
:::

:::card{title="アダプターリファレンス" href="/docs/reference/adapter"}
Function とバンドルをビルドする仕組みです。
:::

:::card{title="ビルド出力" href="/docs/concepts/build-output"}
マニフェストのもとになるバンドルを紹介します。
:::
::::
