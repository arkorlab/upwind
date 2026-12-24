---
title: Cache Components on Cloudflare Workers
description: Keep `next build` and Cache Components when you run Next.js on Cloudflare Workers — a small app you can run, how to prove that its cache holds and is invalidated by tag, and what a local check cannot show.
sidebar: Cache Components on Workers
---

**Yes, you can keep `next build` and Cache Components on Cloudflare Workers.** Upwind runs your project's own `next build` through Next.js's Adapter API and packages the result for Workers. The static shell of a page is served from storage, a Function renders the dynamic parts, and `"use cache"` entries live in a runtime cache that every isolate reads.

This page shows that on a small app, and gives you a way to check the same thing on yours. An HTTP 200 proves nothing here: a page answers 200 whether its cache works or not.

## Before you begin

- **Next.js 16.2 or a later 16.x**, with `cacheComponents: true` in `next.config`.
- **Node.js 24.10 or later.**
- **No Cloudflare account**, until you deploy. Building and previewing are local.

## Run the example

The app is [`examples/next-cache-components`](https://github.com/arkorlab/upwind/tree/main/examples/next-cache-components) in the Upwind repository. It installs Upwind from npm.

```sh
git clone https://github.com/arkorlab/upwind.git
cd upwind/examples/next-cache-components
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

`pnpm build` is `upwind build`, which runs `next build`. In Next.js's own summary, `/` is marked `◐`, a partially prerendered page:

```console nocopy
Route (app)      Revalidate  Expire
┌ ◐ /                   30d      1y
├ ○ /_not-found
└ ƒ /revalidate
```

`pnpm preview` serves that build in `workerd`, the runtime Cloudflare Workers uses.

## Check that the cache works

The page shows two ids. One is made inside a `"use cache"` function, in place of a database read:

```js title="app/product.js"
import { cacheLife, cacheTag } from 'next/cache';

export async function getProduct() {
  'use cache';
  cacheTag('product');
  cacheLife('max');
  return { name: 'Coffee', readId: crypto.randomUUID() };
}
```

The other is made after `await connection()`, so it is new on every request. If two page loads show the same first id, the function did not run in between. A new id means that it did.

With the preview running, run the check in another terminal:

```console
$ pnpm verify
pass  the cached id is the same on two page loads
pass  the request-time id is new on each page load
pass  revalidating another tag keeps the cached id
pass  revalidating its tag replaces the cached id (page load 2, after 0.6 s)
pass  the new id is then kept
```

That is our result on 2026-12-24, with Upwind 0.7.0, Next.js 16.5.3 and Node.js 24.24.0 on Linux x64. The same app built without an adapter and served by `next start` passes the same five checks. CI runs them on every pull request. The page load count and the seconds vary, so do not read them as a measure of speed.

### Why the first page load after `revalidateTag` can be old

`revalidateTag(tag, 'max')` marks the tagged entries stale. The next request may still get the old page, while a new one is made behind it. So a check has to load the page more than once before it calls an invalidation broken. When a user has to see their own write at once, call `updateTag` in the Server Action that writes. [Caching](/docs/concepts/caching#tags-and-invalidation) lists what each call does.

## Check your own app

1. Pick a page that reads through a `"use cache"` function, and find something on it that changes only when the function runs. If there is nothing, return `new Date().toISOString()` from the function while you test.
2. Build with `upwind build`, not a plain `next build`. Only `upwind build` gives the Functions a runtime cache; without one, every `"use cache"` read is a miss. See [A plain `next build`](/docs/concepts/caching#a-plain-next-build).
3. Run `upwind preview`, load the page twice, and compare the value.
4. Trigger your own revalidation, then load the page until the value changes.
5. Repeat steps 3 and 4 on a deployment before you rely on it.

:::prompt{title="Check Cache Components on Workers for this app" description="Paste into a coding agent in an app that already builds with Upwind. It checks the cache by what the page shows, and deploys nothing."}
Check that Cache Components work in this Next.js app when it runs on the Cloudflare Workers runtime locally. The app already uses Upwind. If `upwind` is not in package.json, stop and tell me.

1. Confirm that `cacheComponents` is true in the Next.js config. List the functions and components marked `"use cache"`, their `cacheTag` and `cacheLife`, and where each tag is revalidated.
2. Pick one page that uses a cached function and needs no sign-in. Find a value on it that changes only when the function runs. If there is none, tell me which function you would add a timestamp to and wait for my answer.
3. Run the project's build script (it must run `upwind build`), then start `upwind preview` in the background.
4. Load the page twice, reading each response to its end, and compare the value. It must be the same.
5. If the app has a way to revalidate that tag that is safe to call with test data, call it. Then load the page every 250 ms, for up to 30 seconds, until the value changes. The first load may still show the old value.
6. Stop the preview.

Do not treat HTTP 200 as success. Do not deploy, and do not call production services. Report the page, the values you saw and when they changed, and say that several isolates and real Cloudflare storage were not tested.
:::

## What this does not show

| Not covered                                           | Why it matters                                                                                                                                                                     |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real Cloudflare infrastructure                        | A preview has no network between its parts, and storage of its own                                                                                                                 |
| Several isolates                                      | Another isolate learns of an invalidation later than the one that made it, and an idle one only from its next request. See [Caching](/docs/concepts/caching#tags-and-invalidation) |
| `updateTag`, `revalidatePath`, expiry by time         | The example calls only `revalidateTag(tag, 'max')`                                                                                                                                 |
| Pages behind sign-in, and data from your own services | The example has neither                                                                                                                                                            |

## Without Cloudflare

Cache Components do not need Workers. On one Node.js server, `next build` and `next start` support them with nothing added. With several instances, Next.js recommends a shared cache, because each instance otherwise keeps its own; its [self-hosting guide](https://nextjs.org/docs/app/guides/self-hosting) covers that. Upwind has a [Node.js target](/docs/deploy/node) as well.

## Related

::::cards
:::card{title="Caching" href="/docs/concepts/caching"}
Where each kind of cache entry is kept, and how an invalidation reaches each isolate.
:::

:::card{title="Preview a build" href="/docs/deploy/preview"}
Serve and check a build locally, in the runtime Workers use.
:::

:::card{title="Add Upwind to an existing app" href="/docs/get-started/existing-app"}
Diagnose an app first, without changing a file.
:::
::::
