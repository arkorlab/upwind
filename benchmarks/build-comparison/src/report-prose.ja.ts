/**
 * Japanese for the prose a target states about itself: what it is, what it needed, what it does
 * not support, how its phases are told apart and what it would upload.
 *
 * That prose is written in English in `src/targets/` and recorded in `results.json` as it was when
 * a run was made, so it is translated here by its English text rather than at its source: one
 * dictionary serves every recorded run. A string that is not here is printed in English, and
 * `report.ts` says which ones were.
 */
export const JA_PROSE: Readonly<Record<string, string>> = {
  'per round: each fixture, each scenario, every target once; the first target advances by one each round':
    'ラウンドごとに、各 fixture・各シナリオについて全ターゲットを 1 回ずつビルドし、先頭のターゲットはラウンドごとに 1 つずつずらす',
  'Plain `next build`, served by `next start` on Node.js. The reference for behaviour.':
    '素の `next build` を、Node.js 上の `next start` で配信します。挙動の基準です。',
  'Turbopack (the Next.js 16 default)': 'Turbopack（Next.js 16 の既定）',
  '`next start` (Node.js)': '`next start`（Node.js）',
  'The fixture’s own `next build`, with `@stayingupwind/adapter` on the Adapter API writing a deployment bundle (`.arkor/`) for Cloudflare Workers.':
    'fixture 自身の `next build` に、Adapter API 上の `@stayingupwind/adapter` を組み合わせ、Cloudflare Workers 向けのデプロイバンドル（`.arkor/`）を書き出します。',
  'Turbopack for `next build`; Rolldown for the Function, inside the adapter':
    '`next build` は Turbopack、Function はアダプター内の Rolldown',
  '`upwind preview`: edge, runtime cache and the app Function in `workerd` (Miniflare)':
    '`upwind preview`：エッジ、ランタイムキャッシュ、app Function を `workerd`（Miniflare）で実行',
  'Added dev dependencies `upwind` and `@stayingupwind/adapter`.':
    '開発依存に `upwind` と `@stayingupwind/adapter` を追加しました。',
  'The CLI, and the adapter it names to `next build`.':
    'CLI と、CLI が `next build` に指定するアダプターです。',
  'The build script is `upwind build` instead of `next build`. `next.config.mjs` is unchanged.':
    'ビルドスクリプトを `next build` から `upwind build` に変更しました。`next.config.mjs` は変更していません。',
  '`upwind build` names the adapter to the project’s own `next build` and supplies the runtime cache’s host. A plain `next build` with `adapterPath` writes a bundle without that host, in which every `"use cache"` read is a miss.':
    '`upwind build` は、プロジェクト自身の `next build` にアダプターを指定し、ランタイムキャッシュのホストを渡します。`adapterPath` を指定しただけの素の `next build` が書き出すバンドルにはこのホストがなく、`"use cache"` の読み取りがすべてミスになります。',
  '`@opennextjs/cloudflare`: the fixture’s own `next build` with standalone output, post-processed into one Cloudflare Worker that Wrangler bundles.':
    '`@opennextjs/cloudflare`：standalone 出力にした fixture 自身の `next build` を後処理し、Wrangler がバンドルする 1 つの Cloudflare Worker にします。',
  'Turbopack for `next build`; esbuild for the server bundle and for Wrangler’s own pass':
    '`next build` は Turbopack、サーバーのバンドルと Wrangler 自身のバンドルは esbuild',
  '`opennextjs-cloudflare preview`: fills the local R2 and D1, then `wrangler dev` in `workerd`':
    '`opennextjs-cloudflare preview`：ローカルの R2 と D1 にデータを入れてから、`workerd` 上で `wrangler dev` を実行',
  'Added `@opennextjs/cloudflare` and, as a dev dependency, `wrangler`.':
    '`@opennextjs/cloudflare` を追加し、開発依存に `wrangler` を追加しました。',
  'The adapter and the tool it bundles and serves with.':
    'アダプターと、アダプターがバンドルと配信に使うツールです。',
  'Added `open-next.config.ts`, `wrangler.jsonc` and `public/_headers`. The build script stays `next build`; the build command is `opennextjs-cloudflare build`, which runs it.':
    '`open-next.config.ts`、`wrangler.jsonc`、`public/_headers` を追加しました。ビルドスクリプトは `next build` のままで、ビルドコマンドはそれを実行する `opennextjs-cloudflare build` です。',
  'What `opennextjs-cloudflare migrate` writes, reproduced from the package’s templates (the command itself asks for a Cloudflare login). The R2 incremental cache is what serves the prerendered `/`: without it the page is rendered on demand.':
    '`opennextjs-cloudflare migrate` が書き出す内容を、パッケージ同梱のテンプレートから再現しました（コマンド自体は Cloudflare へのログインを求めます）。プリレンダー済みの `/` を配信するのは R2 のインクリメンタルキャッシュで、これがないとページはリクエスト時にレンダリングされます。',
  'In `open-next.config.ts` and `wrangler.jsonc`: a Durable Object queue and a D1 tag cache beside the R2 incremental cache.':
    '`open-next.config.ts` と `wrangler.jsonc` で、R2 のインクリメンタルキャッシュに加えて Durable Object のキューと D1 のタグキャッシュを設定しました。',
  'The package’s documented recipe for a site that revalidates. `revalidateTag` needs a tag cache.':
    '再検証を行うサイト向けに、パッケージのドキュメントが示している構成です。`revalidateTag` にはタグキャッシュが必要です。',
  "`experimental.maxPostponedStateSize: '25mb'` in `next.config.mjs`. Not part of OpenNext’s documented setup.":
    "`next.config.mjs` に `experimental.maxPostponedStateSize: '25mb'` を追加しました。OpenNext のドキュメントにある設定ではありません。",
  'Without it Next.js 16.5.3 asks `node:zlib` to inflate the page’s resume data with a 500 MiB limit, `workerd` refuses any limit above 128 MiB, Next.js falls back to a data-only resume, and the dynamic parts never reach the document: every check that reads them there fails.':
    'この設定がないと、Next.js 16.5.3 はページの再開用データを 500 MiB の上限で展開するよう `node:zlib` に求めますが、`workerd` は 128 MiB を超える上限を受け付けません。Next.js はデータのみの再開にフォールバックし、動的な部分がドキュメントに届かなくなるため、それをドキュメントから読むチェックがすべて不合格になります。',
  'Revalidating the tag of the `"use cache"` entry in the prerendered shell never replaces the shell: the request that regenerates it hangs in `workerd` and is cancelled. A build of OpenNext’s open pull request 1318 does replace it. The build itself warns that Cache Components are not fully supported on Cloudflare yet.':
    'プリレンダー済みシェルに含まれる `"use cache"` エントリーのタグを再検証しても、シェルは置き換わりません。シェルを再生成するリクエストが `workerd` 内でハングし、キャンセルされます。公開中のプルリクエスト 1318 をビルドした OpenNext では置き換わります。ビルド自体も、Cache Components は Cloudflare ではまだ完全には対応していないと警告します。',
  'Passes only with the undocumented `maxPostponedStateSize` setting above; with the documented setup alone the shell is served and nothing dynamic follows it in the document. A browser then renders the dynamic parts itself, after a hydration error. The same holds for streaming and for the entry that is reused.':
    '上記の、ドキュメントにない `maxPostponedStateSize` の設定がある場合に限り合格します。ドキュメントどおりの設定だけでは、シェルは配信されますが、ドキュメントには動的な部分が続きません。その場合ブラウザーは、ハイドレーションエラーのあとで動的な部分を自分でレンダリングします。ストリーミングとエントリーの再利用も同じです。',
  'A Vite plugin that implements the Next.js API surface, with `@vinext/cloudflare` and `@cloudflare/vite-plugin` writing a Workers build. Next.js itself is not installed.':
    'Next.js の API を実装する Vite プラグインです。`@vinext/cloudflare` と `@cloudflare/vite-plugin` が Workers 向けのビルドを書き出します。Next.js 自体はインストールしません。',
  'Vite 8 (Rolldown)': 'Vite 8（Rolldown）',
  '`vite preview` running the built Worker in `workerd` (Miniflare)':
    '`vite preview`：ビルドした Worker を `workerd`（Miniflare）で実行',
  'Removed `next`. Added `vinext`, `@vinext/cloudflare`, `react-server-dom-webpack`, and as dev dependencies `vite`, `@vitejs/plugin-react`, `@vitejs/plugin-rsc`, `@cloudflare/vite-plugin`, `cf`. `"type": "module"`.':
    '`next` を削除しました。`vinext`、`@vinext/cloudflare`、`react-server-dom-webpack` を追加し、開発依存に `vite`、`@vitejs/plugin-react`、`@vitejs/plugin-rsc`、`@cloudflare/vite-plugin`、`cf` を追加しました。`"type": "module"` も指定しています。',
  'What `vinext init --platform=cloudflare` installs, pinned to exact versions. vinext does not need Next.js installed; the fixtures build the same with or without it.':
    '`vinext init --platform=cloudflare` がインストールするものを、厳密なバージョンに固定しました。vinext は Next.js のインストールを必要とせず、fixture は Next.js があってもなくても同じようにビルドできます。',
  'Added `vite.config.ts` and `cloudflare.config.ts`; the build script is `vite build`.':
    '`vite.config.ts` と `cloudflare.config.ts` を追加しました。ビルドスクリプトは `vite build` です。',
  'Generated by `vinext init`. The Worker entry is the package’s own `vinext/server/fetch-handler`; no Wrangler file is involved.':
    '`vinext init` が生成したものです。Worker のエントリーはパッケージ自身の `vinext/server/fetch-handler` で、Wrangler の設定ファイルは使いません。',
  '`prerender: { routes: "*" }` and `cache: { cdn: staticAssetsAdapter() }` (init flags `--cdn-cache=static-assets`).':
    '`prerender: { routes: "*" }` と `cache: { cdn: staticAssetsAdapter() }` を指定しました（init のフラグでは `--cdn-cache=static-assets`）。',
  'By default vinext renders `/` on the first request rather than at build, and a prerender alone is not served on Workers. With both, the build renders `/` and the Worker serves that render, which is what the static-page probe requires. The Static Assets cache is read-only: it is not revalidated at run time.':
    'vinext は既定では `/` をビルド時ではなく最初のリクエスト時にレンダリングし、プリレンダーだけを有効にしても Workers では配信されません。両方を指定すると、ビルドが `/` をレンダリングし、Worker がその結果を配信します。静的ページのプローブが求めているのはこの挙動です。Static Assets キャッシュは読み取り専用で、実行時には再検証されません。',
  '`cache: { data: kvDataAdapter() }` and a `VINEXT_KV_CACHE` KV binding (init flags `--cdn-cache=data-cache --data-cache=kv`).':
    '`cache: { data: kvDataAdapter() }` と、KV バインディング `VINEXT_KV_CACHE` を指定しました（init のフラグでは `--cdn-cache=data-cache --data-cache=kv`）。',
  'The default data cache is the isolate’s memory, which passes locally only because local `workerd` is one isolate. KV is the documented persistent store for `"use cache"` entries and tags.':
    '既定のデータキャッシュは isolate のメモリーで、ローカルの `workerd` が 1 つの isolate だからこそローカルでは合格します。`"use cache"` のエントリーとタグの永続的な保存先としてドキュメントが示しているのは KV です。',
  '`inspectorPort: false` in the `cloudflare()` plugin options.':
    '`cloudflare()` プラグインのオプションに `inspectorPort: false` を指定しました。',
  'Keeps `vite preview` from also listening on an inspector port. It changes nothing in the build output.':
    '`vite preview` がインスペクター用のポートも開くのを防ぎます。ビルドの出力は変わりません。',
  'vinext 1.4.9 has no partial prerendering, and its README lists partial shells as a known gap. The running Worker renders the shell, whose `"use cache"` entry is made by the first request and reused by those after it. The shell still reaches the client before the delayed parts. No setting changes this: with `prerender` on, the build records `/` as skipped ("dynamic") with each of the four caches.':
    'vinext 1.4.9 には Partial Prerendering がなく、README も部分的なシェルを既知の未対応点に挙げています。シェルは稼働中の Worker がレンダリングし、その `"use cache"` エントリーは最初のリクエストが作って、以降のリクエストが再利用します。シェルは遅延させた部分より先にクライアントへ届きます。設定では変えられません。`prerender` を有効にしても、4 種類のキャッシュのどれでも、ビルドは `/` をスキップ（"dynamic"）と記録します。',
  'Builds no Worker. `.next/server` is what `next start` loads on Node.js and is listed for reference only.':
    'Worker はビルドしません。`.next/server` は Node.js 上の `next start` が読み込むもので、参考として載せています。',
  '.next/server (Node.js server output, not a Worker)':
    '.next/server（Node.js サーバーの出力。Worker ではありません）',
  'Worker: every module of every Function in `.arkor/bundle.json`, plus the five Workers `upwind deploy` uploads from its own package, the edge and the agent with every deploy and the other three where they changed (identical for every application; they do not come out of the build that was timed). Assets: every static file, prerender body and postponed state the bundle names, each stored once — what a deploy stages in the project’s bucket.':
    'Worker：`.arkor/bundle.json` にある全 Function の全モジュールに、`upwind deploy` が自身のパッケージからアップロードする 5 つの Worker を加えたものです（edge と agent はデプロイのたびに、ほかの 3 つは内容が変わったときにアップロードされます。5 つともどのアプリでも同じで、計測したビルドの出力ではありません）。アセット：バンドルが指す静的ファイル、プリレンダーの本体、postponed state のすべてを、重複なく 1 つずつ数えたものです。デプロイ時にプロジェクトのバケットへ置かれます。',
  'This is the bundle `upwind build` writes, the one `upwind preview` serves. The build `upwind deploy` runs also sets a deployment id and leaves prefetch segments out of the Function, which makes the Function slightly smaller; it was not weighed.':
    'これは `upwind build` が書き出すバンドルで、`upwind preview` が配信するものです。`upwind deploy` が実行するビルドは、さらにデプロイ ID を設定し、プリフェッチ用のセグメントを Function から除くため、Function がわずかに小さくなります。そちらは計量していません。',
  'app Function (built by this build)': 'app Function（このビルドの出力）',
  'shared Workers shipped in the `upwind` package (edge, cache, cache-read, prefetch, agent)':
    '`upwind` パッケージ同梱の共有 Worker（edge、cache、cache-read、prefetch、agent）',
  'Worker: what `wrangler deploy --dry-run --outdir` wrote, less the source map — the modules a deploy uploads. Assets: `.open-next/assets`, less `_headers`, plus the cache seed in `.open-next/cache` (the prerendered pages), which a deploy copies into R2.':
    'Worker：`wrangler deploy --dry-run --outdir` の出力からソースマップを除いたもの、つまりデプロイがアップロードするモジュールです。アセット：`.open-next/assets` から `_headers` を除いたものに、デプロイが R2 へコピーする `.open-next/cache` のキャッシュシード（プリレンダー済みのページ）を加えたものです。',
  'the Worker': 'Worker',
  'The Worker is not minified: Wrangler minifies only where its configuration says `minify`, and the one OpenNext’s generator writes does not.':
    'この Worker はミニファイされていません。Wrangler は設定に `minify` の指定があるときだけミニファイし、OpenNext の生成ツールが書く設定にはその指定がありません。',
  'Worker: every module under `.cloudflare/output/v1/workers/default/bundle`, which is what `cf deploy --prebuilt` uploads without bundling again (its dry run reports the same total). Assets: `…/default/assets`, less `.assetsignore`, `_headers` and `.vite/`.':
    'Worker：`.cloudflare/output/v1/workers/default/bundle` 以下の全モジュールです。`cf deploy --prebuilt` が再バンドルせずにアップロードするもので、その dry run も同じ合計を報告します。アセット：`…/default/assets` から `.assetsignore`、`_headers`、`.vite/` を除いたものです。',
  "Framework build is the `next-build` span of Next.js's own `.next/trace-build`. No adapter. Outside is Next.js’s own CLI starting up.":
    'フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンです。アダプターはありません。「どちらにも属さない時間」は Next.js 自身の CLI の起動です。',
  "Framework build is the `next-build` span of Next.js's own `.next/trace-build`, less its `adapter-handle-build-complete` span. Adapter work is that span: Next.js handing the build to the adapter, and the adapter bundling the Function and writing `.arkor/`. Outside both is the `upwind` command and Next.js’s own CLI starting up.":
    'フレームワークのビルドは、Next.js 自身が書き出す `.next/trace-build` の `next-build` スパンから `adapter-handle-build-complete` スパンを引いたものです。アダプターの処理はそのスパンで、Next.js がビルドをアダプターに渡し、アダプターが Function をバンドルして `.arkor/` を書き出すまでです。「どちらにも属さない時間」は `upwind` コマンドと Next.js 自身の CLI の起動です。',
  'Framework build is the `next-build` span of Next.js’s own `.next/trace-build`, written by the `next build` that `opennextjs-cloudflare build` runs. Adapter work is the rest of that command — reading its configuration before, patching and bundling after, and `pnpm` and Next.js’s CLI starting up in between, which cannot be told apart from it — plus the whole of `wrangler deploy --dry-run`, which makes the bundle a deploy uploads.':
    'フレームワークのビルドは、`opennextjs-cloudflare build` が実行する `next build` が書き出す `.next/trace-build` の `next-build` スパンです。アダプターの処理は、このコマンドの残りすべて（前段の設定の読み込み、後段のパッチとバンドル、そのあいだの `pnpm` と Next.js の CLI の起動。これらは切り分けられません）に、デプロイがアップロードするバンドルを作る `wrangler deploy --dry-run` の全体を加えたものです。',
  'One `vite build`, which bundles, prerenders and writes the Workers output; it prints no timestamps and has no adapter step, so the whole command is the framework build.':
    '`vite build` 1 回で、バンドル、プリレンダー、Workers 向け出力の書き出しまでを行います。タイムスタンプを出力せず、アダプターの段階もないため、コマンド全体をフレームワークのビルドとしています。',

  // As runs until 2026-12-26 recorded them.
  'Without it Next.js 16.5.3 asks `node:zlib` to inflate the page’s resume data with a 500 MiB limit, `workerd` refuses any limit above 128 MiB, Next.js falls back to a data-only resume, and the dynamic parts never reach the document: all four features fail. With it, three pass.':
    'この設定がないと、Next.js 16.5.3 はページの再開用データを 500 MiB の上限で展開するよう `node:zlib` に求めますが、`workerd` は 128 MiB を超える上限を受け付けません。Next.js はデータのみの再開にフォールバックし、動的な部分がドキュメントに届かなくなるため、4 つの機能がすべて不合格になります。設定すると 3 つが合格します。',
  'Revalidating the tag of the `"use cache"` entry in the prerendered shell never replaces the shell: the request that regenerates it hangs in `workerd` and is cancelled. The runtime entry’s tag does work. The build itself warns that Cache Components are not fully supported on Cloudflare yet.':
    'プリレンダー済みシェルに含まれる `"use cache"` エントリーのタグを再検証しても、シェルは置き換わりません。シェルを再生成するリクエストが `workerd` 内でハングし、キャンセルされます。リクエスト時に作られるエントリーのタグは機能します。ビルド自体も、Cache Components は Cloudflare ではまだ完全には対応していないと警告します。',
  'Passes only with the undocumented `maxPostponedStateSize` setting above; with the documented setup alone the shell is served and nothing dynamic follows it. The same holds for streaming and for Cache Components.':
    '上記の、ドキュメントにない `maxPostponedStateSize` の設定がある場合に限り合格します。ドキュメントどおりの設定だけでは、シェルは配信されますが、動的な部分が続きません。ストリーミングと Cache Components も同じです。',
  'vinext 1.4.9 has no partial prerendering. A page with a request-time hole is rendered whole for each request: the shell does reach the client before the delayed parts, but it is rendered on demand, and its `"use cache"` entry is made by the running Worker rather than by the build. With `prerender` on, the build records `/` as skipped ("dynamic"). The package’s README lists Cache Components and partial shells as a known gap.':
    'vinext 1.4.9 には Partial Prerendering がありません。リクエスト時に決まる部分を含むページは、リクエストごとに全体がレンダリングされます。シェルは遅延させた部分より先にクライアントへ届きますが、リクエスト時にレンダリングされたもので、その `"use cache"` エントリーはビルドではなく稼働中の Worker が作ります。`prerender` を有効にすると、ビルドは `/` をスキップ（"dynamic"）と記録します。パッケージの README も、Cache Components と部分的なシェルを既知の未対応点に挙げています。',
};
