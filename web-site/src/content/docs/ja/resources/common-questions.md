---
title: その他のよくある質問
description: OpenNext や vinext との違い、移行後の確認方法、`next/image` と Cloudflare Images の無料枠、無効化がほかの isolate に届くか、Windows、Bun、1 つの Worker に収まらない大きなアプリについてお答えします。
---

Upwind の公開後に寄せられた質問にお答えします。アカウント、`next dev` と `next build`、start スクリプトがない理由、ローカルデータ、対応バージョンなど、使い始めによくある質問は[よくある質問](/docs/resources/faq)をご覧ください。

## OpenNext や vinext とどう違いますか？

Upwind は Next.js 公式の Adapter API に接続し、いつもの `next build` から 1 つのデプロイ用バンドル `.arkor/` を生成します。アプリは通常の Next.js のままで、フォークもほかのフレームワークへの移植も不要です。OpenNext との違いについて、私たちは次のように説明しています。OpenNext は `.next/standalone` を Worker にパッケージします。Upwind は公式の Adapter API を通じて Next.js から直接ルートの情報を受け取ります。両者の違いが最も大きく出るのは、キャッシュ、ミドルウェア、画像の最適化です。これらの動作ごとの比較結果はまだ公開していません。最も確実なのは、ご自身のアプリで確かめることです。ビルドして[プレビュー](/docs/deploy/preview)し、現在の実行環境と比べてください。

## 移行後もアプリが動くことはどう確認しますか？

`upwind build` を実行してから `upwind preview --check` を実行してください。ビルドしたスタックを手元で起動し、プリレンダリングしたすべてのルート、ビルドのすべてのファイル、すべてのアプリ用 Function に加えて `deploy.checks` のパスにリクエストします。失敗したものを表示し、デプロイ時と同じように応答しなかったものが 1 つでもあれば終了コード 1 で終了します。ローカルのプレビューではストレージが空で、前段に Cloudflare のエッジもありません。そのため、キャッシュするルート、ミドルウェアの背後にあるルート、ストレージを読み取る処理は、実際のデプロイでも確認してください。Workflow SDK を使うビルドや、独自の Durable Object を持つビルドなど、まだプレビューできないビルドもあります。[ビルドをプレビューする](/docs/deploy/preview#troubleshooting)をご覧ください。

## Cloudflare Workers でも `next/image` を使えますか？

はい。`<Image>` コンポーネントと Next.js 標準のローダーをそのまま使えます。`upwind deploy` の初期設定では元画像を配信します。リサイズや形式変換を有効にするには、プロジェクトにすでにある Upwind 設定の `deploy` セクションに `images: true` を追加して再デプロイしてください。Upwind がエッジの Worker に Cloudflare Images をバインドします。

```ts title="upwind.config.ts"
export default {
  deploy: {
    name: 'shop', // …と、すでにある設定
    images: true,
  },
};
```

設定ファイルは新しく作らず、すでにあるファイル（`upwind.config.ts`、`upwind.jsonc`、`upwind.json` のいずれか）を編集してください。[読み込まれるのは最初に見つかった 1 つだけ](/docs/deploy/cloudflare#the-deploy-settings)なので、2 つ目のファイルは読み込まれないか、1 つ目の設定をすべて無効にします。

### Cloudflare Images Free の上限に達するとどうなりますか？

たとえば、月間 5,000 件のユニーク変換を使い切ったあとも、キャッシュに残っている幅 640 px の商品写真は引き続き配信されます。同じ写真を幅 1200 px で初めてリクエストすると、Cloudflare は変換を拒否し、エラー `9422` を返します。Free では超過料金はかかりません。

Cloudflare が変換を拒否すると、Upwind は元画像をもう一度取得します。取得と検証に成功すれば、商品ページには元の写真が表示されます。画像が大きい場合は読み込みに時間がかかります。元画像が削除されている場合などは、表示できないことがあります。

Images Paid では、プランに含まれる件数を超えた分に料金がかかります。詳しくは [Cloudflare Images の料金](https://developers.cloudflare.com/images/pricing/)をご覧ください。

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
