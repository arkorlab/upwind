---
title: How a request is served
description: A request from the browser to the edge and the Functions — static files, prerenders, Partial Prerendering, ISR, middleware, Server Actions, images — and the headers in between.
sidebar: Requests
---

A deployed Upwind app has no server of its own. A request reaches an **edge** first, which answers whatever it can from storage, and wakes a **Function** only for what has to run code. This page follows a request through both, in the order they decide things. It is for application developers who want to know which of their pages cost a Function call, and for host implementers who build or run an edge.

::diagram{name="request" alt="A browser's request reaches the edge, which reads the routing tables in bundle.json. In order, the edge may run the middleware Function (redirect, rewrite or answer), answer from storage (a static file, a prerendered shell, an ISR entry), or call the app Function with x-arkor-* headers. The app Function reads bindings through the SDK: D1, KV, R2, Workers AI and Durable Objects."}

Upwind's own edge, `@stayingupwind/edge`, runs under `upwind preview` and `upwind deploy`. Under any other host, the edge is whatever that host runs, following the same contract.

## The two halves

|                          | The edge                                                                                      | The Function                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **What it is**           | A Worker in front of every deployment                                                         | `index.mjs` from `@stayingupwind/runtime`, with your app bundled in                          |
| **What it reads**        | `bundle.json`'s routing tables, prerenders and static files, as the host published them       | `runtime.json`, Next.js's manifests, your code                                               |
| **What it answers**      | Static files, optimized images, prefetch segments, prerendered pages and shells, cached pages | Everything that runs your code: renders, resumes, route handlers, Server Actions, API routes |
| **Runs your middleware** | Yes, by calling the `middleware` Function                                                     | Yes, when the edge hands a request over whole                                                |
| **Keeps a cache**        | Reads the runtime cache                                                                       | Reads and writes it through the cache host                                                   |

The edge never runs your app's code. The Function never has to answer a static file. Between them, they speak the `x-arkor-*` protocol in `@stayingupwind/core`.

## The order of decisions

The edge classifies each request before it does anything else, with `classifyRequest` from `@stayingupwind/core`. The result is one class, or `passthrough` with a reason, which means: hand it to the Function. The order matters, because each step can end the decision.

:::steps
1. A file the build shipped

   A `GET` or `HEAD` for a pathname in `staticFiles` is a **static file**, served from storage, whoever asks. Cookies, query keys and headers do not change the answer. The one exception is a `dpl` query naming a deployment that has no build of the file.

   A prerendered Route Handler can also return an image or other file. Its saved `GET` response is separate from `staticFiles`. If the app can see a cookie (even a language preference) or an `Authorization` header, the edge sends the request to the Function (`route-body-unshareable`). The handler can run again, including any calls to another service. For a public asset that must be fetched only at build time, save it to `public/` before running the build.

2. The method

   A `POST` with a `Next-Action` header is a **Server Action**, always the Function's. Any other method besides `GET` and `HEAD` goes to the Function (`method`). `HEAD` is treated as `GET`, and answered without a body. A request with a `Service-Worker` or `Range` header goes to the Function as well (`service-worker`, `range`).

3. The path

   `/.well-known/…` goes to the Function (`well-known`). Under `/_next/static/`, a content-hashed name is an **immutable asset** candidate; anything else under `/_next/` goes to the Function (`next-internal`).

4. Router headers

   A request with `RSC: 1` is a React Server Components request. A segment prefetch (`Next-Router-Segment-Prefetch`) is looked up later, with its route; a request for a page's whole payload may be answered from the build; every other RSC request is the Function's. Other router headers (`router-header`) and internal headers a client should not send (`internal-header`) go to the Function too.

5. What pins the request

   Draft mode and preview cookies (`__prerender_bypass`, `__next_preview_data`), `next-instant-navigation-testing`, and the edge's own recovery cookie `__arkor_edge_bypass` send the request to the Function (`bypass-cookie`). So do a `__vdpl` skew-protection cookie naming another deployment (`vdpl-mismatch`), an `_rsc` query without `RSC: 1`, the `__nextDataReq` or `__prerender_bypass` query keys, a query key starting `nxtP` or `nxtI` (`bypass-query`), and a `dpl` query naming another deployment (`dpl-mismatch`).

6. Is it a navigation?

   The edge serves a document only to a top-level browser navigation: `Sec-Fetch-Dest: document`, `Sec-Fetch-Mode: navigate`, and an `Accept` that takes HTML. A crawler's fetch with no Fetch Metadata counts, and so does a prefetch that Firefox sends with a resource's metadata. Everything else — an iframe, a `fetch()`, a client that sends no metadata — goes to the Function (`sec-fetch-dest`, `sec-fetch-mode`, `accept`), which costs it the shell but never breaks it.

7. The route

   A path with a repeated slash (`//`) goes to the Function, which redirects it as Next.js does. Otherwise the edge looks the pathname up among the routes the build proved it can serve. A crawler that needs a page rendered whole goes to the Function (`bot`, `html-limited-bots`): see [Crawlers](#crawlers). A route the build did not prove goes to the Function (`route-not-proved`). What is left is a **document** the edge can answer.
:::

The middleware runs inside this, before the edge answers anything that depends on the route: see [Middleware](#middleware). A host that publishes no manifest for a deployment sends everything to the Function (`no-manifest`).

## Static files

Static files are `/_next/static/*`, the files in `public/`, and the small files Next.js emits. Each is a blob in storage, named by its SHA-256, with the `contentType` the bundle recorded. A file in `public/` whose own name starts with a dot is [not served](/docs/concepts/build-output#staticfiles).

- **Immutable files** — those whose name Next.js derived from their content (`immutable: true`) — are cached forever and can be shared between deployments. The adapter turns on `supportsImmutableAssets`, so from Next.js 16.3 Next.js writes them under `/_next/static/immutable/`.
- **Other files** are served with the headers `next.config` gives them. A file you compressed before the build, such as `public/data.json.br`, needs a rule that sets its `Content-Encoding`. :badge[Next release]{tone="next"} In 0.11.0 and earlier, that header is left off a file on Workers.
- **When the middleware matches a file's path**, the edge runs it first, starting the file read beside it, and answers as the middleware decides — a rewrite to another file, a redirect, or the file under the rewrite's status.

The `app` Function also carries `/404`, `/500`, and small files outside `/_next/`, so it can answer its own misses and a rewrite that lands on one. It reads a larger file that a rewrite of `next.config` leads to from storage.

## Prerendered pages

A page the build rendered completely has a prerender whose `body` is the whole document. The edge answers a navigation to it from storage, with the prerender's `initialStatus` and `initialHeaders`, and wakes no Function.

The same page asked for as React Server Components — a client-side navigation — is answered from the RSC prerender, and a router's segment prefetch from the segment's prerender (`segmentPath`). Where the host has no copy of a segment, the Function answers it from the bodies it carries.

## Partial Prerendering

With `cacheComponents`, a page's static parts are prerendered into a **shell**, and what depends on the request is postponed. Upwind splits that work between the edge and the Function:

1. The edge sends the shell from storage at once. The visitor's first byte does not wait for any code.
2. The edge asks the Function for the rest with `x-arkor-prerender: <prerender id>`. The Function reads the postponed state, renders only what the shell left out, and streams it back.
3. The edge splices the continuation into the document as it arrives. The visitor is not sent the shell twice.

For a shell the runtime regenerated rather than the build wrote, the postponed state travels in the request body: `x-arkor-resume-state: body` and `x-arkor-resume-state-length` say how much of it to read.

If the continuation fails after the shell went out, the page's recovery script sets the `__arkor_edge_bypass` cookie for 30 seconds and reloads. With that cookie the request bypasses the edge's shells, and the Function renders the page whole. The script refuses to reload again within 10 seconds, so a visitor whose cookies are dropped cannot loop.

Not every page can resume:

- **A route on the edge runtime** renders with no postponed state, so it can never resume a shell. The bundle marks it `runtime: "edge"`, the edge is not told it may serve its shells, and the Function answers a resume asked of one with `500` and `<route> is on the edge runtime and cannot resume a shell`.
- **A document that is not a navigation** (step 6 above) is answered whole by the Function.

### Crawlers

Some crawlers and link previews read only the HTML they are sent, so they need the page's metadata in its `<head>` rather than streamed after the shell. Next.js has a list of them (Bingbot, Twitterbot, Slackbot and others), which [`htmlLimitedBots`](https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots) replaces. What they get on a partially prerendered page depends on the Next.js you build with:

| Next.js   | A crawler on the list                                                                                                                     | Every other crawler            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 16.2      | Rendered whole by the Function                                                                                                            | Rendered whole by the Function |
| 16.3–16.4 | Rendered whole by the Function                                                                                                            | Served the shell from storage  |
| 16.5      | Served the shell from storage. Rendered whole by the Function only when the stored page lacks its metadata (`x-next-prelude-metadata: 0`) | Served the shell from storage  |

The 16.5 behaviour needs a list of at most 4,096 bytes that the edge can run; with any other list, the build keeps the 16.3–16.4 behaviour. Under a list the edge cannot run, it hands every visitor that names a user agent to the Function, which judges the list itself. A page the build finished is served from storage to every crawler, on every version.

## ISR and the runtime cache

A page with `revalidate`, a `"use cache"` result or a cached `fetch` is kept in the runtime cache, per deployment. When the edge has a cached generation of a page, it answers from it. When the generation is stale, it still answers from it and asks the Function to regenerate with `x-arkor-regenerate`:

| `x-arkor-regenerate` | When                          | What the Function does                         |
| -------------------- | ----------------------------- | ---------------------------------------------- |
| `background`         | A stale generation was served | Answers, then regenerates in `waitUntil`       |
| `foreground`         | No valid generation exists    | The render is the response; the commit follows |
| `detached`           | A page nothing resumes        | Answers at once and regenerates in `waitUntil` |

`x-arkor-cache-scope`, `x-arkor-cache-entry` and `x-arkor-cache-route` name what is regenerated; `x-arkor-generation` and `x-arkor-generation-seq` name the generation the new one replaces. The Function answers with `x-arkor-cache-outcome`, for the edge's metrics. One regeneration at a time holds a lease on an entry, so a burst of requests does not render the same page twice.

When a regeneration fails, the generation the page already has keeps answering, even past its expiry. Such an answer is sent with `Cache-Control: private, no-store`, and a page that needs no resume also says `x-nextjs-cache: STALE`. A later request tries the regeneration again.

[Caching](/docs/concepts/caching) explains entries, generations, tags and what happens without a cache host.

## Middleware

A `proxy.ts` (or the deprecated `middleware.ts`) is built twice: into the `app` Function, and into a `middleware` Function of its own. The second exists so the edge can run your middleware **before** it decides what to answer, without waking the whole app.

When a request matches `middleware.matchers`, the edge calls the `middleware` Function with `x-arkor-middleware: 1`. It runs only the middleware, and returns Next.js's raw middleware response. The edge reads it as one of three results:

| Result               | Signalled by                                                      | What the edge does                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Responded**        | A redirect, or a whole response                                   | Sends it                                                                                                                                                                       |
| **Continue**         | `x-middleware-next`, or `x-middleware-rewrite` to the same origin | Goes on with the (possibly rewritten) URL, the request headers the middleware set (`x-middleware-override-headers`, `x-middleware-request-*`), and the response headers to add |
| **External rewrite** | `x-middleware-rewrite` to another origin                          | Fetches that URL                                                                                                                                                               |

Cookies the middleware set travel to the render in `x-middleware-set-cookie`, so `cookies()` sees them as if the client had sent them. The middleware cannot set `cache-control`, `connection`, `content-encoding`, `content-length`, `content-type` or `transfer-encoding` on a response the edge composes, such as a shell from storage: the body, its encoding and its caching are the edge's.

A request that a redirect of `next.config` claims goes to the Function without the middleware, since Next.js answers a redirect first. In 0.9.0 and earlier, the edge runs the middleware for one that a browser opens as a page.

When the edge then hands the request to the `app` Function, it sends `x-arkor-middleware-done: 1` so the middleware does not run twice. A rewrite whose status was not 200 travels as `x-arkor-middleware-rewrite-status`, and the original URL as `x-arkor-original-url`. When the edge hands a request over without running the middleware, the `app` Function runs it itself, buffering up to `proxyClientMaxBodySize` of the body for it (10 MiB by default).

The `middleware` Function answers every request that does not carry `x-arkor-middleware: 1` with `404`.

### Which requests a matcher covers

The edge and the Functions read a `matcher` alike, and as Next.js's own server does. A request that can be read in more ways than one is covered by a matcher that covers any of them:

- **Locales.** In an app with `i18n`, a matcher covers its path in every locale and without one: `/members` covers `/members` and `/fr/members`. One with `locale: false` covers the path as you wrote it, and a path that names no locale counts as one under the default locale too. Under `next start` it counts as that alone: `{ source: '/api/:path*', locale: false }` covers `/api/items` here, and nothing there. :badge[Next release]{tone="next"} `/((?!api).*)` does not cover the home page of such an app, as under `next start`: name `/` beside it. In 0.11.0 and earlier, it covers `/` and leaves out `/fr`.
- **Case.** :badge[Next release]{tone="next"} A matcher covers its path in the case you wrote it, and a dynamic route is found the same way: `/members/:path*` does not cover `/Members/a`, which is no page of `/members/[id]` either, and `/((?!api).*)` covers `/API/keys`. In 0.11.0 and earlier, `/members/:path*` covers `/Members/a`, and `/members/[id]` answers it.
- **Repeated values.** Where a request repeats a query key, `has` holds when any of its values matches, and `missing` finds the key only when every one does. So does a cookie the request repeats.
- **Page data.** A page's `_next/data` is covered with the page, whatever the matcher leaves out, as in Next.js.

**Deciding who may see a page.** Next.js says that a Proxy should [not be your only line of defense](https://nextjs.org/docs/app/guides/authentication#optimistic-checks-with-proxy-optional), so check again where the page reads its data. If your middleware compares `request.nextUrl.pathname` itself, decode it first: the value of a dynamic segment may be written with [any escapes](#escapes-in-a-path), so `/members/%37` is the page `/members/7`. In 0.11.0 and earlier, put it in lower case too: there, `/Members/7` is that page as well.

## `_next/data` (Pages Router)

The Pages Router's client asks for a page's props at `/_next/data/<buildId>/<page>.json`.

- For a page with `getStaticProps`, the build wrote the JSON as a prerender, and the edge answers it from storage.
- For a page with `getServerSideProps`, it is an entrypoint of its own, and the Function renders it.
- Every other `/_next/data` request is the Function's. In an app with a middleware or `i18n`, every one of these is the Function's too.

With a middleware, the client also asks for the props of a page that has none, to learn which page a link leads to. The Function answers `{}`, with the page's name in `x-nextjs-matched-path`. :badge[Next release]{tone="next"} In 0.11.0 and earlier, this is a `404`, which the browser's console shows for each such link.

`routing.shouldNormalizeNextData` says whether `/_next/data` URLs are normalized to the page's own path before routing, as Next.js does. The home page's output is named `/index`, and is offered under `/` too.

## `/_next/image`

`next/image` stays as you configured it. `/_next/image` is answered by the edge, within the bundle's `config.images`: the allowed `sizes`, `formats`, `qualities`, `remotePatterns`, `localPatterns`, `minimumCacheTTL` and `dangerouslyAllowSVG`. A local source is read from storage; a remote one is fetched. With `images.path` set, the edge answers at that path as well.

An absolute URL at one of the site's own hostnames is a local source too, where `remotePatterns` allows the hostname: the edge reads the path it names, and makes no request to itself. The optimizer's own URL is no source: it is answered `400`, by path or by absolute URL. :badge[Next release]{tone="next"}

A remote source is asked for with the headers `next start` sends, `User-Agent: node` among them, and with nothing of the visitor's. :badge[Next release]{tone="next"}

A source may answer with a redirect, a local one as well as a remote one. As in Next.js, up to `images.maximumRedirects` of them are followed, to a path of the application or to another host, and neither `localPatterns` nor `remotePatterns` is asked again. A source that answers with an error is refused with the same status. :badge[Next release]{tone="next"}

**A 413 from `/_next/image`.** On Cloudflare, Upwind limits each source to the smaller of `images.maximumResponseBody` and **20 MiB** (20,971,520 bytes), also when `deploy.images` is off. :badge[Next release]{tone="next"} On Node.js, the limit is `images.maximumResponseBody`: 50,000,000 bytes, unless your `next.config` sets another. Up to 0.11.0, the 20 MiB hold there too. Use a smaller source or set `unoptimized` on that `Image` to have the browser request the source directly.

**When replacing an image**, give it a new URL if the change must appear immediately. :badge[Next release]{tone="next"} For ordinary optimized images, Upwind uses the greater of `images.minimumCacheTTL` and the source’s cache lifetime. It reads `s-maxage` first, falling back to `max-age`, and caps the source lifetime at 2,147,483,648 seconds. Through 0.10.0, Upwind reads only `max-age` without that cap.

- **Under `upwind deploy`**, the edge transforms images with Cloudflare Images when `deploy.images` is `true`. Without it, each image is answered as its source is. A TIFF is answered as its source is either way, as in Next.js 16.5.2. :badge[Next release]{tone="next"} An animated PNG is answered as its source is too, so that it keeps its animation, unless its animation header comes after the first 1 KiB of the file. The build names the image options in your `next.config` that have no effect on Cloudflare: `experimental.imgOpt*`, which are for `sharp`, and an `images.maximumResponseBody` above 20 MiB.
- **Under `upwind preview`**, `deploy.images` uses Miniflare's Images binding: the same widths and formats, encoded by Miniflare.
- **Under `upwind dev`**, Next.js's own dev server optimizes images, as `next dev` does.
- **With a custom `loader`**, `config.images` is not carried, and your loader decides.

## `next/og`

An Open Graph image route that the build could render is a prerender, served from storage like any other. One that is dynamic is drawn by the Function. The adapter patches `next/og` to load its edge build lazily — on the first request that renders an image, not at Function start — and to read its fallback font from the Function instead of fetching it. Its WebAssembly is compiled once, when the Function is uploaded.

## Routes on the edge runtime

A route with `export const runtime = 'edge'`, and a `middleware.ts`, are built into `edge.cjs` inside the same Function, with `process.env.NEXT_RUNTIME` set to `"edge"`. Each route's code is evaluated on its first request.

- A prerender that is complete at build time is still served from storage.
- Anything else is rendered in full on each request: no shell, no resume.
- There is no ISR for these routes, as Next.js documents. A cached `fetch` in one still uses the deployment's data cache.
- Next.js refuses `runtime` route segment config when `cacheComponents` is on, so an app cannot have both edge routes and Partial Prerendering.

The build lists every edge-runtime route in a warning, since a page among them is answered whole.

## Server Actions

A `POST` with `Next-Action` always reaches the `app` Function. An action that calls `updateTag`, or `revalidateTag` without a window, invalidates at once; the Function lists those tags on its response in `x-arkor-invalidated-tags`, so the edge drops what it holds before the caller reloads. Past 8,192 characters the header says `*`, every tag. When the host keeps revisions, `x-arkor-invalidated-revision` says which revision recorded them. The response waits until the host has recorded the invalidation, for at most 2 seconds.

Next.js forwards an action to the page that has it, and fetches the RSC payload of the page an action redirects to, with `fetch()` to your own hostname. Every Function has the `global_fetch_strictly_public` flag, so that `fetch()` goes out the front door and reaches the app, as it would from `next start`. Where that page redirects in turn, the Function follows at most 5 redirects and only on your app's own origin; the client goes to any other itself.

## Headers, redirects and rewrites

Upwind uses the rules Next.js compiles from `headers`, `redirects` and `rewrites` in `next.config`. The runtime resolves them with `@next/routing`. Watch for the following differences from `next start`.

- **Redirects** are answered with the status and `Location` Next.js gives them, before the middleware runs. They are asked of the path the client asked for and of no other, so a middleware may rewrite to a path that a redirect claims: `/about` to `/en/about`, say, beside a redirect from `/en/about` to `/about`.
- **Rewrites** within the app are followed; a rewrite to another origin is fetched from there. It is asked with the request's query, under what the destination sets itself. See [Headers on an external rewrite](#headers-on-an-external-rewrite).
- **Internal rewrites that change the query.** :badge[Next release]{tone="next"} Rewriting `/find?from=real` to `/search?from=rule` sends `from=rule` in the RSC response’s `x-nextjs-rewritten-query` header. Repeated keys in the destination keep their order. Through 0.10.0, a missing header can cause the client to read `real` even though the server rendered `rule`.
- **What a rewrite adds to the query.** Where the destination's path takes none of the rule's parameters, a page or an API route gets them in its query, as under `next start`. With `/blog/:path*` rewritten to `/post`, `/blog/a/b` gives `/post` the list `['a', 'b']` as `path`, and `/blog` gives it no `path`. A Route Handler on the Node.js runtime is told of none, again as under `next start`. Another origin, a handler on the edge runtime or a Go handler is asked with `path=a&path=b`. :badge[Next release]{tone="next"} In 0.10.0 and 0.11.0, they are asked with `path=a/b`, and with an empty `path` for `/blog`. An App Router page gets the same in an app with `i18n`. In an app with `basePath` or `trailingSlash`, a page or an API route gets nothing the rewrite adds.
- **Conditions.** The pattern of a `has` or `missing` condition is matched against a whole value, as under `next start`: `pro` holds for `pro` and not for `trial-pro`. An empty cookie counts as none. Up to 0.9.0, a pattern holds for a part of a value too. Of a query key the request repeats, a rule reads the first value, and of a cookie the last; `next start` reads the last value of the key and the first of the cookie.
- **Encoded cookies.** :badge[Next release]{tone="next"} `has` and `missing` decode each cookie value once before matching. For example, `city=New%20York` matches `value: "New York"`. A plus sign stays a plus sign. A malformed escape leaves the entire value unchanged. Through 0.10.0, Upwind matches the value as sent.
- **Values in a destination.** What a rule takes from the request, a part of the path or what a `has` condition names, goes into its destination as one value. An `&` in it starts no parameter of its own, and a `..` or `//` in it leads to no other path or host than the rule names. Under `next start`, an `&` from the path, a header or a cookie does start one in the query of a redirect or of a rewrite to another origin.
- **Header rules** are applied once, to the request as the client sent it, before the middleware — as Next.js judges them. The edge judges them itself for requests it hands over after running the middleware (`x-arkor-header-rules-judged`), and the Function says which rules it left to the edge.
- **After a rewrite**, a page carries the headers of the rules for the path that was asked for, never those for its own path. In 0.9.0 and earlier, a page served from storage can carry those for its own path as well, or instead.
- **What a header rule sets.** The edge applies matching header rules to documents. If several rules set the same header, the last value wins. :badge[Next release]{tone="next"} When several rules evaluated at request time set `Set-Cookie`, each cookie is sent as a separate field in rule order. Builds through 0.10.0 and older manifests that stored file headers at build time keep only the last value. Only `Cache-Control`, `CDN-Cache-Control`, `ETag` and the headers of the transfer, such as `Content-Length`, are the edge's own. What a `has` condition takes from the request, such as `:authorized`, is filled in on every answer the edge gives. Up to 0.9.0, a document from the edge carries only headers of a fixed list, `Content-Security-Policy` and `X-Frame-Options` among them, and the edge sends the text `$authorized` in place of the value.
- **A `Link` header** from the middleware replaces one from a header rule, and is sent ahead of the preloads a page names itself.
- **A static export** follows no rewrites, as under Next.js.

### Headers on an external rewrite

A rewrite to another origin sends that origin's answer from your app's own address. When the target and your app both name a header, the target's is sent. That includes security headers such as `Content-Security-Policy` and `X-Frame-Options`. A header from a `headers()` rule or from your `proxy.ts` is sent only where the target names none. Cookies from both sides are sent.

The target's headers win under `next start` too, so an external page that works there with its own policy works the same here. `next start` sends less from your app, though. It drops your app's cookies where the target sets one. For a rewrite declared in `next.config`, it sends none of your app's headers or cookies at all.

:::caution[Rewrite only to origins you trust]
The target's HTML runs as part of your site, under whatever policy the target sends. Your own `Content-Security-Policy` does not limit a target that sends a weaker one.
:::

When such a page needs your own policy, fetch the target in a route handler instead, and set the headers on that answer:

```ts title="app/partner/route.ts" {6-10}
export async function GET() {
  const target = await fetch('https://partner.example/');

  return new Response(target.body, {
    status: target.status,
    headers: {
      'Content-Type': target.headers.get('Content-Type') ?? 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'",
      'X-Frame-Options': 'DENY',
    },
  });
}
```

The handler above sends the target none of the visitor's cookies and passes on none it sets: if the page needs a session, forward the `Cookie` header in the `fetch` and copy each `Set-Cookie` onto the answer. Build a new `Response`, as here: returning what `fetch` gave you passes the target's headers on. The answer is now your app's own, so a `headers()` rule or a `proxy.ts` header of the same name replaces the one the handler set.

### Fetching from your own zone

The `app` Function fetches the target of a rewrite you declare in `next.config`. The edge fetches the target of one your `proxy.ts` makes, and the remote images of `/_next/image`. Both run with the `global_fetch_strictly_public` flag. So when the target is another hostname on your own zone, the request goes out the front door as a visitor's does, through the zone's Workers and security, and never straight to that hostname's origin.

Up to 0.9.0, the edge does not have the flag. What it fetches from your own zone goes straight to the hostname's origin, and fails when a Worker on a route or on `workers.dev` is what answers there.

## Escapes in a path

A URL can write any character as an escape, so there are many ways to spell the path of one page. Upwind finds the page by the spellings Next.js's router finds it by:

- **What a route's name writes out** has to be in the path as a browser writes it. `/%64ashboard` is not the page of `app/dashboard/page.tsx`: it is a `404`, or a value of a dynamic route beside it. An escaped slash separates no segments, so `/docs/a%2Fb` is not the page of `app/docs/a/b/page.tsx` but a value of `app/docs/[slug]/page.tsx`.
- **The value of a dynamic segment** may be written with any escapes. `/blog/%6Fne` is the page `/blog/one`.
- **A file** in `public/`, or of a [static export](/docs/develop/static-export), is found by any spelling of its path.
- **A name that a browser has to escape** finds its page as well. `/caf%C3%A9` is the page of `app/café/page.tsx`, where `next start` answers `404`.

Up to 0.9.0, a page is found by any path that decodes to its own.

## `basePath`, `trailingSlash` and `i18n`

These are in the bundle's `config` and routing, and both halves read them:

- **`basePath`.** Every static file's pathname is under it, and routing strips and restores it as Next.js does. The edge uses it to decide whether it can serve a dynamic route's shell.
- **`trailingSlash`** and **`skipTrailingSlashRedirect`.** The trailing-slash redirect is a routing rule, answered without rendering anything. A middleware or a rewrite may name a page or a file with the slash or without it. :badge[Next release]{tone="next"} In 0.11.0 and earlier, some of these are a `404` with `trailingSlash`. In a static export, `trailingSlash` decides which URL each exported file is served at.
- **`i18n`.** Locale detection and locale prefixes are routing, as in Next.js. A build with `i18n` cannot use [route gates](/docs/develop/route-gates).

### What `i18n` puts a locale in front of

Next.js's router puts the default locale in front of every path that names none before it reads the first rule, and Upwind judges a request the same way:

- **The rules of `next.config` and the middleware's matchers** are matched on the path with its locale, whatever the path leads to: a page, a file of `public/` or an API route. `next build` writes the locale into each of them, so you write them without one.
- **Pages of `pages/`** are found with any locale, and `/about` is the default one's.
- **App Router pages, Route Handlers, API routes and the files of `public/`** have no locale of their own. `app/dash/page.tsx` is `/dash`, and `/ja/dash` is no page. `redirects`, `headers` and `rewrites` hold for them as for any page, and a rewrite from `proxy.ts` or `next.config` may lead to one. In 0.9.0 and earlier, a page in `app/` without a dynamic segment is a `404` wherever a Function has to render it, and a rule of `next.config` does not hold for a page the edge has stored.

A visitor who asks for `/` and prefers another locale, by the `NEXT_LOCALE` cookie or else `Accept-Language`, is answered first of all: before a redirect of `next.config`, and without the middleware. The answer is a `307` to that locale's root, or to its domain in `i18n.domains`. `localeDetection: false` turns this off. :badge[Next release]{tone="next"} In 0.10.0 and 0.11.0, the middleware runs first, and may answer in its place. In 0.9.0 and earlier, the redirect goes to `/ja/` whatever `trailingSlash` says, from where a second one leads to `/ja`.

Upwind finds an App Router page in two places where Next.js answers `404`:

- **On every domain.** With `domains`, Next.js has no `/dash` on a domain whose default locale is not the app's own.
- **After a rewrite from `proxy.ts` to the default locale.** Next.js knows whether your middleware or Next.js itself put that locale in front of the path. Upwind reads the path alone, so a rewrite you wrote as `/en/dash` leads to `app/dash`. One you wrote as `/shop` leads to `app/[lang]/shop` in the default locale.

Next.js itself warns that `i18n` is unsupported in the App Router, though `next start` answers such pages. For an App Router app, [a `[lang]` segment](https://nextjs.org/docs/app/guides/internationalization) is the way it documents.

## Splitting across Functions

When an app is too large for one Function, or past a size the project or the host set, the build splits its routes across several app Functions (`app`, `app-2`, …). Every one of them carries the whole route table. A Function handed a request for a route it does not hold answers `421 Misdirected Request` with `x-arkor-function` naming the Function that does, the request's own body unread, and `x-arkor-routed` with the routing it already did. The edge sends the request on once. A second `421` is not followed. See [Large apps](/docs/develop/large-apps).

## The visitor's address

On Cloudflare, your app reads the visitor's IP address in the `x-forwarded-for` request header. It holds one address, the one Cloudflare's network found. What a request claims under that name never reaches your app.

:badge[Next release]{tone="next"} Every other way to run the app gives the address under the same name. On Workers `cf-connecting-ip` holds it as well, since Cloudflare's guides and many packages read it there:

| Where your app runs                                          | `x-forwarded-for`                                      | `cf-connecting-ip` |
| ------------------------------------------------------------ | ------------------------------------------------------ | ------------------ |
| Cloudflare                                                   | The visitor's address                                  | The same           |
| `upwind preview`                                             | `127.0.0.1`, as the preview answers this machine alone | The same           |
| `upwind dev`                                                 | Where the connection came from                         | None               |
| [The Node.js server](/docs/deploy/node#the-visitors-address) | Where the connection came from, or none behind a proxy | None               |

In 0.11.0 and earlier, `cf-connecting-ip` never reaches your app, `upwind dev` and `upwind preview` pass on an address the request claims, and the Node.js server gives none.

## The `x-arkor-*` headers

Every header between the edge and a Function starts with `x-arkor-`. The runtime strips them all from the request before your app sees it, and the edge strips them from the response before the client does. In summary:

| Header                                                                                       | Direction         | What it says                                                                                  |
| -------------------------------------------------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| `x-arkor-middleware`                                                                         | edge → middleware | Run only the middleware                                                                       |
| `x-arkor-middleware-done`                                                                    | edge → app        | The edge ran the middleware already                                                           |
| `x-arkor-middleware-rewrite-status`                                                          | edge → app        | The status the middleware gave its rewrite                                                    |
| `x-arkor-original-url`                                                                       | edge → app        | The URL the client asked for, before a rewrite                                                |
| `x-arkor-prerender`, `x-arkor-prerender-escaped`                                             | edge → app        | Resume this prerender's shell                                                                 |
| `x-arkor-resume-state`, `x-arkor-resume-state-length`                                        | edge → app        | The resume state is in the body, and how long it is                                           |
| `x-arkor-regenerate`                                                                         | edge → app        | Regenerate: `background`, `foreground` or `detached`                                          |
| `x-arkor-cache-scope`, `x-arkor-cache-entry`, `x-arkor-cache-route`, `x-arkor-cache-upgrade` | edge → app        | What a regeneration concerns                                                                  |
| `x-arkor-generation`, `x-arkor-generation-seq`, `x-arkor-served`                             | edge → app        | The generation a regeneration replaces, and what the edge observed                            |
| `x-arkor-scope-revision`                                                                     | edge → app        | Where the scope's tags stand, so a Function that is behind catches up                         |
| `x-arkor-metadata-withheld`                                                                  | edge → app        | The stored page lacks its metadata and the visitor is a listed crawler: render the page whole |
| `x-arkor-routed`                                                                             | app → edge → app  | The routing a misdirected request already did                                                 |
| `x-arkor-cache-outcome`                                                                      | app → edge        | What happened to a regeneration, for metrics                                                  |
| `x-arkor-kept`                                                                               | app → edge        | The answer is an expired generation, kept because its regeneration failed                     |
| `x-arkor-document-asked` :badge[Next release]{tone="next"}                                   | edge → app        | The edge has a nonce for the page: say how the page was made                                  |
| `x-arkor-document-made` :badge[Next release]{tone="next"}                                    | app → edge        | The page was stored before the request, whole or in part, or rendered for it                  |
| `x-arkor-invalidated-tags`, `x-arkor-invalidated-revision`                                   | app → edge        | Tags the request invalidated at once                                                          |
| `x-arkor-windowed-tags`, `x-arkor-windowed-revision`                                         | app → edge        | Tags the request invalidated with a window                                                    |
| `x-arkor-function`                                                                           | app → edge        | With `421`: the Function that holds the route                                                 |
| `x-arkor-ip-country`                                                                         | edge → app        | The visitor's country, left for your app to read                                              |

There are also `x-arkor-capture`, the `x-arkor-header-rules-*` headers, `x-arkor-redirects-judged` and `x-arkor-proxied-answer`. The [protocol reference](/docs/reference/protocol) documents every header, its values and its rules.

## Related

::::cards
:::card{title="Caching" href="/docs/concepts/caching"}
What the edge reads and the Function writes: entries, generations and tags.
:::

:::card{title="Build output" href="/docs/concepts/build-output"}
The `routing`, `prerenders` and `staticFiles` the edge serves from.
:::

:::card{title="Protocol reference" href="/docs/reference/protocol"}
Every `x-arkor-*` header in detail.
:::

:::card{title="Observability" href="/docs/develop/observability"}
See what a request did, in development and in production.
:::
::::
