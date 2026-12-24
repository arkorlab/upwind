# Cache Components on Cloudflare Workers

[日本語](README.ja.md)

A Next.js app with `cacheComponents` on, built by its own `next build` through Upwind and served by
the Workers runtime on your machine. `verify.mjs` checks that the cache really works. It reads ids on
the page, because a page can answer HTTP 200 whether or not anything was cached.

The page shows two ids:

- **Read from the data source**: made inside a `"use cache"` function tagged `product`
  ([`app/product.js`](app/product.js)). It changes only when that function runs again.
- **Rendered for this request**: made after `connection()`, so it is new on every page load.

## Run it

Install Node.js 24.10 or later and pnpm 12. You need no Cloudflare account. In this directory:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Then, in another terminal:

```sh
pnpm verify
```

```console
pass  the cached id is the same on two page loads
pass  the request-time id is new on each page load
pass  revalidating another tag keeps the cached id
pass  revalidating its tag replaces the cached id (page load 2, after 0.6 s)
pass  the new id is then kept
```

The number of page loads and the seconds vary from run to run. `verify.mjs` takes another origin as
its argument: `node verify.mjs https://your-deployment.example`.

## What it does not show

- **Real Cloudflare infrastructure.** `upwind preview` runs Cloudflare's `workerd` on one machine, with
  no network between the parts and nobody else's traffic.
- **More than one isolate.** Other isolates learn of an invalidation later than the one that made it.
  See [Caching](https://www.stayingupwind.com/docs/concepts/caching#tags-and-invalidation).
- **Other ways to invalidate.** Only `revalidateTag(tag, 'max')` is called. `updateTag`,
  `revalidatePath` and expiry by time are not.
