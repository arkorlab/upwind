---
title: Caching
description: ISR, `"use cache"`, cached `fetch`, `revalidateTag` and `updateTag` work in an Upwind deployment with nothing to configure. Where each entry is kept, how an invalidation reaches every isolate, and how to bring a cache handler or a cache host of your own.
---

**ISR, `"use cache"`, cached `fetch`, `revalidateTag`, `revalidatePath` and `updateTag` work in an Upwind deployment with nothing to configure.** `upwind build` builds Upwind's runtime cache in, and `upwind deploy` makes it on your Cloudflare account:

| In your code                                    | In the deployment                                                                 |
| ----------------------------------------------- | --------------------------------------------------------------------------------- |
| ISR pages and Partial Prerendering shells       | The edge sends them from storage, and they are regenerated behind the response    |
| `"use cache"`, cached `fetch`, `unstable_cache` | One cache for the whole deployment, which every isolate reads                     |
| `revalidateTag`, `revalidatePath`, `updateTag`  | One call invalidates the entry for the whole deployment, whichever isolate ran it |

Under `next start`, each server keeps a cache of its own, in memory and on its disk. Many isolates of a Function answer at once and none has a disk, so in a deployment the cache belongs to the **host** instead.

To see it hold and be invalidated, run the [Cache Components example](/docs/deploy/cache-components), or `upwind preview` on a build of your own.

## What each Next.js feature becomes

Every cached thing is an **entry**. An entry is replaced by a new **generation** when it is regenerated. There are five kinds of entry:

| Kind             | Made by                                                                          | One entry per                                                       |
| ---------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `app-page`       | An App Router page: ISR, Partial Prerendering shells, `revalidate`               | Route and pathname                                                  |
| `pages`          | A Pages Router page with `getStaticProps` and `revalidate`                       | Route and pathname                                                  |
| `app-route`      | A route handler whose `GET` is cached                                            | Route and pathname                                                  |
| `data:fetch`     | A `fetch` with `cache: 'force-cache'` or `next.revalidate`, and `unstable_cache` | Next.js's cache key                                                 |
| `data:use-cache` | A `"use cache"` function or component                                            | Cache handler kind (`default`, `remote`, …) and Next.js's cache key |

A route entry's generation holds every **representation** of the page: `html`, `rsc`, `pages-data`, `route-body`, and one `segment:<path>` per prefetch segment. They are regenerated together, so the document and its RSC payload never disagree.

### ISR

A prerendered page with `revalidate` starts life in the build. When Upwind deploys the bundle, it seeds the runtime cache with the build's generation of each route, with the lifetime the build gave it (`initialRevalidate`, `initialExpiration`). A host of your own does the same with its seed support.

After that:

1. A request within `revalidate` gets the current generation, from the edge.
2. A request after `revalidate` but before expiry still gets it, stale, and the edge asks the Function to regenerate in the background (`x-arkor-regenerate: background`).
3. A request with no valid generation waits for the render (`foreground`), and the commit follows.

A regeneration takes a **lease** on the entry first, so a burst of requests renders the page once. If another isolate already published a newer generation, the lease is given back rather than rendering the same thing again. The bodies are uploaded, and the commit publishes them as the entry's current generation in one step.

When a regeneration fails, because the render throws or answers a server error, nothing of it is published. The page's last generation keeps answering, even after it has expired, and is then sent with `Cache-Control: private, no-store` so that no other cache keeps it. A later request tries the regeneration again.

Routes on the edge runtime have no ISR: Next.js runs no response cache for them. Their cached `fetch` calls still use the data cache.

### `"use cache"`

A `"use cache"` function's result is a `data:use-cache` entry, keyed by Next.js's own cache key and the handler kind. `cacheLife` profiles set its `revalidate` and `expire`; `cacheTag` tags it. With `cacheComponents`, the components a page caches are what makes its shell, and the shell is an `app-page` generation.

How long an entry is served past its `revalidate` depends on the kind, as it does on Vercel:

- `"use cache"` (the `default` kind) follows `next start`: past `revalidate` the entry is a miss, and the request that finds it so waits for the function to run again.
- `"use cache: remote"` follows the remote handler of a deployment on Vercel: from `revalidate` until `expire` the entry is served stale, at once, and Next.js runs the function again behind the response; only past `expire` is it a miss. Before it serves a stale entry, the Function takes a newer one that another isolate of its data center has stored since, if it finds one within 50 ms. A regeneration never reads a stale entry, so a regenerated page is built from a fresh one. This takes Next.js 16.4 or later, whose `"use cache"` runs a stale entry's function again apart from the response; on 16.2 and 16.3 a `remote` entry is served as a `default` one.

An entry a tag made stale (`revalidateTag(tag, profile)`) is served stale the same way, within those bounds and until the profile's `expire`, and computed again behind the response.

### Cached `fetch` and `unstable_cache`

Each is a `data:fetch` entry. A value a tag made stale is answered stale, and Next.js fetches it again behind the response. A regeneration never reads such a value, so a regenerated page is built from fresh data.

## Tags and invalidation

Every generation carries tags, and every invalidation names tags. There are three kinds:

| Tag kind            | Where it comes from                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `next-explicit`     | Tags you give: `cacheTag()`, `fetch(url, { next: { tags } })`, `unstable_cache(…, { tags })` |
| `next-implicit`     | Tags Next.js derives from a route: they start with `_N_T_`                                   |
| `platform-delivery` | Tags the platform adds for its own delivery                                                  |

Next.js derives an App Router page's implicit tags from its route: `_N_T_/layout` for the root layout, one `_N_T_<prefix>/layout` per segment, the page itself (`_N_T_/blog/[slug]/page`), and the concrete pathname when the route has no unresolved parameters (`_N_T_/blog/hello`). The root page also gets `_N_T_/index`. `revalidatePath` works through these. A Pages Router page has no implicit tags: `revalidatePath` reaches it through its pathname alone.

| Call                                 | What it does                                                                                                            |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `updateTag(tag)`                     | Expires the tagged entries at once. The next request waits for a fresh render, so a Server Action sees its own write    |
| `revalidateTag(tag)` with no profile | The same: at once                                                                                                       |
| `revalidateTag(tag, profile)`        | Marks the entries stale at once, and lets them be served stale until the profile's `expire` passes, regenerating behind |
| `revalidatePath(path)`               | Invalidates the implicit tag Next.js derives for that path (`_N_T_<path>`)                                              |

A profile with no `expire` sets no such limit: its entries are served stale until they have been regenerated. :badge[Next release]{tone="next"} In 0.9.0 and earlier, such a profile expires them at once.

An invalidation is in force in the isolate that made it before the host has even answered, so the request that invalidated never reads what it invalidated. Other isolates learn of it through their reads of the tags. A Function whose view of the tags is behind an invalidation made in the last ten minutes catches up before it judges a request, waiting at most one second; past that, it judges with what it has, and the catch-up continues behind.

The edge checks for new invalidations behind a request, not before its first byte, and what a check learns applies once it lands, which may be after the request that began it has been answered. Busy isolates learn of an invalidation within a few seconds. An idle one learns of it from its next request, which may still get the page as it was, as with any stale-while-revalidate cache. A client that needs its own write back at once takes it from the response of the Server Action that made it, which is never answered from before it.

An invalidation that takes effect at once is also listed on the response, in `x-arkor-invalidated-tags`, so the edge stops serving what it holds before the caller reloads. The response waits until the host has recorded the invalidation, for at most two seconds.

### Limits

| Limit                                                             | Value            | Source                                     |
| ----------------------------------------------------------------- | ---------------- | ------------------------------------------ |
| Length of a tag you give                                          | 256 characters   | Next.js's `NEXT_CACHE_TAG_MAX_LENGTH`      |
| Length of a path given to `revalidatePath`                        | 1,024 characters | Next.js's `NEXT_CACHE_SOFT_TAG_MAX_LENGTH` |
| Tags in one call (`cacheTag`, a `fetch`'s tags, one invalidation) | 128              | Next.js's `NEXT_CACHE_TAG_MAX_ITEMS`       |
| Tags on one entry, including a page's accumulated tags            | 1,024            | Upwind                                     |

A page with twenty tagged `fetch` calls passes 128 tags without any one call coming near it, which is why the per-entry limit is higher.

A page of the build's that the cache cannot hold, such as one with more than 1,024 tags, is left out, and the log says `build entry not seeded` and why. The edge then keeps answering with the build's page until the next deploy. :badge[Next release]{tone="next"} A server built with `--target=node` starts without it and renders the page when it is asked for.

The tag Next.js derives from a pathname is as long as the pathname, percent-encoded: a slug of about 28 Japanese characters makes one longer than 256. :badge[Next release]{tone="next"} Upwind keeps such a tag under a digest of it, so a page with a long pathname is cached and revalidated as any other is. Up to 0.9.0, the cache refuses it, and every call that names it: a page the build prerendered at such a pathname is served as built until the next deployment, any other is rendered again for each request and finds none of the values it reads in the cache, and an invalidation that names the pathname is not recorded, nor are the other tags of the same call.

These are the limits of a tag, a call and an entry. A deployment's cache as a whole has ceilings of its own, one of them on the tags it remembers: see [How much it holds](#how-much-it-holds).

## Upwind's runtime cache

`upwind preview` and `upwind deploy` bind Upwind's own runtime cache, `@stayingupwind/cache`. It is not published as a package of its own; the `upwind` CLI carries it.

- **One authority per deployment.** Each deployment's scope is kept by one Durable Object with one SQLite database (`CacheScope`), the only writer of its entries, generations, tags, invalidations and leases.
- **Gateways.** A Function reaches its scope through a gateway, with a token signed for that scope. Reads that need no authority are answered from storage by a read gateway.
- **Under `upwind preview`**, the cache runs in the same Miniflare as the edge and the Functions. It starts from the build's generations, seeded as a deploy seeds them, and is gone when the preview stops.
- **Under `upwind deploy`**, a project named `shop` gets the Workers `shop-cache` and `shop-cache-read`, reached only through service bindings, and the KV namespace `upwind:shop:cache-state`. Each deployment's scope is seeded from its bundle, and a deployment that is no longer kept loses its scope.

### How much it holds

Each deployment's scope has ceilings, so that one deployment leaves the storage and the gateways to the others:

| What                                                            | Ceiling | Variable                     |
| --------------------------------------------------------------- | ------- | ---------------------------- |
| Entries: pages, route responses and cached data                 | 250,000 | `QUOTA_ENTRIES_PER_SCOPE`    |
| Bytes of what the entries hold                                  | 100 GiB | `QUOTA_BODY_BYTES_PER_SCOPE` |
| First renders started in one minute, of paths it has never held | 3,000   | `QUOTA_ATTEMPTS_PER_MINUTE`  |
| Regenerations started in one minute, of what it has held        | 3,000   | `QUOTA_ATTEMPTS_PER_MINUTE`  |
| Tags it remembers the invalidation of                           | 100,000 | `QUOTA_TAGS_PER_SCOPE`       |

`upwind preview` and `upwind deploy` use these values. :badge[Next release]{tone="next"} In 0.9.0 and earlier, they and the Node.js target use 50,000 entries, 2 GiB and 600 renders a minute. The [Node.js target](#the-nodejs-target) now has its disk as its only limit.

The variables are for a host that runs the cache Worker itself: it sets them on that Worker. Where it sets none, the ceilings are 50,000 entries, 2 GiB, 600 of each kind of render a minute, and 100,000 tags.

At a ceiling of entries, bytes or renders the request is answered all the same. Its page is rendered and not kept, and the Function logs `regeneration not started` with `quota_exceeded` as the reason.

**Room in a full cache.** :badge[Next release]{tone="next"} The scope then makes room behind the request, at once or, where it has just done so, a minute later, so that a later request for the page finds a place. It lets go of what can be missed least:

1. renders that came to nothing, and generations that others have replaced;
2. pages and data values past their `expire`, or expired at once by an invalidation;
3. the pages and data values written the longest ago, no faster than would take a day to replace them all. With the ceilings above, that is 173 entries a minute.

A page the scope let go of is rendered again at its next request. That is no first render: it counts with the regenerations, and there is a place for it past the ceiling. So requests for any number of made-up paths take neither the places nor the renders of the pages people read. A regeneration is judged by the bytes it adds to those it replaces, so the scope can be full and still keep its pages fresh.

What the build prerendered is never let go of, and it counts. A deploy whose build has more pages than the ceiling is refused (`seeding refused (quota_exceeded)`), and a build that comes near it leaves little room for anything else: a host of your own raises the ceiling for such a site.

Each time the scope makes room, the cache logs `the scope is full`, with what the scope holds, its ceilings and what it let go of. On Cloudflare the line is in the log of the cache Worker, `shop-cache` for a project named `shop`. It is normal now and then where visitors can ask for any number of paths. If it comes every minute, the deployment has more pages in use than it may hold.

In 0.9.0 and earlier, first renders and regenerations share one count of 600 a minute. A full scope keeps no new page, and refuses a regeneration whose bytes do not fit beside those it replaces.

**Tags past the ceiling.** :badge[Next release]{tone="next"} An invalidation takes effect however many tags the deployment has invalidated before. Past the ceiling, the scope forgets the tag invalidated the longest ago for each new one. Nothing that tag expired comes back: it stays expired by its own record. A new tag is refused only where Cloudflare KV has taken no writes for so long that the scope remembers twice as many tags as the ceiling.

An app comes near the ceiling only if it names a new tag for each record or each visitor. In 0.9.0 and earlier, a scope at the ceiling refuses to invalidate any tag it has not invalidated before. The Function logs `tag invalidation failed`, your app is not told, and the pages and data with that tag stay as they are until their own `revalidate` time. A new deployment starts with a new scope, which remembers none.

### `--reset-cache-key`

The cache and its read gateway share a key, which signs the token each deployment's Functions open their scope with. A deploy makes it once and keeps it. `upwind deploy --reset-cache-key` gives the runtime cache a new key, which closes the cache to every deployment but the one being made.

- A deploy refuses to go on when the two Workers hold different keys and a deployment is live, and tells you to deploy with `--reset-cache-key`.
- `upwind deployments` lists deployments made before the reset as `key reset`.
- `upwind rollback` refuses to go back to one of them: its Functions hold a token of the old key.

See [Deployments](/docs/deploy/deployments).

### The Node.js target

A build with `--target=node` keeps its cache on disk, in one process. `cacheHostModule` is refused for this target.

- The cache defaults to `.upwind/node-cache/<deploymentId>/`, relative to the directory the server started in (the project directory, for `upwind start`), outside the build itself. When `node server.mjs` is started from inside the build directory, the default is `.upwind/node-cache/` in that directory's parent instead.
- `upwind start --cache-dir <dir>`, or `UPWIND_NODE_CACHE_DIR`, puts it elsewhere. Keep it on a disk that survives restarts.
- One process owns a deployment's cache; a second process that opens it is refused.
- A new build is a new deployment, with a new scope.
- :badge[Next release]{tone="next"} Only the disk limits how much the cache holds. Pages and values take up to a quarter of the free space. Past that, once nothing expired or replaced is left to delete, those that have gone longest without a new render are deleted, and made again when they are next asked for. Up to 0.9.0, the server has the limits of a deployment, 50,000 entries, 2 GiB and 600 regenerations a minute, and past them it makes new pages again for each request.

See [Node.js](/docs/deploy/node).

## Your own cache handlers

You can still set `cacheHandler` or `cacheHandlers` in `next.config`. The adapter bundles each module into the app Function and warns:

```console nocopy
@stayingupwind/adapter: this build configures its own cache handler: cacheHandler (../cache-handler.mjs). It is bundled into the Function and takes what Next.js hands it from the platform’s cache …
```

What changes:

|                                                | With your handler                                                                                                                |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `cacheHandler`                                 | Takes the data cache: `fetch` and `unstable_cache`. Next.js keeps no page in it on a Function, so pages stay in the host's cache |
| `cacheHandlers.<kind>`                         | Takes that kind of `"use cache"`: `default`, `remote`, or a kind of your own                                                     |
| `revalidateTag`, `revalidatePath`, `updateTag` | Still reach the host's cache, as well as your handler                                                                            |

What to know before you rely on one:

- **It runs in each isolate.** What it keeps in memory is that isolate's alone. Only a store every isolate reaches — a KV namespace, a database, an HTTP service — makes a cache shared.
- **Writes are not held.** The host's cache module holds the response until its writes land; a handler's write is not held, and may be cut off when the response ends.
- **Stale values are revalidated only as far as the request's work goes on.** A value Next.js answers stale is refreshed behind the response only while the request still runs.
- **Imports are bundled; files are not.** What the handler imports travels with it. A file it reads at run time does not, since Next.js traces the handler only into the whole server's trace.
- **No top-level `await`.** The Function's bundle is CommonJS, so an ES module that awaits at its top level fails the build.
- **The file must exist.** A handler path recorded in `required-server-files.json` that is not on disk fails the build: `@stayingupwind/adapter: cacheHandler names <file>, which is not there to bundle into the Function`.
- **A static export bundles none**, since its Function runs none of your code.
- **On the [Node.js target](/docs/deploy/node)**, the server loads the module from its file, as `next start` does, and it runs in the server's one process. It takes what the table says and no more: pages stay in the server's own cache, where `next start` hands them to a `cacheHandler` too, so servers that share a handler's store do not share pages.

## Cache keys and scopes

Every deployment has its own **scope** (`scopeId`). An entry's id is derived from the scope, the key schema version, the entry's kind and a SHA-256 digest of its key material, and starts with `ent_`:

- For a route entry: the kind, the route (`/blog/[slug]`) and the pathname, without a trailing slash except the root's.
- For a data entry: the kind, the handler kind, and Next.js's own cache key.

Two consequences:

- **The same URL in two deployments is two entries.** A new deployment never reads an older one's cache, and an older one never reads what a newer one wrote. A rollback returns to the cache its deployment had.
- **The raw key is never stored.** Next.js's data cache key may contain what a request carried; only its digest is kept, and a screen that shows an entry shows its kind, route and handler, never the key.

Tag ids are derived per scope too (`tag_…`), so invalidating a tag in one deployment never touches another.

`allowQuery` (the query names Next.js lets an ISR render see) and `allowHeader` (the request headers a regeneration may see) are recorded on a prerender. Neither is part of a key.

## The cache host is chosen at build time

The runtime keeps no cache of its own. Every cache read and write — an ISR page, a `"use cache"` result, a cached `fetch`, an `unstable_cache` value, a tag invalidation — goes to a **cache host**: a module that exports `createCacheHost`, which the adapter bundles into every app Function. A host names it by building with an adapter of its own:

```ts title="host-adapter.mjs"
import { createAdapter } from '@stayingupwind/adapter';

export default createAdapter({
  cacheHostModule: '/abs/path/to/cache-host.mjs',
});
```

The choice is baked into the Function, so it has to be made before the build, not when the bundle is served. A bundle built without a cache host cannot gain one later; it has to be built again.

At run time, the Function calls the module's `createCacheHost({ env, fetchImpl? })` with its own environment. The host answers with how the cache is reached — `{ host, scopeId, clockOf }` — or with `undefined` when the Function's bindings reach no cache. The app Functions and the `workflow` Function carry the cache host; the `middleware` Function does not.

| Built with                                   | Cache host in the Functions | What the deployed app does                                                                 |
| -------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------ |
| A host's adapter that sets `cacheHostModule` | The host's                  | Keeps a cache wherever the host binds one                                                  |
| `upwind build`                               | Upwind's runtime cache      | Keeps a cache under `upwind preview` and `upwind deploy`; does nothing where none is bound |
| A plain `next build` with `adapterPath` set  | None                        | Serves what the build produced, and revalidates nothing                                    |

### What `upwind build` names

`upwind build` gives the adapter Upwind's own runtime cache host. It writes the host into your project as `.upwind/deploy/cache-host.mjs`, resolved against the runtime your adapter bundles, and names it to the adapter through the environment (`UPWIND_CACHE_HOST_MODULE`). Your `next.config` needs no change. The host it names finds a cache only where one is bound — under `upwind preview` and in a deployment made by `upwind deploy` — and stays out of the way anywhere else.

`upwind build` leaves the environment as it is, and names no host, when:

- `NEXT_ADAPTER_PATH` is set: that adapter is not the project's own, and names its own host.
- `UPWIND_CACHE_HOST_MODULE` is already set.
- The installed `@stayingupwind/adapter` is a different version from `upwind`. The host is built against the runtime of its own version, so the build goes on without it and says:

```console nocopy
upwind: @stayingupwind/adapter <adapter version> is installed, and this is upwind <upwind version>, so the Functions are built without the runtime cache's host — install the same version of both
```

`upwind preview` serves a bundle built without a cache host, and tells you every cache read of it is a miss. `upwind deploy` refuses one before it changes anything on your account.

### A plain `next build`

With `adapterPath` set in `next.config`, a plain `next build` writes the same `.arkor/` as `upwind build` — except for the cache host. The default export of `@stayingupwind/adapter` names none. Such a bundle's Functions treat every cache read as a miss:

- Prerendered pages are served as the build made them, and never regenerated.
- A `"use cache"` function runs again on every request that calls it.
- A cached `fetch` is fetched again.
- `revalidateTag`, `revalidatePath` and `updateTag` have nothing to invalidate.

That is correct, only slower. To serve the app with a cache, build it with `upwind build`, or, as a host, with `createAdapter({ cacheHostModule })`.

### In development

`upwind dev` runs Next.js's own dev server, so caching in development is `next dev`'s: in memory and under `.next/`, exactly as without Upwind. Nothing on this page applies until the app is built.

## Related

::::cards
:::card{title="How a request is served" href="/docs/concepts/requests"}
Where the edge serves a cached generation, and when it asks the Function to regenerate.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
`initialRevalidate`, `initialExpiration` and the other cache fields of a prerender.
:::

:::card{title="Adapter reference" href="/docs/reference/adapter"}
`cacheHostModule` and the other options a host builds with.
:::

:::card{title="Other hosts" href="/docs/deploy/other-hosts"}
Implement a cache host for a platform of your own.
:::
::::
