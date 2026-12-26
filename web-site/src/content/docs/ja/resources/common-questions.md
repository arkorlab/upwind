---
title: その他のよくある質問
description: OpenNext や vinext との違い、デプロイアダプターとは何か、Vercel を使い続けたまま Workers を試す方法、Workers Paid の要否、移行後にアプリを確認する方法、無効化がほかの isolate に届くか、Windows、Bun、1 つの Worker に収まらない大きなアプリについてお答えします。
---

Upwind の公開後に寄せられた質問にお答えします。アカウント、`next dev` と `next build`、start スクリプトがない理由、ローカルデータ、対応バージョンなど、使い始めによくある質問は[よくある質問](/docs/resources/faq)をご覧ください。

## OpenNext や vinext とどう違いますか？

Upwind はアプリ自身の `next build` を実行し、その出力を Adapter API を通じて Next.js から直接受け取ります。OpenNext も `next build` を実行しますが、その standalone 出力を後から Worker に変換します。vinext は `next build` を実行せず、Next.js の API を Vite 上で再実装しています。Next.js 自身のデプロイ用テストでは、Upwind の失敗は 0 件、OpenNext は 1,109 件、vinext は 1,147 件でした。この結果と対応バージョン、選び方は、[Upwind、OpenNext、vinext の比較](/docs/resources/comparison)をご覧ください。

## Next.js のデプロイアダプターとは何ですか？

`next build` の実行中に Next.js が読み込み、ビルドの出力をプラットフォームが配信できる形に変えるモジュールです。[Adapter API](https://nextjs.org/docs/app/api-reference/adapters) は Next.js 16.2 で安定版になり、誰でもアダプターを作れます。Upwind のアダプターは `@stayingupwind/adapter` です。Cloudflare Workers 用のバンドルか、Node.js サーバーを書き出します。

Next.js は [Verified Adapter](https://nextjs.org/docs/app/getting-started/deploying#verified-adapters) の一覧も管理しています。Next.js のテストスイート全体を実行し、Next.js の GitHub organization に置かれたアダプターが載るもので、Upwind は載っていません。

## Vercel を使い続けたまま Cloudflare Workers を試せますか？

試せます。Upwind を試しても、Vercel のプロジェクトには影響しません。まず `npx upwind@latest migrate --dry-run` を実行します。アプリのファイルは変更されません。次にブランチで Upwind を追加し、`upwind build` と `upwind preview` を実行すると、手元の Workers ランタイムでアプリを配信できます。Cloudflare アカウントは不要です。

1 つのリポジトリーから両方へデプロイし続けることもできます。[Vercel にデプロイする](/docs/deploy/vercel#make-nextconfig-conditional)のとおり、`VERCEL` が設定されていないときだけ `next.config` でアダプターを指定してください。常に指定すると、Vercel のビルドは Vercel 用のデプロイではなく Upwind のバンドルを書き出します。

## Upwind には Cloudflare の Workers Paid が必要ですか？

`upwind deploy` でご自身のアカウントにデプロイする場合は必要です。Workers Paid の上限を前提にしており、1 つのデプロイが複数の Worker で構成されるためです。ビルドとプレビューには不要で、アカウントも要りません。[Node.js 向けのターゲット](/docs/deploy/node)にも不要です。Upwind 自体は無料のオープンソースです。Workers Paid はアカウント全体で[月 5 ドルから](https://developers.cloudflare.com/workers/platform/pricing/)で、データ転送は課金されません。

## ビルドは成功するのに Workers で動かないのはなぜですか？

`next build` は Node.js で動き、Workers はそれとは別のランタイムだからです。Workers では、リクエスト時に読み取れるディスクがなく、`node:vm` でコードを評価できず、ネイティブアドオンも読み込めません。プリレンダリングするページは Node.js でレンダリングされるため、ビルド中には問題が現れません。

Upwind はビルド中にこうした問題を調べ、見つかった場合は理由を示してビルドを失敗させます。[ビルドに失敗した場合](/docs/get-started/existing-app#if-the-build-fails)をご覧ください。ただし、リクエスト時のコードの動作をすべて見通せるわけではありません。`upwind preview --check` も実行し、ファイルを読むルート、ネイティブパッケージを使うルート、ほかのサービスを呼び出すルートを実際に開いてください。メッセージの一覧は[トラブルシューティング](/docs/resources/troubleshooting)にあります。

## 移行後もアプリが動くことはどう確認しますか？

`upwind build` を実行してから `upwind preview --check` を実行してください。ビルドしたスタックを手元で起動し、プリレンダリングしたすべてのルート、ビルドのすべてのファイル、すべてのアプリ用 Function に加えて `deploy.checks` のパスにリクエストします。失敗したものを表示し、デプロイ時と同じように応答しなかったものが 1 つでもあれば終了コード 1 で終了します。ローカルのプレビューではストレージが空で、前段に Cloudflare のエッジもありません。そのため、キャッシュするルート、ミドルウェアの背後にあるルート、ストレージを読み取る処理は、実際のデプロイでも確認してください。Workflow SDK を使うビルドや、独自の Durable Object を持つビルドなど、まだプレビューできないビルドもあります。[ビルドをプレビューする](/docs/deploy/preview#troubleshooting)をご覧ください。

## 無効化はほかの isolate にも届きますか？

ほかの isolate は、タグを読み取ったときに無効化を知ります。リクエストが多い isolate は数秒以内に知ります。その後リクエストがなかった isolate は、次のリクエストで初めて知ります。数分後であっても、そのリクエスト自体が古いページを受け取ることがあります。クライアントが自身の書き込み結果をすぐに確認する必要がある場合は、書き込みを行った Server Action の応答から受け取ってください。[キャッシュ](/docs/concepts/caching#tags-and-invalidation)をご覧ください。

## Windows で動きますか？

はい、Upwind 0.8.0 以降で動きます。2026-12-25 に Upwind 0.9.0 を [Windows](https://github.com/arkorlab/upwind/actions/runs/51794038648) で実行し、`create-upwind` で作成した新しいアプリと、[Cache Components のサンプル](/docs/deploy/cache-components)の両方がビルドでき、`upwind preview --check` のすべての確認を通過しました。

Upwind 0.7.0 以前では、Windows でビルドできません。0.8.0 で次の 2 つの不具合を修正しました。「a use of node:vm survived bundling」でビルドが拒否される不具合（Issue [#784](https://github.com/arkorlab/upwind/issues/784)）と、その後にビルドが `pathname: Invalid string: must start with "/"` で止まる不具合（プルリクエスト [#796](https://github.com/arkorlab/upwind/pull/796)）です。

Windows でビルドに失敗した場合は [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。

## Bun で動きますか？

Bun は[パッケージマネージャー](/docs/resources/faq#can-i-use-npm-yarn-or-bun-instead-of-pnpm)として使えます（`bun create upwind`）。

Node.js ではなく Bun で Upwind 自体を実行する機能は、0.7.0 から実験的に使えます。コマンドの前に `bun --bun` を付けます。

```sh
bun --bun upwind dev
bun --bun upwind build
bun --bun upwind build --target=node   # その後: bun --bun upwind start
```

- **テスト済みの環境。** 開発とビルドを Bun 1.4.5 でテストしています。
- **ビルド中のローカルストレージ。** `experimental.cpus` の値にかかわらず、アダプターは 1 つのワーカーでページをレンダリングします。ワーカースレッドを有効にする独自のアダプターでは、`experimental.cpus` を `1`、`experimental.memoryBasedWorkersCount` を `false` に自分で設定する必要があります。設定しないと、その旨を表示してビルドが止まります。
- **Node.js ターゲット。** 依存関係に生の TypeScript が含まれ、型の除去だけで実行できるかを調べる Node.js の構文チェックが必要なアプリは、Node.js でビルドしてください。

Cloudflare へのデプロイはどちらの場合も Workers ランタイムで動くため、変わるのは開発とビルドを行うマシンだけです。詳しくは [CLI の README](https://github.com/arkorlab/upwind/blob/main/packages/upwind/README.md#experimental-bun-builds)（英語）をご覧ください。

## アプリが大きすぎて 1 つの Worker に収まらない場合はどうなりますか？

Cloudflare は Worker のサイズを制限しています。デフォルトの `upwind build` と `upwind deploy` は、サイズに応じてルートを分割しません。サイズによる分割は、Function 間でルーティングでき、アダプターでサイズの上限を設定するホストでのみ行われます。

```js title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  functions: { split: { maxMiB: 24, maxCodeMiB: 16 } },
});
```

[大規模アプリケーション](/docs/develop/large-apps#what-the-host-sets)をご覧ください。

## Hyperdrive の接続や Service Binding は、そのまま使えますか？

使えます。既存の Hyperdrive の設定や、別の Worker への Service Binding は、`deploy.bindings` で指定します。既存の KV 名前空間、R2 バケット、D1 データベースは扱いが異なります。切り替える前に、[今使っている KV・R2・D1 をそのまま接続できますか？](/docs/resources/faq#can-i-connect-my-existing-kv-namespace-r2-bucket-or-d1-database)を確認してください。バインドできるものは、[アカウントにすでにあるリソース](/docs/deploy/cloudflare#resources-already-on-your-account)にまとめています。

## Hono など、Next.js の手前で動かしているコードはどうなりますか？

自前の Worker エントリーがそのまま引き継がれるとは考えないでください。Upwind は、Next.js アプリから Worker をビルドします。そのコードの役割を、Route Handler や `proxy.ts` で動かせるものと、別のパスで別の Worker として動かすものに分けてください。ストリーミングのレスポンスと大きなアップロードは、切り替える前に[プレビュー](/docs/deploy/preview)で確認してください。

## 自分の Durable Object クラスをデプロイできますか？

:badge[次のリリース]{tone="next"} できます。`upwind deploy` は、クラスごとに専用の Worker を自分のアカウントに用意し、そのデータを全デプロイで共有します。[`upwind deploy` でデプロイする](/docs/storage/durable-objects#deploy-with-upwind-deploy)を参照してください。

0.9.0 まではできません。アプリ自身が定義するクラスがある場合、デプロイはその旨を示して止まります。別の Worker が持つ名前空間は、`deploy.bindings` でバインドできます。[Cloudflare のガイド](/docs/deploy/cloudflare)を参照してください。

## `next/image` は、最初から画像を最適化しますか？

既定ではしません。`upwind deploy` は、元の画像をそのまま配信します。Cloudflare Images で変換するには、`deploy.images` を `true` にし、Images のプランの内容を確認してください。[デプロイの設定](/docs/deploy/cloudflare)を参照してください。

## Arkor Hosting は必要ですか？ Node.js サーバーを複数台で動かせますか？

Arkor Hosting は必要ありません。自分の Cloudflare アカウントにデプロイするか、[Node.js 向けのビルド](/docs/deploy/node)を好きなサーバーやコンテナで動かせます。このサイトは、Upwind でビルドして Arkor で配信している一例です。

ロードバランサーの後ろに Node.js サーバーを複数台置くと、キャッシュはサーバーごとに別々です。1 台でタグを無効化しても、ほかのサーバーには伝わりません。更新を全台へ同時に反映する必要があるアプリでは、まずこの点を確認してください。

## 関連ページ

::::cards
:::card{title="よくある質問" href="/docs/resources/faq"}
使い始めによくある質問に簡潔にお答えします。
:::

:::card{title="ビルドをプレビューする" href="/docs/deploy/preview"}
`.arkor/` をデプロイと同じ方法で配信し、`upwind preview --check` で確認します。
:::

:::card{title="キャッシュ" href="/docs/concepts/caching"}
キャッシュの保存場所と、無効化が各 isolate に届く仕組みを説明します。
:::

:::card{title="大規模アプリケーション" href="/docs/develop/large-apps"}
アプリが 1 つの Function に収まらなくなったときの動作を説明します。
:::
::::
