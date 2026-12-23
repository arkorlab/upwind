# ビルド比較：Next.js、Upwind、OpenNext、vinext

`src/report.ts` が `results.json` から生成したものです。編集せず、ベンチマークを再実行してください。英語版は [summary.md](summary.md) です。検証が記録した失敗の内容（チェック名と観測値）は、記録された英語のまま載せています。

- 計測期間：2026-12-22T14:53:27.747Z から 2026-12-22T15:16:42.663Z
- Ubuntu 24.04.5 LTS、カーネル 6.18.44-fc-v4990、x64。論理 CPU 4 個（Intel(R) Xeon(R) Processor @ 2.30GHz）、メモリー 15.7 GiB
- Node.js v24.22.3、npm 11.19.1。`NODE_OPTIONS` は `--use-openssl-ca --max-old-space-size=8192` で、すべてのビルドが引き継ぎます
- ハーネスのコミット：`6111e6fc1640251a5b993f42791e6aae57dcd1c8`
- 5 ラウンド。順序：ラウンドごとに、各 fixture・各シナリオについて全ターゲットを 1 回ずつビルドし、先頭のターゲットはラウンドごとに 1 つずつずらす
- 時間は、すべての段階を通過した実行だけを対象にした実時間の中央値で、括弧内は範囲です。サイズの単位は KiB と MiB（1024 のべき乗）です。

## ビルドしたもの

| ターゲット | インストールしたもの | バンドラー | ビルド | ローカルでの配信 |
| --- | --- | --- | --- | --- |
| Next.js | `next@16.5.3`, `react@19.3.1`, `react-dom@19.3.1` | Turbopack（Next.js 16 の既定） | `next build` | `next start`（Node.js） |
| Upwind | `next@16.5.3`, `upwind@0.7.0`, `@stayingupwind/adapter@0.7.0`, `react@19.3.1` | `next build` は Turbopack、Function はアダプター内の Rolldown | `upwind build` | `upwind preview`：エッジ、ランタイムキャッシュ、app Function を `workerd`（Miniflare）で実行 |
| OpenNext | `next@16.5.3`, `@opennextjs/cloudflare@1.21.2`, `@opennextjs/aws@4.3.1`, `wrangler@4.176.1`, `react@19.3.1` | `next build` は Turbopack、サーバーのバンドルと Wrangler 自身のバンドルは esbuild | `opennextjs-cloudflare build` のあとに `wrangler deploy --dry-run --outdir .build-comparison-upload` | `opennextjs-cloudflare preview`：ローカルの R2 と D1 にデータを入れてから、`workerd` 上で `wrangler dev` を実行 |
| vinext | `vinext@1.4.9`, `@vinext/cloudflare@1.5.1`, `vite@8.4.5`, `@vitejs/plugin-rsc@0.5.41`, `@cloudflare/vite-plugin@2.2.1`, `cf@1.2.0`, `react@19.3.1` | Vite 8（Rolldown） | `vite build` | `vite preview`：ビルドした Worker を `workerd`（Miniflare）で実行 |

## 各ビルドは動くか

時間を計る前に、各 fixture を各ターゲットで 1 回ずつクリーンビルドし、ローカルで配信して検証しました。

### fixture `core`

| 機能 | Next.js | Upwind | OpenNext | vinext |
| --- | --- | --- | --- | --- |
| 静的ページ | 合格 | 合格 | 合格 | 合格 |
| Cookie で内容が変わるページ | 合格 | 合格 | 合格 | 合格 |
| 動的 OG 画像 | 合格 | 合格 | 合格 | 合格 |
| クライアントアセットの読み込み（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| ビルドへのソースの反映（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| Chromium でのハイドレーション（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |

### fixture `cache-components`

| 機能 | Next.js | Upwind | OpenNext | vinext |
| --- | --- | --- | --- | --- |
| 静的シェルの先着 | 合格 | 合格 | 合格 | **不合格** |
| 動的コンテンツのストリーミング | 合格 | 合格 | 合格 | 合格 |
| Cache Components（`"use cache"`） | 合格 | 合格 | 合格 | 合格 |
| タグによる再検証 | 合格 | 合格 | **不合格** | 合格 |
| クライアントアセットの読み込み（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| ビルドへのソースの反映（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| Chromium でのハイドレーション（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |

不合格それぞれについて、最初に失敗したチェック（記録された原文）：

- **OpenNext**、タグによる再検証 — the shell entry was replaced after its tag was revalidated: still a14f97c2-b924-454e-a7e0-b1d60c12783c after 74 requests over 20055 ms
- **vinext**、静的シェルの先着 — the shell is the one the build prerendered (its cache entry predates the server): shell entry created at 2026-12-22T14:56:05.700Z, server started at 2026-12-22T14:56:04.362Z

## 各ターゲットに必要だった変更

### Next.js

素の `next build` を、Node.js 上の `next start` で配信します。挙動の基準です。

- `core`：追加・置き換えたファイルはありません。
- `cache-components`：追加・置き換えたファイルはありません。

### Upwind

fixture 自身の `next build` に、Adapter API 上の `@stayingupwind/adapter` を組み合わせ、Cloudflare Workers 向けのデプロイバンドル（`.arkor/`）を書き出します。このチェックアウトではなく、公開済みの 0.7.0 パッケージを使っています。

- `core`：`package-lock.json` (置き換え), `package.json` (置き換え)。
- `cache-components`：`package-lock.json` (置き換え), `package.json` (置き換え)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | 開発依存に `upwind` と `@stayingupwind/adapter` を追加しました。 | CLI と、CLI が `next build` に指定するアダプターです。 |
| 設定 | 両方 | ビルドスクリプトを `next build` から `upwind build` に変更しました。`next.config.mjs` は変更していません。 | `upwind build` は、プロジェクト自身の `next build` にアダプターを指定し、ランタイムキャッシュのホストを渡します。`adapterPath` を指定しただけの素の `next build` が書き出すバンドルにはこのホストがなく、`"use cache"` の読み取りがすべてミスになります。 |

### OpenNext

`@opennextjs/cloudflare`：standalone 出力にした fixture 自身の `next build` を後処理し、Wrangler がバンドルする 1 つの Cloudflare Worker にします。

- `core`：`open-next.config.ts` (追加), `package-lock.json` (置き換え), `package.json` (置き換え), `public/_headers` (追加), `wrangler.jsonc` (追加)。
- `cache-components`：`next.config.mjs` (置き換え), `open-next.config.ts` (追加), `package-lock.json` (置き換え), `package.json` (置き換え), `public/_headers` (追加), `wrangler.jsonc` (追加)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | `@opennextjs/cloudflare` を追加し、開発依存に `wrangler` を追加しました。 | アダプターと、アダプターがバンドルと配信に使うツールです。 |
| 設定 | 両方 | `open-next.config.ts`、`wrangler.jsonc`、`public/_headers` を追加しました。ビルドスクリプトは `next build` のままで、ビルドコマンドはそれを実行する `opennextjs-cloudflare build` です。 | `opennextjs-cloudflare migrate` が書き出す内容を、パッケージ同梱のテンプレートから再現しました（コマンド自体は Cloudflare へのログインを求めます）。プリレンダー済みの `/` を配信するのは R2 のインクリメンタルキャッシュで、これがないとページはリクエスト時にレンダリングされます。 |
| 設定 | cache-components | `open-next.config.ts` と `wrangler.jsonc` で、R2 のインクリメンタルキャッシュに加えて Durable Object のキューと D1 のタグキャッシュを設定しました。 | 再検証を行うサイト向けに、パッケージのドキュメントが示している構成です。`revalidateTag` にはタグキャッシュが必要です。 |
| 設定 | cache-components | `next.config.mjs` に `experimental.maxPostponedStateSize: '25mb'` を追加しました。OpenNext のドキュメントにある設定ではありません。 | この設定がないと、Next.js 16.5.3 はページの再開用データを 500 MiB の上限で展開するよう `node:zlib` に求めますが、`workerd` は 128 MiB を超える上限を受け付けません。Next.js はデータのみの再開にフォールバックし、動的な部分がドキュメントに届かなくなるため、4 つの機能がすべて不合格になります。設定すると 3 つが合格します。 |

対応していないもの：

- `cache-components` — タグによる再検証: プリレンダー済みシェルに含まれる `"use cache"` エントリーのタグを再検証しても、シェルは置き換わりません。シェルを再生成するリクエストが `workerd` 内でハングし、キャンセルされます。リクエスト時に作られるエントリーのタグは機能します。ビルド自体も、Cache Components は Cloudflare ではまだ完全には対応していないと警告します。
- `cache-components` — 静的シェルの先着: 上記の、ドキュメントにない `maxPostponedStateSize` の設定がある場合に限り合格します。ドキュメントどおりの設定だけでは、シェルは配信されますが、動的な部分が続きません。ストリーミングと Cache Components も同じです。

### vinext

Next.js の API を実装する Vite プラグインです。`@vinext/cloudflare` と `@cloudflare/vite-plugin` が Workers 向けのビルドを書き出します。Next.js 自体はインストールしません。

- `core`：`cloudflare.config.ts` (追加), `package-lock.json` (置き換え), `package.json` (置き換え), `vite.config.ts` (追加)。
- `cache-components`：`cloudflare.config.ts` (追加), `package-lock.json` (置き換え), `package.json` (置き換え), `vite.config.ts` (追加)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | `next` を削除しました。`vinext`、`@vinext/cloudflare`、`react-server-dom-webpack` を追加し、開発依存に `vite`、`@vitejs/plugin-react`、`@vitejs/plugin-rsc`、`@cloudflare/vite-plugin`、`cf` を追加しました。`"type": "module"` も指定しています。 | `vinext init --platform=cloudflare` がインストールするものを、厳密なバージョンに固定しました。vinext は Next.js のインストールを必要とせず、fixture は Next.js があってもなくても同じようにビルドできます。 |
| 設定 | 両方 | `vite.config.ts` と `cloudflare.config.ts` を追加しました。ビルドスクリプトは `vite build` です。 | `vinext init` が生成したものです。Worker のエントリーはパッケージ自身の `vinext/server/fetch-handler` で、Wrangler の設定ファイルは使いません。 |
| 設定 | core | `prerender: { routes: "*" }` と `cache: { cdn: staticAssetsAdapter() }` を指定しました（init のフラグでは `--cdn-cache=static-assets`）。 | vinext は既定では `/` をビルド時ではなく最初のリクエスト時にレンダリングし、プリレンダーだけを有効にしても Workers では配信されません。両方を指定すると、ビルドが `/` をレンダリングし、Worker がその結果を配信します。静的ページのプローブが求めているのはこの挙動です。Static Assets キャッシュは読み取り専用で、実行時には再検証されません。 |
| 設定 | cache-components | `cache: { data: kvDataAdapter() }` と、KV バインディング `VINEXT_KV_CACHE` を指定しました（init のフラグでは `--cdn-cache=data-cache --data-cache=kv`）。 | 既定のデータキャッシュは isolate のメモリーで、ローカルの `workerd` が 1 つの isolate だからこそローカルでは合格します。`"use cache"` のエントリーとタグの永続的な保存先としてドキュメントが示しているのは KV です。 |
| ハーネス | 両方 | `cloudflare()` プラグインのオプションに `inspectorPort: false` を指定しました。 | `vite preview` がインスペクター用のポートも開くのを防ぎます。ビルドの出力は変わりません。 |

対応していないもの：

- `cache-components` — 静的シェルの先着: vinext 1.4.9 には Partial Prerendering がありません。リクエスト時に決まる部分を含むページは、リクエストごとに全体がレンダリングされます。シェルは遅延させた部分より先にクライアントへ届きますが、リクエスト時にレンダリングされたもので、その `"use cache"` エントリーはビルドではなく稼働中の Worker が作ります。`prerender` を有効にすると、ビルドは `/` をスキップ（"dynamic"）と記録します。パッケージの README も、Cache Components と部分的なシェルを既知の未対応点に挙げています。

## ビルド時間とメモリー

### fixture `core`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 2.91 s (2.46–3.15) | なし | 0.30 s (0.24–0.33) | 3.24 s (2.72–3.42) | — | 528 MiB (513–575) | 513 MiB (502–519) | 5 回中 5 回 |
| Upwind | 2.48 s (2.19–3.03) | 7.84 s (6.34–8.80) | 0.71 s (0.60–0.88) | 11.11 s (9.42–12.71) | +7.87 s (×3.43) | 1364 MiB (1293–1464) | 1233 MiB (1160–1330) | 5 回中 5 回 |
| OpenNext | 2.96 s (2.68–3.24) | 9.70 s (8.83–10.60) | 切り分け不可 | 12.66 s (11.51–13.83) | +9.42 s (×3.90) | 1235 MiB (1231–1243) | 1085 MiB (1085–1098) | 5 回中 5 回 |
| vinext | 5.40 s (5.29–6.55) | なし | 切り分け不可 | 5.40 s (5.29–6.55) | +2.16 s (×1.67) | 1047 MiB (927–1084) | 944 MiB (927–971) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 10.87 s (9.87–12.03) | 1235 MiB (1231–1243) |
| OpenNext | `wrangler deploy --dry-run` | 1.66 s (1.42–1.80) | 474 MiB (471–485) |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.78 s (0.59–0.87) | なし | 0.28 s (0.25–0.36) | 1.05 s (0.84–1.23) | — | 346 MiB (344–350) | 306 MiB (303–307) | 5 回中 5 回 |
| Upwind | 0.78 s (0.68–0.87) | 7.55 s (6.94–7.74) | 0.74 s (0.62–0.88) | 9.07 s (8.33–9.48) | +8.02 s (×8.66) | 1157 MiB (1118–1293) | 1025 MiB (1013–1160) | 5 回中 5 回 |
| OpenNext | 0.98 s (0.86–1.13) | 9.78 s (9.57–10.82) | 切り分け不可 | 10.86 s (10.43–11.92) | +9.82 s (×10.37) | 1228 MiB (1003–1243) | 1084 MiB (853–1085) | 5 回中 5 回 |
| vinext | 4.32 s (3.95–5.13) | なし | 切り分け不可 | 4.32 s (3.95–5.13) | +3.27 s (×4.12) | 817 MiB (807–925) | 814 MiB (794–891) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 9.14 s (8.49–9.88) | 1228 MiB (1003–1243) |
| OpenNext | `wrangler deploy --dry-run` | 1.73 s (1.59–2.04) | 468 MiB (457–487) |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.63 s (0.60–0.69) | なし | 0.26 s (0.24–0.28) | 0.89 s (0.85–0.95) | — | 365 MiB (361–365) | 324 MiB (323–327) | 5 回中 5 回 |
| Upwind | 0.72 s (0.70–0.91) | 6.82 s (6.48–9.00) | 0.61 s (0.59–0.74) | 8.13 s (7.78–10.65) | +7.24 s (×9.11) | 1203 MiB (1178–1281) | 1070 MiB (1046–1148) | 5 回中 5 回 |
| OpenNext | 0.94 s (0.85–1.69) | 9.67 s (8.45–10.99) | 切り分け不可 | 10.64 s (9.30–12.04) | +9.75 s (×11.92) | 1252 MiB (1223–1261) | 1111 MiB (1085–1112) | 5 回中 5 回 |
| vinext | 5.00 s (4.10–5.68) | なし | 切り分け不可 | 5.00 s (4.10–5.68) | +4.11 s (×5.60) | 825 MiB (794–856) | 790 MiB (787–834) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 8.84 s (7.94–10.08) | 1252 MiB (1223–1261) |
| OpenNext | `wrangler deploy --dry-run` | 1.65 s (1.37–1.96) | 478 MiB (459–486) |

### fixture `cache-components`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 3.09 s (2.88–3.34) | なし | 0.28 s (0.25–0.36) | 3.35 s (3.13–3.64) | — | 540 MiB (535–561) | 487 MiB (473–490) | 5 回中 5 回 |
| Upwind | 2.76 s (2.34–2.91) | 3.26 s (3.00–3.49) | 0.59 s (0.55–0.67) | 6.31 s (6.21–6.97) | +2.97 s (×1.89) | 1249 MiB (1204–1285) | 1133 MiB (1098–1163) | 5 回中 5 回 |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.89 s (0.81–1.00) | なし | 0.26 s (0.24–0.28) | 1.15 s (1.04–1.25) | — | 374 MiB (354–380) | 315 MiB (312–318) | 5 回中 5 回 |
| Upwind | 1.03 s (0.85–1.18) | 3.44 s (3.25–3.70) | 0.66 s (0.58–0.94) | 5.18 s (4.74–5.56) | +4.03 s (×4.50) | 1187 MiB (1136–1204) | 1068 MiB (1023–1079) | 5 回中 5 回 |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.85 s (0.71–0.86) | なし | 0.26 s (0.24–0.36) | 1.09 s (1.00–1.20) | — | 372 MiB (372–375) | 336 MiB (335–339) | 5 回中 5 回 |
| Upwind | 1.07 s (0.87–1.33) | 3.68 s (3.23–3.77) | 0.72 s (0.56–0.74) | 5.52 s (4.82–5.58) | +4.43 s (×5.06) | 1223 MiB (1157–1236) | 1092 MiB (1046–1116) | 5 回中 5 回 |

フレームワークのビルドとアダプターの処理の切り分け方：

- **Next.js** — フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンです。アダプターはありません。「どちらにも属さない時間」は Next.js 自身の CLI の起動です。
- **Upwind** — フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンから `adapter-handle-build-complete` スパンを引いたものです。アダプターの処理はそのスパンで、Next.js がビルドをアダプターに渡し、アダプターが Function をバンドルして `.arkor/` を書き出すまでです。「どちらにも属さない時間」は `upwind` コマンドと Next.js 自身の CLI の起動です。
- **OpenNext** — フレームワークのビルドは、`opennextjs-cloudflare build` が実行する `next build` が書き出す `.next/trace-build` の `next-build` スパンです。アダプターの処理は、このコマンドの残りすべて（前段の設定の読み込み、後段のパッチとバンドル、そのあいだの `npm` と Next.js の CLI の起動。これらは切り分けられません）に、デプロイがアップロードするバンドルを作る `wrangler deploy --dry-run` の全体を加えたものです。
- **vinext** — `vite build` 1 回で、バンドル、プリレンダー、Workers 向け出力の書き出しまでを行います。タイムスタンプを出力せず、アダプターの段階もないため、コマンド全体をフレームワークのビルドとしています。

## 各ビルドがホストに置くもの

### fixture `core`

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | Worker なし | — | — | 559.8 KiB（10 ファイル） | 173.2 KiB | 224.2 KiB `.next/static/chunks/1w998bag4a2ul.js` (アセット) | 16 |
| Upwind | 6.79 MiB（51 ファイル） | 5.04 MiB | 2.07 MiB | 596.2 KiB (596.2 KiB–596.3 KiB)（19 ファイル） | 185.6 KiB | 2.02 MiB `app Function: app.cjs` (Worker) | 16 |
| OpenNext | 6.24 MiB（4 ファイル） | 4.74 MiB | 1.61 MiB | 614.3 KiB（14 ファイル） | 183.9 KiB (183.8 KiB–183.9 KiB) | 4.74 MiB `.build-comparison-upload/worker.js` (Worker) | 16 |
| vinext | 3.28 MiB（137 ファイル） | 1.53 MiB | 1.20 MiB | 483.2 KiB（15 ファイル） | 145.9 KiB | 1.31 MiB `.cloudflare/output/v1/workers/default/bundle/_next/static/media/resvg.kUBXx0UJ.wasm` (Worker) | 16 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：4.26 MiB（144 ファイル）、gzip 後 1.13 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、プロジェクトの初回デプロイ時に `upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（この 5 つはどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：4.17 MiB（46 モジュール、うち JavaScript 2.42 MiB）、gzip 後 1.34 MiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：2.62 MiB（5 モジュール、うち JavaScript 2.62 MiB）、gzip 後 743.3 KiB。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

### fixture `cache-components`

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | Worker なし | — | — | 560.3 KiB（10 ファイル） | 173.2 KiB | 224.2 KiB `.next/static/chunks/3r70-368iukne.js` (アセット) | 16 |
| Upwind | 5.09 MiB（45 ファイル） | 5.00 MiB | 1.44 MiB | 601.0 KiB（21 ファイル） | 187.8 KiB | 1.99 MiB `app Function: app.cjs` (Worker) | 16 |

以下は参考値です。これらのビルドは上の機能検証で不合格だったため、ここにあるのは「より少ないことしかしないビルド」のサイズで、何とも比較しません：

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OpenNext | 4.88 MiB（1 ファイル） | 4.88 MiB | 1.03 MiB | 624.4 KiB（14 ファイル） | 184.6 KiB | 4.88 MiB `.build-comparison-upload/worker.js` (Worker) | 1 |
| vinext | 1.04 MiB（109 ファイル） | 1.04 MiB | 349.9 KiB | 475.9 KiB（12 ファイル） | 145.0 KiB | 317.2 KiB `.cloudflare/output/v1/workers/default/bundle/ssr/index.js` (Worker) | 1 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：7.29 MiB（133 ファイル）、gzip 後 1.96 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、プロジェクトの初回デプロイ時に `upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（この 5 つはどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：2.47 MiB（40 モジュール、うち JavaScript 2.38 MiB）、gzip 後 730.2 KiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：2.62 MiB（5 モジュール、うち JavaScript 2.62 MiB）、gzip 後 743.3 KiB。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

## 集計に入らなかった実行

事前検証に合格しなかったため、時間計測の対象から外したもの（理由は記録された原文）：

- **OpenNext** の `cache-components` — probes-failed: tag-revalidation: the shell entry was replaced after its tag was revalidated (still a14f97c2-b924-454e-a7e0-b1d60c12783c after 74 requests over 20055 ms)
- **vinext** の `cache-components` — probes-failed: static-shell-first: the shell is the one the build prerendered (its cache entry predates the server) (shell entry created at 2026-12-22T14:56:05.700Z, server started at 2026-12-22T14:56:04.362Z)

時間を計測した 90 回の実行は、すべての段階を通過しました。
