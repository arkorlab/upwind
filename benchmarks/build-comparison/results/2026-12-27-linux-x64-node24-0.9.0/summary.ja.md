# ビルド比較：Next.js、Upwind、OpenNext、vinext

`src/report.ts` が `results.json` から生成したものです。編集せず、ベンチマークを再実行してください。英語版は [summary.md](summary.md) です。検証が記録した失敗の内容（チェック名と観測値）は、記録された英語のまま載せています。

- 計測期間：2026-12-27T08:10:26.591Z から 2026-12-27T08:47:55.085Z
- Ubuntu 24.04.5 LTS、カーネル 6.18.44-fc-v5796、x64。論理 CPU 4 個（Intel(R) Xeon(R) Processor @ 2.10GHz）、メモリー 15.7 GiB
- Node.js v24.24.0、pnpm 12.18.0。`NODE_OPTIONS` は `--use-openssl-ca --max-old-space-size=8192` で、すべてのビルドが引き継ぎます
- ハーネスのコミット：`8b30b4722a684cbcd212086d2feffb739ddda88a`
- 10 ラウンド。順序：ラウンドごとに、各 fixture・各シナリオについて全ターゲットを 1 回ずつビルドし、先頭のターゲットはラウンドごとに 1 つずつずらす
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
| 静的シェルが動的コンテンツより先に届く | 合格 | 合格 | 合格 | 合格 |
| 静的シェルをビルドが作る | 合格 | 合格 | 合格 | **不合格** |
| 動的コンテンツのストリーミング | 合格 | 合格 | 合格 | 合格 |
| `"use cache"` のエントリーの再利用 | 合格 | 合格 | 合格 | 合格 |
| タグの再検証：リクエスト時に読むデータ | 合格 | 合格 | 合格 | 合格 |
| タグの再検証：静的シェル内のデータ | 合格 | 合格 | **不合格** | 合格 |
| クライアントアセットの読み込み（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| ビルドへのソースの反映（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |
| Chromium でのハイドレーション（ハーネスの確認） | 合格 | 合格 | 合格 | 合格 |

不合格それぞれについて、最初に失敗したチェック（記録された原文）：

- **OpenNext**、タグの再検証：静的シェル内のデータ — the shell entry was replaced after its tag was revalidated: still 6eda6b66-f798-4df8-8153-6fb1e252f8e3 after 74 requests over 20061 ms
- **vinext**、静的シェルをビルドが作る — the shell is the one the build prerendered (its cache entry predates the server): shell entry created at 2026-12-27T08:13:03.525Z, server started at 2026-12-27T08:13:02.131Z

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
| 設定 | cache-components | `next.config.mjs` に `experimental.maxPostponedStateSize: '25mb'` を追加しました。OpenNext のドキュメントにある設定ではありません。 | この設定がないと、Next.js 16.5.3 はページの再開用データを 500 MiB の上限で展開するよう `node:zlib` に求めますが、`workerd` は 128 MiB を超える上限を受け付けません。Next.js はデータのみの再開にフォールバックし、動的な部分がドキュメントに届かなくなるため、それをドキュメントから読むチェックがすべて不合格になります。 |

対応していないもの：

- `cache-components` — タグの再検証：静的シェル内のデータ: プリレンダー済みシェルに含まれる `"use cache"` エントリーのタグを再検証しても、シェルは置き換わりません。シェルを再生成するリクエストが `workerd` 内でハングし、キャンセルされます。公開中のプルリクエスト 1318 をビルドした OpenNext では置き換わります。ビルド自体も、Cache Components は Cloudflare ではまだ完全には対応していないと警告します。
- `cache-components` — 静的シェルが動的コンテンツより先に届く: 上記の、ドキュメントにない `maxPostponedStateSize` の設定がある場合に限り合格します。ドキュメントどおりの設定だけでは、シェルは配信されますが、ドキュメントには動的な部分が続きません。その場合ブラウザーは、ハイドレーションエラーのあとで動的な部分を自分でレンダリングします。ストリーミングとエントリーの再利用も同じです。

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

- `cache-components` — 静的シェルをビルドが作る: vinext 1.4.9 には Partial Prerendering がなく、README も部分的なシェルを既知の未対応点に挙げています。シェルは稼働中の Worker がレンダリングし、その `"use cache"` エントリーは最初のリクエストが作って、以降のリクエストが再利用します。シェルは遅延させた部分より先にクライアントへ届きます。設定では変えられません。`prerender` を有効にしても、4 種類のキャッシュのどれでも、ビルドは `/` をスキップ（"dynamic"）と記録します。

## ビルド時間とメモリー

### fixture `core`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 2.70 s (2.43–3.16) | なし | 0.31 s (0.29–0.36) | 3.01 s (2.76–3.48) | — | 564 MiB (521–604) | 529 MiB (494–581) | 10 回中 10 回 |
| Upwind | 2.43 s (2.30–3.15) | 1.38 s (1.29–1.71) | 0.44 s (0.42–0.49) | 4.27 s (4.05–5.35) | +1.26 s (×1.42) | 874 MiB (798–921) | 806 MiB (729–854) | 10 回中 10 回 |
| OpenNext | 3.00 s (2.79–3.80) | 11.00 s (10.14–11.71) | 切り分け不可 | 14.06 s (12.93–15.38) | +11.05 s (×4.67) | 1264 MiB (985–1277) | 1113 MiB (836–1115) | 10 回中 10 回 |
| vinext | 6.49 s (6.06–7.35) | なし | 切り分け不可 | 6.49 s (6.06–7.35) | +3.48 s (×2.16) | 1059 MiB (942–1066) | 945 MiB (925–961) | 10 回中 10 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 12.07 s (11.17–13.29) | 1264 MiB (985–1277) |
| OpenNext | `wrangler deploy --dry-run` | 1.96 s (1.76–2.11) | 472 MiB (459–484) |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.78 s (0.74–0.87) | なし | 0.31 s (0.29–0.36) | 1.09 s (1.03–1.23) | — | 356 MiB (354–360) | 310 MiB (309–314) | 10 回中 10 回 |
| Upwind | 0.88 s (0.81–0.98) | 1.25 s (1.16–1.38) | 0.44 s (0.40–0.47) | 2.55 s (2.39–2.81) | +1.45 s (×2.33) | 763 MiB (735–771) | 695 MiB (666–705) | 10 回中 10 回 |
| OpenNext | 1.08 s (1.00–1.36) | 11.07 s (10.35–12.55) | 切り分け不可 | 12.20 s (11.39–13.87) | +11.11 s (×11.16) | 1242 MiB (932–1275) | 1093 MiB (787–1119) | 10 回中 10 回 |
| vinext | 4.80 s (4.53–5.95) | なし | 切り分け不可 | 4.80 s (4.53–5.95) | +3.71 s (×4.39) | 859 MiB (805–956) | 838 MiB (799–930) | 10 回中 10 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 10.21 s (9.55–11.85) | 1242 MiB (932–1275) |
| OpenNext | `wrangler deploy --dry-run` | 1.98 s (1.83–2.19) | 480 MiB (472–494) |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.74 s (0.72–1.22) | なし | 0.31 s (0.29–0.42) | 1.05 s (1.02–1.64) | — | 373 MiB (371–377) | 331 MiB (329–334) | 10 回中 10 回 |
| Upwind | 0.86 s (0.81–1.14) | 1.31 s (1.14–1.55) | 0.43 s (0.40–0.49) | 2.61 s (2.37–3.18) | +1.55 s (×2.48) | 774 MiB (739–786) | 706 MiB (672–717) | 10 回中 10 回 |
| OpenNext | 1.09 s (0.97–1.38) | 11.09 s (10.83–13.47) | 切り分け不可 | 12.15 s (11.86–14.85) | +11.10 s (×11.55) | 1266 MiB (953–1286) | 1110 MiB (790–1117) | 10 回中 10 回 |
| vinext | 4.97 s (4.64–5.99) | なし | 切り分け不可 | 4.97 s (4.64–5.99) | +3.92 s (×4.73) | 856 MiB (828–869) | 839 MiB (802–855) | 10 回中 10 回 |

複数のコマンドからなるビルドの、コマンドごとの内訳：

| ターゲット | コマンド | 実時間 | ピーク RSS（プロセスツリー） |
| --- | --- | --- | --- |
| OpenNext | `opennextjs-cloudflare build` | 10.16 s (9.96–12.45) | 1266 MiB (953–1286) |
| OpenNext | `wrangler deploy --dry-run` | 1.92 s (1.83–2.40) | 476 MiB (464–480) |

### fixture `cache-components`

#### クリーンビルド（出力もキャッシュもなし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 3.12 s (2.78–3.51) | なし | 0.31 s (0.29–0.36) | 3.45 s (3.07–3.88) | — | 571 MiB (561–798) | 495 MiB (483–533) | 10 回中 10 回 |
| Upwind | 2.86 s (2.68–3.23) | 1.34 s (1.24–1.45) | 0.44 s (0.41–0.49) | 4.64 s (4.33–5.17) | +1.19 s (×1.35) | 882 MiB (850–901) | 814 MiB (782–835) | 10 回中 10 回 |

#### キャッシュありの再ビルド（変更なし）

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.87 s (0.84–1.16) | なし | 0.32 s (0.30–0.38) | 1.21 s (1.15–1.48) | — | 365 MiB (361–388) | 322 MiB (319–325) | 10 回中 10 回 |
| Upwind | 1.01 s (0.93–1.26) | 1.24 s (1.16–1.57) | 0.44 s (0.42–0.61) | 2.76 s (2.55–3.45) | +1.55 s (×2.28) | 766 MiB (754–785) | 698 MiB (686–717) | 10 回中 10 回 |

#### ソースを 1 ファイル変更したあとの再ビルド

| ターゲット | フレームワークのビルド | アダプターの処理 | どちらにも属さない時間 | 合計 | 合計（Next.js 比） | ピーク RSS（プロセスツリー） | ピーク RSS（最大のプロセス） | 集計した実行 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | 0.98 s (0.82–1.04) | なし | 0.32 s (0.30–0.35) | 1.31 s (1.13–1.38) | — | 386 MiB (379–409) | 343 MiB (339–346) | 10 回中 10 回 |
| Upwind | 1.10 s (0.91–1.28) | 1.29 s (1.12–1.67) | 0.44 s (0.41–0.50) | 2.80 s (2.50–3.42) | +1.49 s (×2.13) | 787 MiB (744–811) | 718 MiB (676–744) | 10 回中 10 回 |

フレームワークのビルドとアダプターの処理の切り分け方：

- **Next.js** — フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンです。アダプターはありません。「どちらにも属さない時間」は Next.js 自身の CLI の起動です。
- **Upwind** — フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンから `adapter-handle-build-complete` スパンを引いたものです。アダプターの処理はそのスパンで、Next.js がビルドをアダプターに渡し、アダプターが Function をバンドルして `.arkor/` を書き出すまでです。「どちらにも属さない時間」は `upwind` コマンドと Next.js 自身の CLI の起動です。
- **OpenNext** — フレームワークのビルドは、`opennextjs-cloudflare build` が実行する `next build` が書き出す `.next/trace-build` の `next-build` スパンです。アダプターの処理は、このコマンドの残りすべて（前段の設定の読み込み、後段のパッチとバンドル、そのあいだの `pnpm` と Next.js の CLI の起動。これらは切り分けられません）に、デプロイがアップロードするバンドルを作る `wrangler deploy --dry-run` の全体を加えたものです。
- **vinext** — `vite build` 1 回で、バンドル、プリレンダー、Workers 向け出力の書き出しまでを行います。タイムスタンプを出力せず、アダプターの段階もないため、コマンド全体をフレームワークのビルドとしています。

## 各ビルドがホストに置くもの

### fixture `core`

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Next.js | Worker なし | — | — | 559.8 KiB（10 ファイル） | 173.2 KiB | 224.1 KiB `.next/static/chunks/0uz31chd3ipy1.js` (アセット) | 31 |
| Upwind | 5.66 MiB（52 ファイル） | 3.89 MiB | 1.72 MiB | 596.4 KiB（19 ファイル） | 185.7 KiB | 2.05 MiB `app Function: app.cjs` (Worker) | 31 |
| OpenNext | 6.28 MiB（4 ファイル） | 4.77 MiB | 1.61 MiB | 614.4 KiB（14 ファイル） | 183.9 KiB | 4.77 MiB `.build-comparison-upload/worker.js` (Worker) | 31 |
| vinext | 3.28 MiB（137 ファイル） | 1.53 MiB | 1.20 MiB | 483.2 KiB（15 ファイル） | 145.9 KiB | 1.31 MiB `.cloudflare/output/v1/workers/default/bundle/_next/static/media/resvg.kUBXx0UJ.wasm` (Worker) | 31 |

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
| Next.js | Worker なし | — | — | 560.3 KiB（10 ファイル） | 173.2 KiB | 224.2 KiB `.next/static/chunks/0ke_wwew7o9pc.js` (アセット) | 31 |
| Upwind | 3.95 MiB（45 ファイル） | 3.86 MiB | 1.09 MiB | 601.1 KiB（21 ファイル） | 187.9 KiB | 2.01 MiB `app Function: app.cjs` (Worker) | 31 |

以下は参考値です。これらのビルドは上の機能検証で不合格だったため、ここにあるのは「より少ないことしかしないビルド」のサイズで、何とも比較しません：

| ターゲット | Worker（全モジュール） | Worker（JS のみ） | Worker（gzip） | アセット | アセット（gzip） | 最大の単体ファイル | 計量したビルド数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OpenNext | 4.91 MiB（1 ファイル） | 4.91 MiB | 1.03 MiB | 624.5 KiB（14 ファイル） | 184.6 KiB | 4.91 MiB `.build-comparison-upload/worker.js` (Worker) | 1 |
| vinext | 1.04 MiB（109 ファイル） | 1.04 MiB | 350.0 KiB | 475.9 KiB（12 ファイル） | 145.0 KiB | 317.2 KiB `.cloudflare/output/v1/workers/default/bundle/ssr/index.js` (Worker) | 1 |

- **Next.js** — Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。
- **Next.js** — .next/server（Node.js サーバーの出力。Worker ではありません）：7.39 MiB（133 ファイル）、gzip 後 1.96 MiB。
- **Upwind** — Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、`upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（edge と agent はデプロイのたびに、ほかの 3 つは内容が変わったときにアップロードされます。5 つともどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。
- **Upwind** — これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。
- **Upwind** — app Function（このビルドの出力）：2.51 MiB（40 モジュール、うち JavaScript 2.42 MiB）、gzip 後 737.0 KiB。
- **Upwind** — `upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）：1.44 MiB（5 モジュール、うち JavaScript 1.44 MiB）、gzip 後 377.7 KiB。
- **OpenNext** — この Worker はミニファイされていません。Wrangler は設定に `minify` の指定があるときだけミニファイし、OpenNext の生成ツールが書く設定にはその指定がありません。
- **OpenNext** — Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。
- **vinext** — Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。

## 集計に入らなかった実行

事前検証に合格しなかったため、時間計測の対象から外したもの（理由は記録された原文）：

- **OpenNext** の `cache-components` — probes-failed: tag-revalidation-shell: the shell entry was replaced after its tag was revalidated (still 6eda6b66-f798-4df8-8153-6fb1e252f8e3 after 74 requests over 20061 ms)
- **vinext** の `cache-components` — probes-failed: shell-prerendered: the shell is the one the build prerendered (its cache entry predates the server) (shell entry created at 2026-12-27T08:13:03.525Z, server started at 2026-12-27T08:13:02.131Z)

時間を計測した 180 回の実行は、すべての段階を通過しました。
