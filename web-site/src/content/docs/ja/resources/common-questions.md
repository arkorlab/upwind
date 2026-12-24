---
title: その他のよくある質問
description: OpenNext や vinext との違い、デプロイアダプターとは何か、Vercel を使い続けたまま Workers を試す方法、Workers Paid の要否、移行後にアプリを確認する方法、無効化がほかの isolate に届くか、Windows、Bun、1 つの Worker に収まらない大きなアプリについてお答えします。
---

Upwind の公開後に寄せられた質問にお答えします。アカウント、`next dev` と `next build`、start スクリプトがない理由、ローカルデータ、対応バージョンなど、使い始めによくある質問は[よくある質問](/docs/resources/faq)をご覧ください。

## OpenNext や vinext とどう違いますか？

Upwind はアプリ自身の `next build` を実行し、その出力を Adapter API を通じて Next.js から直接受け取ります。OpenNext も `next build` を実行しますが、その standalone 出力を後から Worker に変換します。vinext は `next build` を実行せず、Next.js の API を Vite 上で再実装しています。Cloudflare が推奨しているのは vinext で、3 つにはそれぞれ適したアプリがあります。対応バージョン、測定結果、Upwind を選ばないほうがよい場合は、[Upwind、OpenNext、vinext の比較](/docs/resources/comparison)をご覧ください。

## Next.js のデプロイアダプターとは何ですか？

`next build` の実行中に Next.js が読み込み、ビルドの出力をプラットフォームが配信できる形に変えるモジュールです。[Adapter API](https://nextjs.org/docs/app/api-reference/adapters) は Next.js 16.2 で安定版になり、誰でもアダプターを作れます。Upwind のアダプターは `@stayingupwind/adapter` です。Cloudflare Workers 用のバンドルか、Node.js サーバーを書き出します。

Upwind は公式の API を使いますが、**[Verified Adapter](https://nextjs.org/docs/app/getting-started/deploying#verified-adapters) ではありません**。これは Next.js が管理する一覧で、Next.js のテストスイート全体を実行し、Next.js の GitHub organization に置かれたアダプターが載ります。

## Vercel を使い続けたまま Cloudflare Workers を試せますか？

試せます。Upwind を試しても、Vercel のプロジェクトには影響しません。まず `npx upwind@latest migrate --dry-run` を実行します。アプリのファイルは変更されません。次にブランチで Upwind を追加し、`upwind build` と `upwind preview` を実行すると、手元の Workers ランタイムでアプリを配信できます。Cloudflare アカウントは不要です。

1 つのリポジトリーから両方へデプロイし続けることもできます。[Vercel にデプロイする](/docs/deploy/vercel#make-nextconfig-conditional)のとおり、`VERCEL` が設定されていないときだけ `next.config` でアダプターを指定してください。常に指定すると、Vercel のビルドは Vercel 用のデプロイではなく Upwind のバンドルを書き出します。

## Upwind には Cloudflare の Workers Paid が必要ですか？

`upwind deploy` でご自身のアカウントにデプロイする場合は必要です。Workers Paid の上限を前提にしており、1 つのデプロイが複数の Worker で構成されるためです。ビルドとプレビューには不要で、アカウントも要りません。[Node.js 向けのターゲット](/docs/deploy/node)にも不要です。Upwind 自体は無料のオープンソースです。Cloudflare に支払う金額はトラフィックによって変わり、現在の費用より安くなるとはお約束できません。

## ビルドは成功するのに Workers で動かないのはなぜですか？

`next build` は Node.js で動き、Workers はそれとは別のランタイムだからです。Workers では、リクエスト時に読み取れるディスクがなく、`node:vm` でコードを評価できず、ネイティブアドオンも読み込めません。プリレンダリングするページは Node.js でレンダリングされるため、ビルド中には問題が現れません。

Upwind はビルド中にこうした問題を調べ、見つかった場合は理由を示してビルドを失敗させます。[ビルドに失敗した場合](/docs/get-started/existing-app#if-the-build-fails)をご覧ください。ただし、リクエスト時のコードの動作をすべて見通せるわけではありません。`upwind preview --check` も実行し、ファイルを読むルート、ネイティブパッケージを使うルート、ほかのサービスを呼び出すルートを実際に開いてください。メッセージの一覧は[トラブルシューティング](/docs/resources/troubleshooting)にあります。

## 移行後もアプリが動くことはどう確認しますか？

`upwind build` を実行してから `upwind preview --check` を実行してください。ビルドしたスタックを手元で起動し、プリレンダリングしたすべてのルート、ビルドのすべてのファイル、すべてのアプリ用 Function に加えて `deploy.checks` のパスにリクエストします。失敗したものを表示し、デプロイ時と同じように応答しなかったものが 1 つでもあれば終了コード 1 で終了します。ローカルのプレビューではストレージが空で、前段に Cloudflare のエッジもありません。そのため、キャッシュするルート、ミドルウェアの背後にあるルート、ストレージを読み取る処理は、実際のデプロイでも確認してください。Workflow SDK を使うビルドや、独自の Durable Object を持つビルドなど、まだプレビューできないビルドもあります。[ビルドをプレビューする](/docs/deploy/preview#troubleshooting)をご覧ください。

## 無効化はほかの isolate にも届きますか？

ほかの isolate は、タグを読み取ったときに無効化を知ります。リクエストが多い isolate は数秒以内に知ります。その後リクエストがなかった isolate は、次のリクエストで初めて知ります。数分後であっても、そのリクエスト自体が古いページを受け取ることがあります。クライアントが自身の書き込み結果をすぐに確認する必要がある場合は、書き込みを行った Server Action の応答から受け取ってください。[キャッシュ](/docs/concepts/caching#tags-and-invalidation)をご覧ください。

## Windows で動きますか？

npm のリリースではまだ動きません。Upwind 0.7.0 での Windows のビルドは、Next.js 自身のファイルへの書き換えが Windows のパスに一致しないため、「a use of node:vm survived bundling」で拒否されます（Issue [#784](https://github.com/arkorlab/upwind/issues/784)）。Upwind 0.6.0 では、その前に「noncanonical logical path」で止まっていました（Issue [#686](https://github.com/arkorlab/upwind/issues/686)）。こちらは 0.7.0 で修正済みです。

:badge[次のリリース]{tone="next"} `main` では、Windows でこれまでに報告された不具合を修正しています。上記の Function が拒否される不具合（プルリクエスト [#785](https://github.com/arkorlab/upwind/pull/785)）と、その後に Next.js が Windows では静的ファイルとプリフェッチ用セグメントの名前を `\` で区切るため、ビルドが `pathname: Invalid string: must start with "/"` で止まる不具合（プルリクエスト [#796](https://github.com/arkorlab/upwind/pull/796)）です。リポジトリーのチェックはまだ Windows でアプリをビルドしていないため、Windows のビルドは macOS や Linux ほど多くのアプリでは試されていません。失敗した場合は [Issue を作成してください](https://github.com/arkorlab/upwind/issues/new)。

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
