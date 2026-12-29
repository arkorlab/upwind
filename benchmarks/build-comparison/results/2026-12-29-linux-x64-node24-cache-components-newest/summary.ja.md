# ビルド比較：Next.js、Upwind、OpenNext、vinext

`src/report.ts` が `results.json` から生成したものです。編集せず、ベンチマークを再実行してください。英語版は [summary.md](summary.md) です。検証が記録した失敗の内容（チェック名と観測値）は、記録された英語のまま載せています。

- 計測期間：2026-12-29T10:52:23.131Z から 2026-12-29T10:54:02.833Z
- Ubuntu 24.04.5 LTS、カーネル 6.18.44-fc-v5796、x64。論理 CPU 4 個（Intel(R) Xeon(R) Processor @ 2.30GHz）、メモリー 15.7 GiB
- Node.js v24.24.0、pnpm 12.18.0。`NODE_OPTIONS` は `--use-openssl-ca --max-old-space-size=8192` で、すべてのビルドが引き継ぎます
- ハーネスのコミット：`ed5488a7911bde98b499708827a47139c7cbc01e`
- 0 ラウンド。順序：ラウンドごとに、各 fixture・各シナリオについて全ターゲットを 1 回ずつビルドし、先頭のターゲットはラウンドごとに 1 つずつずらす
- 時間は、すべての段階を通過した実行だけを対象にした実時間の中央値で、括弧内は範囲です。サイズの単位は KiB と MiB（1024 のべき乗）です。

## ビルドしたもの

| ターゲット | インストールしたもの | バンドラー | ビルド | ローカルでの配信 |
| --- | --- | --- | --- | --- |
| Next.js | `next@16.5.3`, `react@19.3.1`, `react-dom@19.3.1` | Turbopack（Next.js 16 の既定） | `next build` | `next start`（Node.js） |
| Upwind | `next@16.5.3`, `upwind@0.10.0`, `@stayingupwind/adapter@0.10.0`, `react@19.3.1` | `next build` は Turbopack、Function はアダプター内の Rolldown | `upwind build` | `upwind preview`：エッジ、ランタイムキャッシュ、app Function を `workerd`（Miniflare）で実行 |
| OpenNext | `next@16.5.3`, `@opennextjs/cloudflare@1.21.2`, `@opennextjs/aws@4.3.1`, `wrangler@4.177.0`, `react@19.3.1` | `next build` は Turbopack、サーバーのバンドルと Wrangler 自身のバンドルは esbuild | `opennextjs-cloudflare build` のあとに `wrangler deploy --dry-run --outdir .build-comparison-upload` | `opennextjs-cloudflare preview`：ローカルの R2 と D1 にデータを入れてから、`workerd` 上で `wrangler dev` を実行 |
| vinext | `vinext@1.4.9`, `@vinext/cloudflare@1.5.1`, `vite@8.4.6`, `@vitejs/plugin-rsc@0.5.41`, `@cloudflare/vite-plugin@2.2.1`, `cf@1.2.0`, `react@19.3.1` | Vite 8（Rolldown） | `vite build` | `vite preview`：ビルドした Worker を `workerd`（Miniflare）で実行 |

## 各ビルドは動くか

時間を計る前に、各 fixture を各ターゲットで 1 回ずつクリーンビルドし、ローカルで配信して検証しました。

### fixture `cache-components`

| 機能 | Next.js | Upwind | OpenNext | vinext |
| --- | --- | --- | --- | --- |
| シェルが動的な部分より先に届く | 合格 | 合格 | 合格 | 合格 |
| シェルをビルド時にプリレンダリングする | 合格 | 合格 | 合格 | **不合格** |
| 動的コンテンツのストリーミング | 合格 | 合格 | 合格 | 合格 |
| `"use cache"` エントリーの保持 | 合格 | 合格 | 合格 | 合格 |
| `revalidateTag(tag, 'max')`、リクエスト時に読むエントリー | 合格 | 合格 | 合格 | 合格 |
| `revalidateTag(tag, { expire: 0 })`、リクエスト時に読むエントリー | 合格 | 合格 | 合格 | 合格 |
| `revalidateTag(tag, 'max')`、シェル内のエントリー | 合格 | 合格 | **不合格** | 合格 |
| `revalidateTag(tag, { expire: 0 })`、シェル内のエントリー | 合格 | 合格 | **不合格** | 合格 |
| クライアントアセットの読み込み（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| ビルドへのソースの反映（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| Chromium でのハイドレーション（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |

不合格それぞれについて、最初に失敗したチェック（記録された原文）：

- **OpenNext**、`revalidateTag(tag, 'max')`、シェル内のエントリー — the shell entry was replaced after its tag was revalidated: still 16a44e96-fc7e-45bf-bafa-1947085e2f02 after 75 requests over 20122 ms
- **OpenNext**、`revalidateTag(tag, { expire: 0 })`、シェル内のエントリー — the very next document carries a new shell entry: HTTP 500, expected 200
- **vinext**、シェルをビルド時にプリレンダリングする — the cache entry in the shell predates the server: shell entry created at 2026-12-29T10:53:50.224Z, server started at 2026-12-29T10:53:49.255Z

## 各ターゲットに必要だった変更

### Next.js

素の `next build` を、Node.js 上の `next start` で配信します。挙動の基準です。

- `cache-components`：追加・置き換えたファイルはありません。

### Upwind

fixture 自身の `next build` に、Adapter API 上の `@stayingupwind/adapter` を組み合わせ、Cloudflare Workers 向けのデプロイバンドル（`.arkor/`）を書き出します。

- `cache-components`：`package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | 開発依存に `upwind` と `@stayingupwind/adapter` を追加しました。 | CLI と、CLI が `next build` に指定するアダプターです。 |
| 設定 | 両方 | ビルドスクリプトを `next build` から `upwind build` に変更しました。`next.config.mjs` は変更していません。 | `upwind build` は、プロジェクト自身の `next build` にアダプターを指定し、ランタイムキャッシュのホストを渡します。`adapterPath` を指定しただけの素の `next build` が書き出すバンドルにはこのホストがなく、`"use cache"` の読み取りがすべてミスになります。 |

### OpenNext

`@opennextjs/cloudflare`：standalone 出力にした fixture 自身の `next build` を後処理し、Wrangler がバンドルする 1 つの Cloudflare Worker にします。

- `cache-components`：`next.config.mjs` (置き換え), `open-next.config.ts` (追加), `package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え), `public/_headers` (追加), `wrangler.jsonc` (追加)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | `@opennextjs/cloudflare` を追加し、開発依存に `wrangler` を追加しました。 | アダプターと、アダプターがバンドルと配信に使うツールです。 |
| 設定 | 両方 | `open-next.config.ts`、`wrangler.jsonc`、`public/_headers` を追加しました。ビルドスクリプトは `next build` のままで、ビルドコマンドはそれを実行する `opennextjs-cloudflare build` です。 | `opennextjs-cloudflare migrate` が書き出す内容を、パッケージ同梱のテンプレートから再現しました（コマンド自体は Cloudflare へのログインを求めます）。プリレンダー済みの `/` を配信するのは R2 のインクリメンタルキャッシュで、これがないとページはリクエスト時にレンダリングされます。 |
| 設定 | cache-components | `open-next.config.ts` と `wrangler.jsonc` で、R2 のインクリメンタルキャッシュに加えて Durable Object のキューと D1 のタグキャッシュを設定しました。 | 再検証を行うサイト向けに、パッケージのドキュメントが示している構成です。`revalidateTag` にはタグキャッシュが必要です。 |
| 設定 | cache-components | `next.config.mjs` に `experimental.maxPostponedStateSize: '25mb'` を追加しました。OpenNext のドキュメントにある設定ではありません。 | この設定がないと、Next.js 16.5.3 はページの再開用データを 500 MiB の上限で展開するよう `node:zlib` に求めますが、`workerd` は 128 MiB を超える上限を受け付けません。Next.js はデータのみの再開にフォールバックし、動的な部分がドキュメントに届かなくなるため、届くのはシェルだけになります。 |

対応していないもの：

- `cache-components` — `revalidateTag(tag, 'max')`、シェル内のエントリー: プリレンダー済みシェルに含まれる `"use cache"` エントリーのタグを再検証しても、シェルは置き換わりません。シェルを再生成するリクエストが `workerd` 内でハングし、キャンセルされます。リクエスト時に読むエントリーのタグは機能します。ビルド自体も、Cache Components は Cloudflare ではまだ完全には対応していないと警告します。
- `cache-components` — `revalidateTag(tag, { expire: 0 })`、シェル内のエントリー: 同じ原因で、シェルを古いものとして扱うのではなく失効させると、代わりに返せる古いシェルがないため、ページは 500 を返します。
- `cache-components` — 動的コンテンツのストリーミング: 上記の、ドキュメントにない `maxPostponedStateSize` を設定した場合にだけ合格します。ページの動的な部分を読むほかの機能も同じです。

### vinext

Next.js の API を実装する Vite プラグインです。`@vinext/cloudflare` と `@cloudflare/vite-plugin` が Workers 向けのビルドを書き出します。Next.js 自体はインストールしません。

- `cache-components`：`cloudflare.config.ts` (追加), `package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え), `vite.config.ts` (追加)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | `next` を削除しました。`vinext`、`@vinext/cloudflare`、`react-server-dom-webpack` を追加し、開発依存に `vite`、`@vitejs/plugin-react`、`@vitejs/plugin-rsc`、`@cloudflare/vite-plugin`、`cf` を追加しました。`"type": "module"` も指定しています。 | `vinext init --platform=cloudflare` がインストールするものを、厳密なバージョンに固定しました。vinext は Next.js のインストールを必要とせず、fixture は Next.js があってもなくても同じようにビルドできます。 |
| 設定 | 両方 | `vite.config.ts` と `cloudflare.config.ts` を追加しました。ビルドスクリプトは `vite build` です。 | `vinext init` が生成したものです。Worker のエントリーはパッケージ自身の `vinext/server/fetch-handler` で、Wrangler の設定ファイルは使いません。 |
| 設定 | core | `prerender: { routes: "*" }` と `cache: { cdn: staticAssetsAdapter() }` を指定しました（init のフラグでは `--cdn-cache=static-assets`）。 | vinext は既定では `/` をビルド時ではなく最初のリクエスト時にレンダリングし、プリレンダーだけを有効にしても Workers では配信されません。両方を指定すると、ビルドが `/` をレンダリングし、Worker がその結果を配信します。静的ページのプローブが求めているのはこの挙動です。Static Assets キャッシュは読み取り専用で、実行時には再検証されません。 |
| 設定 | cache-components | `cache: { data: kvDataAdapter() }` と、KV バインディング `VINEXT_KV_CACHE` を指定しました（init のフラグでは `--cdn-cache=data-cache --data-cache=kv`）。 | 既定のデータキャッシュは isolate のメモリーで、ローカルの `workerd` が 1 つの isolate だからこそローカルでは合格します。`"use cache"` のエントリーとタグの永続的な保存先としてドキュメントが示しているのは KV です。 |
| ハーネス | 両方 | `cloudflare()` プラグインのオプションに `inspectorPort: false` を指定しました。 | `vite preview` がインスペクター用のポートも開くのを防ぎます。ビルドの出力は変わりません。 |

対応していないもの：

- `cache-components` — シェルをビルド時にプリレンダリングする: シェルは遅延する部分より先にクライアントへ届きますが、作るのは実行中の Worker です。vinext 1.4.9 は、リクエスト時に決まる部分を含むページのシェルを保存しません。`prerender: { routes: "*" }` を加えてもビルドは `/` を対象外にし、結果は同じです。パッケージの README は、部分的なシェルと再開の動作を既知の未対応項目に挙げています。

## ビルド時間とメモリー

### fixture `cache-components`


フレームワークのビルドとアダプターの処理の切り分け方：


## 各ビルドがホストに置くもの

### fixture `cache-components`

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | Worker なし | — | — | 560.3 KiB（10 ファイル） | 173.2 KiB | 224.2 KiB `.next/static/chunks/0ke_wwew7o9pc.js` (アセット) | 1 |
| Upwind | 4.04 MiB（46 ファイル） | 3.95 MiB | 1.11 MiB | 601.1 KiB（21 ファイル） | 187.9 KiB | 2.02 MiB `app Function: app.cjs` (Worker) | 1 |

以下は参考値です。これらのビルドは上の機能検証で不合格だったため、ここにあるのは「より少ないことしかしないビルド」のサイズで、何とも比較しません：

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OpenNext | 4.91 MiB（1 ファイル） | 4.91 MiB | 1.03 MiB | 624.5 KiB（14 ファイル） | 184.6 KiB | 4.91 MiB `.build-comparison-upload/worker.js` (Worker) | 1 |
| vinext | 1.03 MiB（109 ファイル） | 1.03 MiB | 349.1 KiB | 473.7 KiB（12 ファイル） | 144.5 KiB | 315.9 KiB `.cloudflare/output/v1/workers/default/bundle/ssr/index.js` (Worker) | 1 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：7.39 MiB（133 ファイル）、gzip 後 1.96 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、`upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（edge と agent はデプロイのたびに、ほかの 3 つは内容が変わったときにアップロードされます。5 つともどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：2.56 MiB（41 モジュール、うち JavaScript 2.47 MiB）、gzip 後 752.1 KiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：1.48 MiB（5 モジュール、うち JavaScript 1.48 MiB）、gzip 後 388.3 KiB。
- **OpenNext** — この Worker はミニファイされていません。Wrangler は設定に `minify` の指定があるときだけミニファイし、OpenNext の生成ツールが書く設定にはその指定がありません。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

## 集計に入らなかった実行

事前検証に合格しなかったため、時間計測の対象から外したもの（理由は記録された原文）：

- **OpenNext** の `cache-components` — probes-failed: tag-stale-shell: the shell entry was replaced after its tag was revalidated (still 16a44e96-fc7e-45bf-bafa-1947085e2f02 after 75 requests over 20122 ms); tag-expire-shell: the very next document carries a new shell entry (HTTP 500, expected 200)
- **vinext** の `cache-components` — probes-failed: shell-prerendered: the cache entry in the shell predates the server (shell entry created at 2026-12-29T10:53:50.224Z, server started at 2026-12-29T10:53:49.255Z)

時間を計測した実行はありません。
