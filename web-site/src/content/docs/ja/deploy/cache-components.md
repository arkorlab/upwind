---
title: Cloudflare Workers で動かす Cache Components
description: Next.js を Cloudflare Workers で動かしても、`next build` と Cache Components はそのまま使えます。手元で動かせる小さなアプリ、キャッシュの保持とタグによる無効化を確かめる方法、ローカルの確認では分からないことを説明します。
sidebar: Workers で動かす Cache Components
---

**Cloudflare Workers でも、`next build` と Cache Components をそのまま使えます。** Upwind は、プロジェクト自身の `next build` を Next.js の Adapter API を通じて実行し、その結果を Workers 用にまとめます。ページの静的シェルはストレージから配信し、動的な部分は Function がレンダリングします。`"use cache"` のエントリーは、すべての isolate が読み取るランタイムキャッシュに保存します。

このページでは小さなアプリでそれを示し、ご自身のアプリで同じことを確認する方法を説明します。HTTP 200 は証拠になりません。キャッシュが機能していてもいなくても、ページは 200 を返すからです。

## 始める前に

- **Next.js 16.2 以降の 16 系**と、`next.config` の `cacheComponents: true` が必要です。
- **Node.js 24.10 以降**が必要です。
- デプロイするまで **Cloudflare アカウントは不要**です。ビルドとプレビューは手元で行います。

## サンプルを動かす

アプリは Upwind リポジトリーの [`examples/next-cache-components`](https://github.com/arkorlab/upwind/tree/main/examples/next-cache-components) にあります。Upwind は npm からインストールします。

```sh
git clone https://github.com/arkorlab/upwind.git
cd upwind/examples/next-cache-components
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

`pnpm build` は `upwind build` を呼び出し、その中で `next build` が動きます。Next.js 自身の一覧で、`/` には部分的にプリレンダリングしたページを表す `◐` が付きます。

```console nocopy
Route (app)      Revalidate  Expire
┌ ◐ /                   30d      1y
├ ○ /_not-found
└ ƒ /revalidate
```

`pnpm preview` は、Cloudflare Workers が使うランタイムである `workerd` でこのビルドを配信します。

## キャッシュの動作を確認する

ページには 3 つの ID が表示されます。そのうち 2 つは、データベースの読み取りに見立てた `"use cache"` 関数の中で作ります。

```js title="app/product.js"
import { cacheLife, cacheTag } from 'next/cache';

export async function getProduct() {
  'use cache';
  cacheTag('product');
  cacheLife('max');
  return { name: 'Coffee', readId: crypto.randomUUID() };
}

export async function getStock() {
  'use cache';
  cacheTag('product');
  cacheLife('max');
  return { count: 12, readId: crypto.randomUUID() };
}
```

`getProduct` はページのプリレンダリング中に呼び出すため、その ID は静的シェルに含まれます。`getStock` は `await connection()` の後にだけ呼び出すため、その ID はシェルには含まれず、ランタイムキャッシュから読み取る必要があります。3 つ目の ID も `connection()` の後に作りますが、キャッシュしないためリクエストごとに変わります。2 回の読み込みで ID が同じなら、その間に関数は実行されていません。

キャッシュした ID は両方とも確認が必要です。シェルに含まれる ID は、ランタイムキャッシュがなくても変わりません。

プレビューを動かしたまま、別のターミナルで確認します。

```console
$ pnpm verify
pass  the id in the static shell is the same on two page loads
pass  the id cached at request time is the same on both
pass  the uncached id is new on each
pass  revalidating another tag keeps both cached ids
pass  revalidating their tag replaces both cached ids (page load 2, after 0.6 s)
pass  the new ids are then kept
```

これは 2026-12-24 に、Linux x64 上の Upwind 0.7.0、Next.js 16.5.3、Node.js 24.24.0 で得た結果です。同じアプリをアダプターなしでビルドして `next start` で配信した場合も、同じ 6 項目を通過します。通常の `next build` でビルドすると、Upwind の Function にランタイムキャッシュが組み込まれません。この場合もシェルの項目は通過しますが、リクエスト時の項目は失敗します。CI ではプルリクエストごとに実行しています。読み込み回数と秒数は毎回変わるため、速度の指標にはしないでください。

### `revalidateTag` の直後に古いページが返る理由

`revalidateTag(tag, 'max')` は、タグの付いたエントリーを古いものとして扱います。次のリクエストには古いページが返ることがあり、新しいページはその裏で作られます。そのため、無効化が機能していないと判断する前に、ページを複数回読み込む必要があります。利用者自身の書き込みをすぐに見せる必要がある場合は、書き込みを行う Server Action で `updateTag` を呼び出します。各呼び出しの動作は[キャッシュ](/docs/concepts/caching#tags-and-invalidation)にまとめています。

## 自分のアプリで確認する

1. `connection()`、`cookies()`、`headers()` のいずれかの後、つまりリクエストの処理中に `"use cache"` 関数を呼び出すページを選びます。その関数が実行されたときだけ変わる値を探します。なければ、確認の間だけ関数から `new Date().toISOString()` を返します。
2. 通常の `next build` ではなく `upwind build` でビルドします。Function にランタイムキャッシュを組み込むのは `upwind build` だけです。組み込まれていないと、`"use cache"` の読み取りは毎回ミスになります。[通常の `next build`](/docs/concepts/caching#a-plain-next-build) をご覧ください。
3. `upwind preview` を実行し、ページを 2 回読み込んで値を比べます。
4. アプリの再検証処理を実行し、値が変わるまでページを読み込みます。
5. 実際に使う前に、デプロイ先でも手順 3 と 4 を行います。

:::prompt{title="このアプリの Cache Components を Workers で確認する" description="Upwind でビルドしているアプリのコーディングエージェントに貼り付けてください。ページに表示される値でキャッシュを確認し、デプロイは行いません。"}
この Next.js アプリの Cache Components が、手元の Cloudflare Workers ランタイムで機能するか確認してください。このアプリはすでに Upwind を使っています。package.json に `upwind` がなければ、中止して知らせてください。

1. Next.js の設定で `cacheComponents` が true であることを確認します。`"use cache"` の付いた関数とコンポーネント、それぞれの `cacheTag` と `cacheLife`、各タグを再検証している場所を一覧にしてください。
2. サインインが不要で、`<Suspense>` の内側の `connection()`、`cookies()`、`headers()` のいずれかの後、つまりリクエスト時にキャッシュした関数を呼び出すページを 1 つ選びます。静的シェルだけに含まれる値は、ランタイムキャッシュがなくても変わらないためです。該当するページがなければ知らせてください。その関数が実行されたときだけ変わる値を探してください。なければ、どの関数にタイムスタンプを加えるかを示し、私の回答を待ってください。
3. プロジェクトの build スクリプトを実行し（`upwind build` を呼び出すものに限ります）、`upwind preview` をバックグラウンドで起動します。
4. ページを 2 回読み込み、それぞれのレスポンスを最後まで読んで値を比べます。値は同じでなければなりません。
5. そのタグを再検証する処理があり、テスト用データで安全に呼び出せる場合は実行します。その後、値が変わるまで 250 ミリ秒ごとに、最長 30 秒間ページを読み込みます。最初の読み込みでは古い値が表示されることがあります。
6. プレビューを停止します。

HTTP 200 を成功とみなさないでください。デプロイや本番サービスの呼び出しは行わないでください。確認したページ、表示された値、値が変わった時点を報告し、複数の isolate と実際の Cloudflare ストレージは未確認であることを明記してください。
:::

## この確認では分からないこと

| 対象外                                                 | 重要な理由                                                                                                                                                                                                        |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 実際の Cloudflare 環境                                 | プレビューでは各部品の間にネットワークがなく、ストレージも専用のものを使います                                                                                                                                    |
| 複数の isolate                                         | ほかの isolate に無効化が伝わるのは、無効化を行った isolate より後です。リクエストのない isolate には、次のリクエストで初めて伝わります。[キャッシュ](/docs/concepts/caching#tags-and-invalidation)をご覧ください |
| `updateTag`、`revalidatePath`、時間による期限切れ      | サンプルが呼び出すのは `revalidateTag(tag, 'max')` だけです                                                                                                                                                       |
| サインインが必要なページや、自社サービスから読むデータ | サンプルにはどちらもありません                                                                                                                                                                                    |

Workers で使えるほかの選択肢との違いは [Upwind、OpenNext、vinext の比較](/docs/resources/comparison)をご覧ください。

## Cloudflare を使わない場合

Cache Components に Workers は必須ではありません。Node.js サーバーが 1 台なら、`next build` と `next start` だけで使えます。複数のインスタンスを動かす場合、そのままでは各インスタンスが個別にキャッシュを持つため、Next.js は共有キャッシュを推奨しています。詳しくは Next.js の[セルフホスティングガイド](https://nextjs.org/docs/app/guides/self-hosting)をご覧ください。Upwind にも [Node.js 向けのターゲット](/docs/deploy/node)があります。

## 関連ページ

::::cards
:::card{title="キャッシュ" href="/docs/concepts/caching"}
各キャッシュエントリーの保存場所と、無効化が各 isolate に伝わる仕組みを説明します。
:::

:::card{title="ビルドをプレビューする" href="/docs/deploy/preview"}
Workers と同じランタイムを使い、手元でビルドを配信して確認します。
:::

:::card{title="既存のアプリに Upwind を追加する" href="/docs/get-started/existing-app"}
ファイルを変更せずに、まずアプリを診断します。
:::
::::
