---
title: よくある質問
description: Upwind を使い始めるときによくある質問にお答えします。アカウント、`next dev` と `next build`、start スクリプトがない理由、`/__upwind`、`AGENTS.md`、ローカルデータ、対応バージョン、リリース内容を取り上げます。
---

各回答には、詳しく解説したページへのリンクがあります。ここでは npm で公開中の 0.8.0 について説明します。0.7.0 からの変更点は[リリース状況](/docs/resources/release-status#what-changed-from-070)をご覧ください。

OpenNext や vinext との違い、移行後にアプリを確認する方法、無効化がほかの isolate に届くかどうかは、[その他のよくある質問](/docs/resources/common-questions)をご覧ください。

## Upwind をひとことで言うと？

Upwind は Next.js 公式の Adapter API を使って、いつもの `next build` の出力をデプロイに必要なものがすべて揃った `.arkor/` にまとめ、Cloudflare Workers、Node.js サーバー、またはバンドルを受け入れるホストで配信します。Next.js のフォークもアプリの書き換えも不要です。実際の使い方は [Upwind とは](/docs/get-started/what-is-upwind)で説明しています。

## Cloudflare アカウントは必要ですか？

**開発やビルドには不要です。** `upwind dev` は手元のマシンで `.upwind/` を使って D1 データベース、KV 名前空間、R2 バケットと、使用するすべての Durable Objects を動かします。`upwind build` はローカルに `.arkor/` を書き出します。どちらもアカウントやトークンは求めません。

アカウントが必要なのは次の 2 つの場合です。

- **開発中に Workers AI を使う場合。** 推論は Cloudflare 上で実行するため、`upwind dev --remote-ai` は `CLOUDFLARE_ACCOUNT_ID` と `CLOUDFLARE_API_TOKEN` を使って接続します。フラグを省くと `ai.run()` は例外を投げますが、ほかのストレージはすべて使えます。[Workers AI](/docs/storage/ai) をご覧ください。
- **自分のアカウントにデプロイする場合。** `upwind deploy` を使います。[Cloudflare へのデプロイ](/docs/deploy/cloudflare)をご覧ください。

[Arkor](https://www.arkor.dev/) のようにバンドルを受け入れるホストを使う場合は、自分で Cloudflare アカウントを用意する必要はありません。Node.js をターゲットにする場合も不要です。

## `next dev` や `next build` を引き続き実行できますか？

はい。Upwind はプロジェクトで使っている Next.js をそのまま利用します。

- **`next dev`** は従来どおりアプリを配信します。フロントドアを通らないので、`/__upwind` もローカルストレージもありません。`@stayingupwind/sdk` でストレージを読み出すと例外が発生し、`next dev` を直接実行したことが原因と考えられる旨が表示されます。ストレージを使わないアプリなら、ほかに違いはありません。
- **`next build`** は、`next.config` に `adapterPath` を設定しておけば `upwind build` と同じ `.arkor/` バンドルを書き出します。ただし違いが 2 つあります。ローカルストレージが提供されないため、プリレンダリング中にストレージを読むページはビルドに失敗します。また、`upwind build` は環境変数で Upwind のランタイムキャッシュをアダプターに指定しますが、`next build` を直接実行するとこの指定がありません。

新規プロジェクトのスクリプトは `upwind dev` と `upwind build` を実行します。[開発サーバー](/docs/develop/dev-server)と[ビルド出力](/docs/concepts/build-output)をご覧ください。

## start スクリプトがないのはなぜですか？

デフォルトのデプロイ先では、自分で起動するものがないためです。`upwind build` が Cloudflare Workers 向けに書き出す `.arkor/` には、エッジの背後で必要なときに動く Function が入っています。常駐させるサーバープロセスがないため、`create-upwind` で作るプロジェクトには `dev`、`build`、`preview` のスクリプトがあり、`start` はありません。

目的に合わせて次のように実行できます。

| 目的                                   | 方法                                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| ビルド済みのアプリをローカルで実行する | `pnpm preview` を実行します。`upwind preview` がデプロイ先と同じ方法で `.arkor/` を配信します。新規プロジェクトにはこのスクリプトが入っています |
| Node.js サーバーでアプリを配信する     | `upwind build --target=node` でビルドし、スクリプトに `"start": "upwind start"` を追加します                                                    |
| デプロイする                           | `upwind deploy` で自分の Cloudflare アカウントにデプロイするか、バンドルを配信するホストに `.arkor/` を渡します                                 |

`next start` も従来どおり使えます。配信するのは Next.js 自身のサーバーで動く `.next/` で、Upwind がビルドしたバンドルは使いません。[プレビュー](/docs/deploy/preview)と [Node.js](/docs/deploy/node) をご覧ください。

## Upwind を本番で使えますか？

Upwind は **1.0 リリース前**であることを明記しています。デプロイ用バンドルには独自のバージョンがあり、形式が安定するまでは変更される見込みです。どのリリースも直前のマイナーバージョンとの互換性を保つ仕組みを持たないため、前のリリースで生成したものが使えなくなる場合があります。

Upwind のバージョンは固定し、更新するときはリリースノートを読んでから Upwind の全パッケージをまとめてアップグレードし、再ビルドしてください。アダプターのパッチは対応範囲の Next.js の全リリースに対して毎日検証しており、既知の制限は [Upwind が配信できるもの](/docs/concepts/nextjs-support)に記載しています。安定したバンドル形式や廃止までの猶予期間など、1.0 での保証が必要な場合は、それらが整うまでお待ちください。[リリース状況](/docs/resources/release-status)をご覧ください。

## 対応する Next.js のバージョンは？

`upwind`、`@stayingupwind/adapter`、`@stayingupwind/auth` がピア依存関係として指定するのは **Next.js 16.2 以降の 16.x**（`>=16.2.0 <17`）です。Next.js の Adapter API は 16.2 で安定版になりました。

- **16.2 から 16.5 までビルドできます。** `create-upwind` で作成したプロジェクトは `^16.5.3` を指定します。Upwind 0.4.0 のままでは 16.5 をビルドできません。[0.4.0 からのアップグレード](/docs/resources/release-status#upgrading-from-040)をご覧ください。
- **16.2** でも動きますが、プリレンダリング結果を分類する機能がないため、ビルド時に `/_next/static/immutable/*` を無効にし、その旨を表示します。
- **16.3** で初めて `AGENTS.md` のエージェント向けルールと、ホスト向けのクライアント計装が導入されました。
- **Upwind は警告を表示します。** 対象は、Upwind が把握している最新のセキュリティーリリース（0.8.0 では 16.5.2）より古い Next.js です。警告で処理が止まることはありません。

Adapter API だけでは対応できない箇所には、アダプターが Next.js の出力にパッチを当てます。全パッチを対応範囲内の Next.js の各リリースに対して毎日検証しています。[Next.js の対応状況](/docs/concepts/nextjs-support)をご覧ください。

## Pages Router に対応していますか？

はい。両ルーターとも同じ方法でビルドします。`getStaticProps`、`getServerSideProps`、API ルート、クライアント側ルーターが要求する `_next/data` の出力に対応します。App Router の Server Components、ストリーミング、Server Actions、Partial Prerendering、Cache Components にも対応しています。[Next.js の対応状況](/docs/concepts/nextjs-support)をご覧ください。

## ページで Upwind から何かをインポートする必要はありますか？

いいえ。ページ、レイアウト、Route Handler で Upwind からインポートするものはありません。`next.config` で一度だけアダプターを指定し、スクリプトで `upwind` を実行します。アプリに入る Upwind のコードは、ストレージ用の `@stayingupwind/sdk` やログイン用の `@stayingupwind/auth` など、自分で選んだものだけです。そのため [Upwind の削除](/docs/get-started/existing-app#remove-upwind)も一度の変更で済みます。

## pnpm の代わりに npm、Yarn、Bun を使えますか？

はい。`create-upwind` は起動に使ったパッケージマネージャー（`npm create upwind`、`yarn create upwind`、`bun create upwind`）か、`--use-npm`、`--use-pnpm`、`--use-yarn`、`--use-bun` で指定したものを使います。判別できない場合は npm を使います。このドキュメントではどのコマンドも 4 種類の実行方法を掲載しています。

Yarn Plug'n'Play には違いが 1 つあります。パッケージを圧縮したまま使うため、`create-upwind` はインストール済みの Next.js に `AGENTS.md` を生成させることができず、同梱版をそのまま使います。その旨が表示されますが、ファイルの内容に不足はありません。

ここまではパッケージのインストールの話です。Upwind 自体を Bun で実行する機能は[実験的](/docs/resources/common-questions#does-it-work-with-bun)です。

## webpack でも使えますか？

`upwind dev` は Next.js 16 のデフォルトである Turbopack を使い、`--webpack` を受け付けません。ビルドは Turbopack と、静的エクスポートでの webpack に対応しています。Workers でサーバーレンダリングするページの webpack ビルドにも実験的に対応しています。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app#webpack)をご覧ください。

## `/__upwind` を読み取れるのは誰ですか？

`/__upwind` は開発サーバーのフロントドアが提供するエンドポイントで、各バージョン、アドレス、ディスク上のプロジェクトディレクトリー、Next.js の準備ができたかどうかを返します。次の 4 つのルールがあります。

- **`GET` と `HEAD` のみ受け付けます。**
- **`access-control-allow-origin` ヘッダーは一切返しません。** 別オリジンのページからリクエストを送れても、レスポンスは読めません。
- **`cache-control: no-store`** を指定して、キャッシュにコピーを残しません。
- **リクエストに含まれるすべてのホスト名**（`Host` と各 `X-Forwarded-Host`）が、IP アドレス、`localhost`、`*.localhost` 形式の名前、`--hostname` に渡した名前のいずれかに該当する場合だけ応答します。DNS リバインディングを行うドメインのページが同一オリジンを装い、ディスク上のプロジェクトの場所を読み取ることはできません。

もう 1 つの条件は、誰がそのポートに接続できるかです。**`upwind dev` はデフォルトで `127.0.0.1` で待ち受ける**ので、接続できるのは手元のマシンだけです。`--hostname` で別のアドレスを指定すると、ネットワーク内でそのポートに接続できる人なら誰でも `/__upwind` を `projectDir` も含めて読めます。[フロントドア](/docs/concepts/front-door)をご覧ください。

## 新規プロジェクトに `AGENTS.md` があるのはなぜですか？

これは Next.js 自身のファイルと一字一句同じものです。コーディングエージェントに対し、使用中の Next.js が学習時より新しいことを伝え、コードを書く前に `node_modules/next/dist/docs/` のドキュメントを読むよう指示します。`create-upwind` は `create-next-app` と同じ方法で生成し、`upwind dev` は `next dev` と同様にプロジェクトの Next.js に内容を最新に保たせます。

`--no-agents-md` を指定すると新規プロジェクトには含まれませんが、コーディングエージェントが初めて `upwind dev` を実行した時点で `next dev` と同様に生成されます。継続して無効にするには、`next.config` に Next.js の設定 `agentRules: false` と、Next.js 16.5 では `experimental.agentUpgrade: false` を指定します。`upwind dev` も `next dev` もこの設定に従います。各バージョンの挙動は[コーディングエージェント](/docs/get-started/agents)をご覧ください。

## ローカルデータの保存場所とリセット方法は？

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

## `.arkor/` には何が入っていますか？ コミットしますか？

`.arkor/` にはデプロイに必要なものがすべて入っています。ビルド内容を記述した `bundle.json`、プリレンダリング済みの各ページと各静的ファイルをハッシュ名で保存した blob、それ以外を配信する Function です。Function には `app` があり、プロジェクトに `proxy.ts` か `middleware.ts` があれば `middleware` も含まれます。ビルドのたびに一から書き出します。

コミットしないでください。`create-upwind` で作成したプロジェクトでは `.gitignore` に登録されています。CI がビルドし、ホストがデプロイする成果物なので、内容を調べたり保管したりするには CI の成果物として保存します。[ビルド出力](/docs/concepts/build-output)をご覧ください。

## `upwind dev` が 2 つのプロセスを動かすのはなぜですか？

自分で起動するのは監視プロセスで、これが子プロセスとして開発サーバーを起動します。`next.config` など監視対象のファイルを変更したり、Next.js の開発用オーバーレイで「restart」を押したりすると、再起動が必要になります。子プロセスが終了し、監視プロセスが新しい子プロセスを起動します。Node.js では実行中の Next.js が読み込んだモジュールをアンロードできないため、再起動には新しいプロセスが必要です。`next dev` が 2 プロセスなのも同じ理由です。

Ctrl-C を押すか、自分で起動したプロセスに `SIGINT` か `SIGTERM` を送ると両方が停止します。

## `next.config` でパッケージ名の代わりに `createRequire` を使うのはなぜですか？

Next.js は自身の場所を基準に `adapterPath` を解決します。pnpm のデフォルトのような厳密な `node_modules` 構成で `'@stayingupwind/adapter'` とだけ指定すると、Next.js の隣を探しても見つかりません。`next.config` から解決すれば、プロジェクトにインストールしたものを指定できます。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app#why-createrequire-and-not-the-package-name)をご覧ください。

## 同じアプリを Vercel にもデプロイできますか？

はい。Vercel 上では `upwind build` はアダプターを指定せず、Vercel 自身のビルドに任せます。`next.config` でも同様に、`VERCEL` が設定されている場合は `adapterPath` を省いてください。`next.config` でアダプターを指定すると、そのアダプターがビルドを引き継ぐためです。このサイトも 1 つのコミットから両方にデプロイしています。[Vercel へのデプロイ](/docs/deploy/vercel)をご覧ください。

## モノレポで使えますか？

はい。アプリのディレクトリーから `upwind dev` と `upwind build` を実行するか、`upwind dev apps/web` のようにディレクトリーを渡します。Next.js とアダプターはアプリのディレクトリーを基準に解決されるので、アプリから解決できる場所にインストールしてください。[モノレポと pnpm](/docs/get-started/existing-app#monorepos-and-pnpm) をご覧ください。

## Windows で動きますか？

ビルドには Upwind 0.8.0 以降が必要です。0.7.0 では失敗します。0.8.0 はこれまでに報告された不具合を修正していますが、Windows ではまだ十分に試されていません。[その他のよくある質問](/docs/resources/common-questions#does-it-work-on-windows)をご覧ください。

`create-upwind` は Windows に対応しています。シェル経由でパッケージマネージャーを起動し、シェルに合わせてパスを引用符で囲み、次の手順に PowerShell の `Set-Location -LiteralPath` を表示します。リポジトリーのチェックは Linux で実行しています。Windows でも実行するのは Node.js ターゲットの HTTP サーバーのテストだけで、アプリをビルドするチェックはありません。

## Upwind をアップグレードするには？

プロジェクト内の Upwind パッケージを一度に同じバージョンに更新し、再ビルドします。対象は `upwind`、`@stayingupwind/adapter`、使用している場合は `@stayingupwind/sdk` と `@stayingupwind/auth` です。

::pm{type="install" pkg="upwind@latest @stayingupwind/adapter@latest" dev}

各パッケージは共通のバージョンを使い、リリースごとに変わる形式でやり取りします。バージョンが混在すると、1 つのメッセージだけでは原因を特定できない不具合が起こります。[バージョン管理](/docs/resources/release-status#versioning)をご覧ください。

## Upwind を削除するには？

`next.config` から `adapterPath` を削除し、スクリプトを `next dev` と `next build` に戻してパッケージをアンインストールします。コードが `@stayingupwind/sdk` や `@stayingupwind/auth` をインポートしている場合は、先にその部分を置き換えます。[Upwind の削除](/docs/get-started/existing-app#remove-upwind)をご覧ください。

## Upwind は利用状況のデータを収集しますか？

はい。`upwind` と `create-upwind` のコマンドは、匿名の利用状況データを送信します。実行したコマンド、指定したオプションの名前、かかった時間、成功したかどうか、Node.js、Next.js、Upwind のバージョンなどです。コード、ファイル名やパス、環境変数、オプションの値、エラーメッセージは送信しません。各マシンで初めてデータを送信する実行では、その旨を表示します。

`upwind telemetry disable` を実行すると、そのマシンでは送信しなくなります。`UPWIND_TELEMETRY_DISABLED=1` か `DO_NOT_TRACK=1` を設定すると、CI のジョブなど、設定した環境では送信しません。収集する内容の一覧は[テレメトリーの説明](https://github.com/arkorlab/upwind/blob/main/docs/telemetry.md)（英語）に、すべての設定は[環境変数](/docs/reference/environment-variables#telemetry)にあります。

## 費用はかかりますか？

Upwind は MIT License と Apache License 2.0 のいずれかを選べるオープンソースで、無料です。費用がかかるのは実行環境です。Cloudflare アカウントの利用料、自分のサーバーの費用、利用するホストの料金などが該当します。

- **インストール、ビルド、プレビュー**にアカウントは要らず、費用もかかりません。
- **自分の Cloudflare アカウントへの `upwind deploy`** は、Workers Paid と、アカウントでの R2 の有効化を前提にしています。デプロイのファイルを R2 バケットに置くためです。2026-12-25 時点の Cloudflare の[料金ページ](https://developers.cloudflare.com/workers/platform/pricing/)では、このプランの最低料金は 1 アカウントあたり月 5 米ドルで、従量分が加わります。Free プランでは検証していません。[デプロイに必要なもの](/docs/deploy/cloudflare#before-you-begin)も参照してください。
- **[Node.js ターゲット](/docs/deploy/node)**に Cloudflare アカウントは要りません。費用は、動かすサーバーの分だけです。

詳しくは [Upwind には Cloudflare Workers Paid が必要ですか？](/docs/resources/common-questions#does-upwind-need-cloudflare-workers-paid)にあります。

## 今使っている KV・R2・D1 をそのまま接続できますか？

標準の `upwind deploy` では、この Upwind プロジェクトの外で作ったストアを直接バインドできません。`deploy.storage` は初回に新しい空のストアを作り、同じプロジェクトを同じ設定で再デプロイするとそれを再利用します。既存データの自動コピーはありません。

制約の対象は、別の構成で作ったストアを標準 CLI で直接バインドする場合だけです。KV・R2・D1 を使うアプリで Upwind が使えない、という意味ではありません。

| 状況                                                          | 起きること                                                                                                                   |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| OpenNext で運用中の D1 を、同じデータベース ID で使い続ける   | `deploy.storage` が受け付けるのはバインディング名と種類です。既存の ID を指定する設定はありません。                          |
| 新しいプロジェクトで `storage: { DB: 'd1' }` を指定する       | アプリ用に空の D1 を作ります。旧データベースからはコピーしません。切り替え前に、データの移行やアクセス方法を決めてください。 |
| 同じ Upwind プロジェクトを、同じ設定のまま再デプロイする      | そのプロジェクトが作ったストアを再利用します。コードをロールバックしても、データは戻りません。                               |
| 別の管理元が作った同名の KV・R2・D1 がある                    | 自分のプロジェクトのものと確認できなければ、デプロイを止めます。同じ名前を付けても取り込めません。                           |
| 既存の Hyperdrive や、別の Worker への Service Binding を使う | `deploy.bindings` で指定します。自前の API 経由で使う構成はまた別なので、個別に動作を確認してください。                      |

[デプロイがアカウントに作るもの](/docs/deploy/cloudflare)と [OpenNext からの移行](/docs/get-started/from-opennext)も参照してください。

## どんな場合は移行を待ったほうがいいですか？

次のいずれかに当てはまる場合は、待つのがよいでしょう。

- **Next.js 15、16.0、16.1 を使い続ける必要がある。** Upwind の対象は Next.js 16.2 以降の 16 系です。[Next.js の対応状況](/docs/concepts/nextjs-support)を参照してください。
- **更新後も、以前の配信用バンドルをホストが読める必要がある。** 1.0 より前は、マイナーリリースでバンドル形式が変わることがあります。[リリース状況](/docs/resources/release-status)を参照してください。
- **この Upwind プロジェクトの外で作った KV・R2・D1 に、アプリが直接つなぐ必要がある。** 切り替える前に、[上のストレージの制約](#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database)を確認してください。

今の配信を続けたまま評価できます。[読み取り専用の診断](/docs/get-started/existing-app)は、アプリを何も変更しません。

## 誰が Upwind を開発していますか？

Arkor とコントリビューターが [github.com/arkorlab/upwind](https://github.com/arkorlab/upwind) で開発を進めており、議論や変更内容は誰でも確認できます。[Arkor](https://www.arkor.dev/) も Upwind バンドルを配信するホストの 1 つですが、Upwind は Arkor に依存しません。バンドル形式とエッジと Function 間のプロトコルは [`@stayingupwind/core`](/docs/reference/protocol) に公開されているため、どのホストでも配信できます。

## バグ報告や質問はどこで受け付けていますか？

Upwind と Next.js のバージョン、出力の全文を添えて GitHub で [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。Upwind がまだ扱ったことのないビルドの報告は特に役立ちます。セキュリティー上の問題は公開せず、[`SECURITY.md`](https://github.com/arkorlab/upwind/blob/main/SECURITY.md)（英語）の手順に従って報告してください。Issue を作成する前に、該当するメッセージが[トラブルシューティング](/docs/resources/troubleshooting)に載っているかどうかもご確認ください。

## 関連ページ

::::cards
:::card{title="Upwind とは" href="/docs/get-started/what-is-upwind"}
何ができるか、どんな人に向いているか、どんな場合に適さないかを説明します。
:::

:::card{title="トラブルシューティング" href="/docs/resources/troubleshooting"}
各メッセージとその原因、対処法を紹介します。
:::

:::card{title="リリース状況" href="/docs/resources/release-status"}
現行リリースの内容と 0.4.0 からの変更点を紹介します。
:::

:::card{title="コントリビューション" href="/docs/resources/contributing"}
問題の報告方法や変更の送り方を説明します。
:::
::::
