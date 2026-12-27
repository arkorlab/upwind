# ビルド比較：Next.js、Upwind、OpenNext、vinext

`src/report.ts` が `results.json` から生成したものです。編集せず、ベンチマークを再実行してください。英語版は [summary.md](summary.md) です。検証が記録した失敗の内容（チェック名と観測値）は、記録された英語のまま載せています。

- 計測期間：2026-12-23T14:32:20.228Z から 2026-12-23T14:58:14.882Z
- Ubuntu 24.04.5 LTS、カーネル 6.18.44-fc-v5705、x64。論理 CPU 4 個（Intel(R) Xeon(R) Processor @ 2.10GHz）、メモリー 15.7 GiB
- Node.js v24.22.3、pnpm 12.18.0。`NODE_OPTIONS` は `--use-openssl-ca --max-old-space-size=8192` で、すべてのビルドが引き継ぎます
- ハーネスのコミット：`540d65a876b59ea36403d2c688e4348aeea0d411`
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
| 静的シェルをビルドが作り、かつ先に届く | 合格 | 合格 | 合格 | **不合格** |
| 動的コンテンツのストリーミング | 合格 | 合格 | 合格 | 合格 |
| `"use cache"` のエントリーの再利用 | 合格 | 合格 | 合格 | 合格 |
| タグの再検証：リクエスト時のデータと静的シェル内のデータの両方 | 合格 | 合格 | **不合格** | 合格 |
| クライアントアセットの読み込み（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| ビルドへのソースの反映（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| Chromium でのハイドレーション（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |

不合格それぞれについて、最初に失敗したチェック（記録された原文）：

- **OpenNext**、タグの再検証：リクエスト時のデータと静的シェル内のデータの両方 — the shell entry was replaced after its tag was revalidated: still bb13e6c6-4bc1-49ef-9604-1a5f2afa4f1a after 74 requests over 20030 ms
- **vinext**、静的シェルをビルドが作り、かつ先に届く — the shell is the one the build prerendered (its cache entry predates the server): shell entry created at 2026-12-23T14:35:14.309Z, server started at 2026-12-23T14:35:13.005Z

## 各ターゲットに必要だった変更

### Next.js

素の `next build` を、Node.js 上の `next start` で配信します。挙動の基準です。

- `core`：追加・置き換えたファイルはありません。
- `cache-components`：追加・置き換えたファイルはありません。

### Upwind

fixture 自身の `next build` に、Adapter API 上の `@stayingupwind/adapter` を組み合わせ、Cloudflare Workers 向けのデプロイバンドル（`.arkor/`）を書き出します。

- `core`：`package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え)。
- `cache-components`：`package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | 開発依存に `upwind` と `@stayingupwind/adapter` を追加しました。 | CLI と、CLI が `next build` に指定するアダプターです。 |
| 設定 | 両方 | ビルドスクリプトを `next build` から `upwind build` に変更しました。`next.config.mjs` は変更していません。 | `upwind build` は、プロジェクト自身の `next build` にアダプターを指定し、ランタイムキャッシュのホストを渡します。`adapterPath` を指定しただけの素の `next build` が書き出すバンドルにはこのホストがなく、`"use cache"` の読み取りがすべてミスになります。 |

### OpenNext

`@opennextjs/cloudflare`：standalone 出力にした fixture 自身の `next build` を後処理し、Wrangler がバンドルする 1 つの Cloudflare Worker にします。

- `core`：`open-next.config.ts` (追加), `package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え), `public/_headers` (追加), `wrangler.jsonc` (追加)。
- `cache-components`：`next.config.mjs` (置き換え), `open-next.config.ts` (追加), `package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え), `public/_headers` (追加), `wrangler.jsonc` (追加)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | `@opennextjs/cloudflare` を追加し、開発依存に `wrangler` を追加しました。 | アダプターと、アダプターがバンドルと配信に使うツールです。 |
| 設定 | 両方 | `open-next.config.ts`、`wrangler.jsonc`、`public/_headers` を追加しました。ビルドスクリプトは `next build` のままで、ビルドコマンドはそれを実行する `opennextjs-cloudflare build` です。 | `opennextjs-cloudflare migrate` が書き出す内容を、パッケージ同梱のテンプレートから再現しました（コマンド自体は Cloudflare へのログインを求めます）。プリレンダー済みの `/` を配信するのは R2 のインクリメンタルキャッシュで、これがないとページはリクエスト時にレンダリングされます。 |
| 設定 | cache-components | `open-next.config.ts` と `wrangler.jsonc` で、R2 のインクリメンタルキャッシュに加えて Durable Object のキューと D1 のタグキャッシュを設定しました。 | 再検証を行うサイト向けに、パッケージのドキュメントが示している構成です。`revalidateTag` にはタグキャッシュが必要です。 |
| 設定 | cache-components | `next.config.mjs` に `experimental.maxPostponedStateSize: '25mb'` を追加しました。OpenNext のドキュメントにある設定ではありません。 | この設定がないと、Next.js 16.5.3 はページの再開用データを 500 MiB の上限で展開するよう `node:zlib` に求めますが、`workerd` は 128 MiB を超える上限を受け付けません。Next.js はデータのみの再開にフォールバックし、動的な部分がドキュメントに届かなくなるため、4 つの機能がすべて不合格になります。設定すると 3 つが合格します。 |

対応していないもの：

- `cache-components` — タグの再検証：リクエスト時のデータと静的シェル内のデータの両方: プリレンダー済みシェルに含まれる `"use cache"` エントリーのタグを再検証しても、シェルは置き換わりません。シェルを再生成するリクエストが `workerd` 内でハングし、キャンセルされます。リクエスト時に作られるエントリーのタグは機能します。ビルド自体も、Cache Components は Cloudflare ではまだ完全には対応していないと警告します。
- `cache-components` — 静的シェルをビルドが作り、かつ先に届く: 上記の、ドキュメントにない `maxPostponedStateSize` の設定がある場合に限り合格します。ドキュメントどおりの設定だけでは、シェルは配信されますが、動的な部分が続きません。ストリーミングと Cache Components も同じです。

### vinext

Next.js の API を実装する Vite プラグインです。`@vinext/cloudflare` と `@cloudflare/vite-plugin` が Workers 向けのビルドを書き出します。Next.js 自体はインストールしません。

- `core`：`cloudflare.config.ts` (追加), `package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え), `vite.config.ts` (追加)。
- `cache-components`：`cloudflare.config.ts` (追加), `package.json` (置き換え), `pnpm-lock.yaml` (置き換え), `pnpm-workspace.yaml` (置き換え), `vite.config.ts` (追加)。

| 種類 | fixture | 変更 | 理由 |
| --- | --- | --- | --- |
| 依存関係 | 両方 | `next` を削除しました。`vinext`、`@vinext/cloudflare`、`react-server-dom-webpack` を追加し、開発依存に `vite`、`@vitejs/plugin-react`、`@vitejs/plugin-rsc`、`@cloudflare/vite-plugin`、`cf` を追加しました。`"type": "module"` も指定しています。 | `vinext init --platform=cloudflare` がインストールするものを、厳密なバージョンに固定しました。vinext は Next.js のインストールを必要とせず、fixture は Next.js があってもなくても同じようにビルドできます。 |
| 設定 | 両方 | `vite.config.ts` と `cloudflare.config.ts` を追加しました。ビルドスクリプトは `vite build` です。 | `vinext init` が生成したものです。Worker のエントリーはパッケージ自身の `vinext/server/fetch-handler` で、Wrangler の設定ファイルは使いません。 |
| 設定 | core | `prerender: { routes: "*" }` と `cache: { cdn: staticAssetsAdapter() }` を指定しました（init のフラグでは `--cdn-cache=static-assets`）。 | vinext は既定では `/` をビルド時ではなく最初のリクエスト時にレンダリングし、プリレンダーだけを有効にしても Workers では配信されません。両方を指定すると、ビルドが `/` をレンダリングし、Worker がその結果を配信します。静的ページのプローブが求めているのはこの挙動です。Static Assets キャッシュは読み取り専用で、実行時には再検証されません。 |
| 設定 | cache-components | `cache: { data: kvDataAdapter() }` と、KV バインディング `VINEXT_KV_CACHE` を指定しました（init のフラグでは `--cdn-cache=data-cache --data-cache=kv`）。 | 既定のデータキャッシュは isolate のメモリーで、ローカルの `workerd` が 1 つの isolate だからこそローカルでは合格します。`"use cache"` のエントリーとタグの永続的な保存先としてドキュメントが示しているのは KV です。 |
| ハーネス | 両方 | `cloudflare()` プラグインのオプションに `inspectorPort: false` を指定しました。 | `vite preview` がインスペクター用のポートも開くのを防ぎます。ビルドの出力は変わりません。 |

対応していないもの：

- `cache-components` — 静的シェルをビルドが作り、かつ先に届く: vinext 1.4.9 には Partial Prerendering がありません。リクエスト時に決まる部分を含むページは、リクエストごとに全体がレンダリングされます。シェルは遅延させた部分より先にクライアントへ届きますが、リクエスト時にレンダリングされたもので、その `"use cache"` エントリーはビルドではなく稼働中の Worker が作ります。`prerender` を有効にすると、ビルドは `/` をスキップ（"dynamic"）と記録します。パッケージの README も、Cache Components と部分的なシェルを既知の未対応点に挙げています。

## ビルド時間とメモリー

### fixture `core`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 2.90 s (2.56–3.33) | なし | 0.37 s (0.31–0.38) | 3.27 s (2.87–3.71) | — | 562 MiB (515–589) | 510 MiB (507–538) | 5 回中 5 回 |
| Upwind | 2.63 s (2.28–3.04) | 8.77 s (7.73–10.24) | 0.74 s (0.69–0.97) | 12.14 s (10.70–14.25) | +8.87 s (×3.71) | 1259 MiB (1241–1428) | 1127 MiB (1110–1296) | 5 回中 5 回 |
| OpenNext | 3.28 s (2.87–3.79) | 11.19 s (10.37–13.55) | 切り分け不可 | 14.47 s (13.24–17.34) | +11.20 s (×4.43) | 1265 MiB (993–1271) | 1117 MiB (828–1118) | 5 回中 5 回 |
| vinext | 6.66 s (5.77–7.56) | なし | 切り分け不可 | 6.66 s (5.77–7.56) | +3.39 s (×2.04) | 1034 MiB (941–1071) | 937 MiB (927–969) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 12.56 s (11.46–14.76) | 1265 MiB (993–1271) |
| OpenNext | `wrangler deploy --dry-run` | 1.91 s (1.78–2.58) | 482 MiB (476–493) |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.94 s (0.79–0.98) | なし | 0.39 s (0.31–0.45) | 1.33 s (1.10–1.43) | — | 352 MiB (350–354) | 305 MiB (304–310) | 5 回中 5 回 |
| Upwind | 1.02 s (0.83–1.16) | 8.83 s (7.87–10.58) | 0.76 s (0.71–0.89) | 10.61 s (9.41–12.64) | +9.27 s (×7.96) | 1185 MiB (1131–1285) | 1053 MiB (1011–1153) | 5 回中 5 回 |
| OpenNext | 1.19 s (1.03–1.35) | 12.03 s (10.40–13.48) | 切り分け不可 | 13.37 s (11.42–14.83) | +12.04 s (×10.03) | 1264 MiB (1202–1289) | 1116 MiB (1057–1121) | 5 回中 5 回 |
| vinext | 5.37 s (4.62–6.11) | なし | 切り分け不可 | 5.37 s (4.62–6.11) | +4.03 s (×4.03) | 842 MiB (819–907) | 830 MiB (785–907) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 11.17 s (9.57–12.40) | 1264 MiB (1202–1289) |
| OpenNext | `wrangler deploy --dry-run` | 2.20 s (1.86–2.44) | 470 MiB (462–484) |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.84 s (0.83–1.05) | なし | 0.37 s (0.32–0.42) | 1.21 s (1.15–1.46) | — | 365 MiB (364–367) | 327 MiB (326–328) | 5 回中 5 回 |
| Upwind | 1.02 s (0.87–1.19) | 9.31 s (7.98–10.62) | 0.77 s (0.67–1.00) | 11.04 s (9.52–12.81) | +9.82 s (×9.10) | 1267 MiB (1169–1285) | 1135 MiB (1040–1152) | 5 回中 5 回 |
| OpenNext | 1.16 s (1.10–1.32) | 11.72 s (10.66–14.41) | 切り分け不可 | 12.88 s (11.76–15.71) | +11.67 s (×10.63) | 1276 MiB (1264–1282) | 1115 MiB (1098–1118) | 5 回中 5 回 |
| vinext | 5.48 s (4.87–6.97) | なし | 切り分け不可 | 5.48 s (4.87–6.97) | +4.26 s (×4.52) | 824 MiB (795–836) | 806 MiB (792–823) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 10.64 s (9.84–13.13) | 1276 MiB (1264–1282) |
| OpenNext | `wrangler deploy --dry-run` | 2.24 s (1.92–2.58) | 476 MiB (471–492) |

### fixture `cache-components`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 3.21 s (3.13–4.08) | なし | 0.36 s (0.33–0.41) | 3.55 s (3.45–4.46) | — | 575 MiB (562–603) | 500 MiB (493–512) | 5 回中 5 回 |
| Upwind | 3.21 s (2.71–3.77) | 3.91 s (3.48–4.35) | 0.80 s (0.68–0.95) | 7.93 s (6.88–8.87) | +4.38 s (×2.23) | 1188 MiB (1167–1243) | 1056 MiB (1053–1110) | 5 回中 5 回 |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 1.06 s (0.91–1.12) | なし | 0.37 s (0.33–0.42) | 1.49 s (1.25–1.51) | — | 357 MiB (354–362) | 317 MiB (316–318) | 5 回中 5 回 |
| Upwind | 1.15 s (0.98–1.31) | 3.94 s (3.44–4.16) | 0.79 s (0.71–0.93) | 5.97 s (5.12–6.17) | +4.48 s (×4.02) | 1166 MiB (1138–1171) | 1036 MiB (1017–1072) | 5 回中 5 回 |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 1.01 s (0.85–1.13) | なし | 0.37 s (0.31–0.39) | 1.40 s (1.15–1.49) | — | 375 MiB (372–377) | 336 MiB (335–339) | 5 回中 5 回 |
| Upwind | 1.24 s (0.92–1.55) | 4.13 s (3.37–4.33) | 0.77 s (0.68–0.86) | 6.14 s (4.96–6.53) | +4.74 s (×4.39) | 1215 MiB (1187–1224) | 1082 MiB (1054–1092) | 5 回中 5 回 |

フレームワークのビルドとアダプターの処理の切り分け方：

- **Next.js** — フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンです。アダプターはありません。「どちらにも属さない時間」は Next.js 自身の CLI の起動です。
- **Upwind** — フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンから `adapter-handle-build-complete` スパンを引いたものです。アダプターの処理はそのスパンで、Next.js がビルドをアダプターに渡し、アダプターが Function をバンドルして `.arkor/` を書き出すまでです。「どちらにも属さない時間」は `upwind` コマンドと Next.js 自身の CLI の起動です。
- **OpenNext** — フレームワークのビルドは、`opennextjs-cloudflare build` が実行する `next build` が書き出す `.next/trace-build` の `next-build` スパンです。アダプターの処理は、このコマンドの残りすべて（前段の設定の読み込み、後段のパッチとバンドル、そのあいだの `pnpm` と Next.js の CLI の起動。これらは切り分けられません）に、デプロイがアップロードするバンドルを作る `wrangler deploy --dry-run` の全体を加えたものです。
- **vinext** — `vite build` 1 回で、バンドル、プリレンダー、Workers 向け出力の書き出しまでを行います。タイムスタンプを出力せず、アダプターの段階もないため、コマンド全体をフレームワークのビルドとしています。

## 各ビルドがホストに置くもの

### fixture `core`

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | Worker なし | — | — | 559.8 KiB（10 ファイル） | 173.2 KiB | 224.1 KiB `.next/static/chunks/0uz31chd3ipy1.js` (アセット) | 16 |
| Upwind | 6.83 MiB（52 ファイル） | 5.06 MiB | 2.08 MiB | 596.4 KiB（19 ファイル） | 185.7 KiB | 2.05 MiB `app Function: app.cjs` (Worker) | 16 |
| OpenNext | 6.28 MiB（4 ファイル） | 4.77 MiB | 1.61 MiB | 614.4 KiB（14 ファイル） | 183.9 KiB | 4.77 MiB `.build-comparison-upload/worker.js` (Worker) | 16 |
| vinext | 3.28 MiB（137 ファイル） | 1.53 MiB | 1.20 MiB | 483.2 KiB（15 ファイル） | 145.9 KiB | 1.31 MiB `.cloudflare/output/v1/workers/default/bundle/_next/static/media/resvg.kUBXx0UJ.wasm` (Worker) | 16 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：4.34 MiB（144 ファイル）、gzip 後 1.13 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、`upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（edge と agent はデプロイのたびに、ほかの 3 つは内容が変わったときにアップロードされます。5 つともどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：4.21 MiB（47 モジュール、うち JavaScript 2.44 MiB）、gzip 後 1.35 MiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：2.62 MiB（5 モジュール、うち JavaScript 2.62 MiB）、gzip 後 743.3 KiB。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

### fixture `cache-components`

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | Worker なし | — | — | 560.3 KiB（10 ファイル） | 173.2 KiB | 224.2 KiB `.next/static/chunks/0ke_wwew7o9pc.js` (アセット) | 16 |
| Upwind | 5.12 MiB（45 ファイル） | 5.03 MiB | 1.44 MiB | 601.1 KiB（21 ファイル） | 187.9 KiB (187.8 KiB–187.9 KiB) | 2.01 MiB `app Function: app.cjs` (Worker) | 16 |

以下は参考値です。これらのビルドは上の機能検証で不合格だったため、ここにあるのは「より少ないことしかしないビルド」のサイズで、何とも比較しません：

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OpenNext | 4.91 MiB（1 ファイル） | 4.91 MiB | 1.03 MiB | 624.5 KiB（14 ファイル） | 184.6 KiB | 4.91 MiB `.build-comparison-upload/worker.js` (Worker) | 1 |
| vinext | 1.04 MiB（109 ファイル） | 1.04 MiB | 350.0 KiB | 475.9 KiB（12 ファイル） | 145.0 KiB | 317.2 KiB `.cloudflare/output/v1/workers/default/bundle/ssr/index.js` (Worker) | 1 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：7.39 MiB（133 ファイル）、gzip 後 1.96 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、`upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（edge と agent はデプロイのたびに、ほかの 3 つは内容が変わったときにアップロードされます。5 つともどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：2.50 MiB（40 モジュール、うち JavaScript 2.41 MiB）、gzip 後 734.8 KiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：2.62 MiB（5 モジュール、うち JavaScript 2.62 MiB）、gzip 後 743.3 KiB。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

## 集計に入らなかった実行

事前検証に合格しなかったため、時間計測の対象から外したもの（理由は記録された原文）：

- **OpenNext** の `cache-components` — probes-failed: tag-revalidation: the shell entry was replaced after its tag was revalidated (still bb13e6c6-4bc1-49ef-9604-1a5f2afa4f1a after 74 requests over 20030 ms)
- **vinext** の `cache-components` — probes-failed: static-shell-first: the shell is the one the build prerendered (its cache entry predates the server) (shell entry created at 2026-12-23T14:35:14.309Z, server started at 2026-12-23T14:35:13.005Z)

時間を計測した 90 回の実行は、すべての段階を通過しました。
