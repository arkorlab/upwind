# ビルド比較：Next.js、Upwind、OpenNext、vinext

`src/report.ts` が `results.json` から生成したものです。編集せず、ベンチマークを再実行してください。英語版は [summary.md](summary.md) です。検証が記録した失敗の内容（チェック名と観測値）は、記録された英語のまま載せています。

- 計測期間：2026-12-22T14:21:21.409Z から 2026-12-22T14:49:29.083Z
- Ubuntu 24.04.5 LTS、カーネル 6.18.44-fc-v4990、x64。論理 CPU 4 個（Intel(R) Xeon(R) Processor @ 2.30GHz）、メモリー 15.7 GiB
- Node.js v24.22.3、npm 11.19.1。`NODE_OPTIONS` は `--use-openssl-ca --max-old-space-size=8192` で、すべてのビルドが引き継ぎます
- ハーネスのコミット：`3f1f5c9eb9fc7e2696b474bc7924131c95e58e93`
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

- **OpenNext**、タグによる再検証 — the shell entry was replaced after its tag was revalidated: still 06f22d47-e85c-43a8-a51e-393a27f5d8d9 after 74 requests over 20021 ms
- **vinext**、静的シェルの先着 — the shell is the one the build prerendered (its cache entry predates the server): shell entry created at 2026-12-22T14:24:27.957Z, server started at 2026-12-22T14:24:26.876Z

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
| Next.js | 2.36 s (2.19–2.59) | なし | 0.26 s (0.22–0.31) | 2.62 s (2.41–2.90) | — | 555 MiB (543–596) | 509 MiB (506–524) | 5 回中 5 回 |
| Upwind | 2.06 s (1.95–2.22) | 7.33 s (6.69–8.32) | 0.59 s (0.53–0.65) | 10.10 s (9.34–11.06) | +7.49 s (×3.86) | 1320 MiB (1274–1486) | 1187 MiB (1141–1354) | 5 回中 5 回 |
| OpenNext | 3.13 s (2.64–3.45) | 9.40 s (8.60–9.72) | 切り分け不可 | 12.35 s (11.49–13.15) | +9.73 s (×4.72) | 1228 MiB (1220–1245) | 1085 MiB (1066–1100) | 5 回中 5 回 |
| vinext | 5.91 s (4.89–6.22) | なし | 切り分け不可 | 5.91 s (4.89–6.22) | +3.29 s (×2.26) | 965 MiB (927–1066) | 934 MiB (927–961) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 10.92 s (9.58–11.60) | 1228 MiB (1220–1245) |
| OpenNext | `wrangler deploy --dry-run` | 1.55 s (1.43–1.92) | 472 MiB (461–484) |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.66 s (0.59–0.76) | なし | 0.23 s (0.21–0.26) | 0.90 s (0.80–0.98) | — | 344 MiB (343–348) | 304 MiB (303–305) | 5 回中 5 回 |
| Upwind | 0.77 s (0.68–1.06) | 7.31 s (6.61–9.00) | 0.67 s (0.56–0.85) | 8.99 s (7.94–10.47) | +8.09 s (×10.02) | 1210 MiB (1137–1274) | 1077 MiB (1019–1141) | 5 回中 5 回 |
| OpenNext | 0.89 s (0.83–1.16) | 8.99 s (8.92–9.73) | 切り分け不可 | 9.89 s (9.75–10.89) | +8.99 s (×11.02) | 1229 MiB (1225–1237) | 1085 MiB (1068–1085) | 5 回中 5 回 |
| vinext | 4.83 s (4.05–5.29) | なし | 切り分け不可 | 4.83 s (4.05–5.29) | +3.93 s (×5.38) | 827 MiB (781–850) | 820 MiB (771–827) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 8.31 s (8.12–9.24) | 1229 MiB (1225–1237) |
| OpenNext | `wrangler deploy --dry-run` | 1.65 s (1.52–1.87) | 478 MiB (468–481) |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.68 s (0.58–0.75) | なし | 0.24 s (0.22–0.31) | 0.93 s (0.79–1.01) | — | 363 MiB (360–365) | 323 MiB (323–327) | 5 回中 5 回 |
| Upwind | 0.81 s (0.65–1.16) | 7.75 s (6.29–9.05) | 0.69 s (0.53–0.83) | 9.21 s (7.47–10.93) | +8.28 s (×9.95) | 1217 MiB (1182–1252) | 1086 MiB (1050–1120) | 5 回中 5 回 |
| OpenNext | 0.92 s (0.79–1.05) | 9.12 s (8.09–10.41) | 切り分け不可 | 10.17 s (8.88–11.38) | +9.24 s (×10.98) | 1238 MiB (1236–1257) | 1086 MiB (1084–1105) | 5 回中 5 回 |
| vinext | 4.88 s (4.04–5.05) | なし | 切り分け不可 | 4.88 s (4.04–5.05) | +3.95 s (×5.26) | 827 MiB (811–832) | 798 MiB (793–807) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 8.48 s (7.43–9.73) | 1238 MiB (1236–1257) |
| OpenNext | `wrangler deploy --dry-run` | 1.65 s (1.45–2.04) | 475 MiB (464–482) |

### fixture `cache-components`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 2.88 s (2.38–3.60) | なし | 0.25 s (0.23–0.41) | 3.19 s (2.61–4.01) | — | 564 MiB (538–584) | 494 MiB (474–514) | 5 回中 5 回 |
| Upwind | 2.44 s (2.14–3.00) | 3.10 s (2.64–3.26) | 0.59 s (0.53–0.60) | 6.15 s (5.32–6.84) | +2.95 s (×1.92) | 1277 MiB (1201–1311) | 1145 MiB (1091–1178) | 5 回中 5 回 |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.71 s (0.68–0.88) | なし | 0.25 s (0.23–0.29) | 0.97 s (0.92–1.16) | — | 355 MiB (351–379) | 315 MiB (312–318) | 5 回中 5 回 |
| Upwind | 0.78 s (0.72–1.03) | 2.82 s (2.64–3.09) | 0.56 s (0.55–0.70) | 4.22 s (3.91–4.56) | +3.25 s (×4.37) | 1150 MiB (1114–1193) | 1049 MiB (998–1073) | 5 回中 5 回 |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.76 s (0.63–0.85) | なし | 0.27 s (0.22–0.32) | 1.03 s (0.85–1.13) | — | 373 MiB (372–401) | 337 MiB (335–340) | 5 回中 5 回 |
| Upwind | 0.97 s (0.82–1.13) | 3.41 s (2.71–3.56) | 0.57 s (0.53–0.70) | 4.98 s (4.08–5.31) | +3.95 s (×4.82) | 1192 MiB (1177–1249) | 1071 MiB (1060–1117) | 5 回中 5 回 |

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

- **OpenNext** の `cache-components` — probes-failed: tag-revalidation: the shell entry was replaced after its tag was revalidated (still 06f22d47-e85c-43a8-a51e-393a27f5d8d9 after 74 requests over 20021 ms)
- **vinext** の `cache-components` — probes-failed: static-shell-first: the shell is the one the build prerendered (its cache entry predates the server) (shell entry created at 2026-12-22T14:24:27.957Z, server started at 2026-12-22T14:24:26.876Z)

時間を計測した 90 回の実行は、すべての段階を通過しました。
