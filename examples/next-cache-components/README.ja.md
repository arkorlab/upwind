# Cloudflare Workers で動かす Cache Components

[English](README.md)

`cacheComponents` を有効にした Next.js アプリです。アプリ自身の `next build` を Upwind 経由で実行し、手元の
Workers ランタイムで配信します。`verify.mjs` は、キャッシュが実際に機能しているかを確認します。キャッシュの
有無にかかわらずページは HTTP 200 を返せるため、ステータスコードではなくページ上の ID を読み取ります。

ページには 3 つの ID が表示されます。

- **Read from the data source**: `product` タグを付けた `"use cache"` 関数の中で作る ID です
  （[`app/product.js`](app/product.js)）。ビルド時に呼び出すため、静的シェルに含まれます。
- **In stock, read from the data source**: 同じタグを付けた別の `"use cache"` 関数の中で作る ID です。
  `connection()` の後にだけ呼び出すためシェルには含まれず、ランタイムキャッシュが機能しているときだけ同じ値を保ちます。
- **Rendered for this request**: `connection()` の後に作り、キャッシュしない ID です。ページを読み込むたびに変わります。

## 実行する

Node.js 24.10 以降と pnpm 12 をインストールします。Cloudflare アカウントは不要です。このディレクトリーで実行します。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

別のターミナルで実行します。

```sh
pnpm verify
```

```console
pass  the id in the static shell is the same on two page loads
pass  the id cached at request time is the same on both
pass  the uncached id is new on each
pass  revalidating another tag keeps both cached ids
pass  revalidating their tag replaces both cached ids (page load 2, after 0.6 s)
pass  the new ids are then kept
```

読み込み回数と秒数は実行ごとに変わります。`verify.mjs` には別のオリジンも渡せます
（`node verify.mjs https://your-deployment.example`）。

## 確認していないこと

- **実際の Cloudflare 環境。** `upwind preview` は Cloudflare の `workerd` を 1 台のマシンで動かします。各部品の間に
  ネットワークはなく、ほかの利用者のトラフィックもありません。
- **複数の isolate。** ほかの isolate に無効化が伝わるのは、無効化を行った isolate より後です。
  [キャッシュ](https://www.stayingupwind.com/ja/docs/concepts/caching#tags-and-invalidation)をご覧ください。
- **ほかの無効化方法。** 呼び出すのは `revalidateTag(tag, 'max')` だけです。`updateTag`、`revalidatePath`、
  時間による期限切れは対象外です。
