# ビルド比較：Next.js、Upwind、OpenNext、vinext

`src/report.ts` が `results.json` から生成したものです。編集せず、ベンチマークを再実行してください。英語版は [summary.md](summary.md) です。検証が記録した失敗の内容（チェック名と観測値）は、記録された英語のまま載せています。

- 計測期間：2026-12-26T14:59:40.566Z から 2026-12-26T15:14:20.043Z
- Ubuntu 24.04.5 LTS、カーネル 6.18.44-fc-v5705、x64。論理 CPU 4 個（Intel(R) Xeon(R) Processor）、メモリー 15.7 GiB
- Node.js v24.24.0、pnpm 12.18.0。`NODE_OPTIONS` は `--use-openssl-ca --max-old-space-size=8192` で、すべてのビルドが引き継ぎます
- ハーネスのコミット：`44e76f3222a2bc8e400ff5198fab1130209d4f6d`（未コミットの変更あり）
- 5 ラウンド。順序：ラウンドごとに、各 fixture・各シナリオについて全ターゲットを 1 回ずつビルドし、先頭のターゲットはラウンドごとに 1 つずつずらす
- 時間は、すべての段階を通過した実行だけを対象にした実時間の中央値で、括弧内は範囲です。サイズの単位は KiB と MiB（1024 のべき乗）です。

## ビルドしたもの

| ターゲット | インストールしたもの | バンドラー | ビルド | ローカルでの配信 |
| --- | --- | --- | --- | --- |
| Next.js | `next@16.5.3`, `react@19.3.1`, `react-dom@19.3.1` | Turbopack（Next.js 16 の既定） | `next build` | `next start`（Node.js） |
| Upwind | `next@16.5.3`, `upwind@0.9.0`, `@stayingupwind/adapter@0.9.0`, `react@19.3.1` | `next build` は Turbopack、Function はアダプター内の Rolldown | `upwind build` | `upwind preview`：エッジ、ランタイムキャッシュ、app Function を `workerd`（Miniflare）で実行 |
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

- **OpenNext**、タグの再検証：リクエスト時のデータと静的シェル内のデータの両方 — the shell entry was replaced after its tag was revalidated: still 05df4f37-aed4-4bbd-b20f-f400af45aa7c after 75 requests over 20120 ms
- **vinext**、静的シェルをビルドが作り、かつ先に届く — the shell is the one the build prerendered (its cache entry predates the server): shell entry created at 2026-12-26T15:01:35.136Z, server started at 2026-12-26T15:01:34.190Z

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
| Next.js | 1.84 s (1.80–1.93) | なし | 0.20 s (0.20–0.24) | 2.04 s (2.01–2.18) | — | 574 MiB (548–628) | 534 MiB (508–560) | 5 回中 5 回 |
| Upwind | 1.69 s (1.63–1.71) | 0.93 s (0.91–0.94) | 0.28 s (0.27–0.31) | 2.87 s (2.86–2.95) | +0.83 s (×1.41) | 861 MiB (851–927) | 794 MiB (784–860) | 5 回中 5 回 |
| OpenNext | 2.05 s (2.03–2.11) | 6.99 s (6.96–7.09) | 切り分け不可 | 9.05 s (9.02–9.18) | +7.01 s (×4.44) | 1253 MiB (1148–1274) | 1110 MiB (1006–1111) | 5 回中 5 回 |
| vinext | 4.35 s (4.24–4.36) | なし | 切り分け不可 | 4.35 s (4.24–4.36) | +2.32 s (×2.14) | 1069 MiB (1068–1084) | 952 MiB (951–969) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 7.84 s (7.83–7.98) | 1253 MiB (1148–1274) |
| OpenNext | `wrangler deploy --dry-run` | 1.21 s (1.19–1.28) | 468 MiB (457–485) |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.59 s (0.50–0.65) | なし | 0.21 s (0.20–0.24) | 0.79 s (0.70–0.89) | — | 345 MiB (341–348) | 305 MiB (303–306) | 5 回中 5 回 |
| Upwind | 0.62 s (0.56–0.65) | 0.84 s (0.82–0.86) | 0.27 s (0.27–0.28) | 1.73 s (1.69–1.77) | +0.94 s (×2.18) | 752 MiB (714–759) | 688 MiB (647–695) | 5 回中 5 回 |
| OpenNext | 0.77 s (0.66–0.82) | 6.93 s (6.75–7.18) | 切り分け不可 | 7.71 s (7.42–8.00) | +6.92 s (×9.74) | 1232 MiB (957–1255) | 1086 MiB (817–1111) | 5 回中 5 回 |
| vinext | 3.19 s (3.10–3.20) | なし | 切り分け不可 | 3.19 s (3.10–3.20) | +2.39 s (×4.03) | 849 MiB (835–865) | 821 MiB (816–832) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 6.50 s (6.24–6.79) | 1232 MiB (957–1255) |
| OpenNext | `wrangler deploy --dry-run` | 1.20 s (1.17–1.21) | 456 MiB (447–488) |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.52 s (0.48–0.61) | なし | 0.21 s (0.20–0.25) | 0.72 s (0.68–0.86) | — | 359 MiB (356–362) | 321 MiB (319–325) | 5 回中 5 回 |
| Upwind | 0.63 s (0.55–0.71) | 0.83 s (0.80–0.85) | 0.28 s (0.27–0.32) | 1.74 s (1.65–1.83) | +1.02 s (×2.41) | 755 MiB (734–769) | 687 MiB (672–703) | 5 回中 5 回 |
| OpenNext | 0.68 s (0.64–0.74) | 6.99 s (6.79–7.15) | 切り分け不可 | 7.66 s (7.43–7.88) | +6.94 s (×10.64) | 1249 MiB (1245–1262) | 1100 MiB (1085–1109) | 5 回中 5 回 |
| vinext | 3.11 s (3.04–3.24) | なし | 切り分け不可 | 3.11 s (3.04–3.24) | +2.39 s (×4.32) | 847 MiB (825–857) | 834 MiB (803–840) | 5 回中 5 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 6.44 s (6.23–6.66) | 1249 MiB (1245–1262) |
| OpenNext | `wrangler deploy --dry-run` | 1.22 s (1.20–1.32) | 454 MiB (449–486) |

### fixture `cache-components`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 2.11 s (2.06–2.31) | なし | 0.20 s (0.20–0.24) | 2.32 s (2.26–2.54) | — | 577 MiB (566–594) | 490 MiB (478–501) | 5 回中 5 回 |
| Upwind | 1.97 s (1.88–2.07) | 0.88 s (0.84–0.93) | 0.28 s (0.27–0.32) | 3.16 s (2.99–3.27) | +0.84 s (×1.36) | 897 MiB (854–914) | 818 MiB (787–835) | 5 回中 5 回 |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.67 s (0.65–0.98) | なし | 0.21 s (0.20–0.24) | 0.87 s (0.86–1.22) | — | 354 MiB (351–374) | 313 MiB (309–319) | 5 回中 5 回 |
| Upwind | 0.71 s (0.62–0.77) | 0.83 s (0.78–0.84) | 0.27 s (0.27–0.31) | 1.81 s (1.67–1.92) | +0.94 s (×2.09) | 737 MiB (720–753) | 677 MiB (656–686) | 5 回中 5 回 |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.66 s (0.55–0.70) | なし | 0.20 s (0.20–0.24) | 0.86 s (0.75–0.94) | — | 370 MiB (366–395) | 332 MiB (328–333) | 5 回中 5 回 |
| Upwind | 0.64 s (0.62–0.78) | 0.81 s (0.80–0.86) | 0.27 s (0.27–0.28) | 1.75 s (1.69–1.92) | +0.88 s (×2.03) | 760 MiB (728–782) | 693 MiB (673–717) | 5 回中 5 回 |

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
| Upwind | 5.66 MiB（52 ファイル） | 3.89 MiB | 1.72 MiB | 596.4 KiB（19 ファイル） | 185.7 KiB | 2.05 MiB `app Function: app.cjs` (Worker) | 16 |
| OpenNext | 6.28 MiB（4 ファイル） | 4.77 MiB | 1.61 MiB | 614.4 KiB（14 ファイル） | 183.9 KiB | 4.77 MiB `.build-comparison-upload/worker.js` (Worker) | 16 |
| vinext | 3.28 MiB（137 ファイル） | 1.53 MiB | 1.20 MiB | 483.2 KiB（15 ファイル） | 145.9 KiB | 1.31 MiB `.cloudflare/output/v1/workers/default/bundle/_next/static/media/resvg.kUBXx0UJ.wasm` (Worker) | 16 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：4.34 MiB（144 ファイル）、gzip 後 1.13 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、`upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（edge と agent はデプロイのたびに、ほかの 3 つは内容が変わったときにアップロードされます。5 つともどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：4.22 MiB（47 モジュール、うち JavaScript 2.45 MiB）、gzip 後 1.35 MiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：1.44 MiB（5 モジュール、うち JavaScript 1.44 MiB）、gzip 後 377.7 KiB。
- **OpenNext** — この Worker はミニファイされていません。Wrangler は設定に `minify` の指定があるときだけミニファイし、OpenNext の生成ツールが書く設定にはその指定がありません。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

### fixture `cache-components`

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | Worker なし | — | — | 560.3 KiB（10 ファイル） | 173.2 KiB | 224.2 KiB `.next/static/chunks/0ke_wwew7o9pc.js` (アセット) | 16 |
| Upwind | 3.95 MiB（45 ファイル） | 3.86 MiB | 1.09 MiB | 601.1 KiB（21 ファイル） | 187.9 KiB | 2.01 MiB `app Function: app.cjs` (Worker) | 16 |

以下は参考値です。これらのビルドは上の機能検証で不合格だったため、ここにあるのは「より少ないことしかしないビルド」のサイズで、何とも比較しません：

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OpenNext | 4.91 MiB（1 ファイル） | 4.91 MiB | 1.03 MiB | 624.5 KiB（14 ファイル） | 184.6 KiB | 4.91 MiB `.build-comparison-upload/worker.js` (Worker) | 1 |
| vinext | 1.04 MiB（109 ファイル） | 1.04 MiB | 350.0 KiB | 475.9 KiB（12 ファイル） | 145.0 KiB | 317.2 KiB `.cloudflare/output/v1/workers/default/bundle/ssr/index.js` (Worker) | 1 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：7.39 MiB（133 ファイル）、gzip 後 1.96 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、`upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（edge と agent はデプロイのたびに、ほかの 3 つは内容が変わったときにアップロードされます。5 つともどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：2.51 MiB（40 モジュール、うち JavaScript 2.42 MiB）、gzip 後 736.9 KiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：1.44 MiB（5 モジュール、うち JavaScript 1.44 MiB）、gzip 後 377.7 KiB。
- **OpenNext** — この Worker はミニファイされていません。Wrangler は設定に `minify` の指定があるときだけミニファイし、OpenNext の生成ツールが書く設定にはその指定がありません。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

## 集計に入らなかった実行

事前検証に合格しなかったため、時間計測の対象から外したもの（理由は記録された原文）：

- **OpenNext** の `cache-components` — probes-failed: tag-revalidation: the shell entry was replaced after its tag was revalidated (still 05df4f37-aed4-4bbd-b20f-f400af45aa7c after 75 requests over 20120 ms)
- **vinext** の `cache-components` — probes-failed: static-shell-first: the shell is the one the build prerendered (its cache entry predates the server) (shell entry created at 2026-12-26T15:01:35.136Z, server started at 2026-12-26T15:01:34.190Z)

時間を計測した 90 回の実行は、すべての段階を通過しました。
