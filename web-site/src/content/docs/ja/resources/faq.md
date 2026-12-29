---
title: よくある質問
description: Upwind についてよくある質問に短くお答えします。OpenNext、vinext、Vercel との違い、費用、アプリとデータの移し方、Workers でのキャッシュとサイズ、`next dev` と `next build`、Windows、Bun、ローカルデータを取り上げます。
---

各回答には、詳しく解説したページへのリンクがあります。

## Upwind を選ぶ

### Upwind をひとことで言うと？

いつもの `next build` の出力を、必要なものがすべて揃った 1 つのデプロイにまとめ、Cloudflare Workers、Node.js サーバー、またはバンドルを受け入れるホストで配信します。Next.js 公式の Adapter API を使うので、Next.js のフォークもアプリの書き換えも要りません。実際の使い方は [Upwind とは](/docs/get-started/what-is-upwind)で説明しています。

### OpenNext や vinext とどう違いますか？

Upwind はアプリ自身の `next build` を実行し、その出力を Adapter API を通じて Next.js から直接受け取ります。OpenNext も `next build` を実行しますが、その standalone 出力を後から Worker に変換します。vinext は `next build` を実行せず、Next.js の API を Vite 上で再実装しています。

この違いは結果に表れています。Next.js 自身のデプロイ用テストで、Upwind の失敗は 0 件、OpenNext は 1,109 件、vinext は 1,147 件でした。テスト結果とビルド時間、選び方は [Upwind・OpenNext・vinext の比較](/docs/resources/comparison)にまとめています。

### Vercel と比べて何が良くなりますか？

安く始められて、配信するネットワークが広くなります。Cloudflare の Workers Paid はアカウント全体で月 5 ドルから使え、データ転送に料金がかかりません。Vercel Pro は月 20 ドルからで、有料メンバーを 1 人増やすごとに 20 ドルが加わります。Cloudflare のネットワークは 330 以上の都市に、Vercel の CDN は 94 の都市にあります。出典は [Vercel から Cloudflare へ](/docs/resources/comparison#from-vercel-to-cloudflare)にあります。

### Upwind を本番で使えますか？

使えます。このサイトも Upwind でビルドし、Upwind で動かしています。リリースを支えているのは次の 3 つです。

- **Next.js 自身のテストを、毎晩実行しています。** Next.js がデプロイの確認に使うテストスイートを、Upwind の 2 つのターゲットである Workers ランタイムと Node.js の両方で実行します。0.9.0 での失敗は、[Workers](https://github.com/arkorlab/upwind/actions/runs/51968340983) でも [Node.js](https://github.com/arkorlab/upwind/actions/runs/51972299688) でも 0 件でした。
- **新しいバージョンには、動くことを確かめてから切り替わります。** `upwind deploy` は、公開中のバージョンの隣に新しいバージョンを置き、[`deploy.checks`](/docs/reference/configuration#checks) に書いたページをリクエストして、応答を確かめてから切り替えます。`upwind rollback` を使えば、標準で直近 5 つのどれにでも戻せます。
- **パッケージの出どころを確認できます。** npm のリリースはすべて、公開リポジトリーの CI がビルドし、[プロビナンス](https://docs.npmjs.com/generating-provenance-statements)付きで公開しています。

Upwind のバージョンは 0.x です。バージョンを固定し、更新するときは全パッケージをまとめて上げてください。各リリースの変更点は[リリース状況](/docs/resources/release-status)にあります。

### 費用はかかりますか？

Upwind は MIT License と Apache License 2.0 のいずれかを選べるオープンソースで、無料です。費用がかかるのは実行環境です。

- **インストール、ビルド、プレビュー**にアカウントは要らず、費用もかかりません。
- **自分の Cloudflare アカウントで動かす場合**は、Workers Paid が[アカウント全体で月 5 ドルから](https://developers.cloudflare.com/workers/platform/pricing/)です。月 1,000 万リクエストまでを含み、データ転送に料金はかかりません。デプロイのファイルは R2 に置きます。R2 には[独自の無料枠](https://developers.cloudflare.com/r2/pricing/)があります。
- **[Node.js ターゲット](/docs/deploy/node)**の費用は、動かすサーバーの分だけです。

### Cloudflare アカウントは必要ですか？

**開発、ビルド、プレビューには不要です。** `upwind dev` と `upwind preview` は D1、KV、R2 を手元のマシンで動かし、`upwind build` は `.arkor/` を手元に書き出します。どれもアカウントやトークンを求めません。

必要になるのは、[`upwind deploy`](/docs/deploy/cloudflare) で自分の Cloudflare アカウントにデプロイするときと、モデルが Cloudflare 上で動く [Workers AI](/docs/storage/ai) を開発中に呼び出すときです。Node.js ターゲットや、[Arkor](https://www.arkor.dev/) のようにバンドルを受け入れるホストを使う場合は、自分の Cloudflare アカウントは要りません。

### Upwind には Cloudflare の Workers Paid が必要ですか？

`upwind deploy` で自分のアカウントにデプロイする場合は必要です。1 つのデプロイは複数の Worker で構成され、Workers Paid の上限に合わせて作られています。デプロイするまでの作業と、[Node.js ターゲット](/docs/deploy/node)には要りません。

### 対応する Next.js のバージョンは？

Next.js 16.2 以降の 16.x（`>=16.2.0 <17`）です。Next.js の Adapter API は 16.2 で安定版になりました。Upwind が当てるパッチは、この範囲の各リリースに対して毎日検証しています。リリースごとの内容は [Next.js の対応状況](/docs/concepts/nextjs-support)をご覧ください。

### Pages Router に対応していますか？

はい。App Router と一緒でも、Pages Router だけでも使えます。`getStaticProps`、`getServerSideProps`、API ルート、クライアント側ルーターが要求する `_next/data` の出力に対応しています。Server Components や Server Actions から Partial Prerendering、Cache Components まで、App Router の機能にも対応しています。[Next.js の対応状況](/docs/concepts/nextjs-support)をご覧ください。

### webpack でも使えますか？

はい。`next.config` に `adapterPath` を設定し、`next build --webpack` を実行してください。静的エクスポートに対応しています。サーバーレンダリングするページも、Cloudflare Workers 向けに実験的にビルドできます。`upwind dev` と `upwind build` は、Next.js 16 の標準である Turbopack を使います。:badge[次のリリース]{tone="next"} `upwind build --webpack` と `upwind deploy --webpack` は webpack でビルドします。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app#webpack)をご覧ください。

### Windows で動きますか？

はい。2026-12-25 に、新しいアプリと [Cache Components のサンプル](/docs/deploy/cache-components)を 0.9.0 で [Windows 上](https://github.com/arkorlab/upwind/actions/runs/51794038648)でビルドし、どちらも `upwind preview --check` のすべての確認に通りました。

### 誰が Upwind を開発していますか？

[Arkor](https://www.arkor.dev/) とコントリビューターが、[github.com/arkorlab/upwind](https://github.com/arkorlab/upwind) で公開しながら開発しています。Arkor は Upwind のバンドルを配信するホストの 1 つで、Upwind は Arkor に依存しません。バンドルの形式と、エッジと Function の間のプロトコルは[公開されている](/docs/reference/protocol)ので、どのホストでも配信できます。

## アプリを移す

### Vercel を使い続けたまま Cloudflare Workers を試せますか？

試せます。`npx upwind@latest try` は一時的なコピーをビルドして確認するので、アプリも Vercel のプロジェクトも変わりません。次にブランチで Upwind を追加し、`upwind build` と `upwind preview` を実行すると、手元の Workers ランタイムでアプリを配信できます。Cloudflare アカウントは不要です。

### 同じアプリを Vercel にもデプロイできますか？

はい。このサイトと同じように、1 つのコミットから両方にデプロイできます。Vercel 上では、`upwind build` は Vercel 自身のビルドに任せます。`next.config` でも、`VERCEL` が設定されていないときだけアダプターを指定してください。書き方は [Vercel へのデプロイ](/docs/deploy/vercel#make-nextconfig-conditional)にあります。

### ページで Upwind から何かをインポートする必要はありますか？

いいえ。ページ、レイアウト、Route Handler で Upwind からインポートするものはありません。`next.config` で一度だけアダプターを指定し、スクリプトで `upwind` を実行します。アプリに入る Upwind のコードは、ストレージ用の `@stayingupwind/sdk` やログイン用の `@stayingupwind/auth` など、自分で選んだものだけです。そのため [Upwind の削除](/docs/get-started/existing-app#remove-upwind)も一度の変更で済みます。

### 移行後もアプリが動くことはどう確認しますか？

`upwind build` を実行してから `upwind preview --check` を実行してください。ビルドを手元の Workers ランタイムで配信し、プリレンダリングしたすべてのルート、すべてのファイル、すべてのアプリ用 Function と、`deploy.checks` に書いたパスにリクエストします。失敗したものを表示し、1 つでもあれば終了コード 1 で終了します。プレビューのストレージは空の状態で始まります。ログイン後のページのように自分のデータを使うページは、最初のデプロイの `workers.dev` アドレスで開いて確かめ、それからドメインを向けてください。

### 今使っている KV・R2・D1 をそのまま接続できますか？

できます。`deploy.bindings` に ID かバケット名で書けば、入っているデータごと、アプリから読み書きできます。今そのストアを使っている Worker も、そのまま使い続けられます。[すでにあるストアを使う](/docs/deploy/cloudflare#stores-you-already-have)をご覧ください。

0.9.0 で今のデータを使い続ける方法は 2 つあります。

- **コピーする。** `deploy.storage` に書いたストアは `upwind deploy` が作り、同じプロジェクトのその後のデプロイもすべて同じストアを使います。D1、KV、R2 のコピーに使うコマンドは[データをコピーする](/docs/get-started/from-opennext#copy-your-data)にあります。
- **今の場所に置いたまま使う。** そのストアをバインドした Worker から、Service Binding でアプリに応答できます。Service Binding は [`deploy.bindings`](/docs/deploy/cloudflare#resources-already-on-your-account) で指定します。

`deploy.storage` に書くのは名前と種類で、既存のストアの ID は指定できません。このプロジェクトが作っていない同名のストアがアカウントにある場合は、そのストアには触れずにデプロイを止めます。

### 今使っている PostgreSQL・MySQL・MongoDB・Redis はそのまま使えますか？

使えます。アプリのドライバーも今のままです。そのまま動くクライアントと、それぞれの接続方法は、[PostgreSQL、MySQL、MongoDB、Redis](/docs/storage/external-databases)をご覧ください。

### 使っている npm パッケージは Cloudflare Workers で動きますか？

ほとんどのパッケージは、インストールしたまま動きます。PDF や Office のファイル、メール、AI の SDK、サインイン、Markdown などです。`bcrypt` や `better-sqlite3` のように、ネイティブアドオンなしでは何もできないパッケージは、別のものに置き換えます。多くには代わりがあります。確認したパッケージとそれぞれの代わりは、[npm パッケージ](/docs/develop/npm-packages)にまとめています。そこにないパッケージは、`upwind preview` で試せます。ビルドを手元の Workers ランタイムで動かすコマンドです。

### Hyperdrive の接続や Service Binding は、そのまま使えますか？

使えます。`deploy.bindings` に書き、コードでは [`env` から読みます](/docs/deploy/cloudflare#read-a-binding-in-your-code)。別の Worker の Durable Object、Secrets Store のシークレット、Cloudflare Images も同じ方法でバインドできます。[アカウントにすでにあるリソース](/docs/deploy/cloudflare#resources-already-on-your-account)をご覧ください。

### Hono など、Next.js の手前で動かしているコードはどうなりますか？

Upwind は Next.js アプリから Worker を作るので、自前の Worker エントリーの役割は次の 3 つのどれかに移します。

- **`proxy.ts`**: ページの前に行う処理。
- **Route Handler**: 自分でリクエストに応答する処理。
- **別の Worker**: Service Binding を通してアプリから呼び出すか、ドメインのパスで振り分けます。

### 自分の Durable Object クラスをデプロイできますか？

はい。クラスを専用の Worker としてデプロイし、その名前空間を `deploy.bindings` に `type: 'durable-object'` で指定してアプリにバインドします。アプリ自身がエクスポートするクラスは、`upwind dev` と、それをバインドするホストで動きます。`upwind deploy` は、アカウントを変更する前にそのビルドを拒否します。[Durable Objects](/docs/storage/durable-objects) をご覧ください。

### Upwind を削除するには？

`next.config` から `adapterPath` を削除し、スクリプトを `next dev` と `next build` に戻してパッケージをアンインストールします。コードが `@stayingupwind/sdk` や `@stayingupwind/auth` をインポートしている場合は、先にその部分を置き換えます。[Upwind の削除](/docs/get-started/existing-app#remove-upwind)をご覧ください。

## デプロイ先での動作

### 無効化はほかの isolate にも届きますか？

届きます。`revalidateTag`、`revalidatePath`、`updateTag` は、どの isolate で呼んでも、1 回の呼び出しでデプロイ全体のエントリーを無効にします。リクエストの多い isolate は数秒以内に、しばらくリクエストがなかった isolate は次のリクエストで無効化を知るため、そのリクエストには以前のページが返ることがあります。自分の書き込み結果をすぐに必要とするクライアントは、その書き込みを行った Server Action の応答から受け取ってください。[キャッシュ](/docs/concepts/caching#tags-and-invalidation)をご覧ください。

### `next/image` は、最初から画像を最適化しますか？

`deploy.images` を `true` にすると、`next/image` は Cloudflare Images で画像を変換します。[月 5,000 種類までの変換は無料](https://developers.cloudflare.com/images/pricing/)です。設定しない場合は、元の画像をそのまま配信します。Node.js ターゲットでは、設定なしで `sharp` が画像を最適化します。

### アプリが大きすぎて 1 つの Worker に収まらない場合はどうなりますか？

Upwind が複数の Worker に分割します。設定は要りません :badge[次のリリース]{tone="next"}。1 つの Worker には 64 MiB まで入るので、ほとんどのアプリは収まります。ビルドが上限を超えそうなときは、まずプリレンダリングした大きなページから順に必要な分だけ Worker の外に出し、ストレージから配信します。それでも収まらない場合、`upwind deploy` はルートを複数の Worker に分け、各リクエストを担当の Worker に届けます。1 つのルートだけで Worker の上限を超えるなど、分割しても収まらない場合はビルドが失敗し、[何が大きすぎるかを表示します](/docs/develop/large-apps#when-an-app-cannot-be-split)。

0.10.0 までは、それでも収まらないアプリのビルドは失敗し、大きいモジュールを 5 つ表示します。[大規模アプリケーション](/docs/develop/large-apps)をご覧ください。

### ビルドは成功するのに Workers で動かないのはなぜですか？

`next build` は Node.js で動き、Workers はそれとは別のランタイムだからです。Workers では、リクエスト時に読み取れるディスクがなく、`node:vm` でコードを評価できず、ネイティブアドオンも読み込めません。プリレンダリングするページは Node.js でレンダリングされるため、ビルド中には問題が現れません。

Upwind はビルド中にこうした問題を調べ、見つかった場合は理由と直し方を示してビルドを失敗させます。[ビルドに失敗した場合](/docs/get-started/existing-app#if-the-build-fails)をご覧ください。:badge[次のリリース]{tone="next"} そのコードがなくてもアプリのほかの部分が動く場合は、ビルドを続けてパッケージ名を示します。[ビルドが知らせること](/docs/develop/npm-packages#what-the-build-tells-you)をご覧ください。

リクエストに応答して初めて現れる問題は、`upwind preview --check` が見つけます。メッセージの一覧は[トラブルシューティング](/docs/resources/troubleshooting)にあります。

### Arkor Hosting は必要ですか？ Node.js サーバーを複数台で動かせますか？

Arkor Hosting は必要ありません。自分の Cloudflare アカウントにデプロイするか、[Node.js 向けのビルド](/docs/deploy/node)を好きなサーバーやコンテナで動かせます。Arkor はこのサイトを配信しているホストで、自分のアカウントを管理せずに使いたい場合に選べます。

Node.js サーバーは、ロードバランサーの後ろに複数台並べて動かせます。`next start` と同じようにキャッシュはサーバーごとに別々なので、1 台でタグを無効化しても、ほかのサーバーには伝わりません。Cloudflare Workers では、1 つのキャッシュをデプロイ全体で使います。

## 開発する

### `next dev` や `next build` を引き続き実行できますか？

はい。Upwind はプロジェクトで使っている Next.js をそのまま利用します。

- **`next dev`** は従来どおりアプリを配信します。`/__upwind` とローカルストレージはありません。`@stayingupwind/sdk` でストレージを読み出すと例外が発生し、`next dev` を直接実行したことが原因と考えられる旨が表示されます。
- **`next build`** は、`next.config` に `adapterPath` を設定しておけば `upwind build` と同じように `.arkor/` バンドルを書き出します。プリレンダリング中にストレージを読むページにローカルストレージは提供されず、Upwind のランタイムキャッシュも組み込まれません。

新規プロジェクトのスクリプトは `upwind dev` と `upwind build` を実行します。[開発サーバー](/docs/develop/dev-server)と[ビルド出力](/docs/concepts/build-output)をご覧ください。

### start スクリプトがないのはなぜですか？

標準のデプロイ先では、自分で起動するものがないためです。`upwind build` が `.arkor/` に書き出すのは、必要なときに動く Cloudflare Workers 向けの Function です。そのため `create-upwind` で作るプロジェクトには `dev`、`build`、`preview` のスクリプトがあり、`start` はありません。

| 目的                                   | 方法                                                                                                            |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| ビルド済みのアプリをローカルで実行する | `pnpm preview` を実行します。`upwind preview` がデプロイ先と同じ方法で `.arkor/` を配信します                   |
| Node.js サーバーでアプリを配信する     | `upwind build --target=node` でビルドし、スクリプトに `"start": "upwind start"` を追加します                    |
| デプロイする                           | `upwind deploy` で自分の Cloudflare アカウントにデプロイするか、バンドルを配信するホストに `.arkor/` を渡します |

`next start` は従来どおり、Next.js 自身のサーバーで `.next/` を配信します。Upwind がビルドしたバンドルは使いません。[プレビュー](/docs/deploy/preview)と [Node.js](/docs/deploy/node) をご覧ください。

### pnpm の代わりに npm、Yarn、Bun を使えますか？

はい。`create-upwind` は起動に使ったパッケージマネージャー（`npm create upwind`、`yarn create upwind`、`bun create upwind`）か、`--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun` で指定したものを使います。このドキュメントではどのコマンドも 4 種類の実行方法を掲載しています。

### Bun で動きますか？

[パッケージマネージャー](#can-i-use-npm-yarn-or-bun-instead-of-pnpm)として使えます。開発とビルドを Bun 自体で実行する機能も、実験的機能として使えます。開発とビルドは Bun 1.4.5 でテストしています。コマンドの前に `bun --bun` を付けてください。

```sh
bun --bun upwind dev
bun --bun upwind build
bun --bun upwind build --target=node   # その後: bun --bun upwind start
```

Cloudflare へのデプロイは、どちらの場合も Workers ランタイムで動きます。Bun で実行したときの違いは次のとおりです。

- **ビルドは 1 つのワーカーでページをレンダリングします。** `experimental.cpus` の値は関係しません。ワーカースレッドを有効にする独自のアダプターでは、`experimental.cpus` を `1`、`experimental.memoryBasedWorkersCount` を `false` に自分で設定してください。設定しないと、その旨を表示してビルドが止まります。
- **Node.js ターゲットでは**、生の TypeScript を含む依存関係を持つアプリは Node.js でビルドしてください。型を取り除くだけで実行できるかを Node.js が調べます。

詳しくは [CLI の README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds)（英語）をご覧ください。

### モノレポで使えますか？

はい。アプリのディレクトリーから `upwind dev` と `upwind build` を実行するか、`upwind dev apps/web` のようにディレクトリーを渡します。Next.js とアダプターはアプリのディレクトリーを基準に解決されるので、アプリから解決できる場所にインストールしてください。[モノレポと pnpm](/docs/get-started/existing-app#monorepos-and-pnpm) をご覧ください。

### Upwind をアップグレードするには？

プロジェクト内の Upwind パッケージを一度に同じバージョンに更新し、再ビルドします。対象は `upwind`、`@stayingupwind/adapter`、使用している場合は `@stayingupwind/sdk` と `@stayingupwind/auth` です。

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

各パッケージは共通のバージョンを使い、リリースごとに変わる形式でやり取りします。[バージョン管理](/docs/resources/release-status#versioning)をご覧ください。

### Next.js のデプロイアダプターとは何ですか？

`next build` の実行中に Next.js が読み込み、ビルドの出力をプラットフォームが配信できる形に変えるモジュールです。[Adapter API](https://nextjs.org/docs/app/api-reference/adapters) は Next.js 16.2 で安定版になり、誰でもアダプターを作れます。Upwind のアダプターは `@stayingupwind/adapter` です。Cloudflare Workers 用のバンドルか、Node.js サーバーを書き出します。

### `next.config` でパッケージ名の代わりに `createRequire` を使うのはなぜですか？

Next.js は自身の場所を基準に `adapterPath` を解決します。pnpm のデフォルトのような厳密な `node_modules` 構成で `'@stayingupwind/adapter'` とだけ指定すると、Next.js の隣を探しても見つかりません。`next.config` から解決すれば、プロジェクトにインストールしたものを指定できます。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app#why-createrequire-and-not-the-package-name)をご覧ください。

### `.arkor/` には何が入っていますか？ コミットしますか？

`.arkor/` にはデプロイに必要なものがすべて入っています。ビルド内容を記述した `bundle.json`、プリレンダリング済みの各ページと各静的ファイルをハッシュ名で保存したもの、それ以外を配信する Function です。ビルドのたびに一から書き出します。

コミットしないでください。`create-upwind` で作成したプロジェクトでは `.gitignore` に登録されています。CI がビルドし、ホストがデプロイする成果物なので、内容を調べたり保管したりするには CI の成果物として保存します。[ビルド出力](/docs/concepts/build-output)をご覧ください。

### ローカルデータの保存場所とリセット方法は？

プロジェクトルートの `.upwind/` にあります。

| パス                  | 内容                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------ |
| `.upwind/d1/`         | ローカルの D1 データベース                                                           |
| `.upwind/kv/`         | ローカルの KV 名前空間                                                               |
| `.upwind/r2/`         | ローカルの R2 バケット                                                               |
| `.upwind/owners/`     | 現在ストレージを使用中のプロセスの情報。同時に 1 プロセスだけが使用できます          |
| `.upwind/auth/secret` | `@stayingupwind/auth` の開発用署名シークレット。再起動してもセッションを維持できます |

これは手元のマシン専用で、各デプロイのストレージとは独立しています。`create-upwind` で作成したプロジェクトでは `.gitignore` に登録されています。空のストレージでやり直すには、開発サーバーを停止して `.upwind/` を削除します。次に `upwind dev` を実行すると再作成されます。

:::caution
`.upwind/` を削除するとローカルデータは失われ、復元できません。クラッシュ後に残ったロックを解除する場合は `.upwind/owners/` だけを削除してください。
:::

[ストレージ](/docs/storage/overview)をご覧ください。

### 新規プロジェクトに `AGENTS.md` があるのはなぜですか？

これは Next.js 自身のファイルと一字一句同じものです。コーディングエージェントに対し、使用中の Next.js が学習時より新しいことを伝え、コードを書く前に `node_modules/next/dist/docs/` のドキュメントを読むよう指示します。`create-upwind` は `create-next-app` と同じ方法で生成し、`upwind dev` は `next dev` と同様にプロジェクトの Next.js に内容を最新に保たせます。

生成しないようにするには、`next.config` で Next.js の設定 `agentRules: false` と、Next.js 16.5 では `experimental.agentUpgrade: false` を指定します。[コーディングエージェント](/docs/get-started/agents)をご覧ください。

### `/__upwind` を読み取れるのは誰ですか？

標準では、手元のマシンだけです。`upwind dev` は `127.0.0.1` で待ち受けます。`/__upwind` は開発サーバー自身のページで、各バージョン、アドレス、ディスク上のプロジェクトディレクトリー、Next.js の準備ができたかどうかを返します。次の 4 つのルールがあります。

- **`GET` と `HEAD` のみ受け付けます。**
- **`access-control-allow-origin` ヘッダーは一切返しません。** 別オリジンのページからリクエストを送れても、レスポンスは読めません。
- **`cache-control: no-store`** を指定して、キャッシュにコピーを残しません。
- **リクエストに含まれるすべてのホスト名**（`Host` と各 `X-Forwarded-Host`）が、IP アドレス、`localhost`、`*.localhost` 形式の名前、`--hostname` に渡した名前のいずれかに該当する場合だけ応答します。DNS リバインディングを行うドメインのページが同一オリジンを装い、ディスク上のプロジェクトの場所を読み取ることはできません。

`--hostname` を指定すると、ネットワーク内でそのポートに接続できる人なら誰でも `/__upwind` を `projectDir` も含めて読めます。[フロントドア](/docs/concepts/front-door)をご覧ください。

### `upwind dev` が 2 つのプロセスを動かすのはなぜですか？

自分で起動するのは監視プロセスで、これが子プロセスとして開発サーバーを起動します。`next.config` など監視対象のファイルを変更したり、Next.js の開発用オーバーレイで「restart」を押したりすると、子プロセスが終了し、監視プロセスが新しい子プロセスを起動します。Node.js では実行中の Next.js が読み込んだモジュールをアンロードできないため、再起動には新しいプロセスが必要です。`next dev` が 2 プロセスなのも同じ理由です。

Ctrl-C を押すか、自分で起動したプロセスに `SIGINT` か `SIGTERM` を送ると両方が停止します。

### Upwind は利用状況のデータを収集しますか？

はい。`upwind` と `create-upwind` のコマンドは、匿名の利用状況データを送信します。実行したコマンド、指定したオプションの名前、かかった時間、成功したかどうか、Node.js、Next.js、Upwind のバージョンなどです。コード、ファイル名やパス、環境変数、オプションの値、エラーメッセージは送信しません。各マシンで初めてデータを送信する実行では、その旨を表示します。

`upwind telemetry disable` を実行すると、そのマシンでは送信しなくなります。`UPWIND_TELEMETRY_DISABLED=1` か `DO_NOT_TRACK=1` を設定すると、CI のジョブなど、設定した環境では送信しません。収集する内容の一覧は[テレメトリーの説明](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md)（英語）に、すべての設定は[環境変数](/docs/reference/environment-variables#telemetry)にあります。

### バグ報告や質問はどこで受け付けていますか？

Upwind と Next.js のバージョン、出力の全文を添えて GitHub で [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。該当するメッセージが[トラブルシューティング](/docs/resources/troubleshooting)に載っているかもしれません。セキュリティー上の問題は公開せず、[`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md)（英語）の手順に従って報告してください。

## 関連ページ

::::cards
:::card{title="Upwind とは" href="/docs/get-started/what-is-upwind"}
選ばれる理由と、できること、どんな人に向いているかを説明します。
:::

:::card{title="Upwind・OpenNext・vinext の比較" href="/docs/resources/comparison"}
テスト結果、ビルド時間、料金を、出典とあわせて紹介します。
:::

:::card{title="トラブルシューティング" href="/docs/resources/troubleshooting"}
各メッセージとその原因、対処法を紹介します。
:::

:::card{title="Cloudflare へのデプロイ" href="/docs/deploy/cloudflare"}
デプロイに必要なものと、アカウントに作られるものを説明します。
:::
::::
