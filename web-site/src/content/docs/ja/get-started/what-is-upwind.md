---
title: Upwind とは
sidebar: Upwind とは
description: Next.js アプリの開発時、ビルド時、リクエスト時に Upwind が担う役割、どんな人に向いているか、ドキュメントで使う用語を紹介します。
---

Upwind を使うと、今ある Next.js アプリを Vercel 以外の環境でも動かせます。別のフレームワークへの移植も Next.js のフォークも不要です。ここでは Upwind が解決する課題、Upwind が関わる 3 つの場面、どんな人に向いていて、どんな用途にはまだ向いていないかを説明します。最後にドキュメント全体で使う用語をまとめました。まず動かしてみたい方は[クイックスタート](/docs/get-started/quick-start)へどうぞ。

## Upwind が解決する課題

`next build` は `.next/` に、コンパイルしたコード、プリレンダリング済みのページ、Next.js 自身のサーバーだけが読み方を知っているマニフェストを書き出します。Vercel では、どのページがただのファイルで、どのページにサーバーが必要か、キャッシュをどこに置き、ミドルウェアをどう動かすかをプラットフォームが判断し、ビルド結果を動くサイトに変えます。他の環境では、何かがその役割を引き受ける必要があります。

よくある選択肢には、それぞれ負担が伴います。

- **`next start`** ではインスタンスごとに Node.js サーバーを 1 つ常時稼働させます。静的ファイルもプリレンダリング済みのページもすべてそのサーバーが配信し、キャッシュは自身のメモリーとディスクに保存し、ミドルウェアも同じプロセスで実行します。
- **別のフレームワークに移植する**には、アプリの書き換えが必要です。
- **Next.js のフォークやラッパーを使う**と、他の人が管理するフレームワークのコピーを動かすことになり、Next.js のリリースごとにその対応を待つ必要があります。

この役割を担うのが、Next.js 公式の [Adapter API](https://nextjs.org/docs/app/api-reference/adapters) を使った Upwind です。Next.js 16.2 で安定版になったこの API を通じて、Next.js は `next build` の際にビルド出力をアダプターに渡し、設定の変更も許可します。Upwind のアダプター `@stayingupwind/adapter` は出力を読み取り、必要なものをすべて 1 つの**デプロイ用バンドル** `.arkor/` にまとめます。バンドルを配信するランタイム `@stayingupwind/runtime` は、アプリのサーバーコードを小さな **Function** に分けて実行します。その手前にある**エッジ**がファイルやプリレンダリング済みのページをストレージから直接配信します。

アプリは通常の Next.js のままです。ストレージ SDK を使わない限り、ページで Upwind をインポートすることはありません。[わずかな変更](#leaving-takes-one-diff)で元に戻せます。

## 日々の開発で変わること

変わるのはほぼ実行するコマンドだけです。Next.js アプリの書き方はこれまでどおりです。

| 実行するコマンドなど       | 置き換えるもの    | 得られるもの                                                                                                                |
| -------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `pnpm create upwind`       | `create-next-app` | Tailwind CSS 4 を含む Next.js 16 アプリ。Upwind の設定、依存関係のインストール、コミットまで完了                            |
| `upwind dev`               | `next dev`        | **プロジェクトの `next dev`**（Turbopack、Fast Refresh、エラーオーバーレイも同じ）にローカルストレージと `/__upwind` を追加 |
| `upwind build`             | `next build`      | **プロジェクトの `next build`** に加えて、デプロイ全体が 1 つのディレクトリー `.arkor/` にまとまる                          |
| `.arkor/` を受け取るホスト | `vercel deploy`   | バンドルから配信されるアプリ                                                                                                |
| `upwind deploy`            | `vercel deploy`   | 自分の Cloudflare アカウントで動くアプリ                                                                                    |

## Upwind が関わる場面

Upwind が関わるのは次の 3 か所だけです。その間にあるページやコンポーネント、`next.config` はすべて Next.js のものです。

::diagram{name="architecture" alt="upwind build がアダプターを組み込んで next build を実行し、アダプターが .arkor/ にバンドルを生成します。ホストのエッジは静的ファイルとプリレンダリング済みのシェルをストレージから配信し、ミドルウェアの処理とレンダリングを Function に渡します。"}

### 開発時のフロントドア

`upwind dev` は同じプロセス内で**プロジェクトの Next.js 開発サーバー**を起動し、同じポートの手前に軽量な**フロントドア**を置きます。フロントドアは Upwind 専用のパス `/__upwind` と `/__upwind/health` に応答し、他のすべてのリクエストを Next.js に渡します。デプロイ先で同じようにプラットフォーム専用のパスに応答するエッジの役割を、ローカルで担います。

- Next.js 公式のカスタムサーバーの手順で起動するので、別のサーバーやプロキシーを経由しません。Turbopack、Fast Refresh、エラーオーバーレイ、リクエストログは `next dev` と同じものです。
- `/__upwind` にはフロントドアが直接応答するため、アプリのコンパイル中も、コンパイルに失敗したときも応答が返ります。
- `upwind dev` はプロジェクトのローカルストレージ（D1 データベース、KV 名前空間、R2 バケット）も起動し、アプリのコードから `@stayingupwind/sdk` を通じて読み取れるようにします。
- `upwind dev` は Next.js の親プロセスと同じ役割も担います。バナーを表示し、`next.config` の変更時やエラーオーバーレイの再起動ボタンが押されたときにサーバーを再起動し、`next dev` と同じように `AGENTS.md` を管理します（[コーディングエージェント](/docs/get-started/agents)）。

詳しくは[開発サーバー](/docs/develop/dev-server)と[フロントドア](/docs/concepts/front-door)をご覧ください。

### ビルド時のアダプター

`upwind build` はアダプターを指定して**プロジェクトの `next build`** を実行します。ビルド中、アダプターは次の処理を行います。

- デプロイのマニフェスト `.arkor/bundle.json` に、ルーティング、プリレンダリング結果、静的ファイル、cron ジョブ、Function を書き出します。
- 静的ファイル、プリレンダリング結果、各 Function のコードをそれぞれ、内容の SHA-256 を名前とする **Blob** として保存します。
- サーバーコードを `app` Function にまとめます。プロジェクトに `proxy.ts` または `middleware.ts` がある場合は `middleware` Function も生成します。
- アップロード前にすべての Function を検査します。サイズ上限の超過、デプロイ先のランタイムで利用できると確認できないインポート、バンドルに残った `node:vm` の呼び出し、バンドラーが追跡できなかった読み込みを見つけると、該当箇所を示してビルドを失敗させます。

アダプターは外部サービスを呼び出さず、アカウントも認証情報も必要としません。`upwind build` でビルドしても、`next.config` に `adapterPath` を設定して通常の `next build` を実行しても、同じアダプターが動きます。[Upwind の仕組み](/docs/concepts/how-it-works)と[ビルド出力](/docs/concepts/build-output)で順を追って説明します。

### リクエスト時のランタイム

バンドルを配信するのは**ホスト**です。各リクエストを最初に受けるのはホストの**エッジ**です。静的ファイルやプリレンダリング済みのシェルは、Function を起動せずストレージから直接返します。ミドルウェア、レンダリング、Server Action、Partial Prerendering を使うページの動的部分など、実行が必要な処理は `@stayingupwind/runtime` からビルドした Function に渡します。エッジと Function は仕様が公開された `x-arkor-*` ヘッダーでやり取りします。ISR と `"use cache"` が使うのはホストの**ランタイムキャッシュ**で、バンドルのビルド時に指定したモジュール経由でアクセスします。

`.arkor/` を受け取るホストがこれらを担当します。その一例が [Arkor](https://www.arkor.dev/) です。Arkor のパッケージや設定ファイルを用意しなくても Upwind でアプリをビルドします。Upwind 自体にも、[自分の Cloudflare アカウント](/docs/deploy/cloudflare)向けの `upwind deploy`、[手元でバンドルを配信する](/docs/deploy/preview)ための `upwind preview`、[Node.js ターゲット](/docs/deploy/node)があります。[リクエストの処理](/docs/concepts/requests)ではその流れを追います。

## どんな人に向いているか

- **移植せずにセルフホストしたい Next.js チーム。** App Router や Pages Router、Partial Prerendering と `"use cache"`、Server Actions、`next/image`、`next/og`、WebAssembly を、いつもの `next build` でビルドできます。全一覧は [Upwind で配信できるもの](/docs/concepts/nextjs-support)をご覧ください。
- **ビルド結果をそのまま成果物にしたいチーム。** CI が生成する 1 つのディレクトリーを、確認、差分比較、保存し、そのままデプロイできます。各ファイルの名前は内容から決まるので、同じコードを 2 回ビルドすると変更のないファイルはすべて共有できます。
- **Next.js を配信したいホストやプラットフォームの開発者。** バンドルにはバージョン付きのスキーマがあり、エッジと Function の通信には `x-arkor-*` ヘッダーを使います。Function は `@stayingupwind/runtime` からビルドされるので、`.next/` の中身を独自に解析する必要はありません。[その他のホスト](/docs/deploy/other-hosts)と[プロトコルリファレンス](/docs/reference/protocol)をご覧ください。

## まだ向いていない用途

Upwind はまだ開発初期のツールです。次のいずれかに当てはまる場合、現時点ではおすすめしません。

- **未対応のデプロイ先が必要な場合。** ビルド結果の配信には `.arkor/` を受け取るホスト、`upwind deploy`（Cloudflare）、`upwind start`（Node.js）のいずれかを使います。`upwind deploy` のデプロイ先は自分の Cloudflare アカウントで、カスタムドメインの接続は自分で行います。Node.js ターゲットでは cron ジョブは動きません。
- **1.0 相当の保証が必要な場合。** Upwind は 1.0 リリース前です。デプロイ用バンドルには独自のバージョンがあり、形式は変わる見込みです。どのリリースにも、直前のマイナーバージョンとの互換性を保つ仕組みはありません。
- **Next.js 16.2 未満または 17 以降を使っている場合。** アダプターは Next.js `>=16.2.0 <17` に対応しています。Adapter API が安定版になったのは 16.2 で、それ以前には形式の異なる実験的なフックしかありません。
- **サーバーでレンダリングするルートを webpack でビルドする場合。** アダプターは Turbopack の出力を前提としています。静的エクスポートはどのバンドラーでも扱えますが、Workers 上の SSR と PPR での webpack 対応は実験的です。[既存のアプリに Upwind を追加する](/docs/get-started/existing-app#webpack)をご覧ください。
- **未対応の機能に依存している場合。** `experimental.optimizeCss`（必要になった最初のレンダリング時に理由を示して失敗）、エッジランタイムでのルートの再検証（ビルド結果をそのまま配信するか、毎回すべてレンダリング）、`partialFallback`（バンドルに記録するだけで動作には反映されません）、`experimental.runtimeServerDeploymentId` が該当します。
- **デプロイ先が Vercel だけで、今後も変えない場合。** Vercel は `next build` の結果をそのまま動かせるため、Upwind を追加する利点はありません。両方にデプロイするプロジェクトでは `adapterPath` を条件付きで設定します。[Vercel にもデプロイする](/docs/get-started/existing-app#deploy-on-vercel-too)をご覧ください。料金やネットワークを理由に移行を考えている場合は、[Vercel から Cloudflare へ](/docs/resources/comparison#from-vercel-to-cloudflare)をご覧ください。

特に役立つのは、Upwind でまだ配信できないアプリの情報です。Next.js のバージョン、`next.config`、期待した結果と実際の配信内容を添えて [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。

## Next.js 単体と Upwind 利用時の違い

**Upwind はプロジェクトの Next.js をそのまま実行します。** フレームワークのコピーは同梱していません。`upwind dev` と `upwind build` はプロジェクトの依存関係にある Next.js を使い、見つからなければ起動しません。変わるのはアプリの周りの仕組みです。

|                                               | Next.js 単体                                    | Next.js と Upwind                                                                                                                                                                                                      |
| --------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **アプリのコード**                            | App Router、Pages Router、`next.config`         | **同じ。** [未対応の機能](#when-it-is-not-a-fit-yet)以外は移植不要。Upwind からのインポートも不要                                                                                                                      |
| **開発**                                      | `next dev`                                      | `upwind dev`。同じプロセスで同じ開発サーバーが動き、手前のフロントドアが `/__upwind` に応答                                                                                                                            |
| **ビルド**                                    | `next build` → `.next/`                         | `upwind build`。同じ `next build` でアダプターが `.arkor/` も生成                                                                                                                                                      |
| **本番**                                      | `next start` で Node.js サーバーを 1 つ常時稼働 | ホストのエッジの後ろで `app` Function と、プロキシーがあれば `middleware` Function が動くため、自前のサーバーは不要。分割対応ホストでは大きなアプリを複数の Function に分割。`--target=node` の場合は Node.js サーバー |
| **静的ファイルとプリレンダリング結果**        | サーバーが配信                                  | 内容に基づいて命名した Blob をエッジがストレージから配信                                                                                                                                                               |
| **Partial Prerendering**                      | サーバーがシェルを送り、残りをストリーミング    | エッジがストレージからシェルを送り、Function は動的部分だけを送信                                                                                                                                                      |
| **ミドルウェア / `proxy.ts`**                 | サーバー内で実行                                | 単独の Function としても生成され、エッジがアプリの起動前に実行可能                                                                                                                                                     |
| **`/_next/image`**                            | サーバーが最適化                                | エッジが最適化                                                                                                                                                                                                         |
| **キャッシュ**（ISR、`"use cache"`、`fetch`） | メモリーとディスク、または自作の `cacheHandler` | バンドルのビルド時に指定したキャッシュモジュールを通じてホストが管理                                                                                                                                                   |
| **cron ジョブ**                               | —                                               | `upwind.config.ts` または `vercel.json` の `crons` をビルド時に検証し、ホストがスケジュール                                                                                                                            |
| **ローカルストレージ**                        | —                                               | `.upwind/` 以下の D1、KV、R2 を `@stayingupwind/sdk` 経由で読み取り                                                                                                                                                    |
| **バンドラー**                                | Turbopack または webpack                        | Turbopack。webpack は静的エクスポートに対応。Workers での webpack による SSR と PPR は実験的                                                                                                                           |

## Upwind を選ぶ理由

- **いつもの Next.js を使えます。** フォークもラッパー API も使いません。アダプターは Next.js の安定版 Adapter API に接続し、`upwind dev` はフロントドアと同じプロセスでプロジェクトの Next.js を動かします。
- **ビルドにアカウントも認証情報も不要です。** アダプターはバンドルを書き出す間、外部サービスを呼び出しません。手元の PC でもシークレットのない CI ジョブでもビルドできます。
- **ファイルの内容に基づいてデプロイします。** プリレンダリング済みのシェルと静的ファイルは、内容のハッシュを名前とする Blob です。デプロイ間で内容が変わらないファイルは名前も変わらず、ホストは再アップロードを省けます。
- **Partial Prerendering でストレージから直接配信します。** エッジがルートのプリレンダリング済みのシェルをすぐに送り、Function はリクエスト時まで残された動的部分だけを送ります。閲覧者にシェルを二重に送ることはありません。
- **アプリを起動せずにミドルウェアを動かせます。** `proxy.ts` は単独の小さな Function としてもビルドされるので、エッジが先に実行できます。リダイレクトする場合、直接応答する場合、ストレージ上のファイルに書き換える場合は、アプリを起動しません。
- **WebAssembly のコンパイルは 1 回だけです。** `.wasm` はアップロード時にコンパイルされたモジュールとして配信されるので、新しいアプリインスタンスの最初のリクエストで再コンパイルする必要はありません。
- **ビルド時に問題を検出します。** すべての Function を検査し、アップロードで失敗する前に理由を示してビルドを止めます。
- **毎日 Next.js で検証します。** Adapter API だけでは足りない部分には、アダプターが Next.js の出力にパッチを当てます。すべてのパッチをプルリクエストごとに実際の Next.js で検証し、毎日、サポート対象の最古のリリースから canary まで確認します。
- **アプリが応答しないときも状態を確認できます。** `/__upwind` にはフロントドアが応答するため、アプリのコンパイル中もコンパイル失敗時も応答が返ります。
- **リリースを検証できます。** 全リリースを `main` の署名付きタグから CI で公開し、各パッケージには [npm provenance](https://www.npmjs.com/package/upwind#provenance) による証明が付きます。
- **ストレージの設定は不要です。** D1 データベース、KV 名前空間、R2 バケットをデプロイ先と同じランタイムでローカルでも動かせます。データベースは `import db from '@stayingupwind/sdk/db'` で利用できます。[ストレージ](/docs/storage/overview)
- **コーディングエージェントですぐ使えます。** 新しいプロジェクトには Next.js 純正の `AGENTS.md` が含まれ、`upwind dev` が `next dev` と同じように最新に保ちます。このドキュメントの各ページには Markdown 版とプロンプトがあります。[コーディングエージェント](/docs/get-started/agents)

## 少しの変更で元に戻せます

Upwind の導入で追加・変更するのは開発依存関係 2 つ、スクリプト 2 つ、`next.config` の 1 行です。削除するときは逆の操作をします。

```diff title="package.json"
   "scripts": {
-    "dev": "upwind dev",
-    "build": "upwind build"
+    "dev": "next dev",
+    "build": "next build"
   },
   "devDependencies": {
-    "@stayingupwind/adapter": "^0.8.0",
-    "upwind": "^0.8.0",
```

```diff title="next.config.ts"
-import { createRequire } from 'node:module';
-
 import type { NextConfig } from 'next';

 const config: NextConfig = {
-  adapterPath: createRequire(import.meta.url).resolve('@stayingupwind/adapter'),
 };
```

置き換えが必要なのは、任意で採用した機能に依存する部分です。`@stayingupwind/sdk` 経由でストレージを読むコード、`@stayingupwind/auth` でユーザーを認証するコード、`upwind.config.*` で宣言した `crons` が該当します（既存の `vercel.json` は Vercel でそのまま使えます）。手順は [Upwind を削除する](/docs/get-started/existing-app#remove-upwind)をご覧ください。

## 用語集

このドキュメントの全ページとコードで、以下の用語を同じ意味で使っています。

- **アダプター** — `@stayingupwind/adapter` のことです。`next build` の際、Next.js が Adapter API を通じて読み込むモジュールです。デプロイ用バンドルを書き出し、それを配信する Function をビルドします。`next.config` の `adapterPath` または環境変数 `NEXT_ADAPTER_PATH` で指定します。`upwind build` と `upwind dev` は環境変数を使います。[アダプターリファレンス](/docs/reference/adapter)
- **Adapter API** — デプロイ用アダプター向けの Next.js 公式インターフェースです。16.2 で安定版になりました。アダプターは設定を変更でき（`modifyConfig`）、ビルド完了時にすべての出力を受け取ります（`onBuildComplete`）。Upwind が使うのはこの API と、[`packages/adapter/src/patches/`](https://github.com/arkorlab/upwind/blob/main/packages/adapter/src/patches/index.ts) にある Next.js の出力に対するパッチだけです。
- **デプロイ用バンドル** — ホストがアプリの 1 回分のビルドを配信するのに必要なものすべてです。アダプターが `.arkor/` に書き出します。マニフェスト `bundle.json` には `@stayingupwind/core` で定義された独自のスキーマとバージョンがあります。[ビルド出力](/docs/concepts/build-output)
- **`.arkor/`** — `.next/` と同じ階層にあるデプロイ用バンドルの出力先です。`bundle.json`、`dependencies.json`（各 Function に含めるものとインポートするものの確認用）、`blobs/` が入ります。ビルドの最初に空にするため、常に最新のビルドだけが残ります。`.gitignore` に追加してください。
- **`.upwind/`** — プロジェクトのローカルストレージ（`upwind dev` と `upwind build` がバインドする D1、KV、R2 のデータ）と、開発用の認証シークレットなどのファイルを手元に保存する場所です。デプロイ先からは参照されません。削除すれば空の状態から始められます。`.gitignore` に追加してください。
- **Blob** — バンドル内の 1 ファイルです。静的ファイル、プリレンダリング済みのページやシェル、Function のコードを、内容の SHA-256 を名前として `.arkor/blobs/` 以下に保存します。内容が変わらなければビルド間で名前が変わらず、ホストは再アップロードを省けます。
- **プリレンダリング結果、シェル** — `next build` があらかじめレンダリングしたページ、またはその一部です。Partial Prerendering では、ページの静的部分を**シェル**と呼びます。エッジがストレージからシェルをすぐに送り、Function は動的部分だけをストリーミングします。
- **Function** — リクエストごとに動くサーバーコードの実行単位です。アダプターが `@stayingupwind/runtime` とアプリのサーバーバンドルからビルドします。必ず `app` Function があり、`proxy.ts` または `middleware.ts` があるプロジェクトでは `middleware` Function も生成されます。ホストはアダプターに大きなアプリの分割も指示できます。Cloudflare では各 Function が 1 つの Worker です。
- **エッジ** — Function の手前で最初にリクエストを受ける仕組みです。静的ファイルとプリレンダリング済みのシェルのストレージからの配信、middleware Function の実行、`/_next/image` の最適化を担い、レンダリングが必要な処理を app Function に渡します。エッジはホストが提供します。`upwind preview` と `upwind deploy` は Upwind のエッジを使います。
- **フロントドア** — 開発時にエッジの役割を担う軽量な HTTP サーバーです。`upwind dev` が開発サーバーと同じポートに配置します。`/__upwind` に自ら応答し、それ以外のリクエストをすべて Next.js に渡します。[フロントドア](/docs/concepts/front-door)
- **`/__upwind`** — アプリに渡さずフロントドアが応答するパスの接頭辞です。`/__upwind` は実行状況を JSON で返し、`/__upwind/health` は Next.js の準備が整うと `200` を、それまでは `503` を返します。応答するのは `GET` と `HEAD` だけで、常に `cache-control: no-store` が付きます。リクエストのホスト名が IP アドレス、`localhost`、`*.localhost` に一致する名前、または `--hostname` で指定した名前の場合だけ応答します。
- **ホスト** — デプロイ用バンドルを配信する仕組みです。Blob のアップロード、エッジと Function の実行、ランタイムキャッシュの提供、cron ジョブのスケジュールを担います。Arkor のほか、Upwind の `upwind deploy`（Cloudflare）や `upwind start`（Node.js）もホストです。[その他のホスト](/docs/deploy/other-hosts)
- **ランタイムキャッシュ** — Function の後ろにあるホストのキャッシュです。ISR、`"use cache"`、キャッシュ対象の `fetch`、`revalidateTag` がデータの保存や無効化に使います。ランタイムはキャッシュの読み書きをすべて、バンドルのビルド時にホストが指定したモジュール（`cacheHostModule`）に委ねます。ランタイムキャッシュがバインドされていないバンドルはビルド結果をそのまま配信し、再検証しません。[キャッシュ](/docs/concepts/caching)
- **バインディング** — 名前を付けて Function に紐付けたリソースを指す Cloudflare の用語です。D1 データベース、KV 名前空間、R2 バケット、Durable Object 名前空間、AI 機能などを `UPWIND_D1` のような名前でバインドします。Function は `@stayingupwind/sdk` が見つけられるように、そのリソースを**公開**します。ローカルでは `upwind dev` が `UPWIND_D1`、`UPWIND_KV`、`UPWIND_R2` をバインドします。[ストレージ](/docs/storage/overview)
- **Workers、workerd、Miniflare** — Function のデフォルトのビルド対象は Cloudflare Workers です。workerd は Workers の基盤となるオープンソースのランタイムで、Miniflare は workerd をローカルで動かします。この仕組みにより、`upwind dev` はデプロイ先と同じランタイムでローカルストレージを動かせます。

## 次のステップ

::::cards
:::card{title="クイックスタート" href="/docs/get-started/quick-start"}
アプリを作成し、フロントドアの後ろで起動して、デプロイ用バンドルをビルドします。
:::

:::card{title="既存のアプリに Upwind を追加する" href="/docs/get-started/existing-app"}
必要なのは開発依存関係 2 つ、スクリプト 2 つ、`next.config` の 1 行です。
:::

:::card{title="Upwind の仕組み" href="/docs/concepts/how-it-works"}
`next build` の中でアダプターが何をするのか、ビルド後に何がバンドルを配信するのかを説明します。
:::

:::card{title="リリース状況" href="/docs/resources/release-status"}
npm のリリースに含まれる機能と、次のリリースで提供予定の機能を紹介します。
:::
::::
