# Cache Components on Cloudflare Workers

[日本語](README.ja.md)

A Next.js app with `cacheComponents` on, built by its own `next build` through Upwind and served by
the Workers runtime on your machine. `verify.mjs` checks that the cache really works. It reads ids on
the page, because a page can answer HTTP 200 whether or not anything was cached.

The page shows three ids:

- **Read from the data source**: made inside a `"use cache"` function tagged `product`
  ([`app/product.js`](app/product.js)), which the build calls. It is part of the static shell.
- **In stock, read from the data source**: made inside another `"use cache"` function with the same
  tag, called only after `connection()`. It is never in the shell, so it stays the same only if the
  runtime cache works.
- **Rendered for this request**: made after `connection()` and not cached, so it is new on every page
  load.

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
pass  the id in the static shell is the same on two page loads
pass  the id cached at request time is the same on both
pass  the uncached id is new on each
pass  revalidating another tag keeps both cached ids
pass  revalidating their tag replaces both cached ids (page load 2, after 0.6 s)
pass  the new ids are then kept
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
